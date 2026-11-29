/// <reference types="node" />
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createCleanCommercialSeedData,
  createDemoSeedData,
  PILOT_COMPANY_ID,
} from '../src/data/seedData';
import {
  cleanupOperationalTestDataInSnapshot,
  CURRENT_COMMERCIAL_CLEANUP_VERSION,
  executeSelectiveTestDataCleanupInStorage,
  loadSnapshotFromStorage,
  persistSnapshotToStorage,
  PRE_CLEANUP_BACKUP_STORAGE_KEY,
  PreCleanupBackupRecord,
  StorageLike,
} from '../src/services/repository';
import { syncService } from '../src/services/syncService';
import { AppDatabaseSnapshot, FinancialTransaction, Product } from '../src/types/domain';
import { createSaleInSnapshot, registerStockMovementInSnapshot } from '../src/utils/gestaoOperations';
import { createCompanyMemberInSnapshot, registerFirstOwnerInSnapshot } from '../src/utils/identityStore';

function createInstrumentedStorage(initialEntries?: Iterable<[string, string]>) {
  const store = new Map<string, string>(initialEntries);
  const operations: Array<{ op: 'set' | 'remove'; key: string }> = [];
  let failSetPredicate: ((key: string, setCallIndex: number) => Error | null) | null = null;
  let setCallIndex = 0;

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
      setCallIndex += 1;
      if (failSetPredicate) {
        const err = failSetPredicate(key, setCallIndex);
        if (err) throw err;
      }
      operations.push({ op: 'set', key });
      store.set(key, value);
    },
    removeItem(key: string) {
      operations.push({ op: 'remove', key });
      store.delete(key);
    },
  };

  return {
    store,
    storage,
    operations,
    setFailure(fn: ((key: string, setCallIndex: number) => Error | null) | null) {
      setCallIndex = 0;
      failSetPredicate = fn;
    },
  };
}

