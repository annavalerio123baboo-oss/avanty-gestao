import { getSupabasePublicConfig } from '../lib/supabaseConfig';
import { AuthSessionState, SessionPolicyConfig } from '../types/domain';
import { generateCryptographicId } from '../utils/cryptoAuth';
import type { StorageLike } from './repository';

export const AUTH_SESSION_STORAGE_KEY = 'avanty_gestao_session_v2';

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

export interface PersistedSessionLoadResult {
  ok: boolean;
  session: SessionDescriptor | null;
  expiredMessage?: string;
  corrupted?: boolean;
  error?: string;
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

export function getSafeAuthLocalStorage(): StorageLike | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage || null;
  } catch {
    return null;
  }
}

function sanitizePersistedSession(raw: unknown): SessionDescriptor | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Partial<SessionDescriptor>;
  if (
    typeof candidate.sessionId !== 'string' ||
    !candidate.sessionId.trim() ||
    typeof candidate.userId !== 'string' ||
    !candidate.userId.trim() ||
    (candidate.authMethod !== 'PASSWORD' && candidate.authMethod !== 'PIN') ||
    typeof candidate.issuedAt !== 'string' ||
    typeof candidate.expiresAt !== 'string' ||
    typeof candidate.lastActivityAt !== 'string'
  ) {
    return null;
  }
  return {
    sessionId: candidate.sessionId,
    userId: candidate.userId,
    authMethod: candidate.authMethod,
    issuedAt: candidate.issuedAt,
    expiresAt: candidate.expiresAt,
    lastActivityAt: candidate.lastActivityAt,
  };
}

export function persistAuthSession(
  storage: StorageLike | null,
  session: SessionDescriptor
): { ok: boolean; error?: string } {
  if (!storage) {
    return {
      ok: false,
      error: 'Armazenamento local (localStorage) indisponível para manter a sessão.',
    };
  }
  try {
    const sanitized: SessionDescriptor = {
      sessionId: session.sessionId,
      userId: session.userId,
      authMethod: session.authMethod,
      issuedAt: session.issuedAt,
      expiresAt: session.expiresAt,
      lastActivityAt: session.lastActivityAt,
    };
    const serialized = JSON.stringify(sanitized);
    storage.setItem(AUTH_SESSION_STORAGE_KEY, serialized);
    if (storage.getItem(AUTH_SESSION_STORAGE_KEY) !== serialized) {
      return {
        ok: false,
        error: 'A confirmação de gravação da sessão autenticada falhou no armazenamento local.',
      };
    }
    return { ok: true };
  } catch (err) {
    const msg =
      err instanceof Error && err.message
        ? err.message
        : 'Não foi possível salvar a sessão autenticada no navegador.';
    return { ok: false, error: msg };
  }
}

export function clearPersistedAuthSession(storage: StorageLike | null): void {
  if (!storage) return;
  try {
    storage.removeItem(AUTH_SESSION_STORAGE_KEY);
  } catch {
    // Ignora falha ao remover apenas a chave de sessão; jamais executa localStorage.clear()
  }
}

export function loadPersistedAuthSession(
  storage: StorageLike | null,
  nowMs: number = Date.now(),
  policy: SessionPolicyConfig = DEFAULT_SESSION_POLICY,
  options?: { touch?: boolean }
): PersistedSessionLoadResult {
  if (!storage) {
    return { ok: true, session: null };
  }

  let raw: string | null = null;
  try {
    raw = storage.getItem(AUTH_SESSION_STORAGE_KEY);
  } catch (err) {
    return {
      ok: false,
      session: null,
      error:
        err instanceof Error && err.message
          ? err.message
          : 'Não foi possível ler a sessão salva no navegador.',
    };
  }

  if (!raw) {
    return { ok: true, session: null };
  }

  try {
    const parsed = JSON.parse(raw) as unknown;
    const sanitized = sanitizePersistedSession(parsed);
    if (!sanitized) {
      clearPersistedAuthSession(storage);
      return {
        ok: false,
        session: null,
        corrupted: true,
        error: 'Registro de sessão inválido no armazenamento local. Faça login novamente.',
      };
    }

    const validation = validateSessionLifecycle(sanitized, nowMs, policy);
    if (!validation.valid) {
      clearPersistedAuthSession(storage);
      return {
        ok: false,
        session: null,
        expiredMessage: validation.message,
      };
    }

    if (options?.touch === false) {
      return { ok: true, session: sanitized };
    }

    const refreshed = touchSessionDescriptor(sanitized, nowMs);
    const saveRes = persistAuthSession(storage, refreshed);
    return { ok: true, session: saveRes.ok ? refreshed : sanitized };
  } catch {
    clearPersistedAuthSession(storage);
    return {
      ok: false,
      session: null,
      corrupted: true,
      error: 'Dados da sessão autenticada estavam corrompidos e foram redefinidos.',
    };
  }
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
