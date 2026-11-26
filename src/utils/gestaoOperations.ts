import { appendSyncItemsToQueue } from '../services/syncEngine';
import { syncService } from '../services/syncService';
import {
  AppDatabaseSnapshot,
  FinancialTransaction,
  PaymentMethod,
  Product,
  Sale,
  SaleItem,
  SalePaymentSplit,
  StockMovement,
  StockMovementType,
  SyncQueueItem,
} from '../types/domain';
import { getOpenCashSession, isCashControlEnabled } from './cashRegister';
import {
  generateId,
  getTodayISO,
  roundMoney,
  roundQuantity,
} from './formatters';
import {
  appendIdentityAudit,
  authorizeCompanyAction,
  createAuditEntry,
  shouldEnforceActorOnCompany,
} from './identityStore';

export interface CreateSaleInput {
  itens: SaleItem[];
  desconto: number;
  formaPagamento: PaymentMethod;
  pagamentos?: SalePaymentSplit[];
  valorRecebido?: number;
  observacao?: string;
}

export interface StockAdjustmentInput {
  productId: string;
  tipo: StockMovementType;
  quantidade: number;
  motivo: string;
}

export function appendSyncItems(
  existingQueue: SyncQueueItem[] | undefined,
  newItems: SyncQueueItem[]
): SyncQueueItem[] {
  return appendSyncItemsToQueue(existingQueue, newItems);
}

export function deleteCompanyInSnapshot(
  prev: AppDatabaseSnapshot,
  id: string,
  options?: { actorUserId?: string | null; now?: string }
): { ok: boolean; snapshot?: AppDatabaseSnapshot; error?: string } {
  let verifiedAuthActor: ReturnType<typeof authorizeCompanyAction>['actor'];
  let verifiedAuthMembership: ReturnType<typeof authorizeCompanyAction>['membership'];
  if (shouldEnforceActorOnCompany(prev, id, options?.actorUserId)) {
    const auth = authorizeCompanyAction(
      prev,
      id,
      options?.actorUserId,
      'gerenciarEmpresaConfig',
      'Excluir empresa',
      options?.now
    );
    if (!auth.ok) {
      return {
        ok: false,
        snapshot: auth.deniedAudit ? appendIdentityAudit(prev, auth.deniedAudit) : undefined,
        error: auth.error || 'Apenas o proprietário pode excluir uma empresa.',
      };
    }
    verifiedAuthActor = auth.actor;
    verifiedAuthMembership = auth.membership;
  }

  if (prev.companies.length <= 1) {
    return { ok: false, error: 'É necessário manter pelo menos uma empresa cadastrada.' };
  }
  const targetCompany = prev.companies.find((c) => c.id === id);
  if (!targetCompany) {
    return { ok: false, error: 'Empresa não encontrada.' };
  }

  const remaining = prev.companies.filter((c) => c.id !== id);
  const nextCounters = { ...(prev.avtCounters || {}) };
  delete nextCounters[id];
  const nextCashControl = { ...(prev.cashControlEnabledByCompany || {}) };
  delete nextCashControl[id];
  const nextOwnership = { ...(prev.companyOwnershipByCompany || {}) };
  delete nextOwnership[id];

  const baseSnapshot: AppDatabaseSnapshot = {
    ...prev,
    companies: remaining,
    activeCompanyId: prev.activeCompanyId === id ? remaining[0].id : prev.activeCompanyId,
    avtCounters: nextCounters,
    cashControlEnabledByCompany: nextCashControl,
    companyOwnershipByCompany: nextOwnership,
    companyMemberships: (prev.companyMemberships || []).filter((m) => m.companyId !== id),
    companyInvitations: (prev.companyInvitations || []).filter((i) => i.companyId !== id),
    identityAuditLogs: (prev.identityAuditLogs || []).filter((l) => l.companyId !== id),
    categories: (prev.categories || []).filter((c) => c.companyId !== id),
    products: prev.products.filter((p) => p.companyId !== id),
    stockMovements: prev.stockMovements.filter((m) => m.companyId !== id),
    sales: prev.sales.filter((s) => s.companyId !== id),
    transactions: prev.transactions.filter((t) => t.companyId !== id),
    cashSessions: (prev.cashSessions || []).filter((cs) => cs.companyId !== id),
    cashMovements: (prev.cashMovements || []).filter((cm) => cm.companyId !== id),
    syncQueue: (prev.syncQueue || []).filter((q) => q.companyId !== id),
  };

  const finalSnapshot = verifiedAuthActor
    ? appendIdentityAudit(
        baseSnapshot,
        createAuditEntry({
          action: 'COMPANY_DELETED',
          actor: verifiedAuthActor,
          actorMembership: verifiedAuthMembership,
          entity: 'company',
          entityId: id,
          result: 'SUCCESS',
          details: `Empresa "${targetCompany.nomeFantasia}" (${id}) excluída.`,
          now: options?.now,
        })
      )
    : baseSnapshot;

  return {
    ok: true,
    snapshot: finalSnapshot,
  };
}

