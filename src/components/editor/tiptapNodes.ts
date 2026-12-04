import { Mark, Node } from '@tiptap/core';
import { ReactNodeViewRenderer } from '@tiptap/react';
import { CitationNodeView } from './CitationNodeView';
import { InlineMathNodeView } from './InlineMathNodeView';

export const CitationNode = Node.create({
  name: 'citationNode',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      citeId: { default: '' },
      citePage: { default: '' },
      citeMode: { default: 'parenthetical' },
      fallbackLabel: { default: '' },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'cite[data-cite-id]',
        getAttrs: (el) => ({
          citeId: el.getAttribute('data-cite-id') || '',
          citePage: el.getAttribute('data-cite-page') || '',
          citeMode:
            el.getAttribute('data-cite-mode') === 'narrative' ? 'narrative' : 'parenthetical',
          fallbackLabel: el.textContent || '',
        }),
      },
      {
        tag: 'span[data-cite-id]',
        getAttrs: (el) => ({
          citeId: el.getAttribute('data-cite-id') || '',
          citePage: el.getAttribute('data-cite-page') || '',
          citeMode:
            el.getAttribute('data-cite-mode') === 'narrative' ? 'narrative' : 'parenthetical',
          fallbackLabel: el.textContent || '',
        }),
      },
    ];
  },

  renderHTML({ node }) {
    const attrs: Record<string, string> = {
      'data-cite-id': String(node.attrs.citeId || ''),
      'data-cite-mode': node.attrs.citeMode === 'narrative' ? 'narrative' : 'parenthetical',
    };
    const page = String(node.attrs.citePage || '').trim();
    if (page) {
      attrs['data-cite-page'] = page;
    }
    const fallback = String(node.attrs.fallbackLabel || '').trim();
    return ['cite', attrs, fallback || 'Ref'];
  },

  addNodeView() {
    return ReactNodeViewRenderer(CitationNodeView);
  },
});

export const InlineMathNode = Node.create({
  name: 'inlineMathNode',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      math: { default: 'x^2' },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'span[data-inline-math]',
        getAttrs: (el) => ({
          math: el.getAttribute('data-math') || el.textContent || 'x^2',
        }),
      },
    ];
  },

  renderHTML({ node }) {
    const expr = String(node.attrs.math || 'x^2').trim();
    return [
      'span',
      {
        'data-inline-math': 'true',
        'data-math': expr,
      },
      expr,
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(InlineMathNodeView);
  },
});

/**
 * Marca open-source de comentário ancorado (suporta comentários sobrepostos via lista de IDs).
 * Nunca aparece no PDF ou `.docx` (removida por `stripPendingEditorialMarkup`).
 */
export const CommentHighlightMark = Mark.create({
  name: 'commentHighlight',
  inclusive: false,

  addAttributes() {
    return {
      commentIds: { default: '' },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'span[data-comment-ids]',
        getAttrs: (el) => ({
          commentIds: el.getAttribute('data-comment-ids') || '',
        }),
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    const ids = String(HTMLAttributes.commentIds || '').trim();
    return [
      'span',
      {
        'data-comment-ids': ids,
        class:
          'bg-amber-200/70 dark:bg-amber-500/30 border-b-2 border-amber-500/80 rounded-xs px-0.5 cursor-pointer hover:bg-amber-300/80 transition-colors',
      },
      0,
    ];
  },
});

/** Marca open-source de inserção sugerida no Modo Sugestão (`<ins data-suggestion-id>`). */
export const SuggestionInsertMark = Mark.create({
  name: 'suggestionInsert',
  inclusive: false,

  addAttributes() {
    return {
      suggestionId: { default: '' },
      suggestionAuthor: { default: '' },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'ins[data-suggestion-id]',
        getAttrs: (el) => ({
          suggestionId: el.getAttribute('data-suggestion-id') || '',
          suggestionAuthor: el.getAttribute('data-suggestion-author') || '',
        }),
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    const id = String(HTMLAttributes.suggestionId || '');
    const author = String(HTMLAttributes.suggestionAuthor || '');
    return [
      'ins',
      {
        'data-suggestion-id': id,
        'data-suggestion-author': author,
        title: author ? `Sugestão de inserção por ${author}` : 'Sugestão de inserção',
        class:
          'bg-emerald-100 dark:bg-emerald-900/50 text-emerald-900 dark:text-emerald-200 underline decoration-emerald-500 decoration-2 px-0.5 rounded-xs',
      },
      0,
    ];
  },
});

/** Marca open-source de exclusão sugerida no Modo Sugestão (`<del data-suggestion-id>`). */
export const SuggestionDeleteMark = Mark.create({
  name: 'suggestionDelete',
  inclusive: false,

  addAttributes() {
    return {
      suggestionId: { default: '' },
      suggestionAuthor: { default: '' },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'del[data-suggestion-id]',
        getAttrs: (el) => ({
          suggestionId: el.getAttribute('data-suggestion-id') || '',
          suggestionAuthor: el.getAttribute('data-suggestion-author') || '',
        }),
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    const id = String(HTMLAttributes.suggestionId || '');
    const author = String(HTMLAttributes.suggestionAuthor || '');
    return [
      'del',
      {
        'data-suggestion-id': id,
        'data-suggestion-author': author,
        title: author ? `Sugestão de exclusão por ${author}` : 'Sugestão de exclusão',
        class:
          'bg-rose-100 dark:bg-rose-950/60 text-rose-800 dark:text-rose-300 line-through decoration-rose-500 px-0.5 rounded-xs',
      },
      0,
    ];
  },
});
