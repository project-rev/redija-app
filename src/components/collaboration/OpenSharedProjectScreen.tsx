// =====================================================================
// RedijaApp — Tela de Abertura de Trabalho Compartilhado (`/abrir?file=<id>`)
// =====================================================================
//
// Fluxo do convidado sob escopo mínimo `drive.file`:
// 1. Se não estiver autenticado, solicita login com Google.
// 2. Consulta `getDriveFileAccessInfo(fileId, token)`.
// 3. Se o Drive retornar 403/404 (comum na 1ª vez sob `drive.file`, pois o app ainda
//    não recebeu autorização explícita para aquele arquivo compartilhado), oferece o botão
//    "Selecionar arquivo no Google Drive (autorizar acesso)" via Google Picker.
// 4. Após autorizado/carregado, abre o projeto no editor (editável ou somente leitura).

import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  FolderSearch,
  Loader2,
  LogIn,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import type { DocumentProject } from '@/types/document';
import {
  DriveRequestError,
  getDriveFileAccessInfo,
  loadProjectFromDrive,
} from '@/core/storage/googleDriveService';
import {
  isGooglePickerConfigured,
  openGoogleDriveFilePicker,
} from '@/core/storage/googlePickerService';
import { Logo } from '@/components/Logo';

interface OpenSharedProjectScreenProps {
  fileId?: string;
  isAuthenticated: boolean;
  isAuthLoading: boolean;
  userEmail?: string;
  onLogin: () => Promise<string | null>;
  getValidAccessToken: (interactive?: boolean) => Promise<string | null>;
  onProjectLoaded: (project: DocumentProject) => Promise<void> | void;
  onGoHome: () => void;
}

