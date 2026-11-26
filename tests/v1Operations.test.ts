/// <reference types="node" />
import assert from 'node:assert/strict';
import test from 'node:test';
import { createDemoSeedData, PILOT_COMPANY_ID } from '../src/data/seedData';
import {
  loadSnapshotFromStorage,
  persistSnapshotToStorage,
  resetDemoSnapshotInStorage,
  StorageLike,
} from '../src/services/repository';
import { AppDatabaseSnapshot, Product, ProductUnit } from '../src/types/domain';
import { computePeriodFinancialReport } from '../src/utils/financeMetrics';
import { formatQuantity, parseDecimalInput, roundMoney, roundQuantity } from '../src/utils/formatters';
import {
  cancelSaleInSnapshot,
  createSaleInSnapshot,
  deleteCompanyInSnapshot,
  reactivateProductInSnapshot,
  registerStockMovementInSnapshot,
  softDeleteProductInSnapshot,
} from '../src/utils/gestaoOperations';

function createBaseSnapshot(): AppDatabaseSnapshot {
  const seed = createDemoSeedData();
  return {
    ...seed,
    cashControlEnabledByCompany: {
      [PILOT_COMPANY_ID]: false,
    },
    categories: seed.categories || [],
    syncQueue: seed.syncQueue || [],
  };
}

test('suporta unidades un, kg, g, L e ml e calcula corretamente vendas com quantidades decimais no PDV', () => {
  const snapshot = createBaseSnapshot();
  const companyId = PILOT_COMPANY_ID;
  const units: ProductUnit[] = ['un', 'kg', 'g', 'L', 'ml'];

  const kgProduct: Product = {
    id: 'prod_queijo_kg',
    companyId,
    nome: 'Queijo Minas Frescal',
    codigoAvt: 'AVT-0901',
    codigoBarras: '',
    tipoIdentificacao: 'AVT',
    categoria: 'Laticínios',
    unidade: 'kg',
    precoCusto: 28.0,
    precoVenda: 46.0,
    estoqueAtual: 5.0,
    estoqueMinimo: 1.0,
    fornecedor: 'Laticínio Serra',
    ativo: true,
    updatedAt: '2026-11-25T08:00:00',
  };

  const literProduct: Product = {
    id: 'prod_suco_l',
    companyId,
    nome: 'Suco Integral Uva',
    codigoAvt: 'AVT-0902',
    codigoBarras: '7890000009021',
    tipoIdentificacao: 'EAN',
    categoria: 'Bebidas',
    unidade: 'L',
    precoCusto: 8.5,
    precoVenda: 14.0,
    estoqueAtual: 10.0,
    estoqueMinimo: 2.0,
    fornecedor: 'Vinícola Sul',
    ativo: true,
    updatedAt: '2026-11-25T08:00:00',
  };

  for (const unit of units) {
    assert.ok(['un', 'kg', 'g', 'L', 'ml', 'pct', 'cx'].includes(unit));
  }

  const baseWithProducts: AppDatabaseSnapshot = {
    ...snapshot,
    products: [kgProduct, literProduct, ...snapshot.products],
  };

  const qtyKg = parseDecimalInput('0,350');
  const qtyL = parseDecimalInput('1,500');
  assert.equal(qtyKg, 0.35);
  assert.equal(qtyL, 1.5);
  assert.equal(formatQuantity(0.35, 'kg'), '0,350');
  assert.equal(formatQuantity(1.5, 'L'), '1,500');

  // 0.350 * 46.00 = 16.10; 1.500 * 14.00 = 21.00; subtotal = 37.10; desconto = 2.10; total = 35.00
  const saleRes = createSaleInSnapshot(
    baseWithProducts,
    companyId,
    {
      itens: [
        {
          productId: kgProduct.id,
          productName: kgProduct.nome,
          codigoBarras: kgProduct.codigoAvt,
          unidade: 'kg',
          quantidade: qtyKg,
          precoUnitario: kgProduct.precoVenda,
          precoCustoUnitario: kgProduct.precoCusto,
          subtotal: roundMoney(qtyKg * kgProduct.precoVenda),
        },
        {
          productId: literProduct.id,
          productName: literProduct.nome,
          codigoBarras: literProduct.codigoBarras,
          unidade: 'L',
          quantidade: qtyL,
          precoUnitario: literProduct.precoVenda,
          precoCustoUnitario: literProduct.precoCusto,
          subtotal: roundMoney(qtyL * literProduct.precoVenda),
        },
      ],
      desconto: 2.1,
      formaPagamento: 'Dinheiro',
      valorRecebido: 50.0,
    },
    { now: '2026-11-25T10:00:00', todayISO: '2026-11-25' }
  );

  assert.equal(saleRes.ok, true);
  assert.ok(saleRes.sale);
  assert.ok(saleRes.snapshot);
  assert.equal(saleRes.sale.subtotal, 37.1);
  assert.equal(saleRes.sale.desconto, 2.1);
  assert.equal(saleRes.sale.total, 35.0);
  assert.equal(saleRes.sale.troco, 15.0);

  const updatedKg = saleRes.snapshot.products.find((p) => p.id === kgProduct.id)!;
  const updatedL = saleRes.snapshot.products.find((p) => p.id === literProduct.id)!;
  assert.equal(updatedKg.estoqueAtual, roundQuantity(5.0 - 0.35)); // 4.65
  assert.equal(updatedL.estoqueAtual, roundQuantity(10.0 - 1.5)); // 8.5

  // Entrada manual decimal de 0.150 kg -> 4.800 kg
  const movRes = registerStockMovementInSnapshot(saleRes.snapshot, companyId, {
    productId: kgProduct.id,
    tipo: 'ENTRADA',
    quantidade: 0.15,
    motivo: 'Acerto decimal',
  });
  assert.equal(movRes.ok, true);
  assert.equal(movRes.snapshot!.products.find((p) => p.id === kgProduct.id)!.estoqueAtual, 4.8);

  // Cancelamento da venda restaura exatamente o estoque decimal
  const cancelRes = cancelSaleInSnapshot(movRes.snapshot!, companyId, saleRes.sale.id);
  assert.equal(cancelRes.ok, true);
  assert.equal(cancelRes.snapshot!.products.find((p) => p.id === kgProduct.id)!.estoqueAtual, 5.15);
  assert.equal(cancelRes.snapshot!.products.find((p) => p.id === literProduct.id)!.estoqueAtual, 10);
});

