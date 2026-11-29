import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Check,
  Copy,
  KeyRound,
  Lock,
  LogIn,
  Mail,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  UserPlus,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useGestao } from '../context/GestaoContext';
import { CompanyOwnershipMeta, UserAccount, UserRole } from '../types/domain';
import { AVANTY_DEFAULT_BRANDING } from '../utils/theme';

type AuthTab = 'password' | 'pin' | 'first_owner' | 'invite' | 'recover';

function roleLabel(role: UserRole): string {
  if (role === 'ADMIN') return 'Proprietário';
  if (role === 'GERENTE') return 'Gerente';
  return 'Funcionário';
}

export const AuthGateScreen: React.FC = () => {
  const { expirationNotice, clearExpirationNotice, session } = useAuth();
  const {
    db,
    persistenceError,
    clearPersistenceError,
    registerFirstOwner,
    registerCompanyWithFirstOwner,
    loginWithPassword,
    loginWithPin,
    recoverAccessWithRecoveryKey,
    acceptCompanyInvitation,
  } = useGestao();

  const companyOwnershipList = useMemo(() => {
    return db.companies.map((company) => {
      const meta: CompanyOwnershipMeta = db.companyOwnershipByCompany?.[company.id] || {
        companyId: company.id,
        status: 'UNCLAIMED_NEW',
      };
      return { company, meta };
    });
  }, [db.companies, db.companyOwnershipByCompany]);

  const registeredCompanies = useMemo(
    () => companyOwnershipList.filter((item) => item.meta.status === 'OWNER_REGISTERED'),
    [companyOwnershipList]
  );

  const unclaimedCompanies = useMemo(
    () => companyOwnershipList.filter((item) => item.meta.status === 'UNCLAIMED_NEW'),
    [companyOwnershipList]
  );

  const blockedCompanies = useMemo(
    () =>
      companyOwnershipList.filter(
        (item) =>
          item.meta.status === 'LEGACY_PENDING_VALIDATION' ||
          item.meta.status === 'AMBIGUOUS_IDENTITY_LOCKED'
      ),
    [companyOwnershipList]
  );

  const [activeTab, setActiveTab] = useState<AuthTab>(() =>
    registeredCompanies.length > 0 ? 'password' : 'first_owner'
  );
  const [feedback, setFeedback] = useState<{ type: 'error' | 'success'; text: string } | null>(
    null
  );
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Login por E-mail e Senha
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');

  // Acesso Rápido por PIN
  const [pinCompanyId, setPinCompanyId] = useState<string>(
    () => registeredCompanies[0]?.company.id || ''
  );
  const [selectedPinUserId, setSelectedPinUserId] = useState<string>('');
  const [pinValue, setPinValue] = useState('');

  useEffect(() => {
    if (!registeredCompanies.some((c) => c.company.id === pinCompanyId)) {
      setPinCompanyId(registeredCompanies[0]?.company.id || '');
      setSelectedPinUserId('');
    }
  }, [pinCompanyId, registeredCompanies]);

  const pinCompanyMembers = useMemo(() => {
    if (!pinCompanyId) return [];
    const accountsById = new Map<string, UserAccount>(
      (db.userAccounts || []).map((u) => [u.id, u])
    );
    return (db.companyMemberships || [])
      .filter((m) => m.companyId === pinCompanyId && m.ativo)
      .map((membership) => {
        const account = accountsById.get(membership.userId);
        if (!account || !account.ativo) return null;
        return { account, membership };
      })
      .filter((item): item is NonNullable<typeof item> => Boolean(item));
  }, [db.companyMemberships, db.userAccounts, pinCompanyId]);

  useEffect(() => {
    if (
      selectedPinUserId &&
      !pinCompanyMembers.some((item) => item.account.id === selectedPinUserId)
    ) {
      setSelectedPinUserId('');
    }
  }, [pinCompanyMembers, selectedPinUserId]);

  // Primeiro Cadastro do Proprietário
  const [ownerMode, setOwnerMode] = useState<'existing' | 'new_company'>(() =>
    unclaimedCompanies.length > 0 ? 'existing' : 'new_company'
  );
  const [ownerTargetCompanyId, setOwnerTargetCompanyId] = useState<string>(
    () => unclaimedCompanies[0]?.company.id || ''
  );
  const [ownerName, setOwnerName] = useState('');
  const [ownerEmail, setOwnerEmail] = useState('');
  const [ownerPassword, setOwnerPassword] = useState('');
  const [ownerPasswordConfirm, setOwnerPasswordConfirm] = useState('');
  const [ownerPin, setOwnerPin] = useState('');

  // Campos opcionais caso crie nova empresa junto com o primeiro proprietário
  const [newCompFantasia, setNewCompFantasia] = useState('');
  const [newCompRazao, setNewCompRazao] = useState('');
  const [newCompCnpj, setNewCompCnpj] = useState('');
  const [newCompCidadeUf, setNewCompCidadeUf] = useState('');
  const [newCompTelefone, setNewCompTelefone] = useState('');
  const [newCompEndereco, setNewCompEndereco] = useState('');

  useEffect(() => {
    if (unclaimedCompanies.length === 0 && ownerMode === 'existing') {
      setOwnerMode('new_company');
    } else if (
      unclaimedCompanies.length > 0 &&
      !unclaimedCompanies.some((c) => c.company.id === ownerTargetCompanyId)
    ) {
      setOwnerTargetCompanyId(unclaimedCompanies[0].company.id);
    }
  }, [ownerMode, ownerTargetCompanyId, unclaimedCompanies]);

  // Tela intermediária obrigatória de Chave de Recuperação Única após primeiro cadastro
  const [pendingOwnerKeyReveal, setPendingOwnerKeyReveal] = useState<{
    recoveryKey: string;
    email: string;
    password: string;
    companyId: string;
    companyName: string;
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);
  const [confirmedSavedKey, setConfirmedSavedKey] = useState(false);

  // Recuperação de Acesso
  const [recEmail, setRecEmail] = useState('');
  const [recKey, setRecKey] = useState('');
  const [recNewPassword, setRecNewPassword] = useState('');
  const [recNewPin, setRecNewPin] = useState('');

  // Aceite de Convite
  const [inviteTokenInput, setInviteTokenInput] = useState('');
  const [inviteNome, setInviteNome] = useState('');
  const [invitePassword, setInvitePassword] = useState('');
  const [invitePin, setInvitePin] = useState('');

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setIsSubmitting(true);
    try {
      const res = await loginWithPassword(loginEmail, loginPassword);
      if (!res.ok) {
        setFeedback({ type: 'error', text: res.error || 'Falha na autenticação.' });
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handlePinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (!pinCompanyId || !selectedPinUserId) {
      setFeedback({ type: 'error', text: 'Selecione a empresa e o colaborador.' });
      return;
    }
    setIsSubmitting(true);
    try {
      const res = await loginWithPin(pinCompanyId, selectedPinUserId, pinValue);
      setPinValue('');
      if (!res.ok) {
        setFeedback({ type: 'error', text: res.error || 'PIN incorreto.' });
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleOwnerRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    if (ownerPassword !== ownerPasswordConfirm) {
      setFeedback({ type: 'error', text: 'A confirmação da senha não confere.' });
      return;
    }

    setIsSubmitting(true);
    try {
      if (ownerMode === 'existing') {
        if (!ownerTargetCompanyId) {
          setFeedback({ type: 'error', text: 'Selecione uma empresa disponível.' });
          return;
        }
        const targetComp = unclaimedCompanies.find(
          (c) => c.company.id === ownerTargetCompanyId
        )?.company;
        const res = await registerFirstOwner(
          {
            companyId: ownerTargetCompanyId,
            nome: ownerName,
            email: ownerEmail,
            password: ownerPassword,
            pin: ownerPin,
          },
          { deferSession: true }
        );
        if (!res.ok || !res.recoveryKey) {
          setFeedback({
            type: 'error',
            text: res.error || 'Não foi possível concluir o cadastro do proprietário.',
          });
          return;
        }
        setConfirmedSavedKey(false);
        setCopiedKey(false);
        setPendingOwnerKeyReveal({
          recoveryKey: res.recoveryKey,
          email: ownerEmail.trim().toLowerCase(),
          password: ownerPassword,
          companyId: ownerTargetCompanyId,
          companyName: targetComp?.nomeFantasia || 'Empresa Selecionada',
        });
      } else {
        const res = await registerCompanyWithFirstOwner(
          {
            company: {
              nomeFantasia: newCompFantasia.trim(),
              razaoSocial: (newCompRazao || newCompFantasia).trim(),
              cnpj: newCompCnpj.trim() || 'Não informado',
              telefone: newCompTelefone.trim() || 'Não informado',
              endereco: newCompEndereco.trim() || 'Não informado',
              cidadeUf: newCompCidadeUf.trim() || 'Brasil',
              responsavel: ownerName.trim(),
              ativa: true,
              branding: {
                ...AVANTY_DEFAULT_BRANDING,
                nomeComercial: newCompFantasia.trim(),
                colors: { ...AVANTY_DEFAULT_BRANDING.colors },
              },
            },
            owner: {
              nome: ownerName,
              email: ownerEmail,
              password: ownerPassword,
              pin: ownerPin,
            },
          },
          { deferSession: true }
        );
        if (!res.ok || !res.recoveryKey || !res.company) {
          setFeedback({
            type: 'error',
            text: res.error || 'Não foi possível cadastrar a nova empresa.',
          });
          return;
        }
        setConfirmedSavedKey(false);
        setCopiedKey(false);
        setPendingOwnerKeyReveal({
          recoveryKey: res.recoveryKey,
          email: ownerEmail.trim().toLowerCase(),
          password: ownerPassword,
          companyId: res.company.id,
          companyName: res.company.nomeFantasia,
        });
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleConfirmRecoveryKeyAndEnter = async () => {
    if (!pendingOwnerKeyReveal) return;
    setIsSubmitting(true);
    try {
      const res = await loginWithPassword(
        pendingOwnerKeyReveal.email,
        pendingOwnerKeyReveal.password,
        pendingOwnerKeyReveal.companyId
      );
      if (!res.ok) {
        setFeedback({ type: 'error', text: res.error || 'Erro ao iniciar sessão.' });
        return;
      }
      setPendingOwnerKeyReveal(null);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCopyRecoveryKey = async () => {
    if (!pendingOwnerKeyReveal) return;
    try {
      await navigator.clipboard.writeText(pendingOwnerKeyReveal.recoveryKey);
      setCopiedKey(true);
    } catch {
      setCopiedKey(false);
    }
  };

  const handleRecoverSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setIsSubmitting(true);
    try {
      const res = await recoverAccessWithRecoveryKey({
        email: recEmail,
        recoveryKey: recKey,
        newPassword: recNewPassword,
        newPin: recNewPin,
      });
      if (!res.ok) {
        setFeedback({ type: 'error', text: res.error || 'Falha ao validar a chave.' });
        return;
      }
      setFeedback({
        type: 'success',
        text: 'Senha e PIN redefinidos! A chave usada foi invalidada. Entre com sua nova senha.',
      });
      setLoginEmail(recEmail.trim().toLowerCase());
      setLoginPassword('');
      setRecKey('');
      setRecNewPassword('');
      setRecNewPin('');
      setActiveTab('password');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleAcceptInviteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setIsSubmitting(true);
    try {
      const res = await acceptCompanyInvitation({
        token: inviteTokenInput,
        nome: inviteNome.trim() || undefined,
        password: invitePassword,
        pin: invitePin.trim() || undefined,
      });
      if (!res.ok) {
        setFeedback({ type: 'error', text: res.error || 'Não foi possível validar o convite.' });
        return;
      }
      setInviteTokenInput('');
      setInviteNome('');
      setInvitePassword('');
      setInvitePin('');
    } finally {
      setIsSubmitting(false);
    }
  };

  if (pendingOwnerKeyReveal) {
    return (
      <div className="min-h-screen bg-[#0D0D10] text-slate-100 flex items-center justify-center p-3 sm:p-6 overflow-x-clip">
        <div className="w-full max-w-lg rounded-2xl border border-[#D4AF37]/40 bg-[#15151A] shadow-2xl p-5 sm:p-8 space-y-5 sm:space-y-6">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-[#D4AF37]/15 border border-[#D4AF37]/40 flex items-center justify-center text-[#D4AF37] shrink-0">
              <KeyRound className="w-6 h-6" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-widest text-[#D4AF37]">
                AVANTY GESTÃO · SEGURANÇA
              </p>
              <h1 className="text-lg sm:text-xl font-bold text-white">Guarde sua Chave de Recuperação</h1>
            </div>
          </div>

          <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs sm:text-sm text-amber-100 space-y-2">
            <p className="font-bold text-amber-300">
              Esta chave aparece apenas uma única vez e é de uso único.
            </p>
            <p>
              O proprietário da empresa <strong>{pendingOwnerKeyReveal.companyName}</strong> foi
              cadastrado com sucesso. Anote a chave abaixo em local seguro para recuperar seu acesso
              offline caso esqueça a senha.
            </p>
          </div>

          <div className="rounded-xl border border-[#D4AF37]/50 bg-black/50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <code className="font-mono text-sm sm:text-lg font-bold tracking-wider text-[#F3D77A] break-all">
              {pendingOwnerKeyReveal.recoveryKey}
            </code>
            <button
              type="button"
              onClick={handleCopyRecoveryKey}
              className="shrink-0 min-h-[44px] sm:min-h-[40px] px-3 rounded-lg bg-[#D4AF37]/20 hover:bg-[#D4AF37]/30 border border-[#D4AF37]/40 text-xs font-semibold text-[#F3D77A] flex items-center justify-center gap-1.5"
            >
              {copiedKey ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
              <span>{copiedKey ? 'Copiada' : 'Copiar'}</span>
            </button>
          </div>

          <label className="flex items-start gap-2.5 text-xs sm:text-sm text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={confirmedSavedKey}
              onChange={(e) => setConfirmedSavedKey(e.target.checked)}
              className="mt-0.5 rounded border-slate-600 accent-[#D4AF37]"
            />
            <span>Confirmo que anotei e guardei minha Chave de Recuperação com segurança.</span>
          </label>

          <button
            type="button"
            disabled={!confirmedSavedKey || isSubmitting}
            onClick={handleConfirmRecoveryKeyAndEnter}
            className="w-full min-h-[48px] rounded-xl font-bold text-sm bg-[#D4AF37] text-[#111115] hover:bg-[#E2BF4E] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            {isSubmitting ? 'Entrando...' : 'Entrar no AVANTY GESTÃO'}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#0D0D10] text-slate-100 flex flex-col justify-center items-center p-3 sm:p-6 overflow-x-clip">
      <div className="w-full max-w-xl space-y-4 sm:space-y-5">
        {/* Cabeçalho da Marca */}
        <div className="text-center space-y-2">
          <div className="inline-flex items-center gap-2.5 px-3.5 sm:px-4 py-1.5 rounded-full border border-[#D4AF37]/30 bg-[#17171C]">
            <ShieldCheck className="w-4 h-4 text-[#D4AF37] shrink-0" />
            <span className="text-[11px] sm:text-xs font-semibold tracking-widest uppercase text-[#D4AF37]">
              AVANTY GESTÃO · Acesso Seguro
            </span>
          </div>
          <h1 className="font-display text-xl sm:text-3xl font-bold text-white tracking-tight">
            Identificação Individual de Usuários
          </h1>
          <p className="text-xs sm:text-sm text-slate-400">
            Autenticação individual local offline com isolamento por empresa e permissões reais.
          </p>
        </div>

        {/* Alerta de empresas legadas ou com identidade bloqueada */}
        {blockedCompanies.length > 0 && (
          <div className="rounded-xl border border-amber-500/40 bg-amber-950/30 p-4 text-xs text-amber-100 space-y-1.5">
            <div className="flex items-center gap-2 font-bold text-amber-300">
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>Empresas com validação de propriedade pendente ({blockedCompanies.length})</span>
            </div>
            <p className="text-amber-100/90 leading-relaxed">
              Todos os dados operacionais (produtos, vendas, estoque, financeiro e caixa) estão 100%
              preservados. Por segurança, empresas pré-existentes sem proprietário criptográfico ou
              com conflito não permitem reivindicação automática de ADMIN no modo local.
            </p>
            <ul className="list-disc pl-5 text-amber-200/90 space-y-0.5">
              {blockedCompanies.map(({ company, meta }) => (
                <li key={company.id}>
                  <strong>{company.nomeFantasia}</strong> —{' '}
                  {meta.status === 'AMBIGUOUS_IDENTITY_LOCKED'
                    ? meta.ambiguousReason || 'Identidade inconsistente bloqueada.'
                    : 'Aguardando validação formal de propriedade.'}
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Alerta de sessão expirada ou encerrada por inatividade */}
        {expirationNotice && (
          <div
            role="alert"
            className="rounded-xl border border-amber-500/50 bg-amber-950/50 p-4 text-xs sm:text-sm text-amber-100 flex items-start justify-between gap-3"
          >
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold text-amber-300">Sessão Encerrada por Segurança</p>
                <p className="mt-0.5 text-amber-100/90">{expirationNotice}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={clearExpirationNotice}
              className="text-xs font-semibold text-amber-300 underline shrink-0"
            >
              Fechar
            </button>
          </div>
        )}

        {/* Alerta de erro de leitura/gravação no armazenamento local */}
        {persistenceError && (
          <div
            role="alert"
            className="rounded-xl border border-rose-500/50 bg-rose-950/50 p-4 text-xs sm:text-sm text-rose-100 flex items-start justify-between gap-3"
          >
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-rose-300 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold text-rose-300">Erro de Armazenamento Local</p>
                <p className="mt-0.5 text-rose-100/90">{persistenceError}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={clearPersistenceError}
              className="text-xs font-semibold text-rose-300 underline shrink-0"
            >
              Fechar
            </button>
          </div>
        )}

        {/* Cartão Principal */}
        <div className="rounded-2xl border border-slate-800 bg-[#15151A] shadow-2xl overflow-hidden">
          {/* Abas */}
          <div className="grid grid-cols-2 sm:grid-cols-5 border-b border-slate-800 bg-[#111115]">
            <button
              type="button"
              onClick={() => {
                setFeedback(null);
                setActiveTab('password');
              }}
              className={`min-h-[48px] px-3 py-2.5 text-xs font-semibold flex items-center justify-center gap-1.5 border-b-2 transition-colors ${
                activeTab === 'password'
                  ? 'border-[#D4AF37] text-[#F3D77A] bg-[#1A1A21]'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              <LogIn className="w-3.5 h-3.5" />
              <span>E-mail e Senha</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setFeedback(null);
                setActiveTab('pin');
              }}
              className={`min-h-[48px] px-3 py-2.5 text-xs font-semibold flex items-center justify-center gap-1.5 border-b-2 transition-colors ${
                activeTab === 'pin'
                  ? 'border-[#D4AF37] text-[#F3D77A] bg-[#1A1A21]'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              <UserCheck className="w-3.5 h-3.5" />
              <span>PIN Individual</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setFeedback(null);
                setActiveTab('first_owner');
              }}
              className={`min-h-[48px] px-3 py-2.5 text-xs font-semibold flex items-center justify-center gap-1.5 border-b-2 transition-colors ${
                activeTab === 'first_owner'
                  ? 'border-[#D4AF37] text-[#F3D77A] bg-[#1A1A21]'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>1º Proprietário</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setFeedback(null);
                setActiveTab('invite');
              }}
              className={`min-h-[48px] px-3 py-2.5 text-xs font-semibold flex items-center justify-center gap-1.5 border-b-2 transition-colors ${
                activeTab === 'invite'
                  ? 'border-[#D4AF37] text-[#F3D77A] bg-[#1A1A21]'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              <Mail className="w-3.5 h-3.5" />
              <span>Convite</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setFeedback(null);
                setActiveTab('recover');
              }}
              className={`col-span-2 sm:col-span-1 min-h-[48px] px-3 py-2.5 text-xs font-semibold flex items-center justify-center gap-1.5 border-b-2 transition-colors ${
                activeTab === 'recover'
                  ? 'border-[#D4AF37] text-[#F3D77A] bg-[#1A1A21]'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>Recuperar</span>
            </button>
          </div>

          <div className="p-4 sm:p-7 space-y-5">
            {feedback && (
              <div
                role="alert"
                className={`rounded-xl border p-3.5 text-xs sm:text-sm flex items-start gap-2.5 ${
                  feedback.type === 'error'
                    ? 'border-rose-500/40 bg-rose-950/40 text-rose-200'
                    : 'border-[#F4B6C8]/50 bg-[#F4B6C8]/15 text-[#F4B6C8]'
                }`}
              >
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{feedback.text}</span>
              </div>
            )}

            {/* ABA 1: LOGIN POR E-MAIL E SENHA */}
            {activeTab === 'password' && (
              <form onSubmit={handlePasswordSubmit} className="space-y-4">
                {registeredCompanies.length === 0 && (
                  <div className="rounded-xl border border-[#D4AF37]/30 bg-[#D4AF37]/10 p-3.5 text-xs text-[#F3D77A]">
                    Nenhuma empresa possui proprietário cadastrado ainda. Use a aba{' '}
                    <strong>1º Proprietário</strong> para criar o acesso inicial.
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    E-mail do Usuário
                  </label>
                  <input
                    type="email"
                    required
                    autoComplete="username"
                    value={loginEmail}
                    onChange={(e) => setLoginEmail(e.target.value)}
                    placeholder="nome@empresa.com.br"
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#0D0D10] border border-slate-700 text-sm text-white focus:outline-none focus:border-[#D4AF37]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Senha Individual
                  </label>
                  <input
                    type="password"
                    required
                    autoComplete="current-password"
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    placeholder="Digite sua senha"
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#0D0D10] border border-slate-700 text-sm text-white focus:outline-none focus:border-[#D4AF37]"
                  />
                </div>

                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="w-full min-h-[46px] rounded-xl bg-[#D4AF37] hover:bg-[#E2BF4E] text-[#111115] font-bold text-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
                >
                  <Lock className="w-4 h-4" />
                  <span>{isSubmitting ? 'Autenticando...' : 'Entrar com E-mail e Senha'}</span>
                </button>
              </form>
            )}

            {/* ABA 2: ACESSO RÁPIDO POR PIN */}
            {activeTab === 'pin' && (
              <form onSubmit={handlePinSubmit} className="space-y-4">
                {registeredCompanies.length === 0 ? (
                  <div className="rounded-xl border border-slate-700 bg-black/30 p-4 text-xs text-slate-300">
                    Nenhuma empresa liberada para acesso rápido por PIN. Cadastre primeiro o
                    proprietário na aba <strong>1º Proprietário</strong>.
                  </div>
                ) : (
                  <>
                    <div>
                      <label className="block text-xs font-medium text-slate-300 mb-1.5">
                        Empresa
                      </label>
                      <select
                        value={pinCompanyId}
                        onChange={(e) => {
                          setPinCompanyId(e.target.value);
                          setSelectedPinUserId('');
                          setPinValue('');
                        }}
                        className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#0D0D10] border border-slate-700 text-sm text-white focus:outline-none focus:border-[#D4AF37]"
                      >
                        {registeredCompanies.map(({ company }) => (
                          <option key={company.id} value={company.id}>
                            {company.branding?.nomeComercial || company.nomeFantasia}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-300 mb-1.5">
                        Selecione seu Usuário
                      </label>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-48 overflow-y-auto pr-1">
                        {pinCompanyMembers.map(({ account, membership }) => {
                          const selected = selectedPinUserId === account.id;
                          return (
                            <button
                              key={account.id}
                              type="button"
                              onClick={() => {
                                setSelectedPinUserId(account.id);
                                setFeedback(null);
                              }}
                              className={`p-3 rounded-xl border text-left transition-colors ${
                                selected
                                  ? 'border-[#D4AF37] bg-[#D4AF37]/15 text-white'
                                  : 'border-slate-800 bg-[#0D0D10] text-slate-300 hover:border-slate-600'
                              }`}
                            >
                              <p className="text-sm font-semibold truncate">{account.nome}</p>
                              <p className="text-[11px] text-slate-400">
                                {roleLabel(membership.papel)}
                              </p>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-300 mb-1.5">
                        PIN Individual (4 a 6 dígitos)
                      </label>
                      <input
                        type="password"
                        inputMode="numeric"
                        pattern="\d{4,6}"
                        maxLength={6}
                        required
                        value={pinValue}
                        onChange={(e) => setPinValue(e.target.value.replace(/\D/g, '').slice(0, 6))}
                        placeholder="••••"
                        className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#0D0D10] border border-slate-700 text-base tracking-[0.4em] font-mono text-white focus:outline-none focus:border-[#D4AF37]"
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={isSubmitting || !selectedPinUserId || session.isRemoteAuthEnabled}
                      className="w-full min-h-[46px] rounded-xl bg-[#D4AF37] hover:bg-[#E2BF4E] text-[#111115] font-bold text-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
                    >
                      <UserCheck className="w-4 h-4" />
                      <span>{isSubmitting ? 'Validando PIN...' : 'Acessar com PIN Individual'}</span>
                    </button>

                    <p className="text-[11px] text-slate-400 leading-relaxed">
                      O PIN individual é uma conveniência exclusiva para troca rápida de operador no modo offline local e não eleva privilégios nem substitui o Supabase Auth quando conectado.
                    </p>
                  </>
                )}
              </form>
            )}

            {/* ABA 3: PRIMEIRO CADASTRO DO PROPRIETÁRIO */}
            {activeTab === 'first_owner' && (
              <form onSubmit={handleOwnerRegisterSubmit} className="space-y-4">
                <div className="flex flex-wrap gap-2">
                  {unclaimedCompanies.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setOwnerMode('existing')}
                      className={`px-3 py-2 rounded-lg text-xs font-semibold border transition-colors ${
                        ownerMode === 'existing'
                          ? 'border-[#D4AF37] bg-[#D4AF37]/15 text-[#F3D77A]'
                          : 'border-slate-700 text-slate-300'
                      }`}
                    >
                      Empresa Disponível ({unclaimedCompanies.length})
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setOwnerMode('new_company')}
                    className={`px-3 py-2 rounded-lg text-xs font-semibold border transition-colors flex items-center gap-1.5 ${
                      ownerMode === 'new_company'
                        ? 'border-[#D4AF37] bg-[#D4AF37]/15 text-[#F3D77A]'
                        : 'border-slate-700 text-slate-300'
                    }`}
                  >
                    <Building2 className="w-3.5 h-3.5" />
                    <span>Cadastrar Nova Empresa + Proprietário</span>
                  </button>
                </div>

                {ownerMode === 'existing' && unclaimedCompanies.length > 0 ? (
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">
                      Empresa para Vincular Primeiro Proprietário
                    </label>
                    <select
                      value={ownerTargetCompanyId}
                      onChange={(e) => setOwnerTargetCompanyId(e.target.value)}
                      className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#0D0D10] border border-slate-700 text-sm text-white focus:outline-none focus:border-[#D4AF37]"
                    >
                      {unclaimedCompanies.map(({ company }) => (
                        <option key={company.id} value={company.id}>
                          {company.nomeFantasia} ({company.cnpj})
                        </option>
                      ))}
                    </select>
                    <p className="text-[11px] text-slate-400 mt-1">
                      O cadastro inicial do proprietário é bloqueado permanentemente após a primeira
                      confirmação.
                    </p>
                  </div>
                ) : (
                  <div className="rounded-xl border border-slate-800 bg-[#0D0D10] p-3.5 space-y-3">
                    <p className="text-xs font-bold text-[#F3D77A]">Dados da Nova Empresa</p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <input
                        type="text"
                        required
                        value={newCompFantasia}
                        onChange={(e) => setNewCompFantasia(e.target.value)}
                        placeholder="Nome Fantasia *"
                        className="w-full min-h-[40px] px-3 rounded-lg bg-[#15151A] border border-slate-700 text-xs text-white focus:outline-none focus:border-[#D4AF37]"
                      />
                      <input
                        type="text"
                        value={newCompRazao}
                        onChange={(e) => setNewCompRazao(e.target.value)}
                        placeholder="Razão Social"
                        className="w-full min-h-[40px] px-3 rounded-lg bg-[#15151A] border border-slate-700 text-xs text-white focus:outline-none focus:border-[#D4AF37]"
                      />
                      <input
                        type="text"
                        value={newCompCnpj}
                        onChange={(e) => setNewCompCnpj(e.target.value)}
                        placeholder="CNPJ"
                        className="w-full min-h-[40px] px-3 rounded-lg bg-[#15151A] border border-slate-700 text-xs text-white focus:outline-none focus:border-[#D4AF37]"
                      />
                      <input
                        type="text"
                        value={newCompCidadeUf}
                        onChange={(e) => setNewCompCidadeUf(e.target.value)}
                        placeholder="Cidade / UF"
                        className="w-full min-h-[40px] px-3 rounded-lg bg-[#15151A] border border-slate-700 text-xs text-white focus:outline-none focus:border-[#D4AF37]"
                      />
                      <input
                        type="text"
                        value={newCompTelefone}
                        onChange={(e) => setNewCompTelefone(e.target.value)}
                        placeholder="Telefone"
                        className="w-full min-h-[40px] px-3 rounded-lg bg-[#15151A] border border-slate-700 text-xs text-white focus:outline-none focus:border-[#D4AF37]"
                      />
                      <input
                        type="text"
                        value={newCompEndereco}
                        onChange={(e) => setNewCompEndereco(e.target.value)}
                        placeholder="Endereço"
                        className="w-full min-h-[40px] px-3 rounded-lg bg-[#15151A] border border-slate-700 text-xs text-white focus:outline-none focus:border-[#D4AF37]"
                      />
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1">
                      Nome do Proprietário *
                    </label>
                    <input
                      type="text"
                      required
                      minLength={3}
                      value={ownerName}
                      onChange={(e) => setOwnerName(e.target.value)}
                      placeholder="Nome completo"
                      className="w-full min-h-[42px] px-3 rounded-xl bg-[#0D0D10] border border-slate-700 text-sm text-white focus:outline-none focus:border-[#D4AF37]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1">
                      E-mail do Proprietário *
                    </label>
                    <input
                      type="email"
                      required
                      value={ownerEmail}
                      onChange={(e) => setOwnerEmail(e.target.value)}
                      placeholder="dono@empresa.com.br"
                      className="w-full min-h-[42px] px-3 rounded-xl bg-[#0D0D10] border border-slate-700 text-sm text-white focus:outline-none focus:border-[#D4AF37]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1">
                      Senha Forte *
                    </label>
                    <input
                      type="password"
                      required
                      value={ownerPassword}
                      onChange={(e) => setOwnerPassword(e.target.value)}
                      placeholder="Mín. 8 chars (letra+núm)"
                      className="w-full min-h-[42px] px-3 rounded-xl bg-[#0D0D10] border border-slate-700 text-sm text-white focus:outline-none focus:border-[#D4AF37]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1">
                      Confirmar Senha *
                    </label>
                    <input
                      type="password"
                      required
                      value={ownerPasswordConfirm}
                      onChange={(e) => setOwnerPasswordConfirm(e.target.value)}
                      placeholder="Repita a senha"
                      className="w-full min-h-[42px] px-3 rounded-xl bg-[#0D0D10] border border-slate-700 text-sm text-white focus:outline-none focus:border-[#D4AF37]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1">
                      PIN Individual (4-6 díg.) *
                    </label>
                    <input
                      type="password"
                      inputMode="numeric"
                      pattern="\d{4,6}"
                      maxLength={6}
                      required
                      value={ownerPin}
                      onChange={(e) => setOwnerPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="Ex: 4829"
                      className="w-full min-h-[42px] px-3 rounded-xl bg-[#0D0D10] border border-slate-700 text-sm font-mono text-white focus:outline-none focus:border-[#D4AF37]"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="w-full min-h-[46px] rounded-xl bg-[#D4AF37] hover:bg-[#E2BF4E] text-[#111115] font-bold text-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
                >
                  <ShieldCheck className="w-4 h-4" />
                  <span>
                    {isSubmitting ? 'Registrando...' : 'Registrar Primeiro Proprietário'}
                  </span>
                </button>
              </form>
            )}

            {/* ABA 3B: ACEITAR CONVITE DE ACESSO */}
            {activeTab === 'invite' && (
              <form onSubmit={handleAcceptInviteSubmit} className="space-y-4">
                <p className="text-xs text-slate-400 leading-relaxed">
                  Cole o token de convite emitido pelo proprietário da empresa. Convites são validados por hash SHA-256, expiram automaticamente e são de uso único.
                </p>

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">
                    Token do Convite *
                  </label>
                  <input
                    type="text"
                    required
                    value={inviteTokenInput}
                    onChange={(e) => setInviteTokenInput(e.target.value.trim())}
                    placeholder="AVT-INV-..."
                    className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#0D0D10] border border-slate-700 text-sm font-mono text-white focus:outline-none focus:border-[#D4AF37]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">
                    Nome Completo (obrigatório para conta nova)
                  </label>
                  <input
                    type="text"
                    value={inviteNome}
                    onChange={(e) => setInviteNome(e.target.value)}
                    placeholder="Seu nome completo"
                    className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#0D0D10] border border-slate-700 text-sm text-white focus:outline-none focus:border-[#D4AF37]"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1">
                      Senha Individual *
                    </label>
                    <input
                      type="password"
                      required
                      value={invitePassword}
                      onChange={(e) => setInvitePassword(e.target.value)}
                      placeholder="Nova senha ou senha atual"
                      className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#0D0D10] border border-slate-700 text-sm text-white focus:outline-none focus:border-[#D4AF37]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1">
                      PIN Individual (4-6 díg., conta nova)
                    </label>
                    <input
                      type="password"
                      inputMode="numeric"
                      maxLength={6}
                      value={invitePin}
                      onChange={(e) =>
                        setInvitePin(e.target.value.replace(/\D/g, '').slice(0, 6))
                      }
                      placeholder="Ex: 2468"
                      className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#0D0D10] border border-slate-700 text-sm font-mono text-white focus:outline-none focus:border-[#D4AF37]"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="w-full min-h-[46px] rounded-xl bg-[#D4AF37] hover:bg-[#E2BF4E] text-[#111115] font-bold text-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
                >
                  <Mail className="w-4 h-4" />
                  <span>{isSubmitting ? 'Validando Convite...' : 'Aceitar Convite e Entrar'}</span>
                </button>
              </form>
            )}

            {/* ABA 4: RECUPERAÇÃO COM CHAVE ÚNICA */}
            {activeTab === 'recover' && (
              <form onSubmit={handleRecoverSubmit} className="space-y-4">
                <p className="text-xs text-slate-400">
                  Utilize a Chave de Recuperação gerada no cadastro do proprietário. Após o uso, a
                  chave é imediatamente invalidada.
                </p>

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">E-mail</label>
                  <input
                    type="email"
                    required
                    value={recEmail}
                    onChange={(e) => setRecEmail(e.target.value)}
                    placeholder="dono@empresa.com.br"
                    className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#0D0D10] border border-slate-700 text-sm text-white focus:outline-none focus:border-[#D4AF37]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">
                    Chave de Recuperação Única
                  </label>
                  <input
                    type="text"
                    required
                    value={recKey}
                    onChange={(e) => setRecKey(e.target.value.toUpperCase())}
                    placeholder="AVT-REC-XXXX-XXXX-XXXX"
                    className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#0D0D10] border border-slate-700 text-sm font-mono text-white focus:outline-none focus:border-[#D4AF37]"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1">
                      Nova Senha Forte
                    </label>
                    <input
                      type="password"
                      required
                      value={recNewPassword}
                      onChange={(e) => setRecNewPassword(e.target.value)}
                      placeholder="Mín. 8 chars (letra+núm)"
                      className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#0D0D10] border border-slate-700 text-sm text-white focus:outline-none focus:border-[#D4AF37]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1">
                      Novo PIN (4 a 6 dígitos)
                    </label>
                    <input
                      type="password"
                      inputMode="numeric"
                      pattern="\d{4,6}"
                      maxLength={6}
                      required
                      value={recNewPin}
                      onChange={(e) =>
                        setRecNewPin(e.target.value.replace(/\D/g, '').slice(0, 6))
                      }
                      placeholder="4 a 6 dígitos"
                      className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#0D0D10] border border-slate-700 text-sm font-mono text-white focus:outline-none focus:border-[#D4AF37]"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="w-full min-h-[46px] rounded-xl bg-[#D4AF37] hover:bg-[#E2BF4E] text-[#111115] font-bold text-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
                >
                  <KeyRound className="w-4 h-4" />
                  <span>{isSubmitting ? 'Validando...' : 'Redefinir Senha e PIN'}</span>
                </button>
              </form>
            )}
          </div>
        </div>

        {/* Nota honesta sobre limites do modo local */}
        <p className="text-[11px] text-center text-slate-500 leading-relaxed px-2">
          Modo offline local: senhas e PINs utilizam hash PBKDF2-SHA256 com salt aleatório por
          usuário. Contudo, dados gravados no navegador (localStorage) podem ser inspecionados ou
          limpos via DevTools do dispositivo; a proteção criptográfica remota e RLS de servidor será
          ativada ao conectar o Supabase.
        </p>
      </div>
    </div>
  );
};
