/// <reference types="node" />
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { createDemoSeedData } from '../src/data/seedData';
import {
  isServiceRoleOrSecretKey,
  validateSupabasePublicConfig,
} from '../src/lib/supabaseConfig';
import {
  createLocalAuthSession,
  DEFAULT_SESSION_POLICY,
  isPinShortcutAllowed,
  isSessionExpired,
  localOfflineAuthProvider,
  supabaseAuthProvider,
  touchSessionDescriptor,
  validateSessionLifecycle,
} from '../src/services/authService';
import { exportSafeCompanyBackupJson } from '../src/services/repository';
import { supabaseAdapter, supabaseMappers } from '../src/services/supabaseRepository';
import { AppDatabaseSnapshot, Company, CompanyUserPermissions } from '../src/types/domain';
import { openCashSessionInSnapshot } from '../src/utils/cashRegister';
import {
  createSaleInSnapshot,
  cancelSaleInSnapshot,
  deleteCompanyInSnapshot,
  registerStockMovementInSnapshot,
} from '../src/utils/gestaoOperations';
import {
  acceptCompanyInvitationInSnapshot,
  authorizeSessionAndAction,
  createCompanyInvitationInSnapshot,
  createCompanyMemberInSnapshot,
  registerFirstOwnerInSnapshot,
  revokeCompanyInvitationInSnapshot,
  sanitizePermissionsForRole,
} from '../src/utils/identityStore';

function buildCleanBaseSnapshot(): {
  snapshot: AppDatabaseSnapshot;
  companyA: Company;
  companyB: Company;
} {
  const seed = createDemoSeedData();
  const companyA: Company = {
    ...seed.companies[0],
    id: 'emp_sec_a',
    nomeFantasia: 'Empresa Segura A',
    razaoSocial: 'Empresa Segura A LTDA',
    cnpj: '11.111.111/0001-11',
  };
  const companyB: Company = {
    ...seed.companies[0],
    id: 'emp_sec_b',
    nomeFantasia: 'Empresa Segura B',
    razaoSocial: 'Empresa Segura B LTDA',
    cnpj: '22.222.222/0001-22',
  };

  const snapshot: AppDatabaseSnapshot = {
    version: 3,
    identityVersion: 1,
    activeCompanyId: companyA.id,
    avtCounters: { [companyA.id]: 1, [companyB.id]: 1 },
    cashControlEnabledByCompany: { [companyA.id]: true, [companyB.id]: true },
    companies: [companyA, companyB],
    categories: [],
    products: [
      {
        ...seed.products[0],
        id: 'prod_sec_a1',
        companyId: companyA.id,
        nome: 'Produto A1',
        codigoAvt: 'AVT-0001',
        codigoBarras: '7890000000011',
        estoqueAtual: 20,
        precoCusto: 5,
        precoVenda: 15,
        ativo: true,
      },
      {
        ...seed.products[0],
        id: 'prod_sec_b1',
        companyId: companyB.id,
        nome: 'Produto B1 Confidencial',
        codigoAvt: 'AVT-0001',
        codigoBarras: '7890000000022',
        estoqueAtual: 30,
        precoCusto: 8,
        precoVenda: 25,
        ativo: true,
      },
    ],
    stockMovements: [],
    sales: [],
    transactions: [
      {
        ...seed.transactions[0],
        id: 'tx_sec_b1',
        companyId: companyB.id,
        descricao: 'Lançamento exclusivo B',
        valor: 500,
      },
    ],
    cashSessions: [],
    cashMovements: [],
    syncQueue: [],
    userAccounts: [],
    companyMemberships: [],
    companyInvitations: [],
    companyOwnershipByCompany: {
      [companyA.id]: { companyId: companyA.id, status: 'UNCLAIMED_NEW' },
      [companyB.id]: { companyId: companyB.id, status: 'UNCLAIMED_NEW' },
    },
    identityAuditLogs: [],
  };

  return { snapshot, companyA, companyB };
}

