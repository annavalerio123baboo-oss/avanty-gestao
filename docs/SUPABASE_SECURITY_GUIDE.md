# AVANTY GESTÃO — Guia de Segurança e Preparação para Produção (Supabase)

Este documento descreve a arquitetura de segurança implementada localmente, o modelo PostgreSQL/RLS preparado nas migrations e o checklist obrigatório antes de conectar o aplicativo a um projeto Supabase real em produção.

> **Estado atual:** o aplicativo opera exclusivamente em **modo local offline** (`localStorage` particionado por empresa). Nenhuma conexão com o Supabase está ativa e nenhuma migration foi executada automaticamente.

---

## 1. Arquitetura de Identidade, Sessão e Autenticação

- **Provedor de autenticação desacoplado (`src/services/authService.ts`):**
  - `LocalOfflineAuthProvider`: ativo no modo local atual com derivação `PBKDF2-SHA256` (120.000 iterações) via Web Crypto API e lockout progressivo por tentativas inválidas.
  - `SupabaseAuthProvider`: contrato dormente preparado para `signInWithPassword`, `resetPasswordForEmail`, `refreshSession`, `getSession` e `signOut` sem simular login remoto quando desconectado.
- **Política de expiração de sessão (`DEFAULT_SESSION_POLICY`):**
  - Sessão por e-mail e senha: **8 horas** (TTL absoluto).
  - Sessão rápida por PIN local: **2 horas** (TTL absoluto).
  - Timeout por inatividade: **30 minutos** sem interação.
  - Ao expirar, o sistema encerra a sessão imediatamente, registra evento `SESSION_EXPIRED` na auditoria e exige nova autenticação.
- **Limite explícito do PIN local:**
  - `isPinShortcutAllowed(isRemoteConnected)` retorna `false` quando o Supabase Auth remoto estiver conectado.
  - O PIN é uma conveniência estritamente local/offline e **nunca** substitui o JWT oficial do Supabase Auth nem eleva privilégios.

---

## 2. Convites de Acesso (Token Único com Hash SHA-256)

- Proprietários (`ADMIN`) podem gerar convites para `GERENTE` ou `OPERADOR_CAIXA` com prazo de expiração (`expiresAt`).
- O token bruto gerado via `crypto.getRandomValues` é exibido **uma única vez** no momento da emissão; apenas o resumo `SHA-256` (`tokenHash`) é armazenado localmente e na tabela `public.company_invitations`.
- Regras de aceite (`acceptCompanyInvitationInSnapshot` / RPC `public.accept_company_invitation`):
  - Valida existência por hash, status `PENDING` e expiração.
  - Valida correspondência estrita de e-mail quando há usuário autenticado.
  - Bloqueia uso repetido (marca `ACCEPTED` de forma única).
  - Bloqueia emissão ou aceite de convite com papel `ADMIN` ou flags de proprietário (`gerenciarEmpresaConfig`, `gerenciarUsuariosPermissoes`).

---

## 3. Modelo de Permissões (RBAC) e Isolamento Multi-Empresa

| Papel | Caixa (Abrir/Fechar) | PDV | Cancelar Venda | Produtos/Estoque | Financeiro | Relatórios | Config. Empresa / Usuários / Convites / Backup |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **ADMIN (Proprietário)** | Sim | Sim | Sim | Sim | Sim | Sim | Sim |
| **GERENTE** | Sim | Sim | Configurável | Configurável | Configurável | Configurável | **Nunca** |
| **OPERADOR_CAIXA** | Somente se autorizado | Sim | Configurável | Configurável | Configurável | Configurável | **Nunca** |

- **Proteção contra escalonamento:** `sanitizePermissionsForRole`, triggers SQL (`trg_protect_company_member_integrity`) e `CHECK` constraints em `public.user_permissions` garantem que não-ADMINs nunca recebam `gerenciar_empresa_config` ou `gerenciar_usuarios_permissoes`.
- **Proteção de empresas legadas:** dados locais pré-existentes sem vínculo criptográfico permanecem preservados em `LEGACY_PENDING_VALIDATION`, sem auto-promoção a `ADMIN`.

---

## 4. Inventário PostgreSQL (Migrations `001`, `002` e `003`)

