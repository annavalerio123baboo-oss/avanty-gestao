import { syncService } from '../services/syncService';
import {
  AppDatabaseSnapshot,
  CashMovement,
  CashMovementType,
  CashPaymentBreakdown,
  CashRegisterSession,
  CashSessionSummarySnapshot,
  Sale,
  SalePaymentSplit,
} from '../types/domain';
import { generateId, roundMoney } from './formatters';
import { appendSyncItems } from './gestaoOperations';
import {
  appendIdentityAudit,
  authorizeCompanyAction,
  createAuditEntry,
  shouldEnforceActorOnCompany,
} from './identityStore';

export interface OpenCashSessionInput {
  operador: string;
  valorInicial: number;
  observacao?: string;
}

export interface RegisterCashMovementInput {
  sessionId?: string;
  tipo: CashMovementType;
  valor: number;
  justificativa: string;
  responsavel: string;
}

export interface CloseCashSessionInput {
  sessionId?: string;
  operador: string;
  valorContadoDinheiro: number;
  observacao?: string;
}

export interface CashActorOptions {
  now?: string;
  actorUserId?: string | null;
}

function resolveNowAndActor(nowOrOptions?: string | CashActorOptions): {
  now: string;
  actorUserId: string | null | undefined;
} {
  if (typeof nowOrOptions === 'string') {
    return { now: nowOrOptions, actorUserId: undefined };
  }
  return {
    now: nowOrOptions?.now || new Date().toISOString(),
    actorUserId: nowOrOptions?.actorUserId,
  };
}

export function isCashControlEnabled(
  snapshot: Pick<AppDatabaseSnapshot, 'cashControlEnabledByCompany'>,
  companyId: string
): boolean {
  return snapshot.cashControlEnabledByCompany?.[companyId] !== false;
}

export function getOpenCashSession(
  sessions: CashRegisterSession[] | undefined,
  companyId: string
): CashRegisterSession | undefined {
  return (sessions || []).find(
    (s) => s.companyId === companyId && s.status === 'ABERTA'
  );
}

export function getNextCashSessionCode(
  sessions: CashRegisterSession[] | undefined,
  companyId: string
): string {
  const maxNum = (sessions || [])
    .filter((s) => s.companyId === companyId)
    .reduce((max, s) => {
      const m = /^CX-(\d+)$/i.exec((s.codigo || '').trim());
      if (!m) return max;
      const num = parseInt(m[1], 10);
      return Number.isNaN(num) ? max : Math.max(max, num);
    }, 0);
  return `CX-${String(maxNum + 1).padStart(4, '0')}`;
}

export function getSalePaymentSplits(sale: Sale): SalePaymentSplit[] {
  if (Array.isArray(sale.pagamentos) && sale.pagamentos.length > 0) {
    return sale.pagamentos;
  }
  return [{ formaPagamento: sale.formaPagamento, valor: sale.total }];
}

export function formatSalePaymentLabel(sale: Sale): string {
  if (Array.isArray(sale.pagamentos) && sale.pagamentos.length > 1) {
    return `Misto (${sale.pagamentos.map((p) => p.formaPagamento).join(' + ')})`;
  }
  if (Array.isArray(sale.pagamentos) && sale.pagamentos.length === 1) {
    return sale.pagamentos[0].formaPagamento;
  }
  return sale.formaPagamento;
}

