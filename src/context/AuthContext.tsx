import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { getSupabasePublicConfig } from '../lib/supabaseConfig';
import {
  AUTH_SESSION_STORAGE_KEY,
  clearPersistedAuthSession,
  createLocalAuthSession,
  DEFAULT_SESSION_POLICY,
  getSafeAuthLocalStorage,
  loadPersistedAuthSession,
  persistAuthSession,
  SessionDescriptor,
  touchSessionDescriptor,
} from '../services/authService';
import { AuthSessionState, UserRole } from '../types/domain';
import { EMPTY_PERMISSIONS } from '../utils/identityStore';

interface AuthContextValue {
  authenticatedUserId: string | null;
  authMethod: 'PASSWORD' | 'PIN' | null;
  sessionDescriptor: SessionDescriptor | null;
  expirationNotice: string | null;
  session: AuthSessionState;
  currentRole: UserRole | null;
  canManageCompany: boolean;
  canManageProducts: boolean;
  canDeleteRecords: boolean;
  canViewFinancialReports: boolean;
  setAuthenticatedSession: (
    userId: string,
    method: 'PASSWORD' | 'PIN'
  ) => { ok: boolean; error?: string };
  touchSession: () => void;
  expireSession: (reasonMessage: string) => void;
  clearExpirationNotice: () => void;
  clearAuthenticatedSession: () => void;
  syncResolvedSession: (nextSession: AuthSessionState) => void;
  signInWithPassword: (email: string, _password: string) => Promise<{ ok: boolean; error?: string }>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const supabaseConfig = useMemo(() => getSupabasePublicConfig(), []);
  const [initialSessionLoad] = useState(() => loadPersistedAuthSession(getSafeAuthLocalStorage()));

  const [authenticatedUserId, setAuthenticatedUserId] = useState<string | null>(
    () => initialSessionLoad.session?.userId ?? null
  );
  const [authMethod, setAuthMethod] = useState<'PASSWORD' | 'PIN' | null>(
    () => initialSessionLoad.session?.authMethod ?? null
  );
  const [sessionDescriptor, setSessionDescriptor] = useState<SessionDescriptor | null>(
    () => initialSessionLoad.session ?? null
  );
  const sessionDescriptorRef = useRef<SessionDescriptor | null>(initialSessionLoad.session ?? null);
  const [expirationNotice, setExpirationNotice] = useState<string | null>(
    () => initialSessionLoad.expiredMessage ?? initialSessionLoad.error ?? null
  );

  const [resolvedSession, setResolvedSession] = useState<AuthSessionState>(() => ({
    mode: 'unauthenticated',
    user: null,
    membership: null,
    permissions: { ...EMPTY_PERMISSIONS },
    allowedCompanyIds: [],
    authMethod: initialSessionLoad.session?.authMethod ?? null,
    sessionId: initialSessionLoad.session?.sessionId,
    issuedAt: initialSessionLoad.session?.issuedAt,
    expiresAt: initialSessionLoad.session?.expiresAt,
    lastActivityAt: initialSessionLoad.session?.lastActivityAt,
    isRemoteAuthEnabled: supabaseConfig.isConfigured,
  }));

  useEffect(() => {
    sessionDescriptorRef.current = sessionDescriptor;
  }, [sessionDescriptor]);

  const setAuthenticatedSession = useCallback(
    (userId: string, method: 'PASSWORD' | 'PIN'): { ok: boolean; error?: string } => {
      const nextDesc = createLocalAuthSession(userId, method);
      const saveRes = persistAuthSession(getSafeAuthLocalStorage(), nextDesc);
      if (!saveRes.ok) {
        return {
          ok: false,
          error:
            saveRes.error ||
            'Não foi possível gravar a sessão autenticada no armazenamento local (localStorage).',
        };
      }
      sessionDescriptorRef.current = nextDesc;
      setAuthenticatedUserId(userId);
      setAuthMethod(method);
      setSessionDescriptor(nextDesc);
      setExpirationNotice(null);
      return { ok: true };
    },
    []
  );

  const touchSession = useCallback(() => {
    const prev = sessionDescriptorRef.current;
    if (!prev) return;
    const next = touchSessionDescriptor(prev);
    const saveRes = persistAuthSession(getSafeAuthLocalStorage(), next);
    if (!saveRes.ok) return;
    sessionDescriptorRef.current = next;
    setSessionDescriptor(next);
  }, []);

  const clearExpirationNotice = useCallback(() => {
    setExpirationNotice(null);
  }, []);

