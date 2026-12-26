import React from 'react';
import type * as Y from 'yjs';
import {
  AcademicReference,
  Block,
  BlockType,
  CitationFormat,
  ProjectTemplateType,
} from '@/types/document';
import { CollaboratorPresence } from '@/core/collaboration/yjsCollabProvider';
import { SlashCommandType } from './blockHelpers';
import { BlockControlsGutter } from './BlockControlsGutter';
import { SlashCommandMenu } from './SlashCommandMenu';
import { HeadingBlockItem } from './blocks/HeadingBlockItem';
import { RichTextBlockItems } from './blocks/RichTextBlockItems';
import { CodeAndMathBlockItems } from './blocks/CodeAndMathBlockItems';
import {
  ImageBlockItem,
  type FileImageAdvisoryEntry,
  type ImageOptimizationFeedback,
} from './blocks/ImageBlockItem';
import { TableGridBlockItem } from './blocks/TableGridBlockItem';

export interface EditorBlockRowProps {
  block: Block;
  sectionNumber?: string;
  isPresentation: boolean;
  isCompact: boolean;
  isFocused: boolean;
  isMenuOpen: boolean;
  menuSearch: string;
  templateType?: ProjectTemplateType;
  canDelete: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  isDragged: boolean;
  isDragOver: boolean;
  isAnyBlockDragging: boolean;
  activeCollab?: CollaboratorPresence;
  collabYDoc: Y.Doc | null;
  readOnly: boolean;
  references: AcademicReference[];
  refIndexMap: Map<string, number>;
  citationStyle: 'uppercase' | 'titlecase';
  citationFormat?: CitationFormat;
  openCitationTrigger: number;
  interimDictationText: string;
  totalProjectImageBytes: number;
  imageError?: string | null;
  imageFileAdvisories?: FileImageAdvisoryEntry[];
  optimizingImageId?: string | null;
  imageOptimizationFeedback?: ImageOptimizationFeedback | null;
  onFocusRow: (blockId: string) => void;
  onMoveBlock: (blockId: string, direction: -1 | 1) => void;
  onMoveUp: (blockId: string) => void;
  onMoveDown: (blockId: string) => void;
  onAddBelow: (blockId: string) => void;
  onAddParagraphBelow: (afterId: string) => void;
  onAddBlock: (afterId: string, type?: BlockType) => void;
  onToggleMenu: (blockId: string) => void;
  onOpenSlashMenu: (blockId: string) => void;
  onChangeMenuSearch: (q: string) => void;
  onCloseMenu: () => void;
  onSelectSlashOption: (id: string, type: SlashCommandType) => void;
  onRemoveBlock: (id: string) => void;
  onChangeBlockType: (id: string, type: BlockType) => void;
  onUpdateContent: (id: string, content: string) => void;
  onUpdateMeta: (id: string, meta: NonNullable<Block['meta']>) => void;
  onSplitBlock?: (id: string, beforeHtml: string, afterHtml: string, nextType?: BlockType) => void;
  onMergeWithPrevious?: (id: string, remainingHtml: string) => void;
  onNavigateBlock?: (id: string, direction: 'up' | 'down') => void;
  onUploadImage: (blockId: string, file: File) => void;
  onUploadImages: (blockId: string, files: File[], replaceIndex?: number) => void;
  onRemoveSubImage: (blockId: string, index: number) => void;
  onClearImage: (blockId: string) => void;
  onOptimizeImage?: (blockId: string, imageId: string) => void;
  onDismissFileAdvisory?: (blockId: string, imageId: string) => void;
  onDismissOptimizationFeedback?: (blockId: string) => void;
  onTriggerDictation: (blockId: string) => void;
  onOpenReferenceModal?: () => void;
  onDragStart: (blockId: string) => void;
  onDragEnd: () => void;
  onDragOverBlock: (blockId: string, e: React.DragEvent<HTMLDivElement>) => void;
  onDragLeaveBlock: (blockId: string) => void;
  onDropOnBlock: (blockId: string, e: React.DragEvent<HTMLDivElement>) => void;
  onLocateInPdf?: (blockId: string) => void;
}