export function softDeleteProductInSnapshot(
  prev: AppDatabaseSnapshot,
  companyId: string,
  productId: string,
  now = new Date().toISOString(),
  actorUserId?: string | null
): { ok: boolean; snapshot?: AppDatabaseSnapshot; product?: Product; error?: string } {
  if (shouldEnforceActorOnCompany(prev, companyId, actorUserId)) {
    const auth = authorizeCompanyAction(
      prev,
      companyId,
      actorUserId,
      'gerenciarProdutosEstoque',
      'Inativar produto',
      now
    );
    if (!auth.ok) {
      return {
        ok: false,
        snapshot: auth.deniedAudit ? appendIdentityAudit(prev, auth.deniedAudit) : undefined,
        error: auth.error,
      };
    }
  }
  const target = prev.products.find((p) => p.id === productId && p.companyId === companyId);
  if (!target) {
    return { ok: false, error: 'Produto não encontrado na empresa ativa.' };
  }
  if (!target.ativo) {
    return { ok: false, error: `O produto "${target.nome}" já está inativo.` };
  }

  const updatedProduct: Product = {
    ...target,
    ativo: false,
    updatedAt: now,
  };

  return {
    ok: true,
    product: updatedProduct,
    snapshot: {
      ...prev,
      products: prev.products.map((p) =>
        p.id === productId && p.companyId === companyId ? updatedProduct : p
      ),
      syncQueue: appendSyncItems(prev.syncQueue, [
        syncService.createQueueItem(
          companyId,
          'product',
          'UPSERT',
          productId,
          `Inativação: ${target.nome}`,
          {
            operationIntent: 'UPDATE',
            cadastralFieldsOnly: true,
            payloadSnapshot: updatedProduct,
          }
        ),
      ]),
    },
  };
}

export function reactivateProductInSnapshot(
  prev: AppDatabaseSnapshot,
  companyId: string,
  productId: string,
  now = new Date().toISOString(),
  actorUserId?: string | null
): { ok: boolean; snapshot?: AppDatabaseSnapshot; product?: Product; error?: string } {
  if (shouldEnforceActorOnCompany(prev, companyId, actorUserId)) {
    const auth = authorizeCompanyAction(
      prev,
      companyId,
      actorUserId,
      'gerenciarProdutosEstoque',
      'Reativar produto',
      now
    );
    if (!auth.ok) {
      return {
        ok: false,
        snapshot: auth.deniedAudit ? appendIdentityAudit(prev, auth.deniedAudit) : undefined,
        error: auth.error,
      };
    }
  }
  const target = prev.products.find((p) => p.id === productId && p.companyId === companyId);
  if (!target) {
    return { ok: false, error: 'Produto não encontrado na empresa ativa.' };
  }
  const updatedProduct: Product = {
    ...target,
    ativo: true,
    updatedAt: now,
  };

  return {
    ok: true,
    product: updatedProduct,
    snapshot: {
      ...prev,
      products: prev.products.map((p) =>
        p.id === productId && p.companyId === companyId ? updatedProduct : p
      ),
      syncQueue: appendSyncItems(prev.syncQueue, [
        syncService.createQueueItem(
          companyId,
          'product',
          'UPSERT',
          productId,
          `Reativação: ${target.nome}`,
          {
            operationIntent: 'UPDATE',
            cadastralFieldsOnly: true,
            payloadSnapshot: updatedProduct,
          }
        ),
      ]),
    },
  };
}

