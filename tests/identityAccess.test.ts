/// <reference types="node" />
import assert from 'node:assert/strict';
import test from 'node:test';
import { createDemoSeedData, PILOT_COMPANY_ID } from '../src/data/seedData';
import {
  loadSnapshotFromStorage,
  persistSnapshotToStorage,
  StorageLike,
} from '../src/services/repository';
import { AppDatabaseSnapshot, Company, Product, Sale } from '../src/types/domain';
import {
  closeCashSessionInSnapshot,
  openCashSessionInSnapshot,
  registerCashMovementInSnapshot,
} from '../src/utils/cashRegister';
import {
  hashCredentialSecret,
  verifyCredentialSecret,
} from '../src/utils/cryptoAuth';
import {
  cancelSaleInSnapshot,
  createSaleInSnapshot,
  deleteCompanyInSnapshot,
  registerStockMovementInSnapshot,
} from '../src/utils/gestaoOperations';
import {
  authenticateWithPasswordInSnapshot,
  authenticateWithPinInSnapshot,
  authorizeCompanyAction,
  createCompanyMemberInSnapshot,
  logoutInSnapshot,
  recoverAccessWithRecoveryKeyInSnapshot,
  registerFirstOwnerInSnapshot,
  rotateRecoveryKeyInSnapshot,
  sanitizePermissionsForRole,
  switchCompanyInSnapshot,
  transferCompanyOwnershipInSnapshot,
  updateCompanyMemberPermissionsInSnapshot,
  updateMemberCredentialsByOwnerInSnapshot,
  validateCompanyIdentityIntegrity,
} from '../src/utils/identityStore';

function createMemoryStorage(): {
  storage: StorageLike;
  store: Map<string, string>;
  setFailOnCall: (callNum: number, errorName?: string) => void;
  resetFail: () => void;
} {
  const store = new Map<string, string>();
  let failOnCall = Number.POSITIVE_INFINITY;
  let errName = 'QuotaExceededError';
  let calls = 0;

  const storage: StorageLike = {
    get length() {
      return store.size;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      calls += 1;
      if (calls === failOnCall) {
        const err = new Error('Storage write simulated error');
        err.name = errName;
        throw err;
      }
      store.set(key, value);
    },
    removeItem(key: string) {
      store.delete(key);
    },
  };

  return {
    storage,
    store,
    setFailOnCall(callNum: number, errorName = 'QuotaExceededError') {
      calls = 0;
      failOnCall = callNum;
      errName = errorName;
    },
    resetFail() {
      calls = 0;
      failOnCall = Number.POSITIVE_INFINITY;
    },
  };
}

function createTwoCompanyUnclaimedSnapshot(): {
  snapshot: AppDatabaseSnapshot;
  companyAId: string;
  companyBId: string;
  productAId: string;
  productBId: string;
} {
  const seed = createDemoSeedData();
  const companyAId = PILOT_COMPANY_ID;
  const companyBId = 'emp_segunda_loja_02';
  const companyB: Company = {
    ...seed.companies[0],
    id: companyBId,
    nomeFantasia: 'Filial Centro',
    razaoSocial: 'Filial Centro Comércio LTDA',
    cnpj: '22.333.444/0001-55',
    createdAt: '2026-11-26T08:00:00.000Z',
  };
  const productA = seed.products.find((p) => p.companyId === companyAId)!;
  const productB: Product = {
    ...productA,
    id: 'prod_filial_b_01',
    companyId: companyBId,
    nome: 'Café Filial Centro 500g',
    codigoAvt: 'AVT-0001',
    estoqueAtual: 20,
    estoqueMinimo: 2,
  };

  const snapshot: AppDatabaseSnapshot = {
    ...seed,
    activeCompanyId: companyAId,
    companies: [...seed.companies, companyB],
    products: [...seed.products, productB],
    cashControlEnabledByCompany: {
      [companyAId]: true,
      [companyBId]: true,
    },
    companyOwnershipByCompany: {
      ...(seed.companyOwnershipByCompany || {}),
      [companyBId]: {
        companyId: companyBId,
        status: 'UNCLAIMED_NEW',
      },
    },
  };

  return {
    snapshot,
    companyAId,
    companyBId,
    productAId: productA.id,
    productBId: productB.id,
  };
}