test('exclusão lógica (ativo = false) preserva histórico de vendas/movimentações e impede novas vendas', () => {
  const snapshot = createBaseSnapshot();
  const companyId = PILOT_COMPANY_ID;
  const targetProd = snapshot.products.find((p) => p.companyId === companyId && p.ativo)!;

  // Venda prévia do produto
  const firstSale = createSaleInSnapshot(
    snapshot,
    companyId,
    {
      itens: [
        {
          productId: targetProd.id,
          productName: targetProd.nome,
          codigoBarras: targetProd.codigoBarras || targetProd.codigoAvt,
          unidade: targetProd.unidade,
          quantidade: 1,
          precoUnitario: targetProd.precoVenda,
          precoCustoUnitario: targetProd.precoCusto,
          subtotal: targetProd.precoVenda,
        },
      ],
      desconto: 0,
      formaPagamento: 'PIX',
    },
    { now: '2026-11-25T09:30:00', todayISO: '2026-11-25' }
  );
  assert.equal(firstSale.ok, true);
  const afterSale = firstSale.snapshot!;
  const salesBefore = afterSale.sales.filter((s) => s.companyId === companyId).length;
  const movsBefore = afterSale.stockMovements.filter(
    (m) => m.companyId === companyId && m.productId === targetProd.id
  ).length;

  // Inativa logicamente o produto
  const delRes = softDeleteProductInSnapshot(afterSale, companyId, targetProd.id);
  assert.equal(delRes.ok, true);
  assert.ok(delRes.snapshot);
  const afterDelete = delRes.snapshot;

  const inactiveProd = afterDelete.products.find((p) => p.id === targetProd.id)!;
  assert.equal(inactiveProd.ativo, false);

  // Histórico preservado integralmente
  assert.equal(afterDelete.sales.filter((s) => s.companyId === companyId).length, salesBefore);
  assert.equal(
    afterDelete.stockMovements.filter(
      (m) => m.companyId === companyId && m.productId === targetProd.id
    ).length,
    movsBefore
  );

  // Tentar vender o produto inativo deve falhar
  const blockedSale = createSaleInSnapshot(afterDelete, companyId, {
    itens: [
      {
        productId: inactiveProd.id,
        productName: inactiveProd.nome,
        codigoBarras: inactiveProd.codigoBarras || inactiveProd.codigoAvt,
        unidade: inactiveProd.unidade,
        quantidade: 1,
        precoUnitario: inactiveProd.precoVenda,
        precoCustoUnitario: inactiveProd.precoCusto,
        subtotal: inactiveProd.precoVenda,
      },
    ],
    desconto: 0,
    formaPagamento: 'PIX',
  });
  assert.equal(blockedSale.ok, false);
  assert.match(blockedSale.error || '', /inativo/i);

  // Relatório histórico continua contabilizando as vendas do produto inativo, mas estoque ativo exclui o item inativo
  const report = computePeriodFinancialReport({
    startDate: '2026-11-25',
    endDate: '2026-11-25',
    sales: afterDelete.sales.filter((s) => s.companyId === companyId),
    transactions: afterDelete.transactions.filter((t) => t.companyId === companyId),
    products: afterDelete.products.filter((p) => p.companyId === companyId),
  });
  assert.ok(report.faturamentoPdvVendas >= targetProd.precoVenda);

  const reportWithoutInactiveStock = afterDelete.products
    .filter((p) => p.companyId === companyId && p.ativo)
    .reduce((acc, p) => acc + p.estoqueAtual * p.precoCusto, 0);
  assert.equal(roundMoney(report.estoqueCusto), roundMoney(reportWithoutInactiveStock));

  // Reativação volta a permitir venda
  const reactivateRes = reactivateProductInSnapshot(afterDelete, companyId, targetProd.id);
  assert.equal(reactivateRes.ok, true);
  assert.equal(
    reactivateRes.snapshot!.products.find((p) => p.id === targetProd.id)!.ativo,
    true
  );
});

