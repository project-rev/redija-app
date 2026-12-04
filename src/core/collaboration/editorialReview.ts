// =====================================================================
// RedijaApp — Revisão Acadêmica: Comentários, Sugestões e Versões (RDJ-03)
// =====================================================================

import type {
  Block,
  CommentAuthor,
  CommentReply,
  CommentThread,
  DocumentProject,
  ProjectVersionSnapshot,
  TrackedSuggestion,
} from '@/types/document';
import { stripHtmlTags } from '@/core/transpiler/escape';

export const MAX_COMMENT_CHARS = 5000;

export function normalizeAuthorEmail(email?: string): string {
  return (email ?? '').trim().toLowerCase();
}

export function isSameAuthor(a?: CommentAuthor, currentEmail?: string | null): boolean {
  if (!a) return false;
  const target = normalizeAuthorEmail(currentEmail ?? '');
  const authorMail = normalizeAuthorEmail(a.email);
  if (!target && authorMail === 'local') return true;
  return Boolean(target && authorMail && target === authorMail);
}

/** Verifica quais IDs de comentários continuam presentes nas âncoras `<span data-comment-ids="...">` dos blocos. */
export function extractActiveCommentAnchorOrder(blocks: Block[]): {
  presentIds: Set<string>;
  firstOrderByCommentId: Map<string, number>;
} {
  const presentIds = new Set<string>();
  const firstOrderByCommentId = new Map<string, number>();
  let positionCounter = 0;

  const spanRe = /<span\b[^>]*data-comment-ids=(?:"([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/span>/gi;

  for (const b of blocks) {
    let match: RegExpExecArray | null;
    const re = new RegExp(spanRe.source, 'gi');
    while ((match = re.exec(b.content)) !== null) {
      const rawIds = (match[1] ?? match[2] ?? '').trim();
      const innerPlain = stripHtmlTags(match[3] ?? '');
      if (!rawIds || !innerPlain) continue;
      for (const rawId of rawIds.split(',')) {
        const id = rawId.trim();
        if (!id) continue;
        presentIds.add(id);
        if (!firstOrderByCommentId.has(id)) {
          firstOrderByCommentId.set(id, positionCounter++);
        }
      }
    }
  }

  return { presentIds, firstOrderByCommentId };
}

/**
 * Sincroniza o estado `anchorRemoved` ("trecho removido") de todas as threads de acordo com os blocos atuais
 * e ordena as threads na ordem em que aparecem no documento (com `anchorRemoved` ao final — RDJ-03.3).
 */
export function reconcileAndOrderComments(
  comments: CommentThread[],
  blocks: Block[],
): CommentThread[] {
  if (comments.length === 0) return [];
  const { presentIds, firstOrderByCommentId } = extractActiveCommentAnchorOrder(blocks);

  const reconciled = comments.map((thread) => {
    // Se a thread estava resolvida, o destaque pode ter sido ocultado sem significar remoção do trecho;
    // se estava aberta e sumiu completamente do texto, marca como "trecho removido".
    const stillPresent = presentIds.has(thread.id);
    if (thread.status === 'open' && !stillPresent && !thread.anchorRemoved) {
      return { ...thread, anchorRemoved: true };
    }
    if (stillPresent && thread.anchorRemoved) {
      return { ...thread, anchorRemoved: false };
    }
    return thread;
  });

  return [...reconciled].sort((a, b) => {
    const aRemoved = Boolean(a.anchorRemoved);
    const bRemoved = Boolean(b.anchorRemoved);
    if (aRemoved !== bRemoved) return aRemoved ? 1 : -1;

    const aPos = firstOrderByCommentId.get(a.id);
    const bPos = firstOrderByCommentId.get(b.id);
    if (aPos !== undefined && bPos !== undefined && aPos !== bPos) {
      return aPos - bPos;
    }
    if (aPos !== undefined && bPos === undefined) return -1;
    if (aPos === undefined && bPos !== undefined) return 1;
    return a.createdAt.localeCompare(b.createdAt);
  });
}

export function createCommentThread(params: {
  id?: string;
  blockId: string;
  quotedText: string;
  content: string;
  author: CommentAuthor;
  nowIso?: string;
}): CommentThread {
  const cleanContent = params.content.trim();
  if (!cleanContent) {
    throw new Error('Escreva um comentário antes de salvar.');
  }
  if (cleanContent.length > MAX_COMMENT_CHARS) {
    throw new Error(`O comentário pode ter no máximo ${MAX_COMMENT_CHARS} caracteres.`);
  }
  const cleanQuote = params.quotedText.trim();
  if (!cleanQuote) {
    throw new Error('Selecione um trecho de texto para ancorar o comentário.');
  }

  return {
    id: params.id ?? `cmt_${crypto.randomUUID()}`,
    blockId: params.blockId,
    quotedText: cleanQuote,
    author: params.author,
    content: cleanContent,
    createdAt: params.nowIso ?? new Date().toISOString(),
    status: 'open',
    anchorRemoved: false,
    replies: [],
  };
}

export function addReplyToThread(
  thread: CommentThread,
  content: string,
  author: CommentAuthor,
  nowIso = new Date().toISOString(),
): CommentThread {
  const clean = content.trim();
  if (!clean) {
    throw new Error('Escreva uma resposta antes de enviar.');
  }
  if (clean.length > MAX_COMMENT_CHARS) {
    throw new Error(`A resposta pode ter no máximo ${MAX_COMMENT_CHARS} caracteres.`);
  }
  const reply: CommentReply = {
    id: `rep_${crypto.randomUUID()}`,
    author,
    content: clean,
    createdAt: nowIso,
  };
  return {
    ...thread,
    replies: [...thread.replies, reply],
  };
}

export function editThreadRootContent(
  thread: CommentThread,
  newContent: string,
  actorEmail: string,
  nowIso = new Date().toISOString(),
): CommentThread {
  if (!isSameAuthor(thread.author, actorEmail)) {
    throw new Error('Somente o autor pode editar este comentário.');
  }
  const clean = newContent.trim();
  if (!clean || clean.length > MAX_COMMENT_CHARS) {
    throw new Error('Texto de comentário inválido.');
  }
  return {
    ...thread,
    content: clean,
    editedAt: nowIso,
  };
}

export function editThreadReplyContent(
  thread: CommentThread,
  replyId: string,
  newContent: string,
  actorEmail: string,
  nowIso = new Date().toISOString(),
): CommentThread {
  const target = thread.replies.find((r) => r.id === replyId);
  if (!target) return thread;
  if (!isSameAuthor(target.author, actorEmail)) {
    throw new Error('Somente o autor pode editar esta resposta.');
  }
  const clean = newContent.trim();
  if (!clean || clean.length > MAX_COMMENT_CHARS) {
    throw new Error('Texto de resposta inválido.');
  }
  return {
    ...thread,
    replies: thread.replies.map((r) =>
      r.id === replyId ? { ...r, content: clean, editedAt: nowIso } : r,
    ),
  };
}

export function deleteThreadReply(
  thread: CommentThread,
  replyId: string,
  actorEmail: string,
): CommentThread {
  const target = thread.replies.find((r) => r.id === replyId);
  if (!target) return thread;
  if (!isSameAuthor(target.author, actorEmail)) {
    throw new Error('Somente o autor pode excluir esta resposta.');
  }
  return {
    ...thread,
    replies: thread.replies.filter((r) => r.id !== replyId),
  };
}

export function resolveCommentThread(
  thread: CommentThread,
  resolver: CommentAuthor,
  nowIso = new Date().toISOString(),
): CommentThread {
  return {
    ...thread,
    status: 'resolved',
    resolvedBy: resolver,
    resolvedAt: nowIso,
  };
}

export function reopenCommentThread(thread: CommentThread): CommentThread {
  return {
    ...thread,
    status: 'open',
    resolvedBy: undefined,
    resolvedAt: undefined,
  };
}

/** Remove um `commentId` específico de todas as marcações `<span data-comment-ids="...">` nos blocos. */
export function removeCommentAnchorFromBlocks(blocks: Block[], commentId: string): Block[] {
  const spanRe = /<span\b([^>]*)data-comment-ids=(?:"([^"]*)"|'([^']*)')([^>]*)>([\s\S]*?)<\/span>/gi;
  return blocks.map((b) => {
    if (!b.content.includes(commentId)) return b;
    const nextContent = b.content.replace(
      spanRe,
      (_full, pre: string, ids1: string, ids2: string, post: string, inner: string) => {
        const remaining = (ids1 ?? ids2 ?? '')
          .split(',')
          .map((s) => s.trim())
          .filter((id) => id && id !== commentId);
        if (remaining.length === 0) {
          return inner;
        }
        return `<span${pre}data-comment-ids="${remaining.join(',')}"${post}>${inner}</span>`;
      },
    );
    return nextContent === b.content ? b : { ...b, content: nextContent };
  });
}

