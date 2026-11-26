import {
  AppDatabaseSnapshot,
  CompanyInvitation,
  CompanyMembership,
  CompanyOwnershipMeta,
  CompanyUserPermissions,
  IdentityAuditAction,
  IdentityAuditLog,
  SessionPolicyConfig,
  UserAccount,
  UserProfile,
  UserRole,
} from '../types/domain';
import {
  DEFAULT_SESSION_POLICY,
  SessionDescriptor,
  validateSessionLifecycle,
} from '../services/authService';
import {
  computeProgressiveLockoutMs,
  generateCryptographicId,
  generateInvitationToken,
  generateRecoveryKey,
  hashCredentialSecret,
  hashTokenSha256,
  isAccountLocked,
  normalizeRecoveryKeyInput,
  validateEmailFormat,
  validatePasswordStrength,
  validatePinFormat,
  verifyCredentialSecret,
} from './cryptoAuth';

export const EMPTY_PERMISSIONS: CompanyUserPermissions = {
  abrirFecharCaixa: false,
  operarPdv: false,
  cancelarVenda: false,
  gerenciarProdutosEstoque: false,
  gerenciarFinanceiro: false,
  verRelatorios: false,
  gerenciarEmpresaConfig: false,
  gerenciarUsuariosPermissoes: false,
};

export const OWNER_FULL_PERMISSIONS: CompanyUserPermissions = {
  abrirFecharCaixa: true,
  operarPdv: true,
  cancelarVenda: true,
  gerenciarProdutosEstoque: true,
  gerenciarFinanceiro: true,
  verRelatorios: true,
  gerenciarEmpresaConfig: true,
  gerenciarUsuariosPermissoes: true,
};

export const DEFAULT_MANAGER_PERMISSIONS: CompanyUserPermissions = {
  abrirFecharCaixa: true,
  operarPdv: true,
  cancelarVenda: true,
  gerenciarProdutosEstoque: true,
  gerenciarFinanceiro: true,
  verRelatorios: true,
  gerenciarEmpresaConfig: false,
  gerenciarUsuariosPermissoes: false,
};

export const DEFAULT_OPERATOR_PERMISSIONS: CompanyUserPermissions = {
  abrirFecharCaixa: false,
  operarPdv: true,
  cancelarVenda: false,
  gerenciarProdutosEstoque: false,
  gerenciarFinanceiro: false,
  verRelatorios: false,
  gerenciarEmpresaConfig: false,
  gerenciarUsuariosPermissoes: false,
};

export function sanitizePermissionsForRole(
  role: UserRole,
  requested?: Partial<CompanyUserPermissions>
): CompanyUserPermissions {
  if (role === 'ADMIN') {
    return { ...OWNER_FULL_PERMISSIONS };
  }
  if (role === 'GERENTE') {
    return {
      // Gerente pode abrir e fechar caixa, mas jamais ganha controle de proprietário/permissões
      abrirFecharCaixa: true,
      operarPdv: requested?.operarPdv ?? DEFAULT_MANAGER_PERMISSIONS.operarPdv,
      cancelarVenda: requested?.cancelarVenda ?? DEFAULT_MANAGER_PERMISSIONS.cancelarVenda,
      gerenciarProdutosEstoque:
        requested?.gerenciarProdutosEstoque ?? DEFAULT_MANAGER_PERMISSIONS.gerenciarProdutosEstoque,
      gerenciarFinanceiro:
        requested?.gerenciarFinanceiro ?? DEFAULT_MANAGER_PERMISSIONS.gerenciarFinanceiro,
      verRelatorios: requested?.verRelatorios ?? DEFAULT_MANAGER_PERMISSIONS.verRelatorios,
      gerenciarEmpresaConfig: false,
      gerenciarUsuariosPermissoes: false,
    };
  }
  return {
    abrirFecharCaixa: Boolean(requested?.abrirFecharCaixa),
    operarPdv: requested?.operarPdv ?? DEFAULT_OPERATOR_PERMISSIONS.operarPdv,
    cancelarVenda: Boolean(requested?.cancelarVenda),
    gerenciarProdutosEstoque: Boolean(requested?.gerenciarProdutosEstoque),
    gerenciarFinanceiro: Boolean(requested?.gerenciarFinanceiro),
    verRelatorios: Boolean(requested?.verRelatorios),
    gerenciarEmpresaConfig: false,
    gerenciarUsuariosPermissoes: false,
  };
}

export function createAuditEntry(params: {
  companyId?: string;
  action: IdentityAuditAction;
  actor?: UserAccount | null;
  actorMembership?: CompanyMembership | null;
  actorUserId?: string;
  actorUserName?: string;
  actorEmail?: string;
  actorRole?: UserRole;
  target?: UserAccount | null;
  targetUserId?: string;
  targetUserName?: string;
  authMethod?: 'PASSWORD' | 'PIN' | 'RECOVERY_KEY';
  entity?: string;
  entityId?: string;
  result?: 'SUCCESS' | 'DENIED';
  details: string;
  now?: string;
}): IdentityAuditLog {
  const inferredResult: 'SUCCESS' | 'DENIED' =
    params.result ??
    (params.action === 'ACCESS_DENIED' || params.action === 'LOGIN_DENIED'
      ? 'DENIED'
      : 'SUCCESS');
  return {
    id: generateCryptographicId('aud'),
    companyId: params.companyId,
    action: params.action,
    actorUserId: params.actorUserId ?? params.actor?.id,
    actorUserName: params.actorUserName ?? params.actor?.nome,
    actorEmail: params.actorEmail ?? params.actor?.email,
    actorRole: params.actorRole ?? params.actorMembership?.papel,
    targetUserId: params.targetUserId ?? params.target?.id,
    targetUserName: params.targetUserName ?? params.target?.nome,
    authMethod: params.authMethod,
    ...(params.entity ? { entity: params.entity } : {}),
    ...(params.entityId ? { entityId: params.entityId } : {}),
    result: inferredResult,
    details: params.details,
    createdAt: params.now || new Date().toISOString(),
  };
}

export function appendIdentityAudit(
  prev: AppDatabaseSnapshot,
  entries: IdentityAuditLog | IdentityAuditLog[]
): AppDatabaseSnapshot {
  const list = Array.isArray(entries) ? entries : [entries];
  if (list.length === 0) return prev;
  // Append-only: novos eventos são apenas adicionados; registros existentes jamais são removidos/alterados aqui
  const existing = Array.isArray(prev.identityAuditLogs) ? prev.identityAuditLogs : [];
  return {
    ...prev,
    identityAuditLogs: [...list, ...existing],
  };
}

export function hasPreExistingOperationalData(
  snapshot: AppDatabaseSnapshot,
  companyId: string
): boolean {
  const hasProducts = snapshot.products.some((p) => p.companyId === companyId);
  const hasSales = snapshot.sales.some((s) => s.companyId === companyId);
  const hasTransactions = snapshot.transactions.some((t) => t.companyId === companyId);
  const hasCash = (snapshot.cashSessions || []).some((cs) => cs.companyId === companyId);
  const hasStockMovs = snapshot.stockMovements.some((m) => m.companyId === companyId);
  return hasProducts || hasSales || hasTransactions || hasCash || hasStockMovs;
}

export function validateCompanyIdentityIntegrity(
  snapshot: AppDatabaseSnapshot,
  companyId: string
): CompanyOwnershipMeta {
  const rawMeta = snapshot.companyOwnershipByCompany?.[companyId];
  const memberships = (snapshot.companyMemberships || []).filter((m) => m.companyId === companyId);
  const accountsById = new Map((snapshot.userAccounts || []).map((u) => [u.id, u]));

  // Verifica integridade estrutural caso já existam vínculos ou registro de proprietário
  if (memberships.length > 0 || rawMeta?.status === 'OWNER_REGISTERED') {
    const validRoles = new Set<UserRole>(['ADMIN', 'GERENTE', 'OPERADOR_CAIXA']);
    const orphanMembership = memberships.find((m) => !accountsById.has(m.userId));
    const invalidRoleMembership = memberships.find((m) => !validRoles.has(m.papel));
    const originalOwners = memberships.filter((m) => m.isOriginalOwner);
    const activeAdmins = memberships.filter((m) => {
      if (!m.ativo || m.papel !== 'ADMIN') return false;
      const acc = accountsById.get(m.userId);
      return Boolean(acc && acc.ativo);
    });

    if (orphanMembership) {
      return {
        companyId,
        status: 'AMBIGUOUS_IDENTITY_LOCKED',
        ambiguousReason:
          'Vínculo de usuário aponta para conta inexistente. Migração de identidade desta empresa foi interrompida mantendo os dados operacionais preservados.',
      };
    }
    if (invalidRoleMembership) {
      return {
        companyId,
        status: 'AMBIGUOUS_IDENTITY_LOCKED',
        ambiguousReason:
          'Papel de acesso inválido detectado nos registros da empresa. Acesso bloqueado para proteção.',
      };
    }
    if (originalOwners.length > 1) {
      return {
        companyId,
        status: 'AMBIGUOUS_IDENTITY_LOCKED',
        ambiguousReason:
          'Múltiplos proprietários originais detectados para a mesma empresa. Validação pendente sem concessão automática.',
      };
    }
    if (activeAdmins.length === 0) {
      return {
        companyId,
        status: 'AMBIGUOUS_IDENTITY_LOCKED',
        ambiguousReason:
          'Empresa marcada como registrada, porém sem nenhum proprietário (ADMIN) ativo válido.',
      };
    }
    if (rawMeta?.status === 'LEGACY_PENDING_VALIDATION') {
      return {
        companyId,
        status: 'AMBIGUOUS_IDENTITY_LOCKED',
        ambiguousReason:
          'Conflito de estado entre empresa legada pendente e vínculos locais não validados.',
      };
    }

    const ownerAdmin = originalOwners[0] || activeAdmins[0];
    return {
      companyId,
      status: 'OWNER_REGISTERED',
      ownerClaimedAt: rawMeta?.ownerClaimedAt || ownerAdmin.createdAt,
      ownerUserId: ownerAdmin.userId,
    };
  }

  if (rawMeta?.status === 'LEGACY_PENDING_VALIDATION' || rawMeta?.status === 'AMBIGUOUS_IDENTITY_LOCKED') {
    return rawMeta;
  }

  if (rawMeta?.status === 'UNCLAIMED_NEW') {
    return rawMeta;
  }

  // Sem ownershipMeta explícito: se já houver histórico operacional pré-existente,
  // nunca inventar prova de propriedade nem conceder ADMIN automático.
  if (hasPreExistingOperationalData(snapshot, companyId)) {
    return {
      companyId,
      status: 'LEGACY_PENDING_VALIDATION',
      legacyValidationNote:
        'Empresa pré-existente sem vínculo criptográfico de proprietário. Dados operacionais preservados; reivindicação automática bloqueada até validação formal/servidor.',
    };
  }

  return {
    companyId,
    status: 'UNCLAIMED_NEW',
  };
}

export function shouldEnforceActorOnCompany(
  snapshot: AppDatabaseSnapshot,
  companyId: string,
  actorUserId?: string | null
): boolean {
  if (actorUserId !== undefined) return true;
  if ((snapshot.companyMemberships || []).some((m) => m.companyId === companyId)) return true;
  const status = snapshot.companyOwnershipByCompany?.[companyId]?.status;
  return (
    status === 'OWNER_REGISTERED' ||
    status === 'LEGACY_PENDING_VALIDATION' ||
    status === 'AMBIGUOUS_IDENTITY_LOCKED'
  );
}

