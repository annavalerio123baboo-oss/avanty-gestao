-- ============================================================================
-- AVANTY GESTÃO — Migration 002: Compatibilidade de Caixa, Unidades, Formas de
-- Pagamento, Pagamentos Mistos, Branding e Idempotência Multi-Empresa
--
-- ATENÇÃO: Esta migration NÃO altera a 001_avanty_schema_rls.sql e NÃO deve
-- ser executada automaticamente enquanto o modo local offline estiver ativo.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. AJUSTES NA TABELA COMPANIES (Branding, Controle de Caixa e ID Legado)
-- ----------------------------------------------------------------------------

ALTER TABLE public.companies
  ADD COLUMN IF NOT EXISTS branding JSONB,
  ADD COLUMN IF NOT EXISTS cash_control_enabled BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS legacy_local_id TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS uq_companies_legacy_local_id
  ON public.companies (legacy_local_id)
  WHERE legacy_local_id IS NOT NULL;

-- ----------------------------------------------------------------------------
-- 2. COMPATIBILIDADE DE UNIDADES ('g', 'ml') E FORMA DE PAGAMENTO ('Outros')
-- ----------------------------------------------------------------------------

-- Remove CHECK anterior de products.unidade (independente do nome gerado) e aplica conjunto completo
DO $$
DECLARE
  v_constraint_name TEXT;
BEGIN
  FOR v_constraint_name IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = ANY(c.conkey)
    WHERE n.nspname = 'public'
      AND t.relname = 'products'
      AND c.contype = 'c'
      AND a.attname = 'unidade'
  LOOP
    EXECUTE format('ALTER TABLE public.products DROP CONSTRAINT IF EXISTS %I', v_constraint_name);
  END LOOP;
END $$;

ALTER TABLE public.products
  ADD CONSTRAINT products_unidade_check
  CHECK (unidade IN ('un', 'kg', 'g', 'L', 'ml', 'pct', 'cx'));

-- Remove CHECK anterior de sale_items.unidade e aplica conjunto completo
DO $$
DECLARE
  v_constraint_name TEXT;
BEGIN
  FOR v_constraint_name IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = ANY(c.conkey)
    WHERE n.nspname = 'public'
      AND t.relname = 'sale_items'
      AND c.contype = 'c'
      AND a.attname = 'unidade'
  LOOP
    EXECUTE format('ALTER TABLE public.sale_items DROP CONSTRAINT IF EXISTS %I', v_constraint_name);
  END LOOP;
END $$;

ALTER TABLE public.sale_items
  ADD CONSTRAINT sale_items_unidade_check
  CHECK (unidade IN ('un', 'kg', 'g', 'L', 'ml', 'pct', 'cx'));

-- Remove CHECK anterior de sales.forma_pagamento e inclui 'Outros'
DO $$
DECLARE
  v_constraint_name TEXT;
BEGIN
  FOR v_constraint_name IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = ANY(c.conkey)
    WHERE n.nspname = 'public'
      AND t.relname = 'sales'
      AND c.contype = 'c'
      AND a.attname = 'forma_pagamento'
  LOOP
    EXECUTE format('ALTER TABLE public.sales DROP CONSTRAINT IF EXISTS %I', v_constraint_name);
  END LOOP;
END $$;

ALTER TABLE public.sales
  ADD CONSTRAINT sales_forma_pagamento_check
  CHECK (forma_pagamento IN ('PIX', 'Dinheiro', 'Cartão de Débito', 'Cartão de Crédito', 'Outros'));

-- Remove CHECK anterior de financial_transactions.forma_pagamento e inclui 'Outros'
DO $$
DECLARE
  v_constraint_name TEXT;
BEGIN
  FOR v_constraint_name IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = ANY(c.conkey)
    WHERE n.nspname = 'public'
      AND t.relname = 'financial_transactions'
      AND c.contype = 'c'
      AND a.attname = 'forma_pagamento'
  LOOP
    EXECUTE format('ALTER TABLE public.financial_transactions DROP CONSTRAINT IF EXISTS %I', v_constraint_name);
  END LOOP;
