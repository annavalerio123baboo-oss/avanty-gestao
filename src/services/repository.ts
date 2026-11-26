import {
  createDemoSeedData,
  createPilotCantinhoSeedSlice,
  PILOT_COMPANY_ID,
} from '../data/seedData';
import { getSupabasePublicConfig } from '../lib/supabaseConfig';
import {
  AppDatabaseSnapshot,
  CashMovement,
  CashRegisterSession,
  CategoryRecord,
  Company,
  CompanyInvitation,
  CompanyMembership,
  CompanyOwnershipMeta,
  FinancialTransaction,
  IdentityAuditLog,
  Product,
  Sale,
  StockMovement,
  StorageDriverMode,
  SyncQueueItem,
  UserAccount,
} from '../types/domain';
import { generateId, generateNextAVTCode } from '../utils/formatters';
import { validateCompanyIdentityIntegrity } from '../utils/identityStore';
import {
  AVANTY_DEFAULT_COLORS,
  CANTINHO_TIA_FE_COLORS,
  normalizeHexColor,
  sanitizeLogoUrl,
} from '../utils/theme';
import { supabaseAdapter } from './supabaseRepository';
import { normalizeSyncQueue, recoverInterruptedSyncQueue } from './syncEngine';

const LEGACY_STORAGE_KEY = 'avanty_gestao_db_v1';
const META_STORAGE_KEY = 'avanty_gestao_meta_v2';
const AUTH_STORAGE_KEY = 'avanty_gestao_auth_v2';
const COMPANY_KEY_PREFIX = 'avanty_gestao_company_v2_';

interface StoredMeta {
  version: number;
  identityVersion?: number;
  activeCompanyId: string;
  companies: Company[];
  pilotCantinhoSeeded?: boolean;
}

interface StoredAuthRegistry {
  identityVersion: number;
  userAccounts: UserAccount[];
  globalAuditLogs: IdentityAuditLog[];
}

export const DEFAULT_CATEGORY_NAMES = [
  'Mercearia',
  'Bebidas',
  'Hortifruti',
  'Laticínios',
  'Açougue & Frios',
  'Padaria',
  'Limpeza',
  'Higiene',
] as const;

interface StoredCompanyPartition {
  companyId: string;
  avtCounter: number;
  cashControlEnabled?: boolean;
  ownershipMeta?: CompanyOwnershipMeta;
  companyMemberships?: CompanyMembership[];
  companyInvitations?: CompanyInvitation[];
  identityAuditLogs?: IdentityAuditLog[];
  categories?: CategoryRecord[];
  products: Product[];
  stockMovements: StockMovement[];
  sales: Sale[];
  transactions: FinancialTransaction[];
  cashSessions?: CashRegisterSession[];
  cashMovements?: CashMovement[];
  syncQueue?: SyncQueueItem[];
}

function getCompanyStorageKey(companyId: string): string {
  return `${COMPANY_KEY_PREFIX}${companyId}`;
}

function extractMaxAvtNumber(
  products: Product[],
  movements: StockMovement[],
  storedCounter = 0
): number {
  let maxNum = storedCounter;
  for (const p of products) {
    const m = /^AVT-(\d+)$/i.exec((p.codigoAvt || '').trim());
    if (m) {
      const n = parseInt(m[1], 10);
      if (!Number.isNaN(n) && n > maxNum) maxNum = n;
    }
  }
  for (const mov of movements) {
    const m = /^AVT-(\d+)$/i.exec((mov.codigoBarras || '').trim());
    if (m) {
      const n = parseInt(m[1], 10);
      if (!Number.isNaN(n) && n > maxNum) maxNum = n;
    }
  }
  return maxNum;
}

