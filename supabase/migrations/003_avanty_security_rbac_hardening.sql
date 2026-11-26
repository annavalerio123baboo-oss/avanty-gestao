-- ============================================================================
-- AVANTY GESTÃO — Migration 003: Hardening de Segurança, RBAC Granular,
-- Convites Seguros, Auditoria Imutável (Append-Only) e Views de Compatibilidade
--
-- ATENÇÃO:
--   1. Esta migration NÃO altera 001_avanty_schema_rls.sql nem 002_avanty_cash_units_sync.sql.
--   2. NÃO deve ser executada automaticamente enquanto o modo local offline estiver ativo.
--   3. Idempotente para execução segura em ambiente PostgreSQL / Supabase real.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. NOVAS TABELAS DE IDENTIDADE, PERMISSÕES, CONVITES E AUDITORIA
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  nome TEXT NOT NULL CHECK (btrim(nome) <> ''),
  email TEXT NOT NULL CHECK (btrim(email) <> ''),
  ativo BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_profiles_email_lower
  ON public.profiles (lower(email));

DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.company_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  papel TEXT NOT NULL CHECK (papel IN ('ADMIN', 'GERENTE', 'OPERADOR_CAIXA')),
  is_original_owner BOOLEAN NOT NULL DEFAULT false,
  ativo BOOLEAN NOT NULL DEFAULT true,
  created_by_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_company_members_company_user UNIQUE (company_id, user_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_company_members_original_owner
  ON public.company_members (company_id)
  WHERE is_original_owner = true;

CREATE INDEX IF NOT EXISTS idx_company_members_user
  ON public.company_members (user_id, ativo);

CREATE INDEX IF NOT EXISTS idx_company_members_company
  ON public.company_members (company_id, ativo);

DROP TRIGGER IF EXISTS trg_company_members_updated_at ON public.company_members;
CREATE TRIGGER trg_company_members_updated_at
  BEFORE UPDATE ON public.company_members
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.user_permissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  papel TEXT NOT NULL CHECK (papel IN ('ADMIN', 'GERENTE', 'OPERADOR_CAIXA')),
  abrir_fechar_caixa BOOLEAN NOT NULL DEFAULT false,
  operar_pdv BOOLEAN NOT NULL DEFAULT true,
  cancelar_venda BOOLEAN NOT NULL DEFAULT false,
  gerenciar_produtos_estoque BOOLEAN NOT NULL DEFAULT false,
  gerenciar_financeiro BOOLEAN NOT NULL DEFAULT false,
  ver_relatorios BOOLEAN NOT NULL DEFAULT false,
  gerenciar_empresa_config BOOLEAN NOT NULL DEFAULT false,
  gerenciar_usuarios_permissoes BOOLEAN NOT NULL DEFAULT false,
  updated_by_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_user_permissions_company_user UNIQUE (company_id, user_id),
  CONSTRAINT chk_user_permissions_owner_flags CHECK (
    papel = 'ADMIN'
    OR (gerenciar_empresa_config = false AND gerenciar_usuarios_permissoes = false)
  )
);

CREATE INDEX IF NOT EXISTS idx_user_permissions_company_user
  ON public.user_permissions (company_id, user_id);

DROP TRIGGER IF EXISTS trg_user_permissions_updated_at ON public.user_permissions;
CREATE TRIGGER trg_user_permissions_updated_at
  BEFORE UPDATE ON public.user_permissions
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.company_invitations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  email TEXT NOT NULL CHECK (btrim(email) <> ''),
  papel TEXT NOT NULL CHECK (papel IN ('GERENTE', 'OPERADOR_CAIXA')),
  permissions JSONB NOT NULL DEFAULT '{}'::jsonb,
  token_hash TEXT NOT NULL UNIQUE,
  token_preview TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'ACCEPTED', 'REVOKED', 'EXPIRED')),
  invited_by_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  invited_by_user_name TEXT NOT NULL DEFAULT '',
  accepted_by_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  accepted_at TIMESTAMPTZ,
  revoked_by_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  revoked_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_company_invitations_pending_email
  ON public.company_invitations (company_id, lower(email))
  WHERE status = 'PENDING';

CREATE INDEX IF NOT EXISTS idx_company_invitations_company_status
  ON public.company_invitations (company_id, status, expires_at DESC);