export function computeCashSessionMetrics(
  session: CashRegisterSession,
  sales: Sale[],
  movements: CashMovement[],
  valorContadoOverride?: number
): CashSessionSummarySnapshot {
  if (
    session.status === 'FECHADA' &&
    session.resumoFechamento &&
    valorContadoOverride === undefined
  ) {
    return session.resumoFechamento;
  }

  const sessionSales = sales.filter(
    (s) =>
      s.companyId === session.companyId &&
      s.status === 'CONCLUIDA' &&
      s.cashSessionId === session.id
  );

  const sessionMovements = movements.filter(
    (m) => m.companyId === session.companyId && m.sessionId === session.id
  );

  const breakdown: CashPaymentBreakdown = {
    dinheiro: 0,
    pix: 0,
    credito: 0,
    debito: 0,
    outros: 0,
  };

  let totalVendas = 0;

  for (const sale of sessionSales) {
    totalVendas += sale.total;
    const splits = getSalePaymentSplits(sale);
    for (const split of splits) {
      switch (split.formaPagamento) {
        case 'Dinheiro':
          breakdown.dinheiro += split.valor;
          break;
        case 'PIX':
          breakdown.pix += split.valor;
          break;
        case 'Cartão de Crédito':
          breakdown.credito += split.valor;
          break;
        case 'Cartão de Débito':
          breakdown.debito += split.valor;
          break;
        default:
          breakdown.outros += split.valor;
          break;
      }
    }
  }

  breakdown.dinheiro = roundMoney(breakdown.dinheiro);
  breakdown.pix = roundMoney(breakdown.pix);
  breakdown.credito = roundMoney(breakdown.credito);
  breakdown.debito = roundMoney(breakdown.debito);
  breakdown.outros = roundMoney(breakdown.outros);

  let totalSangrias = 0;
  let totalSuprimentos = 0;

  for (const mov of sessionMovements) {
    if (mov.tipo === 'SANGRIA') {
      totalSangrias += mov.valor;
    } else if (mov.tipo === 'SUPRIMENTO') {
      totalSuprimentos += mov.valor;
    }
  }

  const valorInicial = roundMoney(session.valorInicial);
  totalSangrias = roundMoney(totalSangrias);
  totalSuprimentos = roundMoney(totalSuprimentos);
  totalVendas = roundMoney(totalVendas);

  const valorEsperadoDinheiro = roundMoney(
    valorInicial + breakdown.dinheiro + totalSuprimentos - totalSangrias
  );

  const contado =
    valorContadoOverride !== undefined
      ? roundMoney(valorContadoOverride)
      : session.valorContadoDinheiro !== undefined
        ? roundMoney(session.valorContadoDinheiro)
        : valorEsperadoDinheiro;

  const diferenca = roundMoney(contado - valorEsperadoDinheiro);

  return {
    valorInicial,
    vendasCount: sessionSales.length,
    totalVendas,
    porFormaPagamento: breakdown,
    totalSangrias,
    totalSuprimentos,
    valorEsperadoDinheiro,
    valorContadoDinheiro: contado,
    diferenca,
  };
}

export function openCashSessionInSnapshot(
  prev: AppDatabaseSnapshot,
  companyId: string,
  input: OpenCashSessionInput,
  nowOrOptions?: string | CashActorOptions
): { ok: boolean; snapshot?: AppDatabaseSnapshot; session?: CashRegisterSession; error?: string } {
  const { now, actorUserId } = resolveNowAndActor(nowOrOptions);
  const companyExists = prev.companies.some((c) => c.id === companyId);
  if (!companyExists) {
    return { ok: false, error: 'Empresa não encontrada.' };
  }

  let authorizedActorId: string | undefined;
  let authorizedActorName: string | undefined;
  let authActorObj: ReturnType<typeof authorizeCompanyAction> | undefined;

  if (shouldEnforceActorOnCompany(prev, companyId, actorUserId)) {
    const auth = authorizeCompanyAction(
      prev,
      companyId,
      actorUserId,
      'abrirFecharCaixa',
      'Abrir caixa',
      now
    );
    if (!auth.ok || !auth.actor || !auth.membership) {
      return {
        ok: false,
        snapshot: auth.deniedAudit ? appendIdentityAudit(prev, auth.deniedAudit) : undefined,
        error: auth.error || 'Você não possui permissão para abrir o caixa.',
      };
    }
    authorizedActorId = auth.actor.id;
    authorizedActorName = auth.actor.nome;
    authActorObj = auth;
  }

  const existingOpen = getOpenCashSession(prev.cashSessions, companyId);
  if (existingOpen) {
    return {
      ok: false,
      error: `Já existe uma sessão de caixa aberta (${existingOpen.codigo}) nesta empresa. Feche-a antes de iniciar outra.`,
    };
  }

  // Quando há usuário autenticado, o nome do operador é sempre o do usuário autenticado (sem falsificação por texto livre)
  const operador = authorizedActorName || input.operador.trim();
  if (!operador) {
    return { ok: false, error: 'Informe o nome do operador responsável pela abertura do caixa.' };
  }

  const valorInicial = roundMoney(input.valorInicial);
  if (!Number.isFinite(valorInicial) || valorInicial < 0) {
    return { ok: false, error: 'Informe um valor inicial válido em dinheiro (maior ou igual a zero).' };
  }

  const sessions = prev.cashSessions || [];
  const session: CashRegisterSession = {
    id: generateId('cx'),
    codigo: getNextCashSessionCode(sessions, companyId),
    companyId,
    operadorAbertura: operador,
    ...(authorizedActorId ? { operadorAberturaUserId: authorizedActorId } : {}),
    dataHoraAbertura: now,
    valorInicial,
    observacaoAbertura: input.observacao?.trim() || undefined,
    status: 'ABERTA',
  };

  let nextSnapshot: AppDatabaseSnapshot = {
    ...prev,
    cashControlEnabledByCompany: {
      ...(prev.cashControlEnabledByCompany || {}),
      [companyId]: true,
    },
    cashSessions: [session, ...sessions],
    syncQueue: appendSyncItems(prev.syncQueue, [
      syncService.createQueueItem(
        companyId,
        'cash_session',
        'UPSERT',
        session.id,
        `Abertura ${session.codigo} (${operador})`,
        {
          operationIntent: 'SESSION_OPEN',
          idempotencyKey: `cash_session_open:${companyId}:${session.id}`,
          payloadSnapshot: session,
          createdAt: now,
        }
      ),
    ]),
  };

  if (authActorObj?.actor && authActorObj.membership) {
    nextSnapshot = appendIdentityAudit(
      nextSnapshot,
      createAuditEntry({
        companyId,
        action: 'CASH_SESSION_OPENED',
        actor: authActorObj.actor,
        actorMembership: authActorObj.membership,
        details: `Caixa ${session.codigo} aberto com valor inicial R$ ${valorInicial.toFixed(2)}.`,
        now,
      })
    );
  }

  return {
    ok: true,
    session,
    snapshot: nextSnapshot,
  };
}