export const OpenSharedProjectScreen: React.FC<OpenSharedProjectScreenProps> = ({
  fileId,
  isAuthenticated,
  isAuthLoading,
  userEmail,
  onLogin,
  getValidAccessToken,
  onProjectLoaded,
  onGoHome,
}) => {
  const [status, setStatus] = useState<
    'idle' | 'loading' | 'needs-picker' | 'error'
  >('idle');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isOpeningPicker, setIsOpeningPicker] = useState(false);

  const pickerReady = isGooglePickerConfigured();

  const loadTargetFile = useCallback(
    async (targetFileId: string) => {
      setStatus('loading');
      setErrorMsg(null);
      try {
        const token = await getValidAccessToken(false);
        if (!token) {
          setStatus('error');
          setErrorMsg('Sessão do Google expirada. Faça login novamente para abrir este trabalho.');
          return;
        }
        const info = await getDriveFileAccessInfo(targetFileId, token);
        const loaded = await loadProjectFromDrive(targetFileId, token, info);
        if (userEmail && !loaded.ownerEmail) {
          loaded.ownerEmail = userEmail;
        }
        await onProjectLoaded(loaded);
      } catch (err: unknown) {
        if (err instanceof DriveRequestError && (err.status === 403 || err.status === 404)) {
          setStatus('needs-picker');
          setErrorMsg(
            'Por segurança (escopo mínimo drive.file), o Google Drive exige que você selecione este arquivo compartilhado uma primeira vez para autorizar o RedijaApp a abri-lo.',
          );
          return;
        }
        setStatus('error');
        setErrorMsg(
          err instanceof Error
            ? err.message
            : 'Não foi possível abrir o trabalho compartilhado. Verifique suas permissões no Google Drive.',
        );
      }
    },
    [getValidAccessToken, onProjectLoaded, userEmail],
  );

  useEffect(() => {
    if (!fileId || !isAuthenticated || isAuthLoading) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (!cancelled) {
        void loadTargetFile(fileId);
      }
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [fileId, isAuthenticated, isAuthLoading, loadTargetFile]);

  const handleAuthorizeViaPicker = async () => {
    setIsOpeningPicker(true);
    setErrorMsg(null);
    try {
      const token = await getValidAccessToken(true);
      if (!token) {
        setErrorMsg('Não foi possível obter um token válido do Google. Tente entrar novamente.');
        return;
      }
      const picked = await openGoogleDriveFilePicker(token, {
        query: '.redija',
        title: 'Selecione o trabalho .redija compartilhado com você',
      });
      if (!picked) {
        // Usuário cancelou o Picker: mantém a tela pronta para tentar novamente
        return;
      }
      await loadTargetFile(picked.id);
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Não foi possível abrir o seletor do Google Drive.',
      );
    } finally {
      setIsOpeningPicker(false);
    }
  };

  return (
    <div className="min-h-screen bg-surface-base flex flex-col items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl bg-surface-elevated border border-border-subtle shadow-lg p-6 sm:p-8 space-y-6">
        <div className="flex items-center justify-between">
          <Logo size="sm" />
          <button
            type="button"
            onClick={onGoHome}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-fg-muted hover:text-fg-default transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Voltar à Home</span>
          </button>
        </div>

        {!fileId ? (
          <div className="space-y-3 text-center py-4">
            <AlertCircle className="w-10 h-10 text-amber-500 mx-auto" />
            <h1 className="text-lg font-bold text-fg-default">Link de compartilhamento incompleto</h1>
            <p className="text-sm text-fg-muted">
              O endereço não contém o identificador do trabalho (<code className="font-mono">?file=...</code>).
              Peça um novo link ao proprietário.
            </p>
          </div>
        ) : !isAuthenticated ? (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <h1 className="text-lg font-bold text-fg-default">Abrir trabalho compartilhado</h1>
              <p className="text-sm text-fg-muted">
                Entre com a conta Google que recebeu o convite para abrir e colaborar neste trabalho.
              </p>
            </div>
            <button
              type="button"
              disabled={isAuthLoading}
              onClick={() => void onLogin()}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-brand-700 hover:bg-brand-800 text-white text-sm font-semibold transition-colors disabled:opacity-60"
            >
              {isAuthLoading ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <LogIn className="w-4 h-4" />
              )}
              <span>Entrar com Google</span>
            </button>
          </div>
        ) : status === 'loading' || status === 'idle' ? (
          <div className="py-8 flex flex-col items-center gap-3 text-center">
            <Loader2 className="w-8 h-8 animate-spin text-brand-700" />
            <h1 className="text-base font-semibold text-fg-default">
              Abrindo trabalho compartilhado...
            </h1>
            <p className="text-xs text-fg-muted">
              Verificando suas permissões no Google Drive e carregando o documento.
            </p>
          </div>
        ) : status === 'needs-picker' ? (
          <div className="space-y-4">
            <div className="flex items-start gap-3 p-3.5 rounded-xl bg-brand-50/70 border border-brand-200 text-brand-900 text-xs">
              <ShieldCheck className="w-5 h-5 shrink-0 text-brand-700 mt-0.5" />
              <div className="space-y-1">
                <p className="font-semibold">Autorização única no Google Drive</p>
                <p className="text-brand-800/90 leading-relaxed">{errorMsg}</p>
              </div>
            </div>

            {pickerReady ? (
              <button
                type="button"
                disabled={isOpeningPicker}
                onClick={() => void handleAuthorizeViaPicker()}
                data-testid="open-google-picker-btn"
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-brand-700 hover:bg-brand-800 text-white text-sm font-semibold transition-colors disabled:opacity-60"
              >
                {isOpeningPicker ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <FolderSearch className="w-4 h-4" />
                )}
                <span>Selecionar arquivo no Google Drive (autorizar acesso)</span>
              </button>
            ) : (
              <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-xs space-y-1.5">
                <p className="font-semibold">Google Picker não configurado neste ambiente</p>
                <p>
                  Configure <code className="font-mono">VITE_GOOGLE_API_KEY</code> e{' '}
                  <code className="font-mono">VITE_GOOGLE_APP_ID</code> para habilitar a seleção
                  direta de arquivos compartilhados, ou verifique se sua conta já recebeu permissão
                  do proprietário.
                </p>
              </div>
            )}

            <button
              type="button"
              onClick={() => void loadTargetFile(fileId)}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl border border-border-subtle hover:bg-surface-sunken text-fg-default text-xs font-semibold transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Tentar novamente</span>
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg || 'Não foi possível abrir o trabalho compartilhado.'}</span>
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              {pickerReady && (
                <button
                  type="button"
                  disabled={isOpeningPicker}
                  onClick={() => void handleAuthorizeViaPicker()}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-brand-700 hover:bg-brand-800 text-white text-xs font-semibold transition-colors"
                >
                  <FolderSearch className="w-3.5 h-3.5" />
                  <span>Escolher no Drive</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => void loadTargetFile(fileId)}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-border-subtle hover:bg-surface-sunken text-fg-default text-xs font-semibold transition-colors"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Tentar novamente</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