export interface AuthorizationCheckResult {
  ok: boolean;
  actor?: UserAccount;
  membership?: CompanyMembership;
  permissions?: CompanyUserPermissions;
  error?: string;
  deniedAudit?: IdentityAuditLog;
}

export function authorizeCompanyAction(
  snapshot: AppDatabaseSnapshot,
  companyId: string,
  actorUserId: string | null | undefined,
  requiredPermission: keyof CompanyUserPermissions,
  attemptedActionLabel: string,
  now = new Date().toISOString()
): AuthorizationCheckResult {
  const company = snapshot.companies.find((c) => c.id === companyId);
  if (!company) {
    return { ok: false, error: 'Empresa não encontrada.' };
  }

  const governance = validateCompanyIdentityIntegrity(snapshot, companyId);
  if (governance.status === 'LEGACY_PENDING_VALIDATION') {
    return {
      ok: false,
      error:
        'Esta empresa pré-existente aguarda validação formal de propriedade. Operações bloqueadas até verificação.',
      deniedAudit: createAuditEntry({
        companyId,
        action: 'ACCESS_DENIED',
        actorUserId: actorUserId || undefined,
        details: `Tentativa bloqueada (${attemptedActionLabel}): empresa em validação pendente de propriedade.`,
        now,
      }),
    };
  }
  if (governance.status === 'AMBIGUOUS_IDENTITY_LOCKED') {
    return {
      ok: false,
      error:
        governance.ambiguousReason ||
        'Identidade desta empresa está bloqueada por inconsistência. Operação negada.',
      deniedAudit: createAuditEntry({
        companyId,
        action: 'ACCESS_DENIED',
        actorUserId: actorUserId || undefined,
        details: `Tentativa bloqueada (${attemptedActionLabel}): identidade ambígua/inconsistente.`,
        now,
      }),
    };
  }

  if (!actorUserId) {
    return {
      ok: false,
      error: 'Sessão não autenticada. Faça login com seu usuário para continuar.',
      deniedAudit: createAuditEntry({
        companyId,
        action: 'ACCESS_DENIED',
        details: `Tentativa sem autenticação bloqueada (${attemptedActionLabel}).`,
        now,
      }),
    };
  }

  const account = (snapshot.userAccounts || []).find((u) => u.id === actorUserId);
  if (!account) {
    return {
      ok: false,
      error: 'Usuário autenticado não encontrado.',
      deniedAudit: createAuditEntry({
        companyId,
        action: 'ACCESS_DENIED',
        actorUserId,
        details: `Usuário inexistente tentou executar "${attemptedActionLabel}".`,
        now,
      }),
    };
  }
  if (!account.ativo) {
    return {
      ok: false,
      error: 'Sua conta de usuário está bloqueada/inativa.',
      deniedAudit: createAuditEntry({
        companyId,
        action: 'ACCESS_DENIED',
        actor: account,
        details: `Usuário bloqueado tentou executar "${attemptedActionLabel}".`,
        now,
      }),
    };
  }

  const lockCheck = isAccountLocked(account.lockedUntil, Date.parse(now) || Date.now());
  if (lockCheck.locked) {
    return {
      ok: false,
      error: `Conta temporariamente bloqueada por segurança (${lockCheck.remainingSeconds}s restantes).`,
      deniedAudit: createAuditEntry({
        companyId,
        action: 'ACCESS_DENIED',
        actor: account,
        details: `Conta em lockout tentou executar "${attemptedActionLabel}".`,
        now,
      }),
    };
  }

  const membership = (snapshot.companyMemberships || []).find(
    (m) => m.companyId === companyId && m.userId === account.id
  );
  if (!membership || !membership.ativo) {
    return {
      ok: false,
      error: 'Você não possui vínculo ativo autorizado para operar esta empresa.',
      deniedAudit: createAuditEntry({
        companyId,
        action: 'ACCESS_DENIED',
        actor: account,
        details: `Usuário sem vínculo ativo nesta empresa tentou "${attemptedActionLabel}".`,
        now,
      }),
    };
  }

  const effectivePermissions = sanitizePermissionsForRole(
    membership.papel,
    membership.permissions
  );
  if (!effectivePermissions[requiredPermission]) {
    return {
      ok: false,
      error: `Acesso negado: seu perfil (${membership.papel}) não possui permissão para "${attemptedActionLabel}".`,
      deniedAudit: createAuditEntry({
        companyId,
        action: 'ACCESS_DENIED',
        actor: account,
        actorMembership: membership,
        details: `Permissão insuficiente (${requiredPermission}) para "${attemptedActionLabel}".`,
        now,
      }),
    };
  }

  return {
    ok: true,
    actor: account,
    membership,
    permissions: effectivePermissions,
  };
}

export function buildUserProfileFromSession(
  account: UserAccount,
  membership: CompanyMembership
): UserProfile {
  return {
    id: account.id,
    authUserId: account.authUserId,
    companyId: membership.companyId,
    nome: account.nome,
    email: account.email,
    papel: membership.papel,
    isOriginalOwner: membership.isOriginalOwner,
    permissions: sanitizePermissionsForRole(membership.papel, membership.permissions),
    ativo: account.ativo && membership.ativo,
    createdAt: membership.createdAt,
  };
}

export function getAllowedCompanyIdsForUser(
  snapshot: AppDatabaseSnapshot,
  userId: string
): string[] {
  const account = (snapshot.userAccounts || []).find((u) => u.id === userId && u.ativo);
  if (!account) return [];
  const validCompanyIds = new Set(snapshot.companies.map((c) => c.id));
  return (snapshot.companyMemberships || [])
    .filter((m) => {
      if (m.userId !== userId || !m.ativo || !validCompanyIds.has(m.companyId)) return false;
      const gov = validateCompanyIdentityIntegrity(snapshot, m.companyId);
      return gov.status === 'OWNER_REGISTERED';
    })
    .map((m) => m.companyId);
}

export interface RegisterFirstOwnerInput {
  companyId: string;
  nome: string;
  email: string;
  password: string;
  pin: string;
}

export async function registerFirstOwnerInSnapshot(
  prev: AppDatabaseSnapshot,
  input: RegisterFirstOwnerInput,
  now = new Date().toISOString()
): Promise<{
  ok: boolean;
  snapshot?: AppDatabaseSnapshot;
  account?: UserAccount;
  membership?: CompanyMembership;
  recoveryKey?: string;
  error?: string;
}> {
  const company = prev.companies.find((c) => c.id === input.companyId);
  if (!company) {
    return { ok: false, error: 'Empresa não encontrada para cadastro do proprietário.' };
  }

  const governance = validateCompanyIdentityIntegrity(prev, company.id);
  if (governance.status === 'OWNER_REGISTERED') {
    return {
      ok: false,
      snapshot: appendIdentityAudit(
        prev,
        createAuditEntry({
          companyId: company.id,
          action: 'ACCESS_DENIED',
          actorEmail: input.email.trim().toLowerCase(),
          details:
            'Tentativa bloqueada de segundo cadastro / reivindicação de proprietário em empresa já registrada.',
          now,
        })
      ),
      error:
        'Esta empresa já possui um proprietário registrado. O primeiro cadastro só pode ocorrer uma única vez.',
    };
  }
  if (governance.status === 'LEGACY_PENDING_VALIDATION') {
    return {
      ok: false,
      snapshot: appendIdentityAudit(
        prev,
        createAuditEntry({
          companyId: company.id,
          action: 'ACCESS_DENIED',
          actorEmail: input.email.trim().toLowerCase(),
          details:
            'Tentativa bloqueada de reivindicação automática em empresa pré-existente com validação pendente.',
          now,
        })
      ),
      error:
        'Esta empresa pré-existente exige validação formal de propriedade. A reivindicação automática está bloqueada e nenhum acesso ADMIN foi concedido.',
    };
  }
  if (governance.status === 'AMBIGUOUS_IDENTITY_LOCKED') {
    return {
      ok: false,
      error: governance.ambiguousReason || 'Empresa bloqueada por inconsistência de identidade.',
    };
  }

  const existingMemberships = (prev.companyMemberships || []).filter(
    (m) => m.companyId === company.id
  );
  if (existingMemberships.length > 0) {
    return {
      ok: false,
      error: 'Esta empresa já possui usuários vinculados e não permite auto-cadastro de proprietário.',
    };
  }

  const nome = input.nome.trim();
  if (nome.length < 3) {
    return { ok: false, error: 'Informe o nome completo do proprietário (mínimo 3 caracteres).' };
  }

  const emailCheck = validateEmailFormat(input.email);
  if (!emailCheck.ok) {
    return { ok: false, error: emailCheck.error };
  }

  const existingAccount = (prev.userAccounts || []).find((u) => u.email === emailCheck.normalized);
  if (existingAccount) {
    return {
      ok: false,
      error:
        'Já existe uma conta cadastrada com este e-mail. Para vincular outra empresa à mesma conta, faça login primeiro ou utilize outro e-mail para o primeiro cadastro.',
    };
  }

  const passCheck = validatePasswordStrength(input.password);
  if (!passCheck.ok) {
    return { ok: false, error: passCheck.error };
  }

  const pinCheck = validatePinFormat(input.pin);
  if (!pinCheck.ok) {
    return { ok: false, error: pinCheck.error };
  }

  const recoveryKey = generateRecoveryKey();
  const [passwordDigest, pinDigest, recoveryKeyDigest] = await Promise.all([
    hashCredentialSecret(input.password),
    hashCredentialSecret(pinCheck.normalized),
    hashCredentialSecret(normalizeRecoveryKeyInput(recoveryKey)),
  ]);

  const account: UserAccount = {
    id: generateCryptographicId('usr'),
    nome,
    email: emailCheck.normalized,
    passwordDigest,
    pinDigest,
    recoveryKeyDigest,
    recoveryKeyCreatedAt: now,
    failedAttempts: 0,
    ativo: true,
    createdAt: now,
    updatedAt: now,
  };

  const membership: CompanyMembership = {
    id: generateCryptographicId('mbr'),
    companyId: company.id,
    userId: account.id,
    papel: 'ADMIN',
    isOriginalOwner: true,
    permissions: { ...OWNER_FULL_PERMISSIONS },
    ativo: true,
    createdByUserId: account.id,
    createdAt: now,
    updatedAt: now,
  };

  const nextOwnership: CompanyOwnershipMeta = {
    companyId: company.id,
    status: 'OWNER_REGISTERED',
    ownerClaimedAt: now,
    ownerUserId: account.id,
  };

  const nextSnapshot = appendIdentityAudit(
    {
      ...prev,
      identityVersion: 1,
      activeCompanyId: company.id,
      userAccounts: [...(prev.userAccounts || []), account],
      companyMemberships: [...(prev.companyMemberships || []), membership],
      companyOwnershipByCompany: {
        ...(prev.companyOwnershipByCompany || {}),
        [company.id]: nextOwnership,
      },
    },
    createAuditEntry({
      companyId: company.id,
      action: 'OWNER_REGISTERED',
      actor: account,
      actorMembership: membership,
      target: account,
      details: `Primeiro proprietário cadastrado para "${company.nomeFantasia}".`,
      now,
    })
  );

  return {
    ok: true,
    snapshot: nextSnapshot,
    account,
    membership,
    recoveryKey,
  };
}

