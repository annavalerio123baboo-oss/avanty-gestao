import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  Building2,
  Calculator,
  Lock,
  PackagePlus,
  Search,
  ShoppingCart,
  Unlock,
  Wallet,
} from 'lucide-react';
import { RevenueChart } from '../components/RevenueChart';
import { useGestao } from '../context/GestaoContext';
import { ScreenId } from '../types/domain';
import { formatCurrency, formatDateTime, formatQuantity, getTodayISO } from '../utils/formatters';

interface DashboardScreenProps {
  onNavigate: (screen: ScreenId) => void;
}

export const DashboardScreen: React.FC<DashboardScreenProps> = ({ onNavigate }) => {
  const {
    activeCompany,
    activeTheme,
    companyProducts,
    companySales,
    companyTransactions,
    activeCashSession,
    isCashControlEnabled,
    currentPermissions,
  } = useGestao();

  const [quickSearch, setQuickSearch] = useState('');
  const [logoError, setLogoError] = useState(false);

  useEffect(() => {
    setLogoError(false);
  }, [activeTheme.logoUrl, activeCompany.id]);

  const today = getTodayISO();

  const metrics = useMemo(() => {
    const validSales = companySales.filter((s) => s.status === 'CONCLUIDA');
    const todaySales = validSales.filter((s) => s.createdAt.startsWith(today));
    const vendasHojeTotal = todaySales.reduce((acc, s) => acc + s.total, 0);

    const paidRevenues = companyTransactions
      .filter((t) => t.tipo === 'RECEITA' && t.status === 'PAGO')
      .reduce((acc, t) => acc + t.valor, 0);

    const paidExpenses = companyTransactions
      .filter((t) => t.tipo === 'DESPESA' && t.status === 'PAGO')
      .reduce((acc, t) => acc + t.valor, 0);

    const pendingExpenses = companyTransactions
      .filter((t) => t.tipo === 'DESPESA' && t.status === 'PENDENTE')
      .reduce((acc, t) => acc + t.valor, 0);

    const activeProducts = companyProducts.filter((p) => p.ativo !== false);
    const lowStock = activeProducts.filter((p) => p.estoqueAtual <= p.estoqueMinimo);
    const outOfStock = activeProducts.filter((p) => p.estoqueAtual <= 0);

    return {
      vendasHojeTotal,
      vendasHojeCount: todaySales.length,
      paidRevenues,
      paidExpenses,
      saldoLiquido: paidRevenues - paidExpenses,
      pendingExpenses,
      lowStock,
      outOfStockCount: outOfStock.length,
    };
  }, [companyProducts, companySales, companyTransactions, today]);

  const quickSearchResults = useMemo(() => {
    const q = quickSearch.trim().toLowerCase();
    if (!q) return [];
    return companyProducts
      .filter((p) => p.ativo !== false)
      .filter(
        (p) =>
          p.nome.toLowerCase().includes(q) ||
          p.codigoBarras.toLowerCase().includes(q) ||
          p.codigoAvt.toLowerCase().includes(q) ||
          p.categoria.toLowerCase().includes(q)
      )
      .slice(0, 5);
  }, [quickSearch, companyProducts]);

  const showLogo = Boolean(activeTheme.logoUrl) && !logoError;

  return (
    <div className="space-y-6">
      {/* Banner / Cabeçalho Executivo da Unidade */}
      <section
        className="rounded-xl p-4 sm:p-6 flex flex-col md:flex-row md:items-center md:justify-between gap-4 border"
        style={{
          backgroundColor: 'var(--brand-banner-bg)',
          color: 'var(--brand-banner-text)',
          borderColor: 'var(--brand-border)',
          boxShadow: 'inset 0 -3px 0 0 var(--brand-accent)',
        }}
      >
        <div className="flex items-center gap-4 min-w-0">
          {showLogo && (
            <div
              className="h-14 sm:h-16 max-w-[160px] sm:max-w-[200px] rounded-xl border bg-white px-2.5 py-1.5 flex items-center justify-center overflow-hidden shrink-0"
              style={{ borderColor: 'var(--brand-accent)' }}
            >
              <img
                src={activeTheme.logoUrl}
                alt={activeTheme.nomeComercial}
                referrerPolicy="no-referrer"
                onError={() => setLogoError(true)}
                className="h-full w-auto max-w-full object-contain"
              />
            </div>
          )}
          <div className="space-y-1 min-w-0">
            <div
              className="flex flex-wrap items-center gap-2 text-xs font-semibold"
              style={{ color: 'var(--brand-banner-muted)' }}
            >
              <span>{activeTheme.nomeComercial}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{activeCompany.cnpj}</span>
            </div>
            <h2 className="font-display text-xl sm:text-2xl font-bold tracking-tight">
              {showLogo ? 'Visão Geral da Operação' : activeTheme.nomeComercial}
            </h2>
            <p className="text-xs sm:text-sm" style={{ color: 'var(--brand-banner-muted)' }}>
              {showLogo
                ? 'Acompanhe vendas do PDV, reposição de estoque e fluxo financeiro em tempo real.'
                : 'Visão geral da operação · Vendas do PDV, estoque e fluxo financeiro em tempo real.'}
            </p>
          </div>
        </div>

        {/* Barra de consulta rápida por nome, código EAN ou código AVT */}
        <div className="relative w-full md:w-80">
          <Search
            className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
            style={{ color: 'var(--brand-banner-muted)' }}
          />
          <input
            type="text"
            value={quickSearch}
            onChange={(e) => setQuickSearch(e.target.value)}
            placeholder="Consultar produto, EAN ou AVT..."
            className="w-full min-h-[44px] pl-10 pr-4 rounded-lg border text-sm focus:outline-none"
            style={{
              backgroundColor: activeTheme.isLightTheme ? '#FFFFFF' : 'rgba(255,255,255,0.10)',
              borderColor: activeTheme.isLightTheme
                ? 'var(--brand-border)'
                : 'rgba(255,255,255,0.18)',
              color: activeTheme.isLightTheme ? 'var(--brand-text)' : '#FFFFFF',
            }}
          />
          {quickSearch.trim() !== '' && (
            <div
              className="absolute left-0 right-0 top-full mt-2 bg-white rounded-xl border shadow-xl z-20 overflow-hidden"
              style={{ borderColor: 'var(--brand-border)', color: 'var(--brand-text)' }}
            >
              {quickSearchResults.length === 0 ? (
                <div className="p-4 text-xs" style={{ color: 'var(--brand-muted)' }}>
                  Nenhum produto encontrado para "{quickSearch}".
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {quickSearchResults.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        setQuickSearch('');
                        onNavigate('products');
                      }}
                      className="w-full px-4 py-3 text-left hover:bg-slate-50 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-semibold truncate">{p.nome}</p>
                        <p
                          className="text-xs font-mono tabular-nums"
                          style={{ color: 'var(--brand-muted)' }}
                        >
                          {p.codigoAvt}
                          {p.codigoBarras ? ` · ${p.codigoBarras}` : ''} · Estoque:{' '}
                          {formatQuantity(p.estoqueAtual, p.unidade)} {p.unidade}
                        </p>
                      </div>
                      <span
                        className="font-mono text-sm font-bold tabular-nums shrink-0"
                        style={{ color: 'var(--brand-text)' }}
                      >
                        {formatCurrency(p.precoVenda)}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      {/* KPIs Principais (Grid 4 Colunas) */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div
          className="bg-white border rounded-xl p-4 sm:p-5 flex flex-col justify-between min-w-0"
          style={{ borderColor: 'var(--brand-border)' }}
        >
          <div
            className="flex items-center justify-between text-xs font-medium"
            style={{ color: 'var(--brand-muted)' }}
          >
            <span>Vendas Hoje</span>
            <ArrowUpRight className="w-4 h-4 shrink-0" style={{ color: 'var(--brand-primary)' }} />
          </div>
          <div className="mt-3">
            <p
              className="font-mono text-xl sm:text-2xl font-bold tabular-nums"
              style={{ color: 'var(--brand-text)' }}
            >
              {formatCurrency(metrics.vendasHojeTotal)}
            </p>
            <p className="text-xs mt-1 tabular-nums" style={{ color: 'var(--brand-muted)' }}>
              {metrics.vendasHojeCount}{' '}
              {metrics.vendasHojeCount === 1 ? 'venda concluída' : 'vendas concluídas'}
            </p>
          </div>
        </div>

        <div
          className="bg-white border rounded-xl p-4 sm:p-5 flex flex-col justify-between min-w-0"
          style={{ borderColor: 'var(--brand-border)' }}
        >
          <div
            className="flex items-center justify-between text-xs font-medium"
            style={{ color: 'var(--brand-muted)' }}
          >
            <span>Receitas Recebidas</span>
            <span className="w-7 h-7 rounded-md bg-[#F4B6C8]/45 border border-[#F4B6C8] flex items-center justify-center text-[#6D1739] shrink-0">
              <ArrowUpRight className="w-4 h-4" />
            </span>
          </div>
          <div className="mt-3">
            <p className="font-mono text-xl sm:text-2xl font-bold text-[#8B1E47] tabular-nums">
              {formatCurrency(metrics.paidRevenues)}
            </p>
            <p className="text-xs mt-1" style={{ color: 'var(--brand-muted)' }}>
              Total acumulado no período
            </p>
          </div>
        </div>

        <div
          className="bg-white border rounded-xl p-4 sm:p-5 flex flex-col justify-between min-w-0"
          style={{ borderColor: 'var(--brand-border)' }}
        >
          <div
            className="flex items-center justify-between text-xs font-medium"
            style={{ color: 'var(--brand-muted)' }}
          >
            <span>Despesas Pagas</span>
            <ArrowDownRight className="w-4 h-4 text-rose-600 shrink-0" />
          </div>
          <div className="mt-3">
            <p
              className="font-mono text-xl sm:text-2xl font-bold tabular-nums"
              style={{ color: 'var(--brand-text)' }}
            >
              {formatCurrency(metrics.paidExpenses)}
            </p>
            <p className="text-xs mt-1 tabular-nums" style={{ color: 'var(--brand-muted)' }}>
              A pagar: {formatCurrency(metrics.pendingExpenses)}
            </p>
          </div>
        </div>

        <div
          className="bg-white border rounded-xl p-4 sm:p-5 flex flex-col justify-between min-w-0"
          style={{ borderColor: 'var(--brand-border)' }}
        >
          <div
            className="flex items-center justify-between text-xs font-medium"
            style={{ color: 'var(--brand-muted)' }}
          >
            <span>Saldo em Caixa</span>
            <Wallet className="w-4 h-4 shrink-0" style={{ color: 'var(--brand-primary)' }} />
          </div>
          <div className="mt-3">
            <p
              className={`font-mono text-xl sm:text-2xl font-bold tabular-nums ${
                metrics.saldoLiquido < 0 ? 'text-rose-700' : ''
              }`}
              style={metrics.saldoLiquido >= 0 ? { color: 'var(--brand-text)' } : undefined}
            >
              {formatCurrency(metrics.saldoLiquido)}
            </p>
            <p className="text-xs mt-1 tabular-nums" style={{ color: 'var(--brand-muted)' }}>
              {metrics.lowStock.length} itens em alerta de estoque
            </p>
          </div>
        </div>
      </section>

      {/* Atalhos Operacionais (Touch-friendly Android + Desktop) */}
      <section className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3">
        {currentPermissions.operarPdv && (
          <button
            type="button"
            onClick={() => onNavigate('sales')}
            className="min-h-[56px] p-3 sm:p-4 rounded-xl flex items-center gap-2 sm:gap-3 text-left transition-opacity hover:opacity-90"
            style={{
              backgroundColor: 'var(--brand-primary)',
              color: 'var(--brand-on-primary)',
            }}
          >
            <ShoppingCart className="w-5 h-5 shrink-0" />
            <div className="min-w-0">
              <p className="text-sm font-bold truncate">Abrir PDV</p>
              <p className="text-[11px] opacity-85 truncate">Registrar venda</p>
            </div>
          </button>
        )}

        <button
          type="button"
          onClick={() => onNavigate('products')}
          className="min-h-[56px] p-3 sm:p-4 rounded-xl bg-white hover:bg-slate-50 border flex items-center gap-2 sm:gap-3 text-left transition-colors"
          style={{ borderColor: 'var(--brand-border)', color: 'var(--brand-text)' }}
        >
          <PackagePlus className="w-5 h-5 shrink-0" style={{ color: 'var(--brand-primary)' }} />
          <div className="min-w-0">
            <p className="text-sm font-bold truncate">Produtos</p>
            <p className="text-[11px] truncate" style={{ color: 'var(--brand-muted)' }}>
              Catálogo e estoque
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('finance')}
          className="min-h-[56px] p-3 sm:p-4 rounded-xl bg-white hover:bg-slate-50 border flex items-center gap-2 sm:gap-3 text-left transition-colors"
          style={{ borderColor: 'var(--brand-border)', color: 'var(--brand-text)' }}
        >
          <Wallet className="w-5 h-5 shrink-0" style={{ color: 'var(--brand-primary)' }} />
          <div className="min-w-0">
            <p className="text-sm font-bold truncate">Financeiro</p>
            <p className="text-[11px] truncate" style={{ color: 'var(--brand-muted)' }}>
              Despesas e receitas
            </p>
          </div>
        </button>

        {currentPermissions.verRelatorios && (
          <button
            type="button"
            onClick={() => onNavigate('reports')}
            className="min-h-[56px] p-3 sm:p-4 rounded-xl bg-white hover:bg-slate-50 border flex items-center gap-2 sm:gap-3 text-left transition-colors"
            style={{ borderColor: 'var(--brand-border)', color: 'var(--brand-text)' }}
          >
            <BarChart3 className="w-5 h-5 shrink-0" style={{ color: 'var(--brand-primary)' }} />
            <div className="min-w-0">
              <p className="text-sm font-bold truncate">Relatórios</p>
              <p className="text-[11px] truncate" style={{ color: 'var(--brand-muted)' }}>
                DRE e exportação
              </p>
            </div>
          </button>
        )}
      </section>

      {/* Status rápido de Controle de Caixa */}
      <section
        className="bg-white border rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        style={{ borderColor: 'var(--brand-border)' }}
      >
        <div className="flex items-center gap-3 min-w-0">
          <div
            className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${
              activeCashSession
                ? 'bg-[#F4B6C8]/45 border border-[#F4B6C8] text-[#6D1739]'
                : 'bg-slate-100 text-slate-600'
            }`}
          >
            {activeCashSession ? <Unlock className="w-5 h-5" /> : <Lock className="w-5 h-5" />}
          </div>
          <div className="min-w-0">
            <p className="text-sm font-bold truncate" style={{ color: 'var(--brand-text)' }}>
              {activeCashSession
                ? `Caixa Aberto · ${activeCashSession.codigo}`
                : 'Controle de Caixa · Nenhuma sessão aberta'}
            </p>
            <p className="text-xs truncate" style={{ color: 'var(--brand-muted)' }}>
              {activeCashSession
                ? `Operador: ${activeCashSession.operadorAbertura} · Abertura: ${formatDateTime(activeCashSession.dataHoraAbertura)}`
                : isCashControlEnabled
                  ? 'Abra o caixa para iniciar as vendas no PDV ou conferir sessões anteriores.'
                  : 'Controle obrigatório no PDV desativado para esta empresa.'}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('cash_register')}
          className="w-full sm:w-auto min-h-[44px] sm:min-h-[40px] px-4 rounded-lg border text-xs font-semibold inline-flex items-center justify-center gap-2 shrink-0 hover:bg-slate-50"
          style={{ borderColor: 'var(--brand-border)', color: 'var(--brand-text)' }}
        >
          <Calculator className="w-4 h-4" style={{ color: 'var(--brand-primary)' }} />
          <span>{activeCashSession ? 'Movimentar / Fechar Caixa' : 'Abrir Controle de Caixa'}</span>
        </button>
      </section>

      {/* Gráfico + Alertas de Estoque */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2">
          <RevenueChart transactions={companyTransactions} sales={companySales} />
        </div>

        <div
          className="bg-white border rounded-xl p-5 flex flex-col"
          style={{ borderColor: 'var(--brand-border)' }}
        >
          <div className="flex items-center justify-between gap-2 mb-4">
            <div>
              <h3 className="font-display text-base font-bold" style={{ color: 'var(--brand-text)' }}>
                Reposição de Estoque
              </h3>
              <p className="text-xs" style={{ color: 'var(--brand-muted)' }}>
                Itens abaixo ou no limite mínimo
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('products')}
              className="text-xs font-semibold hover:underline flex items-center gap-1 whitespace-nowrap shrink-0"
              style={{ color: 'var(--brand-text)' }}
            >
              <span>Gerenciar</span>
              <ArrowRight className="w-3.5 h-3.5" style={{ color: 'var(--brand-primary)' }} />
            </button>
          </div>

          {metrics.lowStock.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center py-8">
              <p className="text-sm font-medium" style={{ color: 'var(--brand-text)' }}>
                Estoque em dia
              </p>
              <p className="text-xs mt-1" style={{ color: 'var(--brand-muted)' }}>
                Todos os itens estão acima do estoque mínimo.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 flex-1">
              {metrics.lowStock.slice(0, 6).map((item) => {
                const isZero = item.estoqueAtual <= 0;
                return (
                  <div key={item.id} className="py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium truncate" style={{ color: 'var(--brand-text)' }}>
                        {item.nome}
                      </p>
                      <p
                        className="text-xs font-mono tabular-nums"
                        style={{ color: 'var(--brand-muted)' }}
                      >
                        Mín: {formatQuantity(item.estoqueMinimo, item.unidade)} {item.unidade} ·{' '}
                        {item.codigoBarras || item.codigoAvt}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <AlertTriangle
                        className={`w-4 h-4 ${isZero ? 'text-rose-600' : 'text-amber-600'}`}
                      />
                      <span
                        className={`font-mono text-sm font-bold tabular-nums ${
                          isZero ? 'text-rose-700' : 'text-amber-700'
                        }`}
                      >
                        {formatQuantity(item.estoqueAtual, item.unidade)} {item.unidade}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* Últimas Vendas Realizadas */}
      <section
        className="bg-white border rounded-xl overflow-hidden"
        style={{ borderColor: 'var(--brand-border)' }}
      >
        <div
          className="px-5 py-4 border-b flex items-center justify-between gap-4"
          style={{ borderColor: 'var(--brand-border)' }}
        >
          <div>
            <h3 className="font-display text-base font-bold" style={{ color: 'var(--brand-text)' }}>
              Últimas Vendas Registradas
            </h3>
            <p className="text-xs" style={{ color: 'var(--brand-muted)' }}>
              Histórico recente do ponto de venda da unidade selecionada
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('sales')}
            className="text-xs font-semibold hover:underline flex items-center gap-1 whitespace-nowrap shrink-0"
            style={{ color: 'var(--brand-text)' }}
          >
            <span>Ver todas</span>
            <ArrowRight className="w-3.5 h-3.5" style={{ color: 'var(--brand-primary)' }} />
          </button>
        </div>

        {companySales.length === 0 ? (
          <div className="p-8 text-center">
            <p className="text-sm font-medium" style={{ color: 'var(--brand-text)' }}>
              Nenhuma venda registrada ainda
            </p>
            {currentPermissions.operarPdv && (
              <button
                type="button"
                onClick={() => onNavigate('sales')}
                className="mt-3 min-h-[44px] px-4 py-2 rounded-lg text-sm font-semibold"
                style={{
                  backgroundColor: 'var(--brand-primary)',
                  color: 'var(--brand-on-primary)',
                }}
              >
                Registrar Primeira Venda
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr
                    className="border-b text-xs font-semibold"
                    style={{
                      backgroundColor: 'var(--brand-bg)',
                      borderColor: 'var(--brand-border)',
                      color: 'var(--brand-muted)',
                    }}
                  >
                    <th className="py-3 px-4">Cupom</th>
                    <th className="py-3 px-4">Data / Hora</th>
                    <th className="py-3 px-4">Pagamento</th>
                    <th className="py-3 px-4 text-right">Itens</th>
                    <th className="py-3 px-4 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {companySales.slice(0, 5).map((sale) => (
                    <tr key={sale.id} className="hover:bg-slate-50/80">
                      <td
                        className="py-3 px-4 font-mono font-semibold tabular-nums"
                        style={{ color: 'var(--brand-text)' }}
                      >
                        #{sale.numero}
                        {sale.status === 'CANCELADA' && (
                          <span className="ml-2 text-xs font-sans font-medium text-rose-600">
                            Cancelada
                          </span>
                        )}
                      </td>
                      <td
                        className="py-3 px-4 font-mono text-xs tabular-nums"
                        style={{ color: 'var(--brand-muted)' }}
                      >
                        {formatDateTime(sale.createdAt)}
                      </td>
                      <td className="py-3 px-4">{sale.formaPagamento}</td>
                      <td
                        className="py-3 px-4 text-right font-mono tabular-nums"
                        style={{ color: 'var(--brand-muted)' }}
                      >
                        {sale.itens.length} {sale.itens.length === 1 ? 'item' : 'itens'}
                      </td>
                      <td
                        className="py-3 px-4 text-right font-mono font-bold tabular-nums"
                        style={{ color: 'var(--brand-text)' }}
                      >
                        {formatCurrency(sale.total)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="md:hidden divide-y divide-slate-100">
              {companySales.slice(0, 5).map((sale) => (
                <div key={sale.id} className="p-4 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span
                        className="font-mono text-sm font-bold tabular-nums"
                        style={{ color: 'var(--brand-text)' }}
                      >
                        #{sale.numero}
                      </span>
                      {sale.status === 'CANCELADA' && (
                        <span className="text-[11px] font-medium text-rose-600">Cancelada</span>
                      )}
                      <span className="text-xs font-medium text-slate-600">
                        · {sale.formaPagamento}
                      </span>
                    </div>
                    <p
                      className="text-[11px] font-mono tabular-nums mt-0.5 truncate"
                      style={{ color: 'var(--brand-muted)' }}
                    >
                      {formatDateTime(sale.createdAt)} · {sale.itens.length}{' '}
                      {sale.itens.length === 1 ? 'item' : 'itens'}
                    </p>
                  </div>
                  <span
                    className="font-mono text-sm font-bold tabular-nums shrink-0"
                    style={{ color: 'var(--brand-text)' }}
                  >
                    {formatCurrency(sale.total)}
                  </span>
                </div>
              ))}
            </div>
          </>
        )}
      </section>

      {/* Rodapé informativo discreto de empresa */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs pt-1" style={{ color: 'var(--brand-muted)' }}>
        <span className="flex items-center gap-1.5 min-w-0">
          <Building2 className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--brand-primary)' }} />
          <span className="truncate">{activeCompany.razaoSocial}</span>
        </span>
        <button
          type="button"
          onClick={() => onNavigate('companies')}
          className="hover:underline font-medium text-left sm:text-right min-h-[36px] flex items-center"
          style={{ color: 'var(--brand-text)' }}
        >
          Gerenciar e personalizar empresas
        </button>
      </div>
    </div>
  );
};
