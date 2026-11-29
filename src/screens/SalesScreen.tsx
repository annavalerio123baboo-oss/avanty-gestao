import React, { useEffect, useMemo, useState } from 'react';
import {
  Calculator,
  CheckCircle2,
  Lock,
  Minus,
  Plus,
  Printer,
  Receipt,
  ScanBarcode,
  Search,
  ShoppingCart,
  Trash2,
  Unlock,
  X,
  XCircle,
} from 'lucide-react';
import { BarcodeScannerModal } from '../components/BarcodeScannerModal';
import { useGestao } from '../context/GestaoContext';
import {
  PaymentMethod,
  Product,
  Sale,
  SaleItem,
  SalePaymentSplit,
  ScreenId,
} from '../types/domain';
import { formatSalePaymentLabel } from '../utils/cashRegister';
import {
  formatCurrency,
  formatDateTime,
  formatQuantity,
  isFractionalUnit,
  parseDecimalInput,
  roundMoney,
  roundQuantity,
} from '../utils/formatters';

const PAYMENT_METHODS: PaymentMethod[] = [
  'PIX',
  'Dinheiro',
  'Cartão de Débito',
  'Cartão de Crédito',
  'Outros',
];

interface SalesScreenProps {
  onNavigate?: (screen: ScreenId) => void;
}

interface PaymentSplitDraft {
  formaPagamento: PaymentMethod;
  valorInput: string;
}

