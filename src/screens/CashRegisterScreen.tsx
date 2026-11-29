import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownCircle,
  ArrowUpCircle,
  Calculator,
  CheckCircle2,
  Eye,
  History,
  Lock,
  Printer,
  ShieldCheck,
  ShoppingCart,
  Unlock,
  UserCheck,
  X,
  XCircle,
} from 'lucide-react';
import { useGestao } from '../context/GestaoContext';
import {
  CashStatusMessageKind,
  CashStatusMessageModal,
} from '../components/CashStatusMessageModal';
import { CashMovementType, CashRegisterSession, ScreenId } from '../types/domain';
import {
  computeCashSessionMetrics,
  formatSalePaymentLabel,
  getSalePaymentSplits,
} from '../utils/cashRegister';
import { formatCurrency, formatDateTime, parseDecimalInput, roundMoney } from '../utils/formatters';

interface CashRegisterScreenProps {
  onNavigate?: (screen: ScreenId) => void;
}

export const CashRegisterScreen: React.FC<CashRegisterScreenProps> = ({ onNavigate }) => {
  const {
    activeCompany,
    activeTheme,
    currentUser,
    currentMembership,
    currentPermissions,
    companyMembers,
    companyIdentityAudits,
    companyCashSessions,
    companyCashMovements,
    companySales,
    activeCashSession,
    isCashControlEnabled,
    openCashSession,
    registerCashMovement,
    closeCashSession,
    setCashControlEnabled,
    updateCompanyMemberPermissions,
  } = useGestao();

  const authenticatedOperatorName = currentUser?.nome || 'Operador Autenticado';
  const canOpenCloseCash = currentPermissions.abrirFecharCaixa;
  const canOperatePdvCash = currentPermissions.operarPdv;
  const canManageCashConfig = currentPermissions.gerenciarEmpresaConfig;
  const isOwner =
    currentMembership?.papel === 'ADMIN' && currentPermissions.gerenciarUsuariosPermissoes;

  const [activeTab, setActiveTab] = useState<'current' | 'history' | 'permissions'>('current');
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  // Filtros do histórico
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ABERTA' | 'FECHADA'>('ALL');
  const [historySearch, setHistorySearch] = useState('');

  // Modal Abrir Caixa
  const [openModalVisible, setOpenModalVisible] = useState(false);
  const [openInitialCash, setOpenInitialCash] = useState('0,00');
  const [openObs, setOpenObs] = useState('');

  // Modal Sangria / Suprimento
  const [movementModalType, setMovementModalType] = useState<CashMovementType | null>(null);
  const [movementValue, setMovementValue] = useState('');
  const [movementReason, setMovementReason] = useState('');

  // Modal Fechar Caixa
  const [closeModalVisible, setCloseModalVisible] = useState(false);
  const [closeCountedCash, setCloseCountedCash] = useState('');
  const [closeObs, setCloseObs] = useState('');

  // Modal Relatório / Impressão
  const [reportSession, setReportSession] = useState<CashRegisterSession | null>(null);

  // Modal Mensagem Especial (Abertura / Fechamento confirmado)
  const [statusMessageModal, setStatusMessageModal] = useState<{
    kind: CashStatusMessageKind;
    closedSession?: CashRegisterSession;
  } | null>(null);

  useEffect(() => {
    setFeedback(null);
    setOpenModalVisible(false);
    setMovementModalType(null);
    setCloseModalVisible(false);
    setReportSession(null);
    setStatusMessageModal(null);
    if (!isOwner && activeTab === 'permissions') {
      setActiveTab('current');
    }
  }, [activeCompany.id, isOwner, activeTab]);

  const activeSessionMetrics = useMemo(() => {
    if (!activeCashSession) return null;
    return computeCashSessionMetrics(activeCashSession, companySales, companyCashMovements);
  }, [activeCashSession, companySales, companyCashMovements]);

  const activeSessionSales = useMemo(() => {
    if (!activeCashSession) return [];
    return companySales.filter(
      (s) => s.cashSessionId === activeCashSession.id && s.status === 'CONCLUIDA'
    );
  }, [activeCashSession, companySales]);

  const activeSessionMovements = useMemo(() => {
    if (!activeCashSession) return [];
    return companyCashMovements.filter((m) => m.sessionId === activeCashSession.id);
  }, [activeCashSession, companyCashMovements]);

  const lastClosedSession = useMemo(
    () => companyCashSessions.find((s) => s.status === 'FECHADA') || null,
    [companyCashSessions]
  );

  const filteredHistorySessions = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return companyCashSessions.filter((cs) => {
      if (statusFilter !== 'ALL' && cs.status !== statusFilter) return false;
      if (!q) return true;
      return (
        cs.codigo.toLowerCase().includes(q) ||
        cs.operadorAbertura.toLowerCase().includes(q) ||
        (cs.operadorFechamento || '').toLowerCase().includes(q)
      );
    });
  }, [companyCashSessions, statusFilter, historySearch]);

  const parsedCloseCounted = useMemo(() => {
    if (closeCountedCash.trim() === '') return null;
    const val = parseDecimalInput(closeCountedCash);
    if (!Number.isFinite(val) || val < 0) return null;
    return roundMoney(val);
  }, [closeCountedCash]);

  const closePreviewDiff = useMemo(() => {
    if (!activeSessionMetrics || parsedCloseCounted === null) return null;
    return roundMoney(parsedCloseCounted - activeSessionMetrics.valorEsperadoDinheiro);
  }, [activeSessionMetrics, parsedCloseCounted]);

  const reportMetrics = useMemo(() => {
    if (!reportSession) return null;
    return computeCashSessionMetrics(reportSession, companySales, companyCashMovements);
  }, [reportSession, companySales, companyCashMovements]);

  const reportMovements = useMemo(() => {
    if (!reportSession) return [];
    return companyCashMovements.filter((m) => m.sessionId === reportSession.id);
  }, [reportSession, companyCashMovements]);

  const reportSales = useMemo(() => {
    if (!reportSession) return [];
    return companySales.filter(
      (s) => s.cashSessionId === reportSession.id && s.status === 'CONCLUIDA'
    );
  }, [reportSession, companySales]);

  const handleToggleCashControl = () => {
    setFeedback(null);
    const res = setCashControlEnabled(!isCashControlEnabled);
    if (!res.ok) {
      setFeedback({
        type: 'error',
        text: res.error || 'Não foi possível alterar o controle de caixa.',
      });
      return;
    }
    setFeedback({
      type: 'success',
      text: !isCashControlEnabled
        ? 'Controle de caixa ativado: o PDV exigirá caixa aberto para finalizar vendas.'
        : 'Controle de caixa desativado para o PDV desta empresa.',
    });
  };

  const handleOpenCashSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const parsedInitial = parseDecimalInput(openInitialCash);
    if (!Number.isFinite(parsedInitial) || parsedInitial < 0) {
      setFeedback({
        type: 'error',
        text: 'Informe um valor inicial válido em dinheiro (ex: 0,00 ou 150,00).',
      });
      return;
    }
    const res = openCashSession({
      operador: authenticatedOperatorName,
      valorInicial: roundMoney(parsedInitial),
      observacao: openObs,
    });
    if (!res.ok || !res.session) {
      setFeedback({ type: 'error', text: res.error || 'Não foi possível abrir o caixa.' });
      return;
    }
    setOpenModalVisible(false);
    setOpenInitialCash('0,00');
    setOpenObs('');
    setActiveTab('current');
    setFeedback({
      type: 'success',
      text: `Caixa ${res.session.codigo} aberto com fundo inicial de ${formatCurrency(res.session.valorInicial)}.`,
    });
    setStatusMessageModal({ kind: 'opening' });
  };

  const handleMovementSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!movementModalType) return;
    setFeedback(null);
    const parsedVal = parseDecimalInput(movementValue);
    if (!Number.isFinite(parsedVal) || parsedVal <= 0) {
      setFeedback({ type: 'error', text: 'Informe um valor maior que zero.' });
      return;
    }
    const res = registerCashMovement({
      sessionId: activeCashSession?.id,
      tipo: movementModalType,
      valor: roundMoney(parsedVal),
      justificativa: movementReason,
      responsavel: authenticatedOperatorName,
    });
    if (!res.ok || !res.movement) {
      setFeedback({
        type: 'error',
        text: res.error || 'Não foi possível registrar a movimentação de caixa.',
      });
      return;
    }
    const label = movementModalType === 'SANGRIA' ? 'Sangria' : 'Suprimento';
    setMovementModalType(null);
    setMovementValue('');
    setMovementReason('');
    setFeedback({
      type: 'success',
      text: `${label} de ${formatCurrency(res.movement.valor)} registrada com sucesso.`,
    });
  };

  const handleCloseCashSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCashSession) return;
    setFeedback(null);
    if (parsedCloseCounted === null) {
      setFeedback({
        type: 'error',
        text: 'Informe o valor contado em dinheiro na gaveta para concluir o fechamento.',
      });
      return;
    }
    const res = closeCashSession({
      sessionId: activeCashSession.id,
      operador: authenticatedOperatorName,
      valorContadoDinheiro: parsedCloseCounted,
      observacao: closeObs,
    });
    if (!res.ok || !res.session) {
      setFeedback({
        type: 'error',
        text: res.error || 'Não foi possível fechar a sessão de caixa.',
      });
      return;
    }
    setCloseModalVisible(false);
    setCloseCountedCash('');
    setCloseObs('');
    setFeedback({
      type: 'success',
      text: `Caixa ${res.session.codigo} fechado com sucesso! Relatório de conferência disponível.`,
    });
    setStatusMessageModal({ kind: 'closing', closedSession: res.session });
  };

  const cashAuditLogs = useMemo(
    () =>
      companyIdentityAudits.filter((log) =>
        [
          'CASH_SESSION_OPENED',
          'CASH_SESSION_CLOSED',
          'CASH_MOVEMENT_RECORDED',
          'CASH_CONTROL_TOGGLED',
          'CASH_AUTH_GRANTED',
          'CASH_AUTH_REVOKED',
          'ROLE_CHANGED',
          'PERMISSIONS_UPDATED',
          'ACCESS_DENIED',
        ].includes(log.action)
      ),
    [companyIdentityAudits]
  );

  const handleToggleEmployeeCashAuth = (targetUserId: string, currentAllowed: boolean, nome: string) => {
    setFeedback(null);
    const res = updateCompanyMemberPermissions(targetUserId, {
      permissions: { abrirFecharCaixa: !currentAllowed },
    });
    if (!res.ok) {
      setFeedback({ type: 'error', text: res.error || 'Erro ao alterar permissão de caixa.' });
      return;
    }
    setFeedback({
      type: 'success',
      text: !currentAllowed
        ? `Autorização para abrir e fechar caixa concedida para ${nome}.`
        : `Autorização para abrir e fechar caixa revogada de ${nome}.`,
    });
  };

  return (
    <>
      <div className={reportSession ? 'space-y-6 no-print' : 'space-y-6'}>
        {/* Cabeçalho de Status e Ações Rápidas */}
        <section
          className="bg-white border rounded-xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4"
          style={{ borderColor: 'var(--brand-border)' }}
        >
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-bold border ${
                  activeCashSession
                    ? 'bg-[#F4B6C8]/45 text-[#5C132E] border-[#F4B6C8]'
                    : 'bg-slate-100 text-slate-700 border-slate-200'
                }`}
              >
                {activeCashSession ? (
                  <>
                    <Unlock className="w-3.5 h-3.5 text-[#7A183D]" />
                    <span>Caixa Aberto · {activeCashSession.codigo}</span>
                  </>
                ) : (
                  <>
                    <Lock className="w-3.5 h-3.5 text-slate-500" />
                    <span>Caixa Fechado</span>
                  </>
                )}
              </span>
              <span className="text-xs font-medium" style={{ color: 'var(--brand-muted)' }}>
                {activeTheme.nomeComercial}
              </span>
            </div>

            <h2 className="font-display text-base sm:text-lg font-bold" style={{ color: 'var(--brand-text)' }}>
              {activeCashSession
                ? `Sessão iniciada em ${formatDateTime(activeCashSession.dataHoraAbertura)} por ${activeCashSession.operadorAbertura}`
                : 'Nenhuma sessão de caixa aberta nesta empresa'}
            </h2>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <label
                className={`inline-flex items-center gap-2 text-xs font-medium select-none ${
                  canManageCashConfig ? 'cursor-pointer' : 'cursor-not-allowed opacity-70'
                }`}
              >
                <input
                  type="checkbox"
                  checked={isCashControlEnabled}
                  disabled={!canManageCashConfig}
                  onChange={handleToggleCashControl}
                  className="w-4 h-4 rounded border-slate-300 accent-[var(--brand-primary)]"
                />
                <span style={{ color: 'var(--brand-text)' }}>
                  Exigir caixa aberto para vender no PDV
                  {!canManageCashConfig && ' (somente Proprietário)'}
                </span>
              </label>

              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-[11px] font-semibold">
                <UserCheck className="w-3.5 h-3.5" />
                <span>Operador: {authenticatedOperatorName}</span>
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto shrink-0">
            {!activeCashSession ? (
              canOpenCloseCash ? (
                <button
                  type="button"
                  onClick={() => {
                    setOpenInitialCash('0,00');
                    setOpenObs('');
                    setOpenModalVisible(true);
                  }}
                  className="w-full sm:w-auto min-h-[44px] px-4 py-2 rounded-lg text-sm font-semibold flex items-center justify-center gap-2 transition-opacity hover:opacity-95"
                  style={{
                    backgroundColor: 'var(--brand-primary)',
                    color: 'var(--brand-on-primary)',
                  }}
                >
                  <Unlock className="w-4 h-4" />
                  <span>Abrir Caixa</span>
                </button>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-amber-200 bg-amber-50 text-amber-800 text-xs font-semibold">
                  <Lock className="w-3.5 h-3.5" />
                  <span>Sem autorização para abrir caixa</span>
                </span>
              )
            ) : (
              <>
                {canOperatePdvCash && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setMovementValue('');
                        setMovementReason('');
                        setMovementModalType('SANGRIA');
                      }}
                      className="flex-1 sm:flex-none min-h-[44px] px-3.5 py-2 rounded-lg border border-rose-200 bg-rose-50 text-rose-800 hover:bg-rose-100 text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5"
                    >
                      <ArrowDownCircle className="w-4 h-4 shrink-0" />
                      <span>Sangria</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMovementValue('');
                        setMovementReason('');
                        setMovementModalType('SUPRIMENTO');
                      }}
                      className="flex-1 sm:flex-none min-h-[44px] px-3.5 py-2 rounded-lg border border-[#E493AB] bg-[#F4B6C8]/45 text-[#5C132E] hover:bg-[#F4B6C8]/75 text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5"
                    >
                      <ArrowUpCircle className="w-4 h-4 shrink-0" />
                      <span>Suprimento</span>
                    </button>
                  </>
                )}
                {onNavigate && canOperatePdvCash && (
                  <button
                    type="button"
                    onClick={() => onNavigate('sales')}
                    className="flex-1 sm:flex-none min-h-[44px] px-3.5 py-2 rounded-lg border text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 bg-white hover:bg-slate-50"
                    style={{ borderColor: 'var(--brand-border)', color: 'var(--brand-text)' }}
                  >
                    <ShoppingCart className="w-4 h-4 shrink-0" style={{ color: 'var(--brand-primary)' }} />
                    <span>Ir para PDV</span>
                  </button>
                )}
                {canOpenCloseCash ? (
                  <button
                    type="button"
                    onClick={() => {
                      setCloseCountedCash('');
                      setCloseObs('');
                      setCloseModalVisible(true);
                    }}
                    className="w-full sm:w-auto min-h-[44px] px-4 py-2 rounded-lg text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 transition-opacity hover:opacity-95"
                    style={{
                      backgroundColor: 'var(--brand-banner-bg)',
                      color: 'var(--brand-banner-text)',
                    }}
                  >
                    <Lock className="w-4 h-4 shrink-0" />
                    <span>Fechar Caixa</span>
                  </button>
                ) : (
                  <span className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-amber-200 bg-amber-50 text-amber-800 text-xs font-semibold">
                    <Lock className="w-3.5 h-3.5" />
                    <span>Sem autorização para fechar caixa</span>
                  </span>
                )}
              </>
            )}
          </div>
        </section>

        {feedback && (
          <div
            role="status"
            className={`p-3.5 rounded-xl border text-sm flex items-center justify-between gap-3 ${
              feedback.type === 'error'
                ? 'bg-rose-50 border-rose-200 text-rose-800'
                : 'bg-[var(--brand-soft)] border-[var(--brand-border)] text-[var(--brand-text)]'
            }`}
          >
            <div className="flex items-center gap-2">
              {feedback.type === 'error' ? (
                <XCircle className="w-4 h-4 text-rose-600 shrink-0" />
              ) : (
                <CheckCircle2 className="w-4 h-4 shrink-0" style={{ color: 'var(--brand-primary)' }} />
              )}
              <span>{feedback.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setFeedback(null)}
              className="text-xs font-semibold opacity-75 hover:opacity-100"
            >
              Fechar
            </button>
          </div>
        )}

        {/* Sub-navegação: Caixa Atual, Histórico e (somente Proprietário) Permissões & Auditoria */}
        <div
          className="flex flex-wrap sm:inline-flex w-full sm:w-auto p-1 rounded-lg border gap-1"
          style={{
            backgroundColor: 'var(--brand-soft)',
            borderColor: 'var(--brand-border)',
          }}
        >
          <button
            type="button"
            onClick={() => setActiveTab('current')}
            className={`min-h-[40px] px-3.5 sm:px-4 py-1.5 rounded-md text-xs sm:text-sm font-semibold flex items-center gap-2 transition-colors ${
              activeTab === 'current'
                ? 'bg-white text-[var(--brand-text)] shadow-xs'
                : 'text-[var(--brand-muted)] hover:text-[var(--brand-text)]'
            }`}
          >
            <Calculator className="w-4 h-4 shrink-0" />
            <span>Caixa Atual</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('history')}
            className={`min-h-[40px] px-3.5 sm:px-4 py-1.5 rounded-md text-xs sm:text-sm font-semibold flex items-center gap-2 transition-colors ${
              activeTab === 'history'
                ? 'bg-white text-[var(--brand-text)] shadow-xs'
                : 'text-[var(--brand-muted)] hover:text-[var(--brand-text)]'
            }`}
          >
            <History className="w-4 h-4 shrink-0" />
            <span>Histórico de Sessões ({companyCashSessions.length})</span>
          </button>
          {isOwner && (
            <button
              type="button"
              onClick={() => setActiveTab('permissions')}
              className={`min-h-[40px] px-3.5 sm:px-4 py-1.5 rounded-md text-xs sm:text-sm font-semibold flex items-center gap-2 transition-colors ${
                activeTab === 'permissions'
                  ? 'bg-white text-[var(--brand-text)] shadow-xs'
                  : 'text-[var(--brand-muted)] hover:text-[var(--brand-text)]'
              }`}
            >
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span>Permissões de Caixa & Auditoria</span>
            </button>
          )}
        </div>

        {activeTab === 'current' ? (
          activeCashSession && activeSessionMetrics ? (
            <div className="space-y-6">
              {/* KPIs da Sessão Aberta */}
              <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                <div
                  className="bg-white border rounded-xl p-5"
                  style={{ borderColor: 'var(--brand-border)' }}
                >
                  <p className="text-xs font-medium" style={{ color: 'var(--brand-muted)' }}>
                    Valor Inicial (Fundo de Troco)
                  </p>
                  <p
                    className="font-mono text-2xl font-bold tabular-nums mt-2"
                    style={{ color: 'var(--brand-text)' }}
                  >
                    {formatCurrency(activeSessionMetrics.valorInicial)}
                  </p>
                  <p className="text-xs mt-1" style={{ color: 'var(--brand-muted)' }}>
                    Sessão {activeCashSession.codigo}
                  </p>
                </div>

                <div
                  className="bg-white border rounded-xl p-5"
                  style={{ borderColor: 'var(--brand-border)' }}
                >
                  <p className="text-xs font-medium" style={{ color: 'var(--brand-muted)' }}>
                    Dinheiro Esperado na Gaveta
                  </p>
                  <p className="font-mono text-2xl font-bold text-[#8B1E47] tabular-nums mt-2">
                    {formatCurrency(activeSessionMetrics.valorEsperadoDinheiro)}
                  </p>
                  <p className="text-xs mt-1" style={{ color: 'var(--brand-muted)' }}>
                    Inicial + Dinheiro + Supr. − Sangrias
                  </p>
                </div>

                <div
                  className="bg-white border rounded-xl p-5"
                  style={{ borderColor: 'var(--brand-border)' }}
                >
                  <p className="text-xs font-medium" style={{ color: 'var(--brand-muted)' }}>
                    Total Vendido na Sessão
                  </p>
                  <p
                    className="font-mono text-2xl font-bold tabular-nums mt-2"
                    style={{ color: 'var(--brand-text)' }}
                  >
                    {formatCurrency(activeSessionMetrics.totalVendas)}
                  </p>
                  <p className="text-xs mt-1 tabular-nums" style={{ color: 'var(--brand-muted)' }}>
                    {activeSessionMetrics.vendasCount}{' '}
                    {activeSessionMetrics.vendasCount === 1
                      ? 'venda vinculada'
                      : 'vendas vinculadas'}
                  </p>
                </div>

                <div
                  className="bg-white border rounded-xl p-5"
                  style={{ borderColor: 'var(--brand-border)' }}
                >
                  <p className="text-xs font-medium" style={{ color: 'var(--brand-muted)' }}>
                    Suprimentos & Sangrias
                  </p>
                  <div className="mt-2 space-y-1">
                    <p className="font-mono text-sm font-bold text-[#8B1E47] tabular-nums">
                      + {formatCurrency(activeSessionMetrics.totalSuprimentos)} suprimentos
                    </p>
                    <p className="font-mono text-sm font-bold text-rose-700 tabular-nums">
                      − {formatCurrency(activeSessionMetrics.totalSangrias)} sangrias
                    </p>
                  </div>
                </div>
              </section>

              {/* Resumo por Forma de Pagamento */}
              <section
                className="bg-white border rounded-xl p-5"
                style={{ borderColor: 'var(--brand-border)' }}
              >
                <div className="flex items-center justify-between gap-2 mb-4">
                  <div>
                    <h3 className="font-display text-base font-bold" style={{ color: 'var(--brand-text)' }}>
                      Vendas por Forma de Pagamento
                    </h3>
                    <p className="text-xs" style={{ color: 'var(--brand-muted)' }}>
                      Pagamentos mistos são rateados automaticamente entre as formas utilizadas
                    </p>
                  </div>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                  {[
                    { label: 'Dinheiro', value: activeSessionMetrics.porFormaPagamento.dinheiro },
                    { label: 'PIX', value: activeSessionMetrics.porFormaPagamento.pix },
                    { label: 'Crédito', value: activeSessionMetrics.porFormaPagamento.credito },
                    { label: 'Débito', value: activeSessionMetrics.porFormaPagamento.debito },
                    { label: 'Outros', value: activeSessionMetrics.porFormaPagamento.outros },
                  ].map((item) => (
                    <div
                      key={item.label}
                      className="p-3.5 rounded-lg border"
                      style={{
                        backgroundColor: 'var(--brand-bg)',
                        borderColor: 'var(--brand-border)',
                      }}
                    >
                      <p className="text-xs font-medium" style={{ color: 'var(--brand-muted)' }}>
                        {item.label}
                      </p>
                      <p
                        className="font-mono text-base font-bold tabular-nums mt-1"
                        style={{ color: 'var(--brand-text)' }}
                      >
                        {formatCurrency(item.value)}
                      </p>
                    </div>
                  ))}
                </div>
              </section>

              {/* Movimentações Manuais e Vendas da Sessão */}
              <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div
                  className="bg-white border rounded-xl overflow-hidden"
                  style={{ borderColor: 'var(--brand-border)' }}
                >
                  <div
                    className="px-5 py-4 border-b flex items-center justify-between"
                    style={{ borderColor: 'var(--brand-border)' }}
                  >
                    <div>
                      <h3 className="font-display text-base font-bold" style={{ color: 'var(--brand-text)' }}>
                        Sangrias e Suprimentos ({activeSessionMovements.length})
                      </h3>
                      <p className="text-xs" style={{ color: 'var(--brand-muted)' }}>
                        Movimentações manuais com justificativa e responsável
                      </p>
                    </div>
                  </div>
                  {activeSessionMovements.length === 0 ? (
                    <div className="p-8 text-center text-xs text-slate-500">
                      Nenhuma sangria ou suprimento registrado nesta sessão.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100 max-h-96 overflow-y-auto">
                      {activeSessionMovements.map((mov) => (
                        <div key={mov.id} className="p-4 flex items-start justify-between gap-3">
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex items-center gap-2">
                              <span
                                className={`text-[11px] font-bold px-2 py-0.5 rounded border ${
                                  mov.tipo === 'SANGRIA'
                                    ? 'bg-rose-100 text-rose-800 border-rose-200'
                                    : 'bg-[#F4B6C8]/45 text-[#5C132E] border-[#F4B6C8]'
                                }`}
                              >
                                {mov.tipo === 'SANGRIA' ? 'Sangria' : 'Suprimento'}
                              </span>
                              <span className="font-mono text-xs text-slate-500 tabular-nums">
                                {formatDateTime(mov.createdAt)}
                              </span>
                            </div>
                            <p className="text-sm font-medium text-[var(--brand-text)]">
                              {mov.justificativa}
                            </p>
                            <p className="text-xs text-slate-500">Responsável: {mov.responsavel}</p>
                          </div>
                          <span
                            className={`font-mono text-sm font-bold tabular-nums shrink-0 ${
                              mov.tipo === 'SANGRIA' ? 'text-rose-700' : 'text-[#8B1E47]'
                            }`}
                          >
                            {mov.tipo === 'SANGRIA' ? '−' : '+'} {formatCurrency(mov.valor)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div
                  className="bg-white border rounded-xl overflow-hidden"
                  style={{ borderColor: 'var(--brand-border)' }}
                >
                  <div
                    className="px-5 py-4 border-b flex items-center justify-between"
                    style={{ borderColor: 'var(--brand-border)' }}
                  >
                    <div>
                      <h3 className="font-display text-base font-bold" style={{ color: 'var(--brand-text)' }}>
                        Vendas da Sessão ({activeSessionSales.length})
                      </h3>
                      <p className="text-xs" style={{ color: 'var(--brand-muted)' }}>
                        Vendas concluídas automaticamente vinculadas ao caixa {activeCashSession.codigo}
                      </p>
                    </div>
                  </div>
                  {activeSessionSales.length === 0 ? (
                    <div className="p-8 text-center text-xs text-slate-500">
                      Nenhuma venda registrada nesta sessão de caixa ainda.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100 max-h-96 overflow-y-auto">
                      {activeSessionSales.map((sale) => (
                        <div key={sale.id} className="p-4 flex items-start justify-between gap-3">
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-sm font-bold text-[var(--brand-text)] tabular-nums">
                                Cupom #{sale.numero}
                              </span>
                              <span className="font-mono text-xs text-slate-500 tabular-nums">
                                {formatDateTime(sale.createdAt)}
                              </span>
                            </div>
                            <p className="text-xs font-medium text-slate-700">
                              {formatSalePaymentLabel(sale)}
                            </p>
                            {sale.pagamentos && sale.pagamentos.length > 1 && (
                              <p className="text-[11px] font-mono text-slate-500 tabular-nums">
                                {sale.pagamentos
                                  .map((p) => `${p.formaPagamento}: ${formatCurrency(p.valor)}`)
                                  .join(' · ')}
                              </p>
                            )}
                          </div>
                          <span className="font-mono text-sm font-bold text-[var(--brand-text)] tabular-nums shrink-0">
                            {formatCurrency(sale.total)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </section>
            </div>
          ) : (
            /* Estado Caixa Fechado */
            <section
              className="bg-white border rounded-xl p-8 text-center space-y-4"
              style={{ borderColor: 'var(--brand-border)' }}
            >
              <div
                className="w-12 h-12 rounded-xl mx-auto flex items-center justify-center"
                style={{ backgroundColor: 'var(--brand-soft)', color: 'var(--brand-primary)' }}
              >
                <Calculator className="w-6 h-6" />
              </div>
              <div className="max-w-md mx-auto space-y-1.5">
                <h3 className="font-display text-lg font-bold" style={{ color: 'var(--brand-text)' }}>
                  Caixa pronto para abertura
                </h3>
                <p className="text-sm" style={{ color: 'var(--brand-muted)' }}>
                  Informe o valor inicial em dinheiro e o operador responsável para iniciar as vendas
                  vinculadas ao controle de caixa da empresa{' '}
                  <strong>{activeTheme.nomeComercial}</strong>.
                </p>
              </div>
              <div className="flex flex-wrap justify-center gap-3">
                {canOpenCloseCash ? (
                  <button
                    type="button"
                    onClick={() => {
                      setOpenInitialCash('0,00');
                      setOpenObs('');
                      setOpenModalVisible(true);
                    }}
                    className="min-h-[44px] px-5 py-2.5 rounded-lg text-sm font-semibold inline-flex items-center gap-2"
                    style={{
                      backgroundColor: 'var(--brand-primary)',
                      color: 'var(--brand-on-primary)',
                    }}
                  >
                    <Unlock className="w-4 h-4" />
                    <span>Abrir Novo Caixa</span>
                  </button>
                ) : (
                  <div className="p-3 rounded-lg border border-amber-200 bg-amber-50 text-amber-900 text-xs font-medium max-w-md">
                    Seu perfil atual não possui autorização do proprietário para abrir ou fechar o
                    caixa desta empresa.
                  </div>
                )}
                {lastClosedSession && (
                  <button
                    type="button"
                    onClick={() => setReportSession(lastClosedSession)}
                    className="min-h-[44px] px-4 py-2.5 rounded-lg border text-sm font-semibold inline-flex items-center gap-2 bg-white hover:bg-slate-50"
                    style={{ borderColor: 'var(--brand-border)', color: 'var(--brand-text)' }}
                  >
                    <Eye className="w-4 h-4" />
                    <span>Ver Último Fechamento ({lastClosedSession.codigo})</span>
                  </button>
                )}
              </div>
            </section>
          )
        ) : activeTab === 'history' ? (
          /* Aba Histórico de Sessões */
          <section
            className="bg-white border rounded-xl overflow-hidden"
            style={{ borderColor: 'var(--brand-border)' }}
          >
            <div
              className="p-4 border-b flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              style={{ borderColor: 'var(--brand-border)' }}
            >
              <input
                type="text"
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                placeholder="Buscar por código (CX-0001) ou operador..."
                className="w-full sm:max-w-xs min-h-[40px] px-3 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]"
              />
              <div className="flex items-center gap-1.5">
                {(['ALL', 'ABERTA', 'FECHADA'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatusFilter(st)}
                    className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold border ${
                      statusFilter === st
                        ? 'bg-[var(--brand-primary)] text-[var(--brand-on-primary)] border-[var(--brand-primary)]'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {st === 'ALL' ? 'Todas' : st === 'ABERTA' ? 'Abertas' : 'Fechadas'}
                  </button>
                ))}
              </div>
            </div>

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
                    <th className="py-3 px-4">Sessão</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Abertura</th>
                    <th className="py-3 px-4">Fechamento</th>
                    <th className="py-3 px-4 text-right">Inicial</th>
                    <th className="py-3 px-4 text-right">Vendas</th>
                    <th className="py-3 px-4 text-right">Esperado Din.</th>
                    <th className="py-3 px-4 text-right">Contado</th>
                    <th className="py-3 px-4 text-right">Diferença</th>
                    <th className="py-3 px-4 text-right">Relatório</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {filteredHistorySessions.map((cs) => {
                    const summary = computeCashSessionMetrics(
                      cs,
                      companySales,
                      companyCashMovements
                    );
                    const isClosed = cs.status === 'FECHADA';
                    return (
                      <tr key={cs.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4 font-mono font-bold text-[var(--brand-text)] tabular-nums">
                          {cs.codigo}
                        </td>
                        <td className="py-3 px-4">
                          <span
                            className={`text-xs font-semibold px-2 py-0.5 rounded border ${
                              isClosed
                                ? 'bg-slate-100 text-slate-700 border-slate-200'
                                : 'bg-[#F4B6C8]/45 text-[#5C132E] border-[#F4B6C8]'
                            }`}
                          >
                            {isClosed ? 'Fechada' : 'Aberta'}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-xs">
                          <p className="font-mono text-slate-700 tabular-nums">
                            {formatDateTime(cs.dataHoraAbertura)}
                          </p>
                          <p className="text-slate-500">{cs.operadorAbertura}</p>
                        </td>
                        <td className="py-3 px-4 text-xs">
                          {isClosed && cs.dataHoraFechamento ? (
                            <>
                              <p className="font-mono text-slate-700 tabular-nums">
                                {formatDateTime(cs.dataHoraFechamento)}
                              </p>
                              <p className="text-slate-500">{cs.operadorFechamento}</p>
                            </>
                          ) : (
                            <span className="text-slate-400">Em aberto</span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums">
                          {formatCurrency(summary.valorInicial)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono font-semibold tabular-nums">
                          {formatCurrency(summary.totalVendas)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums">
                          {formatCurrency(summary.valorEsperadoDinheiro)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums">
                          {isClosed ? formatCurrency(summary.valorContadoDinheiro) : '—'}
                        </td>
                        <td className="py-3 px-4 text-right font-mono font-bold tabular-nums">
                          {isClosed ? (
                            <span
                              className={
                                summary.diferenca > 0
                                  ? 'text-[#8B1E47]'
                                  : summary.diferenca < 0
                                    ? 'text-rose-700'
                                    : 'text-slate-700'
                              }
                            >
                              {summary.diferenca > 0 ? '+' : ''}
                              {formatCurrency(summary.diferenca)}
                            </span>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => setReportSession(cs)}
                            className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 text-xs font-medium text-[var(--brand-text)] hover:border-[var(--brand-primary)] inline-flex items-center gap-1"
                          >
                            <Printer className="w-3.5 h-3.5" />
                            <span>Ver / Imprimir</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                  {filteredHistorySessions.length === 0 && (
                    <tr>
                      <td colSpan={10} className="py-8 text-center text-sm text-slate-500">
                        Nenhuma sessão de caixa registrada para esta empresa.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <div className="md:hidden divide-y divide-slate-200">
              {filteredHistorySessions.map((cs) => {
                const summary = computeCashSessionMetrics(
                  cs,
                  companySales,
                  companyCashMovements
                );
                const isClosed = cs.status === 'FECHADA';
                return (
                  <div key={cs.id} className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono text-sm font-bold text-[var(--brand-text)] tabular-nums">
                            {cs.codigo}
                          </span>
                          <span
                            className={`text-[11px] font-semibold px-2 py-0.5 rounded border ${
                              isClosed
                                ? 'bg-slate-100 text-slate-700 border-slate-200'
                                : 'bg-[#F4B6C8]/45 text-[#5C132E] border-[#F4B6C8]'
                            }`}
                          >
                            {isClosed ? 'Fechada' : 'Aberta'}
                          </span>
                        </div>
                        <p className="text-xs text-slate-500 mt-1">
                          Abertura: <span className="font-mono">{formatDateTime(cs.dataHoraAbertura)}</span> · {cs.operadorAbertura}
                        </p>
                        {isClosed && cs.dataHoraFechamento && (
                          <p className="text-xs text-slate-500">
                            Fech.: <span className="font-mono">{formatDateTime(cs.dataHoraFechamento)}</span> · {cs.operadorFechamento}
                          </p>
                        )}
                      </div>
                      <span className="font-mono text-sm font-bold text-[var(--brand-text)] tabular-nums shrink-0">
                        {formatCurrency(summary.totalVendas)}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2 p-2.5 rounded-lg border text-xs" style={{ backgroundColor: 'var(--brand-bg)', borderColor: 'var(--brand-border)' }}>
                      <div>
                        <span className="text-slate-500 block">Esperado Din.</span>
                        <span className="font-mono font-semibold text-[var(--brand-text)] tabular-nums">
                          {formatCurrency(summary.valorEsperadoDinheiro)}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500 block">
                          {isClosed ? 'Diferença' : 'Inicial'}
                        </span>
                        {isClosed ? (
                          <span
                            className={`font-mono font-bold tabular-nums ${
                              summary.diferenca > 0
                                ? 'text-[#8B1E47]'
                                : summary.diferenca < 0
                                  ? 'text-rose-700'
                                  : 'text-slate-700'
                            }`}
                          >
                            {summary.diferenca > 0 ? '+' : ''}
                            {formatCurrency(summary.diferenca)}
                          </span>
                        ) : (
                          <span className="font-mono font-semibold text-[var(--brand-text)] tabular-nums">
                            {formatCurrency(summary.valorInicial)}
                          </span>
                        )}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => setReportSession(cs)}
                      className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-xs font-semibold text-[var(--brand-text)] hover:bg-slate-50 flex items-center justify-center gap-1.5"
                    >
                      <Printer className="w-4 h-4" />
                      <span>Ver / Imprimir Relatório</span>
                    </button>
                  </div>
                );
              })}
              {filteredHistorySessions.length === 0 && (
                <div className="p-8 text-center text-sm text-slate-500">
                  Nenhuma sessão de caixa registrada para esta empresa.
                </div>
              )}
            </div>
          </section>
        ) : (
          /* Aba Permissões de Caixa & Auditoria (exclusiva do Proprietário) */
          <div className="space-y-6">
            <section
              className="bg-white border rounded-xl p-5 space-y-4"
              style={{ borderColor: 'var(--brand-border)' }}
            >
              <div>
                <h3 className="font-display text-base font-bold" style={{ color: 'var(--brand-text)' }}>
                  Autorizações de Abertura e Fechamento de Caixa
                </h3>
                <p className="text-xs mt-1" style={{ color: 'var(--brand-muted)' }}>
                  Proprietário e Gerentes podem abrir e fechar o caixa. Funcionários só podem abrir
                  e fechar quando autorizados expressamente pelo Proprietário nesta lista.
                </p>
              </div>

              <div className="divide-y divide-slate-100 border rounded-xl overflow-hidden" style={{ borderColor: 'var(--brand-border)' }}>
                {companyMembers.map(({ account, membership }) => {
                  const isEmployee = membership.papel === 'OPERADOR_CAIXA';
                  const allowed = membership.permissions.abrirFecharCaixa;
                  return (
                    <div
                      key={membership.id}
                      className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-bold text-[var(--brand-text)]">
                            {account.nome}
                          </span>
                          <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                            {membership.papel === 'ADMIN'
                              ? 'Proprietário'
                              : membership.papel === 'GERENTE'
                              ? 'Gerente'
                              : 'Funcionário'}
                          </span>
                          {!membership.ativo && (
                            <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-rose-100 text-rose-800">
                              Bloqueado
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-500 mt-0.5">{account.email}</p>
                      </div>

                      <div className="shrink-0">
                        {isEmployee ? (
                          <button
                            type="button"
                            disabled={!membership.ativo}
                            onClick={() =>
                              handleToggleEmployeeCashAuth(account.id, allowed, account.nome)
                            }
                            className={`w-full sm:w-auto min-h-[44px] sm:min-h-[40px] px-3.5 py-2 rounded-lg text-xs font-semibold border transition-colors ${
                              allowed
                                ? 'bg-[#F4B6C8]/45 border-[#E493AB] text-[#5C132E] hover:bg-[#F4B6C8]/75'
                                : 'bg-slate-50 border-slate-300 text-slate-700 hover:bg-slate-100'
                            } disabled:opacity-50`}
                          >
                            {allowed
                              ? 'Autorizado a Abrir/Fechar (Revogar)'
                              : 'Não Autorizado (Conceder)'}
                          </button>
                        ) : (
                          <span className="inline-block px-2.5 py-1 rounded-md bg-[#F4B6C8]/35 border border-[#F4B6C8] text-xs font-semibold text-[#5C132E]">
                            Autorizado pelo perfil ({membership.papel === 'ADMIN' ? 'Proprietário' : 'Gerente'})
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              <p className="text-[11px] text-slate-500">
                Para cadastrar novos colaboradores ou editar permissões completas (PDV, Estoque,
                Financeiro, Relatórios), acesse a tela <strong>Empresas → Equipe e Permissões</strong>.
              </p>
            </section>

            <section
              className="bg-white border rounded-xl overflow-hidden"
              style={{ borderColor: 'var(--brand-border)' }}
            >
              <div className="px-5 py-4 border-b" style={{ borderColor: 'var(--brand-border)' }}>
                <h3 className="font-display text-base font-bold" style={{ color: 'var(--brand-text)' }}>
                  Auditoria de Caixa e Permissões ({cashAuditLogs.length})
                </h3>
                <p className="text-xs mt-0.5" style={{ color: 'var(--brand-muted)' }}>
                  Registro cronológico local de aberturas, fechamentos, concessões, revogações e
                  bloqueios nesta empresa.
                </p>
              </div>
              {cashAuditLogs.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  Nenhum evento de auditoria de caixa registrado ainda.
                </div>
              ) : (
                <div className="divide-y divide-slate-100 max-h-96 overflow-y-auto">
                  {cashAuditLogs.map((log) => (
                    <div key={log.id} className="p-4 text-xs space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono font-bold text-[var(--brand-text)]">
                          {log.action}
                        </span>
                        <span className="font-mono text-slate-500 tabular-nums">
                          {formatDateTime(log.createdAt)}
                        </span>
                      </div>
                      <p className="text-slate-700">{log.details}</p>
                      <p className="text-slate-500">
                        Autor: {log.actorUserName || log.actorEmail || 'Sistema'}
                        {log.targetUserName ? ` · Alvo: ${log.targetUserName}` : ''}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}
      </div>

      {/* Modal Abrir Caixa */}
      {openModalVisible && (
        <div
          className="no-print fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleOpenCashSubmit}
            className="w-full sm:max-w-md bg-white rounded-t-2xl sm:rounded-xl border border-[var(--brand-border)] overflow-hidden shadow-xl max-h-[92dvh] flex flex-col"
          >
            <div
              className="px-5 py-4 border-b-2 flex items-center justify-between shrink-0"
              style={{
                backgroundColor: 'var(--brand-banner-bg)',
                color: 'var(--brand-banner-text)',
                borderBottomColor: 'var(--brand-accent)',
              }}
            >
              <span className="font-display text-base font-bold">Abertura de Caixa</span>
              <button
                type="button"
                onClick={() => setOpenModalVisible(false)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg hover:bg-black/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4 overflow-y-auto">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Operador Autenticado (vinculado automaticamente)
                </label>
                <div className="w-full min-h-[42px] px-3 rounded-lg border border-slate-200 bg-slate-50 text-sm font-semibold text-slate-800 flex items-center gap-2">
                  <UserCheck className="w-4 h-4 text-[#9D2E58] shrink-0" />
                  <span className="truncate">{authenticatedOperatorName}</span>
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Valor Inicial em Dinheiro (R$) *
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  required
                  value={openInitialCash}
                  onChange={(e) => setOpenInitialCash(e.target.value)}
                  placeholder="0,00"
                  className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 font-mono text-sm font-bold tabular-nums focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Observação de Abertura (opcional)
                </label>
                <input
                  type="text"
                  value={openObs}
                  onChange={(e) => setOpenObs(e.target.value)}
                  placeholder="Ex: Fundo de troco conferido no turno da manhã"
                  className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]"
                />
              </div>
            </div>
            <div
              className="p-4 border-t border-[var(--brand-border)] flex justify-end gap-2 shrink-0"
              style={{ backgroundColor: 'var(--brand-bg)' }}
            >
              <button
                type="button"
                onClick={() => setOpenModalVisible(false)}
                className="flex-1 sm:flex-none min-h-[44px] px-4 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="flex-1 sm:flex-none min-h-[44px] px-5 rounded-lg text-xs font-semibold"
                style={{
                  backgroundColor: 'var(--brand-primary)',
                  color: 'var(--brand-on-primary)',
                }}
              >
                Confirmar Abertura
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal Sangria / Suprimento */}
      {movementModalType && activeCashSession && (
        <div
          className="no-print fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleMovementSubmit}
            className="w-full sm:max-w-md bg-white rounded-t-2xl sm:rounded-xl border border-[var(--brand-border)] overflow-hidden shadow-xl max-h-[92dvh] flex flex-col"
          >
            <div
              className="px-5 py-4 border-b-2 flex items-center justify-between shrink-0"
              style={{
                backgroundColor: 'var(--brand-banner-bg)',
                color: 'var(--brand-banner-text)',
                borderBottomColor: 'var(--brand-accent)',
              }}
            >
              <span className="font-display text-base font-bold">
                {movementModalType === 'SANGRIA'
                  ? `Registrar Sangria (${activeCashSession.codigo})`
                  : `Registrar Suprimento (${activeCashSession.codigo})`}
              </span>
              <button
                type="button"
                onClick={() => setMovementModalType(null)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg hover:bg-black/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4 overflow-y-auto">
              {movementModalType === 'SANGRIA' && activeSessionMetrics && (
                <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
                  Dinheiro disponível esperado em gaveta:{' '}
                  <strong className="font-mono tabular-nums">
                    {formatCurrency(activeSessionMetrics.valorEsperadoDinheiro)}
                  </strong>
                </div>
              )}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Valor (R$) *
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  required
                  value={movementValue}
                  onChange={(e) => setMovementValue(e.target.value)}
                  placeholder="0,00"
                  className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 font-mono text-sm font-bold tabular-nums focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Justificativa Obrigatória *
                </label>
                <input
                  type="text"
                  required
                  value={movementReason}
                  onChange={(e) => setMovementReason(e.target.value)}
                  placeholder={
                    movementModalType === 'SANGRIA'
                      ? 'Ex: Retirada para cofre / pagamento entregador'
                      : 'Ex: Reforço de moedas e cédulas para troco'
                  }
                  className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Responsável Autenticado
                </label>
                <div className="w-full min-h-[42px] px-3 rounded-lg border border-slate-200 bg-slate-50 text-sm font-semibold text-slate-800 flex items-center gap-2">
                  <UserCheck className="w-4 h-4 text-[#9D2E58] shrink-0" />
                  <span className="truncate">{authenticatedOperatorName}</span>
                </div>
              </div>
            </div>
            <div
              className="p-4 border-t border-[var(--brand-border)] flex justify-end gap-2 shrink-0"
              style={{ backgroundColor: 'var(--brand-bg)' }}
            >
              <button
                type="button"
                onClick={() => setMovementModalType(null)}
                className="flex-1 sm:flex-none min-h-[44px] px-4 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="flex-1 sm:flex-none min-h-[44px] px-5 rounded-lg text-xs font-semibold"
                style={{
                  backgroundColor: 'var(--brand-primary)',
                  color: 'var(--brand-on-primary)',
                }}
              >
                Confirmar {movementModalType === 'SANGRIA' ? 'Sangria' : 'Suprimento'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal Fechar Caixa */}
      {closeModalVisible && activeCashSession && activeSessionMetrics && (
        <div
          className="no-print fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleCloseCashSubmit}
            className="w-full sm:max-w-lg bg-white rounded-t-2xl sm:rounded-xl border border-[var(--brand-border)] overflow-hidden shadow-xl max-h-[92dvh] flex flex-col"
          >
            <div
              className="px-5 py-4 border-b-2 flex items-center justify-between shrink-0"
              style={{
                backgroundColor: 'var(--brand-banner-bg)',
                color: 'var(--brand-banner-text)',
                borderBottomColor: 'var(--brand-accent)',
              }}
            >
              <span className="font-display text-base font-bold">
                Fechamento de Caixa · {activeCashSession.codigo}
              </span>
              <button
                type="button"
                onClick={() => setCloseModalVisible(false)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg hover:bg-black/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto">
              <div
                className="p-4 rounded-xl border space-y-2 text-xs"
                style={{
                  backgroundColor: 'var(--brand-bg)',
                  borderColor: 'var(--brand-border)',
                }}
              >
                <div className="flex justify-between">
                  <span>Valor Inicial em Dinheiro:</span>
                  <span className="font-mono font-semibold tabular-nums">
                    {formatCurrency(activeSessionMetrics.valorInicial)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Vendas em Dinheiro:</span>
                  <span className="font-mono font-semibold tabular-nums">
                    + {formatCurrency(activeSessionMetrics.porFormaPagamento.dinheiro)}
                  </span>
                </div>
                <div className="flex justify-between text-[#8B1E47] font-medium">
                  <span>Suprimentos:</span>
                  <span className="font-mono font-semibold tabular-nums">
                    + {formatCurrency(activeSessionMetrics.totalSuprimentos)}
                  </span>
                </div>
                <div className="flex justify-between text-rose-700">
                  <span>Sangrias:</span>
                  <span className="font-mono font-semibold tabular-nums">
                    − {formatCurrency(activeSessionMetrics.totalSangrias)}
                  </span>
                </div>
                <div className="flex justify-between pt-2 border-t border-[var(--brand-border)] text-sm font-bold text-[var(--brand-text)]">
                  <span>Valor Esperado em Dinheiro:</span>
                  <span className="font-mono tabular-nums">
                    {formatCurrency(activeSessionMetrics.valorEsperadoDinheiro)}
                  </span>
                </div>
                <div className="flex justify-between text-slate-600 pt-1">
                  <span>Total Geral Vendido ({activeSessionMetrics.vendasCount} vendas):</span>
                  <span className="font-mono font-semibold tabular-nums">
                    {formatCurrency(activeSessionMetrics.totalVendas)}
                  </span>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Operador Autenticado pelo Fechamento
                </label>
                <div className="w-full min-h-[42px] px-3 rounded-lg border border-slate-200 bg-slate-50 text-sm font-semibold text-slate-800 flex items-center gap-2">
                  <UserCheck className="w-4 h-4 text-[#9D2E58] shrink-0" />
                  <span className="truncate">{authenticatedOperatorName}</span>
                </div>
              </div>

              <div>
                <div className="flex flex-wrap items-center justify-between gap-1 mb-1">
                  <label className="block text-xs font-semibold text-slate-700">
                    Valor Contado em Dinheiro na Gaveta (R$) *
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setCloseCountedCash(
                        activeSessionMetrics.valorEsperadoDinheiro.toFixed(2).replace('.', ',')
                      )
                    }
                    className="text-[11px] font-semibold underline"
                    style={{ color: 'var(--brand-primary)' }}
                  >
                    Preencher com esperado
                  </button>
                </div>
                <input
                  type="text"
                  inputMode="decimal"
                  required
                  value={closeCountedCash}
                  onChange={(e) => setCloseCountedCash(e.target.value)}
                  placeholder="0,00"
                  className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 font-mono text-sm font-bold tabular-nums focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]"
                />
              </div>

              {closePreviewDiff !== null && (
                <div
                  className={`p-3 rounded-lg border text-xs flex items-center justify-between font-semibold ${
                    closePreviewDiff > 0
                      ? 'bg-[#F4B6C8]/35 border-[#F4B6C8] text-[#5C132E]'
                      : closePreviewDiff < 0
                        ? 'bg-rose-50 border-rose-200 text-rose-800'
                        : 'bg-slate-50 border-slate-200 text-slate-800'
                  }`}
                >
                  <span>
                    {closePreviewDiff > 0
                      ? 'Diferença (Sobra de Caixa):'
                      : closePreviewDiff < 0
                        ? 'Diferença (Falta de Caixa):'
                        : 'Conferência Exata:'}
                  </span>
                  <span className="font-mono text-sm tabular-nums">
                    {closePreviewDiff > 0 ? '+' : ''}
                    {formatCurrency(closePreviewDiff)}
                  </span>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Observação de Fechamento (opcional)
                </label>
                <input
                  type="text"
                  value={closeObs}
                  onChange={(e) => setCloseObs(e.target.value)}
                  placeholder="Ex: Justificativa de diferença ou turno encerrado"
                  className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]"
                />
              </div>

              <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 flex items-start gap-2 text-xs text-amber-900">
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <span>
                  Após o fechamento, os registros financeiros desta sessão ficam bloqueados contra
                  alterações retroativas e esta sessão não poderá ser fechada novamente.
                </span>
              </div>
            </div>

            <div
              className="p-4 border-t border-[var(--brand-border)] flex justify-end gap-2 shrink-0"
              style={{ backgroundColor: 'var(--brand-bg)' }}
            >
              <button
                type="button"
                onClick={() => setCloseModalVisible(false)}
                className="flex-1 sm:flex-none min-h-[44px] px-4 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="flex-1 sm:flex-none min-h-[44px] px-5 rounded-lg text-xs font-semibold"
                style={{
                  backgroundColor: 'var(--brand-primary)',
                  color: 'var(--brand-on-primary)',
                }}
              >
                Confirmar Fechamento
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal Relatório / Impressão da Sessão */}
      {reportSession && reportMetrics && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full sm:max-w-lg bg-white rounded-t-2xl sm:rounded-xl border border-[var(--brand-border)] overflow-hidden shadow-xl max-h-[92dvh] flex flex-col">
            <div
              className="px-5 py-4 border-b-2 flex items-center justify-between no-print shrink-0"
              style={{
                backgroundColor: 'var(--brand-banner-bg)',
                color: 'var(--brand-banner-text)',
                borderBottomColor: 'var(--brand-accent)',
              }}
            >
              <span className="font-display text-sm font-bold">
                Relatório de Caixa · {reportSession.codigo}
              </span>
              <button
                type="button"
                onClick={() => setReportSession(null)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg hover:bg-black/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 font-mono text-xs text-[var(--brand-text)] space-y-4 overflow-y-auto">
              <div className="text-center border-b border-dashed border-slate-300 pb-3 space-y-0.5">
                <p className="font-bold text-sm">{activeTheme.nomeComercial}</p>
                <p className="text-slate-600">{activeCompany.razaoSocial}</p>
                <p className="text-slate-600">CNPJ: {activeCompany.cnpj}</p>
                <p className="font-bold pt-1">
                  FECHAMENTO DE CAIXA {reportSession.codigo} ({reportSession.status})
                </p>
              </div>

              <div className="space-y-1 border-b border-dashed border-slate-300 pb-3">
                <div className="flex justify-between gap-2">
                  <span>Abertura:</span>
                  <span>{formatDateTime(reportSession.dataHoraAbertura)}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span>Operador Abertura:</span>
                  <span>{reportSession.operadorAbertura}</span>
                </div>
                {reportSession.dataHoraFechamento && (
                  <>
                    <div className="flex justify-between gap-2">
                      <span>Fechamento:</span>
                      <span>{formatDateTime(reportSession.dataHoraFechamento)}</span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span>Operador Fechamento:</span>
                      <span>{reportSession.operadorFechamento}</span>
                    </div>
                  </>
                )}
              </div>

              <div className="space-y-1 border-b border-dashed border-slate-300 pb-3">
                <p className="font-bold mb-1">RESUMO POR FORMA DE PAGAMENTO</p>
                <div className="flex justify-between">
                  <span>Dinheiro:</span>
                  <span className="tabular-nums">
                    {formatCurrency(reportMetrics.porFormaPagamento.dinheiro)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>PIX:</span>
                  <span className="tabular-nums">
                    {formatCurrency(reportMetrics.porFormaPagamento.pix)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Cartão de Crédito:</span>
                  <span className="tabular-nums">
                    {formatCurrency(reportMetrics.porFormaPagamento.credito)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Cartão de Débito:</span>
                  <span className="tabular-nums">
                    {formatCurrency(reportMetrics.porFormaPagamento.debito)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Outros:</span>
                  <span className="tabular-nums">
                    {formatCurrency(reportMetrics.porFormaPagamento.outros)}
                  </span>
                </div>
                <div className="flex justify-between font-bold pt-1">
                  <span>TOTAL VENDAS ({reportMetrics.vendasCount}):</span>
                  <span className="tabular-nums">{formatCurrency(reportMetrics.totalVendas)}</span>
                </div>
              </div>

              <div className="space-y-1 border-b border-dashed border-slate-300 pb-3">
                <p className="font-bold mb-1">CONFERÊNCIA DE GAVETA (DINHEIRO)</p>
                <div className="flex justify-between">
                  <span>Valor Inicial:</span>
                  <span className="tabular-nums">{formatCurrency(reportMetrics.valorInicial)}</span>
                </div>
                <div className="flex justify-between">
                  <span>(+) Vendas em Dinheiro:</span>
                  <span className="tabular-nums">
                    {formatCurrency(reportMetrics.porFormaPagamento.dinheiro)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>(+) Suprimentos:</span>
                  <span className="tabular-nums">
                    {formatCurrency(reportMetrics.totalSuprimentos)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>(−) Sangrias:</span>
                  <span className="tabular-nums">
                    {formatCurrency(reportMetrics.totalSangrias)}
                  </span>
                </div>
                <div className="flex justify-between font-bold pt-1">
                  <span>(=) Valor Esperado:</span>
                  <span className="tabular-nums">
                    {formatCurrency(reportMetrics.valorEsperadoDinheiro)}
                  </span>
                </div>
                {reportSession.status === 'FECHADA' && (
                  <>
                    <div className="flex justify-between font-bold">
                      <span>Valor Contado:</span>
                      <span className="tabular-nums">
                        {formatCurrency(reportMetrics.valorContadoDinheiro)}
                      </span>
                    </div>
                    <div className="flex justify-between font-bold">
                      <span>Diferença:</span>
                      <span className="tabular-nums">
                        {reportMetrics.diferenca > 0 ? '+' : ''}
                        {formatCurrency(reportMetrics.diferenca)}
                      </span>
                    </div>
                  </>
                )}
              </div>

              {reportMovements.length > 0 && (
                <div className="space-y-1 border-b border-dashed border-slate-300 pb-3">
                  <p className="font-bold mb-1">SANGRIAS E SUPRIMENTOS ({reportMovements.length})</p>
                  {reportMovements.map((m) => (
                    <div key={m.id} className="flex justify-between gap-2">
                      <span className="truncate">
                        {m.tipo} · {m.justificativa} ({m.responsavel})
                      </span>
                      <span className="tabular-nums shrink-0">
                        {m.tipo === 'SANGRIA' ? '−' : '+'}
                        {formatCurrency(m.valor)}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {reportSales.length > 0 && (
                <div className="space-y-1">
                  <p className="font-bold mb-1">VENDAS VINCULADAS ({reportSales.length})</p>
                  {reportSales.map((s) => {
                    const splits = getSalePaymentSplits(s);
                    return (
                      <div key={s.id} className="flex justify-between gap-2">
                        <span className="truncate">
                          #{s.numero} ·{' '}
                          {splits.length > 1
                            ? splits.map((sp) => `${sp.formaPagamento} ${formatCurrency(sp.valor)}`).join(' + ')
                            : s.formaPagamento}
                        </span>
                        <span className="tabular-nums shrink-0">{formatCurrency(s.total)}</span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div
              className="p-4 border-t border-[var(--brand-border)] flex gap-2 no-print shrink-0"
              style={{ backgroundColor: 'var(--brand-bg)' }}
            >
              <button
                type="button"
                onClick={() => window.print()}
                className="flex-1 min-h-[44px] rounded-lg border border-slate-300 bg-white text-xs font-semibold text-[var(--brand-text)] flex items-center justify-center gap-1.5 hover:bg-slate-50"
              >
                <Printer className="w-4 h-4" />
                <span>Imprimir Relatório</span>
              </button>
              <button
                type="button"
                onClick={() => setReportSession(null)}
                className="flex-1 min-h-[44px] rounded-lg text-xs font-semibold transition-opacity hover:opacity-95"
                style={{
                  backgroundColor: 'var(--brand-primary)',
                  color: 'var(--brand-on-primary)',
                }}
              >
                Fechar
              </button>
            </div>
          </div>
        </div>
      )}

      <CashStatusMessageModal
        kind={statusMessageModal?.kind ?? null}
        onClose={() => setStatusMessageModal(null)}
        onOpenReport={
          statusMessageModal?.kind === 'closing' && statusMessageModal.closedSession
            ? () => {
                const sessionToPrint = statusMessageModal.closedSession!;
                setStatusMessageModal(null);
                setReportSession(sessionToPrint);
              }
            : undefined
        }
      />
    </>
  );
};
