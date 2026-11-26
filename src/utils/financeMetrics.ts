import {
  ExpenseCategory,
  FinancialTransaction,
  PaymentMethod,
  Product,
  Sale,
  TransactionStatus,
  TransactionType,
} from '../types/domain';
import { formatSalePaymentLabel, getSalePaymentSplits } from './cashRegister';
import { getTodayISO, roundQuantity } from './formatters';

export type PayableUrgency = 'PAGO' | 'VENCIDA' | 'VENCE_HOJE' | 'A_VENCER';

export interface PayableStatusMeta {
  urgency: PayableUrgency;
  label: string;
  daysDiff: number;
}

export interface TransactionFilterCriteria {
  startDate?: string;
  endDate?: string;
  category?: 'ALL' | ExpenseCategory;
  tipo?: 'ALL' | TransactionType;
  status?: 'ALL' | TransactionStatus;
  search?: string;
  dateField?: 'effective' | 'vencimento' | 'pagamento';
}

export interface CashFlowDayBucket {
  dateISO: string;
  entradas: number;
  saidas: number;
  saldoDia: number;
  saldoAcumulado: number;
}

export interface CashFlowSummary {
  entradasPagas: number;
  saidasPagas: number;
  saldoPeriodo: number;
  entradasPendentes: number;
  saidasPendentes: number;
  saldoProjetado: number;
  byPaymentMethod: Array<{
    method: string;
    entradas: number;
    saidas: number;
    saldo: number;
  }>;
  dailySeries: CashFlowDayBucket[];
}

export interface DailyClosingMovement {
  id: string;
  origem: 'PDV' | 'MANUAL';
  tipo: TransactionType;
  categoria: string;
  descricao: string;
  formaPagamento: string;
  valor: number;
  hora: string;
  saleId?: string;
}

export interface DailyClosingReport {
  dateISO: string;
  vendasCount: number;
  vendasSubtotal: number;
  vendasDescontos: number;
  vendasTotal: number;
  cmvVendas: number;
  lucroBrutoVendas: number;
  outrasEntradasPagas: number;
  totalEntradas: number;
  despesasPagas: number;
  totalSaidas: number;
  saldoDia: number;
  byPaymentMethod: Array<{
    method: PaymentMethod;
    vendasCount: number;
    entradas: number;
    saidas: number;
    saldo: number;
  }>;
  contasVencendoHoje: FinancialTransaction[];
  totalContasVencendoHoje: number;
  movements: DailyClosingMovement[];
}

export interface PeriodExpenseCategoryRow {
  categoria: ExpenseCategory;
  pago: number;
  pendente: number;
  total: number;
}

export interface PeriodFinancialReport {
  startDate: string;
  endDate: string;
  salesCount: number;
  faturamentoPdvVendas: number;
  descontosConcedidos: number;
  ticketMedio: number;
  receitasManuaisPdv: number;
  outrasReceitas: number;
  faturamentoTotal: number;
  cmvVendas: number;
  lucroBruto: number;
  margemBrutaPct: number;
  despesasOperacionaisPagas: number;
  despesasOperacionaisPendentes: number;
  despesasOperacionaisTotal: number;
  fornecedoresPagos: number;
  fornecedoresPendentes: number;
  fornecedoresTotal: number;
  despesasTotaisPagas: number;
  despesasTotaisPendentes: number;
  despesasTotais: number;
  lucroLiquidoEstimado: number;
  margemLiquidaPct: number;
  entradasPagasCaixa: number;
  saidasPagasCaixa: number;
  saldoCaixaPeriodo: number;
  receitasPendentes: number;
  byPayment: Array<{ method: string; count: number; total: number }>;
  expensesByCategory: PeriodExpenseCategoryRow[];
  topProducts: Array<{
    productId: string;
    name: string;
    qty: number;
    revenue: number;
    cost: number;
  }>;
  estoqueCusto: number;
  estoqueVenda: number;
  periodTransactions: FinancialTransaction[];
}