DROP TRIGGER IF EXISTS trg_company_invitations_updated_at ON public.company_invitations;
CREATE TRIGGER trg_company_invitations_updated_at
  BEFORE UPDATE ON public.company_invitations
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID REFERENCES public.companies(id) ON DELETE SET NULL,
  action TEXT NOT NULL CHECK (btrim(action) <> ''),
  actor_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  actor_user_name TEXT,
  actor_email TEXT,
  actor_role TEXT CHECK (actor_role IS NULL OR actor_role IN ('ADMIN', 'GERENTE', 'OPERADOR_CAIXA')),
  target_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  target_user_name TEXT,
  auth_method TEXT CHECK (auth_method IS NULL OR auth_method IN ('PASSWORD', 'PIN', 'RECOVERY_KEY')),
  entity TEXT,
  entity_id TEXT,
  result TEXT NOT NULL DEFAULT 'SUCCESS' CHECK (result IN ('SUCCESS', 'DENIED')),
  details TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_company_date
  ON public.audit_logs (company_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_actor_date
  ON public.audit_logs (actor_user_id, created_at DESC);

-- Impede alteração ou exclusão em registros de auditoria (append-only estrito)
CREATE OR REPLACE FUNCTION public.prevent_audit_log_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Registros de auditoria (audit_logs) são imutáveis (append-only).';
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_audit_log_mutation ON public.audit_logs;
CREATE TRIGGER trg_prevent_audit_log_mutation
  BEFORE UPDATE OR DELETE ON public.audit_logs
  FOR EACH ROW EXECUTE FUNCTION public.prevent_audit_log_mutation();

-- Backfill seguro a partir de company_users preexistente (se houver)
INSERT INTO public.profiles (id, nome, email, ativo, created_at, updated_at)
SELECT DISTINCT ON (cu.auth_user_id)
  cu.auth_user_id,
  COALESCE(NULLIF(btrim(cu.nome), ''), 'Usuário'),
  COALESCE(NULLIF(lower(btrim(cu.email)), ''), cu.auth_user_id::TEXT || '@local.invalid'),
  cu.ativo,
  cu.created_at,
  cu.updated_at
FROM public.company_users cu
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.company_members (
  company_id, user_id, papel, is_original_owner, ativo, created_by_user_id, created_at, updated_at
)
SELECT
  cu.company_id,
  cu.auth_user_id,
  cu.papel,
  false,
  cu.ativo,
  NULL,
  cu.created_at,
  cu.updated_at
FROM public.company_users cu
ON CONFLICT (company_id, user_id) DO NOTHING;

-- Promove o primeiro ADMIN mais antigo de cada empresa que ainda não tenha original_owner
WITH ranked_admins AS (
  SELECT
    cm.id,
    row_number() OVER (PARTITION BY cm.company_id ORDER BY cm.created_at ASC, cm.id ASC) AS rn
  FROM public.company_members cm
  WHERE cm.papel = 'ADMIN'
    AND cm.ativo = true
    AND NOT EXISTS (
      SELECT 1 FROM public.company_members cm2
      WHERE cm2.company_id = cm.company_id
        AND cm2.is_original_owner = true
    )
)
UPDATE public.company_members cm
SET is_original_owner = true
FROM ranked_admins ra
WHERE cm.id = ra.id
  AND ra.rn = 1;

INSERT INTO public.user_permissions (
  company_id,
  user_id,
  papel,
  abrir_fechar_caixa,
  operar_pdv,
  cancelar_venda,
  gerenciar_produtos_estoque,
  gerenciar_financeiro,
  ver_relatorios,
  gerenciar_empresa_config,
  gerenciar_usuarios_permissoes,
  created_at,
  updated_at
)
SELECT
  cm.company_id,
  cm.user_id,
  cm.papel,
  CASE WHEN cm.papel IN ('ADMIN', 'GERENTE') THEN true ELSE false END,
  true,
  CASE WHEN cm.papel IN ('ADMIN', 'GERENTE') THEN true ELSE false END,
  CASE WHEN cm.papel IN ('ADMIN', 'GERENTE') THEN true ELSE false END,
  CASE WHEN cm.papel IN ('ADMIN', 'GERENTE') THEN true ELSE false END,
  CASE WHEN cm.papel IN ('ADMIN', 'GERENTE') THEN true ELSE false END,
  CASE WHEN cm.papel = 'ADMIN' THEN true ELSE false END,
  CASE WHEN cm.papel = 'ADMIN' THEN true ELSE false END,
  cm.created_at,
  cm.updated_at
FROM public.company_members cm
ON CONFLICT (company_id, user_id) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 2. FUNÇÕES AUXILIARES DE SEGURANÇA (SECURITY DEFINER + search_path seguro)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.user_has_company_access(p_company_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT auth.uid() IS NOT NULL AND (
    EXISTS (
      SELECT 1
      FROM public.company_members cm
      WHERE cm.company_id = p_company_id
        AND cm.user_id = auth.uid()
        AND cm.ativo = true
    )
    OR EXISTS (
      SELECT 1
      FROM public.company_users cu
      WHERE cu.company_id = p_company_id
        AND cu.auth_user_id = auth.uid()
        AND cu.ativo = true
    )
  );
$$;

REVOKE ALL ON FUNCTION public.user_has_company_access(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.user_has_company_access(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.user_has_company_role(p_company_id UUID, p_roles TEXT[])
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT auth.uid() IS NOT NULL AND (
    EXISTS (
      SELECT 1
      FROM public.company_members cm
      WHERE cm.company_id = p_company_id
        AND cm.user_id = auth.uid()
        AND cm.ativo = true
        AND cm.papel = ANY(p_roles)
    )
    OR EXISTS (
      SELECT 1
      FROM public.company_users cu
      WHERE cu.company_id = p_company_id
        AND cu.auth_user_id = auth.uid()
        AND cu.ativo = true
        AND cu.papel = ANY(p_roles)
    )
  );
$$;

REVOKE ALL ON FUNCTION public.user_has_company_role(UUID, TEXT[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.user_has_company_role(UUID, TEXT[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.user_is_company_owner(p_company_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT auth.uid() IS NOT NULL AND (
    EXISTS (
      SELECT 1
      FROM public.company_members cm
      WHERE cm.company_id = p_company_id
        AND cm.user_id = auth.uid()
        AND cm.ativo = true
        AND cm.papel = 'ADMIN'
    )
    OR (
      NOT EXISTS (
        SELECT 1 FROM public.company_members cm_any WHERE cm_any.company_id = p_company_id
      )
      AND EXISTS (
        SELECT 1
        FROM public.company_users cu
        WHERE cu.company_id = p_company_id
          AND cu.auth_user_id = auth.uid()
          AND cu.ativo = true
          AND cu.papel = 'ADMIN'
      )
    )
  );
$$;

REVOKE ALL ON FUNCTION public.user_is_company_owner(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.user_is_company_owner(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.user_has_permission(
  p_company_id UUID,
  p_permission TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_role TEXT;
  v_perm public.user_permissions%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR p_company_id IS NULL THEN
    RETURN false;
  END IF;

  SELECT cm.papel
  INTO v_role
  FROM public.company_members cm
  WHERE cm.company_id = p_company_id
    AND cm.user_id = auth.uid()
    AND cm.ativo = true
  LIMIT 1;

  IF v_role IS NULL THEN
    SELECT cu.papel
    INTO v_role
    FROM public.company_users cu
    WHERE cu.company_id = p_company_id
      AND cu.auth_user_id = auth.uid()
      AND cu.ativo = true
    LIMIT 1;
  END IF;

  IF v_role IS NULL THEN
    RETURN false;
  END IF;

  IF v_role = 'ADMIN' THEN
    RETURN true;
  END IF;

  -- Flags exclusivas de proprietário jamais são concedidas a não-ADMIN
  IF p_permission IN ('gerenciar_empresa_config', 'gerenciar_usuarios_permissoes') THEN
    RETURN false;
  END IF;

  SELECT *
  INTO v_perm
  FROM public.user_permissions up
  WHERE up.company_id = p_company_id
    AND up.user_id = auth.uid()
  LIMIT 1;

  IF NOT FOUND THEN
    IF v_role = 'GERENTE' THEN
      RETURN p_permission IN (
        'abrir_fechar_caixa',
        'operar_pdv',
        'cancelar_venda',
        'gerenciar_produtos_estoque',
        'gerenciar_financeiro',
        'ver_relatorios'
      );
    END IF;
    RETURN p_permission = 'operar_pdv';
  END IF;

  CASE p_permission
    WHEN 'abrir_fechar_caixa' THEN
      RETURN v_role = 'GERENTE' OR v_perm.abrir_fechar_caixa;
    WHEN 'operar_pdv' THEN
      RETURN v_perm.operar_pdv;
    WHEN 'cancelar_venda' THEN
      RETURN v_perm.cancelar_venda;
    WHEN 'gerenciar_produtos_estoque' THEN
      RETURN v_perm.gerenciar_produtos_estoque;
    WHEN 'gerenciar_financeiro' THEN
      RETURN v_perm.gerenciar_financeiro;
    WHEN 'ver_relatorios' THEN
      RETURN v_perm.ver_relatorios;
    ELSE
      RETURN false;
  END CASE;
END;
$$;

REVOKE ALL ON FUNCTION public.user_has_permission(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.user_has_permission(UUID, TEXT) TO authenticated;

-- Protege integridade do proprietário original e impede auto-escalonamento de privilégios
CREATE OR REPLACE FUNCTION public.protect_company_member_integrity()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.is_original_owner THEN
      RAISE EXCEPTION 'O proprietário original não pode ser excluído sem transferência formal de propriedade.';
    END IF;
    RETURN OLD;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF OLD.is_original_owner AND (NEW.papel <> 'ADMIN' OR NEW.ativo = false OR NEW.is_original_owner = false) THEN
      RAISE EXCEPTION 'O proprietário original não pode ser rebaixado ou bloqueado sem transferência formal de propriedade.';
    END IF;

    -- Impede que um usuário não-ADMIN altere o próprio vínculo ou eleve privilégios
    IF auth.uid() IS NOT NULL AND auth.uid() = OLD.user_id AND NOT public.user_is_company_owner(OLD.company_id) THEN
      IF NEW.papel <> OLD.papel OR NEW.ativo <> OLD.ativo OR NEW.is_original_owner <> OLD.is_original_owner THEN
        RAISE EXCEPTION 'Auto-escalonamento ou alteração do próprio vínculo não permitido.';
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_company_member_integrity ON public.company_members;
CREATE TRIGGER trg_protect_company_member_integrity
  BEFORE UPDATE OR DELETE ON public.company_members
  FOR EACH ROW EXECUTE FUNCTION public.protect_company_member_integrity();

-- ----------------------------------------------------------------------------
-- 3. AUDITORIA SERVER-SIDE & RPCS ENDURECIDAS (search_path = pg_catalog, public)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.append_audit_log(
  p_company_id UUID,
  p_action TEXT,
  p_details TEXT,
  p_entity TEXT DEFAULT NULL,
  p_entity_id TEXT DEFAULT NULL,
  p_target_user_id UUID DEFAULT NULL,
  p_target_user_name TEXT DEFAULT NULL,
  p_result TEXT DEFAULT 'SUCCESS'
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_id UUID;
  v_actor_name TEXT;
  v_actor_email TEXT;
  v_actor_role TEXT;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Usuário não autenticado.';
  END IF;

  IF p_company_id IS NOT NULL AND NOT public.user_has_company_access(p_company_id) THEN
    RAISE EXCEPTION 'Acesso negado para registrar auditoria nesta empresa.';
  END IF;

  SELECT p.nome, p.email INTO v_actor_name, v_actor_email
  FROM public.profiles p
  WHERE p.id = auth.uid();

  IF p_company_id IS NOT NULL THEN
    SELECT cm.papel INTO v_actor_role
    FROM public.company_members cm
    WHERE cm.company_id = p_company_id AND cm.user_id = auth.uid()
    LIMIT 1;
  END IF;

  INSERT INTO public.audit_logs (
    company_id,
    action,
    actor_user_id,
    actor_user_name,
    actor_email,
    actor_role,
    target_user_id,
    target_user_name,
    entity,
    entity_id,
    result,
    details
  )
  VALUES (
    p_company_id,
    p_action,
    auth.uid(),
    v_actor_name,
    v_actor_email,
    v_actor_role,
    p_target_user_id,
    p_target_user_name,
    p_entity,
    p_entity_id,
    CASE WHEN p_result = 'DENIED' THEN 'DENIED' ELSE 'SUCCESS' END,
    COALESCE(p_details, '')
  )
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.append_audit_log(UUID, TEXT, TEXT, TEXT, TEXT, UUID, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.append_audit_log(UUID, TEXT, TEXT, TEXT, TEXT, UUID, TEXT, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.next_avt_code(p_company_id UUID)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_next INTEGER;
BEGIN
  IF NOT public.user_has_permission(p_company_id, 'gerenciar_produtos_estoque') THEN
    RAISE EXCEPTION 'Permissão insuficiente para gerar código AVT nesta empresa.';
  END IF;

  UPDATE public.companies
  SET avt_counter = avt_counter + 1
  WHERE id = p_company_id
  RETURNING avt_counter INTO v_next;

  IF v_next IS NULL THEN
    RAISE EXCEPTION 'Empresa não encontrada.';
  END IF;

  RETURN 'AVT-' || lpad(v_next::TEXT, 4, '0');
END;
$$;

REVOKE ALL ON FUNCTION public.next_avt_code(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.next_avt_code(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.seed_default_categories(p_company_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NOT (
    public.user_is_company_owner(p_company_id)
    OR public.user_has_permission(p_company_id, 'gerenciar_produtos_estoque')
  ) THEN
    RAISE EXCEPTION 'Permissão insuficiente para configurar categorias.';
  END IF;

  INSERT INTO public.categories (company_id, nome)
  VALUES
    (p_company_id, 'Mercearia'),
    (p_company_id, 'Bebidas'),
    (p_company_id, 'Hortifruti'),
    (p_company_id, 'Laticínios'),
    (p_company_id, 'Açougue & Frios'),
    (p_company_id, 'Padaria'),
    (p_company_id, 'Limpeza'),
    (p_company_id, 'Higiene')
  ON CONFLICT (company_id, nome) DO NOTHING;
END;
$$;

REVOKE ALL ON FUNCTION public.seed_default_categories(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.seed_default_categories(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.create_company_with_admin(
  p_nome_fantasia TEXT,
  p_razao_social TEXT,
  p_cnpj TEXT,
  p_admin_nome TEXT DEFAULT 'Administrador',
  p_admin_email TEXT DEFAULT ''
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_company_id UUID;
  v_uid UUID := auth.uid();
  v_nome TEXT := COALESCE(NULLIF(btrim(p_admin_nome), ''), 'Proprietário');
  v_email TEXT;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Usuário não autenticado.';
  END IF;

  SELECT COALESCE(NULLIF(lower(btrim(p_admin_email)), ''), lower(u.email), '')
  INTO v_email
  FROM auth.users u
  WHERE u.id = v_uid;

  INSERT INTO public.profiles (id, nome, email, ativo)
  VALUES (v_uid, v_nome, COALESCE(NULLIF(v_email, ''), v_uid::TEXT || '@local.invalid'), true)
  ON CONFLICT (id) DO UPDATE SET nome = EXCLUDED.nome;

  INSERT INTO public.companies (nome_fantasia, razao_social, cnpj, responsavel)
  VALUES (btrim(p_nome_fantasia), btrim(p_razao_social), btrim(p_cnpj), v_nome)
  RETURNING id INTO v_company_id;

  INSERT INTO public.company_users (auth_user_id, company_id, nome, email, papel, ativo)
  VALUES (v_uid, v_company_id, v_nome, v_email, 'ADMIN', true);

  INSERT INTO public.company_members (
    company_id, user_id, papel, is_original_owner, ativo, created_by_user_id
  )
  VALUES (v_company_id, v_uid, 'ADMIN', true, true, v_uid);

  INSERT INTO public.user_permissions (
    company_id,
    user_id,
    papel,
    abrir_fechar_caixa,
    operar_pdv,
    cancelar_venda,
    gerenciar_produtos_estoque,
    gerenciar_financeiro,
    ver_relatorios,
    gerenciar_empresa_config,
    gerenciar_usuarios_permissoes,
    updated_by_user_id
  )
  VALUES (
    v_company_id,
    v_uid,
    'ADMIN',
    true, true, true, true, true, true, true, true,
    v_uid
  );

  PERFORM public.seed_default_categories(v_company_id);

  INSERT INTO public.audit_logs (
    company_id, action, actor_user_id, actor_user_name, actor_email, actor_role,
    entity, entity_id, result, details
  )
  VALUES (
    v_company_id,
    'OWNER_REGISTERED',
    v_uid,
    v_nome,
    v_email,
    'ADMIN',
    'company',
    v_company_id::TEXT,
    'SUCCESS',
    'Empresa criada e primeiro proprietário original registrado com segurança.'
  );

  RETURN v_company_id;
END;
$$;

REVOKE ALL ON FUNCTION public.create_company_with_admin(TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_company_with_admin(TEXT, TEXT, TEXT, TEXT, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.accept_company_invitation(p_token TEXT)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_user_email TEXT;
  v_user_name TEXT;
  v_token_hash TEXT;
  v_inv public.company_invitations%ROWTYPE;
  v_role TEXT;
  v_perms JSONB;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Autenticação obrigatória para aceitar convite.';
  END IF;

  IF p_token IS NULL OR btrim(p_token) = '' THEN
    RAISE EXCEPTION 'Token de convite obrigatório.';
  END IF;

  SELECT lower(btrim(u.email)), COALESCE(p.nome, split_part(u.email, '@', 1))
  INTO v_user_email, v_user_name
  FROM auth.users u
  LEFT JOIN public.profiles p ON p.id = u.id
  WHERE u.id = v_uid;

  IF v_user_email IS NULL OR v_user_email = '' THEN
    RAISE EXCEPTION 'E-mail do usuário autenticado não verificado.';
  END IF;

  v_token_hash := encode(extensions.digest(convert_to(btrim(p_token), 'UTF8'), 'sha256'), 'hex');

  SELECT *
  INTO v_inv
  FROM public.company_invitations
  WHERE token_hash = v_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Convite inválido ou não encontrado.';
  END IF;

  IF v_inv.status <> 'PENDING' THEN
    RAISE EXCEPTION 'Este convite não está mais pendente (status: %).', v_inv.status;
  END IF;

  IF v_inv.expires_at <= now() THEN
    UPDATE public.company_invitations
    SET status = 'EXPIRED'
    WHERE id = v_inv.id;
    RAISE EXCEPTION 'Este convite expirou.';
  END IF;

  IF lower(btrim(v_inv.email)) <> v_user_email THEN
    RAISE EXCEPTION 'O e-mail autenticado (%) não corresponde ao destinatário do convite.', v_user_email;
  END IF;

  -- Nunca permite aceitar convite como ADMIN
  v_role := CASE WHEN v_inv.papel = 'GERENTE' THEN 'GERENTE' ELSE 'OPERADOR_CAIXA' END;
  v_perms := COALESCE(v_inv.permissions, '{}'::jsonb);

  INSERT INTO public.profiles (id, nome, email, ativo)
  VALUES (v_uid, v_user_name, v_user_email, true)
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.company_users (auth_user_id, company_id, nome, email, papel, ativo)
  VALUES (v_uid, v_inv.company_id, v_user_name, v_user_email, v_role, true)
  ON CONFLICT (auth_user_id, company_id) DO NOTHING;

  INSERT INTO public.company_members (
    company_id, user_id, papel, is_original_owner, ativo, created_by_user_id
  )
  VALUES (v_inv.company_id, v_uid, v_role, false, true, v_inv.invited_by_user_id)
  ON CONFLICT (company_id, user_id) DO NOTHING;

  INSERT INTO public.user_permissions (
    company_id,
    user_id,
    papel,
    abrir_fechar_caixa,
    operar_pdv,
    cancelar_venda,
    gerenciar_produtos_estoque,
    gerenciar_financeiro,
    ver_relatorios,
    gerenciar_empresa_config,
    gerenciar_usuarios_permissoes,
    updated_by_user_id
  )
  VALUES (
    v_inv.company_id,
    v_uid,
    v_role,
    CASE WHEN v_role = 'GERENTE' THEN true ELSE COALESCE((v_perms->>'abrirFecharCaixa')::BOOLEAN, false) END,
    COALESCE((v_perms->>'operarPdv')::BOOLEAN, true),
    COALESCE((v_perms->>'cancelarVenda')::BOOLEAN, v_role = 'GERENTE'),
    COALESCE((v_perms->>'gerenciarProdutosEstoque')::BOOLEAN, v_role = 'GERENTE'),
    COALESCE((v_perms->>'gerenciarFinanceiro')::BOOLEAN, v_role = 'GERENTE'),
    COALESCE((v_perms->>'verRelatorios')::BOOLEAN, v_role = 'GERENTE'),
    false,
    false,
    v_inv.invited_by_user_id
  )
  ON CONFLICT (company_id, user_id) DO NOTHING;

  UPDATE public.company_invitations
  SET
    status = 'ACCEPTED',
    accepted_by_user_id = v_uid,
    accepted_at = now()
  WHERE id = v_inv.id;

  INSERT INTO public.audit_logs (
    company_id, action, actor_user_id, actor_user_name, actor_email, actor_role,
    target_user_id, target_user_name, entity, entity_id, result, details
  )
  VALUES (
    v_inv.company_id,
    'INVITATION_ACCEPTED',
    v_uid,
    v_user_name,
    v_user_email,
    v_role,
    v_uid,
    v_user_name,
    'company_invitation',
    v_inv.id::TEXT,
    'SUCCESS',
    format('Convite aceito por %s como %s.', v_user_email, v_role)
  );

  RETURN v_inv.company_id;
END;
$$;

REVOKE ALL ON FUNCTION public.accept_company_invitation(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.accept_company_invitation(TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.transfer_company_ownership(
  p_company_id UUID,
  p_target_user_id UUID
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_current_owner public.company_members%ROWTYPE;
  v_target public.company_members%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Autenticação obrigatória.';
  END IF;

  SELECT *
  INTO v_current_owner
  FROM public.company_members
  WHERE company_id = p_company_id
    AND user_id = v_uid
    AND is_original_owner = true
    AND ativo = true
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Apenas o proprietário original ativo pode transferir a propriedade da empresa.';
  END IF;

  IF p_target_user_id = v_uid THEN
    RAISE EXCEPTION 'Selecione outro usuário ativo da empresa para receber a propriedade.';
  END IF;

  SELECT *
  INTO v_target
  FROM public.company_members
  WHERE company_id = p_company_id
    AND user_id = p_target_user_id
    AND ativo = true
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Usuário destino não encontrado ou inativo nesta empresa.';
  END IF;

  -- Remove flag de proprietário original do atual (rebaixando para GERENTE com segurança)
  UPDATE public.company_members
  SET is_original_owner = false, papel = 'GERENTE'
  WHERE id = v_current_owner.id;

  UPDATE public.company_users
  SET papel = 'GERENTE'
  WHERE company_id = p_company_id AND auth_user_id = v_uid;

  UPDATE public.user_permissions
  SET
    papel = 'GERENTE',
    gerenciar_empresa_config = false,
    gerenciar_usuarios_permissoes = false,
    updated_by_user_id = v_uid
  WHERE company_id = p_company_id AND user_id = v_uid;

  -- Promove novo proprietário original
  UPDATE public.company_members
  SET is_original_owner = true, papel = 'ADMIN'
  WHERE id = v_target.id;

  UPDATE public.company_users
  SET papel = 'ADMIN'
  WHERE company_id = p_company_id AND auth_user_id = p_target_user_id;

  UPDATE public.user_permissions
  SET
    papel = 'ADMIN',
    abrir_fechar_caixa = true,
    operar_pdv = true,
    cancelar_venda = true,
    gerenciar_produtos_estoque = true,
    gerenciar_financeiro = true,
    ver_relatorios = true,
    gerenciar_empresa_config = true,
    gerenciar_usuarios_permissoes = true,
    updated_by_user_id = v_uid
  WHERE company_id = p_company_id AND user_id = p_target_user_id;

  INSERT INTO public.audit_logs (
    company_id, action, actor_user_id, actor_role, target_user_id,
    entity, entity_id, result, details
  )
  VALUES (
    p_company_id,
    'OWNERSHIP_TRANSFERRED',
    v_uid,
    'ADMIN',
    p_target_user_id,
    'company_member',
    v_target.id::TEXT,
    'SUCCESS',
    'Propriedade original da empresa transferida formalmente.'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.transfer_company_ownership(UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.transfer_company_ownership(UUID, UUID) TO authenticated;

-- Endurece register_sale_atomic exigindo permissão operar_pdv e search_path seguro
CREATE OR REPLACE FUNCTION public.register_sale_atomic(
  p_company_id UUID,
  p_items JSONB,
  p_desconto NUMERIC,
  p_forma_pagamento TEXT,
  p_valor_recebido NUMERIC DEFAULT NULL,
  p_observacao TEXT DEFAULT NULL,
  p_cash_session_id UUID DEFAULT NULL,
  p_pagamentos JSONB DEFAULT NULL,
  p_client_sale_id TEXT DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_existing_sale_id UUID;
  v_sale_id UUID;
  v_numero INTEGER;
  v_subtotal NUMERIC(12, 2) := 0;
  v_desconto NUMERIC(12, 2) := GREATEST(COALESCE(p_desconto, 0), 0);
  v_total NUMERIC(12, 2);
  v_troco NUMERIC(12, 2);
  v_cash_due NUMERIC(12, 2) := 0;
  v_payments_sum NUMERIC(12, 2) := 0;
  v_primary_payment TEXT := p_forma_pagamento;
  v_cash_control_enabled BOOLEAN := true;
  v_open_session_id UUID;
  v_item JSONB;
  v_pay JSONB;
  v_prod public.products%ROWTYPE;
  v_qty NUMERIC(12, 3);
  v_item_sub NUMERIC(12, 2);
  v_new_stock NUMERIC(12, 3);
BEGIN
  IF NOT public.user_has_permission(p_company_id, 'operar_pdv') THEN
    RAISE EXCEPTION 'Permissão insuficiente (operar_pdv) para registrar venda nesta empresa.';
  END IF;

  IF p_client_sale_id IS NOT NULL AND btrim(p_client_sale_id) <> '' THEN
    SELECT id
    INTO v_existing_sale_id
    FROM public.sales
    WHERE company_id = p_company_id
      AND client_sale_id = p_client_sale_id;

    IF FOUND THEN
      RETURN v_existing_sale_id;
    END IF;
  END IF;

  IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'A venda precisa conter ao menos um item.';
  END IF;

  SELECT COALESCE(cash_control_enabled, true)
  INTO v_cash_control_enabled
  FROM public.companies
  WHERE id = p_company_id;

  IF p_cash_session_id IS NOT NULL THEN
    SELECT id
    INTO v_open_session_id
    FROM public.cash_sessions
    WHERE id = p_cash_session_id
      AND company_id = p_company_id
      AND status = 'ABERTA';

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Sessão de caixa inválida ou já fechada.';
    END IF;
  ELSIF v_cash_control_enabled THEN
    SELECT id
    INTO v_open_session_id
    FROM public.cash_sessions
    WHERE company_id = p_company_id
      AND status = 'ABERTA'
    LIMIT 1;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Caixa fechado! Abra uma sessão de caixa antes de finalizar vendas.';
    END IF;
  END IF;

  SELECT COALESCE(MAX(numero), 1000) + 1
  INTO v_numero
  FROM public.sales
  WHERE company_id = p_company_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_qty := round((v_item->>'quantidade')::NUMERIC(12, 3), 3);
    IF v_qty <= 0 THEN
      RAISE EXCEPTION 'Quantidade de item inválida.';
    END IF;

    SELECT *
    INTO v_prod
    FROM public.products
    WHERE id = (v_item->>'product_id')::UUID
      AND company_id = p_company_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Produto não encontrado na empresa ativa.';
    END IF;

    IF v_prod.ativo IS NOT TRUE THEN
      RAISE EXCEPTION 'O produto "%" está inativo e não pode ser vendido.', v_prod.nome;
    END IF;

    IF v_prod.estoque_atual < v_qty THEN
      RAISE EXCEPTION 'Estoque insuficiente para "%".', v_prod.nome;
    END IF;

    v_subtotal := v_subtotal + round(v_prod.preco_venda * v_qty, 2);
  END LOOP;

  v_desconto := LEAST(v_desconto, v_subtotal);
  v_total := GREATEST(v_subtotal - v_desconto, 0);

  IF p_pagamentos IS NOT NULL AND jsonb_array_length(p_pagamentos) > 0 THEN
    SELECT
      COALESCE(SUM(round((elem->>'valor')::NUMERIC(12, 2), 2)), 0),
      COALESCE(SUM(CASE WHEN elem->>'formaPagamento' = 'Dinheiro' THEN round((elem->>'valor')::NUMERIC(12, 2), 2) ELSE 0 END), 0),
      (
        SELECT elem2->>'formaPagamento'
        FROM jsonb_array_elements(p_pagamentos) elem2
        ORDER BY (elem2->>'valor')::NUMERIC DESC
        LIMIT 1
      )
    INTO v_payments_sum, v_cash_due, v_primary_payment
    FROM jsonb_array_elements(p_pagamentos) elem;

    IF v_payments_sum <> v_total THEN
      RAISE EXCEPTION 'A soma dos pagamentos (%) deve ser igual ao total da venda (%).', v_payments_sum, v_total;
    END IF;
  ELSE
    v_cash_due := CASE WHEN p_forma_pagamento = 'Dinheiro' THEN v_total ELSE 0 END;
  END IF;

  IF v_cash_due > 0 AND p_valor_recebido IS NOT NULL THEN
    IF p_valor_recebido < v_cash_due THEN
      RAISE EXCEPTION 'Valor recebido em dinheiro menor que o total a pagar em dinheiro.';
    END IF;
    v_troco := round(p_valor_recebido - v_cash_due, 2);
  END IF;

  INSERT INTO public.sales (
    company_id, user_id, cash_session_id, numero, subtotal, desconto, total,
    forma_pagamento, valor_recebido, troco, observacao, client_sale_id, status
  )
  VALUES (
    p_company_id, auth.uid(), v_open_session_id, v_numero, v_subtotal, v_desconto, v_total,
    v_primary_payment,
    CASE WHEN v_cash_due > 0 THEN p_valor_recebido ELSE NULL END,
    v_troco,
    p_observacao,
    NULLIF(btrim(p_client_sale_id), ''),
    'CONCLUIDA'
  )
  RETURNING id INTO v_sale_id;

  IF p_pagamentos IS NOT NULL AND jsonb_array_length(p_pagamentos) > 0 THEN
    FOR v_pay IN SELECT * FROM jsonb_array_elements(p_pagamentos)
    LOOP
      INSERT INTO public.sale_payments (company_id, sale_id, forma_pagamento, valor)
      VALUES (
        p_company_id,
        v_sale_id,
        v_pay->>'formaPagamento',
        round((v_pay->>'valor')::NUMERIC(12, 2), 2)
      )
      ON CONFLICT (company_id, sale_id, forma_pagamento)
      DO UPDATE SET valor = public.sale_payments.valor + EXCLUDED.valor;
    END LOOP;
  ELSIF v_total > 0 THEN
    INSERT INTO public.sale_payments (company_id, sale_id, forma_pagamento, valor)
    VALUES (p_company_id, v_sale_id, v_primary_payment, v_total)
    ON CONFLICT (company_id, sale_id, forma_pagamento) DO NOTHING;
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_qty := round((v_item->>'quantidade')::NUMERIC(12, 3), 3);

    SELECT *
    INTO v_prod
    FROM public.products
    WHERE id = (v_item->>'product_id')::UUID
      AND company_id = p_company_id;

    v_item_sub := round(v_prod.preco_venda * v_qty, 2);
    v_new_stock := GREATEST(v_prod.estoque_atual - v_qty, 0);

    INSERT INTO public.sale_items (
      company_id, sale_id, product_id, product_name, codigo_referencia,
      unidade, quantidade, preco_unitario, preco_custo_unitario, subtotal
    )
    VALUES (
      p_company_id, v_sale_id, v_prod.id, v_prod.nome,
      COALESCE(NULLIF(v_prod.codigo_barras, ''), v_prod.codigo_avt),
      v_prod.unidade, v_qty, v_prod.preco_venda, v_prod.preco_custo, v_item_sub
    );

    UPDATE public.products
    SET estoque_atual = v_new_stock
    WHERE id = v_prod.id AND company_id = p_company_id;

    INSERT INTO public.stock_movements (
      company_id, product_id, user_id, product_name, codigo_referencia,
      tipo, quantidade, estoque_anterior, estoque_posterior, motivo
    )
    VALUES (
      p_company_id, v_prod.id, auth.uid(), v_prod.nome,
      COALESCE(NULLIF(v_prod.codigo_barras, ''), v_prod.codigo_avt),
      'SAIDA', v_qty, v_prod.estoque_atual, v_new_stock,
      'Venda PDV #' || v_numero
    );
  END LOOP;

  IF v_total > 0 THEN
    INSERT INTO public.financial_transactions (
      company_id, user_id, sale_id, tipo, categoria, descricao,
      valor, data_vencimento, data_pagamento, status, forma_pagamento
    )
    VALUES (
      p_company_id, auth.uid(), v_sale_id, 'RECEITA', 'Vendas PDV',
      'Venda PDV #' || v_numero || ' — ' || v_primary_payment,
      v_total, CURRENT_DATE, CURRENT_DATE, 'PAGO', v_primary_payment
    )
    ON CONFLICT (company_id, sale_id) WHERE sale_id IS NOT NULL DO NOTHING;
  END IF;

  RETURN v_sale_id;
END;
$$;

REVOKE ALL ON FUNCTION public.register_sale_atomic(UUID, JSONB, NUMERIC, TEXT, NUMERIC, TEXT, UUID, JSONB, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.register_sale_atomic(UUID, JSONB, NUMERIC, TEXT, NUMERIC, TEXT, UUID, JSONB, TEXT) TO authenticated;

-- ----------------------------------------------------------------------------
-- 4. VIEWS DE COMPATIBILIDADE (security_invoker = true -> respeita RLS)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE VIEW public.inventory
WITH (security_invoker = true) AS
SELECT
  p.id,
  p.company_id,
  p.id AS product_id,
  p.codigo_avt,
  p.codigo_barras,
  p.nome,
  p.unidade,
  p.estoque_atual AS quantidade_atual,
  p.estoque_minimo,
  p.ativo,
  p.updated_at
FROM public.products p;

CREATE OR REPLACE VIEW public.inventory_movements
WITH (security_invoker = true) AS
SELECT
  sm.id,
  sm.company_id,
  sm.product_id,
  sm.user_id,
  sm.product_name,
  sm.codigo_referencia,
  sm.tipo,
  sm.quantidade,
  sm.estoque_anterior,
  sm.estoque_posterior,
  sm.motivo,
  sm.created_at
FROM public.stock_movements sm;

CREATE OR REPLACE VIEW public.cash_registers
WITH (security_invoker = true) AS
SELECT
  cs.id,
  cs.company_id,
  cs.user_id,
  cs.codigo,
  cs.operador_abertura,
  cs.data_hora_abertura,
  cs.valor_inicial,
  cs.status,
  cs.operador_fechamento,
  cs.data_hora_fechamento,
  cs.valor_contado_dinheiro,
  cs.resumo_fechamento,
  cs.created_at,
  cs.updated_at
FROM public.cash_sessions cs;

CREATE OR REPLACE VIEW public.expenses
WITH (security_invoker = true) AS
SELECT
  ft.id,
  ft.company_id,
  ft.user_id,
  ft.categoria,
  ft.descricao,
  ft.valor,
  ft.data_vencimento,
  ft.data_pagamento,
  ft.status,
  ft.forma_pagamento,
  ft.observacao,
  ft.created_at
FROM public.financial_transactions ft
WHERE ft.tipo = 'DESPESA';

CREATE OR REPLACE VIEW public.accounts_payable
WITH (security_invoker = true) AS
SELECT
  ft.id,
  ft.company_id,
  ft.user_id,
  ft.categoria,
  ft.descricao,
  ft.valor,
  ft.data_vencimento,
  ft.status,
  ft.forma_pagamento,
  ft.observacao,
  ft.created_at
FROM public.financial_transactions ft
WHERE ft.tipo = 'DESPESA' AND ft.status = 'PENDENTE';

CREATE OR REPLACE VIEW public.accounts_receivable
WITH (security_invoker = true) AS
SELECT
  ft.id,
  ft.company_id,
  ft.user_id,
  ft.sale_id,
  ft.categoria,
  ft.descricao,
  ft.valor,
  ft.data_vencimento,
  ft.status,
  ft.forma_pagamento,
  ft.observacao,
  ft.created_at
FROM public.financial_transactions ft
WHERE ft.tipo = 'RECEITA' AND ft.status = 'PENDENTE';

-- ----------------------------------------------------------------------------
-- 5. ROW LEVEL SECURITY (RLS) GRANULAR POR PERMISSÃO E MULTI-EMPRESA
-- ----------------------------------------------------------------------------

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.company_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.company_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- PROFILES
DROP POLICY IF EXISTS "profiles_select_self_or_coworker" ON public.profiles;
CREATE POLICY "profiles_select_self_or_coworker" ON public.profiles
  FOR SELECT USING (
    id = auth.uid()
    OR EXISTS (
      SELECT 1
      FROM public.company_members cm_target
      WHERE cm_target.user_id = public.profiles.id
        AND public.user_has_company_access(cm_target.company_id)
    )
  );

DROP POLICY IF EXISTS "profiles_insert_self" ON public.profiles;
CREATE POLICY "profiles_insert_self" ON public.profiles
  FOR INSERT WITH CHECK (id = auth.uid());

DROP POLICY IF EXISTS "profiles_update_self" ON public.profiles;
CREATE POLICY "profiles_update_self" ON public.profiles
  FOR UPDATE USING (id = auth.uid())
  WITH CHECK (id = auth.uid());

-- COMPANIES (substitui políticas genéricas da 001 por validação granular)
DROP POLICY IF EXISTS "companies_update_admin" ON public.companies;
CREATE POLICY "companies_update_admin" ON public.companies
  FOR UPDATE USING (public.user_has_permission(id, 'gerenciar_empresa_config'))
  WITH CHECK (public.user_has_permission(id, 'gerenciar_empresa_config'));

DROP POLICY IF EXISTS "companies_delete_admin" ON public.companies;
CREATE POLICY "companies_delete_admin" ON public.companies
  FOR DELETE USING (public.user_is_company_owner(id));

-- COMPANY_USERS (compatibilidade estrita com 001)
DROP POLICY IF EXISTS "company_users_select_member" ON public.company_users;
CREATE POLICY "company_users_select_member" ON public.company_users
  FOR SELECT USING (
    auth_user_id = auth.uid()
    OR public.user_has_permission(company_id, 'gerenciar_usuarios_permissoes')
    OR public.user_has_company_role(company_id, ARRAY['ADMIN', 'GERENTE'])
  );

DROP POLICY IF EXISTS "company_users_manage_admin" ON public.company_users;
CREATE POLICY "company_users_manage_admin" ON public.company_users
  FOR ALL USING (public.user_is_company_owner(company_id))
  WITH CHECK (public.user_is_company_owner(company_id));

-- COMPANY_MEMBERS
DROP POLICY IF EXISTS "company_members_select_member" ON public.company_members;
CREATE POLICY "company_members_select_member" ON public.company_members
  FOR SELECT USING (
    user_id = auth.uid()
    OR public.user_has_permission(company_id, 'gerenciar_usuarios_permissoes')
    OR public.user_has_company_role(company_id, ARRAY['ADMIN', 'GERENTE'])
  );

DROP POLICY IF EXISTS "company_members_insert_owner" ON public.company_members;
CREATE POLICY "company_members_insert_owner" ON public.company_members
  FOR INSERT WITH CHECK (
    public.user_is_company_owner(company_id)
    AND is_original_owner = false
    AND papel <> 'ADMIN'
  );

DROP POLICY IF EXISTS "company_members_update_owner" ON public.company_members;
CREATE POLICY "company_members_update_owner" ON public.company_members
  FOR UPDATE USING (public.user_is_company_owner(company_id))
  WITH CHECK (
    public.user_is_company_owner(company_id)
    AND (user_id <> auth.uid() OR is_original_owner = true)
  );

DROP POLICY IF EXISTS "company_members_delete_owner" ON public.company_members;
CREATE POLICY "company_members_delete_owner" ON public.company_members
  FOR DELETE USING (
    public.user_is_company_owner(company_id)
    AND is_original_owner = false
    AND user_id <> auth.uid()
  );

-- USER_PERMISSIONS
DROP POLICY IF EXISTS "user_permissions_select_self_or_owner" ON public.user_permissions;
CREATE POLICY "user_permissions_select_self_or_owner" ON public.user_permissions
  FOR SELECT USING (
    user_id = auth.uid()
    OR public.user_has_permission(company_id, 'gerenciar_usuarios_permissoes')
  );

DROP POLICY IF EXISTS "user_permissions_insert_owner" ON public.user_permissions;
CREATE POLICY "user_permissions_insert_owner" ON public.user_permissions
  FOR INSERT WITH CHECK (
    public.user_is_company_owner(company_id)
    AND (
      papel = 'ADMIN'
      OR (gerenciar_empresa_config = false AND gerenciar_usuarios_permissoes = false)
    )
  );

DROP POLICY IF EXISTS "user_permissions_update_owner" ON public.user_permissions;
CREATE POLICY "user_permissions_update_owner" ON public.user_permissions
  FOR UPDATE USING (
    public.user_is_company_owner(company_id)
    AND user_id <> auth.uid()
  )
  WITH CHECK (
    public.user_is_company_owner(company_id)
    AND user_id <> auth.uid()
    AND (
      papel = 'ADMIN'
      OR (gerenciar_empresa_config = false AND gerenciar_usuarios_permissoes = false)
    )
  );

DROP POLICY IF EXISTS "user_permissions_delete_owner" ON public.user_permissions;
CREATE POLICY "user_permissions_delete_owner" ON public.user_permissions
  FOR DELETE USING (
    public.user_is_company_owner(company_id)
    AND user_id <> auth.uid()
  );

-- COMPANY_INVITATIONS (somente proprietário visualiza/cria/revoga; aceite via RPC SECURITY DEFINER)
DROP POLICY IF EXISTS "company_invitations_select_owner" ON public.company_invitations;
CREATE POLICY "company_invitations_select_owner" ON public.company_invitations
  FOR SELECT USING (public.user_is_company_owner(company_id));

DROP POLICY IF EXISTS "company_invitations_insert_owner" ON public.company_invitations;
CREATE POLICY "company_invitations_insert_owner" ON public.company_invitations
  FOR INSERT WITH CHECK (
    public.user_is_company_owner(company_id)
    AND papel IN ('GERENTE', 'OPERADOR_CAIXA')
    AND status = 'PENDING'
    AND invited_by_user_id = auth.uid()
  );

DROP POLICY IF EXISTS "company_invitations_update_owner" ON public.company_invitations;
CREATE POLICY "company_invitations_update_owner" ON public.company_invitations
  FOR UPDATE USING (public.user_is_company_owner(company_id))
  WITH CHECK (
    public.user_is_company_owner(company_id)
    AND papel IN ('GERENTE', 'OPERADOR_CAIXA')
  );

DROP POLICY IF EXISTS "company_invitations_delete_owner" ON public.company_invitations;
CREATE POLICY "company_invitations_delete_owner" ON public.company_invitations
  FOR DELETE USING (public.user_is_company_owner(company_id));

-- AUDIT_LOGS (append-only: apenas SELECT e INSERT permitidos via RLS + trigger bloqueia UPDATE/DELETE)
DROP POLICY IF EXISTS "audit_logs_select_authorized" ON public.audit_logs;
CREATE POLICY "audit_logs_select_authorized" ON public.audit_logs
  FOR SELECT USING (
    (company_id IS NOT NULL AND public.user_has_company_role(company_id, ARRAY['ADMIN', 'GERENTE']))
    OR (company_id IS NULL AND actor_user_id = auth.uid())
  );

DROP POLICY IF EXISTS "audit_logs_insert_authenticated" ON public.audit_logs;
CREATE POLICY "audit_logs_insert_authenticated" ON public.audit_logs
  FOR INSERT WITH CHECK (
    auth.uid() IS NOT NULL
    AND (actor_user_id IS NULL OR actor_user_id = auth.uid())
    AND (
      company_id IS NULL
      OR public.user_has_company_access(company_id)
    )
  );

-- CATEGORIES & PRODUCTS & STOCK_MOVEMENTS (permissão granular gerenciar_produtos_estoque)
DROP POLICY IF EXISTS "categories_write_manager" ON public.categories;
CREATE POLICY "categories_write_manager" ON public.categories
  FOR INSERT WITH CHECK (public.user_has_permission(company_id, 'gerenciar_produtos_estoque'));

DROP POLICY IF EXISTS "categories_update_manager" ON public.categories;
CREATE POLICY "categories_update_manager" ON public.categories
  FOR UPDATE USING (public.user_has_permission(company_id, 'gerenciar_produtos_estoque'))
  WITH CHECK (public.user_has_permission(company_id, 'gerenciar_produtos_estoque'));

DROP POLICY IF EXISTS "categories_delete_admin" ON public.categories;
CREATE POLICY "categories_delete_admin" ON public.categories
  FOR DELETE USING (public.user_has_permission(company_id, 'gerenciar_produtos_estoque'));

DROP POLICY IF EXISTS "products_insert_manager" ON public.products;
CREATE POLICY "products_insert_manager" ON public.products
  FOR INSERT WITH CHECK (public.user_has_permission(company_id, 'gerenciar_produtos_estoque'));

DROP POLICY IF EXISTS "products_update_manager" ON public.products;
CREATE POLICY "products_update_manager" ON public.products
  FOR UPDATE USING (public.user_has_permission(company_id, 'gerenciar_produtos_estoque'))
  WITH CHECK (public.user_has_permission(company_id, 'gerenciar_produtos_estoque'));

DROP POLICY IF EXISTS "products_delete_admin" ON public.products;
CREATE POLICY "products_delete_admin" ON public.products
  FOR DELETE USING (public.user_has_permission(company_id, 'gerenciar_produtos_estoque'));

DROP POLICY IF EXISTS "stock_movements_insert_member" ON public.stock_movements;
CREATE POLICY "stock_movements_insert_member" ON public.stock_movements
  FOR INSERT WITH CHECK (
    public.user_has_permission(company_id, 'gerenciar_produtos_estoque')
    OR public.user_has_permission(company_id, 'operar_pdv')
  );

-- SALES, SALE_ITEMS & SALE_PAYMENTS (operar_pdv e cancelar_venda)
DROP POLICY IF EXISTS "sales_insert_member" ON public.sales;
CREATE POLICY "sales_insert_member" ON public.sales
  FOR INSERT WITH CHECK (public.user_has_permission(company_id, 'operar_pdv'));

DROP POLICY IF EXISTS "sales_update_manager" ON public.sales;
CREATE POLICY "sales_update_manager" ON public.sales
  FOR UPDATE USING (public.user_has_permission(company_id, 'cancelar_venda'))
  WITH CHECK (public.user_has_permission(company_id, 'cancelar_venda'));

DROP POLICY IF EXISTS "sale_items_insert_member" ON public.sale_items;
CREATE POLICY "sale_items_insert_member" ON public.sale_items
  FOR INSERT WITH CHECK (public.user_has_permission(company_id, 'operar_pdv'));

DROP POLICY IF EXISTS "sale_payments_insert_member" ON public.sale_payments;
CREATE POLICY "sale_payments_insert_member" ON public.sale_payments
  FOR INSERT WITH CHECK (public.user_has_permission(company_id, 'operar_pdv'));

-- CASH_SESSIONS & CASH_MOVEMENTS (permissão real abrir_fechar_caixa)
DROP POLICY IF EXISTS "cash_sessions_insert_member" ON public.cash_sessions;
CREATE POLICY "cash_sessions_insert_member" ON public.cash_sessions
  FOR INSERT WITH CHECK (public.user_has_permission(company_id, 'abrir_fechar_caixa'));

DROP POLICY IF EXISTS "cash_sessions_update_open_member" ON public.cash_sessions;
CREATE POLICY "cash_sessions_update_open_member" ON public.cash_sessions
  FOR UPDATE USING (
    status = 'ABERTA'
    AND public.user_has_permission(company_id, 'abrir_fechar_caixa')
  )
  WITH CHECK (public.user_has_permission(company_id, 'abrir_fechar_caixa'));

DROP POLICY IF EXISTS "cash_movements_insert_member" ON public.cash_movements;
CREATE POLICY "cash_movements_insert_member" ON public.cash_movements
  FOR INSERT WITH CHECK (public.user_has_permission(company_id, 'abrir_fechar_caixa'));

-- FINANCIAL_TRANSACTIONS (gerenciar_financeiro / ver_relatorios / venda PDV)
DROP POLICY IF EXISTS "financial_select_manager" ON public.financial_transactions;
CREATE POLICY "financial_select_manager" ON public.financial_transactions
  FOR SELECT USING (
    public.user_has_permission(company_id, 'gerenciar_financeiro')
    OR public.user_has_permission(company_id, 'ver_relatorios')
  );

DROP POLICY IF EXISTS "financial_insert_member" ON public.financial_transactions;
CREATE POLICY "financial_insert_member" ON public.financial_transactions
  FOR INSERT WITH CHECK (
    public.user_has_permission(company_id, 'gerenciar_financeiro')
    OR (sale_id IS NOT NULL AND public.user_has_permission(company_id, 'operar_pdv'))
  );

DROP POLICY IF EXISTS "financial_update_manager" ON public.financial_transactions;
CREATE POLICY "financial_update_manager" ON public.financial_transactions
  FOR UPDATE USING (public.user_has_permission(company_id, 'gerenciar_financeiro'))
  WITH CHECK (public.user_has_permission(company_id, 'gerenciar_financeiro'));

DROP POLICY IF EXISTS "financial_delete_admin" ON public.financial_transactions;
CREATE POLICY "financial_delete_admin" ON public.financial_transactions
  FOR DELETE USING (public.user_has_permission(company_id, 'gerenciar_financeiro'));
