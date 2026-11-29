import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Copy,
  Database,
  Download,
  Edit3,
  History,
  Image as ImageIcon,
  KeyRound,
  Lock,
  Mail,
  Palette,
  Plus,
  RotateCcw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
  UserCheck,
  UserPlus,
  Users,
  UserX,
  X,
} from 'lucide-react';
import { useGestao } from '../context/GestaoContext';
import {
  Company,
  CompanyBranding,
  CompanyBrandingColors,
  CompanyUserPermissions,
  IdentityAuditAction,
  UserRole,
} from '../types/domain';
import { formatDateTime, maskCNPJ, maskPhone } from '../utils/formatters';
import { DEFAULT_MANAGER_PERMISSIONS, DEFAULT_OPERATOR_PERMISSIONS } from '../utils/identityStore';
import {
  AVANTY_DEFAULT_COLORS,
  CANTINHO_TIA_FE_COLORS,
  contrastRatio,
  getReadableOnColor,
  isValidHexColor,
  normalizeHexColor,
  resizeLogoImageFile,
  resolveCompanyTheme,
  sanitizeLogoUrl,
} from '../utils/theme';

const COLOR_FIELDS: {
  key: keyof CompanyBrandingColors;
  label: string;
  helper: string;
}[] = [
  {
    key: 'primary',
    label: 'Cor Principal',
    helper: 'Botões principais e indicadores de ação',
  },
  {
    key: 'soft',
    label: 'Cor Suave',
    helper: 'Menu lateral, cabeçalhos e cartões de destaque',
  },
  {
    key: 'accent',
    label: 'Cor de Destaque (detalhes)',
    helper: 'Aplicada apenas em bordas e detalhes sutis',
  },
  {
    key: 'background',
    label: 'Cor de Fundo',
    helper: 'Fundo geral da área de trabalho',
  },
  {
    key: 'text',
    label: 'Cor do Texto',
    helper: 'Títulos, valores e leitura principal',
  },
];

function getInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'AV';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

const ROLE_LABELS: Record<UserRole, string> = {
  ADMIN: 'Proprietário (ADMIN)',
  GERENTE: 'Gerente',
  OPERADOR_CAIXA: 'Funcionário',
};

const AUDIT_ACTION_LABELS: Record<IdentityAuditAction, string> = {
  OWNER_REGISTERED: '1º Proprietário',
  OWNERSHIP_TRANSFERRED: 'Propriedade Transferida',
  USER_CREATED: 'Usuário Criado',
  USER_UPDATED: 'Usuário Atualizado',
  USER_BLOCKED: 'Usuário Bloqueado',
  USER_UNBLOCKED: 'Usuário Desbloqueado',
  USER_REMOVED: 'Vínculo Removido',
  PERMISSIONS_UPDATED: 'Permissões Atualizadas',
  CASH_AUTH_GRANTED: 'Caixa Autorizado',
  CASH_AUTH_REVOKED: 'Caixa Revogado',
  ROLE_CHANGED: 'Papel Alterado',
  LOGIN_SUCCESS: 'Login',
  LOGIN_DENIED: 'Login Negado',
  LOGOUT: 'Logout',
  SESSION_EXPIRED: 'Sessão Expirada',
  COMPANY_SWITCHED: 'Troca de Empresa',
  COMPANY_CREATED: 'Empresa Criada',
  COMPANY_UPDATED: 'Empresa Atualizada',
  COMPANY_DELETED: 'Empresa Excluída',
  INVITATION_CREATED: 'Convite Emitido',
  INVITATION_ACCEPTED: 'Convite Aceito',
  INVITATION_REVOKED: 'Convite Revogado',
  CASH_SESSION_OPENED: 'Caixa Aberto',
  CASH_SESSION_CLOSED: 'Caixa Fechado',
  CASH_MOVEMENT_RECORDED: 'Movimento de Caixa',
  CASH_CONTROL_TOGGLED: 'Config. Caixa',
  SALE_CANCELLED: 'Venda Cancelada',
  STOCK_ADJUSTMENT: 'Movimento Estoque',
  FINANCIAL_TX_CREATED: 'Lançamento Criado',
  FINANCIAL_TX_UPDATED: 'Lançamento Editado',
  FINANCIAL_TX_SETTLED: 'Baixa Financeira',
  FINANCIAL_TX_DELETED: 'Lançamento Excluído',
  BACKUP_EXPORTED: 'Backup Exportado',
  ACCESS_DENIED: 'Acesso Negado',
  CREDENTIAL_UPDATED: 'Credencial Alterada',
  RECOVERY_KEY_USED: 'Chave de Recuperação',
  RECOVERY_KEY_ROTATED: 'Chave Rotacionada',
};

const PERMISSION_LABELS: {
  key: keyof Pick<
    CompanyUserPermissions,
    | 'operarPdv'
    | 'abrirFecharCaixa'
    | 'cancelarVenda'
    | 'gerenciarProdutosEstoque'
    | 'gerenciarFinanceiro'
    | 'verRelatorios'
  >;
  label: string;
}[] = [
  { key: 'operarPdv', label: 'Operar PDV' },
  { key: 'abrirFecharCaixa', label: 'Abrir / Fechar Caixa' },
  { key: 'cancelarVenda', label: 'Estornar Vendas' },
  { key: 'gerenciarProdutosEstoque', label: 'Produtos e Estoque' },
  { key: 'gerenciarFinanceiro', label: 'Financeiro' },
  { key: 'verRelatorios', label: 'Relatórios / DRE' },
];

