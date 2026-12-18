import React, { useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Edit3,
  GitPullRequestDraft,
  MessageSquare,
  RotateCcw,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import type { CommentAuthor, CommentThread, TrackedSuggestion } from '@/types/document';
import { isSameAuthor, MAX_COMMENT_CHARS } from '@/core/collaboration/editorialReview';

export type ReviewPanelFilter = 'open' | 'resolved' | 'all' | 'suggestions';

interface CommentsDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  comments: CommentThread[];
  suggestions: TrackedSuggestion[];
  activeThreadId: string | null;
  currentUser: CommentAuthor;
  canEdit: boolean;
  onSelectThread: (thread: CommentThread) => void;
  onAddReply: (threadId: string, content: string) => void;
  onEditRoot: (threadId: string, content: string) => void;
  onDeleteThread: (threadId: string) => void;
  onEditReply: (threadId: string, replyId: string, content: string) => void;
  onDeleteReply: (threadId: string, replyId: string) => void;
  onResolveThread: (threadId: string) => void;
  onReopenThread: (threadId: string) => void;
  onAcceptSuggestion: (suggestionId: string) => void;
  onRejectSuggestion: (suggestionId: string) => void;
}

function formatDateTimePtBr(iso?: string): string {
  if (!iso) return '';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '';
  return dt.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const CommentsDrawer: React.FC<CommentsDrawerProps> = ({
  isOpen,
  onClose,
  comments,
  suggestions,
  activeThreadId,
  currentUser,
  canEdit,
  onSelectThread,
  onAddReply,
  onEditRoot,
  onDeleteThread,
  onEditReply,
  onDeleteReply,
  onResolveThread,
  onReopenThread,
  onAcceptSuggestion,
  onRejectSuggestion,
}) => {
  const [filter, setFilter] = useState<ReviewPanelFilter>('open');
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [editingTarget, setEditingTarget] = useState<{
    threadId: string;
    replyId?: string;
    draft: string;
  } | null>(null);
  const [pendingDeleteThreadId, setPendingDeleteThreadId] = useState<string | null>(null);

  const openCount = useMemo(
    () => comments.filter((c) => c.status === 'open').length,
    [comments],
  );
  const resolvedCount = useMemo(
    () => comments.filter((c) => c.status === 'resolved').length,
    [comments],
  );
  const pendingSuggestions = useMemo(
    () => suggestions.filter((s) => s.status === 'pending'),
    [suggestions],
  );

  const visibleThreads = useMemo(() => {
    if (filter === 'open') return comments.filter((c) => c.status === 'open');
    if (filter === 'resolved') return comments.filter((c) => c.status === 'resolved');
    if (filter === 'all') return comments;
    return [];
  }, [comments, filter]);

  if (!isOpen) return null;

  return (
    <aside
      aria-label="Painel de Comentários e Sugestões"
      data-testid="comments-drawer"
      className="w-80 sm:w-96 max-w-full border-l border-line bg-surface flex flex-col h-full shrink-0 shadow-lg z-20"
    >
      {/* Cabeçalho */}
      <div className="px-4 py-3 border-b border-line bg-surface-muted flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2">
          <MessageSquare className="w-4 h-4 text-brand-700 dark:text-brand-400" />
          <h2 className="text-sm font-bold text-fg">Comentários</h2>
          {openCount > 0 && (
            <span
              data-testid="comments-drawer-open-count"
              className="px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800 text-xs font-bold"
            >
              {openCount}
            </span>
          )}
        </div>
        <button
          type="button"
          aria-label="Fechar painel de comentários"
          onClick={onClose}
          className="rounded-lg p-1 text-slate-500 hover:bg-surface-sunken hover:text-fg"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Filtros: Abertos | Resolvidos | Todos | Sugestões (RDJ-03.3 / RDJ-03.15) */}
      <div
        role="tablist"
        aria-label="Filtrar comentários e sugestões"
        className="px-3 py-2 border-b border-line flex items-center gap-1 bg-surface text-xs shrink-0 overflow-x-auto"
      >
        {(
          [
            { id: 'open', label: `Abertos (${openCount})` },
            { id: 'resolved', label: `Resolvidos (${resolvedCount})` },
            { id: 'all', label: `Todos (${comments.length})` },
            { id: 'suggestions', label: `Sugestões (${pendingSuggestions.length})` },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={filter === tab.id}
            onClick={() => setFilter(tab.id)}
            className={`px-2 py-1 rounded-md font-semibold whitespace-nowrap transition-colors ${
              filter === tab.id
                ? 'bg-brand-100 text-brand-800 dark:bg-brand-950/60 dark:text-brand-300'
                : 'text-slate-600 dark:text-slate-400 hover:bg-surface-sunken'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Lista rolável */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {filter === 'suggestions' ? (
          pendingSuggestions.length === 0 ? (
            <div className="p-5 text-center space-y-2 rounded-xl border border-dashed border-line bg-surface-muted/50 text-xs text-fg-muted">
              <GitPullRequestDraft className="w-6 h-6 mx-auto text-slate-400" />
              <p className="font-semibold text-fg">Nenhuma sugestão pendente</p>
              <p>
                Ative o <strong>Modo sugestão</strong> na barra do editor para propor alterações no
                texto sem modificar o original diretamente.
              </p>
            </div>
          ) : (
            pendingSuggestions.map((sug) => (
              <div
                key={sug.id}
                data-testid={`suggestion-card-${sug.id}`}
                className="p-3 rounded-xl border border-line bg-surface space-y-2 text-xs shadow-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-fg">{sug.author.name}</span>
                  <span className="text-[11px] text-fg-muted">
                    {formatDateTimePtBr(sug.createdAt)}
                  </span>
                </div>
                <div className="space-y-1 p-2 rounded-lg bg-surface-sunken text-xs">
                  {sug.originalText && (
                    <p className="text-rose-700 dark:text-rose-300 line-through">
                      {sug.originalText}
                    </p>
                  )}
                  {sug.suggestedText && (
                    <p className="text-emerald-800 dark:text-emerald-300 font-medium">
                      {sug.suggestedText}
                    </p>
                  )}
                </div>
                {canEdit && (
                  <div className="flex items-center justify-end gap-1.5 pt-1">
                    <button
                      type="button"
                      onClick={() => onRejectSuggestion(sug.id)}
                      className="px-2.5 py-1 rounded-md border border-slate-300 text-slate-700 hover:bg-slate-100 font-semibold"
                    >
                      Recusar
                    </button>
                    <button
                      type="button"
                      onClick={() => onAcceptSuggestion(sug.id)}
                      className="px-2.5 py-1 rounded-md bg-brand-700 hover:bg-brand-800 text-white font-semibold inline-flex items-center gap-1"
                    >
                      <Check className="w-3 h-3" />
                      <span>Aceitar</span>
                    </button>
                  </div>
                )}
              </div>
            ))
          )
        ) : visibleThreads.length === 0 ? (
          <div
            data-testid="comments-empty-state"
            className="p-5 text-center space-y-2 rounded-xl border border-dashed border-line bg-surface-muted/50 text-xs text-fg-muted"
          >
            <MessageSquare className="w-6 h-6 mx-auto text-slate-400" />
            <p className="font-semibold text-fg">Nenhum comentário por aqui</p>
            <p>
              Selecione qualquer trecho no texto e clique em <strong>Comentar</strong> na barra
              flutuante ou use o atalho <kbd className="px-1.5 py-0.5 rounded bg-surface border border-line font-mono text-[11px]">Ctrl+Alt+M</kbd>.
            </p>
          </div>
        ) : (
          visibleThreads.map((thread) => {
            const isSelected = activeThreadId === thread.id;
            const isRootAuthor = isSameAuthor(thread.author, currentUser.email);
            const replyDraft = replyDrafts[thread.id] ?? '';

            return (
              <article
                key={thread.id}
                data-testid={`comment-thread-${thread.id}`}
                tabIndex={0}
                onClick={() => onSelectThread(thread)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && e.target === e.currentTarget) {
                    onSelectThread(thread);
                  }
                }}
                className={`p-3 rounded-xl border text-xs space-y-2.5 transition-all cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${
                  isSelected
                    ? 'border-brand-500 bg-brand-50/30 dark:bg-brand-950/20 shadow-xs'
                    : 'border-line bg-surface hover:border-slate-300'
                }`}
              >
                {/* Trecho citado */}
                <div className="flex items-start justify-between gap-2">
                  <blockquote className="pl-2 border-l-2 border-amber-400 text-[11px] text-fg-muted italic line-clamp-2">
                    “{thread.quotedText}”
                  </blockquote>
                  {thread.anchorRemoved && (
                    <span
                      data-testid="comment-anchor-removed-badge"
                      className="shrink-0 px-1.5 py-0.5 rounded bg-slate-200 text-slate-700 text-[10px] font-semibold"
                    >
                      trecho removido
                    </span>
                  )}
                </div>

                {/* Cabeçalho do autor */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    {thread.author.photoUrl ? (
                      <img
                        src={thread.author.photoUrl}
                        alt=""
                        className="w-6 h-6 rounded-full border border-line shrink-0"
                      />
                    ) : (
                      <div className="w-6 h-6 rounded-full bg-brand-100 text-brand-800 font-bold text-[11px] flex items-center justify-center shrink-0">
                        {thread.author.name.charAt(0).toUpperCase()}
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="font-semibold text-fg truncate">{thread.author.name}</p>
                      <p className="text-[10px] text-fg-muted">
                        {formatDateTimePtBr(thread.createdAt)}
                        {thread.editedAt ? ' (editado)' : ''}
                      </p>
                    </div>
                  </div>

                  {/* Ações da thread */}
                  <div
                    className="flex items-center gap-1 shrink-0"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {canEdit &&
                      (thread.status === 'open' ? (
                        <button
                          type="button"
                          onClick={() => onResolveThread(thread.id)}
                          title="Resolver comentário"
                          aria-label="Resolver comentário"
                          className="p-1 rounded hover:bg-emerald-50 text-emerald-700"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onReopenThread(thread.id)}
                          title="Reabrir comentário"
                          aria-label="Reabrir comentário"
                          className="p-1 rounded hover:bg-amber-50 text-amber-700"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                        </button>
                      ))}

                    {isRootAuthor && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            setEditingTarget({ threadId: thread.id, draft: thread.content })
                          }
                          title="Editar comentário"
                          aria-label="Editar comentário"
                          className="p-1 rounded hover:bg-surface-sunken text-slate-500 hover:text-fg"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setPendingDeleteThreadId(thread.id)}
                          title="Excluir thread"
                          aria-label="Excluir thread"
                          className="p-1 rounded hover:bg-red-50 text-slate-500 hover:text-red-600"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {/* Confirmação de exclusão da thread */}
                {pendingDeleteThreadId === thread.id && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="p-2 rounded-lg bg-red-50 border border-red-200 flex items-center justify-between gap-2"
                  >
                    <span className="text-[11px] font-medium text-red-800">
                      Excluir toda esta conversa?
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setPendingDeleteThreadId(null)}
                        className="px-2 py-0.5 rounded border border-slate-300 bg-white text-slate-700 text-[11px]"
                      >
                        Cancelar
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPendingDeleteThreadId(null);
                          onDeleteThread(thread.id);
                        }}
                        className="px-2 py-0.5 rounded bg-red-600 text-white font-semibold text-[11px]"
                      >
                        Confirmar
                      </button>
                    </div>
                  </div>
                )}

                {/* Texto do comentário raiz (ou editor inline) */}
                {editingTarget &&
                editingTarget.threadId === thread.id &&
                !editingTarget.replyId ? (
                  <div onClick={(e) => e.stopPropagation()} className="space-y-1.5">
                    <textarea
                      value={editingTarget.draft}
                      maxLength={MAX_COMMENT_CHARS}
                      onChange={(e) =>
                        setEditingTarget({ ...editingTarget, draft: e.target.value })
                      }
                      rows={2}
                      className="w-full p-2 rounded-lg border border-slate-300 bg-surface text-xs"
                    />
                    <div className="flex justify-end gap-1">
                      <button
                        type="button"
                        onClick={() => setEditingTarget(null)}
                        className="px-2 py-1 rounded border border-slate-300 text-slate-600"
                      >
                        Cancelar
                      </button>
                      <button
                        type="button"
                        disabled={!editingTarget.draft.trim()}
                        onClick={() => {
                          onEditRoot(thread.id, editingTarget.draft);
                          setEditingTarget(null);
                        }}
                        className="px-2.5 py-1 rounded bg-brand-700 text-white font-semibold disabled:opacity-40"
                      >
                        Salvar
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="text-slate-800 dark:text-slate-200 leading-relaxed whitespace-pre-wrap">
                    {thread.content}
                  </p>
                )}

                {thread.status === 'resolved' && thread.resolvedBy && (
                  <p className="text-[11px] text-emerald-700 dark:text-emerald-400 font-medium">
                    Resolvido por {thread.resolvedBy.name} em{' '}
                    {formatDateTimePtBr(thread.resolvedAt)}
                  </p>
                )}

                {/* Respostas da thread */}
                {thread.replies.length > 0 && (
                  <div className="pl-3 border-l border-line space-y-2 pt-1">
                    {thread.replies.map((reply) => {
                      const isReplyAuthor = isSameAuthor(reply.author, currentUser.email);
                      const isEditingReply =
                        editingTarget?.threadId === thread.id &&
                        editingTarget.replyId === reply.id;

                      return (
                        <div key={reply.id} className="space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-fg">
                              {reply.author.name}{' '}
                              <span className="font-normal text-[10px] text-fg-muted">
                                · {formatDateTimePtBr(reply.createdAt)}
                                {reply.editedAt ? ' (editado)' : ''}
                              </span>
                            </span>
                            {isReplyAuthor && (
                              <div
                                className="flex items-center gap-0.5"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <button
                                  type="button"
                                  aria-label="Editar resposta"
                                  onClick={() =>
                                    setEditingTarget({
                                      threadId: thread.id,
                                      replyId: reply.id,
                                      draft: reply.content,
                                    })
                                  }
                                  className="p-0.5 rounded text-slate-400 hover:text-fg"
                                >
                                  <Edit3 className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  aria-label="Excluir resposta"
                                  onClick={() => onDeleteReply(thread.id, reply.id)}
                                  className="p-0.5 rounded text-slate-400 hover:text-red-600"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </div>
                            )}
                          </div>

                          {isEditingReply ? (
                            <div onClick={(e) => e.stopPropagation()} className="space-y-1">
                              <textarea
                                value={editingTarget.draft}
                                maxLength={MAX_COMMENT_CHARS}
                                onChange={(e) =>
                                  setEditingTarget({ ...editingTarget, draft: e.target.value })
                                }
                                rows={2}
                                className="w-full p-1.5 rounded border border-slate-300 bg-surface text-xs"
                              />
                              <div className="flex justify-end gap-1">
                                <button
                                  type="button"
                                  onClick={() => setEditingTarget(null)}
                                  className="px-2 py-0.5 rounded border border-slate-300 text-slate-600"
                                >
                                  Cancelar
                                </button>
                                <button
                                  type="button"
                                  disabled={!editingTarget.draft.trim()}
                                  onClick={() => {
                                    onEditReply(thread.id, reply.id, editingTarget.draft);
                                    setEditingTarget(null);
                                  }}
                                  className="px-2 py-0.5 rounded bg-brand-700 text-white font-semibold disabled:opacity-40"
                                >
                                  Salvar
                                </button>
                              </div>
                            </div>
                          ) : (
                            <p className="text-slate-700 dark:text-slate-300 whitespace-pre-wrap">
                              {reply.content}
                            </p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Caixa de resposta rápida */}
                {thread.status === 'open' && (
                  <form
                    onClick={(e) => e.stopPropagation()}
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!replyDraft.trim()) return;
                      onAddReply(thread.id, replyDraft);
                      setReplyDrafts((prev) => ({ ...prev, [thread.id]: '' }));
                    }}
                    className="flex items-center gap-1.5 pt-1"
                  >
                    <input
                      type="text"
                      value={replyDraft}
                      maxLength={MAX_COMMENT_CHARS}
                      onChange={(e) =>
                        setReplyDrafts((prev) => ({ ...prev, [thread.id]: e.target.value }))
                      }
                      placeholder="Responder..."
                      aria-label={`Responder comentário de ${thread.author.name}`}
                      className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-surface-sunken text-xs focus:outline-none focus:border-brand-600"
                    />
                    <button
                      type="submit"
                      disabled={!replyDraft.trim()}
                      aria-label="Enviar resposta"
                      className="p-1.5 rounded-lg bg-brand-700 hover:bg-brand-800 text-white disabled:opacity-40"
                    >
                      <Send className="w-3.5 h-3.5" />
                    </button>
                  </form>
                )}
              </article>
            );
          })
        )}
      </div>
    </aside>
  );
};
