import React, { useMemo, useState } from 'react';
import { AlertTriangle, Check, Info, Sparkles, X } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { computeWordDiff } from '@/core/ai/aiClient';

interface AiRewriteModalProps {
  isOpen: boolean;
  title: string;
  originalText: string;
  suggestedText: string;
  removedAcademicElements?: boolean;
  outOfLimitsNotice?: string | null;
  showIntegrityNotice?: boolean;
  onAcknowledgeIntegrity?: () => void;
  onAccept: (acceptedText: string) => void;
  onReject: () => void;
}

export const AiRewriteModal: React.FC<AiRewriteModalProps> = ({
  isOpen,
  title,
  originalText,
  suggestedText,
  removedAcademicElements = false,
  outOfLimitsNotice = null,
  showIntegrityNotice = false,
  onAcknowledgeIntegrity,
  onAccept,
  onReject,
}) => {
  const [confirmOutOfLimits, setConfirmOutOfLimits] = useState(false);

  const diffTokens = useMemo(
    () => computeWordDiff(originalText, suggestedText),
    [originalText, suggestedText],
  );

  if (!isOpen) return null;

  const canAccept = !outOfLimitsNotice || confirmOutOfLimits;

  return (
    <Modal onClose={onReject} labelledBy="ai-compare-title">
      <div
        data-testid="ai-rewrite-modal"
        className="w-full max-w-4xl max-h-[90vh] flex flex-col rounded-2xl bg-white dark:bg-slate-900 shadow-2xl border border-slate-200 dark:border-slate-700 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-brand-700 dark:text-brand-400" />
            <h2
              id="ai-compare-title"
              className="text-sm font-bold text-slate-900 dark:text-slate-100"
            >
              {title}
            </h2>
          </div>
          <button
            type="button"
            aria-label="Fechar comparação de IA"
            onClick={onReject}
            className="rounded-lg p-1 text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-700"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          {/* Aviso de integridade acadêmica no primeiro uso (RDJ-10.3) */}
          {showIntegrityNotice && (
            <div className="rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50/80 dark:bg-blue-950/30 p-3 text-xs text-blue-950 dark:text-blue-200 flex items-start gap-2">
              <Info className="w-4 h-4 text-blue-700 dark:text-blue-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-semibold">Compromisso com integridade acadêmica</p>
                <p>
                  Use o assistente apenas para revisar clareza, coesão e estilo. Revise sempre o
                  resultado com senso crítico e respeite as diretrizes de uso de IA da sua
                  instituição.
                </p>
              </div>
            </div>
          )}

          {/* Alerta de remoção de citações ou equações (RDJ-10.3) */}
          {removedAcademicElements && (
            <div
              role="alert"
              className="rounded-xl border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 p-3 text-xs text-red-900 dark:text-red-200 flex items-center gap-2 font-semibold"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 text-red-600 dark:text-red-400" />
              <span>Esta sugestão removeu citações ou equações</span>
            </div>
          )}

          {/* Alerta de resumo fora dos limites da norma (RDJ-10.4) */}
          {outOfLimitsNotice && (
            <div
              role="alert"
              className="rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 p-3 text-xs text-amber-950 dark:text-amber-200 space-y-2"
            >
              <div className="flex items-start gap-2 font-semibold">
                <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600 mt-0.5" />
                <span>{outOfLimitsNotice}</span>
              </div>
              <label className="flex items-center gap-2 cursor-pointer font-medium">
                <input
                  type="checkbox"
                  checked={confirmOutOfLimits}
                  onChange={(e) => setConfirmOutOfLimits(e.target.checked)}
                  className="rounded border-amber-400 text-brand-700"
                />
                <span>Desejo aceitar mesmo estando fora do limite recomendado pela norma</span>
              </label>
            </div>
          )}

          {/* Comparação lado a lado */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/50 p-3.5 space-y-1.5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Original
              </p>
              <p className="text-xs leading-relaxed text-slate-700 dark:text-slate-300 whitespace-pre-wrap">
                {originalText || '(vazio)'}
              </p>
            </div>

            <div className="rounded-xl border border-brand-200 dark:border-brand-800 bg-brand-50/30 dark:bg-brand-950/20 p-3.5 space-y-1.5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-brand-700 dark:text-brand-400">
                Sugestão da IA
              </p>
              <p className="text-xs leading-relaxed text-slate-900 dark:text-slate-100 whitespace-pre-wrap">
                {suggestedText}
              </p>
            </div>
          </div>

          {/* Destaque de diferenças */}
          {originalText.trim().length > 0 && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-700 p-3 space-y-1.5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Diferenças destacadas
              </p>
              <p className="text-xs leading-relaxed">
                {diffTokens.map((tok, idx) => {
                  if (tok.type === 'removed') {
                    return (
                      <del
                        key={idx}
                        className="bg-red-100 dark:bg-red-950/60 text-red-800 dark:text-red-300 px-0.5 rounded-xs mr-1"
                      >
                        {tok.text}
                      </del>
                    );
                  }
                  if (tok.type === 'added') {
                    return (
                      <ins
                        key={idx}
                        className="bg-emerald-100 dark:bg-emerald-950/60 text-emerald-900 dark:text-emerald-200 no-underline px-0.5 rounded-xs mr-1"
                      >
                        {tok.text}
                      </ins>
                    );
                  }
                  return (
                    <span key={idx} className="text-slate-700 dark:text-slate-300 mr-1">
                      {tok.text}
                    </span>
                  );
                })}
              </p>
            </div>
          )}
        </div>

        <div className="px-5 py-3 border-t border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 flex items-center justify-between gap-2">
          <span className="text-[11px] text-slate-500">
            Ao aceitar, você ainda pode desfazer com Ctrl+Z.
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onReject}
              className="px-3.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
            >
              Recusar
            </button>
            <button
              type="button"
              disabled={!canAccept}
              onClick={() => {
                if (showIntegrityNotice) {
                  onAcknowledgeIntegrity?.();
                }
                onAccept(suggestedText);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-brand-700 hover:bg-brand-800 text-white text-xs font-semibold disabled:opacity-50"
            >
              <Check className="w-3.5 h-3.5" />
              <span>Aceitar</span>
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
};
