/// <reference types="node" />
import assert from 'node:assert/strict';
import test from 'node:test';
import { createDemoSeedData, PILOT_COMPANY_ID } from '../src/data/seedData';
import {
  loadSnapshotFromStorage,
  persistSnapshotToStorage,
  StorageLike,
} from '../src/services/repository';
import {
  computeBackoffDelayMs,
  getBlockingDependencies,
  getSyncQueueSummary,
  isCausalDependency,
  isCompanyCreationItem,
  isProductCreationItem,
  ISyncTransport,
  recoverInterruptedSyncQueue,
  resolveOfflineSaleStockConflict,
  runSyncCycle,
  SyncInsufficientStockDetail,
  SyncTransportContext,
  SyncTransportResult,
} from '../src/services/syncEngine';
import { supabaseMappers } from '../src/services/supabaseRepository';
import { syncService } from '../src/services/syncService';
import {
  AppDatabaseSnapshot,
  CashMovement,
  CashRegisterSession,
  CategoryRecord,
  Company,
  FinancialTransaction,
  Product,
  Sale,
  StockMovement,
  SyncQueueItem,
} from '../src/types/domain';
import {
  closeCashSessionInSnapshot,
  openCashSessionInSnapshot,
  registerCashMovementInSnapshot,
  setCashControlEnabledInSnapshot,
} from '../src/utils/cashRegister';
import { roundQuantity } from '../src/utils/formatters';
import {
  appendSyncItems,
  cancelSaleInSnapshot,
  createSaleInSnapshot,
  reactivateProductInSnapshot,
  registerStockMovementInSnapshot,
  softDeleteProductInSnapshot,
} from '../src/utils/gestaoOperations';

