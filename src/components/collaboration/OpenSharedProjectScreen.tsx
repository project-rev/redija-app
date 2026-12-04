import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, ArrowLeft, ExternalLink, FolderOpen, Loader2, Lock } from 'lucide-react';
import type { DocumentProject } from '@/types/document';
import {
  DriveRequestError,
  getDriveFileAccessInfo,
  loadProjectFromDrive,
} from '@/core/storage/googleDriveService';
import { GoogleLogo } from '@/components/GoogleLogo';

interface OpenSharedProjectScreenProps {
  fileId?: string;
  isAuthenticated: boolean;
  userEmail?: string;
  onLogin: () => Promise<string | null>;
  getValidAccessToken: (interactive?: boolean) => Promise<string | null>;
  onLoadedProject: (project: DocumentProject) => Promise<void>;
  onGoHome: () => void;
}

export const OpenSharedProjectScreen: React.FC<OpenSharedProjectScreenProps> = ({
  fileId,
  isAuthenticated,
  userEmail,
  onLogin,
  getValidAccessToken,
  onLoadedProject,
  onGoHome,
}) => {
  const [status, setStatus] = useState<'loading' | 'need-login' | 'no-access' | 'error'>(
    !fileId ? 'error' : !isAuthenticated ? 'need-login' : 'loading',
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(
    !fileId ? 'Link de convite inválido: o identificador do trabalho está ausente.' : null,
  );

  const attemptOpen = useCallback(async () => {
    if (!fileId) {
      setStatus('error');
      setErrorMessage('Link de convite inválido: o identificador do trabalho está ausente.');
      return;
    }
    setStatus('loading');
    setErrorMessage(null);

    try {
      const token = await getValidAccessToken(false);
      if (!token) {
        setStatus('need-login');
        return;
      }

      const accessInfo = await getDriveFileAccessInfo(fileId, token);
      const loaded = await loadProjectFromDrive(fileId, token, accessInfo);
      loaded.ownerEmail = userEmail || loaded.ownerEmail;
      loaded.isSharedWithMe = accessInfo.isSharedWithMe;
      loaded.canEdit = accessInfo.canEdit;
      if (accessInfo.sharedBy) {
        loaded.sharedBy = accessInfo.sharedBy;
      }
      await onLoadedProject(loaded);
    } catch (err) {
      if (err instanceof DriveRequestError && (err.status === 403 || err.status === 404)) {
        setStatus('no-access');
        setErrorMessage(
          'Você ainda não tem acesso a este trabalho. Peça ao proprietário para compartilhar o arquivo com o seu e-mail do Google.',
        );
        return;
      }
      setStatus('error');
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Não foi possível abrir o trabalho compartilhado no momento.',
      );
    }
  }, [fileId, getValidAccessToken, userEmail, onLoadedProject]);

  useEffect(() => {
    if (!fileId || !isAuthenticated) return;
    const timer = window.setTimeout(() => {
      void attemptOpen();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [fileId, isAuthenticated, attemptOpen]);

  const effectiveStatus = !fileId ? 'error' : !isAuthenticated ? 'need-login' : status;

  return (
    <main className="min-h-dvh flex items-center justify-center bg-surface-sunken p-4">
      <div className="w-full max-w-md rounded-2xl border border-line bg-surface shadow-xl p-6 space-y-5 text-center">
        {effectiveStatus === 'loading' && (
          <div className="py-6 space-y-3">
            <Loader2 className="w-8 h-8 animate-spin text-brand-700 mx-auto" />
            <h1 className="text-base font-bold text-fg">Abrindo trabalho compartilhado…</h1>
            <p className="text-xs text-fg-muted">
              Verificando suas permissões no Google Drive e preparando o editor colaborativo.
            </p>
          </div>
        )}

        {effectiveStatus === 'need-login' && (
          <div className="space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-brand-100 text-brand-700 flex items-center justify-center mx-auto">
              <FolderOpen className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <h1 className="text-lg font-bold text-fg">Entre com sua conta Google</h1>
              <p className="text-xs text-fg-muted leading-relaxed">
                Para abrir um trabalho compartilhado, conecte a mesma conta Google que recebeu o
                convite.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void onLogin()}
              className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-sm font-semibold text-slate-800 transition-colors"
            >
              <GoogleLogo />
              <span>Entrar com Google</span>
            </button>
          </div>
        )}

        {effectiveStatus === 'no-access' && (
          <div className="space-y-4" data-testid="shared-project-no-access">
            <div className="w-12 h-12 rounded-2xl bg-amber-100 text-amber-700 flex items-center justify-center mx-auto">
              <Lock className="w-6 h-6" />
            </div>
            <div className="space-y-1.5">
              <h1 className="text-lg font-bold text-fg">Você precisa pedir acesso ao dono</h1>
              <p className="text-xs text-fg-muted leading-relaxed">{errorMessage}</p>
            </div>
            <div className="flex flex-col gap-2">
              {fileId && (
                <a
                  href={`https://drive.google.com/file/d/${encodeURIComponent(fileId)}/view`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-brand-700 hover:bg-brand-800 text-white text-xs font-semibold"
                >
                  <span>Abrir no Google Drive para solicitar acesso</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
              <button
                type="button"
                onClick={onGoHome}
                className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl border border-line text-xs font-semibold text-fg hover:bg-surface-sunken"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Ir para Meus trabalhos</span>
              </button>
            </div>
          </div>
        )}

        {effectiveStatus === 'error' && (
          <div className="space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-red-100 text-red-700 flex items-center justify-center mx-auto">
              <AlertCircle className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <h1 className="text-lg font-bold text-fg">Não foi possível abrir o trabalho</h1>
              <p className="text-xs text-fg-muted leading-relaxed">{errorMessage}</p>
            </div>
            <div className="flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => void attemptOpen()}
                className="px-4 py-2 rounded-xl bg-brand-700 hover:bg-brand-800 text-white text-xs font-semibold"
              >
                Tentar novamente
              </button>
              <button
                type="button"
                onClick={onGoHome}
                className="px-4 py-2 rounded-xl border border-line text-xs font-semibold text-fg hover:bg-surface-sunken"
              >
                Meus trabalhos
              </button>
            </div>
          </div>
        )}
      </div>
    </main>
  );
};
