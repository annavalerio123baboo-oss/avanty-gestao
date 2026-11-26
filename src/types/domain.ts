export type ScreenId =
  | 'dashboard'
  | 'sales'
  | 'cash_register'
  | 'products'
  | 'finance'
  | 'reports'
  | 'companies';

export type ProductCategory =
  | 'Mercearia'
  | 'Bebidas'
  | 'Hortifruti'
  | 'Laticínios'
  | 'Açougue & Frios'
  | 'Padaria'
  | 'Limpeza'
  | 'Higiene'
  | (string & {});

export type ProductUnit = 'un' | 'kg' | 'g' | 'L' | 'ml' | 'pct' | 'cx';

export type PaymentMethod =
  | 'PIX'
  | 'Dinheiro'
  | 'Cartão de Débito'
  | 'Cartão de Crédito'
  | 'Outros';

export interface SalePaymentSplit {
  formaPagamento: PaymentMethod;
  valor: number;
}

export type StockMovementType = 'ENTRADA' | 'SAIDA' | 'AJUSTE';

export type TransactionType = 'RECEITA' | 'DESPESA';

export type TransactionStatus = 'PAGO' | 'PENDENTE';

export type ExpenseCategory =
  | 'Fornecedores'
  | 'Aluguel'
  | 'Energia e Água'
  | 'Folha Salarial'
  | 'Impostos'
  | 'Manutenção'
  | 'Embalagens'
  | 'Fretes e Entregas'
  | 'Vendas PDV'
  | 'Outras Receitas'
  | 'Outros';

// ----------------------------------------------------------------------------
// Interfaces preparatórias para Autenticação, Usuários, Categorias e Sync
// ----------------------------------------------------------------------------

export type StorageDriverMode = 'local' | 'supabase';

export type UserRole = 'ADMIN' | 'GERENTE' | 'OPERADOR_CAIXA';

export type SyncStatus = 'LOCAL_ONLY' | 'SYNCED' | 'PENDING' | 'OFFLINE' | 'ERROR';

export interface CredentialDigest {
  algorithm: 'PBKDF2-SHA256';
  iterations: number;
  salt: string;
  hash: string;
}

export interface CompanyUserPermissions {
  abrirFecharCaixa: boolean;
  operarPdv: boolean;
  cancelarVenda: boolean;
  gerenciarProdutosEstoque: boolean;
  gerenciarFinanceiro: boolean;
  verRelatorios: boolean;
  gerenciarEmpresaConfig: boolean;
  gerenciarUsuariosPermissoes: boolean;
}

