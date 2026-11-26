import {
  AppDatabaseSnapshot,
  CashMovement,
  CashRegisterSession,
  Company,
  FinancialTransaction,
  Product,
  Sale,
  StockMovement,
  SyncOperationStatus,
  SyncQueueItem,
  SyncStatus,
  SyncStockConflict,
} from '../types/domain';
import { generateId, roundQuantity } from '../utils/formatters';
import { localIdToUuid } from './supabaseRepository';

export interface BackoffOptions {
  baseDelayMs?: number;
  maxDelayMs?: number;
}

export interface SyncQueueSummary {
  total: number;
  pending: number;
  processing: number;
  completed: number;
  error: number;
  recovered: number;
}

export interface SyncInsufficientStockDetail {
  productId: string;
  productName?: string;
  requestedQty?: number;
  availableQty: number;
}

export interface SyncTransportContext {
  snapshot: AppDatabaseSnapshot;
  resolvedRecordUuid: string;
  resolvedCompanyUuid: string;
  saleAlreadySyncedInBatch: boolean;
  reconcileStockConflict?: boolean;
  resolvedStockConflicts?: SyncStockConflict[];
}

export interface SyncTransportResult {
  ok: boolean;
  deduplicated?: boolean;
  error?: string;
  errorCode?: 'INSUFFICIENT_STOCK' | 'NETWORK_ERROR' | 'CONFLICT' | string;
  isNetworkError?: boolean;
  stockConflicts?: SyncStockConflict[];
  insufficientStockDetails?: SyncInsufficientStockDetail[];
}

export interface ISyncTransport {
  applyOperation(item: SyncQueueItem, context: SyncTransportContext): Promise<SyncTransportResult>;
  getAvailableStock?(companyId: string, productIds: string[]): Promise<Record<string, number>>;
}

export interface RunSyncCycleOptions extends BackoffOptions {
  companyId?: string;
  isOnline?: boolean;
  now?: () => number;
  forceRetryErrors?: boolean;
  maxAttemptsBeforePause?: number;
  maxItemsPerCycle?: number;
  persistSnapshot?: (snapshot: AppDatabaseSnapshot) => { ok: boolean; error?: string };
}

export interface RunSyncCycleResult {
  snapshot: AppDatabaseSnapshot;
  status: SyncStatus;
  processedCount: number;
  completedCount: number;
  failedCount: number;
  deduplicatedCount: number;
  skippedBlockedCount: number;
  pausedOffline: boolean;
  conflicts: SyncStockConflict[];
  persistenceError?: string;
}

const DEFAULT_BASE_BACKOFF_MS = 2000;
const DEFAULT_MAX_BACKOFF_MS = 300_000;

export function getItemStatus(item: SyncQueueItem): SyncOperationStatus {
  return item.status || 'PENDING';
}

export function buildDefaultIdempotencyKey(
  item: Pick<SyncQueueItem, 'companyId' | 'entity' | 'operation' | 'recordId' | 'id'>
): string {
  if (item.entity === 'sale' && item.operation === 'UPSERT') {
    return `sale:${item.companyId}:${item.recordId}`;
  }
  if (item.entity === 'cash_movement') {
    return `cash_movement:${item.companyId}:${item.recordId}`;
  }
  if (item.entity === 'stock_movement') {
    return `stock_movement:${item.companyId}:${item.recordId}`;
  }
  return `${item.entity}:${item.operation}:${item.companyId}:${item.recordId}:${item.id}`;
}

export function normalizeSyncQueueItem(
  item: SyncQueueItem,
  fallbackSequence?: number
): SyncQueueItem {
  const status: SyncOperationStatus = item.status || 'PENDING';
  const sequence =
    typeof item.sequence === 'number' && Number.isFinite(item.sequence)
      ? item.sequence
      : fallbackSequence;

  return {
    ...item,
    operationId: item.operationId || item.id,
    idempotencyKey: item.idempotencyKey || buildDefaultIdempotencyKey(item),
    status,
    attempts: typeof item.attempts === 'number' && item.attempts >= 0 ? item.attempts : 0,
    ...(sequence !== undefined ? { sequence } : {}),
    updatedAt: item.updatedAt || item.createdAt,
  };
}

/**
 * Normaliza toda a fila preservando 100% dos registros (sem limite destrutivo de 250 itens)
 * e garantindo ordenação determinística por sequência por empresa.
 */
export function normalizeSyncQueue(rawQueue: SyncQueueItem[] | undefined): SyncQueueItem[] {
  if (!Array.isArray(rawQueue) || rawQueue.length === 0) return [];

  const nextSeqByCompany = new Map<string, number>();
  for (const raw of rawQueue) {
    if (typeof raw.sequence === 'number' && Number.isFinite(raw.sequence)) {
      const curr = nextSeqByCompany.get(raw.companyId) || 0;
      if (raw.sequence > curr) {
        nextSeqByCompany.set(raw.companyId, raw.sequence);
      }
    }
  }

  // Para itens legados sem sequence, atribui em ordem cronológica (ou ordem original se mesma data)
  const indexed = rawQueue.map((item, idx) => ({ item, idx }));
  indexed.sort((a, b) => {
    const aHasSeq = typeof a.item.sequence === 'number' && Number.isFinite(a.item.sequence);
    const bHasSeq = typeof b.item.sequence === 'number' && Number.isFinite(b.item.sequence);
    if (aHasSeq && bHasSeq) {
      return (a.item.sequence as number) - (b.item.sequence as number) || a.idx - b.idx;
    }
    if (aHasSeq !== bHasSeq) {
      return aHasSeq ? -1 : 1;
    }
    return (a.item.createdAt || '').localeCompare(b.item.createdAt || '') || a.idx - b.idx;
  });

  const normalized = indexed.map(({ item }) => {
    if (typeof item.sequence === 'number' && Number.isFinite(item.sequence)) {
      return normalizeSyncQueueItem(item);
    }
    const nextSeq = (nextSeqByCompany.get(item.companyId) || 0) + 1;
    nextSeqByCompany.set(item.companyId, nextSeq);
    return normalizeSyncQueueItem(item, nextSeq);
  });

  return normalized.sort(
    (a, b) => (a.sequence || 0) - (b.sequence || 0) || a.createdAt.localeCompare(b.createdAt)
  );
}