export async function authenticateWithPasswordInSnapshot(
  prev: AppDatabaseSnapshot,
  email: string,
  password: string,
  options?: { companyId?: string; now?: string; nowMs?: number }
): Promise<{
  ok: boolean;
  snapshot: AppDatabaseSnapshot;
  account?: UserAccount;
  membership?: CompanyMembership;
  allowedCompanyIds?: string[];
  error?: string;
}> {
  const now = options?.now || new Date().toISOString();
  const nowMs = options?.nowMs ?? (Date.parse(now) || Date.now());
  const emailCheck = validateEmailFormat(email);

  if (!emailCheck.ok || !password) {
    const logged = appendIdentityAudit(
      prev,
      createAuditEntry({
        action: 'LOGIN_DENIED',
        actorEmail: emailCheck.normalized,
        authMethod: 'PASSWORD',
        details: 'Tentativa de login com e-mail ou senha inválidos.',
        now,
      })
    );
    return { ok: false, snapshot: logged, error: 'E-mail ou senha inválidos.' };
  }

  const account = (prev.userAccounts || []).find((u) => u.email === emailCheck.normalized);
  if (!account) {
    const logged = appendIdentityAudit(
      prev,
      createAuditEntry({
        action: 'LOGIN_DENIED',
        actorEmail: emailCheck.normalized,
        authMethod: 'PASSWORD',
        details: 'Tentativa de login com e-mail não cadastrado.',
        now,
      })
    );
    return { ok: false, snapshot: logged, error: 'E-mail ou senha inválidos.' };
  }

  if (!account.ativo) {
    const logged = appendIdentityAudit(
      prev,
      createAuditEntry({
        action: 'LOGIN_DENIED',
        actor: account,
        authMethod: 'PASSWORD',
        details: 'Tentativa de login em conta bloqueada/inativa.',
        now,
      })
    );
    return {
      ok: false,
      snapshot: logged,
      error: 'Esta conta está bloqueada/inativa. Contate o proprietário da empresa.',
    };
  }

  const lockState = isAccountLocked(account.lockedUntil, nowMs);
  if (lockState.locked) {
    const logged = appendIdentityAudit(
      prev,
      createAuditEntry({
        action: 'LOGIN_DENIED',
        actor: account,
        authMethod: 'PASSWORD',
        details: `Conta bloqueada temporariamente (${lockState.remainingSeconds}s restantes).`,
        now,
      })
    );
    return {
      ok: false,
      snapshot: logged,
      error: `Muitas tentativas incorretas. Aguarde ${lockState.remainingSeconds}s para tentar novamente.`,
    };
  }

  const valid = await verifyCredentialSecret(password, account.passwordDigest);
  if (!valid) {
    const nextAttempts = (account.failedAttempts || 0) + 1;
    const lockMs = computeProgressiveLockoutMs(nextAttempts);
    const lockedUntil = lockMs > 0 ? new Date(nowMs + lockMs).toISOString() : undefined;
    const updatedAccount: UserAccount = {
      ...account,
      failedAttempts: nextAttempts,
      lockedUntil,
      updatedAt: now,
    };
    const nextSnap = appendIdentityAudit(
      {
        ...prev,
        userAccounts: (prev.userAccounts || []).map((u) =>
          u.id === account.id ? updatedAccount : u
        ),
      },
      createAuditEntry({
        action: 'LOGIN_DENIED',
        actor: updatedAccount,
        authMethod: 'PASSWORD',
        details: lockedUntil
          ? `Senha incorreta (${nextAttempts}ª tentativa). Conta bloqueada até ${lockedUntil}.`
          : `Senha incorreta (${nextAttempts}ª tentativa).`,
        now,
      })
    );
    return {
      ok: false,
      snapshot: nextSnap,
      error: lockedUntil
        ? `Senha incorreta. Acesso bloqueado temporariamente (${Math.ceil(lockMs / 1000)}s).`
        : 'E-mail ou senha inválidos.',
    };
  }

  const resetAccount: UserAccount = {
    ...account,
    failedAttempts: 0,
    lockedUntil: undefined,
    updatedAt: now,
  };
  const baseWithReset: AppDatabaseSnapshot = {
    ...prev,
    userAccounts: (prev.userAccounts || []).map((u) => (u.id === account.id ? resetAccount : u)),
  };

  const allowedCompanyIds = getAllowedCompanyIdsForUser(baseWithReset, account.id);
  if (allowedCompanyIds.length === 0) {
    const logged = appendIdentityAudit(
      baseWithReset,
      createAuditEntry({
        action: 'LOGIN_DENIED',
        actor: resetAccount,
        authMethod: 'PASSWORD',
        details: 'Usuário autenticado, porém sem vínculo ativo em empresa liberada.',
        now,
      })
    );
    return {
      ok: false,
      snapshot: logged,
      error:
        'Sua conta não possui vínculo ativo em nenhuma empresa com propriedade validada.',
    };
  }

  const targetCompanyId =
    options?.companyId && allowedCompanyIds.includes(options.companyId)
      ? options.companyId
      : options?.companyId
        ? null
        : allowedCompanyIds.includes(prev.activeCompanyId)
          ? prev.activeCompanyId
          : allowedCompanyIds[0];

  if (!targetCompanyId) {
    const logged = appendIdentityAudit(
      baseWithReset,
      createAuditEntry({
        companyId: options?.companyId,
        action: 'ACCESS_DENIED',
        actor: resetAccount,
        authMethod: 'PASSWORD',
        details: 'Tentativa de login direcionado para empresa sem vínculo ativo.',
        now,
      })
    );
    return {
      ok: false,
      snapshot: logged,
      error: 'Você não possui autorização para acessar a empresa selecionada.',
    };
  }

  const membership = (baseWithReset.companyMemberships || []).find(
    (m) => m.companyId === targetCompanyId && m.userId === account.id && m.ativo
  )!;

  const logged = appendIdentityAudit(
    {
      ...baseWithReset,
      activeCompanyId: targetCompanyId,
    },
    createAuditEntry({
      companyId: targetCompanyId,
      action: 'LOGIN_SUCCESS',
      actor: resetAccount,
      actorMembership: membership,
      authMethod: 'PASSWORD',
      details: `Login realizado via e-mail e senha na empresa.`,
      now,
    })
  );

  return {
    ok: true,
    snapshot: logged,
    account: resetAccount,
    membership,
    allowedCompanyIds,
  };
}

export async function authenticateWithPinInSnapshot(
  prev: AppDatabaseSnapshot,
  companyId: string,
  userId: string,
  pin: string,
  options?: { now?: string; nowMs?: number }
): Promise<{
  ok: boolean;
  snapshot: AppDatabaseSnapshot;
  account?: UserAccount;
  membership?: CompanyMembership;
  allowedCompanyIds?: string[];
  error?: string;
}> {
  const now = options?.now || new Date().toISOString();
  const nowMs = options?.nowMs ?? (Date.parse(now) || Date.now());
  const governance = validateCompanyIdentityIntegrity(prev, companyId);

  if (governance.status !== 'OWNER_REGISTERED') {
    const logged = appendIdentityAudit(
      prev,
      createAuditEntry({
        companyId,
        action: 'LOGIN_DENIED',
        actorUserId: userId,
        authMethod: 'PIN',
        details: `Tentativa de acesso rápido por PIN bloqueada: status da empresa é ${governance.status}.`,
        now,
      })
    );
    return {
      ok: false,
      snapshot: logged,
      error:
        'Acesso por PIN indisponível enquanto a empresa não possuir proprietário validado.',
    };
  }

  const account = (prev.userAccounts || []).find((u) => u.id === userId);
  const membership = (prev.companyMemberships || []).find(
    (m) => m.companyId === companyId && m.userId === userId
  );

  if (!account || !membership || !account.ativo || !membership.ativo) {
    const logged = appendIdentityAudit(
      prev,
      createAuditEntry({
        companyId,
        action: 'LOGIN_DENIED',
        actor: account || undefined,
        actorUserId: userId,
        authMethod: 'PIN',
        details: 'Tentativa de login por PIN em usuário inativo ou sem vínculo nesta empresa.',
        now,
      })
    );
    return {
      ok: false,
      snapshot: logged,
      error: 'Usuário inativo ou sem vínculo autorizado nesta empresa.',
    };
  }

  const lockState = isAccountLocked(account.lockedUntil, nowMs);
  if (lockState.locked) {
    const logged = appendIdentityAudit(
      prev,
      createAuditEntry({
        companyId,
        action: 'LOGIN_DENIED',
        actor: account,
        actorMembership: membership,
        authMethod: 'PIN',
        details: `PIN bloqueado temporariamente (${lockState.remainingSeconds}s restantes).`,
        now,
      })
    );
    return {
      ok: false,
      snapshot: logged,
      error: `Acesso bloqueado por tentativas incorretas. Aguarde ${lockState.remainingSeconds}s.`,
    };
  }

  const normalizedPin = (pin || '').trim();
  const valid =
    Boolean(normalizedPin) &&
    Boolean(account.pinDigest) &&
    (await verifyCredentialSecret(normalizedPin, account.pinDigest));

  if (!valid) {
    const nextAttempts = (account.failedAttempts || 0) + 1;
    const lockMs = computeProgressiveLockoutMs(nextAttempts);
    const lockedUntil = lockMs > 0 ? new Date(nowMs + lockMs).toISOString() : undefined;
    const updatedAccount: UserAccount = {
      ...account,
      failedAttempts: nextAttempts,
      lockedUntil,
      updatedAt: now,
    };
    const nextSnap = appendIdentityAudit(
      {
        ...prev,
        userAccounts: (prev.userAccounts || []).map((u) =>
          u.id === account.id ? updatedAccount : u
        ),
      },
      createAuditEntry({
        companyId,
        action: 'LOGIN_DENIED',
        actor: updatedAccount,
        actorMembership: membership,
        authMethod: 'PIN',
        details: lockedUntil
          ? `PIN incorreto (${nextAttempts}ª tentativa). Conta bloqueada até ${lockedUntil}.`
          : `PIN incorreto (${nextAttempts}ª tentativa).`,
        now,
      })
    );
    return {
      ok: false,
      snapshot: nextSnap,
      error: lockedUntil
        ? `PIN incorreto. Conta bloqueada temporariamente por ${Math.ceil(lockMs / 1000)}s.`
        : 'PIN individual incorreto.',
    };
  }

  const resetAccount: UserAccount = {
    ...account,
    failedAttempts: 0,
    lockedUntil: undefined,
    updatedAt: now,
  };
  const updatedSnap: AppDatabaseSnapshot = {
    ...prev,
    activeCompanyId: companyId,
    userAccounts: (prev.userAccounts || []).map((u) => (u.id === account.id ? resetAccount : u)),
  };
  const allowedCompanyIds = getAllowedCompanyIdsForUser(updatedSnap, account.id);
  const logged = appendIdentityAudit(
    updatedSnap,
    createAuditEntry({
      companyId,
      action: 'LOGIN_SUCCESS',
      actor: resetAccount,
      actorMembership: membership,
      authMethod: 'PIN',
      details: `Acesso rápido por PIN realizado (${membership.papel}).`,
      now,
    })
  );

  return {
    ok: true,
    snapshot: logged,
    account: resetAccount,
    membership,
    allowedCompanyIds,
  };
}

