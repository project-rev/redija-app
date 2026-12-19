import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ExternalLink,
  KeyRound,
  Loader2,
  Mic,
  MicOff,
  ShieldAlert,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import type { DictationErrorInfo } from '@/core/dictation/speechRecognitionClient';
import {
  clearLocalAiConfig,
  computeWordDiff,
  maskApiKey,
  saveLocalAiConfig,
  testAiProviderConnection,
  type DictationAiProvider,
  type LocalAiConfig,
} from '@/core/dictation/formalizeAiClient';
import type { FormalizeProposal } from '@/hooks/useVoiceDictation';

interface DictationPrivacyModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
}

export const DictationPrivacyModal: React.FC<DictationPrivacyModalProps> = ({
  isOpen,
  onClose,
  onConfirm,
}) => {
  if (!isOpen) return null;
  return (
    <Modal onClose={onClose} labelledBy="dictation-privacy-title">
      <div
        className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 shadow-2xl border border-slate-200 dark:border-slate-700 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50">
          <div className="flex items-center gap-2">
            <Mic className="w-5 h-5 text-brand-700 dark:text-brand-400" />
            <h2
              id="dictation-privacy-title"
              className="text-base font-semibold text-slate-900 dark:text-slate-100"
            >
              Aviso de privacidade do ditado por voz
            </h2>
          </div>
          <button
            type="button"
            aria-label="Fechar aviso de privacidade"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
          <p>
            O ditado usa o reconhecimento de voz nativo do seu navegador (Web Speech API) em{' '}
            <strong>português (pt-BR)</strong>, sem passar por nenhum servidor do RedijaApp.
          </p>
          <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 text-amber-900 dark:text-amber-200">
            <strong>Importante:</strong> no <strong>Google Chrome</strong>, o áudio captado pelo
            microfone é processado pelos servidores do Google para converter a fala em texto (e no
            Microsoft Edge, pelos servidores da Microsoft).
          </div>
          <p className="text-slate-500 dark:text-slate-400">
            Dica: você pode falar <em>“vírgula”</em>, <em>“ponto final”</em>,{' '}
            <em>“ponto de interrogação”</em> ou <em>“nova linha”</em> durante o ditado.
          </p>
        </div>

        <div className="px-5 py-3.5 border-t border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="px-4 py-2 text-xs font-semibold rounded-lg bg-brand-700 hover:bg-brand-800 text-white"
          >
            Entendi, iniciar ditado
          </button>
        </div>
      </div>
    </Modal>
  );
};

interface DictationUnsupportedModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const DictationUnsupportedModal: React.FC<DictationUnsupportedModalProps> = ({
  isOpen,
  onClose,
}) => {
  if (!isOpen) return null;
  return (
    <Modal onClose={onClose} labelledBy="dictation-unsupported-title">
      <div
        className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 shadow-2xl border border-slate-200 dark:border-slate-700 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <MicOff className="w-5 h-5 text-amber-600" />
            <h2
              id="dictation-unsupported-title"
              className="text-base font-semibold text-slate-900 dark:text-slate-100"
            >
              Navegador sem suporte a ditado por voz
            </h2>
          </div>
          <button
            type="button"
            aria-label="Fechar aviso de compatibilidade"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
          <p>
            Este navegador ainda não disponibiliza a <strong>Web Speech API</strong> para
            reconhecimento de fala em tempo real.
          </p>
          <p>
            Para usar o comando{' '}
            <code className="font-mono bg-slate-100 dark:bg-slate-800 px-1 py-0.5 rounded">
              /ditar
            </code>{' '}
            e o botão de microfone gratuitamente, abra o RedijaApp no <strong>Google Chrome</strong>{' '}
            ou no <strong>Microsoft Edge</strong> (no computador ou Android) ou no{' '}
            <strong>Safari</strong> atualizado.
          </p>
        </div>

        <div className="px-5 py-3.5 border-t border-slate-100 dark:border-slate-800 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold rounded-lg bg-brand-700 hover:bg-brand-800 text-white"
          >
            Entendi
          </button>
        </div>
      </div>
    </Modal>
  );
};

