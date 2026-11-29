import React, { useEffect, useRef, useState } from 'react';
import {
  BarcodeFormat,
  BinaryBitmap,
  DecodeHintType,
  HTMLCanvasElementLuminanceSource,
  HybridBinarizer,
  MultiFormatReader,
  NotFoundException,
} from '@zxing/library';
import { AlertTriangle, Camera, ScanBarcode, X } from 'lucide-react';
import { Product } from '../types/domain';

interface BarcodeScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onDetected: (barcode: string) => void;
  sampleProducts?: Product[];
}

type DecoderEngine = 'native' | 'zxing' | 'manual_only' | null;

function createZxingFallbackReader(): MultiFormatReader {
  const reader = new MultiFormatReader();
  const hints = new Map<DecodeHintType, unknown>();
  hints.set(DecodeHintType.POSSIBLE_FORMATS, [
    BarcodeFormat.EAN_13,
    BarcodeFormat.EAN_8,
    BarcodeFormat.CODE_128,
    BarcodeFormat.UPC_A,
    BarcodeFormat.UPC_E,
  ]);
  hints.set(DecodeHintType.TRY_HARDER, true);
  reader.setHints(hints);
  return reader;
}

function describeCameraError(err: unknown): string {
  const errName =
    err && typeof err === 'object' && 'name' in err ? String((err as { name: unknown }).name) : '';

  if (typeof window !== 'undefined' && window.isSecureContext === false) {
    return 'A câmera exige conexão segura (HTTPS) neste navegador. Digite o código EAN ou AVT manualmente abaixo.';
  }
  if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
    return 'Permissão da câmera negada pelo navegador. Libere o acesso à câmera nas configurações do navegador ou digite o código abaixo.';
  }
  if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
    return 'Nenhuma câmera compatível foi encontrada neste aparelho. Digite o código EAN ou AVT manualmente abaixo.';
  }
  if (errName === 'NotReadableError' || errName === 'TrackStartError') {
    return 'A câmera está ocupada por outro aplicativo ou indisponível no momento. Digite o código manualmente abaixo.';
  }
  if (errName === 'OverconstrainedError' || errName === 'NotSupportedError') {
    return 'A câmera deste navegador não suporta os parâmetros de leitura automática. Digite o código manualmente abaixo.';
  }
  return 'Câmera indisponível ou incompatível neste navegador. Digite o código EAN-13 ou AVT manualmente abaixo.';
}