test('1 e 16. primeiro cadastro do proprietário gera digests PBKDF2-SHA256 únicos com salt aleatório, Recovery Key única e auditoria OWNER_REGISTERED', async () => {
  const { snapshot, companyAId } = createTwoCompanyUnclaimedSnapshot();

  const reg = await registerFirstOwnerInSnapshot(
    snapshot,
    {
      companyId: companyAId,
      nome: 'Maria Proprietária',
      email: 'Maria@Avanty.com ',
      password: 'SenhaForte2026',
      pin: '4829',
    },
    '2026-11-26T09:00:00.000Z'
  );

  assert.equal(reg.ok, true);
  assert.ok(reg.snapshot && reg.account && reg.membership && reg.recoveryKey);
  assert.equal(reg.account.email, 'maria@avanty.com');
  assert.equal(reg.membership.papel, 'ADMIN');
  assert.equal(reg.membership.isOriginalOwner, true);
  assert.equal(reg.snapshot.companyOwnershipByCompany?.[companyAId]?.status, 'OWNER_REGISTERED');
  assert.equal(reg.snapshot.companyOwnershipByCompany?.[companyAId]?.ownerUserId, reg.account.id);

  // Não armazena senha/PIN em texto puro e usa PBKDF2-SHA256 com salt aleatório
  assert.equal(reg.account.passwordDigest.algorithm, 'PBKDF2-SHA256');
  assert.equal(reg.account.passwordDigest.iterations, 100_000);
  assert.notEqual(reg.account.passwordDigest.hash, 'SenhaForte2026');
  assert.notEqual(reg.account.pinDigest?.hash, '4829');
  assert.equal(await verifyCredentialSecret('SenhaForte2026', reg.account.passwordDigest), true);
  assert.equal(await verifyCredentialSecret('SenhaErrada123', reg.account.passwordDigest), false);

  // Mesmo segredo em duas chamadas produz salts e hashes distintos
  const d1 = await hashCredentialSecret('SenhaForte2026');
  const d2 = await hashCredentialSecret('SenhaForte2026');
  assert.notEqual(d1.salt, d2.salt);
  assert.notEqual(d1.hash, d2.hash);

  const audit = (reg.snapshot.identityAuditLogs || []).find((a) => a.action === 'OWNER_REGISTERED');
  assert.ok(audit);
  assert.equal(audit.actorUserId, reg.account.id);
});

test('2. segundo cadastro ou reivindicação de proprietário em empresa já registrada é bloqueado e auditado', async () => {
  const { snapshot, companyAId } = createTwoCompanyUnclaimedSnapshot();
  const first = await registerFirstOwnerInSnapshot(snapshot, {
    companyId: companyAId,
    nome: 'Dono Legítimo',
    email: 'dono@loja.com',
    password: 'DonoPassword1',
    pin: '7391',
  });
  assert.equal(first.ok, true);

  const second = await registerFirstOwnerInSnapshot(first.snapshot!, {
    companyId: companyAId,
    nome: 'Invasor',
    email: 'invasor@loja.com',
    password: 'InvasorPass1',
    pin: '8426',
  });

  assert.equal(second.ok, false);
  assert.match(second.error || '', /já possui um proprietário/i);
  const denied = (second.snapshot?.identityAuditLogs || []).find((l) => l.action === 'ACCESS_DENIED');
  assert.ok(denied);
  assert.equal(second.snapshot?.userAccounts?.length, 1);
});

