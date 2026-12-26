import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useEditor, EditorContent, Extension } from '@tiptap/react';
import { DOMSerializer } from '@tiptap/pm/model';
import StarterKit from '@tiptap/starter-kit';
import Collaboration, { isChangeOrigin } from '@tiptap/extension-collaboration';
import Underline from '@tiptap/extension-underline';
import Superscript from '@tiptap/extension-superscript';
import Subscript from '@tiptap/extension-subscript';
import Placeholder from '@tiptap/extension-placeholder';
import type * as Y from 'yjs';
import { getBlockXmlFragment } from '@/core/collaboration/yjsDocument';
import {
  Bold,
  Italic,
  Underline as UnderlineIcon,
  Strikethrough,
  Code,
  Link2,
  Sigma,
  Superscript as SupIcon,
  Subscript as SubIcon,
  Bookmark,
  Plus,
  Search,
  Sparkles,
  Loader2,
  X,
  Highlighter,
  Palette,
} from 'lucide-react';
import { hasRichHtmlMarkup, sanitizeLinkUrl, stripHtmlTags } from '@/core/transpiler/escape';
import { AcademicReference, CitationFormat } from '@/types/document';
import {
  getReferenceIndexMap,
  resolveCitationDisplay,
  resolveCitationFormat,
  type CitationCallMode,
} from '@/core/transpiler/abntLinter';
import {
  isAiReadyToUse,
  loadAiSettings,
  saveAiSettings,
} from '@/core/ai/aiSettingsStore';
import {
  MAX_AI_SELECTION_CHARS,
  rewriteSelectedText,
  type AiRewriteAction,
  type AiRewriteResult,
} from '@/core/ai/aiClient';
import { AiOnboardingModal } from './ai/AiOnboardingModal';
import { AiRewriteModal } from './ai/AiRewriteModal';
import { toast } from './ui/toastStore';
import { CitationRenderContext } from './editor/citationRenderContext';
import {
  CitationNode,
  HighlightMark,
  InlineMathNode,
  TextColorMark,
} from './editor/tiptapNodes';
import {
  registerBlockDictationTarget,
  setActiveDictationBlockId,
} from '@/core/dictation/activeBlockEditorRegistry';

function buildTiptapNodesFromText(text: string): Array<Record<string, unknown>> {
  const parts = text.split('\n');
  const nodes: Array<Record<string, unknown>> = [];
  parts.forEach((part, idx) => {
    if (part.length > 0) {
      nodes.push({ type: 'text', text: part });
    }
    if (idx < parts.length - 1) {
      nodes.push({ type: 'hardBreak' });
    }
  });
  return nodes;
}

const SAFE_STATIC_PREVIEW_TAGS = new Set([
  'P',
  'STRONG',
  'B',
  'EM',
  'I',
  'U',
  'S',
  'DEL',
  'CODE',
  'SUP',
  'SUB',
  'BR',
  'A',
  'SPAN',
  'CITE',
  'MARK',
]);

const SAFE_STATIC_PREVIEW_ATTRS: Record<string, Set<string>> = {
  A: new Set(['href', 'title', 'target', 'rel']),
  CITE: new Set(['data-cite-id', 'data-cite-mode', 'data-cite-page', 'data-fallback-label']),
  SPAN: new Set(['data-inline-math', 'data-math', 'data-latex', 'class']),
  MARK: new Set(['data-color']),
};

function isSafeStaticHref(href: string): boolean {
  let normalized = '';
  for (let i = 0; i < href.length; i++) {
    const code = href.charCodeAt(i);
    if (code > 32) normalized += href[i];
  }
  normalized = normalized.toLowerCase();
  if (!normalized) return false;
  if (normalized.startsWith('#') || normalized.startsWith('/')) return true;
  return (
    normalized.startsWith('https://') ||
    normalized.startsWith('http://') ||
    normalized.startsWith('mailto:')
  );
}

function sanitizeStaticPreviewNode(node: Node, outDoc: Document): Node | null {
  if (node.nodeType === Node.TEXT_NODE) {
    return outDoc.createTextNode(node.textContent ?? '');
  }
  if (node.nodeType !== Node.ELEMENT_NODE) {
    return null;
  }

  const el = node as Element;
  const tag = el.tagName.toUpperCase();
  if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'IFRAME' || tag === 'OBJECT' || tag === 'EMBED' || tag === 'SVG' || tag === 'MATH') {
    return null;
  }

  if (!SAFE_STATIC_PREVIEW_TAGS.has(tag)) {
    const frag = outDoc.createDocumentFragment();
    for (const child of Array.from(el.childNodes)) {
      const cleanChild = sanitizeStaticPreviewNode(child, outDoc);
      if (cleanChild) frag.appendChild(cleanChild);
    }
    return frag;
  }

  const cleanEl = outDoc.createElement(tag.toLowerCase());
  const allowedAttrs = SAFE_STATIC_PREVIEW_ATTRS[tag];
  if (allowedAttrs) {
    for (const attr of Array.from(el.attributes)) {
      const attrName = attr.name.toLowerCase();
      if (!allowedAttrs.has(attrName)) continue;
      if (attrName === 'href') {
        if (isSafeStaticHref(attr.value)) {
          cleanEl.setAttribute('href', attr.value.trim());
        } else {
          cleanEl.setAttribute('href', '#');
        }
        continue;
      }
      if (attrName === 'target') {
        cleanEl.setAttribute('target', '_blank');
        cleanEl.setAttribute('rel', 'noopener noreferrer');
        continue;
      }
      cleanEl.setAttribute(attrName, attr.value);
    }
  }

  for (const child of Array.from(el.childNodes)) {
    const cleanChild = sanitizeStaticPreviewNode(child, outDoc);
    if (cleanChild) cleanEl.appendChild(cleanChild);
  }
  return cleanEl;
}

/**
 * Higieniza defensivamente o HTML estático via DOMParser com whitelist estrita de tags,
 * atributos e protocolos antes de renderizar blocos inativos sem TipTap (proteção XSS).
 */
