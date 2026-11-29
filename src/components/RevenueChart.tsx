import React, { useMemo, useState } from 'react';
import { FinancialTransaction, Sale } from '../types/domain';
import { buildDeduplicatedCashTransactions } from '../utils/financeMetrics';
import { formatCurrency, getOffsetDateISO } from '../utils/formatters';

interface RevenueChartProps {
  transactions: FinancialTransaction[];
  sales?: Sale[];
}

interface DayData {
  dateISO: string;
  label: string;
  receitas: number;
  despesas: number;
}

export const RevenueChart: React.FC<RevenueChartProps> = ({ transactions, sales = [] }) => {
  const dedupedTransactions = useMemo(
    () => buildDeduplicatedCashTransactions(sales, transactions),
    [sales, transactions]
  );

  const daysData: DayData[] = useMemo(() => {
    const result: DayData[] = [];
    for (let offset = -6; offset <= 0; offset++) {
      const dateISO = getOffsetDateISO(offset);
      const parts = dateISO.split('-');
      const label = `${parts[2]}/${parts[1]}`;

      const dayTx = dedupedTransactions.filter((t) => {
        const refDate = (t.dataPagamento || t.dataVencimento).split('T')[0];
        return refDate === dateISO && t.status === 'PAGO';
      });

      const receitas = dayTx
        .filter((t) => t.tipo === 'RECEITA')
        .reduce((sum, t) => sum + t.valor, 0);
      const despesas = dayTx
        .filter((t) => t.tipo === 'DESPESA')
        .reduce((sum, t) => sum + t.valor, 0);

      result.push({ dateISO, label, receitas, despesas });
    }
    return result;
  }, [dedupedTransactions]);

  const [selectedIdx, setSelectedIdx] = useState<number>(daysData.length - 1);

  const maxVal = useMemo(() => {
    const peak = Math.max(
      ...daysData.flatMap((d) => [d.receitas, d.despesas]),
      100
    );
    return Math.ceil(peak / 100) * 100;
  }, [daysData]);

  const activeDay = daysData[selectedIdx] || daysData[daysData.length - 1];

  return (
    <div
      className="bg-white border rounded-xl p-4 sm:p-6"
      style={{ borderColor: 'var(--brand-border)' }}
    >
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-5">
        <div>
          <h3 className="font-display text-base font-bold" style={{ color: 'var(--brand-text)' }}>
            Fluxo Financeiro (Últimos 7 dias)
          </h3>
          <p className="text-xs mt-0.5" style={{ color: 'var(--brand-muted)' }}>
            Toque ou passe o cursor em um dia para detalhar entradas e saídas pagas
          </p>
        </div>

        <div className="flex items-center gap-4 text-xs shrink-0" style={{ color: 'var(--brand-muted)' }}>
          <span className="flex items-center gap-1.5">
            <span
              className="w-2.5 h-2.5 rounded-xs inline-block"
              style={{ backgroundColor: 'var(--brand-primary)' }}
            />
            Receitas
          </span>
          <span className="flex items-center gap-1.5">
            <span
              className="w-2.5 h-2.5 rounded-xs inline-block"
              style={{ backgroundColor: 'var(--brand-text)' }}
            />
            Despesas
          </span>
        </div>
      </div>

      {/* Resumo interativo do dia selecionado */}
      <div
        className="grid grid-cols-1 min-[360px]:grid-cols-3 gap-2 sm:gap-3 p-3 rounded-lg border mb-5"
        style={{
          backgroundColor: 'var(--brand-bg)',
          borderColor: 'var(--brand-border)',
        }}
      >
        <div className="min-w-0">
          <span className="block text-[11px] font-medium" style={{ color: 'var(--brand-muted)' }}>
            Data
          </span>
          <span
            className="font-mono text-xs sm:text-sm font-semibold tabular-nums block truncate"
            style={{ color: 'var(--brand-text)' }}
          >
            {activeDay.label}
          </span>
        </div>
        <div className="min-w-0">
          <span className="block text-[11px] font-medium" style={{ color: 'var(--brand-muted)' }}>
            Receitas
          </span>
          <span
            className="font-mono text-xs sm:text-sm font-semibold tabular-nums block truncate"
            style={{ color: 'var(--brand-text)' }}
          >
            {formatCurrency(activeDay.receitas)}
          </span>
        </div>
        <div className="min-w-0">
          <span className="block text-[11px] font-medium" style={{ color: 'var(--brand-muted)' }}>
            Despesas
          </span>
          <span
            className="font-mono text-xs sm:text-sm font-semibold tabular-nums block truncate"
            style={{ color: 'var(--brand-text)' }}
          >
            {formatCurrency(activeDay.despesas)}
          </span>
        </div>
      </div>

      {/* Gráfico de barras responsivo */}
      <div className="grid grid-cols-7 gap-1 sm:gap-3 items-end h-44 pt-2">
        {daysData.map((day, idx) => {
          const recH = Math.max(day.receitas > 0 ? 6 : 2, Math.round((day.receitas / maxVal) * 100));
          const despH = Math.max(day.despesas > 0 ? 6 : 2, Math.round((day.despesas / maxVal) * 100));
          const isSelected = idx === selectedIdx;

          return (
            <button
              key={day.dateISO}
              type="button"
              onClick={() => setSelectedIdx(idx)}
              onMouseEnter={() => setSelectedIdx(idx)}
              className="group min-w-0 flex flex-col items-center h-full justify-end rounded-lg px-0.5 sm:px-1 py-1.5 transition-colors focus:outline-none"
              style={
                isSelected
                  ? {
                      backgroundColor: 'var(--brand-soft)',
                      boxShadow: 'inset 0 -2px 0 0 var(--brand-accent)',
                    }
                  : undefined
              }
            >
              <div className="w-full flex items-end justify-center gap-0.5 sm:gap-1.5 flex-1">
                <div
                  className="w-2.5 sm:w-4 rounded-t-sm transition-all duration-200"
                  style={{ height: `${recH}%`, backgroundColor: 'var(--brand-primary)' }}
                  title={`Receitas: ${formatCurrency(day.receitas)}`}
                />
                <div
                  className="w-2.5 sm:w-4 rounded-t-sm transition-all duration-200"
                  style={{ height: `${despH}%`, backgroundColor: 'var(--brand-text)' }}
                  title={`Despesas: ${formatCurrency(day.despesas)}`}
                />
              </div>
              <span
                className={`mt-2 text-[10px] sm:text-[11px] font-mono tabular-nums ${
                  isSelected ? 'font-bold' : ''
                }`}
                style={{ color: isSelected ? 'var(--brand-text)' : 'var(--brand-muted)' }}
              >
                {day.label}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
};