export function logoutInSnapshot(
  prev: AppDatabaseSnapshot,
  actorUserId: string | null | undefined,
  companyId?: string,
  now = new Date().toISOString()
): AppDatabaseSnapshot {
  if (!actorUserId) return prev;
  const account = (prev.userAccounts || []).find((u) => u.id === actorUserId);
  const membership = companyId
    ? (prev.companyMemberships || []).find(
        (m) => m.companyId === companyId && m.userId === actorUserId
      )
    : undefined;
  return appendIdentityAudit(
    prev,
    createAuditEntry({
      companyId,
      action: 'LOGOUT',
      actor: account || undefined,
      actorMembership: membership || undefined,
      actorUserId,
      details: 'Sessão encerrada pelo usuário.',
      now,
    })
  );
}

export function switchCompanyInSnapshot(
  prev: AppDatabaseSnapshot,
  actorUserId: string | null | undefined,
  targetCompanyId: string,
  now = new Date().toISOString()
): {
  ok: boolean;
  snapshot: AppDatabaseSnapshot;
  membership?: CompanyMembership;
  error?: string;
} {
  if (!actorUserId) {
    return {
      ok: false,
      snapshot: prev,
      error: 'Faça login antes de selecionar uma empresa.',
    };
  }
  const account = (prev.userAccounts || []).find((u) => u.id === actorUserId && u.ativo);
  if (!account) {
    return { ok: false, snapshot: prev, error: 'Conta de usuário inválida ou bloqueada.' };
  }

  const targetCompany = prev.companies.find((c) => c.id === targetCompanyId);
  if (!targetCompany) {
    return { ok: false, snapshot: prev, error: 'Empresa de destino não encontrada.' };
  }

  const governance = validateCompanyIdentityIntegrity(prev, targetCompanyId);
  if (governance.status !== 'OWNER_REGISTERED') {
    const logged = appendIdentityAudit(
      prev,
      createAuditEntry({
        companyId: targetCompanyId,
        action: 'ACCESS_DENIED',
        actor: account,
        details: `Troca de empresa negada: "${targetCompany.nomeFantasia}" está em status ${governance.status}.`,
        now,
      })
    );
    return {
      ok: false,
      snapshot: logged,
      error: 'Esta empresa aguarda validação de propriedade e não pode ser acessada.',
    };
  }

  const membership = (prev.companyMemberships || []).find(
    (m) => m.companyId === targetCompanyId && m.userId === account.id && m.ativo
  );
  if (!membership) {
    const logged = appendIdentityAudit(
      prev,
      createAuditEntry({
        companyId: targetCompanyId,
        action: 'ACCESS_DENIED',
        actor: account,
        details: `Tentativa bloqueada de acessar empresa sem vínculo ativo (${targetCompany.nomeFantasia}).`,
        now,
      })
    );
    return {
      ok: false,
      snapshot: logged,
      error: `Acesso negado: sua conta não pertence à empresa "${targetCompany.nomeFantasia}".`,
    };
  }

  const fromCompanyId = prev.activeCompanyId;
  const logged = appendIdentityAudit(
    {
      ...prev,
      activeCompanyId: targetCompanyId,
    },
    createAuditEntry({
      companyId: targetCompanyId,
      action: 'COMPANY_SWITCHED',
      actor: account,
      actorMembership: membership,
      details: `Troca de empresa ativa (${fromCompanyId} -> ${targetCompanyId}). Permissões recalculadas para ${membership.papel}.`,
      now,
    })
  );

  return { ok: true, snapshot: logged, membership };
}

export async function recoverAccessWithRecoveryKeyInSnapshot(
  prev: AppDatabaseSnapshot,
  input: {
    email: string;
    recoveryKey: string;
    newPassword: string;
    newPin: string;
  },
  options?: { now?: string; nowMs?: number }
): Promise<{
  ok: boolean;
  snapshot: AppDatabaseSnapshot;
  error?: string;
}> {
  const now = options?.now || new Date().toISOString();
  const nowMs = options?.nowMs ?? (Date.parse(now) || Date.now());
  const emailCheck = validateEmailFormat(input.email);
  if (!emailCheck.ok) {
    return { ok: false, snapshot: prev, error: emailCheck.error };
  }

  const account = (prev.userAccounts || []).find((u) => u.email === emailCheck.normalized);
  if (!account || !account.ativo) {
    const logged = appendIdentityAudit(
      prev,
      createAuditEntry({
        action: 'LOGIN_DENIED',
        actorEmail: emailCheck.normalized,
        authMethod: 'RECOVERY_KEY',
        details: 'Tentativa de recuperação de acesso para e-mail inexistente ou conta inativa.',
        now,
      })
    );
    return {
      ok: false,
      snapshot: logged,
      error: 'Não foi possível validar os dados de recuperação informados.',
    };
  }

  const lockState = isAccountLocked(account.lockedUntil, nowMs);
  if (lockState.locked) {
    return {
      ok: false,
      snapshot: prev,
      error: `Conta temporariamente bloqueada (${lockState.remainingSeconds}s restantes).`,
    };
  }

  if (!account.recoveryKeyDigest || account.recoveryKeyUsedAt) {
    const logged = appendIdentityAudit(
      prev,
      createAuditEntry({
        action: 'LOGIN_DENIED',
        actor: account,
        authMethod: 'RECOVERY_KEY',
        details: 'Tentativa de reutilização de Recovery Key já invalidada ou inexistente.',
        now,
      })
    );
    return {
      ok: false,
      snapshot: logged,
      error: 'Esta Chave de Recuperação já foi utilizada ou foi invalidada.',
    };
  }

  const normalizedKey = normalizeRecoveryKeyInput(input.recoveryKey);
  const keyValid =
    Boolean(normalizedKey) &&
    (await verifyCredentialSecret(normalizedKey, account.recoveryKeyDigest));

  if (!keyValid) {
    const nextAttempts = (account.failedAttempts || 0) + 1;
    const lockMs = computeProgressiveLockoutMs(nextAttempts);
    const lockedUntil = lockMs > 0 ? new Date(nowMs + lockMs).toISOString() : undefined;
    const updatedAcc: UserAccount = {
      ...account,
      failedAttempts: nextAttempts,
      lockedUntil,
      updatedAt: now,
    };
    const logged = appendIdentityAudit(
      {
        ...prev,
        userAccounts: (prev.userAccounts || []).map((u) => (u.id === account.id ? updatedAcc : u)),
      },
      createAuditEntry({
        action: 'LOGIN_DENIED',
        actor: updatedAcc,
        authMethod: 'RECOVERY_KEY',
        details: 'Chave de Recuperação incorreta.',
        now,
      })
    );
    return { ok: false, snapshot: logged, error: 'Chave de Recuperação incorreta.' };
  }

  const passCheck = validatePasswordStrength(input.newPassword);
  if (!passCheck.ok) {
    return { ok: false, snapshot: prev, error: passCheck.error };
  }
  const pinCheck = validatePinFormat(input.newPin);
  if (!pinCheck.ok) {
    return { ok: false, snapshot: prev, error: pinCheck.error };
  }

  const [newPasswordDigest, newPinDigest] = await Promise.all([
    hashCredentialSecret(input.newPassword),
    hashCredentialSecret(pinCheck.normalized),
  ]);

  const updatedAccount: UserAccount = {
    ...account,
    passwordDigest: newPasswordDigest,
    pinDigest: newPinDigest,
    // Invalida definitivamente a chave após uso único
    recoveryKeyDigest: undefined,
    recoveryKeyUsedAt: now,
    failedAttempts: 0,
    lockedUntil: undefined,
    updatedAt: now,
  };

  const nextSnap = appendIdentityAudit(
    {
      ...prev,
      userAccounts: (prev.userAccounts || []).map((u) =>
        u.id === account.id ? updatedAccount : u
      ),
    },
    [
      createAuditEntry({
        action: 'RECOVERY_KEY_USED',
        actor: updatedAccount,
        target: updatedAccount,
        authMethod: 'RECOVERY_KEY',
        details: 'Recuperação concluída com Chave de Recuperação única (chave invalidada).',
        now,
      }),
      createAuditEntry({
        action: 'CREDENTIAL_UPDATED',
        actor: updatedAccount,
        target: updatedAccount,
        authMethod: 'RECOVERY_KEY',
        details: 'Senha e PIN redefinidos após validação da Chave de Recuperação.',
        now,
      }),
    ]
  );

  return { ok: true, snapshot: nextSnap };
}

export async function rotateRecoveryKeyInSnapshot(
  prev: AppDatabaseSnapshot,
  companyId: string,
  actorUserId: string | null | undefined,
  currentPassword: string,
  now = new Date().toISOString()
): Promise<{
  ok: boolean;
  snapshot: AppDatabaseSnapshot;
  recoveryKey?: string;
  error?: string;
}> {
  const auth = authorizeCompanyAction(
    prev,
    companyId,
    actorUserId,
    'gerenciarUsuariosPermissoes',
    'Gerar nova chave de recuperação',
    now
  );
  if (!auth.ok || !auth.actor || !auth.membership) {
    return {
      ok: false,
      snapshot: auth.deniedAudit ? appendIdentityAudit(prev, auth.deniedAudit) : prev,
      error: auth.error,
    };
  }

  if (auth.membership.papel !== 'ADMIN') {
    return {
      ok: false,
      snapshot: prev,
      error: 'Apenas o proprietário pode gerar uma nova Chave de Recuperação.',
    };
  }

  const passOk = await verifyCredentialSecret(currentPassword, auth.actor.passwordDigest);
  if (!passOk) {
    return { ok: false, snapshot: prev, error: 'Senha atual incorreta.' };
  }

  const recoveryKey = generateRecoveryKey();
  const recoveryKeyDigest = await hashCredentialSecret(normalizeRecoveryKeyInput(recoveryKey));
  const updatedAccount: UserAccount = {
    ...auth.actor,
    recoveryKeyDigest,
    recoveryKeyCreatedAt: now,
    recoveryKeyUsedAt: undefined,
    updatedAt: now,
  };

  const nextSnap = appendIdentityAudit(
    {
      ...prev,
      userAccounts: (prev.userAccounts || []).map((u) =>
        u.id === updatedAccount.id ? updatedAccount : u
      ),
    },
    createAuditEntry({
      companyId,
      action: 'RECOVERY_KEY_ROTATED',
      actor: updatedAccount,
      actorMembership: auth.membership,
      target: updatedAccount,
      details: 'Nova Chave de Recuperação única gerada pelo proprietário.',
      now,
    })
  );

  return { ok: true, snapshot: nextSnap, recoveryKey };
}