test('exclusão de empresa remove apenas os dados da empresa excluída e preserva todas as outras', () => {
  const snapshot = createBaseSnapshot();
  assert.ok(snapshot.companies.length >= 2);

  const targetToRemove = snapshot.companies.find((c) => c.id !== PILOT_COMPANY_ID)!;
  const keptCompanies = snapshot.companies.filter((c) => c.id !== targetToRemove.id);
  const keptProductsBefore = snapshot.products.filter((p) => p.companyId !== targetToRemove.id);
  const keptSalesBefore = snapshot.sales.filter((s) => s.companyId !== targetToRemove.id);
  const keptTransactionsBefore = snapshot.transactions.filter(
    (t) => t.companyId !== targetToRemove.id
  );

  const res = deleteCompanyInSnapshot(snapshot, targetToRemove.id);
  assert.equal(res.ok, true);
  assert.ok(res.snapshot);

  assert.equal(res.snapshot.companies.length, keptCompanies.length);
  assert.equal(
    res.snapshot.products.filter((p) => p.companyId === targetToRemove.id).length,
    0
  );
  assert.equal(
    res.snapshot.sales.filter((s) => s.companyId === targetToRemove.id).length,
    0
  );
  assert.equal(
    res.snapshot.transactions.filter((t) => t.companyId === targetToRemove.id).length,
    0
  );

  // Dados das outras empresas permanecem intactos
  assert.deepEqual(res.snapshot.products, keptProductsBefore);
  assert.deepEqual(res.snapshot.sales, keptSalesBefore);
  assert.deepEqual(res.snapshot.transactions, keptTransactionsBefore);

  // Não permite excluir a última empresa restante
  let current = res.snapshot;
  while (current.companies.length > 1) {
    const nextDel = deleteCompanyInSnapshot(current, current.companies[current.companies.length - 1].id);
    assert.equal(nextDel.ok, true);
    current = nextDel.snapshot!;
  }
  const lastAttempt = deleteCompanyInSnapshot(current, current.companies[0].id);
  assert.equal(lastAttempt.ok, false);
});

