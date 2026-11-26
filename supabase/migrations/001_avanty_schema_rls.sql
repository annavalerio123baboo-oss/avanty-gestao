-- ============================================================================
-- AVANTY GESTÃO — Esquema PostgreSQL / Supabase Multi-Empresa com RLS
-- Versão: 001 (Preparação estrutural — não executada automaticamente)
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. TABELAS PRINCIPAIS
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.companies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  nome_fantasia TEXT NOT NULL,
  razao_social TEXT NOT NULL,
  cnpj TEXT NOT NULL,
  inscricao_estadual TEXT,
  telefone TEXT DEFAULT '',
  endereco TEXT DEFAULT '',
  cidade_uf TEXT DEFAULT '',
  responsavel TEXT DEFAULT '',
  avt_counter INTEGER NOT NULL DEFAULT 0 CHECK (avt_counter >= 0),
  ativa BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.company_users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  nome TEXT NOT NULL,
  email TEXT NOT NULL,
  papel TEXT NOT NULL CHECK (papel IN ('ADMIN', 'GERENTE', 'OPERADOR_CAIXA')),
  ativo BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_company_users_auth_company UNIQUE (auth_user_id, company_id)
);

CREATE TABLE IF NOT EXISTS public.categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  nome TEXT NOT NULL,
  ativa BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_categories_company_name UNIQUE (company_id, nome)
);

CREATE TABLE IF NOT EXISTS public.products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  category_id UUID REFERENCES public.categories(id) ON DELETE SET NULL,
  categoria_nome TEXT NOT NULL,
  nome TEXT NOT NULL,
  codigo_avt TEXT NOT NULL,
  codigo_barras TEXT NOT NULL DEFAULT '',
  tipo_identificacao TEXT NOT NULL CHECK (tipo_identificacao IN ('EAN', 'AVT', 'NOME')),
  unidade TEXT NOT NULL CHECK (unidade IN ('un', 'kg', 'L', 'pct', 'cx')),
  preco_custo NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (preco_custo >= 0),
  preco_venda NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (preco_venda >= 0),
  estoque_atual NUMERIC(12, 3) NOT NULL DEFAULT 0 CHECK (estoque_atual >= 0),
  estoque_minimo NUMERIC(12, 3) NOT NULL DEFAULT 0 CHECK (estoque_minimo >= 0),
  fornecedor TEXT NOT NULL DEFAULT 'Não informado',
  ativo BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_products_company_avt UNIQUE (company_id, codigo_avt)
);

-- Impede códigos EAN duplicados dentro da mesma empresa (ignorando itens sem EAN)
CREATE UNIQUE INDEX IF NOT EXISTS uq_products_company_ean
  ON public.products (company_id, lower(btrim(codigo_barras)))
  WHERE btrim(codigo_barras) <> '';

CREATE TABLE IF NOT EXISTS public.sales (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  numero INTEGER NOT NULL,
  subtotal NUMERIC(12, 2) NOT NULL CHECK (subtotal >= 0),
  desconto NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (desconto >= 0),
  total NUMERIC(12, 2) NOT NULL CHECK (total >= 0),
  forma_pagamento TEXT NOT NULL CHECK (
    forma_pagamento IN ('PIX', 'Dinheiro', 'Cartão de Débito', 'Cartão de Crédito')
  ),
  valor_recebido NUMERIC(12, 2),
  troco NUMERIC(12, 2),
  observacao TEXT,
  status TEXT NOT NULL DEFAULT 'CONCLUIDA' CHECK (status IN ('CONCLUIDA', 'CANCELADA')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_sales_company_numero UNIQUE (company_id, numero)
);

CREATE TABLE IF NOT EXISTS public.sale_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  sale_id UUID NOT NULL REFERENCES public.sales(id) ON DELETE CASCADE,
  product_id UUID REFERENCES public.products(id) ON DELETE SET NULL,
  product_name TEXT NOT NULL,
  codigo_referencia TEXT NOT NULL,
  unidade TEXT NOT NULL CHECK (unidade IN ('un', 'kg', 'L', 'pct', 'cx')),
  quantidade NUMERIC(12, 3) NOT NULL CHECK (quantidade > 0),
  preco_unitario NUMERIC(12, 2) NOT NULL CHECK (preco_unitario >= 0),
  preco_custo_unitario NUMERIC(12, 2) NOT NULL CHECK (preco_custo_unitario >= 0),
  subtotal NUMERIC(12, 2) NOT NULL CHECK (subtotal >= 0)
);