export async function createCompanyMemberInSnapshot(
  prev: AppDatabaseSnapshot,
  companyId: string,
  actorUserId: string | null | undefined,
  input: {
    nome: string;
    email: string;
    password?: string;
    pin: string;
    papel: 'GERENTE' | 'OPERADOR_CAIXA';
    permissions?: Partial<CompanyUserPermissions>;
  },
  now = new Date().toISOString()
): Promise<{
  ok: boolean;
  snapshot: AppDatabaseSnapshot;
  membership?: CompanyMembership;
  account?: UserAccount;
  error?: string;
}> {
  const auth = authorizeCompanyAction(
    prev,
    companyId,
    actorUserId,
    'gerenciarUsuariosPermissoes',
    'Cadastrar colaborador na empresa',
    now
  );
  if (!auth.ok || !auth.actor || !auth.membership) {
    return {
      ok: false,
      snapshot: auth.deniedAudit ? appendIdentityAudit(prev, auth.deniedAudit) : prev,
      error: auth.error,
    };
  }

  if (auth.membership.papel !== 'ADMIN') {
    const logged = appendIdentityAudit(
      prev,
      createAuditEntry({
        companyId,
        action: 'ACCESS_DENIED',
        actor: auth.actor,
        actorMembership: auth.membership,
        details: 'Somente o proprietário (ADMIN) pode cadastrar colaboradores.',
        now,
      })
    );
    return {
      ok: false,
      snapshot: logged,
      error: 'Somente o proprietário da empresa pode cadastrar colaboradores.',
    };
  }

  // Bloqueia criação de ADMIN via cadastro de equipe
  if ((input.papel as string) === 'ADMIN') {
    const logged = appendIdentityAudit(
      prev,
      createAuditEntry({
        companyId,
        action: 'ACCESS_DENIED',
        actor: auth.actor,
        actorMembership: auth.membership,
        details: 'Bloqueada tentativa de criar segundo ADMIN fora de transferência segura.',
        now,
      })
    );
    return {
      ok: false,
      snapshot: logged,
      error:
        'Não é permitido cadastrar outro proprietário diretamente. Utilize o procedimento de transferência de propriedade se necessário.',
    };
  }

  const nome = input.nome.trim();
  if (nome.length < 2) {
    return { ok: false, snapshot: prev, error: 'Informe o nome do colaborador.' };
  }

  const emailCheck = validateEmailFormat(input.email);
  if (!emailCheck.ok) {
    return { ok: false, snapshot: prev, error: emailCheck.error };
  }

  const existingAccount = (prev.userAccounts || []).find((u) => u.email === emailCheck.normalized);
  if (existingAccount) {
    const alreadyMember = (prev.companyMemberships || []).some(
      (m) => m.companyId === companyId && m.userId === existingAccount.id
    );
    if (alreadyMember) {
      return {
        ok: false,
        snapshot: prev,
        error: 'Este colaborador já está vinculado a esta empresa.',
      };
    }

    // Vincula conta existente apenas a esta empresa com permissões isoladas aqui (sem alterar credenciais da outra empresa)
    const sanitizedPermissions = sanitizePermissionsForRole(input.papel, input.permissions);
    const membership: CompanyMembership = {
      id: generateCryptographicId('mbr'),
      companyId,
      userId: existingAccount.id,
      papel: input.papel,
      isOriginalOwner: false,
      permissions: sanitizedPermissions,
      ativo: true,
      createdByUserId: auth.actor.id,
      createdAt: now,
      updatedAt: now,
    };
    const nextSnap = appendIdentityAudit(
      {
        ...prev,
        companyMemberships: [...(prev.companyMemberships || []), membership],
      },
      createAuditEntry({
        companyId,
        action: 'USER_CREATED',
        actor: auth.actor,
        actorMembership: auth.membership,
        target: existingAccount,
        details: `Conta existente vinculada como ${input.papel} (Caixa autorizado: ${sanitizedPermissions.abrirFecharCaixa ? 'Sim' : 'Não'}).`,
        now,
      })
    );
    return { ok: true, snapshot: nextSnap, membership, account: existingAccount };
  }

  const passwordToUse = input.password || '';
  const passCheck = validatePasswordStrength(passwordToUse);
  if (!passCheck.ok) {
    return { ok: false, snapshot: prev, error: passCheck.error };
  }

  const pinCheck = validatePinFormat(input.pin);
  if (!pinCheck.ok) {
    return { ok: false, snapshot: prev, error: pinCheck.error };
  }

  const [passwordDigest, pinDigest] = await Promise.all([
    hashCredentialSecret(passwordToUse),
    hashCredentialSecret(pinCheck.normalized),
  ]);

  const account: UserAccount = {
    id: generateCryptographicId('usr'),
    nome,
    email: emailCheck.normalized,
    passwordDigest,
    pinDigest,
    failedAttempts: 0,
    ativo: true,
    createdAt: now,
    updatedAt: now,
  };

  const sanitizedPermissions = sanitizePermissionsForRole(input.papel, input.permissions);
  const membership: CompanyMembership = {
    id: generateCryptographicId('mbr'),
    companyId,
    userId: account.id,
    papel: input.papel,
    isOriginalOwner: false,
    permissions: sanitizedPermissions,
    ativo: true,
    createdByUserId: auth.actor.id,
    createdAt: now,
    updatedAt: now,
  };

  const nextSnap = appendIdentityAudit(
    {
      ...prev,
      userAccounts: [...(prev.userAccounts || []), account],
      companyMemberships: [...(prev.companyMemberships || []), membership],
    },
    createAuditEntry({
      companyId,
      action: 'USER_CREATED',
      actor: auth.actor,
      actorMembership: auth.membership,
      target: account,
      details: `Colaborador cadastrado (${input.papel}; Caixa: ${sanitizedPermissions.abrirFecharCaixa ? 'Autorizado' : 'Não autorizado'}).`,
      now,
    })
  );

  return { ok: true, snapshot: nextSnap, membership, account };
}

export function updateCompanyMemberPermissionsInSnapshot(
  prev: AppDatabaseSnapshot,
  companyId: string,
  actorUserId: string | null | undefined,
  targetUserId: string,
  updates: {
    papel?: UserRole;
    permissions?: Partial<CompanyUserPermissions>;
    nome?: string;
  },
  now = new Date().toISOString()
): {
  ok: boolean;
  snapshot: AppDatabaseSnapshot;
  membership?: CompanyMembership;
  error?: string;
} {
  const auth = authorizeCompanyAction(
    prev,
    companyId,
    actorUserId,
    'gerenciarUsuariosPermissoes',
    'Alterar permissões de colaborador',
    now
  );
  if (!auth.ok || !auth.actor || !auth.membership) {
    return {
      ok: false,
      snapshot: auth.deniedAudit ? appendIdentityAudit(prev, auth.deniedAudit) : prev,
      error: auth.error,
    };
  }

  if (auth.membership.papel !== 'ADMIN') {
    return {
      ok: false,
      snapshot: appendIdentityAudit(
        prev,
        createAuditEntry({
          companyId,
          action: 'ACCESS_DENIED',
          actor: auth.actor,
          actorMembership: auth.membership,
          targetUserId,
          details: 'Não-proprietário tentou alterar permissões.',
          now,
        })
      ),
      error: 'Apenas o proprietário da empresa pode alterar permissões.',
    };
  }

  const targetMembership = (prev.companyMemberships || []).find(
    (m) => m.companyId === companyId && m.userId === targetUserId
  );
  const targetAccount = (prev.userAccounts || []).find((u) => u.id === targetUserId);
  if (!targetMembership || !targetAccount) {
    return { ok: false, snapshot: prev, error: 'Colaborador não encontrado nesta empresa.' };
  }

  if (targetMembership.isOriginalOwner || targetMembership.papel === 'ADMIN') {
    if (updates.papel && updates.papel !== 'ADMIN') {
      return {
        ok: false,
        snapshot: appendIdentityAudit(
          prev,
          createAuditEntry({
            companyId,
            action: 'ACCESS_DENIED',
            actor: auth.actor,
            actorMembership: auth.membership,
            target: targetAccount,
            details: 'Tentativa bloqueada de rebaixar o proprietário fora do fluxo de transferência.',
            now,
          })
        ),
        error: 'O papel do proprietário não pode ser alterado aqui. Use a transferência segura de propriedade.',
      };
    }
    if (updates.permissions) {
      return {
        ok: false,
        snapshot: prev,
        error: 'As permissões integrais do proprietário não podem ser restringidas.',
      };
    }
  }

  if (updates.papel === 'ADMIN' && targetMembership.papel !== 'ADMIN') {
    return {
      ok: false,
      snapshot: appendIdentityAudit(
        prev,
        createAuditEntry({
          companyId,
          action: 'ACCESS_DENIED',
          actor: auth.actor,
          actorMembership: auth.membership,
          target: targetAccount,
          details: 'Tentativa bloqueada de promover colaborador para ADMIN sem transferência de propriedade.',
          now,
        })
      ),
      error:
        'Para tornar um colaborador proprietário, utilize o procedimento de Transferência de Propriedade.',
    };
  }

  if (
    updates.permissions?.gerenciarUsuariosPermissoes ||
    updates.permissions?.gerenciarEmpresaConfig
  ) {
    return {
      ok: false,
      snapshot: appendIdentityAudit(
        prev,
        createAuditEntry({
          companyId,
          action: 'ACCESS_DENIED',
          actor: auth.actor,
          actorMembership: auth.membership,
          target: targetAccount,
          details:
            'Tentativa bloqueada de atribuir privilégios exclusivos de proprietário a gerente/funcionário.',
          now,
        })
      ),
      error:
        'Gerentes e funcionários não podem receber privilégios de proprietário ou gestão de permissões.',
    };
  }

  const nextRole: UserRole = updates.papel ?? targetMembership.papel;
  const mergedPermissionsInput: Partial<CompanyUserPermissions> = {
    ...targetMembership.permissions,
    ...(updates.permissions || {}),
  };
  const nextPermissions = sanitizePermissionsForRole(nextRole, mergedPermissionsInput);

  const prevCashAuth = targetMembership.permissions.abrirFecharCaixa;
  const nextCashAuth = nextPermissions.abrirFecharCaixa;
  const roleChanged = nextRole !== targetMembership.papel;

  const updatedMembership: CompanyMembership = {
    ...targetMembership,
    papel: nextRole,
    permissions: nextPermissions,
    updatedAt: now,
  };

  let nextAccounts = prev.userAccounts || [];
  if (updates.nome && updates.nome.trim().length >= 2) {
    const trimmed = updates.nome.trim();
    nextAccounts = nextAccounts.map((u) =>
      u.id === targetAccount.id ? { ...u, nome: trimmed, updatedAt: now } : u
    );
  }

  const auditEntries: IdentityAuditLog[] = [];
  if (roleChanged) {
    auditEntries.push(
      createAuditEntry({
        companyId,
        action: 'ROLE_CHANGED',
        actor: auth.actor,
        actorMembership: auth.membership,
        target: targetAccount,
        details: `Papel alterado de ${targetMembership.papel} para ${nextRole}.`,
        now,
      })
    );
  }
  if (prevCashAuth !== nextCashAuth) {
    auditEntries.push(
      createAuditEntry({
        companyId,
        action: nextCashAuth ? 'CASH_AUTH_GRANTED' : 'CASH_AUTH_REVOKED',
        actor: auth.actor,
        actorMembership: auth.membership,
        target: targetAccount,
        details: nextCashAuth
          ? `Autorização para abrir e fechar caixa CONCEDIDA para ${targetAccount.nome}.`
          : `Autorização para abrir e fechar caixa REVOGADA de ${targetAccount.nome}.`,
        now,
      })
    );
  }
  auditEntries.push(
    createAuditEntry({
      companyId,
      action: 'PERMISSIONS_UPDATED',
      actor: auth.actor,
      actorMembership: auth.membership,
      target: targetAccount,
      details: `Permissões atualizadas (${nextRole}; Caixa: ${nextCashAuth ? 'Sim' : 'Não'}, PDV: ${nextPermissions.operarPdv ? 'Sim' : 'Não'}, Estoque: ${nextPermissions.gerenciarProdutosEstoque ? 'Sim' : 'Não'}, Financeiro: ${nextPermissions.gerenciarFinanceiro ? 'Sim' : 'Não'}, Relatórios: ${nextPermissions.verRelatorios ? 'Sim' : 'Não'}).`,
      now,
    })
  );

  const nextSnap = appendIdentityAudit(
    {
      ...prev,
      userAccounts: nextAccounts,
      companyMemberships: (prev.companyMemberships || []).map((m) =>
        m.id === updatedMembership.id ? updatedMembership : m
      ),
    },
    auditEntries
  );

  return { ok: true, snapshot: nextSnap, membership: updatedMembership };
}