test('persistSnapshotToStorage detecta erro de armazenamento e executa rollback sem corromper dados salvos', () => {
  const store = new Map<string, string>();
  let failOnCall = Number.POSITIVE_INFINITY;
  let setCalls = 0;

  const mockStorage: StorageLike = {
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
      setCalls += 1;
      if (setCalls >= failOnCall) {
        const quotaErr = new Error('Quota exceeded');
        quotaErr.name = 'QuotaExceededError';
        throw quotaErr;
      }
      store.set(key, value);
    },
    removeItem(key: string) {
      store.delete(key);
    },
  };

  const initial = createBaseSnapshot();
  const initialSave = persistSnapshotToStorage(mockStorage, initial);
  assert.equal(initialSave.ok, true);
  const previousSnapshotMap = new Map(store);

  // Simula falha de cota no meio da próxima gravação (na 2a chamada setItem)
  setCalls = 0;
  failOnCall = 2;
  const mutated: AppDatabaseSnapshot = {
    ...initial,
    products: [
      {
        ...initial.products[0],
        id: 'prod_novo_que_falha',
        nome: 'Produto Não Salvo',
      },
      ...initial.products,
    ],
  };

  const failedSave = persistSnapshotToStorage(mockStorage, mutated);
  assert.equal(failedSave.ok, false);
  assert.match(failedSave.error || '', /localStorage|armazenamento/i);

  // Rollback restaurou exatamente o conteúdo anterior sem estado parcial
  assert.deepEqual(Array.from(store.entries()), Array.from(previousSnapshotMap.entries()));
});

