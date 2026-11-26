/// <reference types="node" />
import assert from 'node:assert/strict';
import test from 'node:test';
import { createDemoSeedData, PILOT_COMPANY_ID } from '../src/data/seedData';
import { FinancialTransaction, Product, Sale } from '../src/types/domain';
import {
  buildDeduplicatedCashTransactions,
  computeCashFlowSummary,
  computeDailyClosing,
  computeMonthlyFinancialReport,
  filterTransactions,
  getPayableStatusMeta,
} from '../src/utils/financeMetrics';

const baseProduct: Product = {
  id: 'prod_1',
  companyId: 'emp_test',
  nome: 'Café Artesanal 500g',
  codigoAvt: 'AVT-0001',
  codigoBarras: '7890000000001',
  tipoIdentificacao: 'EAN',
  categoria: 'Mercearia',
  unidade: 'pct',
  precoCusto: 15,
  precoVenda: 25,
  estoqueAtual: 20,
  estoqueMinimo: 5,
  fornecedor: 'Torrefação Teste',
  ativo: true,
  updatedAt: '2026-11-10T08:00:00',
};

const baseSale: Sale = {
  id: 'sale_1',
  numero: 101,
  companyId: 'emp_test',
  itens: [
    {
      productId: 'prod_1',
      productName: 'Café Artesanal 500g',
      codigoBarras: '7890000000001',
      unidade: 'pct',
      quantidade: 4,
      precoUnitario: 25,
      precoCustoUnitario: 15,
      subtotal: 100,
    },
  ],
  subtotal: 100,
  desconto: 0,
  total: 100,
  formaPagamento: 'PIX',
  status: 'CONCLUIDA',
  createdAt: '2026-11-10T10:30:00',
};

const linkedSaleTx: FinancialTransaction = {
  id: 'fin_sale_1',
  companyId: 'emp_test',
  tipo: 'RECEITA',
  categoria: 'Vendas PDV',
  descricao: 'Venda PDV #101 — PIX',
  valor: 100,
  dataVencimento: '2026-11-10',
  dataPagamento: '2026-11-10',
  status: 'PAGO',
  formaPagamento: 'PIX',
  saleId: 'sale_1',
  createdAt: '2026-11-10T10:30:00',
};

test('integra vendas do PDV sem duplicar lançamentos no fluxo de caixa, fechamento diário e relatório mensal', () => {
  const duplicateTx: FinancialTransaction = {
    ...linkedSaleTx,
    id: 'fin_sale_1_dup',
  };
  const manualRevenue: FinancialTransaction = {
    id: 'fin_manual_rev',
    companyId: 'emp_test',
    tipo: 'RECEITA',
    categoria: 'Outras Receitas',
    descricao: 'Encomenda especial',
    valor: 50,
    dataVencimento: '2026-11-10',
    dataPagamento: '2026-11-10',
    status: 'PAGO',
    formaPagamento: 'Dinheiro',
    createdAt: '2026-11-10T14:00:00',
  };
  const expenseTx: FinancialTransaction = {
    id: 'fin_exp_1',
    companyId: 'emp_test',
    tipo: 'DESPESA',
    categoria: 'Embalagens',
    descricao: 'Potes e caixas',
    valor: 20,
    dataVencimento: '2026-11-10',
    dataPagamento: '2026-11-10',
    status: 'PAGO',
    formaPagamento: 'Dinheiro',
    createdAt: '2026-11-10T15:00:00',
  };

  const txs = [linkedSaleTx, duplicateTx, manualRevenue, expenseTx];

  const deduped = buildDeduplicatedCashTransactions([baseSale], txs);
  assert.equal(deduped.length, 3);

  const cashFlow = computeCashFlowSummary(deduped, {
    startDate: '2026-11-10',
    endDate: '2026-11-10',
  });
  assert.equal(cashFlow.entradasPagas, 150);
  assert.equal(cashFlow.saidasPagas, 20);
  assert.equal(cashFlow.saldoPeriodo, 130);

  const closing = computeDailyClosing({
    dateISO: '2026-11-10',
    sales: [baseSale],
    transactions: txs,
    products: [baseProduct],
  });
  assert.equal(closing.vendasCount, 1);
  assert.equal(closing.vendasTotal, 100);
  assert.equal(closing.outrasEntradasPagas, 50);
  assert.equal(closing.totalEntradas, 150);
  assert.equal(closing.totalSaidas, 20);
  assert.equal(closing.saldoDia, 130);
  assert.equal(closing.cmvVendas, 60);
  assert.equal(closing.lucroBrutoVendas, 40);

  const monthly = computeMonthlyFinancialReport({
    monthYYYYMM: '2026-11',
    sales: [baseSale],
    transactions: txs,
    products: [baseProduct],
  });
  // Faturamento = 100 (PDV) + 50 (outras) = 150 (nunca 250!)
  assert.equal(monthly.faturamentoTotal, 150);
  // CMV = 4 * 15 = 60
  assert.equal(monthly.cmvVendas, 60);
  // Lucro Bruto = 150 - 60 = 90
  assert.equal(monthly.lucroBruto, 90);
  // Despesas operacionais = 20
  assert.equal(monthly.despesasOperacionaisTotal, 20);
  // Lucro Líquido Estimado = 90 - 20 = 70 (diferente de faturamento!)
  assert.equal(monthly.lucroLiquidoEstimado, 70);
  assert.notEqual(monthly.faturamentoTotal, monthly.lucroBruto);
  assert.notEqual(monthly.faturamentoTotal, monthly.lucroLiquidoEstimado);
});