test('limpeza seletiva cria backup antes de excluir, zera produtos/vendas/estoque e preserva usuários, permissões, empresa e branding', async () => {
  const { storage, store, operations } = createInstrumentedStorage();

  // 1. Monta cenário real pré-limpeza: empresa personalizada com logotipo/tema, usuários, PINs,
  // permissões, categorias customizadas, despesas manuais e dados fictícios + testes de produtos, vendas e estoque.
  let snap: AppDatabaseSnapshot = {
    ...createDemoSeedData(),
    cashControlEnabledByCompany: {
      [PILOT_COMPANY_ID]: false,
    },
    syncQueue: [],
  };

  // Personaliza branding e logo da empresa piloto
  snap = {
    ...snap,
    companies: snap.companies.map((c) =>
      c.id === PILOT_COMPANY_ID
        ? {
            ...c,
            nomeFantasia: 'Cantinho da Tia Fê Comercial',
            telefone: '(11) 98888-7777',
            branding: {
              nomeComercial: 'Cantinho da Tia Fê Gourmet',
              logoUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
              presetId: 'custom',
              colors: {
                primary: '#6B21A8',
                soft: '#F3E8FF',
                accent: '#D97706',
                background: '#FFFDF7',
                text: '#1E1B4B',
              },
              updatedAt: '2026-11-28T10:00:00.000Z',
            },
          }
        : c
    ),
    categories: [
      ...(snap.categories || []),
      {
        id: 'cat_custom_doces',
        companyId: PILOT_COMPANY_ID,
        nome: 'Doces Artesanais',
        ativa: true,
        createdAt: '2026-11-28T09:00:00.000Z',
      },
    ],
  };

  // Registra proprietário + funcionário com senha, PIN, recovery key e permissões específicas
  const ownerReg = await registerFirstOwnerInSnapshot(snap, {
    companyId: PILOT_COMPANY_ID,
    nome: 'Fernanda Proprietária',
    email: 'fernanda@cantinho.com.br',
    password: 'OwnerStrongPassword#2026',
    pin: '4829',
  });
  assert.equal(ownerReg.ok, true);
  snap = ownerReg.snapshot!;
  const ownerId = ownerReg.account!.id;

  const memberReg = await createCompanyMemberInSnapshot(snap, PILOT_COMPANY_ID, ownerId, {
    nome: 'Lucas Operador',
    email: 'lucas@cantinho.com.br',
    papel: 'OPERADOR_CAIXA',
    password: 'LucasPassword#2026',
    pin: '7391',
    permissions: {
      abrirFecharCaixa: true,
      operarPdv: true,
      verRelatorios: true,
    },
  });
  assert.equal(memberReg.ok, true);
  snap = memberReg.snapshot;

  // Adiciona sessão/movimentação de caixa de teste + produto de teste + movimentações de ENTRADA, SAÍDA, AJUSTE + venda de teste
  snap = {
    ...snap,
    cashSessions: [
      {
        id: 'cash_sess_teste_01',
        codigo: 'CX-0001',
        companyId: PILOT_COMPANY_ID,
        operadorAbertura: 'Fernanda Proprietária',
        operadorAberturaUserId: ownerId,
        dataHoraAbertura: '2026-11-28T08:00:00.000Z',
        valorInicial: 100,
        status: 'FECHADA',
        operadorFechamento: 'Fernanda Proprietária',
        operadorFechamentoUserId: ownerId,
        dataHoraFechamento: '2026-11-28T10:30:00.000Z',
        valorContadoDinheiro: 100,
      },
    ],
    cashMovements: [
      {
        id: 'cash_mov_teste_01',
        companyId: PILOT_COMPANY_ID,
        sessionId: 'cash_sess_teste_01',
        tipo: 'SUPRIMENTO',
        valor: 50,
        justificativa: 'Suprimento de teste',
        responsavel: 'Fernanda Proprietária',
        responsavelUserId: ownerId,
        createdAt: '2026-11-28T08:15:00.000Z',
      },
    ],
  };

  const testProd: Product = {
    id: 'prod_teste_manual_01',
    companyId: PILOT_COMPANY_ID,
    nome: 'Produto Teste Temporário',
    codigoAvt: 'AVT-0099',
    codigoBarras: '7899999999991',
    tipoIdentificacao: 'EAN',
    categoria: 'Doces Artesanais',
    unidade: 'un',
    precoCusto: 5,
    precoVenda: 12,
    estoqueAtual: 10,
    estoqueMinimo: 2,
    fornecedor: 'Fornecedor Teste',
    ativo: true,
    updatedAt: '2026-11-28T11:00:00.000Z',
  };
  snap = {
    ...snap,
    products: [testProd, ...snap.products],
  };

  snap = registerStockMovementInSnapshot(
    snap,
    PILOT_COMPANY_ID,
    { productId: testProd.id, tipo: 'ENTRADA', quantidade: 5, motivo: 'Entrada de teste' },
    '2026-11-28T11:05:00.000Z',
    ownerId
  ).snapshot!;

  snap = registerStockMovementInSnapshot(
    snap,
    PILOT_COMPANY_ID,
    { productId: testProd.id, tipo: 'AJUSTE', quantidade: 14, motivo: 'Ajuste de teste' },
    '2026-11-28T11:06:00.000Z',
    ownerId
  ).snapshot!;

  snap = createSaleInSnapshot(
    snap,
    PILOT_COMPANY_ID,
    {
      itens: [
        {
          productId: testProd.id,
          productName: testProd.nome,
          codigoBarras: testProd.codigoBarras,
          unidade: 'un',
          quantidade: 2,
          precoUnitario: 12,
          precoCustoUnitario: 5,
          subtotal: 24,
        },
      ],
      desconto: 0,
      formaPagamento: 'PIX',
    },
    { now: '2026-11-28T11:10:00.000Z', todayISO: '2026-11-28', actorUserId: ownerId }
  ).snapshot!;

  // Despesa manual real (não vinculada a vendas PDV e não pertencente aos dados de demonstração) + item de sync da empresa devem ser preservados
  const manualExpense: FinancialTransaction = {
    id: 'fin_manual_aluguel_01',
    companyId: PILOT_COMPANY_ID,
    tipo: 'DESPESA',
    categoria: 'Aluguel',
    descricao: 'Aluguel Comercial Novembro',
    valor: 1500,
    dataVencimento: '2026-11-30',
    status: 'PENDENTE',
    createdAt: '2026-11-28T11:15:00.000Z',
  };
  const companyQueueItem = syncService.createQueueItem(
    PILOT_COMPANY_ID,
    'company',
    'UPSERT',
    PILOT_COMPANY_ID,
    'Atualização cadastral empresa'
  );
  snap = {
    ...snap,
    transactions: [manualExpense, ...snap.transactions],
    syncQueue: [companyQueueItem, ...(snap.syncQueue || [])],
  };

  // Persiste simulando o estado salvo ANTES desta atualização (sem commercialCleanupVersion)
  assert.equal(
    persistSnapshotToStorage(storage, snap, { commercialCleanupVersion: 0 }).ok,
    true
  );
  const rawMetaBefore = JSON.parse(store.get('avanty_gestao_meta_v2')!);
  delete rawMetaBefore.commercialCleanupVersion;
  store.set('avanty_gestao_meta_v2', JSON.stringify(rawMetaBefore));

  const accountsBefore = snap.userAccounts!;
  const membershipsBefore = snap.companyMemberships!;
  const ownershipBefore = snap.companyOwnershipByCompany!;
  const auditLogsBefore = snap.identityAuditLogs!;
  const pilotCompanyBefore = snap.companies.find((c) => c.id === PILOT_COMPANY_ID)!;

  operations.length = 0;

  // 2. Executa carregamento (simula atualização/abertura do app) -> dispara backup + limpeza seletiva automática
  const loaded = loadSnapshotFromStorage(storage);
  assert.equal(loaded.error, undefined);
  assert.ok(loaded.cleanupStats);
  assert.ok(loaded.cleanupStats.removedProductsCount > 0);
  assert.ok(loaded.cleanupStats.removedSalesCount > 0);
  assert.ok(loaded.cleanupStats.removedStockMovementsCount > 0);
  assert.equal(loaded.cleanupStats.removedCashSessionsCount, 1);
  assert.equal(loaded.cleanupStats.removedCashMovementsCount, 1);

  // Verifica que o backup foi gravado ANTES da reescrita das partições/meta
  const backupSetIndex = operations.findIndex(
    (o) => o.op === 'set' && o.key === PRE_CLEANUP_BACKUP_STORAGE_KEY
  );
  const metaRewriteIndex = operations.findIndex(
    (o) => o.op === 'set' && o.key === 'avanty_gestao_meta_v2'
  );
  assert.ok(backupSetIndex >= 0, 'Backup pré-limpeza deve ser gravado');
  assert.ok(metaRewriteIndex > backupSetIndex, 'Backup deve ocorrer antes de gravar a exclusão');

  const backupParsed = JSON.parse(
    store.get(PRE_CLEANUP_BACKUP_STORAGE_KEY)!
  ) as PreCleanupBackupRecord;
  assert.equal(backupParsed.backupFormat, 'AVANTY_PRE_CLEANUP_BACKUP_V1');
  assert.equal(backupParsed.products.some((p) => p.id === testProd.id), true);
  assert.equal(backupParsed.sales.length, snap.sales.length);
  assert.equal(backupParsed.stockMovements.length, snap.stockMovements.length);
  assert.equal(backupParsed.cashSessions.length, 1);
  assert.equal(backupParsed.cashMovements.length, 1);
  // Backup não duplica segredos de autenticação
  assert.equal(JSON.stringify(backupParsed).includes('passwordDigest'), false);
  assert.equal(JSON.stringify(backupParsed).includes('pinDigest'), false);

  // 3. Verifica que produtos, vendas, estoque, caixa, transações de demonstração e contadores AVT foram zerados
  assert.equal(loaded.snapshot.products.length, 0);
  assert.equal(loaded.snapshot.sales.length, 0);
  assert.equal(loaded.snapshot.stockMovements.length, 0);
  assert.equal((loaded.snapshot.cashSessions || []).length, 0);
  assert.equal((loaded.snapshot.cashMovements || []).length, 0);
  for (const company of loaded.snapshot.companies) {
    assert.equal(loaded.snapshot.avtCounters?.[company.id], 0);
  }
  // Nenhuma transação de Vendas PDV, nenhuma transação demo nem itens de fila operacionais restaram
  assert.equal(
    loaded.snapshot.transactions.some(
      (t) => Boolean(t.saleId) || t.categoria === 'Vendas PDV' || t.id === 'fin_ctf_05' || t.id === 'fin_10'
    ),
    false
  );
  assert.equal(
    (loaded.snapshot.syncQueue || []).some(
      (q) =>
        q.entity === 'product' ||
        q.entity === 'sale' ||
        q.entity === 'stock_movement' ||
        q.entity === 'cash_session' ||
        q.entity === 'cash_movement'
    ),
    false
  );

  // 4. Verifica preservação integral de empresas, logos, cores, categorias, usuários, senhas, PINs, permissões e despesas manuais
  const pilotCompanyAfter = loaded.snapshot.companies.find((c) => c.id === PILOT_COMPANY_ID)!;
  assert.deepEqual(pilotCompanyAfter, pilotCompanyBefore);
  assert.equal(loaded.snapshot.cashControlEnabledByCompany?.[PILOT_COMPANY_ID], false);
  assert.ok(loaded.snapshot.categories?.some((c) => c.id === 'cat_custom_doces'));
  assert.deepEqual(loaded.snapshot.userAccounts, JSON.parse(JSON.stringify(accountsBefore)));
  assert.deepEqual(loaded.snapshot.companyMemberships, JSON.parse(JSON.stringify(membershipsBefore)));
  assert.deepEqual(loaded.snapshot.companyOwnershipByCompany, JSON.parse(JSON.stringify(ownershipBefore)));
  assert.deepEqual(loaded.snapshot.identityAuditLogs, JSON.parse(JSON.stringify(auditLogsBefore)));
  assert.ok(loaded.snapshot.transactions.some((t) => t.id === manualExpense.id));
  assert.ok(
    (loaded.snapshot.syncQueue || []).some((q) => q.id === companyQueueItem.id && q.entity === 'company')
  );

  // 5. Simula recarregar / fechar e abrir o app novamente: dados continuam limpos e marca versão de limpeza
  const metaAfter = JSON.parse(store.get('avanty_gestao_meta_v2')!);
  assert.equal(metaAfter.commercialCleanupVersion, CURRENT_COMMERCIAL_CLEANUP_VERSION);

  const reopened = loadSnapshotFromStorage(storage);
  assert.equal(reopened.error, undefined);
  assert.equal(reopened.cleanupStats, undefined);
  assert.equal(reopened.snapshot.products.length, 0);
  assert.equal(reopened.snapshot.sales.length, 0);
  assert.equal(reopened.snapshot.stockMovements.length, 0);
  assert.equal((reopened.snapshot.cashSessions || []).length, 0);

  // 6. Novos cadastros comerciais reais feitos APÓS a limpeza são preservados após atualizar/reabrir
  const realProduct: Product = {
    id: 'prod_real_comercial_01',
    companyId: PILOT_COMPANY_ID,
    nome: 'Café Especial Real 500g',
    codigoAvt: 'AVT-0001',
    codigoBarras: '7891234567890',
    tipoIdentificacao: 'EAN',
    categoria: 'Mercearia',
    unidade: 'pct',
    precoCusto: 18,
    precoVenda: 29.9,
    estoqueAtual: 20,
    estoqueMinimo: 5,
    fornecedor: 'Torrefação Real',
    ativo: true,
    updatedAt: '2026-11-28T12:00:00.000Z',
  };
  const withRealProd: AppDatabaseSnapshot = {
    ...reopened.snapshot,
    products: [realProduct],
    avtCounters: { ...(reopened.snapshot.avtCounters || {}), [PILOT_COMPANY_ID]: 1 },
  };
  assert.equal(persistSnapshotToStorage(storage, withRealProd).ok, true);

  const afterReloadWithRealData = loadSnapshotFromStorage(storage);
  assert.equal(afterReloadWithRealData.snapshot.products.length, 1);
  assert.equal(afterReloadWithRealData.snapshot.products[0].id, realProduct.id);
  assert.equal(afterReloadWithRealData.snapshot.avtCounters?.[PILOT_COMPANY_ID], 1);
});