### Tabelas Principais
- `public.companies` — Empresas (com branding JSONB, `cash_control_enabled`, `avt_counter`, `legacy_local_id`)
- `public.profiles` — Perfis vinculados a `auth.users(id)`
- `public.company_users` — Compatibilidade com Migration `001`
- `public.company_members` — Vínculo canônico multi-empresa com `is_original_owner` e `created_by_user_id`
- `public.user_permissions` — Matriz granular de 8 permissões por `(company_id, user_id)`
- `public.company_invitations` — Convites com `token_hash` SHA-256, status e expiração
- `public.audit_logs` — Auditoria append-only protegida por trigger `prevent_audit_log_mutation()`
- `public.categories`, `public.products`, `public.stock_movements`
- `public.cash_sessions`, `public.cash_movements` (imutáveis após fechamento via triggers)
- `public.sales`, `public.sale_items`, `public.sale_payments`, `public.financial_transactions`

### Views de Compatibilidade (`WITH (security_invoker = true)`)
Sem duplicar dados nem criar tabelas paralelas:
- `public.inventory` → saldo consolidado de `public.products`
- `public.inventory_movements` → espelho de `public.stock_movements`
- `public.cash_registers` → espelho de `public.cash_sessions`
- `public.expenses` → `financial_transactions` (`tipo = 'DESPESA'`)
- `public.accounts_payable` → `financial_transactions` (`tipo = 'DESPESA' AND status = 'PENDENTE'`)
- `public.accounts_receivable` → `financial_transactions` (`tipo = 'RECEITA' AND status = 'PENDENTE'`)

---

## 5. Auditoria Append-Only e Backup Seguro

- **Eventos auditados:** registro/transferência de proprietário, criação/edição/bloqueio/remoção de usuário, alterações de permissões e autorização de caixa, login (sucesso/negado), logout, `SESSION_EXPIRED`, troca de empresa, emissão/aceite/revogação de convite, abertura/fechamento/movimentação/toggle de caixa, `STOCK_ADJUSTMENT`, `SALE_CANCELLED`, lançamentos/baixas/exclusões financeiras, criação/edição/exclusão de empresa e `BACKUP_EXPORTED`.
- **Backup seguro (`exportSafeCompanyBackupJson`):**
  - Exporta **exclusivamente** os dados da empresa ativa (`companyId`).
  - Remove `passwordDigest`, `pinDigest`, `recoveryKeyDigest` e `tokenHash` de convites.

---

## 6. Checklist Obrigatório no Painel Supabase (Antes de Conectar)

1. **Variáveis de ambiente:** configurar apenas `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY` (chave pública `anon`/`publishable`). **Nunca** inserir `SUPABASE_SERVICE_ROLE_KEY` ou chaves `sb_secret_*` no frontend (`src/lib/supabaseConfig.ts` bloqueia explicitamente).
2. **Migrations em ordem:** executar `001_avanty_schema_rls.sql`, `002_avanty_cash_units_sync.sql` e `003_avanty_security_rbac_hardening.sql` no SQL Editor ou via `supabase db push`.
3. **Auth no Painel Supabase:**
   - Habilitar **Confirm email** obrigatório para novos cadastros.
   - Configurar **Site URL** e **Redirect URLs** oficiais (sem wildcards abertos).
   - Ativar proteção de senha forte e rate limits padrão de Auth.
   - Configurar provedor SMTP customizado para e-mails transacionais de confirmação e redefinição de senha.
4. **Testes em PostgreSQL real antes de liberar usuários finais:**
   - Validar isolamento entre Empresa A e Empresa B via dois usuários reais (`auth.uid()` distintos).
   - Confirmar que funcionário não autorizado recebe erro de RLS ao tentar `INSERT`/`UPDATE` em `cash_sessions`, `products`, `financial_transactions` ou `user_permissions`.
   - Confirmar que `UPDATE`/`DELETE` em `audit_logs` e em `cash_sessions` fechadas falham por trigger no banco.
   - Validar fluxo completo de `create_company_with_admin`, `accept_company_invitation` e `register_sale_atomic`.
5. **Regras de domínio e dados legados:** após a conexão, desativar ou restringir o atalho de PIN local conforme `isPinShortcutAllowed(true)` e migrar empresas locais existentes via processo formal de validação de propriedade.