function extractSaleProductIds(item: SyncQueueItem): string[] {
  const payload = item.payloadSnapshot as { sale?: Sale; itens?: Sale['itens'] } | Sale | undefined;
  const saleObj = payload && 'sale' in payload && payload.sale ? payload.sale : (payload as Sale | undefined);
  const itens = saleObj?.itens;
  if (!Array.isArray(itens)) return [];
  return itens.map((i) => i.productId).filter(Boolean);
}

function extractSaleCashSessionId(item: SyncQueueItem): string | undefined {
  const payload = item.payloadSnapshot as { sale?: Sale } | Sale | undefined;
  const saleObj = payload && 'sale' in payload && payload.sale ? payload.sale : (payload as Sale | undefined);
  return saleObj?.cashSessionId || undefined;
}

function extractTransactionSaleId(item: SyncQueueItem): string | undefined {
  const payload = item.payloadSnapshot as FinancialTransaction | undefined;
  return payload?.saleId || undefined;
}

function extractProductCategoryId(item: SyncQueueItem): string | undefined {
  const payload = item.payloadSnapshot as Product | undefined;
  return payload?.categoryId || undefined;
}

function extractStockMovementProductId(item: SyncQueueItem): string | undefined {
  const payload = item.payloadSnapshot as StockMovement | undefined;
  return payload?.productId || undefined;
}

function extractCashMovementSessionId(item: SyncQueueItem): string | undefined {
  const payload = item.payloadSnapshot as CashMovement | undefined;
  return payload?.sessionId || undefined;
}

export function isCompanyCreationItem(item: SyncQueueItem): boolean {
  if (item.entity !== 'company' || item.operation === 'DELETE') return false;
  if (item.operationIntent) {
    return item.operationIntent === 'CREATE';
  }
  if (item.idempotencyKey?.startsWith('company_create:')) return true;
  const payload = item.payloadSnapshot;
  if (payload && typeof payload === 'object' && 'cashControlEnabled' in payload) {
    return false;
  }
  const summary = (item.payloadSummary || '').trim();
  if (/^(Identidade visual|Controle de caixa|Atualiza|Edi|Branding)/i.test(summary)) {
    return false;
  }
  if (payload && typeof payload === 'object' && 'createdAt' in payload) {
    const compCreatedMs = Date.parse(String((payload as Company).createdAt || ''));
    const itemCreatedMs = Date.parse(item.createdAt || '');
    if (
      Number.isFinite(compCreatedMs) &&
      Number.isFinite(itemCreatedMs) &&
      Math.abs(itemCreatedMs - compCreatedMs) > 10_000
    ) {
      return false;
    }
  }
  return true;
}

export function isCategoryCreationItem(item: SyncQueueItem): boolean {
  if (item.entity !== 'category' || item.operation === 'DELETE') return false;
  if (item.operationIntent) {
    return item.operationIntent === 'CREATE';
  }
  if (item.idempotencyKey?.startsWith('category_create:')) return true;
  const summary = (item.payloadSummary || '').trim();
  if (/^(Atualiza|Edi|Inativa|Reativa)/i.test(summary)) return false;
  return true;
}

export function isProductCreationItem(item: SyncQueueItem): boolean {
  if (item.entity !== 'product' || item.operation === 'DELETE') return false;
  if (item.operationIntent) {
    return item.operationIntent === 'CREATE';
  }
  if (item.idempotencyKey?.startsWith('product_create:')) return true;
  if (item.cadastralFieldsOnly) return false;
  const summary = (item.payloadSummary || '').trim();
  if (/^(Inativa|Reativa|Atualiza|Edi|Estorno|Ajuste)/i.test(summary)) {
    return false;
  }
  if (/\(saldo\s+[\d.,-]+\)/i.test(summary)) return false;
  return true;
}

function isCashSessionOpenItem(item: SyncQueueItem): boolean {
  if (item.entity !== 'cash_session') return false;
  if (item.operationIntent) {
    return item.operationIntent === 'SESSION_OPEN' || item.operationIntent === 'CREATE';
  }
  const payload = item.payloadSnapshot as CashRegisterSession | undefined;
  return payload?.status !== 'FECHADA';
}