test('primeira inicialização em armazenamento vazio abre em modo comercial limpo sem produtos, vendas ou movimentações fictícias', () => {
  const { storage, store } = createInstrumentedStorage();
  const loaded = loadSnapshotFromStorage(storage);

  assert.equal(loaded.error, undefined);
  assert.ok(loaded.snapshot.companies.length >= 1);
  assert.equal(loaded.snapshot.products.length, 0);
  assert.equal(loaded.snapshot.sales.length, 0);
  assert.equal(loaded.snapshot.stockMovements.length, 0);
  assert.equal((loaded.snapshot.cashSessions || []).length, 0);
  assert.equal((loaded.snapshot.cashMovements || []).length, 0);
  assert.equal(loaded.snapshot.transactions.length, 0);
  for (const c of loaded.snapshot.companies) {
    assert.equal(loaded.snapshot.avtCounters?.[c.id], 0);
  }

  const meta = JSON.parse(store.get('avanty_gestao_meta_v2')!);
  assert.equal(meta.commercialCleanupVersion, CURRENT_COMMERCIAL_CLEANUP_VERSION);

  // Recarregar mantém vazio e limpo
  const reloaded = loadSnapshotFromStorage(storage);
  assert.equal(reloaded.snapshot.products.length, 0);
  assert.equal(reloaded.snapshot.sales.length, 0);
  assert.equal(reloaded.snapshot.stockMovements.length, 0);
  assert.equal(reloaded.snapshot.transactions.length, 0);
});

