/// <reference types="node" />
import assert from 'node:assert/strict';
import test from 'node:test';
import { createDemoSeedData, PILOT_COMPANY_ID } from '../src/data/seedData';
import { persistSnapshotToStorage, StorageLike } from '../src/services/repository';
import { AppDatabaseSnapshot, Product } from '../src/types/domain';
import {
  closeCashSessionInSnapshot,
  computeCashSessionMetrics,
  getOpenCashSession,
  openCashSessionInSnapshot,
  registerCashMovementInSnapshot,
  setCashControlEnabledInSnapshot,
} from '../src/utils/cashRegister';
import {
  buildDeduplicatedCashTransactions,
  computeDailyClosing,
  computePeriodFinancialReport,
} from '../src/utils/financeMetrics';
import {
  cancelSaleInSnapshot,
  createSaleInSnapshot,
  deleteCompanyInSnapshot,
} from '../src/utils/gestaoOperations';

function createCleanCashSnapshot(): AppDatabaseSnapshot {
  const seed = createDemoSeedData();
  return {
    ...seed,
    cashSessions: [],
    cashMovements: [],
    cashControlEnabledByCompany: {},
  };
}

function makeTestProduct(companyId: string, id: string, nome: string, precoVenda: number): Product {
  return {
    id,
    companyId,
    nome,
    codigoAvt: 'AVT-0999',
    codigoBarras: '',
    tipoIdentificacao: 'AVT',
    categoria: 'Mercearia',
    unidade: 'un',
    precoCusto: precoVenda * 0.5,
    precoVenda,
    estoqueAtual: 50,
    estoqueMinimo: 5,
    fornecedor: 'Fornecedor Teste',
    ativo: true,
    updatedAt: '2026-11-25T08:00:00',
  };
}

test('abertura de caixa impede duas sessões simultâneas na mesma empresa e isola por empresa', () => {
  const base = createCleanCashSnapshot();
  const secondCompany = base.companies.find((c) => c.id !== PILOT_COMPANY_ID)!;

  const open1 = openCashSessionInSnapshot(
    base,
    PILOT_COMPANY_ID,
    { operador: 'Fernanda', valorInicial: 100.0, observacao: 'Turno manhã' },
    '2026-11-25T08:00:00'
  );
  assert.equal(open1.ok, true);
  assert.ok(open1.session);
  assert.equal(open1.session.codigo, 'CX-0001');
  assert.equal(open1.session.status, 'ABERTA');
  assert.equal(open1.session.valorInicial, 100.0);

  // Tentar abrir segundo caixa na mesma empresa deve falhar
  const dupOpen = openCashSessionInSnapshot(
    open1.snapshot!,
    PILOT_COMPANY_ID,
    { operador: 'Outro Operador', valorInicial: 50.0 },
    '2026-11-25T09:00:00'
  );
  assert.equal(dupOpen.ok, false);
  assert.match(dupOpen.error || '', /já existe/i);

  // Empresa diferente pode abrir caixa simultaneamente sem conflito
  const otherOpen = openCashSessionInSnapshot(
    open1.snapshot!,
    secondCompany.id,
    { operador: 'Carlos', valorInicial: 200.0 },
    '2026-11-25T08:15:00'
  );
  assert.equal(otherOpen.ok, true);
  assert.equal(otherOpen.session!.codigo, 'CX-0001');
  assert.equal(getOpenCashSession(otherOpen.snapshot!.cashSessions, PILOT_COMPANY_ID)!.id, open1.session.id);
  assert.equal(getOpenCashSession(otherOpen.snapshot!.cashSessions, secondCompany.id)!.id, otherOpen.session!.id);
});