export function isCausalDependency(earlier: SyncQueueItem, later: SyncQueueItem): boolean {
  if (earlier.companyId !== later.companyId) return false;
  if ((earlier.sequence || 0) >= (later.sequence || 0)) return false;

  // Mesma entidade e mesmo registro precisam preservar ordem estrita de mutações
  if (earlier.entity === later.entity && earlier.recordId === later.recordId) {
    return true;
  }

  // Somente a CRIAÇÃO da empresa precede outros registros; atualizações cadastrais,
  // branding ou configurações de empresa jamais bloqueiam vendas ou movimentações.
  if (earlier.entity === 'company' && later.entity !== 'company') {
    return isCompanyCreationItem(earlier);
  }

  // Criação de categoria antes do produto que a referencia
  if (earlier.entity === 'category' && later.entity === 'product') {
    if (!isCategoryCreationItem(earlier)) return false;
    const catId = extractProductCategoryId(later);
    return !catId || catId === earlier.recordId;
  }

  // Somente a CRIAÇÃO do produto precede movimentações e vendas desse produto;
  // atualizações de preço, nome, branding ou inativação não bloqueiam vendas do PDV.
  if (earlier.entity === 'product' && later.entity === 'stock_movement') {
    if (!isProductCreationItem(earlier)) return false;
    const movProdId = extractStockMovementProductId(later);
    return !movProdId || movProdId === earlier.recordId;
  }
  if (earlier.entity === 'product' && later.entity === 'sale') {
    if (!isProductCreationItem(earlier)) return false;
    const saleProdIds = extractSaleProductIds(later);
    return saleProdIds.length === 0 || saleProdIds.includes(earlier.recordId);
  }

  // Ordem cronológica entre movimentações e vendas do mesmo produto
  if (earlier.entity === 'stock_movement' && later.entity === 'stock_movement') {
    const earlierProdId = extractStockMovementProductId(earlier);
    const laterProdId = extractStockMovementProductId(later);
    return Boolean(earlierProdId && laterProdId && earlierProdId === laterProdId);
  }
  if (earlier.entity === 'stock_movement' && later.entity === 'sale') {
    const movProdId = extractStockMovementProductId(earlier);
    const saleProdIds = extractSaleProductIds(later);
    if (!movProdId || saleProdIds.length === 0) return false;
    return saleProdIds.includes(movProdId);
  }

  // Sessão de caixa (abertura) antes de vendas e movimentações de caixa da sessão
  if (earlier.entity === 'cash_session' && later.entity === 'cash_movement') {
    if (!isCashSessionOpenItem(earlier)) return false;
    const sessionId = extractCashMovementSessionId(later);
    return !sessionId || sessionId === earlier.recordId;
  }
  if (earlier.entity === 'cash_session' && later.entity === 'sale') {
    if (!isCashSessionOpenItem(earlier)) return false;
    const saleSessionId = extractSaleCashSessionId(later);
    return saleSessionId === earlier.recordId;
  }

  // Venda e movimentações de caixa precisam concluir antes do fechamento/atualização posterior da mesma sessão
  if (earlier.entity === 'sale' && later.entity === 'cash_session') {
    const saleSessionId = extractSaleCashSessionId(earlier);
    return saleSessionId ? saleSessionId === later.recordId : !earlier.payloadSnapshot;
  }
  if (earlier.entity === 'cash_movement' && later.entity === 'cash_session') {
    const movSessionId = extractCashMovementSessionId(earlier);
    return movSessionId ? movSessionId === later.recordId : !earlier.payloadSnapshot;
  }

  // Venda antes do lançamento financeiro vinculado a ela
  if (earlier.entity === 'sale' && later.entity === 'transaction') {
    const txSaleId = extractTransactionSaleId(later);
    return txSaleId === earlier.recordId;
  }

  // Ao cancelar ou registrar venda offline, movimentações subsequentes do mesmo produto aguardam a venda
  if (earlier.entity === 'sale' && later.entity === 'stock_movement') {
    const movProdId = extractStockMovementProductId(later);
    const saleProdIds = extractSaleProductIds(earlier);
    if (!movProdId || saleProdIds.length === 0) return false;
    return saleProdIds.includes(movProdId);
  }

  return false;
}

/**
 * Adiciona novas operações à fila em ordem cronológica preservando dependências,
 * atribuindo sequence monotônico por empresa e sem descartar registros acima de 250 itens.
 */
export function appendSyncItemsToQueue(
  existingQueue: SyncQueueItem[] | undefined,
  newItems: SyncQueueItem[]
): SyncQueueItem[] {
  const result = normalizeSyncQueue(existingQueue);
  if (newItems.length === 0) return result;

  const existingIds = new Set(result.map((q) => q.id));
  const maxSeqByCompany = new Map<string, number>();
  for (const item of result) {
    const seq = item.sequence || 0;
    if (seq > (maxSeqByCompany.get(item.companyId) || 0)) {
      maxSeqByCompany.set(item.companyId, seq);
    }
  }

  for (const raw of newItems) {
    if (existingIds.has(raw.id)) continue;
    existingIds.add(raw.id);

    const nextSeq = (maxSeqByCompany.get(raw.companyId) || 0) + 1;
    maxSeqByCompany.set(raw.companyId, nextSeq);

    const candidate = normalizeSyncQueueItem(raw, nextSeq);

    const autoDeps = result
      .filter(
        (earlier) =>
          getItemStatus(earlier) !== 'COMPLETED' && isCausalDependency(earlier, candidate)
      )
      .map((earlier) => earlier.id);

    const mergedDeps = Array.from(new Set([...(candidate.dependsOn || []), ...autoDeps]));
    result.push({
      ...candidate,
      ...(mergedDeps.length > 0 ? { dependsOn: mergedDeps } : {}),
    });
  }

  return result;
}

