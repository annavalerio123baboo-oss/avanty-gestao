import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  AUTH_SESSION_STORAGE_KEY,
  isPinShortcutAllowed,
  validateSessionLifecycle,
} from '../services/authService';
import {
  createGestaoRepository,
  DEFAULT_CATEGORY_NAMES,
  exportSafeCompanyBackupJson,
  getStorageDriverStatus,
} from '../services/repository';
import { syncService } from '../services/syncService';
import {
  AppDatabaseSnapshot,
  AuthSessionState,
  CashMovement,
  CashRegisterSession,
  CategoryRecord,
  Company,
  CompanyBranding,
  CompanyInvitation,
  CompanyMembership,
  CompanyOwnershipMeta,
  CompanyUserPermissions,
  FinancialTransaction,
  IdentityAuditLog,
  PaymentMethod,
  Product,
  Sale,
  StockMovement,
  StorageDriverMode,
  SyncQueueItem,
  SyncStatus,
  UserAccount,
  UserRole,
} from '../types/domain';
import {
  CloseCashSessionInput,
  closeCashSessionInSnapshot,
  getOpenCashSession,
  isCashControlEnabled as checkCashControlEnabled,
  OpenCashSessionInput,
  openCashSessionInSnapshot,
  RegisterCashMovementInput,
  registerCashMovementInSnapshot,
  setCashControlEnabledInSnapshot,
} from '../utils/cashRegister';
import { generateId, generateNextAVTCode, getTodayISO, roundMoney, roundQuantity } from '../utils/formatters';
import {
  appendSyncItems,
  cancelSaleInSnapshot,
  createSaleInSnapshot,
  CreateSaleInput,
  deleteCompanyInSnapshot,
  isSaleLockedByClosedCashSession,
  reactivateProductInSnapshot,
  registerStockMovementInSnapshot,
  softDeleteProductInSnapshot,
  StockAdjustmentInput,
} from '../utils/gestaoOperations';
import {
  acceptCompanyInvitationInSnapshot,
  appendIdentityAudit,
  authenticateWithPasswordInSnapshot,
  authenticateWithPinInSnapshot,
  authorizeCompanyAction,
  buildUserProfileFromSession,
  createAuditEntry,
  createCompanyInvitationInSnapshot,
  createCompanyMemberInSnapshot,
  EMPTY_PERMISSIONS,
  getAllowedCompanyIdsForUser,
  logoutInSnapshot,
  OWNER_FULL_PERMISSIONS,
  recordSessionExpiredInSnapshot,
  recoverAccessWithRecoveryKeyInSnapshot,
  registerFirstOwnerInSnapshot,
  RegisterFirstOwnerInput,
  removeCompanyMemberInSnapshot,
  revokeCompanyInvitationInSnapshot,
  rotateRecoveryKeyInSnapshot,
  sanitizePermissionsForRole,
  setCompanyMemberActiveInSnapshot,
  switchCompanyInSnapshot,
  transferCompanyOwnershipInSnapshot,
  updateCompanyMemberPermissionsInSnapshot,
  updateMemberCredentialsByOwnerInSnapshot,
  validateCompanyIdentityIntegrity,
} from '../utils/identityStore';
import { ResolvedCompanyTheme, resolveCompanyTheme } from '../utils/theme';
import { useAuth } from './AuthContext';

export interface MutationResult {
  ok: boolean;
  error?: string;
}

export interface CompanyMemberView {
  account: UserAccount;
  membership: CompanyMembership;
}

interface GestaoContextValue {
  db: AppDatabaseSnapshot;
  activeCompany: Company;
  activeTheme: ResolvedCompanyTheme;
  companyCategories: CategoryRecord[];
  companyProducts: Product[];
  companyMovements: StockMovement[];
  companySales: Sale[];
  companyTransactions: FinancialTransaction[];
  companyCashSessions: CashRegisterSession[];
  companyCashMovements: CashMovement[];
  activeCashSession: CashRegisterSession | null;
  isCashControlEnabled: boolean;
  repositoryDriver: string;
  storageMode: StorageDriverMode;
  syncStatus: SyncStatus;
  pendingSyncCount: number;
  isOnline: boolean;
  persistenceError: string | null;
  clearPersistenceError: () => void;

  // Identidade, Autenticação e Permissões
  currentUser: UserAccount | null;
  currentMembership: CompanyMembership | null;
  currentPermissions: CompanyUserPermissions;
  activeCompanyOwnership: CompanyOwnershipMeta;
  allowedCompanyIds: string[];
  allowedCompanies: Company[];
  isAuthenticatedForActiveCompany: boolean;
  companyMembers: CompanyMemberView[];
  companyInvitations: CompanyInvitation[];
  companyIdentityAudits: IdentityAuditLog[];

  registerFirstOwner: (
    input: RegisterFirstOwnerInput,
    options?: { deferSession?: boolean }
  ) => Promise<{ ok: boolean; recoveryKey?: string; error?: string }>;
  registerCompanyWithFirstOwner: (
    input: {
      company: Omit<Company, 'id' | 'createdAt'>;
      owner: Omit<RegisterFirstOwnerInput, 'companyId'>;
    },
    options?: { deferSession?: boolean }
  ) => Promise<{ ok: boolean; company?: Company; recoveryKey?: string; error?: string }>;
  loginWithPassword: (
    email: string,
    password: string,
    companyId?: string
  ) => Promise<MutationResult>;
  loginWithPin: (companyId: string, userId: string, pin: string) => Promise<MutationResult>;
  logout: () => void;
  recoverAccessWithRecoveryKey: (input: {
    email: string;
    recoveryKey: string;
    newPassword: string;
    newPin: string;
  }) => Promise<MutationResult>;
  rotateRecoveryKey: (
    currentPassword: string
  ) => Promise<{ ok: boolean; recoveryKey?: string; error?: string }>;
  createCompanyMember: (input: {
    nome: string;
    email: string;
    password?: string;
    pin: string;
    papel: 'GERENTE' | 'OPERADOR_CAIXA';
    permissions?: Partial<CompanyUserPermissions>;
  }) => Promise<MutationResult>;
  createCompanyInvitation: (input: {
    email: string;
    papel: 'GERENTE' | 'OPERADOR_CAIXA';
    permissions?: Partial<CompanyUserPermissions>;
    expiresInHours?: number;
  }) => Promise<{ ok: boolean; invitation?: CompanyInvitation; inviteToken?: string; error?: string }>;
  revokeCompanyInvitation: (invitationId: string) => MutationResult;
  acceptCompanyInvitation: (input: {
    token: string;
    nome?: string;
    password?: string;
    pin?: string;
  }) => Promise<MutationResult>;
  updateCompanyMemberPermissions: (
    targetUserId: string,
    updates: {
      papel?: UserRole;
      permissions?: Partial<CompanyUserPermissions>;
      nome?: string;
    }
  ) => MutationResult;
  setCompanyMemberActive: (targetUserId: string, ativo: boolean) => MutationResult;
  removeCompanyMember: (targetUserId: string) => MutationResult;
  updateMemberCredentials: (
    targetUserId: string,
    input: { newPassword?: string; newPin?: string; currentActorPassword?: string }
  ) => Promise<MutationResult>;
  transferCompanyOwnership: (input: {
    currentOwnerPassword: string;
    targetUserId: string;
    previousOwnerNewRole?: 'GERENTE' | 'OPERADOR_CAIXA';
  }) => Promise<MutationResult>;

  setActiveCompany: (companyId: string) => MutationResult;
  addCompany: (
    data: Omit<Company, 'id' | 'createdAt'>
  ) => { ok: boolean; company?: Company; error?: string };
  updateCompany: (
    id: string,
    data: Partial<Omit<Company, 'id' | 'createdAt'>>
  ) => MutationResult;
  updateCompanyBranding: (id: string, branding: CompanyBranding) => MutationResult;
  deleteCompany: (id: string) => MutationResult;

  addCategory: (nome: string) => { ok: boolean; category?: CategoryRecord; error?: string };

  getNextAvtCode: () => string;
  addProduct: (
    data: Omit<Product, 'id' | 'companyId' | 'updatedAt' | 'codigoAvt'> & {
      codigoAvt?: string;
    }
  ) => { ok: boolean; product?: Product; error?: string };
  updateProduct: (
    id: string,
    data: Partial<Omit<Product, 'id' | 'companyId' | 'codigoAvt'>>
  ) => MutationResult;
  deleteProduct: (id: string) => MutationResult;
  reactivateProduct: (id: string) => MutationResult;
  registerStockMovement: (input: StockAdjustmentInput) => MutationResult;

  createSale: (input: CreateSaleInput) => { ok: boolean; sale?: Sale; error?: string };
  cancelSale: (saleId: string) => MutationResult;

  openCashSession: (
    input: OpenCashSessionInput
  ) => { ok: boolean; session?: CashRegisterSession; error?: string };
  registerCashMovement: (
    input: RegisterCashMovementInput
  ) => { ok: boolean; movement?: CashMovement; error?: string };
  closeCashSession: (
    input: CloseCashSessionInput
  ) => { ok: boolean; session?: CashRegisterSession; error?: string };
  setCashControlEnabled: (enabled: boolean) => MutationResult;

  addTransaction: (
    data: Omit<FinancialTransaction, 'id' | 'companyId' | 'createdAt'>
  ) => { ok: boolean; transaction?: FinancialTransaction; error?: string };
  updateTransaction: (
    id: string,
    data: Partial<Omit<FinancialTransaction, 'id' | 'companyId' | 'createdAt'>>
  ) => MutationResult;
  settleTransaction: (
    id: string,
    formaPagamento: PaymentMethod,
    dataPagamento?: string
  ) => MutationResult;
  toggleTransactionStatus: (
    id: string,
    options?: { formaPagamento?: PaymentMethod; dataPagamento?: string }
  ) => MutationResult;
  deleteTransaction: (id: string) => MutationResult;

  resetDemoData: () => MutationResult;
  exportBackup: () => MutationResult;
}

const GestaoContext = createContext<GestaoContextValue | null>(null);

function computeNextAvtForCompany(
  snapshot: AppDatabaseSnapshot,
  companyId: string
): { code: string; counterNumber: number } {
  const companyProds = snapshot.products.filter((p) => p.companyId === companyId);
  const companyMovs = snapshot.stockMovements.filter((m) => m.companyId === companyId);
  const storedCounter = snapshot.avtCounters?.[companyId] || 0;

  // Considera contador monotônico + produtos atuais + histórico de movimentações para jamais reutilizar um AVT excluído
  const allCodes = [
    ...companyProds.map((p) => p.codigoAvt),
    ...companyMovs.map((m) => m.codigoBarras),
    storedCounter > 0 ? `AVT-${String(storedCounter).padStart(4, '0')}` : undefined,
  ];
  const code = generateNextAVTCode(allCodes);
  const match = /^AVT-(\d+)$/i.exec(code);
  const counterNumber = match ? parseInt(match[1], 10) : storedCounter + 1;
  return { code, counterNumber };
}

