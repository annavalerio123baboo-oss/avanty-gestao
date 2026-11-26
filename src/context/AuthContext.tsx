import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { getSupabasePublicConfig } from '../lib/supabaseConfig';
import {
  createLocalAuthSession,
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
  setAuthenticatedSession: (userId: string, method: 'PASSWORD' | 'PIN') => void;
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
  const [authenticatedUserId, setAuthenticatedUserId] = useState<string | null>(null);
  const [authMethod, setAuthMethod] = useState<'PASSWORD' | 'PIN' | null>(null);
  const [sessionDescriptor, setSessionDescriptor] = useState<SessionDescriptor | null>(null);
  const [expirationNotice, setExpirationNotice] = useState<string | null>(null);

  const [resolvedSession, setResolvedSession] = useState<AuthSessionState>(() => ({
    mode: 'unauthenticated',
    user: null,
    membership: null,
    permissions: { ...EMPTY_PERMISSIONS },
    allowedCompanyIds: [],
    authMethod: null,
    isRemoteAuthEnabled: supabaseConfig.isConfigured,
  }));

  const setAuthenticatedSession = useCallback((userId: string, method: 'PASSWORD' | 'PIN') => {
    const nextDesc = createLocalAuthSession(userId, method);
    setAuthenticatedUserId(userId);
    setAuthMethod(method);
    setSessionDescriptor(nextDesc);
    setExpirationNotice(null);
  }, []);

  const touchSession = useCallback(() => {
    setSessionDescriptor((prev) => (prev ? touchSessionDescriptor(prev) : prev));
  }, []);

  const clearExpirationNotice = useCallback(() => {
    setExpirationNotice(null);
  }, []);

  const clearAuthenticatedSession = useCallback(() => {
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
      setExpirationNotice(reasonMessage);
      clearAuthenticatedSession();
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
    [clearAuthenticatedSession, supabaseConfig.isConfigured]
  );

  const syncResolvedSession = useCallback(
    (nextSession: AuthSessionState) => {
      setResolvedSession({
        ...nextSession,
        sessionId: sessionDescriptor?.sessionId,
        issuedAt: sessionDescriptor?.issuedAt,
        expiresAt: sessionDescriptor?.expiresAt,
        lastActivityAt: sessionDescriptor?.lastActivityAt,
        isRemoteAuthEnabled: supabaseConfig.isConfigured,
      });
    },
    [sessionDescriptor, supabaseConfig.isConfigured]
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