/**
 * Recupera operações que ficaram presas em 'PROCESSING' após fechamento inesperado
 * do navegador/aplicativo, devolvendo-as para 'PENDING' sem perder idempotência.
 */
export function recoverInterruptedSyncQueue(
  snapshot: AppDatabaseSnapshot,
  nowIso = new Date().toISOString()
): { snapshot: AppDatabaseSnapshot; recoveredCount: number } {
  const normalized = normalizeSyncQueue(snapshot.syncQueue);
  let recoveredCount = 0;

  const nextQueue = normalized.map((item) => {
    if (getItemStatus(item) === 'PROCESSING') {
      recoveredCount += 1;
      return {
        ...item,
        status: 'PENDING' as SyncOperationStatus,
        recoveredFromCrash: true,
        updatedAt: nowIso,
      };
    }
    return item;
  });

  if (recoveredCount === 0 && nextQueue.length === (snapshot.syncQueue || []).length) {
    return {
      snapshot:
        snapshot.syncQueue && snapshot.syncQueue.length > 0
          ? { ...snapshot, syncQueue: nextQueue }
          : snapshot,
      recoveredCount: 0,
    };
  }

  return {
    snapshot: {
      ...snapshot,
      syncQueue: nextQueue,
    },
    recoveredCount,
  };
}

export function computeBackoffDelayMs(attempts: number, options?: BackoffOptions): number {
  const base = Math.max(100, options?.baseDelayMs ?? DEFAULT_BASE_BACKOFF_MS);
  const max = Math.max(base, options?.maxDelayMs ?? DEFAULT_MAX_BACKOFF_MS);
  const exponent = Math.max(0, attempts - 1);
  return Math.min(max, base * Math.pow(2, exponent));
}

export function getBlockingDependencies(
  item: SyncQueueItem,
  queue: SyncQueueItem[]
): SyncQueueItem[] {
  const byId = new Map(queue.map((q) => [q.id, q]));
  const blockers = new Map<string, SyncQueueItem>();

  if (Array.isArray(item.dependsOn)) {
    for (const depId of item.dependsOn) {
      const dep = byId.get(depId);
      if (!dep || getItemStatus(dep) === 'COMPLETED') continue;
      // Atualizações não-criação de empresa/branding/produto não podem bloquear vendas
      // nem movimentações mesmo que tenham sido gravadas em dependsOn de filas legadas.
      if (dep.entity === 'company' && item.entity !== 'company' && !isCompanyCreationItem(dep)) {
        continue;
      }
      if (
        dep.entity === 'product' &&
        (item.entity === 'sale' || item.entity === 'stock_movement') &&
        !isProductCreationItem(dep)
      ) {
        continue;
      }
      blockers.set(dep.id, dep);
    }
  }

  for (const earlier of queue) {
    if (earlier.id === item.id) continue;
    if (getItemStatus(earlier) === 'COMPLETED') continue;
    if (isCausalDependency(earlier, item)) {
      blockers.set(earlier.id, earlier);
    }
  }

  return Array.from(blockers.values());
}

export function isQueueItemEligible(
  item: SyncQueueItem,
  queue: SyncQueueItem[],
  nowMs: number,
  options?: { forceRetryErrors?: boolean; maxAttemptsBeforePause?: number }
): boolean {
  const status = getItemStatus(item);
  if (status === 'COMPLETED' || status === 'PROCESSING') return false;

  if (status === 'ERROR' && !options?.forceRetryErrors) {
    if (
      options?.maxAttemptsBeforePause !== undefined &&
      item.attempts >= options.maxAttemptsBeforePause
    ) {
      return false;
    }
    if (item.nextRetryAt) {
      const retryTime = Date.parse(item.nextRetryAt);
      if (Number.isFinite(retryTime) && retryTime > nowMs) {
        return false;
      }
    }
  }

  return getBlockingDependencies(item, queue).length === 0;
}

export function getSyncQueueSummary(
  queue: SyncQueueItem[] | undefined,
  companyId?: string
): SyncQueueSummary {
  const items = normalizeSyncQueue(queue).filter(
    (q) => companyId === undefined || q.companyId === companyId
  );

  let pending = 0;
  let processing = 0;
  let completed = 0;
  let error = 0;
  let recovered = 0;

  for (const item of items) {
    const status = getItemStatus(item);
    if (status === 'PENDING') pending += 1;
    else if (status === 'PROCESSING') processing += 1;
    else if (status === 'COMPLETED') completed += 1;
    else if (status === 'ERROR') error += 1;
    if (item.recoveredFromCrash) recovered += 1;
  }

  return {
    total: items.length,
    pending,
    processing,
    completed,
    error,
    recovered,
  };
}

/**
 * Trata conflito de estoque detectado na sincronização de vendas offline simultâneas
 * sem perder a venda realizada no caixa e registrando a divergência para auditoria.
 */