function normalizeCompanyBranding(company: Company): Company {
  const isCantinho =
    company.id === PILOT_COMPANY_ID ||
    company.nomeFantasia.toLowerCase().includes('cantinho da tia fê') ||
    company.nomeFantasia.toLowerCase().includes('cantinho da tia fe');

  if (!company.branding) {
    if (!isCantinho) return company;
    return {
      ...company,
      branding: {
        nomeComercial: company.nomeFantasia || 'Cantinho da Tia Fê',
        presetId: 'cantinho_tia_fe',
        colors: { ...CANTINHO_TIA_FE_COLORS },
      },
    };
  }

  const defaults =
    company.branding.presetId === 'cantinho_tia_fe'
      ? CANTINHO_TIA_FE_COLORS
      : AVANTY_DEFAULT_COLORS;

  return {
    ...company,
    branding: {
      nomeComercial: (company.branding.nomeComercial || company.nomeFantasia).trim(),
      logoUrl: sanitizeLogoUrl(company.branding.logoUrl),
      presetId: company.branding.presetId || 'custom',
      colors: {
        primary: normalizeHexColor(company.branding.colors?.primary || '', defaults.primary),
        soft: normalizeHexColor(company.branding.colors?.soft || '', defaults.soft),
        accent: normalizeHexColor(company.branding.colors?.accent || '', defaults.accent),
        background: normalizeHexColor(company.branding.colors?.background || '', defaults.background),
        text: normalizeHexColor(company.branding.colors?.text || '', defaults.text),
      },
      updatedAt: company.branding.updatedAt,
    },
  };
}