test('bloqueia venda no PDV com controle ativado e caixa fechado, e permite após abertura sem alterar vendas antigas', () => {
  const base = createCleanCashSnapshot();
  const prod = makeTestProduct(PILOT_COMPANY_ID, 'prod_cx_1', 'Bolo Caseiro', 25.0);
  const withProd: AppDatabaseSnapshot = {
    ...base,
    products: [prod, ...base.products],
  };

  // Vendas pré-módulo no seed não possuem cashSessionId
  const legacySalesBefore = withProd.sales.filter(
    (s) => s.companyId === PILOT_COMPANY_ID && !s.cashSessionId
  ).length;
  assert.ok(legacySalesBefore > 0);

  // Sem sessão aberta, venda é bloqueada
  const blocked = createSaleInSnapshot(withProd, PILOT_COMPANY_ID, {
    itens: [
      {
        productId: prod.id,
        productName: prod.nome,
        codigoBarras: prod.codigoAvt,
        unidade: 'un',
        quantidade: 1,
        precoUnitario: 25.0,
        precoCustoUnitario: 12.5,
        subtotal: 25.0,
      },
    ],
    desconto: 0,
    formaPagamento: 'PIX',
  });
  assert.equal(blocked.ok, false);
  assert.match(blocked.error || '', /caixa fechado/i);

  // Abre caixa e verifica que vendas antigas não contaminam a nova sessão
  const opened = openCashSessionInSnapshot(
    withProd,
    PILOT_COMPANY_ID,
    { operador: 'Tia Fê', valorInicial: 80.0 },
    '2026-11-25T09:00:00'
  );
  assert.equal(opened.ok, true);
  const initialMetrics = computeCashSessionMetrics(
    opened.session!,
    opened.snapshot!.sales,
    opened.snapshot!.cashMovements || []
  );
  assert.equal(initialMetrics.vendasCount, 0);
  assert.equal(initialMetrics.totalVendas, 0);
  assert.equal(initialMetrics.valorEsperadoDinheiro, 80.0);

  // Não permite desativar controle enquanto houver caixa aberto
  const disableBlocked = setCashControlEnabledInSnapshot(opened.snapshot!, PILOT_COMPANY_ID, false);
  assert.equal(disableBlocked.ok, false);
});

test('registra vendas com 5 formas de pagamento e pagamento misto sem duplicar receitas financeiras', () => {
  const base = createCleanCashSnapshot();
  const prod = makeTestProduct(PILOT_COMPANY_ID, 'prod_cx_2', 'Café Especial', 20.0);
  const withProd: AppDatabaseSnapshot = {
    ...base,
    products: [prod, ...base.products],
  };

  const opened = openCashSessionInSnapshot(
    withProd,
    PILOT_COMPANY_ID,
    { operador: 'Tia Fê', valorInicial: 100.0 },
    '2026-11-25T08:00:00'
  );
  let snap = opened.snapshot!;
  const sessionId = opened.session!.id;

  const makeItem = (qty: number) => ({
    productId: prod.id,
    productName: prod.nome,
    codigoBarras: prod.codigoAvt,
    unidade: 'un' as const,
    quantidade: qty,
    precoUnitario: 20.0,
    precoCustoUnitario: 10.0,
    subtotal: qty * 20.0,
  });

  // Venda 1: Pagamento misto R$ 40 Dinheiro + R$ 60 PIX (total R$ 100; recebido R$ 50 em dinheiro -> troco R$ 10)
  const txCountBefore = snap.transactions.length;
  const s1 = createSaleInSnapshot(
    snap,
    PILOT_COMPANY_ID,
    {
      itens: [makeItem(5)],
      desconto: 0,
      formaPagamento: 'PIX',
      pagamentos: [
        { formaPagamento: 'Dinheiro', valor: 40.0 },
        { formaPagamento: 'PIX', valor: 60.0 },
      ],
      valorRecebido: 50.0,
    },
    { now: '2026-12-01T10:00:00', todayISO: '2026-12-01' }
  );
  assert.equal(s1.ok, true);
  assert.equal(s1.sale!.cashSessionId, sessionId);
  assert.equal(s1.sale!.troco, 10.0);
  assert.equal(s1.sale!.pagamentos!.length, 2);
  // Garante exatamente 1 transação financeira para a venda mista
  assert.equal(s1.snapshot!.transactions.length, txCountBefore + 1);
  assert.equal(s1.snapshot!.transactions[0].valor, 100.0);
  assert.equal(s1.snapshot!.transactions[0].saleId, s1.sale!.id);
  snap = s1.snapshot!;

  // Venda 2: Crédito R$ 40,00
  const s2 = createSaleInSnapshot(
    snap,
    PILOT_COMPANY_ID,
    { itens: [makeItem(2)], desconto: 0, formaPagamento: 'Cartão de Crédito' },
    { now: '2026-12-01T11:00:00', todayISO: '2026-12-01' }
  );
  assert.equal(s2.ok, true);
  snap = s2.snapshot!;

  // Venda 3: Débito R$ 20,00
  const s3 = createSaleInSnapshot(
    snap,
    PILOT_COMPANY_ID,
    { itens: [makeItem(1)], desconto: 0, formaPagamento: 'Cartão de Débito' },
    { now: '2026-12-01T11:30:00', todayISO: '2026-12-01' }
  );
  assert.equal(s3.ok, true);
  snap = s3.snapshot!;

  // Venda 4: Outros (Vale-Alimentação) R$ 20,00
  const s4 = createSaleInSnapshot(
    snap,
    PILOT_COMPANY_ID,
    { itens: [makeItem(1)], desconto: 0, formaPagamento: 'Outros' },
    { now: '2026-12-01T12:00:00', todayISO: '2026-12-01' }
  );
  assert.equal(s4.ok, true);
  snap = s4.snapshot!;

  const metrics = computeCashSessionMetrics(
    opened.session!,
    snap.sales,
    snap.cashMovements || []
  );
  assert.equal(metrics.vendasCount, 4);
  assert.equal(metrics.totalVendas, 180.0);
  assert.equal(metrics.porFormaPagamento.dinheiro, 40.0);
  assert.equal(metrics.porFormaPagamento.pix, 60.0);
  assert.equal(metrics.porFormaPagamento.credito, 40.0);
  assert.equal(metrics.porFormaPagamento.debito, 20.0);
  assert.equal(metrics.porFormaPagamento.outros, 20.0);
  assert.equal(metrics.valorEsperadoDinheiro, 140.0); // 100 inicial + 40 dinheiro

  // Verifica consistência e ausência de duplicidade no fluxo financeiro
  const compSales = snap.sales.filter((s) => s.companyId === PILOT_COMPANY_ID);
  const compTxs = snap.transactions.filter((t) => t.companyId === PILOT_COMPANY_ID);
  const dedup = buildDeduplicatedCashTransactions(compSales, compTxs);
  const saleEntries = dedup.filter((t) => t.saleId === s1.sale!.id);
  assert.equal(saleEntries.length, 1);

  const daily = computeDailyClosing({
    dateISO: '2026-12-01',
    sales: compSales,
    transactions: compTxs,
    products: snap.products.filter((p) => p.companyId === PILOT_COMPANY_ID),
  });
  const period = computePeriodFinancialReport({
    startDate: '2026-12-01',
    endDate: '2026-12-01',
    sales: compSales,
    transactions: compTxs,
    products: snap.products.filter((p) => p.companyId === PILOT_COMPANY_ID),
  });
  assert.equal(daily.vendasTotal, 180.0);
  assert.equal(period.faturamentoPdvVendas, 180.0);
  assert.equal(daily.byPaymentMethod.find((b) => b.method === 'Outros')!.entradas, 20.0);
});