export function registerStockMovementInSnapshot(
  prev: AppDatabaseSnapshot,
  companyId: string,
  input: StockAdjustmentInput,
  now = new Date().toISOString(),
  actorUserId?: string | null
): { ok: boolean; snapshot?: AppDatabaseSnapshot; error?: string } {
  let verifiedUserId: string | undefined;
  let verifiedActor: ReturnType<typeof authorizeCompanyAction>['actor'];
  let verifiedMembership: ReturnType<typeof authorizeCompanyAction>['membership'];
  if (shouldEnforceActorOnCompany(prev, companyId, actorUserId)) {
    const auth = authorizeCompanyAction(
      prev,
      companyId,
      actorUserId,
      'gerenciarProdutosEstoque',
      'Movimentar estoque',
      now
    );
    if (!auth.ok || !auth.actor) {
      return {
        ok: false,
        snapshot: auth.deniedAudit ? appendIdentityAudit(prev, auth.deniedAudit) : undefined,
        error: auth.error,
      };
    }
    verifiedUserId = auth.actor.id;
    verifiedActor = auth.actor;
    verifiedMembership = auth.membership;
  }
  const product = prev.products.find(
    (p) => p.id === input.productId && p.companyId === companyId
  );
  if (!product) {
    return { ok: false, error: 'Produto não encontrado na empresa ativa.' };
  }
  const qty = roundQuantity(input.quantidade);
  if (!Number.isFinite(qty) || qty < 0) {
    return { ok: false, error: 'Quantidade inválida.' };
  }
  if (input.tipo !== 'AJUSTE' && qty <= 0) {
    return { ok: false, error: 'Informe uma quantidade maior que zero.' };
  }

  const prevQty = roundQuantity(product.estoqueAtual);
  let nextQty = prevQty;
  let movementQty = qty;

  if (input.tipo === 'ENTRADA') {
    nextQty = roundQuantity(prevQty + qty);
  } else if (input.tipo === 'SAIDA') {
    if (qty > prevQty) {
      return { ok: false, error: 'Quantidade de saída maior que o estoque atual.' };
    }
    nextQty = roundQuantity(prevQty - qty);
  } else {
    nextQty = qty;
    movementQty = roundQuantity(Math.abs(nextQty - prevQty));
  }

  const movement: StockMovement = {
    id: generateId('mov'),
    companyId: product.companyId,
    productId: product.id,
    ...(verifiedUserId ? { userId: verifiedUserId } : {}),
    productName: product.nome,
    codigoBarras: product.codigoBarras || product.codigoAvt,
    tipo: input.tipo,
    quantidade: movementQty,
    estoqueAnterior: prevQty,
    estoquePosterior: nextQty,
    motivo: input.motivo || 'Movimentação manual de estoque',
    createdAt: now,
  };

  const updatedProduct: Product = {
    ...product,
    estoqueAtual: nextQty,
    updatedAt: now,
  };

  const signedDelta =
    input.tipo === 'ENTRADA'
      ? movementQty
      : input.tipo === 'SAIDA'
        ? -movementQty
        : roundQuantity(nextQty - prevQty);

  const movementQueueItem = syncService.createQueueItem(
    product.companyId,
    'stock_movement',
    'UPSERT',
    movement.id,
    `${movement.tipo}: ${product.nome}`,
    {
      operationIntent: 'STOCK_ADJUSTMENT',
      stockOperation: {
        mode: input.tipo === 'AJUSTE' ? 'TARGET_SET' : 'DELTA',
        delta: signedDelta,
        expectedPreviousStock: prevQty,
        targetStock: nextQty,
        productId: product.id,
        applyRemoteStockChange: true,
      },
      payloadSnapshot: movement,
      idempotencyKey: `stock_movement:${product.companyId}:${movement.id}`,
      createdAt: now,
    }
  );

  const nextSnapshotBase: AppDatabaseSnapshot = {
    ...prev,
    products: prev.products.map((p) =>
      p.id === product.id && p.companyId === companyId ? updatedProduct : p
    ),
    stockMovements: [movement, ...prev.stockMovements],
    syncQueue: appendSyncItems(prev.syncQueue, [movementQueueItem]),
  };

  const finalSnapshot = verifiedActor
    ? appendIdentityAudit(
        nextSnapshotBase,
        createAuditEntry({
          companyId,
          action: 'STOCK_ADJUSTMENT',
          actor: verifiedActor,
          actorMembership: verifiedMembership,
          entity: 'stock_movement',
          entityId: movement.id,
          result: 'SUCCESS',
          details: `${movement.tipo} de ${movement.quantidade} (${product.nome}: ${prevQty} -> ${nextQty}) — ${movement.motivo}`,
          now,
        })
      )
    : nextSnapshotBase;

  return {
    ok: true,
    snapshot: finalSnapshot,
  };
}