function normalizeSnapshot(rawSnapshot: AppDatabaseSnapshot): AppDatabaseSnapshot {
  const companies = (Array.isArray(rawSnapshot.companies) ? rawSnapshot.companies : []).map(
    normalizeCompanyBranding
  );
  const validCompanyIds = new Set(companies.map((c) => c.id));
  const activeCompanyId = validCompanyIds.has(rawSnapshot.activeCompanyId)
    ? rawSnapshot.activeCompanyId
    : companies[0]?.id || '';

  const codesByCompany = new Map<string, string[]>();
  const rawProducts = Array.isArray(rawSnapshot.products) ? rawSnapshot.products : [];
  rawProducts.forEach((p) => {
    if (p.companyId && p.codigoAvt) {
      const list = codesByCompany.get(p.companyId) || [];
      list.push(p.codigoAvt);
      codesByCompany.set(p.companyId, list);
    }
  });

  const products: Product[] = rawProducts
    .filter((p) => validCompanyIds.has(p.companyId))
    .map((p) => {
      const list = codesByCompany.get(p.companyId) || [];
      const avt = p.codigoAvt || generateNextAVTCode(list);
      if (!p.codigoAvt) {
        list.push(avt);
        codesByCompany.set(p.companyId, list);
      }
      return {
        ...p,
        codigoAvt: avt,
        codigoBarras: (p.codigoBarras || '').trim(),
        tipoIdentificacao: p.tipoIdentificacao || (p.codigoBarras ? 'EAN' : 'AVT'),
        ativo: p.ativo !== false,
      };
    });

  const rawCategories = Array.isArray(rawSnapshot.categories) ? rawSnapshot.categories : [];
  const categories: CategoryRecord[] = rawCategories.filter((c) => validCompanyIds.has(c.companyId));
  const existingCatKeys = new Set(
    categories.map((c) => `${c.companyId}::${c.nome.trim().toLowerCase()}`)
  );

  for (const comp of companies) {
    for (const defaultName of DEFAULT_CATEGORY_NAMES) {
      const key = `${comp.id}::${defaultName.toLowerCase()}`;
      if (!existingCatKeys.has(key)) {
        existingCatKeys.add(key);
        categories.push({
          id: generateId('cat'),
          companyId: comp.id,
          nome: defaultName,
          ativa: true,
          createdAt: comp.createdAt || new Date().toISOString(),
        });
      }
    }
  }

  // Garante categoria correspondente para produtos existentes e vincula categoryId quando ausente
  const categoryLookup = new Map<string, CategoryRecord>();
  for (const cat of categories) {
    categoryLookup.set(`${cat.companyId}::${cat.nome.trim().toLowerCase()}`, cat);
  }

  const normalizedProducts: Product[] = products.map((p) => {
    const catName = (p.categoria || 'Mercearia').trim();
    const key = `${p.companyId}::${catName.toLowerCase()}`;
    let matchedCat = categoryLookup.get(key);
    if (!matchedCat) {
      matchedCat = {
        id: generateId('cat'),
        companyId: p.companyId,
        nome: catName,
        ativa: true,
        createdAt: p.updatedAt || new Date().toISOString(),
      };
      categories.push(matchedCat);
      categoryLookup.set(key, matchedCat);
    }
    return {
      ...p,
      categoryId: p.categoryId || matchedCat.id,
    };
  });

  const stockMovements = (Array.isArray(rawSnapshot.stockMovements)
    ? rawSnapshot.stockMovements
    : []
  ).filter((m) => validCompanyIds.has(m.companyId));

  const sales = (Array.isArray(rawSnapshot.sales) ? rawSnapshot.sales : []).filter((s) =>
    validCompanyIds.has(s.companyId)
  );

  const transactions = (Array.isArray(rawSnapshot.transactions)
    ? rawSnapshot.transactions
    : []
  ).filter((t) => validCompanyIds.has(t.companyId));

  const cashSessions = (Array.isArray(rawSnapshot.cashSessions)
    ? rawSnapshot.cashSessions
    : []
  ).filter((cs) => validCompanyIds.has(cs.companyId));

  const cashMovements = (Array.isArray(rawSnapshot.cashMovements)
    ? rawSnapshot.cashMovements
    : []
  ).filter((cm) => validCompanyIds.has(cm.companyId));

  const syncQueue = normalizeSyncQueue(
    (Array.isArray(rawSnapshot.syncQueue) ? rawSnapshot.syncQueue : []).filter((q) =>
      validCompanyIds.has(q.companyId)
    )
  );

  const userAccounts: UserAccount[] = (
    Array.isArray(rawSnapshot.userAccounts) ? rawSnapshot.userAccounts : []
  ).filter(
    (u): u is UserAccount =>
      Boolean(
        u &&
          typeof u.id === 'string' &&
          typeof u.email === 'string' &&
          u.passwordDigest &&
          typeof u.passwordDigest.hash === 'string' &&
          typeof u.passwordDigest.salt === 'string'
      )
  );

  const companyMemberships: CompanyMembership[] = (
    Array.isArray(rawSnapshot.companyMemberships) ? rawSnapshot.companyMemberships : []
  ).filter((m) => m && validCompanyIds.has(m.companyId));

  const companyInvitations: CompanyInvitation[] = (
    Array.isArray(rawSnapshot.companyInvitations) ? rawSnapshot.companyInvitations : []
  ).filter(
    (inv) =>
      inv &&
      typeof inv.id === 'string' &&
      typeof inv.tokenHash === 'string' &&
      validCompanyIds.has(inv.companyId)
  );

  const identityAuditLogs: IdentityAuditLog[] = (
    Array.isArray(rawSnapshot.identityAuditLogs) ? rawSnapshot.identityAuditLogs : []
  ).filter((l) => l && (!l.companyId || validCompanyIds.has(l.companyId)));

  const avtCounters: Record<string, number> = {};
  const cashControlEnabledByCompany: Record<string, boolean> = {};
  for (const comp of companies) {
    const compProds = normalizedProducts.filter((p) => p.companyId === comp.id);
    const compMovs = stockMovements.filter((m) => m.companyId === comp.id);
    const prevCounter = rawSnapshot.avtCounters?.[comp.id] || 0;
    avtCounters[comp.id] = extractMaxAvtNumber(compProds, compMovs, prevCounter);
    cashControlEnabledByCompany[comp.id] =
      rawSnapshot.cashControlEnabledByCompany?.[comp.id] !== false;
  }

  const baseSnapshotForIdentity: AppDatabaseSnapshot = {
    version: 2,
    identityVersion: rawSnapshot.identityVersion,
    activeCompanyId,
    avtCounters,
    cashControlEnabledByCompany,
    companies,
    categories,
    products: normalizedProducts,
    stockMovements,
    sales,
    transactions,
    cashSessions,
    cashMovements,
    syncQueue,
    userAccounts,
    companyMemberships,
    companyInvitations,
    companyOwnershipByCompany: rawSnapshot.companyOwnershipByCompany || {},
    identityAuditLogs,
  };

  const companyOwnershipByCompany: Record<string, CompanyOwnershipMeta> = {};
  for (const comp of companies) {
    const rawMeta = rawSnapshot.companyOwnershipByCompany?.[comp.id];
    // Dados pré-existentes sem identityVersion não podem ser convertidos automaticamente em UNCLAIMED_NEW
    const effectiveOwnershipMap =
      !rawSnapshot.identityVersion && rawMeta?.status === 'UNCLAIMED_NEW'
        ? { ...baseSnapshotForIdentity.companyOwnershipByCompany, [comp.id]: undefined as unknown as CompanyOwnershipMeta }
        : baseSnapshotForIdentity.companyOwnershipByCompany;

    companyOwnershipByCompany[comp.id] = validateCompanyIdentityIntegrity(
      {
        ...baseSnapshotForIdentity,
        companyOwnershipByCompany: effectiveOwnershipMap,
      },
      comp.id
    );
  }

  return {
    ...baseSnapshotForIdentity,
    identityVersion: rawSnapshot.identityVersion ?? 1,
    companyOwnershipByCompany,
  };
}