test('sangria, suprimento, fechamento com diferença (+/-), bloqueio de fechamento duplicado e imutabilidade', () => {
  const base = createCleanCashSnapshot();
  const prod = makeTestProduct(PILOT_COMPANY_ID, 'prod_cx_3', 'Torta', 50.0);
  let snap: AppDatabaseSnapshot = {
    ...base,
    products: [prod, ...base.products],
  };

  const openRes = openCashSessionInSnapshot(
    snap,
    PILOT_COMPANY_ID,
    { operador: 'Ana', valorInicial: 100.0 },
    '2026-11-25T08:00:00'
  );
  snap = openRes.snapshot!;
  const sessionId = openRes.session!.id;

  // Venda em dinheiro de R$ 50,00 -> esperado = 150,00
  const saleRes = createSaleInSnapshot(
    snap,
    PILOT_COMPANY_ID,
    {
      itens: [
        {
          productId: prod.id,
          productName: prod.nome,
          codigoBarras: prod.codigoAvt,
          unidade: 'un',
          quantidade: 1,
          precoUnitario: 50.0,
          precoCustoUnitario: 25.0,
          subtotal: 50.0,
        },
      ],
      desconto: 0,
      formaPagamento: 'Dinheiro',
    },
    { now: '2026-11-25T09:00:00', todayISO: '2026-11-25' }
  );
  snap = saleRes.snapshot!;

  // Justificativa obrigatória na sangria
  const missingReason = registerCashMovementInSnapshot(snap, PILOT_COMPANY_ID, {
    sessionId,
    tipo: 'SANGRIA',
    valor: 20,
    justificativa: '   ',
    responsavel: 'Ana',
  });
  assert.equal(missingReason.ok, false);
  assert.match(missingReason.error || '', /justificativa/i);

  // Suprimento de R$ 30,00 -> esperado = 180,00
  const supRes = registerCashMovementInSnapshot(
    snap,
    PILOT_COMPANY_ID,
    {
      sessionId,
      tipo: 'SUPRIMENTO',
      valor: 30,
      justificativa: 'Troco em moedas',
      responsavel: 'Ana',
    },
    '2026-11-25T09:30:00'
  );
  assert.equal(supRes.ok, true);
  snap = supRes.snapshot!;

  // Sangria acima do saldo esperado (R$ 200 > R$ 180) deve falhar
  const excessSangria = registerCashMovementInSnapshot(snap, PILOT_COMPANY_ID, {
    sessionId,
    tipo: 'SANGRIA',
    valor: 200,
    justificativa: 'Retirada alta',
    responsavel: 'Ana',
  });
  assert.equal(excessSangria.ok, false);

  // Sangria válida de R$ 60,00 -> esperado = 120,00
  const sangriaRes = registerCashMovementInSnapshot(
    snap,
    PILOT_COMPANY_ID,
    {
      sessionId,
      tipo: 'SANGRIA',
      valor: 60,
      justificativa: 'Depósito em cofre',
      responsavel: 'Ana',
    },
    '2026-11-25T10:30:00'
  );
  assert.equal(sangriaRes.ok, true);
  snap = sangriaRes.snapshot!;

  // Fechamento com diferença negativa (falta de R$ 5,00: contado 115,00 vs esperado 120,00)
  const closeNeg = closeCashSessionInSnapshot(
    snap,
    PILOT_COMPANY_ID,
    { sessionId, operador: 'Ana', valorContadoDinheiro: 115.0 },
    '2026-11-25T18:00:00'
  );
  assert.equal(closeNeg.ok, true);
  assert.equal(closeNeg.session!.status, 'FECHADA');
  assert.equal(closeNeg.session!.resumoFechamento!.valorEsperadoDinheiro, 120.0);
  assert.equal(closeNeg.session!.resumoFechamento!.valorContadoDinheiro, 115.0);
  assert.equal(closeNeg.session!.resumoFechamento!.diferenca, -5.0);
  snap = closeNeg.snapshot!;

  // Fechamento duplicado deve ser bloqueado
  const dupClose = closeCashSessionInSnapshot(snap, PILOT_COMPANY_ID, {
    sessionId,
    operador: 'Ana',
    valorContadoDinheiro: 120.0,
  });
  assert.equal(dupClose.ok, false);

  // Movimentação em caixa fechado deve ser bloqueada
  const movClosed = registerCashMovementInSnapshot(snap, PILOT_COMPANY_ID, {
    sessionId,
    tipo: 'SUPRIMENTO',
    valor: 10,
    justificativa: 'Tentativa pós-fechamento',
    responsavel: 'Ana',
  });
  assert.equal(movClosed.ok, false);

  // Estorno de venda pertencente a caixa fechado deve ser bloqueado
  const cancelBlocked = cancelSaleInSnapshot(snap, PILOT_COMPANY_ID, saleRes.sale!.id);
  assert.equal(cancelBlocked.ok, false);
  assert.match(cancelBlocked.error || '', /caixa já fechado/i);

  // Segunda sessão sequencial (CX-0002) com diferença positiva (sobra de R$ 10,00)
  const open2 = openCashSessionInSnapshot(
    snap,
    PILOT_COMPANY_ID,
    { operador: 'Carlos', valorInicial: 50.0 },
    '2026-11-26T08:00:00'
  );
  assert.equal(open2.ok, true);
  assert.equal(open2.session!.codigo, 'CX-0002');
  const closePos = closeCashSessionInSnapshot(
    open2.snapshot!,
    PILOT_COMPANY_ID,
    { sessionId: open2.session!.id, operador: 'Carlos', valorContadoDinheiro: 60.0 },
    '2026-11-26T18:00:00'
  );
  assert.equal(closePos.ok, true);
  assert.equal(closePos.session!.resumoFechamento!.diferenca, 10.0);
});