export const BarcodeScannerModal: React.FC<BarcodeScannerModalProps> = ({
  isOpen,
  onClose,
  onDetected,
  sampleProducts = [],
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const onCloseRef = useRef(onClose);
  const onDetectedRef = useRef(onDetected);

  const [manualCode, setManualCode] = useState('');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameraWarning, setCameraWarning] = useState<string | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [decoderEngine, setDecoderEngine] = useState<DecoderEngine>(null);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    onDetectedRef.current = onDetected;
  }, [onDetected]);

  useEffect(() => {
    if (!isOpen) return;

    let cancelled = false;
    let detectedOnce = false;
    let rafId = 0;
    let fallbackTimerId: number | null = null;

    const stopStream = () => {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      if (fallbackTimerId !== null) {
        window.clearTimeout(fallbackTimerId);
        fallbackTimerId = null;
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
      if (videoRef.current) {
        videoRef.current.srcObject = null;
      }
      setCameraActive(false);
    };

    const emitDetection = (rawValue: string) => {
      if (cancelled || detectedOnce) return;
      const cleaned = rawValue.trim();
      if (!cleaned) return;
      detectedOnce = true;
      stopStream();
      onDetectedRef.current(cleaned);
      onCloseRef.current();
    };

    async function startCamera() {
      setCameraError(null);
      setCameraWarning(null);
      setDecoderEngine(null);

      if (typeof window !== 'undefined' && window.isSecureContext === false) {
        setCameraError(
          'A câmera exige acesso seguro (HTTPS) neste dispositivo. Use a digitação manual abaixo.'
        );
        return;
      }

      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        !navigator.mediaDevices.getUserMedia
      ) {
        setCameraError(
          'Câmera não suportada neste navegador ou aplicativo. Digite o código EAN ou AVT manualmente abaixo.'
        );
        return;
      }

      try {
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: { ideal: 'environment' } },
            audio: false,
          });
        } catch {
          // Segunda tentativa sem restrição de facingMode para webcams/aparelhos sem câmera traseira explícita
          stream = await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: false,
          });
        }

        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        streamRef.current = stream;
        const videoEl = videoRef.current;
        if (!videoEl) {
          stopStream();
          return;
        }

        videoEl.srcObject = stream;
        await videoEl.play();
        if (cancelled) {
          stopStream();
          return;
        }
        setCameraActive(true);

        const BarcodeDetectorCtor = (
          window as unknown as {
            BarcodeDetector?: {
              getSupportedFormats?: () => Promise<string[]>;
              new (opts?: { formats: string[] }): {
                detect: (source: HTMLVideoElement) => Promise<Array<{ rawValue: string }>>;
              };
            };
          }
        ).BarcodeDetector;

        if (BarcodeDetectorCtor) {
          try {
            const desiredFormats = ['ean_13', 'ean_8', 'code_128', 'upc_a', 'upc_e'];
            let supportedFormats = desiredFormats;
            if (typeof BarcodeDetectorCtor.getSupportedFormats === 'function') {
              const available = await BarcodeDetectorCtor.getSupportedFormats();
              const filtered = desiredFormats.filter((fmt) => available.includes(fmt));
              if (filtered.length > 0) {
                supportedFormats = filtered;
              } else {
                throw new Error('Sem formatos 1D suportados pelo BarcodeDetector nativo');
              }
            }

            const detector = new BarcodeDetectorCtor({ formats: supportedFormats });
            setDecoderEngine('native');

            const scanNativeFrame = async () => {
              if (cancelled || detectedOnce || !videoRef.current) return;
              if (videoRef.current.readyState >= 2) {
                try {
                  const results = await detector.detect(videoRef.current);
                  if (results.length > 0 && results[0].rawValue) {
                    emitDetection(results[0].rawValue);
                    return;
                  }
                } catch {
                  // Ignora falhas pontuais de leitura do frame
                }
              }
              rafId = requestAnimationFrame(scanNativeFrame);
            };
            rafId = requestAnimationFrame(scanNativeFrame);
            return;
          } catch {
            // Segue para a alternativa JavaScript (@zxing/library)
          }
        }

        // Alternativa de leitura em JavaScript (compatível com iOS Safari, Firefox e WebViews)
        try {
          const zxingReader = createZxingFallbackReader();
          const canvas = canvasRef.current || document.createElement('canvas');
          canvasRef.current = canvas;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });

          if (!ctx) {
            setDecoderEngine('manual_only');
            setCameraWarning(
              'Este navegador abriu a câmera, mas não suporta leitura automática de código de barras. Digite o código manualmente abaixo.'
            );
            return;
          }

          setDecoderEngine('zxing');
          setCameraWarning(
            'Leitor alternativo compatível ativado (sem BarcodeDetector nativo). Centralize o código na linha ou digite manualmente abaixo.'
          );

          const scanWithZxing = () => {
            if (cancelled || detectedOnce || !videoRef.current) return;
            const video = videoRef.current;

            if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
              const targetWidth = Math.min(video.videoWidth, 720);
              const scale = targetWidth / video.videoWidth;
              const targetHeight = Math.max(1, Math.round(video.videoHeight * scale));

              if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
                canvas.width = targetWidth;
                canvas.height = targetHeight;
              }

              ctx.drawImage(video, 0, 0, targetWidth, targetHeight);
              try {
                const luminanceSource = new HTMLCanvasElementLuminanceSource(canvas);
                const bitmap = new BinaryBitmap(new HybridBinarizer(luminanceSource));
                const result = zxingReader.decodeWithState(bitmap);
                const decodedText = result?.getText();
                if (decodedText) {
                  emitDetection(decodedText);
                  return;
                }
              } catch (decodeErr) {
                if (!(decodeErr instanceof NotFoundException)) {
                  // Ignora falhas eventuais de quadro e reinicia leitura no próximo ciclo
                }
              } finally {
                zxingReader.reset();
              }
            }

            fallbackTimerId = window.setTimeout(scanWithZxing, 180);
          };

          fallbackTimerId = window.setTimeout(scanWithZxing, 220);
        } catch {
          setDecoderEngine('manual_only');
          setCameraWarning(
            'Leitura automática indisponível neste aparelho. Utilize o campo manual abaixo para informar o código.'
          );
        }
      } catch (err) {
        setCameraError(describeCameraError(err));
      }
    }

    startCamera();

    return () => {
      cancelled = true;
      stopStream();
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = manualCode.trim();
    if (!cleaned) return;
    onDetectedRef.current(cleaned);
    setManualCode('');
    onCloseRef.current();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#0A192F]/60 backdrop-blur-xs p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Leitor de Código de Barras"
    >
      <div
        className="w-full sm:max-w-md bg-white rounded-t-2xl sm:rounded-xl border overflow-hidden shadow-xl max-h-[94vh] flex flex-col"
        style={{ borderColor: 'var(--brand-border)' }}
      >
        <div
          className="flex items-center justify-between px-5 py-4 border-b shrink-0"
          style={{
            backgroundColor: 'var(--brand-banner-bg)',
            color: 'var(--brand-banner-text)',
            borderColor: 'var(--brand-border)',
          }}
        >
          <div className="flex items-center gap-2.5">
            <ScanBarcode className="w-5 h-5" style={{ color: 'var(--brand-primary)' }} />
            <h3 className="font-display text-base font-semibold">Leitor de Código de Barras</h3>
          </div>
          <button
            type="button"
            onClick={() => onCloseRef.current()}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg hover:opacity-80 transition-opacity"
            aria-label="Fechar leitor"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto">
          <div
            className="relative aspect-video w-full rounded-lg overflow-hidden border flex items-center justify-center bg-[#0B1E3D]"
            style={{ borderColor: 'var(--brand-border)' }}
          >
            <video
              ref={videoRef}
              playsInline
              muted
              className={`w-full h-full object-cover ${cameraActive ? 'opacity-100' : 'opacity-0'}`}
            />
            {cameraActive ? (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div
                  className="w-3/4 h-24 border-2 rounded-lg relative"
                  style={{ borderColor: 'var(--brand-accent)' }}
                >
                  <div
                    className="absolute inset-x-2 top-1/2 h-0.5"
                    style={{ backgroundColor: 'var(--brand-accent)' }}
                  />
                </div>
              </div>
            ) : (
              <div className="absolute inset-0 flex flex-col items-center justify-center p-4 text-center text-slate-200">
                <Camera className="w-8 h-8 mb-2" style={{ color: 'var(--brand-accent)' }} />
                <p className="text-xs leading-relaxed max-w-xs">
                  {cameraError || 'Inicializando câmera traseira para leitura EAN-13...'}
                </p>
              </div>
            )}
          </div>

          {cameraWarning && (
            <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>{cameraWarning}</span>
            </div>
          )}

          {decoderEngine === 'native' && cameraActive && (
            <p className="text-[11px] text-slate-500">
              Leitor nativo ativo. Aponte a câmera para o código de barras EAN-13.
            </p>
          )}

          <form onSubmit={handleManualSubmit} className="space-y-2 pb-safe">
            <label className="block text-xs font-medium" style={{ color: 'var(--brand-muted)' }}>
              Digitar ou bipar código de barras (EAN-13 ou AVT)
            </label>
            <div className="flex flex-col min-[360px]:flex-row gap-2">
              <input
                type="text"
                inputMode="text"
                value={manualCode}
                onChange={(e) => setManualCode(e.target.value)}
                placeholder="Ex: 7896006744115 ou AVT-0001"
                className="flex-1 min-w-0 min-h-[44px] px-3.5 rounded-lg border text-sm font-mono focus:outline-none"
                style={{ borderColor: 'var(--brand-border)', color: 'var(--brand-text)' }}
                autoFocus
              />
              <button
                type="submit"
                className="min-h-[44px] px-4 rounded-lg text-sm font-semibold hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
                style={{
                  backgroundColor: 'var(--brand-primary)',
                  color: 'var(--brand-on-primary)',
                }}
              >
                Buscar
              </button>
            </div>
          </form>

          {sampleProducts.length > 0 && (
            <div className="pt-2 border-t" style={{ borderColor: 'var(--brand-border)' }}>
              <p className="text-xs font-medium mb-2" style={{ color: 'var(--brand-muted)' }}>
                Simular leitura rápida (itens de demonstração)
              </p>
              <div className="grid grid-cols-1 gap-1.5 max-h-36 overflow-y-auto">
                {sampleProducts.slice(0, 4).map((prod) => {
                  const code = prod.codigoBarras || prod.codigoAvt;
                  return (
                    <button
                      key={prod.id}
                      type="button"
                      onClick={() => {
                        onDetectedRef.current(code);
                        onCloseRef.current();
                      }}
                      className="min-h-[44px] px-3 py-2 rounded-lg border hover:bg-slate-50 text-left flex items-center justify-between gap-2 transition-colors"
                      style={{ borderColor: 'var(--brand-border)' }}
                    >
                      <span
                        className="text-xs font-medium truncate"
                        style={{ color: 'var(--brand-text)' }}
                      >
                        {prod.nome}
                      </span>
                      <span
                        className="text-xs font-mono shrink-0 tabular-nums"
                        style={{ color: 'var(--brand-muted)' }}
                      >
                        {code}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