export function createSaleInSnapshot(
  prev: AppDatabaseSnapshot,
  companyId: string,
  input: CreateSaleInput,
  options?: { now?: string; todayISO?: string; actorUserId?: string | null }
): { ok: boolean; snapshot?: AppDatabaseSnapshot; sale?: Sale; error?: string } {
  let verifiedUserId: string | undefined;
  if (shouldEnforceActorOnCompany(prev, companyId, options?.actorUserId)) {
    const auth = authorizeCompanyAction(
      prev,
      companyId,
      options?.actorUserId,
      'operarPdv',
      'Registrar venda no PDV',
      options?.now
    );
    if (!auth.ok || !auth.actor) {
      return {
        ok: false,
        snapshot: auth.deniedAudit ? appendIdentityAudit(prev, auth.deniedAudit) : undefined,
        error: auth.error,
      };
    }
    verifiedUserId = auth.actor.id;
  }

  const openSession = getOpenCashSession(prev.cashSessions, companyId);
  if (isCashControlEnabled(prev, companyId) && !openSession) {
    return {
      ok: false,
      error: 'Caixa fechado! Abra uma sessão de caixa antes de finalizar vendas no PDV.',
    };
  }

  if (input.itens.length === 0) {
    return { ok: false, error: 'Adicione ao menos um produto ao carrinho.' };
  }

  // Consolida quantidades por produto para validar estoque mesmo se houver linhas repetidas
  const requestedQtyByProduct = new Map<string, number>();
  const normalizedItems: SaleItem[] = [];

  for (const item of input.itens) {
    const qty = roundQuantity(item.quantidade);
    if (!Number.isFinite(qty) || qty <= 0) {
      return {
        ok: false,
        error: `Quantidade inválida para "${item.productName}".`,
      };
    }

    const prod = prev.products.find(
      (p) => p.id === item.productId && p.companyId === companyId
    );
    if (!prod) {
      return {
        ok: false,
        error: `Produto "${item.productName}" não encontrado na empresa ativa.`,
      };
    }
    if (!prod.ativo) {
      return {
        ok: false,
        error: `O produto "${prod.nome}" está inativo e não pode ser vendido.`,
      };
    }

    const accumulatedQty = roundQuantity((requestedQtyByProduct.get(prod.id) || 0) + qty);
    if (accumulatedQty > roundQuantity(prod.estoqueAtual)) {
      return {
        ok: false,
        error: `Estoque insuficiente para "${prod.nome}" (disponível: ${roundQuantity(prod.estoqueAtual)} ${prod.unidade}).`,
      };
    }
    requestedQtyByProduct.set(prod.id, accumulatedQty);

    const unitPrice = roundMoney(item.precoUnitario);
    const unitCost = roundMoney(item.precoCustoUnitario);
    normalizedItems.push({
      ...item,
      quantidade: qty,
      precoUnitario: unitPrice,
      precoCustoUnitario: unitCost,
      subtotal: roundMoney(qty * unitPrice),
    });
  }

  const subtotal = roundMoney(normalizedItems.reduce((acc, i) => acc + i.subtotal, 0));
  const rawDiscount = Number.isFinite(input.desconto) ? input.desconto : 0;
  const desconto = roundMoney(Math.max(0, Math.min(rawDiscount, subtotal)));
  const total = roundMoney(Math.max(0, subtotal - desconto));

  let normalizedPayments: SalePaymentSplit[] | undefined;
  let primaryPaymentMethod: PaymentMethod = input.formaPagamento;

  if (input.pagamentos && input.pagamentos.length > 0) {
    const mergedMap = new Map<PaymentMethod, number>();
    for (const split of input.pagamentos) {
      const val = roundMoney(split.valor);
      if (!Number.isFinite(val) || val <= 0) {
        return {
          ok: false,
          error: `Valor inválido na forma de pagamento "${split.formaPagamento}".`,
        };
      }
      mergedMap.set(
        split.formaPagamento,
        roundMoney((mergedMap.get(split.formaPagamento) || 0) + val)
      );
    }
    normalizedPayments = Array.from(mergedMap.entries()).map(([formaPagamento, valor]) => ({
      formaPagamento,
      valor,
    }));
    const paymentsSum = roundMoney(
      normalizedPayments.reduce((acc, p) => acc + p.valor, 0)
    );
    if (paymentsSum !== total) {
      return {
        ok: false,
        error: `A soma dos pagamentos (${paymentsSum.toFixed(2)}) deve ser igual ao total da venda (${total.toFixed(2)}).`,
      };
    }
    const sortedByValue = [...normalizedPayments].sort((a, b) => b.valor - a.valor);
    primaryPaymentMethod = sortedByValue[0].formaPagamento;
  }

  const cashDue = normalizedPayments
    ? roundMoney(
        normalizedPayments
          .filter((p) => p.formaPagamento === 'Dinheiro')
          .reduce((acc, p) => acc + p.valor, 0)
      )
    : primaryPaymentMethod === 'Dinheiro'
      ? total
      : 0;

  if (
    cashDue > 0 &&
    input.valorRecebido !== undefined &&
    roundMoney(input.valorRecebido) < cashDue
  ) {
    return {
      ok: false,
      error: 'O valor recebido em dinheiro é menor que o total a pagar em dinheiro.',
    };
  }

  const troco =
    cashDue > 0 && input.valorRecebido !== undefined
      ? roundMoney(Math.max(0, roundMoney(input.valorRecebido) - cashDue))
      : undefined;

  const now = options?.now || new Date().toISOString();
  const today = options?.todayISO || getTodayISO();
  const companyMaxNum = prev.sales
    .filter((s) => s.companyId === companyId)
    .reduce((max, s) => Math.max(max, s.numero), 1000);
  const saleNumero = companyMaxNum + 1;

  const newSale: Sale = {
    id: generateId('sale'),
    numero: saleNumero,
    companyId,
    ...(verifiedUserId ? { userId: verifiedUserId } : {}),
    cashSessionId: openSession?.id,
    itens: normalizedItems,
    subtotal,
    desconto,
    total,
    formaPagamento: primaryPaymentMethod,
    pagamentos: normalizedPayments,
    valorRecebido:
      cashDue > 0 && input.valorRecebido !== undefined
        ? roundMoney(input.valorRecebido)
        : undefined,
    troco,
    observacao: input.observacao,
    status: 'CONCLUIDA',
    createdAt: now,
  };

  const newMovements: StockMovement[] = [];
  const updatedProducts = prev.products.map((p) => {
    if (p.companyId !== companyId) return p;
    const soldQty = requestedQtyByProduct.get(p.id);
    if (soldQty === undefined) return p;
    const prevQty = roundQuantity(p.estoqueAtual);
    const nextQty = Math.max(0, roundQuantity(prevQty - soldQty));
    newMovements.push({
      id: generateId('mov'),
      companyId,
      productId: p.id,
      ...(verifiedUserId ? { userId: verifiedUserId } : {}),
      productName: p.nome,
      codigoBarras: p.codigoBarras || p.codigoAvt,
      tipo: 'SAIDA',
      quantidade: soldQty,
      estoqueAnterior: prevQty,
      estoquePosterior: nextQty,
      motivo: `Venda PDV #${saleNumero}`,
      createdAt: now,
    });
    return { ...p, estoqueAtual: nextQty, updatedAt: now };
  });

  const paymentLabel =
    normalizedPayments && normalizedPayments.length > 1
      ? `Pagamento Misto (${normalizedPayments.map((p) => p.formaPagamento).join(' + ')})`
      : primaryPaymentMethod;

  const saleRevenue: FinancialTransaction | null =
    total > 0
      ? {
          id: generateId('fin'),
          companyId,
          ...(verifiedUserId ? { userId: verifiedUserId } : {}),
          tipo: 'RECEITA',
          categoria: 'Vendas PDV',
          descricao: `Venda PDV #${saleNumero} — ${paymentLabel}`,
          valor: total,
          dataVencimento: today,
          dataPagamento: today,
          status: 'PAGO',
          formaPagamento: primaryPaymentMethod,
          saleId: newSale.id,
          createdAt: now,
        }
      : null;

  const saleQueueItem = syncService.createQueueItem(
    companyId,
    'sale',
    'UPSERT',
    newSale.id,
    `Venda PDV #${saleNumero}`,
    {
      operationIntent: 'SALE_CREATE',
      idempotencyKey: `sale:${companyId}:${newSale.id}`,
      payloadSnapshot: { sale: newSale, movements: newMovements },
      createdAt: now,
    }
  );

  const queueItems: SyncQueueItem[] = [saleQueueItem];
  if (saleRevenue) {
    queueItems.push(
      syncService.createQueueItem(
        companyId,
        'transaction',
        'UPSERT',
        saleRevenue.id,
        saleRevenue.descricao,
        {
          operationIntent: 'CREATE',
          idempotencyKey: `sale_tx:${companyId}:${newSale.id}`,
          payloadSnapshot: saleRevenue,
          dependsOn: [saleQueueItem.id],
          createdAt: now,
        }
      )
    );
  }

  return {
    ok: true,
    sale: newSale,
    snapshot: {
      ...prev,
      products: updatedProducts,
      stockMovements: [...newMovements, ...prev.stockMovements],
      sales: [newSale, ...prev.sales],
      transactions: saleRevenue ? [saleRevenue, ...prev.transactions] : prev.transactions,
      syncQueue: appendSyncItems(prev.syncQueue, queueItems),
    },
  };
}

