import { Mark, Node } from '@tiptap/core';
import { ReactNodeViewRenderer } from '@tiptap/react';
import { CitationNodeView } from './CitationNodeView';
import { InlineMathNodeView } from './InlineMathNodeView';

export const TextColorMark = Mark.create({
  name: 'textColorMark',

  addAttributes() {
    return {
      color: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-color') || null,
        renderHTML: (attrs) => {
          const hex = typeof attrs.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(attrs.color)
            ? attrs.color.toLowerCase()
            : null;
          if (!hex) return {};
          return {
            'data-color': hex,
            style: `color: ${hex}`,
          };
        },
      },
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-color]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['span', HTMLAttributes, 0];
  },
});

export const HighlightMark = Mark.create({
  name: 'highlightMark',

  addAttributes() {
    return {
      bg: {
        default: '#fef08a',
        parseHTML: (el) => el.getAttribute('data-bg') || '#fef08a',
        renderHTML: (attrs) => {
          const hex = typeof attrs.bg === 'string' && /^#[0-9a-fA-F]{6}$/.test(attrs.bg)
            ? attrs.bg.toLowerCase()
            : '#fef08a';
          return {
            'data-bg': hex,
            style: `background-color: ${hex}; color: #0f172a; border-radius: 2px; padding: 0 2px;`,
          };
        },
      },
    };
  },

  parseHTML() {
    return [{ tag: 'mark[data-bg]' }, { tag: 'mark' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['mark', HTMLAttributes, 0];
  },
});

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