test('3 e 4. funcionário e gerente não podem elevar privilégios, criar ADMIN nem gerenciar permissões', async () => {
  const { snapshot, companyAId } = createTwoCompanyUnclaimedSnapshot();
  const ownerRes = await registerFirstOwnerInSnapshot(snapshot, {
    companyId: companyAId,
    nome: 'Proprietário',
    email: 'owner@loja.com',
    password: 'OwnerPass123',
    pin: '2580',
  });
  const s1 = ownerRes.snapshot!;
  const ownerId = ownerRes.account!.id;

  const mgrRes = await createCompanyMemberInSnapshot(s1, companyAId, ownerId, {
    nome: 'Gerente Carlos',
    email: 'gerente@loja.com',
    password: 'GerentePass1',
    pin: '3691',
    papel: 'GERENTE',
  });
  assert.equal(mgrRes.ok, true);

  const empRes = await createCompanyMemberInSnapshot(mgrRes.snapshot, companyAId, ownerId, {
    nome: 'Operador João',
    email: 'operador@loja.com',
    password: 'OperadorPass1',
    pin: '7531',
    papel: 'OPERADOR_CAIXA',
    permissions: { abrirFecharCaixa: false, operarPdv: true },
  });
  assert.equal(empRes.ok, true);

  const s2 = empRes.snapshot;
  const mgrId = mgrRes.account!.id;
  const empId = empRes.account!.id;

  // Funcionário tenta conceder abrirFecharCaixa para si mesmo
  const empSelfElevate = updateCompanyMemberPermissionsInSnapshot(s2, companyAId, empId, empId, {
    permissions: { abrirFecharCaixa: true, gerenciarUsuariosPermissoes: true },
  });
  assert.equal(empSelfElevate.ok, false);
  assert.equal(empSelfElevate.snapshot.identityAuditLogs?.[0]?.action, 'ACCESS_DENIED');

  // Gerente tenta promover a si mesmo ou criar ADMIN
  const mgrSelfPromote = updateCompanyMemberPermissionsInSnapshot(s2, companyAId, mgrId, mgrId, {
    papel: 'ADMIN',
  });
  assert.equal(mgrSelfPromote.ok, false);

  const mgrCreateMember = await createCompanyMemberInSnapshot(s2, companyAId, mgrId, {
    nome: 'Outro',
    email: 'outro@loja.com',
    password: 'OutroPass123',
    pin: '9513',
    papel: 'OPERADOR_CAIXA',
  });
  assert.equal(mgrCreateMember.ok, false);

  // Mesmo proprietário não pode atribuir flags de proprietário a gerente/operador sem transferência
  const ownerGrantAdminFlag = updateCompanyMemberPermissionsInSnapshot(s2, companyAId, ownerId, mgrId, {
    permissions: { gerenciarUsuariosPermissoes: true },
  });
  assert.equal(ownerGrantAdminFlag.ok, false);

  // sanitizePermissionsForRole força flags de dono para false em GERENTE e OPERADOR_CAIXA
  const sanitizedMgr = sanitizePermissionsForRole('GERENTE', {
    gerenciarEmpresaConfig: true,
    gerenciarUsuariosPermissoes: true,
  });
  assert.equal(sanitizedMgr.gerenciarEmpresaConfig, false);
  assert.equal(sanitizedMgr.gerenciarUsuariosPermissoes, false);

  // Gerente não pode redefinir credenciais de outro usuário
  const mgrResetOther = await updateMemberCredentialsByOwnerInSnapshot(
    s2,
    companyAId,
    mgrId,
    empId,
    { newPin: '9632' }
  );
  assert.equal(mgrResetOther.ok, false);
});

test('5 e 6. isolamento entre empresas e recálculo imediato de permissões ao trocar de empresa', async () => {
  const { snapshot, companyAId, companyBId } = createTwoCompanyUnclaimedSnapshot();

  const ownerA = await registerFirstOwnerInSnapshot(snapshot, {
    companyId: companyAId,
    nome: 'Dono A',
    email: 'donoa@loja.com',
    password: 'DonoAPass123',
    pin: '2468',
  });
  const ownerB = await registerFirstOwnerInSnapshot(ownerA.snapshot!, {
    companyId: companyBId,
    nome: 'Dono B',
    email: 'donob@loja.com',
    password: 'DonoBPass123',
    pin: '8642',
  });
  let snap = ownerB.snapshot!;

  // Dono A NÃO pertence à Empresa B -> switchCompany bloqueado
  const blockedSwitch = switchCompanyInSnapshot(snap, ownerA.account!.id, companyBId);
  assert.equal(blockedSwitch.ok, false);
  assert.match(blockedSwitch.error || '', /não pertence à empresa/i);
  assert.equal(blockedSwitch.snapshot.activeCompanyId, companyBId);

  // Dono B vincula Dono A na Empresa B apenas como OPERADOR_CAIXA sem caixa
  const linkAInB = await createCompanyMemberInSnapshot(snap, companyBId, ownerB.account!.id, {
    nome: 'Dono A como Operador',
    email: 'donoa@loja.com',
    pin: '2468',
    papel: 'OPERADOR_CAIXA',
    permissions: {
      abrirFecharCaixa: false,
      operarPdv: true,
      gerenciarProdutosEstoque: false,
    },
  });
  assert.equal(linkAInB.ok, true);
  snap = linkAInB.snapshot;

  // Na Empresa A, Dono A é ADMIN; na Empresa B, Dono A é OPERADOR_CAIXA restrito
  const swToA = switchCompanyInSnapshot(snap, ownerA.account!.id, companyAId);
  assert.equal(swToA.ok, true);
  assert.equal(swToA.membership?.papel, 'ADMIN');
  assert.equal(
    authorizeCompanyAction(swToA.snapshot, companyAId, ownerA.account!.id, 'gerenciarUsuariosPermissoes', 'teste')
      .ok,
    true
  );

  const swToB = switchCompanyInSnapshot(swToA.snapshot, ownerA.account!.id, companyBId);
  assert.equal(swToB.ok, true);
  assert.equal(swToB.membership?.papel, 'OPERADOR_CAIXA');
  assert.equal(
    swToB.snapshot.identityAuditLogs?.[0]?.action,
    'COMPANY_SWITCHED'
  );
  assert.equal(
    authorizeCompanyAction(swToB.snapshot, companyBId, ownerA.account!.id, 'abrirFecharCaixa', 'teste').ok,
    false
  );
  assert.equal(
    authorizeCompanyAction(swToB.snapshot, companyBId, ownerA.account!.id, 'operarPdv', 'teste').ok,
    true
  );
});