export function resolveOfflineSaleStockConflict(params: {
  snapshot: AppDatabaseSnapshot;
  companyId: string;
  productId: string;
  productName: string;
  requestedQty: number;
  remoteAvailableQty: number;
  saleId?: string;
  saleNumero?: number;
  nowIso?: string;
}): {
  snapshot: AppDatabaseSnapshot;
  conflict: SyncStockConflict;
  adjustmentMovement: StockMovement | null;
} {
  const nowIso = params.nowIso || new Date().toISOString();
  const requested = roundQuantity(params.requestedQty);
  const remoteAvailable = roundQuantity(Math.max(0, params.remoteAvailableQty));
  const deficit = roundQuantity(Math.max(0, requested - remoteAvailable));

  let adjustmentMovement: StockMovement | null = null;
  let nextProducts = params.snapshot.products;

  const prod = params.snapshot.products.find(
    (p) => p.id === params.productId && p.companyId === params.companyId
  );

  if (prod) {
    // Nunca permite estoque negativo silenciosamente; reconcilia saldo local para 0
    const clampedLocal = Math.max(0, roundQuantity(Math.min(prod.estoqueAtual, Math.max(0, remoteAvailable - requested))));
    nextProducts = params.snapshot.products.map((p) =>
      p.id === prod.id && p.companyId === params.companyId
        ? { ...p, estoqueAtual: clampedLocal, updatedAt: nowIso }
        : p
    );

    if (deficit > 0) {
      adjustmentMovement = {
        id: generateId('mov'),
        companyId: params.companyId,
        productId: prod.id,
        productName: prod.nome,
        codigoBarras: prod.codigoBarras || prod.codigoAvt,
        tipo: 'AJUSTE',
        quantidade: deficit,
        estoqueAnterior: remoteAvailable,
        estoquePosterior: 0,
        motivo: `Reconciliação de conflito de estoque offline${params.saleNumero ? ` (Venda #${params.saleNumero})` : ''}: solicitado ${requested}, disponível remoto ${remoteAvailable}, divergência ${deficit}`,
        createdAt: nowIso,
      };
    }
  }

  const conflict: SyncStockConflict = {
    productId: params.productId,
    productName: params.productName,
    requestedQty: requested,
    remoteAvailableQty: remoteAvailable,
    resolvedLocalQty: 0,
    resolution: 'CLAMPED_TO_AVAILABLE',
    detectedAt: nowIso,
    ...(params.saleId ? { saleId: params.saleId } : {}),
    ...(params.saleNumero !== undefined ? { saleNumero: params.saleNumero } : {}),
    ...(adjustmentMovement ? { adjustmentMovementId: adjustmentMovement.id } : {}),
  };

  return {
    snapshot: {
      ...params.snapshot,
      products: nextProducts,
      stockMovements: adjustmentMovement
        ? [adjustmentMovement, ...params.snapshot.stockMovements]
        : params.snapshot.stockMovements,
    },
    conflict,
    adjustmentMovement,
  };
}

export function resolveRecordUuid(item: SyncQueueItem): string {
  if (item.entity === 'company') {
    return localIdToUuid('company', item.recordId);
  }
  return localIdToUuid(`${item.entity}:${item.companyId}`, item.recordId);
}

function extractSaleFromQueueItem(
  item: SyncQueueItem,
  snapshot: AppDatabaseSnapshot
): Sale | undefined {
  const payload = item.payloadSnapshot as { sale?: Sale } | Sale | undefined;
  if (payload && 'sale' in payload && payload.sale) {
    return payload.sale;
  }
  if (payload && 'itens' in payload && Array.isArray((payload as Sale).itens)) {
    return payload as Sale;
  }
  return snapshot.sales.find((s) => s.id === item.recordId && s.companyId === item.companyId);
}

function isInsufficientStockResult(result: SyncTransportResult): boolean {
  if (result.ok) return false;
  if (result.errorCode === 'INSUFFICIENT_STOCK') return true;
  if (Array.isArray(result.insufficientStockDetails) && result.insufficientStockDetails.length > 0) {
    return true;
  }
  if (Array.isArray(result.stockConflicts) && result.stockConflicts.length > 0) {
    return true;
  }
  return /estoque insuficiente/i.test(result.error || '');
}

async function resolveInsufficientStockItemsForSale(
  item: SyncQueueItem,
  sale: Sale,
  result: SyncTransportResult,
  transport: ISyncTransport
): Promise<Array<{ productId: string; productName: string; requestedQty: number; availableQty: number }>> {
  const consolidatedByProduct = new Map<string, { productName: string; requestedQty: number }>();
  for (const it of sale.itens) {
    const curr = consolidatedByProduct.get(it.productId);
    consolidatedByProduct.set(it.productId, {
      productName: it.productName,
      requestedQty: roundQuantity((curr?.requestedQty || 0) + it.quantidade),
    });
  }

  if (Array.isArray(result.insufficientStockDetails) && result.insufficientStockDetails.length > 0) {
    return result.insufficientStockDetails.map((d) => {
      const consolidated = consolidatedByProduct.get(d.productId);
      return {
        productId: d.productId,
        productName: d.productName || consolidated?.productName || 'Produto',
        requestedQty: roundQuantity(d.requestedQty ?? consolidated?.requestedQty ?? 0),
        availableQty: roundQuantity(Math.max(0, d.availableQty)),
      };
    });
  }

  if (Array.isArray(result.stockConflicts) && result.stockConflicts.length > 0) {
    return result.stockConflicts.map((c) => ({
      productId: c.productId,
      productName: c.productName,
      requestedQty: roundQuantity(c.requestedQty),
      availableQty: roundQuantity(Math.max(0, c.remoteAvailableQty)),
    }));
  }

  if (transport.getAvailableStock) {
    try {
      const stockMap = await transport.getAvailableStock(
        item.companyId,
        Array.from(consolidatedByProduct.keys())
      );
      const deficits: Array<{
        productId: string;
        productName: string;
        requestedQty: number;
        availableQty: number;
      }> = [];
      for (const [productId, info] of consolidatedByProduct.entries()) {
        const availableQty = roundQuantity(Math.max(0, stockMap[productId] ?? 0));
        if (availableQty < info.requestedQty) {
          deficits.push({
            productId,
            productName: info.productName,
            requestedQty: info.requestedQty,
            availableQty,
          });
        }
      }
      if (deficits.length > 0) {
        return deficits;
      }
    } catch {
      // Fallback para extração por mensagem caso consulta remota falhe
    }
  }

  const errMsg = result.error || '';
  const quotedName = /"([^"]+)"/.exec(errMsg)?.[1]?.trim().toLowerCase();
  const availMatch = /dispon[ií]vel:\s*([\d.,]+)/i.exec(errMsg);
  const parsedAvail = availMatch
    ? Math.max(0, roundQuantity(Number(availMatch[1].replace(',', '.')) || 0))
    : 0;

  const matched: Array<{
    productId: string;
    productName: string;
    requestedQty: number;
    availableQty: number;
  }> = [];

  for (const [productId, info] of consolidatedByProduct.entries()) {
    const normalizedName = info.productName.trim().toLowerCase();
    if (
      (quotedName && (normalizedName === quotedName || normalizedName.includes(quotedName))) ||
      (!quotedName && errMsg.toLowerCase().includes(normalizedName))
    ) {
      matched.push({
        productId,
        productName: info.productName,
        requestedQty: info.requestedQty,
        availableQty: parsedAvail,
      });
    }
  }

  if (matched.length > 0) {
    return matched;
  }

  return Array.from(consolidatedByProduct.entries()).map(([productId, info]) => ({
    productId,
    productName: info.productName,
    requestedQty: info.requestedQty,
    availableQty: parsedAvail,
  }));
}

