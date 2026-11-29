import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Building2,
  Calculator,
  ChevronDown,
  Download,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  Plus,
  ShoppingCart,
  UserCheck,
  Wallet,
  X,
} from 'lucide-react';
import { useGestao } from '../context/GestaoContext';
import { ScreenId, UserRole } from '../types/domain';

interface LayoutProps {
  activeScreen: ScreenId;
  onNavigate: (screen: ScreenId) => void;
  children: React.ReactNode;
}

const NAV_ITEMS: { id: ScreenId; label: string; shortLabel: string; icon: React.ElementType }[] = [
  { id: 'dashboard', label: 'Painel Geral', shortLabel: 'Painel', icon: LayoutDashboard },
  { id: 'sales', label: 'Vendas / PDV', shortLabel: 'Vendas', icon: ShoppingCart },
  { id: 'products', label: 'Produtos & Estoque', shortLabel: 'Produtos', icon: Package },
  { id: 'finance', label: 'Despesas & Receitas', shortLabel: 'Financeiro', icon: Wallet },
  { id: 'cash_register', label: 'Controle de Caixa', shortLabel: 'Caixa', icon: Calculator },
  { id: 'reports', label: 'Relatórios Financeiros', shortLabel: 'Relatórios', icon: BarChart3 },
  { id: 'companies', label: 'Cadastro de Empresas', shortLabel: 'Empresas', icon: Building2 },
];

function formatRoleBadge(role?: UserRole | null): string {
  if (role === 'ADMIN') return 'Proprietário';
  if (role === 'GERENTE') return 'Gerente';
  if (role === 'OPERADOR_CAIXA') return 'Funcionário';
  return 'Usuário';
}