export interface StorageLike {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface LoadSnapshotResult {
  snapshot: AppDatabaseSnapshot;
  error?: string;
}

export interface ResetSnapshotResult {
  ok: boolean;
  snapshot?: AppDatabaseSnapshot;
  error?: string;
}

function classifyStorageError(err: unknown, phase: 'read' | 'write' = 'write'): string {
  const errName =
    err && typeof err === 'object' && 'name' in err ? String((err as { name: unknown }).name) : '';
  const errCode =
    err && typeof err === 'object' && 'code' in err ? Number((err as { code: unknown }).code) : 0;

  if (
    errName === 'QuotaExceededError' ||
    errName === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    errCode === 22 ||
    errCode === 1014
  ) {
    return 'Espaço de armazenamento local (localStorage) esgotado. Exporte um backup JSON ou remova logotipos grandes antes de continuar.';
  }
  if (errName === 'SecurityError') {
    return phase === 'read'
      ? 'O navegador bloqueou o acesso ao armazenamento local. Verifique as permissões de armazenamento ou evite navegação privada restrita.'
      : 'O navegador bloqueou a gravação no armazenamento local. Verifique as permissões de armazenamento ou evite navegação privada restrita.';
  }
  if (err instanceof SyntaxError && phase === 'read') {
    return 'Os dados salvos no armazenamento local estão corrompidos ou inválidos. Exporte um backup ou restaure os dados demonstrativos.';
  }
  if (phase === 'read') {
    return err instanceof Error && err.message
      ? `Falha ao ler no armazenamento local: ${err.message}`
      : 'Não foi possível ler os dados no armazenamento local do navegador.';
  }
  return err instanceof Error && err.message
    ? `Falha ao gravar no armazenamento local: ${err.message}`
    : 'Não foi possível salvar os dados no armazenamento local do navegador.';
}

export function persistSnapshotToStorage(
  storage: StorageLike,
  snapshot: AppDatabaseSnapshot,
  options?: { removeKeysAfterSuccess?: string[] }
): { ok: boolean; error?: string } {
  const previousValues = new Map<string, string | null>();
  try {
    const normalized = normalizeSnapshot(snapshot);
    const validIds = new Set(normalized.companies.map((c) => c.id));

    const meta: StoredMeta = {
      version: 2,
      identityVersion: normalized.identityVersion ?? 1,
      activeCompanyId: normalized.activeCompanyId,
      companies: normalized.companies,
      pilotCantinhoSeeded: true,
    };

    const authRegistry: StoredAuthRegistry = {
      identityVersion: normalized.identityVersion ?? 1,
      userAccounts: normalized.userAccounts || [],
      globalAuditLogs: (normalized.identityAuditLogs || []).filter((l) => !l.companyId),
    };

    const pendingWrites: Array<{ key: string; value: string }> = [
      { key: META_STORAGE_KEY, value: JSON.stringify(meta) },
      { key: AUTH_STORAGE_KEY, value: JSON.stringify(authRegistry) },
    ];

    for (const comp of normalized.companies) {
      const partition: StoredCompanyPartition = {
        companyId: comp.id,
        avtCounter: normalized.avtCounters?.[comp.id] || 0,
        cashControlEnabled: normalized.cashControlEnabledByCompany?.[comp.id] !== false,
        ownershipMeta: normalized.companyOwnershipByCompany?.[comp.id],
        companyMemberships: (normalized.companyMemberships || []).filter(
          (m) => m.companyId === comp.id
        ),
        companyInvitations: (normalized.companyInvitations || []).filter(
          (inv) => inv.companyId === comp.id
        ),
        identityAuditLogs: (normalized.identityAuditLogs || []).filter(
          (l) => l.companyId === comp.id
        ),
        categories: (normalized.categories || []).filter((c) => c.companyId === comp.id),
        products: normalized.products.filter((p) => p.companyId === comp.id),
        stockMovements: normalized.stockMovements.filter((m) => m.companyId === comp.id),
        sales: normalized.sales.filter((s) => s.companyId === comp.id),
        transactions: normalized.transactions.filter((t) => t.companyId === comp.id),
        cashSessions: (normalized.cashSessions || []).filter((cs) => cs.companyId === comp.id),
        cashMovements: (normalized.cashMovements || []).filter((cm) => cm.companyId === comp.id),
        syncQueue: (normalized.syncQueue || []).filter((q) => q.companyId === comp.id),
      };
      pendingWrites.push({
        key: getCompanyStorageKey(comp.id),
        value: JSON.stringify(partition),
      });
    }

    // Guarda estado anterior para rollback caso ocorra erro no meio da gravação (ex: QuotaExceededError)
    for (const entry of pendingWrites) {
      previousValues.set(entry.key, storage.getItem(entry.key));
    }

    for (const entry of pendingWrites) {
      storage.setItem(entry.key, entry.value);
    }

    // Remove chaves órfãs somente após todas as gravações terem sucesso
    const existingKeys: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (key) existingKeys.push(key);
    }
    for (const key of existingKeys) {
      if (key.startsWith(COMPANY_KEY_PREFIX)) {
        const compId = key.slice(COMPANY_KEY_PREFIX.length);
        if (!validIds.has(compId)) {
          if (!previousValues.has(key)) {
            previousValues.set(key, storage.getItem(key));
          }
          storage.removeItem(key);
        }
      }
    }

    if (options?.removeKeysAfterSuccess) {
      for (const extraKey of options.removeKeysAfterSuccess) {
        const existingVal = storage.getItem(extraKey);
        if (existingVal !== null) {
          if (!previousValues.has(extraKey)) {
            previousValues.set(extraKey, existingVal);
          }
          storage.removeItem(extraKey);
        }
      }
    }

    return { ok: true };
  } catch (err) {
    // Tenta restaurar valores anteriores para evitar metadados e partições inconsistentes
    for (const [key, prevVal] of previousValues.entries()) {
      try {
        if (prevVal === null) {
          storage.removeItem(key);
        } else {
          storage.setItem(key, prevVal);
        }
      } catch {
        // Ignora falha secundária de rollback
      }
    }

    const message = classifyStorageError(err, 'write');
    console.error('Falha ao salvar dados locais:', err);
    return { ok: false, error: message };
  }
}

