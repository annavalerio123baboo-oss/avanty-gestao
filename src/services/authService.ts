import { getSupabasePublicConfig } from '../lib/supabaseConfig';
import { AuthSessionState, SessionPolicyConfig } from '../types/domain';
import { generateCryptographicId } from '../utils/cryptoAuth';

export const DEFAULT_SESSION_POLICY: SessionPolicyConfig = {
  // Sessão por senha expira após 8 horas (jornada padrão de caixa/loja)
  passwordTtlMs: 8 * 60 * 60 * 1000,
  // Sessão por PIN expira mais rápido (2 horas) por ser atalho de operador
  pinTtlMs: 2 * 60 * 60 * 1000,
  // Timeout por inatividade: 30 minutos
  idleTimeoutMs: 30 * 60 * 1000,
};

export interface SessionDescriptor {
  sessionId: string;
  userId: string;
  authMethod: 'PASSWORD' | 'PIN';
  issuedAt: string;
  expiresAt: string;
  lastActivityAt: string;
}

export interface SessionValidationResult {
  valid: boolean;
  reason?: 'UNAUTHENTICATED' | 'ABSOLUTE_EXPIRED' | 'IDLE_EXPIRED';
  message?: string;
}

export interface AuthProviderResult {
  ok: boolean;
  error?: string;
  requiresEmailConfirmation?: boolean;
}

/**
 * Contrato abstrato de autenticação preparado para o provedor oficial Supabase Auth.
 * Enquanto o Supabase não estiver conectado, apenas LocalOfflineAuthProvider opera.
 * O PIN local nunca substitui Supabase Auth em modo remoto conectado nem eleva privilégios.
 */
export interface IAuthProvider {
  readonly providerName: 'local_offline' | 'supabase_auth';
  readonly isRemoteConnected: boolean;
  signInWithPassword(email: string, password: string): Promise<AuthProviderResult>;
  resetPasswordForEmail(email: string): Promise<AuthProviderResult>;
  refreshSession(currentSession: SessionDescriptor | null): Promise<{
    ok: boolean;
    session?: SessionDescriptor;
    error?: string;
  }>;
  getSession(currentSession: SessionDescriptor | null): Promise<SessionDescriptor | null>;
  signOut(): Promise<void>;
}

export function createLocalAuthSession(
  userId: string,
  authMethod: 'PASSWORD' | 'PIN',
  nowMs: number = Date.now(),
  policy: SessionPolicyConfig = DEFAULT_SESSION_POLICY
): SessionDescriptor {
  const ttlMs = authMethod === 'PIN' ? policy.pinTtlMs : policy.passwordTtlMs;
  const issuedIso = new Date(nowMs).toISOString();
  return {
    sessionId: generateCryptographicId('ses'),
    userId,
    authMethod,
    issuedAt: issuedIso,
    expiresAt: new Date(nowMs + ttlMs).toISOString(),
    lastActivityAt: issuedIso,
  };
}

export function touchSessionDescriptor(
  session: SessionDescriptor,
  nowMs: number = Date.now()
): SessionDescriptor {
  return {
    ...session,
    lastActivityAt: new Date(nowMs).toISOString(),
  };
}

export function validateSessionLifecycle(
  session: Pick<SessionDescriptor, 'issuedAt' | 'expiresAt' | 'lastActivityAt'> | null | undefined,
  nowMs: number = Date.now(),
  policy: SessionPolicyConfig = DEFAULT_SESSION_POLICY
): SessionValidationResult {
  if (!session) {
    return {
      valid: false,
      reason: 'UNAUTHENTICATED',
      message: 'Nenhuma sessão autenticada ativa.',
    };
  }

  const expiresAtMs = Date.parse(session.expiresAt);
  if (!Number.isFinite(expiresAtMs) || nowMs >= expiresAtMs) {
    return {
      valid: false,
      reason: 'ABSOLUTE_EXPIRED',
      message: 'Sua sessão expirou por tempo limite de segurança. Faça login novamente.',
    };
  }

  const lastActivityMs = Date.parse(session.lastActivityAt);
  if (!Number.isFinite(lastActivityMs) || nowMs - lastActivityMs >= policy.idleTimeoutMs) {
    return {
      valid: false,
      reason: 'IDLE_EXPIRED',
      message: 'Sua sessão foi encerrada automaticamente por inatividade. Entre novamente.',
    };
  }

  return { valid: true };
}