export const SalesScreen: React.FC<SalesScreenProps> = ({ onNavigate }) => {
  const {
    activeCompany,
    activeTheme,
    companyProducts,
    companySales,
    activeCashSession,
    isCashControlEnabled,
    currentPermissions,
    createSale,
    cancelSale,
  } = useGestao();

  const canOperatePdv = Boolean(currentPermissions.operarPdv);
  const canCancelSale = Boolean(currentPermissions.cancelarVenda);

  const [activeTab, setActiveTab] = useState<'pdv' | 'history'>('pdv');
  const [searchQuery, setSearchQuery] = useState('');
  const [scannerOpen, setScannerOpen] = useState(false);

  const [cart, setCart] = useState<SaleItem[]>([]);
  const [qtyInputs, setQtyInputs] = useState<Record<string, string>>({});
  const [discountInput, setDiscountInput] = useState('0');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('PIX');
  const [isMixedPayment, setIsMixedPayment] = useState(false);
  const [paymentSplits, setPaymentSplits] = useState<PaymentSplitDraft[]>([
    { formaPagamento: 'Dinheiro', valorInput: '' },
    { formaPagamento: 'PIX', valorInput: '' },
  ]);
  const [cashReceivedInput, setCashReceivedInput] = useState('');
  const [feedbackMsg, setFeedbackMsg] = useState<{ type: 'error' | 'success'; text: string } | null>(
    null
  );

  const [receiptSale, setReceiptSale] = useState<Sale | null>(null);
  const [historyFilter, setHistoryFilter] = useState('');

  // Garante isolamento entre estabelecimentos ao trocar de empresa ativa
  useEffect(() => {
    setCart([]);
    setQtyInputs({});
    setDiscountInput('0');
    setIsMixedPayment(false);
    setPaymentSplits([
      { formaPagamento: 'Dinheiro', valorInput: '' },
      { formaPagamento: 'PIX', valorInput: '' },
    ]);
    setCashReceivedInput('');
    setSearchQuery('');
    setFeedbackMsg(null);
    setReceiptSale(null);
  }, [activeCompany.id]);

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return companyProducts
      .filter((p) => p.ativo)
      .filter(
        (p) =>
          !q ||
          p.nome.toLowerCase().includes(q) ||
          p.codigoBarras.toLowerCase().includes(q) ||
          p.codigoAvt.toLowerCase().includes(q) ||
          p.categoria.toLowerCase().includes(q)
      );
  }, [companyProducts, searchQuery]);

  const formatCartInputValue = (qty: number): string => String(roundQuantity(qty)).replace('.', ',');

  const addToCart = (product: Product): boolean => {
    setFeedbackMsg(null);
    if (product.ativo === false) {
      setFeedbackMsg({
        type: 'error',
        text: `"${product.nome}" está inativo e não pode ser vendido no PDV.`,
      });
      return false;
    }

    const availableStock = roundQuantity(product.estoqueAtual);
    if (availableStock <= 0) {
      setFeedbackMsg({
        type: 'error',
        text: `"${product.nome}" está sem estoque disponível.`,
      });
      return false;
    }

    const existing = cart.find((i) => i.productId === product.id);
    if (existing) {
      const step = product.unidade === 'kg' || product.unidade === 'L' ? 0.5 : 1;
      const nextQty = roundQuantity(existing.quantidade + step);
      if (nextQty > availableStock) {
        setFeedbackMsg({
          type: 'error',
          text: `Estoque máximo atingido para "${product.nome}" (${formatQuantity(availableStock, product.unidade)} ${product.unidade}).`,
        });
        return false;
      }
      setCart((prev) =>
        prev.map((i) =>
          i.productId === product.id
            ? {
                ...i,
                quantidade: nextQty,
                subtotal: roundMoney(nextQty * i.precoUnitario),
              }
            : i
        )
      );
      setQtyInputs((prev) => ({
        ...prev,
        [product.id]: formatCartInputValue(nextQty),
      }));
      return true;
    }

    const initialQty = availableStock >= 1 ? 1 : availableStock;
    setCart((prev) => [
      ...prev,
      {
        productId: product.id,
        productName: product.nome,
        codigoBarras: product.codigoBarras || product.codigoAvt,
        unidade: product.unidade,
        quantidade: initialQty,
        precoUnitario: product.precoVenda,
        precoCustoUnitario: product.precoCusto,
        subtotal: roundMoney(initialQty * product.precoVenda),
      },
    ]);
    setQtyInputs((prev) => ({
      ...prev,
      [product.id]: formatCartInputValue(initialQty),
    }));
    return true;
  };

  const updateCartQuantity = (productId: string, delta: number) => {
    setFeedbackMsg(null);
    const product = companyProducts.find((p) => p.id === productId);
    const currentItem = cart.find((i) => i.productId === productId);
    if (!currentItem) return;

    const nextQty = roundQuantity(currentItem.quantidade + delta);
    if (nextQty <= 0) {
      setCart((prev) => prev.filter((item) => item.productId !== productId));
      setQtyInputs((prev) => {
        const next = { ...prev };
        delete next[productId];
        return next;
      });
      return;
    }

    if (product && nextQty > roundQuantity(product.estoqueAtual)) {
      setFeedbackMsg({
        type: 'error',
        text: `Estoque disponível para "${product.nome}": ${formatQuantity(product.estoqueAtual, product.unidade)} ${product.unidade}.`,
      });
      return;
    }

    setCart((prev) =>
      prev.map((item) =>
        item.productId === productId
          ? {
              ...item,
              quantidade: nextQty,
              subtotal: roundMoney(nextQty * item.precoUnitario),
            }
          : item
      )
    );
    setQtyInputs((prev) => ({
      ...prev,
      [productId]: formatCartInputValue(nextQty),
    }));
  };

  const handleCartQuantityInputChange = (productId: string, rawValue: string) => {
    setQtyInputs((prev) => ({ ...prev, [productId]: rawValue }));
    const parsed = parseDecimalInput(rawValue);
    if (!Number.isFinite(parsed) || parsed <= 0) return;

    const nextQty = roundQuantity(parsed);
    if (nextQty <= 0) return;

    const product = companyProducts.find((p) => p.id === productId);
    if (product && nextQty > roundQuantity(product.estoqueAtual)) {
      setFeedbackMsg({
        type: 'error',
        text: `Quantidade acima do estoque de "${product.nome}" (${formatQuantity(product.estoqueAtual, product.unidade)} ${product.unidade}).`,
      });
      return;
    }

    setFeedbackMsg(null);
    setCart((prev) =>
      prev.map((item) =>
        item.productId === productId
          ? {
              ...item,
              quantidade: nextQty,
              subtotal: roundMoney(nextQty * item.precoUnitario),
            }
          : item
      )
    );
  };

  const handleCartQuantityInputBlur = (item: SaleItem) => {
    const raw = qtyInputs[item.productId];
    if (raw === undefined) return;
    const parsed = parseDecimalInput(raw);
    const product = companyProducts.find((p) => p.id === item.productId);
    const maxStock = product ? roundQuantity(product.estoqueAtual) : Number.POSITIVE_INFINITY;

    if (!Number.isFinite(parsed) || parsed <= 0 || roundQuantity(parsed) > maxStock) {
      setQtyInputs((prev) => ({
        ...prev,
        [item.productId]: formatCartInputValue(item.quantidade),
      }));
      return;
    }

    const normalized = roundQuantity(parsed);
    setQtyInputs((prev) => ({
      ...prev,
      [item.productId]: formatCartInputValue(normalized),
    }));
  };

  const handleRemoveCartItem = (productId: string) => {
    setCart((prev) => prev.filter((item) => item.productId !== productId));
    setQtyInputs((prev) => {
      const next = { ...prev };
      delete next[productId];
      return next;
    });
  };

  const handleBarcodeDetected = (code: string) => {
    const cleaned = code.trim().toLowerCase();
    const exactMatch = companyProducts.find(
      (p) =>
        p.codigoBarras.trim().toLowerCase() === cleaned ||
        p.codigoAvt.trim().toLowerCase() === cleaned
    );
    if (exactMatch) {
      const added = addToCart(exactMatch);
      if (added) {
        setSearchQuery('');
        setFeedbackMsg({
          type: 'success',
          text: `Adicionado ao carrinho: ${exactMatch.nome}`,
        });
      }
    } else {
      setSearchQuery(code);
      setFeedbackMsg({
        type: 'error',
        text: `Nenhum produto cadastrado com o código ${code}.`,
      });
    }
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      const exact = companyProducts.find(
        (p) =>
          p.codigoBarras.trim().toLowerCase() === q ||
          p.codigoAvt.trim().toLowerCase() === q
      );
      if (exact) {
        e.preventDefault();
        if (addToCart(exact)) {
          setSearchQuery('');
        }
      }
    }
  };

  const subtotal = useMemo(
    () => roundMoney(cart.reduce((acc, item) => acc + item.subtotal, 0)),
    [cart]
  );
  const rawDiscount = parseDecimalInput(discountInput);
  const parsedDiscount = roundMoney(
    Math.max(0, Number.isFinite(rawDiscount) ? rawDiscount : 0)
  );
  const total = roundMoney(Math.max(0, subtotal - Math.min(parsedDiscount, subtotal)));
  const rawCashReceived = parseDecimalInput(cashReceivedInput);
  const parsedCashReceived = roundMoney(
    Math.max(0, Number.isFinite(rawCashReceived) ? rawCashReceived : 0)
  );

  const parsedSplitsSum = useMemo(() => {
    if (!isMixedPayment) return 0;
    return roundMoney(
      paymentSplits.reduce((acc, s) => {
        const val = parseDecimalInput(s.valorInput);
        return acc + (Number.isFinite(val) && val > 0 ? roundMoney(val) : 0);
      }, 0)
    );
  }, [isMixedPayment, paymentSplits]);

  const remainingMixedAmount = roundMoney(total - parsedSplitsSum);

  const cashDueAmount = useMemo(() => {
    if (!isMixedPayment) {
      return paymentMethod === 'Dinheiro' ? total : 0;
    }
    return roundMoney(
      paymentSplits.reduce((acc, s) => {
        if (s.formaPagamento !== 'Dinheiro') return acc;
        const val = parseDecimalInput(s.valorInput);
        return acc + (Number.isFinite(val) && val > 0 ? roundMoney(val) : 0);
      }, 0)
    );
  }, [isMixedPayment, paymentMethod, paymentSplits, total]);

  const changeAmount =
    cashDueAmount > 0 && parsedCashReceived >= cashDueAmount
      ? roundMoney(parsedCashReceived - cashDueAmount)
      : 0;

  const isSaleBlockedByClosedCash = isCashControlEnabled && !activeCashSession;

  const handleToggleMixedPayment = () => {
    setFeedbackMsg(null);
    if (!isMixedPayment) {
      setPaymentSplits([
        {
          formaPagamento: paymentMethod === 'Dinheiro' ? 'Dinheiro' : paymentMethod,
          valorInput: '',
        },
        {
          formaPagamento: paymentMethod === 'Dinheiro' ? 'PIX' : 'Dinheiro',
          valorInput: '',
        },
      ]);
      setIsMixedPayment(true);
    } else {
      setIsMixedPayment(false);
    }
  };

  const handleFillRemainingInSplit = (index: number) => {
    const otherSum = roundMoney(
      paymentSplits.reduce((acc, s, idx) => {
        if (idx === index) return acc;
        const val = parseDecimalInput(s.valorInput);
        return acc + (Number.isFinite(val) && val > 0 ? roundMoney(val) : 0);
      }, 0)
    );
    const fill = roundMoney(Math.max(0, total - otherSum));
    setPaymentSplits((prev) =>
      prev.map((s, idx) =>
        idx === index ? { ...s, valorInput: fill.toFixed(2).replace('.', ',') } : s
      )
    );
  };

  const handleFinalizeSale = () => {
    setFeedbackMsg(null);
    if (isSaleBlockedByClosedCash) {
      setFeedbackMsg({
        type: 'error',
        text: 'Caixa fechado! Abra uma sessão de caixa em Controle de Caixa antes de finalizar vendas no PDV.',
      });
      return;
    }

    for (const item of cart) {
      const raw = qtyInputs[item.productId];
      if (raw !== undefined) {
        const parsed = parseDecimalInput(raw);
        const product = companyProducts.find((p) => p.id === item.productId);
        if (!Number.isFinite(parsed) || roundQuantity(parsed) <= 0) {
          setFeedbackMsg({
            type: 'error',
            text: `Informe uma quantidade válida maior que zero para "${item.productName}".`,
          });
          return;
        }
        if (product && roundQuantity(parsed) > roundQuantity(product.estoqueAtual)) {
          setFeedbackMsg({
            type: 'error',
            text: `Estoque insuficiente para "${item.productName}" (disponível: ${formatQuantity(product.estoqueAtual, product.unidade)} ${product.unidade}).`,
          });
          return;
        }
      }
    }

    let pagamentosPayload: SalePaymentSplit[] | undefined;
    let primaryMethod: PaymentMethod = paymentMethod;

    if (isMixedPayment) {
      const validSplits: SalePaymentSplit[] = [];
      for (const row of paymentSplits) {
        const parsedVal = parseDecimalInput(row.valorInput);
        if (Number.isFinite(parsedVal) && roundMoney(parsedVal) > 0) {
          validSplits.push({
            formaPagamento: row.formaPagamento,
            valor: roundMoney(parsedVal),
          });
        }
      }
      if (validSplits.length === 0) {
        setFeedbackMsg({
          type: 'error',
          text: 'Informe os valores do pagamento misto antes de finalizar a venda.',
        });
        return;
      }
      const splitSum = roundMoney(validSplits.reduce((acc, s) => acc + s.valor, 0));
      if (splitSum !== total) {
        setFeedbackMsg({
          type: 'error',
          text: `A soma das formas de pagamento (${formatCurrency(splitSum)}) deve ser igual ao total (${formatCurrency(total)}).`,
        });
        return;
      }
      pagamentosPayload = validSplits;
      primaryMethod = [...validSplits].sort((a, b) => b.valor - a.valor)[0].formaPagamento;
    }

    const res = createSale({
      itens: cart,
      desconto: parsedDiscount,
      formaPagamento: primaryMethod,
      pagamentos: pagamentosPayload,
      valorRecebido:
        cashDueAmount > 0 && cashReceivedInput.trim() !== ''
          ? parsedCashReceived
          : undefined,
    });

    if (!res.ok || !res.sale) {
      setFeedbackMsg({ type: 'error', text: res.error || 'Erro ao registrar venda.' });
      return;
    }

    setCart([]);
    setQtyInputs({});
    setDiscountInput('0');
    setIsMixedPayment(false);
    setCashReceivedInput('');
    setReceiptSale(res.sale);
    setFeedbackMsg({
      type: 'success',
      text: `Venda #${res.sale.numero} registrada! Estoque, caixa e financeiro atualizados.`,
    });
  };

  const handleCancelSale = (saleId: string) => {
    const res = cancelSale(saleId);
    if (!res.ok) {
      setFeedbackMsg({
        type: 'error',
        text: res.error || 'Não foi possível estornar a venda.',
      });
      return;
    }
    setFeedbackMsg({
      type: 'success',
      text: 'Venda estornada com sucesso. Estoque e financeiro foram atualizados.',
    });
  };

  const filteredHistory = useMemo(() => {
    const q = historyFilter.trim().toLowerCase();
    return companySales.filter(
      (s) =>
        !q ||
        String(s.numero).includes(q) ||
        formatSalePaymentLabel(s).toLowerCase().includes(q) ||
        s.itens.some((i) => i.productName.toLowerCase().includes(q))
    );
  }, [companySales, historyFilter]);

  return (
    <div className="space-y-5">
      <div className={receiptSale ? 'space-y-5 no-print' : 'space-y-5'}>
      {/* Barra de Status do Caixa no PDV */}
      <div
        className={`p-3.5 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
          activeCashSession
            ? 'bg-[#F4B6C8]/35 border-[#F4B6C8] text-[#5C132E]'
            : isCashControlEnabled
              ? 'bg-amber-50 border-amber-300 text-amber-950'
              : 'bg-white border-[var(--brand-border)] text-[var(--brand-text)]'
        }`}
      >
        <div className="flex items-center gap-2.5 text-xs sm:text-sm min-w-0">
          {activeCashSession ? (
            <Unlock className="w-4 h-4 text-[#7A183D] shrink-0" />
          ) : (
            <Lock className="w-4 h-4 text-amber-700 shrink-0" />
          )}
          <div className="min-w-0">
            {activeCashSession ? (
              <span>
                <strong>Caixa Aberto ({activeCashSession.codigo})</strong> · Operador:{' '}
                {activeCashSession.operadorAbertura}
              </span>
            ) : isCashControlEnabled ? (
              <span>
                <strong>Caixa fechado:</strong> abra uma sessão de caixa antes de finalizar vendas no PDV.
              </span>
            ) : (
              <span>
                <strong>Controle de caixa opcional desativado</strong> · Vendas liberadas sem sessão aberta.
              </span>
            )}
          </div>
        </div>
        {onNavigate && (
          <button
            type="button"
            onClick={() => onNavigate('cash_register')}
            className="w-full sm:w-auto min-h-[44px] sm:min-h-[36px] px-3 rounded-lg border text-xs font-semibold inline-flex items-center justify-center gap-1.5 bg-white hover:bg-slate-50 shrink-0"
            style={{ borderColor: 'var(--brand-border)', color: 'var(--brand-text)' }}
          >
            <Calculator className="w-3.5 h-3.5" style={{ color: 'var(--brand-primary)' }} />
            <span>{activeCashSession ? 'Gerenciar Caixa' : 'Abrir Caixa'}</span>
          </button>
        )}
      </div>
      {/* Sub-navegação PDV vs Histórico */}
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
            onClick={() => setActiveTab('pdv')}
            className={`min-h-[40px] px-3 sm:px-4 py-1.5 rounded-md text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap ${
              activeTab === 'pdv'
                ? 'bg-white text-[var(--brand-text)] shadow-xs'
                : 'text-[var(--brand-muted)] hover:text-[var(--brand-text)]'
            }`}
          >
            Frente de Caixa (PDV)
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('history')}
            className={`min-h-[40px] px-3 sm:px-4 py-1.5 rounded-md text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap ${
              activeTab === 'history'
                ? 'bg-white text-[var(--brand-text)] shadow-xs'
                : 'text-[var(--brand-muted)] hover:text-[var(--brand-text)]'
            }`}
          >
            Histórico de Vendas ({companySales.length})
          </button>
        </div>

        {canOperatePdv && activeTab === 'pdv' && (
          <button
            type="button"
            onClick={() => setScannerOpen(true)}
            className="w-full sm:w-auto min-h-[44px] px-4 py-2 rounded-lg text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 transition-opacity hover:opacity-95 whitespace-nowrap border"
            style={{
              backgroundColor: 'var(--brand-banner-bg)',
              color: 'var(--brand-banner-text)',
              borderColor: 'var(--brand-accent)',
            }}
          >
            <ScanBarcode className="w-4 h-4 shrink-0" />
            <span>Ler Código de Barras</span>
          </button>
        )}
      </div>

      {feedbackMsg && (
        <div
          className={`p-3.5 rounded-xl border text-sm flex items-center justify-between gap-3 ${
            feedbackMsg.type === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-800'
              : 'bg-[var(--brand-soft)] border-[var(--brand-border)] text-[var(--brand-text)]'
          }`}
        >
          <div className="flex items-center gap-2">
            {feedbackMsg.type === 'error' ? (
              <XCircle className="w-4 h-4 text-rose-600 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-[var(--brand-text)] shrink-0" />
            )}
            <span>{feedbackMsg.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedbackMsg(null)}
            className="text-xs font-semibold opacity-75 hover:opacity-100"
          >
            Fechar
          </button>
        </div>
      )}

      {activeTab === 'pdv' ? (
        !canOperatePdv ? (
          <div className="bg-white border border-[var(--brand-border)] rounded-xl p-8 text-center space-y-3">
            <div className="w-12 h-12 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-center mx-auto text-amber-700">
              <Lock className="w-6 h-6" />
            </div>
            <h3 className="font-display text-lg font-bold text-[var(--brand-text)]">
              Operação de PDV Restrita
            </h3>
            <p className="text-sm text-slate-600 max-w-md mx-auto">
              Seu perfil nesta empresa não possui permissão para registrar novas vendas no PDV. Você ainda pode consultar o histórico de vendas na aba ao lado.
            </p>
          </div>
        ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Coluna Esquerda: Busca e Seleção de Produtos */}
          <div className="lg:col-span-7 space-y-4">
            <div className="bg-white border border-[var(--brand-border)] rounded-xl p-4">
              <label htmlFor="pdv-search" className="block text-xs font-semibold text-slate-600 mb-2">
                Buscar por nome, código EAN ou código AVT (Enter adiciona direto)
              </label>
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="pdv-search"
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onKeyDown={handleSearchKeyDown}
                    placeholder="Nome, código EAN-13 ou código AVT..."
                    className="w-full min-h-[44px] pl-10 pr-3 rounded-lg border border-slate-300 text-sm text-[var(--brand-text)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]"
                  />
                </div>
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="min-h-[44px] px-3 rounded-lg border border-slate-300 text-slate-600 hover:bg-slate-50 text-xs font-medium"
                  >
                    Limpar
                  </button>
                )}
              </div>
            </div>

            {/* Grade de Produtos para Toque Rápido */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {filteredProducts.map((product) => {
                const outOfStock = product.estoqueAtual <= 0;
                return (
                  <button
                    key={product.id}
                    type="button"
                    disabled={outOfStock}
                    onClick={() => addToCart(product)}
                    className={`p-4 rounded-xl border text-left transition-colors flex flex-col justify-between gap-2 min-h-[92px] ${
                      outOfStock
                        ? 'bg-slate-50 border-slate-200 opacity-60 cursor-not-allowed'
                        : 'bg-white border-[var(--brand-border)] hover:border-[var(--brand-primary)] active:scale-[0.99]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-sm font-semibold text-[var(--brand-text)] line-clamp-2">
                        {product.nome}
                      </p>
                      <span className="font-mono text-sm font-bold text-[var(--brand-text)] tabular-nums shrink-0">
                        {formatCurrency(product.precoVenda)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-xs text-slate-500 gap-2">
                      <span className="font-mono tabular-nums truncate">
                        {product.codigoBarras
                          ? `${product.codigoAvt} · ${product.codigoBarras}`
                          : product.codigoAvt}
                      </span>
                      <span
                        className={`font-mono tabular-nums ${
                          outOfStock
                            ? 'text-rose-600 font-semibold'
                            : product.estoqueAtual <= product.estoqueMinimo
                            ? 'text-amber-700 font-semibold'
                            : 'text-slate-600'
                        }`}
                      >
                        {outOfStock
                          ? 'Sem estoque'
                          : `${formatQuantity(product.estoqueAtual, product.unidade)} ${product.unidade}`}
                      </span>
                    </div>
                  </button>
                );
              })}
              {filteredProducts.length === 0 && (
                <div className="col-span-full bg-white border border-[var(--brand-border)] rounded-xl p-8 text-center text-sm text-slate-500">
                  Nenhum produto encontrado para a busca atual.
                </div>
              )}
            </div>
          </div>

          {/* Coluna Direita: Carrinho e Fechamento */}
          <div className="lg:col-span-5 bg-white border border-[var(--brand-border)] rounded-xl overflow-hidden lg:sticky lg:top-20">
            <div
              className="px-5 py-4 flex items-center justify-between border-b-2"
              style={{
                backgroundColor: 'var(--brand-banner-bg)',
                color: 'var(--brand-banner-text)',
                borderBottomColor: 'var(--brand-accent)',
              }}
            >
              <div className="flex items-center gap-2">
                <ShoppingCart className="w-5 h-5" />
                <h3 className="font-display text-base font-bold">Carrinho de Venda</h3>
              </div>
              <span
                className="font-mono text-xs tabular-nums"
                style={{ color: 'var(--brand-banner-muted)' }}
              >
                {cart.length} {cart.length === 1 ? 'item' : 'itens'}
              </span>
            </div>

            {cart.length === 0 ? (
              <div className="p-8 text-center text-slate-500 space-y-2">
                <p className="text-sm font-medium text-[var(--brand-text)]">Carrinho vazio</p>
                <p className="text-xs">
                  Toque nos produtos ao lado ou leia um código de barras para iniciar a venda.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
                {cart.map((item) => {
                  const step =
                    item.unidade === 'kg' || item.unidade === 'L' ? 0.1 : 1;
                  const inputValue =
                    qtyInputs[item.productId] !== undefined
                      ? qtyInputs[item.productId]
                      : formatCartInputValue(item.quantidade);
                  const fractional = isFractionalUnit(item.unidade);

                  return (
                    <div key={item.productId} className="p-4 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold text-[var(--brand-text)] truncate">
                            {item.productName}
                          </p>
                          <p className="text-xs text-slate-500 font-mono tabular-nums">
                            {formatCurrency(item.precoUnitario)} / {item.unidade}
                            {fractional && ' · aceita decimal (ex: 0,350)'}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRemoveCartItem(item.productId)}
                          className="w-7 h-7 rounded-md text-slate-400 hover:text-rose-600 flex items-center justify-center shrink-0"
                          aria-label={`Remover ${item.productName}`}
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => updateCartQuantity(item.productId, -step)}
                            className="w-10 h-10 rounded-lg border border-slate-200 flex items-center justify-center text-slate-700 hover:bg-slate-100"
                            aria-label="Diminuir quantidade"
                          >
                            <Minus className="w-4 h-4" />
                          </button>
                          <div className="flex items-center gap-1">
                            <input
                              type="text"
                              inputMode="decimal"
                              aria-label={`Quantidade de ${item.productName}`}
                              value={inputValue}
                              onChange={(e) =>
                                handleCartQuantityInputChange(item.productId, e.target.value)
                              }
                              onBlur={() => handleCartQuantityInputBlur(item)}
                              className="w-20 min-h-[40px] px-2 rounded-lg border border-slate-300 text-center font-mono text-sm font-bold tabular-nums focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]"
                            />
                            <span className="text-xs font-mono text-slate-500 w-7">
                              {item.unidade}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => updateCartQuantity(item.productId, step)}
                            className="w-10 h-10 rounded-lg border border-slate-200 flex items-center justify-center text-slate-700 hover:bg-slate-100"
                            aria-label="Aumentar quantidade"
                          >
                            <Plus className="w-4 h-4" />
                          </button>
                        </div>

                        <div className="text-right shrink-0">
                          <p className="font-mono text-sm font-bold text-[var(--brand-text)] tabular-nums">
                            {formatCurrency(item.subtotal)}
                          </p>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Totais e Pagamento */}
            <div
              className="p-4 sm:p-5 border-t border-[var(--brand-border)] space-y-4"
              style={{ backgroundColor: 'var(--brand-bg)' }}
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Desconto (R$)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={discountInput}
                    onChange={(e) => setDiscountInput(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 bg-white font-mono text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-medium text-slate-600">
                      Forma de Pagamento
                    </label>
                    <button
                      type="button"
                      onClick={handleToggleMixedPayment}
                      className="text-[11px] font-semibold underline"
                      style={{ color: 'var(--brand-primary)' }}
                    >
                      {isMixedPayment ? 'Pagamento único' : 'Pagamento misto'}
                    </button>
                  </div>
                  {!isMixedPayment ? (
                    <select
                      value={paymentMethod}
                      onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
                      className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 bg-white text-sm font-medium text-[var(--brand-text)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]"
                    >
                      {PAYMENT_METHODS.map((pm) => (
                        <option key={pm} value={pm}>
                          {pm}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <div className="min-h-[42px] px-3 rounded-lg border border-slate-300 bg-white text-xs font-semibold flex items-center justify-between text-[var(--brand-text)]">
                      <span>Misto ({paymentSplits.length} formas)</span>
                      <span
                        className={`font-mono tabular-nums ${
                          remainingMixedAmount === 0 ? 'text-[#8B1E47] font-bold' : 'text-amber-700'
                        }`}
                      >
                        {remainingMixedAmount === 0
                          ? 'OK'
                          : `Falta ${formatCurrency(remainingMixedAmount)}`}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {isMixedPayment && (
                <div className="p-3 rounded-lg border border-slate-200 bg-white space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[var(--brand-text)]">
                      Dividir Pagamento (Total: {formatCurrency(total)})
                    </span>
                    {paymentSplits.length < PAYMENT_METHODS.length && (
                      <button
                        type="button"
                        onClick={() =>
                          setPaymentSplits((prev) => [
                            ...prev,
                            { formaPagamento: 'Outros', valorInput: '' },
                          ])
                        }
                        className="text-[11px] font-semibold underline shrink-0"
                        style={{ color: 'var(--brand-primary)' }}
                      >
                        + Adicionar forma
                      </button>
                    )}
                  </div>
                  <div className="space-y-2">
                    {paymentSplits.map((row, idx) => (
                      <div key={idx} className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                        <select
                          value={row.formaPagamento}
                          onChange={(e) =>
                            setPaymentSplits((prev) =>
                              prev.map((r, i) =>
                                i === idx
                                  ? { ...r, formaPagamento: e.target.value as PaymentMethod }
                                  : r
                              )
                            )
                          }
                          className="flex-1 min-w-[120px] min-h-[40px] px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-medium"
                        >
                          {PAYMENT_METHODS.map((pm) => (
                            <option key={pm} value={pm}>
                              {pm}
                            </option>
                          ))}
                        </select>
                        <input
                          type="text"
                          inputMode="decimal"
                          value={row.valorInput}
                          onChange={(e) =>
                            setPaymentSplits((prev) =>
                              prev.map((r, i) =>
                                i === idx ? { ...r, valorInput: e.target.value } : r
                              )
                            )
                          }
                          placeholder="0,00"
                          className="w-24 min-h-[40px] px-2.5 rounded-lg border border-slate-300 font-mono text-xs font-bold tabular-nums"
                        />
                        <button
                          type="button"
                          onClick={() => handleFillRemainingInSplit(idx)}
                          title="Completar restante"
                          className="min-h-[40px] px-2.5 rounded-lg border border-slate-200 text-[11px] font-semibold text-slate-600 hover:bg-slate-50 shrink-0"
                        >
                          Rest.
                        </button>
                        {paymentSplits.length > 2 && (
                          <button
                            type="button"
                            onClick={() =>
                              setPaymentSplits((prev) => prev.filter((_, i) => i !== idx))
                            }
                            className="w-9 h-9 rounded-lg text-slate-400 hover:text-rose-600 flex items-center justify-center shrink-0"
                            aria-label="Remover forma de pagamento"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {cashDueAmount > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Valor Recebido em Dinheiro (R$)
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={cashReceivedInput}
                      onChange={(e) => setCashReceivedInput(e.target.value)}
                      placeholder={cashDueAmount.toFixed(2)}
                      className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 bg-white font-mono text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]"
                    />
                  </div>
                  <div className="flex flex-col justify-end pb-1">
                    <span className="text-xs text-slate-500">Troco calculado</span>
                    <span className="font-mono text-base font-bold text-[var(--brand-text)] tabular-nums">
                      {formatCurrency(changeAmount)}
                    </span>
                  </div>
                </div>
              )}

              <div className="space-y-1.5 pt-2 border-t border-[var(--brand-border)]">
                <div className="flex justify-between text-xs text-slate-600">
                  <span>Subtotal</span>
                  <span className="font-mono tabular-nums">{formatCurrency(subtotal)}</span>
                </div>
                <div className="flex justify-between text-base font-bold text-[var(--brand-text)]">
                  <span>Total a Pagar</span>
                  <span className="font-mono text-xl text-[var(--brand-text)] tabular-nums">
                    {formatCurrency(total)}
                  </span>
                </div>
              </div>

              <div className="flex gap-2">
                {cart.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setCart([]);
                      setQtyInputs({});
                    }}
                    className="min-h-[48px] px-3.5 rounded-xl border border-slate-300 bg-white text-slate-600 hover:text-rose-600 flex items-center justify-center"
                    aria-label="Limpar carrinho"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
                <button
                  type="button"
                  disabled={cart.length === 0 || isSaleBlockedByClosedCash}
                  onClick={handleFinalizeSale}
                  className="flex-1 min-h-[48px] px-5 rounded-xl disabled:bg-slate-300 disabled:text-slate-500 disabled:cursor-not-allowed font-semibold text-sm flex items-center justify-center gap-2 transition-colors"
                  style={
                    cart.length > 0 && !isSaleBlockedByClosedCash
                      ? {
                          backgroundColor: 'var(--brand-primary)',
                          color: 'var(--brand-on-primary)',
                        }
                      : undefined
                  }
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>
                    {isSaleBlockedByClosedCash ? 'Abra o Caixa para Vender' : 'Finalizar Venda'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
        )
      ) : (
        /* Aba Histórico de Vendas */
        <div className="bg-white border border-[var(--brand-border)] rounded-xl overflow-hidden">
          <div className="p-4 border-b border-[var(--brand-border)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={historyFilter}
                onChange={(e) => setHistoryFilter(e.target.value)}
                placeholder="Buscar por número do cupom, produto ou pagamento..."
                className="w-full min-h-[42px] pl-10 pr-3 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]"
              />
            </div>
          </div>

          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr
                  className="border-b border-[var(--brand-border)] text-xs font-semibold text-slate-600"
                  style={{ backgroundColor: 'var(--brand-bg)' }}
                >
                  <th className="py-3 px-4">Cupom</th>
                  <th className="py-3 px-4">Data / Hora</th>
                  <th className="py-3 px-4">Pagamento</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Total</th>
                  <th className="py-3 px-4 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredHistory.map((sale) => (
                  <tr key={sale.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-mono font-bold text-[var(--brand-text)] tabular-nums">
                      #{sale.numero}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-600 tabular-nums">
                      {formatDateTime(sale.createdAt)}
                    </td>
                    <td className="py-3 px-4 text-slate-700">{formatSalePaymentLabel(sale)}</td>
                    <td className="py-3 px-4">
                      <span
                        className={`text-xs font-semibold ${
                          sale.status === 'CONCLUIDA'
                            ? 'inline-block px-2 py-0.5 rounded bg-[#F4B6C8]/40 border border-[#F4B6C8] text-[#5C132E]'
                            : 'text-rose-600'
                        }`}
                      >
                        {sale.status === 'CONCLUIDA' ? 'Concluída' : 'Cancelada'}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right font-mono font-bold text-[var(--brand-text)] tabular-nums">
                      {formatCurrency(sale.total)}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setReceiptSale(sale)}
                          className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 text-xs font-medium text-[var(--brand-text)] hover:border-[var(--brand-primary)] flex items-center gap-1"
                        >
                          <Receipt className="w-3.5 h-3.5 text-[var(--brand-text)]" />
                          <span>Cupom</span>
                        </button>
                        {sale.status === 'CONCLUIDA' && canCancelSale && (
                          <button
                            type="button"
                            onClick={() => handleCancelSale(sale.id)}
                            className="min-h-[36px] px-2.5 rounded-lg border border-rose-200 text-xs font-medium text-rose-700 hover:bg-rose-50"
                          >
                            Estornar
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
                {filteredHistory.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-sm text-slate-500">
                      Nenhuma venda encontrada para o filtro informado.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="md:hidden divide-y divide-slate-200">
            {filteredHistory.map((sale) => (
              <div key={sale.id} className="p-4 space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-sm font-bold text-[var(--brand-text)] tabular-nums">
                        #{sale.numero}
                      </span>
                      <span
                        className={`text-[11px] font-semibold ${
                          sale.status === 'CONCLUIDA'
                            ? 'px-2 py-0.5 rounded bg-[#F4B6C8]/40 border border-[#F4B6C8] text-[#5C132E]'
                            : 'text-rose-600'
                        }`}
                      >
                        {sale.status === 'CONCLUIDA' ? 'Concluída' : 'Cancelada'}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 mt-0.5 truncate">
                      {formatSalePaymentLabel(sale)}
                    </p>
                    <p className="text-[11px] font-mono text-slate-400 tabular-nums">
                      {formatDateTime(sale.createdAt)}
                    </p>
                  </div>
                  <span className="font-mono text-base font-bold text-[var(--brand-text)] tabular-nums shrink-0">
                    {formatCurrency(sale.total)}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setReceiptSale(sale)}
                    className="flex-1 min-h-[44px] px-3 rounded-lg border border-slate-300 text-xs font-semibold text-[var(--brand-text)] hover:bg-slate-50 flex items-center justify-center gap-1.5"
                  >
                    <Receipt className="w-4 h-4" />
                    <span>Ver Cupom</span>
                  </button>
                  {sale.status === 'CONCLUIDA' && canCancelSale && (
                    <button
                      type="button"
                      onClick={() => handleCancelSale(sale.id)}
                      className="min-h-[44px] px-3.5 rounded-lg border border-rose-200 text-xs font-semibold text-rose-700 hover:bg-rose-50"
                    >
                      Estornar
                    </button>
                  )}
                </div>
              </div>
            ))}
            {filteredHistory.length === 0 && (
              <div className="p-8 text-center text-sm text-slate-500">
                Nenhuma venda encontrada para o filtro informado.
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modal de Leitor de Código de Barras */}
      <BarcodeScannerModal
        isOpen={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onDetected={handleBarcodeDetected}
        sampleProducts={companyProducts.filter((p) => p.ativo !== false && p.estoqueAtual > 0)}
      />
      </div>

      {/* Modal Cupom Não-Fiscal */}
      {receiptSale && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full sm:max-w-sm bg-white rounded-t-2xl sm:rounded-xl border border-[var(--brand-border)] overflow-hidden shadow-xl max-h-[92dvh] flex flex-col">
            <div
              className="px-5 py-4 border-b-2 flex items-center justify-between no-print shrink-0"
              style={{
                backgroundColor: 'var(--brand-banner-bg)',
                color: 'var(--brand-banner-text)',
                borderBottomColor: 'var(--brand-accent)',
              }}
            >
              <span className="font-display text-sm font-bold">
                Comprovante da Venda #{receiptSale.numero}
              </span>
              <button
                type="button"
                onClick={() => setReceiptSale(null)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg hover:bg-black/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 font-mono text-xs text-[var(--brand-text)] space-y-3 overflow-y-auto">
              <div className="text-center border-b border-dashed border-slate-300 pb-3">
                {activeTheme.logoUrl && (
                  <img
                    src={activeTheme.logoUrl}
                    alt={activeTheme.nomeComercial}
                    referrerPolicy="no-referrer"
                    className="h-10 w-auto mx-auto mb-2 object-contain rounded"
                  />
                )}
                <p className="font-bold text-sm">{activeTheme.nomeComercial}</p>
                <p className="text-slate-600">{activeCompany.razaoSocial}</p>
                <p className="text-slate-600">CNPJ: {activeCompany.cnpj}</p>
                <p className="text-slate-500 mt-1">
                  CUPOM NÃO-FISCAL #{receiptSale.numero}
                </p>
                <p className="text-slate-500">{formatDateTime(receiptSale.createdAt)}</p>
              </div>

              <div className="space-y-1.5 border-b border-dashed border-slate-300 pb-3">
                {receiptSale.itens.map((item) => (
                  <div key={item.productId} className="flex justify-between gap-2">
                    <span className="truncate">
                      {formatQuantity(item.quantidade, item.unidade)} {item.unidade} ×{' '}
                      {item.productName}
                    </span>
                    <span className="tabular-nums shrink-0">{formatCurrency(item.subtotal)}</span>
                  </div>
                ))}
              </div>

              <div className="space-y-1">
                <div className="flex justify-between">
                  <span>Subtotal:</span>
                  <span className="tabular-nums">{formatCurrency(receiptSale.subtotal)}</span>
                </div>
                {receiptSale.desconto > 0 && (
                  <div className="flex justify-between text-rose-700">
                    <span>Desconto:</span>
                    <span className="tabular-nums">-{formatCurrency(receiptSale.desconto)}</span>
                  </div>
                )}
                <div className="flex justify-between text-sm font-bold pt-1">
                  <span>TOTAL:</span>
                  <span className="tabular-nums">{formatCurrency(receiptSale.total)}</span>
                </div>
                <div className="flex justify-between text-slate-600 pt-1">
                  <span>Pagamento:</span>
                  <span>{formatSalePaymentLabel(receiptSale)}</span>
                </div>
                {receiptSale.pagamentos && receiptSale.pagamentos.length > 1 && (
                  <div className="space-y-0.5 pl-2 border-l-2 border-slate-200 text-[11px] text-slate-600">
                    {receiptSale.pagamentos.map((sp) => (
                      <div key={sp.formaPagamento} className="flex justify-between">
                        <span>{sp.formaPagamento}:</span>
                        <span className="tabular-nums">{formatCurrency(sp.valor)}</span>
                      </div>
                    ))}
                  </div>
                )}
                {receiptSale.troco !== undefined && (
                  <div className="flex justify-between text-slate-600">
                    <span>Troco:</span>
                    <span className="tabular-nums">{formatCurrency(receiptSale.troco)}</span>
                  </div>
                )}
              </div>
            </div>

            <div
              className="p-4 border-t border-[var(--brand-border)] flex gap-2 no-print"
              style={{ backgroundColor: 'var(--brand-bg)' }}
            >
              <button
                type="button"
                onClick={() => window.print()}
                className="flex-1 min-h-[44px] rounded-lg border border-slate-300 bg-white text-xs font-semibold text-[var(--brand-text)] flex items-center justify-center gap-1.5 hover:bg-slate-50"
              >
                <Printer className="w-4 h-4" />
                <span>Imprimir</span>
              </button>
              <button
                type="button"
                onClick={() => setReceiptSale(null)}
                className="flex-1 min-h-[44px] rounded-lg text-xs font-semibold transition-opacity hover:opacity-95"
                style={{
                  backgroundColor: 'var(--brand-primary)',
                  color: 'var(--brand-on-primary)',
                }}
              >
                Concluir
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