export function loadSnapshotFromStorage(storage: StorageLike | null): LoadSnapshotResult {
  if (!storage) {
    return {
      snapshot: normalizeSnapshot(createDemoSeedData()),
      error: 'Armazenamento local (localStorage) indisponível neste ambiente.',
    };
  }

  try {
    // 1. Tenta carregar estrutura particionada v2
    const metaRaw = storage.getItem(META_STORAGE_KEY);
    if (metaRaw) {
      const meta = JSON.parse(metaRaw) as StoredMeta;
      if (meta && Array.isArray(meta.companies) && meta.companies.length > 0) {
        const authRaw = storage.getItem(AUTH_STORAGE_KEY);
        const parsedAuth = authRaw ? (JSON.parse(authRaw) as StoredAuthRegistry) : null;
        const userAccounts: UserAccount[] = Array.isArray(parsedAuth?.userAccounts)
          ? parsedAuth.userAccounts
          : [];
        const identityAuditLogs: IdentityAuditLog[] = Array.isArray(parsedAuth?.globalAuditLogs)
          ? [...parsedAuth.globalAuditLogs]
          : [];
        const companyMemberships: CompanyMembership[] = [];
        const companyInvitations: CompanyInvitation[] = [];
        const companyOwnershipByCompany: Record<string, CompanyOwnershipMeta> = {};

        const categories: CategoryRecord[] = [];
        const products: Product[] = [];
        const stockMovements: StockMovement[] = [];
        const sales: Sale[] = [];
        const transactions: FinancialTransaction[] = [];
        const cashSessions: CashRegisterSession[] = [];
        const cashMovements: CashMovement[] = [];
        const syncQueue: SyncQueueItem[] = [];
        const avtCounters: Record<string, number> = {};
        const cashControlEnabledByCompany: Record<string, boolean> = {};
        const partitionErrors: string[] = [];

        for (const comp of meta.companies) {
          const partRaw = storage.getItem(getCompanyStorageKey(comp.id));
          if (partRaw) {
            try {
              const part = JSON.parse(partRaw) as StoredCompanyPartition;
              if (part.ownershipMeta) {
                companyOwnershipByCompany[comp.id] = {
                  ...part.ownershipMeta,
                  companyId: comp.id,
                };
              }
              if (Array.isArray(part.companyMemberships)) {
                companyMemberships.push(
                  ...part.companyMemberships.map((m) => ({ ...m, companyId: comp.id }))
                );
              }
              if (Array.isArray(part.companyInvitations)) {
                companyInvitations.push(
                  ...part.companyInvitations.map((inv) => ({ ...inv, companyId: comp.id }))
                );
              }
              if (Array.isArray(part.identityAuditLogs)) {
                identityAuditLogs.push(
                  ...part.identityAuditLogs.map((l) => ({ ...l, companyId: comp.id }))
                );
              }
              if (Array.isArray(part.categories)) {
                categories.push(...part.categories.map((c) => ({ ...c, companyId: comp.id })));
              }
              if (Array.isArray(part.products)) {
                products.push(...part.products.map((p) => ({ ...p, companyId: comp.id })));
              }
              if (Array.isArray(part.stockMovements)) {
                stockMovements.push(
                  ...part.stockMovements.map((m) => ({ ...m, companyId: comp.id }))
                );
              }
              if (Array.isArray(part.sales)) {
                sales.push(...part.sales.map((s) => ({ ...s, companyId: comp.id })));
              }
              if (Array.isArray(part.transactions)) {
                transactions.push(
                  ...part.transactions.map((t) => ({ ...t, companyId: comp.id }))
                );
              }
              if (Array.isArray(part.cashSessions)) {
                cashSessions.push(
                  ...part.cashSessions.map((cs) => ({ ...cs, companyId: comp.id }))
                );
              }
              if (Array.isArray(part.cashMovements)) {
                cashMovements.push(
                  ...part.cashMovements.map((cm) => ({ ...cm, companyId: comp.id }))
                );
              }
              if (Array.isArray(part.syncQueue)) {
                syncQueue.push(...part.syncQueue.map((q) => ({ ...q, companyId: comp.id })));
              }
              avtCounters[comp.id] = typeof part.avtCounter === 'number' ? part.avtCounter : 0;
              cashControlEnabledByCompany[comp.id] = part.cashControlEnabled !== false;
            } catch (partErr) {
              console.error(`Falha ao ler partição da empresa ${comp.id}:`, partErr);
              partitionErrors.push(comp.nomeFantasia || comp.id);
            }
          }
        }

        const rawNormalizedLoaded = normalizeSnapshot({
          version: 2,
          identityVersion: meta.identityVersion,
          activeCompanyId: meta.activeCompanyId,
          avtCounters,
          cashControlEnabledByCompany,
          companies: meta.companies,
          categories,
          products,
          stockMovements,
          sales,
          transactions,
          cashSessions,
          cashMovements,
          syncQueue,
          userAccounts,
          companyMemberships,
          companyInvitations,
          companyOwnershipByCompany,
          identityAuditLogs,
        });

        const recovery = recoverInterruptedSyncQueue(rawNormalizedLoaded);
        const normalizedLoaded = recovery.snapshot;
        if (recovery.recoveredCount > 0 || !meta.identityVersion) {
          persistSnapshotToStorage(storage, normalizedLoaded);
        }

        if (partitionErrors.length > 0) {
          return {
            snapshot: normalizedLoaded,
            error: `Alguns dados locais da(s) empresa(s) ${partitionErrors.join(', ')} estão corrompidos e não puderam ser lidos integralmente.`,
          };
        }

        // Se o navegador já tinha dados salvos antes da empresa piloto Cantinho da Tia Fê,
        // adiciona a empresa piloto uma única vez de forma não destrutiva sem apagar nada existente.
        const hasPilot = normalizedLoaded.companies.some(
          (c) =>
            c.id === PILOT_COMPANY_ID ||
            c.nomeFantasia.toLowerCase().includes('cantinho da tia f')
        );

        if (!meta.pilotCantinhoSeeded && !hasPilot) {
          const pilotSlice = createPilotCantinhoSeedSlice();
          const merged = normalizeSnapshot({
            ...normalizedLoaded,
            activeCompanyId: pilotSlice.company.id,
            companies: [pilotSlice.company, ...normalizedLoaded.companies],
            products: [...pilotSlice.products, ...normalizedLoaded.products],
            stockMovements: [...pilotSlice.stockMovements, ...normalizedLoaded.stockMovements],
            sales: [...pilotSlice.sales, ...normalizedLoaded.sales],
            transactions: [...pilotSlice.transactions, ...normalizedLoaded.transactions],
            companyOwnershipByCompany: {
              ...(normalizedLoaded.companyOwnershipByCompany || {}),
              [pilotSlice.company.id]: {
                companyId: pilotSlice.company.id,
                status: 'UNCLAIMED_NEW',
              },
            },
          });
          const saveRes = persistSnapshotToStorage(storage, merged);
          if (!saveRes.ok) {
            return {
              snapshot: normalizedLoaded,
              error: saveRes.error,
            };
          }
          return { snapshot: merged };
        }

        return { snapshot: normalizedLoaded };
      }
    }

    // 2. Migra dados legados v1 caso existam
    const legacyRaw = storage.getItem(LEGACY_STORAGE_KEY);
    if (legacyRaw) {
      const parsed = JSON.parse(legacyRaw) as AppDatabaseSnapshot;
      if (parsed && Array.isArray(parsed.companies) && parsed.companies.length > 0) {
        const normalized = recoverInterruptedSyncQueue(normalizeSnapshot(parsed)).snapshot;
        const saveRes = persistSnapshotToStorage(storage, normalized);
        if (!saveRes.ok) {
          return {
            snapshot: normalized,
            error: saveRes.error,
          };
        }
        return { snapshot: normalized };
      }
    }

    // 3. Primeira execução: inicializa com dados demonstrativos
    const initial = normalizeSnapshot(createDemoSeedData());
    const saveRes = persistSnapshotToStorage(storage, initial);
    if (!saveRes.ok) {
      return {
        snapshot: initial,
        error: saveRes.error,
      };
    }
    return { snapshot: initial };
  } catch (err) {
    const message = classifyStorageError(err, 'read');
    console.error('Falha ao carregar dados locais:', err);
    // Não sobrescreve o armazenamento local em caso de erro de leitura/corrupção,
    // preservando os registros existentes e exibindo alerta ao usuário.
    return {
      snapshot: normalizeSnapshot(createDemoSeedData()),
      error: message,
    };
  }
}

