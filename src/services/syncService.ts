import {
  AppDatabaseSnapshot,
  SyncOperationIntent,
  SyncQueueItem,
  SyncStatus,
  SyncStockOperationMeta,
} from '../types/domain';
import { generateId } from '../utils/formatters';
import {
  buildDefaultIdempotencyKey,
  getSyncQueueSummary,
  ISyncTransport,
  recoverInterruptedSyncQueue,
  runSyncCycle,
  RunSyncCycleOptions,
  RunSyncCycleResult,
  SyncQueueSummary,
} from './syncEngine';

export interface SyncStateSummary {
  status: SyncStatus;
  isOnline: boolean;
  pendingCount: number;
  lastCheckedAt: string | null;
}

export interface CreateQueueItemOptions {
  id?: string;
  operationId?: string;
  idempotencyKey?: string;
  operationIntent?: SyncOperationIntent;
  cadastralFieldsOnly?: boolean;
  stockOperation?: SyncStockOperationMeta;
  payloadSnapshot?: unknown;
  dependsOn?: string[];
  sequence?: number;
  createdAt?: string;
}

export type RealtimeUnsubscribe = () => void;

/**
 * Gerencia a fila offline-first e prepara a assinatura Realtime por empresa.
 * Enquanto o app opera em modo local, registra alterações pendentes de forma não destrutiva
 * sem executar chamadas de rede.
 */
class SyncService {
  createQueueItem(
    companyId: string,
    entity: SyncQueueItem['entity'],
    operation: SyncQueueItem['operation'],
    recordId: string,
    payloadSummary: string,
    options?: CreateQueueItemOptions
  ): SyncQueueItem {
    const id = options?.id || generateId('sync');
    const now = options?.createdAt || new Date().toISOString();
    const idempotencyKey =
      options?.idempotencyKey ||
      buildDefaultIdempotencyKey({ id, companyId, entity, operation, recordId });

    return {
      id,
      operationId: options?.operationId || id,
      idempotencyKey,
      ...(options?.operationIntent ? { operationIntent: options.operationIntent } : {}),
      ...(options?.cadastralFieldsOnly !== undefined
        ? { cadastralFieldsOnly: options.cadastralFieldsOnly }
        : {}),
      ...(options?.stockOperation ? { stockOperation: options.stockOperation } : {}),
      companyId,
      entity,
      operation,
      recordId,
      payloadSummary,
      ...(options?.payloadSnapshot !== undefined
        ? { payloadSnapshot: options.payloadSnapshot }
        : {}),
      ...(options?.dependsOn && options.dependsOn.length > 0
        ? { dependsOn: options.dependsOn }
        : {}),
      ...(options?.sequence !== undefined ? { sequence: options.sequence } : {}),
      status: 'PENDING',
      createdAt: now,
      updatedAt: now,
      attempts: 0,
    };
  }

  getQueueSummary(queue: SyncQueueItem[] | undefined, companyId?: string): SyncQueueSummary {
    return getSyncQueueSummary(queue, companyId);
  }

  recoverInterrupted(
    snapshot: AppDatabaseSnapshot,
    nowIso?: string
  ): { snapshot: AppDatabaseSnapshot; recoveredCount: number } {
    return recoverInterruptedSyncQueue(snapshot, nowIso);
  }

  async processQueueWithTransport(
    snapshot: AppDatabaseSnapshot,
    transport: ISyncTransport,
    options?: RunSyncCycleOptions
  ): Promise<RunSyncCycleResult> {
    return runSyncCycle(snapshot, transport, options);
  }

  /**
   * Ponto de extensão para assinar canais Realtime filtrados por company_id no Supabase.
   */
  subscribeToCompanyChanges(
    _companyId: string,
    _onRemoteUpdate: () => void
  ): RealtimeUnsubscribe {
    return () => {
      // No-op em modo local
    };
  }

  computeStatus(
    isOnline: boolean,
    isRemoteConfigured: boolean,
    pendingCount: number,
    errorCount = 0
  ): SyncStatus {
    if (!isRemoteConfigured) return 'LOCAL_ONLY';
    if (!isOnline) return 'OFFLINE';
    if (errorCount > 0 && pendingCount === 0) return 'ERROR';
    if (pendingCount > 0 || errorCount > 0) return 'PENDING';
    return 'SYNCED';
  }
}

export const syncService = new SyncService();