export function setCompanyMemberActiveInSnapshot(
  prev: AppDatabaseSnapshot,
  companyId: string,
  actorUserId: string | null | undefined,
  targetUserId: string,
  ativo: boolean,
  now = new Date().toISOString()
): { ok: boolean; snapshot: AppDatabaseSnapshot; error?: string } {
  const auth = authorizeCompanyAction(
    prev,
    companyId,
    actorUserId,
    'gerenciarUsuariosPermissoes',
    ativo ? 'Desbloquear colaborador' : 'Bloquear colaborador',
    now
  );
  if (!auth.ok || !auth.actor || !auth.membership) {
    return {
      ok: false,
      snapshot: auth.deniedAudit ? appendIdentityAudit(prev, auth.deniedAudit) : prev,
      error: auth.error,
    };
  }

  const targetMembership = (prev.companyMemberships || []).find(
    (m) => m.companyId === companyId && m.userId === targetUserId
  );
  const targetAccount = (prev.userAccounts || []).find((u) => u.id === targetUserId);
  if (!targetMembership || !targetAccount) {
    return { ok: false, snapshot: prev, error: 'Colaborador não encontrado nesta empresa.' };
  }

  if (targetMembership.isOriginalOwner || targetMembership.papel === 'ADMIN') {
    return {
      ok: false,
      snapshot: appendIdentityAudit(
        prev,
        createAuditEntry({
          companyId,
          action: 'ACCESS_DENIED',
          actor: auth.actor,
          actorMembership: auth.membership,
          target: targetAccount,
          details: 'Tentativa bloqueada de bloquear/inativar o proprietário da empresa.',
          now,
        })
      ),
      error: 'O proprietário ativo não pode ser bloqueado ou inativado.',
    };
  }

  const updatedMembership: CompanyMembership = {
    ...targetMembership,
    ativo,
    updatedAt: now,
  };

  const nextSnap = appendIdentityAudit(
    {
      ...prev,
      companyMemberships: (prev.companyMemberships || []).map((m) =>
        m.id === updatedMembership.id ? updatedMembership : m
      ),
    },
    createAuditEntry({
      companyId,
      action: ativo ? 'USER_UNBLOCKED' : 'USER_BLOCKED',
      actor: auth.actor,
      actorMembership: auth.membership,
      target: targetAccount,
      details: ativo
        ? `Acesso de ${targetAccount.nome} reativado na empresa.`
        : `Acesso de ${targetAccount.nome} bloqueado na empresa.`,
      now,
    })
  );

  return { ok: true, snapshot: nextSnap };
}

export function removeCompanyMemberInSnapshot(
  prev: AppDatabaseSnapshot,
  companyId: string,
  actorUserId: string | null | undefined,
  targetUserId: string,
  now = new Date().toISOString()
): { ok: boolean; snapshot: AppDatabaseSnapshot; error?: string } {
  const auth = authorizeCompanyAction(
    prev,
    companyId,
    actorUserId,
    'gerenciarUsuariosPermissoes',
    'Remover colaborador',
    now
  );
  if (!auth.ok || !auth.actor || !auth.membership) {
    return {
      ok: false,
      snapshot: auth.deniedAudit ? appendIdentityAudit(prev, auth.deniedAudit) : prev,
      error: auth.error,
    };
  }

  const targetMembership = (prev.companyMemberships || []).find(
    (m) => m.companyId === companyId && m.userId === targetUserId
  );
  const targetAccount = (prev.userAccounts || []).find((u) => u.id === targetUserId);
  if (!targetMembership || !targetAccount) {
    return { ok: false, snapshot: prev, error: 'Colaborador não encontrado nesta empresa.' };
  }

  if (targetMembership.isOriginalOwner || targetMembership.papel === 'ADMIN') {
    return {
      ok: false,
      snapshot: appendIdentityAudit(
        prev,
        createAuditEntry({
          companyId,
          action: 'ACCESS_DENIED',
          actor: auth.actor,
          actorMembership: auth.membership,
          target: targetAccount,
          details: 'Tentativa bloqueada de remover o proprietário da empresa.',
          now,
        })
      ),
      error: 'O proprietário não pode ser removido. Utilize a transferência de propriedade.',
    };
  }

  const nextSnap = appendIdentityAudit(
    {
      ...prev,
      companyMemberships: (prev.companyMemberships || []).filter(
        (m) => !(m.companyId === companyId && m.userId === targetUserId)
      ),
    },
    createAuditEntry({
      companyId,
      action: 'USER_REMOVED',
      actor: auth.actor,
      actorMembership: auth.membership,
      target: targetAccount,
      details: `Vínculo de ${targetAccount.nome} (${targetMembership.papel}) removido da empresa.`,
      now,
    })
  );

  return { ok: true, snapshot: nextSnap };
}

export async function updateMemberCredentialsByOwnerInSnapshot(
  prev: AppDatabaseSnapshot,
  companyId: string,
  actorUserId: string | null | undefined,
  targetUserId: string,
  input: { newPassword?: string; newPin?: string; currentActorPassword?: string },
  now = new Date().toISOString()
): Promise<{ ok: boolean; snapshot: AppDatabaseSnapshot; error?: string }> {
  const isSelfUpdate = actorUserId && actorUserId === targetUserId;
  const auth = authorizeCompanyAction(
    prev,
    companyId,
    actorUserId,
    isSelfUpdate ? 'operarPdv' : 'gerenciarUsuariosPermissoes',
    'Alterar credenciais de acesso',
    now
  );
  if (!auth.ok || !auth.actor || !auth.membership) {
    return {
      ok: false,
      snapshot: auth.deniedAudit ? appendIdentityAudit(prev, auth.deniedAudit) : prev,
      error: auth.error,
    };
  }

  const targetAccount = (prev.userAccounts || []).find((u) => u.id === targetUserId);
  const targetMembership = (prev.companyMemberships || []).find(
    (m) => m.companyId === companyId && m.userId === targetUserId
  );
  if (!targetAccount || !targetMembership) {
    return { ok: false, snapshot: prev, error: 'Usuário não encontrado nesta empresa.' };
  }

  if (!isSelfUpdate && auth.membership.papel !== 'ADMIN') {
    return {
      ok: false,
      snapshot: appendIdentityAudit(
        prev,
        createAuditEntry({
          companyId,
          action: 'ACCESS_DENIED',
          actor: auth.actor,
          actorMembership: auth.membership,
          target: targetAccount,
          details: 'Não-proprietário tentou alterar credenciais de outro usuário.',
          now,
        })
      ),
      error: 'Apenas o proprietário pode redefinir credenciais de outros colaboradores.',
    };
  }

  if (isSelfUpdate) {
    if (!input.currentActorPassword) {
      return {
        ok: false,
        snapshot: prev,
        error: 'Informe sua senha atual para alterar suas credenciais.',
      };
    }
    const validCurr = await verifyCredentialSecret(
      input.currentActorPassword,
      auth.actor.passwordDigest
    );
    if (!validCurr) {
      return { ok: false, snapshot: prev, error: 'Senha atual incorreta.' };
    }
  }

  let nextPasswordDigest = targetAccount.passwordDigest;
  let nextPinDigest = targetAccount.pinDigest;

  if (input.newPassword) {
    const passCheck = validatePasswordStrength(input.newPassword);
    if (!passCheck.ok) return { ok: false, snapshot: prev, error: passCheck.error };
    nextPasswordDigest = await hashCredentialSecret(input.newPassword);
  }
  if (input.newPin) {
    const pinCheck = validatePinFormat(input.newPin);
    if (!pinCheck.ok) return { ok: false, snapshot: prev, error: pinCheck.error };
    nextPinDigest = await hashCredentialSecret(pinCheck.normalized);
  }

  if (!input.newPassword && !input.newPin) {
    return { ok: false, snapshot: prev, error: 'Informe uma nova senha ou um novo PIN.' };
  }

  const updatedAccount: UserAccount = {
    ...targetAccount,
    passwordDigest: nextPasswordDigest,
    pinDigest: nextPinDigest,
    failedAttempts: 0,
    lockedUntil: undefined,
    updatedAt: now,
  };

  const nextSnap = appendIdentityAudit(
    {
      ...prev,
      userAccounts: (prev.userAccounts || []).map((u) =>
        u.id === updatedAccount.id ? updatedAccount : u
      ),
    },
    createAuditEntry({
      companyId,
      action: 'CREDENTIAL_UPDATED',
      actor: auth.actor,
      actorMembership: auth.membership,
      target: updatedAccount,
      details: `Credenciais atualizadas (${input.newPassword ? 'Senha' : ''}${input.newPassword && input.newPin ? ' + ' : ''}${input.newPin ? 'PIN' : ''}).`,
      now,
    })
  );

  return { ok: true, snapshot: nextSnap };
}

