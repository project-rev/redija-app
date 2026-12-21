import React, { useMemo, useState } from 'react';
import type * as Y from 'yjs';
import {
  AcademicReference,
  Block,
  BlockType,
  CitationFormat,
  DocumentMetadata,
  DocumentProject,
  PresentationAspectRatio,
  PresentationTheme,
  ProjectFormat,
  ProjectTemplateType,
  ReferenceOrdering,
  SubImageItem,
} from '@/types/document';
import { getReferenceIndexMap } from '@/core/transpiler/abntLinter';
import { CollaboratorPresence } from '@/core/collaboration/yjsCollabProvider';
import {
  calculateProjectImageBytes,
  getBlockImages,
  getDataUrlByteSize,
  MAX_IMAGES_PER_BLOCK,
  validateMultipleImageUploadsForProject,
} from '@/core/storage/imageQuota';
import { copyVisualBlockToPresentation } from '@/core/transpiler/slideGenerator';
import {
  ArrowUpRight,
  FileEdit,
  FileText,
  Image as ImageIcon,
  LayoutTemplate,
  Loader2,
  Mic,
  Minus,
  Palette,
  Plus,
  Presentation,
  RefreshCw,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import { PaneWindowControls } from '@/components/ui/PaneWindowControls';
import { useVoiceDictation } from '@/hooks/useVoiceDictation';
import {
  DictationAiSetupModal,
  DictationErrorModal,
  DictationFormalizeModal,
  DictationPrivacyModal,
  DictationUnsupportedModal,
} from './dictation/DictationModals';
import { AiOnboardingModal } from '@/components/ai/AiOnboardingModal';
import { toast } from '@/components/ui/toastStore';
import { isAiReadyToUse, loadAiSettings } from '@/core/ai/aiSettingsStore';
import {
  SlashCommandType,
  computeSectionNumbers,
  createDefaultMetaForType,
  reorderBlocks,
  shouldSkipContentUpdate,
} from './editor/blockHelpers';
import { BlockControlsGutter } from './editor/BlockControlsGutter';
import { SlashCommandMenu } from './editor/SlashCommandMenu';
import { SourceFigurePickerModal } from './editor/SourceFigurePickerModal';
import { HeadingBlockItem } from './editor/blocks/HeadingBlockItem';
import { RichTextBlockItems } from './editor/blocks/RichTextBlockItems';
import { CodeAndMathBlockItems } from './editor/blocks/CodeAndMathBlockItems';
import { ImageBlockItem } from './editor/blocks/ImageBlockItem';
import { TableGridBlockItem } from './editor/blocks/TableGridBlockItem';

interface EditorProps {
  blocks: Block[];
  metadata?: DocumentMetadata;
  references: AcademicReference[];
  templateType?: ProjectTemplateType;
  presentationTheme?: PresentationTheme;
  presentationAspectRatio?: PresentationAspectRatio;
  sourceProject?: DocumentProject | null;
  sourceProjectName?: string;
  /** Projeto suporta alternar entre Trabalho | Defesa | Pôster no mesmo projeto. */
  supportsUnifiedFormats?: boolean;
  activeFormat?: ProjectFormat;
  hasDefenseVariant?: boolean;
  hasPosterVariant?: boolean;
  onSwitchFormat?: (format: ProjectFormat) => void;
  onGenerateFormatVariant?: (
    format: 'defense' | 'poster',
    mode: 'from_work' | 'blank',
    options?: { overwrite?: boolean },
  ) => void;
  citationStyle?: 'uppercase' | 'titlecase';
  citationFormat?: CitationFormat;
  referenceOrdering?: ReferenceOrdering;
  isFullWidth?: boolean;
  isCompact?: boolean;
  activeCollaborators?: CollaboratorPresence[];
  /** Documento Yjs ativo para edição colaborativa em tempo real no mesmo parágrafo. */
  collabYDoc?: Y.Doc | null;
  /** Modo somente leitura (convidado com permissão `canEdit === false`). */
  readOnly?: boolean;
  /** Callback para duplicar um trabalho somente leitura na conta do usuário. */
  onMakeCopy?: () => void;
  onOpenReferenceModal?: () => void;
  onChangeBlocks: (blocks: Block[]) => void;
  onChangePresentationSettings?: (settings: {
    presentationTheme?: PresentationTheme;
    presentationAspectRatio?: PresentationAspectRatio;
  }) => void;
  onOpenSourceProject?: (sourceProject: DocumentProject) => void;
  onFocusBlock?: (blockId: string) => void;
  onMinimize?: () => void;
  /** Deixa só este painel visível (desktop). */
  onMaximize?: () => void;
  /** Volta a exibir todos os painéis (quando este está maximizado). */
  onRestoreLayout?: () => void;
  /** Este é o único painel visível. */
  isMaximized?: boolean;
}

export const Editor: React.FC<EditorProps> = ({
  blocks,
  metadata,
  references,
  templateType,
  presentationTheme = 'institucional',
  presentationAspectRatio = '16:9',
  sourceProject = null,
  sourceProjectName,
  supportsUnifiedFormats = false,
  activeFormat = 'work',
  hasDefenseVariant = false,
  hasPosterVariant = false,
  onSwitchFormat,
  onGenerateFormatVariant,
  citationStyle = 'titlecase',
  citationFormat,
  referenceOrdering = 'alphabetical',
  isFullWidth = false,
  isCompact = false,
  activeCollaborators = [],
  collabYDoc = null,
  readOnly = false,
  onMakeCopy,
  onOpenReferenceModal,
  onChangeBlocks,
  onChangePresentationSettings,
  onOpenSourceProject,
  onFocusBlock,
  onMinimize,
  onMaximize,
  onRestoreLayout,
  isMaximized = false,
}) => {
  const [activeMenuBlockId, setActiveMenuBlockId] = useState<string | null>(null);
  const [menuSearch, setMenuSearch] = useState('');
  const [focusedBlockId, setFocusedBlockId] = useState<string | null>(null);
  const [citationTriggerByBlock, setCitationTriggerByBlock] = useState<Record<string, number>>({});
  const [draggedBlockId, setDraggedBlockId] = useState<string | null>(null);
  const [dragOverBlockId, setDragOverBlockId] = useState<string | null>(null);
  const [imageErrorByBlock, setImageErrorByBlock] = useState<Record<string, string | null>>({});
  const [moveAnnouncement, setMoveAnnouncement] = useState('');
  const [isSourceFigurePickerOpen, setIsSourceFigurePickerOpen] = useState(false);

  const isPresentation = templateType === 'presentation';
  const isPoster = templateType === 'poster';
  const isVariantEmpty =
    supportsUnifiedFormats &&
    ((activeFormat === 'defense' && !hasDefenseVariant) ||
      (activeFormat === 'poster' && !hasPosterVariant));
  const slideCount = useMemo(
    () => (isPresentation ? blocks.filter((b) => b.type === 'h1').length : 0),
    [isPresentation, blocks],
  );
  const dictation = useVoiceDictation();
  const [isAiOnboardingOpen, setIsAiOnboardingOpen] = useState(false);

  const refIndexMap = useMemo(
    () => getReferenceIndexMap(references, referenceOrdering, blocks),
    [references, referenceOrdering, blocks],
  );
  const totalProjectImageBytes = calculateProjectImageBytes(blocks, metadata);
  const sectionNumbers = useMemo(() => computeSectionNumbers(blocks), [blocks]);

  const updateBlockContent = (id: string, content: string) => {
    if (readOnly) return;
    const current = blocks.find((b) => b.id === id);
    if (!current || shouldSkipContentUpdate(current.content, content)) return;
    onChangeBlocks(blocks.map((b) => (b.id === id ? { ...b, content } : b)));
  };

  const updateBlockMeta = (id: string, meta: NonNullable<Block['meta']>) => {
    if (readOnly) return;
    const current = blocks.find((b) => b.id === id);
    if (current && JSON.stringify(current.meta) === JSON.stringify({ ...current.meta, ...meta })) {
      return;
    }
    onChangeBlocks(blocks.map((b) => (b.id === id ? { ...b, meta: { ...b.meta, ...meta } } : b)));
  };

  const addBlock = (afterId: string, type: BlockType = 'paragraph') => {
    if (readOnly) return;
    const newId = crypto.randomUUID();
    const newBlock: Block = {
      id: newId,
      type,
      content: '',
      meta: createDefaultMetaForType(type),
    };

    const index = blocks.findIndex((b) => b.id === afterId);
    if (index === -1) {
      onChangeBlocks([...blocks, newBlock]);
    } else {
      const next = [...blocks];
      next.splice(index + 1, 0, newBlock);
      onChangeBlocks(next);
    }
    setActiveMenuBlockId(null);
    setMenuSearch('');
    setFocusedBlockId(newId);
  };

  const addNewSlide = () => {
    const titleId = crypto.randomUUID();
    const bulletId = crypto.randomUUID();
    const nextSlideNumber = slideCount + 1;
    const newSlideTitle: Block = {
      id: titleId,
      type: 'h1',
      content: `Novo Slide ${nextSlideNumber}`,
    };
    const newSlideBullet: Block = {
      id: bulletId,
      type: 'bullet',
      content: 'Tópico principal deste slide.',
    };
    onChangeBlocks([...blocks, newSlideTitle, newSlideBullet]);
    setFocusedBlockId(titleId);
  };

  const handleInsertVisualFromSource = (sourceBlock: Block) => {
    const insertAfterId = focusedBlockId || blocks[blocks.length - 1]?.id;
    const result = copyVisualBlockToPresentation(
      { blocks, metadata: metadata ?? ({} as DocumentMetadata) },
      sourceBlock,
      insertAfterId,
    );
    if (!result.ok || result.error) {
      toast.error(result.error || 'Não foi possível inserir a figura neste slide.');
      return;
    }

    onChangeBlocks(result.updatedBlocks);
    setFocusedBlockId(result.clonedBlock.id);
  };

  const removeBlock = (id: string) => {
    if (blocks.length <= 1) return;
    const index = blocks.findIndex((b) => b.id === id);
    const next = blocks.filter((b) => b.id !== id);
    onChangeBlocks(next);
    if (index > 0) {
      setFocusedBlockId(next[index - 1].id);
    }
  };

  /** Move um bloco uma posição para cima (-1) ou para baixo (+1), mantendo o foco nele. */
  const moveBlock = (id: string, direction: -1 | 1) => {
    const index = blocks.findIndex((b) => b.id === id);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= blocks.length) return;
    const next = [...blocks];
    [next[index], next[target]] = [next[target], next[index]];
    onChangeBlocks(next);
    setActiveMenuBlockId(null);
    setMoveAnnouncement(`Bloco movido para a posição ${target + 1} de ${blocks.length}.`);
    requestAnimationFrame(() => {
      const row = document.querySelector<HTMLElement>(`[data-block-id="${id}"]`);
      if (!row) return;
      row.scrollIntoView({ block: 'nearest' });
      if (!row.contains(document.activeElement)) {
        row
          .querySelector<HTMLElement>(
            '[contenteditable="true"], textarea, input:not([type="file"])',
          )
          ?.focus();
      }
    });
  };

  const changeBlockType = (id: string, type: BlockType) => {
    onChangeBlocks(
      blocks.map((b) =>
        b.id === id
          ? {
            ...b,
            type,
            meta: createDefaultMetaForType(type) ?? b.meta,
          }
          : b,
      ),
    );
    setActiveMenuBlockId(null);
    setMenuSearch('');
    setFocusedBlockId(id);
  };

  const handleSelectSlashOption = (id: string, type: SlashCommandType) => {
    setActiveMenuBlockId(null);
    setMenuSearch('');
    if (type === 'action_ai') {
      void loadAiSettings().then((settings) => {
        if (!isAiReadyToUse(settings)) {
          setIsAiOnboardingOpen(true);
        } else {
          toast.info(
            'Selecione um trecho do texto (até 3.000 caracteres) e clique em "IA" na barra flutuante para reescrever.',
          );
        }
      });
      return;
    }
    if (type === 'action_cite') {
      onChangeBlocks(blocks.map((b) => (b.id === id ? { ...b, type: 'paragraph' } : b)));
      setCitationTriggerByBlock((prev) => ({
        ...prev,
        [id]: (prev[id] ?? 0) + 1,
      }));
      setFocusedBlockId(id);
      return;
    }
    if (type === 'action_dictate') {
      onChangeBlocks(blocks.map((b) => (b.id === id ? { ...b, type: 'paragraph' } : b)));
      setFocusedBlockId(id);
      dictation.requestStartDictation(id);
      return;
    }
    changeBlockType(id, type);
  };

  const handleUploadImages = (blockId: string, files: File[], replaceIndex?: number) => {
    const targetBlock = blocks.find((b) => b.id === blockId);
    const existingImages = targetBlock ? getBlockImages(targetBlock) : [];
    const isReplacingSingle =
      typeof replaceIndex === 'number' && replaceIndex >= 0 && replaceIndex < existingImages.length;

    const filesToProcess = isReplacingSingle
      ? files.slice(0, 1)
      : files.slice(0, Math.max(0, MAX_IMAGES_PER_BLOCK - existingImages.length));

    if (filesToProcess.length === 0) {
      setImageErrorByBlock((prev) => ({
        ...prev,
        [blockId]: `Cada bloco de Figura comporta até ${MAX_IMAGES_PER_BLOCK} imagens juntas.`,
      }));
      return;
    }

    const projectBytesWithoutThisBlock = calculateProjectImageBytes(blocks, metadata, blockId);
    const keptExistingBytes = existingImages.reduce((acc, item, idx) => {
      if (isReplacingSingle && idx === replaceIndex) return acc;
      return acc + getDataUrlByteSize(item.dataUrl);
    }, 0);

    const check = validateMultipleImageUploadsForProject(
      filesToProcess,
      projectBytesWithoutThisBlock + keptExistingBytes,
      isReplacingSingle ? existingImages.length - 1 : existingImages.length,
    );

    if (!check.valid) {
      setImageErrorByBlock((prev) => ({
        ...prev,
        [blockId]: check.error || 'Imagem excede o limite do projeto.',
      }));
      return;
    }

    setImageErrorByBlock((prev) => ({ ...prev, [blockId]: null }));

    Promise.all(
      filesToProcess.map(
        (file) =>
          new Promise<SubImageItem>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => {
              if (typeof reader.result === 'string') {
                resolve({
                  id: crypto.randomUUID(),
                  dataUrl: reader.result,
                  mime: file.type,
                  label: '',
                });
              } else {
                reject(new Error('Falha ao ler imagem'));
              }
            };
            reader.onerror = () => reject(new Error('Falha ao ler imagem'));
            reader.readAsDataURL(file);
          }),
      ),
    )
      .then((loadedItems) => {
        let nextImages: SubImageItem[];
        if (isReplacingSingle && replaceIndex !== undefined) {
          nextImages = existingImages.map((item, idx) =>
            idx === replaceIndex ? { ...loadedItems[0], id: item.id, label: item.label } : item,
          );
        } else {
          nextImages = [...existingImages, ...loadedItems].slice(0, MAX_IMAGES_PER_BLOCK);
        }

        updateBlockMeta(blockId, {
          subImages: nextImages,
          imageDataUrl: nextImages[0]?.dataUrl,
          imageMime: nextImages[0]?.mime,
        });
      })
      .catch(() => {
        setImageErrorByBlock((prev) => ({
          ...prev,
          [blockId]: 'Não foi possível carregar uma das imagens selecionadas.',
        }));
      });
  };

  const handleImageUpload = (blockId: string, file: File) => {
    handleUploadImages(blockId, [file]);
  };

  const handleRemoveSubImage = (blockId: string, removeIndex: number) => {
    const targetBlock = blocks.find((b) => b.id === blockId);
    if (!targetBlock) return;
    const existingImages = getBlockImages(targetBlock);
    const nextImages = existingImages.filter((_, idx) => idx !== removeIndex);
    setImageErrorByBlock((prev) => ({ ...prev, [blockId]: null }));
    updateBlockMeta(blockId, {
      subImages: nextImages.length > 0 ? nextImages : undefined,
      imageDataUrl: nextImages[0]?.dataUrl,
      imageMime: nextImages[0]?.mime,
    });
  };

  const handleClearImage = (blockId: string) => {
    setImageErrorByBlock((prev) => ({ ...prev, [blockId]: null }));
    updateBlockMeta(blockId, {
      subImages: undefined,
      imageDataUrl: undefined,
      imageMime: undefined,
    });
  };

  const renderBlockContent = (block: Block) => {
    const autoFocus = focusedBlockId === block.id;

    if (
      block.type === 'h1' ||
      block.type === 'h2' ||
      block.type === 'h3' ||
      block.type === 'h4' ||
      block.type === 'h5' ||
      block.type === 'unnumbered_heading'
    ) {
      return (
        <HeadingBlockItem
          block={block}
          sectionNumber={sectionNumbers[block.id]}
          isPresentation={isPresentation}
          autoFocus={autoFocus}
          onUpdateContent={updateBlockContent}
          onAddParagraphBelow={(afterId) =>
            addBlock(afterId, isPresentation ? 'bullet' : 'paragraph')
          }
          onRemoveBlock={removeBlock}
        />
      );
    }

    if (
      block.type === 'paragraph' ||
      block.type === 'bullet' ||
      block.type === 'numbered' ||
      block.type === 'quote_long' ||
      block.type === 'footnote'
    ) {
      return (
        <RichTextBlockItems
          block={block}
          ydoc={collabYDoc}
          readOnly={readOnly}
          references={references}
          refIndexMap={refIndexMap}
          citationStyle={citationStyle}
          citationFormat={citationFormat}
          autoFocus={autoFocus}
          openCitationTrigger={citationTriggerByBlock[block.id] ?? 0}
          interimDictationText={
            dictation.isRecording && dictation.recordingBlockId === block.id
              ? dictation.interimText
              : ''
          }
          onTriggerDictation={(targetId) => dictation.requestStartDictation(targetId)}
          onOpenNewReferenceModal={onOpenReferenceModal}
          onUpdateContent={updateBlockContent}
          onUpdateMeta={updateBlockMeta}
          onAddBlock={addBlock}
          onRemoveBlock={removeBlock}
          onChangeBlockType={changeBlockType}
          onOpenSlashMenu={(id) => {
            setActiveMenuBlockId(id);
            setMenuSearch('');
          }}
        />
      );
    }

    if (block.type === 'image') {
      return (
        <ImageBlockItem
          block={block}
          totalProjectImageBytes={totalProjectImageBytes}
          imageError={imageErrorByBlock[block.id]}
          isBlockReorderDragging={Boolean(draggedBlockId)}
          onUpdateMeta={updateBlockMeta}
          onUploadImage={handleImageUpload}
          onUploadImages={handleUploadImages}
          onRemoveSubImage={handleRemoveSubImage}
          onClearImage={handleClearImage}
        />
      );
    }

    if (block.type === 'table' || block.type === 'box') {
      return <TableGridBlockItem block={block} onUpdateMeta={updateBlockMeta} />;
    }

    return (
      <CodeAndMathBlockItems
        block={block}
        autoFocus={autoFocus}
        onUpdateContent={updateBlockContent}
        onUpdateMeta={updateBlockMeta}
      />
    );
  };

  const dictationControls = (
    <div className="flex items-center gap-1.5 flex-wrap">
      {dictation.isRecording && (
        <span
          role="status"
          aria-live="polite"
          data-testid="dictation-recording-indicator"
          className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-rose-50 text-rose-800 border border-rose-200 text-xs font-semibold"
        >
          <Mic className="w-3.5 h-3.5 text-rose-600 animate-pulse shrink-0" aria-hidden="true" />
          <span>Gravando</span>
        </span>
      )}

      {/* Botão de microfone: só aparece quando o navegador suporta Web Speech API (RDJ-12.1 Cenário 4) */}
      {dictation.isSupported && (
        <button
          type="button"
          onClick={() => dictation.requestStartDictation(focusedBlockId)}
          aria-label={dictation.isRecording ? 'Parar ditado por voz' : 'Ditar texto por voz'}
          aria-pressed={dictation.isRecording}
          title={
            dictation.isRecording
              ? 'Parar ditado por voz (Esc)'
              : 'Ditar texto por voz em português (/ditar)'
          }
          data-testid="editor-dictation-mic-button"
          className={`touch-target inline-flex items-center gap-1 px-2 py-1 rounded-md border text-xs font-medium transition-colors ${
            dictation.isRecording
              ? 'bg-rose-600 border-rose-600 text-white hover:bg-rose-700'
              : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100 hover:border-slate-300'
          }`}
        >
          {dictation.isRecording ? (
            <>
              <Square className="w-3 h-3 fill-current shrink-0" aria-hidden="true" />
              <span>Parar</span>
            </>
          ) : (
            <>
              <Mic className="w-3.5 h-3.5 text-brand-700 shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline">Ditar</span>
            </>
          )}
        </button>
      )}

      {/* Ação pós-ditado: formalizar trecho ditado com IA (RDJ-12.2) */}
      {!dictation.isRecording && dictation.lastSession && (
        <div className="inline-flex items-center gap-1 rounded-lg bg-brand-50 border border-brand-200 px-2 py-0.5 text-xs">
          <button
            type="button"
            onClick={dictation.handleClickFormalize}
            disabled={dictation.isFormalizing}
            data-testid="dictation-formalize-button"
            className="inline-flex items-center gap-1 font-semibold text-brand-800 hover:text-brand-900 disabled:opacity-60"
            title="Transformar o último trecho ditado em linguagem acadêmica"
          >
            {dictation.isFormalizing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5 text-brand-700" />
            )}
            <span>Formalizar</span>
          </button>
          <button
            type="button"
            onClick={dictation.dismissLastSession}
            aria-label="Dispensar ação de formalizar"
            className="p-0.5 rounded text-slate-400 hover:text-slate-700"
          >
            <X className="w-3 h-3" />
          </button>
        </div>
      )}
    </div>
  );

  const formatTabs: {
    id: ProjectFormat;
    label: string;
    icon: React.ReactNode;
    hasContent: boolean;
  }[] = [
    {
      id: 'work',
      label: 'Trabalho',
      icon: <FileText className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
      hasContent: true,
    },
    {
      id: 'defense',
      label: 'Defesa',
      icon: <Presentation className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
      hasContent: hasDefenseVariant,
    },
    {
      id: 'poster',
      label: 'Pôster',
      icon: <LayoutTemplate className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
      hasContent: hasPosterVariant,
    },
  ];

  const handleRegenerateFromWork = (targetFormat: 'defense' | 'poster') => {
    if (!onGenerateFormatVariant || readOnly) return;
    const label = targetFormat === 'defense' ? 'os slides de defesa' : 'o pôster A0';
    const confirmed = window.confirm(
      `Atualizar ${label} a partir do texto atual do Trabalho? As edições feitas manualmente neste formato serão substituídas (você pode desfazer com Ctrl+Z).`,
    );
    if (!confirmed) return;
    onGenerateFormatVariant(targetFormat, 'from_work', { overwrite: true });
  };

  const formatSwitcher =
    supportsUnifiedFormats && onSwitchFormat ? (
      <div
        role="tablist"
        aria-label="Formato do projeto"
        data-testid="editor-format-switcher"
        className="inline-flex items-center gap-0.5 rounded-lg bg-slate-200/70 dark:bg-slate-800 p-0.5 border border-slate-200/80 dark:border-slate-700"
      >
        {formatTabs.map((tab) => {
          const isActive = activeFormat === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              data-testid={`format-tab-${tab.id}`}
              onClick={() => onSwitchFormat(tab.id)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                isActive
                  ? 'bg-white dark:bg-slate-900 text-brand-800 dark:text-brand-300 shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {tab.icon}
              <span>{tab.label}</span>
              {tab.id !== 'work' && tab.hasContent && (
                <span
                  className="w-1.5 h-1.5 rounded-full bg-brand-600 dark:bg-brand-400 shrink-0"
                  title={`${tab.label} criado neste projeto`}
                  aria-hidden="true"
                />
              )}
            </button>
          );
        })}
      </div>
    ) : null;

  return (
    <section
      aria-label="Editor de texto"
      className="flex-1 min-w-0 h-full flex flex-col bg-surface"
    >
      {/* Barra do painel: seletor de formato no topo da área do editor, ditado por voz e controles */}
      {!isCompact ? (
        <div className="min-h-10 shrink-0 border-b border-slate-200 bg-slate-50 px-3 py-1 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
          <div className="flex items-center gap-2 min-w-0">
            {formatSwitcher ?? (
              <div className="flex items-center gap-1.5 min-w-0">
                <FileEdit className="w-3.5 h-3.5 text-brand-700 shrink-0" aria-hidden="true" />
                <span className="font-medium truncate">Texto</span>
              </div>
            )}
            {!isVariantEmpty && (
              <span className="text-slate-500 shrink-0 hidden xl:inline">
                • {blocks.length} blocos
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            {!isVariantEmpty && dictationControls}
            <PaneWindowControls
              label="Texto"
              isMaximized={isMaximized}
              onMaximize={onMaximize}
              onRestore={onRestoreLayout}
              onMinimize={onMinimize}
              minimizeIcon={<Minus className="w-4 h-4" />}
            />
          </div>
        </div>
      ) : (
        (formatSwitcher ||
          (!isVariantEmpty &&
            (dictation.isSupported || dictation.isRecording || Boolean(dictation.lastSession)))) && (
          <div className="min-h-10 shrink-0 border-b border-slate-200 bg-slate-50 px-2.5 py-1.5 flex items-center justify-between gap-2 text-xs">
            <div className="min-w-0 overflow-x-auto">{formatSwitcher}</div>
            {!isVariantEmpty && dictationControls}
          </div>
        )
      )}

      <div
        className={`@container flex-1 min-h-0 overflow-y-auto flex justify-center ${isCompact ? 'px-4 py-4' : 'py-8 pl-24 pr-6 @3xl:pl-28 @3xl:pr-14'
          }`}
      >
        <p className="sr-only" role="status" aria-live="polite">
          {moveAnnouncement}
        </p>
        <div
          className={`w-full ${
            isFullWidth || isCompact ? 'max-w-5xl' : 'max-w-2xl'
          } space-y-2 sm:space-y-3 pb-28 transition-all duration-200`}
        >
          {/* Banner de Modo Somente Leitura (RDJ-03.11) */}
          {readOnly && (
            <div
              role="status"
              data-testid="readonly-banner"
              className="mb-4 p-3 rounded-xl border border-amber-200 bg-amber-50/90 dark:bg-amber-950/40 dark:border-amber-800/60 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900 dark:text-amber-200"
            >
              <span>
                <strong>Modo somente leitura</strong> — você pode visualizar e exportar o PDF deste
                trabalho, mas não pode editá-lo diretamente.
              </span>
              {onMakeCopy && (
                <button
                  type="button"
                  onClick={onMakeCopy}
                  className="px-3 py-1.5 rounded-lg bg-amber-700 hover:bg-amber-800 text-white font-semibold transition-colors shrink-0"
                >
                  Fazer uma cópia editável
                </button>
              )}
            </div>
          )}

          {/* Estado inicial quando Defesa ou Pôster ainda não foi criado neste projeto */}
          {isVariantEmpty && (activeFormat === 'defense' || activeFormat === 'poster') && (
            <div
              data-testid={`empty-format-${activeFormat}`}
              className="my-6 p-6 sm:p-8 rounded-2xl border border-brand-200/80 dark:border-brand-800/60 bg-gradient-to-br from-brand-50/60 to-white dark:from-brand-950/30 dark:to-slate-900 text-center space-y-4"
            >
              <div className="w-12 h-12 rounded-2xl bg-brand-100 dark:bg-brand-900/60 text-brand-700 dark:text-brand-300 flex items-center justify-center mx-auto">
                {activeFormat === 'defense' ? (
                  <Presentation className="w-6 h-6" />
                ) : (
                  <LayoutTemplate className="w-6 h-6" />
                )}
              </div>
              <div className="space-y-1.5 max-w-md mx-auto">
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  {activeFormat === 'defense'
                    ? 'Slides de Defesa deste projeto'
                    : 'Pôster Científico A0 deste projeto'}
                </h3>
                <p className="text-sm text-slate-600 dark:text-slate-300">
                  {activeFormat === 'defense'
                    ? 'Gere uma apresentação 16:9 com capa, seções, figuras e referências sem criar um projeto separado. Título, autor, instituição e referências continuam sincronizados com o Trabalho.'
                    : 'Gere um pôster científico A0 em 3 colunas com síntese das seções e principais figuras dentro deste mesmo projeto. Metadados e referências continuam sincronizados com o Trabalho.'}
                </p>
              </div>
              {!readOnly && onGenerateFormatVariant && (
                <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
                  <button
                    type="button"
                    data-testid={`generate-${activeFormat}-from-work-button`}
                    onClick={() => onGenerateFormatVariant(activeFormat, 'from_work')}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-brand-700 hover:bg-brand-800 text-white text-sm font-semibold shadow-sm transition-colors"
                  >
                    <Sparkles className="w-4 h-4" />
                    <span>
                      {activeFormat === 'defense'
                        ? 'Gerar slides a partir do trabalho'
                        : 'Gerar pôster a partir do trabalho'}
                    </span>
                  </button>
                  <button
                    type="button"
                    data-testid={`generate-${activeFormat}-blank-button`}
                    onClick={() => onGenerateFormatVariant(activeFormat, 'blank')}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-sm font-medium transition-colors"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Começar em branco</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Barra Contextual de Apresentação de Defesa (RDJ-09.2, RDJ-09.3, RDJ-09.4, RDJ-09.5) */}
          {isPresentation && !isVariantEmpty && (
            <div className="mb-4 p-3 rounded-xl border border-brand-200 bg-brand-50/60 flex flex-col gap-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-brand-700 text-white text-xs font-bold uppercase tracking-wide shrink-0">
                    <Presentation className="w-3.5 h-3.5" />
                    <span>{slideCount} Slides (+ Capa)</span>
                  </span>
                  {!supportsUnifiedFormats && (sourceProjectName || sourceProject?.name) && (
                    <span
                      data-testid="generated-from-banner"
                      className="text-xs text-brand-900 truncate flex items-center gap-1"
                    >
                      <span>
                        Gerado a partir de{' '}
                        <strong className="font-semibold">
                          {sourceProject?.name || sourceProjectName}
                        </strong>
                      </span>
                      {sourceProject && onOpenSourceProject && (
                        <button
                          type="button"
                          onClick={() => onOpenSourceProject(sourceProject)}
                          className="inline-flex items-center gap-0.5 text-brand-700 hover:underline font-semibold ml-1"
                          title="Abrir trabalho acadêmico de origem"
                        >
                          <span>Abrir origem</span>
                          <ArrowUpRight className="w-3 h-3" />
                        </button>
                      )}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {onChangePresentationSettings && (
                    <>
                      <div className="inline-flex items-center gap-1 bg-white border border-brand-200 rounded-lg px-2 py-1 text-xs">
                        <Palette className="w-3 h-3 text-brand-700 shrink-0" />
                        <select
                          aria-label="Tema dos slides"
                          value={presentationTheme}
                          onChange={(e) =>
                            onChangePresentationSettings({
                              presentationTheme: e.target.value as PresentationTheme,
                            })
                          }
                          className="bg-transparent font-medium text-slate-700 focus:outline-none cursor-pointer"
                        >
                          <option value="institucional">Tema Institucional</option>
                          <option value="sobrio">Tema Sóbrio</option>
                          <option value="dark">Tema Escuro</option>
                        </select>
                      </div>

                      <div className="inline-flex items-center gap-1 bg-white border border-brand-200 rounded-lg px-2 py-1 text-xs">
                        <select
                          aria-label="Proporção dos slides"
                          value={presentationAspectRatio}
                          onChange={(e) =>
                            onChangePresentationSettings({
                              presentationAspectRatio: e.target.value as PresentationAspectRatio,
                            })
                          }
                          className="bg-transparent font-semibold text-slate-700 focus:outline-none cursor-pointer"
                        >
                          <option value="16:9">16:9 (Widescreen)</option>
                          <option value="4:3">4:3 (Tradicional)</option>
                        </select>
                      </div>
                    </>
                  )}

                  {(sourceProject || sourceProjectName) && (
                    <button
                      type="button"
                      onClick={() => setIsSourceFigurePickerOpen(true)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-brand-300 hover:bg-brand-100 text-brand-800 text-xs font-semibold transition-colors"
                    >
                      <ImageIcon className="w-3.5 h-3.5 text-brand-700" />
                      <span>Inserir figura do trabalho</span>
                    </button>
                  )}

                  {supportsUnifiedFormats && !readOnly && onGenerateFormatVariant && (
                    <button
                      type="button"
                      onClick={() => handleRegenerateFromWork('defense')}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 text-xs font-medium transition-colors"
                      title="Regerar os slides a partir do texto atual do Trabalho"
                    >
                      <RefreshCw className="w-3 h-3 text-brand-700" />
                      <span>Atualizar do trabalho</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={addNewSlide}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-brand-700 hover:bg-brand-800 text-white text-xs font-semibold shadow-xs transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Novo Slide</span>
                  </button>
                </div>
              </div>
              <p className="text-xs text-brand-800">
                Cada título <strong>Slide N (H1)</strong> inicia um novo slide no PDF. Reordene blocos
                arrastando pela lateral ou digite <kbd className="px-1 py-0.5 bg-white border rounded font-mono">/</kbd> para inserir tópicos, figuras, tabelas ou equações.
              </p>
            </div>
          )}

          {/* Barra Contextual de Pôster A0 quando unificado ao projeto */}
          {isPoster && supportsUnifiedFormats && !isVariantEmpty && (
            <div className="mb-4 p-3 rounded-xl border border-brand-200 bg-brand-50/60 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-brand-700 text-white text-xs font-bold uppercase tracking-wide shrink-0">
                  <LayoutTemplate className="w-3.5 h-3.5" />
                  <span>Pôster A0</span>
                </span>
                <span className="text-xs text-brand-900">
                  Vinculado ao Trabalho (título, autores, instituição e referências sincronizados)
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {sourceProject && (
                  <button
                    type="button"
                    onClick={() => setIsSourceFigurePickerOpen(true)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-brand-300 hover:bg-brand-100 text-brand-800 text-xs font-semibold transition-colors"
                  >
                    <ImageIcon className="w-3.5 h-3.5 text-brand-700" />
                    <span>Inserir figura do trabalho</span>
                  </button>
                )}
                {!readOnly && onGenerateFormatVariant && (
                  <button
                    type="button"
                    onClick={() => handleRegenerateFromWork('poster')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 text-xs font-medium transition-colors"
                    title="Regerar o pôster a partir do texto atual do Trabalho"
                  >
                    <RefreshCw className="w-3 h-3 text-brand-700" />
                    <span>Atualizar do trabalho</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Banner de Origem para Pôster A0 gerado em 1 clique (projetos legados avulsos) */}
          {!isPresentation && !supportsUnifiedFormats && (sourceProjectName || sourceProject?.name) && (
            <div
              data-testid="generated-from-banner"
              className="mb-3 px-3 py-2 rounded-xl border border-brand-200 bg-brand-50/50 text-xs text-brand-900 flex items-center justify-between gap-2"
            >
              <span>
                Gerado a partir de{' '}
                <strong className="font-semibold">
                  {sourceProject?.name || sourceProjectName}
                </strong>
              </span>
              {sourceProject && onOpenSourceProject && (
                <button
                  type="button"
                  onClick={() => onOpenSourceProject(sourceProject)}
                  className="inline-flex items-center gap-1 text-brand-700 hover:underline font-semibold"
                >
                  <span>Abrir trabalho de origem</span>
                  <ArrowUpRight className="w-3 h-3" />
                </button>
              )}
            </div>
          )}

          {blocks.map((block, blockIndex) => {
            const activeCollab = activeCollaborators.find((c) => c.activeBlockId === block.id);
            return (
              <div
                key={block.id}
                data-block-id={block.id}
                onFocus={() => {
                  setFocusedBlockId(block.id);
                  onFocusBlock?.(block.id);
                }}
                onKeyDown={(e) => {
                  // Alternativa ao arrastar: Ctrl/Cmd + Shift + ↑/↓ move o bloco
                  if (
                    (e.ctrlKey || e.metaKey) &&
                    e.shiftKey &&
                    (e.key === 'ArrowUp' || e.key === 'ArrowDown')
                  ) {
                    e.preventDefault();
                    moveBlock(block.id, e.key === 'ArrowUp' ? -1 : 1);
                  }
                }}
                onDragOver={(e) => {
                  if (!draggedBlockId || draggedBlockId === block.id) return;
                  e.preventDefault();
                  setDragOverBlockId(block.id);
                }}
                onDragLeave={() => {
                  if (dragOverBlockId === block.id) setDragOverBlockId(null);
                }}
                onDrop={(e) => {
                  if (!draggedBlockId) return;
                  e.preventDefault();
                  onChangeBlocks(reorderBlocks(blocks, draggedBlockId, block.id));
                  setDraggedBlockId(null);
                  setDragOverBlockId(null);
                }}
                className={`group relative rounded-lg transition-all hover:bg-slate-50/80 dark:hover:bg-slate-900/50 ${
                  isCompact
                    ? 'flex flex-col px-1 py-1.5'
                    : 'flex items-start gap-2.5 -ml-24 pl-24 pr-3 py-1.5'
                } ${draggedBlockId === block.id ? 'opacity-40' : ''} ${
                  dragOverBlockId === block.id ? 'border-t-2 border-brand-500 bg-brand-50/30' : ''
                } ${activeCollab ? 'ring-1 ring-brand-400/80 bg-brand-50/15' : ''}`}
              >
                {/* Badge Flutuante do Colaborador Ativo no Bloco */}
                {activeCollab && (
                  <div
                    className="absolute -top-2.5 right-3 z-10 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold bg-brand-100 text-brand-800 border border-brand-300 shadow-xs animate-in fade-in zoom-in-95 duration-150"
                    title={`${activeCollab.name} (${activeCollab.email}) está editando este bloco`}
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-brand-500 animate-pulse" />
                    <span>{activeCollab.name.split(' ')[0]} está aqui</span>
                  </div>
                )}

                <BlockControlsGutter
                  blockId={block.id}
                  isMenuOpen={activeMenuBlockId === block.id}
                  isCompact={isCompact}
                  isActive={focusedBlockId === block.id || activeMenuBlockId === block.id}
                  canDelete={blocks.length > 1}
                  canMoveUp={blockIndex > 0}
                  canMoveDown={blockIndex < blocks.length - 1}
                  onMoveUp={(id) => moveBlock(id, -1)}
                  onMoveDown={(id) => moveBlock(id, 1)}
                  onAddBelow={(id) => addBlock(id)}
                  onToggleMenu={(id) => {
                    setActiveMenuBlockId(activeMenuBlockId === id ? null : id);
                    setMenuSearch('');
                  }}
                  onRemove={removeBlock}
                  onDragStart={(id) => setDraggedBlockId(id)}
                  onDragEnd={() => {
                    setDraggedBlockId(null);
                    setDragOverBlockId(null);
                  }}
                />

                {activeMenuBlockId === block.id && (
                  <SlashCommandMenu
                    blockId={block.id}
                    searchQuery={menuSearch}
                    templateType={templateType}
                    onChangeSearch={setMenuSearch}
                    onClose={() => setActiveMenuBlockId(null)}
                    onSelect={handleSelectSlashOption}
                    onMoveUp={blockIndex > 0 ? () => moveBlock(block.id, -1) : undefined}
                    onMoveDown={
                      blockIndex < blocks.length - 1 ? () => moveBlock(block.id, 1) : undefined
                    }
                  />
                )}

                {/* Conteúdo do bloco */}
                <div className="flex-1 min-w-0 w-full">{renderBlockContent(block)}</div>
              </div>
            );
          })}

          {/* Botão para adicionar bloco no final */}
          {!isVariantEmpty && (
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  addBlock(blocks[blocks.length - 1]?.id ?? '', isPresentation ? 'bullet' : 'paragraph')
                }
                className="flex items-center gap-1.5 text-xs text-slate-500 hover:text-brand-600 py-2 px-3 rounded-md hover:bg-slate-50 transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{isPresentation ? 'Adicionar tópico ao slide' : 'Adicionar parágrafo'}</span>
              </button>

              {isPresentation && (
                <button
                  type="button"
                  onClick={addNewSlide}
                  className="flex items-center gap-1.5 text-xs font-semibold text-brand-700 hover:text-brand-800 py-2 px-3 rounded-md bg-brand-50 hover:bg-brand-100 transition-colors"
                >
                  <Presentation className="w-3.5 h-3.5" />
                  <span>Adicionar Slide</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      <SourceFigurePickerModal
        isOpen={isSourceFigurePickerOpen}
        onClose={() => setIsSourceFigurePickerOpen(false)}
        sourceProject={sourceProject ?? null}
        sourceProjectName={sourceProjectName}
        onInsertVisualBlock={handleInsertVisualFromSource}
      />

      <DictationPrivacyModal
        isOpen={dictation.isPrivacyModalOpen}
        onClose={dictation.closePrivacyModal}
        onConfirm={dictation.confirmPrivacyAndStart}
      />
      <DictationUnsupportedModal
        isOpen={dictation.isUnsupportedModalOpen}
        onClose={dictation.closeUnsupportedModal}
      />
      <DictationErrorModal
        error={dictation.dictationError}
        onClose={dictation.clearDictationError}
      />
      <DictationAiSetupModal
        isOpen={dictation.isAiSetupModalOpen}
        existingConfig={dictation.aiConfig}
        onClose={dictation.closeAiSetupModal}
        onSaved={dictation.handleAiConfigSaved}
      />
      <DictationFormalizeModal
        proposal={dictation.formalizeProposal}
        onAccept={dictation.handleAcceptFormalization}
        onReject={dictation.handleRejectFormalization}
      />
      <AiOnboardingModal
        isOpen={isAiOnboardingOpen}
        onClose={() => setIsAiOnboardingOpen(false)}
      />
    </section>
  );
};