export const Layout: React.FC<LayoutProps> = ({ activeScreen, onNavigate, children }) => {
  const {
    activeCompany,
    activeTheme,
    allowedCompanies,
    currentUser,
    currentMembership,
    currentPermissions,
    persistenceError,
    clearPersistenceError,
    exportBackup,
    setActiveCompany,
    logout,
  } = useGestao();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [logoLoadError, setLogoLoadError] = useState(false);
  const [switchError, setSwitchError] = useState<string | null>(null);

  useEffect(() => {
    setLogoLoadError(false);
  }, [activeTheme.logoUrl, activeCompany.id]);

  const visibleNavItems = NAV_ITEMS.filter((item) => {
    if (item.id === 'reports' && !currentPermissions.verRelatorios) return false;
    return true;
  });

  const currentNav = visibleNavItems.find((n) => n.id === activeScreen) || visibleNavItems[0] || NAV_ITEMS[0];
  const showCustomLogo = Boolean(activeTheme.logoUrl) && !logoLoadError;
  const companyInitials = (activeTheme.nomeComercial || activeCompany.nomeFantasia || 'AV')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() || '')
    .join('');

  const handleCompanyChange = (targetCompanyId: string) => {
    setSwitchError(null);
    const res = setActiveCompany(targetCompanyId);
    if (!res.ok) {
      setSwitchError(res.error || 'Não foi possível alternar de empresa.');
    }
  };

  return (
    <div
      className="min-h-screen flex transition-colors duration-200"
      style={{
        backgroundColor: 'var(--brand-bg)',
        color: 'var(--brand-text)',
      }}
    >
      {/* Sidebar Desktop */}
      <aside
        className="no-print hidden lg:flex lg:flex-col lg:w-64 lg:fixed lg:inset-y-0 border-r transition-colors duration-200"
        style={{
          backgroundColor: 'var(--brand-sidebar-bg)',
          color: 'var(--brand-sidebar-text)',
          borderColor: 'var(--brand-sidebar-border)',
        }}
      >
        {/* Marca Principal da Plataforma (AVANTY GESTÃO sempre preservada) */}
        <div
          className="h-16 px-5 flex items-center gap-3 border-b shrink-0"
          style={{ borderColor: 'var(--brand-sidebar-border)' }}
        >
          <div
            className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
            style={{
              backgroundColor: 'var(--brand-primary)',
              color: 'var(--brand-on-primary)',
            }}
          >
            <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2.2">
              <path d="M4 18L10 6l4 8 3-4 3 8" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </div>
          <div className="min-w-0">
            <span className="font-display text-base font-bold tracking-tight whitespace-nowrap block">
              AVANTY GESTÃO
            </span>
          </div>
        </div>

        {/* Unidade Ativa com Identidade Visual Individual + Seletor */}
        <div
          className="p-4 border-b space-y-2.5"
          style={{ borderColor: 'var(--brand-sidebar-border)' }}
        >
          <div className="flex items-center gap-2.5">
            {showCustomLogo && (
              <div
                className="h-10 max-w-[96px] rounded-lg flex items-center justify-center overflow-hidden shrink-0 border bg-white px-1.5"
                style={{ borderColor: 'var(--brand-accent)' }}
              >
                <img
                  src={activeTheme.logoUrl}
                  alt={activeTheme.nomeComercial}
                  referrerPolicy="no-referrer"
                  onError={() => setLogoLoadError(true)}
                  className="h-8 w-auto max-w-full object-contain"
                />
              </div>
            )}
            <div className="min-w-0 flex-1">
              <span
                className="block text-[11px] font-medium"
                style={{ color: 'var(--brand-sidebar-muted)' }}
              >
                Unidade em operação
              </span>
              <p className="text-xs font-bold truncate">{activeTheme.nomeComercial}</p>
            </div>
          </div>

          <div className="relative">
            <select
              id="desktop-company-select"
              value={activeCompany.id}
              onChange={(e) => handleCompanyChange(e.target.value)}
              aria-label="Selecionar empresa ativa"
              className="w-full appearance-none border rounded-lg pl-3 pr-8 py-2 text-xs font-medium focus:outline-none cursor-pointer truncate"
              style={{
                backgroundColor: 'var(--brand-sidebar-control)',
                borderColor: 'var(--brand-sidebar-border)',
                color: 'var(--brand-sidebar-text)',
              }}
            >
              {allowedCompanies.map((c) => (
                <option
                  key={c.id}
                  value={c.id}
                  style={{
                    backgroundColor: activeTheme.sidebarBg,
                    color: activeTheme.sidebarText,
                  }}
                >
                  {c.branding?.nomeComercial || c.nomeFantasia}
                </option>
              ))}
            </select>
            <ChevronDown
              className="w-4 h-4 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
              style={{ color: 'var(--brand-sidebar-muted)' }}
            />
          </div>
          {switchError && (
            <p className="text-[11px] text-rose-400 leading-tight">{switchError}</p>
          )}
        </div>

        {/* Navegação Principal */}
        <nav className="flex-1 p-3 space-y-1 overflow-y-auto" aria-label="Menu principal">
          {visibleNavItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeScreen === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(item.id)}
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-lg flex items-center gap-3 text-sm font-medium transition-colors text-left whitespace-nowrap hover:opacity-90"
                style={
                  isActive
                    ? {
                        backgroundColor: 'var(--brand-primary)',
                        color: 'var(--brand-on-primary)',
                        fontWeight: 600,
                      }
                    : {
                        color: 'var(--brand-sidebar-text)',
                      }
                }
              >
                <Icon
                  className="w-4 h-4 shrink-0"
                  style={{
                    color: isActive
                      ? 'var(--brand-on-primary)'
                      : activeTheme.isLightTheme
                      ? 'var(--brand-text)'
                      : 'var(--brand-accent)',
                  }}
                />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Usuário Autenticado + Rodapé da Sidebar */}
        <div
          className="p-4 border-t text-xs space-y-3"
          style={{
            borderColor: 'var(--brand-sidebar-border)',
            color: 'var(--brand-sidebar-muted)',
          }}
        >
          {currentUser && (
            <div
              className="p-2.5 rounded-lg border space-y-2"
              style={{
                backgroundColor: 'var(--brand-sidebar-control)',
                borderColor: 'var(--brand-sidebar-border)',
              }}
            >
              <div className="flex items-center gap-2 min-w-0">
                <UserCheck
                  className="w-4 h-4 shrink-0"
                  style={{ color: 'var(--brand-accent)' }}
                />
                <div className="min-w-0 flex-1">
                  <p
                    className="text-xs font-bold truncate"
                    style={{ color: 'var(--brand-sidebar-text)' }}
                  >
                    {currentUser.nome}
                  </p>
                  <p className="text-[11px] truncate">{formatRoleBadge(currentMembership?.papel)}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={logout}
                className="w-full min-h-[36px] px-2.5 rounded-md border text-[11px] font-semibold flex items-center justify-center gap-1.5 hover:opacity-90"
                style={{
                  borderColor: 'var(--brand-sidebar-border)',
                  color: 'var(--brand-sidebar-text)',
                }}
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Trocar Usuário / Sair</span>
              </button>
            </div>
          )}

          <div>
            <div className="flex items-center gap-2">
              <span
                className="w-2 h-2 rounded-full shrink-0"
                style={{ backgroundColor: 'var(--brand-accent)' }}
                aria-hidden="true"
              />
              <p className="truncate font-medium" style={{ color: 'var(--brand-sidebar-text)' }}>
                {activeCompany.cnpj}
              </p>
            </div>
            <p className="truncate mt-0.5 pl-4">{activeCompany.cidadeUf}</p>
          </div>
        </div>
      </aside>

      {/* Área Principal */}
      <div className="flex-1 flex flex-col lg:pl-64 min-w-0">
        {/* Top Bar (Desktop 64px / Mobile 52px) */}
        <header
          className="no-print sticky top-0 z-30 h-[56px] lg:h-16 bg-white/95 backdrop-blur-md border-b px-3 sm:px-4 lg:px-8 flex items-center justify-between gap-2 sm:gap-4"
          style={{ borderColor: 'var(--brand-border)' }}
        >
          {/* Esquerda: Logotipo da Empresa (ou Nome quando sem logo) + Título da Tela */}
          <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
            {showCustomLogo ? (
              <div
                className="h-8 sm:h-9 lg:h-10 max-w-[96px] sm:max-w-[140px] rounded-lg flex items-center justify-center shrink-0 overflow-hidden border bg-white px-1.5"
                style={{ borderColor: 'var(--brand-accent)' }}
              >
                <img
                  src={activeTheme.logoUrl}
                  alt={activeTheme.nomeComercial}
                  referrerPolicy="no-referrer"
                  onError={() => setLogoLoadError(true)}
                  className="h-6 sm:h-7 lg:h-8 w-auto max-w-full object-contain"
                />
              </div>
            ) : (
              <div
                className="lg:hidden px-2 py-1 rounded-md border text-[11px] font-bold truncate max-w-[100px] sm:max-w-[130px] shrink-0"
                style={{
                  backgroundColor: 'var(--brand-soft)',
                  color: 'var(--brand-text)',
                  borderColor: 'var(--brand-accent)',
                }}
              >
                {activeTheme.nomeComercial}
              </div>
            )}
            <div className="min-w-0">
              <h1
                className="font-display text-sm sm:text-lg font-bold truncate"
                style={{ color: 'var(--brand-text)' }}
              >
                {currentNav.label}
              </h1>
            </div>
          </div>

          {/* Centro (Desktop): Nome da Empresa + CNPJ */}
          <div
            className="hidden md:flex items-center gap-2 text-xs min-w-0"
            style={{ color: 'var(--brand-muted)' }}
          >
            <span
              className="truncate max-w-[260px] font-semibold"
              style={{ color: 'var(--brand-text)' }}
            >
              {activeTheme.nomeComercial}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums shrink-0">{activeCompany.cnpj}</span>
          </div>

          {/* Direita: Usuário + Ação Primária */}
          <div className="flex items-center gap-2 shrink-0">
            {currentUser && (
              <div className="hidden sm:flex items-center gap-2 px-2.5 py-1 rounded-lg border text-xs" style={{ borderColor: 'var(--brand-border)' }}>
                <span className="font-semibold truncate max-w-[120px]">{currentUser.nome}</span>
                <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-slate-100 text-slate-700">
                  {formatRoleBadge(currentMembership?.papel)}
                </span>
              </div>
            )}
            {activeScreen !== 'sales' && currentPermissions.operarPdv ? (
              <button
                type="button"
                onClick={() => onNavigate('sales')}
                className="min-h-[40px] sm:min-h-[42px] px-2.5 sm:px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold flex items-center gap-1.5 transition-opacity hover:opacity-90 whitespace-nowrap shrink-0"
                style={{
                  backgroundColor: 'var(--brand-primary)',
                  color: 'var(--brand-on-primary)',
                }}
              >
                <Plus className="w-4 h-4 shrink-0" />
                <span>Nova Venda</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onNavigate('products')}
                className="min-h-[40px] sm:min-h-[42px] px-2.5 sm:px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold flex items-center gap-1.5 transition-opacity hover:opacity-90 whitespace-nowrap shrink-0 border"
                style={{
                  backgroundColor: 'var(--brand-sidebar-bg)',
                  color: 'var(--brand-sidebar-text)',
                  borderColor: 'var(--brand-border)',
                }}
              >
                <Package className="w-4 h-4 shrink-0" />
                <span>Ver Estoque</span>
              </button>
            )}
          </div>
        </header>

        {/* Conteúdo da Tela */}
        <main className="flex-1 px-3 py-4 sm:p-6 lg:p-8 pb-[calc(5.25rem+env(safe-area-inset-bottom,0px))] lg:pb-10 max-w-7xl w-full mx-auto overflow-x-clip">
          {persistenceError && (
            <div
              role="alert"
              className="no-print mb-5 p-4 rounded-xl border border-rose-300 bg-rose-50 text-rose-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="flex items-start gap-2.5 min-w-0">
                <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
                <div className="text-xs sm:text-sm space-y-0.5">
                  <p className="font-bold">Erro ao salvar dados no navegador</p>
                  <p className="text-rose-800">{persistenceError}</p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {currentPermissions.gerenciarEmpresaConfig && (
                  <button
                    type="button"
                    onClick={exportBackup}
                    className="min-h-[38px] px-3 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-xs font-semibold flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Exportar Backup</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={clearPersistenceError}
                  className="min-h-[38px] px-2.5 rounded-lg border border-rose-300 text-xs font-semibold text-rose-800 hover:bg-rose-100"
                >
                  Fechar
                </button>
              </div>
            </div>
          )}
          {children}
        </main>
      </div>

      {/* Barra Inferior Fixa Android / Mobile (60px) */}
      <nav
        className="no-print lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t pb-safe"
        style={{ borderColor: 'var(--brand-border)' }}
        aria-label="Navegação inferior móvel"
      >
        <div className="grid grid-cols-5 h-[60px]">
          {NAV_ITEMS.slice(0, 4).map((item) => {
            const Icon = item.icon;
            const isActive = activeScreen === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onNavigate(item.id);
                }}
                className="flex flex-col items-center justify-center min-h-[44px] min-w-0 px-0.5 transition-colors"
                style={{
                  color: isActive
                    ? activeTheme.isLightTheme
                      ? 'var(--brand-text)'
                      : 'var(--brand-primary)'
                    : 'var(--brand-muted)',
                }}
              >
                <Icon
                  className="w-5 h-5"
                  style={
                    isActive
                      ? {
                          color: activeTheme.isLightTheme
                            ? 'var(--brand-text)'
                            : 'var(--brand-primary)',
                        }
                      : undefined
                  }
                />
                <span
                  className={`text-[10px] mt-1 whitespace-nowrap truncate max-w-full ${
                    isActive ? 'font-bold' : 'font-medium'
                  }`}
                >
                  {item.shortLabel}
                </span>
                {isActive && (
                  <span
                    className="w-4 h-0.5 rounded-full mt-0.5"
                    style={{ backgroundColor: 'var(--brand-accent)' }}
                    aria-hidden="true"
                  />
                )}
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            className="flex flex-col items-center justify-center min-h-[44px] transition-colors"
            style={{
              color:
                activeScreen === 'cash_register' ||
                activeScreen === 'reports' ||
                activeScreen === 'companies' ||
                mobileMenuOpen
                  ? activeTheme.isLightTheme
                    ? 'var(--brand-text)'
                    : 'var(--brand-primary)'
                  : 'var(--brand-muted)',
            }}
          >
            <Menu className="w-5 h-5" />
            <span className="text-[10px] font-medium mt-1 whitespace-nowrap">Mais</span>
          </button>
        </div>
      </nav>

      {/* Bottom Sheet Mobile para Relatórios, Empresas e Troca de Loja */}
      {mobileMenuOpen && (
        <div
          className="no-print lg:hidden fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-end"
          onClick={() => setMobileMenuOpen(false)}
        >
          <div
            className="w-full bg-white rounded-t-3xl p-5 pb-[calc(2rem+env(safe-area-inset-bottom,0px))] space-y-5 border-t max-h-[88dvh] overflow-y-auto"
            style={{ borderColor: 'var(--brand-border)', color: 'var(--brand-text)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-10 h-1.5 bg-slate-300 rounded-full mx-auto" />

            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5 min-w-0">
                {showCustomLogo ? (
                  <div
                    className="h-10 max-w-[110px] rounded-lg flex items-center justify-center overflow-hidden border bg-white px-1.5 shrink-0"
                    style={{ borderColor: 'var(--brand-accent)' }}
                  >
                    <img
                      src={activeTheme.logoUrl}
                      alt={activeTheme.nomeComercial}
                      referrerPolicy="no-referrer"
                      onError={() => setLogoLoadError(true)}
                      className="h-8 w-auto max-w-full object-contain"
                    />
                  </div>
                ) : (
                  <div
                    className="w-9 h-9 rounded-lg flex items-center justify-center border shrink-0"
                    style={{
                      backgroundColor: 'var(--brand-soft)',
                      borderColor: 'var(--brand-accent)',
                    }}
                  >
                    <span className="font-display text-xs font-bold">{companyInitials}</span>
                  </div>
                )}
                <div className="min-w-0">
                  <p className="font-display text-base font-bold truncate">AVANTY GESTÃO</p>
                  <p className="text-xs truncate" style={{ color: 'var(--brand-muted)' }}>
                    {activeTheme.nomeComercial}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg hover:bg-slate-100"
                aria-label="Fechar menu"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div>
              <label
                htmlFor="mobile-company-select"
                className="block text-xs font-medium mb-1.5"
                style={{ color: 'var(--brand-muted)' }}
              >
                Trocar unidade / empresa ativa
              </label>
              <select
                id="mobile-company-select"
                value={activeCompany.id}
                onChange={(e) => handleCompanyChange(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-xl border text-sm font-medium"
                style={{
                  backgroundColor: 'var(--brand-bg)',
                  borderColor: 'var(--brand-border)',
                  color: 'var(--brand-text)',
                }}
              >
                {allowedCompanies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.branding?.nomeComercial || c.nomeFantasia}
                  </option>
                ))}
              </select>
            </div>

            {currentUser && (
              <div
                className="p-3 rounded-xl border flex items-center justify-between gap-2"
                style={{
                  backgroundColor: 'var(--brand-bg)',
                  borderColor: 'var(--brand-border)',
                }}
              >
                <div className="min-w-0">
                  <p className="text-xs font-bold truncate">{currentUser.nome}</p>
                  <p className="text-[11px]" style={{ color: 'var(--brand-muted)' }}>
                    {formatRoleBadge(currentMembership?.papel)} · {currentUser.email}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    logout();
                  }}
                  className="shrink-0 min-h-[38px] px-3 rounded-lg border text-xs font-semibold flex items-center gap-1.5"
                  style={{ borderColor: 'var(--brand-border)' }}
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Sair</span>
                </button>
              </div>
            )}

            <div className="space-y-2">
              <button
                type="button"
                onClick={() => {
                  onNavigate('cash_register');
                  setMobileMenuOpen(false);
                }}
                className="w-full min-h-[48px] px-4 rounded-xl flex items-center gap-3 text-sm font-semibold border"
                style={
                  activeScreen === 'cash_register'
                    ? {
                        backgroundColor: 'var(--brand-primary)',
                        color: 'var(--brand-on-primary)',
                        borderColor: 'var(--brand-primary)',
                      }
                    : {
                        backgroundColor: '#FFFFFF',
                        color: 'var(--brand-text)',
                        borderColor: 'var(--brand-border)',
                      }
                }
              >
                <Calculator className="w-5 h-5" />
                <span>Controle de Caixa</span>
              </button>

              {currentPermissions.verRelatorios && (
                <button
                  type="button"
                  onClick={() => {
                    onNavigate('reports');
                    setMobileMenuOpen(false);
                  }}
                  className="w-full min-h-[48px] px-4 rounded-xl flex items-center gap-3 text-sm font-semibold border"
                  style={
                    activeScreen === 'reports'
                      ? {
                          backgroundColor: 'var(--brand-primary)',
                          color: 'var(--brand-on-primary)',
                          borderColor: 'var(--brand-primary)',
                        }
                      : {
                          backgroundColor: '#FFFFFF',
                          color: 'var(--brand-text)',
                          borderColor: 'var(--brand-border)',
                        }
                  }
                >
                  <BarChart3 className="w-5 h-5" />
                  <span>Relatórios Financeiros</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  onNavigate('companies');
                  setMobileMenuOpen(false);
                }}
                className="w-full min-h-[48px] px-4 rounded-xl flex items-center gap-3 text-sm font-semibold border"
                style={
                  activeScreen === 'companies'
                    ? {
                        backgroundColor: 'var(--brand-primary)',
                        color: 'var(--brand-on-primary)',
                        borderColor: 'var(--brand-primary)',
                      }
                    : {
                        backgroundColor: '#FFFFFF',
                        color: 'var(--brand-text)',
                        borderColor: 'var(--brand-border)',
                      }
                }
              >
                <Building2 className="w-5 h-5" />
                <span>Empresa e Equipe</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