function createMemoryStorage(): { storage: StorageLike; map: Map<string, string> } {
  const map = new Map<string, string>();
  const storage: StorageLike = {
    get length() {
      return map.size;
    },
    key: (i) => Array.from(map.keys())[i] ?? null,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
  return { storage, map };
}

/**
 * Espelho remoto em memória fiel às regras das migrations 001 + 002
 * (sem rede e sem conectar ao Supabase) para validar causalidade, idempotência e conflitos.
 */
class InMemorySupabaseMirror implements ISyncTransport {
  public companies = new Map<string, Company & { cashControlEnabled?: boolean }>();
  public categories = new Map<string, CategoryRecord>();
  public products = new Map<string, Product>();
  public stockMovements = new Map<string, StockMovement>();
  public cashSessions = new Map<string, CashRegisterSession>();
  public cashMovements = new Map<string, CashMovement>();
  public salesByClientId = new Map<string, Sale>();
  public transactionsById = new Map<string, FinancialTransaction>();
  public transactionIdBySaleId = new Map<string, string>();
  public executionLog: string[] = [];
  public rejectInsufficientStock = false;
  public plainPostgresInsufficientStockError = false;

  async getAvailableStock(
    _companyId: string,
    productIds: string[]
  ): Promise<Record<string, number>> {
    const out: Record<string, number> = {};
    for (const id of productIds) {
      out[id] = this.products.get(id)?.estoqueAtual ?? 0;
    }
    return out;
  }

  async applyOperation(
    item: SyncQueueItem,
    context: SyncTransportContext
  ): Promise<SyncTransportResult> {
    this.executionLog.push(`${item.entity}:${item.operation}:${item.recordId}`);

    if (item.entity === 'company') {
      const payload = item.payloadSnapshot as
        | { company?: Company; cashControlEnabled?: boolean }
        | Company
        | undefined;
      const comp =
        payload && 'company' in payload && payload.company
          ? payload.company
          : (payload as Company | undefined) ||
            context.snapshot.companies.find((c) => c.id === item.recordId);
      if (!comp) return { ok: false, error: 'Empresa ausente para sincronização.' };
      const cashControl =
        payload && 'cashControlEnabled' in payload
          ? payload.cashControlEnabled
          : context.snapshot.cashControlEnabledByCompany?.[comp.id] !== false;
      this.companies.set(comp.id, { ...comp, cashControlEnabled: cashControl });
      return { ok: true };
    }

    if (!this.companies.has(item.companyId)) {
      return { ok: false, error: `Empresa ${item.companyId} ainda não sincronizada.` };
    }

    if (item.entity === 'category') {
      const cat =
        (item.payloadSnapshot as CategoryRecord | undefined) ||
        (context.snapshot.categories || []).find(
          (c) => c.id === item.recordId && c.companyId === item.companyId
        );
      if (!cat) return { ok: false, error: 'Categoria não encontrada.' };
      this.categories.set(cat.id, cat);
      return { ok: true };
    }

    if (item.entity === 'product') {
      const prod =
        (item.payloadSnapshot as Product | undefined) ||
        context.snapshot.products.find(
          (p) => p.id === item.recordId && p.companyId === item.companyId
        );
      if (!prod) return { ok: false, error: 'Produto não encontrado.' };
      const existing = this.products.get(prod.id);
      if (existing && (item.cadastralFieldsOnly || item.operationIntent === 'UPDATE')) {
        // Atualizações cadastrais jamais sobrescrevem estoqueAtual remoto de outro dispositivo
        this.products.set(prod.id, {
          ...prod,
          estoqueAtual: existing.estoqueAtual,
        });
      } else {
        this.products.set(prod.id, { ...prod });
      }
      return { ok: true };
    }

    if (item.entity === 'stock_movement') {
      const mov =
        (item.payloadSnapshot as StockMovement | undefined) ||
        context.snapshot.stockMovements.find(
          (m) => m.id === item.recordId && m.companyId === item.companyId
        );
      if (!mov) return { ok: false, error: 'Movimentação de estoque não encontrada.' };
      const remoteProd = this.products.get(mov.productId);
      if (!remoteProd) {
        return { ok: false, error: 'Produto da movimentação ainda não existe no servidor.' };
      }
      if (this.stockMovements.has(mov.id)) {
        return { ok: true, deduplicated: true };
      }

      const op = item.stockOperation;
      if (op && op.applyRemoteStockChange === false) {
        this.stockMovements.set(mov.id, mov);
        return { ok: true };
      }

      const mode = op?.mode ?? (mov.tipo === 'AJUSTE' ? 'TARGET_SET' : 'DELTA');
      if (mode === 'DELTA') {
        const delta =
          op?.delta ?? (mov.tipo === 'ENTRADA' ? mov.quantidade : -mov.quantidade);
        const nextStock = roundQuantity(remoteProd.estoqueAtual + delta);
        if (nextStock < 0) {
          return {
            ok: false,
            errorCode: 'INSUFFICIENT_STOCK',
            error: `Estoque insuficiente para "${remoteProd.nome}" (disponível: ${remoteProd.estoqueAtual}).`,
            insufficientStockDetails: [
              {
                productId: remoteProd.id,
                productName: remoteProd.nome,
                requestedQty: Math.abs(delta),
                availableQty: remoteProd.estoqueAtual,
              },
            ],
          };
        }
        this.products.set(remoteProd.id, { ...remoteProd, estoqueAtual: nextStock });
      } else if (mode === 'TARGET_SET') {
        const targetStock = roundQuantity(Math.max(0, op?.targetStock ?? mov.estoquePosterior));
        this.products.set(remoteProd.id, { ...remoteProd, estoqueAtual: targetStock });
      }

      this.stockMovements.set(mov.id, mov);
      return { ok: true };
    }

    if (item.entity === 'cash_session') {
      const session =
        (item.payloadSnapshot as CashRegisterSession | undefined) ||
        (context.snapshot.cashSessions || []).find(
          (s) => s.id === item.recordId && s.companyId === item.companyId
        );
      if (!session) return { ok: false, error: 'Sessão de caixa não encontrada.' };
      const existing = this.cashSessions.get(session.id);
      if (existing?.status === 'FECHADA') {
        if (session.status === 'FECHADA' && existing.dataHoraFechamento === session.dataHoraFechamento) {
          return { ok: true, deduplicated: true };
        }
        return { ok: false, error: 'Sessão fechada é imutável.' };
      }
      this.cashSessions.set(session.id, { ...session });
      return { ok: true };
    }

    if (item.entity === 'cash_movement') {
      const cm =
        (item.payloadSnapshot as CashMovement | undefined) ||
        (context.snapshot.cashMovements || []).find(
          (m) => m.id === item.recordId && m.companyId === item.companyId
        );
      if (!cm) return { ok: false, error: 'Movimentação de caixa não encontrada.' };
      const session = this.cashSessions.get(cm.sessionId);
      if (!session || session.status !== 'ABERTA') {
        return { ok: false, error: 'Sessão de caixa ausente ou já fechada.' };
      }
      if (this.cashMovements.has(cm.id)) {
        return { ok: true, deduplicated: true };
      }
      this.cashMovements.set(cm.id, { ...cm });
      return { ok: true };
    }

    if (item.entity === 'sale') {
      const payload = item.payloadSnapshot as { sale?: Sale } | Sale | undefined;
      const sale =
        (payload && 'sale' in payload && payload.sale
          ? payload.sale
          : (payload as Sale | undefined)) ||
        context.snapshot.sales.find(
          (s) => s.id === item.recordId && s.companyId === item.companyId
        );
      if (!sale) return { ok: false, error: 'Venda não encontrada.' };

      const existingSale = this.salesByClientId.get(sale.id);
      if (existingSale && existingSale.status === sale.status) {
        return { ok: true, deduplicated: true };
      }

      if (sale.status === 'CANCELADA') {
        // O estorno de estoque ocorre via os itens stock_movement (DELTA) enfileirados no cancelamento
        this.salesByClientId.set(sale.id, { ...sale });
        return { ok: true };
      }

      if (sale.cashSessionId && sale.status === 'CONCLUIDA') {
        const session = this.cashSessions.get(sale.cashSessionId);
        if (!session || session.status !== 'ABERTA') {
          return { ok: false, error: 'Sessão de caixa vinculada não está ABERTA.' };
        }
      }

      if (sale.status === 'CONCLUIDA' && !existingSale) {
        const deficits: SyncInsufficientStockDetail[] = [];
        for (const it of sale.itens) {
          const remoteProd = this.products.get(it.productId);
          if (!remoteProd) {
            return { ok: false, error: `Produto ${it.productId} ainda não sincronizado.` };
          }
          if (remoteProd.estoqueAtual < it.quantidade) {
            deficits.push({
              productId: it.productId,
              productName: it.productName,
              requestedQty: it.quantidade,
              availableQty: remoteProd.estoqueAtual,
            });
          }
        }

        if (deficits.length > 0 && this.rejectInsufficientStock && !context.reconcileStockConflict) {
          const first = deficits[0];
          if (this.plainPostgresInsufficientStockError) {
            return {
              ok: false,
              error: `Estoque insuficiente para "${first.productName}" (disponível: ${first.availableQty}, solicitado: ${first.requestedQty}).`,
            };
          }
          return {
            ok: false,
            errorCode: 'INSUFFICIENT_STOCK',
            error: `Estoque insuficiente para "${first.productName}" (disponível: ${first.availableQty}).`,
            insufficientStockDetails: deficits,
          };
        }

        const conflicts = [];
        for (const it of sale.itens) {
          const remoteProd = this.products.get(it.productId)!;
          if (remoteProd.estoqueAtual < it.quantidade) {
            const resolution = resolveOfflineSaleStockConflict({
              snapshot: context.snapshot,
              companyId: item.companyId,
              productId: it.productId,
              productName: it.productName,
              requestedQty: it.quantidade,
              remoteAvailableQty: remoteProd.estoqueAtual,
              saleId: sale.id,
              saleNumero: sale.numero,
            });
            conflicts.push(resolution.conflict);
            this.products.set(it.productId, { ...remoteProd, estoqueAtual: 0 });
          } else {
            this.products.set(it.productId, {
              ...remoteProd,
              estoqueAtual: Number((remoteProd.estoqueAtual - it.quantidade).toFixed(3)),
            });
          }
        }

        this.salesByClientId.set(sale.id, { ...sale });
        return {
          ok: true,
          ...(conflicts.length > 0 && !context.reconcileStockConflict
            ? { stockConflicts: conflicts }
            : {}),
        };
      }

      this.salesByClientId.set(sale.id, { ...sale });
      return { ok: true };
    }

    if (item.entity === 'transaction') {
      if (item.operation === 'DELETE') {
        const payloadTx = item.payloadSnapshot as FinancialTransaction | undefined;
        if (payloadTx?.saleId) {
          const linkedId = this.transactionIdBySaleId.get(payloadTx.saleId);
          if (linkedId) {
            this.transactionsById.delete(linkedId);
            this.transactionIdBySaleId.delete(payloadTx.saleId);
          }
        }
        this.transactionsById.delete(item.recordId);
        return { ok: true };
      }

      const tx =
        (item.payloadSnapshot as FinancialTransaction | undefined) ||
        context.snapshot.transactions.find(
          (t) => t.id === item.recordId && t.companyId === item.companyId
        );
      if (!tx) return { ok: false, error: 'Lançamento financeiro não encontrado.' };

      if (tx.saleId) {
        const existingTxForSale = this.transactionIdBySaleId.get(tx.saleId);
        if (existingTxForSale && existingTxForSale !== tx.id) {
          return { ok: true, deduplicated: true };
        }
        if (existingTxForSale === tx.id && this.transactionsById.has(tx.id)) {
          return { ok: true, deduplicated: true };
        }
        this.transactionIdBySaleId.set(tx.saleId, tx.id);
      } else if (this.transactionsById.has(tx.id)) {
        const existing = this.transactionsById.get(tx.id)!;
        if (
          existing.status === tx.status &&
          existing.valor === tx.valor &&
          existing.descricao === tx.descricao
        ) {
          return { ok: true, deduplicated: true };
        }
      }

      this.transactionsById.set(tx.id, { ...tx });
      return { ok: true };
    }

    return { ok: false, error: 'Entidade desconhecida.' };
  }
}

function seedRemoteBaseForPilot(
  mirror: InMemorySupabaseMirror,
  snapshot: AppDatabaseSnapshot,
  companyId: string
): void {
  const company = snapshot.companies.find((c) => c.id === companyId)!;
  mirror.companies.set(company.id, { ...company, cashControlEnabled: true });
  for (const cat of snapshot.categories || []) {
    if (cat.companyId === companyId) mirror.categories.set(cat.id, cat);
  }
  for (const prod of snapshot.products) {
    if (prod.companyId === companyId) mirror.products.set(prod.id, { ...prod });
  }
}

test('1. Fila de sincronização mantém mais de 250 operações pendentes sem descarte destrutivo e conclui todas', async () => {
  const { storage } = createMemoryStorage();
  const base = createDemoSeedData();
  const companyId = PILOT_COMPANY_ID;
  const prod = {
    ...base.products.find((p) => p.companyId === companyId && p.ativo)!,
    estoqueAtual: 1000,
  };

  let snap: AppDatabaseSnapshot = {
    ...base,
    cashControlEnabledByCompany: { [companyId]: false },
    products: [prod, ...base.products.filter((p) => p.id !== prod.id)],
    syncQueue: [],
  };

  // Gera 160 vendas offline = 320 itens na fila (160 vendas + 160 transações financeiras)
  for (let i = 0; i < 160; i++) {
    const res = createSaleInSnapshot(
      snap,
      companyId,
      {
        itens: [
          {
            productId: prod.id,
            productName: prod.nome,
            codigoBarras: prod.codigoAvt,
            unidade: prod.unidade,
            quantidade: 1,
            precoUnitario: prod.precoVenda,
            precoCustoUnitario: prod.precoCusto,
            subtotal: prod.precoVenda,
          },
        ],
        desconto: 0,
        formaPagamento: 'PIX',
      },
      { now: `2026-11-25T10:${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}.000Z` }
    );
    assert.equal(res.ok, true, res.error);
    snap = res.snapshot!;
  }

  assert.equal(snap.syncQueue!.length, 320);
  assert.equal(persistSnapshotToStorage(storage, snap).ok, true);

  const reloaded = loadSnapshotFromStorage(storage);
  assert.equal(reloaded.error, undefined);
  assert.equal(reloaded.snapshot.syncQueue!.length, 320);

  // Garante sequência monotônica e IDs únicos
  const uniqueIds = new Set(reloaded.snapshot.syncQueue!.map((q) => q.id));
  assert.equal(uniqueIds.size, 320);

  const mirror = new InMemorySupabaseMirror();
  seedRemoteBaseForPilot(mirror, reloaded.snapshot, companyId);

  const syncRes = await runSyncCycle(reloaded.snapshot, mirror, {
    companyId,
    isOnline: true,
    persistSnapshot: (s) => persistSnapshotToStorage(storage, s),
  });

  assert.equal(syncRes.status, 'SYNCED');
  assert.equal(syncRes.completedCount, 320);
  assert.equal(syncRes.failedCount, 0);
  assert.equal(mirror.salesByClientId.size, 160);
  assert.equal(mirror.transactionsById.size, 160);
  assert.equal(getSyncQueueSummary(syncRes.snapshot.syncQueue, companyId).completed, 320);
});

test('2. Interrupção de internet pausa com segurança, aplica backoff e retoma ao reconectar sem perda', async () => {
  const { storage } = createMemoryStorage();
  const base = createDemoSeedData();
  const companyId = PILOT_COMPANY_ID;
  const prod = {
    ...base.products.find((p) => p.companyId === companyId && p.ativo)!,
    estoqueAtual: 100,
  };

  let snap: AppDatabaseSnapshot = {
    ...base,
    cashControlEnabledByCompany: { [companyId]: false },
    products: [prod, ...base.products.filter((p) => p.id !== prod.id)],
    syncQueue: [],
  };

  // 2 vendas offline = 4 itens na fila (sale1, tx1, sale2, tx2)
  for (let i = 0; i < 2; i++) {
    snap = createSaleInSnapshot(snap, companyId, {
      itens: [
        {
          productId: prod.id,
          productName: prod.nome,
          codigoBarras: prod.codigoAvt,
          unidade: prod.unidade,
          quantidade: 1,
          precoUnitario: prod.precoVenda,
          precoCustoUnitario: prod.precoCusto,
          subtotal: prod.precoVenda,
        },
      ],
      desconto: 0,
      formaPagamento: 'Dinheiro',
    }).snapshot!;
  }

  const mirror = new InMemorySupabaseMirror();
  seedRemoteBaseForPilot(mirror, snap, companyId);

  // Dispositivo totalmente offline: não processa e não perde nenhum item
  const offlineRes = await runSyncCycle(snap, mirror, {
    companyId,
    isOnline: false,
  });
  assert.equal(offlineRes.status, 'OFFLINE');
  assert.equal(offlineRes.pausedOffline, true);
  assert.equal(offlineRes.processedCount, 0);
  assert.equal(offlineRes.snapshot.syncQueue!.length, 4);

  // Queda de rede na 3ª operação (sale2)
  let callCount = 0;
  const flakyTransport: ISyncTransport = {
    async applyOperation(item, ctx) {
      callCount += 1;
      if (callCount === 3) {
        return { ok: false, isNetworkError: true, error: 'Failed to fetch (net::ERR_INTERNET_DISCONNECTED)' };
      }
      return mirror.applyOperation(item, ctx);
    },
  };

  let currentNow = 1_700_000_000_000;
  const interruptedRes = await runSyncCycle(offlineRes.snapshot, flakyTransport, {
    companyId,
    isOnline: true,
    now: () => currentNow,
    persistSnapshot: (s) => persistSnapshotToStorage(storage, s),
  });

  assert.equal(interruptedRes.status, 'OFFLINE');
  assert.equal(interruptedRes.pausedOffline, true);
  assert.equal(interruptedRes.completedCount, 2);
  assert.equal(interruptedRes.failedCount, 1);

  const summaryAfterDrop = getSyncQueueSummary(interruptedRes.snapshot.syncQueue, companyId);
  assert.equal(summaryAfterDrop.completed, 2);
  assert.equal(summaryAfterDrop.error, 1);
  assert.equal(summaryAfterDrop.pending, 1); // tx2 permaneceu PENDING aguardando sale2

  // Antes do backoff expirar (1s < 2s), retry não reenvia sale2
  currentNow += 1000;
  const tooEarlyRes = await runSyncCycle(interruptedRes.snapshot, mirror, {
    companyId,
    isOnline: true,
    now: () => currentNow,
  });
  assert.equal(tooEarlyRes.processedCount, 0);

  // Após o backoff (2s), retoma e conclui sale2 + tx2
  currentNow += 1500;
  const resumedRes = await runSyncCycle(tooEarlyRes.snapshot, mirror, {
    companyId,
    isOnline: true,
    now: () => currentNow,
    persistSnapshot: (s) => persistSnapshotToStorage(storage, s),
  });

  assert.equal(resumedRes.status, 'SYNCED');
  assert.equal(resumedRes.completedCount, 2);
  assert.equal(mirror.salesByClientId.size, 2);
  assert.equal(mirror.transactionsById.size, 2);
});

test('3. Reinicialização do aplicativo recupera operações presas em PROCESSING após fechamento inesperado', async () => {
  const { storage } = createMemoryStorage();
  const base = createDemoSeedData();
  const companyId = PILOT_COMPANY_ID;
  const prod = base.products.find((p) => p.companyId === companyId && p.ativo)!;

  const saleRes = createSaleInSnapshot(
    { ...base, cashControlEnabledByCompany: { [companyId]: false }, syncQueue: [] },
    companyId,
    {
      itens: [
        {
          productId: prod.id,
          productName: prod.nome,
          codigoBarras: prod.codigoAvt,
          unidade: prod.unidade,
          quantidade: 1,
          precoUnitario: prod.precoVenda,
          precoCustoUnitario: prod.precoCusto,
          subtotal: prod.precoVenda,
        },
      ],
      desconto: 0,
      formaPagamento: 'PIX',
    }
  );
  let snap = saleRes.snapshot!;

  // Simula fechamento inesperado bem no meio do envio do 1º item (status = 'PROCESSING' gravado em disco)
  snap = {
    ...snap,
    syncQueue: snap.syncQueue!.map((q, idx) =>
      idx === 0 ? { ...q, status: 'PROCESSING', lastAttemptAt: '2026-11-25T12:00:00.000Z' } : q
    ),
  };
  assert.equal(persistSnapshotToStorage(storage, snap).ok, true);

  // Simula reinicialização lendo do storage
  const rebootLoad = loadSnapshotFromStorage(storage);
  assert.equal(rebootLoad.error, undefined);

  const recoveredFirst = rebootLoad.snapshot.syncQueue![0];
  assert.equal(recoveredFirst.status, 'PENDING');
  assert.equal(recoveredFirst.recoveredFromCrash, true);

  // Também valida recoverInterruptedSyncQueue direto
  const manualCrashSnap: AppDatabaseSnapshot = {
    ...rebootLoad.snapshot,
    syncQueue: rebootLoad.snapshot.syncQueue!.map((q, idx) =>
      idx === 1 ? { ...q, status: 'PROCESSING' } : q
    ),
  };
  const recovery = recoverInterruptedSyncQueue(manualCrashSnap, '2026-11-25T12:05:00.000Z');
  assert.equal(recovery.recoveredCount, 1);
  assert.equal(recovery.snapshot.syncQueue![1].status, 'PENDING');

  // Sincronização após o reinício conclui tudo normalmente
  const mirror = new InMemorySupabaseMirror();
  seedRemoteBaseForPilot(mirror, rebootLoad.snapshot, companyId);
  const res = await runSyncCycle(rebootLoad.snapshot, mirror, { companyId, isOnline: true });
  assert.equal(res.status, 'SYNCED');
  assert.equal(res.completedCount, 2);
  assert.equal(mirror.salesByClientId.size, 1);
  assert.equal(mirror.transactionsById.size, 1);
});

test('4. Reenvio da mesma operação não duplica venda nem lançamento financeiro (idempotência)', async () => {
  const base = createDemoSeedData();
  const companyId = PILOT_COMPANY_ID;
  const prod = base.products.find((p) => p.companyId === companyId && p.ativo)!;

  const saleRes = createSaleInSnapshot(
    { ...base, cashControlEnabledByCompany: { [companyId]: false }, syncQueue: [] },
    companyId,
    {
      itens: [
        {
          productId: prod.id,
          productName: prod.nome,
          codigoBarras: prod.codigoAvt,
          unidade: prod.unidade,
          quantidade: 2,
          precoUnitario: prod.precoVenda,
          precoCustoUnitario: prod.precoCusto,
          subtotal: prod.precoVenda * 2,
        },
      ],
      desconto: 0,
      formaPagamento: 'Cartão de Crédito',
    }
  );
  const snap = saleRes.snapshot!;
  const sale = saleRes.sale!;
  const stockBeforeSync = prod.estoqueAtual;

  const mirror = new InMemorySupabaseMirror();
  seedRemoteBaseForPilot(mirror, base, companyId);

  const firstRun = await runSyncCycle(snap, mirror, { companyId, isOnline: true });
  assert.equal(firstRun.status, 'SYNCED');
  assert.equal(mirror.salesByClientId.size, 1);
  assert.equal(mirror.transactionsById.size, 1);
  assert.equal(mirror.products.get(prod.id)!.estoqueAtual, stockBeforeSync - 2);

  // Simula ACK perdido + reenvio das mesmas operações (com mesmo idempotencyKey e saleId)
  const duplicateSaleItem = syncService.createQueueItem(
    companyId,
    'sale',
    'UPSERT',
    sale.id,
    `Reenvio Venda #${sale.numero}`,
    {
      idempotencyKey: `sale:${companyId}:${sale.id}`,
      payloadSnapshot: { sale },
    }
  );
  const duplicateTxItem = syncService.createQueueItem(
    companyId,
    'transaction',
    'UPSERT',
    `fin_retry_${sale.id}`,
    `Reenvio Receita Venda #${sale.numero}`,
    {
      idempotencyKey: `sale_tx:${companyId}:${sale.id}`,
      payloadSnapshot: {
        ...snap.transactions.find((t) => t.saleId === sale.id)!,
        id: `fin_retry_${sale.id}`,
      },
      dependsOn: [duplicateSaleItem.id],
    }
  );

  const retrySnap: AppDatabaseSnapshot = {
    ...firstRun.snapshot,
    syncQueue: appendSyncItems(firstRun.snapshot.syncQueue, [duplicateSaleItem, duplicateTxItem]),
  };

  const secondRun = await runSyncCycle(retrySnap, mirror, { companyId, isOnline: true });
  assert.equal(secondRun.status, 'SYNCED');
  assert.equal(secondRun.deduplicatedCount, 2);
  assert.equal(mirror.salesByClientId.size, 1);
  assert.equal(mirror.transactionsById.size, 1);
  assert.equal(mirror.products.get(prod.id)!.estoqueAtual, stockBeforeSync - 2);
});

test('5. Falha parcial aplica backoff progressivo sem descartar registros e libera dependentes após recuperação', async () => {
  const base = createDemoSeedData();
  const companyId = PILOT_COMPANY_ID;
  const prod = base.products.find((p) => p.companyId === companyId && p.ativo)!;

  const snap = createSaleInSnapshot(
    { ...base, cashControlEnabledByCompany: { [companyId]: false }, syncQueue: [] },
    companyId,
    {
      itens: [
        {
          productId: prod.id,
          productName: prod.nome,
          codigoBarras: prod.codigoAvt,
          unidade: prod.unidade,
          quantidade: 1,
          precoUnitario: prod.precoVenda,
          precoCustoUnitario: prod.precoCusto,
          subtotal: prod.precoVenda,
        },
      ],
      desconto: 0,
      formaPagamento: 'PIX',
    }
  ).snapshot!;

  const movSnap = registerStockMovementInSnapshot(snap, companyId, {
    productId: prod.id,
    tipo: 'ENTRADA',
    quantidade: 5,
    motivo: 'Reposição parcial',
  }).snapshot!;

  // Verifica cálculo exponencial do backoff
  assert.equal(computeBackoffDelayMs(1, { baseDelayMs: 2000 }), 2000);
  assert.equal(computeBackoffDelayMs(2, { baseDelayMs: 2000 }), 4000);
  assert.equal(computeBackoffDelayMs(3, { baseDelayMs: 2000 }), 8000);

  const mirror = new InMemorySupabaseMirror();
  seedRemoteBaseForPilot(mirror, base, companyId);

  // Venda falha 2 vezes (erro transitório do servidor) e passa na 3ª; movimento dependente deve esperar a venda
  let saleAttempts = 0;
  const partialFailureTransport: ISyncTransport = {
    async applyOperation(item, ctx) {
      if (item.entity === 'sale') {
        saleAttempts += 1;
        if (saleAttempts <= 2) {
          return { ok: false, error: '503 Service Unavailable (temporário)' };
        }
      }
      return mirror.applyOperation(item, ctx);
    },
  };

  let clock = 1_700_000_000_000;
  const run1 = await runSyncCycle(movSnap, partialFailureTransport, {
    companyId,
    now: () => clock,
    baseDelayMs: 2000,
  });

  // sale falhou -> tx da venda aguardou (PENDING), movimento de estoque do mesmo produto também aguardou
  const summary1 = getSyncQueueSummary(run1.snapshot.syncQueue, companyId);
  assert.equal(summary1.error, 1);
  assert.equal(summary1.pending, 2);
  const failedSale1 = run1.snapshot.syncQueue!.find((q) => q.entity === 'sale')!;
  assert.equal(failedSale1.attempts, 1);
  assert.equal(Date.parse(failedSale1.nextRetryAt!), clock + 2000);

  // Após 2000ms: tentativa 2 falha -> backoff passa para 4000ms
  clock += 2000;
  const run2 = await runSyncCycle(run1.snapshot, partialFailureTransport, {
    companyId,
    now: () => clock,
    baseDelayMs: 2000,
  });
  const failedSale2 = run2.snapshot.syncQueue!.find((q) => q.entity === 'sale')!;
  assert.equal(failedSale2.attempts, 2);
  assert.equal(Date.parse(failedSale2.nextRetryAt!), clock + 4000);
  assert.equal(mirror.salesByClientId.size, 0);

  // Após 4000ms: tentativa 3 sucede e libera tx + movimento dependentes (sem upsert absoluto de product)!
  clock += 4000;
  const run3 = await runSyncCycle(run2.snapshot, partialFailureTransport, {
    companyId,
    now: () => clock,
    baseDelayMs: 2000,
  });
  assert.equal(run3.status, 'SYNCED');
  assert.equal(mirror.salesByClientId.size, 1);
  assert.equal(mirror.transactionsById.size, 1);
  assert.equal(mirror.stockMovements.size, 1);
  assert.equal(getSyncQueueSummary(run3.snapshot.syncQueue, companyId).completed, 3);
  assert.equal(mirror.products.get(prod.id)!.estoqueAtual, roundQuantity(prod.estoqueAtual - 1 + 5));
});

test('6. Operações dependentes preservam ordem causal estrita (Empresa -> Categoria -> Produto -> Abertura Caixa -> Venda -> Sangria -> Fechamento)', async () => {
  const base = createDemoSeedData();
  const newCompany: Company = {
    ...base.companies[0],
    id: 'emp_nova_filial',
    nomeFantasia: 'Filial Offline',
    razaoSocial: 'Filial Offline LTDA',
    cnpj: '22.333.444/0001-55',
    createdAt: '2026-11-25T08:00:00.000Z',
  };
  const newCat: CategoryRecord = {
    id: 'cat_filial_padaria',
    companyId: newCompany.id,
    nome: 'Padaria Artesanal',
    ativa: true,
    createdAt: '2026-11-25T08:01:00.000Z',
  };
  const newProd: Product = {
    id: 'prod_filial_pao',
    companyId: newCompany.id,
    categoryId: newCat.id,
    nome: 'Pão Francês',
    codigoAvt: 'AVT-0001',
    codigoBarras: '',
    tipoIdentificacao: 'AVT',
    categoria: 'Padaria Artesanal',
    unidade: 'kg',
    precoCusto: 6.0,
    precoVenda: 14.0,
    estoqueAtual: 20,
    estoqueMinimo: 2,
    fornecedor: 'Padaria Central',
    ativo: true,
    updatedAt: '2026-11-25T08:02:00.000Z',
  };

  const qCompany = syncService.createQueueItem(
    newCompany.id,
    'company',
    'UPSERT',
    newCompany.id,
    newCompany.nomeFantasia,
    { payloadSnapshot: newCompany, createdAt: '2026-11-25T08:00:00.000Z' }
  );
  const qCat = syncService.createQueueItem(
    newCompany.id,
    'category',
    'UPSERT',
    newCat.id,
    newCat.nome,
    { payloadSnapshot: newCat, createdAt: '2026-11-25T08:01:00.000Z' }
  );
  const qProd = syncService.createQueueItem(
    newCompany.id,
    'product',
    'UPSERT',
    newProd.id,
    newProd.nome,
    { payloadSnapshot: newProd, createdAt: '2026-11-25T08:02:00.000Z' }
  );

  let snap: AppDatabaseSnapshot = {
    ...base,
    companies: [...base.companies, newCompany],
    categories: [...(base.categories || []), newCat],
    products: [newProd, ...base.products],
    cashSessions: [],
    cashMovements: [],
    cashControlEnabledByCompany: { [newCompany.id]: true },
    syncQueue: appendSyncItems([], [qCompany, qCat, qProd]),
  };

  // Abre caixa -> realiza venda -> faz sangria -> fecha caixa
  const openRes = openCashSessionInSnapshot(
    snap,
    newCompany.id,
    { operador: 'Marcos', valorInicial: 100 },
    '2026-11-25T08:05:00.000Z'
  );
  assert.equal(openRes.ok, true);
  snap = openRes.snapshot!;

  const saleRes = createSaleInSnapshot(
    snap,
    newCompany.id,
    {
      itens: [
        {
          productId: newProd.id,
          productName: newProd.nome,
          codigoBarras: newProd.codigoAvt,
          unidade: 'kg',
          quantidade: 1.5,
          precoUnitario: 14,
          precoCustoUnitario: 6,
          subtotal: 21,
        },
      ],
      desconto: 0,
      formaPagamento: 'Dinheiro',
    },
    { now: '2026-11-25T09:00:00.000Z', todayISO: '2026-11-25' }
  );
  assert.equal(saleRes.ok, true);
  snap = saleRes.snapshot!;

  const sangriaRes = registerCashMovementInSnapshot(
    snap,
    newCompany.id,
    {
      sessionId: openRes.session!.id,
      tipo: 'SANGRIA',
      valor: 30,
      justificativa: 'Troco cofre',
      responsavel: 'Marcos',
    },
    '2026-11-25T10:00:00.000Z'
  );
  assert.equal(sangriaRes.ok, true);
  snap = sangriaRes.snapshot!;

  const closeRes = closeCashSessionInSnapshot(
    snap,
    newCompany.id,
    {
      sessionId: openRes.session!.id,
      operador: 'Marcos',
      valorContadoDinheiro: 91,
    },
    '2026-11-25T18:00:00.000Z'
  );
  assert.equal(closeRes.ok, true);
  snap = closeRes.snapshot!;

  const mirror = new InMemorySupabaseMirror();
  const res = await runSyncCycle(snap, mirror, { companyId: newCompany.id, isOnline: true });

  assert.equal(res.status, 'SYNCED');
  assert.equal(res.failedCount, 0);

  // Verifica que abertura aconteceu antes da venda/sangria e fechamento aconteceu por último
  const openIdx = mirror.executionLog.findIndex((l) => l === `cash_session:UPSERT:${openRes.session!.id}`);
  const saleIdx = mirror.executionLog.findIndex((l) => l === `sale:UPSERT:${saleRes.sale!.id}`);
  const movIdx = mirror.executionLog.findIndex((l) => l === `cash_movement:UPSERT:${sangriaRes.movement!.id}`);
  const closeIdx = mirror.executionLog.lastIndexOf(`cash_session:UPSERT:${closeRes.session!.id}`);

  assert.ok(openIdx >= 0 && saleIdx > openIdx && movIdx > openIdx);
  assert.ok(closeIdx > saleIdx && closeIdx > movIdx);
  assert.equal(mirror.cashSessions.get(openRes.session!.id)!.status, 'FECHADA');

  // setCashControlEnabledInSnapshot também gera item na fila
  const toggleCashSnap = setCashControlEnabledInSnapshot(res.snapshot, newCompany.id, false);
  assert.equal(toggleCashSnap.ok, true);
  const companyQueueItems = toggleCashSnap.snapshot!.syncQueue!.filter(
    (q) => q.companyId === newCompany.id && q.entity === 'company'
  );
  assert.equal(companyQueueItems.length, 2);
});

test('7. Duas vendas offline simultâneas com conflito de estoque preservam ambas as vendas e registram divergência', async () => {
  const base = createDemoSeedData();
  const companyId = PILOT_COMPANY_ID;
  const sharedProd: Product = {
    ...base.products.find((p) => p.companyId === companyId && p.ativo)!,
    id: 'prod_concorrente',
    nome: 'Café Gourmet 500g',
    codigoAvt: 'AVT-0950',
    estoqueAtual: 5,
    estoqueMinimo: 1,
  };

  const initialSnapshot: AppDatabaseSnapshot = {
    ...base,
    cashControlEnabledByCompany: { [companyId]: false },
    products: [sharedProd, ...base.products],
    syncQueue: [],
  };

  // Espelho remoto começa com exatamente 5 unidades em estoque
  const mirror = new InMemorySupabaseMirror();
  seedRemoteBaseForPilot(mirror, initialSnapshot, companyId);

  // Dispositivo A e Dispositivo B trabalham offline a partir do mesmo estoque (5 un)
  const deviceARes = createSaleInSnapshot(initialSnapshot, companyId, {
    itens: [
      {
        productId: sharedProd.id,
        productName: sharedProd.nome,
        codigoBarras: sharedProd.codigoAvt,
        unidade: sharedProd.unidade,
        quantidade: 4,
        precoUnitario: sharedProd.precoVenda,
        precoCustoUnitario: sharedProd.precoCusto,
        subtotal: sharedProd.precoVenda * 4,
      },
    ],
    desconto: 0,
    formaPagamento: 'PIX',
  });
  assert.equal(deviceARes.ok, true);

  const deviceBRes = createSaleInSnapshot(initialSnapshot, companyId, {
    itens: [
      {
        productId: sharedProd.id,
        productName: sharedProd.nome,
        codigoBarras: sharedProd.codigoAvt,
        unidade: sharedProd.unidade,
        quantidade: 3,
        precoUnitario: sharedProd.precoVenda,
        precoCustoUnitario: sharedProd.precoCusto,
        subtotal: sharedProd.precoVenda * 3,
      },
    ],
    desconto: 0,
    formaPagamento: 'Dinheiro',
  });
  assert.equal(deviceBRes.ok, true);

  // Dispositivo A sincroniza primeiro -> estoque remoto cai de 5 para 1
  const syncA = await runSyncCycle(deviceARes.snapshot!, mirror, { companyId, isOnline: true });
  assert.equal(syncA.status, 'SYNCED');
  assert.equal(syncA.conflicts.length, 0);
  assert.equal(mirror.products.get(sharedProd.id)!.estoqueAtual, 1);

  // Dispositivo B sincroniza depois (queria 3, só havia 1 remoto -> conflito de 2 unidades)
  const syncB = await runSyncCycle(deviceBRes.snapshot!, mirror, { companyId, isOnline: true });
  assert.equal(syncB.status, 'SYNCED');
  assert.equal(syncB.conflicts.length, 1);
  assert.equal(syncB.conflicts[0].productId, sharedProd.id);
  assert.equal(syncB.conflicts[0].requestedQty, 3);
  assert.equal(syncB.conflicts[0].remoteAvailableQty, 1);
  assert.equal(syncB.conflicts[0].resolvedLocalQty, 0);

  // Ambas as vendas e ambos os lançamentos financeiros foram preservados sem perda
  // E o próprio runSyncCycle já reconciliou estoque local >= 0 e registrou AJUSTE auditável
  assert.equal(mirror.salesByClientId.size, 2);
  assert.equal(mirror.transactionsById.size, 2);
  assert.equal(mirror.products.get(sharedProd.id)!.estoqueAtual, 0);
  assert.equal(syncB.snapshot.products.find((p) => p.id === sharedProd.id)!.estoqueAtual, 0);
  const autoAdjustment = syncB.snapshot.stockMovements.find(
    (m) => m.companyId === companyId && m.productId === sharedProd.id && m.tipo === 'AJUSTE'
  );
  assert.ok(autoAdjustment);
  assert.equal(autoAdjustment.quantidade, 2);

  // Também valida execução direta de resolveOfflineSaleStockConflict isoladamente
  const localReconciliation = resolveOfflineSaleStockConflict({
    snapshot: syncB.snapshot,
    companyId,
    productId: sharedProd.id,
    productName: sharedProd.nome,
    requestedQty: 3,
    remoteAvailableQty: 1,
    saleId: deviceBRes.sale!.id,
    saleNumero: deviceBRes.sale!.numero,
  });
  assert.ok(localReconciliation.adjustmentMovement);
  assert.equal(localReconciliation.adjustmentMovement.tipo, 'AJUSTE');
  assert.equal(localReconciliation.adjustmentMovement.quantidade, 2);
  assert.equal(
    localReconciliation.snapshot.products.find((p) => p.id === sharedProd.id)!.estoqueAtual,
    0
  );
});

test('8. Recuperação integral sem perda de dados após falha combinada de rede, crash e reinicialização', async () => {
  const { storage } = createMemoryStorage();
  const base = createDemoSeedData();
  const companyId = PILOT_COMPANY_ID;
  const prod = {
    ...base.products.find((p) => p.companyId === companyId && p.ativo)!,
    estoqueAtual: 200,
  };

  let snap: AppDatabaseSnapshot = {
    ...base,
    cashControlEnabledByCompany: { [companyId]: true },
    cashSessions: [],
    cashMovements: [],
    products: [prod, ...base.products.filter((p) => p.id !== prod.id)],
    syncQueue: [],
  };

  const open = openCashSessionInSnapshot(snap, companyId, { operador: 'Tia Fê', valorInicial: 50 });
  snap = open.snapshot!;

  for (let i = 0; i < 5; i++) {
    snap = createSaleInSnapshot(snap, companyId, {
      itens: [
        {
          productId: prod.id,
          productName: prod.nome,
          codigoBarras: prod.codigoAvt,
          unidade: prod.unidade,
          quantidade: 1,
          precoUnitario: prod.precoVenda,
          precoCustoUnitario: prod.precoCusto,
          subtotal: prod.precoVenda,
        },
      ],
      desconto: 0,
      formaPagamento: 'PIX',
    }).snapshot!;
  }

  snap = registerCashMovementInSnapshot(snap, companyId, {
    sessionId: open.session!.id,
    tipo: 'SUPRIMENTO',
    valor: 30,
    justificativa: 'Troco',
    responsavel: 'Tia Fê',
  }).snapshot!;

  snap = closeCashSessionInSnapshot(snap, companyId, {
    sessionId: open.session!.id,
    operador: 'Tia Fê',
    valorContadoDinheiro: 80,
  }).snapshot!;

  // Total na fila: 1 abertura + 5*(venda+tx) + 1 suprimento + 1 fechamento = 13 itens
  assert.equal(snap.syncQueue!.length, 13);
  assert.equal(persistSnapshotToStorage(storage, snap).ok, true);

  const mirror = new InMemorySupabaseMirror();
  seedRemoteBaseForPilot(mirror, snap, companyId);

  // Simula crash após sincronizar os 4 primeiros itens (deixando o 5º item travado em PROCESSING no storage)
  let opsSent = 0;
  const crashTransport: ISyncTransport = {
    async applyOperation(item, ctx) {
      opsSent += 1;
      if (opsSent === 5) {
        // Estado em disco já está com item #5 em PROCESSING por conta do checkpoint pré-envio
        throw new Error('APP_CRASH_SIMULATED');
      }
      return mirror.applyOperation(item, ctx);
    },
  };

  let clock = 1_700_000_000_000;
  // Executa e interrompe simulando crash (na vida real o processo morreria durante o checkpoint PROCESSING)
  await runSyncCycle(snap, crashTransport, {
    companyId,
    now: () => clock,
    persistSnapshot: (s) => persistSnapshotToStorage(storage, s),
  });

  // Reinicia lendo do storage
  const rebooted = loadSnapshotFromStorage(storage);
  assert.equal(rebooted.error, undefined);
  assert.equal(rebooted.snapshot.syncQueue!.length, 13);

  // Avança além do backoff e conclui toda a fila restante
  clock += 10_000;
  const finalSync = await runSyncCycle(rebooted.snapshot, mirror, {
    companyId,
    now: () => clock,
    persistSnapshot: (s) => persistSnapshotToStorage(storage, s),
  });

  assert.equal(finalSync.status, 'SYNCED');
  assert.equal(getSyncQueueSummary(finalSync.snapshot.syncQueue, companyId).completed, 13);
  assert.equal(mirror.salesByClientId.size, 5);
  assert.equal(mirror.transactionsById.size, 5);
  assert.equal(mirror.cashMovements.size, 1);
  assert.equal(mirror.cashSessions.get(open.session!.id)!.status, 'FECHADA');
});

test('9. Atualização de empresa, branding ou configurações com falha NÃO bloqueia vendas do PDV nem movimentações', async () => {
  const base = createDemoSeedData();
  const companyId = PILOT_COMPANY_ID;
  const company = base.companies.find((c) => c.id === companyId)!;
  const prod = {
    ...base.products.find((p) => p.companyId === companyId && p.ativo)!,
    estoqueAtual: 25,
  };

  // Simula fila contendo branding + edição de empresa + toggle de caixa falhando
  const qBranding = syncService.createQueueItem(
    companyId,
    'company',
    'UPSERT',
    companyId,
    `Identidade visual: ${company.nomeFantasia}`,
    { operationIntent: 'BRANDING', payloadSnapshot: company, createdAt: '2026-11-26T08:00:00.000Z' }
  );
  const qCompanyUpdate = syncService.createQueueItem(
    companyId,
    'company',
    'UPSERT',
    companyId,
    `Atualização cadastral: ${company.nomeFantasia}`,
    { operationIntent: 'UPDATE', payloadSnapshot: company, createdAt: '2026-11-26T08:01:00.000Z' }
  );
  // Item legado sem operationIntent cujo summary denuncia que é atualização de empresa
  const qLegacyCompanyUpdate = syncService.createQueueItem(
    companyId,
    'company',
    'UPSERT',
    companyId,
    `Controle de caixa ativado (${company.nomeFantasia})`,
    { payloadSnapshot: { company, cashControlEnabled: false }, createdAt: '2026-11-26T08:02:00.000Z' }
  );

  let snap: AppDatabaseSnapshot = {
    ...base,
    cashControlEnabledByCompany: { [companyId]: false },
    products: [prod, ...base.products.filter((p) => p.id !== prod.id)],
    syncQueue: appendSyncItems([], [qBranding, qCompanyUpdate, qLegacyCompanyUpdate]),
  };

  const saleRes = createSaleInSnapshot(
    snap,
    companyId,
    {
      itens: [
        {
          productId: prod.id,
          productName: prod.nome,
          codigoBarras: prod.codigoAvt,
          unidade: prod.unidade,
          quantidade: 2,
          precoUnitario: prod.precoVenda,
          precoCustoUnitario: prod.precoCusto,
          subtotal: prod.precoVenda * 2,
        },
      ],
      desconto: 0,
      formaPagamento: 'PIX',
    },
    { now: '2026-11-26T08:05:00.000Z' }
  );
  assert.equal(saleRes.ok, true);
  snap = saleRes.snapshot!;

  // Inclusive força dependsOn legado na venda para validar proteção dupla em getBlockingDependencies
  snap = {
    ...snap,
    syncQueue: snap.syncQueue!.map((q) =>
      q.entity === 'sale' ? { ...q, dependsOn: [qBranding.id, qCompanyUpdate.id] } : q
    ),
  };

  const saleQueueItem = snap.syncQueue!.find((q) => q.entity === 'sale')!;
  assert.equal(isCompanyCreationItem(qBranding), false);
  assert.equal(isCompanyCreationItem(qCompanyUpdate), false);
  assert.equal(isCompanyCreationItem(qLegacyCompanyUpdate), false);
  assert.equal(isCausalDependency(qBranding, saleQueueItem), false);
  assert.equal(isCausalDependency(qCompanyUpdate, saleQueueItem), false);
  assert.equal(getBlockingDependencies(saleQueueItem, snap.syncQueue!).length, 0);

  const mirror = new InMemorySupabaseMirror();
  seedRemoteBaseForPilot(mirror, snap, companyId);

  // Transporte falha permanentemente todas as operações de 'company'
  const brokenCompanyTransport: ISyncTransport = {
    async applyOperation(item, ctx) {
      if (item.entity === 'company') {
        return { ok: false, error: 'Erro simulado ao atualizar empresa/branding' };
      }
      return mirror.applyOperation(item, ctx);
    },
  };

  const res = await runSyncCycle(snap, brokenCompanyTransport, { companyId, isOnline: true });
  assert.equal(mirror.salesByClientId.size, 1);
  assert.equal(mirror.transactionsById.size, 1);
  const summary = getSyncQueueSummary(res.snapshot.syncQueue, companyId);
  // Os updates da mesma empresa mantêm ordem entre si (1o em ERROR e os outros 2 PENDING),
  // mas NÃO bloqueiam vendas nem lançamentos financeiros do PDV (completed = 2)!
  assert.equal(summary.error, 1);
  assert.equal(summary.pending, 2);
  assert.equal(summary.completed, 2);
});

test('10. Atualização ou inativação de produto com falha NÃO bloqueia vendas do PDV nem sobrescreve estoque remoto', async () => {
  const base = createDemoSeedData();
  const companyId = PILOT_COMPANY_ID;
  const prod = {
    ...base.products.find((p) => p.companyId === companyId && p.ativo)!,
    estoqueAtual: 20,
  };

  const qProdUpdate = syncService.createQueueItem(
    companyId,
    'product',
    'UPSERT',
    prod.id,
    prod.nome,
    {
      operationIntent: 'UPDATE',
      cadastralFieldsOnly: true,
      payloadSnapshot: { ...prod, precoVenda: prod.precoVenda + 5, nome: `${prod.nome} Novo` },
      createdAt: '2026-11-26T09:00:00.000Z',
    }
  );

  let snap: AppDatabaseSnapshot = {
    ...base,
    cashControlEnabledByCompany: { [companyId]: false },
    products: [prod, ...base.products.filter((p) => p.id !== prod.id)],
    syncQueue: appendSyncItems([], [qProdUpdate]),
  };

  const saleRes = createSaleInSnapshot(
    snap,
    companyId,
    {
      itens: [
        {
          productId: prod.id,
          productName: prod.nome,
          codigoBarras: prod.codigoAvt,
          unidade: prod.unidade,
          quantidade: 3,
          precoUnitario: prod.precoVenda,
          precoCustoUnitario: prod.precoCusto,
          subtotal: prod.precoVenda * 3,
        },
      ],
      desconto: 0,
      formaPagamento: 'Dinheiro',
    },
    { now: '2026-11-26T09:05:00.000Z' }
  );
  snap = saleRes.snapshot!;

  const saleItem = snap.syncQueue!.find((q) => q.entity === 'sale')!;
  assert.equal(isProductCreationItem(qProdUpdate), false);
  assert.equal(isCausalDependency(qProdUpdate, saleItem), false);
  assert.equal(getBlockingDependencies(saleItem, snap.syncQueue!).length, 0);

  const mirror = new InMemorySupabaseMirror();
  seedRemoteBaseForPilot(
    mirror,
    { ...base, products: [prod, ...base.products.filter((p) => p.id !== prod.id)] },
    companyId
  );

  // Falha no update cadastral de produto não impede venda do mesmo produto
  let failProductUpdate = true;
  const transport: ISyncTransport = {
    async applyOperation(item, ctx) {
      if (item.entity === 'product' && failProductUpdate) {
        return { ok: false, error: 'Erro temporário de catálogo' };
      }
      return mirror.applyOperation(item, ctx);
    },
  };

  let clock = 1_700_010_000_000;
  const run1 = await runSyncCycle(snap, transport, {
    companyId,
    now: () => clock,
    baseDelayMs: 2000,
  });
  assert.equal(mirror.salesByClientId.size, 1);
  assert.equal(mirror.transactionsById.size, 1);
  assert.equal(mirror.products.get(prod.id)!.estoqueAtual, 17); // 20 - 3

  // Quando o update cadastral atrasado finalmente sincronizar, NÃO pode restaurar estoque para 20!
  failProductUpdate = false;
  clock += 3000;
  const run2 = await runSyncCycle(run1.snapshot, transport, {
    companyId,
    now: () => clock,
  });
  assert.equal(run2.status, 'SYNCED');
  assert.equal(mirror.products.get(prod.id)!.nome, `${prod.nome} Novo`);
  assert.equal(mirror.products.get(prod.id)!.estoqueAtual, 17);

  // Soft delete / reativação também são cadastralFieldsOnly e não bloqueiam fila
  const inactRes = softDeleteProductInSnapshot(run2.snapshot, companyId, prod.id);
  assert.equal(inactRes.ok, true);
  const inactQueue = inactRes.snapshot!.syncQueue!.find((q) => q.payloadSummary.startsWith('Inativação:'));
  assert.equal(inactQueue?.cadastralFieldsOnly, true);
  assert.equal(inactQueue?.operationIntent, 'UPDATE');
  const reactRes = reactivateProductInSnapshot(inactRes.snapshot!, companyId, prod.id);
  assert.equal(reactRes.ok, true);
});

test('11. Rejeição real de estoque insuficiente no servidor é tratada pelo runSyncCycle sem perda de venda e sem estoque negativo', async () => {
  const base = createDemoSeedData();
  const companyId = PILOT_COMPANY_ID;
  const prod: Product = {
    ...base.products.find((p) => p.companyId === companyId && p.ativo)!,
    id: 'prod_rejeicao_real',
    nome: 'Queijo Minas Artesanal',
    codigoAvt: 'AVT-0988',
    estoqueAtual: 5,
    estoqueMinimo: 1,
  };

  const baseSnap: AppDatabaseSnapshot = {
    ...base,
    cashControlEnabledByCompany: { [companyId]: false },
    products: [prod, ...base.products],
    syncQueue: [],
  };

  // Outro dispositivo já consumiu 4 unidades no remoto (restou apenas 1 no servidor)
  const mirror = new InMemorySupabaseMirror();
  seedRemoteBaseForPilot(mirror, baseSnap, companyId);
  mirror.products.set(prod.id, { ...prod, estoqueAtual: 1 });
  mirror.rejectInsufficientStock = true;
  mirror.plainPostgresInsufficientStockError = true; // Testa inclusive mensagem SQL pura sem errorCode

  // PDV offline vende 3 unidades a partir do saldo local desatualizado (5 -> local fica 2)
  const saleRes = createSaleInSnapshot(baseSnap, companyId, {
    itens: [
      {
        productId: prod.id,
        productName: prod.nome,
        codigoBarras: prod.codigoAvt,
        unidade: prod.unidade,
        quantidade: 3,
        precoUnitario: prod.precoVenda,
        precoCustoUnitario: prod.precoCusto,
        subtotal: prod.precoVenda * 3,
      },
    ],
    desconto: 0,
    formaPagamento: 'Cartão de Débito',
  });
  assert.equal(saleRes.ok, true);

  const { storage } = createMemoryStorage();
  const syncRes = await runSyncCycle(saleRes.snapshot!, mirror, {
    companyId,
    isOnline: true,
    persistSnapshot: (s) => persistSnapshotToStorage(storage, s),
  });

  // runSyncCycle interceptou a rejeição, reconciliou local para 0, gravou AJUSTE de 2 un e reenviou com sucesso
  assert.equal(syncRes.status, 'SYNCED');
  assert.equal(syncRes.conflicts.length, 1);
  assert.equal(syncRes.conflicts[0].requestedQty, 3);
  assert.equal(syncRes.conflicts[0].remoteAvailableQty, 1);
  assert.equal(syncRes.conflicts[0].resolvedLocalQty, 0);
  assert.equal(syncRes.snapshot.products.find((p) => p.id === prod.id)!.estoqueAtual, 0);
  assert.equal(mirror.products.get(prod.id)!.estoqueAtual, 0);
  assert.equal(mirror.salesByClientId.size, 1);
  assert.equal(mirror.transactionsById.size, 1);

  const ajustes = syncRes.snapshot.stockMovements.filter(
    (m) => m.companyId === companyId && m.productId === prod.id && m.tipo === 'AJUSTE'
  );
  assert.equal(ajustes.length, 1);
  assert.equal(ajustes[0].quantidade, 2);
  assert.equal(ajustes[0].estoqueAnterior, 1);
  assert.equal(ajustes[0].estoquePosterior, 0);

  // Garante que o snapshot persistido em storage também recebeu a reconciliação
  const reloaded = loadSnapshotFromStorage(storage);
  assert.equal(reloaded.snapshot.products.find((p) => p.id === prod.id)!.estoqueAtual, 0);
});

test('12. Duas vendas offline simultâneas passando por rejeição + reconciliação do runSyncCycle preservam ambas e pagamentos mistos', async () => {
  const base = createDemoSeedData();
  const companyId = PILOT_COMPANY_ID;
  const prod: Product = {
    ...base.products.find((p) => p.companyId === companyId && p.ativo)!,
    id: 'prod_simultaneo_rejeitado',
    nome: 'Azeite Extra Virgem 500ml',
    codigoAvt: 'AVT-0989',
    estoqueAtual: 6,
    precoVenda: 40,
  };

  const initialSnap: AppDatabaseSnapshot = {
    ...base,
    cashControlEnabledByCompany: { [companyId]: false },
    products: [prod, ...base.products],
    syncQueue: [],
  };

  const mirror = new InMemorySupabaseMirror();
  seedRemoteBaseForPilot(mirror, initialSnap, companyId);
  mirror.rejectInsufficientStock = true; // Rejeita 1ª tentativa quando saldo remoto < solicitado

  const saleA = createSaleInSnapshot(initialSnap, companyId, {
    itens: [
      {
        productId: prod.id,
        productName: prod.nome,
        codigoBarras: prod.codigoAvt,
        unidade: prod.unidade,
        quantidade: 5,
        precoUnitario: 40,
        precoCustoUnitario: prod.precoCusto,
        subtotal: 200,
      },
    ],
    desconto: 0,
    formaPagamento: 'PIX',
  });
  const saleB = createSaleInSnapshot(initialSnap, companyId, {
    itens: [
      {
        productId: prod.id,
        productName: prod.nome,
        codigoBarras: prod.codigoAvt,
        unidade: prod.unidade,
        quantidade: 4,
        precoUnitario: 40,
        precoCustoUnitario: prod.precoCusto,
        subtotal: 160,
      },
    ],
    desconto: 0,
    formaPagamento: 'Dinheiro',
    pagamentos: [
      { formaPagamento: 'Dinheiro', valor: 60 },
      { formaPagamento: 'PIX', valor: 100 },
    ],
    valorRecebido: 100,
  });

  const syncA = await runSyncCycle(saleA.snapshot!, mirror, { companyId });
  assert.equal(syncA.status, 'SYNCED');
  assert.equal(mirror.products.get(prod.id)!.estoqueAtual, 1);

  const syncB = await runSyncCycle(saleB.snapshot!, mirror, { companyId });
  assert.equal(syncB.status, 'SYNCED');
  assert.equal(syncB.conflicts.length, 1);
  assert.equal(syncB.conflicts[0].requestedQty, 4);
  assert.equal(syncB.conflicts[0].remoteAvailableQty, 1);
  assert.equal(mirror.salesByClientId.size, 2);
  assert.equal(mirror.transactionsById.size, 2);
  assert.equal(mirror.products.get(prod.id)!.estoqueAtual, 0);
  assert.equal(syncB.snapshot.products.find((p) => p.id === prod.id)!.estoqueAtual, 0);
});

test('13. Estoque multidispositivo aplica deltas atômicos sem sobrescrever saldo remoto em movimentações, estornos e edições', async () => {
  const base = createDemoSeedData();
  const companyId = PILOT_COMPANY_ID;
  const prod: Product = {
    ...base.products.find((p) => p.companyId === companyId && p.ativo)!,
    id: 'prod_multidevice',
    nome: 'Farinha Especial 1kg',
    codigoAvt: 'AVT-0990',
    estoqueAtual: 20,
    precoVenda: 12,
  };

  // Venda prévia já existente no servidor para testar cancelamento concorrente no dispositivo B
  const baseSnap0: AppDatabaseSnapshot = {
    ...base,
    cashControlEnabledByCompany: { [companyId]: false },
    products: [prod, ...base.products],
    syncQueue: [],
  };
  const preSaleRes = createSaleInSnapshot(baseSnap0, companyId, {
    itens: [
      {
        productId: prod.id,
        productName: prod.nome,
        codigoBarras: prod.codigoAvt,
        unidade: prod.unidade,
        quantidade: 2,
        precoUnitario: 12,
        precoCustoUnitario: prod.precoCusto,
        subtotal: 24,
      },
    ],
    desconto: 0,
    formaPagamento: 'PIX',
  });
  const sharedBaseSnap = preSaleRes.snapshot!;
  const mirror = new InMemorySupabaseMirror();
  seedRemoteBaseForPilot(mirror, { ...sharedBaseSnap, products: [prod, ...base.products] }, companyId);
  await runSyncCycle(sharedBaseSnap, mirror, { companyId });
  // Estado inicial sincronizado entre A e B: estoqueAtual = 18
  assert.equal(mirror.products.get(prod.id)!.estoqueAtual, 18);

  const deviceBase: AppDatabaseSnapshot = {
    ...sharedBaseSnap,
    syncQueue: [],
  };

  // Dispositivo A realiza venda de 4 unidades (saldo local A: 14)
  const devASale = createSaleInSnapshot(deviceBase, companyId, {
    itens: [
      {
        productId: prod.id,
        productName: prod.nome,
        codigoBarras: prod.codigoAvt,
        unidade: prod.unidade,
        quantidade: 4,
        precoUnitario: 12,
        precoCustoUnitario: prod.precoCusto,
        subtotal: 48,
      },
    ],
    desconto: 0,
    formaPagamento: 'Dinheiro',
  }).snapshot!;

  // Dispositivo B faz ENTRADA de +10, cancela a venda prévia (+2) e edita nome do produto
  // Saldo local B = 18 + 10 + 2 = 30 (não conhece a venda de -4 do dispositivo A)
  let devBSnap = registerStockMovementInSnapshot(deviceBase, companyId, {
    productId: prod.id,
    tipo: 'ENTRADA',
    quantidade: 10,
    motivo: 'Compra fornecedor B',
  }).snapshot!;
  devBSnap = cancelSaleInSnapshot(devBSnap, companyId, preSaleRes.sale!.id).snapshot!;
  const editProdItem = syncService.createQueueItem(
    companyId,
    'product',
    'UPSERT',
    prod.id,
    'Farinha Premium 1kg',
    {
      operationIntent: 'UPDATE',
      cadastralFieldsOnly: true,
      payloadSnapshot: { ...prod, nome: 'Farinha Premium 1kg', estoqueAtual: 30 },
    }
  );
  devBSnap = {
    ...devBSnap,
    syncQueue: appendSyncItems(devBSnap.syncQueue, [editProdItem]),
  };

  // Nenhum item da fila do dispositivo B pode enviar UPSERT absoluto de estoque
  const stockMovItemsB = devBSnap.syncQueue!.filter((q) => q.entity === 'stock_movement');
  assert.equal(stockMovItemsB.length, 2);
  assert.ok(stockMovItemsB.every((q) => q.stockOperation?.mode === 'DELTA'));

  // A sincroniza (-4 => 14), depois B sincroniza (+10, +2, update cadastral => 14 + 10 + 2 = 26)
  await runSyncCycle(devASale, mirror, { companyId });
  assert.equal(mirror.products.get(prod.id)!.estoqueAtual, 14);

  const syncB = await runSyncCycle(devBSnap, mirror, { companyId });
  assert.equal(syncB.status, 'SYNCED');
  // Se B tivesse sobrescrito com seu saldo local (30) ou com 18, perderíamos o -4 de A!
  assert.equal(mirror.products.get(prod.id)!.estoqueAtual, 26);
  assert.equal(mirror.products.get(prod.id)!.nome, 'Farinha Premium 1kg');
});

test('14. Venda com desconto de 100% (total = 0) preserva venda e baixa estoque sem gerar FinancialTransaction inválida', async () => {
  const base = createDemoSeedData();
  const companyId = PILOT_COMPANY_ID;
  const prod = {
    ...base.products.find((p) => p.companyId === companyId && p.ativo)!,
    estoqueAtual: 10,
    precoVenda: 50,
  };

  const snap: AppDatabaseSnapshot = {
    ...base,
    cashControlEnabledByCompany: { [companyId]: false },
    products: [prod, ...base.products.filter((p) => p.id !== prod.id)],
    transactions: [],
    sales: [],
    syncQueue: [],
  };

  const freeSaleRes = createSaleInSnapshot(snap, companyId, {
    itens: [
      {
        productId: prod.id,
        productName: prod.nome,
        codigoBarras: prod.codigoAvt,
        unidade: prod.unidade,
        quantidade: 2,
        precoUnitario: 50,
        precoCustoUnitario: prod.precoCusto,
        subtotal: 100,
      },
    ],
    desconto: 100,
    formaPagamento: 'Outros',
    observacao: 'Bonificação 100% cliente fidelidade',
  });

  assert.equal(freeSaleRes.ok, true);
  assert.equal(freeSaleRes.sale!.total, 0);
  assert.equal(freeSaleRes.sale!.desconto, 100);
  // Nenhuma transação financeira com valor 0 deve ser criada (evita erro CHECK valor > 0 no Postgres)
  assert.equal(freeSaleRes.snapshot!.transactions.length, 0);
  assert.equal(freeSaleRes.snapshot!.products.find((p) => p.id === prod.id)!.estoqueAtual, 8);
  assert.equal(freeSaleRes.snapshot!.syncQueue!.length, 1);
  assert.equal(freeSaleRes.snapshot!.syncQueue![0].entity, 'sale');
  assert.equal(freeSaleRes.snapshot!.syncQueue![0].operationIntent, 'SALE_CREATE');

  // Espelho valida estritamente constraint CHECK (valor > 0) em financial_transactions
  const mirror = new InMemorySupabaseMirror();
  seedRemoteBaseForPilot(mirror, snap, companyId);
  const strictTransport: ISyncTransport = {
    async applyOperation(item, ctx) {
      if (item.entity === 'transaction') {
        const tx = item.payloadSnapshot as FinancialTransaction | undefined;
        if (tx && tx.valor <= 0) {
          return { ok: false, error: 'CHECK constraint failed: financial_transactions_valor_check' };
        }
      }
      return mirror.applyOperation(item, ctx);
    },
  };

  const syncRes = await runSyncCycle(freeSaleRes.snapshot!, strictTransport, { companyId });
  assert.equal(syncRes.status, 'SYNCED');
  assert.equal(mirror.salesByClientId.size, 1);
  assert.equal(mirror.salesByClientId.get(freeSaleRes.sale!.id)!.total, 0);
  assert.equal(mirror.transactionsById.size, 0);
  assert.equal(mirror.products.get(prod.id)!.estoqueAtual, 8);
});

test('15. Mappers preparados do Bloco A omitem estoque_atual em edição cadastral e geram payload RPC seguro', () => {
  const base = createDemoSeedData();
  const prod = base.products[0];
  const cadastralRow = supabaseMappers.productCadastralUpdateToDb(prod);
  assert.equal('estoque_atual' in cadastralRow, false);
  assert.equal(cadastralRow.nome, prod.nome);
  assert.equal(cadastralRow.preco_venda, prod.precoVenda);

  const mov: StockMovement = {
    id: 'mov_delta_test',
    companyId: prod.companyId,
    productId: prod.id,
    productName: prod.nome,
    codigoBarras: prod.codigoAvt,
    tipo: 'ENTRADA',
    quantidade: 5,
    estoqueAnterior: 10,
    estoquePosterior: 15,
    motivo: 'Reposição',
    createdAt: '2026-11-26T10:00:00.000Z',
  };
  const deltaPayload = supabaseMappers.stockMovementDeltaToRpcPayload(mov, {
    mode: 'DELTA',
    delta: 5,
    applyRemoteStockChange: true,
  });
  assert.equal(deltaPayload.p_mode, 'DELTA');
  assert.equal(deltaPayload.p_delta, 5);
  assert.equal(deltaPayload.p_apply_remote_stock_change, true);

  const saleRes = createSaleInSnapshot(
    { ...base, cashControlEnabledByCompany: { [prod.companyId]: false }, syncQueue: [] },
    prod.companyId,
    {
      itens: [
        {
          productId: prod.id,
          productName: prod.nome,
          codigoBarras: prod.codigoAvt,
          unidade: prod.unidade,
          quantidade: 1,
          precoUnitario: prod.precoVenda,
          precoCustoUnitario: prod.precoCusto,
          subtotal: prod.precoVenda,
        },
      ],
      desconto: 0,
      formaPagamento: 'PIX',
    }
  );
  const rpcPayload = supabaseMappers.saleToRpcPayload(saleRes.sale!);
  assert.equal(rpcPayload.p_client_sale_id, saleRes.sale!.id);
  assert.equal(rpcPayload.p_items.length, 1);
  assert.equal(rpcPayload.p_items[0].quantidade, 1);
});