test('7 e 8. logout limpa sessão operacional e tentativas inválidas disparam lockout progressivo após 5 falhas', async () => {
  const { snapshot, companyAId } = createTwoCompanyUnclaimedSnapshot();
  const ownerRes = await registerFirstOwnerInSnapshot(snapshot, {
    companyId: companyAId,
    nome: 'Proprietário Lock',
    email: 'lock@loja.com',
    password: 'LockPassword1',
    pin: '4862',
  });
  let snap = ownerRes.snapshot!;
  const userId = ownerRes.account!.id;

  // Logout registra auditoria LOGOUT e bloqueia chamadas sem actorUserId
  snap = logoutInSnapshot(snap, userId, companyAId, '2026-11-26T10:00:00.000Z');
  assert.equal(snap.identityAuditLogs?.[0]?.action, 'LOGOUT');
  const unauthAction = authorizeCompanyAction(snap, companyAId, null, 'operarPdv', 'Vender');
  assert.equal(unauthAction.ok, false);

  // 5 falhas de PIN em t0 disparam lockout
  const baseMs = Date.parse('2026-11-26T10:05:00.000Z');
  for (let i = 1; i <= 5; i += 1) {
    const attempt = await authenticateWithPinInSnapshot(snap, companyAId, userId, '9999', {
      now: new Date(baseMs + i * 1000).toISOString(),
      nowMs: baseMs + i * 1000,
    });
    assert.equal(attempt.ok, false);
    snap = attempt.snapshot;
  }

  const accAfter5 = snap.userAccounts?.find((u) => u.id === userId)!;
  assert.equal(accAfter5.failedAttempts, 5);
  assert.ok(accAfter5.lockedUntil);

  // Mesmo com PIN correto durante o lockout (10s depois), continua bloqueado
  const blockedCorrect = await authenticateWithPinInSnapshot(snap, companyAId, userId, '4862', {
    now: new Date(baseMs + 10_000).toISOString(),
    nowMs: baseMs + 10_000,
  });
  assert.equal(blockedCorrect.ok, false);
  assert.match(blockedCorrect.error || '', /bloqueado/i);

  // Após expirar 60s de lockout, login com senha ou PIN funciona e zera failedAttempts
  const afterLock = await authenticateWithPasswordInSnapshot(
    blockedCorrect.snapshot,
    'lock@loja.com',
    'LockPassword1',
    {
      companyId: companyAId,
      now: new Date(baseMs + 75_000).toISOString(),
      nowMs: baseMs + 75_000,
    }
  );
  assert.equal(afterLock.ok, true);
  assert.equal(afterLock.account?.failedAttempts, 0);
  assert.equal(afterLock.account?.lockedUntil, undefined);
});