const ALL_PAYMENT_METHODS: PaymentMethod[] = [
  'PIX',
  'Dinheiro',
  'Cartão de Débito',
  'Cartão de Crédito',
  'Outros',
];

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function toDateOnly(isoOrDate?: string): string {
  if (!isoOrDate) return '';
  return isoOrDate.split('T')[0];
}

function parseISODateDays(dateISO: string): number {
  const clean = toDateOnly(dateISO);
  const parts = clean.split('-').map((n) => parseInt(n, 10));
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) return 0;
  return Math.floor(Date.UTC(parts[0], parts[1] - 1, parts[2]) / 86_400_000);
}

export function getEffectiveTxDate(tx: FinancialTransaction): string {
  const raw = tx.status === 'PAGO' && tx.dataPagamento ? tx.dataPagamento : tx.dataVencimento;
  return toDateOnly(raw);
}

export function getPayableStatusMeta(
  tx: FinancialTransaction,
  referenceDateISO = getTodayISO()
): PayableStatusMeta {
  if (tx.status === 'PAGO') {
    return { urgency: 'PAGO', label: 'Pago', daysDiff: 0 };
  }
  const due = toDateOnly(tx.dataVencimento);
  const ref = toDateOnly(referenceDateISO);
  const diff = parseISODateDays(due) - parseISODateDays(ref);

  if (diff < 0) {
    return { urgency: 'VENCIDA', label: 'Vencida', daysDiff: diff };
  }
  if (diff === 0) {
    return { urgency: 'VENCE_HOJE', label: 'Vence hoje', daysDiff: 0 };
  }
  return { urgency: 'A_VENCER', label: 'A vencer', daysDiff: diff };
}

export function filterTransactions(
  transactions: FinancialTransaction[],
  criteria: TransactionFilterCriteria
): FinancialTransaction[] {
  const q = (criteria.search || '').trim().toLowerCase();
  const dateField = criteria.dateField || 'effective';

  return transactions.filter((tx) => {
    if (criteria.tipo && criteria.tipo !== 'ALL' && tx.tipo !== criteria.tipo) {
      return false;
    }
    if (criteria.status && criteria.status !== 'ALL' && tx.status !== criteria.status) {
      return false;
    }
    if (criteria.category && criteria.category !== 'ALL' && tx.categoria !== criteria.category) {
      return false;
    }

    const txDate =
      dateField === 'vencimento'
        ? toDateOnly(tx.dataVencimento)
        : dateField === 'pagamento'
          ? toDateOnly(tx.dataPagamento || tx.dataVencimento)
          : getEffectiveTxDate(tx);

    if (criteria.startDate && txDate < criteria.startDate) {
      return false;
    }
    if (criteria.endDate && txDate > criteria.endDate) {
      return false;
    }

    if (q) {
      const hitDesc = tx.descricao.toLowerCase().includes(q);
      const hitCat = tx.categoria.toLowerCase().includes(q);
      const hitPay = (tx.formaPagamento || '').toLowerCase().includes(q);
      const hitObs = (tx.observacao || '').toLowerCase().includes(q);
      if (!hitDesc && !hitCat && !hitPay && !hitObs) {
        return false;
      }
    }

    return true;
  });
}

/**
 * Garante que vendas concluídas no PDV e lançamentos vinculados por saleId nunca sejam duplicados.
 * Caso alguma venda concluída (ex: importada) ainda não possua lançamento financeiro, sintetiza uma entrada de caixa em memória.
 */