export function registerCashMovementInSnapshot(
  prev: AppDatabaseSnapshot,
  companyId: string,
  input: RegisterCashMovementInput,
  nowOrOptions?: string | CashActorOptions
): { ok: boolean; snapshot?: AppDatabaseSnapshot; movement?: CashMovement; error?: string } {
  const { now, actorUserId } = resolveNowAndActor(nowOrOptions);
  let authorizedActorId: string | undefined;
  let authorizedActorName: string | undefined;
  let authActorObj: ReturnType<typeof authorizeCompanyAction> | undefined;

  if (shouldEnforceActorOnCompany(prev, companyId, actorUserId)) {
    const auth = authorizeCompanyAction(
      prev,
      companyId,
      actorUserId,
      'operarPdv',
      input.tipo === 'SANGRIA' ? 'Registrar sangria no caixa' : 'Registrar suprimento no caixa',
      now
    );
    if (!auth.ok || !auth.actor || !auth.membership) {
      return {
        ok: false,
        snapshot: auth.deniedAudit ? appendIdentityAudit(prev, auth.deniedAudit) : undefined,
        error: auth.error || 'Você não possui permissão para movimentar o caixa.',
      };
    }
    authorizedActorId = auth.actor.id;
    authorizedActorName = auth.actor.nome;
    authActorObj = auth;
  }

  const sessions = prev.cashSessions || [];
  const targetSession = input.sessionId
    ? sessions.find((s) => s.id === input.sessionId && s.companyId === companyId)
    : getOpenCashSession(sessions, companyId);

  if (!targetSession) {
    return {
      ok: false,
      error: 'Nenhum caixa aberto encontrado nesta empresa. Abra o caixa para registrar movimentações.',
    };
  }
  if (targetSession.status !== 'ABERTA') {
    return {
      ok: false,
      error: `A sessão ${targetSession.codigo} já está fechada e não aceita novas movimentações.`,
    };
  }

  const justificativa = input.justificativa.trim();
  if (!justificativa) {
    return {
      ok: false,
      error: 'A justificativa é obrigatória para registrar sangria ou suprimento.',
    };
  }

  const responsavel = authorizedActorName || input.responsavel.trim();
  if (!responsavel) {
    return {
      ok: false,
      error: 'Informe o responsável pela movimentação de caixa.',
    };
  }

  const valor = roundMoney(input.valor);
  if (!Number.isFinite(valor) || valor <= 0) {
    return {
      ok: false,
      error: 'Informe um valor maior que zero para a movimentação.',
    };
  }

  if (input.tipo === 'SANGRIA') {
    const metrics = computeCashSessionMetrics(
      targetSession,
      prev.sales,
      prev.cashMovements || []
    );
    if (valor > metrics.valorEsperadoDinheiro) {
      return {
        ok: false,
        error: `Valor da sangria (${valor.toFixed(2)}) excede o saldo esperado em dinheiro no caixa (${metrics.valorEsperadoDinheiro.toFixed(2)}).`,
      };
    }
  }

  const movement: CashMovement = {
    id: generateId('cxm'),
    companyId,
    sessionId: targetSession.id,
    tipo: input.tipo,
    valor,
    justificativa,
    responsavel,
    ...(authorizedActorId ? { responsavelUserId: authorizedActorId } : {}),
    createdAt: now,
  };

  let nextSnapshot: AppDatabaseSnapshot = {
    ...prev,
    cashMovements: [movement, ...(prev.cashMovements || [])],
    syncQueue: appendSyncItems(prev.syncQueue, [
      syncService.createQueueItem(
        companyId,
        'cash_movement',
        'UPSERT',
        movement.id,
        `${movement.tipo} (${targetSession.codigo}): ${justificativa}`,
        {
          operationIntent: 'CREATE',
          idempotencyKey: `cash_movement:${companyId}:${movement.id}`,
          payloadSnapshot: movement,
          createdAt: now,
        }
      ),
    ]),
  };

  if (authActorObj?.actor && authActorObj.membership) {
    nextSnapshot = appendIdentityAudit(
      nextSnapshot,
      createAuditEntry({
        companyId,
        action: 'CASH_MOVEMENT_RECORDED',
        actor: authActorObj.actor,
        actorMembership: authActorObj.membership,
        details: `${movement.tipo} de R$ ${valor.toFixed(2)} registrada no caixa ${targetSession.codigo}: ${justificativa}.`,
        now,
      })
    );
  }

  return {
    ok: true,
    movement,
    snapshot: nextSnapshot,
  };
}

