import React, { useMemo, useState } from 'react';
import { Download, Lock, Printer } from 'lucide-react';
import { useGestao } from '../context/GestaoContext';
import { computePeriodFinancialReport } from '../utils/financeMetrics';
import {
  exportRowsToCSV,
  formatCurrency,
  formatQuantity,
  getOffsetDateISO,
  getTodayISO,
} from '../utils/formatters';

type PeriodFilter = '7d' | '30d' | 'month' | 'all';

export const ReportsScreen: React.FC = () => {
  const {
    activeCompany,
    activeTheme,
    companyProducts,
    companySales,
    companyTransactions,
    currentPermissions,
  } = useGestao();
  const [period, setPeriod] = useState<PeriodFilter>('30d');

  const bounds = useMemo(() => {
    const today = getTodayISO();
    if (period === '7d') return { startDate: getOffsetDateISO(-6), endDate: today };
    if (period === '30d') return { startDate: getOffsetDateISO(-29), endDate: today };
    if (period === 'month') {
      const ym = today.slice(0, 7);
      return { startDate: `${ym}-01`, endDate: `${ym}-31` };
    }
    return { startDate: '1970-01-01', endDate: '2999-12-31' };
  }, [period]);

  const reportData = useMemo(
    () =>
      computePeriodFinancialReport({
        startDate: bounds.startDate,
        endDate: bounds.endDate,
        sales: companySales,
        transactions: companyTransactions,
        products: companyProducts,
      }),
    [bounds, companyProducts, companySales, companyTransactions]
  );

  const handleExportCSV = () => {
    const headers = ['Data', 'Tipo', 'Categoria', 'Descricao', 'Status', 'Valor'];
    const rows = reportData.periodTransactions.map((t) => [
      t.dataPagamento || t.dataVencimento,
      t.tipo,
      t.categoria,
      t.descricao,
      t.status,
      t.valor.toFixed(2).replace('.', ','),
    ]);
    exportRowsToCSV(
      `avanty-relatorio-financeiro-${activeCompany.nomeFantasia
        .toLowerCase()
        .replace(/\s+/g, '-')}.csv`,
      headers,
      rows
    );
  };

  if (!currentPermissions.verRelatorios) {
    return (
      <div className="bg-white border border-[var(--brand-border)] rounded-xl p-8 text-center space-y-3">
        <div className="w-12 h-12 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-center mx-auto text-amber-700">
          <Lock className="w-6 h-6" />
        </div>
        <h2 className="font-display text-lg font-bold text-[var(--brand-text)]">
          Acesso Restrito aos Relatórios
        </h2>
        <p className="text-sm text-slate-600 max-w-md mx-auto">
          Seu perfil nesta empresa não possui permissão para visualizar demonstrativos de resultado (DRE) ou exportar relatórios gerenciais.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Filtro de Período e Botões de Exportação */}
      <div className="flex flex-wrap items-center justify-between gap-3 no-print">
        <div
          className="inline-flex p-1 rounded-lg border overflow-x-auto max-w-full"
          style={{
            backgroundColor: 'var(--brand-soft)',
            borderColor: 'var(--brand-border)',
          }}
        >
          {(
            [
              { id: '7d', label: 'Últimos 7 dias' },
              { id: '30d', label: 'Últimos 30 dias' },
              { id: 'month', label: 'Este mês' },
              { id: 'all', label: 'Todo o período' },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setPeriod(opt.id)}
              className={`min-h-[40px] px-3.5 py-1.5 rounded-md text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap ${
                period === opt.id
                  ? 'bg-white text-[var(--brand-text)] shadow-xs'
                  : 'text-[var(--brand-muted)] hover:text-[var(--brand-text)]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto">
          <button
            type="button"
            onClick={handleExportCSV}
            className="flex-1 sm:flex-none min-h-[44px] px-3.5 rounded-lg text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 whitespace-nowrap transition-opacity hover:opacity-95"
            style={{
              backgroundColor: 'var(--brand-primary)',
              color: 'var(--brand-on-primary)',
            }}
          >
            <Download className="w-4 h-4 shrink-0" />
            <span>Exportar CSV</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="flex-1 sm:flex-none min-h-[44px] px-3.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-[var(--brand-text)] text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 whitespace-nowrap"
          >
            <Printer className="w-4 h-4 text-[var(--brand-text)] shrink-0" />
            <span>Imprimir</span>
          </button>
        </div>
      </div>

      {/* Resumo Gerencial / DRE Simplificado (Faturamento x CMV x Lucro Bruto x Lucro Líquido) */}
      <section className="bg-white border border-[var(--brand-border)] rounded-xl p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-[var(--brand-border)]">
          <div>
            <h2 className="font-display text-lg font-bold text-[var(--brand-text)]">
              Demonstrativo de Resultado Financeiro
            </h2>
            <p className="text-xs text-slate-500">
              {activeTheme.nomeComercial} · CNPJ {activeCompany.cnpj}
            </p>
          </div>
          <div className="text-left sm:text-right">
            <span className="text-xs text-slate-500 block">Lucro Líquido Estimado</span>
            <span
              className={`font-mono text-xl font-bold tabular-nums ${
                reportData.lucroLiquidoEstimado >= 0 ? 'text-[var(--brand-text)]' : 'text-rose-700'
              }`}
            >
              {formatCurrency(reportData.lucroLiquidoEstimado)}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 pt-5">
          <div>
            <p className="text-xs text-slate-500">Faturamento Total</p>
            <p className="font-mono text-lg font-bold text-[var(--brand-text)] mt-1 tabular-nums">
              {formatCurrency(reportData.faturamentoTotal)}
            </p>
            <p className="text-[11px] text-slate-500 font-mono tabular-nums">
              {reportData.salesCount} vendas PDV · Ticket: {formatCurrency(reportData.ticketMedio)}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Custos (CMV Vendas)</p>
            <p className="font-mono text-lg font-bold text-slate-700 mt-1 tabular-nums">
              {formatCurrency(reportData.cmvVendas)}
            </p>
            <p className="text-[11px] text-slate-500 font-mono tabular-nums">
              Custo direto dos itens vendidos
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Lucro Bruto</p>
            <p
              className={`font-mono text-lg font-bold mt-1 tabular-nums ${
                reportData.lucroBruto >= 0 ? 'text-[#8B1E47]' : 'text-rose-700'
              }`}
            >
              {formatCurrency(reportData.lucroBruto)}
            </p>
            <p className="text-[11px] text-slate-500 font-mono tabular-nums">
              Margem bruta: {reportData.margemBrutaPct.toFixed(1)}%
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Despesas Operacionais</p>
            <p className="font-mono text-lg font-bold text-rose-700 mt-1 tabular-nums">
              {formatCurrency(reportData.despesasOperacionaisTotal)}
            </p>
            <p className="text-[11px] text-slate-500 font-mono tabular-nums">
              Fornecedores: {formatCurrency(reportData.fornecedoresTotal)}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Saldo de Caixa Realizado</p>
            <p
              className={`font-mono text-lg font-bold mt-1 tabular-nums ${
                reportData.saldoCaixaPeriodo >= 0 ? 'text-[var(--brand-text)]' : 'text-rose-700'
              }`}
            >
              {formatCurrency(reportData.saldoCaixaPeriodo)}
            </p>
            <p className="text-[11px] text-slate-500 font-mono tabular-nums">
              A pagar: {formatCurrency(reportData.despesasTotaisPendentes)}
            </p>
          </div>
        </div>
      </section>

      {/* Detalhamentos em Grade */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Vendas por Forma de Pagamento */}
        <section className="bg-white border border-[var(--brand-border)] rounded-xl p-5">
          <h3 className="font-display text-base font-bold text-[var(--brand-text)] mb-4">
            Vendas por Forma de Pagamento
          </h3>
          {reportData.byPayment.length === 0 ? (
            <p className="text-sm text-slate-500 py-4">Sem vendas concluídas no período.</p>
          ) : (
            <div className="space-y-3">
              {reportData.byPayment.map((info) => {
                const pct =
                  reportData.faturamentoPdvVendas > 0
                    ? Math.round((info.total / reportData.faturamentoPdvVendas) * 100)
                    : 0;
                return (
                  <div key={info.method} className="space-y-1.5">
                    <div className="flex flex-wrap justify-between gap-x-3 gap-y-1 text-sm">
                      <span className="font-medium text-[var(--brand-text)]">
                        {info.method}{' '}
                        <span className="text-xs text-slate-500">({info.count} vendas)</span>
                      </span>
                      <span className="font-mono font-bold text-[var(--brand-text)] tabular-nums">
                        {formatCurrency(info.total)} ({pct}%)
                      </span>
                    </div>
                    <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${pct}%`,
                          backgroundColor: 'var(--brand-primary)',
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Despesas por Categoria */}
        <section className="bg-white border border-[var(--brand-border)] rounded-xl p-5">
          <h3 className="font-display text-base font-bold text-[var(--brand-text)] mb-4">
            Despesas por Categoria
          </h3>
          {reportData.expensesByCategory.length === 0 ? (
            <p className="text-sm text-slate-500 py-4">Sem despesas registradas no período.</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {reportData.expensesByCategory.map((row) => (
                <div key={row.categoria} className="py-2.5 flex items-center justify-between gap-3 text-sm">
                  <div className="min-w-0">
                    <span className="font-medium text-[var(--brand-text)] block truncate">{row.categoria}</span>
                    {row.pendente > 0 && (
                      <span className="block text-[11px] text-amber-700 font-mono">
                        Pendente: {formatCurrency(row.pendente)}
                      </span>
                    )}
                  </div>
                  <span className="font-mono font-bold text-rose-700 tabular-nums shrink-0">
                    {formatCurrency(row.total)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Produtos Mais Vendidos */}
        <section className="bg-white border border-[var(--brand-border)] rounded-xl p-5">
          <h3 className="font-display text-base font-bold text-[var(--brand-text)] mb-4">
            Produtos Mais Vendidos no Período
          </h3>
          {reportData.topProducts.length === 0 ? (
            <p className="text-sm text-slate-500 py-4">Sem itens vendidos no período.</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {reportData.topProducts.slice(0, 6).map((item, idx) => (
                <div key={item.productId || item.name} className="py-2.5 flex items-center justify-between gap-3 text-sm">
                  <div className="min-w-0">
                    <span className="font-mono text-xs text-slate-400 mr-2">
                      0{idx + 1}.
                    </span>
                    <span className="font-medium text-[var(--brand-text)]">{item.name}</span>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="font-mono font-bold text-[var(--brand-text)] tabular-nums">
                      {formatCurrency(item.revenue)}
                    </p>
                    <p className="font-mono text-[11px] text-slate-500 tabular-nums">
                      {formatQuantity(item.qty)} un/kg
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Posição Patrimonial de Estoque */}
        <section
          className="rounded-xl p-5 flex flex-col justify-between border border-b-[3px]"
          style={{
            backgroundColor: 'var(--brand-banner-bg)',
            color: 'var(--brand-banner-text)',
            borderColor: 'var(--brand-border)',
            borderBottomColor: 'var(--brand-accent)',
          }}
        >
          <div>
            <h3 className="font-display text-base font-bold">
              Valoração Atual do Estoque
            </h3>
            <p className="text-xs mt-1" style={{ color: 'var(--brand-banner-muted)' }}>
              Patrimônio imobilizado em mercadorias na loja selecionada
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 my-6">
            <div
              className="p-4 rounded-lg border"
              style={{
                backgroundColor: activeTheme.isLightTheme
                  ? 'rgba(255, 255, 255, 0.72)'
                  : 'rgba(255, 255, 255, 0.08)',
                borderColor: activeTheme.isLightTheme
                  ? 'var(--brand-border)'
                  : 'rgba(255, 255, 255, 0.12)',
              }}
            >
              <p className="text-xs" style={{ color: 'var(--brand-banner-muted)' }}>
                Valor a Preço de Custo
              </p>
              <p className="font-mono text-xl font-bold mt-1 tabular-nums">
                {formatCurrency(reportData.estoqueCusto)}
              </p>
            </div>
            <div
              className="p-4 rounded-lg border"
              style={{
                backgroundColor: activeTheme.isLightTheme
                  ? 'rgba(255, 255, 255, 0.72)'
                  : 'rgba(255, 255, 255, 0.08)',
                borderColor: activeTheme.isLightTheme
                  ? 'var(--brand-border)'
                  : 'rgba(255, 255, 255, 0.12)',
              }}
            >
              <p className="text-xs" style={{ color: 'var(--brand-banner-muted)' }}>
                Potencial de Venda
              </p>
              <p
                className="font-mono text-xl font-bold mt-1 tabular-nums"
                style={{
                  color: activeTheme.isLightTheme ? 'var(--brand-banner-text)' : '#22D3EE',
                }}
              >
                {formatCurrency(reportData.estoqueVenda)}
              </p>
            </div>
          </div>

          <div
            className="text-xs flex flex-wrap items-center justify-between gap-2 pt-3 border-t"
            style={{
              color: 'var(--brand-banner-muted)',
              borderTopColor: activeTheme.isLightTheme
                ? 'var(--brand-border)'
                : 'rgba(255, 255, 255, 0.12)',
            }}
          >
            <span>Lucro Bruto Projetado em Estoque</span>
            <span
              className="font-mono font-bold tabular-nums"
              style={{ color: 'var(--brand-banner-text)' }}
            >
              {formatCurrency(reportData.estoqueVenda - reportData.estoqueCusto)}
            </span>
          </div>
        </section>
      </div>
    </div>
  );
};