test('resetDemoSnapshotInStorage nunca apaga dados antes de gravar novo snapshot e faz rollback completo em falha', () => {
  const store = new Map<string, string>();
  let failOnSetCall = Number.POSITIVE_INFINITY;
  let setErrorName = 'QuotaExceededError';
  let setCalls = 0;

  const mockStorage: StorageLike = {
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
      setCalls += 1;
      if (setCalls === failOnSetCall) {
        const err = new Error('Storage write failure');
        err.name = setErrorName;
        throw err;
      }
      store.set(key, value);
    },
    removeItem(key: string) {
      store.delete(key);
    },
  };

  const base = createBaseSnapshot();
  const customCompany = {
    ...base.companies[0],
    id: 'emp_custom_cliente_01',
    nomeFantasia: 'Mercado Exclusivo do Cliente',
    razaoSocial: 'Mercado Exclusivo LTDA',
    cnpj: '11.222.333/0001-44',
  };
  const customProduct: Product = {
    ...base.products[0],
    id: 'prod_custom_01',
    companyId: customCompany.id,
    nome: 'Produto Customizado Protegido',
    codigoAvt: 'AVT-0777',
  };
  const snapshotWithCustom: AppDatabaseSnapshot = {
    ...base,
    activeCompanyId: customCompany.id,
    companies: [...base.companies, customCompany],
    products: [...base.products, customProduct],
  };

  assert.equal(persistSnapshotToStorage(mockStorage, snapshotWithCustom).ok, true);
  store.set('avanty_gestao_db_v1', JSON.stringify(snapshotWithCustom));
  const beforeFailureEntries = new Map(store);

  // Simula falha no meio da regravação (2a chamada setItem)
  setCalls = 0;
  failOnSetCall = 2;
  setErrorName = 'QuotaExceededError';
  const failedReset = resetDemoSnapshotInStorage(mockStorage);
  assert.equal(failedReset.ok, false);
  assert.match(failedReset.error || '', /localStorage|esgotado|armazenamento/i);
  assert.deepEqual(Array.from(store.entries()), Array.from(beforeFailureEntries.entries()));

  // Simula SecurityError logo na 1a gravação
  setCalls = 0;
  failOnSetCall = 1;
  setErrorName = 'SecurityError';
  const blockedReset = resetDemoSnapshotInStorage(mockStorage);
  assert.equal(blockedReset.ok, false);
  assert.match(blockedReset.error || '', /bloqueou|armazenamento/i);
  assert.deepEqual(Array.from(store.entries()), Array.from(beforeFailureEntries.entries()));

  // Dados existentes continuam íntegros e recuperáveis pelo loadSnapshotFromStorage
  const loadedAfterFailure = loadSnapshotFromStorage(mockStorage);
  assert.equal(loadedAfterFailure.error, undefined);
  assert.ok(loadedAfterFailure.snapshot.companies.some((c) => c.id === customCompany.id));
  assert.ok(loadedAfterFailure.snapshot.products.some((p) => p.id === customProduct.id));

  // Simula falha ao remover chave legada/órfã após gravações -> rollback também restaura tudo
  let failRemove = true;
  const storageWithRemoveFailure: StorageLike = {
    get length() {
      return mockStorage.length;
    },
    key(index: number) {
      return mockStorage.key(index);
    },
    getItem(key: string) {
      return mockStorage.getItem(key);
    },
    setItem(key: string, value: string) {
      mockStorage.setItem(key, value);
    },
    removeItem(key: string) {
      if (failRemove && key === 'avanty_gestao_db_v1') {
        throw new Error('Remove denied');
      }
      mockStorage.removeItem(key);
    },
  };
  failOnSetCall = Number.POSITIVE_INFINITY;
  const removeFailedReset = resetDemoSnapshotInStorage(storageWithRemoveFailure);
  assert.equal(removeFailedReset.ok, false);
  assert.deepEqual(Object.fromEntries(store), Object.fromEntries(beforeFailureEntries));
  failRemove = false;

  // Quando a gravação passa a funcionar, conclui o reset e remove órfãos/chave legada após salvar
  failOnSetCall = Number.POSITIVE_INFINITY;
  const okReset = resetDemoSnapshotInStorage(mockStorage);
  assert.equal(okReset.ok, true);
  assert.ok(okReset.snapshot);
  assert.equal(store.has('avanty_gestao_company_v2_emp_custom_cliente_01'), false);
  assert.equal(store.has('avanty_gestao_db_v1'), false);
});