test('sessão por senha (8h), sessão por PIN (2h) e idle timeout (30m) expiram corretamente e geram auditoria SESSION_EXPIRED', async () => {
  const { snapshot, companyA } = buildCleanBaseSnapshot();
  const reg = await registerFirstOwnerInSnapshot(snapshot, {
    companyId: companyA.id,
    nome: 'Owner Alpha',
    email: 'owner.alpha@avanty.com',
    password: 'StrongPassword#2026',
    pin: '4829',
  });
  assert.equal(reg.ok, true);
  const snap = reg.snapshot!;
  const ownerId = reg.account!.id;

  const baseMs = Date.parse('2026-11-26T08:00:00.000Z');
  const passSession = createLocalAuthSession(ownerId, 'PASSWORD', baseMs);
  assert.equal(
    Date.parse(passSession.expiresAt) - Date.parse(passSession.issuedAt),
    DEFAULT_SESSION_POLICY.passwordTtlMs
  );
  assert.equal(validateSessionLifecycle(passSession, baseMs + 10 * 60 * 1000).valid, true);

  // Idle timeout após 30m sem atividade
  const idleCheck = validateSessionLifecycle(
    passSession,
    baseMs + DEFAULT_SESSION_POLICY.idleTimeoutMs + 1000
  );
  assert.equal(idleCheck.valid, false);
  assert.equal(idleCheck.reason, 'IDLE_EXPIRED');

  // Touch renova atividade dentro do TTL absoluto, mas não ultrapassa TTL absoluto de 8h
  const touched = touchSessionDescriptor(passSession, baseMs + 7 * 60 * 60 * 1000);
  assert.equal(validateSessionLifecycle(touched, baseMs + 7 * 60 * 60 * 1000 + 5000).valid, true);
  const absoluteExpired = validateSessionLifecycle(
    touched,
    baseMs + DEFAULT_SESSION_POLICY.passwordTtlMs + 1000
  );
  assert.equal(absoluteExpired.valid, false);
  assert.equal(absoluteExpired.reason, 'ABSOLUTE_EXPIRED');

  // Sessão por PIN tem TTL curto (2h)
  const pinSession = createLocalAuthSession(ownerId, 'PIN', baseMs);
  assert.equal(
    Date.parse(pinSession.expiresAt) - Date.parse(pinSession.issuedAt),
    DEFAULT_SESSION_POLICY.pinTtlMs
  );
  assert.equal(
    isSessionExpired(pinSession, baseMs + DEFAULT_SESSION_POLICY.pinTtlMs + 1),
    true
  );

  // authorizeSessionAndAction bloqueia operação com sessão expirada e emite SESSION_EXPIRED
  const authExpired = authorizeSessionAndAction(
    snap,
    companyA.id,
    pinSession,
    'abrirFecharCaixa',
    'Abrir caixa',
    { nowMs: baseMs + DEFAULT_SESSION_POLICY.pinTtlMs + 1000 }
  );
  assert.equal(authExpired.ok, false);
  assert.equal(authExpired.sessionExpired, true);
  assert.equal(authExpired.deniedAudit?.action, 'SESSION_EXPIRED');
  assert.equal(authExpired.deniedAudit?.result, 'DENIED');
});

test('PIN local é explicitamente bloqueado quando autenticação remota Supabase estiver conectada e SupabaseAuthProvider permanece dormente', async () => {
  assert.equal(isPinShortcutAllowed(false), true);
  assert.equal(isPinShortcutAllowed(true), false);
  assert.equal(supabaseAdapter.isConnected, false);
  assert.equal(localOfflineAuthProvider.isRemoteConnected, false);
  assert.equal(supabaseAuthProvider.isRemoteConnected, false);

  const remoteSignIn = await supabaseAuthProvider.signInWithPassword('x@y.com', '12345678');
  assert.equal(remoteSignIn.ok, false);
});

