/// <reference types="node" />
import assert from 'node:assert/strict';
import test from 'node:test';
import { createDemoSeedData, PILOT_COMPANY_ID } from '../src/data/seedData';
import { loadSnapshotFromStorage, persistSnapshotToStorage, StorageLike } from '../src/services/repository';
import {
  isUuid,
  localIdToUuid,
  mapSnapshotToSupabasePayload,
  supabaseAdapter,
  supabaseMappers,
} from '../src/services/supabaseRepository';
import {
  AppDatabaseSnapshot,
  PaymentMethod,
  Product,
  ProductUnit,
  Sale,
} from '../src/types/domain';
import {
  closeCashSessionInSnapshot,
  openCashSessionInSnapshot,
  registerCashMovementInSnapshot,
} from '../src/utils/cashRegister';
import { createSaleInSnapshot } from '../src/utils/gestaoOperations';

test('conversão ToDb e FromDb preserva unidades (un, kg, g, L, ml, pct, cx) e formas de pagamento incluindo Outros', () => {
  const seed = createDemoSeedData();
  const company = seed.companies[0];

  const dbCompany = supabaseMappers.companyToDb(company, 15, { cashControlEnabled: false });
  assert.equal(dbCompany.avt_counter, 15);
  assert.equal(dbCompany.cash_control_enabled, false);
  assert.equal(dbCompany.legacy_local_id, company.id);
  assert.deepEqual(supabaseMappers.companyFromDb(dbCompany), company);

  const units: ProductUnit[] = ['un', 'kg', 'g', 'L', 'ml', 'pct', 'cx'];
  for (const unit of units) {
    const product: Product = {
      ...seed.products[0],
      id: `prod_unit_${unit}`,
      unidade: unit,
      estoqueAtual: 12.375,
      estoqueMinimo: 1.25,
    };
    const dbProd = supabaseMappers.productToDb(product);
    assert.equal(dbProd.unidade, unit);
    assert.deepEqual(supabaseMappers.productFromDb(dbProd), product);
  }

  const methods: PaymentMethod[] = [
    'PIX',
    'Dinheiro',
    'Cartão de Débito',
    'Cartão de Crédito',
    'Outros',
  ];
  for (const method of methods) {
    const tx = {
      ...seed.transactions[0],
      id: `tx_${method}`,
      formaPagamento: method,
      observacao: `Teste ${method}`,
    };
    const dbTx = supabaseMappers.transactionToDb(tx);
    assert.equal(dbTx.forma_pagamento, method);
    assert.equal(dbTx.observacao, `Teste ${method}`);
    assert.deepEqual(supabaseMappers.transactionFromDb(dbTx), tx);
  }
});

