import React, { useEffect } from 'react';
import { CheckCircle2, Lock, Printer, Unlock, X } from 'lucide-react';

export type CashStatusMessageKind = 'opening' | 'closing';

export interface CashStatusMessageContent {
  brand: string;
  headline: string;
  subline: string;
  reference?: string;
  blessing: string;
}

export const CASH_STATUS_MESSAGES: Record<CashStatusMessageKind, CashStatusMessageContent> = {
  opening: {
    brand: 'AVANTY GESTÃO',
    headline: '"O Senhor é meu pastor e nada me faltará."',
    reference: 'SALMOS 23:1',
    subline: '"Que Deus abençoe seu dia e seu trabalho!"',
    blessing: 'Caixa aberto e pronto para operar.',
  },
  closing: {
    brand: 'AVANTY GESTÃO',
    headline: '"Caixa fechado!"',
    subline: '"Obrigado, Deus, pela bênção de hoje!"',
    blessing: '"Que amanhã seja um novo dia de conquistas!"',
  },
};

interface CashStatusMessageModalProps {
  kind: CashStatusMessageKind | null;
  onClose: () => void;
  onOpenReport?: () => void;
}

export const CashStatusMessageModal: React.FC<CashStatusMessageModalProps> = ({
  kind,
  onClose,
  onOpenReport,
}) => {
  useEffect(() => {
    if (!kind) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [kind, onClose]);

  if (!kind) return null;

  const content = CASH_STATUS_MESSAGES[kind];
  const isOpening = kind === 'opening';

  return (
    <div
      className="no-print avanty-gold-overlay-enter fixed inset-0 z-[60] flex items-center justify-center p-4 sm:p-6 bg-black/80 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cash-status-message-brand"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        className="avanty-gold-card-enter relative w-full max-w-md rounded-2xl overflow-hidden border shadow-[0_24px_70px_-15px_rgba(0,0,0,0.85)]"
        style={{
          background:
            'radial-gradient(circle at 50% 0%, rgba(212, 175, 55, 0.14) 0%, #0B0B0D 58%, #050506 100%)',
          borderColor: 'rgba(212, 175, 55, 0.42)',
        }}
      >
        {/* Linha dourada superior de acabamento */}
        <div
          className="h-1 w-full"
          style={{
            background:
              'linear-gradient(90deg, rgba(168,128,36,0.25) 0%, #E6C35C 50%, rgba(168,128,36,0.25) 100%)',
          }}
        />

        <button
          type="button"
          onClick={onClose}
          aria-label="Fechar mensagem"
          className="absolute top-3.5 right-3.5 min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-[#D8C79C]/80 hover:text-[#F5DC8B] hover:bg-white/5 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E6C35C]"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="px-6 pt-8 pb-7 sm:px-9 sm:pt-10 sm:pb-8 text-center space-y-5">
          {/* Emblema de confirmação */}
          <div className="flex flex-col items-center gap-3">
            <div
              className="w-14 h-14 rounded-full flex items-center justify-center border"
              style={{
                background:
                  'linear-gradient(145deg, rgba(230, 195, 92, 0.2), rgba(168, 128, 36, 0.08))',
                borderColor: 'rgba(230, 195, 92, 0.5)',
                color: '#F2D272',
              }}
            >
              {isOpening ? <Unlock className="w-6 h-6" /> : <Lock className="w-6 h-6" />}
            </div>

            <div className="space-y-1.5">
              <p
                id="cash-status-message-brand"
                className="font-display text-xs sm:text-sm font-bold tracking-[0.26em] text-[#E6C35C]"
              >
                {content.brand}
              </p>
              <div
                className="mx-auto w-14 h-px"
                style={{
                  background:
                    'linear-gradient(90deg, transparent 0%, rgba(230, 195, 92, 0.75) 50%, transparent 100%)',
                }}
              />
            </div>
          </div>

          {/* Mensagem principal */}
          {isOpening ? (
            <div className="space-y-4">
              <blockquote className="font-display text-xl sm:text-2xl font-semibold leading-snug text-[#FAF6EB] text-balance">
                {content.headline}
              </blockquote>
              <p className="text-xs sm:text-sm font-bold tracking-[0.22em] text-[#E6C35C]">
                {content.reference}
              </p>
              <p className="text-sm sm:text-base font-medium leading-relaxed text-[#E7DFCA]">
                {content.subline}
              </p>
            </div>
          ) : (
            <div className="space-y-3.5">
              <h2 className="font-display text-2xl sm:text-[1.7rem] font-bold tracking-tight text-[#F5DC8B]">
                {content.headline}
              </h2>
              <p className="text-base sm:text-lg font-medium leading-relaxed text-[#FAF6EB]">
                {content.subline}
              </p>
              <p className="text-sm sm:text-base font-medium leading-relaxed text-[#E2D6B8]">
                {content.blessing}
              </p>
            </div>
          )}

          {/* Ações */}
          <div className="pt-3 flex flex-col sm:flex-row gap-2.5">
            {!isOpening && onOpenReport && (
              <button
                type="button"
                onClick={onOpenReport}
                className="w-full sm:flex-1 min-h-[44px] px-4 py-2.5 rounded-xl border text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors hover:bg-white/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E6C35C] whitespace-nowrap"
                style={{
                  borderColor: 'rgba(230, 195, 92, 0.45)',
                  color: '#F5DC8B',
                }}
              >
                <Printer className="w-4 h-4 shrink-0" />
                <span>Ver Relatório / Imprimir</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="w-full sm:flex-1 min-h-[44px] px-5 py-2.5 rounded-xl text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 transition-opacity hover:opacity-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F5DC8B] whitespace-nowrap"
              style={{
                background: 'linear-gradient(135deg, #F3D578 0%, #D4AF37 55%, #B88B23 100%)',
                color: '#09090B',
              }}
            >
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{isOpening ? 'Iniciar Atendimentos' : 'Concluir'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