test('validação de chaves Supabase rejeita service_role JWT e sb_secret_ no frontend', () => {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const servicePayload = Buffer.from(
    JSON.stringify({ iss: 'supabase', ref: 'demo', role: 'service_role' })
  ).toString('base64url');
  const anonPayload = Buffer.from(
    JSON.stringify({ iss: 'supabase', ref: 'demo', role: 'anon' })
  ).toString('base64url');

  const fakeServiceJwt = `${header}.${servicePayload}.sig`;
  const fakeAnonJwt = `${header}.${anonPayload}.sig`;

  assert.equal(isServiceRoleOrSecretKey(fakeServiceJwt), true);
  assert.equal(isServiceRoleOrSecretKey('sb_secret_abc123'), true);
  assert.equal(isServiceRoleOrSecretKey(fakeAnonJwt), false);

  const rejected = validateSupabasePublicConfig('https://demo.supabase.co', fakeServiceJwt);
  assert.equal(rejected.isConfigured, false);
  assert.match(rejected.reasonIfDisabled || '', /service_role/i);

  const accepted = validateSupabasePublicConfig('https://demo.supabase.co', fakeAnonJwt);
  assert.equal(accepted.isConfigured, true);
});

test('ciclo completo de convites: token SHA-256 (sem token puro salvo), expiração, revogação, e-mail divergente, uso único e bloqueio de escalonamento', async () => {
  const { snapshot, companyA } = buildCleanBaseSnapshot();
  const reg = await registerFirstOwnerInSnapshot(snapshot, {
    companyId: companyA.id,
    nome: 'Owner Alpha',
    email: 'owner.alpha@avanty.com',
    password: 'StrongPassword#2026',
    pin: '4829',
  });
  assert.equal(reg.ok, true);
  let snap = reg.snapshot!;
  const ownerId = reg.account!.id;

  // Bloqueia convite com papel ADMIN ou permissões de proprietário
  const badRoleRes = await createCompanyInvitationInSnapshot(snap, companyA.id, ownerId, {
    email: 'malicious@avanty.com',
    papel: 'ADMIN' as 'GERENTE',
  });
  assert.equal(badRoleRes.ok, false);

  const badPermRes = await createCompanyInvitationInSnapshot(snap, companyA.id, ownerId, {
    email: 'malicious2@avanty.com',
    papel: 'GERENTE',
    permissions: { gerenciarUsuariosPermissoes: true },
  });
  assert.equal(badPermRes.ok, false);

  // Convite válido para OPERADOR_CAIXA
  const created = await createCompanyInvitationInSnapshot(
    snap,
    companyA.id,
    ownerId,
    {
      email: 'caixa1@avanty.com',
      papel: 'OPERADOR_CAIXA',
      permissions: { abrirFecharCaixa: true, operarPdv: true },
      expiresInHours: 48,
    },
    '2026-11-26T10:00:00.000Z'
  );
  assert.equal(created.ok, true, created.error);
  snap = created.snapshot;
  const rawToken = created.inviteToken!;
  const inv = created.invitation!;

  // Token puro jamais é persistido no snapshot
  assert.notEqual(inv.tokenHash, rawToken);
  assert.equal(inv.tokenHash.length, 64);
  assert.equal(JSON.stringify(snap).includes(rawToken), false);

  // Convite expirado é rejeitado e marcado EXPIRED
  const expiredAttempt = await acceptCompanyInvitationInSnapshot(
    snap,
    {
      token: rawToken,
      nome: 'Caixa Um',
      password: 'CaixaPassword#2026',
      pin: '7391',
    },
    '2026-12-05T10:00:00.000Z'
  );
  assert.equal(expiredAttempt.ok, false);
  assert.equal(
    expiredAttempt.snapshot.companyInvitations?.find((i) => i.id === inv.id)?.status,
    'EXPIRED'
  );

  // Aceite válido dentro do prazo
  const accepted = await acceptCompanyInvitationInSnapshot(
    snap,
    {
      token: rawToken,
      nome: 'Caixa Um',
      password: 'CaixaPassword#2026',
      pin: '7391',
    },
    '2026-11-26T12:00:00.000Z'
  );
  assert.equal(accepted.ok, true, accepted.error);
  snap = accepted.snapshot;
  assert.equal(accepted.membership?.papel, 'OPERADOR_CAIXA');
  assert.equal(accepted.membership?.isOriginalOwner, false);
  assert.equal(accepted.membership?.permissions.abrirFecharCaixa, true);
  assert.equal(accepted.membership?.permissions.gerenciarEmpresaConfig, false);
  assert.equal(accepted.membership?.permissions.gerenciarUsuariosPermissoes, false);

  // Reuso do mesmo token é bloqueado
  const reuseAttempt = await acceptCompanyInvitationInSnapshot(
    snap,
    {
      token: rawToken,
      nome: 'Atacante',
      password: 'OtherPassword#2026',
      pin: '9513',
    },
    '2026-11-26T13:00:00.000Z'
  );
  assert.equal(reuseAttempt.ok, false);

  // Outro convite: revogação bloqueia aceite e e-mail divergente de usuário logado é bloqueado
  const inv2 = await createCompanyInvitationInSnapshot(
    snap,
    companyA.id,
    ownerId,
    { email: 'gerente1@avanty.com', papel: 'GERENTE' },
    '2026-11-26T14:00:00.000Z'
  );
  assert.equal(inv2.ok, true);
  snap = inv2.snapshot;

  const wrongUserAccept = await acceptCompanyInvitationInSnapshot(
    snap,
    {
      token: inv2.inviteToken!,
      actorUserId: accepted.account!.id,
    },
    '2026-11-26T14:10:00.000Z'
  );
  assert.equal(wrongUserAccept.ok, false);

  const revoked = revokeCompanyInvitationInSnapshot(
    snap,
    companyA.id,
    ownerId,
    inv2.invitation!.id,
    '2026-11-26T14:20:00.000Z'
  );
  assert.equal(revoked.ok, true);
  snap = revoked.snapshot;

  const afterRevoke = await acceptCompanyInvitationInSnapshot(
    snap,
    {
      token: inv2.inviteToken!,
      nome: 'Gerente Um',
      password: 'GerentePassword#2026',
      pin: '6428',
    },
    '2026-11-26T14:30:00.000Z'
  );
  assert.equal(afterRevoke.ok, false);

  // Não-proprietário (GERENTE/OPERADOR) não pode emitir convites
  const nonOwnerInvite = await createCompanyInvitationInSnapshot(
    snap,
    companyA.id,
    accepted.account!.id,
    { email: 'invasor@avanty.com', papel: 'OPERADOR_CAIXA' }
  );
  assert.equal(nonOwnerInvite.ok, false);
});

