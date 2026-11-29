import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowDownUp,
  Camera,
  CheckCircle2,
  Edit3,
  Hash,
  Lock,
  Plus,
  RotateCcw,
  ScanBarcode,
  Search,
  Tag,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import { BarcodeScannerModal } from '../components/BarcodeScannerModal';
import { useGestao } from '../context/GestaoContext';
import {
  Product,
  ProductCategory,
  ProductIdentificationType,
  ProductUnit,
  StockMovementType,
} from '../types/domain';
import {
  formatCurrency,
  formatDateTime,
  formatQuantity,
  generateEAN13,
  parseDecimalInput,
  roundMoney,
  roundQuantity,
} from '../utils/formatters';

const CATEGORIES: ProductCategory[] = [
  'Mercearia',
  'Bebidas',
  'Hortifruti',
  'Laticínios',
  'Açougue & Frios',
  'Padaria',
  'Limpeza',
  'Higiene',
];

const UNITS: { value: ProductUnit; label: string }[] = [
  { value: 'un', label: 'Unidade (un)' },
  { value: 'kg', label: 'Quilograma (kg)' },
  { value: 'g', label: 'Grama (g)' },
  { value: 'L', label: 'Litro (L)' },
  { value: 'ml', label: 'Mililitro (ml)' },
  { value: 'pct', label: 'Pacote (pct)' },
  { value: 'cx', label: 'Caixa (cx)' },
];

