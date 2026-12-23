import React from 'react';
import { ExternalLink, Sparkles, X } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { AiSettingsSection } from './AiSettingsSection';
import type { AiSettingsRecord } from '@/core/ai/aiSettingsStore';

interface AiOnboardingModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfigured?: (settings: AiSettingsRecord) => void;
}

export const AiOnboardingModal: React.FC<AiOnboardingModalProps> = ({
  isOpen,
  onClose,
  onConfigured,
}) => {
  if (!isOpen) return null;

  return (
    <Modal onClose={onClose} labelledBy="ai-onboarding-title">
      <div
        className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-2xl bg-white dark:bg-slate-900 shadow-2xl border border-slate-200 dark:border-slate-700 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between bg-slate-50/70 dark:bg-slate-800/50">
          <div className="flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-brand-700 dark:text-brand-400" />
            <h2
              id="ai-onboarding-title"
              className="text-base font-bold text-slate-900 dark:text-slate-100"
            >
              Configurar Assistente de Escrita Acadêmica
            </h2>
          </div>
          <button
            type="button"
            aria-label="Fechar configuração de IA"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-700"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          <div className="rounded-xl border border-brand-200 dark:border-brand-800 bg-brand-50/50 dark:bg-brand-950/30 p-3.5 text-xs text-slate-700 dark:text-slate-300 space-y-2">
            <p className="font-bold text-brand-900 dark:text-brand-200">
              Como conseguir uma chave gratuita do Google Gemini em 1 minuto:
            </p>
            <ol className="list-decimal list-inside space-y-1">
              <li>
                Acesse o{' '}
                <a
                  href="https://aistudio.google.com/apikey"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-brand-700 dark:text-brand-300 font-semibold underline inline-flex items-center gap-0.5"
                >
                  Google AI Studio
                  <ExternalLink className="w-3 h-3" />
                </a>{' '}
                com sua conta Google.
              </li>
              <li>Clique em <strong>Create API key</strong> e copie a chave gerada.</li>
              <li>Cole abaixo, aceite o aviso de privacidade e clique em <strong>Salvar chave</strong>.</li>
            </ol>
          </div>

          <AiSettingsSection onSettingsChanged={onConfigured} />
        </div>

        <div className="px-5 py-3 border-t border-slate-100 dark:border-slate-800 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold"
          >
            Concluir
          </button>
        </div>
      </div>
    </Modal>
  );
};