export async function transferCompanyOwnershipInSnapshot(
  prev: AppDatabaseSnapshot,
  companyId: string,
  actorUserId: string | null | undefined,
  input: {
    currentOwnerPassword: string;
    targetUserId: string;
    previousOwnerNewRole?: 'GERENTE' | 'OPERADOR_CAIXA';
  },
  now = new Date().toISOString()
): Promise<{ ok: boolean; snapshot: AppDatabaseSnapshot; error?: string }> {
  const auth = authorizeCompanyAction(
    prev,
    companyId,
    actorUserId,
    'gerenciarUsuariosPermissoes',
    'Transferir propriedade da empresa',
    now
  );
  if (!auth.ok || !auth.actor || !auth.membership) {
    return {
      ok: false,
      snapshot: auth.deniedAudit ? appendIdentityAudit(prev, auth.deniedAudit) : prev,
      error: auth.error,
    };
  }

  if (auth.membership.papel !== 'ADMIN' || !auth.membership.isOriginalOwner) {
    return {
      ok: false,
      snapshot: appendIdentityAudit(
        prev,
        createAuditEntry({
          companyId,
          action: 'ACCESS_DENIED',
          actor: auth.actor,
          actorMembership: auth.membership,
          targetUserId: input.targetUserId,
          details: 'Usuário não-proprietário original tentou transferir propriedade.',
          now,
        })
      ),
      error: 'Apenas o proprietário principal da empresa pode transferir a propriedade.',
    };
  }

  const passOk = await verifyCredentialSecret(
    input.currentOwnerPassword,
    auth.actor.passwordDigest
  );
  if (!passOk) {
    return {
      ok: false,
      snapshot: appendIdentityAudit(
        prev,
        createAuditEntry({
          companyId,
          action: 'ACCESS_DENIED',
          actor: auth.actor,
          actorMembership: auth.membership,
          details: 'Senha atual incorreta ao confirmar transferência de propriedade.',
          now,
        })
      ),
      error: 'Senha atual do proprietário incorreta.',
    };
  }

  if (input.targetUserId === auth.actor.id) {
    return {
      ok: false,
      snapshot: prev,
      error: 'Selecione outro colaborador ativo da empresa para receber a propriedade.',
    };
  }

  const targetAccount = (prev.userAccounts || []).find(
    (u) => u.id === input.targetUserId && u.ativo
  );
  const targetMembership = (prev.companyMemberships || []).find(
    (m) => m.companyId === companyId && m.userId === input.targetUserId && m.ativo
  );

  if (!targetAccount || !targetMembership) {
    return {
      ok: false,
      snapshot: prev,
      error: 'O novo proprietário deve ser um colaborador ativo já vinculado a esta empresa.',
    };
  }

  const demotedRole = input.previousOwnerNewRole === 'OPERADOR_CAIXA' ? 'OPERADOR_CAIXA' : 'GERENTE';

  const nextMemberships = (prev.companyMemberships || []).map((m) => {
    if (m.companyId !== companyId) return m;
    if (m.userId === targetAccount.id) {
      return {
        ...m,
        papel: 'ADMIN' as UserRole,
        isOriginalOwner: true,
        permissions: { ...OWNER_FULL_PERMISSIONS },
        updatedAt: now,
      };
    }
    if (m.userId === auth.actor!.id) {
      return {
        ...m,
        papel: demotedRole as UserRole,
        isOriginalOwner: false,
        permissions: sanitizePermissionsForRole(demotedRole),
        updatedAt: now,
      };
    }
    return m;
  });

  const nextOwnership: CompanyOwnershipMeta = {
    ...(prev.companyOwnershipByCompany?.[companyId] || { companyId, status: 'OWNER_REGISTERED' }),
    companyId,
    status: 'OWNER_REGISTERED',
    ownerUserId: targetAccount.id,
    ownerClaimedAt: prev.companyOwnershipByCompany?.[companyId]?.ownerClaimedAt || now,
  };

  const nextSnap = appendIdentityAudit(
    {
      ...prev,
      companyMemberships: nextMemberships,
      companyOwnershipByCompany: {
        ...(prev.companyOwnershipByCompany || {}),
        [companyId]: nextOwnership,
      },
    },
    createAuditEntry({
      companyId,
      action: 'OWNERSHIP_TRANSFERRED',
      actor: auth.actor,
      actorMembership: auth.membership,
      target: targetAccount,
      details: `Propriedade transferida de ${auth.actor.nome} para ${targetAccount.nome}. Proprietário anterior reclassificado para ${demotedRole}.`,
      now,
    })
  );

  return { ok: true, snapshot: nextSnap };
}

export function recordSessionExpiredInSnapshot(
  prev: AppDatabaseSnapshot,
  actorUserId: string | null | undefined,
  companyId: string | undefined,
  reasonMessage: string,
  now = new Date().toISOString()
): AppDatabaseSnapshot {
  if (!actorUserId) return prev;
  const account = (prev.userAccounts || []).find((u) => u.id === actorUserId);
  const membership = companyId
    ? (prev.companyMemberships || []).find(
        (m) => m.companyId === companyId && m.userId === actorUserId
      )
    : undefined;

  return appendIdentityAudit(
    prev,
    createAuditEntry({
      companyId,
      action: 'SESSION_EXPIRED',
      actor: account || undefined,
      actorMembership: membership || undefined,
      actorUserId,
      entity: 'auth_session',
      result: 'DENIED',
      details: reasonMessage,
      now,
    })
  );
}

export function authorizeSessionAndAction(
  snapshot: AppDatabaseSnapshot,
  companyId: string,
  session: SessionDescriptor | null | undefined,
  requiredPermission: keyof CompanyUserPermissions,
  attemptedActionLabel: string,
  options?: { nowMs?: number; policy?: SessionPolicyConfig }
): AuthorizationCheckResult & { sessionExpired?: boolean } {
  const nowMs = options?.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const policy = options?.policy ?? DEFAULT_SESSION_POLICY;

  if (!session) {
    return {
      ok: false,
      error: 'Sessão não autenticada. Faça login com seu usuário para continuar.',
      deniedAudit: createAuditEntry({
        companyId,
        action: 'ACCESS_DENIED',
        entity: 'auth_session',
        result: 'DENIED',
        details: `Tentativa sem sessão autenticada bloqueada (${attemptedActionLabel}).`,
        now: nowIso,
      }),
    };
  }

  const lifecycle = validateSessionLifecycle(session, nowMs, policy);
  if (!lifecycle.valid) {
    const account = (snapshot.userAccounts || []).find((u) => u.id === session.userId);
    const membership = (snapshot.companyMemberships || []).find(
      (m) => m.companyId === companyId && m.userId === session.userId
    );
    return {
      ok: false,
      sessionExpired: true,
      error: lifecycle.message || 'Sua sessão expirou. Faça login novamente.',
      deniedAudit: createAuditEntry({
        companyId,
        action: 'SESSION_EXPIRED',
        actor: account || undefined,
        actorMembership: membership || undefined,
        actorUserId: session.userId,
        authMethod: session.authMethod,
        entity: 'auth_session',
        entityId: session.sessionId,
        result: 'DENIED',
        details: `Sessão expirada (${lifecycle.reason}) ao tentar "${attemptedActionLabel}".`,
        now: nowIso,
      }),
    };
  }

  return authorizeCompanyAction(
    snapshot,
    companyId,
    session.userId,
    requiredPermission,
    attemptedActionLabel,
    nowIso
  );
}

const DEFAULT_INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export async function createCompanyInvitationInSnapshot(
  prev: AppDatabaseSnapshot,
  companyId: string,
  actorUserId: string | null | undefined,
  input: {
    email: string;
    papel: 'GERENTE' | 'OPERADOR_CAIXA';
    permissions?: Partial<CompanyUserPermissions>;
    expiresInHours?: number;
  },
  now = new Date().toISOString()
): Promise<{
  ok: boolean;
  snapshot: AppDatabaseSnapshot;
  invitation?: CompanyInvitation;
  inviteToken?: string;
  error?: string;
}> {
  const auth = authorizeCompanyAction(
    prev,
    companyId,
    actorUserId,
    'gerenciarUsuariosPermissoes',
    'Criar convite de acesso à empresa',
    now
  );
  if (!auth.ok || !auth.actor || !auth.membership) {
    return {
      ok: false,
      snapshot: auth.deniedAudit ? appendIdentityAudit(prev, auth.deniedAudit) : prev,
      error: auth.error,
    };
  }

  if (auth.membership.papel !== 'ADMIN') {
    return {
      ok: false,
      snapshot: appendIdentityAudit(
        prev,
        createAuditEntry({
          companyId,
          action: 'ACCESS_DENIED',
          actor: auth.actor,
          actorMembership: auth.membership,
          entity: 'company_invitation',
          result: 'DENIED',
          details: 'Apenas o proprietário (ADMIN) pode emitir convites de acesso.',
          now,
        })
      ),
      error: 'Apenas o proprietário da empresa pode emitir convites de acesso.',
    };
  }

  if ((input.papel as string) === 'ADMIN') {
    return {
      ok: false,
      snapshot: appendIdentityAudit(
        prev,
        createAuditEntry({
          companyId,
          action: 'ACCESS_DENIED',
          actor: auth.actor,
          actorMembership: auth.membership,
          entity: 'company_invitation',
          result: 'DENIED',
          details: 'Bloqueada tentativa de emitir convite com papel ADMIN.',
          now,
        })
      ),
      error: 'Não é permitido convidar outro usuário diretamente como Proprietário (ADMIN).',
    };
  }

  if (
    input.permissions?.gerenciarEmpresaConfig ||
    input.permissions?.gerenciarUsuariosPermissoes
  ) {
    return {
      ok: false,
      snapshot: appendIdentityAudit(
        prev,
        createAuditEntry({
          companyId,
          action: 'ACCESS_DENIED',
          actor: auth.actor,
          actorMembership: auth.membership,
          entity: 'company_invitation',
          result: 'DENIED',
          details: 'Bloqueada tentativa de incluir privilégios de proprietário em convite.',
          now,
        })
      ),
      error: 'Convites para gerentes e funcionários não podem conceder privilégios de proprietário.',
    };
  }

  const emailCheck = validateEmailFormat(input.email);
  if (!emailCheck.ok) {
    return { ok: false, snapshot: prev, error: emailCheck.error };
  }

  const existingAccount = (prev.userAccounts || []).find((u) => u.email === emailCheck.normalized);
  if (existingAccount) {
    const alreadyMember = (prev.companyMemberships || []).some(
      (m) => m.companyId === companyId && m.userId === existingAccount.id
    );
    if (alreadyMember) {
      return {
        ok: false,
        snapshot: prev,
        error: 'Este e-mail já possui vínculo ativo ou cadastrado nesta empresa.',
      };
    }
  }

  const nowMs = Date.parse(now) || Date.now();
  const hasActivePending = (prev.companyInvitations || []).some(
    (inv) =>
      inv.companyId === companyId &&
      inv.email === emailCheck.normalized &&
      inv.status === 'PENDING' &&
      (Date.parse(inv.expiresAt) || 0) > nowMs
  );
  if (hasActivePending) {
    return {
      ok: false,
      snapshot: prev,
      error: 'Já existe um convite pendente e válido para este e-mail nesta empresa.',
    };
  }

  const inviteToken = generateInvitationToken();
  const tokenHash = await hashTokenSha256(inviteToken);
  const sanitizedPermissions = sanitizePermissionsForRole(input.papel, input.permissions);
  const ttlMs =
    input.expiresInHours && Number.isFinite(input.expiresInHours) && input.expiresInHours > 0
      ? input.expiresInHours * 60 * 60 * 1000
      : DEFAULT_INVITATION_TTL_MS;

  const invitation: CompanyInvitation = {
    id: generateCryptographicId('inv'),
    companyId,
    email: emailCheck.normalized,
    papel: input.papel,
    permissions: sanitizedPermissions,
    tokenHash,
    tokenPreview: `${inviteToken.slice(0, 12)}...${inviteToken.slice(-4)}`,
    status: 'PENDING',
    invitedByUserId: auth.actor.id,
    invitedByUserName: auth.actor.nome,
    expiresAt: new Date(nowMs + ttlMs).toISOString(),
    createdAt: now,
    updatedAt: now,
  };

  const nextSnap = appendIdentityAudit(
    {
      ...prev,
      companyInvitations: [invitation, ...(prev.companyInvitations || [])],
    },
    createAuditEntry({
      companyId,
      action: 'INVITATION_CREATED',
      actor: auth.actor,
      actorMembership: auth.membership,
      entity: 'company_invitation',
      entityId: invitation.id,
      result: 'SUCCESS',
      details: `Convite emitido para ${invitation.email} (${invitation.papel}; expira em ${invitation.expiresAt}).`,
      now,
    })
  );

  return {
    ok: true,
    snapshot: nextSnap,
    invitation,
    inviteToken,
  };
}