export function isSessionExpired(
  session:
    | Pick<SessionDescriptor, 'issuedAt' | 'expiresAt' | 'lastActivityAt'>
    | Pick<AuthSessionState, 'issuedAt' | 'expiresAt' | 'lastActivityAt'>
    | null
    | undefined,
  nowMs: number = Date.now(),
  policy: SessionPolicyConfig = DEFAULT_SESSION_POLICY
): boolean {
  if (!session || !session.issuedAt || !session.expiresAt || !session.lastActivityAt) {
    return true;
  }
  return !validateSessionLifecycle(
    {
      issuedAt: session.issuedAt,
      expiresAt: session.expiresAt,
      lastActivityAt: session.lastActivityAt,
    },
    nowMs,
    policy
  ).valid;
}

/**
 * Política explícita de conveniência para PIN:
 * quando o Supabase Auth remoto estiver conectado no futuro, o PIN local não substitui
 * a autenticação primária oficial nem concede/eleva papéis.
 */
export function isPinShortcutAllowed(isRemoteConnected: boolean): boolean {
  return !isRemoteConnected;
}

export class LocalOfflineAuthProvider implements IAuthProvider {
  public readonly providerName = 'local_offline' as const;
  public readonly isRemoteConnected = false;

  async signInWithPassword(_email: string, _password: string): Promise<AuthProviderResult> {
    return {
      ok: false,
      error:
        'Autenticação local tratada pelo GestaoContext com verificação PBKDF2-SHA256.',
    };
  }

  async resetPasswordForEmail(_email: string): Promise<AuthProviderResult> {
    return {
      ok: false,
      error:
        'Redefinição por e-mail requer conexão com Supabase Auth. No modo offline, utilize a Chave de Recuperação Única.',
    };
  }

  async refreshSession(currentSession: SessionDescriptor | null): Promise<{
    ok: boolean;
    session?: SessionDescriptor;
    error?: string;
  }> {
    if (!currentSession) {
      return { ok: false, error: 'Sem sessão ativa para renovar.' };
    }
    const validation = validateSessionLifecycle(currentSession);
    if (!validation.valid) {
      return { ok: false, error: validation.message };
    }
    return { ok: true, session: touchSessionDescriptor(currentSession) };
  }

  async getSession(currentSession: SessionDescriptor | null): Promise<SessionDescriptor | null> {
    if (!currentSession) return null;
    return validateSessionLifecycle(currentSession).valid ? currentSession : null;
  }

  async signOut(): Promise<void> {
    return;
  }
}

/**
 * Provedor dormente para futura conexão oficial com Supabase Auth.
 * Não simula login nem cria sessão falsa enquanto não houver cliente Supabase conectado.
 */
export class SupabaseAuthProvider implements IAuthProvider {
  public readonly providerName = 'supabase_auth' as const;

  public get isRemoteConnected(): boolean {
    const cfg = getSupabasePublicConfig();
    return cfg.isConfigured && false;
  }

  async signInWithPassword(_email: string, _password: string): Promise<AuthProviderResult> {
    const cfg = getSupabasePublicConfig();
    if (!cfg.isConfigured) {
      return {
        ok: false,
        error: cfg.reasonIfDisabled || 'Supabase Auth ainda não configurado.',
      };
    }
    return {
      ok: false,
      error: 'Conexão remota com Supabase Auth aguarda ativação do projeto.',
    };
  }

  async resetPasswordForEmail(_email: string): Promise<AuthProviderResult> {
    return {
      ok: false,
      error: 'Envio de e-mail de recuperação via Supabase Auth aguarda ativação do projeto.',
    };
  }

  async refreshSession(_currentSession: SessionDescriptor | null): Promise<{
    ok: boolean;
    session?: SessionDescriptor;
    error?: string;
  }> {
    return {
      ok: false,
      error: 'Refresh de JWT Supabase Auth aguarda ativação do projeto.',
    };
  }

  async getSession(_currentSession: SessionDescriptor | null): Promise<SessionDescriptor | null> {
    return null;
  }

  async signOut(): Promise<void> {
    return;
  }
}

export const localOfflineAuthProvider: IAuthProvider = new LocalOfflineAuthProvider();
export const supabaseAuthProvider: IAuthProvider = new SupabaseAuthProvider();
