import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Download,
  Eye,
  EyeOff,
  HardDrive,
  KeyRound,
  Loader2,
  ShieldCheck,
  Sparkles,
  Trash2,
  WifiOff,
} from 'lucide-react';
import {
  createDefaultAiSettings,
  loadAiSettings,
  maskApiKey,
  removeProviderApiKey,
  saveAiSettings,
  type AiProviderId,
  type AiSettingsRecord,
} from '@/core/ai/aiSettingsStore';
import { testAiConnection } from '@/core/ai/aiClient';
import {
  downloadLocalModel,
  getWebGpuUnsupportedReason,
  isWebGpuSupported,
  LOCAL_MODEL_CATALOG,
  removeLocalModel,
} from '@/core/ai/localWebGpuEngine';

interface AiSettingsSectionProps {
  onSettingsChanged?: (settings: AiSettingsRecord) => void;
}

export const AiSettingsSection: React.FC<AiSettingsSectionProps> = ({
  onSettingsChanged,
}) => {
  const [settings, setSettings] = useState<AiSettingsRecord>(createDefaultAiSettings);
  const [keyDraft, setKeyDraft] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [testFeedback, setTestFeedback] = useState<{ ok: boolean; message: string } | null>(null);
  const [confirmDownload, setConfirmDownload] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState<{
    percent: number;
    stage: string;
  } | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  const webGpuSupported = isWebGpuSupported();
  const localModelInfo = LOCAL_MODEL_CATALOG[0];

  useEffect(() => {
    let active = true;
    void loadAiSettings().then((loaded) => {
      if (!active) return;
      setSettings(loaded);
      setKeyDraft(
        loaded.provider === 'openai' ? loaded.openaiApiKey : loaded.geminiApiKey,
      );
    });
    return () => {
      active = false;
    };
  }, []);

  const persist = async (patch: Partial<Omit<AiSettingsRecord, 'id'>>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
    const next = await saveAiSettings(patch);
    setSettings(next);
    onSettingsChanged?.(next);
    return next;
  };

  const handleSelectProvider = async (provider: AiProviderId) => {
    setTestFeedback(null);
    setLocalError(null);
    const next = await persist({ provider });
    if (provider === 'gemini') setKeyDraft(next.geminiApiKey);
    if (provider === 'openai') setKeyDraft(next.openaiApiKey);
  };

  const handleSaveKey = async () => {
    if (settings.provider === 'local') return;
    setTestFeedback(null);
    const trimmed = keyDraft.trim();
    if (settings.provider === 'gemini') {
      await persist({ geminiApiKey: trimmed });
    } else {
      await persist({ openaiApiKey: trimmed });
    }
  };

  const handleRemoveKey = async () => {
    if (settings.provider === 'local') return;
    setTestFeedback(null);
    const next = await removeProviderApiKey(settings.provider);
    setSettings(next);
    setKeyDraft('');
    onSettingsChanged?.(next);
  };

  const handleTestConnection = async () => {
    setIsTesting(true);
    setTestFeedback(null);
    try {
      let effective = settings;
      if (settings.provider !== 'local' && keyDraft.trim() !== (settings.provider === 'gemini' ? settings.geminiApiKey : settings.openaiApiKey)) {
        effective = await persist(
          settings.provider === 'gemini'
            ? { geminiApiKey: keyDraft.trim() }
            : { openaiApiKey: keyDraft.trim() },
        );
      }
      const result = await testAiConnection(effective);
      setTestFeedback(result);
    } finally {
      setIsTesting(false);
    }
  };

  const handleDownloadLocalModel = async () => {
    setLocalError(null);
    setConfirmDownload(false);
    try {
      await downloadLocalModel(localModelInfo.id, (percent, stage) => {
        setDownloadProgress({ percent, stage });
      });
      const updated = await loadAiSettings();
      setSettings(updated);
      onSettingsChanged?.(updated);
      setDownloadProgress(null);
    } catch (err) {
      setDownloadProgress(null);
      setLocalError(
        err instanceof Error ? err.message : 'Falha ao baixar modelo local.',
      );
    }
  };

  const handleRemoveLocalModel = async () => {
    setLocalError(null);
    await removeLocalModel();
    const updated = await loadAiSettings();
    setSettings(updated);
    onSettingsChanged?.(updated);
  };

  const savedKeyForProvider =
    settings.provider === 'gemini'
      ? settings.geminiApiKey
      : settings.provider === 'openai'
        ? settings.openaiApiKey
        : '';

  return (
    <div
      data-testid="ai-settings-section"
      className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-4 space-y-4"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-brand-700 dark:text-brand-400" />
          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            Assistente de IA (Chave Própria ou Local)
          </h3>
        </div>
        <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-brand-50 dark:bg-brand-950/40 text-brand-800 dark:text-brand-300 border border-brand-200 dark:border-brand-800">
          Opcional · BYOK
        </span>
      </div>

      {/* Aviso de Privacidade (RDJ-10.2) */}
      <div className="rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 p-3 text-xs text-amber-950 dark:text-amber-200 space-y-2">
        <div className="flex items-start gap-2">
          <ShieldCheck className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-semibold">Privacidade e armazenamento da chave</p>
            <p className="leading-relaxed">
              No modo nuvem, apenas o trecho selecionado (ou o texto necessário para sugerir o
              resumo) é enviado diretamente do seu navegador para o provedor escolhido. Sua chave
              fica salva <strong>apenas neste navegador (IndexedDB local)</strong> e nunca vai para
              arquivos <code>.redija</code>, Google Drive ou servidores do RedijaApp.
            </p>
          </div>
        </div>
        <label className="flex items-center gap-2 pt-1 cursor-pointer font-medium">
          <input
            type="checkbox"
            checked={settings.privacyAccepted}
            onChange={(e) => void persist({ privacyAccepted: e.target.checked })}
            className="rounded border-amber-400 text-brand-700 focus:ring-brand-600"
          />
          <span>Li e concordo com o aviso de privacidade para ativar o Assistente de IA</span>
        </label>
      </div>

      {/* Seleção de provedor */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        <button
          type="button"
          onClick={() => void handleSelectProvider('gemini')}
          className={`p-2.5 rounded-lg border text-left transition-colors ${
            settings.provider === 'gemini'
              ? 'border-brand-600 bg-brand-50/70 dark:bg-brand-950/40'
              : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
          }`}
        >
          <p className="text-xs font-bold text-slate-900 dark:text-slate-100">Google Gemini</p>
          <p className="text-[11px] text-slate-500 mt-0.5">Chave gratuita no AI Studio</p>
        </button>

        <button
          type="button"
          onClick={() => void handleSelectProvider('openai')}
          className={`p-2.5 rounded-lg border text-left transition-colors ${
            settings.provider === 'openai'
              ? 'border-brand-600 bg-brand-50/70 dark:bg-brand-950/40'
              : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
          }`}
        >
          <p className="text-xs font-bold text-slate-900 dark:text-slate-100">OpenAI</p>
          <p className="text-[11px] text-slate-500 mt-0.5">GPT-4o mini via chave própria</p>
        </button>

        <button
          type="button"
          disabled={!webGpuSupported}
          onClick={() => void handleSelectProvider('local')}
          title={!webGpuSupported ? getWebGpuUnsupportedReason() : undefined}
          className={`p-2.5 rounded-lg border text-left transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
            settings.provider === 'local'
              ? 'border-brand-600 bg-brand-50/70 dark:bg-brand-950/40'
              : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
          }`}
        >
          <p className="text-xs font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1">
            <Cpu className="w-3.5 h-3.5 text-brand-700 dark:text-brand-400" />
            Modo local (experimental)
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            {webGpuSupported ? 'Offline no navegador (WebGPU)' : 'WebGPU indisponível'}
          </p>
        </button>
      </div>

      {!webGpuSupported && (
        <p className="text-[11px] text-slate-500 flex items-center gap-1.5">
          <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
          <span>{getWebGpuUnsupportedReason()}</span>
        </p>
      )}

      {/* Configuração BYOK (Gemini / OpenAI) */}
      {settings.provider !== 'local' ? (
        <div className="space-y-3">
          <div>
            <label
              htmlFor="ai-api-key-input"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
            >
              Chave de API ({settings.provider === 'gemini' ? 'Google Gemini' : 'OpenAI'})
            </label>
            <div className="flex items-center gap-1.5">
              <div className="relative flex-1">
                <KeyRound className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  id="ai-api-key-input"
                  type={showKey ? 'text' : 'password'}
                  value={keyDraft}
                  onChange={(e) => setKeyDraft(e.target.value)}
                  placeholder={
                    settings.provider === 'gemini' ? 'AIzaSy...' : 'sk-...'
                  }
                  autoComplete="off"
                  className="w-full pl-8 pr-8 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-brand-600"
                />
                <button
                  type="button"
                  onClick={() => setShowKey((v) => !v)}
                  aria-label={showKey ? 'Ocultar chave' : 'Mostrar chave'}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                >
                  {showKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
              <button
                type="button"
                onClick={() => void handleSaveKey()}
                disabled={!keyDraft.trim()}
                className="px-3 py-1.5 rounded-lg bg-brand-700 hover:bg-brand-800 text-white text-xs font-semibold disabled:opacity-50"
              >
                Salvar chave
              </button>
            </div>
            {savedKeyForProvider && (
              <p className="mt-1 text-[11px] text-slate-500">
                Chave salva localmente: <code>{maskApiKey(savedKeyForProvider)}</code>
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleTestConnection()}
              disabled={isTesting || !keyDraft.trim()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 text-xs font-semibold text-slate-700 dark:text-slate-200 disabled:opacity-50"
            >
              {isTesting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5 text-brand-700 dark:text-brand-400" />
              )}
              <span>Testar conexão</span>
            </button>

            {savedKeyForProvider && (
              <button
                type="button"
                onClick={() => void handleRemoveKey()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-200 dark:border-red-900 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 text-xs font-semibold"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Remover chave</span>
              </button>
            )}
          </div>

          {testFeedback && (
            <div
              role="status"
              className={`rounded-lg px-3 py-2 text-xs font-medium flex items-center gap-2 ${
                testFeedback.ok
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-800'
                  : 'bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-200 border border-red-200 dark:border-red-800'
              }`}
            >
              {testFeedback.ok ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 shrink-0" />
              )}
              <span>{testFeedback.message}</span>
            </div>
          )}
        </div>
      ) : (
        /* Modo Local WebGPU (RDJ-10.6) */
        <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/50 p-3 space-y-3 text-xs">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="font-bold text-slate-900 dark:text-slate-100">
                {localModelInfo.label} ({localModelInfo.sizeLabel})
              </p>
              <p className="text-slate-600 dark:text-slate-400 mt-0.5">
                {localModelInfo.description}
              </p>
            </div>
            {settings.localModelDownloaded && (
              <span className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-200 font-semibold text-[11px]">
                <WifiOff className="w-3 h-3" />
                Pronto offline
              </span>
            )}
          </div>

          {downloadProgress && (
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px] font-medium text-slate-700 dark:text-slate-300">
                <span>{downloadProgress.stage}</span>
                <span>{downloadProgress.percent}%</span>
              </div>
              <div className="w-full h-2 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                <div
                  className="h-full bg-brand-700 transition-all duration-200"
                  style={{ width: `${downloadProgress.percent}%` }}
                />
              </div>
            </div>
          )}

          {localError && (
            <p className="text-red-700 dark:text-red-400 font-medium">{localError}</p>
          )}

          {settings.localModelDownloaded ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleRemoveLocalModel()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-200 dark:border-red-900 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 font-semibold"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Remover modelo local</span>
              </button>
              <span className="text-[11px] text-slate-500 flex items-center gap-1">
                <HardDrive className="w-3.5 h-3.5" />
                Libera o Cache Storage do navegador
              </span>
            </div>
          ) : confirmDownload ? (
            <div className="rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-950/40 p-2.5 space-y-2">
              <p className="text-amber-950 dark:text-amber-200 font-medium">
                Confirmar download de <strong>{localModelInfo.sizeLabel}</strong> para o cache
                local do navegador? Após concluído, o assistente funcionará sem internet.
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleDownloadLocalModel()}
                  className="px-3 py-1.5 rounded-lg bg-brand-700 hover:bg-brand-800 text-white font-semibold"
                >
                  Confirmar download ({localModelInfo.sizeLabel})
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDownload(false)}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 dark:text-slate-300"
                >
                  Cancelar
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              disabled={!webGpuSupported || Boolean(downloadProgress)}
              onClick={() => setConfirmDownload(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-brand-700 hover:bg-brand-800 text-white font-semibold disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Baixar modelo local ({localModelInfo.sizeLabel})</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
};