function hasRecordedReconciliationMovement(
  snapshot: AppDatabaseSnapshot,
  queueItem: SyncQueueItem,
  companyId: string,
  productId: string,
  saleNumero?: number
): boolean {
  if (
    queueItem.stockConflicts?.some(
      (c) => c.productId === productId && Boolean(c.adjustmentMovementId)
    )
  ) {
    return true;
  }
  if (!saleNumero) return false;
  return snapshot.stockMovements.some(
    (m) =>
      m.companyId === companyId &&
      m.productId === productId &&
      m.tipo === 'AJUSTE' &&
      m.motivo.includes(`Venda #${saleNumero}`)
  );
}

function applySaleStockConflictsToSnapshot(params: {
  snapshot: AppDatabaseSnapshot;
  queueItem: SyncQueueItem;
  companyId: string;
  sale?: Sale;
  entries: Array<{
    productId: string;
    productName: string;
    requestedQty: number;
    availableQty: number;
  }>;
  nowIso: string;
}): {
  snapshot: AppDatabaseSnapshot;
  conflicts: SyncStockConflict[];
} {
  let nextSnapshot = params.snapshot;
  const appliedConflicts: SyncStockConflict[] = [];

  for (const entry of params.entries) {
    const alreadyRecorded = hasRecordedReconciliationMovement(
      nextSnapshot,
      params.queueItem,
      params.companyId,
      entry.productId,
      params.sale?.numero
    );

    if (alreadyRecorded) {
      // Garante saldo local não negativo mesmo em retries subsequentes, sem duplicar AJUSTE
      nextSnapshot = {
        ...nextSnapshot,
        products: nextSnapshot.products.map((p) =>
          p.id === entry.productId && p.companyId === params.companyId
            ? { ...p, estoqueAtual: Math.max(0, 0), updatedAt: params.nowIso }
            : p
        ),
      };
      const existingConflict = params.queueItem.stockConflicts?.find(
        (c) => c.productId === entry.productId
      );
      if (existingConflict) {
        appliedConflicts.push(existingConflict);
      }
      continue;
    }

    const res = resolveOfflineSaleStockConflict({
      snapshot: nextSnapshot,
      companyId: params.companyId,
      productId: entry.productId,
      productName: entry.productName,
      requestedQty: entry.requestedQty,
      remoteAvailableQty: entry.availableQty,
      saleId: params.sale?.id,
      saleNumero: params.sale?.numero,
      nowIso: params.nowIso,
    });
    nextSnapshot = res.snapshot;
    appliedConflicts.push(res.conflict);
  }

  return {
    snapshot: nextSnapshot,
    conflicts: appliedConflicts,
  };
}

/**
 * Executa um ciclo de sincronização offline-first usando um transporte injetado.
 * - Respeita ordem dependente e FIFO;
 * - Faz checkpoint em cada transição ('PROCESSING' -> 'COMPLETED' / 'ERROR');
 * - Reconcilia conflitos de estoque automaticamente no snapshot local sem perder vendas/receitas;
 * - Aplica backoff progressivo em falhas sem jamais descartar itens;
 * - Pausa imediatamente quando offline ou em falha de rede.
 */