test('9. Chave de Recuperação redefine senha/PIN, é invalidada após 1 uso e rotação invalida chave anterior', async () => {
  const { snapshot, companyAId } = createTwoCompanyUnclaimedSnapshot();
  const ownerRes = await registerFirstOwnerInSnapshot(snapshot, {
    companyId: companyAId,
    nome: 'Owner Recovery',
    email: 'rec@loja.com',
    password: 'OldPassword1',
    pin: '3579',
  });
  const key1 = ownerRes.recoveryKey!;
  let snap = ownerRes.snapshot!;

  // Uso único válido da Chave de Recuperação
  const rec1 = await recoverAccessWithRecoveryKeyInSnapshot(snap, {
    email: 'rec@loja.com',
    recoveryKey: key1,
    newPassword: 'NewPassword1',
    newPin: '9514',
  });
  assert.equal(rec1.ok, true);
  snap = rec1.snapshot;

  // Senha antiga falha, senha nova funciona
  const oldLogin = await authenticateWithPasswordInSnapshot(snap, 'rec@loja.com', 'OldPassword1');
  assert.equal(oldLogin.ok, false);
  const newLogin = await authenticateWithPasswordInSnapshot(
    oldLogin.snapshot,
    'rec@loja.com',
    'NewPassword1'
  );
  assert.equal(newLogin.ok, true);
  snap = newLogin.snapshot;

  // Reutilizar key1 deve falhar
  const reuse = await recoverAccessWithRecoveryKeyInSnapshot(snap, {
    email: 'rec@loja.com',
    recoveryKey: key1,
    newPassword: 'AnotherPass1',
    newPin: '8523',
  });
  assert.equal(reuse.ok, false);
  assert.match(reuse.error || '', /utilizada|invalidada/i);

  // Rotacionar chave gera key2 e key2 funciona
  const rotated = await rotateRecoveryKeyInSnapshot(
    reuse.snapshot,
    companyAId,
    ownerRes.account!.id,
    'NewPassword1'
  );
  assert.equal(rotated.ok, true);
  assert.ok(rotated.recoveryKey);
  assert.notEqual(rotated.recoveryKey, key1);

  const rec2 = await recoverAccessWithRecoveryKeyInSnapshot(rotated.snapshot, {
    email: 'rec@loja.com',
    recoveryKey: rotated.recoveryKey!,
    newPassword: 'FinalPassword1',
    newPin: '6428',
  });
  assert.equal(rec2.ok, true);
});

test('10. migração legada preserva 100% dos dados operacionais e bloqueia reivindicação automática sem conceder ADMIN', async () => {
  const { storage, store } = createMemoryStorage();

  // Simula banco legado v1 pré-identidade (sem identityVersion e com dados operacionais reais)
  const seed = createDemoSeedData();
  const legacySale: Sale = {
    id: 'sale_legada_01',
    numero: 1099,
    companyId: PILOT_COMPANY_ID,
    itens: [
      {
        productId: seed.products[0].id,
        productName: seed.products[0].nome,
        codigoBarras: seed.products[0].codigoAvt,
        unidade: seed.products[0].unidade,
        quantidade: 2,
        precoUnitario: seed.products[0].precoVenda,
        precoCustoUnitario: seed.products[0].precoCusto,
        subtotal: seed.products[0].precoVenda * 2,
      },
    ],
    subtotal: seed.products[0].precoVenda * 2,
    desconto: 0,
    total: seed.products[0].precoVenda * 2,
    formaPagamento: 'PIX',
    status: 'CONCLUIDA',
    createdAt: '2026-11-20T14:00:00.000Z',
  };

  const legacyV1: AppDatabaseSnapshot = {
    ...seed,
    sales: [legacySale, ...seed.sales],
    identityVersion: undefined,
    userAccounts: undefined,
    companyMemberships: undefined,
    companyOwnershipByCompany: undefined,
  };
  store.set('avanty_gestao_db_v1', JSON.stringify(legacyV1));

  const loaded = loadSnapshotFromStorage(storage);
  assert.equal(loaded.snapshot.companies.length >= 1, true);
  assert.equal(loaded.snapshot.sales.some((s) => s.id === 'sale_legada_01'), true);
  assert.equal(loaded.snapshot.products.length, seed.products.length);

  // Empresa pré-existente fica em LEGACY_PENDING_VALIDATION, jamais vira ADMIN automático
  assert.equal(
    loaded.snapshot.companyOwnershipByCompany?.[PILOT_COMPANY_ID]?.status,
    'LEGACY_PENDING_VALIDATION'
  );
  const claimAttempt = await registerFirstOwnerInSnapshot(loaded.snapshot, {
    companyId: PILOT_COMPANY_ID,
    nome: 'Suposto Dono',
    email: 'suposto@loja.com',
    password: 'Password123',
    pin: '2589',
  });
  assert.equal(claimAttempt.ok, false);
  assert.match(claimAttempt.error || '', /validação formal/i);

  // Vínculo órfão/corrompido ativa AMBIGUOUS_IDENTITY_LOCKED mantendo produtos e vendas intactos
  const corruptedSnapshot: AppDatabaseSnapshot = {
    ...loaded.snapshot,
    companyOwnershipByCompany: {
      [PILOT_COMPANY_ID]: { companyId: PILOT_COMPANY_ID, status: 'OWNER_REGISTERED' },
    },
    companyMemberships: [
      {
        id: 'mbr_orfao',
        companyId: PILOT_COMPANY_ID,
        userId: 'usr_inexistente',
        papel: 'ADMIN',
        isOriginalOwner: true,
        permissions: sanitizePermissionsForRole('ADMIN'),
        ativo: true,
        createdAt: '2026-11-26T00:00:00.000Z',
        updatedAt: '2026-11-26T00:00:00.000Z',
      },
    ],
  };
  const gov = validateCompanyIdentityIntegrity(corruptedSnapshot, PILOT_COMPANY_ID);
  assert.equal(gov.status, 'AMBIGUOUS_IDENTITY_LOCKED');
  assert.equal(corruptedSnapshot.sales.some((s) => s.id === 'sale_legada_01'), true);
});