export function revokeCompanyInvitationInSnapshot(
  prev: AppDatabaseSnapshot,
  companyId: string,
  actorUserId: string | null | undefined,
  invitationId: string,
  now = new Date().toISOString()
): { ok: boolean; snapshot: AppDatabaseSnapshot; error?: string } {
  const auth = authorizeCompanyAction(
    prev,
    companyId,
    actorUserId,
    'gerenciarUsuariosPermissoes',
    'Revogar convite de acesso',
    now
  );
  if (!auth.ok || !auth.actor || !auth.membership) {
    return {
      ok: false,
      snapshot: auth.deniedAudit ? appendIdentityAudit(prev, auth.deniedAudit) : prev,
      error: auth.error,
    };
  }

  if (auth.membership.papel !== 'ADMIN') {
    return {
      ok: false,
      snapshot: appendIdentityAudit(
        prev,
        createAuditEntry({
          companyId,
          action: 'ACCESS_DENIED',
          actor: auth.actor,
          actorMembership: auth.membership,
          entity: 'company_invitation',
          entityId: invitationId,
          result: 'DENIED',
          details: 'Apenas o proprietário pode revogar convites.',
          now,
        })
      ),
      error: 'Apenas o proprietário da empresa pode revogar convites.',
    };
  }

  const target = (prev.companyInvitations || []).find(
    (inv) => inv.id === invitationId && inv.companyId === companyId
  );
  if (!target) {
    return { ok: false, snapshot: prev, error: 'Convite não encontrado nesta empresa.' };
  }
  if (target.status !== 'PENDING') {
    return {
      ok: false,
      snapshot: prev,
      error: `Este convite não pode ser revogado pois está com status ${target.status}.`,
    };
  }

  const updated: CompanyInvitation = {
    ...target,
    status: 'REVOKED',
    revokedByUserId: auth.actor.id,
    revokedAt: now,
    updatedAt: now,
  };

  const nextSnap = appendIdentityAudit(
    {
      ...prev,
      companyInvitations: (prev.companyInvitations || []).map((inv) =>
        inv.id === invitationId ? updated : inv
      ),
    },
    createAuditEntry({
      companyId,
      action: 'INVITATION_REVOKED',
      actor: auth.actor,
      actorMembership: auth.membership,
      entity: 'company_invitation',
      entityId: invitationId,
      result: 'SUCCESS',
      details: `Convite para ${target.email} (${target.papel}) revogado pelo proprietário.`,
      now,
    })
  );

  return { ok: true, snapshot: nextSnap };
}

export async function acceptCompanyInvitationInSnapshot(
  prev: AppDatabaseSnapshot,
  input: {
    token: string;
    nome?: string;
    password?: string;
    pin?: string;
    actorUserId?: string | null;
  },
  now = new Date().toISOString()
): Promise<{
  ok: boolean;
  snapshot: AppDatabaseSnapshot;
  account?: UserAccount;
  membership?: CompanyMembership;
  invitation?: CompanyInvitation;
  error?: string;
}> {
  const rawToken = (input.token || '').trim();
  if (!rawToken) {
    return { ok: false, snapshot: prev, error: 'Informe o token do convite.' };
  }

  const tokenHash = await hashTokenSha256(rawToken);
  const invitation = (prev.companyInvitations || []).find((inv) => inv.tokenHash === tokenHash);
  if (!invitation) {
    return {
      ok: false,
      snapshot: appendIdentityAudit(
        prev,
        createAuditEntry({
          action: 'ACCESS_DENIED',
          actorUserId: input.actorUserId || undefined,
          entity: 'company_invitation',
          result: 'DENIED',
          details: 'Tentativa de aceite com token de convite inválido ou inexistente.',
          now,
        })
      ),
      error: 'Convite inválido ou não encontrado.',
    };
  }

  const governance = validateCompanyIdentityIntegrity(prev, invitation.companyId);
  if (governance.status !== 'OWNER_REGISTERED') {
    return {
      ok: false,
      snapshot: prev,
      error: 'A empresa do convite não está com propriedade validada para novos acessos.',
    };
  }

  if (invitation.status !== 'PENDING') {
    return {
      ok: false,
      snapshot: appendIdentityAudit(
        prev,
        createAuditEntry({
          companyId: invitation.companyId,
          action: 'ACCESS_DENIED',
          actorUserId: input.actorUserId || undefined,
          entity: 'company_invitation',
          entityId: invitation.id,
          result: 'DENIED',
          details: `Tentativa de reutilizar convite em status ${invitation.status}.`,
          now,
        })
      ),
      error:
        invitation.status === 'ACCEPTED'
          ? 'Este convite já foi utilizado.'
          : invitation.status === 'REVOKED'
            ? 'Este convite foi revogado pelo proprietário.'
            : 'Este convite expirou.',
    };
  }

  const nowMs = Date.parse(now) || Date.now();
  const expiresMs = Date.parse(invitation.expiresAt);
  if (!Number.isFinite(expiresMs) || nowMs > expiresMs) {
    const expiredInv: CompanyInvitation = {
      ...invitation,
      status: 'EXPIRED',
      updatedAt: now,
    };
    return {
      ok: false,
      snapshot: appendIdentityAudit(
        {
          ...prev,
          companyInvitations: (prev.companyInvitations || []).map((inv) =>
            inv.id === invitation.id ? expiredInv : inv
          ),
        },
        createAuditEntry({
          companyId: invitation.companyId,
          action: 'ACCESS_DENIED',
          actorUserId: input.actorUserId || undefined,
          entity: 'company_invitation',
          entityId: invitation.id,
          result: 'DENIED',
          details: `Convite para ${invitation.email} expirado em ${invitation.expiresAt}.`,
          now,
        })
      ),
      error: 'Este convite expirou. Solicite um novo convite ao proprietário.',
    };
  }

  // Se houver um usuário autenticado tentando aceitar, o e-mail precisa coincidir exatamente
  if (input.actorUserId) {
    const actorAccount = (prev.userAccounts || []).find((u) => u.id === input.actorUserId);
    if (!actorAccount || actorAccount.email !== invitation.email) {
      return {
        ok: false,
        snapshot: appendIdentityAudit(
          prev,
          createAuditEntry({
            companyId: invitation.companyId,
            action: 'ACCESS_DENIED',
            actor: actorAccount || undefined,
            actorUserId: input.actorUserId,
            entity: 'company_invitation',
            entityId: invitation.id,
            result: 'DENIED',
            details: `Tentativa de aceitar convite destinado a ${invitation.email} com conta divergente.`,
            now,
          })
        ),
        error: 'Este convite pertence a outro endereço de e-mail.',
      };
    }
  }

  const existingAccount = (prev.userAccounts || []).find((u) => u.email === invitation.email);
  let targetAccount: UserAccount;
  let nextUserAccounts = prev.userAccounts || [];

  if (existingAccount) {
    if (!existingAccount.ativo) {
      return {
        ok: false,
        snapshot: prev,
        error: 'Esta conta de usuário está bloqueada/inativa.',
      };
    }
    const alreadyMember = (prev.companyMemberships || []).some(
      (m) => m.companyId === invitation.companyId && m.userId === existingAccount.id
    );
    if (alreadyMember) {
      return {
        ok: false,
        snapshot: prev,
        error: 'Este usuário já possui vínculo com a empresa.',
      };
    }
    // Se não está autenticado como o dono da conta existente, exige confirmação da senha atual
    if (input.actorUserId !== existingAccount.id) {
      if (!input.password) {
        return {
          ok: false,
          snapshot: prev,
          error:
            'Já existe uma conta cadastrada com este e-mail. Informe sua senha atual para aceitar o convite.',
        };
      }
      const validPass = await verifyCredentialSecret(
        input.password,
        existingAccount.passwordDigest
      );
      if (!validPass) {
        return {
          ok: false,
          snapshot: appendIdentityAudit(
            prev,
            createAuditEntry({
              companyId: invitation.companyId,
              action: 'ACCESS_DENIED',
              actor: existingAccount,
              entity: 'company_invitation',
              entityId: invitation.id,
              result: 'DENIED',
              details: 'Senha incorreta ao tentar vincular conta existente via convite.',
              now,
            })
          ),
          error: 'Senha incorreta para vincular a conta existente a este convite.',
        };
      }
    }
    targetAccount = existingAccount;
  } else {
    const nome = (input.nome || '').trim();
    if (nome.length < 3) {
      return {
        ok: false,
        snapshot: prev,
        error: 'Informe seu nome completo (mínimo 3 caracteres) para concluir o convite.',
      };
    }
    const passCheck = validatePasswordStrength(input.password || '');
    if (!passCheck.ok) {
      return { ok: false, snapshot: prev, error: passCheck.error };
    }
    const pinCheck = validatePinFormat(input.pin || '');
    if (!pinCheck.ok) {
      return { ok: false, snapshot: prev, error: pinCheck.error };
    }

    const [passwordDigest, pinDigest] = await Promise.all([
      hashCredentialSecret(input.password!),
      hashCredentialSecret(pinCheck.normalized),
    ]);

    targetAccount = {
      id: generateCryptographicId('usr'),
      nome,
      email: invitation.email,
      passwordDigest,
      pinDigest,
      failedAttempts: 0,
      ativo: true,
      createdAt: now,
      updatedAt: now,
    };
    nextUserAccounts = [...nextUserAccounts, targetAccount];
  }

  const sanitizedRole: 'GERENTE' | 'OPERADOR_CAIXA' =
    invitation.papel === 'GERENTE' ? 'GERENTE' : 'OPERADOR_CAIXA';
  const sanitizedPermissions = sanitizePermissionsForRole(sanitizedRole, invitation.permissions);

  const membership: CompanyMembership = {
    id: generateCryptographicId('mbr'),
    companyId: invitation.companyId,
    userId: targetAccount.id,
    papel: sanitizedRole,
    isOriginalOwner: false,
    permissions: sanitizedPermissions,
    ativo: true,
    createdByUserId: invitation.invitedByUserId,
    createdAt: now,
    updatedAt: now,
  };

  const acceptedInvitation: CompanyInvitation = {
    ...invitation,
    status: 'ACCEPTED',
    acceptedByUserId: targetAccount.id,
    acceptedAt: now,
    updatedAt: now,
  };

  const nextSnap = appendIdentityAudit(
    {
      ...prev,
      activeCompanyId: invitation.companyId,
      userAccounts: nextUserAccounts,
      companyMemberships: [...(prev.companyMemberships || []), membership],
      companyInvitations: (prev.companyInvitations || []).map((inv) =>
        inv.id === invitation.id ? acceptedInvitation : inv
      ),
    },
    createAuditEntry({
      companyId: invitation.companyId,
      action: 'INVITATION_ACCEPTED',
      actor: targetAccount,
      actorMembership: membership,
      target: targetAccount,
      entity: 'company_invitation',
      entityId: invitation.id,
      result: 'SUCCESS',
      details: `Convite aceito por ${targetAccount.nome} (${targetAccount.email}) como ${sanitizedRole}.`,
      now,
    })
  );

  return {
    ok: true,
    snapshot: nextSnap,
    account: targetAccount,
    membership,
    invitation: acceptedInvitation,
  };
}