END $$;

ALTER TABLE public.financial_transactions
  ADD CONSTRAINT financial_transactions_forma_pagamento_check
  CHECK (
    forma_pagamento IS NULL OR
    forma_pagamento IN ('PIX', 'Dinheiro', 'Cartão de Débito', 'Cartão de Crédito', 'Outros')
  );

-- ----------------------------------------------------------------------------
-- 3. TABELAS DE CONTROLE DE CAIXA E PAGAMENTOS MISTOS
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.cash_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  codigo TEXT NOT NULL,
  operador_abertura TEXT NOT NULL CHECK (btrim(operador_abertura) <> ''),
  data_hora_abertura TIMESTAMPTZ NOT NULL DEFAULT now(),
  valor_inicial NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (valor_inicial >= 0),
  observacao_abertura TEXT,
  status TEXT NOT NULL DEFAULT 'ABERTA' CHECK (status IN ('ABERTA', 'FECHADA')),
  operador_fechamento TEXT,
  data_hora_fechamento TIMESTAMPTZ,
  valor_contado_dinheiro NUMERIC(12, 2) CHECK (valor_contado_dinheiro IS NULL OR valor_contado_dinheiro >= 0),
  observacao_fechamento TEXT,
  resumo_fechamento JSONB,
  client_session_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_cash_sessions_company_codigo UNIQUE (company_id, codigo),
  CONSTRAINT chk_cash_sessions_closing_fields CHECK (
    status = 'ABERTA' OR (
      operador_fechamento IS NOT NULL AND
      btrim(operador_fechamento) <> '' AND
      data_hora_fechamento IS NOT NULL AND
      valor_contado_dinheiro IS NOT NULL
    )
  )
);

-- Impede duas sessões de caixa abertas simultaneamente na mesma empresa
CREATE UNIQUE INDEX IF NOT EXISTS uq_cash_sessions_open_company
  ON public.cash_sessions (company_id)
  WHERE status = 'ABERTA';

CREATE UNIQUE INDEX IF NOT EXISTS uq_cash_sessions_client_id
  ON public.cash_sessions (company_id, client_session_id)
  WHERE client_session_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_cash_sessions_company_date
  ON public.cash_sessions (company_id, data_hora_abertura DESC);