test('atualização v1 -> v2 remove transações residuais de demonstração com backup prévio sem apagar cadastros reais pós-limpeza', () => {
  const { storage, store } = createInstrumentedStorage();
  const demo = createDemoSeedData();
  const realProduct: Product = {
    id: 'prod_real_pos_v1',
    companyId: PILOT_COMPANY_ID,
    nome: 'Produto Real Pós-Limpeza',
    codigoAvt: 'AVT-0001',
    codigoBarras: '7890001112223',
    tipoIdentificacao: 'EAN',
    categoria: 'Mercearia',
    unidade: 'un',
    precoCusto: 10,
    precoVenda: 19.9,
    estoqueAtual: 15,
    estoqueMinimo: 3,
    fornecedor: 'Fornecedor Real',
    ativo: true,
    updatedAt: '2026-11-29T04:00:00.000Z',
  };
  const realExpense: FinancialTransaction = {
    id: 'fin_real_pos_v1',
    companyId: PILOT_COMPANY_ID,
    tipo: 'DESPESA',
    categoria: 'Aluguel',
    descricao: 'Despesa Real Cadastrada',
    valor: 900,
    dataVencimento: '2026-12-05',
    status: 'PENDENTE',
    createdAt: '2026-11-29T04:05:00.000Z',
  };

  // Simula navegador que ficou na v1: produtos demo removidos, produto real criado, mas transações demo (fin_ctf_05, fin_13...) ainda presentes
  const v1Snapshot: AppDatabaseSnapshot = {
    ...demo,
    products: [realProduct],
    sales: [],
    stockMovements: [],
    transactions: [
      realExpense,
      ...demo.transactions.filter((t) => !t.saleId && t.categoria !== 'Vendas PDV'),
    ],
  };

  assert.equal(
    persistSnapshotToStorage(storage, v1Snapshot, { commercialCleanupVersion: 1 }).ok,
    true
  );

  const upgraded = loadSnapshotFromStorage(storage);
  assert.equal(upgraded.error, undefined);
  assert.equal(store.has(PRE_CLEANUP_BACKUP_STORAGE_KEY), true);
  // Todas as transações de demonstração (fin_ctf_05, fin_10, fin_13...) foram removidas
  assert.equal(
    upgraded.snapshot.transactions.some((t) => t.id === 'fin_ctf_05' || t.id === 'fin_13'),
    false
  );
  // Produto e despesa reais cadastrados após a v1 permanecem intactos
  assert.equal(upgraded.snapshot.products.some((p) => p.id === realProduct.id), true);
  assert.equal(upgraded.snapshot.transactions.some((t) => t.id === realExpense.id), true);
});