export function resetDemoSnapshotInStorage(storage: StorageLike | null): ResetSnapshotResult {
  if (!storage) {
    return {
      ok: false,
      error: 'Armazenamento local (localStorage) indisponível neste ambiente.',
    };
  }

  const fresh = normalizeSnapshot(createDemoSeedData());
  // Grava o novo snapshot e só remove partições antigas e chave legada após sucesso total.
  // Se qualquer etapa falhar, persistSnapshotToStorage executa rollback completo.
  const saveRes = persistSnapshotToStorage(storage, fresh, {
    removeKeysAfterSuccess: [LEGACY_STORAGE_KEY],
  });
  if (!saveRes.ok) {
    return {
      ok: false,
      error: saveRes.error || 'Não foi possível restaurar os dados demonstrativos.',
    };
  }

  return {
    ok: true,
    snapshot: fresh,
  };
}

/**
 * Contrato abstrato de persistência do AVANTY GESTÃO.
 * Permite substituir facilmente o armazenamento local (localStorage particionado por empresa)
 * por uma API REST, PostgreSQL, Supabase ou Firebase Firestore no futuro.
 */
export interface IGestaoRepository {
  readonly driverName: string;
  loadSnapshot(): LoadSnapshotResult;
  saveSnapshot(snapshot: AppDatabaseSnapshot): { ok: boolean; error?: string };
  resetToDemo(): ResetSnapshotResult;
  exportBackupJson(companyId?: string): string;
}

