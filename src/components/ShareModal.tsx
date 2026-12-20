import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Modal } from '@/components/ui/Modal';
import {
  X,
  Share2,
  Users,
  UserPlus,
  Trash2,
  Check,
  AlertCircle,
  AlertTriangle,
  Loader2,
  ShieldCheck,
  Mail,
  Link2,
  Copy,
  ExternalLink,
  RefreshCw,
  Cloud,
  Ban,
  Clock,
} from 'lucide-react';
import type { DocumentProject, PublicReadingLink } from '@/types/document';
import {
  buildSharedOpenUrl,
  Collaborator,
  inviteCollaborator,
  listCollaborators,
  removeCollaborator,
  sendRedijaShareInviteEmail,
} from '@/core/storage/googleDriveService';
import { compileProjectToPdf } from '@/core/typst/projectCompiler';
import {
  buildPublicReadingUrl,
  isPublishedVersionOutdated,
  publishProjectReadingLink,
  revokeProjectReadingLink,
} from '@/core/storage/publicReadingLink';

interface ShareModalProps {
  isOpen: boolean;
  onClose: () => void;
  project: DocumentProject;
  getAccessToken: () => Promise<string | null>;
  currentUserName?: string;
  currentUserEmail?: string;
  onEnsureProjectSavedToDrive: () => Promise<string | null>;
  onPublicLinkChanged: (nextLink: PublicReadingLink | null) => Promise<void> | void;
  onHasCollaboratorsChanged?: (hasCollaborators: boolean) => void;
}

function formatPublishedDateTime(iso?: string): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const ShareModal: React.FC<ShareModalProps> = ({ isOpen, ...props }) => {
  if (!isOpen) return null;
  return <ShareModalContent key={props.project.id} {...props} />;
};

