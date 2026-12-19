import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useEditor, EditorContent, Extension } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Underline from '@tiptap/extension-underline';
import Superscript from '@tiptap/extension-superscript';
import Subscript from '@tiptap/extension-subscript';
import Placeholder from '@tiptap/extension-placeholder';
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
  MessageSquarePlus,
} from 'lucide-react';
import {
  hasRichHtmlMarkup,
  sanitizeLinkUrl,
  stripHtmlTags,
} from '@/core/transpiler/escape';
import { MAX_COMMENT_CHARS } from '@/core/collaboration/editorialReview';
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
  CommentHighlightMark,
  InlineMathNode,
  SuggestionDeleteMark,
  SuggestionInsertMark,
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

interface RichTextInputProps {
  blockId?: string;
  value: string;
  onChange: (html: string) => void;
  references?: AcademicReference[];
  refIndexMap?: Map<string, number>;
  citationStyle?: 'uppercase' | 'titlecase';
  citationFormat?: CitationFormat;
  placeholder?: string;
  className?: string;
  autoFocus?: boolean;
  readOnly?: boolean;
  suggestionMode?: boolean;
  currentAuthorName?: string;
  openCitationTrigger?: number;
  interimDictationText?: string;
  onTriggerDictation?: () => void;
  onOpenNewReferenceModal?: () => void;
  onCreateComment?: (payload: {
    commentId: string;
    quotedText: string;
    content: string;
  }) => void;
  onSelectCommentId?: (commentId: string) => void;
  onCreateSuggestion?: (payload: {
    suggestionId: string;
    kind: 'insert' | 'delete' | 'replace';
    originalText: string;
    suggestedText: string;
  }) => void;
  onEnter?: () => void;
  onBackspaceEmpty?: () => void;
  onSlashCommand?: () => void;
}