  const clearAuthenticatedSession = useCallback(() => {
    clearPersistedAuthSession(getSafeAuthLocalStorage());
    sessionDescriptorRef.current = null;
    setAuthenticatedUserId(null);
    setAuthMethod(null);
    setSessionDescriptor(null);
    setResolvedSession({
      mode: 'unauthenticated',
      user: null,
      membership: null,
      permissions: { ...EMPTY_PERMISSIONS },
      allowedCompanyIds: [],
      authMethod: null,
      isRemoteAuthEnabled: supabaseConfig.isConfigured,
    });
  }, [supabaseConfig.isConfigured]);

  const expireSession = useCallback(
    (reasonMessage: string) => {
      clearPersistedAuthSession(getSafeAuthLocalStorage());
      sessionDescriptorRef.current = null;
      setExpirationNotice(reasonMessage);
      setAuthenticatedUserId(null);
      setAuthMethod(null);
      setSessionDescriptor(null);
      setResolvedSession({
        mode: 'unauthenticated',
        user: null,
        membership: null,
        permissions: { ...EMPTY_PERMISSIONS },
        allowedCompanyIds: [],
        authMethod: null,
        isRemoteAuthEnabled: supabaseConfig.isConfigured,
        expirationReason: reasonMessage,
      });
    },
    [supabaseConfig.isConfigured]
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleStorageSync = (e: StorageEvent) => {
      if (e.key !== AUTH_SESSION_STORAGE_KEY && e.key !== null) return;
      const reloaded = loadPersistedAuthSession(
        getSafeAuthLocalStorage(),
        Date.now(),
        DEFAULT_SESSION_POLICY,
        { touch: false }
      );
      if (!reloaded.session) {
        sessionDescriptorRef.current = null;
        setAuthenticatedUserId(null);
        setAuthMethod(null);
        setSessionDescriptor(null);
        if (reloaded.expiredMessage) {
          setExpirationNotice(reloaded.expiredMessage);
        }
        setResolvedSession({
          mode: 'unauthenticated',
          user: null,
          membership: null,
          permissions: { ...EMPTY_PERMISSIONS },
          allowedCompanyIds: [],
          authMethod: null,
          isRemoteAuthEnabled: supabaseConfig.isConfigured,
          ...(reloaded.expiredMessage ? { expirationReason: reloaded.expiredMessage } : {}),
        });
        return;
      }
      sessionDescriptorRef.current = reloaded.session;
      setAuthenticatedUserId(reloaded.session.userId);
      setAuthMethod(reloaded.session.authMethod);
      setSessionDescriptor(reloaded.session);
      setExpirationNotice(null);
    };

    window.addEventListener('storage', handleStorageSync);
    return () => {
      window.removeEventListener('storage', handleStorageSync);
    };
  }, [supabaseConfig.isConfigured]);

  const syncResolvedSession = useCallback(
    (nextSession: AuthSessionState) => {
      const activeDesc = sessionDescriptorRef.current;
      setResolvedSession({
        ...nextSession,
        sessionId: activeDesc?.sessionId,
        issuedAt: activeDesc?.issuedAt,
        expiresAt: activeDesc?.expiresAt,
        lastActivityAt: activeDesc?.lastActivityAt,
        isRemoteAuthEnabled: supabaseConfig.isConfigured,
      });
    },
    [supabaseConfig.isConfigured]
  );

  const signInWithPassword = useCallback(
    async (_email: string, _password: string): Promise<{ ok: boolean; error?: string }> => {
      if (!supabaseConfig.isConfigured) {
        return {
          ok: false,
          error:
            'Utilize o portal de autenticação local (e-mail e senha individuais) na tela de entrada.',
        };
      }
      return { ok: false, error: 'Conexão remota com Supabase reservada para etapa futura.' };
    },
    [supabaseConfig.isConfigured]
  );

  const signOut = useCallback(async () => {
    setExpirationNotice(null);
    clearAuthenticatedSession();
  }, [clearAuthenticatedSession]);

  const currentRole = resolvedSession.user?.papel ?? null;
  const canManageCompany = Boolean(
    resolvedSession.user && resolvedSession.permissions.gerenciarEmpresaConfig
  );
  const canManageProducts = Boolean(
    resolvedSession.user && resolvedSession.permissions.gerenciarProdutosEstoque
  );
  const canDeleteRecords = Boolean(
    resolvedSession.user && resolvedSession.permissions.cancelarVenda
  );
  const canViewFinancialReports = Boolean(
    resolvedSession.user && resolvedSession.permissions.verRelatorios
  );

  const value: AuthContextValue = {
    authenticatedUserId,
    authMethod,
    sessionDescriptor,
    expirationNotice,
    session: resolvedSession,
    currentRole,
    canManageCompany,
    canManageProducts,
    canDeleteRecords,
    canViewFinancialReports,
    setAuthenticatedSession,
    touchSession,
    expireSession,
    clearExpirationNotice,
    clearAuthenticatedSession,
    syncResolvedSession,
    signInWithPassword,
    signOut,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth deve ser usado dentro de AuthProvider');
  }
  return ctx;
}