test('backup seguro por empresa isola estritamente a empresa ativa e omite passwordDigest, pinDigest, recoveryKeyDigest e tokenHash', async () => {
  const { snapshot, companyA, companyB } = buildCleanBaseSnapshot();
  const regA = await registerFirstOwnerInSnapshot(snapshot, {
    companyId: companyA.id,
    nome: 'Owner A',
    email: 'ownera@avanty.com',
    password: 'StrongPasswordA#2026',
    pin: '4829',
  });
  assert.equal(regA.ok, true);
  let snap = regA.snapshot!;

  const regB = await registerFirstOwnerInSnapshot(snap, {
    companyId: companyB.id,
    nome: 'Owner B',
    email: 'ownerb@avanty.com',
    password: 'StrongPasswordB#2026',
    pin: '7391',
  });
  assert.equal(regB.ok, true);
  snap = regB.snapshot!;

  const invA = await createCompanyInvitationInSnapshot(snap, companyA.id, regA.account!.id, {
    email: 'colab.a@avanty.com',
    papel: 'OPERADOR_CAIXA',
  });
  assert.equal(invA.ok, true);
  snap = invA.snapshot;

  const backupJson = exportSafeCompanyBackupJson(snap, companyA.id);
  const parsed = JSON.parse(backupJson) as Record<string, unknown>;

  assert.equal(parsed.exportFormat, 'AVANTY_TENANT_SAFE_BACKUP_V1');
  assert.equal((parsed.company as Company).id, companyA.id);
  assert.equal((parsed.products as Array<{ companyId: string }>).every((p) => p.companyId === companyA.id), true);
  assert.equal((parsed.transactions as Array<{ companyId: string }>).length, 0);

  // Nenhum dado da empresa B nem hashes de credenciais/tokens aparecem no backup
  assert.equal(backupJson.includes(companyB.id), false);
  assert.equal(backupJson.includes('Produto B1 Confidencial'), false);
  assert.equal(backupJson.includes('passwordDigest'), false);
  assert.equal(backupJson.includes('pinDigest'), false);
  assert.equal(backupJson.includes('recoveryKeyDigest'), false);
  assert.equal(backupJson.includes('tokenHash'), false);
});

