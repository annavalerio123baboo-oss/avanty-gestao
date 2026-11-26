import { Company, CompanyBranding, CompanyBrandingColors } from '../types/domain';

export const AVANTY_DEFAULT_COLORS: CompanyBrandingColors = {
  primary: '#0891B2',
  soft: '#E0F2FE',
  accent: '#22D3EE',
  background: '#F4F7FA',
  text: '#0B1E3D',
};

export const CANTINHO_TIA_FE_COLORS: CompanyBrandingColors = {
  primary: '#78A982',
  soft: '#DCEEDD',
  accent: '#E8A0B5',
  background: '#F5FAF4',
  text: '#315D3B',
};

export const AVANTY_DEFAULT_BRANDING: CompanyBranding = {
  nomeComercial: 'AVANTY GESTÃO',
  presetId: 'avanty_default',
  colors: { ...AVANTY_DEFAULT_COLORS },
};

export const CANTINHO_TIA_FE_BRANDING: CompanyBranding = {
  nomeComercial: 'Cantinho da Tia Fê',
  presetId: 'cantinho_tia_fe',
  colors: { ...CANTINHO_TIA_FE_COLORS },
};

export interface ResolvedCompanyTheme {
  nomeComercial: string;
  logoUrl?: string;
  presetId: 'avanty_default' | 'cantinho_tia_fe' | 'custom';
  isLightTheme: boolean;
  colors: CompanyBrandingColors;
  primaryHover: string;
  onPrimary: string;
  sidebarBg: string;
  sidebarText: string;
  sidebarMutedText: string;
  sidebarBorder: string;
  sidebarControlBg: string;
  bannerBg: string;
  bannerText: string;
  bannerMutedText: string;
  borderColor: string;
  mutedText: string;
  cssVariables: Record<string, string>;
}

const HEX_COLOR_RE = /^#([0-9A-Fa-f]{6})$/;

export function isValidHexColor(value: string): boolean {
  return HEX_COLOR_RE.test(value.trim());
}

export function normalizeHexColor(value: string, fallback: string): string {
  const trimmed = (value || '').trim();
  if (HEX_COLOR_RE.test(trimmed)) {
    return trimmed.toUpperCase();
  }
  return fallback;
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = normalizeHexColor(hex, '#000000').slice(1);
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16),
  };
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((n) => n.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}

export function mixHex(hexA: string, hexB: string, ratioB: number): string {
  const a = hexToRgb(hexA);
  const b = hexToRgb(hexB);
  const t = Math.max(0, Math.min(1, ratioB));
  return rgbToHex(
    a.r + (b.r - a.r) * t,
    a.g + (b.g - a.g) * t,
    a.b + (b.b - a.b) * t
  );
}