test('diferencia despesas operacionais de compras de fornecedores no relatório mensal', () => {
  const opExpense: FinancialTransaction = {
    id: 'fin_op',
    companyId: 'emp_test',
    tipo: 'DESPESA',
    categoria: 'Energia e Água',
    descricao: 'Energia elétrica',
    valor: 30,
    dataVencimento: '2026-11-12',
    status: 'PENDENTE',
    createdAt: '2026-11-12T09:00:00',
  };
  const supplierExpense: FinancialTransaction = {
    id: 'fin_sup',
    companyId: 'emp_test',
    tipo: 'DESPESA',
    categoria: 'Fornecedores',
    descricao: 'Reposição café',
    valor: 200,
    dataVencimento: '2026-11-12',
    dataPagamento: '2026-11-12',
    status: 'PAGO',
    formaPagamento: 'PIX',
    createdAt: '2026-11-12T10:00:00',
  };

  const monthly = computeMonthlyFinancialReport({
    monthYYYYMM: '2026-11',
    sales: [baseSale],
    transactions: [linkedSaleTx, opExpense, supplierExpense],
    products: [baseProduct],
  });

  assert.equal(monthly.faturamentoTotal, 100);
  assert.equal(monthly.cmvVendas, 60);
  assert.equal(monthly.lucroBruto, 40);
  assert.equal(monthly.despesasOperacionaisTotal, 30);
  assert.equal(monthly.fornecedoresTotal, 200);
  assert.equal(monthly.lucroLiquidoEstimado, 10);
  assert.equal(monthly.saldoCaixaPeriodo, -100); // 100 recebido - 200 pago ao fornecedor
});

test('classifica corretamente contas a pagar vencidas, vencendo hoje, a vencer e pagas', () => {
  const ref = '2026-11-25';
  const overdue: FinancialTransaction = {
    id: 'b1',
    companyId: 'emp_test',
    tipo: 'DESPESA',
    categoria: 'Manutenção',
    descricao: 'Manutenção',
    valor: 100,
    dataVencimento: '2026-11-23',
    status: 'PENDENTE',
    createdAt: '2026-11-20T09:00:00',
  };
  const dueToday: FinancialTransaction = {
    ...overdue,
    id: 'b2',
    dataVencimento: '2026-11-25',
  };
  const upcoming: FinancialTransaction = {
    ...overdue,
    id: 'b3',
    dataVencimento: '2026-11-29',
  };
  const paid: FinancialTransaction = {
    ...overdue,
    id: 'b4',
    status: 'PAGO',
    dataPagamento: '2026-11-23',
    formaPagamento: 'PIX',
  };

  assert.equal(getPayableStatusMeta(overdue, ref).urgency, 'VENCIDA');
  assert.equal(getPayableStatusMeta(dueToday, ref).urgency, 'VENCE_HOJE');
  assert.equal(getPayableStatusMeta(upcoming, ref).urgency, 'A_VENCER');
  assert.equal(getPayableStatusMeta(paid, ref).urgency, 'PAGO');
});

test('aplica filtros por período, categoria, tipo e situação corretamente', () => {
  const txs: FinancialTransaction[] = [
    linkedSaleTx,
    {
      id: 'f_2',
      companyId: 'emp_test',
      tipo: 'DESPESA',
      categoria: 'Aluguel',
      descricao: 'Aluguel Novembro',
      valor: 500,
      dataVencimento: '2026-11-05',
      dataPagamento: '2026-11-05',
      status: 'PAGO',
      formaPagamento: 'PIX',
      createdAt: '2026-11-05T08:00:00',
    },
    {
      id: 'f_3',
      companyId: 'emp_test',
      tipo: 'DESPESA',
      categoria: 'Aluguel',
      descricao: 'Aluguel Dezembro',
      valor: 500,
      dataVencimento: '2026-12-05',
      status: 'PENDENTE',
      createdAt: '2026-11-25T08:00:00',
    },
  ];

  const onlyNovAluguel = filterTransactions(txs, {
    startDate: '2026-11-01',
    endDate: '2026-11-30',
    category: 'Aluguel',
  });
  assert.equal(onlyNovAluguel.length, 1);
  assert.equal(onlyNovAluguel[0].id, 'f_2');

  const onlyPending = filterTransactions(txs, { status: 'PENDENTE' });
  assert.equal(onlyPending.length, 1);
  assert.equal(onlyPending[0].id, 'f_3');
});

test('mantém isolamento de dados por empresa nos cálculos financeiros do piloto Cantinho da Tia Fê', () => {
  const demo = createDemoSeedData();
  const pilotSales = demo.sales.filter((s) => s.companyId === PILOT_COMPANY_ID);
  const pilotTx = demo.transactions.filter((t) => t.companyId === PILOT_COMPANY_ID);
  const pilotProds = demo.products.filter((p) => p.companyId === PILOT_COMPANY_ID);

  assert.ok(pilotSales.length >= 2);
  assert.ok(pilotTx.every((t) => t.companyId === PILOT_COMPANY_ID));

  const otherSales = demo.sales.filter((s) => s.companyId !== PILOT_COMPANY_ID);
  assert.ok(otherSales.length > 0);

  const todayISO = pilotSales[0].createdAt.split('T')[0];
  const closing = computeDailyClosing({
    dateISO: todayISO,
    sales: pilotSales,
    transactions: pilotTx,
    products: pilotProds,
  });

  // Garante que apenas as 2 vendas da Cantinho da Tia Fê (68.30 + 54.80 = 123.10) foram somadas
  assert.equal(closing.vendasCount, 2);
  assert.equal(closing.vendasTotal, 123.1);
  assert.equal(closing.despesasPagas, 32);
  assert.equal(closing.saldoDia, 91.1);
});