export const CompaniesScreen: React.FC = () => {
  const {
    db,
    activeCompany,
    activeTheme,
    repositoryDriver,
    storageMode,
    syncStatus,
    pendingSyncCount,
    isOnline,
    currentUser,
    currentMembership,
    currentPermissions,
    allowedCompanies,
    companyMembers,
    companyInvitations,
    companyIdentityAudits,
    setActiveCompany,
    addCompany,
    updateCompany,
    updateCompanyBranding,
    deleteCompany,
    resetDemoData,
    exportBackup,
    createCompanyMember,
    createCompanyInvitation,
    revokeCompanyInvitation,
    updateCompanyMemberPermissions,
    setCompanyMemberActive,
    removeCompanyMember,
    updateMemberCredentials,
    rotateRecoveryKey,
    transferCompanyOwnership,
  } = useGestao();

  const canManageCompany = Boolean(currentPermissions.gerenciarEmpresaConfig);
  const canManageTeam = Boolean(
    currentMembership?.papel === 'ADMIN' && currentPermissions.gerenciarUsuariosPermissoes
  );
  const isOriginalOwner = Boolean(currentMembership?.isOriginalOwner);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingCompany, setEditingCompany] = useState<Company | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );
  const [confirmReset, setConfirmReset] = useState(false);
  const [deleteCompanyTarget, setDeleteCompanyTarget] = useState<Company | null>(null);
  const [deleteAckConfirmed, setDeleteAckConfirmed] = useState(false);
  const [deleteKeywordInput, setDeleteKeywordInput] = useState('');
  const [deleteModalError, setDeleteModalError] = useState<string | null>(null);

  const [nomeFantasia, setNomeFantasia] = useState('');
  const [razaoSocial, setRazaoSocial] = useState('');
  const [cnpj, setCnpj] = useState('');
  const [inscricaoEstadual, setInscricaoEstadual] = useState('');
  const [telefone, setTelefone] = useState('');
  const [endereco, setEndereco] = useState('');
  const [cidadeUf, setCidadeUf] = useState('');
  const [responsavel, setResponsavel] = useState('');

  // Estado da seção "Personalização da Empresa"
  const brandingSectionRef = useRef<HTMLElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [brandingCompanyId, setBrandingCompanyId] = useState<string>(activeCompany.id);
  const [brandNomeComercial, setBrandNomeComercial] = useState('');
  const [brandLogoUrl, setBrandLogoUrl] = useState('');
  const [brandPresetId, setBrandPresetId] = useState<'avanty_default' | 'cantinho_tia_fe' | 'custom'>(
    'avanty_default'
  );
  const [brandColors, setBrandColors] = useState<CompanyBrandingColors>({ ...AVANTY_DEFAULT_COLORS });
  const [brandError, setBrandError] = useState<string | null>(null);
  const [brandSuccess, setBrandSuccess] = useState<string | null>(null);
  const [brandUploading, setBrandUploading] = useState(false);
  const [previewLogoFailed, setPreviewLogoFailed] = useState(false);

  // Estado: Minha Conta (alteração da própria senha/PIN)
  const [selfCurrPass, setSelfCurrPass] = useState('');
  const [selfNewPass, setSelfNewPass] = useState('');
  const [selfNewPin, setSelfNewPin] = useState('');
  const [selfCredLoading, setSelfCredLoading] = useState(false);
  const [selfCredFeedback, setSelfCredFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Estado: Gestão de Equipe (Proprietário)
  const [memberNome, setMemberNome] = useState('');
  const [memberEmail, setMemberEmail] = useState('');
  const [memberRole, setMemberRole] = useState<'GERENTE' | 'OPERADOR_CAIXA'>('OPERADOR_CAIXA');
  const [memberPassword, setMemberPassword] = useState('');
  const [memberPin, setMemberPin] = useState('');
  const [memberPerms, setMemberPerms] = useState<CompanyUserPermissions>({
    ...DEFAULT_OPERATOR_PERMISSIONS,
  });
  const [teamCreating, setTeamCreating] = useState(false);
  const [teamFeedback, setTeamFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [resetTargetUserId, setResetTargetUserId] = useState<string | null>(null);
  const [resetTargetPass, setResetTargetPass] = useState('');
  const [resetTargetPin, setResetTargetPin] = useState('');
  const [resetTargetLoading, setResetTargetLoading] = useState(false);
  const [confirmRemoveUserId, setConfirmRemoveUserId] = useState<string | null>(null);

  // Estado: Rotação de Chave de Recuperação e Transferência de Propriedade
  const [rotatePassInput, setRotatePassInput] = useState('');
  const [rotateLoading, setRotateLoading] = useState(false);
  const [newGeneratedRecoveryKey, setNewGeneratedRecoveryKey] = useState<string | null>(null);
  const [recoveryKeyCopied, setRecoveryKeyCopied] = useState(false);
  const [securityFeedback, setSecurityFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const [transferTargetUserId, setTransferTargetUserId] = useState('');
  const [transferPrevRole, setTransferPrevRole] = useState<'GERENTE' | 'OPERADOR_CAIXA'>('GERENTE');
  const [transferOwnerPass, setTransferOwnerPass] = useState('');
  const [transferAck, setTransferAck] = useState(false);
  const [transferLoading, setTransferLoading] = useState(false);

  // Estado: Convites de Acesso (Proprietário)
  const [inviteEmailDraft, setInviteEmailDraft] = useState('');
  const [inviteRoleDraft, setInviteRoleDraft] = useState<'GERENTE' | 'OPERADOR_CAIXA'>('OPERADOR_CAIXA');
  const [inviteSubmitting, setInviteSubmitting] = useState(false);
  const [generatedInviteToken, setGeneratedInviteToken] = useState<string | null>(null);
  const [inviteTokenCopied, setInviteTokenCopied] = useState(false);

  // Sincroniza empresa selecionada para personalização quando a empresa ativa muda
  useEffect(() => {
    setBrandingCompanyId(activeCompany.id);
    setTeamFeedback(null);
    setSecurityFeedback(null);
    setNewGeneratedRecoveryKey(null);
    setResetTargetUserId(null);
    setConfirmRemoveUserId(null);
    setTransferTargetUserId('');
    setTransferOwnerPass('');
    setTransferAck(false);
  }, [activeCompany.id]);

  const targetBrandingCompany = useMemo(
    () => allowedCompanies.find((c) => c.id === brandingCompanyId) || activeCompany,
    [allowedCompanies, brandingCompanyId, activeCompany]
  );

  // Carrega os dados de personalização da empresa selecionada no editor
  useEffect(() => {
    const resolved = resolveCompanyTheme(targetBrandingCompany);
    setBrandNomeComercial(resolved.nomeComercial);
    setBrandLogoUrl(resolved.logoUrl || '');
    setBrandPresetId(resolved.presetId);
    setBrandColors({ ...resolved.colors });
    setBrandError(null);
    setPreviewLogoFailed(false);
  }, [targetBrandingCompany]);

  const previewTheme = useMemo(() => {
    const simulatedCompany: Company = {
      ...targetBrandingCompany,
      branding: {
        nomeComercial: brandNomeComercial.trim() || targetBrandingCompany.nomeFantasia,
        logoUrl: sanitizeLogoUrl(brandLogoUrl),
        presetId: brandPresetId,
        colors: {
          primary: normalizeHexColor(brandColors.primary, AVANTY_DEFAULT_COLORS.primary),
          soft: normalizeHexColor(brandColors.soft, AVANTY_DEFAULT_COLORS.soft),
          accent: normalizeHexColor(brandColors.accent, AVANTY_DEFAULT_COLORS.accent),
          background: normalizeHexColor(brandColors.background, AVANTY_DEFAULT_COLORS.background),
          text: normalizeHexColor(brandColors.text, AVANTY_DEFAULT_COLORS.text),
        },
      },
    };
    return resolveCompanyTheme(simulatedCompany);
  }, [targetBrandingCompany, brandNomeComercial, brandLogoUrl, brandPresetId, brandColors]);

  const bgTextContrast = useMemo(
    () => contrastRatio(previewTheme.colors.background, previewTheme.colors.text),
    [previewTheme.colors.background, previewTheme.colors.text]
  );

  const openNewModal = () => {
    setEditingCompany(null);
    setModalError(null);
    setNomeFantasia('');
    setRazaoSocial('');
    setCnpj('');
    setInscricaoEstadual('');
    setTelefone('');
    setEndereco('');
    setCidadeUf('');
    setResponsavel('');
    setModalOpen(true);
  };

  const openEditModal = (comp: Company) => {
    setEditingCompany(comp);
    setModalError(null);
    setNomeFantasia(comp.nomeFantasia);
    setRazaoSocial(comp.razaoSocial);
    setCnpj(comp.cnpj);
    setInscricaoEstadual(comp.inscricaoEstadual || '');
    setTelefone(comp.telefone);
    setEndereco(comp.endereco);
    setCidadeUf(comp.cidadeUf);
    setResponsavel(comp.responsavel);
    setModalOpen(true);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    setModalError(null);
    if (!nomeFantasia.trim() || !cnpj.trim()) {
      setModalError('Informe o Nome Fantasia e o CNPJ da empresa.');
      return;
    }

    const payload = {
      nomeFantasia: nomeFantasia.trim(),
      razaoSocial: razaoSocial.trim() || nomeFantasia.trim(),
      cnpj: cnpj.trim(),
      inscricaoEstadual: inscricaoEstadual.trim() || undefined,
      telefone: telefone.trim(),
      endereco: endereco.trim(),
      cidadeUf: cidadeUf.trim(),
      responsavel: responsavel.trim(),
      ativa: true,
    };

    if (editingCompany) {
      const res = updateCompany(editingCompany.id, payload);
      if (!res.ok) {
        setModalError(res.error || 'Não foi possível salvar as alterações da empresa.');
        return;
      }
      setFeedback({
        type: 'success',
        text: `Empresa "${payload.nomeFantasia}" atualizada com sucesso.`,
      });
    } else {
      const res = addCompany(payload);
      if (!res.ok) {
        setModalError(res.error || 'Não foi possível cadastrar a nova empresa.');
        return;
      }
      setFeedback({
        type: 'success',
        text: `Empresa "${payload.nomeFantasia}" cadastrada e definida como ativa.`,
      });
    }
    setModalOpen(false);
  };

  const openDeleteCompanyModal = (comp: Company) => {
    setDeleteCompanyTarget(comp);
    setDeleteAckConfirmed(false);
    setDeleteKeywordInput('');
    setDeleteModalError(null);
  };

  const handleConfirmDeleteCompany = (e: React.FormEvent) => {
    e.preventDefault();
    if (!deleteCompanyTarget) return;
    if (!deleteAckConfirmed || deleteKeywordInput.trim().toUpperCase() !== 'EXCLUIR') {
      setDeleteModalError('Marque a confirmação e digite EXCLUIR para continuar.');
      return;
    }

    const res = deleteCompany(deleteCompanyTarget.id);
    if (!res.ok) {
      setDeleteModalError(res.error || 'Não foi possível excluir a empresa.');
      return;
    }

    setFeedback({
      type: 'success',
      text: `Empresa "${deleteCompanyTarget.nomeFantasia}" removida. Os dados das demais empresas permanecem preservados.`,
    });
    setDeleteCompanyTarget(null);
    setDeleteAckConfirmed(false);
    setDeleteKeywordInput('');
    setDeleteModalError(null);
  };

  const handleJumpToBranding = (companyId: string) => {
    setBrandingCompanyId(companyId);
    setBrandSuccess(null);
    setBrandError(null);
    brandingSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleColorChange = (key: keyof CompanyBrandingColors, value: string) => {
    setBrandSuccess(null);
    setBrandError(null);
    setBrandPresetId('custom');
    setBrandColors((prev) => ({
      ...prev,
      [key]: value.toUpperCase(),
    }));
  };

  const handleApplyPreset = (preset: 'cantinho_tia_fe' | 'avanty_default') => {
    setBrandSuccess(null);
    setBrandError(null);
    setBrandPresetId(preset);
    if (preset === 'cantinho_tia_fe') {
      setBrandColors({ ...CANTINHO_TIA_FE_COLORS });
      if (!brandNomeComercial.trim()) {
        setBrandNomeComercial('Cantinho da Tia Fê');
      }
    } else {
      setBrandColors({ ...AVANTY_DEFAULT_COLORS });
    }
  };

  const handleLogoFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBrandError(null);
    setBrandSuccess(null);
    setBrandUploading(true);
    try {
      const dataUrl = await resizeLogoImageFile(file);
      setBrandLogoUrl(dataUrl);
      setPreviewLogoFailed(false);
    } catch (err) {
      setBrandError(
        err instanceof Error ? err.message : 'Não foi possível carregar o arquivo de logotipo.'
      );
    } finally {
      setBrandUploading(false);
    }
  };

  const handleSaveBranding = (e: React.FormEvent) => {
    e.preventDefault();
    setBrandError(null);
    setBrandSuccess(null);

    if (!brandNomeComercial.trim()) {
      setBrandError('Informe o nome comercial da empresa.');
      return;
    }

    for (const field of COLOR_FIELDS) {
      if (!isValidHexColor(brandColors[field.key])) {
        setBrandError(
          `Cor inválida em "${field.label}". Utilize o formato hexadecimal #RRGGBB.`
        );
        return;
      }
    }

    const trimmedLogo = brandLogoUrl.trim();
    let safeLogo: string | undefined;
    if (trimmedLogo) {
      safeLogo = sanitizeLogoUrl(trimmedLogo);
      if (!safeLogo) {
        setBrandError(
          'URL do logotipo inválida. Envie uma imagem PNG/JPG/WebP ou informe um endereço https:// válido.'
        );
        return;
      }
    }

    const nextBranding: CompanyBranding = {
      nomeComercial: brandNomeComercial.trim(),
      logoUrl: safeLogo,
      presetId: brandPresetId,
      colors: {
        primary: brandColors.primary.toUpperCase(),
        soft: brandColors.soft.toUpperCase(),
        accent: brandColors.accent.toUpperCase(),
        background: brandColors.background.toUpperCase(),
        text: brandColors.text.toUpperCase(),
      },
      updatedAt: new Date().toISOString(),
    };

    const res = updateCompanyBranding(targetBrandingCompany.id, nextBranding);
    if (!res.ok) {
      setBrandError(res.error || 'Não foi possível salvar a identidade visual.');
      return;
    }
    setBrandSuccess(
      `Identidade visual de "${nextBranding.nomeComercial}" salva com isolamento por empresa.`
    );
  };

  const handleRestoreAvantyPreset = () => {
    const restored: CompanyBranding = {
      nomeComercial: targetBrandingCompany.nomeFantasia,
      logoUrl: undefined,
      presetId: 'avanty_default',
      colors: { ...AVANTY_DEFAULT_COLORS },
      updatedAt: new Date().toISOString(),
    };
    const res = updateCompanyBranding(targetBrandingCompany.id, restored);
    if (!res.ok) {
      setBrandError(res.error || 'Não foi possível restaurar o tema padrão.');
      return;
    }
    setBrandNomeComercial(restored.nomeComercial);
    setBrandLogoUrl('');
    setBrandPresetId('avanty_default');
    setBrandColors({ ...AVANTY_DEFAULT_COLORS });
    setBrandError(null);
    setBrandSuccess(
      `Identidade padrão AVANTY restaurada para "${targetBrandingCompany.nomeFantasia}".`
    );
  };

  const sanitizedPreviewLogo = sanitizeLogoUrl(brandLogoUrl);

  const handleSelfCredentialsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser) return;
    setSelfCredFeedback(null);
    setSelfCredLoading(true);
    try {
      const res = await updateMemberCredentials(currentUser.id, {
        currentActorPassword: selfCurrPass,
        newPassword: selfNewPass.trim() || undefined,
        newPin: selfNewPin.trim() || undefined,
      });
      if (!res.ok) {
        setSelfCredFeedback({
          type: 'error',
          text: res.error || 'Não foi possível atualizar suas credenciais.',
        });
        return;
      }
      setSelfCurrPass('');
      setSelfNewPass('');
      setSelfNewPin('');
      setSelfCredFeedback({
        type: 'success',
        text: 'Suas credenciais foram atualizadas com segurança.',
      });
    } finally {
      setSelfCredLoading(false);
    }
  };

  const handleRoleDraftChange = (nextRole: 'GERENTE' | 'OPERADOR_CAIXA') => {
    setMemberRole(nextRole);
    setMemberPerms(
      nextRole === 'GERENTE'
        ? { ...DEFAULT_MANAGER_PERMISSIONS }
        : { ...DEFAULT_OPERATOR_PERMISSIONS }
    );
  };

  const handleCreateMemberSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTeamFeedback(null);
    setTeamCreating(true);
    try {
      const res = await createCompanyMember({
        nome: memberNome,
        email: memberEmail,
        password: memberPassword.trim() || undefined,
        pin: memberPin,
        papel: memberRole,
        permissions: memberPerms,
      });
      if (!res.ok) {
        setTeamFeedback({
          type: 'error',
          text: res.error || 'Não foi possível cadastrar o colaborador.',
        });
        return;
      }
      setMemberNome('');
      setMemberEmail('');
      setMemberPassword('');
      setMemberPin('');
      setMemberRole('OPERADOR_CAIXA');
      setMemberPerms({ ...DEFAULT_OPERATOR_PERMISSIONS });
      setTeamFeedback({
        type: 'success',
        text: 'Colaborador cadastrado e vinculado à empresa ativa.',
      });
    } finally {
      setTeamCreating(false);
    }
  };

  const handleToggleMemberPermission = (
    targetUserId: string,
    key: keyof CompanyUserPermissions,
    currentVal: boolean
  ) => {
    setTeamFeedback(null);
    const res = updateCompanyMemberPermissions(targetUserId, {
      permissions: { [key]: !currentVal },
    });
    if (!res.ok) {
      setTeamFeedback({
        type: 'error',
        text: res.error || 'Não foi possível atualizar a permissão.',
      });
    }
  };

  const handleChangeMemberRole = (targetUserId: string, nextRole: 'GERENTE' | 'OPERADOR_CAIXA') => {
    setTeamFeedback(null);
    const res = updateCompanyMemberPermissions(targetUserId, {
      papel: nextRole,
      permissions:
        nextRole === 'GERENTE'
          ? { ...DEFAULT_MANAGER_PERMISSIONS }
          : { ...DEFAULT_OPERATOR_PERMISSIONS },
    });
    if (!res.ok) {
      setTeamFeedback({
        type: 'error',
        text: res.error || 'Não foi possível alterar o papel do colaborador.',
      });
    } else {
      setTeamFeedback({
        type: 'success',
        text: `Papel atualizado para ${ROLE_LABELS[nextRole]}.`,
      });
    }
  };

  const handleToggleMemberActive = (targetUserId: string, nextActive: boolean) => {
    setTeamFeedback(null);
    const res = setCompanyMemberActive(targetUserId, nextActive);
    if (!res.ok) {
      setTeamFeedback({
        type: 'error',
        text: res.error || 'Não foi possível alterar o status do colaborador.',
      });
    } else {
      setTeamFeedback({
        type: 'success',
        text: nextActive ? 'Colaborador reativado com sucesso.' : 'Colaborador bloqueado nesta empresa.',
      });
    }
  };

  const handleConfirmRemoveMember = (targetUserId: string) => {
    setTeamFeedback(null);
    const res = removeCompanyMember(targetUserId);
    setConfirmRemoveUserId(null);
    if (!res.ok) {
      setTeamFeedback({
        type: 'error',
        text: res.error || 'Não foi possível remover o vínculo.',
      });
      return;
    }
    setTeamFeedback({
      type: 'success',
      text: 'Vínculo removido da empresa com auditoria registrada.',
    });
  };

  const handleResetMemberCredentials = async (e: React.FormEvent, targetUserId: string) => {
    e.preventDefault();
    setTeamFeedback(null);
    setResetTargetLoading(true);
    try {
      const res = await updateMemberCredentials(targetUserId, {
        newPassword: resetTargetPass.trim() || undefined,
        newPin: resetTargetPin.trim() || undefined,
      });
      if (!res.ok) {
        setTeamFeedback({
          type: 'error',
          text: res.error || 'Não foi possível redefinir as credenciais.',
        });
        return;
      }
      setResetTargetUserId(null);
      setResetTargetPass('');
      setResetTargetPin('');
      setTeamFeedback({
        type: 'success',
        text: 'Credenciais do colaborador redefinidas com sucesso.',
      });
    } finally {
      setResetTargetLoading(false);
    }
  };

  const handleRotateRecoveryKeySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSecurityFeedback(null);
    setRotateLoading(true);
    setRecoveryKeyCopied(false);
    try {
      const res = await rotateRecoveryKey(rotatePassInput);
      if (!res.ok || !res.recoveryKey) {
        setSecurityFeedback({
          type: 'error',
          text: res.error || 'Não foi possível gerar nova chave de recuperação.',
        });
        return;
      }
      setRotatePassInput('');
      setNewGeneratedRecoveryKey(res.recoveryKey);
      setSecurityFeedback({
        type: 'success',
        text: 'Nova Chave de Recuperação gerada. A chave anterior foi invalidada.',
      });
    } finally {
      setRotateLoading(false);
    }
  };

  const handleTransferOwnershipSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSecurityFeedback(null);
    if (!transferAck) {
      setSecurityFeedback({
        type: 'error',
        text: 'Confirme que compreende a transferência de propriedade antes de continuar.',
      });
      return;
    }
    setTransferLoading(true);
    try {
      const res = await transferCompanyOwnership({
        currentOwnerPassword: transferOwnerPass,
        targetUserId: transferTargetUserId,
        previousOwnerNewRole: transferPrevRole,
      });
      if (!res.ok) {
        setSecurityFeedback({
          type: 'error',
          text: res.error || 'Não foi possível transferir a propriedade.',
        });
        return;
      }
      setTransferOwnerPass('');
      setTransferTargetUserId('');
      setTransferAck(false);
      setSecurityFeedback({
        type: 'success',
        text: 'Propriedade da empresa transferida com sucesso.',
      });
    } finally {
      setTransferLoading(false);
    }
  };

  const handleCreateInvitationSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTeamFeedback(null);
    setGeneratedInviteToken(null);
    setInviteTokenCopied(false);
    setInviteSubmitting(true);
    try {
      const res = await createCompanyInvitation({
        email: inviteEmailDraft,
        papel: inviteRoleDraft,
      });
      if (!res.ok || !res.inviteToken) {
        setTeamFeedback({
          type: 'error',
          text: res.error || 'Não foi possível gerar o convite.',
        });
        return;
      }
      setInviteEmailDraft('');
      setGeneratedInviteToken(res.inviteToken);
      setTeamFeedback({
        type: 'success',
        text: 'Convite seguro gerado. Copie e entregue o token ao colaborador (exibido uma única vez).',
      });
    } finally {
      setInviteSubmitting(false);
    }
  };

  const eligibleTransferTargets = useMemo(
    () =>
      companyMembers.filter(
        (m) => m.account.id !== currentUser?.id && m.membership.ativo && m.account.ativo
      ),
    [companyMembers, currentUser?.id]
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-bold text-[var(--brand-text)]">
            Empresas e Unidades Vinculadas
          </h2>
          <p className="text-xs text-slate-500">
            Cada mercado ou mercearia possui catálogo, estoque, vendas, caixa, usuários e identidade visual isolados.
          </p>
        </div>

        {canManageCompany && (
          <button
            type="button"
            onClick={openNewModal}
            className="min-h-[44px] px-4 rounded-lg text-xs sm:text-sm font-semibold flex items-center gap-2 whitespace-nowrap transition-opacity hover:opacity-95"
            style={{
              backgroundColor: 'var(--brand-primary)',
              color: 'var(--brand-on-primary)',
            }}
          >
            <Plus className="w-4 h-4" />
            <span>Nova Empresa</span>
          </button>
        )}
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-xl border text-sm flex items-center justify-between gap-3 ${
            feedback.type === 'error' ? 'bg-rose-50 border-rose-200 text-rose-800' : ''
          }`}
          style={
            feedback.type === 'success'
              ? {
                  backgroundColor: 'var(--brand-soft)',
                  borderColor: 'var(--brand-border)',
                  color: 'var(--brand-text)',
                }
              : undefined
          }
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-xs font-semibold opacity-80 hover:opacity-100 shrink-0"
          >
            Fechar
          </button>
        </div>
      )}

      {/* Lista de Empresas Vinculadas ao Usuário */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {allowedCompanies.map((comp) => {
          const isCurrent = comp.id === activeCompany.id;
          const compTheme = resolveCompanyTheme(comp);
          return (
            <div
              key={comp.id}
              className="bg-white rounded-xl p-5 border transition-colors flex flex-col justify-between gap-4"
              style={{
                borderColor: isCurrent ? 'var(--brand-primary)' : 'var(--brand-border)',
                boxShadow: isCurrent ? '0 0 0 1px var(--brand-accent)' : undefined,
              }}
            >
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {compTheme.logoUrl ? (
                      <div
                        className="h-10 max-w-[120px] rounded-lg border overflow-hidden flex items-center justify-center shrink-0 bg-white px-1.5"
                        style={{ borderColor: compTheme.colors.accent }}
                      >
                        <img
                          src={compTheme.logoUrl}
                          alt={compTheme.nomeComercial}
                          referrerPolicy="no-referrer"
                          className="h-8 w-auto max-w-full object-contain"
                        />
                      </div>
                    ) : (
                      <div
                        className="w-10 h-10 rounded-lg flex items-center justify-center shrink-0 border"
                        style={{
                          backgroundColor: compTheme.bannerBg,
                          color: compTheme.bannerText,
                          borderColor: compTheme.colors.accent,
                        }}
                      >
                        <Building2 className="w-5 h-5" />
                      </div>
                    )}
                    <div className="min-w-0">
                      <h3 className="font-display text-base font-bold text-[var(--brand-text)] truncate">
                        {compTheme.nomeComercial}
                      </h3>
                      <p className="text-xs text-slate-500 truncate">{comp.razaoSocial}</p>
                    </div>
                  </div>
                  {isCurrent && (
                    <span className="text-xs font-bold text-[var(--brand-text)] flex items-center gap-1 shrink-0">
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Ativa</span>
                    </span>
                  )}
                </div>

                {/* Paleta individual resumida da empresa */}
                <div className="flex items-center gap-1.5 pt-1">
                  <span className="text-[11px] text-slate-500 mr-1">Identidade:</span>
                  {[
                    compTheme.colors.primary,
                    compTheme.colors.soft,
                    compTheme.colors.accent,
                    compTheme.colors.background,
                    compTheme.colors.text,
                  ].map((hex, i) => (
                    <span
                      key={`${comp.id}-swatch-${i}`}
                      className="w-3.5 h-3.5 rounded-sm border border-slate-300"
                      style={{ backgroundColor: hex }}
                      title={hex}
                    />
                  ))}
                </div>

                <div className="pt-2 grid grid-cols-1 min-[380px]:grid-cols-2 gap-2 text-xs text-slate-600">
                  <div className="min-w-0">
                    <span className="text-slate-400 block">CNPJ</span>
                    <span className="font-mono font-medium text-[var(--brand-text)] tabular-nums break-words">
                      {comp.cnpj}
                    </span>
                  </div>
                  <div className="min-w-0">
                    <span className="text-slate-400 block">Telefone</span>
                    <span className="font-mono font-medium text-[var(--brand-text)] tabular-nums break-words">
                      {comp.telefone || '—'}
                    </span>
                  </div>
                  <div className="min-[380px]:col-span-2 min-w-0">
                    <span className="text-slate-400 block">Endereço</span>
                    <span className="text-[var(--brand-text)] break-words">
                      {comp.endereco || '—'} · {comp.cidadeUf || '—'}
                    </span>
                  </div>
                  <div className="min-[380px]:col-span-2 min-w-0">
                    <span className="text-slate-400 block">Responsável</span>
                    <span className="text-[var(--brand-text)] break-words">{comp.responsavel || '—'}</span>
                  </div>
                </div>
              </div>

              <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                {!isCurrent ? (
                  <button
                    type="button"
                    onClick={() => setActiveCompany(comp.id)}
                    className="min-h-[40px] px-3.5 rounded-lg text-xs font-semibold border transition-opacity hover:opacity-95"
                    style={{
                      backgroundColor: 'var(--brand-banner-bg)',
                      color: 'var(--brand-banner-text)',
                      borderColor: 'var(--brand-accent)',
                    }}
                  >
                    Selecionar Unidade
                  </button>
                ) : (
                  <span className="text-xs text-slate-500 font-medium">
                    Unidade selecionada no painel
                  </span>
                )}

                {canManageCompany && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleJumpToBranding(comp.id)}
                      className="min-h-[40px] px-3 rounded-lg border border-slate-200 text-xs font-semibold text-[var(--brand-text)] hover:bg-slate-50 flex items-center gap-1"
                    >
                      <Palette className="w-3.5 h-3.5" />
                      <span>Visual</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditModal(comp)}
                      className="min-h-[40px] px-3 rounded-lg border border-slate-200 text-xs font-semibold text-[var(--brand-text)] hover:bg-slate-50 flex items-center gap-1"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>Editar</span>
                    </button>
                    {allowedCompanies.length > 1 && (
                      <button
                        type="button"
                        onClick={() => openDeleteCompanyModal(comp)}
                        className="min-h-[40px] w-10 rounded-lg border border-slate-200 flex items-center justify-center text-slate-500 hover:text-rose-600"
                        aria-label={`Excluir empresa ${comp.nomeFantasia}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Seção Personalização da Empresa (Apenas Proprietário) */}
      {canManageCompany && (
        <section
          id="personalizacao-empresa"
          ref={brandingSectionRef}
          className="bg-white border border-[var(--brand-border)] rounded-xl overflow-hidden"
        >
          <div
            className="px-5 py-4 border-b-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            style={{
              backgroundColor: 'var(--brand-banner-bg)',
              color: 'var(--brand-banner-text)',
              borderBottomColor: 'var(--brand-accent)',
            }}
          >
            <div className="flex items-center gap-2.5">
              <Palette className="w-5 h-5 shrink-0" />
              <div>
                <h3 className="font-display text-base font-bold">Personalização da Empresa</h3>
                <p className="text-xs" style={{ color: 'var(--brand-banner-muted)' }}>
                  Identidade visual individual salva por estabelecimento, mantendo a plataforma AVANTY GESTÃO.
                </p>
              </div>
            </div>

            <div className="w-full sm:w-64">
              <select
                aria-label="Selecionar empresa para personalizar"
                value={targetBrandingCompany.id}
                onChange={(e) => {
                  setBrandingCompanyId(e.target.value);
                  setBrandSuccess(null);
                  setBrandError(null);
                }}
                className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 bg-white text-xs sm:text-sm font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]"
              >
                {allowedCompanies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.branding?.nomeComercial || c.nomeFantasia}
                  </option>
                ))}
              </select>
            </div>
          </div>

        <form onSubmit={handleSaveBranding} className="p-5 space-y-6">
          {brandError && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs font-medium text-rose-800">
              {brandError}
            </div>
          )}
          {brandSuccess && (
            <div
              className="p-3 rounded-lg border text-xs font-medium flex items-center justify-between gap-2"
              style={{
                backgroundColor: 'var(--brand-soft)',
                borderColor: 'var(--brand-border)',
                color: 'var(--brand-text)',
              }}
            >
              <span>{brandSuccess}</span>
              <button
                type="button"
                onClick={() => setBrandSuccess(null)}
                className="font-semibold underline shrink-0"
              >
                Fechar
              </button>
            </div>
          )}

          {/* Presets rápidos + Nome comercial */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            <div className="lg:col-span-7 space-y-4">
              <div>
                <label
                  htmlFor="brand-nome-comercial"
                  className="block text-xs font-semibold text-slate-600 mb-1"
                >
                  Nome Comercial da Loja *
                </label>
                <input
                  id="brand-nome-comercial"
                  type="text"
                  required
                  value={brandNomeComercial}
                  onChange={(e) => {
                    setBrandNomeComercial(e.target.value);
                    setBrandSuccess(null);
                  }}
                  placeholder="Ex: Cantinho da Tia Fê"
                  className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm font-medium text-[var(--brand-text)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]"
                />
                <p className="text-[11px] text-slate-500 mt-1">
                  Exibido no cabeçalho, painel principal, cupom de venda e relatórios desta empresa.
                </p>
              </div>

              {/* Logotipo */}
              <div
                className="p-4 rounded-xl border border-[var(--brand-border)] space-y-3"
                style={{ backgroundColor: 'var(--brand-bg)' }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[var(--brand-text)] flex items-center gap-1.5">
                    <ImageIcon className="w-4 h-4" />
                    Logotipo da Empresa
                  </span>
                  {brandLogoUrl && (
                    <button
                      type="button"
                      onClick={() => {
                        setBrandLogoUrl('');
                        setPreviewLogoFailed(false);
                        setBrandSuccess(null);
                      }}
                      className="text-xs font-semibold text-rose-700 hover:underline"
                    >
                      Remover logotipo
                    </button>
                  )}
                </div>

                <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4">
                  {/* Prévia preservando a proporção original da imagem, sem distorcer ou cortar */}
                  <div
                    className="min-h-[80px] max-h-24 w-full sm:w-auto sm:min-w-[110px] sm:max-w-[200px] rounded-xl bg-white border-2 flex items-center justify-center overflow-hidden shrink-0 px-3 py-2"
                    style={{ borderColor: previewTheme.colors.accent }}
                  >
                    {sanitizedPreviewLogo && !previewLogoFailed ? (
                      <img
                        src={sanitizedPreviewLogo}
                        alt={brandNomeComercial || 'Prévia do logotipo'}
                        referrerPolicy="no-referrer"
                        onError={() => setPreviewLogoFailed(true)}
                        className="max-h-16 w-auto max-w-full object-contain"
                      />
                    ) : (
                      <div
                        className="w-full h-14 rounded-lg flex flex-col items-center justify-center text-center px-3"
                        style={{
                          backgroundColor: previewTheme.colors.soft,
                          color: previewTheme.bannerText,
                        }}
                      >
                        <span className="font-display text-xs font-bold truncate max-w-[160px]">
                          {brandNomeComercial.trim() || targetBrandingCompany.nomeFantasia}
                        </span>
                        <span className="text-[10px] font-medium opacity-75">Sem logotipo</span>
                      </div>
                    )}
                  </div>

                  <div className="flex-1 w-full space-y-2.5">
                    <div className="flex flex-wrap gap-2">
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/*"
                        onChange={handleLogoFileChange}
                        className="hidden"
                      />
                      <button
                        type="button"
                        disabled={brandUploading}
                        onClick={() => fileInputRef.current?.click()}
                        className="min-h-[44px] px-4 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs sm:text-sm font-semibold text-[var(--brand-text)] flex items-center gap-2"
                      >
                        <Upload className="w-4 h-4" />
                        <span>
                          {brandUploading
                            ? 'Processando imagem...'
                            : brandLogoUrl
                            ? 'Substituir logotipo'
                            : 'Adicionar logotipo'}
                        </span>
                      </button>
                    </div>

                    <p className="text-[11px] text-slate-500">
                      Escolha uma imagem da galeria do celular ou informe uma URL abaixo. A proporção original é preservada.
                    </p>

                    <div>
                      <input
                        type="url"
                        value={brandLogoUrl.startsWith('data:') ? '' : brandLogoUrl}
                        onChange={(e) => {
                          setBrandLogoUrl(e.target.value);
                          setPreviewLogoFailed(false);
                          setBrandSuccess(null);
                        }}
                        placeholder={
                          brandLogoUrl.startsWith('data:')
                            ? 'Imagem selecionada da galeria (clique em Salvar Personalização)'
                            : 'Ou cole a URL da imagem (https://...)'
                        }
                        className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 bg-white text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]"
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Paletas rápidas */}
              <div>
                <span className="block text-xs font-semibold text-slate-600 mb-2">
                  Paletas Pré-configuradas
                </span>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => handleApplyPreset('cantinho_tia_fe')}
                    className={`min-h-[40px] px-3 rounded-lg border text-xs font-semibold flex items-center gap-2 transition-colors ${
                      brandPresetId === 'cantinho_tia_fe'
                        ? 'ring-2 ring-[#E287A3]'
                        : 'hover:bg-slate-50'
                    }`}
                    style={{
                      backgroundColor: CANTINHO_TIA_FE_COLORS.background,
                      borderColor: CANTINHO_TIA_FE_COLORS.accent,
                      color: CANTINHO_TIA_FE_COLORS.text,
                    }}
                  >
                    <span
                      className="w-3 h-3 rounded-full border border-black/15"
                      style={{ backgroundColor: CANTINHO_TIA_FE_COLORS.primary }}
                    />
                    <span>Piloto: Cantinho da Tia Fê</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleApplyPreset('avanty_default')}
                    className={`min-h-[40px] px-3 rounded-lg border text-xs font-semibold flex items-center gap-2 transition-colors ${
                      brandPresetId === 'avanty_default'
                        ? 'ring-2 ring-[#0891B2]'
                        : 'hover:bg-slate-50'
                    }`}
                    style={{
                      backgroundColor: '#0A192F',
                      borderColor: '#0891B2',
                      color: '#FFFFFF',
                    }}
                  >
                    <span
                      className="w-3 h-3 rounded-full"
                      style={{ backgroundColor: AVANTY_DEFAULT_COLORS.primary }}
                    />
                    <span>Padrão AVANTY</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Pré-visualização ao vivo */}
            <div className="lg:col-span-5 space-y-2">
              <span className="block text-xs font-semibold text-slate-600">
                Pré-visualização da Identidade
              </span>
              <div
                className="rounded-xl border overflow-hidden shadow-xs"
                style={{
                  backgroundColor: previewTheme.colors.background,
                  borderColor: previewTheme.borderColor,
                }}
              >
                {/* Barra da plataforma + empresa */}
                <div
                  className="px-4 py-3 flex items-center justify-between gap-3 border-b-2"
                  style={{
                    backgroundColor: previewTheme.bannerBg,
                    color: previewTheme.bannerText,
                    borderBottomColor: previewTheme.colors.accent,
                  }}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {sanitizedPreviewLogo && !previewLogoFailed ? (
                      <div
                        className="h-10 max-w-[130px] rounded-lg border bg-white px-1.5 flex items-center justify-center overflow-hidden shrink-0"
                        style={{ borderColor: previewTheme.colors.accent }}
                      >
                        <img
                          src={sanitizedPreviewLogo}
                          alt="Prévia logo"
                          referrerPolicy="no-referrer"
                          className="h-8 w-auto max-w-full object-contain"
                        />
                      </div>
                    ) : (
                      <div
                        className="w-9 h-9 rounded-lg border bg-white flex items-center justify-center shrink-0"
                        style={{ borderColor: previewTheme.colors.accent }}
                      >
                        <span
                          className="font-display text-xs font-bold"
                          style={{ color: previewTheme.colors.text }}
                        >
                          {getInitials(brandNomeComercial || targetBrandingCompany.nomeFantasia)}
                        </span>
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="text-[10px] font-semibold uppercase tracking-wider opacity-75">
                        AVANTY GESTÃO
                      </p>
                      <p className="font-display text-sm font-bold truncate">
                        {previewTheme.nomeComercial}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Corpo simulado */}
                <div className="p-4 space-y-3">
                  <div className="bg-white rounded-lg p-3 border" style={{ borderColor: previewTheme.borderColor }}>
                    <p
                      className="text-xs font-semibold"
                      style={{ color: previewTheme.colors.text }}
                    >
                      Resumo do Caixa Hoje
                    </p>
                    <p
                      className="font-mono text-lg font-bold mt-1"
                      style={{ color: previewTheme.colors.text }}
                    >
                      R$ 1.840,50
                    </p>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <span
                      className="text-[11px] font-medium"
                      style={{ color: previewTheme.colors.text }}
                    >
                      Detalhe sutil preserva a logo
                    </span>
                    <span
                      className="px-3 py-1.5 rounded-lg text-xs font-semibold"
                      style={{
                        backgroundColor: previewTheme.colors.primary,
                        color: previewTheme.onPrimary,
                      }}
                    >
                      Ação Principal
                    </span>
                  </div>
                </div>
              </div>

              {bgTextContrast < 4.5 && (
                <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-2">
                  Atenção: o contraste entre Fundo e Texto está baixo ({bgTextContrast.toFixed(1)}:1). Recomendamos texto mais escuro ou fundo mais claro.
                </p>
              )}
              <p className="text-[11px] text-slate-500">
                Contraste botão principal:{' '}
                <span className="font-mono font-semibold">
                  {getReadableOnColor(previewTheme.colors.primary) === '#FFFFFF'
                    ? 'Texto claro'
                    : 'Texto escuro automático'}
                </span>
              </p>
            </div>
          </div>

          {/* Grade dos 5 seletores de cor */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 pt-2 border-t border-slate-100">
            {COLOR_FIELDS.map((field) => {
              const value = brandColors[field.key];
              const pickerValue = isValidHexColor(value) ? value : AVANTY_DEFAULT_COLORS[field.key];
              return (
                <div
                  key={field.key}
                  className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2"
                >
                  <div>
                    <label
                      htmlFor={`color-hex-${field.key}`}
                      className="block text-xs font-bold text-[var(--brand-text)]"
                    >
                      {field.label}
                    </label>
                    <p className="text-[11px] text-slate-500 leading-tight mt-0.5">
                      {field.helper}
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      aria-label={`Selecionar ${field.label}`}
                      value={pickerValue}
                      onChange={(e) => handleColorChange(field.key, e.target.value)}
                      className="w-10 h-10 rounded-lg border border-slate-300 bg-white cursor-pointer p-0.5 shrink-0"
                    />
                    <input
                      id={`color-hex-${field.key}`}
                      type="text"
                      value={value}
                      onChange={(e) => handleColorChange(field.key, e.target.value)}
                      maxLength={7}
                      className="w-full min-h-[40px] px-2.5 rounded-lg border border-slate-300 bg-white font-mono text-xs font-semibold text-slate-800 uppercase"
                    />
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={handleRestoreAvantyPreset}
              className="min-h-[44px] px-4 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs sm:text-sm font-semibold text-[var(--brand-text)] flex items-center gap-2"
            >
              <RotateCcw className="w-4 h-4" />
              <span>Restaurar Padrão AVANTY</span>
            </button>

            <button
              type="submit"
              className="min-h-[46px] px-5 rounded-xl text-xs sm:text-sm font-semibold flex items-center gap-2 transition-opacity hover:opacity-95"
              style={{
                backgroundColor: 'var(--brand-primary)',
                color: 'var(--brand-on-primary)',
              }}
            >
              <Save className="w-4 h-4" />
              <span>Salvar Personalização</span>
            </button>
          </div>
            </form>
        </section>
      )}

      {/* Minha Conta (Alterar Minha Senha / PIN) */}
      {currentUser && (
        <section className="bg-white border border-[var(--brand-border)] rounded-xl p-5 space-y-4">
          <div className="flex items-center gap-2.5">
            <KeyRound className="w-5 h-5 text-[var(--brand-primary)]" />
            <div>
              <h3 className="font-display text-base font-bold text-[var(--brand-text)]">
                Minha Conta ({currentUser.nome})
              </h3>
              <p className="text-xs text-slate-500">
                Altere sua senha ou PIN individual (4 a 6 dígitos) confirmando sua senha atual.
              </p>
            </div>
          </div>

          {selfCredFeedback && (
            <div
              className={`p-3 rounded-lg border text-xs font-medium ${
                selfCredFeedback.type === 'error'
                  ? 'bg-rose-50 border-rose-200 text-rose-800'
                  : 'bg-[#F4B6C8]/30 border-[#F4B6C8] text-[#5C132E]'
              }`}
            >
              {selfCredFeedback.text}
            </div>
          )}

          <form
            onSubmit={handleSelfCredentialsSubmit}
            className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end"
          >
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">
                Senha Atual *
              </label>
              <input
                type="password"
                required
                value={selfCurrPass}
                onChange={(e) => setSelfCurrPass(e.target.value)}
                placeholder="Sua senha atual"
                className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">
                Nova Senha (opcional)
              </label>
              <input
                type="password"
                value={selfNewPass}
                onChange={(e) => setSelfNewPass(e.target.value)}
                placeholder="Mínimo 8 caracteres"
                className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">
                Novo PIN (4-6 dígitos)
              </label>
              <input
                type="password"
                inputMode="numeric"
                maxLength={6}
                value={selfNewPin}
                onChange={(e) => setSelfNewPin(e.target.value.replace(/\D+/g, '').slice(0, 6))}
                placeholder="Opcional"
                className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 font-mono text-sm"
              />
            </div>
            <button
              type="submit"
              disabled={selfCredLoading}
              className="min-h-[42px] px-4 rounded-lg text-xs sm:text-sm font-semibold transition-opacity hover:opacity-95 disabled:opacity-60"
              style={{
                backgroundColor: 'var(--brand-primary)',
                color: 'var(--brand-on-primary)',
              }}
            >
              {selfCredLoading ? 'Salvando...' : 'Atualizar Credenciais'}
            </button>
          </form>
        </section>
      )}

      {/* Gestão de Equipe e Permissões (Apenas Proprietário) */}
      {canManageTeam && (
        <section className="bg-white border border-[var(--brand-border)] rounded-xl overflow-hidden">
          <div
            className="px-5 py-4 border-b-2 flex flex-wrap items-center justify-between gap-3"
            style={{
              backgroundColor: 'var(--brand-banner-bg)',
              color: 'var(--brand-banner-text)',
              borderBottomColor: 'var(--brand-accent)',
            }}
          >
            <div className="flex items-center gap-2.5">
              <Users className="w-5 h-5 shrink-0" />
              <div>
                <h3 className="font-display text-base font-bold">
                  Equipe e Permissões · {activeTheme.nomeComercial}
                </h3>
                <p className="text-xs" style={{ color: 'var(--brand-banner-muted)' }}>
                  Contas individuais isoladas por empresa. Apenas o proprietário gerencia papéis e acessos.
                </p>
              </div>
            </div>
            <span className="text-xs font-mono opacity-80">
              {companyMembers.length} {companyMembers.length === 1 ? 'membro' : 'membros'}
            </span>
          </div>

          <div className="p-5 space-y-6">
            {teamFeedback && (
              <div
                className={`p-3 rounded-lg border text-xs font-medium flex items-center justify-between gap-2 ${
                  teamFeedback.type === 'error'
                    ? 'bg-rose-50 border-rose-200 text-rose-800'
                    : 'bg-[#F4B6C8]/30 border-[#F4B6C8] text-[#5C132E]'
                }`}
              >
                <span>{teamFeedback.text}</span>
                <button
                  type="button"
                  onClick={() => setTeamFeedback(null)}
                  className="font-semibold underline shrink-0"
                >
                  Fechar
                </button>
              </div>
            )}

            {/* Formulário de Novo Colaborador */}
            <form
              onSubmit={handleCreateMemberSubmit}
              className="p-4 rounded-xl border border-[var(--brand-border)] space-y-4"
              style={{ backgroundColor: 'var(--brand-bg)' }}
            >
              <div className="flex items-center gap-2">
                <UserPlus className="w-4 h-4 text-[var(--brand-primary)]" />
                <h4 className="text-sm font-bold text-[var(--brand-text)]">
                  Cadastrar Novo Colaborador nesta Empresa
                </h4>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Nome *</label>
                  <input
                    type="text"
                    required
                    value={memberNome}
                    onChange={(e) => setMemberNome(e.target.value)}
                    placeholder="Nome completo"
                    className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 bg-white text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    E-mail Individual *
                  </label>
                  <input
                    type="email"
                    required
                    value={memberEmail}
                    onChange={(e) => setMemberEmail(e.target.value)}
                    placeholder="colaborador@empresa.com"
                    className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 bg-white text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Papel *</label>
                  <select
                    value={memberRole}
                    onChange={(e) =>
                      handleRoleDraftChange(e.target.value as 'GERENTE' | 'OPERADOR_CAIXA')
                    }
                    className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 bg-white text-sm font-medium"
                  >
                    <option value="OPERADOR_CAIXA">Funcionário (OPERADOR_CAIXA)</option>
                    <option value="GERENTE">Gerente (GERENTE)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    PIN Individual (4-6 díg.) *
                  </label>
                  <input
                    type="password"
                    inputMode="numeric"
                    required
                    maxLength={6}
                    value={memberPin}
                    onChange={(e) => setMemberPin(e.target.value.replace(/\D+/g, '').slice(0, 6))}
                    placeholder="Ex: 1234"
                    className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 bg-white font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Senha E-mail (opcional)
                  </label>
                  <input
                    type="password"
                    value={memberPassword}
                    onChange={(e) => setMemberPassword(e.target.value)}
                    placeholder="Mín. 8 chars (se novo)"
                    className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 bg-white text-sm"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <span className="block text-xs font-semibold text-slate-600">
                  Permissões Iniciais nesta Empresa (ADMIN / equipe ficam restritos ao proprietário)
                </span>
                <div className="flex flex-wrap gap-2">
                  {PERMISSION_LABELS.map(({ key, label }) => {
                    const lockedForManager =
                      memberRole === 'GERENTE' && key === 'abrirFecharCaixa';
                    const checked = lockedForManager ? true : memberPerms[key];
                    return (
                      <label
                        key={key}
                        className={`px-3 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-2 ${
                          lockedForManager
                            ? 'bg-slate-100 border-slate-200 text-slate-600 cursor-not-allowed'
                            : 'bg-white border-slate-300 text-[var(--brand-text)] cursor-pointer'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={lockedForManager}
                          onChange={(e) =>
                            setMemberPerms((prev) => ({ ...prev, [key]: e.target.checked }))
                          }
                          className="h-3.5 w-3.5 rounded border-slate-300"
                        />
                        <span>{label}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={teamCreating}
                  className="min-h-[42px] px-4 rounded-lg text-xs sm:text-sm font-semibold flex items-center gap-2 transition-opacity hover:opacity-95 disabled:opacity-60"
                  style={{
                    backgroundColor: 'var(--brand-primary)',
                    color: 'var(--brand-on-primary)',
                  }}
                >
                  <UserPlus className="w-4 h-4" />
                  <span>{teamCreating ? 'Cadastrando...' : 'Adicionar Colaborador'}</span>
                </button>
              </div>
            </form>

            {/* Lista de Membros da Empresa */}
            <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl overflow-hidden">
              {companyMembers.map(({ account, membership }) => {
                const isSelf = account.id === currentUser?.id;
                const isOwnerMember = membership.papel === 'ADMIN';
                const isResetting = resetTargetUserId === account.id;
                const isConfirmingRemove = confirmRemoveUserId === account.id;

                return (
                  <div key={membership.id} className="p-4 space-y-3 bg-white">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-display text-sm font-bold text-[var(--brand-text)]">
                            {account.nome}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                              isOwnerMember
                                ? 'bg-amber-100 text-amber-900 border border-amber-300'
                                : membership.papel === 'GERENTE'
                                  ? 'bg-sky-50 text-sky-800 border border-sky-200'
                                  : 'bg-slate-100 text-slate-700 border border-slate-200'
                            }`}
                          >
                            {ROLE_LABELS[membership.papel]}
                          </span>
                          {membership.isOriginalOwner && (
                            <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-900 text-amber-300">
                              Titular Original
                            </span>
                          )}
                          {!membership.ativo && (
                            <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-rose-100 text-rose-800">
                              Bloqueado
                            </span>
                          )}
                          {isSelf && (
                            <span className="text-[11px] font-semibold text-[#8B1E47]">
                              (Sessão Atual)
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-500 font-mono mt-0.5 break-all">{account.email}</p>
                      </div>

                      {!isOwnerMember && !isSelf && (
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <select
                            aria-label={`Alterar papel de ${account.nome}`}
                            value={membership.papel}
                            onChange={(e) =>
                              handleChangeMemberRole(
                                account.id,
                                e.target.value as 'GERENTE' | 'OPERADOR_CAIXA'
                              )
                            }
                            className="min-h-[40px] px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-[var(--brand-text)]"
                          >
                            <option value="OPERADOR_CAIXA">Funcionário</option>
                            <option value="GERENTE">Gerente</option>
                          </select>

                          <button
                            type="button"
                            onClick={() => {
                              if (isResetting) {
                                setResetTargetUserId(null);
                              } else {
                                setResetTargetUserId(account.id);
                                setResetTargetPass('');
                                setResetTargetPin('');
                              }
                            }}
                            className="min-h-[40px] px-2.5 rounded-lg border border-slate-300 text-xs font-semibold text-[var(--brand-text)] hover:bg-slate-50 flex items-center gap-1"
                          >
                            <KeyRound className="w-3.5 h-3.5" />
                            <span>Redefinir Senha/PIN</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleToggleMemberActive(account.id, !membership.ativo)}
                            className={`min-h-[40px] px-2.5 rounded-lg border text-xs font-semibold flex items-center gap-1 ${
                              membership.ativo
                                ? 'border-amber-300 text-amber-800 hover:bg-amber-50'
                                : 'border-[#E493AB] bg-[#F4B6C8]/35 text-[#5C132E] hover:bg-[#F4B6C8]/75'
                            }`}
                          >
                            {membership.ativo ? (
                              <>
                                <UserX className="w-3.5 h-3.5" />
                                <span>Bloquear</span>
                              </>
                            ) : (
                              <>
                                <UserCheck className="w-3.5 h-3.5" />
                                <span>Reativar</span>
                              </>
                            )}
                          </button>

                          {!isConfirmingRemove ? (
                            <button
                              type="button"
                              onClick={() => setConfirmRemoveUserId(account.id)}
                              className="min-h-[40px] px-2.5 rounded-lg border border-rose-200 text-xs font-semibold text-rose-700 hover:bg-rose-50"
                            >
                              Remover
                            </button>
                          ) : (
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleConfirmRemoveMember(account.id)}
                                className="min-h-[40px] px-3 rounded-lg bg-rose-600 text-white text-xs font-semibold"
                              >
                                Confirmar
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmRemoveUserId(null)}
                                className="min-h-[40px] px-2.5 rounded-lg border border-slate-300 text-xs text-slate-600"
                              >
                                Cancelar
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Permissões granulares */}
                    {isOwnerMember ? (
                      <p className="text-xs text-slate-500">
                        Proprietário possui controle total desta empresa (caixa, PDV, estoque, financeiro, relatórios, configurações e equipe).
                      </p>
                    ) : (
                      <div className="flex flex-wrap gap-2">
                        {PERMISSION_LABELS.map(({ key, label }) => {
                          const lockedManagerCash =
                            membership.papel === 'GERENTE' && key === 'abrirFecharCaixa';
                          const enabled = membership.permissions[key];
                          return (
                            <button
                              key={key}
                              type="button"
                              disabled={lockedManagerCash}
                              onClick={() => handleToggleMemberPermission(account.id, key, enabled)}
                              className={`min-h-[38px] px-3 rounded-lg border text-xs font-semibold transition-colors ${
                                lockedManagerCash
                                  ? 'bg-[#F4B6C8]/35 border-[#F4B6C8] text-[#5C132E] cursor-not-allowed'
                                  : enabled
                                    ? 'bg-[#F4B6C8]/40 border-[#E493AB] text-[#5C132E] hover:bg-[#F4B6C8]/75'
                                    : 'bg-slate-50 border-slate-200 text-slate-500 hover:bg-slate-100'
                              }`}
                            >
                              {enabled ? '✓ ' : '✕ '}
                              {label}
                              {lockedManagerCash ? ' (Gerente)' : ''}
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {/* Redefinição inline de Senha/PIN pelo Proprietário */}
                    {isResetting && (
                      <form
                        onSubmit={(e) => handleResetMemberCredentials(e, account.id)}
                        className="p-3 rounded-lg bg-slate-50 border border-slate-200 grid grid-cols-1 sm:grid-cols-4 gap-2 items-end"
                      >
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                            Nova Senha (opcional)
                          </label>
                          <input
                            type="password"
                            value={resetTargetPass}
                            onChange={(e) => setResetTargetPass(e.target.value)}
                            placeholder="Mín. 8 caracteres"
                            className="w-full min-h-[36px] px-2.5 rounded-lg border border-slate-300 bg-white text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                            Novo PIN (4-6 díg.)
                          </label>
                          <input
                            type="password"
                            inputMode="numeric"
                            maxLength={6}
                            value={resetTargetPin}
                            onChange={(e) =>
                              setResetTargetPin(e.target.value.replace(/\D+/g, '').slice(0, 6))
                            }
                            placeholder="Ex: 4321"
                            className="w-full min-h-[36px] px-2.5 rounded-lg border border-slate-300 bg-white font-mono text-xs"
                          />
                        </div>
                        <button
                          type="submit"
                          disabled={resetTargetLoading}
                          className="min-h-[36px] px-3 rounded-lg text-xs font-semibold"
                          style={{
                            backgroundColor: 'var(--brand-primary)',
                            color: 'var(--brand-on-primary)',
                          }}
                        >
                          {resetTargetLoading ? 'Salvando...' : 'Salvar Nova Credencial'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setResetTargetUserId(null)}
                          className="min-h-[36px] px-3 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-600"
                        >
                          Cancelar
                        </button>
                      </form>
                    )}
                  </div>
                );
              })}
            </div>
            {/* Convites de Acesso com Token Hash SHA-256 */}
            <div
              className="p-4 rounded-xl border border-[var(--brand-border)] space-y-4"
              style={{ backgroundColor: 'var(--brand-bg)' }}
            >
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2">
                  <Mail className="w-4 h-4 text-[var(--brand-primary)]" />
                  <h4 className="text-sm font-bold text-[var(--brand-text)]">
                    Convites de Acesso (Token Seguro · Uso Único)
                  </h4>
                </div>
                <span className="text-[11px] font-mono text-slate-500">
                  {companyInvitations.filter((i) => i.status === 'PENDING').length} pendente(s)
                </span>
              </div>

              <form
                onSubmit={handleCreateInvitationSubmit}
                className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end"
              >
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    E-mail do Convidado *
                  </label>
                  <input
                    type="email"
                    required
                    value={inviteEmailDraft}
                    onChange={(e) => setInviteEmailDraft(e.target.value)}
                    placeholder="convidado@empresa.com"
                    className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 bg-white text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Papel Inicial *
                  </label>
                  <select
                    value={inviteRoleDraft}
                    onChange={(e) =>
                      setInviteRoleDraft(e.target.value as 'GERENTE' | 'OPERADOR_CAIXA')
                    }
                    className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 bg-white text-sm font-medium"
                  >
                    <option value="OPERADOR_CAIXA">Funcionário</option>
                    <option value="GERENTE">Gerente</option>
                  </select>
                </div>
                <button
                  type="submit"
                  disabled={inviteSubmitting}
                  className="min-h-[40px] px-4 rounded-lg text-xs sm:text-sm font-semibold transition-opacity hover:opacity-95 disabled:opacity-60"
                  style={{
                    backgroundColor: 'var(--brand-primary)',
                    color: 'var(--brand-on-primary)',
                  }}
                >
                  {inviteSubmitting ? 'Gerando...' : 'Gerar Convite'}
                </button>
              </form>

              {generatedInviteToken && (
                <div className="p-3 rounded-lg bg-slate-950 text-amber-200 border border-amber-500/40 space-y-2">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-amber-400">
                    Token do Convite (copie agora — apenas o hash SHA-256 fica salvo):
                  </p>
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <code className="font-mono text-xs sm:text-sm font-bold break-all">
                      {generatedInviteToken}
                    </code>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(generatedInviteToken);
                        setInviteTokenCopied(true);
                      }}
                      className="min-h-[40px] px-3 py-1.5 rounded bg-amber-500 text-slate-950 text-xs font-bold flex items-center justify-center gap-1 shrink-0"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>{inviteTokenCopied ? 'Copiado' : 'Copiar'}</span>
                    </button>
                  </div>
                </div>
              )}

              {companyInvitations.length > 0 && (
                <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg bg-white">
                  {companyInvitations.slice(0, 10).map((inv) => (
                    <div
                      key={inv.id}
                      className="px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <span className="font-mono font-semibold text-[var(--brand-text)]">
                          {inv.email}
                        </span>{' '}
                        <span className="text-slate-500">· {ROLE_LABELS[inv.papel]}</span>
                        <span className="ml-2 px-1.5 py-0.5 rounded text-[10px] font-semibold border border-slate-200 bg-slate-50">
                          {inv.status}
                        </span>
                      </div>
                      {inv.status === 'PENDING' && (
                        <button
                          type="button"
                          onClick={() => {
                            const res = revokeCompanyInvitation(inv.id);
                            if (!res.ok) {
                              setTeamFeedback({
                                type: 'error',
                                text: res.error || 'Não foi possível revogar o convite.',
                              });
                            }
                          }}
                          className="min-h-[36px] px-3 py-1 rounded border border-rose-200 text-rose-700 hover:bg-rose-50 font-semibold"
                        >
                          Revogar
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Segurança do Proprietário: Chave de Recuperação & Transferência de Propriedade */}
      {canManageTeam && (
        <section className="bg-white border border-[var(--brand-border)] rounded-xl p-5 space-y-5">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-5 h-5 text-[var(--brand-primary)]" />
            <div>
              <h3 className="font-display text-base font-bold text-[var(--brand-text)]">
                Segurança do Proprietário e Governança
              </h3>
              <p className="text-xs text-slate-500">
                Rotação de chave de recuperação de uso único e transferência controlada de propriedade.
              </p>
            </div>
          </div>

          {securityFeedback && (
            <div
              className={`p-3 rounded-lg border text-xs font-medium ${
                securityFeedback.type === 'error'
                  ? 'bg-rose-50 border-rose-200 text-rose-800'
                  : 'bg-[#F4B6C8]/30 border-[#F4B6C8] text-[#5C132E]'
              }`}
            >
              {securityFeedback.text}
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Rotação de Chave de Recuperação */}
            <div
              className="p-4 rounded-xl border border-[var(--brand-border)] space-y-3"
              style={{ backgroundColor: 'var(--brand-bg)' }}
            >
              <h4 className="text-sm font-bold text-[var(--brand-text)]">
                Rotacionar Chave de Recuperação
              </h4>
              <p className="text-xs text-slate-600 leading-relaxed">
                Gera uma nova chave criptográfica de uso único para recuperação offline e invalida imediatamente qualquer chave anterior.
              </p>
              <form onSubmit={handleRotateRecoveryKeySubmit} className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Confirme sua Senha Atual *
                  </label>
                  <input
                    type="password"
                    required
                    value={rotatePassInput}
                    onChange={(e) => setRotatePassInput(e.target.value)}
                    placeholder="Senha atual do proprietário"
                    className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 bg-white text-sm"
                  />
                </div>
                <button
                  type="submit"
                  disabled={rotateLoading}
                  className="min-h-[40px] px-4 rounded-lg text-xs font-semibold transition-opacity hover:opacity-95 disabled:opacity-60"
                  style={{
                    backgroundColor: 'var(--brand-primary)',
                    color: 'var(--brand-on-primary)',
                  }}
                >
                  {rotateLoading ? 'Gerando...' : 'Gerar Nova Chave de Recuperação'}
                </button>
              </form>

              {newGeneratedRecoveryKey && (
                <div className="p-3 rounded-lg bg-slate-950 text-amber-200 border border-amber-500/40 space-y-2">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-amber-400">
                    Guarde em local seguro (uso único):
                  </p>
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <code className="font-mono text-xs sm:text-sm font-bold tracking-wider break-all">
                      {newGeneratedRecoveryKey}
                    </code>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(newGeneratedRecoveryKey);
                        setRecoveryKeyCopied(true);
                      }}
                      className="min-h-[40px] px-3 py-1.5 rounded bg-amber-500 text-slate-950 text-xs font-bold flex items-center justify-center gap-1 shrink-0"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>{recoveryKeyCopied ? 'Copiada' : 'Copiar'}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Transferência de Propriedade */}
            <div
              className="p-4 rounded-xl border border-[var(--brand-border)] space-y-3"
              style={{ backgroundColor: 'var(--brand-bg)' }}
            >
              <h4 className="text-sm font-bold text-[var(--brand-text)]">
                Transferir Propriedade da Empresa
              </h4>
              {!isOriginalOwner ? (
                <p className="text-xs text-slate-600">
                  Apenas o proprietário titular atual desta empresa pode transferir a propriedade para outro colaborador ativo.
                </p>
              ) : eligibleTransferTargets.length === 0 ? (
                <p className="text-xs text-slate-600">
                  Cadastre primeiro outro colaborador ativo nesta empresa para habilitar a transferência de propriedade.
                </p>
              ) : (
                <form onSubmit={handleTransferOwnershipSubmit} className="space-y-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">
                      Novo Proprietário Titular *
                    </label>
                    <select
                      required
                      value={transferTargetUserId}
                      onChange={(e) => setTransferTargetUserId(e.target.value)}
                      className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 bg-white text-sm"
                    >
                      <option value="">Selecione um colaborador ativo...</option>
                      {eligibleTransferTargets.map((m) => (
                        <option key={m.account.id} value={m.account.id}>
                          {m.account.nome} ({m.account.email})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-600 mb-1">
                        Seu Novo Papel Após Transferência
                      </label>
                      <select
                        value={transferPrevRole}
                        onChange={(e) =>
                          setTransferPrevRole(e.target.value as 'GERENTE' | 'OPERADOR_CAIXA')
                        }
                        className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 bg-white text-sm"
                      >
                        <option value="GERENTE">Gerente</option>
                        <option value="OPERADOR_CAIXA">Funcionário</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-600 mb-1">
                        Sua Senha Atual *
                      </label>
                      <input
                        type="password"
                        required
                        value={transferOwnerPass}
                        onChange={(e) => setTransferOwnerPass(e.target.value)}
                        placeholder="Confirme sua senha"
                        className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 bg-white text-sm"
                      />
                    </div>
                  </div>

                  <label className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={transferAck}
                      onChange={(e) => setTransferAck(e.target.checked)}
                      className="mt-0.5 h-4 w-4 rounded border-slate-300"
                    />
                    <span>
                      Entendo que perderei o cargo de Proprietário (ADMIN) nesta empresa imediatamente após confirmar.
                    </span>
                  </label>

                  <button
                    type="submit"
                    disabled={transferLoading || !transferTargetUserId || !transferAck}
                    className="min-h-[40px] px-4 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:bg-slate-300 disabled:text-slate-500 text-white text-xs font-semibold transition-colors"
                  >
                    {transferLoading ? 'Transferindo...' : 'Transferir Propriedade'}
                  </button>
                </form>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Auditoria de Identidade e Permissões (Apenas Proprietário) */}
      {canManageTeam && (
        <section className="bg-white border border-[var(--brand-border)] rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-[var(--brand-border)] flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <History className="w-4 h-4 text-[var(--brand-primary)]" />
              <div>
                <h3 className="font-display text-base font-bold text-[var(--brand-text)]">
                  Auditoria de Identidade e Permissões ({companyIdentityAudits.length})
                </h3>
                <p className="text-xs text-slate-500">
                  Registro de logins, criação de usuários, concessões/revogações, bloqueios e acessos negados.
                </p>
              </div>
            </div>
          </div>

          <div className="p-4 bg-amber-50/70 border-b border-amber-200 flex items-start gap-2.5 text-xs text-amber-900">
            <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <p className="leading-relaxed">
              <strong>Transparência de Segurança Offline:</strong> Enquanto o sistema opera offline no navegador, os hashes criptográficos (PBKDF2-SHA256) e registros residem no{' '}
              <code className="font-mono">localStorage</code> deste dispositivo. Um usuário com acesso físico e conhecimento técnico (DevTools) pode inspecionar ou adulterar dados locais; a blindagem definitiva contra adulteração ocorre no servidor com Supabase Auth + RLS e triggers SQL.
            </p>
          </div>

          <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
            {companyIdentityAudits.length === 0 ? (
              <p className="p-6 text-center text-xs text-slate-500">
                Nenhum evento de identidade registrado para esta empresa ainda.
              </p>
            ) : (
              companyIdentityAudits.slice(0, 60).map((log) => (
                <div key={log.id} className="px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`px-2 py-0.5 rounded font-semibold text-[11px] ${
                          log.action.includes('DENIED') ||
                          log.action === 'CASH_AUTH_REVOKED' ||
                          log.action === 'USER_BLOCKED'
                            ? 'bg-rose-50 text-rose-800 border border-rose-200'
                            : 'bg-slate-100 text-slate-800 border border-slate-200'
                        }`}
                      >
                        {AUDIT_ACTION_LABELS[log.action] || log.action}
                      </span>
                      {log.actorUserName && (
                        <span className="font-semibold text-[var(--brand-text)]">
                          Por: {log.actorUserName}
                        </span>
                      )}
                      {log.targetUserName && (
                        <span className="text-slate-600">→ Alvo: {log.targetUserName}</span>
                      )}
                      {log.authMethod && (
                        <span className="font-mono text-[10px] text-slate-400">
                          [{log.authMethod}]
                        </span>
                      )}
                    </div>
                    <p className="text-slate-600">{log.details}</p>
                  </div>
                  <span className="font-mono text-[11px] text-slate-400 shrink-0 tabular-nums">
                    {formatDateTime(log.createdAt)}
                  </span>
                </div>
              ))
            )}
          </div>
        </section>
      )}

      {/* Seção Arquitetura de Dados & Persistência */}
      <section className="bg-white border border-[var(--brand-border)] rounded-xl p-5 space-y-4">
        <div className="flex items-start gap-3">
          <div
            className="w-10 h-10 rounded-lg border border-[var(--brand-border)] flex items-center justify-center shrink-0"
            style={{ backgroundColor: 'var(--brand-bg)' }}
          >
            <Database className="w-5 h-5 text-[var(--brand-text)]" />
          </div>
          <div className="min-w-0 flex-1">
            <h3 className="font-display text-base font-bold text-[var(--brand-text)]">
              Camada de Dados e Preparação para Banco de Dados
            </h3>
            <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
              Provedor atual:{' '}
              <strong className="text-[var(--brand-text)]">{repositoryDriver}</strong>. Todas as
              operações de empresas, personalização visual, categorias, produtos, movimentações de
              estoque, vendas e financeiro utilizam os contratos desacoplados{' '}
              <code className="font-mono text-[11px] bg-slate-100 px-1.5 py-0.5 rounded">
                IGestaoRepository
              </code>{' '}
              e{' '}
              <code className="font-mono text-[11px] bg-slate-100 px-1.5 py-0.5 rounded">
                IRemoteGestaoAdapter
              </code>{' '}
              com esquema SQL e RLS multiempresa pronto para conexão futura ao Supabase.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-slate-100 text-xs">
          <div
            className="p-3 rounded-lg border border-[var(--brand-border)]"
            style={{ backgroundColor: 'var(--brand-bg)' }}
          >
            <span className="text-slate-500 block">Adaptador Ativo</span>
            <span className="font-mono font-bold text-[var(--brand-text)] uppercase">
              {storageMode}
            </span>
            <span className="block text-[11px] text-slate-500 mt-0.5">
              Offline-first preservado
            </span>
          </div>
          <div
            className="p-3 rounded-lg border border-[var(--brand-border)]"
            style={{ backgroundColor: 'var(--brand-bg)' }}
          >
            <span className="text-slate-500 block">Status de Sincronização</span>
            <span className="font-mono font-bold text-[var(--brand-text)]">{syncStatus}</span>
            <span className="block text-[11px] text-slate-500 mt-0.5">
              {isOnline ? 'Dispositivo online' : 'Sem internet (offline)'} · {pendingSyncCount}{' '}
              registro(s) na fila
            </span>
          </div>
          <div
            className="p-3 rounded-lg border border-[var(--brand-border)]"
            style={{ backgroundColor: 'var(--brand-bg)' }}
          >
            <span className="text-slate-500 block">Sessão e Perfil RBAC</span>
            <span className="font-mono font-bold text-[var(--brand-text)]">
              {currentMembership ? ROLE_LABELS[currentMembership.papel] : 'Não autenticado'}
            </span>
            <span className="block text-[11px] text-slate-500 mt-0.5 truncate">
              {currentUser ? `${currentUser.nome} · Offline PBKDF2` : 'Aguardando login'}
            </span>
          </div>
          <div
            className="p-3 rounded-lg border border-[var(--brand-border)]"
            style={{ backgroundColor: 'var(--brand-bg)' }}
          >
            <span className="text-slate-500 block">Tema Ativo na Plataforma</span>
            <span className="font-mono font-bold text-[#8B1E47] truncate block">
              {activeTheme.nomeComercial}
            </span>
            <span className="block text-[11px] text-slate-500 mt-0.5 truncate">
              Isolado por companyId
            </span>
          </div>
        </div>

        {canManageCompany && (
          <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={exportBackup}
              className="min-h-[44px] px-4 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs sm:text-sm font-semibold text-[var(--brand-text)] flex items-center gap-2"
            >
              <Download className="w-4 h-4" />
              <span>Exportar Backup JSON</span>
            </button>

            {!confirmReset ? (
              <button
                type="button"
                onClick={() => setConfirmReset(true)}
                className="min-h-[44px] px-4 rounded-lg border border-rose-200 text-xs sm:text-sm font-semibold text-rose-700 hover:bg-rose-50 flex items-center gap-2"
              >
                <RotateCcw className="w-4 h-4" />
                <span>Restaurar Dados Demonstrativos</span>
              </button>
            ) : (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const res = resetDemoData();
                    setConfirmReset(false);
                    if (!res.ok) {
                      setFeedback({
                        type: 'error',
                        text: res.error || 'Não foi possível restaurar os dados demonstrativos.',
                      });
                      return;
                    }
                    setFeedback({
                      type: 'success',
                      text: 'Dados demonstrativos restaurados com sucesso.',
                    });
                  }}
                  className="min-h-[44px] px-4 rounded-lg bg-rose-600 text-white text-xs sm:text-sm font-semibold"
                >
                  Confirmar Restauração
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmReset(false)}
                  className="min-h-[44px] px-3 rounded-lg border border-slate-300 text-xs font-semibold text-slate-600"
                >
                  Cancelar
                </button>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Modal Cadastro / Edição de Empresa */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full sm:max-w-lg bg-white rounded-t-2xl sm:rounded-xl border border-[var(--brand-border)] overflow-hidden shadow-xl max-h-[92vh] flex flex-col">
            <div
              className="px-5 py-4 flex items-center justify-between shrink-0 border-b-2"
              style={{
                backgroundColor: 'var(--brand-banner-bg)',
                color: 'var(--brand-banner-text)',
                borderBottomColor: 'var(--brand-accent)',
              }}
            >
              <h3 className="font-display text-base font-bold">
                {editingCompany ? 'Editar Empresa' : 'Cadastrar Nova Empresa'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg hover:bg-black/10"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-5 space-y-4 overflow-y-auto">
              {modalError && (
                <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs font-medium text-rose-800">
                  {modalError}
                </div>
              )}
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Nome Fantasia (Mercado / Mercearia) *
                </label>
                <input
                  type="text"
                  required
                  value={nomeFantasia}
                  onChange={(e) => setNomeFantasia(e.target.value)}
                  placeholder="Ex: Supermercado Avanty Centro"
                  className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Razão Social
                </label>
                <input
                  type="text"
                  value={razaoSocial}
                  onChange={(e) => setRazaoSocial(e.target.value)}
                  placeholder="Ex: Avanty Comércio Varejista Ltda"
                  className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    CNPJ *
                  </label>
                  <input
                    type="text"
                    required
                    value={cnpj}
                    onChange={(e) => setCnpj(maskCNPJ(e.target.value))}
                    placeholder="00.000.000/0001-00"
                    className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Inscrição Estadual
                  </label>
                  <input
                    type="text"
                    value={inscricaoEstadual}
                    onChange={(e) => setInscricaoEstadual(e.target.value)}
                    placeholder="Opcional"
                    className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 font-mono text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Telefone / WhatsApp
                  </label>
                  <input
                    type="text"
                    value={telefone}
                    onChange={(e) => setTelefone(maskPhone(e.target.value))}
                    placeholder="(11) 99999-9999"
                    className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Responsável
                  </label>
                  <input
                    type="text"
                    value={responsavel}
                    onChange={(e) => setResponsavel(e.target.value)}
                    placeholder="Nome do gerente / sócio"
                    className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Endereço
                  </label>
                  <input
                    type="text"
                    value={endereco}
                    onChange={(e) => setEndereco(e.target.value)}
                    placeholder="Rua, Avenida, Número"
                    className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Cidade / UF
                  </label>
                  <input
                    type="text"
                    value={cidadeUf}
                    onChange={(e) => setCidadeUf(e.target.value)}
                    placeholder="Ex: São Paulo / SP"
                    className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
              </div>

              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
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
                  {editingCompany ? 'Salvar Alterações' : 'Cadastrar Empresa'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal de Confirmação Dupla para Exclusão de Empresa */}
      {deleteCompanyTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full sm:max-w-md bg-white rounded-t-2xl sm:rounded-xl border border-rose-200 overflow-hidden shadow-xl max-h-[92dvh] flex flex-col">
            <div className="px-5 py-4 bg-rose-50 border-b border-rose-200 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 text-rose-900">
                <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0" />
                <h3 className="font-display text-base font-bold">
                  Confirmar Exclusão de Empresa
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setDeleteCompanyTarget(null)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-rose-700 hover:bg-rose-100"
                aria-label="Fechar"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleConfirmDeleteCompany} className="p-5 space-y-4 overflow-y-auto pb-safe">
              <div className="text-sm text-slate-700 space-y-2">
                <p>
                  Você está prestes a excluir{' '}
                  <strong className="text-slate-900">{deleteCompanyTarget.nomeFantasia}</strong> (
                  <span className="font-mono text-xs">{deleteCompanyTarget.cnpj}</span>).
                </p>
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600 space-y-1">
                  <p className="font-semibold text-slate-800">
                    Registros exclusivos desta unidade que serão removidos:
                  </p>
                  <p>
                    •{' '}
                    {db.products.filter((p) => p.companyId === deleteCompanyTarget.id).length}{' '}
                    produtos ·{' '}
                    {db.sales.filter((s) => s.companyId === deleteCompanyTarget.id).length} vendas ·{' '}
                    {db.transactions.filter((t) => t.companyId === deleteCompanyTarget.id).length}{' '}
                    lançamentos financeiros
                  </p>
                  <p className="text-[#8B1E47] font-medium pt-0.5">
                    Todas as demais empresas cadastradas permanecerão intactas.
                  </p>
                </div>
              </div>

              {deleteModalError && (
                <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800 font-medium">
                  {deleteModalError}
                </div>
              )}

              <label className="flex items-start gap-2.5 p-3 rounded-lg border border-slate-200 cursor-pointer hover:bg-slate-50">
                <input
                  type="checkbox"
                  checked={deleteAckConfirmed}
                  onChange={(e) => {
                    setDeleteAckConfirmed(e.target.checked);
                    setDeleteModalError(null);
                  }}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-rose-600 focus:ring-rose-500"
                />
                <span className="text-xs text-slate-700 leading-relaxed">
                  Entendo que esta exclusão é permanente e remove apenas os dados de{' '}
                  <strong>{deleteCompanyTarget.nomeFantasia}</strong>.
                </span>
              </label>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Digite <span className="font-mono text-rose-700">EXCLUIR</span> para confirmar:
                </label>
                <input
                  type="text"
                  value={deleteKeywordInput}
                  onChange={(e) => {
                    setDeleteKeywordInput(e.target.value);
                    setDeleteModalError(null);
                  }}
                  placeholder="EXCLUIR"
                  className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 font-mono text-sm uppercase focus:outline-none focus:ring-2 focus:ring-rose-500"
                />
              </div>

              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setDeleteCompanyTarget(null)}
                  className="flex-1 min-h-[44px] rounded-xl border border-slate-300 text-sm font-semibold text-slate-700"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={
                    !deleteAckConfirmed ||
                    deleteKeywordInput.trim().toUpperCase() !== 'EXCLUIR'
                  }
                  className="flex-1 min-h-[44px] rounded-xl bg-rose-600 hover:bg-rose-700 disabled:bg-slate-300 disabled:text-slate-500 disabled:cursor-not-allowed text-white text-sm font-semibold transition-colors"
                >
                  Excluir Definitivamente
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