test('normalização de branding verde legado do Cantinho migra para rosa-claro (#F4B6C8) e limpeza após migração zera dados de teste com backup', () => {
  const { storage, store } = createInstrumentedStorage();
  const demo = createDemoSeedData();
  const legacyWithGreenTheme: AppDatabaseSnapshot = {
    ...demo,
    companies: demo.companies.map((c) =>
      c.id === PILOT_COMPANY_ID && c.branding
        ? {
            ...c,
            branding: {
              ...c.branding,
              presetId: 'cantinho_tia_fe',
              colors: {
                primary: '#78A982',
                soft: '#DCEEDD',
                accent: '#E8A0B5',
                background: '#F5FAF4',
                text: '#315D3B',
              },
            },
          }
        : c
    ),
  };

  store.set('avanty_gestao_db_v1', JSON.stringify(legacyWithGreenTheme));
  const migrated = loadSnapshotFromStorage(storage);
  assert.equal(migrated.error, undefined);

  const pilot = migrated.snapshot.companies.find((c) => c.id === PILOT_COMPANY_ID)!;
  assert.equal(pilot.branding?.colors.primary, '#F4B6C8');
  assert.equal(pilot.branding?.colors.soft, '#FCE8EF');

  const cleanupRes = executeSelectiveTestDataCleanupInStorage(storage, { force: true });
  assert.equal(cleanupRes.ok, true);
  assert.equal(store.has(PRE_CLEANUP_BACKUP_STORAGE_KEY), true);
  assert.equal(cleanupRes.snapshot?.products.length, 0);
  assert.equal(cleanupRes.snapshot?.sales.length, 0);
  assert.equal(cleanupRes.snapshot?.transactions.length, 0);
});