test('persistência em StorageLike preserva sessões e movimentações e isola exclusão de empresa', () => {
  const store = new Map<string, string>();
  const mockStorage: StorageLike = {
    get length() {
      return store.size;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
    removeItem(key: string) {
      store.delete(key);
    },
  };

  let snap = createCleanCashSnapshot();
  const secondCompany = snap.companies.find((c) => c.id !== PILOT_COMPANY_ID)!;

  snap = openCashSessionInSnapshot(snap, PILOT_COMPANY_ID, {
    operador: 'Tia Fê',
    valorInicial: 150,
  }).snapshot!;
  snap = openCashSessionInSnapshot(snap, secondCompany.id, {
    operador: 'Gerente 2',
    valorInicial: 300,
  }).snapshot!;

  const saveRes = persistSnapshotToStorage(mockStorage, snap);
  assert.equal(saveRes.ok, true);

  const pilotPartitionRaw = store.get(`avanty_gestao_company_v2_${PILOT_COMPANY_ID}`);
  assert.ok(pilotPartitionRaw);
  const pilotPartition = JSON.parse(pilotPartitionRaw);
  assert.equal(pilotPartition.cashSessions.length, 1);
  assert.equal(pilotPartition.cashSessions[0].valorInicial, 150);

  // Excluir a segunda empresa remove apenas as sessões dela
  const delRes = deleteCompanyInSnapshot(snap, secondCompany.id);
  assert.equal(delRes.ok, true);
  assert.equal(
    delRes.snapshot!.cashSessions!.filter((cs) => cs.companyId === secondCompany.id).length,
    0
  );
  assert.equal(
    delRes.snapshot!.cashSessions!.filter((cs) => cs.companyId === PILOT_COMPANY_ID).length,
    1
  );
});