test('11. permissões do caixa e vinculação estrita do operador autenticado ao abrir/movimentar/fechar caixa', async () => {
  const { snapshot, companyAId } = createTwoCompanyUnclaimedSnapshot();
  const owner = await registerFirstOwnerInSnapshot(snapshot, {
    companyId: companyAId,
    nome: 'Owner Caixa',
    email: 'ownercaixa@loja.com',
    password: 'OwnerPass123',
    pin: '2469',
  });
  let snap = owner.snapshot!;

  const mgr = await createCompanyMemberInSnapshot(snap, companyAId, owner.account!.id, {
    nome: 'Gerente Caixa',
    email: 'mgrcaixa@loja.com',
    password: 'MgrPass123',
    pin: '3571',
    papel: 'GERENTE',
  });
  snap = mgr.snapshot;

  const empAuth = await createCompanyMemberInSnapshot(snap, companyAId, owner.account!.id, {
    nome: 'Operador Autorizado',
    email: 'empauth@loja.com',
    password: 'EmpPass123',
    pin: '4682',
    papel: 'OPERADOR_CAIXA',
    permissions: { abrirFecharCaixa: true, operarPdv: true },
  });
  snap = empAuth.snapshot;

  const empUnauth = await createCompanyMemberInSnapshot(snap, companyAId, owner.account!.id, {
    nome: 'Operador Sem Caixa',
    email: 'empunauth@loja.com',
    password: 'EmpPass123',
    pin: '5793',
    papel: 'OPERADOR_CAIXA',
    permissions: { abrirFecharCaixa: false, operarPdv: true },
  });
  snap = empUnauth.snapshot;

  // Funcionário não autorizado não abre caixa
  const unauthOpen = openCashSessionInSnapshot(
    snap,
    companyAId,
    { operador: 'Owner Caixa', valorInicial: 100 },
    { actorUserId: empUnauth.account!.id }
  );
  assert.equal(unauthOpen.ok, false);

  // Funcionário autorizado abre caixa e tenta falsificar operador no input -> sistema impõe nome e ID do actor real
  const authOpen = openCashSessionInSnapshot(
    snap,
    companyAId,
    { operador: 'Nome Falsificado', valorInicial: 150 },
    { actorUserId: empAuth.account!.id, now: '2026-11-26T08:00:00.000Z' }
  );
  assert.equal(authOpen.ok, true);
  assert.equal(authOpen.session?.operadorAbertura, 'Operador Autorizado');
  assert.equal(authOpen.session?.operadorAberturaUserId, empAuth.account!.id);
  snap = authOpen.snapshot!;

  // Suprimento vincula responsável ao usuário autenticado
  const movRes = registerCashMovementInSnapshot(
    snap,
    companyAId,
    { tipo: 'SUPRIMENTO', valor: 50, justificativa: 'Troco inicial', responsavel: 'Falso' },
    { actorUserId: mgr.account!.id, now: '2026-11-26T09:00:00.000Z' }
  );
  assert.equal(movRes.ok, true);
  assert.equal(movRes.movement?.responsavel, 'Gerente Caixa');
  assert.equal(movRes.movement?.responsavelUserId, mgr.account!.id);
  snap = movRes.snapshot!;

  // Funcionário não autorizado não fecha caixa
  const unauthClose = closeCashSessionInSnapshot(
    snap,
    companyAId,
    { operador: 'Outro', valorContadoDinheiro: 200 },
    { actorUserId: empUnauth.account!.id }
  );
  assert.equal(unauthClose.ok, false);

  // Gerente fecha caixa e operadorFechamento fica vinculado a ele
  const mgrClose = closeCashSessionInSnapshot(
    snap,
    companyAId,
    { operador: 'Falso', valorContadoDinheiro: 200 },
    { actorUserId: mgr.account!.id, now: '2026-11-26T18:00:00.000Z' }
  );
  assert.equal(mgrClose.ok, true);
  assert.equal(mgrClose.session?.operadorFechamento, 'Gerente Caixa');
  assert.equal(mgrClose.session?.operadorFechamentoUserId, mgr.account!.id);
});

