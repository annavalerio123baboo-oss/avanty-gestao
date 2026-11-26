export interface SupabasePublicConfig {
  url: string;
  anonKey: string;
  isConfigured: boolean;
  reasonIfDisabled: string | null;
}

function isValidSupabaseUrl(rawUrl: string): boolean {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' || parsed.hostname === 'localhost';
  } catch {
    return false;
  }
}

function decodeBase64Url(segment: string): string | null {
  try {
    const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
    const padLength = (4 - (normalized.length % 4)) % 4;
    const padded = normalized + '='.repeat(padLength);
    if (typeof atob === 'function') {
      return atob(padded);
    }
    if (typeof Buffer !== 'undefined') {
      return Buffer.from(padded, 'base64').toString('utf8');
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Detecta se uma chave fornecida no frontend é acidentalmente uma service_role / secret key.
 * Chaves privilegiadas JAMAIS podem ser expostas no navegador.
 */
export function isServiceRoleOrSecretKey(rawKey: string): boolean {
  const key = (rawKey || '').trim();
  if (!key) return false;

  if (/^sb_secret_/i.test(key) || /service_role/i.test(key)) {
    return true;
  }

  const parts = key.split('.');
  if (parts.length !== 3) {
    return false;
  }

  const decoded = decodeBase64Url(parts[1]);
  if (!decoded) return false;

  try {
    const payload = JSON.parse(decoded) as Record<string, unknown>;
    const role = typeof payload.role === 'string' ? payload.role.toLowerCase() : '';
    const userRole = typeof payload.user_role === 'string' ? payload.user_role.toLowerCase() : '';
    return role === 'service_role' || userRole === 'service_role';
  } catch {
    return false;
  }
}

export function validateSupabasePublicConfig(
  rawUrl: string,
  rawAnonKey: string
): SupabasePublicConfig {
  const url = (rawUrl || '').trim();
  const anonKey = (rawAnonKey || '').trim();

  if (!url || !anonKey) {
    return {
      url: '',
      anonKey: '',
      isConfigured: false,
      reasonIfDisabled: 'Modo local ativo (variáveis Supabase não configuradas).',
    };
  }

  if (isServiceRoleOrSecretKey(anonKey)) {
    return {
      url: '',
      anonKey: '',
      isConfigured: false,
      reasonIfDisabled:
        'Chave service_role/secreta rejeitada no frontend por segurança. Use apenas VITE_SUPABASE_ANON_KEY pública.',
    };
  }

  if (!isValidSupabaseUrl(url)) {
    return {
      url: '',
      anonKey: '',
      isConfigured: false,
      reasonIfDisabled: 'URL do Supabase inválida; mantendo armazenamento local.',
    };
  }

  return {
    url,
    anonKey,
    isConfigured: true,
    reasonIfDisabled: null,
  };
}

/**
 * Lê exclusivamente variáveis públicas com prefixo VITE_.
 * Chaves secretas (ex.: SUPABASE_SERVICE_ROLE_KEY) nunca são lidas nem aceitas no frontend.
 */
export function getSupabasePublicConfig(): SupabasePublicConfig {
  const env = (import.meta.env || {}) as Record<string, string | undefined>;
  return validateSupabasePublicConfig(
    env.VITE_SUPABASE_URL || '',
    env.VITE_SUPABASE_ANON_KEY || ''
  );
}