test('conversão ToDb e FromDb preserva pagamentos mistos, sessões de caixa, sangrias, suprimentos e diferenças', () => {
  let snapshot: AppDatabaseSnapshot = {
    ...createDemoSeedData(),
    cashSessions: [],
    cashMovements: [],
    cashControlEnabledByCompany: {},
  };

  const openRes = openCashSessionInSnapshot(
    snapshot,
    PILOT_COMPANY_ID,
    { operador: 'Fernanda', valorInicial: 150, observacao: 'Abertura turno' },
    '2026-11-25T08:00:00'
  );
  assert.equal(openRes.ok, true);
  snapshot = openRes.snapshot!;
  const session = openRes.session!;

  const prodG: Product = {
    ...snapshot.products[0],
    id: 'prod_a_granel_g',
    companyId: PILOT_COMPANY_ID,
    nome: 'Castanha do Pará',
    codigoAvt: 'AVT-0910',
    unidade: 'g',
    precoCusto: 0.08,
    precoVenda: 0.2,
    estoqueAtual: 1000,
    estoqueMinimo: 100,
    ativo: true,
    updatedAt: '2026-11-25T08:00:00',
  };
  snapshot = { ...snapshot, products: [prodG, ...snapshot.products] };

  const saleRes = createSaleInSnapshot(
    snapshot,
    PILOT_COMPANY_ID,
    {
      itens: [
        {
          productId: prodG.id,
          productName: prodG.nome,
          codigoBarras: prodG.codigoAvt,
          unidade: 'g',
          quantidade: 250.5,
          precoUnitario: 0.2,
          precoCustoUnitario: 0.08,
          subtotal: 50.1,
        },
      ],
      desconto: 5.1,
      formaPagamento: 'Dinheiro',
      pagamentos: [
        { formaPagamento: 'Dinheiro', valor: 15 },
        { formaPagamento: 'PIX', valor: 15 },
        { formaPagamento: 'Outros', valor: 15 },
      ],
      valorRecebido: 20,
      observacao: 'Venda mista teste',
    },
    { now: '2026-11-25T09:15:00', todayISO: '2026-11-25' }
  );
  assert.equal(saleRes.ok, true, saleRes.error);
  snapshot = saleRes.snapshot!;
  const sale = saleRes.sale!;

  const supRes = registerCashMovementInSnapshot(
    snapshot,
    PILOT_COMPANY_ID,
    {
      sessionId: session.id,
      tipo: 'SUPRIMENTO',
      valor: 40,
      justificativa: 'Troco adicional',
      responsavel: 'Fernanda',
    },
    '2026-11-25T10:00:00'
  );
  assert.equal(supRes.ok, true);
  snapshot = supRes.snapshot!;

  const sanRes = registerCashMovementInSnapshot(
    snapshot,
    PILOT_COMPANY_ID,
    {
      sessionId: session.id,
      tipo: 'SANGRIA',
      valor: 50,
      justificativa: 'Retirada para cofre',
      responsavel: 'Fernanda',
    },
    '2026-11-25T11:00:00'
  );
  assert.equal(sanRes.ok, true);
  snapshot = sanRes.snapshot!;

  // Esperado: 150 + 15 + 40 - 50 = 155; contado = 152 -> diferença = -3
  const closeRes = closeCashSessionInSnapshot(
    snapshot,
    PILOT_COMPANY_ID,
    {
      sessionId: session.id,
      operador: 'Fernanda',
      valorContadoDinheiro: 152,
      observacao: 'Falta de troco',
    },
    '2026-11-25T18:00:00'
  );
  assert.equal(closeRes.ok, true);
  const closedSession = closeRes.session!;

  const dbSession = supabaseMappers.cashSessionToDb(closedSession);
  assert.equal(dbSession.client_session_id, closedSession.id);
  assert.deepEqual(supabaseMappers.cashSessionFromDb(dbSession), closedSession);

  const dbMov = supabaseMappers.cashMovementToDb(sanRes.movement!);
  assert.equal(dbMov.client_movement_id, sanRes.movement!.id);
  assert.deepEqual(supabaseMappers.cashMovementFromDb(dbMov), sanRes.movement!);

  const dbSale = supabaseMappers.saleToDb(sale);
  const dbItems = supabaseMappers.saleItemsToDb(sale);
  const dbPayments = supabaseMappers.salePaymentsToDb(sale);
  assert.equal(dbPayments.length, 3);
  assert.equal(
    dbPayments.find((p) => p.forma_pagamento === 'Outros')?.valor,
    15
  );

  const roundTripSale: Sale = supabaseMappers.saleFromDb(dbSale, dbItems, dbPayments);
  assert.deepEqual(roundTripSale, sale);

  const stockMov = snapshot.stockMovements[0];
  const dbStockMov = supabaseMappers.movementToDb(stockMov);
  assert.deepEqual(supabaseMappers.movementFromDb(dbStockMov), stockMov);
});