CREATE TABLE IF NOT EXISTS public.stock_movements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  product_id UUID REFERENCES public.products(id) ON DELETE SET NULL,
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  product_name TEXT NOT NULL,
  codigo_referencia TEXT NOT NULL,
  tipo TEXT NOT NULL CHECK (tipo IN ('ENTRADA', 'SAIDA', 'AJUSTE')),
  quantidade NUMERIC(12, 3) NOT NULL CHECK (quantidade >= 0),
  estoque_anterior NUMERIC(12, 3) NOT NULL CHECK (estoque_anterior >= 0),
  estoque_posterior NUMERIC(12, 3) NOT NULL CHECK (estoque_posterior >= 0),
  motivo TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.financial_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  sale_id UUID REFERENCES public.sales(id) ON DELETE SET NULL,
  tipo TEXT NOT NULL CHECK (tipo IN ('RECEITA', 'DESPESA')),
  categoria TEXT NOT NULL,
  descricao TEXT NOT NULL,
  valor NUMERIC(12, 2) NOT NULL CHECK (valor > 0),
  data_vencimento DATE NOT NULL,
  data_pagamento DATE,
  status TEXT NOT NULL CHECK (status IN ('PAGO', 'PENDENTE')),
  forma_pagamento TEXT CHECK (
    forma_pagamento IS NULL OR
    forma_pagamento IN ('PIX', 'Dinheiro', 'Cartão de Débito', 'Cartão de Crédito')
  ),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ----------------------------------------------------------------------------
-- 2. ÍNDICES DE DESEMPENHO MULTI-EMPRESA
-- ----------------------------------------------------------------------------