const ShareModalContent: React.FC<Omit<ShareModalProps, 'isOpen'>> = ({
  onClose,
  project,
  getAccessToken,
  currentUserName,
  currentUserEmail,
  onEnsureProjectSavedToDrive,
  onPublicLinkChanged,
  onHasCollaboratorsChanged,
}) => {
  const driveFileId = project.driveFileId;
  const activePublicLink = project.publicLink ?? null;
  const isOwner = !project.isSharedWithMe;

  const [emailInput, setEmailInput] = useState('');
  const [inviteRole, setInviteRole] = useState<'writer' | 'reader'>('writer');
  const [copiedDirectLink, setCopiedDirectLink] = useState(false);
  const [collaborators, setCollaborators] = useState<Collaborator[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isInviting, setIsInviting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  // Confirmação em dois passos na própria linha (substitui window.confirm)
  const [pendingRemovalId, setPendingRemovalId] = useState<string | null>(null);

  // Estado da seção "Link público de leitura" (RDJ-08.2 e RDJ-08.4)
  const [allowRedijaDownload, setAllowRedijaDownload] = useState<boolean>(
    Boolean(activePublicLink?.allowRedijaDownload),
  );
  const [confirmingPublish, setConfirmingPublish] = useState(false);
  const [confirmingRevoke, setConfirmingRevoke] = useState(false);
  const [isPublishingLink, setIsPublishingLink] = useState(false);
  const [isRevokingLink, setIsRevokingLink] = useState(false);
  const [isSavingToDrive, setIsSavingToDrive] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const onHasCollaboratorsChangedRef = useRef(onHasCollaboratorsChanged);
  useEffect(() => {
    onHasCollaboratorsChangedRef.current = onHasCollaboratorsChanged;
  }, [onHasCollaboratorsChanged]);

  // Carrega a lista de colaboradores ao abrir o modal
  useEffect(() => {
    if (!driveFileId) return;

    let isMounted = true;

    getAccessToken()
      .then((token) => {
        if (!isMounted) return;
        setIsLoading(true);
        setError(null);
        if (!token) throw new Error('Não foi possível obter credenciais do Google.');
        return listCollaborators(driveFileId, token);
      })
      .then((list) => {
        if (isMounted && list) {
          setCollaborators(list);
          onHasCollaboratorsChangedRef.current?.(list.some((c) => c.role !== 'owner'));
        }
      })
      .catch((err: unknown) => {
        if (isMounted) {
          const msg =
            err instanceof Error ? err.message : 'Não foi possível carregar os colaboradores.';
          setError(msg);
        }
      })
      .finally(() => {
        if (isMounted) setIsLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [driveFileId, getAccessToken]);

  const isOutdated = useMemo(() => isPublishedVersionOutdated(project), [project]);
  const hasOptionDiff =
    Boolean(activePublicLink) &&
    allowRedijaDownload !== Boolean(activePublicLink?.allowRedijaDownload);

  const publicUrl = activePublicLink ? buildPublicReadingUrl(activePublicLink.pdfFileId) : '';

  const copyToClipboard = async (text: string) => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        setCopiedLink(true);
        setTimeout(() => setCopiedLink(false), 2500);
        return true;
      }
    } catch {
      // Ambientes restritos sem permissão de clipboard continuam exibindo o link selecionável
    }
    return false;
  };

  const handleSaveToDriveFirst = async () => {
    setError(null);
    setSuccessMessage(null);
    setIsSavingToDrive(true);
    try {
      const savedId = await onEnsureProjectSavedToDrive();
      if (!savedId) {
        throw new Error(
          'Conecte sua conta Google para salvar o trabalho no Google Drive antes de publicar.',
        );
      }
      setSuccessMessage('Trabalho salvo no Google Drive! Agora você já pode gerar o link.');
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : 'Não foi possível salvar o trabalho no Google Drive.',
      );
    } finally {
      setIsSavingToDrive(false);
    }
  };

  const handlePublishOrUpdate = async () => {
    setError(null);
    setSuccessMessage(null);
    setIsPublishingLink(true);

    try {
      if (!driveFileId) {
        throw new Error(
          'Salve este trabalho no Google Drive primeiro para gerar um link de leitura.',
        );
      }

      const token = await getAccessToken();
      if (!token) {
        throw new Error('Sessão do Google expirada. Conecte sua conta Google novamente.');
      }

      const compileResult = await compileProjectToPdf(project);
      if (compileResult.error || !compileResult.pdf) {
        const diagMsg =
          compileResult.error ||
          compileResult.diagnostics.map((d) => `${d.location}: ${d.message}`).join('; ') ||
          'Não foi possível compilar o PDF deste trabalho.';
        throw new Error(`Falha ao compilar o PDF antes de publicar: ${diagMsg}`);
      }

      const wasUpdate = Boolean(activePublicLink?.pdfFileId);
      const nextLink = await publishProjectReadingLink({
        project,
        pdfBytes: new Uint8Array(compileResult.pdf),
        allowRedijaDownload,
        accessToken: token,
      });

      await onPublicLinkChanged(nextLink);
      setConfirmingPublish(false);

      const url = buildPublicReadingUrl(nextLink.pdfFileId);
      const copied = await copyToClipboard(url);

      if (wasUpdate) {
        setSuccessMessage(
          copied
            ? 'Versão publicada atualizada! O link continua o mesmo e foi copiado.'
            : 'Versão publicada atualizada! O link continua o mesmo.',
        );
      } else {
        setSuccessMessage(
          copied
            ? 'Link de leitura publicado e copiado para a área de transferência!'
            : 'Link de leitura publicado com sucesso!',
        );
      }
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Não foi possível publicar o link de leitura. Tente novamente.';
      setError(msg);
    } finally {
      setIsPublishingLink(false);
    }
  };

  const handleRevokeLink = async () => {
    if (!activePublicLink) return;
    setError(null);
    setSuccessMessage(null);
    setIsRevokingLink(true);

    try {
      const token = await getAccessToken();
      if (!token) {
        throw new Error('Sessão do Google expirada. Conecte sua conta Google para revogar o link.');
      }

      await revokeProjectReadingLink(activePublicLink, token);
      await onPublicLinkChanged(null);
      setConfirmingRevoke(false);
      setAllowRedijaDownload(false);
      setSuccessMessage('Link de leitura revogado. O acesso público foi removido do Google Drive.');
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'Não foi possível revogar o link de leitura.';
      setError(msg);
    } finally {
      setIsRevokingLink(false);
    }
  };

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    const email = emailInput.trim().toLowerCase();
    if (!email) return;

    setError(null);
    setSuccessMessage(null);
    setIsInviting(true);

    try {
      let fileId = driveFileId;
      let token = await getAccessToken();

      // Se o projeto ainda não foi enviado ao Drive pela primeira vez, salva agora
      if (!fileId) {
        fileId = (await onEnsureProjectSavedToDrive()) || undefined;
        token = await getAccessToken();
      }

      if (!fileId || !token) {
        throw new Error(
          'O projeto precisa estar salvo no seu Google Drive antes de convidar colegas.',
        );
      }

      const { openUrl } = await inviteCollaborator(fileId, email, token, inviteRole);
      const emailSent = await sendRedijaShareInviteEmail({
        toEmail: email,
        projectName: project.name,
        openUrl,
        role: inviteRole,
        inviterName: currentUserName,
        inviterEmail: currentUserEmail,
      });
      setEmailInput('');
      const roleLabel = inviteRole === 'reader' ? 'Somente leitura' : 'Editor';
      setSuccessMessage(
        emailSent
          ? `Convite enviado por e-mail do RedijaApp para ${email} (${roleLabel})!`
          : `Permissão concedida para ${email} (${roleLabel}). Copie e envie o link abaixo para o convidado abrir no RedijaApp.`,
      );

      // Recarrega a lista
      const updated = await listCollaborators(fileId, token);
      setCollaborators(updated);
      onHasCollaboratorsChanged?.(true);
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Falha ao convidar este usuário. Verifique o e-mail digitado.';
      setError(msg);
    } finally {
      setIsInviting(false);
    }
  };

  const handleRemove = async (perm: Collaborator) => {
    if (!driveFileId) return;
    if (perm.role === 'owner') return;

    const token = await getAccessToken();
    if (!token) return;

    try {
      await removeCollaborator(driveFileId, perm.id, token);
      setCollaborators((prev) => {
        const next = prev.filter((c) => c.id !== perm.id);
        onHasCollaboratorsChanged?.(next.some((c) => c.role !== 'owner'));
        return next;
      });
      setSuccessMessage(`Acesso de ${perm.emailAddress} removido.`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Não foi possível revogar a permissão.';
      setError(msg);
    }
  };

  return (
    <Modal onClose={onClose} labelledBy="share-modal-title">
      <div
        className="relative w-full max-w-lg max-h-[90vh] flex flex-col rounded-xl bg-white shadow-2xl border border-slate-200 overflow-hidden my-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Cabeçalho */}
        <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 px-4 sm:px-6 py-4 bg-slate-50 dark:bg-slate-900/80 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-brand-100 text-brand-700 flex items-center justify-center shrink-0">
              <Share2 className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 id="share-modal-title" className="text-base font-semibold text-slate-900">
                Compartilhar Trabalho
              </h2>
              <p className="text-xs text-slate-500 truncate max-w-[14rem] sm:max-w-xs">
                {project.name}
              </p>
            </div>
          </div>
          <button
            aria-label="Fechar"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-700 transition-colors shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Conteúdo */}
        <div className="p-4 sm:p-6 space-y-5 overflow-y-auto flex-1 min-h-0">
          {/* Mensagens de Sucesso / Erro */}
          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 p-3 text-xs rounded-lg bg-red-50 text-red-700 border border-red-200"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {successMessage && (
            <div
              role="status"
              className="flex items-start gap-2 p-3 text-xs rounded-lg bg-brand-50 text-brand-700 border border-brand-200"
            >
              <Check className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{successMessage}</span>
            </div>
          )}

          {/* ================================================================= */}
          {/* Seção 1: Link Público de Leitura sem Login (somente proprietário) */}
          {/* ================================================================= */}
          {(isOwner || activePublicLink) && (
          <section
            aria-labelledby="public-reading-link-heading"
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 p-3.5 sm:p-4 space-y-3"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-0.5">
                <h3
                  id="public-reading-link-heading"
                  className="text-xs font-semibold text-slate-900 flex items-center gap-1.5"
                >
                  <Link2 className="w-4 h-4 text-brand-700 shrink-0" />
                  <span>Link público de leitura</span>
                </h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Envie para a banca, orientador ou família lerem o PDF direto no navegador, sem
                  precisar de conta.
                </p>
              </div>
              {activePublicLink && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-brand-100 text-brand-800 shrink-0">
                  Ativo
                </span>
              )}
            </div>

            {!driveFileId ? (
              <div className="space-y-2.5 pt-1">
                <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900">
                  <Cloud className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                  <span>
                    É preciso salvar no Google Drive primeiro para publicar um link de leitura.
                  </span>
                </div>

                <label className="flex items-center gap-2 text-xs text-slate-400 cursor-not-allowed select-none">
                  <input
                    type="checkbox"
                    checked={false}
                    disabled
                    className="rounded border-slate-300"
                  />
                  <span>Permitir baixar o projeto (.redija)</span>
                </label>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled
                    className="touch-target inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-brand-700 text-white opacity-50 cursor-not-allowed"
                  >
                    <Link2 className="w-3.5 h-3.5" />
                    <span>Gerar link de leitura</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleSaveToDriveFirst()}
                    disabled={isSavingToDrive}
                    className="touch-target inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-60 transition-colors"
                  >
                    {isSavingToDrive ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-brand-700" />
                    ) : (
                      <Cloud className="w-3.5 h-3.5 text-brand-700" />
                    )}
                    <span>Salvar no Drive agora</span>
                  </button>
                </div>
              </div>
            ) : !activePublicLink ? (
              <div className="space-y-3 pt-0.5">
                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={allowRedijaDownload}
                    onChange={(e) => setAllowRedijaDownload(e.target.checked)}
                    disabled={isPublishingLink}
                    className="rounded border-slate-300 text-brand-700 focus:ring-brand-500"
                  />
                  <span>Permitir baixar o projeto (.redija)</span>
                </label>

                {confirmingPublish ? (
                  <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 space-y-2.5 text-xs text-amber-950">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                      <div className="space-y-0.5">
                        <p className="font-semibold text-amber-950">
                          Qualquer pessoa com o link poderá ler este trabalho
                        </p>
                        <p className="text-amber-800 leading-relaxed">
                          O PDF compilado será salvo no seu Google Drive com permissão pública de
                          leitura
                          {allowRedijaDownload ? ', junto com uma cópia do arquivo .redija' : ''}.
                          Você poderá atualizar ou revogar o link quando quiser.
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handlePublishOrUpdate()}
                        disabled={isPublishingLink}
                        className="touch-target inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-brand-700 hover:bg-brand-800 disabled:opacity-60 text-white transition-colors"
                      >
                        {isPublishingLink ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Check className="w-3.5 h-3.5" />
                        )}
                        <span>{isPublishingLink ? 'Publicando…' : 'Confirmar e publicar'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmingPublish(false)}
                        disabled={isPublishingLink}
                        className="touch-target px-3 py-1.5 text-xs font-medium rounded-lg border border-amber-300 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-60 transition-colors"
                      >
                        Cancelar
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setError(null);
                      setSuccessMessage(null);
                      setConfirmingPublish(true);
                    }}
                    className="touch-target inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-brand-700 hover:bg-brand-800 text-white transition-colors"
                  >
                    <Link2 className="w-3.5 h-3.5" />
                    <span>Gerar link de leitura</span>
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-3 pt-0.5">
                {/* Campo do link gerado + ações de copiar e abrir */}
                <div className="flex flex-col sm:flex-row gap-1.5">
                  <input
                    type="text"
                    readOnly
                    aria-label="Endereço do link público de leitura"
                    value={publicUrl}
                    onFocus={(e) => e.currentTarget.select()}
                    className="flex-1 min-w-0 px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-800 focus:outline-none focus:ring-2 focus:ring-brand-500"
                  />
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => void copyToClipboard(publicUrl)}
                      className="touch-target flex-1 sm:flex-none inline-flex items-center justify-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg bg-brand-700 hover:bg-brand-800 text-white transition-colors"
                    >
                      {copiedLink ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          <span>Copiado</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>Copiar link</span>
                        </>
                      )}
                    </button>
                    <a
                      href={publicUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label="Abrir link de leitura em nova aba"
                      title="Abrir página pública de leitura"
                      className="touch-target inline-flex items-center justify-center p-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 transition-colors"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </div>
                </div>

                {/* Data e hora da versão publicada */}
                <p className="flex items-center gap-1.5 text-xs text-slate-600">
                  <Clock className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                  <span>
                    Versão publicada em{' '}
                    <strong className="font-medium text-slate-800">
                      {formatPublishedDateTime(activePublicLink.publishedAt)}
                    </strong>
                  </span>
                </p>

                {/* Controles de gerenciamento do link público — restritos ao proprietário */}
                {isOwner && (
                  <>
                    {/* Aviso de versão desatualizada (RDJ-08.4 Cenário 2) */}
                    {isOutdated && (
                      <div
                        role="status"
                        className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-950"
                      >
                        <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                        <div className="space-y-0.5">
                          <p className="font-semibold">A versão publicada está desatualizada</p>
                          <p className="text-amber-800">
                            O trabalho foi editado após a publicação. Atualize para enviar o novo
                            PDF mantendo exatamente o mesmo link.
                          </p>
                        </div>
                      </div>
                    )}

                    <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={allowRedijaDownload}
                        onChange={(e) => setAllowRedijaDownload(e.target.checked)}
                        disabled={isPublishingLink || isRevokingLink}
                        className="rounded border-slate-300 text-brand-700 focus:ring-brand-500"
                      />
                      <span>Permitir baixar o projeto (.redija)</span>
                    </label>

                    {confirmingRevoke ? (
                      <div className="rounded-lg border border-red-200 bg-red-50 p-3 space-y-2 text-xs text-red-900">
                        <p className="font-semibold">Revogar este link público de leitura?</p>
                        <p className="text-red-800">
                          A permissão pública será removida no seu Google Drive e quem abrir o link
                          verá &ldquo;Este trabalho não está mais disponível&rdquo;.
                        </p>
                        <div className="flex flex-wrap items-center gap-2 pt-0.5">
                          <button
                            type="button"
                            onClick={() => void handleRevokeLink()}
                            disabled={isRevokingLink}
                            className="touch-target inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white transition-colors"
                          >
                            {isRevokingLink ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Ban className="w-3.5 h-3.5" />
                            )}
                            <span>{isRevokingLink ? 'Revogando…' : 'Confirmar revogação'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmingRevoke(false)}
                            disabled={isRevokingLink}
                            className="touch-target px-3 py-1.5 text-xs font-medium rounded-lg border border-red-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-60 transition-colors"
                          >
                            Cancelar
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                        <button
                          type="button"
                          onClick={() => void handlePublishOrUpdate()}
                          disabled={isPublishingLink || isRevokingLink}
                          className={`touch-target inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors disabled:opacity-60 ${
                            isOutdated || hasOptionDiff
                              ? 'bg-brand-700 hover:bg-brand-800 text-white'
                              : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          {isPublishingLink ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <RefreshCw className="w-3.5 h-3.5" />
                          )}
                          <span>
                            {isPublishingLink ? 'Atualizando…' : 'Atualizar versão publicada'}
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setConfirmingRevoke(true)}
                          disabled={isPublishingLink || isRevokingLink}
                          className="touch-target inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg text-red-700 hover:bg-red-50 border border-transparent hover:border-red-200 disabled:opacity-60 transition-colors"
                        >
                          <Ban className="w-3.5 h-3.5" />
                          <span>Revogar link</span>
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </section>
          )}

          {/* ================================================================= */}
          {/* Seção 2: Convidar Colaboradores (somente proprietário)            */}
          {/* ================================================================= */}
          {isOwner ? (
            <form onSubmit={handleInvite} className="space-y-2 pt-2 border-t border-slate-100">
              <label className="block text-xs font-semibold text-slate-700">
                Adicionar colega ou orientador (E-mail Google)
              </label>
              <div className="flex flex-col sm:flex-row gap-2">
                <div className="relative flex-1 min-w-0">
                  <Mail className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="email"
                    value={emailInput}
                    onChange={(e) => setEmailInput(e.target.value)}
                    placeholder="exemplo@gmail.com"
                    required
                    className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-brand-500"
                  />
                </div>
                <select
                  aria-label="Nível de permissão do convidado"
                  value={inviteRole}
                  onChange={(e) => setInviteRole(e.target.value as 'writer' | 'reader')}
                  className="px-2.5 py-2 text-xs font-medium border border-slate-300 rounded-lg bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-brand-500"
                >
                  <option value="writer">Editor</option>
                  <option value="reader">Somente leitura</option>
                </select>
                <button
                  type="submit"
                  disabled={isInviting || !emailInput.trim()}
                  className="flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-brand-700 hover:bg-brand-800 disabled:opacity-50 text-white transition-colors w-full sm:w-auto shrink-0"
                >
                  {isInviting ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <UserPlus className="w-4 h-4" />
                  )}
                  <span>Convidar</span>
                </button>
              </div>
              <p className="text-xs text-slate-500">
                O convite inclui o link direto para abrir este trabalho no RedijaApp.
              </p>
            </form>
          ) : (
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600">
              Este trabalho foi compartilhado com você. Apenas o proprietário pode adicionar ou
              remover colaboradores.
            </div>
          )}

          {/* Lista de Pessoas com Acesso */}
          <div className="space-y-2 pt-2 border-t border-slate-100">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-slate-500" />
                <span>Pessoas com acesso</span>
              </h3>
              {driveFileId && collaborators.some((c) => c.role !== 'owner') && (
                <button
                  type="button"
                  title="Copia o link direto para abrir no Redija (funciona apenas para os e-mails listados abaixo)"
                  onClick={() => {
                    void navigator.clipboard?.writeText(buildSharedOpenUrl(driveFileId));
                    setCopiedDirectLink(true);
                    setTimeout(() => setCopiedDirectLink(false), 2000);
                  }}
                  className="px-2 py-1 text-xs font-medium rounded-md border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 inline-flex items-center gap-1 shrink-0 transition-colors"
                >
                  {copiedDirectLink ? (
                    <Check className="w-3.5 h-3.5 text-brand-700" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedDirectLink ? 'Link copiado' : 'Copiar link de acesso'}</span>
                </button>
              )}
            </div>

            {isLoading ? (
              <div className="py-6 flex flex-col items-center justify-center text-slate-500 text-xs gap-2">
                <Loader2 className="w-5 h-5 animate-spin text-brand-700" />
                <span>Consultando permissões no Google Drive...</span>
              </div>
            ) : collaborators.length === 0 ? (
              <p className="text-xs text-slate-500 py-3 text-center bg-slate-50 rounded-lg">
                Nenhum colaborador adicionado ainda. Convide alguém acima!
              </p>
            ) : (
              <div className="max-h-48 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-lg">
                {collaborators.map((c) => {
                  const isCurrentUser =
                    currentUserEmail &&
                    c.emailAddress?.toLowerCase() === currentUserEmail.toLowerCase();

                  return (
                    <div
                      key={c.id}
                      className="flex items-center justify-between p-2.5 hover:bg-slate-50 text-xs"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {c.photoLink ? (
                          <img
                            src={c.photoLink}
                            alt=""
                            className="w-7 h-7 rounded-full border border-slate-200 shrink-0"
                          />
                        ) : (
                          <div className="w-7 h-7 rounded-full bg-brand-100 text-brand-800 font-bold flex items-center justify-center shrink-0 text-xs">
                            {(c.displayName || c.emailAddress || 'U').charAt(0).toUpperCase()}
                          </div>
                        )}
                        <div className="min-w-0">
                          <p className="font-medium text-slate-900 truncate flex items-center gap-1.5">
                            <span>{c.displayName || c.emailAddress}</span>
                            {isCurrentUser && (
                              <span className="text-xs bg-slate-100 text-slate-600 px-1.5 py-0.2 rounded font-normal">
                                Você
                              </span>
                            )}
                          </p>
                          <p className="text-xs text-slate-500 truncate">{c.emailAddress}</p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-xs font-medium text-slate-500 bg-slate-100 px-2 py-0.5 rounded">
                          {c.role === 'owner'
                            ? 'Proprietário'
                            : c.role === 'reader'
                              ? 'Leitor'
                              : 'Editor'}
                        </span>
                        {isOwner &&
                          c.role !== 'owner' &&
                          (pendingRemovalId === c.id ? (
                            <span className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => {
                                  setPendingRemovalId(null);
                                  void handleRemove(c);
                                }}
                                className="touch-target px-2 py-1 text-xs font-semibold rounded-md bg-red-600 hover:bg-red-700 text-white transition-colors"
                              >
                                Remover
                              </button>
                              <button
                                type="button"
                                onClick={() => setPendingRemovalId(null)}
                                className="touch-target px-2 py-1 text-xs font-medium rounded-md text-slate-600 hover:bg-slate-100 transition-colors"
                              >
                                Cancelar
                              </button>
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setPendingRemovalId(c.id)}
                              title="Remover acesso"
                              aria-label={`Remover acesso de ${c.displayName || c.emailAddress}`}
                              className="touch-target p-1 text-slate-500 hover:text-red-600 rounded transition-colors flex items-center justify-center"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Nota de Segurança */}
          <div className="flex items-start gap-2 p-3 rounded-lg bg-brand-50/60 text-brand-800 text-xs border border-brand-100">
            <ShieldCheck className="w-4 h-4 shrink-0 text-brand-700 mt-0.5" />
            <span>
              Seus arquivos ficam exclusivamente no seu Google Drive (BYOS). Nenhum dado passa por
              servidores do RedijaApp.
            </span>
          </div>
        </div>
      </div>
    </Modal>
  );
};
