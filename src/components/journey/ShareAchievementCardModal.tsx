import React, { useEffect, useRef, useState } from 'react';
import { Check, Download, Share2, Sparkles, X } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { toast } from '@/components/ui/toastStore';
import {
  buildCardFileName,
  canvasToPngBlob,
  downloadPngBlob,
  renderAchievementCardToCanvas,
  SHARE_CARD_DIMENSIONS,
  shareOrDownloadAchievementCard,
  supportsNativeFileShare,
  type ShareableCardInput,
  type ShareCardFormat,
} from '@/core/journey/cardGenerator';

interface ShareAchievementCardModalProps {
  card: ShareableCardInput | null;
  onClose: () => void;
}

export const ShareAchievementCardModal: React.FC<ShareAchievementCardModalProps> = ({
  card,
  onClose,
}) => {
  const [format, setFormat] = useState<ShareCardFormat>('1:1');
  const [showProjectTitle, setShowProjectTitle] = useState<boolean>(false);
  const [prevCard, setPrevCard] = useState<ShareableCardInput | null>(card);
  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  if (card !== prevCard) {
    setPrevCard(card);
    if (card) {
      setShowProjectTitle(Boolean(card.showProjectTitle));
      setFormat('1:1');
    }
  }

  useEffect(() => {
    if (!card || !canvasRef.current) return;
    renderAchievementCardToCanvas(canvasRef.current, { ...card, showProjectTitle }, format);
  }, [card, format, showProjectTitle]);

  if (!card) return null;

  const dims = SHARE_CARD_DIMENSIONS[format];
  const hasNativeShare = supportsNativeFileShare();

  const handleConfirmShare = async () => {
    if (!canvasRef.current || isGenerating) return;
    setIsGenerating(true);
    try {
      const payload: ShareableCardInput = { ...card, showProjectTitle };
      renderAchievementCardToCanvas(canvasRef.current, payload, format);
      const blob = await canvasToPngBlob(canvasRef.current);
      const res = await shareOrDownloadAchievementCard(blob, payload, format);
      if (res.method === 'download') {
        toast.success('Imagem PNG baixada com sucesso.');
      } else if (res.method === 'web-share') {
        toast.success('Cartão compartilhado!');
      }
    } catch (err) {
      console.error('Erro ao gerar cartão de conquista:', err);
      toast.error('Não foi possível gerar a imagem do cartão.');
    } finally {
      setIsGenerating(false);
    }
  };

  const handleDirectDownload = async () => {
    if (!canvasRef.current || isGenerating) return;
    setIsGenerating(true);
    try {
      const payload: ShareableCardInput = { ...card, showProjectTitle };
      renderAchievementCardToCanvas(canvasRef.current, payload, format);
      const blob = await canvasToPngBlob(canvasRef.current);
      downloadPngBlob(blob, buildCardFileName(payload.title, format));
      toast.success('Imagem PNG baixada com sucesso.');
    } catch (err) {
      console.error('Erro ao baixar cartão PNG:', err);
      toast.error('Não foi possível baixar o cartão PNG.');
    } finally {
      setIsGenerating(false);
    }
  };

  return (
    <Modal onClose={onClose} labelledBy="share-achievement-card-title">
      <div
        className="relative w-full max-w-lg max-h-[92vh] flex flex-col rounded-2xl bg-white dark:bg-slate-900 shadow-2xl border border-slate-200 dark:border-slate-700 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Cabeçalho */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 shrink-0">
          <div className="flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-brand-700 dark:text-brand-400" />
            <h2
              id="share-achievement-card-title"
              className="text-base font-semibold text-slate-900 dark:text-slate-100"
            >
              Compartilhar conquista
            </h2>
          </div>
          <button
            type="button"
            aria-label="Fechar prévia do cartão"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Corpo */}
        <div className="p-5 space-y-4 overflow-y-auto flex-1">
          {/* Seletor de formato 1:1 vs 9:16 */}
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
              Formato da imagem
            </span>
            <div
              role="group"
              aria-label="Formato do cartão"
              className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5 border border-slate-200 dark:border-slate-700"
            >
              <button
                type="button"
                aria-pressed={format === '1:1'}
                onClick={() => setFormat('1:1')}
                className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors ${
                  format === '1:1'
                    ? 'bg-white dark:bg-slate-700 text-brand-800 dark:text-brand-300 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                1:1 (1080×1080)
              </button>
              <button
                type="button"
                aria-pressed={format === '9:16'}
                onClick={() => setFormat('9:16')}
                className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors ${
                  format === '9:16'
                    ? 'bg-white dark:bg-slate-700 text-brand-800 dark:text-brand-300 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                9:16 (1080×1920)
              </button>
            </div>
          </div>

          {/* Prévia visual acessível + Canvas de alta resolução */}
          <div
            data-testid="achievement-card-preview"
            data-format={`${dims.width}x${dims.height}`}
            className="relative rounded-xl bg-slate-950 p-4 flex flex-col items-center justify-center border border-slate-800"
          >
            <canvas
              ref={canvasRef}
              aria-label={`Prévia do cartão ${card.title} no formato ${format}`}
              className={`rounded-lg shadow-lg border border-emerald-500/20 ${
                format === '9:16'
                  ? 'max-h-72 w-auto aspect-[9/16]'
                  : 'max-h-64 w-auto aspect-square'
              }`}
            />

            {/* Resumo textual acessível da prévia (reflete exatamente o conteúdo do cartão) */}
            <div className="sr-only" data-testid="achievement-card-accessible-summary">
              <span>{card.categoryLabel}</span>
              <span>{card.title}</span>
              <span>{card.subtitle}</span>
              {showProjectTitle && card.projectTitle && <span>{card.projectTitle}</span>}
              <span>{card.progressStats.totalWords} palavras</span>
              <span>{card.progressStats.totalReferences} referências</span>
              <span>Sequência: {card.progressStats.currentStreak}d</span>
              <span>Feito com Redija</span>
            </div>
          </div>

          {/* Controle de privacidade do título (desmarcado por padrão - RDJ-11.3 Cenário 4) */}
          {card.projectTitle?.trim() && (
            <label className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={showProjectTitle}
                onChange={(e) => setShowProjectTitle(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-brand-700 focus:ring-brand-500"
              />
              <div className="text-xs">
                <span className="font-semibold text-slate-800 dark:text-slate-100 block">
                  Mostrar o título do trabalho
                </span>
                <span className="text-slate-500 dark:text-slate-400">
                  Por privacidade, trechos do texto nunca são incluídos e o título só aparece se
                  você marcar esta opção.
                </span>
              </div>
            </label>
          )}

          <p className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
            <Check className="w-3.5 h-3.5 text-brand-700 dark:text-brand-400 shrink-0" />
            <span>
              Gerado 100% neste navegador ({dims.width}×{dims.height} px) com selo{' '}
              <strong>Feito com Redija</strong>, sem envio a servidores.
            </span>
          </p>
        </div>

        {/* Rodapé de ações */}
        <div className="px-5 py-3.5 border-t border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 flex items-center justify-end gap-2 shrink-0">
          {hasNativeShare && (
            <button
              type="button"
              onClick={handleDirectDownload}
              disabled={isGenerating}
              className="px-3.5 py-2 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors flex items-center gap-1.5 disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Baixar PNG</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleConfirmShare}
            disabled={isGenerating}
            className="px-4 py-2 text-xs font-semibold rounded-lg bg-brand-700 hover:bg-brand-800 text-white shadow-xs transition-colors flex items-center gap-1.5 disabled:opacity-50"
          >
            {hasNativeShare ? (
              <>
                <Share2 className="w-3.5 h-3.5" />
                <span>Confirmar compartilhamento</span>
              </>
            ) : (
              <>
                <Download className="w-3.5 h-3.5" />
                <span>Baixar imagem PNG</span>
              </>
            )}
          </button>
        </div>
      </div>
    </Modal>
  );
};
