import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowDownRight,
  ArrowUpRight,
  Calendar,
  Check,
  Clock,
  Download,
  Edit3,
  FileText,
  Filter,
  Plus,
  Receipt,
  Search,
  Trash2,
  TrendingUp,
  Wallet,
  X,
} from 'lucide-react';
import { useGestao } from '../context/GestaoContext';
import {
  ExpenseCategory,
  FinancialTransaction,
  PaymentMethod,
  TransactionStatus,
  TransactionType,
} from '../types/domain';
import {
  buildDeduplicatedCashTransactions,
  computeCashFlowSummary,
  computeDailyClosing,
  computeMonthlyFinancialReport,
  filterTransactions,
  getPayableStatusMeta,
} from '../utils/financeMetrics';
import {
  exportRowsToCSV,
  formatCurrency,
  formatDate,
  formatDateTime,
  getOffsetDateISO,
  getTodayISO,
  parseDecimalInput,
  roundMoney,
} from '../utils/formatters';

type FinanceTab = 'fluxo' | 'pagar' | 'fechamento' | 'mensal';
type PeriodPreset = 'today' | '7d' | 'month' | 'all' | 'custom';
type PayableFilter = 'OPEN' | 'OVERDUE' | 'ALL' | 'PAID';

const EXPENSE_CATEGORIES: ExpenseCategory[] = [
  'Fornecedores',
  'Aluguel',
  'Energia e Água',
  'Folha Salarial',
  'Impostos',
  'Manutenção',
  'Embalagens',
  'Fretes e Entregas',
  'Outros',
];

const REVENUE_CATEGORIES: ExpenseCategory[] = [
  'Vendas PDV',
  'Outras Receitas',
  'Outros',
];

const ALL_CATEGORIES: ExpenseCategory[] = [
  ...EXPENSE_CATEGORIES,
  'Vendas PDV',
  'Outras Receitas',
];

const PAYMENT_METHODS: PaymentMethod[] = [
  'PIX',
  'Dinheiro',
  'Cartão de Débito',
  'Cartão de Crédito',
];