test('loadSnapshotFromStorage identifica e reporta erros de leitura e gravação na inicialização sem sobrescrever dados', () => {
  // 1. Storage indisponível
  const nullLoad = loadSnapshotFromStorage(null);
  assert.ok(nullLoad.error);
  assert.ok(nullLoad.snapshot.companies.length > 0);

  // 2. SecurityError na leitura
  const blockedStorage: StorageLike = {
    length: 0,
    key: () => null,
    getItem: () => {
      const err = new Error('Access denied');
      err.name = 'SecurityError';
      throw err;
    },
    setItem: () => {
      throw new Error('Should not write on read error');
    },
    removeItem: () => {},
  };
  const blockedLoad = loadSnapshotFromStorage(blockedStorage);
  assert.match(blockedLoad.error || '', /bloqueou|armazenamento/i);

  // 3. JSON corrompido em meta não deve sobrescrever chaves existentes
  const corruptedMap = new Map<string, string>([
    ['avanty_gestao_meta_v2', '{corrupted-json'],
    ['avanty_gestao_company_v2_emp_matriz_01', '{"products":[]}'],
  ]);
  let setCalledOnCorruption = false;
  const corruptedStorage: StorageLike = {
    get length() {
      return corruptedMap.size;
    },
    key: (i) => Array.from(corruptedMap.keys())[i] ?? null,
    getItem: (k) => corruptedMap.get(k) ?? null,
    setItem: (k, v) => {
      setCalledOnCorruption = true;
      corruptedMap.set(k, v);
    },
    removeItem: (k) => {
      corruptedMap.delete(k);
    },
  };
  const corruptedLoad = loadSnapshotFromStorage(corruptedStorage);
  assert.match(corruptedLoad.error || '', /corrompidos|inválidos/i);
  assert.equal(setCalledOnCorruption, false);
  assert.equal(corruptedMap.get('avanty_gestao_meta_v2'), '{corrupted-json');

  // 4. Falha de gravação na inicialização (storage vazio + QuotaExceededError) deve retornar erro
  const emptyQuotaMap = new Map<string, string>();
  const quotaOnInitStorage: StorageLike = {
    get length() {
      return emptyQuotaMap.size;
    },
    key: (i) => Array.from(emptyQuotaMap.keys())[i] ?? null,
    getItem: (k) => emptyQuotaMap.get(k) ?? null,
    setItem: () => {
      const err = new Error('Quota exceeded');
      err.name = 'QuotaExceededError';
      throw err;
    },
    removeItem: (k) => {
      emptyQuotaMap.delete(k);
    },
  };
  const initQuotaLoad = loadSnapshotFromStorage(quotaOnInitStorage);
  assert.match(initQuotaLoad.error || '', /esgotado|localStorage/i);
  assert.equal(emptyQuotaMap.size, 0);

  // 5. Partição corrompida de uma empresa preserva empresas saudáveis e reporta erro
  const multiCompany = createBaseSnapshot();
  const healthyStore = new Map<string, string>();
  const healthyStorage: StorageLike = {
    get length() {
      return healthyStore.size;
    },
    key: (i) => Array.from(healthyStore.keys())[i] ?? null,
    getItem: (k) => healthyStore.get(k) ?? null,
    setItem: (k, v) => {
      healthyStore.set(k, v);
    },
    removeItem: (k) => {
      healthyStore.delete(k);
    },
  };
  assert.equal(persistSnapshotToStorage(healthyStorage, multiCompany).ok, true);
  const secondCompanyId = multiCompany.companies.find((c) => c.id !== PILOT_COMPANY_ID)!.id;
  healthyStore.set(`avanty_gestao_company_v2_${secondCompanyId}`, '{invalid-partition');
  const partialLoad = loadSnapshotFromStorage(healthyStorage);
  assert.match(partialLoad.error || '', /corrompidos/i);
  assert.ok(
    partialLoad.snapshot.products.some((p) => p.companyId === PILOT_COMPANY_ID),
    'Produtos da empresa saudável devem permanecer carregados'
  );

  // 6. Falha na migração de dados legados v1 preserva avanti_gestao_db_v1 e retorna erro
  const legacySnapshot = createBaseSnapshot();
  const legacyStore = new Map<string, string>([
    ['avanty_gestao_db_v1', JSON.stringify(legacySnapshot)],
  ]);
  const legacyQuotaStorage: StorageLike = {
    get length() {
      return legacyStore.size;
    },
    key: (i) => Array.from(legacyStore.keys())[i] ?? null,
    getItem: (k) => legacyStore.get(k) ?? null,
    setItem: () => {
      const err = new Error('Quota exceeded');
      err.name = 'QuotaExceededError';
      throw err;
    },
    removeItem: (k) => {
      legacyStore.delete(k);
    },
  };
  const legacyLoad = loadSnapshotFromStorage(legacyQuotaStorage);
  assert.match(legacyLoad.error || '', /esgotado|localStorage/i);
  assert.equal(legacyStore.has('avanty_gestao_db_v1'), true);
});