/**
 * Gera um backup JSON estritamente isolado por empresa (multi-tenant safe),
 * removendo completamente hashes de senha, PIN, chaves de recuperação,
 * tokens de convite e dados pertencentes a outras empresas.
 */
export function exportSafeCompanyBackupJson(
  snapshot: AppDatabaseSnapshot,
  companyId: string
): string {
  const company = snapshot.companies.find((c) => c.id === companyId);
  if (!company) {
    throw new Error('Empresa não encontrada para exportação segura de backup.');
  }

  const accountById = new Map((snapshot.userAccounts || []).map((u) => [u.id, u]));
  const memberships = (snapshot.companyMemberships || [])
    .filter((m) => m.companyId === companyId)
    .map((m) => {
      const account = accountById.get(m.userId);
      return {
        membershipId: m.id,
        userId: m.userId,
        nome: account?.nome || 'Usuário',
        email: account?.email || '',
        papel: m.papel,
        isOriginalOwner: m.isOriginalOwner,
        permissions: m.permissions,
        ativo: m.ativo && (account ? account.ativo : true),
        createdAt: m.createdAt,
        updatedAt: m.updatedAt,
      };
    });

  const invitations = (snapshot.companyInvitations || [])
    .filter((inv) => inv.companyId === companyId)
    .map((inv) => ({
      id: inv.id,
      email: inv.email,
      papel: inv.papel,
      status: inv.status,
      expiresAt: inv.expiresAt,
      createdAt: inv.createdAt,
    }));

  const safePayload = {
    exportFormat: 'AVANTY_TENANT_SAFE_BACKUP_V1',
    exportedAt: new Date().toISOString(),
    company,
    ownershipMeta: snapshot.companyOwnershipByCompany?.[companyId] || null,
    cashControlEnabled: snapshot.cashControlEnabledByCompany?.[companyId] !== false,
    avtCounter: snapshot.avtCounters?.[companyId] || 0,
    categories: (snapshot.categories || []).filter((c) => c.companyId === companyId),
    products: snapshot.products.filter((p) => p.companyId === companyId),
    stockMovements: snapshot.stockMovements.filter((m) => m.companyId === companyId),
    sales: snapshot.sales.filter((s) => s.companyId === companyId),
    transactions: snapshot.transactions.filter((t) => t.companyId === companyId),
    cashSessions: (snapshot.cashSessions || []).filter((cs) => cs.companyId === companyId),
    cashMovements: (snapshot.cashMovements || []).filter((cm) => cm.companyId === companyId),
    memberships,
    invitations,
    auditLogs: (snapshot.identityAuditLogs || []).filter((l) => l.companyId === companyId),
  };

  return JSON.stringify(safePayload, null, 2);
}