test('localIdToUuid e mapSnapshotToSupabasePayload garantem idempotência, isolamento entre empresas e preservação integral do localStorage', () => {
  assert.equal(supabaseAdapter.isConnected, false);

  const store = new Map<string, string>();
  const mockStorage: StorageLike = {
    get length() {
      return store.size;
    },
    key: (i) => Array.from(store.keys())[i] ?? null,
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => {
      store.set(k, v);
    },
    removeItem: (k) => {
      store.delete(k);
    },
  };

  let snapshot: AppDatabaseSnapshot = {
    ...createDemoSeedData(),
    cashSessions: [],
    cashMovements: [],
    cashControlEnabledByCompany: {},
  };

  const openRes = openCashSessionInSnapshot(snapshot, PILOT_COMPANY_ID, {
    operador: 'Fernanda',
    valorInicial: 100,
  });
  snapshot = openRes.snapshot!;

  const targetProduct = snapshot.products.find(
    (p) => p.companyId === PILOT_COMPANY_ID && p.ativo && p.estoqueAtual >= 2
  )!;
  const saleRes = createSaleInSnapshot(snapshot, PILOT_COMPANY_ID, {
    itens: [
      {
        productId: targetProduct.id,
        productName: targetProduct.nome,
        codigoBarras: targetProduct.codigoBarras || targetProduct.codigoAvt,
        unidade: targetProduct.unidade,
        quantidade: 1,
        precoUnitario: targetProduct.precoVenda,
        precoCustoUnitario: targetProduct.precoCusto,
        subtotal: targetProduct.precoVenda,
      },
    ],
    desconto: 0,
    formaPagamento: 'Outros',
    pagamentos: [
      { formaPagamento: 'Outros', valor: targetProduct.precoVenda },
    ],
  });
  assert.equal(saleRes.ok, true);
  snapshot = saleRes.snapshot!;

  assert.equal(persistSnapshotToStorage(mockStorage, snapshot).ok, true);
  const storageBeforeMigrationMap = Object.fromEntries(store);

  const loadedBefore = loadSnapshotFromStorage(mockStorage).snapshot;
  const payloadRun1 = mapSnapshotToSupabasePayload(loadedBefore);
  const payloadRun2 = mapSnapshotToSupabasePayload(loadedBefore);

  // Idempotência: duas execuções geram exatamente os mesmos UUIDs e payload
  assert.deepEqual(payloadRun1, payloadRun2);

  // Todos os IDs gerados são UUID v5 válidos
  for (const c of payloadRun1.companies) {
    assert.equal(isUuid(c.id), true);
    assert.ok(c.legacy_local_id);
  }
  for (const p of payloadRun1.products) {
    assert.equal(isUuid(p.id), true);
    assert.equal(isUuid(p.company_id), true);
    if (p.category_id) assert.equal(isUuid(p.category_id), true);
  }
  for (const s of payloadRun1.sales) {
    assert.equal(isUuid(s.id), true);
    assert.equal(isUuid(s.company_id), true);
    if (s.cash_session_id) assert.equal(isUuid(s.cash_session_id), true);
    assert.ok(s.client_sale_id);
  }

  // Isolamento: mesmo ID local em empresas diferentes gera UUIDs distintos
  const uuidA = localIdToUuid('product:emp_cantinho_fe', 'prod_shared_id');
  const uuidB = localIdToUuid('product:emp_matriz_01', 'prod_shared_id');
  assert.notEqual(uuidA, uuidB);
  assert.equal(isUuid(uuidA), true);
  assert.equal(isUuid(uuidB), true);

  // UUID já válido permanece preservado sem rehash
  const existingUuid = '550e8400-e29b-41d4-a716-446655440000';
  assert.equal(localIdToUuid('product:emp_cantinho_fe', existingUuid), existingUuid);

  // Integridade referencial: sale_payments e transactions ligados às vendas existentes
  const saleIds = new Set(payloadRun1.sales.map((s) => s.id));
  for (const sp of payloadRun1.salePayments) {
    assert.equal(saleIds.has(sp.sale_id), true);
  }
  for (const tx of payloadRun1.financialTransactions) {
    if (tx.sale_id) {
      assert.equal(saleIds.has(tx.sale_id), true);
    }
  }

  // Dados locais no storage permaneceram 100% intactos (IDs originais mantidos)
  assert.deepEqual(Object.fromEntries(store), storageBeforeMigrationMap);
  const loadedAfter = loadSnapshotFromStorage(mockStorage).snapshot;
  assert.equal(loadedAfter.companies.some((c) => c.id === PILOT_COMPANY_ID), true);
});