function relativeLuminance(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  const toLinear = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

export function contrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

export function getReadableOnColor(bgHex: string, preferredDark = '#17331E'): string {
  const whiteContrast = contrastRatio(bgHex, '#FFFFFF');
  if (whiteContrast >= 4.5) return '#FFFFFF';
  const darkContrast = contrastRatio(bgHex, preferredDark);
  if (darkContrast >= 4.5) return preferredDark;
  return whiteContrast >= darkContrast ? '#FFFFFF' : '#111827';
}

export function sanitizeLogoUrl(rawUrl?: string): string | undefined {
  if (!rawUrl) return undefined;
  const trimmed = rawUrl.trim();
  if (!trimmed) return undefined;
  // Permite apenas data URLs raster seguras (PNG/JPEG/WebP/GIF) ou HTTP(S)
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export async function resizeLogoImageFile(file: File): Promise<string> {
  const isImageMime = file.type.startsWith('image/');
  const isImageExt = /\.(png|jpe?g|webp|gif|bmp|avif|heic|heif)$/i.test(file.name || '');
  if ((!isImageMime && !isImageExt) || file.type === 'image/svg+xml') {
    throw new Error('Formato inválido. Selecione uma imagem PNG, JPG, WebP ou da galeria.');
  }
  if (file.size > 8 * 1024 * 1024) {
    throw new Error('A imagem deve ter no máximo 8 MB.');
  }

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Não foi possível ler o arquivo de imagem.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () =>
        reject(new Error('Não foi possível abrir esta imagem. Tente PNG ou JPG da galeria.'));
      img.onload = () => {
        const naturalWidth = Math.max(img.naturalWidth || img.width, 1);
        const naturalHeight = Math.max(img.naturalHeight || img.height, 1);
        const maxSide = 320;
        const scale = Math.min(1, maxSide / Math.max(naturalWidth, naturalHeight));
        const width = Math.max(1, Math.round(naturalWidth * scale));
        const height = Math.max(1, Math.round(naturalHeight * scale));

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Falha ao processar a imagem no navegador.'));
          return;
        }
        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        const outputType = file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png';
        const dataUrl = canvas.toDataURL(outputType, 0.9);
        resolve(dataUrl);
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

export function resolveCompanyTheme(company: Company): ResolvedCompanyTheme {
  const raw = company.branding;
  const presetId = raw?.presetId || 'avanty_default';
  const baseDefaults =
    presetId === 'cantinho_tia_fe' ? CANTINHO_TIA_FE_COLORS : AVANTY_DEFAULT_COLORS;

  const colors: CompanyBrandingColors = {
    primary: normalizeHexColor(raw?.colors?.primary || '', baseDefaults.primary),
    soft: normalizeHexColor(raw?.colors?.soft || '', baseDefaults.soft),
    accent: normalizeHexColor(raw?.colors?.accent || '', baseDefaults.accent),
    background: normalizeHexColor(raw?.colors?.background || '', baseDefaults.background),
    text: normalizeHexColor(raw?.colors?.text || '', baseDefaults.text),
  };

  const nomeComercial = (raw?.nomeComercial || company.nomeFantasia || 'AVANTY GESTÃO').trim();
  const logoUrl = sanitizeLogoUrl(raw?.logoUrl);

  // Preserva o visual azul-marinho clássico quando a empresa usa o padrão AVANTY sem customização clara
  const isAvantyDefault =
    presetId === 'avanty_default' &&
    colors.primary === AVANTY_DEFAULT_COLORS.primary &&
    colors.background === AVANTY_DEFAULT_COLORS.background;

  const preferredDarkOnPrimary = mixHex(colors.text, '#091A0D', 0.45);
  const onPrimary = getReadableOnColor(colors.primary, preferredDarkOnPrimary);
  const primaryHover = mixHex(colors.primary, '#000000', 0.12);

  const sidebarBg = isAvantyDefault ? '#0A192F' : colors.soft;
  const sidebarText = isAvantyDefault
    ? '#FFFFFF'
    : contrastRatio(sidebarBg, colors.text) >= 4.5
    ? colors.text
    : getReadableOnColor(sidebarBg, '#17331E');
  const sidebarMutedText = isAvantyDefault
    ? '#CBD5E1'
    : mixHex(sidebarText, sidebarBg, 0.25);
  const sidebarBorder = isAvantyDefault
    ? 'rgba(255, 255, 255, 0.12)'
    : mixHex(colors.soft, colors.text, 0.18);
  const sidebarControlBg = isAvantyDefault
    ? '#112748'
    : mixHex('#FFFFFF', colors.soft, 0.35);

  const bannerBg = isAvantyDefault ? '#0A192F' : colors.soft;
  const bannerText = isAvantyDefault ? '#FFFFFF' : sidebarText;
  const bannerMutedText = isAvantyDefault
    ? '#CBD5E1'
    : mixHex(bannerText, bannerBg, 0.22);

  const borderColor = mixHex(colors.soft, colors.text, 0.16);
  const mutedText = mixHex(colors.text, colors.background, 0.34);

  const cssVariables: Record<string, string> = {
    '--brand-primary': colors.primary,
    '--brand-primary-hover': primaryHover,
    '--brand-on-primary': onPrimary,
    '--brand-soft': colors.soft,
    '--brand-accent': colors.accent,
    '--brand-bg': colors.background,
    '--brand-text': colors.text,
    '--brand-muted': mutedText,
    '--brand-border': borderColor,
    '--brand-sidebar-bg': sidebarBg,
    '--brand-sidebar-text': sidebarText,
    '--brand-sidebar-muted': sidebarMutedText,
    '--brand-sidebar-border': sidebarBorder,
    '--brand-sidebar-control': sidebarControlBg,
    '--brand-banner-bg': bannerBg,
    '--brand-banner-text': bannerText,
    '--brand-banner-muted': bannerMutedText,
  };

  return {
    nomeComercial,
    logoUrl,
    presetId,
    isLightTheme: !isAvantyDefault,
    colors,
    primaryHover,
    onPrimary,
    sidebarBg,
    sidebarText,
    sidebarMutedText,
    sidebarBorder,
    sidebarControlBg,
    bannerBg,
    bannerText,
    bannerMutedText,
    borderColor,
    mutedText,
    cssVariables,
  };
}