function getSafeLocalStorage(): { storage: StorageLike | null; error?: string } {
  if (typeof window === 'undefined') {
    return {
      storage: null,
      error: 'Armazenamento local (localStorage) indisponível neste ambiente.',
    };
  }
  try {
    const storage = window.localStorage;
    if (!storage) {
      return {
        storage: null,
        error: 'Armazenamento local (localStorage) indisponível neste navegador.',
      };
    }
    return { storage };
  } catch (err) {
    return { storage: null, error: classifyStorageError(err, 'read') };
  }
}

class LocalStorageGestaoRepository implements IGestaoRepository {
  public readonly driverName = 'LocalStorage Particionado por Empresa';

  loadSnapshot(): LoadSnapshotResult {
    const { storage, error } = getSafeLocalStorage();
    if (!storage) {
      return {
        snapshot: normalizeSnapshot(createDemoSeedData()),
        error,
      };
    }
    return loadSnapshotFromStorage(storage);
  }

  saveSnapshot(snapshot: AppDatabaseSnapshot): { ok: boolean; error?: string } {
    const { storage, error } = getSafeLocalStorage();
    if (!storage) {
      return {
        ok: false,
        error: error || 'Armazenamento local (localStorage) indisponível neste ambiente.',
      };
    }
    return persistSnapshotToStorage(storage, snapshot);
  }

  resetToDemo(): ResetSnapshotResult {
    const { storage, error } = getSafeLocalStorage();
    if (!storage) {
      return {
        ok: false,
        error: error || 'Armazenamento local (localStorage) indisponível neste ambiente.',
      };
    }
    return resetDemoSnapshotInStorage(storage);
  }

  exportBackupJson(companyId?: string): string {
    const snap = this.loadSnapshot().snapshot;
    const targetId = companyId || snap.activeCompanyId;
    if (!targetId) {
      return JSON.stringify({ exportFormat: 'AVANTY_TENANT_SAFE_BACKUP_V1', exportedAt: new Date().toISOString() }, null, 2);
    }
    return exportSafeCompanyBackupJson(snap, targetId);
  }
}

export const gestaoRepository: IGestaoRepository = new LocalStorageGestaoRepository();

/**
 * Fábrica preparatória de repositórios para alternar futuramente entre modo local e Supabase.
 * Como nenhuma conexão remota está habilitada ainda, retorna com segurança o repositório local offline.
 */
export function createGestaoRepository(mode: StorageDriverMode = 'local'): IGestaoRepository {
  if (mode === 'supabase' && supabaseAdapter.isConnected) {
    // Ponto de extensão futuro: retornar adaptador remoto sincronizado quando conectado
    return gestaoRepository;
  }
  return gestaoRepository;
}

export function getStorageDriverStatus() {
  const supabaseConfig = getSupabasePublicConfig();
  return {
    mode: 'local' as StorageDriverMode,
    remoteAdapterReady: true,
    isRemoteConfigured: supabaseConfig.isConfigured,
    isRemoteConnected: supabaseAdapter.isConnected,
    reason: supabaseConfig.reasonIfDisabled,
  };
}