export async function runSyncCycle(
  initialSnapshot: AppDatabaseSnapshot,
  transport: ISyncTransport,
  options: RunSyncCycleOptions = {}
): Promise<RunSyncCycleResult> {
  const nowFn = options.now || (() => Date.now());
  const isOnline = options.isOnline ?? true;

  let currentSnapshot: AppDatabaseSnapshot = {
    ...initialSnapshot,
    syncQueue: normalizeSyncQueue(initialSnapshot.syncQueue),
  };

  const checkpoint = (snap: AppDatabaseSnapshot): string | undefined => {
    if (!options.persistSnapshot) return undefined;
    const res = options.persistSnapshot(snap);
    return res.ok ? undefined : res.error || 'Falha ao persistir estado da fila.';
  };

  if (!isOnline) {
    const summary = getSyncQueueSummary(currentSnapshot.syncQueue, options.companyId);
    return {
      snapshot: currentSnapshot,
      status: 'OFFLINE',
      processedCount: 0,
      completedCount: 0,
      failedCount: 0,
      deduplicatedCount: 0,
      skippedBlockedCount: summary.pending + summary.error,
      pausedOffline: true,
      conflicts: [],
    };
  }

  let processedCount = 0;
  let completedCount = 0;
  let failedCount = 0;
  let deduplicatedCount = 0;
  let pausedOffline = false;
  let persistenceError: string | undefined;
  const conflicts: SyncStockConflict[] = [];
  const attemptedInThisCycle = new Set<string>();
  const syncedSaleIdsInCycle = new Set<string>(
    (currentSnapshot.syncQueue || [])
      .filter((q) => q.entity === 'sale' && getItemStatus(q) === 'COMPLETED')
      .map((q) => `${q.companyId}::${q.recordId}`)
  );

  const maxItems = options.maxItemsPerCycle ?? Number.POSITIVE_INFINITY;

  while (processedCount < maxItems) {
    const nowMs = nowFn();
    const nowIso = new Date(nowMs).toISOString();
    const queue = currentSnapshot.syncQueue || [];

    const nextItem = queue.find(
      (item) =>
        !attemptedInThisCycle.has(item.id) &&
        (options.companyId === undefined || item.companyId === options.companyId) &&
        isQueueItemEligible(item, queue, nowMs, {
          forceRetryErrors: options.forceRetryErrors,
          maxAttemptsBeforePause: options.maxAttemptsBeforePause,
        })
    );

    if (!nextItem) {
      break;
    }

    attemptedInThisCycle.add(nextItem.id);
    processedCount += 1;

    // 1. Marca em processamento e faz checkpoint antes da chamada remota (recuperável após crash)
    currentSnapshot = {
      ...currentSnapshot,
      syncQueue: (currentSnapshot.syncQueue || []).map((q) =>
        q.id === nextItem.id
          ? {
              ...q,
              status: 'PROCESSING' as SyncOperationStatus,
              lastAttemptAt: nowIso,
              updatedAt: nowIso,
            }
          : q
      ),
    };
    const prePersistErr = checkpoint(currentSnapshot);
    if (prePersistErr) {
      persistenceError = prePersistErr;
      break;
    }

    const txSaleId =
      nextItem.entity === 'transaction' ? extractTransactionSaleId(nextItem) : undefined;
    const saleAlreadySyncedInBatch = Boolean(
      txSaleId && syncedSaleIdsInCycle.has(`${nextItem.companyId}::${txSaleId}`)
    );

    const baseTransportContext: SyncTransportContext = {
      snapshot: currentSnapshot,
      resolvedRecordUuid: resolveRecordUuid(nextItem),
      resolvedCompanyUuid: localIdToUuid('company', nextItem.companyId),
      saleAlreadySyncedInBatch,
    };

    let result: SyncTransportResult;
    try {
      result = await transport.applyOperation(nextItem, baseTransportContext);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro inesperado no transporte de sincronização.';
      const looksLikeNetwork = /network|fetch|offline|timeout|econn|internet/i.test(msg);
      result = { ok: false, error: msg, isNetworkError: looksLikeNetwork };
    }

    let itemConflicts: SyncStockConflict[] = [];

    // 2. Se uma venda foi rejeitada por estoque insuficiente no servidor, reconcilia
    // o estoque local (sem permitir saldo negativo e registrando AJUSTE) e tenta reenviar com contexto de reconciliação.
    if (
      !result.ok &&
      nextItem.entity === 'sale' &&
      nextItem.operation === 'UPSERT' &&
      isInsufficientStockResult(result)
    ) {
      const saleObj = extractSaleFromQueueItem(nextItem, currentSnapshot);
      if (saleObj && saleObj.status === 'CONCLUIDA') {
        const conflictNowIso = new Date(nowFn()).toISOString();
        const insufficientEntries = await resolveInsufficientStockItemsForSale(
          nextItem,
          saleObj,
          result,
          transport
        );
        const reconciled = applySaleStockConflictsToSnapshot({
          snapshot: currentSnapshot,
          queueItem: nextItem,
          companyId: nextItem.companyId,
          sale: saleObj,
          entries: insufficientEntries,
          nowIso: conflictNowIso,
        });
        currentSnapshot = reconciled.snapshot;
        itemConflicts = reconciled.conflicts;

        if (itemConflicts.length > 0) {
          conflicts.push(...itemConflicts);
          currentSnapshot = {
            ...currentSnapshot,
            syncQueue: (currentSnapshot.syncQueue || []).map((q) =>
              q.id === nextItem.id ? { ...q, stockConflicts: itemConflicts } : q
            ),
          };
          const conflictPersistErr = checkpoint(currentSnapshot);
          if (conflictPersistErr) {
            persistenceError = conflictPersistErr;
            break;
          }

          try {
            const retryResult = await transport.applyOperation(nextItem, {
              ...baseTransportContext,
              snapshot: currentSnapshot,
              reconcileStockConflict: true,
              resolvedStockConflicts: itemConflicts,
            });
            result = retryResult;
          } catch (retryErr) {
            const msg =
              retryErr instanceof Error
                ? retryErr.message
                : 'Erro ao reconciliar venda com conflito de estoque.';
            const looksLikeNetwork = /network|fetch|offline|timeout|econn|internet/i.test(msg);
            result = { ok: false, error: msg, isNetworkError: looksLikeNetwork };
          }
        }
      }
    }

    // 3. Se uma movimentação manual de saída foi rejeitada por estoque insuficiente, impede saldo negativo silencioso
    if (
      !result.ok &&
      nextItem.entity === 'stock_movement' &&
      isInsufficientStockResult(result)
    ) {
      const movPayload = nextItem.payloadSnapshot as StockMovement | undefined;
      if (movPayload && movPayload.tipo === 'SAIDA') {
        const conflictNowIso = new Date(nowFn()).toISOString();
        const availQty =
          result.insufficientStockDetails?.find((d) => d.productId === movPayload.productId)
            ?.availableQty ?? 0;
        const reconciledMov = resolveOfflineSaleStockConflict({
          snapshot: currentSnapshot,
          companyId: nextItem.companyId,
          productId: movPayload.productId,
          productName: movPayload.productName,
          requestedQty: movPayload.quantidade,
          remoteAvailableQty: availQty,
          nowIso: conflictNowIso,
        });
        currentSnapshot = reconciledMov.snapshot;
        itemConflicts = [reconciledMov.conflict];
        conflicts.push(reconciledMov.conflict);
      }
    }

    const doneMs = nowFn();
    const doneIso = new Date(doneMs).toISOString();

    if (result.ok) {
      completedCount += 1;
      if (result.deduplicated) {
        deduplicatedCount += 1;
      }
      if (nextItem.entity === 'sale') {
        syncedSaleIdsInCycle.add(`${nextItem.companyId}::${nextItem.recordId}`);
      }

      if (result.stockConflicts && result.stockConflicts.length > 0) {
        const saleObj =
          nextItem.entity === 'sale'
            ? extractSaleFromQueueItem(nextItem, currentSnapshot)
            : undefined;
        const applied = applySaleStockConflictsToSnapshot({
          snapshot: currentSnapshot,
          queueItem: { ...nextItem, stockConflicts: itemConflicts.length > 0 ? itemConflicts : nextItem.stockConflicts },
          companyId: nextItem.companyId,
          sale: saleObj,
          entries: result.stockConflicts.map((c) => ({
            productId: c.productId,
            productName: c.productName,
            requestedQty: c.requestedQty,
            availableQty: c.remoteAvailableQty,
          })),
          nowIso: doneIso,
        });
        currentSnapshot = applied.snapshot;
        for (const c of applied.conflicts) {
          if (!itemConflicts.some((existing) => existing.productId === c.productId)) {
            itemConflicts.push(c);
            conflicts.push(c);
          }
        }
      }

      currentSnapshot = {
        ...currentSnapshot,
        syncQueue: (currentSnapshot.syncQueue || []).map((q) =>
          q.id === nextItem.id
            ? {
                ...q,
                status: 'COMPLETED' as SyncOperationStatus,
                completedAt: doneIso,
                updatedAt: doneIso,
                lastError: undefined,
                nextRetryAt: undefined,
                recoveredFromCrash: false,
                ...(itemConflicts.length > 0 ? { stockConflicts: itemConflicts } : {}),
              }
            : q
        ),
      };
      const postPersistErr = checkpoint(currentSnapshot);
      if (postPersistErr) {
        persistenceError = postPersistErr;
        break;
      }
    } else {
      failedCount += 1;
      const nextAttempts = (nextItem.attempts || 0) + 1;
      const delayMs = computeBackoffDelayMs(nextAttempts, options);
      const nextRetryAt = new Date(doneMs + delayMs).toISOString();

      currentSnapshot = {
        ...currentSnapshot,
        syncQueue: (currentSnapshot.syncQueue || []).map((q) =>
          q.id === nextItem.id
            ? {
                ...q,
                status: 'ERROR' as SyncOperationStatus,
                attempts: nextAttempts,
                lastAttemptAt: doneIso,
                nextRetryAt,
                updatedAt: doneIso,
                lastError: result.error || 'Falha ao sincronizar operação.',
                ...(itemConflicts.length > 0 ? { stockConflicts: itemConflicts } : {}),
              }
            : q
        ),
      };
      const errPersistErr = checkpoint(currentSnapshot);
      if (errPersistErr) {
        persistenceError = errPersistErr;
        break;
      }

      if (result.isNetworkError) {
        pausedOffline = true;
        break;
      }
    }
  }

  const finalSummary = getSyncQueueSummary(currentSnapshot.syncQueue, options.companyId);
  const skippedBlockedCount = finalSummary.pending + finalSummary.error;

  const status: SyncStatus = pausedOffline
    ? 'OFFLINE'
    : finalSummary.error > 0 && finalSummary.pending === 0
      ? 'ERROR'
      : finalSummary.pending + finalSummary.error + finalSummary.processing > 0
        ? 'PENDING'
        : 'SYNCED';

  return {
    snapshot: currentSnapshot,
    status,
    processedCount,
    completedCount,
    failedCount,
    deduplicatedCount,
    skippedBlockedCount,
    pausedOffline,
    conflicts,
    ...(persistenceError ? { persistenceError } : {}),
  };
}