export function isSaleLockedByClosedCashSession(
  snapshot: AppDatabaseSnapshot,
  companyId: string,
  saleId: string
): boolean {
  const sale = snapshot.sales.find((s) => s.id === saleId && s.companyId === companyId);
  if (!sale?.cashSessionId) return false;
  const session = (snapshot.cashSessions || []).find(
    (cs) => cs.id === sale.cashSessionId && cs.companyId === companyId
  );
  return session?.status === 'FECHADA';
}

export function cancelSaleInSnapshot(
  prev: AppDatabaseSnapshot,
  companyId: string,
  saleId: string,
  now = new Date().toISOString(),
  actorUserId?: string | null
): { ok: boolean; snapshot?: AppDatabaseSnapshot; error?: string } {
  let verifiedUserId: string | undefined;
  let verifiedActor: ReturnType<typeof authorizeCompanyAction>['actor'];
  let verifiedMembership: ReturnType<typeof authorizeCompanyAction>['membership'];
  if (shouldEnforceActorOnCompany(prev, companyId, actorUserId)) {
    const auth = authorizeCompanyAction(
      prev,
      companyId,
      actorUserId,
      'cancelarVenda',
      'Cancelar venda',
      now
    );
    if (!auth.ok || !auth.actor) {
      return {
        ok: false,
        snapshot: auth.deniedAudit ? appendIdentityAudit(prev, auth.deniedAudit) : undefined,
        error: auth.error,
      };
    }
    verifiedUserId = auth.actor.id;
    verifiedActor = auth.actor;
    verifiedMembership = auth.membership;
  }

  const target = prev.sales.find((s) => s.id === saleId && s.companyId === companyId);
  if (!target) {
    return { ok: false, error: 'Venda não encontrada na empresa ativa.' };
  }
  if (target.status === 'CANCELADA') {
    return { ok: false, error: 'Esta venda já foi cancelada.' };
  }
  if (isSaleLockedByClosedCashSession(prev, companyId, saleId)) {
    return {
      ok: false,
      error: 'Esta venda pertence a um caixa já fechado e não pode ser estornada retroativamente.',
    };
  }

  const restoredQtyByProduct = new Map<string, number>();
  for (const item of target.itens) {
    restoredQtyByProduct.set(
      item.productId,
      roundQuantity((restoredQtyByProduct.get(item.productId) || 0) + item.quantidade)
    );
  }

  const restoredMovements: StockMovement[] = [];
  const restoredProducts = prev.products.map((p) => {
    if (p.companyId !== target.companyId) return p;
    const restoredQty = restoredQtyByProduct.get(p.id);
    if (restoredQty === undefined) return p;
    const prevQty = roundQuantity(p.estoqueAtual);
    const nextQty = roundQuantity(prevQty + restoredQty);
    restoredMovements.push({
      id: generateId('mov'),
      companyId: target.companyId,
      productId: p.id,
      ...(verifiedUserId ? { userId: verifiedUserId } : {}),
      productName: p.nome,
      codigoBarras: p.codigoBarras || p.codigoAvt,
      tipo: 'ENTRADA',
      quantidade: restoredQty,
      estoqueAnterior: prevQty,
      estoquePosterior: nextQty,
      motivo: `Estorno cancelamento Venda #${target.numero}`,
      createdAt: now,
    });
    return { ...p, estoqueAtual: nextQty, updatedAt: now };
  });

  const cancelledSale: Sale = { ...target, status: 'CANCELADA' };
  const removedTransactions = prev.transactions.filter(
    (t) => t.saleId === saleId && t.companyId === companyId
  );

  const cancelSaleQueueItem = syncService.createQueueItem(
    companyId,
    'sale',
    'UPSERT',
    saleId,
    `Cancelamento Venda #${target.numero}`,
    {
      operationIntent: 'SALE_CANCEL',
      idempotencyKey: `sale_cancel:${companyId}:${saleId}`,
      payloadSnapshot: { sale: cancelledSale, restoredMovements },
      createdAt: now,
    }
  );

  const followUpQueueItems: SyncQueueItem[] = [
    ...removedTransactions.map((tx) =>
      syncService.createQueueItem(
        companyId,
        'transaction',
        'DELETE',
        tx.id,
        `Estorno receita Venda #${target.numero}`,
        {
          operationIntent: 'DELETE',
          idempotencyKey: `tx_delete:${companyId}:${tx.id}`,
          payloadSnapshot: tx,
          dependsOn: [cancelSaleQueueItem.id],
          createdAt: now,
        }
      )
    ),
    ...restoredMovements.map((mov) =>
      syncService.createQueueItem(
        companyId,
        'stock_movement',
        'UPSERT',
        mov.id,
        mov.motivo,
        {
          operationIntent: 'STOCK_ADJUSTMENT',
          stockOperation: {
            mode: 'DELTA',
            delta: mov.quantidade,
            expectedPreviousStock: mov.estoqueAnterior,
            targetStock: mov.estoquePosterior,
            productId: mov.productId,
            applyRemoteStockChange: true,
          },
          idempotencyKey: `stock_movement:${companyId}:${mov.id}`,
          payloadSnapshot: mov,
          dependsOn: [cancelSaleQueueItem.id],
          createdAt: now,
        }
      )
    ),
  ];

  const nextSnapshotBase: AppDatabaseSnapshot = {
    ...prev,
    products: restoredProducts,
    stockMovements: [...restoredMovements, ...prev.stockMovements],
    sales: prev.sales.map((s) =>
      s.id === saleId && s.companyId === companyId ? cancelledSale : s
    ),
    transactions: prev.transactions.filter(
      (t) => !(t.saleId === saleId && t.companyId === companyId)
    ),
    syncQueue: appendSyncItems(prev.syncQueue, [cancelSaleQueueItem, ...followUpQueueItems]),
  };

  const finalSnapshot = verifiedActor
    ? appendIdentityAudit(
        nextSnapshotBase,
        createAuditEntry({
          companyId,
          action: 'SALE_CANCELLED',
          actor: verifiedActor,
          actorMembership: verifiedMembership,
          entity: 'sale',
          entityId: target.id,
          result: 'SUCCESS',
          details: `Venda #${target.numero} (R$ ${target.total.toFixed(2)}) cancelada e estornada.`,
          now,
        })
      )
    : nextSnapshotBase;

  return {
    ok: true,
    snapshot: finalSnapshot,
  };
}