// =====================================================================
// MODO SUGESTÃO (RDJ-03.15)
// =====================================================================

function escapeHtmlText(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function buildSuggestionMarkup(params: {
  id: string;
  authorName: string;
  originalText: string;
  suggestedText: string;
}): string {
  const safeId = escapeHtmlText(params.id);
  const safeAuthor = escapeHtmlText(params.authorName);
  const parts: string[] = [];
  if (params.originalText) {
    parts.push(
      `<del data-suggestion-id="${safeId}" data-suggestion-author="${safeAuthor}">${escapeHtmlText(params.originalText)}</del>`,
    );
  }
  if (params.suggestedText) {
    parts.push(
      `<ins data-suggestion-id="${safeId}" data-suggestion-author="${safeAuthor}">${escapeHtmlText(params.suggestedText)}</ins>`,
    );
  }
  return parts.join('');
}

/** Aplica ("Aceitar") uma sugestão pendente nos blocos: mantém `<ins>` e remove `<del>`. */
export function acceptSuggestionInBlocks(blocks: Block[], suggestionId: string): Block[] {
  const escapedId = suggestionId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const insRe = new RegExp(
    `<ins\\b[^>]*data-suggestion-id=["']${escapedId}["'][^>]*>([\\s\\S]*?)<\\/ins>`,
    'gi',
  );
  const delRe = new RegExp(
    `<del\\b[^>]*data-suggestion-id=["']${escapedId}["'][^>]*>[\\s\\S]*?<\\/del>`,
    'gi',
  );

  return blocks.map((b) => {
    if (!b.content.includes(suggestionId)) return b;
    const nextContent = b.content.replace(delRe, '').replace(insRe, '$1');
    return nextContent === b.content ? b : { ...b, content: nextContent };
  });
}

/** Recusa ("Recusar") uma sugestão pendente nos blocos: remove `<ins>` e restaura `<del>`. */
export function rejectSuggestionInBlocks(blocks: Block[], suggestionId: string): Block[] {
  const escapedId = suggestionId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const insRe = new RegExp(
    `<ins\\b[^>]*data-suggestion-id=["']${escapedId}["'][^>]*>[\\s\\S]*?<\\/ins>`,
    'gi',
  );
  const delRe = new RegExp(
    `<del\\b[^>]*data-suggestion-id=["']${escapedId}["'][^>]*>([\\s\\S]*?)<\\/del>`,
    'gi',
  );

  return blocks.map((b) => {
    if (!b.content.includes(suggestionId)) return b;
    const nextContent = b.content.replace(insRe, '').replace(delRe, '$1');
    return nextContent === b.content ? b : { ...b, content: nextContent };
  });
}

export function applySuggestionDecision(
  project: DocumentProject,
  suggestionId: string,
  decision: 'accept' | 'reject',
): DocumentProject {
  const nextBlocks =
    decision === 'accept'
      ? acceptSuggestionInBlocks(project.blocks, suggestionId)
      : rejectSuggestionInBlocks(project.blocks, suggestionId);

  const nextSuggestions: TrackedSuggestion[] = (project.suggestions ?? []).filter(
    (s) => s.id !== suggestionId,
  );

  return {
    ...project,
    blocks: nextBlocks,
    suggestions: nextSuggestions,
  };
}

// =====================================================================
// HISTÓRICO DE VERSÕES (RDJ-03.14)
// =====================================================================

const MAX_STORED_VERSIONS = 40;

function signatureOfSnapshot(s: ProjectVersionSnapshot['snapshot']): string {
  return JSON.stringify({
    name: s.name,
    templateType: s.templateType,
    metadata: s.metadata,
    blocks: s.blocks.map((b) => [b.id, b.type, b.content, b.meta]),
    references: s.references,
  });
}

export function recordVersionSnapshot(
  project: DocumentProject,
  author: CommentAuthor,
  options: { label?: string; nowIso?: string; force?: boolean } = {},
): ProjectVersionSnapshot[] {
  const existing = project.versions ?? [];
  const candidateSnap: ProjectVersionSnapshot['snapshot'] = {
    name: project.name,
    templateType: project.templateType,
    templateConfig: structuredClone(project.templateConfig),
    sidebarConfig: structuredClone(project.sidebarConfig),
    metadata: structuredClone(project.metadata),
    blocks: structuredClone(project.blocks),
    references: structuredClone(project.references),
  };

  if (!options.force && existing.length > 0) {
    const latest = existing[0];
    if (signatureOfSnapshot(latest.snapshot) === signatureOfSnapshot(candidateSnap)) {
      return existing;
    }
  }

  const entry: ProjectVersionSnapshot = {
    id: `ver_${crypto.randomUUID()}`,
    savedAt: options.nowIso ?? new Date().toISOString(),
    author,
    ...(options.label ? { label: options.label } : {}),
    snapshot: candidateSnap,
  };

  return [entry, ...existing].slice(0, MAX_STORED_VERSIONS);
}

/**
 * Restaura uma versão antiga sem apagar nenhuma versão existente (`RDJ-03.14 Cenário 3`):
 * 1. Garante que o estado atual esteja salvo no histórico.
 * 2. Aplica o conteúdo da versão escolhida e grava uma nova entrada de restauração no topo.
 */
export function restoreVersionNonDestructively(
  currentProject: DocumentProject,
  targetVersionId: string,
  author: CommentAuthor,
  nowIso = new Date().toISOString(),
): DocumentProject {
  if (currentProject.canEdit === false) {
    throw new Error('Somente pessoas com permissão de edição podem restaurar versões.');
  }

  const existing = currentProject.versions ?? [];
  const target = existing.find((v) => v.id === targetVersionId);
  if (!target) {
    throw new Error('Versão selecionada não encontrada.');
  }

  // 1. Preserva a versão atual no histórico antes de restaurar
  const withCurrentPreserved = recordVersionSnapshot(currentProject, author, {
    label: 'Antes da restauração',
    nowIso,
  });

  // 2. Aplica o snapshot alvo e registra a nova versão restaurada
  const restoredBase: DocumentProject = {
    ...currentProject,
    name: target.snapshot.name,
    templateType: target.snapshot.templateType,
    templateConfig: structuredClone(target.snapshot.templateConfig),
    sidebarConfig: structuredClone(target.snapshot.sidebarConfig),
    metadata: structuredClone(target.snapshot.metadata),
    blocks: structuredClone(target.snapshot.blocks),
    references: structuredClone(target.snapshot.references),
    versions: withCurrentPreserved,
    updatedAt: nowIso,
  };

  const finalVersions = recordVersionSnapshot(restoredBase, author, {
    label: `Restaurada de ${new Date(target.savedAt).toLocaleString('pt-BR')}`,
    nowIso: new Date(new Date(nowIso).getTime() + 1).toISOString(),
    force: true,
  });

  return {
    ...restoredBase,
    versions: finalVersions,
  };
}