test('12. persistência particionada separa registro de autenticação e executa rollback completo em falha de gravação', async () => {
  const { storage, store, setFailOnCall, resetFail } = createMemoryStorage();
  const { snapshot, companyAId } = createTwoCompanyUnclaimedSnapshot();
  const owner = await registerFirstOwnerInSnapshot(snapshot, {
    companyId: companyAId,
    nome: 'Owner Persist',
    email: 'persist@loja.com',
    password: 'PersistPass1',
    pin: '3692',
  });

  const saved = persistSnapshotToStorage(storage, owner.snapshot!);
  assert.equal(saved.ok, true);
  assert.ok(store.has('avanty_gestao_auth_v2'));
  assert.ok(store.has('avanty_gestao_meta_v2'));
  assert.ok(store.has(`avanty_gestao_company_v2_${companyAId}`));

  const beforeFailure = new Map(store);
  setFailOnCall(3, 'QuotaExceededError');

  const mutated = {
    ...owner.snapshot!,
    companies: owner.snapshot!.companies.map((c) =>
      c.id === companyAId ? { ...c, nomeFantasia: 'Alterado Que Falha' } : c
    ),
  };
  const failedSave = persistSnapshotToStorage(storage, mutated);
  resetFail();

  assert.equal(failedSave.ok, false);
  assert.deepEqual(Array.from(store.entries()), Array.from(beforeFailure.entries()));
});

test('13 e 14. funções de domínio sem UI bloqueiam ator nulo ou não autorizado em venda, estorno, estoque e exclusão de empresa', async () => {
  const { snapshot, companyAId, productAId } = createTwoCompanyUnclaimedSnapshot();
  const owner = await registerFirstOwnerInSnapshot(snapshot, {
    companyId: companyAId,
    nome: 'Owner Domínio',
    email: 'dominio@loja.com',
    password: 'DomPassword1',
    pin: '7412',
  });
  let snap = owner.snapshot!;

  const limited = await createCompanyMemberInSnapshot(snap, companyAId, owner.account!.id, {
    nome: 'Sem Permissões',
    email: 'limited@loja.com',
    password: 'LimPassword1',
    pin: '8524',
    papel: 'OPERADOR_CAIXA',
    permissions: {
      abrirFecharCaixa: false,
      operarPdv: false,
      cancelarVenda: false,
      gerenciarProdutosEstoque: false,
    },
  });
  snap = limited.snapshot;
  const limitedId = limited.account!.id;
  const ownerId = owner.account!.id;

  const prod = snap.products.find((p) => p.id === productAId)!;

  // Abre caixa como owner para permitir venda legítima depois
  const openRes = openCashSessionInSnapshot(
    snap,
    companyAId,
    { operador: 'Owner Domínio', valorInicial: 50 },
    { actorUserId: ownerId }
  );
  snap = openRes.snapshot!;

  // Chamada direta sem ator (null) ou com ator sem permissão é rejeitada
  const saleNullActor = createSaleInSnapshot(
    snap,
    companyAId,
    {
      itens: [
        {
          productId: prod.id,
          productName: prod.nome,
          codigoBarras: prod.codigoAvt,
          unidade: prod.unidade,
          quantidade: 1,
          precoUnitario: prod.precoVenda,
          precoCustoUnitario: prod.precoCusto,
          subtotal: prod.precoVenda,
        },
      ],
      desconto: 0,
      formaPagamento: 'PIX',
    },
    { actorUserId: null }
  );
  assert.equal(saleNullActor.ok, false);

  const saleDenied = createSaleInSnapshot(
    snap,
    companyAId,
    {
      itens: [
        {
          productId: prod.id,
          productName: prod.nome,
          codigoBarras: prod.codigoAvt,
          unidade: prod.unidade,
          quantidade: 1,
          precoUnitario: prod.precoVenda,
          precoCustoUnitario: prod.precoCusto,
          subtotal: prod.precoVenda,
        },
      ],
      desconto: 0,
      formaPagamento: 'PIX',
    },
    { actorUserId: limitedId }
  );
  assert.equal(saleDenied.ok, false);

  // Owner realiza venda e registra userId na venda
  const saleOk = createSaleInSnapshot(
    snap,
    companyAId,
    {
      itens: [
        {
          productId: prod.id,
          productName: prod.nome,
          codigoBarras: prod.codigoAvt,
          unidade: prod.unidade,
          quantidade: 1,
          precoUnitario: prod.precoVenda,
          precoCustoUnitario: prod.precoCusto,
          subtotal: prod.precoVenda,
        },
      ],
      desconto: 0,
      formaPagamento: 'PIX',
    },
    { actorUserId: ownerId }
  );
  assert.equal(saleOk.ok, true);
  assert.equal(saleOk.sale?.userId, ownerId);
  snap = saleOk.snapshot!;

  // Usuário sem permissão não estorna venda, não movimenta estoque e não exclui empresa
  assert.equal(
    cancelSaleInSnapshot(snap, companyAId, saleOk.sale!.id, undefined, limitedId).ok,
    false
  );
  assert.equal(
    registerStockMovementInSnapshot(
      snap,
      companyAId,
      { productId: prod.id, tipo: 'ENTRADA', quantidade: 5, motivo: 'Teste' },
      undefined,
      limitedId
    ).ok,
    false
  );
  assert.equal(
    deleteCompanyInSnapshot(snap, companyAId, { actorUserId: limitedId }).ok,
    false
  );
  assert.equal(
    deleteCompanyInSnapshot(snap, companyAId, { actorUserId: null }).ok,
    false
  );
});