export const RichTextInput: React.FC<RichTextInputProps> = ({
  blockId,
  value,
  onChange,
  references = [],
  refIndexMap: externalRefIndexMap,
  citationStyle = 'titlecase',
  citationFormat,
  placeholder = 'Escreva aqui. Use "/" para blocos ABNT, "@" para citar ou selecione o texto para formatar.',
  className = '',
  autoFocus = false,
  readOnly = false,
  suggestionMode = false,
  currentAuthorName = 'Você',
  openCitationTrigger = 0,
  interimDictationText = '',
  onTriggerDictation,
  onOpenNewReferenceModal,
  onCreateComment,
  onSelectCommentId,
  onCreateSuggestion,
  onEnter,
  onBackspaceEmpty,
  onSlashCommand,
}) => {
  const effectiveFormat = resolveCitationFormat({ citationFormat, citationStyle });
  const internalRefIndexMap = useMemo(() => getReferenceIndexMap(references), [references]);
  const refIndexMap = externalRefIndexMap ?? internalRefIndexMap;

  const [hasSelection, setHasSelection] = useState(false);
  const [showCitationPicker, setShowCitationPicker] = useState(false);
  const [citationSearch, setCitationSearch] = useState('');
  const [citeModeDraft, setCiteModeDraft] = useState<CitationCallMode>('parenthetical');
  const [citePageDraft, setCitePageDraft] = useState('');
  const [showLinkInput, setShowLinkInput] = useState(false);
  const [linkUrlDraft, setLinkUrlDraft] = useState('');
  const [linkError, setLinkError] = useState<string | null>(null);
  const [showMathInput, setShowMathInput] = useState(false);
  const [mathDraft, setMathDraft] = useState('');
  const [showCommentInput, setShowCommentInput] = useState(false);
  const [commentDraft, setCommentDraft] = useState('');
  const [commentAnchor, setCommentAnchor] = useState<{
    from: number;
    to: number;
    quotedText: string;
  } | null>(null);
  const [showAiMenu, setShowAiMenu] = useState(false);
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
  const suggestionModeRef = useRef(suggestionMode);
  const readOnlyRef = useRef(readOnly);
  const authorNameRef = useRef(currentAuthorName);
  const onCreateSuggestionRef = useRef(onCreateSuggestion);
  const onCreateCommentRef = useRef(onCreateComment);

  useEffect(() => {
    suggestionModeRef.current = suggestionMode;
    readOnlyRef.current = readOnly;
    authorNameRef.current = currentAuthorName;
    onCreateSuggestionRef.current = onCreateSuggestion;
    onCreateCommentRef.current = onCreateComment;
  }, [suggestionMode, readOnly, currentAuthorName, onCreateSuggestion, onCreateComment]);

  // Permite abrir o seletor de referência quando o usuário escolhe "Chamar Referência" no menu `/`
  if (openCitationTrigger !== lastSeenTrigger) {
    setLastSeenTrigger(openCitationTrigger);
    if (openCitationTrigger > 0) {
      setShowCitationPicker(true);
    }
  }

  useEffect(() => {
    popoverOpenRef.current =
      showCitationPicker || showLinkInput || showMathInput || showCommentInput || showAiMenu;
  }, [showCitationPicker, showLinkInput, showMathInput, showCommentInput, showAiMenu]);

  // Extensão para interceptar Enter, Backspace em vazio e '/' no início
  const KeyboardShortcuts = Extension.create({
    name: 'redijaShortcuts',
    addKeyboardShortcuts() {
      return {
        Enter: ({ editor: ed }) => {
          if (popoverOpenRef.current) return false;
          const { from } = ed.state.selection;
          const lookbehind = ed.state.doc.textBetween(Math.max(0, from - 10), from, '\n');
          if (/\/ditar$/i.test(lookbehind) && onTriggerDictation) {
            ed.chain()
              .focus()
              .deleteRange({ from: from - 6, to: from })
              .run();
            onTriggerDictation();
            return true;
          }
          if (onEnter) {
            onEnter();
            return true;
          }
          return false;
        },
        Backspace: ({ editor: ed }) => {
          if (ed.state.doc.content.size <= 2 && onBackspaceEmpty) {
            onBackspaceEmpty();
            return true;
          }
          const plain = stripHtmlTags(ed.getHTML());
          if (
            !plain &&
            ed.state.doc.childCount <= 1 &&
            ed.state.doc.firstChild?.childCount === 0 &&
            onBackspaceEmpty
          ) {
            onBackspaceEmpty();
            return true;
          }
          return false;
        },
        Escape: () => {
          if (popoverOpenRef.current) {
            setShowCitationPicker(false);
            setShowLinkInput(false);
            setShowMathInput(false);
            setShowCommentInput(false);
            return true;
          }
          return false;
        },
        'Mod-Alt-m': ({ editor: ed }) => {
          if (readOnlyRef.current || !onCreateCommentRef.current) return false;
          const { from, to } = ed.state.selection;
          if (to <= from) return false;
          const quotedText = ed.state.doc.textBetween(from, to, ' ').trim();
          if (!quotedText) return false;
          setCommentAnchor({ from, to, quotedText });
          setCommentDraft('');
          setShowCommentInput(true);
          setShowLinkInput(false);
          setShowMathInput(false);
          return true;
        },
      };
    },
  });

  const editor = useEditor({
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
        link: {
          openOnClick: false,
          autolink: true,
          linkOnPaste: true,
          protocols: ['https', 'http', 'mailto'],
        },
      }),
      Underline,
      Superscript,
      Subscript,
      CitationNode,
      InlineMathNode,
      CommentHighlightMark,
      SuggestionInsertMark,
      SuggestionDeleteMark,
      Placeholder.configure({
        placeholder,
      }),
      KeyboardShortcuts,
    ],
    content: value,
    autofocus: autoFocus ? 'end' : false,
    editorProps: {
      attributes: {
        class: `focus:outline-none min-h-[1.5rem] ${className}`,
      },
      handleTextInput: (view, from, to, text) => {
        if (readOnlyRef.current) return true;
        if (text === '/' && view.state.doc.textContent.trim() === '' && onSlashCommand) {
          onSlashCommand();
          return true;
        }
        if (text === '@') {
          setShowCitationPicker(true);
          return true;
        }
        if (suggestionModeRef.current && onCreateSuggestionRef.current) {
          const selected = to > from ? view.state.doc.textBetween(from, to, ' ') : '';
          const suggestionId = crypto.randomUUID();
          const author = authorNameRef.current || 'Você';
          const { schema, tr } = view.state;
          const insMark = schema.marks.suggestionInsert?.create({
            suggestionId,
            suggestionAuthor: author,
          });
          const delMark = schema.marks.suggestionDelete?.create({
            suggestionId,
            suggestionAuthor: author,
          });
          if (insMark && delMark) {
            const nodes = [];
            if (selected) {
              nodes.push(schema.text(selected, [delMark]));
            }
            nodes.push(schema.text(text, [insMark]));
            tr.replaceWith(from, to, nodes);
            view.dispatch(tr);
            onCreateSuggestionRef.current({
              suggestionId,
              kind: selected ? 'replace' : 'insert',
              originalText: selected,
              suggestedText: text,
            });
            return true;
          }
        }
        return false;
      },
    },
    onUpdate: ({ editor: ed }) => {
      const html = ed.getHTML();
      const normalized = html === '<p></p>' ? '' : html;
      const normalizedValue = value === '<p></p>' ? '' : value;
      if (normalized === normalizedValue) return;

      // Se a única diferença for o wrapping inicial de <p> (ex: plain text "Olá" vs "<p>Olá</p>"),
      // não dispara onChange no primeiro clique/foco
      const plainHtml = stripHtmlTags(normalized).trim();
      const plainValue = stripHtmlTags(normalizedValue).trim();
      const hasMarkup = hasRichHtmlMarkup(normalized);

      if (plainHtml === plainValue && !hasMarkup && !normalizedValue.startsWith('<')) {
        return;
      }

      onChange(normalized);
    },
    onSelectionUpdate: ({ editor: ed }) => {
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
  });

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

  // Sincroniza quando o projeto é trocado externamente
  useEffect(() => {
    if (!editor) return;
    const current = editor.getHTML();
    const normalizedCurrent = current === '<p></p>' ? '' : current;
    if (value !== normalizedCurrent && !editor.isFocused) {
      editor.commands.setContent(value || '');
    }
  }, [value, editor]);

  useEffect(() => {
    if (!editor) return;
    editor.setEditable(!readOnly);
  }, [editor, readOnly]);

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

  const openCommentPopover = () => {
    if (readOnly || !onCreateComment) return;
    const { from, to } = editor.state.selection;
    if (to <= from) return;
    const quotedText = editor.state.doc.textBetween(from, to, ' ').trim();
    if (!quotedText) return;
    setCommentAnchor({ from, to, quotedText });
    setCommentDraft('');
    setShowCommentInput(true);
    setShowLinkInput(false);
    setShowMathInput(false);
  };

  const submitComment = () => {
    if (!commentAnchor || !onCreateComment) return;
    const clean = commentDraft.trim();
    if (!clean || clean.length > MAX_COMMENT_CHARS) return;

    const commentId = crypto.randomUUID();
    const existingIds = String(
      editor.getAttributes('commentHighlight').commentIds || '',
    )
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const mergedIds = Array.from(new Set([...existingIds, commentId])).join(',');

    editor
      .chain()
      .focus()
      .setTextSelection({ from: commentAnchor.from, to: commentAnchor.to })
      .setMark('commentHighlight', { commentIds: mergedIds })
      .run();

    onCreateComment({
      commentId,
      quotedText: commentAnchor.quotedText,
      content: clean,
    });
    setShowCommentInput(false);
    setCommentDraft('');
    setCommentAnchor(null);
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
        {hasSelection && !readOnly && (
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
              type="button"
              onClick={() => setShowCitationPicker(true)}
              className="flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-slate-700 text-brand-300 font-medium"
              title="Inserir chamada de referência"
            >
              <Bookmark className="w-3 h-3" />
              <span>Citar (@)</span>
            </button>
            {onCreateComment && (
              <>
                <div className="w-px h-3.5 bg-slate-700 mx-0.5" />
                <button
                  type="button"
                  onClick={openCommentPopover}
                  className="flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-slate-700 text-amber-300 font-medium"
                  title="Comentar trecho selecionado (Ctrl+Alt+M)"
                  aria-label="Comentar trecho selecionado"
                >
                  <MessageSquarePlus className="w-3 h-3" />
                  <span>Comentar</span>
                </button>
              </>
            )}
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

        {/* Popover de Comentário Ancorado (RDJ-03.1) */}
        {showCommentInput && commentAnchor && (
          <div className="absolute left-0 top-8 z-40 w-[min(22rem,calc(100vw-2rem))] max-w-full bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-700 rounded-xl shadow-xl p-3 text-xs space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-bold uppercase text-amber-700 dark:text-amber-300 flex items-center gap-1">
                <MessageSquarePlus className="w-3.5 h-3.5" />
                Novo comentário
              </span>
              <button
                aria-label="Fechar"
                type="button"
                onClick={() => {
                  setShowCommentInput(false);
                  setCommentAnchor(null);
                }}
                className="text-slate-500 hover:text-slate-700"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <p className="text-[11px] italic text-slate-500 border-l-2 border-amber-400 pl-2 line-clamp-2">
              “{commentAnchor.quotedText}”
            </p>
            <textarea
              rows={3}
              value={commentDraft}
              onChange={(e) => setCommentDraft(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                  e.preventDefault();
                  submitComment();
                } else if (e.key === 'Escape') {
                  setShowCommentInput(false);
                  setCommentAnchor(null);
                }
              }}
              autoFocus
              placeholder="Escreva sua observação de revisão..."
              aria-label="Texto do comentário"
              className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-100 focus:outline-none focus:border-amber-500"
            />
            <div className="flex items-center justify-between gap-2">
              <span
                className={`text-[11px] ${
                  commentDraft.length > MAX_COMMENT_CHARS
                    ? 'text-red-600 font-semibold'
                    : 'text-slate-500'
                }`}
              >
                {commentDraft.trim().length === 0
                  ? 'Digite ao menos 1 caractere.'
                  : `${commentDraft.length}/${MAX_COMMENT_CHARS}`}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setShowCommentInput(false);
                    setCommentAnchor(null);
                  }}
                  className="px-2.5 py-1 rounded border border-slate-200 text-slate-600 hover:bg-slate-50"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={submitComment}
                  disabled={
                    commentDraft.trim().length === 0 ||
                    commentDraft.length > MAX_COMMENT_CHARS
                  }
                  className="px-2.5 py-1 rounded bg-amber-600 hover:bg-amber-700 text-white font-semibold disabled:opacity-50"
                >
                  Salvar comentário
                </button>
              </div>
            </div>
          </div>
        )}

        <div
          className="relative w-full group/cite"
          onClick={(e) => {
            if (!onSelectCommentId) return;
            const target = e.target as HTMLElement | null;
            const highlightEl = target?.closest?.('[data-comment-ids]') as HTMLElement | null;
            if (!highlightEl) return;
            const ids = (highlightEl.getAttribute('data-comment-ids') || '')
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean);
            if (ids[0]) {
              onSelectCommentId(ids[0]);
            }
          }}
        >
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
          {!readOnly && (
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
          )}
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