DROP TRIGGER IF EXISTS trg_cash_sessions_updated_at ON public.cash_sessions;
CREATE TRIGGER trg_cash_sessions_updated_at
  BEFORE UPDATE ON public.cash_sessions
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.cash_movements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  session_id UUID NOT NULL REFERENCES public.cash_sessions(id) ON DELETE CASCADE,
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  tipo TEXT NOT NULL CHECK (tipo IN ('SANGRIA', 'SUPRIMENTO')),
  valor NUMERIC(12, 2) NOT NULL CHECK (valor > 0),
  justificativa TEXT NOT NULL CHECK (btrim(justificativa) <> ''),
  responsavel TEXT NOT NULL CHECK (btrim(responsavel) <> ''),
  client_movement_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_cash_movements_client_id
  ON public.cash_movements (company_id, client_movement_id)
  WHERE client_movement_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_cash_movements_session
  ON public.cash_movements (company_id, session_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.sale_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  sale_id UUID NOT NULL REFERENCES public.sales(id) ON DELETE CASCADE,
  forma_pagamento TEXT NOT NULL CHECK (
    forma_pagamento IN ('PIX', 'Dinheiro', 'Cartão de Débito', 'Cartão de Crédito', 'Outros')
  ),
  valor NUMERIC(12, 2) NOT NULL CHECK (valor > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Evita duplicação da mesma forma de pagamento consolidada dentro da mesma venda
CREATE UNIQUE INDEX IF NOT EXISTS uq_sale_payments_sale_method
  ON public.sale_payments (company_id, sale_id, forma_pagamento);

CREATE INDEX IF NOT EXISTS idx_sale_payments_sale
  ON public.sale_payments (sale_id);

-- ----------------------------------------------------------------------------
-- 4. AJUSTES EM SALES E FINANCIAL_TRANSACTIONS + ÍNDICES DE IDEMPOTÊNCIA
-- ----------------------------------------------------------------------------

ALTER TABLE public.sales
  ADD COLUMN IF NOT EXISTS cash_session_id UUID REFERENCES public.cash_sessions(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS client_sale_id TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS uq_sales_client_id
  ON public.sales (company_id, client_sale_id)
  WHERE client_sale_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_sales_cash_session
  ON public.sales (company_id, cash_session_id)
  WHERE cash_session_id IS NOT NULL;

ALTER TABLE public.financial_transactions
  ADD COLUMN IF NOT EXISTS observacao TEXT,
  ADD COLUMN IF NOT EXISTS client_transaction_id TEXT;

-- Garante que uma venda gere no máximo 1 lançamento financeiro na empresa (previne duplicidade na sync)
CREATE UNIQUE INDEX IF NOT EXISTS uq_financial_transactions_company_sale
  ON public.financial_transactions (company_id, sale_id)
  WHERE sale_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_financial_transactions_client_id
  ON public.financial_transactions (company_id, client_transaction_id)
  WHERE client_transaction_id IS NOT NULL;

-- ----------------------------------------------------------------------------
-- 5. PROTEÇÃO DE INTEGRIDADE E IMUTABILIDADE DE CAIXAS FECHADOS
-- ----------------------------------------------------------------------------

-- Impede alteração ou exclusão de sessões já fechadas
CREATE OR REPLACE FUNCTION public.prevent_closed_cash_session_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.status = 'FECHADA' THEN
    RAISE EXCEPTION 'A sessão de caixa % já está fechada e é imutável.', OLD.codigo;
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_closed_cash_session_mutation ON public.cash_sessions;
CREATE TRIGGER trg_prevent_closed_cash_session_mutation
  BEFORE UPDATE OR DELETE ON public.cash_sessions
  FOR EACH ROW EXECUTE FUNCTION public.prevent_closed_cash_session_mutation();

-- Impede sangrias/suprimentos em sessão de caixa fechada ou de outra empresa
CREATE OR REPLACE FUNCTION public.validate_cash_movement_session()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_session public.cash_sessions%ROWTYPE;
  v_target_session_id UUID;
  v_target_company_id UUID;
BEGIN
  v_target_session_id := COALESCE(NEW.session_id, OLD.session_id);
  v_target_company_id := COALESCE(NEW.company_id, OLD.company_id);

  SELECT *
  INTO v_session
  FROM public.cash_sessions
  WHERE id = v_target_session_id
    AND company_id = v_target_company_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Sessão de caixa não encontrada para a empresa informada.';
  END IF;

  IF v_session.status <> 'ABERTA' THEN
    RAISE EXCEPTION 'A sessão de caixa % já está fechada e não aceita alterações em movimentações.', v_session.codigo;
  END IF;

  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_cash_movement_session ON public.cash_movements;
CREATE TRIGGER trg_validate_cash_movement_session
  BEFORE INSERT OR UPDATE OR DELETE ON public.cash_movements
  FOR EACH ROW EXECUTE FUNCTION public.validate_cash_movement_session();

-- Impede alterar ou cancelar vendas vinculadas a caixa fechado
CREATE OR REPLACE FUNCTION public.prevent_closed_session_sale_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_session_status TEXT;
BEGIN
  IF OLD.cash_session_id IS NOT NULL THEN
    SELECT status
    INTO v_session_status
    FROM public.cash_sessions
    WHERE id = OLD.cash_session_id
      AND company_id = OLD.company_id;

    IF v_session_status = 'FECHADA' THEN
      RAISE EXCEPTION 'Esta venda pertence a um caixa já fechado e não pode ser alterada ou estornada.';
    END IF;
  END IF;

  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_closed_session_sale_mutation ON public.sales;
CREATE TRIGGER trg_prevent_closed_session_sale_mutation
  BEFORE UPDATE OR DELETE ON public.sales
  FOR EACH ROW EXECUTE FUNCTION public.prevent_closed_session_sale_mutation();

-- Impede editar ou excluir lançamento financeiro de venda vinculada a caixa fechado
CREATE OR REPLACE FUNCTION public.prevent_closed_session_financial_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_session_status TEXT;
BEGIN
  IF OLD.sale_id IS NOT NULL THEN
    SELECT cs.status
    INTO v_session_status
    FROM public.sales s
    JOIN public.cash_sessions cs
      ON cs.id = s.cash_session_id
     AND cs.company_id = s.company_id
    WHERE s.id = OLD.sale_id
      AND s.company_id = OLD.company_id;

    IF v_session_status = 'FECHADA' THEN
      RAISE EXCEPTION 'Lançamento financeiro vinculado a venda de caixa fechado não pode ser alterado ou excluído.';
    END IF;
  END IF;

  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_closed_session_financial_mutation ON public.financial_transactions;
CREATE TRIGGER trg_prevent_closed_session_financial_mutation
  BEFORE UPDATE OR DELETE ON public.financial_transactions
  FOR EACH ROW EXECUTE FUNCTION public.prevent_closed_session_financial_mutation();

-- ----------------------------------------------------------------------------
-- 6. ATUALIZAÇÃO DA RPC ATÔMICA DE VENDA (Caixa, Pagamento Misto, Inativos, Idempotência)
-- ----------------------------------------------------------------------------

DROP FUNCTION IF EXISTS public.register_sale_atomic(UUID, JSONB, NUMERIC, TEXT, NUMERIC, TEXT);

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
SET search_path = public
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
  IF NOT public.user_has_company_access(p_company_id) THEN
    RAISE EXCEPTION 'Acesso negado à empresa informada.';
  END IF;

  -- Idempotência: evita duplicar venda em retry de sincronização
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

  -- Calcula subtotal e valida produto ativo + estoque com lock por linha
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

  -- Valida pagamentos mistos ou individuais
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

-- ----------------------------------------------------------------------------
-- 7. ROW LEVEL SECURITY (RLS) PARA NOVAS TABELAS
-- ----------------------------------------------------------------------------

ALTER TABLE public.cash_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cash_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sale_payments ENABLE ROW LEVEL SECURITY;

-- CASH_SESSIONS
DROP POLICY IF EXISTS "cash_sessions_select_member" ON public.cash_sessions;
CREATE POLICY "cash_sessions_select_member" ON public.cash_sessions
  FOR SELECT USING (public.user_has_company_access(company_id));

DROP POLICY IF EXISTS "cash_sessions_insert_member" ON public.cash_sessions;
CREATE POLICY "cash_sessions_insert_member" ON public.cash_sessions
  FOR INSERT WITH CHECK (public.user_has_company_access(company_id));

DROP POLICY IF EXISTS "cash_sessions_update_open_member" ON public.cash_sessions;
CREATE POLICY "cash_sessions_update_open_member" ON public.cash_sessions
  FOR UPDATE USING (
    status = 'ABERTA' AND public.user_has_company_access(company_id)
  )
  WITH CHECK (public.user_has_company_access(company_id));

-- CASH_MOVEMENTS
DROP POLICY IF EXISTS "cash_movements_select_member" ON public.cash_movements;
CREATE POLICY "cash_movements_select_member" ON public.cash_movements
  FOR SELECT USING (public.user_has_company_access(company_id));

DROP POLICY IF EXISTS "cash_movements_insert_member" ON public.cash_movements;
CREATE POLICY "cash_movements_insert_member" ON public.cash_movements
  FOR INSERT WITH CHECK (public.user_has_company_access(company_id));

-- SALE_PAYMENTS
DROP POLICY IF EXISTS "sale_payments_select_member" ON public.sale_payments;
CREATE POLICY "sale_payments_select_member" ON public.sale_payments
  FOR SELECT USING (public.user_has_company_access(company_id));

DROP POLICY IF EXISTS "sale_payments_insert_member" ON public.sale_payments;
CREATE POLICY "sale_payments_insert_member" ON public.sale_payments
  FOR INSERT WITH CHECK (public.user_has_company_access(company_id));