export const FinanceScreen: React.FC = () => {
  const {
    activeCompany,
    activeTheme,
    companyProducts,
    companySales,
    companyTransactions,
    currentPermissions,
    addTransaction,
    updateTransaction,
    settleTransaction,
    toggleTransactionStatus,
    deleteTransaction,
  } = useGestao();

  const canManageFinance = Boolean(currentPermissions.gerenciarFinanceiro);

  const todayISO = getTodayISO();
  const currentMonth = todayISO.slice(0, 7);

  const [activeTab, setActiveTab] = useState<FinanceTab>('fluxo');

  // Filtros do Fluxo de Caixa e Histórico
  const [periodPreset, setPeriodPreset] = useState<PeriodPreset>('month');
  const [customStart, setCustomStart] = useState(getOffsetDateISO(-29));
  const [customEnd, setCustomEnd] = useState(todayISO);
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | ExpenseCategory>('ALL');
  const [typeFilter, setTypeFilter] = useState<'ALL' | TransactionType>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | TransactionStatus>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  // Filtro de Contas a Pagar
  const [payableFilter, setPayableFilter] = useState<PayableFilter>('OPEN');
  const [payableCategory, setPayableCategory] = useState<'ALL' | ExpenseCategory>('ALL');
  const [payableSearch, setPayableSearch] = useState('');

  // Fechamento Diário & Relatório Mensal
  const [closingDate, setClosingDate] = useState(todayISO);
  const [selectedMonth, setSelectedMonth] = useState(currentMonth);

  // Modal Cadastro / Edição de Despesa ou Receita
  const [modalOpen, setModalOpen] = useState(false);
  const [editingTxId, setEditingTxId] = useState<string | null>(null);
  const [formTipo, setFormTipo] = useState<TransactionType>('DESPESA');
  const [formCategoria, setFormCategoria] = useState<ExpenseCategory>('Fornecedores');
  const [formDescricao, setFormDescricao] = useState('');
  const [formValor, setFormValor] = useState('');
  const [formDataVencimento, setFormDataVencimento] = useState(todayISO);
  const [formDataPagamento, setFormDataPagamento] = useState(todayISO);
  const [formStatus, setFormStatus] = useState<TransactionStatus>('PAGO');
  const [formPagamento, setFormPagamento] = useState<PaymentMethod>('PIX');
  const [formObservacao, setFormObservacao] = useState('');
  const [modalError, setModalError] = useState<string | null>(null);

  // Modal Baixa Rápida de Conta Pendente
  const [settleTarget, setSettleTarget] = useState<FinancialTransaction | null>(null);
  const [settleMethod, setSettleMethod] = useState<PaymentMethod>('PIX');
  const [settleDate, setSettleDate] = useState(todayISO);
  const [settleError, setSettleError] = useState<string | null>(null);
  const [financeFeedback, setFinanceFeedback] = useState<{
    type: 'error' | 'success';
    text: string;
  } | null>(null);

  // Base de transações deduplicada por saleId (protege contra dupla contagem com vendas do PDV)
  const cashTransactions = useMemo(
    () => buildDeduplicatedCashTransactions(companySales, companyTransactions),
    [companySales, companyTransactions]
  );

  // Intervalo de datas resolvido para o Fluxo de Caixa
  const dateRange = useMemo(() => {
    if (periodPreset === 'today') {
      return { startDate: todayISO, endDate: todayISO };
    }
    if (periodPreset === '7d') {
      return { startDate: getOffsetDateISO(-6), endDate: todayISO };
    }
    if (periodPreset === 'month') {
      return { startDate: `${currentMonth}-01`, endDate: `${currentMonth}-31` };
    }
    if (periodPreset === 'custom') {
      return {
        startDate: customStart || undefined,
        endDate: customEnd || undefined,
      };
    }
    return { startDate: undefined, endDate: undefined };
  }, [periodPreset, todayISO, currentMonth, customStart, customEnd]);

  const cashFlowSummary = useMemo(
    () => computeCashFlowSummary(cashTransactions, dateRange),
    [cashTransactions, dateRange]
  );

  const filteredHistory = useMemo(
    () =>
      filterTransactions(cashTransactions, {
        startDate: dateRange.startDate,
        endDate: dateRange.endDate,
        category: categoryFilter,
        tipo: typeFilter,
        status: statusFilter,
        search: searchQuery,
        dateField: 'effective',
      }),
    [cashTransactions, dateRange, categoryFilter, typeFilter, statusFilter, searchQuery]
  );

  // Contas a Pagar (exclusivo DESPESA)
  const payablesMetrics = useMemo(() => {
    const allPayables = companyTransactions.filter((t) => t.tipo === 'DESPESA');
    let vencido = 0;
    let vencidoCount = 0;
    let venceHoje = 0;
    let venceHojeCount = 0;
    let aVencer = 0;
    let aVencerCount = 0;
    let pagoTotal = 0;

    for (const tx of allPayables) {
      const meta = getPayableStatusMeta(tx, todayISO);
      if (meta.urgency === 'PAGO') {
        pagoTotal += tx.valor;
      } else if (meta.urgency === 'VENCIDA') {
        vencido += tx.valor;
        vencidoCount += 1;
      } else if (meta.urgency === 'VENCE_HOJE') {
        venceHoje += tx.valor;
        venceHojeCount += 1;
      } else {
        aVencer += tx.valor;
        aVencerCount += 1;
      }
    }

    const q = payableSearch.trim().toLowerCase();
    const filteredList = allPayables
      .filter((tx) => {
        const meta = getPayableStatusMeta(tx, todayISO);
        if (payableFilter === 'OPEN' && tx.status !== 'PENDENTE') return false;
        if (payableFilter === 'OVERDUE' && meta.urgency !== 'VENCIDA') return false;
        if (payableFilter === 'PAID' && tx.status !== 'PAGO') return false;
        if (payableCategory !== 'ALL' && tx.categoria !== payableCategory) return false;
        if (
          q &&
          !tx.descricao.toLowerCase().includes(q) &&
          !tx.categoria.toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        // Pendentes ordenados por vencimento mais próximo primeiro; pagos por pagamento mais recente
        if (a.status !== b.status) return a.status === 'PENDENTE' ? -1 : 1;
        if (a.status === 'PENDENTE') {
          return a.dataVencimento.localeCompare(b.dataVencimento);
        }
        return (b.dataPagamento || b.dataVencimento).localeCompare(
          a.dataPagamento || a.dataVencimento
        );
      });

    return {
      vencido,
      vencidoCount,
      venceHoje,
      venceHojeCount,
      aVencer,
      aVencerCount,
      totalPendente: vencido + venceHoje + aVencer,
      pagoTotal,
      list: filteredList,
    };
  }, [companyTransactions, todayISO, payableFilter, payableCategory, payableSearch]);

  // Fechamento Diário
  const dailyClosing = useMemo(
    () =>
      computeDailyClosing({
        dateISO: closingDate,
        sales: companySales,
        transactions: companyTransactions,
        products: companyProducts,
      }),
    [closingDate, companySales, companyTransactions, companyProducts]
  );

  // Relatório Mensal (DRE + Fluxo)
  const monthlyReport = useMemo(
    () =>
      computeMonthlyFinancialReport({
        monthYYYYMM: selectedMonth,
        sales: companySales,
        transactions: companyTransactions,
        products: companyProducts,
      }),
    [selectedMonth, companySales, companyTransactions, companyProducts]
  );

  const openNewModal = (
    defaultType: TransactionType,
    defaultStatus: TransactionStatus = 'PAGO'
  ) => {
    setEditingTxId(null);
    setModalError(null);
    setFormTipo(defaultType);
    setFormCategoria(defaultType === 'DESPESA' ? 'Fornecedores' : 'Outras Receitas');
    setFormDescricao('');
    setFormValor('');
    setFormDataVencimento(todayISO);
    setFormDataPagamento(todayISO);
    setFormStatus(defaultStatus);
    setFormPagamento('PIX');
    setFormObservacao('');
    setModalOpen(true);
  };

  const openEditModal = (tx: FinancialTransaction) => {
    setEditingTxId(tx.id);
    setModalError(null);
    setFormTipo(tx.tipo);
    setFormCategoria(tx.categoria);
    setFormDescricao(tx.descricao);
    setFormValor(tx.valor.toFixed(2));
    setFormDataVencimento(tx.dataVencimento.split('T')[0]);
    setFormDataPagamento((tx.dataPagamento || todayISO).split('T')[0]);
    setFormStatus(tx.status);
    setFormPagamento(tx.formaPagamento || 'PIX');
    setFormObservacao(tx.observacao || '');
    setModalOpen(true);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    setModalError(null);
    const valor = roundMoney(parseDecimalInput(formValor));
    if (!formDescricao.trim() || Number.isNaN(valor) || valor <= 0) {
      setModalError('Informe uma descrição e um valor maior que zero.');
      return;
    }

    const payload = {
      tipo: formTipo,
      categoria: formCategoria,
      descricao: formDescricao.trim(),
      valor,
      dataVencimento: formDataVencimento,
      dataPagamento: formStatus === 'PAGO' ? formDataPagamento || formDataVencimento : undefined,
      status: formStatus,
      formaPagamento: formStatus === 'PAGO' ? formPagamento : undefined,
      observacao: formObservacao.trim() || undefined,
    };

    if (editingTxId) {
      const res = updateTransaction(editingTxId, payload);
      if (!res.ok) {
        setModalError(res.error || 'Não foi possível salvar as alterações.');
        return;
      }
      setFinanceFeedback({
        type: 'success',
        text: `Lançamento "${payload.descricao}" atualizado com sucesso.`,
      });
    } else {
      const res = addTransaction(payload);
      if (!res.ok) {
        setModalError(res.error || 'Não foi possível registrar o lançamento.');
        return;
      }
      setFinanceFeedback({
        type: 'success',
        text: `Lançamento "${payload.descricao}" salvo com sucesso.`,
      });
    }
    setModalOpen(false);
  };

  const openSettleModal = (tx: FinancialTransaction) => {
    setSettleTarget(tx);
    setSettleError(null);
    setSettleMethod(tx.formaPagamento || 'PIX');
    setSettleDate(todayISO);
  };

  const handleConfirmSettle = (e: React.FormEvent) => {
    e.preventDefault();
    if (!settleTarget) return;
    setSettleError(null);
    const res = settleTransaction(settleTarget.id, settleMethod, settleDate || todayISO);
    if (!res.ok) {
      setSettleError(res.error || 'Não foi possível confirmar a baixa.');
      return;
    }
    setFinanceFeedback({
      type: 'success',
      text: `Baixa registrada para "${settleTarget.descricao}".`,
    });
    setSettleTarget(null);
  };

  const handleToggleStatus = (txId: string) => {
    const res = toggleTransactionStatus(txId);
    if (!res.ok) {
      setFinanceFeedback({
        type: 'error',
        text: res.error || 'Não foi possível alterar o status do lançamento.',
      });
    }
  };

  const handleDeleteTransaction = (txId: string) => {
    const res = deleteTransaction(txId);
    if (!res.ok) {
      setFinanceFeedback({
        type: 'error',
        text: res.error || 'Não foi possível excluir o lançamento.',
      });
      return;
    }
    setFinanceFeedback({
      type: 'success',
      text: 'Lançamento financeiro removido.',
    });
  };

  const handleExportHistoryCSV = () => {
    const headers = [
      'Data Efetiva',
      'Vencimento',
      'Pagamento',
      'Tipo',
      'Categoria',
      'Descricao',
      'Forma Pagamento',
      'Status',
      'Origem',
      'Valor',
    ];
    const rows = filteredHistory.map((t) => [
      t.status === 'PAGO' ? t.dataPagamento || t.dataVencimento : t.dataVencimento,
      t.dataVencimento,
      t.dataPagamento || '',
      t.tipo,
      t.categoria,
      t.descricao,
      t.formaPagamento || '',
      t.status,
      t.saleId ? 'PDV' : 'Manual',
      t.valor.toFixed(2).replace('.', ','),
    ]);
    exportRowsToCSV(
      `avanty-financeiro-${activeCompany.nomeFantasia.toLowerCase().replace(/\s+/g, '-')}.csv`,
      headers,
      rows
    );
  };

  const handleExportMonthlyCSV = () => {
    const headers = ['Indicador', 'Valor'];
    const rows: (string | number)[][] = [
      ['Empresa', activeTheme.nomeComercial],
      ['Mês de Referência', selectedMonth],
      ['Vendas PDV (Qtd)', monthlyReport.salesCount],
      ['Faturamento Vendas PDV', monthlyReport.faturamentoPdvVendas.toFixed(2).replace('.', ',')],
      ['Receitas Manuais / Outras', (monthlyReport.receitasManuaisPdv + monthlyReport.outrasReceitas).toFixed(2).replace('.', ',')],
      ['Faturamento Bruto Total', monthlyReport.faturamentoTotal.toFixed(2).replace('.', ',')],
      ['Custos das Mercadorias Vendidas (CMV)', monthlyReport.cmvVendas.toFixed(2).replace('.', ',')],
      ['Lucro Bruto Estimado', monthlyReport.lucroBruto.toFixed(2).replace('.', ',')],
      ['Despesas Operacionais do Mês', monthlyReport.despesasOperacionaisTotal.toFixed(2).replace('.', ',')],
      ['Compras / Fornecedores (Caixa)', monthlyReport.fornecedoresTotal.toFixed(2).replace('.', ',')],
      ['Lucro Líquido Estimado (DRE)', monthlyReport.lucroLiquidoEstimado.toFixed(2).replace('.', ',')],
      ['Saldo de Caixa Realizado no Mês', monthlyReport.saldoCaixaPeriodo.toFixed(2).replace('.', ',')],
    ];
    exportRowsToCSV(
      `avanty-fechamento-mensal-${selectedMonth}-${activeCompany.nomeFantasia
        .toLowerCase()
        .replace(/\s+/g, '-')}.csv`,
      headers,
      rows
    );
  };

  const tabs: Array<{ id: FinanceTab; label: string; icon: React.ComponentType<{ className?: string }>; badge?: number }> = [
    { id: 'fluxo', label: 'Fluxo de Caixa', icon: Wallet },
    {
      id: 'pagar',
      label: 'Contas a Pagar',
      icon: Clock,
      badge: payablesMetrics.vencidoCount + payablesMetrics.venceHojeCount,
    },
    { id: 'fechamento', label: 'Fechamento Diário', icon: Receipt },
    { id: 'mensal', label: 'Relatório Mensal', icon: TrendingUp },
  ];

  return (
    <div className="space-y-5">
      {/* Cabeçalho do Módulo e Navegação por Subtelas */}
      <section
        className="bg-white border rounded-xl p-4 sm:p-5 space-y-4"
        style={{ borderColor: 'var(--brand-border)' }}
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="font-display text-lg font-bold text-[var(--brand-text)]">
                Financeiro · {activeTheme.nomeComercial}
              </h2>
            </div>
            <p className="text-xs text-[var(--brand-muted)] mt-0.5">
              Fluxo de caixa, contas a pagar, fechamento diário e apuração de lucro isolados por empresa.
            </p>
          </div>

          {canManageFinance && (
            <div className="grid grid-cols-1 min-[420px]:grid-cols-3 sm:flex sm:flex-wrap items-center gap-2 shrink-0 w-full sm:w-auto">
              <button
                type="button"
                onClick={() => openNewModal('DESPESA', 'PAGO')}
                className="min-h-[44px] px-3.5 rounded-lg text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap border transition-opacity hover:opacity-95"
                style={{
                  backgroundColor: 'var(--brand-banner-bg)',
                  color: 'var(--brand-banner-text)',
                  borderColor: 'var(--brand-accent)',
                }}
              >
                <Plus className="w-4 h-4 shrink-0" />
                <span>Nova Despesa</span>
              </button>
              <button
                type="button"
                onClick={() => openNewModal('DESPESA', 'PENDENTE')}
                className="min-h-[44px] px-3.5 rounded-lg text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap border border-slate-300 bg-white text-[var(--brand-text)] hover:bg-slate-50"
              >
                <Clock className="w-4 h-4 text-amber-600 shrink-0" />
                <span>Conta a Pagar</span>
              </button>
              <button
                type="button"
                onClick={() => openNewModal('RECEITA', 'PAGO')}
                className="min-h-[44px] px-3.5 rounded-lg text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap transition-opacity hover:opacity-95"
                style={{
                  backgroundColor: 'var(--brand-primary)',
                  color: 'var(--brand-on-primary)',
                }}
              >
                <Plus className="w-4 h-4 shrink-0" />
                <span>Nova Receita</span>
              </button>
            </div>
          )}
        </div>

        {/* Sub-abas */}
        <div
          className="flex items-center gap-1.5 overflow-x-auto p-1 rounded-lg border"
          style={{
            backgroundColor: 'var(--brand-soft)',
            borderColor: 'var(--brand-border)',
          }}
        >
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`min-h-[40px] px-3.5 py-1.5 rounded-md text-xs sm:text-sm font-semibold flex items-center gap-2 whitespace-nowrap transition-colors ${
                  active
                    ? 'bg-white text-[var(--brand-text)] shadow-xs'
                    : 'text-[var(--brand-muted)] hover:text-[var(--brand-text)]'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{tab.label}</span>
                {typeof tab.badge === 'number' && tab.badge > 0 && (
                  <span
                    className="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold text-white bg-rose-600"
                    title="Contas vencidas ou vencendo hoje"
                  >
                    {tab.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </section>

      {financeFeedback && (
        <div
          className={`p-3.5 rounded-xl border text-sm flex items-center justify-between gap-3 ${
            financeFeedback.type === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-800'
              : 'bg-[var(--brand-soft)] border-[var(--brand-border)] text-[var(--brand-text)]'
          }`}
        >
          <span>{financeFeedback.text}</span>
          <button
            type="button"
            onClick={() => setFinanceFeedback(null)}
            className="text-xs font-semibold opacity-80 hover:opacity-100 shrink-0"
          >
            Fechar
          </button>
        </div>
      )}

      {/* ================================================================== */}
      {/* ABA 1: FLUXO DE CAIXA E HISTÓRICO DE MOVIMENTAÇÕES                 */}
      {/* ================================================================== */}
      {activeTab === 'fluxo' && (
        <div className="space-y-5">
          {/* Cards de Resumo do Período */}
          <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-[var(--brand-border)] rounded-xl p-4 sm:p-5">
              <div className="flex items-center justify-between text-xs font-medium text-[var(--brand-muted)]">
                <span>Entradas no Período</span>
                <span className="w-7 h-7 rounded-md bg-[#F4B6C8]/45 border border-[#F4B6C8] flex items-center justify-center text-[#6D1739] shrink-0">
                  <ArrowUpRight className="w-4 h-4" />
                </span>
              </div>
              <p className="font-mono text-2xl font-bold text-[#8B1E47] mt-2 tabular-nums">
                {formatCurrency(cashFlowSummary.entradasPagas)}
              </p>
              <p className="text-[11px] text-[var(--brand-muted)] mt-1">
                Vendas PDV + receitas recebidas
              </p>
            </div>

            <div className="bg-white border border-[var(--brand-border)] rounded-xl p-4 sm:p-5">
              <div className="flex items-center justify-between text-xs font-medium text-[var(--brand-muted)]">
                <span>Saídas Pagas no Período</span>
                <ArrowDownRight className="w-4 h-4 text-rose-600" />
              </div>
              <p className="font-mono text-2xl font-bold text-rose-700 mt-2 tabular-nums">
                {formatCurrency(cashFlowSummary.saidasPagas)}
              </p>
              <p className="text-[11px] text-[var(--brand-muted)] mt-1">
                Despesas e compras quitadas
              </p>
            </div>

            <div className="bg-white border border-[var(--brand-border)] rounded-xl p-4 sm:p-5">
              <div className="flex items-center justify-between text-xs font-medium text-[var(--brand-muted)]">
                <span>Saldo de Caixa do Período</span>
                <Wallet className="w-4 h-4" style={{ color: 'var(--brand-primary)' }} />
              </div>
              <p
                className={`font-mono text-2xl font-bold mt-2 tabular-nums ${
                  cashFlowSummary.saldoPeriodo >= 0 ? 'text-[var(--brand-text)]' : 'text-rose-700'
                }`}
              >
                {formatCurrency(cashFlowSummary.saldoPeriodo)}
              </p>
              <p className="text-[11px] text-[var(--brand-muted)] mt-1">
                Entradas efetivas menos saídas pagas
              </p>
            </div>

            <div className="bg-white border border-[var(--brand-border)] rounded-xl p-4 sm:p-5">
              <div className="flex items-center justify-between text-xs font-medium text-[var(--brand-muted)]">
                <span>Contas Pendentes</span>
                <Clock className="w-4 h-4 text-amber-600" />
              </div>
              <p className="font-mono text-lg font-bold text-amber-700 mt-2 tabular-nums">
                A pagar: {formatCurrency(cashFlowSummary.saidasPendentes)}
              </p>
              <p className="font-mono text-xs text-[var(--brand-muted)] mt-0.5 tabular-nums">
                Saldo projetado: {formatCurrency(cashFlowSummary.saldoProjetado)}
              </p>
            </div>
          </section>

          {/* Resumo Diário do Fluxo de Caixa (Entradas vs Saídas por Dia) */}
          {cashFlowSummary.dailySeries.length > 0 && (
            <section className="bg-white border border-[var(--brand-border)] rounded-xl p-4 sm:p-5">
              <div className="flex items-center justify-between gap-2 mb-3">
                <div>
                  <h3 className="font-display text-sm sm:text-base font-bold text-[var(--brand-text)]">
                    Evolução Diária do Fluxo de Caixa
                  </h3>
                  <p className="text-xs text-[var(--brand-muted)]">
                    Entradas, saídas e saldo acumulado por dia dentro do período filtrado
                  </p>
                </div>
              </div>
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs sm:text-sm">
                  <thead>
                    <tr
                      className="border-b border-[var(--brand-border)] text-xs font-semibold text-[var(--brand-muted)]"
                      style={{ backgroundColor: 'var(--brand-bg)' }}
                    >
                      <th className="py-2.5 px-3">Data</th>
                      <th className="py-2.5 px-3 text-right">Entradas</th>
                      <th className="py-2.5 px-3 text-right">Saídas</th>
                      <th className="py-2.5 px-3 text-right">Saldo do Dia</th>
                      <th className="py-2.5 px-3 text-right">Saldo Acumulado</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {cashFlowSummary.dailySeries
                      .slice()
                      .reverse()
                      .slice(0, 10)
                      .map((row) => (
                        <tr key={row.dateISO} className="hover:bg-slate-50/70">
                          <td className="py-2.5 px-3 font-mono text-xs text-[var(--brand-text)] whitespace-nowrap">
                            {formatDate(row.dateISO)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-semibold text-[#8B1E47] tabular-nums">
                            +{formatCurrency(row.entradas)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-semibold text-rose-700 tabular-nums">
                            -{formatCurrency(row.saidas)}
                          </td>
                          <td
                            className={`py-2.5 px-3 text-right font-mono font-bold tabular-nums ${
                              row.saldoDia >= 0 ? 'text-[var(--brand-text)]' : 'text-rose-700'
                            }`}
                          >
                            {formatCurrency(row.saldoDia)}
                          </td>
                          <td
                            className={`py-2.5 px-3 text-right font-mono font-bold tabular-nums ${
                              row.saldoAcumulado >= 0 ? 'text-[#8B1E47]' : 'text-rose-700'
                            }`}
                          >
                            {formatCurrency(row.saldoAcumulado)}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>

              <div className="md:hidden divide-y divide-slate-100">
                {cashFlowSummary.dailySeries
                  .slice()
                  .reverse()
                  .slice(0, 10)
                  .map((row) => (
                    <div key={row.dateISO} className="py-3 space-y-1.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-bold text-[var(--brand-text)]">
                          {formatDate(row.dateISO)}
                        </span>
                        <span
                          className={`font-mono font-bold tabular-nums ${
                            row.saldoAcumulado >= 0 ? 'text-[#8B1E47]' : 'text-rose-700'
                          }`}
                        >
                          Acum.: {formatCurrency(row.saldoAcumulado)}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 font-mono tabular-nums">
                        <span className="text-[#8B1E47] font-semibold">
                          +{formatCurrency(row.entradas)}
                        </span>
                        <span className="text-rose-700 font-semibold">
                          -{formatCurrency(row.saidas)}
                        </span>
                        <span
                          className={`font-bold ${
                            row.saldoDia >= 0 ? 'text-[var(--brand-text)]' : 'text-rose-700'
                          }`}
                        >
                          Dia: {formatCurrency(row.saldoDia)}
                        </span>
                      </div>
                    </div>
                  ))}
              </div>
            </section>
          )}

          {/* Barra de Filtros por Período, Categoria, Tipo e Status */}
          <section className="bg-white border border-[var(--brand-border)] rounded-xl p-4 space-y-3">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-semibold text-[var(--brand-muted)] flex items-center gap-1 mr-1">
                  <Calendar className="w-3.5 h-3.5" />
                  Período:
                </span>
                {(
                  [
                    { id: 'today', label: 'Hoje' },
                    { id: '7d', label: '7 dias' },
                    { id: 'month', label: 'Este mês' },
                    { id: 'all', label: 'Tudo' },
                    { id: 'custom', label: 'Personalizado' },
                  ] as const
                ).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setPeriodPreset(p.id)}
                    className={`min-h-[36px] px-3 rounded-md text-xs font-semibold transition-colors ${
                      periodPreset === p.id
                        ? ''
                        : 'bg-slate-100 text-slate-600 hover:text-[var(--brand-text)]'
                    }`}
                    style={
                      periodPreset === p.id
                        ? {
                            backgroundColor: 'var(--brand-primary)',
                            color: 'var(--brand-on-primary)',
                          }
                        : undefined
                    }
                  >
                    {p.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={handleExportHistoryCSV}
                className="min-h-[38px] px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-[var(--brand-text)] flex items-center gap-1.5 self-start lg:self-auto"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Exportar Histórico CSV</span>
              </button>
            </div>

            {periodPreset === 'custom' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div>
                  <label className="block text-[11px] font-semibold text-[var(--brand-muted)] mb-1">
                    Data Inicial
                  </label>
                  <input
                    type="date"
                    value={customStart}
                    onChange={(e) => setCustomStart(e.target.value)}
                    className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[var(--brand-muted)] mb-1">
                    Data Final
                  </label>
                  <input
                    type="date"
                    value={customEnd}
                    onChange={(e) => setCustomEnd(e.target.value)}
                    className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 font-mono text-sm"
                  />
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
              <div className="relative sm:col-span-2 lg:col-span-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Buscar descrição ou pagamento..."
                  className="w-full min-h-[40px] pl-9 pr-3 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]"
                />
              </div>

              <div className="relative">
                <Filter className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <select
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value as 'ALL' | ExpenseCategory)}
                  aria-label="Filtrar por categoria"
                  className="w-full min-h-[40px] pl-8 pr-3 rounded-lg border border-slate-300 bg-white text-sm"
                >
                  <option value="ALL">Todas as Categorias</option>
                  {ALL_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>

              <select
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value as 'ALL' | TransactionType)}
                aria-label="Filtrar por tipo"
                className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 bg-white text-sm"
              >
                <option value="ALL">Todos os Tipos</option>
                <option value="RECEITA">Somente Entradas (+)</option>
                <option value="DESPESA">Somente Saídas (-)</option>
              </select>

              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as 'ALL' | TransactionStatus)}
                aria-label="Filtrar por situação"
                className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 bg-white text-sm"
              >
                <option value="ALL">Todas as Situações</option>
                <option value="PAGO">Pagos / Recebidos</option>
                <option value="PENDENTE">Pendentes</option>
              </select>
            </div>
          </section>

          {/* Histórico Completo de Movimentações Financeiras */}
          <section className="bg-white border border-[var(--brand-border)] rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-[var(--brand-border)] flex items-center justify-between">
              <h3 className="font-display text-sm sm:text-base font-bold text-[var(--brand-text)]">
                Histórico de Movimentações Financeiras
              </h3>
              <span className="text-xs font-mono text-[var(--brand-muted)]">
                {filteredHistory.length}{' '}
                {filteredHistory.length === 1 ? 'lançamento' : 'lançamentos'}
              </span>
            </div>

            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr
                    className="border-b border-[var(--brand-border)] text-xs font-semibold text-[var(--brand-muted)]"
                    style={{ backgroundColor: 'var(--brand-bg)' }}
                  >
                    <th className="py-3 px-4">Data / Venc.</th>
                    <th className="py-3 px-4">Descrição</th>
                    <th className="py-3 px-4">Categoria</th>
                    <th className="py-3 px-4">Pagamento</th>
                    <th className="py-3 px-4">Situação</th>
                    <th className="py-3 px-4 text-right">Valor</th>
                    <th className="py-3 px-4 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {filteredHistory.map((tx) => (
                    <tr key={tx.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                        <div>{formatDate(tx.dataPagamento || tx.dataVencimento)}</div>
                        {tx.dataPagamento && tx.dataPagamento !== tx.dataVencimento && (
                          <div className="text-[10px] text-slate-400">
                            Venc: {formatDate(tx.dataVencimento)}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-[var(--brand-text)]">
                            {tx.descricao}
                          </span>
                          {tx.saleId && (
                            <span
                              className="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold"
                              style={{
                                backgroundColor: 'var(--brand-soft)',
                                color: 'var(--brand-text)',
                              }}
                            >
                              PDV
                            </span>
                          )}
                        </div>
                        {tx.observacao && (
                          <p className="text-xs text-slate-500 mt-0.5">{tx.observacao}</p>
                        )}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600">{tx.categoria}</td>
                      <td className="py-3 px-4 text-xs text-slate-600">
                        {tx.formaPagamento || '—'}
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={`text-xs font-bold ${
                            tx.status === 'PAGO'
                              ? 'inline-block px-2 py-0.5 rounded bg-[#F4B6C8]/40 border border-[#F4B6C8] text-[#5C132E]'
                              : 'text-amber-700'
                          }`}
                        >
                          {tx.status === 'PAGO'
                            ? tx.tipo === 'RECEITA'
                              ? 'Recebido'
                              : 'Pago'
                            : 'Pendente'}
                        </span>
                      </td>
                      <td
                        className={`py-3 px-4 text-right font-mono font-bold tabular-nums whitespace-nowrap ${
                          tx.tipo === 'RECEITA' ? 'text-[#8B1E47]' : 'text-rose-700'
                        }`}
                      >
                        {tx.tipo === 'RECEITA' ? '+' : '-'} {formatCurrency(tx.valor)}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          {!tx.saleId && canManageFinance && (
                            <>
                              {tx.status === 'PENDENTE' ? (
                                <button
                                  type="button"
                                  onClick={() => openSettleModal(tx)}
                                  className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 text-xs font-semibold text-[var(--brand-text)] hover:border-[var(--brand-primary)] flex items-center gap-1"
                                >
                                  <Check className="w-3.5 h-3.5 text-[#9D2E58]" />
                                  <span>Baixar</span>
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => handleToggleStatus(tx.id)}
                                  className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600 hover:border-slate-300"
                                >
                                  Reabrir
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => openEditModal(tx)}
                                className="min-h-[34px] w-8 rounded-lg border border-slate-200 flex items-center justify-center text-slate-500 hover:text-[var(--brand-text)]"
                                aria-label="Editar lançamento"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteTransaction(tx.id)}
                                className="min-h-[34px] w-8 rounded-lg border border-slate-200 flex items-center justify-center text-slate-500 hover:text-rose-600"
                                aria-label="Excluir lançamento"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                          {!tx.saleId && !canManageFinance && (
                            <span className="text-[11px] text-slate-400">Somente leitura</span>
                          )}
                          {tx.saleId && (
                            <span className="text-[11px] text-slate-400">Integrado PDV</span>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Lista Mobile (Android) */}
            <div className="md:hidden divide-y divide-slate-200">
              {filteredHistory.map((tx) => (
                <div key={tx.id} className="p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <p className="text-sm font-semibold text-[var(--brand-text)]">
                          {tx.descricao}
                        </p>
                        {tx.saleId && (
                          <span
                            className="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold"
                            style={{
                              backgroundColor: 'var(--brand-soft)',
                              color: 'var(--brand-text)',
                            }}
                          >
                            PDV
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {tx.categoria} ·{' '}
                        <span className="font-mono">
                          {formatDate(tx.dataPagamento || tx.dataVencimento)}
                        </span>
                        {tx.formaPagamento ? ` · ${tx.formaPagamento}` : ''}
                      </p>
                    </div>
                    <span
                      className={`font-mono text-sm font-bold tabular-nums shrink-0 ${
                        tx.tipo === 'RECEITA' ? 'text-[#8B1E47]' : 'text-rose-700'
                      }`}
                    >
                      {tx.tipo === 'RECEITA' ? '+' : '-'} {formatCurrency(tx.valor)}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span
                      className={`text-xs font-bold ${
                        tx.status === 'PAGO'
                          ? 'px-2 py-0.5 rounded bg-[#F4B6C8]/40 border border-[#F4B6C8] text-[#5C132E]'
                          : 'text-amber-700'
                      }`}
                    >
                      {tx.status === 'PAGO'
                        ? tx.tipo === 'RECEITA'
                          ? 'Recebido'
                          : 'Pago'
                        : 'Pendente'}
                    </span>

                    {!tx.saleId && canManageFinance && (
                      <div className="flex items-center gap-2">
                        {tx.status === 'PENDENTE' ? (
                          <button
                            type="button"
                            onClick={() => openSettleModal(tx)}
                            className="min-h-[44px] px-3 rounded-lg border border-slate-300 text-xs font-semibold text-[var(--brand-text)]"
                          >
                            Confirmar Baixa
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleToggleStatus(tx.id)}
                            className="min-h-[44px] px-3 rounded-lg border border-slate-300 text-xs font-semibold text-slate-600"
                          >
                            Reabrir
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openEditModal(tx)}
                          className="min-h-[44px] min-w-[44px] rounded-lg border border-slate-300 flex items-center justify-center text-slate-600"
                          aria-label="Editar"
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteTransaction(tx.id)}
                          className="min-h-[44px] min-w-[44px] rounded-lg border border-slate-300 flex items-center justify-center text-rose-600"
                          aria-label="Excluir"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {filteredHistory.length === 0 && (
              <div className="p-8 text-center text-sm text-slate-500">
                Nenhuma movimentação encontrada para os filtros selecionados.
              </div>
            )}
          </section>
        </div>
      )}

      {/* ================================================================== */}
      {/* ABA 2: CONTAS A PAGAR                                              */}
      {/* ================================================================== */}
      {activeTab === 'pagar' && (
        <div className="space-y-5">
          <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-rose-200 rounded-xl p-4 sm:p-5">
              <div className="flex items-center justify-between text-xs font-medium text-rose-700">
                <span>Contas Vencidas</span>
                <AlertCircle className="w-4 h-4 text-rose-600" />
              </div>
              <p className="font-mono text-2xl font-bold text-rose-700 mt-2 tabular-nums">
                {formatCurrency(payablesMetrics.vencido)}
              </p>
              <p className="text-[11px] text-rose-600 mt-1">
                {payablesMetrics.vencidoCount}{' '}
                {payablesMetrics.vencidoCount === 1 ? 'conta em atraso' : 'contas em atraso'}
              </p>
            </div>

            <div className="bg-white border border-amber-200 rounded-xl p-4 sm:p-5">
              <div className="flex items-center justify-between text-xs font-medium text-amber-700">
                <span>Vencem Hoje</span>
                <Clock className="w-4 h-4 text-amber-600" />
              </div>
              <p className="font-mono text-2xl font-bold text-amber-700 mt-2 tabular-nums">
                {formatCurrency(payablesMetrics.venceHoje)}
              </p>
              <p className="text-[11px] text-amber-700 mt-1">
                {payablesMetrics.venceHojeCount}{' '}
                {payablesMetrics.venceHojeCount === 1 ? 'conta hoje' : 'contas hoje'}
              </p>
            </div>

            <div className="bg-white border border-[var(--brand-border)] rounded-xl p-4 sm:p-5">
              <div className="flex items-center justify-between text-xs font-medium text-[var(--brand-muted)]">
                <span>A Vencer (Próximos Dias)</span>
                <Calendar className="w-4 h-4" style={{ color: 'var(--brand-primary)' }} />
              </div>
              <p className="font-mono text-2xl font-bold text-[var(--brand-text)] mt-2 tabular-nums">
                {formatCurrency(payablesMetrics.aVencer)}
              </p>
              <p className="text-[11px] text-[var(--brand-muted)] mt-1">
                {payablesMetrics.aVencerCount}{' '}
                {payablesMetrics.aVencerCount === 1 ? 'conta programada' : 'contas programadas'}
              </p>
            </div>

            <div className="bg-white border border-[var(--brand-border)] rounded-xl p-4 sm:p-5">
              <div className="flex items-center justify-between text-xs font-medium text-[var(--brand-muted)]">
                <span>Total Pendente / Quitadas</span>
                <span className="w-7 h-7 rounded-md bg-[#F4B6C8]/45 border border-[#F4B6C8] flex items-center justify-center text-[#6D1739] shrink-0">
                  <Check className="w-4 h-4" />
                </span>
              </div>
              <p className="font-mono text-xl font-bold text-[var(--brand-text)] mt-2 tabular-nums">
                {formatCurrency(payablesMetrics.totalPendente)}
              </p>
              <p className="font-mono text-xs text-[#8B1E47] font-semibold mt-1 tabular-nums">
                Já pago: {formatCurrency(payablesMetrics.pagoTotal)}
              </p>
            </div>
          </section>

          <section className="bg-white border border-[var(--brand-border)] rounded-xl p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: 'OPEN', label: 'Em Aberto' },
                    { id: 'OVERDUE', label: 'Vencidas' },
                    { id: 'PAID', label: 'Pagas' },
                    { id: 'ALL', label: 'Todas' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setPayableFilter(opt.id)}
                    className={`min-h-[36px] px-3 rounded-md text-xs font-semibold transition-colors ${
                      payableFilter === opt.id
                        ? ''
                        : 'bg-slate-100 text-slate-600 hover:text-[var(--brand-text)]'
                    }`}
                    style={
                      payableFilter === opt.id
                        ? {
                            backgroundColor: 'var(--brand-primary)',
                            color: 'var(--brand-on-primary)',
                          }
                        : undefined
                    }
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {canManageFinance && (
                <button
                  type="button"
                  onClick={() => openNewModal('DESPESA', 'PENDENTE')}
                  className="min-h-[40px] px-3.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 self-start sm:self-auto"
                  style={{
                    backgroundColor: 'var(--brand-primary)',
                    color: 'var(--brand-on-primary)',
                  }}
                >
                  <Plus className="w-4 h-4" />
                  <span>Cadastrar Conta a Pagar</span>
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={payableSearch}
                  onChange={(e) => setPayableSearch(e.target.value)}
                  placeholder="Buscar conta por descrição ou categoria..."
                  className="w-full min-h-[40px] pl-9 pr-3 rounded-lg border border-slate-300 text-sm"
                />
              </div>

              <select
                value={payableCategory}
                onChange={(e) => setPayableCategory(e.target.value as 'ALL' | ExpenseCategory)}
                aria-label="Filtrar contas por categoria"
                className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 bg-white text-sm"
              >
                <option value="ALL">Todas as Categorias de Despesa</option>
                {EXPENSE_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
          </section>

          <section className="bg-white border border-[var(--brand-border)] rounded-xl overflow-hidden">
            <div className="divide-y divide-slate-200">
              {payablesMetrics.list.map((tx) => {
                const statusMeta = getPayableStatusMeta(tx, todayISO);
                const badgeClass =
                  statusMeta.urgency === 'VENCIDA'
                    ? 'bg-rose-50 text-rose-700 border-rose-200'
                    : statusMeta.urgency === 'VENCE_HOJE'
                      ? 'bg-amber-50 text-amber-800 border-amber-200'
                      : statusMeta.urgency === 'A_VENCER'
                        ? 'bg-slate-100 text-slate-700 border-slate-200'
                        : 'bg-[#F4B6C8]/45 text-[#5C132E] border-[#F4B6C8]';

                return (
                  <div
                    key={tx.id}
                    className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/60"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`px-2 py-0.5 rounded border text-[11px] font-bold ${badgeClass}`}
                        >
                          {statusMeta.label}
                        </span>
                        <span className="text-xs font-medium text-[var(--brand-muted)]">
                          {tx.categoria}
                        </span>
                      </div>
                      <p className="text-sm font-semibold text-[var(--brand-text)]">
                        {tx.descricao}
                      </p>
                      <p className="text-xs text-slate-500 font-mono tabular-nums">
                        Vencimento: {formatDate(tx.dataVencimento)}
                        {tx.status === 'PAGO' && tx.dataPagamento
                          ? ` · Pago em ${formatDate(tx.dataPagamento)} (${tx.formaPagamento || 'PIX'})`
                          : ''}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2 sm:gap-3 shrink-0">
                      <span className="font-mono text-base font-bold text-rose-700 tabular-nums">
                        {formatCurrency(tx.valor)}
                      </span>

                      {canManageFinance && (
                        <div className="flex items-center gap-1.5">
                          {tx.status === 'PENDENTE' ? (
                            <button
                              type="button"
                              onClick={() => openSettleModal(tx)}
                              className="min-h-[44px] px-3.5 rounded-lg text-xs font-semibold flex items-center gap-1.5"
                              style={{
                                backgroundColor: 'var(--brand-primary)',
                                color: 'var(--brand-on-primary)',
                              }}
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>Pagar Conta</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleToggleStatus(tx.id)}
                              className="min-h-[44px] px-3 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700"
                            >
                              Marcar Pendente
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openEditModal(tx)}
                            className="min-h-[44px] min-w-[44px] rounded-lg border border-slate-300 flex items-center justify-center text-slate-600"
                            aria-label="Editar conta"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteTransaction(tx.id)}
                            className="min-h-[44px] min-w-[44px] rounded-lg border border-slate-300 flex items-center justify-center text-rose-600"
                            aria-label="Excluir conta"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {payablesMetrics.list.length === 0 && (
              <div className="p-8 text-center text-sm text-slate-500">
                Nenhuma conta a pagar encontrada para este filtro.
              </div>
            )}
          </section>
        </div>
      )}

      {/* ================================================================== */}
      {/* ABA 3: FECHAMENTO DIÁRIO                                           */}
      {/* ================================================================== */}
      {activeTab === 'fechamento' && (
        <div className="space-y-5">
          <section className="bg-white border border-[var(--brand-border)] rounded-xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="font-display text-base font-bold text-[var(--brand-text)]">
                Fechamento Diário de Caixa — {formatDate(closingDate)}
              </h3>
              <p className="text-xs text-[var(--brand-muted)]">
                Consolida vendas do PDV (sem duplicação), outras entradas e despesas pagas na data selecionada.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setClosingDate(todayISO)}
                className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-xs font-semibold text-[var(--brand-text)] hover:bg-slate-50"
              >
                Hoje
              </button>
              <button
                type="button"
                onClick={() => setClosingDate(getOffsetDateISO(-1))}
                className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-xs font-semibold text-[var(--brand-text)] hover:bg-slate-50"
              >
                Ontem
              </button>
              <input
                type="date"
                value={closingDate}
                onChange={(e) => setClosingDate(e.target.value)}
                aria-label="Data do fechamento diário"
                className="min-h-[40px] px-3 rounded-lg border border-slate-300 font-mono text-sm"
              />
            </div>
          </section>

          {/* Cards de Fechamento do Dia */}
          <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            <div className="bg-white border border-[var(--brand-border)] rounded-xl p-4">
              <p className="text-xs font-medium text-[var(--brand-muted)]">
                Vendas PDV ({dailyClosing.vendasCount})
              </p>
              <p className="font-mono text-xl font-bold text-[var(--brand-text)] mt-1.5 tabular-nums">
                {formatCurrency(dailyClosing.vendasTotal)}
              </p>
              <p className="text-[11px] text-[var(--brand-muted)] mt-1">
                Lucro bruto vendas: {formatCurrency(dailyClosing.lucroBrutoVendas)}
              </p>
            </div>

            <div className="bg-white border border-[var(--brand-border)] rounded-xl p-4">
              <p className="text-xs font-medium text-[var(--brand-muted)]">Outras Entradas</p>
              <p className="font-mono text-xl font-bold text-[#8B1E47] mt-1.5 tabular-nums">
                {formatCurrency(dailyClosing.outrasEntradasPagas)}
              </p>
              <p className="text-[11px] text-[var(--brand-muted)] mt-1">
                Recebimentos manuais do dia
              </p>
            </div>

            <div className="bg-white border border-[var(--brand-border)] rounded-xl p-4">
              <p className="text-xs font-medium text-[var(--brand-muted)]">Total de Entradas</p>
              <p className="font-mono text-xl font-bold text-[#8B1E47] mt-1.5 tabular-nums">
                {formatCurrency(dailyClosing.totalEntradas)}
              </p>
              <p className="text-[11px] text-[var(--brand-muted)] mt-1">
                PDV + outras entradas pagas
              </p>
            </div>

            <div className="bg-white border border-[var(--brand-border)] rounded-xl p-4">
              <p className="text-xs font-medium text-[var(--brand-muted)]">Despesas / Saídas</p>
              <p className="font-mono text-xl font-bold text-rose-700 mt-1.5 tabular-nums">
                {formatCurrency(dailyClosing.totalSaidas)}
              </p>
              <p className="text-[11px] text-[var(--brand-muted)] mt-1">
                Pagas em {formatDate(closingDate)}
              </p>
            </div>

            <div
              className="rounded-xl p-4 border"
              style={{
                backgroundColor: 'var(--brand-banner-bg)',
                color: 'var(--brand-banner-text)',
                borderColor: 'var(--brand-accent)',
              }}
            >
              <p className="text-xs font-semibold" style={{ color: 'var(--brand-banner-muted)' }}>
                Saldo do Dia
              </p>
              <p
                className={`font-mono text-2xl font-bold mt-1.5 tabular-nums ${
                  dailyClosing.saldoDia < 0 ? 'text-rose-700' : ''
                }`}
              >
                {formatCurrency(dailyClosing.saldoDia)}
              </p>
              <p className="text-[11px] mt-1" style={{ color: 'var(--brand-banner-muted)' }}>
                Entradas menos saídas
              </p>
            </div>
          </section>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Conferência por Forma de Pagamento */}
            <section className="bg-white border border-[var(--brand-border)] rounded-xl p-5">
              <h4 className="font-display text-sm sm:text-base font-bold text-[var(--brand-text)] mb-3">
                Conferência por Forma de Pagamento
              </h4>
              <div className="divide-y divide-slate-100 text-sm">
                {dailyClosing.byPaymentMethod.map((row) => (
                  <div key={row.method} className="py-3 flex items-center justify-between gap-3">
                    <div>
                      <p className="font-semibold text-[var(--brand-text)]">{row.method}</p>
                      <p className="text-xs text-[var(--brand-muted)]">
                        {row.vendasCount} {row.vendasCount === 1 ? 'venda PDV' : 'vendas PDV'}
                        {row.saidas > 0 ? ` · Saídas: ${formatCurrency(row.saidas)}` : ''}
                      </p>
                    </div>
                    <div className="text-right font-mono tabular-nums">
                      <p className="font-bold text-[#8B1E47]">
                        +{formatCurrency(row.entradas)}
                      </p>
                      <p className="text-xs text-[var(--brand-muted)]">
                        Líquido: {formatCurrency(row.saldo)}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {/* Contas Pendentes com Vencimento no Dia */}
            <section className="bg-white border border-[var(--brand-border)] rounded-xl p-5 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between gap-2 mb-3">
                  <h4 className="font-display text-sm sm:text-base font-bold text-[var(--brand-text)]">
                    Contas Pendentes com Vencimento na Data
                  </h4>
                  <span className="font-mono text-xs font-bold text-amber-700">
                    {formatCurrency(dailyClosing.totalContasVencendoHoje)}
                  </span>
                </div>

                {dailyClosing.contasVencendoHoje.length === 0 ? (
                  <p className="text-sm text-slate-500 py-4">
                    Nenhuma conta pendente com vencimento em {formatDate(closingDate)}.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {dailyClosing.contasVencendoHoje.map((bill) => (
                      <div
                        key={bill.id}
                        className="py-2.5 flex items-center justify-between gap-2 text-sm"
                      >
                        <div className="min-w-0">
                          <p className="font-medium text-[var(--brand-text)] truncate">
                            {bill.descricao}
                          </p>
                          <p className="text-xs text-[var(--brand-muted)]">{bill.categoria}</p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="font-mono font-bold text-rose-700 tabular-nums">
                            {formatCurrency(bill.valor)}
                          </span>
                          {canManageFinance && (
                            <button
                              type="button"
                              onClick={() => openSettleModal(bill)}
                              className="min-h-[34px] px-2.5 rounded-lg text-xs font-semibold"
                              style={{
                                backgroundColor: 'var(--brand-primary)',
                                color: 'var(--brand-on-primary)',
                              }}
                            >
                              Pagar
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="mt-4 pt-3 border-t border-slate-100 text-xs text-[var(--brand-muted)] flex items-center justify-between">
                <span>Custo dos produtos vendidos (CMV do dia)</span>
                <span className="font-mono font-bold text-[var(--brand-text)]">
                  {formatCurrency(dailyClosing.cmvVendas)}
                </span>
              </div>
            </section>
          </div>

          {/* Movimentos do Dia */}
          <section className="bg-white border border-[var(--brand-border)] rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-[var(--brand-border)] flex items-center justify-between">
              <h4 className="font-display text-sm sm:text-base font-bold text-[var(--brand-text)]">
                Lançamentos do Dia ({formatDate(closingDate)})
              </h4>
              <span className="text-xs font-mono text-[var(--brand-muted)]">
                {dailyClosing.movements.length} registros
              </span>
            </div>

            {dailyClosing.movements.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                Nenhuma venda ou movimentação financeira paga nesta data.
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {dailyClosing.movements.map((mov) => (
                  <div
                    key={`${mov.origem}_${mov.id}`}
                    className="px-4 py-3 flex items-center justify-between gap-3 text-sm"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span
                          className="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold"
                          style={{
                            backgroundColor: 'var(--brand-soft)',
                            color: 'var(--brand-text)',
                          }}
                        >
                          {mov.origem}
                        </span>
                        <p className="font-medium text-[var(--brand-text)]">{mov.descricao}</p>
                      </div>
                      <p className="text-xs text-[var(--brand-muted)] mt-0.5">
                        {mov.categoria} · {mov.formaPagamento} ·{' '}
                        <span className="font-mono">{formatDateTime(mov.hora)}</span>
                      </p>
                    </div>
                    <span
                      className={`font-mono font-bold tabular-nums shrink-0 ${
                        mov.tipo === 'RECEITA' ? 'text-[#8B1E47]' : 'text-rose-700'
                      }`}
                    >
                      {mov.tipo === 'RECEITA' ? '+' : '-'} {formatCurrency(mov.valor)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* ================================================================== */}
      {/* ABA 4: RELATÓRIO MENSAL (FATURAMENTO x CUSTOS x DESPESAS x LUCRO)  */}
      {/* ================================================================== */}
      {activeTab === 'mensal' && (
        <div className="space-y-5">
          <section className="bg-white border border-[var(--brand-border)] rounded-xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="font-display text-base font-bold text-[var(--brand-text)]">
                Relatório Financeiro Mensal — {selectedMonth}
              </h3>
              <p className="text-xs text-[var(--brand-muted)]">
                Diferencia faturamento bruto, custo das mercadorias (CMV), lucro bruto, despesas e lucro líquido estimado.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                type="month"
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(e.target.value)}
                aria-label="Mês de referência"
                className="min-h-[40px] px-3 rounded-lg border border-slate-300 font-mono text-sm"
              />
              <button
                type="button"
                onClick={handleExportMonthlyCSV}
                className="min-h-[40px] px-3.5 rounded-lg text-xs font-semibold flex items-center gap-1.5"
                style={{
                  backgroundColor: 'var(--brand-primary)',
                  color: 'var(--brand-on-primary)',
                }}
              >
                <Download className="w-4 h-4" />
                <span>Exportar Mês CSV</span>
              </button>
            </div>
          </section>

          {/* 4 Pilares do Resultado (nunca confunde Faturamento com Lucro) */}
          <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-[var(--brand-border)] rounded-xl p-4 sm:p-5">
              <p className="text-xs font-medium text-[var(--brand-muted)]">Faturamento Total</p>
              <p className="font-mono text-2xl font-bold text-[var(--brand-text)] mt-2 tabular-nums">
                {formatCurrency(monthlyReport.faturamentoTotal)}
              </p>
              <p className="text-[11px] text-[var(--brand-muted)] mt-1">
                {monthlyReport.salesCount} vendas PDV + receitas do mês
              </p>
            </div>

            <div className="bg-white border border-[var(--brand-border)] rounded-xl p-4 sm:p-5">
              <p className="text-xs font-medium text-[var(--brand-muted)]">
                Custos (CMV das Vendas)
              </p>
              <p className="font-mono text-2xl font-bold text-slate-700 mt-2 tabular-nums">
                {formatCurrency(monthlyReport.cmvVendas)}
              </p>
              <p className="text-[11px] text-[var(--brand-muted)] mt-1">
                Custo dos itens vendidos no PDV
              </p>
            </div>

            <div className="bg-white border border-[var(--brand-border)] rounded-xl p-4 sm:p-5">
              <p className="text-xs font-medium text-[var(--brand-muted)]">Lucro Bruto</p>
              <p
                className={`font-mono text-2xl font-bold mt-2 tabular-nums ${
                  monthlyReport.lucroBruto >= 0 ? 'text-[#8B1E47]' : 'text-rose-700'
                }`}
              >
                {formatCurrency(monthlyReport.lucroBruto)}
              </p>
              <p className="text-[11px] text-[var(--brand-muted)] mt-1 font-mono">
                Margem bruta: {monthlyReport.margemBrutaPct.toFixed(1)}%
              </p>
            </div>

            <div
              className="rounded-xl p-4 sm:p-5 border"
              style={{
                backgroundColor: 'var(--brand-banner-bg)',
                color: 'var(--brand-banner-text)',
                borderColor: 'var(--brand-accent)',
              }}
            >
              <p className="text-xs font-semibold" style={{ color: 'var(--brand-banner-muted)' }}>
                Lucro Líquido Estimado
              </p>
              <p
                className={`font-mono text-2xl font-bold mt-2 tabular-nums ${
                  monthlyReport.lucroLiquidoEstimado < 0 ? 'text-rose-700' : ''
                }`}
              >
                {formatCurrency(monthlyReport.lucroLiquidoEstimado)}
              </p>
              <p
                className="text-[11px] mt-1 font-mono"
                style={{ color: 'var(--brand-banner-muted)' }}
              >
                Margem líquida: {monthlyReport.margemLiquidaPct.toFixed(1)}%
              </p>
            </div>
          </section>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Demonstrativo Estruturado (DRE Mensal) */}
            <section className="bg-white border border-[var(--brand-border)] rounded-xl p-5 space-y-3">
              <div className="flex items-center gap-2 pb-2 border-b border-[var(--brand-border)]">
                <FileText className="w-4 h-4" style={{ color: 'var(--brand-primary)' }} />
                <h4 className="font-display text-base font-bold text-[var(--brand-text)]">
                  Demonstrativo de Apuração do Mês
                </h4>
              </div>

              <div className="space-y-2.5 text-sm">
                <div className="flex justify-between gap-3">
                  <span className="text-slate-600 min-w-0">Vendas PDV ({monthlyReport.salesCount})</span>
                  <span className="font-mono font-semibold text-[var(--brand-text)] tabular-nums shrink-0">
                    {formatCurrency(monthlyReport.faturamentoPdvVendas)}
                  </span>
                </div>
                <div className="flex justify-between gap-3">
                  <span className="text-slate-600 min-w-0">Outras Receitas / Lançamentos Manuais</span>
                  <span className="font-mono font-semibold text-[var(--brand-text)] tabular-nums shrink-0">
                    {formatCurrency(
                      monthlyReport.receitasManuaisPdv + monthlyReport.outrasReceitas
                    )}
                  </span>
                </div>
                <div className="flex justify-between gap-3 pt-2 border-t border-slate-100 font-bold">
                  <span className="text-[var(--brand-text)] min-w-0">(=) Faturamento Bruto Total</span>
                  <span className="font-mono text-[var(--brand-text)] tabular-nums shrink-0">
                    {formatCurrency(monthlyReport.faturamentoTotal)}
                  </span>
                </div>

                <div className="flex justify-between gap-3 text-slate-600">
                  <span className="min-w-0">(-) Custo das Mercadorias Vendidas (CMV)</span>
                  <span className="font-mono font-semibold text-rose-700 tabular-nums shrink-0">
                    - {formatCurrency(monthlyReport.cmvVendas)}
                  </span>
                </div>

                <div className="flex justify-between gap-3 pt-2 border-t border-slate-100 font-bold">
                  <span className="text-[#8B1E47] min-w-0">(=) Lucro Bruto Estimado</span>
                  <span className="font-mono text-[#8B1E47] tabular-nums shrink-0">
                    {formatCurrency(monthlyReport.lucroBruto)}
                  </span>
                </div>

                <div className="flex justify-between gap-3 text-slate-600">
                  <span className="min-w-0">(-) Despesas Operacionais (Pagas + Pendentes)</span>
                  <span className="font-mono font-semibold text-rose-700 tabular-nums shrink-0">
                    - {formatCurrency(monthlyReport.despesasOperacionaisTotal)}
                  </span>
                </div>

                <div
                  className="flex justify-between gap-3 p-3 rounded-lg border font-bold"
                  style={{
                    backgroundColor: 'var(--brand-soft)',
                    borderColor: 'var(--brand-border)',
                  }}
                >
                  <span className="text-[var(--brand-text)] min-w-0">(=) Lucro Líquido Estimado</span>
                  <span
                    className={`font-mono tabular-nums shrink-0 ${
                      monthlyReport.lucroLiquidoEstimado >= 0
                        ? 'text-[var(--brand-text)]'
                        : 'text-rose-700'
                    }`}
                  >
                    {formatCurrency(monthlyReport.lucroLiquidoEstimado)}
                  </span>
                </div>

                <div className="pt-2 border-t border-slate-100 space-y-1 text-xs text-[var(--brand-muted)]">
                  <div className="flex justify-between gap-3">
                    <span className="min-w-0">Compras / Fornecedores no mês (reposição)</span>
                    <span className="font-mono font-semibold text-[var(--brand-text)] shrink-0">
                      {formatCurrency(monthlyReport.fornecedoresTotal)}
                    </span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span className="min-w-0">Saldo de Caixa Realizado (Entradas Pagas - Saídas Pagas)</span>
                    <span className="font-mono font-semibold text-[var(--brand-text)] shrink-0">
                      {formatCurrency(monthlyReport.saldoCaixaPeriodo)}
                    </span>
                  </div>
                  <p className="pt-1 text-[11px] leading-relaxed">
                    Observação: compras de fornecedores compõem a movimentação de caixa e reposição de estoque, enquanto o custo das mercadorias vendidas (CMV) apura o custo real dos itens vendidos no PDV.
                  </p>
                </div>
              </div>
            </section>

            {/* Despesas do Mês por Categoria */}
            <section className="bg-white border border-[var(--brand-border)] rounded-xl p-5 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--brand-border)] mb-3">
                  <h4 className="font-display text-base font-bold text-[var(--brand-text)]">
                    Despesas do Mês por Categoria
                  </h4>
                  <span className="font-mono text-xs font-bold text-rose-700">
                    Total: {formatCurrency(monthlyReport.despesasTotais)}
                  </span>
                </div>

                {monthlyReport.expensesByCategory.length === 0 ? (
                  <p className="text-sm text-slate-500 py-6">
                    Nenhuma despesa registrada neste mês.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {monthlyReport.expensesByCategory.map((row) => (
                      <div key={row.categoria} className="py-2.5 flex items-center justify-between gap-3 text-sm">
                        <div>
                          <p className="font-medium text-[var(--brand-text)]">{row.categoria}</p>
                          <p className="text-[11px] text-[var(--brand-muted)] font-mono">
                            Pago: {formatCurrency(row.pago)}
                            {row.pendente > 0 ? ` · Pendente: ${formatCurrency(row.pendente)}` : ''}
                          </p>
                        </div>
                        <span className="font-mono font-bold text-rose-700 tabular-nums">
                          {formatCurrency(row.total)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="mt-4 pt-3 border-t border-slate-100 grid grid-cols-2 gap-3 text-xs">
                <div className="p-2.5 rounded-lg bg-slate-50">
                  <span className="text-[var(--brand-muted)] block">Total Pago no Mês</span>
                  <span className="font-mono font-bold text-[var(--brand-text)]">
                    {formatCurrency(monthlyReport.despesasTotaisPagas)}
                  </span>
                </div>
                <div className="p-2.5 rounded-lg bg-amber-50/80">
                  <span className="text-amber-800 block">Pendente no Mês</span>
                  <span className="font-mono font-bold text-amber-800">
                    {formatCurrency(monthlyReport.despesasTotaisPendentes)}
                  </span>
                </div>
              </div>
            </section>
          </div>
        </div>
      )}

      {/* ================================================================== */}
      {/* MODAL: CADASTRAR / EDITAR LANÇAMENTO FINANCEIRO                    */}
      {/* ================================================================== */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full sm:max-w-lg bg-white rounded-t-2xl sm:rounded-xl border border-[var(--brand-border)] overflow-hidden shadow-xl max-h-[92vh] overflow-y-auto">
            <div
              className="px-5 py-4 flex items-center justify-between border-b-2"
              style={{
                backgroundColor: 'var(--brand-banner-bg)',
                color: 'var(--brand-banner-text)',
                borderBottomColor: 'var(--brand-accent)',
              }}
            >
              <h3 className="font-display text-base font-bold">
                {editingTxId
                  ? 'Editar Lançamento Financeiro'
                  : formTipo === 'RECEITA'
                    ? 'Registrar Receita'
                    : formStatus === 'PENDENTE'
                      ? 'Cadastrar Conta a Pagar'
                      : 'Registrar Despesa'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg hover:bg-black/10"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-5 space-y-4">
              {modalError && (
                <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs font-medium text-rose-800">
                  {modalError}
                </div>
              )}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setFormTipo('RECEITA');
                    setFormCategoria('Outras Receitas');
                  }}
                  className={`min-h-[42px] rounded-lg text-xs font-bold border ${
                    formTipo === 'RECEITA'
                      ? ''
                      : 'bg-white text-slate-600 border-slate-300'
                  }`}
                  style={
                    formTipo === 'RECEITA'
                      ? {
                          backgroundColor: 'var(--brand-primary)',
                          color: 'var(--brand-on-primary)',
                          borderColor: 'var(--brand-primary)',
                        }
                      : undefined
                  }
                >
                  Receita (+)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFormTipo('DESPESA');
                    setFormCategoria('Fornecedores');
                  }}
                  className={`min-h-[42px] rounded-lg text-xs font-bold border ${
                    formTipo === 'DESPESA'
                      ? ''
                      : 'bg-white text-slate-600 border-slate-300'
                  }`}
                  style={
                    formTipo === 'DESPESA'
                      ? {
                          backgroundColor: 'var(--brand-banner-bg)',
                          color: 'var(--brand-banner-text)',
                          borderColor: 'var(--brand-accent)',
                        }
                      : undefined
                  }
                >
                  Despesa / Conta (-)
                </button>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Descrição *
                </label>
                <input
                  type="text"
                  required
                  value={formDescricao}
                  onChange={(e) => setFormDescricao(e.target.value)}
                  placeholder={
                    formTipo === 'DESPESA'
                      ? 'Ex: Compra de embalagens ou boleto fornecedor'
                      : 'Ex: Recebimento de encomenda ou convênio'
                  }
                  className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Valor (R$) *
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={formValor}
                    onChange={(e) => setFormValor(e.target.value)}
                    placeholder="0,00"
                    className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 font-mono text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    {formStatus === 'PENDENTE' ? 'Data de Vencimento *' : 'Data *'}
                  </label>
                  <input
                    type="date"
                    required
                    value={formDataVencimento}
                    onChange={(e) => setFormDataVencimento(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 font-mono text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Categoria
                  </label>
                  <select
                    value={formCategoria}
                    onChange={(e) => setFormCategoria(e.target.value as ExpenseCategory)}
                    className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 bg-white text-sm"
                  >
                    {(formTipo === 'DESPESA' ? EXPENSE_CATEGORIES : REVENUE_CATEGORIES).map(
                      (cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      )
                    )}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Situação
                  </label>
                  <select
                    value={formStatus}
                    onChange={(e) => setFormStatus(e.target.value as TransactionStatus)}
                    className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 bg-white text-sm"
                  >
                    <option value="PAGO">
                      {formTipo === 'RECEITA' ? 'Recebido' : 'Pago'}
                    </option>
                    <option value="PENDENTE">
                      {formTipo === 'DESPESA' ? 'Pendente (Conta a Pagar)' : 'Pendente'}
                    </option>
                  </select>
                </div>
              </div>

              {formStatus === 'PAGO' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">
                      Forma de Pagamento
                    </label>
                    <select
                      value={formPagamento}
                      onChange={(e) => setFormPagamento(e.target.value as PaymentMethod)}
                      className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 bg-white text-sm"
                    >
                      {PAYMENT_METHODS.map((pm) => (
                        <option key={pm} value={pm}>
                          {pm}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">
                      Data do Pagamento
                    </label>
                    <input
                      type="date"
                      value={formDataPagamento}
                      onChange={(e) => setFormDataPagamento(e.target.value)}
                      className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 font-mono text-sm"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Observação (opcional)
                </label>
                <input
                  type="text"
                  value={formObservacao}
                  onChange={(e) => setFormObservacao(e.target.value)}
                  placeholder="Número do boleto, nota fiscal ou anotação..."
                  className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm"
                />
              </div>

              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="flex-1 min-h-[46px] rounded-xl border border-slate-300 text-sm font-semibold text-slate-700"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="flex-1 min-h-[46px] rounded-xl text-sm font-semibold transition-opacity hover:opacity-95"
                  style={{
                    backgroundColor: 'var(--brand-primary)',
                    color: 'var(--brand-on-primary)',
                  }}
                >
                  {editingTxId ? 'Salvar Alterações' : 'Salvar Lançamento'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ================================================================== */}
      {/* MODAL: CONFIRMAR PAGAMENTO / BAIXA DE CONTA PENDENTE               */}
      {/* ================================================================== */}
      {settleTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full sm:max-w-md bg-white rounded-t-2xl sm:rounded-xl border border-[var(--brand-border)] overflow-hidden shadow-xl max-h-[92dvh] flex flex-col">
            <div
              className="px-5 py-4 flex items-center justify-between border-b-2 shrink-0"
              style={{
                backgroundColor: 'var(--brand-banner-bg)',
                color: 'var(--brand-banner-text)',
                borderBottomColor: 'var(--brand-accent)',
              }}
            >
              <h3 className="font-display text-base font-bold">
                {settleTarget.tipo === 'DESPESA'
                  ? 'Confirmar Pagamento de Conta'
                  : 'Confirmar Recebimento'}
              </h3>
              <button
                type="button"
                onClick={() => setSettleTarget(null)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg hover:bg-black/10"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleConfirmSettle} className="p-5 space-y-4 overflow-y-auto">
              {settleError && (
                <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs font-medium text-rose-800">
                  {settleError}
                </div>
              )}
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                <p className="text-xs text-slate-500">{settleTarget.categoria}</p>
                <p className="text-sm font-semibold text-[var(--brand-text)] mt-0.5">
                  {settleTarget.descricao}
                </p>
                <p className="font-mono text-lg font-bold text-rose-700 mt-1 tabular-nums">
                  {formatCurrency(settleTarget.valor)}
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Forma de Pagamento
                  </label>
                  <select
                    value={settleMethod}
                    onChange={(e) => setSettleMethod(e.target.value as PaymentMethod)}
                    className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 bg-white text-sm"
                  >
                    {PAYMENT_METHODS.map((pm) => (
                      <option key={pm} value={pm}>
                        {pm}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Data do Pagamento
                  </label>
                  <input
                    type="date"
                    required
                    value={settleDate}
                    onChange={(e) => setSettleDate(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 font-mono text-sm"
                  />
                </div>
              </div>

              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setSettleTarget(null)}
                  className="flex-1 min-h-[46px] rounded-xl border border-slate-300 text-sm font-semibold text-slate-700"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="flex-1 min-h-[46px] rounded-xl text-sm font-semibold"
                  style={{
                    backgroundColor: 'var(--brand-primary)',
                    color: 'var(--brand-on-primary)',
                  }}
                >
                  Confirmar Baixa
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