function sanitizeStaticPreviewHtml(html: string): string {
  if (!html) return '';
  if (typeof DOMParser === 'undefined' || typeof document === 'undefined') {
    return html
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  try {
    const parsed = new DOMParser().parseFromString(html, 'text/html');
    const container = document.createElement('div');
    for (const child of Array.from(parsed.body.childNodes)) {
      const clean = sanitizeStaticPreviewNode(child, document);
      if (clean) container.appendChild(clean);
    }
    return container.innerHTML;
  } catch {
    return '';
  }
}

/**
 * Controla o único slot de montagem imediata (pós-paint) do TipTap no documento aberto.
 * Garante que o primeiro bloco de texto tenha `.tiptap.ProseMirror` disponível logo após
 * o primeiro quadro, enquanto os demais blocos (dezenas/centenas em TCCs) permanecem como
 * HTML estático leve até o clique/foco (Lazy TipTap).
 */
const eagerMountedTokens = new Set<symbol>();

interface RichTextInputProps {
  blockId?: string;
  value: string;
  onChange: (html: string) => void;
  ydoc?: Y.Doc | null;
  readOnly?: boolean;
  references?: AcademicReference[];
  refIndexMap?: Map<string, number>;
  citationStyle?: 'uppercase' | 'titlecase';
  citationFormat?: CitationFormat;
  placeholder?: string;
  className?: string;
  autoFocus?: boolean;
  openCitationTrigger?: number;
  interimDictationText?: string;
  onTriggerDictation?: () => void;
  onOpenNewReferenceModal?: () => void;
  onEnter?: () => void;
  onBackspaceEmpty?: () => void;
  onSlashCommand?: () => void;
  onSplitBlock?: (beforeHtml: string, afterHtml: string) => void;
  onMergeWithPrevious?: (remainingHtml: string) => void;
  onNavigateBlock?: (direction: 'up' | 'down') => void;
}

type PendingOpenAction = 'math' | 'citation' | null;

interface RichTextEditorInstanceProps extends RichTextInputProps {
  initialOpenAction?: PendingOpenAction;
  initialClickCoords?: { x: number; y: number } | null;
}

const RichTextEditorInstance: React.FC<RichTextEditorInstanceProps> = ({
  blockId,
  value,
  onChange,
  ydoc = null,
  readOnly = false,
  references = [],
  refIndexMap: externalRefIndexMap,
  citationStyle = 'titlecase',
  citationFormat,
  placeholder = 'Escreva aqui. Use "/" para blocos ABNT, "@" para citar ou selecione o texto para formatar.',
  className = '',
  autoFocus = false,
  openCitationTrigger = 0,
  interimDictationText = '',
  onTriggerDictation,
  onOpenNewReferenceModal,
  onEnter,
  onBackspaceEmpty,
  onSlashCommand,
  onSplitBlock,
  onMergeWithPrevious,
  onNavigateBlock,
  initialOpenAction = null,
  initialClickCoords = null,
}) => {
  const effectiveFormat = resolveCitationFormat({ citationFormat, citationStyle });
  const internalRefIndexMap = useMemo(() => getReferenceIndexMap(references), [references]);
  const refIndexMap = externalRefIndexMap ?? internalRefIndexMap;

  const [hasSelection, setHasSelection] = useState(false);
  const [showCitationPicker, setShowCitationPicker] = useState(
    () => initialOpenAction === 'citation' || openCitationTrigger > 0,
  );
  const [citationSearch, setCitationSearch] = useState('');
  const [citeModeDraft, setCiteModeDraft] = useState<CitationCallMode>('parenthetical');
  const [citePageDraft, setCitePageDraft] = useState('');
  const [showLinkInput, setShowLinkInput] = useState(false);
  const [linkUrlDraft, setLinkUrlDraft] = useState('');
  const [linkError, setLinkError] = useState<string | null>(null);
  const [showMathInput, setShowMathInput] = useState(() => initialOpenAction === 'math');
  const [mathDraft, setMathDraft] = useState('');
  const [showAiMenu, setShowAiMenu] = useState(false);
  const [showColorMenu, setShowColorMenu] = useState(false);
  const [isAiRunning, setIsAiRunning] = useState(false);
  const [isAiOnboardingOpen, setIsAiOnboardingOpen] = useState(false);
  const [aiResult, setAiResult] = useState<{
    from: number;
    to: number;
    title: string;
    result: AiRewriteResult;
    showIntegrityNotice: boolean;
  } | null>(null);
  const [lastSeenTrigger, setLastSeenTrigger] = useState(openCitationTrigger);
  const popoverOpenRef = useRef(false);

  // Permite abrir o seletor de referência quando o usuário escolhe "Chamar Referência" no menu `/`
  if (openCitationTrigger !== lastSeenTrigger) {
    setLastSeenTrigger(openCitationTrigger);
    if (openCitationTrigger > 0) {
      setShowCitationPicker(true);
    }
  }

  useEffect(() => {
    popoverOpenRef.current =
      showCitationPicker || showLinkInput || showMathInput || showAiMenu || showColorMenu;
  }, [showCitationPicker, showLinkInput, showMathInput, showAiMenu, showColorMenu]);

  const onChangeRef = useRef(onChange);
  const onEnterRef = useRef(onEnter);
  const onBackspaceEmptyRef = useRef(onBackspaceEmpty);
  const onSlashCommandRef = useRef(onSlashCommand);
  const onTriggerDictationRef = useRef(onTriggerDictation);
  const onSplitBlockRef = useRef(onSplitBlock);
  const onMergeWithPreviousRef = useRef(onMergeWithPrevious);
  const onNavigateBlockRef = useRef(onNavigateBlock);
  const readOnlyRef = useRef(readOnly);

  useEffect(() => {
    onChangeRef.current = onChange;
    onEnterRef.current = onEnter;
    onBackspaceEmptyRef.current = onBackspaceEmpty;
    onSlashCommandRef.current = onSlashCommand;
    onTriggerDictationRef.current = onTriggerDictation;
    onSplitBlockRef.current = onSplitBlock;
    onMergeWithPreviousRef.current = onMergeWithPrevious;
    onNavigateBlockRef.current = onNavigateBlock;
    readOnlyRef.current = readOnly;
  }, [
    onChange,
    onEnter,
    onBackspaceEmpty,
    onSlashCommand,
    onTriggerDictation,
    onSplitBlock,
    onMergeWithPrevious,
    onNavigateBlock,
    readOnly,
  ]);

  // Extensão memorizada para interceptar Enter (com split no cursor), Backspace (merge/remover),
  // setas ↑/↓ entre blocos e '/' no início
  const KeyboardShortcuts = useMemo(
    () =>
      Extension.create({
        name: 'redijaShortcuts',
        addKeyboardShortcuts() {
          return {
            Enter: ({ editor: ed }) => {
              if (popoverOpenRef.current) return false;
              const { from, to } = ed.state.selection;
              const lookbehind = ed.state.doc.textBetween(Math.max(0, from - 10), from, '\n');
              if (/\/ditar$/i.test(lookbehind) && onTriggerDictationRef.current) {
                ed.chain()
                  .focus()
                  .deleteRange({ from: from - 6, to: from })
                  .run();
                onTriggerDictationRef.current();
                return true;
              }
              const docEnd = ed.state.doc.content.size - 1;
              if (onSplitBlockRef.current && from > 1 && to < docEnd) {
                const tailSlice = ed.state.doc.slice(to);
                const container = document.createElement('div');
                const domFragment = DOMSerializer.fromSchema(ed.schema).serializeFragment(
                  tailSlice.content,
                );
                container.appendChild(domFragment);
                const afterHtml = container.innerHTML === '<p></p>' ? '' : container.innerHTML;
                ed.chain().deleteRange({ from, to: docEnd }).run();
                const beforeRaw = ed.getHTML();
                const beforeHtml = beforeRaw === '<p></p>' ? '' : beforeRaw;
                onSplitBlockRef.current(beforeHtml, afterHtml);
                return true;
              }
              if (onEnterRef.current) {
                onEnterRef.current();
                return true;
              }
              return false;
            },
            Backspace: ({ editor: ed }) => {
              if (ed.state.doc.content.size <= 2 && onBackspaceEmptyRef.current) {
                onBackspaceEmptyRef.current();
                return true;
              }
              const plain = stripHtmlTags(ed.getHTML());
              if (
                !plain &&
                ed.state.doc.childCount <= 1 &&
                ed.state.doc.firstChild?.childCount === 0 &&
                onBackspaceEmptyRef.current
              ) {
                onBackspaceEmptyRef.current();
                return true;
              }
              const { from, to } = ed.state.selection;
              if (from === 1 && to === 1 && onMergeWithPreviousRef.current) {
                const html = ed.getHTML();
                onMergeWithPreviousRef.current(html === '<p></p>' ? '' : html);
                return true;
              }
              return false;
            },
            ArrowUp: ({ editor: ed }) => {
              if (popoverOpenRef.current || !onNavigateBlockRef.current) return false;
              if (ed.view.endOfTextblock('up')) {
                onNavigateBlockRef.current('up');
                return true;
              }
              return false;
            },
            ArrowDown: ({ editor: ed }) => {
              if (popoverOpenRef.current || !onNavigateBlockRef.current) return false;
              if (ed.view.endOfTextblock('down')) {
                onNavigateBlockRef.current('down');
                return true;
              }
              return false;
            },
            Escape: () => {
              if (popoverOpenRef.current) {
                setShowCitationPicker(false);
                setShowLinkInput(false);
                setShowMathInput(false);
                return true;
              }
              return false;
            },
          };
        },
      }),
    [],
  );

  const collabFragment = useMemo(
    () => (ydoc && blockId ? getBlockXmlFragment(ydoc, blockId) : null),
    [ydoc, blockId],
  );
  const initialValueRef = useRef(value);
  useEffect(() => {
    initialValueRef.current = value;
  }, [value]);

  const editor = useEditor(
    {
      editable: !readOnly,
      extensions: [
        StarterKit.configure({
          heading: false,
          bulletList: false,
          orderedList: false,
          blockquote: false,
          codeBlock: false,
          horizontalRule: false,
          underline: false,
          ...(collabFragment ? { undoRedo: false } : {}),
          link: {
            openOnClick: false,
            autolink: true,
            linkOnPaste: true,
            protocols: ['https', 'http', 'mailto'],
          },
        }),
        ...(collabFragment ? [Collaboration.configure({ fragment: collabFragment })] : []),
        Underline,
        Superscript,
        Subscript,
        TextColorMark,
        HighlightMark,
        CitationNode,
        InlineMathNode,
        Placeholder.configure({
          placeholder,
        }),
        KeyboardShortcuts,
      ],
      ...(collabFragment ? {} : { content: value }),
      autofocus: autoFocus && !initialClickCoords ? 'end' : false,
      editorProps: {
        attributes: {
          class: `focus:outline-none min-h-[1.5rem] ${className}`,
        },
        handleTextInput: (view, _from, _to, text) => {
          if (readOnlyRef.current) return true;
          if (text === '/' && view.state.doc.textContent.trim() === '' && onSlashCommandRef.current) {
            onSlashCommandRef.current();
            return true;
          }
          if (text === '@') {
            setShowCitationPicker(true);
            return true;
          }
          return false;
        },
      },
      onUpdate: ({ editor: ed, transaction }) => {
        if (readOnlyRef.current) return;
        if (collabFragment && isChangeOrigin(transaction)) {
          const ySyncMeta = transaction.getMeta('y-sync$') as
            | { isUndoRedoOperation?: boolean }
            | undefined;
          if (!ySyncMeta?.isUndoRedoOperation) {
            return;
          }
        }
        const html = ed.getHTML();
        const normalized = html === '<p></p>' ? '' : html;
        const normalizedValue = initialValueRef.current === '<p></p>' ? '' : initialValueRef.current;
        if (normalized === normalizedValue) return;

        // Se a única diferença for o wrapping inicial de <p> (ex: plain text "Olá" vs "<p>Olá</p>"),
        // não dispara onChange no primeiro clique/foco
        const plainHtml = stripHtmlTags(normalized).trim();
        const plainValue = stripHtmlTags(normalizedValue).trim();
        const hasMarkup = hasRichHtmlMarkup(normalized);

        if (plainHtml === plainValue && !hasMarkup && !normalizedValue.startsWith('<')) {
          return;
        }

        onChangeRef.current(normalized);
      },
      onSelectionUpdate: ({ editor: ed }) => {
        if (readOnlyRef.current) {
          setHasSelection(false);
          return;
        }
        const { from, to } = ed.state.selection;
        setHasSelection(to > from);
      },
      onFocus: () => {
        if (blockId) {
          setActiveDictationBlockId(blockId);
        }
      },
      onBlur: () => {
        setTimeout(() => setHasSelection(false), 180);
      },
    },
    [collabFragment],
  );

  // Posiciona o cursor no ponto exato clicado quando ativado a partir do preview estático
  const appliedClickCoordsRef = useRef(false);
  useEffect(() => {
    if (!editor || editor.isDestroyed || !initialClickCoords || appliedClickCoordsRef.current) {
      return;
    }
    appliedClickCoordsRef.current = true;
    const frame = requestAnimationFrame(() => {
      if (editor.isDestroyed) return;
      try {
        const resolved = editor.view.posAtCoords({
          left: initialClickCoords.x,
          top: initialClickCoords.y,
        });
        if (resolved && typeof resolved.pos === 'number') {
          editor.commands.focus(resolved.pos);
          return;
        }
      } catch {
        // Fallback para foco no fim se a view ainda não estiver medida
      }
      editor.commands.focus('end');
    });
    return () => cancelAnimationFrame(frame);
  }, [editor, initialClickCoords]);

  // Atualiza permissão de edição dinamicamente quando `readOnly` muda
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    if (editor.isEditable === readOnly) {
      editor.setEditable(!readOnly);
    }
  }, [editor, readOnly]);

  // Popula o Y.XmlFragment uma única vez quando o bloco ainda não recebeu conteúdo no Y.Doc
  // (o ySyncPlugin inicializa fragmentos vazios com um `<p></p>`, então verificamos `editor.isEmpty`)
  const seededFragmentRef = useRef<unknown>(null);
  useEffect(() => {
    if (!editor || editor.isDestroyed || !collabFragment) return;
    if (seededFragmentRef.current === collabFragment) return;
    seededFragmentRef.current = collabFragment;
    const seed = initialValueRef.current;
    if (editor.isEmpty && seed && seed !== '<p></p>') {
      editor.commands.setContent(seed, { emitUpdate: false });
    }
  }, [editor, collabFragment]);

  // Registra o editor atual como alvo de ditado na posição exata do cursor
  useEffect(() => {
    if (!editor || !blockId) return;
    return registerBlockDictationTarget({
      blockId,
      focus: () => {
        editor.commands.focus();
      },
      getCharBeforeCursor: () => {
        const { from } = editor.state.selection;
        return editor.state.doc.textBetween(Math.max(0, from - 2), from, '\n');
      },
      insertDictatedText: (formattedText: string) => {
        const nodes = buildTiptapNodesFromText(formattedText);
        if (nodes.length === 0) return null;
        const fromPos = editor.state.selection.from;
        editor.chain().focus().insertContent(nodes).run();
        const toPos = editor.state.selection.to;
        return {
          blockId,
          insertedPlainText: formattedText,
          fromPos,
          toPos,
        };
      },
      replaceTextRange: (fromPos: number, toPos: number, replacementText: string) => {
        const docSize = editor.state.doc.content.size;
        const safeFrom = Math.max(1, Math.min(fromPos, docSize));
        const safeTo = Math.max(safeFrom, Math.min(toPos, docSize));
        const nodes = buildTiptapNodesFromText(replacementText);
        editor.chain().focus().insertContentAt({ from: safeFrom, to: safeTo }, nodes).run();
        return true;
      },
    });
  }, [editor, blockId]);

  // Sincroniza quando o projeto/histórico muda externamente (ex.: Desfazer/Refazer no Header
  // ou troca de projeto), desde que este bloco não esteja focado em edição ativa.
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const current = editor.getHTML();
    const normalizedCurrent = current === '<p></p>' ? '' : current;
    if (value !== normalizedCurrent && !editor.isFocused) {
      editor.commands.setContent(value || '');
    }
  }, [value, editor, collabFragment]);

  const contextValue = useMemo(
    () => ({
      references,
      refIndexMap,
      citationFormat: effectiveFormat,
    }),
    [references, refIndexMap, effectiveFormat],
  );

  if (!editor) return null;

  const insertReferenceCitation = (ref: AcademicReference) => {
    const refNumber = refIndexMap.get(ref.id) ?? 1;
    const cleanPage = citePageDraft.trim();
    const display = resolveCitationDisplay(ref, {
      format: effectiveFormat,
      mode: citeModeDraft,
      page: cleanPage,
      refNumber,
    });

    editor
      .chain()
      .focus()
      .insertContent([
        {
          type: 'citationNode',
          attrs: {
            citeId: ref.id,
            citePage: cleanPage,
            citeMode: citeModeDraft,
            fallbackLabel: display.label,
          },
        },
        { type: 'text', text: ' ' },
      ])
      .run();

    setShowCitationPicker(false);
    setCitationSearch('');
    setCitePageDraft('');
  };

  const openLinkPopover = () => {
    const existingHref = String(editor.getAttributes('link').href || '');
    setLinkUrlDraft(existingHref || 'https://');
    setLinkError(null);
    setShowLinkInput(true);
    setShowMathInput(false);
  };

  const applyLink = () => {
    const trimmed = linkUrlDraft.trim();
    if (!trimmed) {
      editor.chain().focus().unsetLink().run();
      setShowLinkInput(false);
      setLinkError(null);
      return;
    }
    const safeUrl = sanitizeLinkUrl(trimmed);
    if (!safeUrl) {
      setLinkError('Use uma URL válida com https://, http:// ou mailto:');
      return;
    }
    editor.chain().focus().extendMarkRange('link').setLink({ href: safeUrl }).run();
    setShowLinkInput(false);
    setLinkError(null);
  };

  const openMathPopover = () => {
    const { from, to } = editor.state.selection;
    const selectedText = to > from ? editor.state.doc.textBetween(from, to, ' ').trim() : '';
    setMathDraft(selectedText.replace(/^\$+|\$+$/g, '') || '');
    setShowMathInput(true);
    setShowLinkInput(false);
  };

  const applyMathNode = () => {
    const cleaned = mathDraft
      .trim()
      .replace(/^\$+|\$+$/g, '')
      .trim();
    if (!cleaned) {
      setShowMathInput(false);
      return;
    }
    editor
      .chain()
      .focus()
      .insertContent([
        { type: 'inlineMathNode', attrs: { math: cleaned } },
        { type: 'text', text: ' ' },
      ])
      .run();
    setShowMathInput(false);
    setMathDraft('');
  };

  const runAiRewrite = async (action: AiRewriteAction, label: string) => {
    const { from, to } = editor.state.selection;
    if (to <= from) {
      toast.info('Selecione um trecho de texto para revisar com IA.');
      setShowAiMenu(false);
      return;
    }
    const selectedPlain = editor.state.doc.textBetween(from, to, ' ').trim();
    if (selectedPlain.length > MAX_AI_SELECTION_CHARS) {
      toast.error(
        `O trecho selecionado ultrapassa ${MAX_AI_SELECTION_CHARS} caracteres. Selecione um trecho menor.`,
      );
      setShowAiMenu(false);
      return;
    }

    const settings = await loadAiSettings();
    if (!isAiReadyToUse(settings)) {
      setShowAiMenu(false);
      setIsAiOnboardingOpen(true);
      return;
    }

    setShowAiMenu(false);
    setIsAiRunning(true);
    try {
      const result = await rewriteSelectedText({
        selectedHtml: editor.getHTML(),
        selectedPlain,
        action,
        settings,
      });
      setAiResult({
        from,
        to,
        title: `Assistente de IA — ${label}`,
        result,
        showIntegrityNotice: !settings.academicIntegrityAcknowledged,
      });
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : 'Não foi possível obter a sugestão de IA. Seu texto original foi mantido.',
      );
    } finally {
      setIsAiRunning(false);
    }
  };
  const filteredReferences = references.filter((ref) => {
    if (!citationSearch.trim()) return true;
    const q = citationSearch.toLowerCase();
    return (
      ref.authors.toLowerCase().includes(q) ||
      ref.title.toLowerCase().includes(q) ||
      ref.year.toLowerCase().includes(q) ||
      (ref.subtitle && ref.subtitle.toLowerCase().includes(q)) ||
      (ref.journal && ref.journal.toLowerCase().includes(q))
    );
  });

  return (
    <CitationRenderContext.Provider value={contextValue}>
      <div className="relative w-full">
        {/* Barra Flutuante de Formatação Inline (aparece ao selecionar texto) */}
        {hasSelection && (
          <div
            onMouseDown={(e) => e.preventDefault()}
            className="absolute -top-9 left-0 z-30 flex items-center gap-0.5 bg-slate-900 text-white rounded-lg shadow-lg px-1.5 py-1 text-xs animate-in fade-in duration-100"
          >
            <button
              aria-label="Negrito (Ctrl+B)"
              type="button"
              onClick={() => editor.chain().focus().toggleBold().run()}
              className={`p-1 rounded hover:bg-slate-700 ${
                editor.isActive('bold') ? 'bg-brand-700 text-white' : 'text-slate-200'
              }`}
              title="Negrito (Ctrl+B)"
            >
              <Bold className="w-3.5 h-3.5" />
            </button>
            <button
              aria-label="Itálico (Ctrl+I)"
              type="button"
              onClick={() => editor.chain().focus().toggleItalic().run()}
              className={`p-1 rounded hover:bg-slate-700 ${
                editor.isActive('italic') ? 'bg-brand-700 text-white' : 'text-slate-200'
              }`}
              title="Itálico (Ctrl+I)"
            >
              <Italic className="w-3.5 h-3.5" />
            </button>
            <button
              aria-label="Sublinhado (Ctrl+U)"
              type="button"
              onClick={() => editor.chain().focus().toggleUnderline().run()}
              className={`p-1 rounded hover:bg-slate-700 ${
                editor.isActive('underline') ? 'bg-brand-700 text-white' : 'text-slate-200'
              }`}
              title="Sublinhado (Ctrl+U)"
            >
              <UnderlineIcon className="w-3.5 h-3.5" />
            </button>
            <button
              aria-label="Tachado"
              type="button"
              onClick={() => editor.chain().focus().toggleStrike().run()}
              className={`p-1 rounded hover:bg-slate-700 ${
                editor.isActive('strike') ? 'bg-brand-700 text-white' : 'text-slate-200'
              }`}
              title="Tachado"
            >
              <Strikethrough className="w-3.5 h-3.5" />
            </button>
            <button
              aria-label="Código Inline"
              type="button"
              onClick={() => editor.chain().focus().toggleCode().run()}
              className={`p-1 rounded hover:bg-slate-700 ${
                editor.isActive('code') ? 'bg-brand-700 text-white' : 'text-slate-200'
              }`}
              title="Código Inline"
            >
              <Code className="w-3.5 h-3.5" />
            </button>
            <button
              aria-label="Inserir ou editar Link (URL)"
              type="button"
              onClick={openLinkPopover}
              className={`p-1 rounded hover:bg-slate-700 ${
                editor.isActive('link') ? 'bg-brand-700 text-white' : 'text-slate-200'
              }`}
              title="Inserir ou editar Link (URL)"
            >
              <Link2 className="w-3.5 h-3.5" />
            </button>
            <button
              aria-label="Converter em fórmula matemática inline ($...$)"
              type="button"
              onClick={openMathPopover}
              className="p-1 rounded hover:bg-slate-700 text-indigo-300"
              title="Converter em fórmula matemática inline ($...$)"
            >
              <Sigma className="w-3.5 h-3.5" />
            </button>
            <div className="w-px h-3.5 bg-slate-700 mx-0.5" />
            <button
              aria-label="Sobrescrito"
              type="button"
              onClick={() => editor.chain().focus().toggleSuperscript().run()}
              className={`p-1 rounded hover:bg-slate-700 ${
                editor.isActive('superscript') ? 'bg-brand-700 text-white' : 'text-slate-200'
              }`}
              title="Sobrescrito"
            >
              <SupIcon className="w-3.5 h-3.5" />
            </button>
            <button
              aria-label="Subscrito"
              type="button"
              onClick={() => editor.chain().focus().toggleSubscript().run()}
              className={`p-1 rounded hover:bg-slate-700 ${
                editor.isActive('subscript') ? 'bg-brand-700 text-white' : 'text-slate-200'
              }`}
              title="Subscrito"
            >
              <SubIcon className="w-3.5 h-3.5" />
            </button>
            <div className="w-px h-3.5 bg-slate-700 mx-0.5" />
            <button
              aria-label="Marca-texto (Destaque)"
              type="button"
              onClick={() => {
                if (editor.isActive('highlightMark')) {
                  editor.chain().focus().unsetMark('highlightMark').run();
                } else {
                  editor.chain().focus().setMark('highlightMark', { bg: '#fef08a' }).run();
                }
              }}
              className={`p-1 rounded hover:bg-slate-700 ${
                editor.isActive('highlightMark') ? 'bg-amber-400 text-slate-900' : 'text-amber-300'
              }`}
              title="Marca-texto amarelo"
            >
              <Highlighter className="w-3.5 h-3.5" />
            </button>
            <div className="relative">
              <button
                aria-label="Cor do texto e marca-texto"
                type="button"
                onClick={() => setShowColorMenu((v) => !v)}
                className={`p-1 rounded hover:bg-slate-700 ${
                  editor.isActive('textColorMark') || showColorMenu
                    ? 'bg-brand-700 text-white'
                    : 'text-slate-200'
                }`}
                title="Cor do texto e destaque"
              >
                <Palette className="w-3.5 h-3.5" />
              </button>
              {showColorMenu && (
                <div className="absolute top-8 left-0 z-50 w-44 rounded-lg bg-white border border-slate-200 shadow-lg p-2 space-y-2 text-slate-700">
                  <div>
                    <div className="flex items-center justify-between text-[10px] font-semibold uppercase text-slate-500 mb-1">
                      <span>Cor do texto</span>
                      <button
                        type="button"
                        onClick={() => {
                          editor.chain().focus().unsetMark('textColorMark').run();
                          setShowColorMenu(false);
                        }}
                        className="text-slate-400 hover:text-slate-800 normal-case font-normal"
                      >
                        Limpar
                      </button>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {['#0f172a', '#b91c1c', '#1d4ed8', '#047857', '#7c3aed', '#b45309'].map(
                        (hex) => (
                          <button
                            key={hex}
                            type="button"
                            onClick={() => {
                              editor.chain().focus().setMark('textColorMark', { color: hex }).run();
                              setShowColorMenu(false);
                            }}
                            style={{ backgroundColor: hex }}
                            className="w-5 h-5 rounded-full border border-slate-300 hover:scale-110 transition-transform"
                            title={`Cor ${hex}`}
                            aria-label={`Aplicar cor ${hex}`}
                          />
                        ),
                      )}
                    </div>
                  </div>
                  <div className="pt-1 border-t border-slate-100">
                    <div className="flex items-center justify-between text-[10px] font-semibold uppercase text-slate-500 mb-1">
                      <span>Marca-texto</span>
                      <button
                        type="button"
                        onClick={() => {
                          editor.chain().focus().unsetMark('highlightMark').run();
                          setShowColorMenu(false);
                        }}
                        className="text-slate-400 hover:text-slate-800 normal-case font-normal"
                      >
                        Limpar
                      </button>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {['#fef08a', '#bbf7d0', '#bfdbfe', '#fecaca', '#e9d5ff'].map((hex) => (
                        <button
                          key={hex}
                          type="button"
                          onClick={() => {
                            editor.chain().focus().setMark('highlightMark', { bg: hex }).run();
                            setShowColorMenu(false);
                          }}
                          style={{ backgroundColor: hex }}
                          className="w-5 h-5 rounded border border-slate-300 hover:scale-110 transition-transform"
                          title={`Destaque ${hex}`}
                          aria-label={`Aplicar destaque ${hex}`}
                        />
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
            <div className="w-px h-3.5 bg-slate-700 mx-0.5" />
            <button
              type="button"
              onClick={() => setShowCitationPicker(true)}
              className="flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-slate-700 text-brand-300 font-medium"
              title="Inserir chamada de referência"
            >
              <Bookmark className="w-3 h-3" />
              <span>Citar (@)</span>
            </button>
            <div className="w-px h-3.5 bg-slate-700 mx-0.5" />
            <div className="relative">
              <button
                type="button"
                disabled={isAiRunning}
                onClick={() => setShowAiMenu((v) => !v)}
                className="flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-slate-700 text-emerald-300 font-medium disabled:opacity-60"
                title="Reescrever trecho selecionado com Assistente de IA"
                aria-label="Assistente de IA"
              >
                {isAiRunning ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Sparkles className="w-3 h-3" />
                )}
                <span>IA</span>
              </button>
              {showAiMenu && (
                <div
                  role="menu"
                  aria-label="Ações do Assistente de IA"
                  className="absolute right-0 top-7 z-50 w-48 rounded-lg border border-slate-200 bg-white text-slate-800 shadow-xl py-1 text-xs"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => void runAiRewrite('academic', 'Deixar mais acadêmico')}
                    className="w-full px-3 py-1.5 text-left hover:bg-brand-50 hover:text-brand-800 font-medium"
                  >
                    Deixar mais acadêmico
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => void runAiRewrite('cohesion', 'Melhorar coesão')}
                    className="w-full px-3 py-1.5 text-left hover:bg-brand-50 hover:text-brand-800 font-medium"
                  >
                    Melhorar coesão
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => void runAiRewrite('summarize', 'Resumir')}
                    className="w-full px-3 py-1.5 text-left hover:bg-brand-50 hover:text-brand-800 font-medium"
                  >
                    Resumir
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Popover de Hyperlink */}
        {showLinkInput && (
          <div className="absolute left-0 top-8 z-40 w-[min(20rem,calc(100vw-2rem))] max-w-full bg-white border border-slate-200 rounded-xl shadow-xl p-2.5 text-xs space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase text-slate-500">
                Inserir Link Clicável
              </span>
              <button
                aria-label="Fechar"
                type="button"
                onClick={() => setShowLinkInput(false)}
                className="text-slate-500 hover:text-slate-600"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="flex items-center gap-1.5">
              <input
                type="url"
                value={linkUrlDraft}
                onChange={(e) => {
                  setLinkUrlDraft(e.target.value);
                  setLinkError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    applyLink();
                  } else if (e.key === 'Escape') {
                    setShowLinkInput(false);
                  }
                }}
                autoFocus
                placeholder="https://exemplo.org"
                className="flex-1 min-w-0 px-2 py-1 text-xs bg-slate-50 border border-slate-200 rounded focus:outline-none focus:border-brand-600"
              />
              <button
                type="button"
                onClick={applyLink}
                className="px-2.5 py-1 rounded bg-brand-700 hover:bg-brand-800 text-white text-xs font-semibold"
              >
                Aplicar
              </button>
              {editor.isActive('link') && (
                <button
                  type="button"
                  onClick={() => {
                    editor.chain().focus().unsetLink().run();
                    setShowLinkInput(false);
                  }}
                  className="px-2 py-1 rounded border border-red-200 text-red-600 hover:bg-red-50 text-xs"
                >
                  Remover
                </button>
              )}
            </div>
            {linkError && <p className="text-xs text-red-600">{linkError}</p>}
          </div>
        )}

        {/* Popover de Matemática Inline */}
        {showMathInput && (
          <div className="absolute left-0 top-8 z-40 w-[min(20rem,calc(100vw-2rem))] max-w-full bg-white border border-slate-200 rounded-xl shadow-xl p-2.5 text-xs space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase text-indigo-700 flex items-center gap-1">
                <Sigma className="w-3 h-3" />
                Matemática Inline (Typst)
              </span>
              <button
                aria-label="Fechar"
                type="button"
                onClick={() => setShowMathInput(false)}
                className="text-slate-500 hover:text-slate-600"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={mathDraft}
                onChange={(e) => setMathDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    applyMathNode();
                  } else if (e.key === 'Escape') {
                    setShowMathInput(false);
                  }
                }}
                autoFocus
                placeholder="Ex: x^2 + sqrt(y) = alpha"
                className="flex-1 min-w-0 font-mono px-2 py-1 text-xs bg-slate-50 border border-slate-200 rounded focus:outline-none focus:border-indigo-600"
              />
              <button
                type="button"
                onClick={applyMathNode}
                className="px-2.5 py-1 rounded bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold"
              >
                Inserir
              </button>
            </div>
          </div>
        )}

        <div className="relative w-full group/cite">
          <EditorContent editor={editor} />
          {interimDictationText && (
            <p
              data-testid="dictation-interim-text"
              aria-live="polite"
              className="mt-1 text-sm text-slate-400 dark:text-slate-500 italic select-none"
            >
              {interimDictationText}
            </p>
          )}

          {/* Botões flutuantes: position absolute para não roubar largura do texto no mobile */}
          <div className="absolute right-0 -top-7 lg:top-0 opacity-0 group-hover/cite:opacity-100 focus-within:opacity-100 flex items-center gap-1 transition-opacity select-none z-20">
            <button
              type="button"
              onClick={openMathPopover}
              className="flex items-center px-1.5 py-0.5 rounded-md border border-slate-200 bg-white shadow-xs hover:bg-indigo-50 hover:border-indigo-300 text-xs font-medium text-slate-500 hover:text-indigo-700 transition-colors"
              title="Inserir expressão matemática inline no texto ($...$)"
              aria-label="Inserir matemática inline"
            >
              <Sigma className="w-3 h-3" />
            </button>

            <button
              type="button"
              onClick={() => setShowCitationPicker((prev) => !prev)}
              className="flex items-center gap-1 px-2 py-0.5 rounded-md border border-slate-200 bg-white shadow-xs hover:bg-brand-50 hover:border-brand-300 text-xs font-medium text-slate-500 hover:text-brand-800 transition-colors"
              title="Chamar uma referência bibliográfica no final ou meio do texto (ou digite @)"
            >
              <Bookmark className="w-3 h-3 text-brand-700" />
              <span className="hidden sm:inline">+ Referência</span>
            </button>
          </div>
        </div>

        {/* Seletor de Chamada de Referência (abre com @, pelo menu / ou pelo botão "+ Referência") */}
        {showCitationPicker && (
          <div className="absolute left-0 top-7 z-30 w-[min(20rem,calc(100vw-2rem))] max-w-full bg-white border border-slate-200 rounded-xl shadow-xl py-2 text-xs">
            <div className="px-3 pb-1.5 text-xs font-bold uppercase text-slate-500 flex items-center justify-between border-b border-slate-100">
              <span className="flex items-center gap-1">
                <Bookmark className="w-3 h-3 text-brand-700" />
                Selecionar Referência
              </span>
              <button
                type="button"
                onClick={() => {
                  setShowCitationPicker(false);
                  setCitationSearch('');
                }}
                className="text-slate-500 hover:text-slate-600"
              >
                Fechar
              </button>
            </div>

            {references.length === 0 ? (
              <div className="p-3 text-center text-slate-500 space-y-2">
                <p className="text-xs">Nenhuma referência cadastrada neste projeto ainda.</p>
                {onOpenNewReferenceModal && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowCitationPicker(false);
                      onOpenNewReferenceModal();
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-brand-700 text-white font-semibold text-xs hover:bg-brand-800"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Cadastrar Referência (DOI/ISBN/.bib)</span>
                  </button>
                )}
              </div>
            ) : (
              <>
                {/* Controles de Modo (Parentética / Narrativa) + Página Opcional */}
                <div className="px-2.5 py-1.5 border-b border-slate-100 space-y-1.5">
                  <div className="grid grid-cols-2 gap-1">
                    <button
                      type="button"
                      onClick={() => setCiteModeDraft('parenthetical')}
                      className={`px-2 py-1 rounded text-xs font-medium border ${
                        citeModeDraft === 'parenthetical'
                          ? 'bg-brand-700 text-white border-brand-600'
                          : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      Parentética
                    </button>
                    <button
                      type="button"
                      onClick={() => setCiteModeDraft('narrative')}
                      className={`px-2 py-1 rounded text-xs font-medium border ${
                        citeModeDraft === 'narrative'
                          ? 'bg-brand-700 text-white border-brand-600'
                          : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      Narrativa
                    </button>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <div className="relative flex-1">
                      <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={citationSearch}
                        onChange={(e) => setCitationSearch(e.target.value)}
                        placeholder="Buscar autor, título..."
                        autoFocus
                        className="w-full pl-6 pr-5 py-1 text-xs bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:border-brand-600"
                      />
                      {citationSearch && (
                        <button
                          aria-label="Fechar"
                          type="button"
                          onClick={() => setCitationSearch('')}
                          className="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-600"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                    <input
                      type="text"
                      value={citePageDraft}
                      onChange={(e) => setCitePageDraft(e.target.value)}
                      placeholder="p. (opc)"
                      title="Página citada (ex: 42 ou 10-12)"
                      className="w-20 px-2 py-1 text-xs bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:border-brand-600"
                    />
                  </div>
                </div>

                <div className="max-h-56 overflow-y-auto divide-y divide-slate-100">
                  {filteredReferences.length === 0 ? (
                    <div className="p-3 text-center text-xs text-slate-500">
                      Nenhuma referência encontrada para &ldquo;{citationSearch}&rdquo;.
                    </div>
                  ) : (
                    filteredReferences.map((ref) => {
                      const formattedCall = resolveCitationDisplay(ref, {
                        format: effectiveFormat,
                        mode: citeModeDraft,
                        page: citePageDraft.trim(),
                        refNumber: refIndexMap.get(ref.id) ?? 1,
                      }).label;
                      return (
                        <button
                          key={ref.id}
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            insertReferenceCitation(ref);
                          }}
                          className="w-full px-3 py-2 text-left hover:bg-brand-50/70 transition-colors flex flex-col gap-0.5 group"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-brand-700 group-hover:text-brand-800 text-xs">
                              {formattedCall}
                            </span>
                            <span className="text-xs text-slate-500 shrink-0">{ref.year}</span>
                          </div>
                          <div className="text-xs font-medium text-slate-800 truncate">
                            {ref.title}
                          </div>
                          <div className="text-xs text-slate-500 truncate">{ref.authors}</div>
                        </button>
                      );
                    })
                  )}

                  {onOpenNewReferenceModal && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowCitationPicker(false);
                        onOpenNewReferenceModal();
                      }}
                      className="w-full px-3 py-2 text-center text-brand-700 hover:bg-brand-50 font-semibold text-xs flex items-center justify-center gap-1"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Cadastrar nova referência...</span>
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        )}

        <AiOnboardingModal
          isOpen={isAiOnboardingOpen}
          onClose={() => setIsAiOnboardingOpen(false)}
        />

        {aiResult && (
          <AiRewriteModal
            isOpen
            title={aiResult.title}
            originalText={aiResult.result.originalPlain}
            suggestedText={aiResult.result.suggestedText}
            removedAcademicElements={aiResult.result.removedAcademicElements}
            showIntegrityNotice={aiResult.showIntegrityNotice}
            onAcknowledgeIntegrity={() => {
              void saveAiSettings({ academicIntegrityAcknowledged: true });
            }}
            onAccept={(accepted) => {
              editor
                .chain()
                .focus()
                .insertContentAt({ from: aiResult.from, to: aiResult.to }, accepted)
                .run();
              setAiResult(null);
            }}
            onReject={() => setAiResult(null)}
          />
        )}
      </div>
    </CitationRenderContext.Provider>
  );
};

interface RichTextStaticPreviewProps {
  value: string;
  placeholder: string;
  className: string;
  readOnly: boolean;
  onActivate: (
    coords: { x: number; y: number } | null,
    openAction?: PendingOpenAction,
  ) => void;
}

const RichTextStaticPreview: React.FC<RichTextStaticPreviewProps> = ({
  value,
  placeholder,
  className,
  readOnly,
  onActivate,
}) => {
  const isEmpty = !value || value === '<p></p>' || !stripHtmlTags(value);
  const hasHtml = !isEmpty && /<\/?[a-z][\s\S]*>/i.test(value);
  const safeHtml = useMemo(
    () => (hasHtml ? sanitizeStaticPreviewHtml(value) : ''),
    [hasHtml, value],
  );

  return (
    <div className="relative w-full group/cite">
      <div
        tabIndex={readOnly ? undefined : 0}
        onMouseDown={(e) => {
          if (readOnly) return;
          if ((e.target as HTMLElement).closest('a')) {
            e.preventDefault();
          }
          onActivate({ x: e.clientX, y: e.clientY });
        }}
        onFocus={() => {
          if (readOnly) return;
          onActivate(null);
        }}
        className={`focus:outline-none min-h-[1.5rem] [&_p]:m-0 ${
          readOnly ? 'cursor-default' : 'cursor-text'
        } ${className}`}
      >
        {isEmpty ? (
          <p className="m-0 text-slate-400 dark:text-slate-500 select-none pointer-events-none">
            {placeholder}
          </p>
        ) : hasHtml ? (
          <div dangerouslySetInnerHTML={{ __html: safeHtml }} />
        ) : (
          <p className="m-0">{value}</p>
        )}
      </div>

      {!readOnly && (
        <div className="absolute right-0 -top-7 lg:top-0 opacity-0 group-hover/cite:opacity-100 focus-within:opacity-100 flex items-center gap-1 transition-opacity select-none z-20">
          <button
            type="button"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onActivate(null, 'math');
            }}
            className="flex items-center px-1.5 py-0.5 rounded-md border border-slate-200 bg-white shadow-xs hover:bg-indigo-50 hover:border-indigo-300 text-xs font-medium text-slate-500 hover:text-indigo-700 transition-colors"
            title="Inserir expressão matemática inline no texto ($...$)"
            aria-label="Inserir matemática inline"
          >
            <Sigma className="w-3 h-3" />
          </button>

          <button
            type="button"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onActivate(null, 'citation');
            }}
            className="flex items-center gap-1 px-2 py-0.5 rounded-md border border-slate-200 bg-white shadow-xs hover:bg-brand-50 hover:border-brand-300 text-xs font-medium text-slate-500 hover:text-brand-800 transition-colors"
            title="Chamar uma referência bibliográfica no final ou meio do texto (ou digite @)"
          >
            <Bookmark className="w-3 h-3 text-brand-700" />
            <span className="hidden sm:inline">+ Referência</span>
          </button>
        </div>
      )}
    </div>
  );
};