test('falha ao gravar backup pré-limpeza aborta exclusão sem apagar nenhum registro existente', () => {
  const { storage, store, setFailure } = createInstrumentedStorage();
  const demo = createDemoSeedData();

  assert.equal(
    persistSnapshotToStorage(storage, demo, { commercialCleanupVersion: 0 }).ok,
    true
  );
  const rawMeta = JSON.parse(store.get('avanty_gestao_meta_v2')!);
  delete rawMeta.commercialCleanupVersion;
  store.set('avanty_gestao_meta_v2', JSON.stringify(rawMeta));

  const snapshotBeforeEntries = Array.from(store.entries());

  // Simula QuotaExceededError especificamente na gravação do backup
  setFailure((key) => {
    if (key === PRE_CLEANUP_BACKUP_STORAGE_KEY) {
      const err = new Error('Quota exceeded during backup');
      err.name = 'QuotaExceededError';
      return err;
    }
    return null;
  });

  const failedLoad = loadSnapshotFromStorage(storage);
  assert.ok(failedLoad.error);
  assert.match(failedLoad.error || '', /esgotado|localStorage/i);
  // Nenhuma partição foi modificada nem dados foram apagados
  assert.deepEqual(Array.from(store.entries()), snapshotBeforeEntries);
  assert.equal(failedLoad.snapshot.products.length, demo.products.length);
  assert.equal(failedLoad.snapshot.sales.length, demo.sales.length);
});

test('executeSelectiveTestDataCleanupInStorage é idempotente após limpeza e suporta limpeza explícita de dados residuais', () => {
  const { storage, store } = createInstrumentedStorage();
  const cleanSeed = createCleanCommercialSeedData();
  assert.equal(cleanSeed.products.length, 0);
  assert.equal(cleanSeed.sales.length, 0);
  assert.equal(cleanSeed.stockMovements.length, 0);
  assert.equal((cleanSeed.cashSessions || []).length, 0);
  assert.equal(cleanSeed.transactions.length, 0);

  const demo = createDemoSeedData();
  assert.equal(persistSnapshotToStorage(storage, demo).ok, true);

  // Simula execução explícita forçada (force: true) para zerar massa residual com backup prévio
  const res = executeSelectiveTestDataCleanupInStorage(storage, { force: true });
  assert.equal(res.ok, true);
  assert.equal(res.alreadyCleaned, false);
  assert.ok(res.stats);
  assert.equal(res.stats.removedProductsCount, demo.products.length);
  assert.equal(res.stats.removedSalesCount, demo.sales.length);
  assert.equal(res.stats.removedStockMovementsCount, demo.stockMovements.length);
  assert.equal(res.snapshot?.transactions.length, 0);
  assert.equal(store.has(PRE_CLEANUP_BACKUP_STORAGE_KEY), true);

  // Segunda chamada sem force retorna alreadyCleaned = true sem perder nada
  const secondRes = executeSelectiveTestDataCleanupInStorage(storage);
  assert.equal(secondRes.ok, true);
  assert.equal(secondRes.alreadyCleaned, true);

  // Valida também função pura cleanupOperationalTestDataInSnapshot
  const pureRes = cleanupOperationalTestDataInSnapshot(demo);
  assert.equal(pureRes.snapshot.products.length, 0);
  assert.equal(pureRes.snapshot.sales.length, 0);
  assert.equal(pureRes.snapshot.stockMovements.length, 0);
  assert.equal(pureRes.snapshot.transactions.length, 0);
  assert.equal(pureRes.snapshot.companies.length, demo.companies.length);
});
