import React from 'react';
import { Download, Loader2, RefreshCw, Share, X } from 'lucide-react';

interface PwaBannersProps {
  showInstallBanner: boolean;
  showIosInstallTip: boolean;
  updateAvailable: boolean;
  isApplyingUpdate: boolean;
  onInstall: () => void;
  onDismissInstall: () => void;
  onReloadToUpdate: () => void;
  onDismissUpdate: () => void;
}

/**
 * Banners discretos e não modais (nunca interrompem a escrita):
 * - RDJ-04.1: "Instalar o Redija" (desktop/Android) ou dica iOS Safari ("Compartilhar -> Adicionar à Tela de Início")
 * - RDJ-04.3: "Nova versão disponível" com botão "Recarregar"
 */
export const PwaBanners: React.FC<PwaBannersProps> = ({
  showInstallBanner,
  showIosInstallTip,
  updateAvailable,
  isApplyingUpdate,
  onInstall,
  onDismissInstall,
  onReloadToUpdate,
  onDismissUpdate,
}) => {
  if (!showInstallBanner && !showIosInstallTip && !updateAvailable) {
    return null;
  }

  return (
    <div className="fixed bottom-4 right-4 z-40 flex flex-col gap-2 max-w-sm w-[calc(100vw-2rem)] pointer-events-none">
      {/* Aviso de Nova Versão Disponível (RDJ-04.3) */}
      {updateAvailable && (
        <div
          role="status"
          aria-live="polite"
          data-testid="pwa-update-banner"
          className="pointer-events-auto rounded-xl border border-brand-300 dark:border-brand-700 bg-white dark:bg-slate-900 shadow-xl p-3.5 text-xs flex items-start justify-between gap-3 animate-in slide-in-from-bottom-3 duration-200"
        >
          <div className="space-y-1">
            <p className="font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
              <RefreshCw className="w-3.5 h-3.5 text-brand-700 dark:text-brand-400 shrink-0" />
              <span>Nova versão disponível</span>
            </p>
            <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
              Seu trabalho será salvo automaticamente antes de recarregar.
            </p>
            <div className="pt-1 flex items-center gap-2">
              <button
                type="button"
                disabled={isApplyingUpdate}
                onClick={onReloadToUpdate}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-brand-700 hover:bg-brand-800 text-white font-semibold disabled:opacity-60"
              >
                {isApplyingUpdate ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                <span>Recarregar</span>
              </button>
              <button
                type="button"
                onClick={onDismissUpdate}
                className="px-2.5 py-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium"
              >
                Depois
              </button>
            </div>
          </div>
          <button
            type="button"
            aria-label="Fechar aviso de atualização"
            onClick={onDismissUpdate}
            className="p-1 rounded text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Banner de Instalação Desktop / Android (RDJ-04.1) */}
      {showInstallBanner && (
        <div
          role="region"
          aria-label="Instalar o Redija"
          data-testid="pwa-install-banner"
          className="pointer-events-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl p-3.5 text-xs flex items-start justify-between gap-3 animate-in slide-in-from-bottom-3 duration-200"
        >
          <div className="space-y-1">
            <p className="font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
              <Download className="w-3.5 h-3.5 text-brand-700 dark:text-brand-400 shrink-0" />
              <span>Instalar o Redija</span>
            </p>
            <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
              Abra pelo ícone em janela própria e continue escrevendo e compilando PDFs mesmo sem
              internet.
            </p>
            <div className="pt-1 flex items-center gap-2">
              <button
                type="button"
                onClick={onInstall}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-brand-700 hover:bg-brand-800 text-white font-semibold"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Instalar</span>
              </button>
              <button
                type="button"
                onClick={onDismissInstall}
                className="px-2.5 py-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium"
              >
                Agora não
              </button>
            </div>
          </div>
          <button
            type="button"
            aria-label="Fechar convite de instalação"
            onClick={onDismissInstall}
            className="p-1 rounded text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Dica discreta para iOS Safari (RDJ-04.1 Cenário 5) */}
      {showIosInstallTip && (
        <div
          role="region"
          aria-label="Dica para instalar no iOS"
          data-testid="pwa-ios-tip"
          className="pointer-events-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl p-3.5 text-xs flex items-start justify-between gap-3"
        >
          <div className="space-y-1">
            <p className="font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
              <Share className="w-3.5 h-3.5 text-brand-700 dark:text-brand-400 shrink-0" />
              <span>Instalar no iPhone / iPad</span>
            </p>
            <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
              Toque em <strong>Compartilhar → Adicionar à Tela de Início</strong> no Safari para
              abrir o Redija em tela cheia e usar offline.
            </p>
            <div className="pt-1">
              <button
                type="button"
                onClick={onDismissInstall}
                className="px-2.5 py-1 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium"
              >
                Agora não
              </button>
            </div>
          </div>
          <button
            type="button"
            aria-label="Fechar dica do iOS"
            onClick={onDismissInstall}
            className="p-1 rounded text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
};