export interface UserAccount {
  id: string;
  authUserId?: string;
  nome: string;
  email: string;
  passwordDigest: CredentialDigest;
  pinDigest?: CredentialDigest;
  recoveryKeyDigest?: CredentialDigest;
  recoveryKeyCreatedAt?: string;
  recoveryKeyUsedAt?: string;
  failedAttempts: number;
  lockedUntil?: string;
  ativo: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CompanyMembership {
  id: string;
  companyId: string;
  userId: string;
  papel: UserRole;
  isOriginalOwner: boolean;
  permissions: CompanyUserPermissions;
  ativo: boolean;
  createdByUserId?: string;
  createdAt: string;
  updatedAt: string;
}

export type CompanyOwnershipStatus =
  | 'UNCLAIMED_NEW'
  | 'LEGACY_PENDING_VALIDATION'
  | 'AMBIGUOUS_IDENTITY_LOCKED'
  | 'OWNER_REGISTERED';

export interface CompanyOwnershipMeta {
  companyId: string;
  status: CompanyOwnershipStatus;
  ownerClaimedAt?: string;
  ownerUserId?: string;
  legacyValidationNote?: string;
  ambiguousReason?: string;
}

export type IdentityAuditAction =
  | 'OWNER_REGISTERED'
  | 'OWNERSHIP_TRANSFERRED'
  | 'USER_CREATED'
  | 'USER_UPDATED'
  | 'USER_BLOCKED'
  | 'USER_UNBLOCKED'
  | 'USER_REMOVED'
  | 'PERMISSIONS_UPDATED'
  | 'CASH_AUTH_GRANTED'
  | 'CASH_AUTH_REVOKED'
  | 'ROLE_CHANGED'
  | 'LOGIN_SUCCESS'
  | 'LOGIN_DENIED'
  | 'LOGOUT'
  | 'SESSION_EXPIRED'
  | 'COMPANY_SWITCHED'
  | 'INVITATION_CREATED'
  | 'INVITATION_ACCEPTED'
  | 'INVITATION_REVOKED'
  | 'CASH_SESSION_OPENED'
  | 'CASH_SESSION_CLOSED'
  | 'CASH_MOVEMENT_RECORDED'
  | 'CASH_CONTROL_TOGGLED'
  | 'SALE_CANCELLED'
  | 'STOCK_ADJUSTMENT'
  | 'FINANCIAL_TX_CREATED'
  | 'FINANCIAL_TX_UPDATED'
  | 'FINANCIAL_TX_SETTLED'
  | 'FINANCIAL_TX_DELETED'
  | 'COMPANY_CREATED'
  | 'COMPANY_UPDATED'
  | 'COMPANY_DELETED'
  | 'BACKUP_EXPORTED'
  | 'ACCESS_DENIED'
  | 'CREDENTIAL_UPDATED'
  | 'RECOVERY_KEY_USED'
  | 'RECOVERY_KEY_ROTATED';

export interface IdentityAuditLog {
  id: string;
  companyId?: string;
  action: IdentityAuditAction;
  actorUserId?: string;
  actorUserName?: string;
  actorEmail?: string;
  actorRole?: UserRole;
  targetUserId?: string;
  targetUserName?: string;
  authMethod?: 'PASSWORD' | 'PIN' | 'RECOVERY_KEY';
  entity?: string;
  entityId?: string;
  result?: 'SUCCESS' | 'DENIED';
  details: string;
  createdAt: string;
}

export type CompanyInvitationStatus = 'PENDING' | 'ACCEPTED' | 'REVOKED' | 'EXPIRED';

export interface CompanyInvitation {
  id: string;
  companyId: string;
  email: string;
  papel: 'GERENTE' | 'OPERADOR_CAIXA';
  permissions: CompanyUserPermissions;
  tokenHash: string;
  tokenPreview: string;
  status: CompanyInvitationStatus;
  invitedByUserId: string;
  invitedByUserName: string;
  acceptedByUserId?: string;
  acceptedAt?: string;
  revokedByUserId?: string;
  revokedAt?: string;
  expiresAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface SessionPolicyConfig {
  passwordTtlMs: number;
  pinTtlMs: number;
  idleTimeoutMs: number;
}

export interface UserProfile {
  id: string;
  authUserId?: string;
  companyId: string;
  nome: string;
  email: string;
  papel: UserRole;
  isOriginalOwner?: boolean;
  permissions?: CompanyUserPermissions;
  ativo: boolean;
  createdAt: string;
}

export interface AuthSessionState {
  mode: 'local_authenticated' | 'remote_authenticated' | 'unauthenticated';
  sessionId?: string | null;
  user: UserProfile | null;
  membership: CompanyMembership | null;
  permissions: CompanyUserPermissions;
  allowedCompanyIds: string[];
  authMethod: 'PASSWORD' | 'PIN' | null;
  issuedAt?: string | null;
  expiresAt?: string | null;
  lastActivityAt?: string | null;
  emailConfirmed?: boolean;
  expirationReason?: string | null;
  isRemoteAuthEnabled: boolean;
}

export interface CategoryRecord {
  id: string;
  companyId: string;
  nome: string;
  ativa: boolean;
  createdAt: string;
}

export type SyncOperationStatus = 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'ERROR';

export type SyncOperationIntent =
  | 'CREATE'
  | 'UPDATE'
  | 'BRANDING'
  | 'SETTINGS'
  | 'STOCK_ADJUSTMENT'
  | 'SALE_CREATE'
  | 'SALE_CANCEL'
  | 'SESSION_OPEN'
  | 'SESSION_CLOSE'
  | 'DELETE';

export type SyncStockMutationMode = 'NONE' | 'DELTA' | 'TARGET_SET';

export interface SyncStockOperationMeta {
  mode: SyncStockMutationMode;
  delta?: number;
  expectedPreviousStock?: number;
  targetStock?: number;
  productId: string;
  applyRemoteStockChange?: boolean;
}

export interface SyncStockConflict {
  productId: string;
  productName: string;
  requestedQty: number;
  remoteAvailableQty: number;
  resolvedLocalQty: number;
  resolution: 'CLAMPED_TO_AVAILABLE' | 'RECONCILED_WITH_SERVER';
  detectedAt: string;
  saleId?: string;
  saleNumero?: number;
  adjustmentMovementId?: string;
}

export interface SyncQueueItem {
  id: string;
  operationId?: string;
  idempotencyKey?: string;
  operationIntent?: SyncOperationIntent;
  cadastralFieldsOnly?: boolean;
  stockOperation?: SyncStockOperationMeta;
  companyId: string;
  entity:
    | 'company'
    | 'category'
    | 'product'
    | 'stock_movement'
    | 'sale'
    | 'transaction'
    | 'cash_session'
    | 'cash_movement';
  operation: 'UPSERT' | 'DELETE';
  recordId: string;
  payloadSummary: string;
  payloadSnapshot?: unknown;
  dependsOn?: string[];
  sequence?: number;
  status?: SyncOperationStatus;
  createdAt: string;
  updatedAt?: string;
  attempts: number;
  lastAttemptAt?: string;
  nextRetryAt?: string;
  completedAt?: string;
  lastError?: string;
  recoveredFromCrash?: boolean;
  stockConflicts?: SyncStockConflict[];
}

// ----------------------------------------------------------------------------
// Modelos de Negócio e Identidade Visual por Empresa
// ----------------------------------------------------------------------------

export interface CompanyBrandingColors {
  primary: string;
  soft: string;
  accent: string;
  background: string;
  text: string;
}

export interface CompanyBranding {
  nomeComercial: string;
  logoUrl?: string;
  presetId?: 'avanty_default' | 'cantinho_tia_fe' | 'custom';
  colors: CompanyBrandingColors;
  updatedAt?: string;
}

export interface Company {
  id: string;
  nomeFantasia: string;
  razaoSocial: string;
  cnpj: string;
  inscricaoEstadual?: string;
  telefone: string;
  endereco: string;
  cidadeUf: string;
  responsavel: string;
  ativa: boolean;
  createdAt: string;
  branding?: CompanyBranding;
}

export type ProductIdentificationType = 'EAN' | 'AVT' | 'NOME';

export interface Product {
  id: string;
  companyId: string;
  categoryId?: string;
  nome: string;
  codigoAvt: string;
  codigoBarras: string;
  tipoIdentificacao: ProductIdentificationType;
  categoria: ProductCategory;
  unidade: ProductUnit;
  precoCusto: number;
  precoVenda: number;
  estoqueAtual: number;
  estoqueMinimo: number;
  fornecedor: string;
  ativo: boolean;
  updatedAt: string;
}

export interface StockMovement {
  id: string;
  companyId: string;
  productId: string;
  userId?: string;
  productName: string;
  codigoBarras: string;
  tipo: StockMovementType;
  quantidade: number;
  estoqueAnterior: number;
  estoquePosterior: number;
  motivo: string;
  createdAt: string;
}

export interface SaleItem {
  productId: string;
  productName: string;
  codigoBarras: string;
  unidade: ProductUnit;
  quantidade: number;
  precoUnitario: number;
  precoCustoUnitario: number;
  subtotal: number;
}

export interface Sale {
  id: string;
  numero: number;
  companyId: string;
  userId?: string;
  cashSessionId?: string;
  itens: SaleItem[];
  subtotal: number;
  desconto: number;
  total: number;
  formaPagamento: PaymentMethod;
  pagamentos?: SalePaymentSplit[];
  valorRecebido?: number;
  troco?: number;
  observacao?: string;
  status: 'CONCLUIDA' | 'CANCELADA';
  createdAt: string;
}

export interface FinancialTransaction {
  id: string;
  companyId: string;
  userId?: string;
  tipo: TransactionType;
  categoria: ExpenseCategory;
  descricao: string;
  valor: number;
  dataVencimento: string;
  dataPagamento?: string;
  status: TransactionStatus;
  formaPagamento?: PaymentMethod;
  saleId?: string;
  observacao?: string;
  createdAt: string;
}

// ----------------------------------------------------------------------------
// Controle de Caixa (Abertura, Sangria, Suprimento, Fechamento e Histórico)
// ----------------------------------------------------------------------------

export type CashSessionStatus = 'ABERTA' | 'FECHADA';

export type CashMovementType = 'SANGRIA' | 'SUPRIMENTO';

export interface CashPaymentBreakdown {
  dinheiro: number;
  pix: number;
  credito: number;
  debito: number;
  outros: number;
}

export interface CashMovement {
  id: string;
  companyId: string;
  sessionId: string;
  tipo: CashMovementType;
  valor: number;
  justificativa: string;
  responsavel: string;
  responsavelUserId?: string;
  createdAt: string;
}

export interface CashSessionSummarySnapshot {
  valorInicial: number;
  vendasCount: number;
  totalVendas: number;
  porFormaPagamento: CashPaymentBreakdown;
  totalSangrias: number;
  totalSuprimentos: number;
  valorEsperadoDinheiro: number;
  valorContadoDinheiro: number;
  diferenca: number;
}

export interface CashRegisterSession {
  id: string;
  codigo: string;
  companyId: string;
  operadorAbertura: string;
  operadorAberturaUserId?: string;
  dataHoraAbertura: string;
  valorInicial: number;
  observacaoAbertura?: string;
  status: CashSessionStatus;
  operadorFechamento?: string;
  operadorFechamentoUserId?: string;
  dataHoraFechamento?: string;
  valorContadoDinheiro?: number;
  observacaoFechamento?: string;
  resumoFechamento?: CashSessionSummarySnapshot;
}

export interface AppDatabaseSnapshot {
  version: number;
  identityVersion?: number;
  activeCompanyId: string;
  avtCounters?: Record<string, number>;
  cashControlEnabledByCompany?: Record<string, boolean>;
  companies: Company[];
  categories?: CategoryRecord[];
  products: Product[];
  stockMovements: StockMovement[];
  sales: Sale[];
  transactions: FinancialTransaction[];
  cashSessions?: CashRegisterSession[];
  cashMovements?: CashMovement[];
  syncQueue?: SyncQueueItem[];
  userAccounts?: UserAccount[];
  companyMemberships?: CompanyMembership[];
  companyInvitations?: CompanyInvitation[];
  companyOwnershipByCompany?: Record<string, CompanyOwnershipMeta>;
  identityAuditLogs?: IdentityAuditLog[];
}