export function buildDeduplicatedCashTransactions(
  sales: Sale[],
  transactions: FinancialTransaction[]
): FinancialTransaction[] {
  const seenSaleIds = new Set<string>();
  const result: FinancialTransaction[] = [];

  for (const tx of transactions) {
    if (tx.saleId) {
      if (seenSaleIds.has(tx.saleId)) continue;
      seenSaleIds.add(tx.saleId);
    }
    result.push(tx);
  }

  for (const sale of sales) {
    if (sale.status !== 'CONCLUIDA') continue;
    if (seenSaleIds.has(sale.id)) continue;
    seenSaleIds.add(sale.id);
    const saleDate = toDateOnly(sale.createdAt);
    result.push({
      id: `virtual_sale_${sale.id}`,
      companyId: sale.companyId,
      userId: sale.userId,
      tipo: 'RECEITA',
      categoria: 'Vendas PDV',
      descricao: `Venda PDV #${sale.numero} — ${formatSalePaymentLabel(sale)}`,
      valor: sale.total,
      dataVencimento: saleDate,
      dataPagamento: saleDate,
      status: 'PAGO',
      formaPagamento: sale.formaPagamento,
      saleId: sale.id,
      createdAt: sale.createdAt,
    });
  }

  return result;
}

export function computeCashFlowSummary(
  transactions: FinancialTransaction[],
  period?: { startDate?: string; endDate?: string }
): CashFlowSummary {
  const scoped = filterTransactions(transactions, {
    startDate: period?.startDate,
    endDate: period?.endDate,
    dateField: 'effective',
  });

  let entradasPagas = 0;
  let saidasPagas = 0;
  let entradasPendentes = 0;
  let saidasPendentes = 0;

  const payMap = new Map<string, { entradas: number; saidas: number }>();
  const dayMap = new Map<string, { entradas: number; saidas: number }>();

  for (const tx of scoped) {
    const dayKey = getEffectiveTxDate(tx);
    if (tx.status === 'PAGO') {
      const pmKey = tx.formaPagamento || 'Não informado';
      const pmCurr = payMap.get(pmKey) || { entradas: 0, saidas: 0 };
      const dayCurr = dayMap.get(dayKey) || { entradas: 0, saidas: 0 };

      if (tx.tipo === 'RECEITA') {
        entradasPagas += tx.valor;
        pmCurr.entradas += tx.valor;
        dayCurr.entradas += tx.valor;
      } else {
        saidasPagas += tx.valor;
        pmCurr.saidas += tx.valor;
        dayCurr.saidas += tx.valor;
      }
      payMap.set(pmKey, pmCurr);
      dayMap.set(dayKey, dayCurr);
    } else if (tx.tipo === 'RECEITA') {
      entradasPendentes += tx.valor;
    } else {
      saidasPendentes += tx.valor;
    }
  }

  const saldoPeriodo = roundMoney(entradasPagas - saidasPagas);
  const saldoProjetado = roundMoney(
    entradasPagas + entradasPendentes - (saidasPagas + saidasPendentes)
  );

  const sortedDays = Array.from(dayMap.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  let running = 0;
  const dailySeries: CashFlowDayBucket[] = sortedDays.map(([dateISO, vals]) => {
    const entradas = roundMoney(vals.entradas);
    const saidas = roundMoney(vals.saidas);
    const saldoDia = roundMoney(entradas - saidas);
    running = roundMoney(running + saldoDia);
    return {
      dateISO,
      entradas,
      saidas,
      saldoDia,
      saldoAcumulado: running,
    };
  });

  const byPaymentMethod = Array.from(payMap.entries())
    .map(([method, vals]) => ({
      method,
      entradas: roundMoney(vals.entradas),
      saidas: roundMoney(vals.saidas),
      saldo: roundMoney(vals.entradas - vals.saidas),
    }))
    .sort((a, b) => b.entradas + b.saidas - (a.entradas + a.saidas));

  return {
    entradasPagas: roundMoney(entradasPagas),
    saidasPagas: roundMoney(saidasPagas),
    saldoPeriodo,
    entradasPendentes: roundMoney(entradasPendentes),
    saidasPendentes: roundMoney(saidasPendentes),
    saldoProjetado,
    byPaymentMethod,
    dailySeries,
  };
}

function computeSaleCMV(sale: Sale, productCostLookup: Map<string, number>): number {
  return sale.itens.reduce((acc, item) => {
    const unitCost =
      item.precoCustoUnitario > 0
        ? item.precoCustoUnitario
        : productCostLookup.get(item.productId) || 0;
    return acc + unitCost * item.quantidade;
  }, 0);
}

export function computeDailyClosing(params: {
  dateISO: string;
  sales: Sale[];
  transactions: FinancialTransaction[];
  products: Product[];
}): DailyClosingReport {
  const { dateISO, sales, transactions, products } = params;
  const productCostLookup = new Map(products.map((p) => [p.id, p.precoCusto]));

  const allValidSaleIds = new Set(
    sales.filter((s) => s.status === 'CONCLUIDA').map((s) => s.id)
  );
  const salesOnDay = sales.filter(
    (s) => s.status === 'CONCLUIDA' && toDateOnly(s.createdAt) === dateISO
  );

  let vendasSubtotal = 0;
  let vendasDescontos = 0;
  let vendasTotal = 0;
  let cmvVendas = 0;

  const pmTotals = new Map<
    PaymentMethod,
    { vendasCount: number; entradas: number; saidas: number }
  >(
    ALL_PAYMENT_METHODS.map((pm) => [pm, { vendasCount: 0, entradas: 0, saidas: 0 }])
  );

  const movements: DailyClosingMovement[] = [];

  for (const sale of salesOnDay) {
    vendasSubtotal += sale.subtotal;
    vendasDescontos += sale.desconto;
    vendasTotal += sale.total;
    cmvVendas += computeSaleCMV(sale, productCostLookup);

    const splits = getSalePaymentSplits(sale);
    const countedMethods = new Set<PaymentMethod>();
    for (const split of splits) {
      const pmEntry = pmTotals.get(split.formaPagamento) || {
        vendasCount: 0,
        entradas: 0,
        saidas: 0,
      };
      if (!countedMethods.has(split.formaPagamento)) {
        pmEntry.vendasCount += 1;
        countedMethods.add(split.formaPagamento);
      }
      pmEntry.entradas += split.valor;
      pmTotals.set(split.formaPagamento, pmEntry);
    }

    movements.push({
      id: sale.id,
      origem: 'PDV',
      tipo: 'RECEITA',
      categoria: 'Vendas PDV',
      descricao: `Venda PDV #${sale.numero} (${sale.itens.length} ${
        sale.itens.length === 1 ? 'item' : 'itens'
      })`,
      formaPagamento: formatSalePaymentLabel(sale),
      valor: sale.total,
      hora: sale.createdAt,
      saleId: sale.id,
    });
  }

  // Outras receitas pagas no dia (excluindo transações vinculadas a uma venda PDV já computada)
  let outrasEntradasPagas = 0;
  let despesasPagas = 0;

  for (const tx of transactions) {
    if (tx.status !== 'PAGO') continue;
    const paidDate = toDateOnly(tx.dataPagamento || tx.dataVencimento);
    if (paidDate !== dateISO) continue;

    // Evita duplicar venda PDV já contabilizada em salesOnDay ou em outra data
    if (tx.tipo === 'RECEITA' && tx.saleId && allValidSaleIds.has(tx.saleId)) {
      continue;
    }

    if (tx.tipo === 'RECEITA') {
      outrasEntradasPagas += tx.valor;
      if (tx.formaPagamento) {
        const pmEntry = pmTotals.get(tx.formaPagamento) || {
          vendasCount: 0,
          entradas: 0,
          saidas: 0,
        };
        pmEntry.entradas += tx.valor;
        pmTotals.set(tx.formaPagamento, pmEntry);
      }
    } else {
      despesasPagas += tx.valor;
      if (tx.formaPagamento) {
        const pmEntry = pmTotals.get(tx.formaPagamento) || {
          vendasCount: 0,
          entradas: 0,
          saidas: 0,
        };
        pmEntry.saidas += tx.valor;
        pmTotals.set(tx.formaPagamento, pmEntry);
      }
    }

    movements.push({
      id: tx.id,
      origem: 'MANUAL',
      tipo: tx.tipo,
      categoria: tx.categoria,
      descricao: tx.descricao,
      formaPagamento: tx.formaPagamento || 'Não informado',
      valor: tx.valor,
      hora: tx.createdAt,
    });
  }

  const contasVencendoHoje = transactions.filter(
    (tx) =>
      tx.tipo === 'DESPESA' &&
      tx.status === 'PENDENTE' &&
      toDateOnly(tx.dataVencimento) === dateISO
  );

  const totalEntradas = roundMoney(vendasTotal + outrasEntradasPagas);
  const totalSaidas = roundMoney(despesasPagas);

  movements.sort((a, b) => b.hora.localeCompare(a.hora));

  return {
    dateISO,
    vendasCount: salesOnDay.length,
    vendasSubtotal: roundMoney(vendasSubtotal),
    vendasDescontos: roundMoney(vendasDescontos),
    vendasTotal: roundMoney(vendasTotal),
    cmvVendas: roundMoney(cmvVendas),
    lucroBrutoVendas: roundMoney(vendasTotal - cmvVendas),
    outrasEntradasPagas: roundMoney(outrasEntradasPagas),
    totalEntradas,
    despesasPagas: totalSaidas,
    totalSaidas,
    saldoDia: roundMoney(totalEntradas - totalSaidas),
    byPaymentMethod: ALL_PAYMENT_METHODS.map((method) => {
      const e = pmTotals.get(method) || { vendasCount: 0, entradas: 0, saidas: 0 };
      return {
        method,
        vendasCount: e.vendasCount,
        entradas: roundMoney(e.entradas),
        saidas: roundMoney(e.saidas),
        saldo: roundMoney(e.entradas - e.saidas),
      };
    }),
    contasVencendoHoje,
    totalContasVencendoHoje: roundMoney(
      contasVencendoHoje.reduce((acc, t) => acc + t.valor, 0)
    ),
    movements,
  };
}

export function getMonthDateBounds(monthYYYYMM: string): { startDate: string; endDate: string } {
  const [yStr, mStr] = monthYYYYMM.split('-');
  const year = parseInt(yStr, 10);
  const month = parseInt(mStr, 10);
  if (Number.isNaN(year) || Number.isNaN(month) || month < 1 || month > 12) {
    const now = new Date();
    const y = now.getFullYear();
    const m = now.getMonth() + 1;
    const lastDay = new Date(y, m, 0).getDate();
    return {
      startDate: `${y}-${String(m).padStart(2, '0')}-01`,
      endDate: `${y}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`,
    };
  }
  const lastDay = new Date(year, month, 0).getDate();
  return {
    startDate: `${year}-${String(month).padStart(2, '0')}-01`,
    endDate: `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`,
  };
}

export function computePeriodFinancialReport(params: {
  startDate: string;
  endDate: string;
  sales: Sale[];
  transactions: FinancialTransaction[];
  products: Product[];
}): PeriodFinancialReport {
  const { startDate, endDate, sales, transactions, products } = params;
  const productCostLookup = new Map(products.map((p) => [p.id, p.precoCusto]));

  const allValidSaleIds = new Set(
    sales.filter((s) => s.status === 'CONCLUIDA').map((s) => s.id)
  );

  const periodSales = sales.filter((s) => {
    if (s.status !== 'CONCLUIDA') return false;
    const d = toDateOnly(s.createdAt);
    return (!startDate || d >= startDate) && (!endDate || d <= endDate);
  });

  const periodTransactions = filterTransactions(transactions, {
    startDate,
    endDate,
    dateField: 'effective',
  });

  // Faturamento PDV real (a partir das vendas concluídas — nunca duplicado pelos lançamentos saleId)
  let faturamentoPdvVendas = 0;
  let descontosConcedidos = 0;
  let cmvVendas = 0;

  const byPaymentMap = new Map<string, { count: number; total: number }>();
  const topProductsMap = new Map<
    string,
    { productId: string; name: string; qty: number; revenue: number; cost: number }
  >();

  for (const sale of periodSales) {
    faturamentoPdvVendas += sale.total;
    descontosConcedidos += sale.desconto;
    cmvVendas += computeSaleCMV(sale, productCostLookup);

    const splits = getSalePaymentSplits(sale);
    const countedMethods = new Set<string>();
    for (const split of splits) {
      const pmCurr = byPaymentMap.get(split.formaPagamento) || { count: 0, total: 0 };
      const incrementCount = countedMethods.has(split.formaPagamento) ? 0 : 1;
      countedMethods.add(split.formaPagamento);
      byPaymentMap.set(split.formaPagamento, {
        count: pmCurr.count + incrementCount,
        total: pmCurr.total + split.valor,
      });
    }

    for (const item of sale.itens) {
      const unitCost =
        item.precoCustoUnitario > 0
          ? item.precoCustoUnitario
          : productCostLookup.get(item.productId) || 0;
      const curr = topProductsMap.get(item.productId) || {
        productId: item.productId,
        name: item.productName,
        qty: 0,
        revenue: 0,
        cost: 0,
      };
      topProductsMap.set(item.productId, {
        productId: item.productId,
        name: item.productName,
        qty: curr.qty + item.quantidade,
        revenue: curr.revenue + item.subtotal,
        cost: curr.cost + unitCost * item.quantidade,
      });
    }
  }

  // Receitas e Despesas no período (com deduplicação de saleId)
  let receitasManuaisPdv = 0;
  let outrasReceitas = 0;
  let receitasPendentes = 0;
  let entradasPagasCaixa = faturamentoPdvVendas;

  let despesasOperacionaisPagas = 0;
  let despesasOperacionaisPendentes = 0;
  let fornecedoresPagos = 0;
  let fornecedoresPendentes = 0;

  const expCatMap = new Map<
    ExpenseCategory,
    { pago: number; pendente: number; total: number }
  >();

  for (const tx of periodTransactions) {
    if (tx.tipo === 'RECEITA') {
      // Vendas vinculadas a um saleId válido já foram contabilizadas em faturamentoPdvVendas
      if (tx.saleId && allValidSaleIds.has(tx.saleId)) {
        continue;
      }
      if (tx.status === 'PAGO') {
        entradasPagasCaixa += tx.valor;
        if (tx.categoria === 'Vendas PDV') {
          receitasManuaisPdv += tx.valor;
        } else {
          outrasReceitas += tx.valor;
        }
      } else {
        receitasPendentes += tx.valor;
      }
    } else {
      const currCat = expCatMap.get(tx.categoria) || { pago: 0, pendente: 0, total: 0 };
      if (tx.status === 'PAGO') {
        currCat.pago += tx.valor;
        if (tx.categoria === 'Fornecedores') {
          fornecedoresPagos += tx.valor;
        } else {
          despesasOperacionaisPagas += tx.valor;
        }
      } else {
        currCat.pendente += tx.valor;
        if (tx.categoria === 'Fornecedores') {
          fornecedoresPendentes += tx.valor;
        } else {
          despesasOperacionaisPendentes += tx.valor;
        }
      }
      currCat.total += tx.valor;
      expCatMap.set(tx.categoria, currCat);
    }
  }

  const faturamentoTotal = roundMoney(
    faturamentoPdvVendas + receitasManuaisPdv + outrasReceitas
  );
  const lucroBruto = roundMoney(faturamentoTotal - cmvVendas);
  const margemBrutaPct =
    faturamentoTotal > 0 ? roundMoney((lucroBruto / faturamentoTotal) * 100) : 0;

  const despesasOperacionaisTotal = roundMoney(
    despesasOperacionaisPagas + despesasOperacionaisPendentes
  );
  const fornecedoresTotal = roundMoney(fornecedoresPagos + fornecedoresPendentes);
  const despesasTotaisPagas = roundMoney(despesasOperacionaisPagas + fornecedoresPagos);
  const despesasTotaisPendentes = roundMoney(
    despesasOperacionaisPendentes + fornecedoresPendentes
  );
  const despesasTotais = roundMoney(despesasTotaisPagas + despesasTotaisPendentes);

  // Lucro Líquido Estimado diferencia claramente faturamento, lucro bruto (- CMV) e lucro líquido (- despesas operacionais).
  // Compras de Fornecedores compõem o caixa/reposição para não duplicar o CMV já apurado nos itens vendidos.
  const lucroLiquidoEstimado = roundMoney(lucroBruto - despesasOperacionaisTotal);
  const margemLiquidaPct =
    faturamentoTotal > 0 ? roundMoney((lucroLiquidoEstimado / faturamentoTotal) * 100) : 0;

  const saldoCaixaPeriodo = roundMoney(entradasPagasCaixa - despesasTotaisPagas);

  const activeProducts = products.filter((p) => p.ativo !== false);
  const estoqueCusto = roundMoney(
    activeProducts.reduce((acc, p) => acc + p.precoCusto * p.estoqueAtual, 0)
  );
  const estoqueVenda = roundMoney(
    activeProducts.reduce((acc, p) => acc + p.precoVenda * p.estoqueAtual, 0)
  );

  return {
    startDate,
    endDate,
    salesCount: periodSales.length,
    faturamentoPdvVendas: roundMoney(faturamentoPdvVendas),
    descontosConcedidos: roundMoney(descontosConcedidos),
    ticketMedio:
      periodSales.length > 0 ? roundMoney(faturamentoPdvVendas / periodSales.length) : 0,
    receitasManuaisPdv: roundMoney(receitasManuaisPdv),
    outrasReceitas: roundMoney(outrasReceitas),
    faturamentoTotal,
    cmvVendas: roundMoney(cmvVendas),
    lucroBruto,
    margemBrutaPct,
    despesasOperacionaisPagas: roundMoney(despesasOperacionaisPagas),
    despesasOperacionaisPendentes: roundMoney(despesasOperacionaisPendentes),
    despesasOperacionaisTotal,
    fornecedoresPagos: roundMoney(fornecedoresPagos),
    fornecedoresPendentes: roundMoney(fornecedoresPendentes),
    fornecedoresTotal,
    despesasTotaisPagas,
    despesasTotaisPendentes,
    despesasTotais,
    lucroLiquidoEstimado,
    margemLiquidaPct,
    entradasPagasCaixa: roundMoney(entradasPagasCaixa),
    saidasPagasCaixa: despesasTotaisPagas,
    saldoCaixaPeriodo,
    receitasPendentes: roundMoney(receitasPendentes),
    byPayment: Array.from(byPaymentMap.entries())
      .map(([method, info]) => ({
        method,
        count: info.count,
        total: roundMoney(info.total),
      }))
      .sort((a, b) => b.total - a.total),
    expensesByCategory: Array.from(expCatMap.entries())
      .map(([categoria, vals]) => ({
        categoria,
        pago: roundMoney(vals.pago),
        pendente: roundMoney(vals.pendente),
        total: roundMoney(vals.total),
      }))
      .sort((a, b) => b.total - a.total),
    topProducts: Array.from(topProductsMap.values())
      .map((p) => ({
        ...p,
        qty: roundQuantity(p.qty),
        revenue: roundMoney(p.revenue),
        cost: roundMoney(p.cost),
      }))
      .sort((a, b) => b.revenue - a.revenue),
    estoqueCusto,
    estoqueVenda,
    periodTransactions,
  };
}

export function computeMonthlyFinancialReport(params: {
  monthYYYYMM: string;
  sales: Sale[];
  transactions: FinancialTransaction[];
  products: Product[];
}): PeriodFinancialReport {
  const { startDate, endDate } = getMonthDateBounds(params.monthYYYYMM);
  return computePeriodFinancialReport({
    startDate,
    endDate,
    sales: params.sales,
    transactions: params.transactions,
    products: params.products,
  });
}