export function closeCashSessionInSnapshot(
  prev: AppDatabaseSnapshot,
  companyId: string,
  input: CloseCashSessionInput,
  nowOrOptions?: string | CashActorOptions
): { ok: boolean; snapshot?: AppDatabaseSnapshot; session?: CashRegisterSession; error?: string } {
  const { now, actorUserId } = resolveNowAndActor(nowOrOptions);
  let authorizedActorId: string | undefined;
  let authorizedActorName: string | undefined;
  let authActorObj: ReturnType<typeof authorizeCompanyAction> | undefined;

  if (shouldEnforceActorOnCompany(prev, companyId, actorUserId)) {
    const auth = authorizeCompanyAction(
      prev,
      companyId,
      actorUserId,
      'abrirFecharCaixa',
      'Fechar caixa',
      now
    );
    if (!auth.ok || !auth.actor || !auth.membership) {
      return {
        ok: false,
        snapshot: auth.deniedAudit ? appendIdentityAudit(prev, auth.deniedAudit) : undefined,
        error: auth.error || 'Você não possui permissão para fechar o caixa.',
      };
    }
    authorizedActorId = auth.actor.id;
    authorizedActorName = auth.actor.nome;
    authActorObj = auth;
  }

  const sessions = prev.cashSessions || [];
  const targetSession = input.sessionId
    ? sessions.find((s) => s.id === input.sessionId && s.companyId === companyId)
    : getOpenCashSession(sessions, companyId);

  if (!targetSession) {
    return { ok: false, error: 'Sessão de caixa não encontrada para fechamento.' };
  }
  if (targetSession.status === 'FECHADA') {
    return {
      ok: false,
      error: `A sessão ${targetSession.codigo} já foi fechada e não pode ser encerrada novamente.`,
    };
  }

  const operador = authorizedActorName || input.operador.trim();
  if (!operador) {
    return { ok: false, error: 'Informe o operador responsável pelo fechamento do caixa.' };
  }

  const valorContadoDinheiro = roundMoney(input.valorContadoDinheiro);
  if (!Number.isFinite(valorContadoDinheiro) || valorContadoDinheiro < 0) {
    return {
      ok: false,
      error: 'Informe um valor contado em dinheiro válido (maior ou igual a zero).',
    };
  }

  const resumoFechamento = computeCashSessionMetrics(
    targetSession,
    prev.sales,
    prev.cashMovements || [],
    valorContadoDinheiro
  );

  const closedSession: CashRegisterSession = {
    ...targetSession,
    status: 'FECHADA',
    operadorFechamento: operador,
    ...(authorizedActorId ? { operadorFechamentoUserId: authorizedActorId } : {}),
    dataHoraFechamento: now,
    valorContadoDinheiro,
    observacaoFechamento: input.observacao?.trim() || undefined,
    resumoFechamento,
  };

  let nextSnapshot: AppDatabaseSnapshot = {
    ...prev,
    cashSessions: sessions.map((s) =>
      s.id === closedSession.id && s.companyId === companyId ? closedSession : s
    ),
    syncQueue: appendSyncItems(prev.syncQueue, [
      syncService.createQueueItem(
        companyId,
        'cash_session',
        'UPSERT',
        closedSession.id,
        `Fechamento ${closedSession.codigo} (${operador})`,
        {
          operationIntent: 'SESSION_CLOSE',
          idempotencyKey: `cash_session_close:${companyId}:${closedSession.id}`,
          payloadSnapshot: closedSession,
          createdAt: now,
        }
      ),
    ]),
  };

  if (authActorObj?.actor && authActorObj.membership) {
    nextSnapshot = appendIdentityAudit(
      nextSnapshot,
      createAuditEntry({
        companyId,
        action: 'CASH_SESSION_CLOSED',
        actor: authActorObj.actor,
        actorMembership: authActorObj.membership,
        details: `Caixa ${closedSession.codigo} fechado. Contado: R$ ${valorContadoDinheiro.toFixed(2)} | Esperado: R$ ${resumoFechamento.valorEsperadoDinheiro.toFixed(2)} | Diferença: R$ ${resumoFechamento.diferenca.toFixed(2)}.`,
        now,
      })
    );
  }

  return {
    ok: true,
    session: closedSession,
    snapshot: nextSnapshot,
  };
}