export const RichTextInput: React.FC<RichTextInputProps> = (props) => {
  const {
    value,
    readOnly = false,
    placeholder = 'Escreva aqui. Use "/" para blocos ABNT, "@" para citar ou selecione o texto para formatar.',
    className = '',
    autoFocus = false,
    openCitationTrigger = 0,
    interimDictationText = '',
  } = props;

  const mustBeActive =
    autoFocus || openCitationTrigger > 0 || Boolean(interimDictationText);
  const [isActivated, setIsActivated] = useState<boolean>(() => mustBeActive);
  const [focusOnActivate, setFocusOnActivate] = useState<boolean>(false);
  const [pendingOpenAction, setPendingOpenAction] = useState<PendingOpenAction>(null);
  const [pendingClickCoords, setPendingClickCoords] = useState<{ x: number; y: number } | null>(
    null,
  );

  if (!isActivated && mustBeActive) {
    setIsActivated(true);
  }

  // Reserva um único editor TipTap pós-paint para o primeiro bloco editável do documento,
  // mantendo todos os demais blocos leves até o clique/foco.
  const eagerTokenRef = useRef<symbol | null>(null);
  useEffect(() => {
    if (readOnly) return;
    let frameId: number | null = null;
    if (eagerMountedTokens.size === 0) {
      const token = Symbol('eager-tiptap');
      eagerTokenRef.current = token;
      eagerMountedTokens.add(token);
      frameId = requestAnimationFrame(() => {
        setIsActivated(true);
      });
    }
    return () => {
      if (frameId !== null) cancelAnimationFrame(frameId);
      if (eagerTokenRef.current) {
        eagerMountedTokens.delete(eagerTokenRef.current);
        eagerTokenRef.current = null;
      }
    };
  }, [readOnly]);

  if (!isActivated) {
    return (
      <RichTextStaticPreview
        value={value}
        placeholder={placeholder}
        className={className}
        readOnly={readOnly}
        onActivate={(coords, openAction = null) => {
          setPendingClickCoords(coords);
          setPendingOpenAction(openAction);
          setFocusOnActivate(openAction === null);
          setIsActivated(true);
        }}
      />
    );
  }

  return (
    <RichTextEditorInstance
      {...props}
      autoFocus={autoFocus || focusOnActivate}
      initialOpenAction={pendingOpenAction}
      initialClickCoords={pendingClickCoords}
    />
  );
};