interface DictationErrorModalProps {
  error: DictationErrorInfo | null;
  onClose: () => void;
}

export const DictationErrorModal: React.FC<DictationErrorModalProps> = ({ error, onClose }) => {
  if (!error) return null;
  return (
    <Modal onClose={onClose} labelledBy="dictation-error-title">
      <div
        className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 shadow-2xl border border-slate-200 dark:border-slate-700 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-5 h-5 text-amber-600" />
            <h2
              id="dictation-error-title"
              className="text-base font-semibold text-slate-900 dark:text-slate-100"
            >
              {error.kind === 'mic-blocked'
                ? 'Como liberar o microfone no navegador'
                : 'Não foi possível usar o microfone'}
            </h2>
          </div>
          <button
            type="button"
            aria-label="Fechar instruções do microfone"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
          <p>{error.message}</p>
          {error.kind === 'mic-blocked' && (
            <ol className="list-decimal pl-4 space-y-1.5 text-slate-600 dark:text-slate-300">
              <li>
                Clique no ícone de <strong>cadeado ou ajustes do site</strong> à esquerda da barra
                de endereços do navegador.
              </li>
              <li>
                Localize a permissão <strong>Microfone</strong> e altere para{' '}
                <strong>Permitir</strong>.
              </li>
              <li>Clique novamente no botão de microfone do editor para começar a ditar.</li>
            </ol>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-slate-100 dark:border-slate-800 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold rounded-lg bg-brand-700 hover:bg-brand-800 text-white"
          >
            Entendi
          </button>
        </div>
      </div>
    </Modal>
  );
};

interface DictationAiSetupModalProps {
  isOpen: boolean;
  existingConfig: LocalAiConfig | null;
  onClose: () => void;
  onSaved: (config: LocalAiConfig) => void;
  onRemoved?: () => void;
}

export const DictationAiSetupModal: React.FC<DictationAiSetupModalProps> = ({
  isOpen,
  existingConfig,
  onClose,
  onSaved,
  onRemoved,
}) => {
  const [provider, setProvider] = useState<DictationAiProvider>(
    existingConfig?.provider ?? 'gemini',
  );
  const [apiKeyDraft, setApiKeyDraft] = useState('');
  const [isTesting, setIsTesting] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);

  if (!isOpen) return null;

  const handleTestAndSave = async () => {
    const trimmed = apiKeyDraft.trim();
    if (!trimmed) {
      setStatusMessage({
        kind: 'error',
        text: 'Chave inválida. Confira se copiou a chave inteira.',
      });
      return;
    }

    setIsTesting(true);
    setStatusMessage(null);
    try {
      await testAiProviderConnection(provider, trimmed);
      const nextConfig: LocalAiConfig = {
        provider,
        apiKey: trimmed,
        updatedAt: new Date().toISOString(),
      };
      saveLocalAiConfig(nextConfig);
      setStatusMessage({ kind: 'success', text: 'Conexão funcionando!' });
      setApiKeyDraft('');
      onSaved(nextConfig);
    } catch (err) {
      setStatusMessage({
        kind: 'error',
        text:
          err instanceof Error ? err.message : 'Chave inválida. Confira se copiou a chave inteira.',
      });
    } finally {
      setIsTesting(false);
    }
  };

  const handleRemoveKey = () => {
    clearLocalAiConfig();
    setStatusMessage(null);
    setApiKeyDraft('');
    onRemoved?.();
  };

  return (
    <Modal onClose={onClose} labelledBy="dictation-ai-setup-title">
      <div
        className="w-full max-w-lg max-h-[90vh] flex flex-col rounded-2xl bg-white dark:bg-slate-900 shadow-2xl border border-slate-200 dark:border-slate-700 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50">
          <div className="flex items-center gap-2">
            <KeyRound className="w-5 h-5 text-brand-700 dark:text-brand-400" />
            <h2
              id="dictation-ai-setup-title"
              className="text-base font-semibold text-slate-900 dark:text-slate-100"
            >
              Configurar chave de IA para formalizar
            </h2>
          </div>
          <button
            type="button"
            aria-label="Fechar configuração de IA"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto text-xs text-slate-700 dark:text-slate-300">
          {/* Passo a passo para obter chave gratuita */}
          <div className="p-3.5 rounded-xl bg-brand-50/60 dark:bg-brand-950/25 border border-brand-200 dark:border-brand-800/60 space-y-2">
            <p className="font-semibold text-slate-900 dark:text-slate-100">
              Passo a passo rápido (chave gratuita do Google Gemini):
            </p>
            <ol className="list-decimal pl-4 space-y-1 text-slate-700 dark:text-slate-300">
              <li>
                Acesse o{' '}
                <a
                  href="https://aistudio.google.com/apikey"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-semibold text-brand-700 dark:text-brand-400 underline inline-flex items-center gap-1"
                >
                  Google AI Studio <ExternalLink className="w-3 h-3" />
                </a>{' '}
                com sua conta Google.
              </li>
              <li>
                Clique em <strong>Create API key</strong> e copie a chave gerada.
              </li>
              <li>
                Cole a chave abaixo e clique em <strong>Testar conexão</strong>.
              </li>
            </ol>
          </div>

          {existingConfig && (
            <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 flex items-center justify-between gap-2">
              <div>
                <p className="font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-brand-700 dark:text-brand-400" />
                  <span>
                    Chave ativa ({existingConfig.provider === 'gemini' ? 'Google Gemini' : 'OpenAI'}
                    ): <code className="font-mono">{maskApiKey(existingConfig.apiKey)}</code>
                  </span>
                </p>
              </div>
              <button
                type="button"
                onClick={handleRemoveKey}
                className="px-2.5 py-1 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 font-medium inline-flex items-center gap-1"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Remover chave</span>
              </button>
            </div>
          )}

          <div className="space-y-1.5">
            <label
              htmlFor="dictation-ai-provider"
              className="font-semibold block text-slate-800 dark:text-slate-200"
            >
              Provedor de IA
            </label>
            <select
              id="dictation-ai-provider"
              value={provider}
              onChange={(e) => setProvider(e.target.value as DictationAiProvider)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2 text-xs"
            >
              <option value="gemini">Google Gemini (plano gratuito disponível)</option>
              <option value="openai">OpenAI (GPT-4o mini)</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="dictation-ai-key"
              className="font-semibold block text-slate-800 dark:text-slate-200"
            >
              Sua chave de API
            </label>
            <input
              id="dictation-ai-key"
              type="password"
              value={apiKeyDraft}
              onChange={(e) => setApiKeyDraft(e.target.value)}
              placeholder={provider === 'gemini' ? 'AIzaSy...' : 'sk-...'}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-mono"
            />
          </div>

          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 text-[11px] text-slate-600 dark:text-slate-400 space-y-1">
            <p className="font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1">
              <ShieldAlert className="w-3.5 h-3.5 text-brand-700" />
              Privacidade garantida:
            </p>
            <p>
              Sua chave fica salva exclusivamente neste navegador — nunca vai para o arquivo{' '}
              <code>.redija</code>, nem para o Google Drive, nem para servidores do RedijaApp. Na
              formalização, somente o trecho ditado na última sessão é enviado ao provedor
              escolhido.
            </p>
          </div>

          {statusMessage && (
            <div
              role="alert"
              className={`p-3 rounded-lg text-xs font-medium ${
                statusMessage.kind === 'success'
                  ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                  : 'bg-red-50 text-red-700 border border-red-200'
              }`}
            >
              {statusMessage.text}
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={handleTestAndSave}
            disabled={isTesting}
            className="px-4 py-2 text-xs font-semibold rounded-lg bg-brand-700 hover:bg-brand-800 text-white inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            {isTesting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>Testar conexão</span>
          </button>
        </div>
      </div>
    </Modal>
  );
};

interface DictationFormalizeModalProps {
  proposal: FormalizeProposal | null;
  onAccept: () => void;
  onReject: () => void;
}

export const DictationFormalizeModal: React.FC<DictationFormalizeModalProps> = ({
  proposal,
  onAccept,
  onReject,
}) => {
  const diffTokens = useMemo(
    () => (proposal ? computeWordDiff(proposal.originalText, proposal.suggestedText) : []),
    [proposal],
  );

  if (!proposal) return null;

  return (
    <Modal onClose={onReject} labelledBy="dictation-formalize-title">
      <div
        className="w-full max-w-3xl max-h-[90vh] flex flex-col rounded-2xl bg-white dark:bg-slate-900 shadow-2xl border border-slate-200 dark:border-slate-700 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50">
          <div className="flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-brand-700 dark:text-brand-400" />
            <h2
              id="dictation-formalize-title"
              className="text-base font-semibold text-slate-900 dark:text-slate-100"
            >
              Formalizar trecho ditado em linguagem acadêmica
            </h2>
          </div>
          <button
            type="button"
            aria-label="Fechar sugestão"
            onClick={onReject}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-4 overflow-y-auto flex-1">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 space-y-2">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-500 block">
                Trecho ditado (original)
              </span>
              <p
                data-testid="formalize-original-text"
                className="text-sm text-slate-800 dark:text-slate-200 leading-relaxed whitespace-pre-wrap"
              >
                {proposal.originalText}
              </p>
            </div>

            <div className="p-4 rounded-xl border border-brand-200 dark:border-brand-800/70 bg-brand-50/30 dark:bg-brand-950/20 space-y-2">
              <span className="text-xs font-bold uppercase tracking-wider text-brand-700 dark:text-brand-400 block">
                Versão acadêmica sugerida
              </span>
              <p
                data-testid="formalize-suggested-text"
                className="text-sm text-slate-900 dark:text-slate-100 leading-relaxed whitespace-pre-wrap"
              >
                {proposal.suggestedText}
              </p>
            </div>
          </div>

          {/* Destaque de diferenças */}
          <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/60 space-y-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 block">
              Comparação de alterações
            </span>
            <p className="text-xs leading-relaxed">
              {diffTokens.map((tok, idx) => {
                if (tok.type === 'added') {
                  return (
                    <ins
                      key={idx}
                      className="bg-emerald-100 dark:bg-emerald-900/50 text-emerald-900 dark:text-emerald-200 no-underline px-0.5 rounded font-medium mr-1"
                    >
                      {tok.text}
                    </ins>
                  );
                }
                if (tok.type === 'removed') {
                  return (
                    <del
                      key={idx}
                      className="bg-red-100 dark:bg-red-950/50 text-red-700 dark:text-red-300 px-0.5 rounded mr-1"
                    >
                      {tok.text}
                    </del>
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

          <p className="text-xs text-slate-500 dark:text-slate-400">
            <strong>Integridade acadêmica:</strong> revise atentamente a sugestão antes de aceitar e
            siga as diretrizes da sua instituição sobre o uso de assistentes de revisão linguística.
          </p>
        </div>

        <div className="px-6 py-4 border-t border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onReject}
            className="px-4 py-2 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
          >
            Recusar
          </button>
          <button
            type="button"
            onClick={onAccept}
            className="px-4 py-2 text-xs font-semibold rounded-lg bg-brand-700 hover:bg-brand-800 text-white inline-flex items-center gap-1.5"
          >
            <Check className="w-3.5 h-3.5" />
            <span>Aceitar</span>
          </button>
        </div>
      </div>
    </Modal>
  );
};