export const GestaoProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const {
    authenticatedUserId,
    authMethod,
    sessionDescriptor,
    session: authSession,
    setAuthenticatedSession,
    touchSession,
    expireSession,
    clearAuthenticatedSession,
    syncResolvedSession,
  } = useAuth();

  const activeRepository = useMemo(() => createGestaoRepository('local'), []);
  const driverStatus = useMemo(() => getStorageDriverStatus(), []);
  const [initialLoad] = useState(() => activeRepository.loadSnapshot());
  const [db, setDb] = useState<AppDatabaseSnapshot>(() => {
    const snap = initialLoad.snapshot;
    if (!authenticatedUserId) return snap;
    const allowed = getAllowedCompanyIdsForUser(snap, authenticatedUserId);
    if (allowed.length > 0 && !allowed.includes(snap.activeCompanyId)) {
      return {
        ...snap,
        activeCompanyId: allowed[0],
      };
    }
    return snap;
  });
  const dbRef = useRef<AppDatabaseSnapshot>(db);
  const authUserIdRef = useRef<string | null>(authenticatedUserId);
  const sessionDescRef = useRef(sessionDescriptor);
  const storageReadBlockedRef = useRef<boolean>(Boolean(initialLoad.readCorrupted));
  const readCorruptionErrorRef = useRef<string | null>(
    initialLoad.readCorrupted ? initialLoad.error || null : null
  );
  const [persistenceError, setPersistenceError] = useState<string | null>(
    initialLoad.error || null
  );
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    dbRef.current = db;
  }, [db]);

  useEffect(() => {
    authUserIdRef.current = authenticatedUserId;
  }, [authenticatedUserId]);

  useEffect(() => {
    sessionDescRef.current = sessionDescriptor;
  }, [sessionDescriptor]);

  const clearPersistenceError = useCallback(() => {
    setPersistenceError(null);
  }, []);

  // Helper centralizado e atômico: grava primeiro no localStorage;
  // se a gravação falhar (ou leitura inicial acusou corrupção), preserva o estado salvo anterior,
  // exibe alerta visual e retorna erro.
  const commitDb = useCallback(
    (updater: (prev: AppDatabaseSnapshot) => AppDatabaseSnapshot): MutationResult => {
      if (storageReadBlockedRef.current) {
        const errorMsg =
          readCorruptionErrorRef.current ||
          'Gravação bloqueada para preservar os dados existentes após falha ou corrupção na leitura do armazenamento local.';
        setPersistenceError(errorMsg);
        return { ok: false, error: errorMsg };
      }

      const prev = dbRef.current;
      const next = updater(prev);
      if (next === prev) {
        return { ok: true };
      }

      const saveRes = activeRepository.saveSnapshot(next);
      if (!saveRes.ok) {
        const errorMsg =
          saveRes.error || 'Não foi possível salvar os dados no armazenamento local.';
        setPersistenceError(errorMsg);
        return { ok: false, error: errorMsg };
      }

      dbRef.current = next;
      setDb(next);
      setPersistenceError(null);
      return { ok: true };
    },
    [activeRepository]
  );

  const getActiveCompanyId = useCallback((): string => {
    const snap = dbRef.current;
    return (
      snap.companies.find((c) => c.id === snap.activeCompanyId)?.id ||
      snap.companies[0]?.id ||
      ''
    );
  }, []);

  const persistDeniedAuditIfAny = useCallback(
    (audit?: IdentityAuditLog) => {
      if (!audit) return;
      commitDb((prev) => appendIdentityAudit(prev, audit));
    },
    [commitDb]
  );

  const ensureActiveSessionOrExpire = useCallback((): MutationResult => {
    const desc = sessionDescRef.current;
    if (!desc) return { ok: true };
    const lifecycle = validateSessionLifecycle(desc);
    if (!lifecycle.valid) {
      const reasonMsg =
        lifecycle.message || 'Sua sessão expirou. Faça login novamente para continuar.';
      commitDb((prev) =>
        recordSessionExpiredInSnapshot(prev, desc.userId, prev.activeCompanyId, reasonMsg)
      );
      expireSession(reasonMsg);
      return { ok: false, error: reasonMsg };
    }
    touchSession();
    return { ok: true };
  }, [commitDb, expireSession, touchSession]);

  // Monitora expiração absoluta e inatividade da sessão autenticada
  useEffect(() => {
    if (!sessionDescriptor) return;
    let lastTouchAt = Date.now();
    const handleActivity = () => {
      const now = Date.now();
      if (now - lastTouchAt >= 30_000) {
        lastTouchAt = now;
        const curr = sessionDescRef.current;
        if (curr && validateSessionLifecycle(curr, now).valid) {
          touchSession();
        }
      }
    };

    const handleVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      const now = Date.now();
      const curr = sessionDescRef.current;
      if (!curr) return;
      const check = validateSessionLifecycle(curr, now);
      if (!check.valid) {
        const msg = check.message || 'Sessão encerrada automaticamente por segurança.';
        commitDb((prev) =>
          recordSessionExpiredInSnapshot(prev, curr.userId, prev.activeCompanyId, msg)
        );
        expireSession(msg);
        return;
      }
      if (now - lastTouchAt >= 30_000) {
        lastTouchAt = now;
        touchSession();
      }
    };

    const intervalId = window.setInterval(() => {
      const curr = sessionDescRef.current;
      if (!curr) return;
      const check = validateSessionLifecycle(curr, Date.now());
      if (!check.valid) {
        const msg = check.message || 'Sessão encerrada automaticamente por segurança.';
        commitDb((prev) =>
          recordSessionExpiredInSnapshot(prev, curr.userId, prev.activeCompanyId, msg)
        );
        expireSession(msg);
      }
    }, 15_000);

    window.addEventListener('mousedown', handleActivity, { passive: true });
    window.addEventListener('pointerdown', handleActivity, { passive: true });
    window.addEventListener('keydown', handleActivity, { passive: true });
    window.addEventListener('touchstart', handleActivity, { passive: true });
    window.addEventListener('scroll', handleActivity, { passive: true });
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('mousedown', handleActivity);
      window.removeEventListener('pointerdown', handleActivity);
      window.removeEventListener('keydown', handleActivity);
      window.removeEventListener('touchstart', handleActivity);
      window.removeEventListener('scroll', handleActivity);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
    };
  }, [commitDb, expireSession, sessionDescriptor?.sessionId, touchSession]);

  // Sincroniza entre abas do mesmo navegador caso o usuário abra mais de uma aba
  useEffect(() => {
    const handleStorage = (e: StorageEvent) => {
      if (e.key === AUTH_SESSION_STORAGE_KEY) return;
      if (!e.key || e.key.startsWith('avanty_gestao_')) {
        const reloaded = activeRepository.loadSnapshot();
        storageReadBlockedRef.current = Boolean(reloaded.readCorrupted);
        readCorruptionErrorRef.current = reloaded.readCorrupted ? reloaded.error || null : null;
        dbRef.current = reloaded.snapshot;
        setDb(reloaded.snapshot);
        if (reloaded.error) {
          setPersistenceError(reloaded.error);
        } else {
          setPersistenceError(null);
        }
      }
    };
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('storage', handleStorage);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [activeRepository]);

  const activeCompany = useMemo(() => {
    return db.companies.find((c) => c.id === db.activeCompanyId) || db.companies[0];
  }, [db.companies, db.activeCompanyId]);

  const activeTheme = useMemo(() => resolveCompanyTheme(activeCompany), [activeCompany]);

  useEffect(() => {
    const root = document.documentElement;
    Object.entries(activeTheme.cssVariables).forEach(([key, val]) => {
      root.style.setProperty(key, val);
    });
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', activeTheme.sidebarBg);
    }
  }, [activeTheme]);

  useEffect(() => {
    if (!activeCompany?.id) return;
    return syncService.subscribeToCompanyChanges(activeCompany.id, () => {
      const reloaded = activeRepository.loadSnapshot();
      storageReadBlockedRef.current = Boolean(reloaded.readCorrupted);
      readCorruptionErrorRef.current = reloaded.readCorrupted ? reloaded.error || null : null;
      dbRef.current = reloaded.snapshot;
      setDb(reloaded.snapshot);
      if (reloaded.error) {
        setPersistenceError(reloaded.error);
      } else {
        setPersistenceError(null);
      }
    });
  }, [activeCompany?.id, activeRepository]);

  // Identidade e Permissões derivadas deterministicamente da conta autenticada + empresa ativa
  const currentUser = useMemo(() => {
    if (!authenticatedUserId) return null;
    const acc = (db.userAccounts || []).find((u) => u.id === authenticatedUserId);
    if (!acc || !acc.ativo) return null;
    return acc;
  }, [db.userAccounts, authenticatedUserId]);

  const activeCompanyOwnership = useMemo(
    () => validateCompanyIdentityIntegrity(db, activeCompany.id),
    [db, activeCompany.id]
  );

  const allowedCompanyIds = useMemo(
    () => (currentUser ? getAllowedCompanyIdsForUser(db, currentUser.id) : []),
    [db, currentUser]
  );

  const allowedCompanies = useMemo(
    () => db.companies.filter((c) => allowedCompanyIds.includes(c.id)),
    [db.companies, allowedCompanyIds]
  );

  const currentMembership = useMemo(() => {
    if (!currentUser) return null;
    if (activeCompanyOwnership.status !== 'OWNER_REGISTERED') return null;
    return (
      (db.companyMemberships || []).find(
        (m) => m.companyId === activeCompany.id && m.userId === currentUser.id && m.ativo
      ) || null
    );
  }, [db.companyMemberships, activeCompany.id, activeCompanyOwnership.status, currentUser]);

  const currentPermissions = useMemo(
    () =>
      currentMembership
        ? sanitizePermissionsForRole(currentMembership.papel, currentMembership.permissions)
        : { ...EMPTY_PERMISSIONS },
    [currentMembership]
  );

  const isAuthenticatedForActiveCompany = Boolean(
    currentUser && currentMembership && activeCompanyOwnership.status === 'OWNER_REGISTERED'
  );

  const resolvedAuthSession: AuthSessionState = useMemo(() => {
    if (currentUser && currentMembership && activeCompanyOwnership.status === 'OWNER_REGISTERED') {
      return {
        mode: 'local_authenticated',
        user: buildUserProfileFromSession(currentUser, currentMembership),
        membership: currentMembership,
        permissions: currentPermissions,
        allowedCompanyIds,
        authMethod: authMethod || 'PASSWORD',
        isRemoteAuthEnabled: authSession.isRemoteAuthEnabled,
      };
    }
    return {
      mode: 'unauthenticated',
      user: null,
      membership: null,
      permissions: { ...EMPTY_PERMISSIONS },
      allowedCompanyIds,
      authMethod: null,
      isRemoteAuthEnabled: authSession.isRemoteAuthEnabled,
    };
  }, [
    activeCompanyOwnership.status,
    allowedCompanyIds,
    authMethod,
    authSession.isRemoteAuthEnabled,
    currentMembership,
    currentPermissions,
    currentUser,
  ]);

  useEffect(() => {
    syncResolvedSession(resolvedAuthSession);
  }, [resolvedAuthSession, sessionDescriptor?.lastActivityAt, syncResolvedSession]);

  // Caso usuário tenha sessão salva/em memória, valida vínculo ativo e alinha empresa autorizada
  useEffect(() => {
    if (!authenticatedUserId) return;
    if (storageReadBlockedRef.current) return;
    if (!currentUser || allowedCompanyIds.length === 0) {
      clearAuthenticatedSession();
      return;
    }
    if (!allowedCompanyIds.includes(activeCompany.id)) {
      const fallbackCompanyId = allowedCompanyIds[0];
      if (fallbackCompanyId) {
        commitDb((prev) => ({
          ...prev,
          activeCompanyId: fallbackCompanyId,
        }));
      }
    }
  }, [
    activeCompany.id,
    allowedCompanyIds,
    authenticatedUserId,
    clearAuthenticatedSession,
    commitDb,
    currentUser,
  ]);

  const companyMembers = useMemo<CompanyMemberView[]>(() => {
    const accountsMap = new Map((db.userAccounts || []).map((u) => [u.id, u]));
    return (db.companyMemberships || [])
      .filter((m) => m.companyId === activeCompany.id)
      .map((membership) => {
        const account = accountsMap.get(membership.userId);
        return account ? { account, membership } : null;
      })
      .filter((item): item is CompanyMemberView => Boolean(item))
      .sort((a, b) => {
        const roleRank = (m: CompanyMembership) =>
          m.isOriginalOwner ? 0 : m.papel === 'ADMIN' ? 1 : m.papel === 'GERENTE' ? 2 : 3;
        return (
          roleRank(a.membership) - roleRank(b.membership) ||
          a.account.nome.localeCompare(b.account.nome, 'pt-BR')
        );
      });
  }, [db.companyMemberships, db.userAccounts, activeCompany.id]);

  const companyIdentityAudits = useMemo(() => {
    const companyMemberUserIds = new Set(companyMembers.map((cm) => cm.account.id));
    return (db.identityAuditLogs || [])
      .filter(
        (l) =>
          l.companyId === activeCompany.id ||
          (!l.companyId && l.actorUserId && companyMemberUserIds.has(l.actorUserId))
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }, [db.identityAuditLogs, activeCompany.id, companyMembers]);

  const companyInvitations = useMemo(
    () =>
      (db.companyInvitations || [])
        .filter((inv) => inv.companyId === activeCompany.id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [db.companyInvitations, activeCompany.id]
  );

  const companyCategories = useMemo(
    () =>
      (db.categories || [])
        .filter((c) => c.companyId === activeCompany.id && c.ativa)
        .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')),
    [db.categories, activeCompany.id]
  );

  const companySyncQueue = useMemo(
    () => (db.syncQueue || []).filter((q) => q.companyId === activeCompany.id),
    [db.syncQueue, activeCompany.id]
  );

  const syncQueueSummary = useMemo(
    () => syncService.getQueueSummary(companySyncQueue, activeCompany.id),
    [companySyncQueue, activeCompany.id]
  );

  const pendingSyncCount =
    syncQueueSummary.pending + syncQueueSummary.processing + syncQueueSummary.error;
  const syncStatus = syncService.computeStatus(
    isOnline,
    driverStatus.isRemoteConnected,
    syncQueueSummary.pending + syncQueueSummary.processing,
    syncQueueSummary.error
  );

  const companyProducts = useMemo(
    () => db.products.filter((p) => p.companyId === activeCompany.id),
    [db.products, activeCompany.id]
  );

  const companyMovements = useMemo(
    () =>
      db.stockMovements
        .filter((m) => m.companyId === activeCompany.id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [db.stockMovements, activeCompany.id]
  );

  const companySales = useMemo(
    () =>
      db.sales
        .filter((s) => s.companyId === activeCompany.id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [db.sales, activeCompany.id]
  );

  const companyTransactions = useMemo(
    () =>
      db.transactions
        .filter((t) => t.companyId === activeCompany.id)
        .sort(
          (a, b) =>
            b.dataVencimento.localeCompare(a.dataVencimento) ||
            b.createdAt.localeCompare(a.createdAt)
        ),
    [db.transactions, activeCompany.id]
  );

  const companyCashSessions = useMemo(
    () =>
      (db.cashSessions || [])
        .filter((cs) => cs.companyId === activeCompany.id)
        .sort((a, b) => b.dataHoraAbertura.localeCompare(a.dataHoraAbertura)),
    [db.cashSessions, activeCompany.id]
  );

  const companyCashMovements = useMemo(
    () =>
      (db.cashMovements || [])
        .filter((cm) => cm.companyId === activeCompany.id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [db.cashMovements, activeCompany.id]
  );

  const activeCashSession = useMemo(
    () => getOpenCashSession(db.cashSessions, activeCompany.id) || null,
    [db.cashSessions, activeCompany.id]
  );

  const isCashControlEnabled = useMemo(
    () => checkCashControlEnabled(db, activeCompany.id),
    [db, activeCompany.id]
  );

  // --------------------------------------------------------------------------
  // Ações de Identidade, Autenticação e Governança
  // --------------------------------------------------------------------------

  const registerFirstOwner = useCallback(
    async (
      input: RegisterFirstOwnerInput,
      options?: { deferSession?: boolean }
    ): Promise<{ ok: boolean; recoveryKey?: string; error?: string }> => {
      const res = await registerFirstOwnerInSnapshot(dbRef.current, input);
      if (res.snapshot) {
        const saved = commitDb(() => res.snapshot!);
        if (!saved.ok) {
          return { ok: false, error: saved.error };
        }
      }
      if (!res.ok || !res.account || !res.recoveryKey) {
        return { ok: false, error: res.error || 'Não foi possível registrar o proprietário.' };
      }
      if (!options?.deferSession) {
        const sessionRes = setAuthenticatedSession(res.account.id, 'PASSWORD');
        if (!sessionRes.ok) {
          setPersistenceError(sessionRes.error || null);
          return { ok: false, error: sessionRes.error };
        }
      }
      return { ok: true, recoveryKey: res.recoveryKey };
    },
    [commitDb, setAuthenticatedSession]
  );

  const registerCompanyWithFirstOwner = useCallback(
    async (
      input: {
        company: Omit<Company, 'id' | 'createdAt'>;
        owner: Omit<RegisterFirstOwnerInput, 'companyId'>;
      },
      options?: { deferSession?: boolean }
    ): Promise<{ ok: boolean; company?: Company; recoveryKey?: string; error?: string }> => {
      if (!input.company.nomeFantasia.trim()) {
        return { ok: false, error: 'Informe o nome fantasia da empresa.' };
      }
      const now = new Date().toISOString();
      const createdCompany: Company = {
        ...input.company,
        id: generateId('emp'),
        createdAt: now,
      };
      const defaultCats: CategoryRecord[] = DEFAULT_CATEGORY_NAMES.map((nome) => ({
        id: generateId('cat'),
        companyId: createdCompany.id,
        nome,
        ativa: true,
        createdAt: now,
      }));
      const companySync = syncService.createQueueItem(
        createdCompany.id,
        'company',
        'UPSERT',
        createdCompany.id,
        createdCompany.nomeFantasia,
        {
          operationIntent: 'CREATE',
          idempotencyKey: `company_create:${createdCompany.id}`,
          payloadSnapshot: createdCompany,
          createdAt: now,
        }
      );
      const catSync = defaultCats.map((cat) =>
        syncService.createQueueItem(createdCompany.id, 'category', 'UPSERT', cat.id, cat.nome, {
          operationIntent: 'CREATE',
          idempotencyKey: `category_create:${createdCompany.id}:${cat.id}`,
          payloadSnapshot: cat,
          dependsOn: [companySync.id],
          createdAt: now,
        })
      );

      const snapshotWithCompany: AppDatabaseSnapshot = {
        ...dbRef.current,
        companies: [...dbRef.current.companies, createdCompany],
        categories: [...(dbRef.current.categories || []), ...defaultCats],
        avtCounters: {
          ...(dbRef.current.avtCounters || {}),
          [createdCompany.id]: 0,
        },
        companyOwnershipByCompany: {
          ...(dbRef.current.companyOwnershipByCompany || {}),
          [createdCompany.id]: {
            companyId: createdCompany.id,
            status: 'UNCLAIMED_NEW',
          },
        },
        syncQueue: appendSyncItems(dbRef.current.syncQueue, [companySync, ...catSync]),
      };

      const ownerRes = await registerFirstOwnerInSnapshot(
        snapshotWithCompany,
        { ...input.owner, companyId: createdCompany.id },
        now
      );
      if (!ownerRes.ok || !ownerRes.snapshot || !ownerRes.account || !ownerRes.recoveryKey) {
        return {
          ok: false,
          error: ownerRes.error || 'Não foi possível concluir o cadastro da empresa e proprietário.',
        };
      }

      const saved = commitDb(() => ownerRes.snapshot!);
      if (!saved.ok) {
        return { ok: false, error: saved.error };
      }

      if (!options?.deferSession) {
        const sessionRes = setAuthenticatedSession(ownerRes.account.id, 'PASSWORD');
        if (!sessionRes.ok) {
          setPersistenceError(sessionRes.error || null);
          return { ok: false, error: sessionRes.error };
        }
      }
      return {
        ok: true,
        company: createdCompany,
        recoveryKey: ownerRes.recoveryKey,
      };
    },
    [commitDb, setAuthenticatedSession]
  );

  const loginWithPassword = useCallback(
    async (email: string, password: string, companyId?: string): Promise<MutationResult> => {
      const res = await authenticateWithPasswordInSnapshot(dbRef.current, email, password, {
        companyId,
      });
      const saved = commitDb(() => res.snapshot);
      if (!saved.ok) {
        return { ok: false, error: saved.error };
      }
      if (!res.ok || !res.account) {
        return { ok: false, error: res.error || 'E-mail ou senha inválidos.' };
      }
      const sessionRes = setAuthenticatedSession(res.account.id, 'PASSWORD');
      if (!sessionRes.ok) {
        setPersistenceError(sessionRes.error || null);
        return { ok: false, error: sessionRes.error };
      }
      return { ok: true };
    },
    [commitDb, setAuthenticatedSession]
  );

  const loginWithPin = useCallback(
    async (companyId: string, userId: string, pin: string): Promise<MutationResult> => {
      if (!isPinShortcutAllowed(driverStatus.isRemoteConnected)) {
        return {
          ok: false,
          error:
            'O acesso rápido por PIN local não substitui o Supabase Auth quando conectado remotamente.',
        };
      }
      const res = await authenticateWithPinInSnapshot(dbRef.current, companyId, userId, pin);
      const saved = commitDb(() => res.snapshot);
      if (!saved.ok) {
        return { ok: false, error: saved.error };
      }
      if (!res.ok || !res.account) {
        return { ok: false, error: res.error || 'PIN incorreto.' };
      }
      const sessionRes = setAuthenticatedSession(res.account.id, 'PIN');
      if (!sessionRes.ok) {
        setPersistenceError(sessionRes.error || null);
        return { ok: false, error: sessionRes.error };
      }
      return { ok: true };
    },
    [commitDb, driverStatus.isRemoteConnected, setAuthenticatedSession]
  );

  const logout = useCallback(() => {
    const actorId = authUserIdRef.current;
    const companyId = dbRef.current.activeCompanyId;
    if (actorId) {
      commitDb((prev) => logoutInSnapshot(prev, actorId, companyId));
    }
    clearAuthenticatedSession();
  }, [clearAuthenticatedSession, commitDb]);

  const recoverAccessWithRecoveryKey = useCallback(
    async (input: {
      email: string;
      recoveryKey: string;
      newPassword: string;
      newPin: string;
    }): Promise<MutationResult> => {
      const res = await recoverAccessWithRecoveryKeyInSnapshot(dbRef.current, input);
      const saved = commitDb(() => res.snapshot);
      if (!saved.ok) {
        return { ok: false, error: saved.error };
      }
      if (!res.ok) {
        return { ok: false, error: res.error || 'Falha na recuperação de acesso.' };
      }
      clearAuthenticatedSession();
      return { ok: true };
    },
    [clearAuthenticatedSession, commitDb]
  );

  const rotateRecoveryKey = useCallback(
    async (
      currentPassword: string
    ): Promise<{ ok: boolean; recoveryKey?: string; error?: string }> => {
      const sesCheck = ensureActiveSessionOrExpire();
      if (!sesCheck.ok) return { ok: false, error: sesCheck.error };
      const res = await rotateRecoveryKeyInSnapshot(
        dbRef.current,
        activeCompany.id,
        authUserIdRef.current,
        currentPassword
      );
      const saved = commitDb(() => res.snapshot);
      if (!saved.ok) {
        return { ok: false, error: saved.error };
      }
      if (!res.ok || !res.recoveryKey) {
        return { ok: false, error: res.error || 'Não foi possível gerar nova chave.' };
      }
      return { ok: true, recoveryKey: res.recoveryKey };
    },
    [activeCompany.id, commitDb, ensureActiveSessionOrExpire]
  );

  const createCompanyMember = useCallback(
    async (input: {
      nome: string;
      email: string;
      password?: string;
      pin: string;
      papel: 'GERENTE' | 'OPERADOR_CAIXA';
      permissions?: Partial<CompanyUserPermissions>;
    }): Promise<MutationResult> => {
      const sesCheck = ensureActiveSessionOrExpire();
      if (!sesCheck.ok) return sesCheck;
      const res = await createCompanyMemberInSnapshot(
        dbRef.current,
        activeCompany.id,
        authUserIdRef.current,
        input
      );
      const saved = commitDb(() => res.snapshot);
      if (!saved.ok) {
        return { ok: false, error: saved.error };
      }
      if (!res.ok) {
        return { ok: false, error: res.error || 'Não foi possível cadastrar o colaborador.' };
      }
      return { ok: true };
    },
    [activeCompany.id, commitDb, ensureActiveSessionOrExpire]
  );

  const createCompanyInvitation = useCallback(
    async (input: {
      email: string;
      papel: 'GERENTE' | 'OPERADOR_CAIXA';
      permissions?: Partial<CompanyUserPermissions>;
      expiresInHours?: number;
    }): Promise<{ ok: boolean; invitation?: CompanyInvitation; inviteToken?: string; error?: string }> => {
      const sesCheck = ensureActiveSessionOrExpire();
      if (!sesCheck.ok) return { ok: false, error: sesCheck.error };
      const res = await createCompanyInvitationInSnapshot(
        dbRef.current,
        activeCompany.id,
        authUserIdRef.current,
        input
      );
      const saved = commitDb(() => res.snapshot);
      if (!saved.ok) {
        return { ok: false, error: saved.error };
      }
      if (!res.ok || !res.invitation || !res.inviteToken) {
        return { ok: false, error: res.error || 'Não foi possível gerar o convite.' };
      }
      return { ok: true, invitation: res.invitation, inviteToken: res.inviteToken };
    },
    [activeCompany.id, commitDb, ensureActiveSessionOrExpire]
  );

  const revokeCompanyInvitation = useCallback(
    (invitationId: string): MutationResult => {
      const sesCheck = ensureActiveSessionOrExpire();
      if (!sesCheck.ok) return sesCheck;
      const res = revokeCompanyInvitationInSnapshot(
        dbRef.current,
        activeCompany.id,
        authUserIdRef.current,
        invitationId
      );
      const saved = commitDb(() => res.snapshot);
      if (!saved.ok) {
        return { ok: false, error: saved.error };
      }
      if (!res.ok) {
        return { ok: false, error: res.error || 'Não foi possível revogar o convite.' };
      }
      return { ok: true };
    },
    [activeCompany.id, commitDb, ensureActiveSessionOrExpire]
  );

  const acceptCompanyInvitation = useCallback(
    async (input: {
      token: string;
      nome?: string;
      password?: string;
      pin?: string;
    }): Promise<MutationResult> => {
      const res = await acceptCompanyInvitationInSnapshot(dbRef.current, {
        ...input,
        actorUserId: authUserIdRef.current,
      });
      const saved = commitDb(() => res.snapshot);
      if (!saved.ok) {
        return { ok: false, error: saved.error };
      }
      if (!res.ok || !res.account) {
        return { ok: false, error: res.error || 'Não foi possível aceitar o convite.' };
      }
      const sessionRes = setAuthenticatedSession(res.account.id, 'PASSWORD');
      if (!sessionRes.ok) {
        setPersistenceError(sessionRes.error || null);
        return { ok: false, error: sessionRes.error };
      }
      return { ok: true };
    },
    [commitDb, setAuthenticatedSession]
  );

  const updateCompanyMemberPermissions = useCallback(
    (
      targetUserId: string,
      updates: {
        papel?: UserRole;
        permissions?: Partial<CompanyUserPermissions>;
        nome?: string;
      }
    ): MutationResult => {
      const sesCheck = ensureActiveSessionOrExpire();
      if (!sesCheck.ok) return sesCheck;
      const res = updateCompanyMemberPermissionsInSnapshot(
        dbRef.current,
        activeCompany.id,
        authUserIdRef.current,
        targetUserId,
        updates
      );
      const saved = commitDb(() => res.snapshot);
      if (!saved.ok) {
        return { ok: false, error: saved.error };
      }
      if (!res.ok) {
        return { ok: false, error: res.error || 'Não foi possível atualizar as permissões.' };
      }
      return { ok: true };
    },
    [activeCompany.id, commitDb, ensureActiveSessionOrExpire]
  );

  const setCompanyMemberActive = useCallback(
    (targetUserId: string, ativo: boolean): MutationResult => {
      const sesCheck = ensureActiveSessionOrExpire();
      if (!sesCheck.ok) return sesCheck;
      const res = setCompanyMemberActiveInSnapshot(
        dbRef.current,
        activeCompany.id,
        authUserIdRef.current,
        targetUserId,
        ativo
      );
      const saved = commitDb(() => res.snapshot);
      if (!saved.ok) {
        return { ok: false, error: saved.error };
      }
      if (!res.ok) {
        return { ok: false, error: res.error || 'Não foi possível alterar o status do colaborador.' };
      }
      return { ok: true };
    },
    [activeCompany.id, commitDb, ensureActiveSessionOrExpire]
  );

  const removeCompanyMember = useCallback(
    (targetUserId: string): MutationResult => {
      const sesCheck = ensureActiveSessionOrExpire();
      if (!sesCheck.ok) return sesCheck;
      const res = removeCompanyMemberInSnapshot(
        dbRef.current,
        activeCompany.id,
        authUserIdRef.current,
        targetUserId
      );
      const saved = commitDb(() => res.snapshot);
      if (!saved.ok) {
        return { ok: false, error: saved.error };
      }
      if (!res.ok) {
        return { ok: false, error: res.error || 'Não foi possível remover o colaborador.' };
      }
      return { ok: true };
    },
    [activeCompany.id, commitDb, ensureActiveSessionOrExpire]
  );

  const updateMemberCredentials = useCallback(
    async (
      targetUserId: string,
      input: { newPassword?: string; newPin?: string; currentActorPassword?: string }
    ): Promise<MutationResult> => {
      const sesCheck = ensureActiveSessionOrExpire();
      if (!sesCheck.ok) return sesCheck;
      const res = await updateMemberCredentialsByOwnerInSnapshot(
        dbRef.current,
        activeCompany.id,
        authUserIdRef.current,
        targetUserId,
        input
      );
      const saved = commitDb(() => res.snapshot);
      if (!saved.ok) {
        return { ok: false, error: saved.error };
      }
      if (!res.ok) {
        return { ok: false, error: res.error || 'Não foi possível atualizar as credenciais.' };
      }
      return { ok: true };
    },
    [activeCompany.id, commitDb, ensureActiveSessionOrExpire]
  );

  const transferCompanyOwnership = useCallback(
    async (input: {
      currentOwnerPassword: string;
      targetUserId: string;
      previousOwnerNewRole?: 'GERENTE' | 'OPERADOR_CAIXA';
    }): Promise<MutationResult> => {
      const sesCheck = ensureActiveSessionOrExpire();
      if (!sesCheck.ok) return sesCheck;
      const res = await transferCompanyOwnershipInSnapshot(
        dbRef.current,
        activeCompany.id,
        authUserIdRef.current,
        input
      );
      const saved = commitDb(() => res.snapshot);
      if (!saved.ok) {
        return { ok: false, error: saved.error };
      }
      if (!res.ok) {
        return { ok: false, error: res.error || 'Não foi possível transferir a propriedade.' };
      }
      return { ok: true };
    },
    [activeCompany.id, commitDb, ensureActiveSessionOrExpire]
  );

  // --------------------------------------------------------------------------
  // Mutações Operacionais Protegidas por Permissão
  // --------------------------------------------------------------------------

  const setActiveCompany = useCallback(
    (companyId: string): MutationResult => {
      const sesCheck = ensureActiveSessionOrExpire();
      if (!sesCheck.ok) return sesCheck;
      const res = switchCompanyInSnapshot(dbRef.current, authUserIdRef.current, companyId);
      const saved = commitDb(() => res.snapshot);
      if (!saved.ok) {
        return { ok: false, error: saved.error };
      }
      if (!res.ok) {
        return { ok: false, error: res.error || 'Não foi possível alternar para esta empresa.' };
      }
      return { ok: true };
    },
    [commitDb, ensureActiveSessionOrExpire]
  );

  const addCompany = useCallback(
    (
      data: Omit<Company, 'id' | 'createdAt'>
    ): { ok: boolean; company?: Company; error?: string } => {
      const sesCheck = ensureActiveSessionOrExpire();
      if (!sesCheck.ok) return { ok: false, error: sesCheck.error };
      const auth = authorizeCompanyAction(
        dbRef.current,
        activeCompany.id,
        authUserIdRef.current,
        'gerenciarEmpresaConfig',
        'Cadastrar nova empresa'
      );
      if (!auth.ok || !auth.actor) {
        persistDeniedAuditIfAny(auth.deniedAudit);
        return {
          ok: false,
          error: auth.error || 'Apenas o proprietário pode cadastrar uma nova empresa.',
        };
      }
      if (!data.nomeFantasia || !data.nomeFantasia.trim()) {
        return { ok: false, error: 'Informe o nome fantasia da empresa.' };
      }

      const now = new Date().toISOString();
      const created: Company = {
        ...data,
        id: generateId('emp'),
        createdAt: now,
      };
      const defaultCats: CategoryRecord[] = DEFAULT_CATEGORY_NAMES.map((nome) => ({
        id: generateId('cat'),
        companyId: created.id,
        nome,
        ativa: true,
        createdAt: now,
      }));
      const syncItem = syncService.createQueueItem(
        created.id,
        'company',
        'UPSERT',
        created.id,
        created.nomeFantasia,
        {
          operationIntent: 'CREATE',
          idempotencyKey: `company_create:${created.id}`,
          payloadSnapshot: created,
          createdAt: now,
        }
      );
      const categorySyncItems = defaultCats.map((cat) =>
        syncService.createQueueItem(created.id, 'category', 'UPSERT', cat.id, cat.nome, {
          operationIntent: 'CREATE',
          idempotencyKey: `category_create:${created.id}:${cat.id}`,
          payloadSnapshot: cat,
          dependsOn: [syncItem.id],
          createdAt: now,
        })
      );

      const ownerMembership: CompanyMembership = {
        id: generateId('mbr'),
        companyId: created.id,
        userId: auth.actor.id,
        papel: 'ADMIN',
        isOriginalOwner: true,
        permissions: { ...OWNER_FULL_PERMISSIONS },
        ativo: true,
        createdByUserId: auth.actor.id,
        createdAt: now,
        updatedAt: now,
      };

      const res = commitDb((prev) =>
        appendIdentityAudit(
          {
            ...prev,
            companies: [...prev.companies, created],
            categories: [...(prev.categories || []), ...defaultCats],
            activeCompanyId: created.id,
            avtCounters: {
              ...(prev.avtCounters || {}),
              [created.id]: 0,
            },
            companyMemberships: [...(prev.companyMemberships || []), ownerMembership],
            companyOwnershipByCompany: {
              ...(prev.companyOwnershipByCompany || {}),
              [created.id]: {
                companyId: created.id,
                status: 'OWNER_REGISTERED',
                ownerClaimedAt: now,
                ownerUserId: auth.actor!.id,
              },
            },
            syncQueue: appendSyncItems(prev.syncQueue, [syncItem, ...categorySyncItems]),
          },
          [
            createAuditEntry({
              companyId: created.id,
              action: 'COMPANY_CREATED',
              actor: auth.actor,
              actorMembership: ownerMembership,
              entity: 'company',
              entityId: created.id,
              result: 'SUCCESS',
              details: `Empresa "${created.nomeFantasia}" criada.`,
              now,
            }),
            createAuditEntry({
              companyId: created.id,
              action: 'OWNER_REGISTERED',
              actor: auth.actor,
              actorMembership: ownerMembership,
              target: auth.actor,
              entity: 'company_membership',
              entityId: ownerMembership.id,
              result: 'SUCCESS',
              details: `Nova empresa "${created.nomeFantasia}" cadastrada pelo proprietário.`,
              now,
            }),
          ]
        )
      );
      if (!res.ok) return { ok: false, error: res.error };
      return { ok: true, company: created };
    },
    [activeCompany.id, commitDb, ensureActiveSessionOrExpire, persistDeniedAuditIfAny]
  );

  const updateCompany = useCallback(
    (id: string, data: Partial<Omit<Company, 'id' | 'createdAt'>>): MutationResult => {
      const sesCheck = ensureActiveSessionOrExpire();
      if (!sesCheck.ok) return sesCheck;
      const auth = authorizeCompanyAction(
        dbRef.current,
        id,
        authUserIdRef.current,
        'gerenciarEmpresaConfig',
        'Atualizar dados da empresa'
      );
      if (!auth.ok) {
        persistDeniedAuditIfAny(auth.deniedAudit);
        return {
          ok: false,
          error: auth.error || 'Apenas o proprietário pode editar os dados da empresa.',
        };
      }
      if (data.nomeFantasia !== undefined && !data.nomeFantasia.trim()) {
        return { ok: false, error: 'O nome fantasia da empresa não pode ficar vazio.' };
      }

      const now = new Date().toISOString();
      return commitDb((prev) => {
        const target = prev.companies.find((c) => c.id === id);
        if (!target) return prev;
        const updated: Company = {
          ...target,
          ...data,
          id: target.id,
          createdAt: target.createdAt,
        };
        return appendIdentityAudit(
          {
            ...prev,
            companies: prev.companies.map((c) => (c.id === id ? updated : c)),
            syncQueue: appendSyncItems(prev.syncQueue, [
              syncService.createQueueItem(
                id,
                'company',
                'UPSERT',
                id,
                updated.nomeFantasia || 'Atualização de empresa',
                {
                  operationIntent: 'UPDATE',
                  payloadSnapshot: updated,
                }
              ),
            ]),
          },
          createAuditEntry({
            companyId: id,
            action: 'COMPANY_UPDATED',
            actor: auth.actor,
            actorMembership: auth.membership,
            entity: 'company',
            entityId: id,
            result: 'SUCCESS',
            details: `Dados cadastrais da empresa "${updated.nomeFantasia}" atualizados.`,
            now,
          })
        );
      });
    },
    [commitDb, ensureActiveSessionOrExpire, persistDeniedAuditIfAny]
  );

  const updateCompanyBranding = useCallback(
    (id: string, branding: CompanyBranding): MutationResult => {
      const sesCheck = ensureActiveSessionOrExpire();
      if (!sesCheck.ok) return sesCheck;
      const auth = authorizeCompanyAction(
        dbRef.current,
        id,
        authUserIdRef.current,
        'gerenciarEmpresaConfig',
        'Atualizar identidade visual da empresa'
      );
      if (!auth.ok) {
        persistDeniedAuditIfAny(auth.deniedAudit);
        return {
          ok: false,
          error: auth.error || 'Apenas o proprietário pode personalizar a empresa.',
        };
      }

      const now = new Date().toISOString();
      const nextBranding: CompanyBranding = {
        ...branding,
        updatedAt: now,
      };
      return commitDb((prev) => {
        const target = prev.companies.find((c) => c.id === id);
        if (!target) return prev;
        const updated: Company = {
          ...target,
          id: target.id,
          createdAt: target.createdAt,
          branding: nextBranding,
        };
        return appendIdentityAudit(
          {
            ...prev,
            companies: prev.companies.map((c) => (c.id === id ? updated : c)),
            syncQueue: appendSyncItems(prev.syncQueue, [
              syncService.createQueueItem(
                id,
                'company',
                'UPSERT',
                id,
                `Identidade visual: ${nextBranding.nomeComercial}`,
                {
                  operationIntent: 'BRANDING',
                  payloadSnapshot: updated,
                }
              ),
            ]),
          },
          createAuditEntry({
            companyId: id,
            action: 'COMPANY_UPDATED',
            actor: auth.actor,
            actorMembership: auth.membership,
            entity: 'company_branding',
            entityId: id,
            result: 'SUCCESS',
            details: `Identidade visual da empresa atualizada (${nextBranding.nomeComercial}).`,
            now,
          })
        );
      });
    },
    [commitDb, ensureActiveSessionOrExpire, persistDeniedAuditIfAny]
  );

  const deleteCompany = useCallback(
    (id: string): MutationResult => {
      const sesCheck = ensureActiveSessionOrExpire();
      if (!sesCheck.ok) return sesCheck;
      const preview = deleteCompanyInSnapshot(dbRef.current, id, {
        actorUserId: authUserIdRef.current,
      });
      if (!preview.ok || !preview.snapshot) {
        if (preview.snapshot) {
          commitDb(() => preview.snapshot!);
        }
        return { ok: false, error: preview.error || 'Não foi possível excluir a empresa.' };
      }
      return commitDb(() => preview.snapshot!);
    },
    [commitDb, ensureActiveSessionOrExpire]
  );

  const addCategory = useCallback(
    (nome: string): { ok: boolean; category?: CategoryRecord; error?: string } => {
      const sesCheck = ensureActiveSessionOrExpire();
      if (!sesCheck.ok) return { ok: false, error: sesCheck.error };
      const companyId = getActiveCompanyId();
      const auth = authorizeCompanyAction(
        dbRef.current,
        companyId,
        authUserIdRef.current,
        'gerenciarProdutosEstoque',
        'Cadastrar categoria de produto'
      );
      if (!auth.ok) {
        persistDeniedAuditIfAny(auth.deniedAudit);
        return {
          ok: false,
          error: auth.error || 'Você não possui permissão para cadastrar categorias.',
        };
      }

      const cleaned = nome.trim();
      if (!cleaned) {
        return { ok: false, error: 'Informe o nome da categoria.' };
      }
      const snapshot = dbRef.current;
      const duplicate = (snapshot.categories || []).find(
        (c) =>
          c.companyId === companyId &&
          c.nome.trim().toLowerCase() === cleaned.toLowerCase()
      );
      if (duplicate) {
        return {
          ok: false,
          error: `A categoria "${duplicate.nome}" já existe nesta empresa.`,
        };
      }
      const created: CategoryRecord = {
        id: generateId('cat'),
        companyId,
        nome: cleaned,
        ativa: true,
        createdAt: new Date().toISOString(),
      };
      const res = commitDb((prev) => ({
        ...prev,
        categories: [...(prev.categories || []), created],
        syncQueue: appendSyncItems(prev.syncQueue, [
          syncService.createQueueItem(companyId, 'category', 'UPSERT', created.id, created.nome, {
            operationIntent: 'CREATE',
            idempotencyKey: `category_create:${companyId}:${created.id}`,
            payloadSnapshot: created,
          }),
        ]),
      }));
      if (!res.ok) return { ok: false, error: res.error };
      return { ok: true, category: created };
    },
    [commitDb, ensureActiveSessionOrExpire, getActiveCompanyId, persistDeniedAuditIfAny]
  );

  const getNextAvtCode = useCallback((): string => {
    const companyId = getActiveCompanyId();
    return computeNextAvtForCompany(dbRef.current, companyId).code;
  }, [getActiveCompanyId]);

  const addProduct = useCallback(
    (
      data: Omit<Product, 'id' | 'companyId' | 'updatedAt' | 'codigoAvt'> & {
        codigoAvt?: string;
      }
    ): { ok: boolean; product?: Product; error?: string } => {
      const sesCheck = ensureActiveSessionOrExpire();
      if (!sesCheck.ok) return { ok: false, error: sesCheck.error };
      const companyId = getActiveCompanyId();
      const auth = authorizeCompanyAction(
        dbRef.current,
        companyId,
        authUserIdRef.current,
        'gerenciarProdutosEstoque',
        'Cadastrar produto'
      );
      if (!auth.ok) {
        persistDeniedAuditIfAny(auth.deniedAudit);
        return {
          ok: false,
          error: auth.error || 'Você não possui permissão para cadastrar produtos.',
        };
      }

      if (!data.nome || !data.nome.trim()) {
        return { ok: false, error: 'Informe o nome do produto.' };
      }
      if (
        !Number.isFinite(data.precoCusto) ||
        data.precoCusto < 0 ||
        !Number.isFinite(data.precoVenda) ||
        data.precoVenda < 0 ||
        !Number.isFinite(data.estoqueAtual) ||
        data.estoqueAtual < 0 ||
        !Number.isFinite(data.estoqueMinimo) ||
        data.estoqueMinimo < 0
      ) {
        return {
          ok: false,
          error: 'Valores de preço e estoque do produto devem ser numéricos e não negativos.',
        };
      }

      const snapshot = dbRef.current;
      const normalizedEan = data.codigoBarras.trim();
      const companyProds = snapshot.products.filter((p) => p.companyId === companyId);

      if (normalizedEan) {
        const duplicateEan = companyProds.find(
          (p) => p.codigoBarras.trim().toLowerCase() === normalizedEan.toLowerCase()
        );
        if (duplicateEan) {
          return {
            ok: false,
            error: duplicateEan.ativo
              ? `Código de barras "${normalizedEan}" já está cadastrado no produto "${duplicateEan.nome}" nesta empresa.`
              : `Código de barras "${normalizedEan}" pertence ao produto inativo "${duplicateEan.nome}" (${duplicateEan.codigoAvt}). Reative-o no filtro de inativos.`,
          };
        }
        const conflictWithAvt = companyProds.find(
          (p) => p.codigoAvt.trim().toLowerCase() === normalizedEan.toLowerCase()
        );
        if (conflictWithAvt) {
          return {
            ok: false,
            error: `O código "${normalizedEan}" conflita com o código AVT de "${conflictWithAvt.nome}".`,
          };
        }
      }

      const { code: nextAvt, counterNumber } = computeNextAvtForCompany(snapshot, companyId);
      const desiredAvt = (data.codigoAvt || nextAvt).trim().toUpperCase();
      const duplicateAvt =
        companyProds.some((p) => p.codigoAvt.trim().toUpperCase() === desiredAvt) ||
        snapshot.stockMovements.some(
          (m) =>
            m.companyId === companyId &&
            m.codigoBarras.trim().toUpperCase() === desiredAvt
        );
      const finalAvt = duplicateAvt ? nextAvt : desiredAvt;

      const finalAvtMatch = /^AVT-(\d+)$/i.exec(finalAvt);
      const finalCounter = Math.max(
        counterNumber,
        finalAvtMatch ? parseInt(finalAvtMatch[1], 10) : counterNumber
      );

      const categoryName = String(data.categoria || 'Mercearia').trim() || 'Mercearia';
      const now = new Date().toISOString();
      let matchedCategory = (snapshot.categories || []).find(
        (c) =>
          c.companyId === companyId &&
          c.nome.trim().toLowerCase() === categoryName.toLowerCase()
      );
      let newCategoryRecord: CategoryRecord | null = null;
      if (!matchedCategory) {
        newCategoryRecord = {
          id: generateId('cat'),
          companyId,
          nome: categoryName,
          ativa: true,
          createdAt: now,
        };
        matchedCategory = newCategoryRecord;
      }

      const created: Product = {
        ...data,
        id: generateId('prod'),
        companyId,
        categoria: categoryName,
        categoryId: data.categoryId || matchedCategory.id,
        codigoAvt: finalAvt,
        codigoBarras: normalizedEan,
        precoCusto: roundMoney(data.precoCusto),
        precoVenda: roundMoney(data.precoVenda),
        estoqueAtual: roundQuantity(data.estoqueAtual),
        estoqueMinimo: roundQuantity(data.estoqueMinimo),
        ativo: data.ativo !== false,
        updatedAt: now,
      };
      const initialMovement: StockMovement | null =
        created.estoqueAtual > 0
          ? {
              id: generateId('mov'),
              companyId,
              productId: created.id,
              userId: auth.actor?.id,
              productName: created.nome,
              codigoBarras: created.codigoBarras || created.codigoAvt,
              tipo: 'ENTRADA',
              quantidade: created.estoqueAtual,
              estoqueAnterior: 0,
              estoquePosterior: created.estoqueAtual,
              motivo: 'Estoque inicial no cadastro',
              createdAt: now,
            }
          : null;

      const syncItems: SyncQueueItem[] = [];
      if (newCategoryRecord) {
        syncItems.push(
          syncService.createQueueItem(
            companyId,
            'category',
            'UPSERT',
            newCategoryRecord.id,
            newCategoryRecord.nome,
            {
              operationIntent: 'CREATE',
              idempotencyKey: `category_create:${companyId}:${newCategoryRecord.id}`,
              payloadSnapshot: newCategoryRecord,
              createdAt: now,
            }
          )
        );
      }

      const productSyncItem = syncService.createQueueItem(
        companyId,
        'product',
        'UPSERT',
        created.id,
        created.nome,
        {
          operationIntent: 'CREATE',
          cadastralFieldsOnly: false,
          idempotencyKey: `product_create:${companyId}:${created.id}`,
          payloadSnapshot: created,
          createdAt: now,
        }
      );
      syncItems.push(productSyncItem);

      if (initialMovement) {
        syncItems.push(
          syncService.createQueueItem(
            companyId,
            'stock_movement',
            'UPSERT',
            initialMovement.id,
            initialMovement.motivo,
            {
              operationIntent: 'STOCK_ADJUSTMENT',
              stockOperation: {
                mode: 'NONE',
                delta: 0,
                expectedPreviousStock: 0,
                targetStock: created.estoqueAtual,
                productId: created.id,
                applyRemoteStockChange: false,
              },
              idempotencyKey: `stock_movement:${companyId}:${initialMovement.id}`,
              payloadSnapshot: initialMovement,
              dependsOn: [productSyncItem.id],
              createdAt: now,
            }
          )
        );
      }

      const res = commitDb((prev) => ({
        ...prev,
        categories: newCategoryRecord
          ? [...(prev.categories || []), newCategoryRecord]
          : prev.categories,
        avtCounters: {
          ...(prev.avtCounters || {}),
          [companyId]: Math.max(prev.avtCounters?.[companyId] || 0, finalCounter),
        },
        products: [created, ...prev.products],
        stockMovements: initialMovement
          ? [initialMovement, ...prev.stockMovements]
          : prev.stockMovements,
        syncQueue: appendSyncItems(prev.syncQueue, syncItems),
      }));
      if (!res.ok) return { ok: false, error: res.error };
      return { ok: true, product: created };
    },
    [commitDb, ensureActiveSessionOrExpire, getActiveCompanyId, persistDeniedAuditIfAny]
  );

  const updateProduct = useCallback(
    (
      id: string,
      data: Partial<Omit<Product, 'id' | 'companyId' | 'codigoAvt'>>
    ): MutationResult => {
      const sesCheck = ensureActiveSessionOrExpire();
      if (!sesCheck.ok) return sesCheck;
      const companyId = getActiveCompanyId();
      const auth = authorizeCompanyAction(
        dbRef.current,
        companyId,
        authUserIdRef.current,
        'gerenciarProdutosEstoque',
        'Editar produto'
      );
      if (!auth.ok) {
        persistDeniedAuditIfAny(auth.deniedAudit);
        return {
          ok: false,
          error: auth.error || 'Você não possui permissão para editar produtos.',
        };
      }
      if (
        (data.precoCusto !== undefined && (!Number.isFinite(data.precoCusto) || data.precoCusto < 0)) ||
        (data.precoVenda !== undefined && (!Number.isFinite(data.precoVenda) || data.precoVenda < 0)) ||
        (data.estoqueMinimo !== undefined && (!Number.isFinite(data.estoqueMinimo) || data.estoqueMinimo < 0))
      ) {
        return {
          ok: false,
          error: 'Valores de preço e estoque mínimo devem ser numéricos e não negativos.',
        };
      }

      const snapshot = dbRef.current;
      const target = snapshot.products.find(
        (p) => p.id === id && p.companyId === companyId
      );
      if (!target) {
        return { ok: false, error: 'Produto não encontrado na empresa ativa.' };
      }

      if (data.codigoBarras !== undefined) {
        const normalizedEan = data.codigoBarras.trim();
        if (normalizedEan) {
          const duplicate = snapshot.products.find(
            (p) =>
              p.companyId === target.companyId &&
              p.id !== id &&
              (p.codigoBarras.trim().toLowerCase() === normalizedEan.toLowerCase() ||
                p.codigoAvt.trim().toLowerCase() === normalizedEan.toLowerCase())
          );
          if (duplicate) {
            return {
              ok: false,
              error: `Código "${normalizedEan}" já está em uso pelo produto "${duplicate.nome}" nesta empresa.`,
            };
          }
        }
      }

      const nextCategoryName = String(data.categoria ?? target.categoria ?? 'Mercearia').trim() || 'Mercearia';
      const matchedCategory = (snapshot.categories || []).find(
        (c) =>
          c.companyId === target.companyId &&
          c.nome.trim().toLowerCase() === nextCategoryName.toLowerCase()
      );

      let targetFound = false;
      const commitRes = commitDb((prev) => {
        const currentTarget = prev.products.find(
          (p) => p.id === id && p.companyId === companyId
        );
        if (!currentTarget) return prev;
        targetFound = true;
        const updatedProduct: Product = {
          ...currentTarget,
          ...data,
          id: currentTarget.id,
          companyId: currentTarget.companyId,
          categoria: nextCategoryName,
          estoqueAtual: currentTarget.estoqueAtual,
          precoCusto:
            data.precoCusto !== undefined ? roundMoney(data.precoCusto) : currentTarget.precoCusto,
          precoVenda:
            data.precoVenda !== undefined ? roundMoney(data.precoVenda) : currentTarget.precoVenda,
          estoqueMinimo:
            data.estoqueMinimo !== undefined
              ? roundQuantity(data.estoqueMinimo)
              : currentTarget.estoqueMinimo,
          categoryId: data.categoryId || matchedCategory?.id || currentTarget.categoryId,
          codigoAvt: currentTarget.codigoAvt,
          codigoBarras:
            data.codigoBarras !== undefined ? data.codigoBarras.trim() : currentTarget.codigoBarras,
          updatedAt: new Date().toISOString(),
        };
        return {
          ...prev,
          products: prev.products.map((p) =>
            p.id === id && p.companyId === companyId ? updatedProduct : p
          ),
          syncQueue: appendSyncItems(prev.syncQueue, [
            syncService.createQueueItem(
              currentTarget.companyId,
              'product',
              'UPSERT',
              id,
              updatedProduct.nome,
              {
                operationIntent: 'UPDATE',
                cadastralFieldsOnly: true,
                payloadSnapshot: updatedProduct,
              }
            ),
          ]),
        };
      });
      if (!commitRes.ok) return commitRes;
      if (!targetFound) {
        return { ok: false, error: 'Produto não encontrado na empresa ativa.' };
      }
      return { ok: true };
    },
    [commitDb, ensureActiveSessionOrExpire, getActiveCompanyId, persistDeniedAuditIfAny]
  );

  // Exclusão lógica segura (ativo = false), preservando vendas e movimentações históricas
  const deleteProduct = useCallback(
    (id: string): MutationResult => {
      const sesCheck = ensureActiveSessionOrExpire();
      if (!sesCheck.ok) return sesCheck;
      const companyId = getActiveCompanyId();
      const res = softDeleteProductInSnapshot(
        dbRef.current,
        companyId,
        id,
        new Date().toISOString(),
        authUserIdRef.current
      );
      if (!res.ok || !res.snapshot) {
        if (res.snapshot) commitDb(() => res.snapshot!);
        return { ok: false, error: res.error || 'Não foi possível inativar o produto.' };
      }
      return commitDb(() => res.snapshot!);
    },
    [commitDb, ensureActiveSessionOrExpire, getActiveCompanyId]
  );

  const reactivateProduct = useCallback(
    (id: string): MutationResult => {
      const sesCheck = ensureActiveSessionOrExpire();
      if (!sesCheck.ok) return sesCheck;
      const companyId = getActiveCompanyId();
      const res = reactivateProductInSnapshot(
        dbRef.current,
        companyId,
        id,
        new Date().toISOString(),
        authUserIdRef.current
      );
      if (!res.ok || !res.snapshot) {
        if (res.snapshot) commitDb(() => res.snapshot!);
        return { ok: false, error: res.error || 'Não foi possível reativar o produto.' };
      }
      return commitDb(() => res.snapshot!);
    },
    [commitDb, ensureActiveSessionOrExpire, getActiveCompanyId]
  );

  const registerStockMovement = useCallback(
    (input: StockAdjustmentInput): MutationResult => {
      const sesCheck = ensureActiveSessionOrExpire();
      if (!sesCheck.ok) return sesCheck;
      const companyId = getActiveCompanyId();
      const res = registerStockMovementInSnapshot(
        dbRef.current,
        companyId,
        input,
        new Date().toISOString(),
        authUserIdRef.current
      );
      if (!res.ok || !res.snapshot) {
        if (res.snapshot) commitDb(() => res.snapshot!);
        return { ok: false, error: res.error || 'Não foi possível movimentar o estoque.' };
      }
      return commitDb(() => res.snapshot!);
    },
    [commitDb, ensureActiveSessionOrExpire, getActiveCompanyId]
  );

  const createSale = useCallback(
    (input: CreateSaleInput): { ok: boolean; sale?: Sale; error?: string } => {
      const sesCheck = ensureActiveSessionOrExpire();
      if (!sesCheck.ok) return { ok: false, error: sesCheck.error };
      const res = createSaleInSnapshot(dbRef.current, activeCompany.id, input, {
        actorUserId: authUserIdRef.current,
      });
      if (!res.ok || !res.snapshot || !res.sale) {
        if (res.snapshot) commitDb(() => res.snapshot!);
        return { ok: false, error: res.error || 'Erro ao registrar venda.' };
      }
      const commitRes = commitDb(() => res.snapshot!);
      if (!commitRes.ok) {
        return { ok: false, error: commitRes.error };
      }
      return { ok: true, sale: res.sale };
    },
    [activeCompany.id, commitDb, ensureActiveSessionOrExpire]
  );

  const cancelSale = useCallback(
    (saleId: string): MutationResult => {
      const sesCheck = ensureActiveSessionOrExpire();
      if (!sesCheck.ok) return sesCheck;
      const res = cancelSaleInSnapshot(
        dbRef.current,
        activeCompany.id,
        saleId,
        new Date().toISOString(),
        authUserIdRef.current
      );
      if (!res.ok || !res.snapshot) {
        if (res.snapshot) commitDb(() => res.snapshot!);
        return { ok: false, error: res.error || 'Não foi possível cancelar a venda.' };
      }
      return commitDb(() => res.snapshot!);
    },
    [activeCompany.id, commitDb, ensureActiveSessionOrExpire]
  );

  const openCashSession = useCallback(
    (input: OpenCashSessionInput): { ok: boolean; session?: CashRegisterSession; error?: string } => {
      const sesCheck = ensureActiveSessionOrExpire();
      if (!sesCheck.ok) return { ok: false, error: sesCheck.error };
      const res = openCashSessionInSnapshot(dbRef.current, activeCompany.id, input, {
        actorUserId: authUserIdRef.current,
      });
      if (!res.ok || !res.snapshot || !res.session) {
        if (res.snapshot) commitDb(() => res.snapshot!);
        return { ok: false, error: res.error || 'Não foi possível abrir o caixa.' };
      }
      const commitRes = commitDb(() => res.snapshot!);
      if (!commitRes.ok) {
        return { ok: false, error: commitRes.error };
      }
      return { ok: true, session: res.session };
    },
    [activeCompany.id, commitDb, ensureActiveSessionOrExpire]
  );

  const registerCashMovement = useCallback(
    (input: RegisterCashMovementInput): { ok: boolean; movement?: CashMovement; error?: string } => {
      const sesCheck = ensureActiveSessionOrExpire();
      if (!sesCheck.ok) return { ok: false, error: sesCheck.error };
      const res = registerCashMovementInSnapshot(dbRef.current, activeCompany.id, input, {
        actorUserId: authUserIdRef.current,
      });
      if (!res.ok || !res.snapshot || !res.movement) {
        if (res.snapshot) commitDb(() => res.snapshot!);
        return { ok: false, error: res.error || 'Não foi possível registrar a movimentação.' };
      }
      const commitRes = commitDb(() => res.snapshot!);
      if (!commitRes.ok) {
        return { ok: false, error: commitRes.error };
      }
      return { ok: true, movement: res.movement };
    },
    [activeCompany.id, commitDb, ensureActiveSessionOrExpire]
  );

  const closeCashSession = useCallback(
    (input: CloseCashSessionInput): { ok: boolean; session?: CashRegisterSession; error?: string } => {
      const sesCheck = ensureActiveSessionOrExpire();
      if (!sesCheck.ok) return { ok: false, error: sesCheck.error };
      const res = closeCashSessionInSnapshot(dbRef.current, activeCompany.id, input, {
        actorUserId: authUserIdRef.current,
      });
      if (!res.ok || !res.snapshot || !res.session) {
        if (res.snapshot) commitDb(() => res.snapshot!);
        return { ok: false, error: res.error || 'Não foi possível fechar o caixa.' };
      }
      const commitRes = commitDb(() => res.snapshot!);
      if (!commitRes.ok) {
        return { ok: false, error: commitRes.error };
      }
      return { ok: true, session: res.session };
    },
    [activeCompany.id, commitDb, ensureActiveSessionOrExpire]
  );

  const setCashControlEnabled = useCallback(
    (enabled: boolean): MutationResult => {
      const sesCheck = ensureActiveSessionOrExpire();
      if (!sesCheck.ok) return sesCheck;
      const res = setCashControlEnabledInSnapshot(dbRef.current, activeCompany.id, enabled, {
        actorUserId: authUserIdRef.current,
      });
      if (!res.ok || !res.snapshot) {
        if (res.snapshot) commitDb(() => res.snapshot!);
        return { ok: false, error: res.error || 'Não foi possível atualizar a configuração de caixa.' };
      }
      return commitDb(() => res.snapshot!);
    },
    [activeCompany.id, commitDb, ensureActiveSessionOrExpire]
  );

  const addTransaction = useCallback(
    (
      data: Omit<FinancialTransaction, 'id' | 'companyId' | 'createdAt'>
    ): { ok: boolean; transaction?: FinancialTransaction; error?: string } => {
      const sesCheck = ensureActiveSessionOrExpire();
      if (!sesCheck.ok) return { ok: false, error: sesCheck.error };
      const auth = authorizeCompanyAction(
        dbRef.current,
        activeCompany.id,
        authUserIdRef.current,
        'gerenciarFinanceiro',
        'Cadastrar lançamento financeiro'
      );
      if (!auth.ok) {
        persistDeniedAuditIfAny(auth.deniedAudit);
        return {
          ok: false,
          error: auth.error || 'Você não possui permissão para lançar registros financeiros.',
        };
      }
      const safeValor = roundMoney(data.valor);
      if (!Number.isFinite(safeValor) || safeValor <= 0) {
        return { ok: false, error: 'O valor do lançamento financeiro deve ser maior que zero.' };
      }

      const now = new Date().toISOString();
      const created: FinancialTransaction = {
        ...data,
        valor: safeValor,
        id: generateId('fin'),
        companyId: activeCompany.id,
        userId: auth.actor?.id,
        saleId: undefined,
        createdAt: now,
      };
      const res = commitDb((prev) =>
        appendIdentityAudit(
          {
            ...prev,
            transactions: [created, ...prev.transactions],
            syncQueue: appendSyncItems(prev.syncQueue, [
              syncService.createQueueItem(
                activeCompany.id,
                'transaction',
                'UPSERT',
                created.id,
                created.descricao,
                {
                  operationIntent: 'CREATE',
                  idempotencyKey: `transaction_create:${activeCompany.id}:${created.id}`,
                  payloadSnapshot: created,
                  createdAt: created.createdAt,
                }
              ),
            ]),
          },
          createAuditEntry({
            companyId: activeCompany.id,
            action: 'FINANCIAL_TX_CREATED',
            actor: auth.actor,
            actorMembership: auth.membership,
            entity: 'financial_transaction',
            entityId: created.id,
            result: 'SUCCESS',
            details: `${created.tipo} "${created.descricao}" (R$ ${created.valor.toFixed(2)}) lançada.`,
            now,
          })
        )
      );
      if (!res.ok) return { ok: false, error: res.error };
      return { ok: true, transaction: created };
    },
    [activeCompany.id, commitDb, ensureActiveSessionOrExpire, persistDeniedAuditIfAny]
  );

  const updateTransaction = useCallback(
    (
      id: string,
      data: Partial<Omit<FinancialTransaction, 'id' | 'companyId' | 'createdAt'>>
    ): MutationResult => {
      const sesCheck = ensureActiveSessionOrExpire();
      if (!sesCheck.ok) return sesCheck;
      const auth = authorizeCompanyAction(
        dbRef.current,
        activeCompany.id,
        authUserIdRef.current,
        'gerenciarFinanceiro',
        'Editar lançamento financeiro'
      );
      if (!auth.ok) {
        persistDeniedAuditIfAny(auth.deniedAudit);
        return {
          ok: false,
          error: auth.error || 'Você não possui permissão para editar lançamentos financeiros.',
        };
      }
      if (data.valor !== undefined) {
        const safeValor = roundMoney(data.valor);
        if (!Number.isFinite(safeValor) || safeValor <= 0) {
          return { ok: false, error: 'O valor do lançamento financeiro deve ser maior que zero.' };
        }
      }

      const existing = dbRef.current.transactions.find(
        (t) => t.id === id && t.companyId === activeCompany.id
      );
      if (
        existing?.saleId &&
        isSaleLockedByClosedCashSession(dbRef.current, activeCompany.id, existing.saleId)
      ) {
        return {
          ok: false,
          error:
            'Este lançamento está vinculado a uma venda de um caixa já fechado e não pode ser alterado.',
        };
      }
      const now = new Date().toISOString();
      return commitDb((prev) => {
        const target = prev.transactions.find(
          (t) => t.id === id && t.companyId === activeCompany.id
        );
        if (!target) return prev;
        const nextStatus = data.status ?? target.status;
        const updatedTx: FinancialTransaction = {
          ...target,
          ...data,
          id: target.id,
          companyId: target.companyId,
          createdAt: target.createdAt,
          saleId: target.saleId,
          valor: data.valor !== undefined ? roundMoney(data.valor) : target.valor,
          dataPagamento:
            nextStatus === 'PAGO'
              ? data.dataPagamento ?? target.dataPagamento ?? getTodayISO()
              : undefined,
          formaPagamento:
            nextStatus === 'PAGO'
              ? data.formaPagamento ?? target.formaPagamento ?? 'PIX'
              : data.formaPagamento,
        };
        return appendIdentityAudit(
          {
            ...prev,
            transactions: prev.transactions.map((t) =>
              t.id === id && t.companyId === activeCompany.id ? updatedTx : t
            ),
            syncQueue: appendSyncItems(prev.syncQueue, [
              syncService.createQueueItem(
                activeCompany.id,
                'transaction',
                'UPSERT',
                id,
                updatedTx.descricao || 'Atualização financeira',
                { operationIntent: 'UPDATE', payloadSnapshot: updatedTx }
              ),
            ]),
          },
          createAuditEntry({
            companyId: activeCompany.id,
            action: 'FINANCIAL_TX_UPDATED',
            actor: auth.actor,
            actorMembership: auth.membership,
            entity: 'financial_transaction',
            entityId: updatedTx.id,
            result: 'SUCCESS',
            details: `Lançamento "${updatedTx.descricao}" atualizado (R$ ${updatedTx.valor.toFixed(2)}, ${updatedTx.status}).`,
            now,
          })
        );
      });
    },
    [activeCompany.id, commitDb, ensureActiveSessionOrExpire, persistDeniedAuditIfAny]
  );

  const settleTransaction = useCallback(
    (id: string, formaPagamento: PaymentMethod, dataPagamento?: string): MutationResult => {
      const sesCheck = ensureActiveSessionOrExpire();
      if (!sesCheck.ok) return sesCheck;
      const auth = authorizeCompanyAction(
        dbRef.current,
        activeCompany.id,
        authUserIdRef.current,
        'gerenciarFinanceiro',
        'Dar baixa em lançamento financeiro'
      );
      if (!auth.ok) {
        persistDeniedAuditIfAny(auth.deniedAudit);
        return {
          ok: false,
          error: auth.error || 'Você não possui permissão para baixar lançamentos financeiros.',
        };
      }

      const existing = dbRef.current.transactions.find(
        (t) => t.id === id && t.companyId === activeCompany.id
      );
      if (
        existing?.saleId &&
        isSaleLockedByClosedCashSession(dbRef.current, activeCompany.id, existing.saleId)
      ) {
        return {
          ok: false,
          error:
            'Este lançamento está vinculado a uma venda de um caixa já fechado e não pode ser alterado.',
        };
      }
      const paidDate = dataPagamento || getTodayISO();
      const now = new Date().toISOString();
      return commitDb((prev) => {
        const target = prev.transactions.find(
          (t) => t.id === id && t.companyId === activeCompany.id
        );
        if (!target) return prev;
        const updatedTx: FinancialTransaction = {
          ...target,
          status: 'PAGO',
          formaPagamento,
          dataPagamento: paidDate,
        };
        return appendIdentityAudit(
          {
            ...prev,
            transactions: prev.transactions.map((t) =>
              t.id === id && t.companyId === activeCompany.id ? updatedTx : t
            ),
            syncQueue: appendSyncItems(prev.syncQueue, [
              syncService.createQueueItem(
                activeCompany.id,
                'transaction',
                'UPSERT',
                id,
                `Baixa financeira (${formaPagamento})`,
                { operationIntent: 'UPDATE', payloadSnapshot: updatedTx }
              ),
            ]),
          },
          createAuditEntry({
            companyId: activeCompany.id,
            action: 'FINANCIAL_TX_SETTLED',
            actor: auth.actor,
            actorMembership: auth.membership,
            entity: 'financial_transaction',
            entityId: updatedTx.id,
            result: 'SUCCESS',
            details: `Baixa registrada em "${updatedTx.descricao}" via ${formaPagamento} (R$ ${updatedTx.valor.toFixed(2)}).`,
            now,
          })
        );
      });
    },
    [activeCompany.id, commitDb, ensureActiveSessionOrExpire, persistDeniedAuditIfAny]
  );

  const toggleTransactionStatus = useCallback(
    (
      id: string,
      options?: { formaPagamento?: PaymentMethod; dataPagamento?: string }
    ): MutationResult => {
      const sesCheck = ensureActiveSessionOrExpire();
      if (!sesCheck.ok) return sesCheck;
      const auth = authorizeCompanyAction(
        dbRef.current,
        activeCompany.id,
        authUserIdRef.current,
        'gerenciarFinanceiro',
        'Alterar status de lançamento financeiro'
      );
      if (!auth.ok) {
        persistDeniedAuditIfAny(auth.deniedAudit);
        return {
          ok: false,
          error: auth.error || 'Você não possui permissão para alterar lançamentos financeiros.',
        };
      }

      const existing = dbRef.current.transactions.find(
        (t) => t.id === id && t.companyId === activeCompany.id
      );
      if (
        existing?.saleId &&
        isSaleLockedByClosedCashSession(dbRef.current, activeCompany.id, existing.saleId)
      ) {
        return {
          ok: false,
          error:
            'Este lançamento está vinculado a uma venda de um caixa já fechado e não pode ser alterado.',
        };
      }
      const today = options?.dataPagamento || getTodayISO();
      const now = new Date().toISOString();
      return commitDb((prev) => {
        const target = prev.transactions.find(
          (t) => t.id === id && t.companyId === activeCompany.id
        );
        if (!target) return prev;
        const nextStatus = target.status === 'PAGO' ? 'PENDENTE' : 'PAGO';
        const updatedTx: FinancialTransaction = {
          ...target,
          status: nextStatus,
          dataPagamento: nextStatus === 'PAGO' ? today : undefined,
          formaPagamento:
            nextStatus === 'PAGO'
              ? options?.formaPagamento || target.formaPagamento || 'PIX'
              : target.formaPagamento,
        };
        return appendIdentityAudit(
          {
            ...prev,
            transactions: prev.transactions.map((t) =>
              t.id === id && t.companyId === activeCompany.id ? updatedTx : t
            ),
            syncQueue: appendSyncItems(prev.syncQueue, [
              syncService.createQueueItem(
                activeCompany.id,
                'transaction',
                'UPSERT',
                id,
                'Alteração de status financeiro',
                { operationIntent: 'UPDATE', payloadSnapshot: updatedTx }
              ),
            ]),
          },
          createAuditEntry({
            companyId: activeCompany.id,
            action: nextStatus === 'PAGO' ? 'FINANCIAL_TX_SETTLED' : 'FINANCIAL_TX_UPDATED',
            actor: auth.actor,
            actorMembership: auth.membership,
            entity: 'financial_transaction',
            entityId: updatedTx.id,
            result: 'SUCCESS',
            details: `Status de "${updatedTx.descricao}" alterado para ${nextStatus} (R$ ${updatedTx.valor.toFixed(2)}).`,
            now,
          })
        );
      });
    },
    [activeCompany.id, commitDb, ensureActiveSessionOrExpire, persistDeniedAuditIfAny]
  );

  const deleteTransaction = useCallback(
    (id: string): MutationResult => {
      const sesCheck = ensureActiveSessionOrExpire();
      if (!sesCheck.ok) return sesCheck;
      const auth = authorizeCompanyAction(
        dbRef.current,
        activeCompany.id,
        authUserIdRef.current,
        'gerenciarFinanceiro',
        'Excluir lançamento financeiro'
      );
      if (!auth.ok) {
        persistDeniedAuditIfAny(auth.deniedAudit);
        return {
          ok: false,
          error: auth.error || 'Você não possui permissão para excluir lançamentos financeiros.',
        };
      }

      const existing = dbRef.current.transactions.find(
        (t) => t.id === id && t.companyId === activeCompany.id
      );
      if (
        existing?.saleId &&
        isSaleLockedByClosedCashSession(dbRef.current, activeCompany.id, existing.saleId)
      ) {
        return {
          ok: false,
          error:
            'Este lançamento está vinculado a uma venda de um caixa já fechado e não pode ser excluído.',
        };
      }
      const now = new Date().toISOString();
      return commitDb((prev) => {
        const target = prev.transactions.find(
          (t) => t.id === id && t.companyId === activeCompany.id
        );
        const nextBase: AppDatabaseSnapshot = {
          ...prev,
          transactions: prev.transactions.filter(
            (t) => !(t.id === id && t.companyId === activeCompany.id)
          ),
          syncQueue: target
            ? appendSyncItems(prev.syncQueue, [
                syncService.createQueueItem(
                  activeCompany.id,
                  'transaction',
                  'DELETE',
                  id,
                  target.descricao,
                  {
                    operationIntent: 'DELETE',
                    idempotencyKey: `transaction_delete:${activeCompany.id}:${id}`,
                    payloadSnapshot: target,
                  }
                ),
              ])
            : prev.syncQueue,
        };
        return target
          ? appendIdentityAudit(
              nextBase,
              createAuditEntry({
                companyId: activeCompany.id,
                action: 'FINANCIAL_TX_DELETED',
                actor: auth.actor,
                actorMembership: auth.membership,
                entity: 'financial_transaction',
                entityId: target.id,
                result: 'SUCCESS',
                details: `Lançamento "${target.descricao}" (R$ ${target.valor.toFixed(2)}) excluído.`,
                now,
              })
            )
          : nextBase;
      });
    },
    [activeCompany.id, commitDb, ensureActiveSessionOrExpire, persistDeniedAuditIfAny]
  );

  const resetDemoData = useCallback((): MutationResult => {
    const sesCheck = ensureActiveSessionOrExpire();
    if (!sesCheck.ok) return sesCheck;
    const auth = authorizeCompanyAction(
      dbRef.current,
      getActiveCompanyId(),
      authUserIdRef.current,
      'gerenciarEmpresaConfig',
      'Restaurar dados demonstrativos'
    );
    if (!auth.ok) {
      persistDeniedAuditIfAny(auth.deniedAudit);
      return {
        ok: false,
        error: auth.error || 'Apenas o proprietário pode restaurar os dados demonstrativos.',
      };
    }

    const res = activeRepository.resetToDemo();
    if (!res.ok || !res.snapshot) {
      const errorMsg = res.error || 'Erro ao restaurar dados demonstrativos.';
      setPersistenceError(errorMsg);
      return { ok: false, error: errorMsg };
    }
    storageReadBlockedRef.current = false;
    readCorruptionErrorRef.current = null;
    dbRef.current = res.snapshot;
    setDb(res.snapshot);
    setPersistenceError(null);
    clearAuthenticatedSession();
    return { ok: true };
  }, [activeRepository, clearAuthenticatedSession, ensureActiveSessionOrExpire, getActiveCompanyId, persistDeniedAuditIfAny]);

  const exportBackup = useCallback((): MutationResult => {
    const sesCheck = ensureActiveSessionOrExpire();
    if (!sesCheck.ok) return sesCheck;
    const auth = authorizeCompanyAction(
      dbRef.current,
      activeCompany.id,
      authUserIdRef.current,
      'gerenciarEmpresaConfig',
      'Exportar backup JSON'
    );
    if (!auth.ok) {
      persistDeniedAuditIfAny(auth.deniedAudit);
      return {
        ok: false,
        error: auth.error || 'Apenas o proprietário pode exportar o backup da empresa.',
      };
    }
    const json = exportSafeCompanyBackupJson(dbRef.current, activeCompany.id);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `avanty-gestao-backup-${activeCompany.id}-${getTodayISO()}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    commitDb((prev) =>
      appendIdentityAudit(
        prev,
        createAuditEntry({
          companyId: activeCompany.id,
          action: 'BACKUP_EXPORTED',
          actor: auth.actor,
          actorMembership: auth.membership,
          entity: 'company_backup',
          entityId: activeCompany.id,
          result: 'SUCCESS',
          details: `Backup JSON seguro (sem segredos/credenciais e isolado por empresa) exportado para "${activeCompany.nomeFantasia}".`,
        })
      )
    );
    return { ok: true };
  }, [activeCompany.id, activeCompany.nomeFantasia, commitDb, ensureActiveSessionOrExpire, persistDeniedAuditIfAny]);

  const value: GestaoContextValue = {
    db,
    activeCompany,
    activeTheme,
    companyCategories,
    companyProducts,
    companyMovements,
    companySales,
    companyTransactions,
    companyCashSessions,
    companyCashMovements,
    activeCashSession,
    isCashControlEnabled,
    repositoryDriver: activeRepository.driverName,
    storageMode: driverStatus.mode,
    syncStatus,
    pendingSyncCount,
    isOnline,
    persistenceError,
    clearPersistenceError,
    currentUser,
    currentMembership,
    currentPermissions,
    activeCompanyOwnership,
    allowedCompanyIds,
    allowedCompanies,
    isAuthenticatedForActiveCompany,
    companyMembers,
    companyInvitations,
    companyIdentityAudits,
    registerFirstOwner,
    registerCompanyWithFirstOwner,
    loginWithPassword,
    loginWithPin,
    logout,
    recoverAccessWithRecoveryKey,
    rotateRecoveryKey,
    createCompanyMember,
    createCompanyInvitation,
    revokeCompanyInvitation,
    acceptCompanyInvitation,
    updateCompanyMemberPermissions,
    setCompanyMemberActive,
    removeCompanyMember,
    updateMemberCredentials,
    transferCompanyOwnership,
    setActiveCompany,
    addCompany,
    updateCompany,
    updateCompanyBranding,
    deleteCompany,
    addCategory,
    getNextAvtCode,
    addProduct,
    updateProduct,
    deleteProduct,
    reactivateProduct,
    registerStockMovement,
    createSale,
    cancelSale,
    openCashSession,
    registerCashMovement,
    closeCashSession,
    setCashControlEnabled,
    addTransaction,
    updateTransaction,
    settleTransaction,
    toggleTransactionStatus,
    deleteTransaction,
    resetDemoData,
    exportBackup,
  };

  return <GestaoContext.Provider value={value}>{children}</GestaoContext.Provider>;
};

export function useGestao(): GestaoContextValue {
  const ctx = useContext(GestaoContext);
  if (!ctx) {
    throw new Error('useGestao deve ser usado dentro de GestaoProvider');
  }
  return ctx;
}
