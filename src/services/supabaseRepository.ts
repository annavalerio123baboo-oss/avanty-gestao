import { getSupabasePublicConfig } from '../lib/supabaseConfig';
import {
  AppDatabaseSnapshot,
  CashMovement,
  CashMovementType,
  CashRegisterSession,
  CashSessionStatus,
  CashSessionSummarySnapshot,
  CategoryRecord,
  Company,
  CompanyBranding,
  CompanyInvitation,
  CompanyInvitationStatus,
  CompanyMembership,
  CompanyUserPermissions,
  FinancialTransaction,
  IdentityAuditAction,
  IdentityAuditLog,
  PaymentMethod,
  Product,
  ProductCategory,
  ProductIdentificationType,
  ProductUnit,
  Sale,
  SaleItem,
  SalePaymentSplit,
  StockMovement,
  StockMovementType,
  StorageDriverMode,
  TransactionStatus,
  TransactionType,
  UserProfile,
  UserRole,
} from '../types/domain';
import { sanitizePermissionsForRole } from '../utils/identityStore';
import { roundMoney } from '../utils/formatters';

// ----------------------------------------------------------------------------
// Conversão determinística de IDs locais para UUID v5 (sem alterar o localStorage)
// ----------------------------------------------------------------------------

const AVANTY_UUID_NAMESPACE_BYTES = new Uint8Array([
  0xa7, 0xa9, 0xf2, 0x10, 0x4c, 0x6e, 0x4b, 0x92,
  0x8e, 0x1d, 0x9c, 0x2f, 0x0b, 0x1a, 0x4d, 0x55,
]);

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isUuid(value: string | undefined | null): boolean {
  if (!value) return false;
  return UUID_REGEX.test(value.trim());
}

function sha1Bytes(data: Uint8Array): Uint8Array {
  const msgLen = data.length;
  const bitLen = msgLen * 8;
  const paddedLen = Math.ceil((msgLen + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(data, 0);
  padded[msgLen] = 0x80;

  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x67452301;
  let h1 = 0xefcdab89;
  let h2 = 0x98badcfe;
  let h3 = 0x10325476;
  let h4 = 0xc3d2e1f0;

  const w = new Uint32Array(80);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 80; i++) {
      const x = w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16];
      w[i] = ((x << 1) | (x >>> 31)) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;

    for (let i = 0; i < 80; i++) {
      let f = 0;
      let k = 0;
      if (i < 20) {
        f = (b & c) | (~b & d);
        k = 0x5a827999;
      } else if (i < 40) {
        f = b ^ c ^ d;
        k = 0x6ed9eba1;
      } else if (i < 60) {
        f = (b & c) | (b & d) | (c & d);
        k = 0x8f1bbcdc;
      } else {
        f = b ^ c ^ d;
        k = 0xca62c1d6;
      }

      const temp = ((((a << 5) | (a >>> 27)) >>> 0) + f + e + k + w[i]) >>> 0;
      e = d;
      d = c;
      c = ((b << 30) | (b >>> 2)) >>> 0;
      b = a;
      a = temp;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
  }

  const out = new Uint8Array(20);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0, false);
  outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false);
  outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false);
  return out;
}

/**
 * Converte um ID local (ex.: 'emp_cantinho_fe', 'prod_ctf_01') em UUID v5 determinístico
 * (RFC 4122). Se já for um UUID válido, preserva-o em minúsculas.
 */