export function setCashControlEnabledInSnapshot(
  prev: AppDatabaseSnapshot,
  companyId: string,
  enabled: boolean,
  options?: CashActorOptions
): { ok: boolean; snapshot?: AppDatabaseSnapshot; error?: string } {
  const now = options?.now || new Date().toISOString();
  let authActorObj: ReturnType<typeof authorizeCompanyAction> | undefined;

  if (shouldEnforceActorOnCompany(prev, companyId, options?.actorUserId)) {
    const auth = authorizeCompanyAction(
      prev,
      companyId,
      options?.actorUserId,
      'gerenciarEmpresaConfig',
      'Alterar exigência de controle de caixa no PDV',
      now
    );
    if (!auth.ok || !auth.actor || !auth.membership) {
      return {
        ok: false,
        snapshot: auth.deniedAudit ? appendIdentityAudit(prev, auth.deniedAudit) : undefined,
        error:
          auth.error ||
          'Apenas o proprietário pode alterar a exigência de caixa aberto no PDV.',
      };
    }
    authActorObj = auth;
  }

  if (!enabled) {
    const open = getOpenCashSession(prev.cashSessions, companyId);
    if (open) {
      return {
        ok: false,
        error: `Feche a sessão ${open.codigo} antes de desativar a exigência de caixa aberto no PDV.`,
      };
    }
  }

  const targetCompany = prev.companies.find((c) => c.id === companyId);

  let nextSnapshot: AppDatabaseSnapshot = {
    ...prev,
    cashControlEnabledByCompany: {
      ...(prev.cashControlEnabledByCompany || {}),
      [companyId]: enabled,
    },
    syncQueue: targetCompany
      ? appendSyncItems(prev.syncQueue, [
          syncService.createQueueItem(
            companyId,
            'company',
            'UPSERT',
            companyId,
            `Controle de caixa ${enabled ? 'ativado' : 'desativado'}`,
            {
              operationIntent: 'SETTINGS',
              payloadSnapshot: { company: targetCompany, cashControlEnabled: enabled },
            }
          ),
        ])
      : prev.syncQueue,
  };

  if (authActorObj?.actor && authActorObj.membership) {
    nextSnapshot = appendIdentityAudit(
      nextSnapshot,
      createAuditEntry({
        companyId,
        action: 'CASH_CONTROL_TOGGLED',
        actor: authActorObj.actor,
        actorMembership: authActorObj.membership,
        details: `Controle obrigatório de caixa no PDV ${enabled ? 'ativado' : 'desativado'}.`,
        now,
      })
    );
  }

  return {
    ok: true,
    snapshot: nextSnapshot,
  };
}