test('auditoria operacional cobre STOCK_ADJUSTMENT, SALE_CANCELLED e COMPANY_DELETED preservando isolamento', async () => {
  const { snapshot, companyA, companyB } = buildCleanBaseSnapshot();
  const regA = await registerFirstOwnerInSnapshot(snapshot, {
    companyId: companyA.id,
    nome: 'Owner A',
    email: 'ownera@avanty.com',
    password: 'StrongPasswordA#2026',
    pin: '4829',
  });
  assert.equal(regA.ok, true);
  let snap = regA.snapshot!;
  const ownerAId = regA.account!.id;

  const openRes = openCashSessionInSnapshot(
    snap,
    companyA.id,
    { operador: 'Owner A', valorInicial: 100 },
    { now: '2026-11-26T08:00:00.000Z', actorUserId: ownerAId }
  );
  assert.equal(openRes.ok, true, openRes.error);
  snap = openRes.snapshot!;

  const movRes = registerStockMovementInSnapshot(
    snap,
    companyA.id,
    { productId: 'prod_sec_a1', tipo: 'ENTRADA', quantidade: 5, motivo: 'Reposição auditada' },
    '2026-11-26T08:15:00.000Z',
    ownerAId
  );
  assert.equal(movRes.ok, true, movRes.error);
  snap = movRes.snapshot!;
  assert.equal(
    snap.identityAuditLogs?.some((l) => l.action === 'STOCK_ADJUSTMENT' && l.companyId === companyA.id),
    true
  );

  const saleRes = createSaleInSnapshot(
    snap,
    companyA.id,
    {
      itens: [
        {
          productId: 'prod_sec_a1',
          productName: 'Produto A1',
          codigoBarras: 'AVT-0001',
          unidade: 'un',
          quantidade: 1,
          precoUnitario: 15,
          precoCustoUnitario: 5,
          subtotal: 15,
        },
      ],
      desconto: 0,
      formaPagamento: 'PIX',
    },
    { now: '2026-11-26T08:30:00.000Z', todayISO: '2026-11-26', actorUserId: ownerAId }
  );
  assert.equal(saleRes.ok, true, saleRes.error);
  snap = saleRes.snapshot!;

  const cancelRes = cancelSaleInSnapshot(
    snap,
    companyA.id,
    saleRes.sale!.id,
    '2026-11-26T08:45:00.000Z',
    ownerAId
  );
  assert.equal(cancelRes.ok, true, cancelRes.error);
  snap = cancelRes.snapshot!;
  assert.equal(
    snap.identityAuditLogs?.some((l) => l.action === 'SALE_CANCELLED' && l.entityId === saleRes.sale!.id),
    true
  );

  // Registra owner na empresa B e cria membro apenas na B para testar deleteCompanyInSnapshot
  const regB = await registerFirstOwnerInSnapshot(snap, {
    companyId: companyB.id,
    nome: 'Owner B',
    email: 'ownerb@avanty.com',
    password: 'StrongPasswordB#2026',
    pin: '7391',
  });
  assert.equal(regB.ok, true);
  snap = regB.snapshot!;

  const delRes = deleteCompanyInSnapshot(
    snap,
    companyB.id,
    { actorUserId: regB.account!.id, now: '2026-11-26T09:00:00.000Z' }
  );
  assert.equal(delRes.ok, true, delRes.error);
  snap = delRes.snapshot!;
  assert.equal(snap.companies.some((c) => c.id === companyB.id), false);
  assert.equal(
    snap.identityAuditLogs?.some((l) => l.action === 'COMPANY_DELETED' && l.entityId === companyB.id),
    true
  );
});