export function localIdToUuid(scope: string, localId: string): string {
  const trimmed = localId.trim();
  if (isUuid(trimmed)) {
    return trimmed.toLowerCase();
  }

  const encoder = new TextEncoder();
  const nameBytes = encoder.encode(`${scope}::${trimmed}`);
  const payload = new Uint8Array(AVANTY_UUID_NAMESPACE_BYTES.length + nameBytes.length);
  payload.set(AVANTY_UUID_NAMESPACE_BYTES, 0);
  payload.set(nameBytes, AVANTY_UUID_NAMESPACE_BYTES.length);

  const hash = sha1Bytes(payload);
  const bytes = hash.slice(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50; // Versão 5
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // Variante RFC 4122

  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

// ----------------------------------------------------------------------------
// Espelho tipado das tabelas SQL (Migrations 001 + 002)
// ----------------------------------------------------------------------------

export interface DbCompanyRow {
  id: string;
  nome_fantasia: string;
  razao_social: string;
  cnpj: string;
  inscricao_estadual: string | null;
  telefone: string;
  endereco: string;
  cidade_uf: string;
  responsavel: string;
  avt_counter: number;
  ativa: boolean;
  branding?: CompanyBranding | null;
  cash_control_enabled: boolean;
  legacy_local_id?: string | null;
  created_at: string;
}

export interface DbCompanyUserRow {
  id: string;
  auth_user_id: string;
  company_id: string;
  nome: string;
  email: string;
  papel: 'ADMIN' | 'GERENTE' | 'OPERADOR_CAIXA';
  ativo: boolean;
  created_at: string;
}

export interface DbCategoryRow {
  id: string;
  company_id: string;
  nome: string;
  ativa: boolean;
  created_at: string;
}

export interface DbProductRow {
  id: string;
  company_id: string;
  category_id: string | null;
  categoria_nome: string;
  nome: string;
  codigo_avt: string;
  codigo_barras: string;
  tipo_identificacao: ProductIdentificationType;
  unidade: ProductUnit;
  preco_custo: number;
  preco_venda: number;
  estoque_atual: number;
  estoque_minimo: number;
  fornecedor: string;
  ativo: boolean;
  updated_at: string;
}

export interface DbCashSessionRow {
  id: string;
  company_id: string;
  user_id?: string | null;
  codigo: string;
  operador_abertura: string;
  data_hora_abertura: string;
  valor_inicial: number;
  observacao_abertura: string | null;
  status: CashSessionStatus;
  operador_fechamento: string | null;
  data_hora_fechamento: string | null;
  valor_contado_dinheiro: number | null;
  observacao_fechamento: string | null;
  resumo_fechamento: CashSessionSummarySnapshot | null;
  client_session_id?: string | null;
  created_at: string;
}

export interface DbCashMovementRow {
  id: string;
  company_id: string;
  session_id: string;
  user_id?: string | null;
  tipo: CashMovementType;
  valor: number;
  justificativa: string;
  responsavel: string;
  client_movement_id?: string | null;
  created_at: string;
}

export interface DbSaleRow {
  id: string;
  company_id: string;
  user_id: string | null;
  cash_session_id: string | null;
  numero: number;
  subtotal: number;
  desconto: number;
  total: number;
  forma_pagamento: PaymentMethod;
  valor_recebido: number | null;
  troco: number | null;
  observacao: string | null;
  client_sale_id?: string | null;
  status: 'CONCLUIDA' | 'CANCELADA';
  created_at: string;
}

export interface DbSaleItemRow {
  id: string;
  company_id: string;
  sale_id: string;
  product_id: string | null;
  product_name: string;
  codigo_referencia: string;
  unidade: ProductUnit;
  quantidade: number;
  preco_unitario: number;
  preco_custo_unitario: number;
  subtotal: number;
}

export interface DbSalePaymentRow {
  id: string;
  company_id: string;
  sale_id: string;
  forma_pagamento: PaymentMethod;
  valor: number;
  created_at: string;
}

export interface DbStockMovementRow {
  id: string;
  company_id: string;
  product_id: string | null;
  user_id: string | null;
  product_name: string;
  codigo_referencia: string;
  tipo: StockMovementType;
  quantidade: number;
  estoque_anterior: number;
  estoque_posterior: number;
  motivo: string;
  created_at: string;
}

export interface DbFinancialTransactionRow {
  id: string;
  company_id: string;
  user_id: string | null;
  sale_id: string | null;
  tipo: TransactionType;
  categoria: FinancialTransaction['categoria'];
  descricao: string;
  valor: number;
  data_vencimento: string;
  data_pagamento: string | null;
  status: TransactionStatus;
  forma_pagamento: PaymentMethod | null;
  observacao: string | null;
  client_transaction_id?: string | null;
  created_at: string;
}

export interface DbProfileRow {
  id: string;
  nome: string;
  email: string;
  ativo: boolean;
  created_at: string;
  updated_at?: string;
}

export interface DbCompanyMemberRow {
  id: string;
  company_id: string;
  user_id: string;
  papel: UserRole;
  is_original_owner: boolean;
  ativo: boolean;
  created_by_user_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface DbUserPermissionsRow {
  id: string;
  company_id: string;
  user_id: string;
  papel: UserRole;
  abrir_fechar_caixa: boolean;
  operar_pdv: boolean;
  cancelar_venda: boolean;
  gerenciar_produtos_estoque: boolean;
  gerenciar_financeiro: boolean;
  ver_relatorios: boolean;
  gerenciar_empresa_config: boolean;
  gerenciar_usuarios_permissoes: boolean;
  updated_by_user_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface DbCompanyInvitationRow {
  id: string;
  company_id: string;
  email: string;
  papel: 'GERENTE' | 'OPERADOR_CAIXA';
  permissions: CompanyUserPermissions;
  token_hash: string;
  token_preview: string;
  status: CompanyInvitationStatus;
  invited_by_user_id: string;
  invited_by_user_name: string;
  accepted_by_user_id: string | null;
  accepted_at: string | null;
  revoked_by_user_id: string | null;
  revoked_at: string | null;
  expires_at: string;
  created_at: string;
  updated_at: string;
}

export interface DbAuditLogRow {
  id: string;
  company_id: string | null;
  action: IdentityAuditAction;
  actor_user_id: string | null;
  actor_user_name: string | null;
  actor_email: string | null;
  actor_role: UserRole | null;
  target_user_id: string | null;
  target_user_name: string | null;
  auth_method: 'PASSWORD' | 'PIN' | 'RECOVERY_KEY' | null;
  entity: string | null;
  entity_id: string | null;
  result: 'SUCCESS' | 'DENIED';
  details: string;
  created_at: string;
}

// ----------------------------------------------------------------------------
// Mapeadores puros (domínio TypeScript <-> linhas PostgreSQL/Supabase)
// ----------------------------------------------------------------------------

export const supabaseMappers = {
  companyFromDb(row: DbCompanyRow): Company {
    return {
      id: row.id,
      nomeFantasia: row.nome_fantasia,
      razaoSocial: row.razao_social,
      cnpj: row.cnpj,
      ...(row.inscricao_estadual ? { inscricaoEstadual: row.inscricao_estadual } : {}),
      telefone: row.telefone || '',
      endereco: row.endereco || '',
      cidadeUf: row.cidade_uf || '',
      responsavel: row.responsavel || '',
      ativa: row.ativa,
      ...(row.branding ? { branding: row.branding } : {}),
      createdAt: row.created_at,
    };
  },

  companyToDb(
    company: Company,
    avtCounter = 0,
    options?: {
      cashControlEnabled?: boolean;
      idOverride?: string;
      legacyLocalId?: string | null;
    }
  ): DbCompanyRow {
    return {
      id: options?.idOverride || company.id,
      nome_fantasia: company.nomeFantasia,
      razao_social: company.razaoSocial,
      cnpj: company.cnpj,
      inscricao_estadual: company.inscricaoEstadual || null,
      telefone: company.telefone,
      endereco: company.endereco,
      cidade_uf: company.cidadeUf,
      responsavel: company.responsavel,
      avt_counter: avtCounter,
      ativa: company.ativa,
      branding: company.branding || null,
      cash_control_enabled: options?.cashControlEnabled !== false,
      legacy_local_id:
        options?.legacyLocalId !== undefined ? options.legacyLocalId : company.id,
      created_at: company.createdAt,
    };
  },

  userFromDb(row: DbCompanyUserRow): UserProfile {
    return {
      id: row.id,
      authUserId: row.auth_user_id,
      companyId: row.company_id,
      nome: row.nome,
      email: row.email,
      papel: row.papel,
      ativo: row.ativo,
      createdAt: row.created_at,
    };
  },

  categoryFromDb(row: DbCategoryRow): CategoryRecord {
    return {
      id: row.id,
      companyId: row.company_id,
      nome: row.nome,
      ativa: row.ativa,
      createdAt: row.created_at,
    };
  },

  categoryToDb(
    cat: CategoryRecord,
    options?: { idOverride?: string; companyIdOverride?: string }
  ): DbCategoryRow {
    return {
      id: options?.idOverride || cat.id,
      company_id: options?.companyIdOverride || cat.companyId,
      nome: cat.nome,
      ativa: cat.ativa,
      created_at: cat.createdAt,
    };
  },

  productFromDb(row: DbProductRow): Product {
    return {
      id: row.id,
      companyId: row.company_id,
      ...(row.category_id ? { categoryId: row.category_id } : {}),
      nome: row.nome,
      codigoAvt: row.codigo_avt,
      codigoBarras: row.codigo_barras || '',
      tipoIdentificacao: row.tipo_identificacao,
      categoria: row.categoria_nome as ProductCategory,
      unidade: row.unidade,
      precoCusto: Number(row.preco_custo),
      precoVenda: Number(row.preco_venda),
      estoqueAtual: Number(row.estoque_atual),
      estoqueMinimo: Number(row.estoque_minimo),
      fornecedor: row.fornecedor,
      ativo: row.ativo,
      updatedAt: row.updated_at,
    };
  },

  productToDb(
    product: Product,
    options?: {
      idOverride?: string;
      companyIdOverride?: string;
      categoryIdOverride?: string | null;
    }
  ): DbProductRow {
    return {
      id: options?.idOverride || product.id,
      company_id: options?.companyIdOverride || product.companyId,
      category_id:
        options?.categoryIdOverride !== undefined
          ? options.categoryIdOverride
          : product.categoryId || null,
      categoria_nome: product.categoria,
      nome: product.nome,
      codigo_avt: product.codigoAvt,
      codigo_barras: product.codigoBarras,
      tipo_identificacao: product.tipoIdentificacao,
      unidade: product.unidade,
      preco_custo: product.precoCusto,
      preco_venda: product.precoVenda,
      estoque_atual: product.estoqueAtual,
      estoque_minimo: product.estoqueMinimo,
      fornecedor: product.fornecedor,
      ativo: product.ativo,
      updated_at: product.updatedAt,
    };
  },

  movementFromDb(row: DbStockMovementRow): StockMovement {
    return {
      id: row.id,
      companyId: row.company_id,
      productId: row.product_id || '',
      ...(row.user_id ? { userId: row.user_id } : {}),
      productName: row.product_name,
      codigoBarras: row.codigo_referencia,
      tipo: row.tipo,
      quantidade: Number(row.quantidade),
      estoqueAnterior: Number(row.estoque_anterior),
      estoquePosterior: Number(row.estoque_posterior),
      motivo: row.motivo,
      createdAt: row.created_at,
    };
  },

  movementToDb(
    movement: StockMovement,
    options?: {
      idOverride?: string;
      companyIdOverride?: string;
      productIdOverride?: string | null;
      userIdOverride?: string | null;
    }
  ): DbStockMovementRow {
    return {
      id: options?.idOverride || movement.id,
      company_id: options?.companyIdOverride || movement.companyId,
      product_id:
        options?.productIdOverride !== undefined
          ? options.productIdOverride
          : movement.productId || null,
      user_id:
        options?.userIdOverride !== undefined
          ? options.userIdOverride
          : movement.userId || null,
      product_name: movement.productName,
      codigo_referencia: movement.codigoBarras,
      tipo: movement.tipo,
      quantidade: movement.quantidade,
      estoque_anterior: movement.estoqueAnterior,
      estoque_posterior: movement.estoquePosterior,
      motivo: movement.motivo,
      created_at: movement.createdAt,
    };
  },

  cashSessionFromDb(row: DbCashSessionRow): CashRegisterSession {
    return {
      id: row.id,
      codigo: row.codigo,
      companyId: row.company_id,
      operadorAbertura: row.operador_abertura,
      dataHoraAbertura: row.data_hora_abertura,
      valorInicial: Number(row.valor_inicial),
      ...(row.observacao_abertura ? { observacaoAbertura: row.observacao_abertura } : {}),
      status: row.status,
      ...(row.operador_fechamento ? { operadorFechamento: row.operador_fechamento } : {}),
      ...(row.data_hora_fechamento ? { dataHoraFechamento: row.data_hora_fechamento } : {}),
      ...(row.valor_contado_dinheiro !== null && row.valor_contado_dinheiro !== undefined
        ? { valorContadoDinheiro: Number(row.valor_contado_dinheiro) }
        : {}),
      ...(row.observacao_fechamento
        ? { observacaoFechamento: row.observacao_fechamento }
        : {}),
      ...(row.resumo_fechamento ? { resumoFechamento: row.resumo_fechamento } : {}),
    };
  },

  cashSessionToDb(
    session: CashRegisterSession,
    options?: {
      idOverride?: string;
      companyIdOverride?: string;
      userIdOverride?: string | null;
      clientSessionId?: string | null;
    }
  ): DbCashSessionRow {
    return {
      id: options?.idOverride || session.id,
      company_id: options?.companyIdOverride || session.companyId,
      user_id: options?.userIdOverride ?? null,
      codigo: session.codigo,
      operador_abertura: session.operadorAbertura,
      data_hora_abertura: session.dataHoraAbertura,
      valor_inicial: session.valorInicial,
      observacao_abertura: session.observacaoAbertura || null,
      status: session.status,
      operador_fechamento: session.operadorFechamento || null,
      data_hora_fechamento: session.dataHoraFechamento || null,
      valor_contado_dinheiro:
        session.valorContadoDinheiro !== undefined ? session.valorContadoDinheiro : null,
      observacao_fechamento: session.observacaoFechamento || null,
      resumo_fechamento: session.resumoFechamento || null,
      client_session_id:
        options?.clientSessionId !== undefined ? options.clientSessionId : session.id,
      created_at: session.dataHoraAbertura,
    };
  },

  cashMovementFromDb(row: DbCashMovementRow): CashMovement {
    return {
      id: row.id,
      companyId: row.company_id,
      sessionId: row.session_id,
      tipo: row.tipo,
      valor: Number(row.valor),
      justificativa: row.justificativa,
      responsavel: row.responsavel,
      createdAt: row.created_at,
    };
  },

  cashMovementToDb(
    movement: CashMovement,
    options?: {
      idOverride?: string;
      companyIdOverride?: string;
      sessionIdOverride?: string;
      userIdOverride?: string | null;
      clientMovementId?: string | null;
    }
  ): DbCashMovementRow {
    return {
      id: options?.idOverride || movement.id,
      company_id: options?.companyIdOverride || movement.companyId,
      session_id: options?.sessionIdOverride || movement.sessionId,
      user_id: options?.userIdOverride ?? null,
      tipo: movement.tipo,
      valor: movement.valor,
      justificativa: movement.justificativa,
      responsavel: movement.responsavel,
      client_movement_id:
        options?.clientMovementId !== undefined ? options.clientMovementId : movement.id,
      created_at: movement.createdAt,
    };
  },

  salePaymentsFromDb(
    rows: DbSalePaymentRow[],
    saleId?: string,
    companyId?: string
  ): SalePaymentSplit[] {
    return rows
      .filter(
        (r) =>
          (saleId === undefined || r.sale_id === saleId) &&
          (companyId === undefined || r.company_id === companyId)
      )
      .map((r) => ({
        formaPagamento: r.forma_pagamento,
        valor: Number(r.valor),
      }));
  },

  salePaymentsToDb(
    sale: Sale,
    options?: {
      saleIdOverride?: string;
      companyIdOverride?: string;
      idFactory?: (method: PaymentMethod) => string;
    }
  ): DbSalePaymentRow[] {
    const companyId = options?.companyIdOverride || sale.companyId;
    const saleId = options?.saleIdOverride || sale.id;
    const rawSplits: SalePaymentSplit[] =
      Array.isArray(sale.pagamentos) && sale.pagamentos.length > 0
        ? sale.pagamentos
        : sale.total > 0
          ? [{ formaPagamento: sale.formaPagamento, valor: sale.total }]
          : [];

    const consolidated = new Map<PaymentMethod, number>();
    for (const split of rawSplits) {
      const val = roundMoney(split.valor);
      if (val <= 0) continue;
      consolidated.set(
        split.formaPagamento,
        roundMoney((consolidated.get(split.formaPagamento) || 0) + val)
      );
    }

    return Array.from(consolidated.entries()).map(([formaPagamento, valor]) => ({
      id: options?.idFactory
        ? options.idFactory(formaPagamento)
        : localIdToUuid(`sale_payment:${companyId}`, `${saleId}::${formaPagamento}`),
      company_id: companyId,
      sale_id: saleId,
      forma_pagamento: formaPagamento,
      valor,
      created_at: sale.createdAt,
    }));
  },

  saleFromDb(
    row: DbSaleRow,
    items: DbSaleItemRow[],
    payments: DbSalePaymentRow[] = []
  ): Sale {
    const mappedItems: SaleItem[] = items
      .filter((i) => i.sale_id === row.id && i.company_id === row.company_id)
      .map((i) => ({
        productId: i.product_id || '',
        productName: i.product_name,
        codigoBarras: i.codigo_referencia,
        unidade: i.unidade,
        quantidade: Number(i.quantidade),
        precoUnitario: Number(i.preco_unitario),
        precoCustoUnitario: Number(i.preco_custo_unitario),
        subtotal: Number(i.subtotal),
      }));

    const mappedPayments = supabaseMappers.salePaymentsFromDb(payments, row.id, row.company_id);

    return {
      id: row.id,
      numero: row.numero,
      companyId: row.company_id,
      ...(row.user_id ? { userId: row.user_id } : {}),
      ...(row.cash_session_id ? { cashSessionId: row.cash_session_id } : {}),
      itens: mappedItems,
      subtotal: Number(row.subtotal),
      desconto: Number(row.desconto),
      total: Number(row.total),
      formaPagamento: row.forma_pagamento,
      ...(mappedPayments.length > 0 ? { pagamentos: mappedPayments } : {}),
      ...(row.valor_recebido !== null && row.valor_recebido !== undefined
        ? { valorRecebido: Number(row.valor_recebido) }
        : {}),
      ...(row.troco !== null && row.troco !== undefined ? { troco: Number(row.troco) } : {}),
      ...(row.observacao ? { observacao: row.observacao } : {}),
      status: row.status,
      createdAt: row.created_at,
    };
  },

  saleToDb(
    sale: Sale,
    options?: {
      idOverride?: string;
      companyIdOverride?: string;
      cashSessionIdOverride?: string | null;
      userIdOverride?: string | null;
      clientSaleId?: string | null;
    }
  ): DbSaleRow {
    return {
      id: options?.idOverride || sale.id,
      company_id: options?.companyIdOverride || sale.companyId,
      user_id:
        options?.userIdOverride !== undefined ? options.userIdOverride : sale.userId || null,
      cash_session_id:
        options?.cashSessionIdOverride !== undefined
          ? options.cashSessionIdOverride
          : sale.cashSessionId || null,
      numero: sale.numero,
      subtotal: sale.subtotal,
      desconto: sale.desconto,
      total: sale.total,
      forma_pagamento: sale.formaPagamento,
      valor_recebido: sale.valorRecebido !== undefined ? sale.valorRecebido : null,
      troco: sale.troco !== undefined ? sale.troco : null,
      observacao: sale.observacao || null,
      client_sale_id:
        options?.clientSaleId !== undefined ? options.clientSaleId : sale.id,
      status: sale.status,
      created_at: sale.createdAt,
    };
  },

  saleItemsToDb(
    sale: Sale,
    options?: {
      saleIdOverride?: string;
      companyIdOverride?: string;
      productIdResolver?: (localProductId: string) => string | null;
      idFactory?: (index: number, item: SaleItem) => string;
    }
  ): DbSaleItemRow[] {
    const companyId = options?.companyIdOverride || sale.companyId;
    const saleId = options?.saleIdOverride || sale.id;

    return sale.itens.map((item, index) => ({
      id: options?.idFactory
        ? options.idFactory(index, item)
        : localIdToUuid(`sale_item:${companyId}`, `${saleId}::${index}::${item.productId}`),
      company_id: companyId,
      sale_id: saleId,
      product_id: options?.productIdResolver
        ? options.productIdResolver(item.productId)
        : item.productId || null,
      product_name: item.productName,
      codigo_referencia: item.codigoBarras,
      unidade: item.unidade,
      quantidade: item.quantidade,
      preco_unitario: item.precoUnitario,
      preco_custo_unitario: item.precoCustoUnitario,
      subtotal: item.subtotal,
    }));
  },

  transactionFromDb(row: DbFinancialTransactionRow): FinancialTransaction {
    return {
      id: row.id,
      companyId: row.company_id,
      ...(row.user_id ? { userId: row.user_id } : {}),
      ...(row.sale_id ? { saleId: row.sale_id } : {}),
      tipo: row.tipo,
      categoria: row.categoria,
      descricao: row.descricao,
      valor: Number(row.valor),
      dataVencimento: row.data_vencimento,
      ...(row.data_pagamento ? { dataPagamento: row.data_pagamento } : {}),
      status: row.status,
      ...(row.forma_pagamento ? { formaPagamento: row.forma_pagamento } : {}),
      ...(row.observacao ? { observacao: row.observacao } : {}),
      createdAt: row.created_at,
    };
  },

  transactionToDb(
    tx: FinancialTransaction,
    options?: {
      idOverride?: string;
      companyIdOverride?: string;
      saleIdOverride?: string | null;
      userIdOverride?: string | null;
      clientTransactionId?: string | null;
    }
  ): DbFinancialTransactionRow {
    return {
      id: options?.idOverride || tx.id,
      company_id: options?.companyIdOverride || tx.companyId,
      user_id: options?.userIdOverride !== undefined ? options.userIdOverride : tx.userId || null,
      sale_id:
        options?.saleIdOverride !== undefined ? options.saleIdOverride : tx.saleId || null,
      tipo: tx.tipo,
      categoria: tx.categoria,
      descricao: tx.descricao,
      valor: tx.valor,
      data_vencimento: tx.dataVencimento,
      data_pagamento: tx.dataPagamento || null,
      status: tx.status,
      forma_pagamento: tx.formaPagamento || null,
      observacao: tx.observacao || null,
      client_transaction_id:
        options?.clientTransactionId !== undefined ? options.clientTransactionId : tx.id,
      created_at: tx.createdAt,
    };
  },

  /**
   * Mapeia apenas campos cadastrais do produto para UPDATE seguro no PostgreSQL,
   * omitindo estoque_atual para impedir sobrescrita de vendas concorrentes de outros dispositivos.
   */
  productCadastralUpdateToDb(
    product: Product,
    options?: {
      idOverride?: string;
      companyIdOverride?: string;
      categoryIdOverride?: string | null;
    }
  ): Omit<DbProductRow, 'estoque_atual'> {
    const full = supabaseMappers.productToDb(product, options);
    const { estoque_atual: _omittedStock, ...cadastralOnly } = full;
    return cadastralOnly;
  },

  /**
   * Prepara payload de movimentação de estoque orientada a delta/ajuste para processamento
   * seguro e atômico no PostgreSQL sem depender de saldo absoluto prévio.
   */
  stockMovementDeltaToRpcPayload(
    movement: StockMovement,
    stockOperation?: {
      mode: 'NONE' | 'DELTA' | 'TARGET_SET';
      delta?: number;
      expectedPreviousStock?: number;
      targetStock?: number;
      applyRemoteStockChange?: boolean;
    },
    options?: {
      movementIdOverride?: string;
      companyIdOverride?: string;
      productIdOverride?: string | null;
    }
  ) {
    const defaultDelta =
      movement.tipo === 'ENTRADA'
        ? movement.quantidade
        : movement.tipo === 'SAIDA'
          ? -movement.quantidade
          : movement.estoquePosterior - movement.estoqueAnterior;

    return {
      p_movement_id:
        options?.movementIdOverride ||
        localIdToUuid(`stock_movement:${movement.companyId}`, movement.id),
      p_company_id: options?.companyIdOverride || localIdToUuid('company', movement.companyId),
      p_product_id:
        options?.productIdOverride !== undefined
          ? options.productIdOverride
          : localIdToUuid(`product:${movement.companyId}`, movement.productId),
      p_tipo: movement.tipo,
      p_mode: stockOperation?.mode || (movement.tipo === 'AJUSTE' ? 'TARGET_SET' : 'DELTA'),
      p_quantidade: movement.quantidade,
      p_delta: stockOperation?.delta ?? defaultDelta,
      p_expected_previous_stock:
        stockOperation?.expectedPreviousStock ?? movement.estoqueAnterior,
      p_target_stock: stockOperation?.targetStock ?? movement.estoquePosterior,
      p_apply_remote_stock_change: stockOperation?.applyRemoteStockChange ?? true,
      p_motivo: movement.motivo,
      p_created_at: movement.createdAt,
    };
  },

  /**
   * Prepara o contrato exato da RPC `public.register_sale_atomic` para processamento
   * idempotente e com baixa atômica por delta no PostgreSQL.
   */
  saleToRpcPayload(
    sale: Sale,
    options?: {
      companyIdOverride?: string;
      cashSessionIdOverride?: string | null;
      productIdResolver?: (localProductId: string) => string;
    }
  ) {
    const compUuid = options?.companyIdOverride || localIdToUuid('company', sale.companyId);
    const sessionUuid =
      options?.cashSessionIdOverride !== undefined
        ? options.cashSessionIdOverride
        : sale.cashSessionId
          ? localIdToUuid(`cash_session:${sale.companyId}`, sale.cashSessionId)
          : null;

    return {
      p_company_id: compUuid,
      p_items: sale.itens.map((item) => ({
        product_id: options?.productIdResolver
          ? options.productIdResolver(item.productId)
          : localIdToUuid(`product:${sale.companyId}`, item.productId),
        quantidade: item.quantidade,
        preco_unitario: item.precoUnitario,
      })),
      p_desconto: sale.desconto,
      p_forma_pagamento: sale.formaPagamento,
      p_valor_recebido: sale.valorRecebido ?? null,
      p_observacao: sale.observacao ?? null,
      p_cash_session_id: sessionUuid,
      p_pagamentos: sale.pagamentos ?? null,
      p_client_sale_id: sale.id,
    };
  },

  profileFromDb(
    row: DbProfileRow,
    companyId = '',
    papel: UserRole = 'OPERADOR_CAIXA'
  ): UserProfile {
    return {
      id: row.id,
      authUserId: row.id,
      companyId,
      nome: row.nome,
      email: row.email,
      papel,
      ativo: row.ativo,
      createdAt: row.created_at,
    };
  },

  userPermissionsFromDb(row: DbUserPermissionsRow): CompanyUserPermissions {
    return sanitizePermissionsForRole(row.papel, {
      abrirFecharCaixa: row.abrir_fechar_caixa,
      operarPdv: row.operar_pdv,
      cancelarVenda: row.cancelar_venda,
      gerenciarProdutosEstoque: row.gerenciar_produtos_estoque,
      gerenciarFinanceiro: row.gerenciar_financeiro,
      verRelatorios: row.ver_relatorios,
      gerenciarEmpresaConfig: row.gerenciar_empresa_config,
      gerenciarUsuariosPermissoes: row.gerenciar_usuarios_permissoes,
    });
  },

  userPermissionsToDb(
    membership: CompanyMembership,
    options?: {
      idOverride?: string;
      companyIdOverride?: string;
      userIdOverride?: string;
      updatedByUserId?: string | null;
    }
  ): DbUserPermissionsRow {
    const sanitized = sanitizePermissionsForRole(membership.papel, membership.permissions);
    return {
      id: options?.idOverride || membership.id,
      company_id: options?.companyIdOverride || membership.companyId,
      user_id: options?.userIdOverride || membership.userId,
      papel: membership.papel,
      abrir_fechar_caixa: sanitized.abrirFecharCaixa,
      operar_pdv: sanitized.operarPdv,
      cancelar_venda: sanitized.cancelarVenda,
      gerenciar_produtos_estoque: sanitized.gerenciarProdutosEstoque,
      gerenciar_financeiro: sanitized.gerenciarFinanceiro,
      ver_relatorios: sanitized.verRelatorios,
      gerenciar_empresa_config: sanitized.gerenciarEmpresaConfig,
      gerenciar_usuarios_permissoes: sanitized.gerenciarUsuariosPermissoes,
      updated_by_user_id:
        options?.updatedByUserId !== undefined
          ? options.updatedByUserId
          : membership.createdByUserId || null,
      created_at: membership.createdAt,
      updated_at: membership.updatedAt,
    };
  },

  companyMemberFromDb(
    row: DbCompanyMemberRow,
    permissionsRow?: DbUserPermissionsRow | null
  ): CompanyMembership {
    const permissions = permissionsRow
      ? supabaseMappers.userPermissionsFromDb(permissionsRow)
      : sanitizePermissionsForRole(row.papel);

    return {
      id: row.id,
      companyId: row.company_id,
      userId: row.user_id,
      papel: row.papel,
      isOriginalOwner: Boolean(row.is_original_owner),
      permissions,
      ativo: row.ativo,
      ...(row.created_by_user_id ? { createdByUserId: row.created_by_user_id } : {}),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  },

  invitationFromDb(row: DbCompanyInvitationRow): CompanyInvitation {
    return {
      id: row.id,
      companyId: row.company_id,
      email: row.email,
      papel: row.papel,
      permissions: sanitizePermissionsForRole(row.papel, row.permissions),
      tokenHash: row.token_hash,
      tokenPreview: row.token_preview,
      status: row.status,
      invitedByUserId: row.invited_by_user_id,
      invitedByUserName: row.invited_by_user_name,
      ...(row.accepted_by_user_id ? { acceptedByUserId: row.accepted_by_user_id } : {}),
      ...(row.accepted_at ? { acceptedAt: row.accepted_at } : {}),
      ...(row.revoked_by_user_id ? { revokedByUserId: row.revoked_by_user_id } : {}),
      ...(row.revoked_at ? { revokedAt: row.revoked_at } : {}),
      expiresAt: row.expires_at,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  },

  invitationToDb(
    inv: CompanyInvitation,
    options?: {
      idOverride?: string;
      companyIdOverride?: string;
      invitedByUserIdOverride?: string;
    }
  ): DbCompanyInvitationRow {
    const safeRole: 'GERENTE' | 'OPERADOR_CAIXA' =
      inv.papel === 'GERENTE' ? 'GERENTE' : 'OPERADOR_CAIXA';
    return {
      id: options?.idOverride || inv.id,
      company_id: options?.companyIdOverride || inv.companyId,
      email: inv.email.trim().toLowerCase(),
      papel: safeRole,
      permissions: sanitizePermissionsForRole(safeRole, inv.permissions),
      token_hash: inv.tokenHash,
      token_preview: inv.tokenPreview,
      status: inv.status,
      invited_by_user_id: options?.invitedByUserIdOverride || inv.invitedByUserId,
      invited_by_user_name: inv.invitedByUserName,
      accepted_by_user_id: inv.acceptedByUserId || null,
      accepted_at: inv.acceptedAt || null,
      revoked_by_user_id: inv.revokedByUserId || null,
      revoked_at: inv.revokedAt || null,
      expires_at: inv.expiresAt,
      created_at: inv.createdAt,
      updated_at: inv.updatedAt,
    };
  },

  auditLogFromDb(row: DbAuditLogRow): IdentityAuditLog {
    return {
      id: row.id,
      ...(row.company_id ? { companyId: row.company_id } : {}),
      action: row.action,
      ...(row.actor_user_id ? { actorUserId: row.actor_user_id } : {}),
      ...(row.actor_user_name ? { actorUserName: row.actor_user_name } : {}),
      ...(row.actor_email ? { actorEmail: row.actor_email } : {}),
      ...(row.actor_role ? { actorRole: row.actor_role } : {}),
      ...(row.target_user_id ? { targetUserId: row.target_user_id } : {}),
      ...(row.target_user_name ? { targetUserName: row.target_user_name } : {}),
      ...(row.auth_method ? { authMethod: row.auth_method } : {}),
      ...(row.entity ? { entity: row.entity } : {}),
      ...(row.entity_id ? { entityId: row.entity_id } : {}),
      result: row.result,
      details: row.details,
      createdAt: row.created_at,
    };
  },

  auditLogToDb(
    log: IdentityAuditLog,
    options?: {
      idOverride?: string;
      companyIdOverride?: string | null;
      actorUserIdOverride?: string | null;
      targetUserIdOverride?: string | null;
    }
  ): DbAuditLogRow {
    return {
      id: options?.idOverride || log.id,
      company_id:
        options?.companyIdOverride !== undefined
          ? options.companyIdOverride
          : log.companyId || null,
      action: log.action,
      actor_user_id:
        options?.actorUserIdOverride !== undefined
          ? options.actorUserIdOverride
          : log.actorUserId || null,
      actor_user_name: log.actorUserName || null,
      actor_email: log.actorEmail || null,
      actor_role: log.actorRole || null,
      target_user_id:
        options?.targetUserIdOverride !== undefined
          ? options.targetUserIdOverride
          : log.targetUserId || null,
      target_user_name: log.targetUserName || null,
      auth_method: log.authMethod || null,
      entity: log.entity || null,
      entity_id: log.entityId || null,
      result: log.result || 'SUCCESS',
      details: log.details,
      created_at: log.createdAt,
    };
  },
};

// ----------------------------------------------------------------------------
// Conversor não destrutivo de snapshot local -> pacote relacional UUID para Supabase
// ----------------------------------------------------------------------------

export interface SupabaseMigrationPayload {
  companies: DbCompanyRow[];
  categories: DbCategoryRow[];
  products: DbProductRow[];
  cashSessions: DbCashSessionRow[];
  sales: DbSaleRow[];
  saleItems: DbSaleItemRow[];
  salePayments: DbSalePaymentRow[];
  stockMovements: DbStockMovementRow[];
  cashMovements: DbCashMovementRow[];
  financialTransactions: DbFinancialTransactionRow[];
  idMap: Record<string, string>;
}

/**
 * Converte um snapshot local (sem alterar o localStorage ou os objetos originais)
 * para linhas relacionais com UUID v5 determinístico, preservando todos os vínculos
 * entre empresa, categorias, produtos, sessões de caixa, vendas, pagamentos e financeiro.
 */
export function mapSnapshotToSupabasePayload(
  snapshot: AppDatabaseSnapshot,
  filterCompanyId?: string
): SupabaseMigrationPayload {
  const idMap: Record<string, string> = {};
  const targetCompanies = filterCompanyId
    ? snapshot.companies.filter((c) => c.id === filterCompanyId)
    : snapshot.companies;

  const companyUuidByLocal = new Map<string, string>();
  const companies: DbCompanyRow[] = targetCompanies.map((comp) => {
    const compUuid = localIdToUuid('company', comp.id);
    companyUuidByLocal.set(comp.id, compUuid);
    idMap[`company:${comp.id}`] = compUuid;

    return supabaseMappers.companyToDb(comp, snapshot.avtCounters?.[comp.id] || 0, {
      cashControlEnabled: snapshot.cashControlEnabledByCompany?.[comp.id] !== false,
      idOverride: compUuid,
      legacyLocalId: comp.id,
    });
  });

  const categories: DbCategoryRow[] = [];
  const categoryUuidByLocalId = new Map<string, string>();
  const categoryUuidByCompanyAndName = new Map<string, string>();

  for (const cat of snapshot.categories || []) {
    const compUuid = companyUuidByLocal.get(cat.companyId);
    if (!compUuid) continue;
    const catUuid = localIdToUuid(`category:${cat.companyId}`, cat.id);
    categoryUuidByLocalId.set(`${cat.companyId}::${cat.id}`, catUuid);
    categoryUuidByCompanyAndName.set(
      `${cat.companyId}::${cat.nome.trim().toLowerCase()}`,
      catUuid
    );
    idMap[`category:${cat.companyId}:${cat.id}`] = catUuid;
    categories.push(
      supabaseMappers.categoryToDb(cat, {
        idOverride: catUuid,
        companyIdOverride: compUuid,
      })
    );
  }

  const products: DbProductRow[] = [];
  const productUuidByLocalId = new Map<string, string>();

  for (const prod of snapshot.products) {
    const compUuid = companyUuidByLocal.get(prod.companyId);
    if (!compUuid) continue;
    const prodUuid = localIdToUuid(`product:${prod.companyId}`, prod.id);
    productUuidByLocalId.set(`${prod.companyId}::${prod.id}`, prodUuid);
    idMap[`product:${prod.companyId}:${prod.id}`] = prodUuid;

    const resolvedCategoryUuid =
      (prod.categoryId
        ? categoryUuidByLocalId.get(`${prod.companyId}::${prod.categoryId}`)
        : undefined) ||
      categoryUuidByCompanyAndName.get(
        `${prod.companyId}::${(prod.categoria || '').trim().toLowerCase()}`
      ) ||
      null;

    products.push(
      supabaseMappers.productToDb(prod, {
        idOverride: prodUuid,
        companyIdOverride: compUuid,
        categoryIdOverride: resolvedCategoryUuid,
      })
    );
  }

  const cashSessions: DbCashSessionRow[] = [];
  const sessionUuidByLocalId = new Map<string, string>();

  for (const session of snapshot.cashSessions || []) {
    const compUuid = companyUuidByLocal.get(session.companyId);
    if (!compUuid) continue;
    const sessionUuid = localIdToUuid(`cash_session:${session.companyId}`, session.id);
    sessionUuidByLocalId.set(`${session.companyId}::${session.id}`, sessionUuid);
    idMap[`cash_session:${session.companyId}:${session.id}`] = sessionUuid;

    cashSessions.push(
      supabaseMappers.cashSessionToDb(session, {
        idOverride: sessionUuid,
        companyIdOverride: compUuid,
        clientSessionId: session.id,
      })
    );
  }

  const sales: DbSaleRow[] = [];
  const saleItems: DbSaleItemRow[] = [];
  const salePayments: DbSalePaymentRow[] = [];
  const saleUuidByLocalId = new Map<string, string>();

  for (const sale of snapshot.sales) {
    const compUuid = companyUuidByLocal.get(sale.companyId);
    if (!compUuid) continue;
    const saleUuid = localIdToUuid(`sale:${sale.companyId}`, sale.id);
    saleUuidByLocalId.set(`${sale.companyId}::${sale.id}`, saleUuid);
    idMap[`sale:${sale.companyId}:${sale.id}`] = saleUuid;

    const resolvedSessionUuid = sale.cashSessionId
      ? sessionUuidByLocalId.get(`${sale.companyId}::${sale.cashSessionId}`) || null
      : null;

    sales.push(
      supabaseMappers.saleToDb(sale, {
        idOverride: saleUuid,
        companyIdOverride: compUuid,
        cashSessionIdOverride: resolvedSessionUuid,
        clientSaleId: sale.id,
      })
    );

    saleItems.push(
      ...supabaseMappers.saleItemsToDb(sale, {
        saleIdOverride: saleUuid,
        companyIdOverride: compUuid,
        productIdResolver: (localProdId) =>
          productUuidByLocalId.get(`${sale.companyId}::${localProdId}`) || null,
        idFactory: (index, item) =>
          localIdToUuid(
            `sale_item:${sale.companyId}`,
            `${sale.id}::${index}::${item.productId}`
          ),
      })
    );

    salePayments.push(
      ...supabaseMappers.salePaymentsToDb(sale, {
        saleIdOverride: saleUuid,
        companyIdOverride: compUuid,
        idFactory: (method) =>
          localIdToUuid(`sale_payment:${sale.companyId}`, `${sale.id}::${method}`),
      })
    );
  }

  const stockMovements: DbStockMovementRow[] = [];
  for (const mov of snapshot.stockMovements) {
    const compUuid = companyUuidByLocal.get(mov.companyId);
    if (!compUuid) continue;
    const movUuid = localIdToUuid(`stock_movement:${mov.companyId}`, mov.id);
    idMap[`stock_movement:${mov.companyId}:${mov.id}`] = movUuid;

    stockMovements.push(
      supabaseMappers.movementToDb(mov, {
        idOverride: movUuid,
        companyIdOverride: compUuid,
        productIdOverride:
          productUuidByLocalId.get(`${mov.companyId}::${mov.productId}`) || null,
      })
    );
  }

  const cashMovements: DbCashMovementRow[] = [];
  for (const cm of snapshot.cashMovements || []) {
    const compUuid = companyUuidByLocal.get(cm.companyId);
    if (!compUuid) continue;
    const sessionUuid = sessionUuidByLocalId.get(`${cm.companyId}::${cm.sessionId}`);
    if (!sessionUuid) continue;

    const cmUuid = localIdToUuid(`cash_movement:${cm.companyId}`, cm.id);
    idMap[`cash_movement:${cm.companyId}:${cm.id}`] = cmUuid;

    cashMovements.push(
      supabaseMappers.cashMovementToDb(cm, {
        idOverride: cmUuid,
        companyIdOverride: compUuid,
        sessionIdOverride: sessionUuid,
        clientMovementId: cm.id,
      })
    );
  }

  const financialTransactions: DbFinancialTransactionRow[] = [];
  for (const tx of snapshot.transactions) {
    const compUuid = companyUuidByLocal.get(tx.companyId);
    if (!compUuid) continue;
    const txUuid = localIdToUuid(`transaction:${tx.companyId}`, tx.id);
    idMap[`transaction:${tx.companyId}:${tx.id}`] = txUuid;

    const resolvedSaleUuid = tx.saleId
      ? saleUuidByLocalId.get(`${tx.companyId}::${tx.saleId}`) || null
      : null;

    financialTransactions.push(
      supabaseMappers.transactionToDb(tx, {
        idOverride: txUuid,
        companyIdOverride: compUuid,
        saleIdOverride: resolvedSaleUuid,
        clientTransactionId: tx.id,
      })
    );
  }

  return {
    companies,
    categories,
    products,
    cashSessions,
    sales,
    saleItems,
    salePayments,
    stockMovements,
    cashMovements,
    financialTransactions,
    idMap,
  };
}

// ----------------------------------------------------------------------------
// Contrato do Adaptador Remoto (sem conexão ativa nesta fase)
// ----------------------------------------------------------------------------

export interface IRemoteGestaoAdapter {
  readonly mode: StorageDriverMode;
  readonly isConnected: boolean;
  fetchCompanySnapshot(companyId: string): Promise<Partial<AppDatabaseSnapshot>>;
  pushSyncBatch(companyId: string, snapshot: AppDatabaseSnapshot): Promise<{ ok: boolean; error?: string }>;
}

export class SupabaseGestaoAdapter implements IRemoteGestaoAdapter {
  public readonly mode: StorageDriverMode = 'supabase';

  public get isConnected(): boolean {
    // Nesta etapa preparatória, nenhuma conexão remota automática é aberta.
    const cfg = getSupabasePublicConfig();
    return cfg.isConfigured && false;
  }

  async fetchCompanySnapshot(companyId: string): Promise<Partial<AppDatabaseSnapshot>> {
    const cfg = getSupabasePublicConfig();
    if (!cfg.isConfigured) {
      throw new Error(
        `Integração Supabase desativada para a empresa ${companyId}. Configure VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY quando desejar conectar.`
      );
    }
    throw new Error('Sincronização remota ainda não habilitada nesta versão preparatória.');
  }

  async pushSyncBatch(
    _companyId: string,
    _snapshot: AppDatabaseSnapshot
  ): Promise<{ ok: boolean; error?: string }> {
    return {
      ok: false,
      error: 'Modo local ativo: os dados permanecem armazenados com segurança no dispositivo.',
    };
  }
}

export const supabaseAdapter: IRemoteGestaoAdapter = new SupabaseGestaoAdapter();