export const EditorBlockRow = React.memo<EditorBlockRowProps>(({
  block,
  sectionNumber,
  isPresentation,
  isCompact,
  isFocused,
  isMenuOpen,
  menuSearch,
  templateType,
  canDelete,
  canMoveUp,
  canMoveDown,
  isDragged,
  isDragOver,
  isAnyBlockDragging,
  activeCollab,
  collabYDoc,
  readOnly,
  references,
  refIndexMap,
  citationStyle,
  citationFormat,
  openCitationTrigger,
  interimDictationText,
  totalProjectImageBytes,
  imageError,
  imageFileAdvisories,
  optimizingImageId,
  imageOptimizationFeedback,
  onFocusRow,
  onMoveBlock,
  onMoveUp,
  onMoveDown,
  onAddBelow,
  onAddParagraphBelow,
  onAddBlock,
  onToggleMenu,
  onOpenSlashMenu,
  onChangeMenuSearch,
  onCloseMenu,
  onSelectSlashOption,
  onRemoveBlock,
  onChangeBlockType,
  onUpdateContent,
  onUpdateMeta,
  onSplitBlock,
  onMergeWithPrevious,
  onNavigateBlock,
  onUploadImage,
  onUploadImages,
  onRemoveSubImage,
  onClearImage,
  onOptimizeImage,
  onDismissFileAdvisory,
  onDismissOptimizationFeedback,
  onTriggerDictation,
  onOpenReferenceModal,
  onDragStart,
  onDragEnd,
  onDragOverBlock,
  onDragLeaveBlock,
  onDropOnBlock,
  onLocateInPdf,
}) => {
  const renderBlockContent = () => {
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
          sectionNumber={sectionNumber}
          isPresentation={isPresentation}
          autoFocus={isFocused}
          onUpdateContent={onUpdateContent}
          onAddParagraphBelow={onAddParagraphBelow}
          onRemoveBlock={onRemoveBlock}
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
          autoFocus={isFocused}
          openCitationTrigger={openCitationTrigger}
          interimDictationText={interimDictationText}
          onTriggerDictation={onTriggerDictation}
          onOpenNewReferenceModal={onOpenReferenceModal}
          onUpdateContent={onUpdateContent}
          onUpdateMeta={onUpdateMeta}
          onAddBlock={onAddBlock}
          onRemoveBlock={onRemoveBlock}
          onChangeBlockType={onChangeBlockType}
          onOpenSlashMenu={onOpenSlashMenu}
          onSplitBlock={onSplitBlock}
          onMergeWithPrevious={onMergeWithPrevious}
          onNavigateBlock={onNavigateBlock}
        />
      );
    }

    if (block.type === 'image') {
      return (
        <ImageBlockItem
          block={block}
          totalProjectImageBytes={totalProjectImageBytes}
          imageError={imageError}
          fileAdvisories={imageFileAdvisories}
          optimizingImageId={optimizingImageId}
          optimizationFeedback={imageOptimizationFeedback}
          isBlockReorderDragging={isAnyBlockDragging}
          onUpdateMeta={onUpdateMeta}
          onUploadImage={onUploadImage}
          onUploadImages={onUploadImages}
          onRemoveSubImage={onRemoveSubImage}
          onClearImage={onClearImage}
          onOptimizeImage={onOptimizeImage}
          onDismissFileAdvisory={onDismissFileAdvisory}
          onDismissOptimizationFeedback={onDismissOptimizationFeedback}
        />
      );
    }

    if (block.type === 'table' || block.type === 'box') {
      return <TableGridBlockItem block={block} onUpdateMeta={onUpdateMeta} />;
    }

    return (
      <CodeAndMathBlockItems
        block={block}
        autoFocus={isFocused}
        onUpdateContent={onUpdateContent}
        onUpdateMeta={onUpdateMeta}
      />
    );
  };

  const canContainOffscreen = !isFocused && !isMenuOpen && !isDragged && !isDragOver;

  return (
    <div
      data-block-id={block.id}
      onFocus={() => onFocusRow(block.id)}
      onKeyDown={(e) => {
        // Alternativa ao arrastar: Ctrl/Cmd + Shift + ↑/↓ move o bloco
        if (
          (e.ctrlKey || e.metaKey) &&
          e.shiftKey &&
          (e.key === 'ArrowUp' || e.key === 'ArrowDown')
        ) {
          e.preventDefault();
          onMoveBlock(block.id, e.key === 'ArrowUp' ? -1 : 1);
          return;
        }
        // Alt + P: localizar este bloco na prévia do PDF
        if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'p' && onLocateInPdf) {
          e.preventDefault();
          onLocateInPdf(block.id);
        }
      }}
      onDragOver={(e) => onDragOverBlock(block.id, e)}
      onDragLeave={() => onDragLeaveBlock(block.id)}
      onDrop={(e) => onDropOnBlock(block.id, e)}
      className={`group relative rounded-lg transition-colors hover:bg-surface-muted/80 dark:hover:bg-slate-900/50 ${
        canContainOffscreen ? 'rdj-offscreen-block' : ''
      } ${
        isCompact
          ? 'flex flex-col px-1 py-1.5'
          : 'flex items-start gap-2.5 -ml-24 pl-24 pr-3 py-1.5'
      } ${isDragged ? 'opacity-40' : ''} ${
        isDragOver ? 'border-t-2 border-brand-500 bg-brand-50/30' : ''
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
        isMenuOpen={isMenuOpen}
        isCompact={isCompact}
        isActive={isFocused || isMenuOpen}
        canDelete={canDelete}
        canMoveUp={canMoveUp}
        canMoveDown={canMoveDown}
        onMoveUp={onMoveUp}
        onMoveDown={onMoveDown}
        onAddBelow={onAddBelow}
        onToggleMenu={onToggleMenu}
        onRemove={onRemoveBlock}
        onLocateInPdf={onLocateInPdf}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
      />

      {isMenuOpen && (
        <SlashCommandMenu
          blockId={block.id}
          searchQuery={menuSearch}
          templateType={templateType}
          onChangeSearch={onChangeMenuSearch}
          onClose={onCloseMenu}
          onSelect={onSelectSlashOption}
          onMoveUp={canMoveUp ? () => onMoveBlock(block.id, -1) : undefined}
          onMoveDown={canMoveDown ? () => onMoveBlock(block.id, 1) : undefined}
        />
      )}

      {/* Conteúdo do bloco */}
      <div className="flex-1 min-w-0 w-full">{renderBlockContent()}</div>
    </div>
  );
});
EditorBlockRow.displayName = 'EditorBlockRow';