CREATE INDEX IF NOT EXISTS idx_company_users_auth ON public.company_users (auth_user_id, ativo);
CREATE INDEX IF NOT EXISTS idx_company_users_company ON public.company_users (company_id, ativo);
CREATE INDEX IF NOT EXISTS idx_categories_company ON public.categories (company_id, ativa);
CREATE INDEX IF NOT EXISTS idx_products_company_nome ON public.products (company_id, nome);
CREATE INDEX IF NOT EXISTS idx_products_company_avt ON public.products (company_id, codigo_avt);
CREATE INDEX IF NOT EXISTS idx_sales_company_date ON public.sales (company_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sale_items_sale ON public.sale_items (sale_id);
CREATE INDEX IF NOT EXISTS idx_sale_items_company ON public.sale_items (company_id);
CREATE INDEX IF NOT EXISTS idx_stock_movements_company_date ON public.stock_movements (company_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_financial_company_due ON public.financial_transactions (company_id, data_vencimento DESC);

-- ----------------------------------------------------------------------------
-- 3. FUNÇÕES DE SEGURANÇA, CONTADOR AVT E TRANSAÇÕES ATÔMICAS
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_companies_updated_at ON public.companies;
CREATE TRIGGER trg_companies_updated_at
  BEFORE UPDATE ON public.companies
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_company_users_updated_at ON public.company_users;
CREATE TRIGGER trg_company_users_updated_at
  BEFORE UPDATE ON public.company_users
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_products_updated_at ON public.products;
CREATE TRIGGER trg_products_updated_at
  BEFORE UPDATE ON public.products
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Verifica se o usuário autenticado pertence à empresa informada
CREATE OR REPLACE FUNCTION public.user_has_company_access(p_company_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.company_users cu
    WHERE cu.company_id = p_company_id
      AND cu.auth_user_id = auth.uid()
      AND cu.ativo = true
  );
$$;

-- Verifica se o usuário autenticado possui um dos papéis permitidos na empresa
CREATE OR REPLACE FUNCTION public.user_has_company_role(p_company_id UUID, p_roles TEXT[])
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.company_users cu
    WHERE cu.company_id = p_company_id
      AND cu.auth_user_id = auth.uid()
      AND cu.ativo = true
      AND cu.papel = ANY(p_roles)
  );
$$;

-- Gera de forma atômica o próximo código exclusivo AVT dentro da empresa
CREATE OR REPLACE FUNCTION public.next_avt_code(p_company_id UUID)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_next INTEGER;
BEGIN
  IF NOT public.user_has_company_access(p_company_id) THEN
    RAISE EXCEPTION 'Acesso negado à empresa informada.';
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

-- Cria categorias padrão para uma empresa recém-cadastrada
CREATE OR REPLACE FUNCTION public.seed_default_categories(p_company_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.user_has_company_role(p_company_id, ARRAY['ADMIN', 'GERENTE']) THEN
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

-- Cria uma nova empresa, vincula o criador como ADMIN e cria as categorias padrão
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
SET search_path = public
AS $$
DECLARE
  v_company_id UUID;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Usuário não autenticado.';
  END IF;

  INSERT INTO public.companies (nome_fantasia, razao_social, cnpj)
  VALUES (p_nome_fantasia, p_razao_social, p_cnpj)
  RETURNING id INTO v_company_id;

  INSERT INTO public.company_users (auth_user_id, company_id, nome, email, papel, ativo)
  VALUES (auth.uid(), v_company_id, p_admin_nome, p_admin_email, 'ADMIN', true);

  PERFORM public.seed_default_categories(v_company_id);

  RETURN v_company_id;
END;
$$;

-- Registra venda completa de forma atômica (venda + itens + baixa de estoque + movimento + receita)
CREATE OR REPLACE FUNCTION public.register_sale_atomic(
  p_company_id UUID,
  p_items JSONB,
  p_desconto NUMERIC,
  p_forma_pagamento TEXT,
  p_valor_recebido NUMERIC DEFAULT NULL,
  p_observacao TEXT DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sale_id UUID;
  v_numero INTEGER;
  v_subtotal NUMERIC(12, 2) := 0;
  v_desconto NUMERIC(12, 2) := GREATEST(COALESCE(p_desconto, 0), 0);
  v_total NUMERIC(12, 2);
  v_troco NUMERIC(12, 2);
  v_item JSONB;
  v_prod public.products%ROWTYPE;
  v_qty NUMERIC(12, 3);
  v_item_sub NUMERIC(12, 2);
  v_new_stock NUMERIC(12, 3);
BEGIN
  IF NOT public.user_has_company_access(p_company_id) THEN
    RAISE EXCEPTION 'Acesso negado à empresa informada.';
  END IF;

  IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'A venda precisa conter ao menos um item.';
  END IF;

  SELECT COALESCE(MAX(numero), 1000) + 1
  INTO v_numero
  FROM public.sales
  WHERE company_id = p_company_id;

  -- Calcula subtotal e valida estoque com lock por linha
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_qty := (v_item->>'quantidade')::NUMERIC(12, 3);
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

    IF v_prod.estoque_atual < v_qty THEN
      RAISE EXCEPTION 'Estoque insuficiente para "%".', v_prod.nome;
    END IF;

    v_subtotal := v_subtotal + round(v_prod.preco_venda * v_qty, 2);
  END LOOP;

  v_desconto := LEAST(v_desconto, v_subtotal);
  v_total := GREATEST(v_subtotal - v_desconto, 0);

  IF p_forma_pagamento = 'Dinheiro' AND p_valor_recebido IS NOT NULL THEN
    IF p_valor_recebido < v_total THEN
      RAISE EXCEPTION 'Valor recebido menor que o total da venda.';
    END IF;
    v_troco := round(p_valor_recebido - v_total, 2);
  END IF;

  INSERT INTO public.sales (
    company_id, user_id, numero, subtotal, desconto, total,
    forma_pagamento, valor_recebido, troco, observacao, status
  )
  VALUES (
    p_company_id, auth.uid(), v_numero, v_subtotal, v_desconto, v_total,
    p_forma_pagamento, p_valor_recebido, v_troco, p_observacao, 'CONCLUIDA'
  )
  RETURNING id INTO v_sale_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_qty := (v_item->>'quantidade')::NUMERIC(12, 3);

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

  INSERT INTO public.financial_transactions (
    company_id, user_id, sale_id, tipo, categoria, descricao,
    valor, data_vencimento, data_pagamento, status, forma_pagamento
  )
  VALUES (
    p_company_id, auth.uid(), v_sale_id, 'RECEITA', 'Vendas PDV',
    'Venda PDV #' || v_numero || ' — ' || p_forma_pagamento,
    v_total, CURRENT_DATE, CURRENT_DATE, 'PAGO', p_forma_pagamento
  );

  RETURN v_sale_id;
END;
$$;

-- ----------------------------------------------------------------------------
-- 4. ROW LEVEL SECURITY (RLS) — ISOLAMENTO ESTRITO POR EMPRESA
-- ----------------------------------------------------------------------------

ALTER TABLE public.companies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.company_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sales ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sale_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.financial_transactions ENABLE ROW LEVEL SECURITY;

-- COMPANIES
CREATE POLICY "companies_select_member" ON public.companies
  FOR SELECT USING (public.user_has_company_access(id));

CREATE POLICY "companies_insert_authenticated" ON public.companies
  FOR INSERT WITH CHECK (auth.uid() IS NOT NULL);

CREATE POLICY "companies_update_admin" ON public.companies
  FOR UPDATE USING (public.user_has_company_role(id, ARRAY['ADMIN', 'GERENTE']))
  WITH CHECK (public.user_has_company_role(id, ARRAY['ADMIN', 'GERENTE']));

CREATE POLICY "companies_delete_admin" ON public.companies
  FOR DELETE USING (public.user_has_company_role(id, ARRAY['ADMIN']));

-- COMPANY_USERS
CREATE POLICY "company_users_select_member" ON public.company_users
  FOR SELECT USING (
    auth_user_id = auth.uid() OR public.user_has_company_role(company_id, ARRAY['ADMIN', 'GERENTE'])
  );

CREATE POLICY "company_users_manage_admin" ON public.company_users
  FOR ALL USING (public.user_has_company_role(company_id, ARRAY['ADMIN']))
  WITH CHECK (public.user_has_company_role(company_id, ARRAY['ADMIN']));

-- CATEGORIES
CREATE POLICY "categories_select_member" ON public.categories
  FOR SELECT USING (public.user_has_company_access(company_id));

CREATE POLICY "categories_write_manager" ON public.categories
  FOR INSERT WITH CHECK (public.user_has_company_role(company_id, ARRAY['ADMIN', 'GERENTE']));

CREATE POLICY "categories_update_manager" ON public.categories
  FOR UPDATE USING (public.user_has_company_role(company_id, ARRAY['ADMIN', 'GERENTE']))
  WITH CHECK (public.user_has_company_role(company_id, ARRAY['ADMIN', 'GERENTE']));

CREATE POLICY "categories_delete_admin" ON public.categories
  FOR DELETE USING (public.user_has_company_role(company_id, ARRAY['ADMIN', 'GERENTE']));

-- PRODUCTS
CREATE POLICY "products_select_member" ON public.products
  FOR SELECT USING (public.user_has_company_access(company_id));

CREATE POLICY "products_insert_manager" ON public.products
  FOR INSERT WITH CHECK (public.user_has_company_role(company_id, ARRAY['ADMIN', 'GERENTE']));

CREATE POLICY "products_update_manager" ON public.products
  FOR UPDATE USING (public.user_has_company_role(company_id, ARRAY['ADMIN', 'GERENTE']))
  WITH CHECK (public.user_has_company_role(company_id, ARRAY['ADMIN', 'GERENTE']));

CREATE POLICY "products_delete_admin" ON public.products
  FOR DELETE USING (public.user_has_company_role(company_id, ARRAY['ADMIN', 'GERENTE']));

-- SALES
CREATE POLICY "sales_select_member" ON public.sales
  FOR SELECT USING (public.user_has_company_access(company_id));

CREATE POLICY "sales_insert_member" ON public.sales
  FOR INSERT WITH CHECK (public.user_has_company_access(company_id));

CREATE POLICY "sales_update_manager" ON public.sales
  FOR UPDATE USING (public.user_has_company_role(company_id, ARRAY['ADMIN', 'GERENTE']))
  WITH CHECK (public.user_has_company_role(company_id, ARRAY['ADMIN', 'GERENTE']));

-- SALE_ITEMS
CREATE POLICY "sale_items_select_member" ON public.sale_items
  FOR SELECT USING (public.user_has_company_access(company_id));

CREATE POLICY "sale_items_insert_member" ON public.sale_items
  FOR INSERT WITH CHECK (public.user_has_company_access(company_id));

-- STOCK_MOVEMENTS
CREATE POLICY "stock_movements_select_member" ON public.stock_movements
  FOR SELECT USING (public.user_has_company_access(company_id));

CREATE POLICY "stock_movements_insert_member" ON public.stock_movements
  FOR INSERT WITH CHECK (public.user_has_company_access(company_id));

-- FINANCIAL_TRANSACTIONS
CREATE POLICY "financial_select_manager" ON public.financial_transactions
  FOR SELECT USING (public.user_has_company_role(company_id, ARRAY['ADMIN', 'GERENTE']));

CREATE POLICY "financial_insert_member" ON public.financial_transactions
  FOR INSERT WITH CHECK (public.user_has_company_access(company_id));

CREATE POLICY "financial_update_manager" ON public.financial_transactions
  FOR UPDATE USING (public.user_has_company_role(company_id, ARRAY['ADMIN', 'GERENTE']))
  WITH CHECK (public.user_has_company_role(company_id, ARRAY['ADMIN', 'GERENTE']));

CREATE POLICY "financial_delete_admin" ON public.financial_transactions
  FOR DELETE USING (public.user_has_company_role(company_id, ARRAY['ADMIN', 'GERENTE']));

-- ----------------------------------------------------------------------------
-- 5. REALTIME (Sincronização entre dispositivos)
-- ----------------------------------------------------------------------------
-- Execute no SQL Editor do Supabase caso deseje habilitar streaming em tempo real:
-- ALTER PUBLICATION supabase_realtime ADD TABLE public.products, public.sales, public.stock_movements, public.financial_transactions;