export const ProductsScreen: React.FC = () => {
  const {
    activeCompany,
    activeTheme,
    companyCategories,
    companyProducts,
    companyMovements,
    currentPermissions,
    addCategory,
    getNextAvtCode,
    addProduct,
    updateProduct,
    deleteProduct,
    reactivateProduct,
    registerStockMovement,
  } = useGestao();

  const canManageProducts = Boolean(currentPermissions.gerenciarProdutosEstoque);

  const categoryOptions = useMemo(() => {
    const names = companyCategories.length > 0 ? companyCategories.map((c) => c.nome) : [...CATEGORIES];
    return Array.from(new Set(names));
  }, [companyCategories]);

  const [newCategoryOpen, setNewCategoryOpen] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');

  const [activeTab, setActiveTab] = useState<'catalog' | 'movements'>('catalog');
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('TODAS');
  const [stockFilter, setStockFilter] = useState<'ALL' | 'LOW' | 'ZERO'>('ALL');
  const [idFilter, setIdFilter] = useState<'ALL' | 'EAN' | 'AVT'>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ACTIVE' | 'INACTIVE' | 'ALL'>('ACTIVE');

  // Scanner: pode buscar na lista ou capturar diretamente para o formulário
  const [scannerMode, setScannerMode] = useState<'search' | 'form' | null>(null);
  const [feedbackBanner, setFeedbackBanner] = useState<{
    type: 'success' | 'info' | 'error';
    text: string;
    unmatchedCode?: string;
  } | null>(null);

  // Modal de Produto (Criar / Editar)
  const [productModalOpen, setProductModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [idMethod, setIdMethod] = useState<ProductIdentificationType>('EAN');
  const [formNome, setFormNome] = useState('');
  const [formCodigoAvt, setFormCodigoAvt] = useState('');
  const [formCodigoEan, setFormCodigoEan] = useState('');
  const [formCategoria, setFormCategoria] = useState<ProductCategory>('Mercearia');
  const [formUnidade, setFormUnidade] = useState<ProductUnit>('un');
  const [formCusto, setFormCusto] = useState('');
  const [formVenda, setFormVenda] = useState('');
  const [formEstoque, setFormEstoque] = useState('0');
  const [formMinimo, setFormMinimo] = useState('10');
  const [formFornecedor, setFormFornecedor] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  // Modal de Confirmação de Exclusão
  const [deleteTarget, setDeleteTarget] = useState<Product | null>(null);

  // Modal de Movimentação de Estoque
  const [stockModalProduct, setStockModalProduct] = useState<Product | null>(null);
  const [movTipo, setMovTipo] = useState<StockMovementType>('ENTRADA');
  const [movQty, setMovQty] = useState('10');
  const [movMotivo, setMovMotivo] = useState('');
  const [stockError, setStockError] = useState<string | null>(null);

  // Garante isolamento entre estabelecimentos ao trocar de empresa ativa
  useEffect(() => {
    setProductModalOpen(false);
    setEditingProduct(null);
    setStockModalProduct(null);
    setDeleteTarget(null);
    setScannerMode(null);
    setSearchQuery('');
    setFeedbackBanner(null);
  }, [activeCompany.id]);

  const activeProductsCount = useMemo(
    () => companyProducts.filter((p) => p.ativo !== false).length,
    [companyProducts]
  );

  const inactiveProductsCount = useMemo(
    () => companyProducts.filter((p) => p.ativo === false).length,
    [companyProducts]
  );

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return companyProducts.filter((p) => {
      const isProdActive = p.ativo !== false;
      const matchesStatus =
        statusFilter === 'ALL'
          ? true
          : statusFilter === 'ACTIVE'
          ? isProdActive
          : !isProdActive;
      const matchesText =
        !q ||
        p.nome.toLowerCase().includes(q) ||
        p.codigoBarras.toLowerCase().includes(q) ||
        p.codigoAvt.toLowerCase().includes(q) ||
        p.fornecedor.toLowerCase().includes(q);
      const matchesCat = categoryFilter === 'TODAS' || p.categoria === categoryFilter;
      const matchesStock =
        stockFilter === 'ALL'
          ? true
          : stockFilter === 'LOW'
          ? p.estoqueAtual > 0 && p.estoqueAtual <= p.estoqueMinimo
          : p.estoqueAtual <= 0;
      const matchesId =
        idFilter === 'ALL'
          ? true
          : idFilter === 'EAN'
          ? Boolean(p.codigoBarras)
          : !p.codigoBarras || p.tipoIdentificacao === 'AVT';
      return matchesStatus && matchesText && matchesCat && matchesStock && matchesId;
    });
  }, [companyProducts, statusFilter, searchQuery, categoryFilter, stockFilter, idFilter]);

  // Verifica duplicidade em tempo real na mesma empresa enquanto digita EAN
  const duplicateEanProduct = useMemo(() => {
    const cleaned = formCodigoEan.trim().toLowerCase();
    if (!cleaned) return null;
    return (
      companyProducts.find(
        (p) =>
          p.id !== editingProduct?.id &&
          (p.codigoBarras.trim().toLowerCase() === cleaned ||
            p.codigoAvt.trim().toLowerCase() === cleaned)
      ) || null
    );
  }, [formCodigoEan, companyProducts, editingProduct]);

  // Sugestões de produtos existentes ao cadastrar pelo Nome
  const similarNameMatches = useMemo(() => {
    if (editingProduct || idMethod !== 'NOME') return [];
    const q = formNome.trim().toLowerCase();
    if (q.length < 2) return [];
    return companyProducts
      .filter((p) => p.ativo !== false && p.nome.toLowerCase().includes(q))
      .slice(0, 3);
  }, [formNome, companyProducts, editingProduct, idMethod]);

  const openNewProductModal = (
    preferredMethod: ProductIdentificationType = 'EAN',
    prefilledEan = ''
  ) => {
    setEditingProduct(null);
    setIdMethod(preferredMethod);
    setFormNome('');
    setFormCodigoAvt(getNextAvtCode());
    setFormCodigoEan(prefilledEan);
    setFormCategoria(
      categoryOptions.includes('Mercearia') ? 'Mercearia' : categoryOptions[0] || 'Mercearia'
    );
    setFormUnidade('un');
    setFormCusto('');
    setFormVenda('');
    setFormEstoque('0');
    setFormMinimo('10');
    setFormFornecedor('');
    setFormError(null);
    setNewCategoryOpen(false);
    setNewCategoryName('');
    setProductModalOpen(true);
  };

  const openEditProductModal = (prod: Product) => {
    setEditingProduct(prod);
    setIdMethod(prod.tipoIdentificacao || (prod.codigoBarras ? 'EAN' : 'AVT'));
    setFormNome(prod.nome);
    setFormCodigoAvt(prod.codigoAvt);
    setFormCodigoEan(prod.codigoBarras);
    setFormCategoria(prod.categoria);
    setFormUnidade(prod.unidade);
    setFormCusto(String(prod.precoCusto));
    setFormVenda(String(prod.precoVenda));
    setFormEstoque(String(prod.estoqueAtual));
    setFormMinimo(String(prod.estoqueMinimo));
    setFormFornecedor(prod.fornecedor);
    setFormError(null);
    setProductModalOpen(true);
  };

  const handleMethodChange = (nextMethod: ProductIdentificationType) => {
    setIdMethod(nextMethod);
    setFormError(null);
    if (nextMethod === 'AVT') {
      // Produto sem código de barras: limpa EAN e usa código interno exclusivo AVT
      setFormCodigoEan('');
    }
  };

  const handleSaveProduct = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!formNome.trim()) {
      setFormError('Informe o nome do produto.');
      return;
    }

    const eanValue = idMethod === 'AVT' ? '' : formCodigoEan.trim();

    if (idMethod === 'EAN' && !eanValue) {
      setFormError(
        'Informe ou escaneie o código de barras EAN, ou selecione "Código Interno AVT" se o produto não possuir código de barras.'
      );
      return;
    }

    if (duplicateEanProduct) {
      setFormError(
        `Código "${eanValue}" já está cadastrado em "${duplicateEanProduct.nome}" nesta empresa.`
      );
      return;
    }

    const custo = parseDecimalInput(formCusto);
    const venda = parseDecimalInput(formVenda);
    const estoque = parseDecimalInput(formEstoque);
    const minimo = parseDecimalInput(formMinimo);

    if (Number.isNaN(custo) || custo < 0 || Number.isNaN(venda) || venda < 0) {
      setFormError('Informe valores válidos para custo de compra e preço de venda.');
      return;
    }

    if (!editingProduct && (Number.isNaN(estoque) || estoque < 0)) {
      setFormError('Informe uma quantidade inicial válida maior ou igual a zero.');
      return;
    }

    if (Number.isNaN(minimo) || minimo < 0) {
      setFormError('Informe um estoque mínimo válido maior ou igual a zero.');
      return;
    }

    if (editingProduct) {
      const res = updateProduct(editingProduct.id, {
        nome: formNome.trim(),
        codigoBarras: eanValue,
        tipoIdentificacao: eanValue ? idMethod : 'AVT',
        categoria: formCategoria,
        unidade: formUnidade,
        precoCusto: roundMoney(custo),
        precoVenda: roundMoney(venda),
        estoqueMinimo: roundQuantity(Math.max(0, minimo)),
        fornecedor: formFornecedor.trim() || 'Não informado',
      });
      if (!res.ok) {
        setFormError(res.error || 'Não foi possível salvar as alterações.');
        return;
      }
      setFeedbackBanner({
        type: 'success',
        text: `Produto "${formNome.trim()}" (${editingProduct.codigoAvt}) atualizado com sucesso.`,
      });
    } else {
      const res = addProduct({
        nome: formNome.trim(),
        codigoAvt: formCodigoAvt,
        codigoBarras: eanValue,
        tipoIdentificacao: eanValue ? idMethod : 'AVT',
        categoria: formCategoria,
        unidade: formUnidade,
        precoCusto: roundMoney(custo),
        precoVenda: roundMoney(venda),
        estoqueAtual: roundQuantity(Math.max(0, estoque)),
        estoqueMinimo: roundQuantity(Math.max(0, minimo)),
        fornecedor: formFornecedor.trim() || 'Não informado',
        ativo: true,
      });
      if (!res.ok || !res.product) {
        setFormError(res.error || 'Não foi possível cadastrar o produto.');
        return;
      }
      setFeedbackBanner({
        type: 'success',
        text: `Produto "${res.product.nome}" cadastrado com código exclusivo ${res.product.codigoAvt}${
          res.product.codigoBarras ? ` e EAN ${res.product.codigoBarras}` : ''
        }.`,
      });
    }

    setProductModalOpen(false);
  };

  const handleBarcodeDetected = (code: string) => {
    const cleaned = code.trim();
    if (scannerMode === 'form') {
      setIdMethod('EAN');
      setFormCodigoEan(cleaned);
      setFormError(null);
      setScannerMode(null);
      return;
    }

    // Modo pesquisa: verifica se já existe na empresa ativa
    setActiveTab('catalog');
    const existing = companyProducts.find(
      (p) =>
        p.codigoBarras.trim().toLowerCase() === cleaned.toLowerCase() ||
        p.codigoAvt.trim().toLowerCase() === cleaned.toLowerCase()
    );

    if (existing) {
      if (existing.ativo === false) {
        setStatusFilter('INACTIVE');
      }
      setSearchQuery(cleaned);
      setFeedbackBanner({
        type: existing.ativo === false ? 'info' : 'success',
        text:
          existing.ativo === false
            ? `Produto localizado (inativo): ${existing.nome} (${existing.codigoAvt}).`
            : `Produto localizado: ${existing.nome} (${existing.codigoAvt}).`,
      });
    } else {
      setSearchQuery('');
      setFeedbackBanner({
        type: 'info',
        text: `Código EAN ${cleaned} ainda não cadastrado em ${activeCompany.nomeFantasia}.`,
        unmatchedCode: cleaned,
      });
    }
    setScannerMode(null);
  };

  const openStockModal = (prod: Product) => {
    setStockModalProduct(prod);
    setMovTipo('ENTRADA');
    setMovQty('10');
    setMovMotivo('Reposição de mercadoria');
    setStockError(null);
  };

  const handleSaveStockMovement = (e: React.FormEvent) => {
    e.preventDefault();
    if (!stockModalProduct) return;
    const qty = roundQuantity(parseDecimalInput(movQty));
    if (Number.isNaN(qty) || qty < 0) {
      setStockError('Informe uma quantidade válida.');
      return;
    }

    const res = registerStockMovement({
      productId: stockModalProduct.id,
      tipo: movTipo,
      quantidade: qty,
      motivo: movMotivo.trim(),
    });

    if (!res.ok) {
      setStockError(res.error || 'Não foi possível ajustar o estoque.');
      return;
    }
    setStockModalProduct(null);
  };

  const handleReactivateProduct = (prod: Product) => {
    const res = reactivateProduct(prod.id);
    if (!res.ok) {
      setFeedbackBanner({
        type: 'error',
        text: res.error || 'Não foi possível reativar o produto.',
      });
      return;
    }
    setFeedbackBanner({
      type: 'success',
      text: `Produto "${prod.nome}" (${prod.codigoAvt}) reativado para venda no PDV.`,
    });
  };

  const marginPercent = useMemo(() => {
    const c = parseDecimalInput(formCusto) || 0;
    const v = parseDecimalInput(formVenda) || 0;
    if (c <= 0 || v <= 0) return null;
    return (((v - c) / c) * 100).toFixed(1);
  }, [formCusto, formVenda]);

  return (
    <div className="space-y-5">
      {/* Cabeçalho e Ações Principais */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          className="inline-flex p-1 rounded-lg border max-w-full overflow-x-auto"
          style={{
            backgroundColor: 'var(--brand-soft)',
            borderColor: 'var(--brand-border)',
          }}
        >
          <button
            type="button"
            onClick={() => setActiveTab('catalog')}
            className={`min-h-[40px] px-3 sm:px-4 py-1.5 rounded-md text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap ${
              activeTab === 'catalog'
                ? 'bg-white text-[var(--brand-text)] shadow-xs'
                : 'text-[var(--brand-muted)] hover:text-[var(--brand-text)]'
            }`}
          >
            Catálogo e Estoque ({activeProductsCount})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('movements')}
            className={`min-h-[40px] px-3 sm:px-4 py-1.5 rounded-md text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap ${
              activeTab === 'movements'
                ? 'bg-white text-[var(--brand-text)] shadow-xs'
                : 'text-[var(--brand-muted)] hover:text-[var(--brand-text)]'
            }`}
          >
            Movimentações ({companyMovements.length})
          </button>
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto">
          <button
            type="button"
            onClick={() => setScannerMode('search')}
            className="flex-1 sm:flex-none min-h-[44px] px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 transition-opacity hover:opacity-95 whitespace-nowrap border"
            style={{
              backgroundColor: 'var(--brand-banner-bg)',
              color: 'var(--brand-banner-text)',
              borderColor: 'var(--brand-accent)',
            }}
          >
            <Camera className="w-4 h-4 shrink-0" />
            <span>Ler Câmera EAN</span>
          </button>
          {canManageProducts && (
            <button
              type="button"
              onClick={() => openNewProductModal('EAN')}
              className="flex-1 sm:flex-none min-h-[44px] px-4 py-2 rounded-lg text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 transition-opacity hover:opacity-95 whitespace-nowrap"
              style={{
                backgroundColor: 'var(--brand-primary)',
                color: 'var(--brand-on-primary)',
              }}
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span>Cadastrar Produto</span>
            </button>
          )}
        </div>
      </div>

      {/* Feedback contextual (sucesso ou código EAN não encontrado pronto para cadastrar) */}
      {feedbackBanner && (
        <div
          className={`p-3.5 rounded-xl border text-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
            feedbackBanner.type === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-800'
              : 'bg-[var(--brand-soft)] border-[var(--brand-border)] text-[var(--brand-text)]'
          }`}
        >
          <div className="flex items-center gap-2">
            {feedbackBanner.type === 'error' ? (
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-[var(--brand-text)] shrink-0" />
            )}
            <span>{feedbackBanner.text}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {feedbackBanner.unmatchedCode && canManageProducts && (
              <button
                type="button"
                onClick={() => {
                  const code = feedbackBanner.unmatchedCode || '';
                  setFeedbackBanner(null);
                  openNewProductModal('EAN', code);
                }}
                className="min-h-[36px] px-3 rounded-lg text-xs font-semibold transition-opacity hover:opacity-95"
                style={{
                  backgroundColor: 'var(--brand-primary)',
                  color: 'var(--brand-on-primary)',
                }}
              >
                Cadastrar com este EAN
              </button>
            )}
            <button
              type="button"
              onClick={() => setFeedbackBanner(null)}
              className="text-xs font-semibold opacity-75 hover:opacity-100 px-2 py-1"
            >
              Fechar
            </button>
          </div>
        </div>
      )}

      {activeTab === 'catalog' ? (
        <>
          {/* Barra de Busca por Nome, EAN ou Código AVT + Filtros */}
          <div className="bg-white border border-[var(--brand-border)] rounded-xl p-4 space-y-3">
            <div className="flex flex-col sm:flex-row gap-2.5">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Pesquisar por nome, código de barras EAN ou código AVT..."
                  className="w-full min-h-[44px] pl-10 pr-3 rounded-lg border border-slate-300 text-sm text-[var(--brand-text)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]"
                />
              </div>

              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="min-h-[44px] px-3 rounded-lg border border-slate-300 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                >
                  Limpar
                </button>
              )}

              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="min-h-[44px] px-3 rounded-lg border border-slate-300 bg-white text-sm text-[var(--brand-text)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]"
              >
                <option value="TODAS">Todas as categorias</option>
                {categoryOptions.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setStockFilter('ALL')}
                  className={`min-h-[36px] px-3 rounded-md text-xs font-semibold transition-colors ${
                    stockFilter === 'ALL'
                      ? 'border'
                      : 'bg-slate-100 text-slate-600 hover:text-[var(--brand-text)]'
                  }`}
                  style={
                    stockFilter === 'ALL'
                      ? {
                          backgroundColor: 'var(--brand-banner-bg)',
                          color: 'var(--brand-banner-text)',
                          borderColor: 'var(--brand-accent)',
                        }
                      : undefined
                  }
                >
                  Todos
                </button>
                <button
                  type="button"
                  onClick={() => setStockFilter('LOW')}
                  className={`min-h-[36px] px-3 rounded-md text-xs font-semibold transition-colors ${
                    stockFilter === 'LOW'
                      ? 'bg-amber-600 text-white'
                      : 'bg-slate-100 text-slate-600 hover:text-[var(--brand-text)]'
                  }`}
                >
                  Estoque Baixo
                </button>
                <button
                  type="button"
                  onClick={() => setStockFilter('ZERO')}
                  className={`min-h-[36px] px-3 rounded-md text-xs font-semibold transition-colors ${
                    stockFilter === 'ZERO'
                      ? 'bg-rose-600 text-white'
                      : 'bg-slate-100 text-slate-600 hover:text-[var(--brand-text)]'
                  }`}
                >
                  Sem Estoque
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {(['ACTIVE', 'INACTIVE', 'ALL'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatusFilter(st)}
                    className={`min-h-[36px] px-3 rounded-md text-xs font-semibold transition-colors ${
                      statusFilter === st
                        ? ''
                        : 'bg-slate-100 text-slate-600 hover:text-[var(--brand-text)]'
                    }`}
                    style={
                      statusFilter === st
                        ? {
                            backgroundColor: 'var(--brand-banner-bg)',
                            color: 'var(--brand-banner-text)',
                            border: '1px solid var(--brand-accent)',
                          }
                        : undefined
                    }
                  >
                    {st === 'ACTIVE'
                      ? `Ativos (${activeProductsCount})`
                      : st === 'INACTIVE'
                      ? `Inativos (${inactiveProductsCount})`
                      : 'Todos'}
                  </button>
                ))}

                {(['ALL', 'EAN', 'AVT'] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setIdFilter(mode)}
                    className={`min-h-[36px] px-3 rounded-md text-xs font-semibold transition-colors ${
                      idFilter === mode
                        ? ''
                        : 'bg-slate-100 text-slate-600 hover:text-[var(--brand-text)]'
                    }`}
                    style={
                      idFilter === mode
                        ? {
                            backgroundColor: 'var(--brand-primary)',
                            color: 'var(--brand-on-primary)',
                          }
                        : undefined
                    }
                  >
                    {mode === 'ALL'
                      ? 'Todos Códigos'
                      : mode === 'EAN'
                      ? 'Com EAN'
                      : 'Sem EAN (AVT)'}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Tabela Desktop + Cards Mobile */}
          <div className="bg-white border border-[var(--brand-border)] rounded-xl overflow-hidden">
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr
                    className="border-b border-[var(--brand-border)] text-xs font-semibold text-slate-600"
                    style={{ backgroundColor: 'var(--brand-bg)' }}
                  >
                    <th className="py-3 px-4">Produto</th>
                    <th className="py-3 px-4">Identificação (AVT / EAN)</th>
                    <th className="py-3 px-4">Categoria</th>
                    <th className="py-3 px-4 text-right">Custo</th>
                    <th className="py-3 px-4 text-right">Venda</th>
                    <th className="py-3 px-4 text-right">Estoque</th>
                    <th className="py-3 px-4 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {filteredProducts.map((p) => {
                    const isProdActive = p.ativo !== false;
                    const isZero = p.estoqueAtual <= 0;
                    const isLow = p.estoqueAtual > 0 && p.estoqueAtual <= p.estoqueMinimo;
                    return (
                      <tr
                        key={p.id}
                        className={`hover:bg-slate-50/80 ${!isProdActive ? 'bg-slate-50/70 opacity-80' : ''}`}
                      >
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-2">
                            <p className="font-semibold text-[var(--brand-text)]">{p.nome}</p>
                            {!isProdActive && (
                              <span className="px-1.5 py-0.5 rounded bg-slate-200 text-slate-700 text-[10px] font-bold uppercase">
                                Inativo
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-500">{p.fornecedor}</p>
                        </td>
                        <td className="py-3 px-4 font-mono text-xs tabular-nums">
                          <span className="font-bold text-[var(--brand-text)] block">{p.codigoAvt}</span>
                          <span className="text-slate-500">
                            {p.codigoBarras ? p.codigoBarras : 'Sem código EAN'}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600">{p.categoria}</td>
                        <td className="py-3 px-4 text-right font-mono text-slate-600 tabular-nums">
                          {formatCurrency(p.precoCusto)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono font-bold text-[var(--brand-text)] tabular-nums">
                          {formatCurrency(p.precoVenda)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums">
                          <span
                            className={`font-bold ${
                              isZero
                                ? 'text-rose-700'
                                : isLow
                                ? 'text-amber-700'
                                : 'text-[#8B1E47]'
                            }`}
                          >
                            {formatQuantity(p.estoqueAtual, p.unidade)} {p.unidade}
                          </span>
                          <span className="block text-[11px] text-slate-400">
                            mín {formatQuantity(p.estoqueMinimo, p.unidade)}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right">
                          {canManageProducts ? (
                            <div className="inline-flex items-center gap-1.5">
                              {isProdActive ? (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => openStockModal(p)}
                                    className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 text-xs font-semibold text-[var(--brand-text)] hover:border-[var(--brand-primary)] flex items-center gap-1"
                                    title="Movimentar estoque"
                                  >
                                    <ArrowDownUp className="w-3.5 h-3.5" />
                                    <span>Estoque</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => openEditProductModal(p)}
                                    className="min-h-[36px] w-9 rounded-lg border border-slate-200 flex items-center justify-center text-slate-600 hover:text-[var(--brand-text)]"
                                    aria-label="Editar produto"
                                  >
                                    <Edit3 className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setDeleteTarget(p)}
                                    className="min-h-[36px] w-9 rounded-lg border border-slate-200 flex items-center justify-center text-slate-500 hover:text-rose-600"
                                    aria-label="Inativar produto"
                                    title="Inativar produto"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => handleReactivateProduct(p)}
                                  className="min-h-[36px] px-3 rounded-lg border border-[#E493AB] bg-[#F4B6C8]/45 text-xs font-semibold text-[#5C132E] hover:bg-[#F4B6C8]/75 flex items-center gap-1"
                                >
                                  <RotateCcw className="w-3.5 h-3.5" />
                                  <span>Reativar</span>
                                </button>
                              )}
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-400">Consulta</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards (Android) */}
            <div className="md:hidden divide-y divide-slate-200">
              {filteredProducts.map((p) => {
                const isProdActive = p.ativo !== false;
                const isZero = p.estoqueAtual <= 0;
                const isLow = p.estoqueAtual > 0 && p.estoqueAtual <= p.estoqueMinimo;
                return (
                  <div key={p.id} className={`p-4 space-y-3 ${!isProdActive ? 'bg-slate-50/70 opacity-85' : ''}`}>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="text-sm font-bold text-[var(--brand-text)]">{p.nome}</p>
                          {!isProdActive && (
                            <span className="px-1.5 py-0.5 rounded bg-slate-200 text-slate-700 text-[10px] font-bold uppercase">
                              Inativo
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-500 mt-0.5">
                          {p.categoria} ·{' '}
                          <span className="font-mono font-semibold text-[var(--brand-text)]">
                            {p.codigoAvt}
                          </span>
                          {p.codigoBarras && (
                            <span className="font-mono"> · {p.codigoBarras}</span>
                          )}
                        </p>
                      </div>
                      <span className="font-mono text-base font-bold text-[var(--brand-text)] tabular-nums shrink-0">
                        {formatCurrency(p.precoVenda)}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div>
                        <span
                          className={`font-mono font-bold tabular-nums block ${
                            isZero
                              ? 'text-rose-700'
                              : isLow
                              ? 'text-amber-700'
                              : 'text-[#8B1E47]'
                          }`}
                        >
                          Estoque: {formatQuantity(p.estoqueAtual, p.unidade)} {p.unidade}
                        </span>
                        <span className="font-mono text-[11px] text-slate-400">
                          Mín: {formatQuantity(p.estoqueMinimo, p.unidade)} {p.unidade} · Custo{' '}
                          {formatCurrency(p.precoCusto)}
                        </span>
                      </div>

                      {canManageProducts && (
                        <div className="flex items-center gap-1.5">
                          {isProdActive ? (
                            <>
                              <button
                                type="button"
                                onClick={() => openStockModal(p)}
                                className="min-h-[44px] px-3 rounded-lg font-semibold border"
                                style={{
                                  backgroundColor: 'var(--brand-banner-bg)',
                                  color: 'var(--brand-banner-text)',
                                  borderColor: 'var(--brand-accent)',
                                }}
                              >
                                Estoque
                              </button>
                              <button
                                type="button"
                                onClick={() => openEditProductModal(p)}
                                className="min-h-[44px] min-w-[44px] rounded-lg border border-slate-300 flex items-center justify-center text-slate-700"
                                aria-label="Editar"
                              >
                                <Edit3 className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeleteTarget(p)}
                                className="min-h-[44px] min-w-[44px] rounded-lg border border-slate-300 flex items-center justify-center text-rose-600"
                                aria-label="Inativar"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleReactivateProduct(p)}
                              className="min-h-[44px] px-3 rounded-lg border border-[#E493AB] bg-[#F4B6C8]/45 hover:bg-[#F4B6C8]/75 text-xs font-semibold text-[#5C132E] flex items-center gap-1.5"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              <span>Reativar</span>
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {filteredProducts.length === 0 && (
              <div className="p-8 text-center space-y-3">
                <p className="text-sm text-slate-500">
                  Nenhum produto encontrado com os filtros aplicados.
                </p>
                {canManageProducts && (
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => openNewProductModal('NOME')}
                      className="min-h-[44px] px-4 rounded-lg text-sm font-semibold"
                      style={{
                        backgroundColor: 'var(--brand-primary)',
                        color: 'var(--brand-on-primary)',
                      }}
                    >
                      Cadastrar Produto
                    </button>
                    <button
                      type="button"
                      onClick={() => openNewProductModal('AVT')}
                      className="min-h-[44px] px-4 rounded-lg border border-slate-300 text-[var(--brand-text)] text-sm font-semibold"
                    >
                      Cadastrar com Código AVT
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </>
      ) : (
        /* Aba Histórico de Movimentações de Estoque */
        <div className="bg-white border border-[var(--brand-border)] rounded-xl overflow-hidden">
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr
                  className="border-b border-[var(--brand-border)] text-xs font-semibold text-slate-600"
                  style={{ backgroundColor: 'var(--brand-bg)' }}
                >
                  <th className="py-3 px-4">Data / Hora</th>
                  <th className="py-3 px-4">Produto</th>
                  <th className="py-3 px-4">Tipo</th>
                  <th className="py-3 px-4 text-right">Qtd.</th>
                  <th className="py-3 px-4 text-right">Saldo</th>
                  <th className="py-3 px-4">Motivo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {companyMovements.map((mov) => (
                  <tr key={mov.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                      {formatDateTime(mov.createdAt)}
                    </td>
                    <td className="py-3 px-4">
                      <p className="font-semibold text-[var(--brand-text)]">{mov.productName}</p>
                      <p className="text-xs font-mono text-slate-400">{mov.codigoBarras}</p>
                    </td>
                    <td className="py-3 px-4">
                      <span
                        className={`text-xs font-bold ${
                          mov.tipo === 'ENTRADA'
                            ? 'inline-block px-2 py-0.5 rounded bg-[#F4B6C8]/40 border border-[#F4B6C8] text-[#5C132E]'
                            : mov.tipo === 'SAIDA'
                            ? 'text-rose-700'
                            : 'text-[var(--brand-text)]'
                        }`}
                      >
                        {mov.tipo}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right font-mono font-bold tabular-nums">
                      {mov.tipo === 'ENTRADA' ? '+' : mov.tipo === 'SAIDA' ? '-' : ''}
                      {formatQuantity(mov.quantidade)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-xs text-slate-600 tabular-nums">
                      {formatQuantity(mov.estoqueAnterior)} →{' '}
                      <strong className="text-[var(--brand-text)]">
                        {formatQuantity(mov.estoquePosterior)}
                      </strong>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600">{mov.motivo}</td>
                  </tr>
                ))}
                {companyMovements.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-sm text-slate-500">
                      Nenhuma movimentação registrada ainda.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="md:hidden divide-y divide-slate-200">
            {companyMovements.map((mov) => (
              <div key={mov.id} className="p-4 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-[var(--brand-text)] truncate">
                      {mov.productName}
                    </p>
                    <p className="text-[11px] font-mono text-slate-400">
                      {mov.codigoBarras} · {formatDateTime(mov.createdAt)}
                    </p>
                  </div>
                  <span
                    className={`text-[11px] font-bold shrink-0 ${
                      mov.tipo === 'ENTRADA'
                        ? 'px-2 py-0.5 rounded bg-[#F4B6C8]/40 border border-[#F4B6C8] text-[#5C132E]'
                        : mov.tipo === 'SAIDA'
                        ? 'text-rose-700'
                        : 'text-[var(--brand-text)]'
                    }`}
                  >
                    {mov.tipo}
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-mono font-bold tabular-nums text-[var(--brand-text)]">
                    Qtd: {mov.tipo === 'ENTRADA' ? '+' : mov.tipo === 'SAIDA' ? '-' : ''}
                    {formatQuantity(mov.quantidade)}
                  </span>
                  <span className="font-mono text-slate-600 tabular-nums">
                    Saldo: {formatQuantity(mov.estoqueAnterior)} →{' '}
                    <strong className="text-[var(--brand-text)]">
                      {formatQuantity(mov.estoquePosterior)}
                    </strong>
                  </span>
                </div>
                {mov.motivo && <p className="text-xs text-slate-600">{mov.motivo}</p>}
              </div>
            ))}
            {companyMovements.length === 0 && (
              <div className="p-8 text-center text-sm text-slate-500">
                Nenhuma movimentação registrada ainda.
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modal Cadastro / Edição de Produto (3 formas de identificação) */}
      {productModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full sm:max-w-lg bg-white rounded-t-2xl sm:rounded-xl border border-[var(--brand-border)] overflow-hidden shadow-xl max-h-[94vh] flex flex-col">
            <div
              className="px-5 py-4 flex items-center justify-between shrink-0 border-b-2"
              style={{
                backgroundColor: 'var(--brand-banner-bg)',
                color: 'var(--brand-banner-text)',
                borderBottomColor: 'var(--brand-accent)',
              }}
            >
              <div>
                <h3 className="font-display text-base font-bold">
                  {editingProduct ? 'Editar Produto' : 'Cadastrar Produto'}
                </h3>
                <p className="text-[11px]" style={{ color: 'var(--brand-banner-muted)' }}>
                  {activeTheme.nomeComercial}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setProductModalOpen(false)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg hover:bg-black/10"
                aria-label="Fechar janela"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveProduct} className="p-5 space-y-4 overflow-y-auto">
              {/* Seletor das 3 formas de identificação */}
              <div>
                <span className="block text-xs font-semibold text-slate-600 mb-2">
                  Forma de Identificação do Produto
                </span>
                <div className="grid grid-cols-1 min-[380px]:grid-cols-3 gap-1.5 p-1 bg-slate-100 rounded-xl">
                  <button
                    type="button"
                    onClick={() => handleMethodChange('EAN')}
                    className={`min-h-[42px] px-2 py-1.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                      idMethod === 'EAN'
                        ? 'shadow-xs'
                        : 'text-slate-600 hover:text-[var(--brand-text)]'
                    }`}
                    style={
                      idMethod === 'EAN'
                        ? {
                            backgroundColor: 'var(--brand-primary)',
                            color: 'var(--brand-on-primary)',
                          }
                        : undefined
                    }
                  >
                    <ScanBarcode className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">Câmera / EAN</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleMethodChange('NOME')}
                    className={`min-h-[42px] px-2 py-1.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                      idMethod === 'NOME'
                        ? 'shadow-xs'
                        : 'text-slate-600 hover:text-[var(--brand-text)]'
                    }`}
                    style={
                      idMethod === 'NOME'
                        ? {
                            backgroundColor: 'var(--brand-primary)',
                            color: 'var(--brand-on-primary)',
                          }
                        : undefined
                    }
                  >
                    <Tag className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">Pelo Nome</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleMethodChange('AVT')}
                    className={`min-h-[42px] px-2 py-1.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                      idMethod === 'AVT'
                        ? 'shadow-xs border'
                        : 'text-slate-600 hover:text-[var(--brand-text)]'
                    }`}
                    style={
                      idMethod === 'AVT'
                        ? {
                            backgroundColor: 'var(--brand-banner-bg)',
                            color: 'var(--brand-banner-text)',
                            borderColor: 'var(--brand-accent)',
                          }
                        : undefined
                    }
                  >
                    <Hash className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">Código AVT</span>
                  </button>
                </div>
              </div>

              {formError && (
                <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800 font-medium flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{formError}</span>
                </div>
              )}

              {/* Cartão do Código Interno Exclusivo AVT (vinculado permanentemente ao produto na empresa) */}
              <div
                className="p-3 rounded-lg border border-[var(--brand-border)] flex items-center justify-between gap-3"
                style={{ backgroundColor: 'var(--brand-bg)' }}
              >
                <div className="min-w-0">
                  <span className="block text-[11px] font-semibold text-slate-500">
                    Código Interno Exclusivo AVT (vinculado à empresa)
                  </span>
                  <span className="font-mono text-sm font-bold text-[var(--brand-text)] tabular-nums">
                    {formCodigoAvt}
                  </span>
                </div>
                <div className="flex items-center gap-1 text-[11px] text-slate-500 shrink-0">
                  <Lock className="w-3.5 h-3.5 text-slate-400" />
                  <span>{editingProduct ? 'Fixo' : 'Automático'}</span>
                </div>
              </div>

              {/* Nome do Produto */}
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Nome do Produto *
                </label>
                <input
                  type="text"
                  required
                  value={formNome}
                  onChange={(e) => setFormNome(e.target.value)}
                  placeholder="Ex: Café Torrado Melitta 500g"
                  className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]"
                />
                {similarNameMatches.length > 0 && (
                  <div className="mt-2 p-2.5 rounded-lg bg-[var(--brand-soft)] border border-[var(--brand-border)] space-y-1.5">
                    <p className="text-[11px] font-semibold text-[var(--brand-text)]">
                      Produtos já cadastrados com nome parecido:
                    </p>
                    {similarNameMatches.map((match) => (
                      <div
                        key={match.id}
                        className="flex items-center justify-between text-xs gap-2"
                      >
                        <span className="truncate text-slate-700">
                          {match.nome} ({match.codigoAvt})
                        </span>
                        <button
                          type="button"
                          onClick={() => openEditProductModal(match)}
                          className="text-[var(--brand-text)] font-semibold hover:underline shrink-0"
                        >
                          Editar existente
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Bloco EAN (para métodos Câmera / EAN ou Nome) */}
              {idMethod !== 'AVT' ? (
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Código de Barras EAN {idMethod === 'EAN' ? '*' : '(opcional)'}
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      inputMode="numeric"
                      value={formCodigoEan}
                      onChange={(e) => {
                        setFormCodigoEan(e.target.value);
                        setFormError(null);
                      }}
                      placeholder={
                        idMethod === 'NOME'
                          ? 'Deixe em branco para usar apenas o código AVT'
                          : 'Escaneie pela câmera ou digite o EAN-13'
                      }
                      className={`flex-1 min-w-0 min-h-[44px] px-3 rounded-lg border font-mono text-sm focus:outline-none focus:ring-2 ${
                        duplicateEanProduct
                          ? 'border-rose-400 focus:ring-rose-500'
                          : 'border-slate-300 focus:ring-[var(--brand-primary)]'
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() => setScannerMode('form')}
                      className="min-h-[44px] px-3 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 border transition-opacity hover:opacity-95"
                      style={{
                        backgroundColor: 'var(--brand-banner-bg)',
                        color: 'var(--brand-banner-text)',
                        borderColor: 'var(--brand-accent)',
                      }}
                      title="Ler EAN pela câmera"
                    >
                      <Camera className="w-4 h-4" />
                      <span className="hidden sm:inline">Câmera</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setFormCodigoEan(generateEAN13());
                        setFormError(null);
                      }}
                      className="min-h-[44px] px-3 rounded-lg border border-slate-300 text-xs font-semibold text-[var(--brand-text)] hover:bg-slate-50 flex items-center gap-1.5 whitespace-nowrap shrink-0"
                      title="Gerar EAN-13 válido"
                    >
                      <Wand2 className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">Gerar</span>
                    </button>
                  </div>
                  {duplicateEanProduct && (
                    <p className="mt-1.5 text-xs font-medium text-rose-700">
                      Código já utilizado por "{duplicateEanProduct.nome}" ({duplicateEanProduct.codigoAvt}) nesta empresa.
                    </p>
                  )}
                </div>
              ) : (
                <div className="p-3 rounded-lg bg-[var(--brand-soft)] border border-[var(--brand-border)] text-xs text-[var(--brand-text)]">
                  Produto sem código de barras: será identificado exclusivamente pelo código{' '}
                  <strong className="font-mono">{formCodigoAvt}</strong> nesta empresa, podendo ser buscado e vendido no PDV normalmente.
                </div>
              )}

              {/* Categoria e Unidade de Medida */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-semibold text-slate-600">
                      Categoria *
                    </label>
                    <button
                      type="button"
                      onClick={() => setNewCategoryOpen((v) => !v)}
                      className="text-[11px] font-semibold text-[var(--brand-text)] hover:underline"
                    >
                      {newCategoryOpen ? 'Cancelar' : '+ Nova'}
                    </button>
                  </div>
                  {newCategoryOpen ? (
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        value={newCategoryName}
                        onChange={(e) => setNewCategoryName(e.target.value)}
                        placeholder="Ex: Congelados"
                        className="flex-1 min-w-0 min-h-[44px] px-2.5 rounded-lg border border-slate-300 text-sm"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const res = addCategory(newCategoryName);
                          if (!res.ok || !res.category) {
                            setFormError(res.error || 'Não foi possível criar a categoria.');
                            return;
                          }
                          setFormCategoria(res.category.nome);
                          setNewCategoryName('');
                          setNewCategoryOpen(false);
                          setFormError(null);
                        }}
                        className="min-h-[44px] px-3 rounded-lg text-xs font-semibold shrink-0"
                        style={{
                          backgroundColor: 'var(--brand-primary)',
                          color: 'var(--brand-on-primary)',
                        }}
                      >
                        Salvar
                      </button>
                    </div>
                  ) : (
                    <select
                      value={formCategoria}
                      onChange={(e) => setFormCategoria(e.target.value as ProductCategory)}
                      className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 bg-white text-sm"
                    >
                      {categoryOptions.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Unidade de Medida *
                  </label>
                  <select
                    value={formUnidade}
                    onChange={(e) => setFormUnidade(e.target.value as ProductUnit)}
                    className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 bg-white text-sm"
                  >
                    {UNITS.map((u) => (
                      <option key={u.value} value={u.value}>
                        {u.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Custo de Compra e Preço de Venda */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Custo de Compra (R$) *
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={formCusto}
                    onChange={(e) => setFormCusto(e.target.value)}
                    placeholder="0,00"
                    className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 font-mono text-sm tabular-nums"
                  />
                </div>
                <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Preço de Venda (R$) *
                    {marginPercent !== null && (
                      <span className="ml-1.5 text-[var(--brand-text)]">({marginPercent}%)</span>
                    )}
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={formVenda}
                    onChange={(e) => setFormVenda(e.target.value)}
                    placeholder="0,00"
                    className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 font-mono text-sm tabular-nums"
                  />
                </div>
              </div>

              {/* Quantidade Inicial e Estoque Mínimo */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {!editingProduct ? (
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">
                      Quantidade Inicial *
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="0.001"
                      required
                      value={formEstoque}
                      onChange={(e) => setFormEstoque(e.target.value)}
                      className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 font-mono text-sm tabular-nums"
                    />
                  </div>
                ) : (
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">
                      Estoque Atual
                    </label>
                    <div className="min-h-[44px] px-3 rounded-lg border border-slate-200 bg-slate-50 flex items-center justify-between text-sm font-mono tabular-nums">
                      <span>
                        {formatQuantity(editingProduct.estoqueAtual, editingProduct.unidade)}{' '}
                        {editingProduct.unidade}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setProductModalOpen(false);
                          openStockModal(editingProduct);
                        }}
                        className="text-xs font-sans font-semibold text-[var(--brand-text)] hover:underline"
                      >
                        Ajustar
                      </button>
                    </div>
                  </div>
                )}
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Estoque Mínimo *
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.001"
                    required
                    value={formMinimo}
                    onChange={(e) => setFormMinimo(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 font-mono text-sm tabular-nums"
                  />
                </div>
              </div>

              {/* Fornecedor */}
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Fornecedor (opcional)
                </label>
                <input
                  type="text"
                  value={formFornecedor}
                  onChange={(e) => setFormFornecedor(e.target.value)}
                  placeholder="Ex: Distribuidora Brasil Atacado"
                  className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm"
                />
              </div>

              <div className="pt-2 flex gap-2">
                <button
                  type="button"
                  onClick={() => setProductModalOpen(false)}
                  className="flex-1 min-h-[46px] rounded-xl border border-slate-300 text-sm font-semibold text-slate-700"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="flex-1 min-h-[46px] rounded-xl text-sm font-semibold transition-opacity hover:opacity-95"
                  style={{
                    backgroundColor: 'var(--brand-primary)',
                    color: 'var(--brand-on-primary)',
                  }}
                >
                  {editingProduct ? 'Salvar Alterações' : 'Cadastrar Produto'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Confirmação de Inativação (Exclusão Lógica) */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-sm bg-white rounded-xl border border-[var(--brand-border)] p-5 space-y-4 shadow-xl">
            <div>
              <h3 className="font-display text-base font-bold text-[var(--brand-text)]">
                Inativar Produto
              </h3>
              <p className="text-sm text-slate-600 mt-1">
                Tem certeza que deseja inativar{' '}
                <strong className="text-[var(--brand-text)]">{deleteTarget.nome}</strong> (
                <span className="font-mono">{deleteTarget.codigoAvt}</span>)?
              </p>
              <p className="text-xs text-slate-500 mt-2">
                Ele não poderá mais ser vendido no PDV, mas todo o histórico de vendas e
                movimentações de estoque será preservado. Você poderá reativá-lo depois no filtro
                "Inativos".
              </p>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="flex-1 min-h-[44px] rounded-lg border border-slate-300 text-sm font-semibold text-slate-700"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => {
                  const res = deleteProduct(deleteTarget.id);
                  if (!res.ok) {
                    setFeedbackBanner({
                      type: 'error',
                      text: res.error || 'Não foi possível inativar o produto.',
                    });
                    setDeleteTarget(null);
                    return;
                  }
                  setFeedbackBanner({
                    type: 'info',
                    text: `Produto "${deleteTarget.nome}" inativado com segurança (histórico preservado).`,
                  });
                  setDeleteTarget(null);
                }}
                className="flex-1 min-h-[44px] rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold"
              >
                Inativar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Ajuste de Estoque */}
      {stockModalProduct && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full sm:max-w-md bg-white rounded-t-2xl sm:rounded-xl border border-[var(--brand-border)] overflow-hidden shadow-xl">
            <div
              className="px-5 py-4 flex items-center justify-between border-b-2"
              style={{
                backgroundColor: 'var(--brand-banner-bg)',
                color: 'var(--brand-banner-text)',
                borderBottomColor: 'var(--brand-accent)',
              }}
            >
              <h3 className="font-display text-base font-bold">Movimentar Estoque</h3>
              <button
                type="button"
                onClick={() => setStockModalProduct(null)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg hover:bg-black/10"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveStockMovement} className="p-5 space-y-4">
              <div
                className="p-3 rounded-lg border border-[var(--brand-border)]"
                style={{ backgroundColor: 'var(--brand-bg)' }}
              >
                <p className="text-sm font-bold text-[var(--brand-text)]">{stockModalProduct.nome}</p>
                <p className="text-xs text-slate-600 mt-0.5 font-mono tabular-nums">
                  {stockModalProduct.codigoAvt} · Saldo atual:{' '}
                  {formatQuantity(stockModalProduct.estoqueAtual, stockModalProduct.unidade)}{' '}
                  {stockModalProduct.unidade}
                </p>
              </div>

              {stockError && (
                <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700 font-medium">
                  {stockError}
                </div>
              )}

              <div className="grid grid-cols-3 gap-2">
                {(['ENTRADA', 'SAIDA', 'AJUSTE'] as StockMovementType[]).map((tipo) => (
                  <button
                    key={tipo}
                    type="button"
                    onClick={() => setMovTipo(tipo)}
                    className={`min-h-[42px] rounded-lg text-xs font-bold border transition-colors ${
                      movTipo === tipo
                        ? ''
                        : 'bg-white text-slate-600 border-slate-300'
                    }`}
                    style={
                      movTipo === tipo
                        ? {
                            backgroundColor: 'var(--brand-primary)',
                            color: 'var(--brand-on-primary)',
                            borderColor: 'var(--brand-primary)',
                          }
                        : undefined
                    }
                  >
                    {tipo === 'ENTRADA' ? 'Entrada (+)' : tipo === 'SAIDA' ? 'Saída (-)' : 'Definir Saldo'}
                  </button>
                ))}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  {movTipo === 'AJUSTE' ? 'Novo Estoque Total' : 'Quantidade'}
                </label>
                <input
                  type="number"
                  step="0.001"
                  min="0"
                  required
                  value={movQty}
                  onChange={(e) => setMovQty(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 font-mono text-sm tabular-nums"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Motivo / Observação
                </label>
                <input
                  type="text"
                  value={movMotivo}
                  onChange={(e) => setMovMotivo(e.target.value)}
                  placeholder="Ex: Nota Fiscal 8821 / Inventário / Avaria"
                  className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm"
                />
              </div>

              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setStockModalProduct(null)}
                  className="flex-1 min-h-[46px] rounded-xl border border-slate-300 text-sm font-semibold text-slate-700"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="flex-1 min-h-[46px] rounded-xl text-sm font-semibold transition-opacity hover:opacity-95"
                  style={{
                    backgroundColor: 'var(--brand-primary)',
                    color: 'var(--brand-on-primary)',
                  }}
                >
                  Confirmar
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Leitor de Código de Barras EAN pela Câmera */}
      <BarcodeScannerModal
        isOpen={scannerMode !== null}
        onClose={() => setScannerMode(null)}
        onDetected={handleBarcodeDetected}
        sampleProducts={companyProducts.filter(
          (p) => p.ativo !== false && Boolean(p.codigoBarras)
        )}
      />
    </div>
  );
};