test('15. transferência segura de propriedade exige senha do proprietário atual e reclassifica antigo proprietário', async () => {
  const { snapshot, companyAId } = createTwoCompanyUnclaimedSnapshot();
  const owner = await registerFirstOwnerInSnapshot(snapshot, {
    companyId: companyAId,
    nome: 'Owner Original',
    email: 'original@loja.com',
    password: 'OriginalPass1',
    pin: '3698',
  });
  let snap = owner.snapshot!;

  const gerente = await createCompanyMemberInSnapshot(snap, companyAId, owner.account!.id, {
    nome: 'Sucessor Gerente',
    email: 'sucessor@loja.com',
    password: 'SucessorPass1',
    pin: '7419',
    papel: 'GERENTE',
  });
  snap = gerente.snapshot;

  // Senha errada bloqueia transferência
  const wrongPass = await transferCompanyOwnershipInSnapshot(snap, companyAId, owner.account!.id, {
    currentOwnerPassword: 'SenhaErrada1',
    targetUserId: gerente.account!.id,
    previousOwnerNewRole: 'GERENTE',
  });
  assert.equal(wrongPass.ok, false);

  // Senha correta transfere propriedade e rebaixa dono anterior
  const okTransfer = await transferCompanyOwnershipInSnapshot(
    wrongPass.snapshot,
    companyAId,
    owner.account!.id,
    {
      currentOwnerPassword: 'OriginalPass1',
      targetUserId: gerente.account!.id,
      previousOwnerNewRole: 'GERENTE',
    }
  );
  assert.equal(okTransfer.ok, true);

  const newOwnerMember = okTransfer.snapshot.companyMemberships?.find(
    (m) => m.companyId === companyAId && m.userId === gerente.account!.id
  );
  const oldOwnerMember = okTransfer.snapshot.companyMemberships?.find(
    (m) => m.companyId === companyAId && m.userId === owner.account!.id
  );

  assert.equal(newOwnerMember?.papel, 'ADMIN');
  assert.equal(newOwnerMember?.isOriginalOwner, true);
  assert.equal(oldOwnerMember?.papel, 'GERENTE');
  assert.equal(oldOwnerMember?.isOriginalOwner, false);
  assert.equal(
    okTransfer.snapshot.companyOwnershipByCompany?.[companyAId]?.ownerUserId,
    gerente.account!.id
  );
  assert.equal(
    okTransfer.snapshot.identityAuditLogs?.[0]?.action,
    'OWNERSHIP_TRANSFERRED'
  );
});