test('mapeadores Supabase da migration 003 sanitizam permissões e preservam contratos DB <-> Domínio', async () => {
  const { snapshot, companyA } = buildCleanBaseSnapshot();
  const reg = await registerFirstOwnerInSnapshot(snapshot, {
    companyId: companyA.id,
    nome: 'Owner Alpha',
    email: 'owner.alpha@avanty.com',
    password: 'StrongPassword#2026',
    pin: '4829',
  });
  let snap = reg.snapshot!;

  const memberRes = await createCompanyMemberInSnapshot(snap, companyA.id, reg.account!.id, {
    nome: 'Operador Caixa',
    email: 'operador@avanty.com',
    papel: 'OPERADOR_CAIXA',
    password: 'OpPassword#2026',
    pin: '1379',
    permissions: { abrirFecharCaixa: true } as Partial<CompanyUserPermissions>,
  });
  assert.equal(memberRes.ok, true);
  snap = memberRes.snapshot;

  const permRow = supabaseMappers.userPermissionsToDb(memberRes.membership!);
  assert.equal(permRow.abrir_fechar_caixa, true);
  assert.equal(permRow.gerenciar_empresa_config, false);
  assert.equal(permRow.gerenciar_usuarios_permissoes, false);

  const sanitized = sanitizePermissionsForRole('GERENTE', {
    gerenciarEmpresaConfig: true,
    gerenciarUsuariosPermissoes: true,
  });
  assert.equal(sanitized.gerenciarEmpresaConfig, false);
  assert.equal(sanitized.gerenciarUsuariosPermissoes, false);

  const restoredMembership = supabaseMappers.companyMemberFromDb(
    {
      id: memberRes.membership!.id,
      company_id: companyA.id,
      user_id: memberRes.account!.id,
      papel: 'OPERADOR_CAIXA',
      is_original_owner: false,
      ativo: true,
      created_by_user_id: reg.account!.id,
      created_at: memberRes.membership!.createdAt,
      updated_at: memberRes.membership!.updatedAt,
    },
    permRow
  );
  assert.deepEqual(restoredMembership.permissions, memberRes.membership!.permissions);

  const auditLog = snap.identityAuditLogs![0];
  const dbAudit = supabaseMappers.auditLogToDb(auditLog);
  assert.equal(dbAudit.action, auditLog.action);
  assert.equal(supabaseMappers.auditLogFromDb(dbAudit).action, auditLog.action);
});

test('verificação estática da migration 003 e ausência absoluta de service_role em src/', () => {
  const migration003Path = path.resolve(
    process.cwd(),
    'supabase/migrations/003_avanty_security_rbac_hardening.sql'
  );
  const sql = fs.readFileSync(migration003Path, 'utf8');

  const requiredPatterns = [
    /ALTER TABLE public\.profiles ENABLE ROW LEVEL SECURITY;/,
    /ALTER TABLE public\.company_members ENABLE ROW LEVEL SECURITY;/,
    /ALTER TABLE public\.user_permissions ENABLE ROW LEVEL SECURITY;/,
    /ALTER TABLE public\.company_invitations ENABLE ROW LEVEL SECURITY;/,
    /ALTER TABLE public\.audit_logs ENABLE ROW LEVEL SECURITY;/,
    /WITH \(security_invoker = true\)/,
    /SET search_path = pg_catalog, public/,
    /REVOKE ALL ON FUNCTION public\.user_has_permission\(UUID, TEXT\) FROM PUBLIC;/,
    /prevent_audit_log_mutation/,
    /public\.accept_company_invitation/,
    /public\.transfer_company_ownership/,
  ];

  for (const pattern of requiredPatterns) {
    assert.match(sql, pattern, `Padrão de segurança obrigatório ausente em 003 SQL: ${pattern}`);
  }

  // Varredura em src/ garantindo que nenhuma service_role real ou hardcoded exista
  const srcRoot = path.resolve(process.cwd(), 'src');
  const walk = (dir: string): string[] => {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    return entries.flatMap((entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) return walk(full);
      return full.endsWith('.ts') || full.endsWith('.tsx') ? [full] : [];
    });
  };

  for (const file of walk(srcRoot)) {
    if (file.endsWith(path.join('lib', 'supabaseConfig.ts'))) continue;
    const content = fs.readFileSync(file, 'utf8');
    assert.equal(
      /SUPABASE_SERVICE_ROLE_KEY|sb_secret_/.test(content),
      false,
      `Referência indevida a segredo de servidor detectada em ${file}`
    );
  }
});
