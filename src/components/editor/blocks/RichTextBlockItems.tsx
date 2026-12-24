import React from 'react';
import type * as Y from 'yjs';
import { MessageSquareQuote, Quote } from 'lucide-react';
import { AcademicReference, Block, BlockType, CitationFormat } from '@/types/document';
import { RichTextInput } from '../../RichTextInput';

interface RichTextBlockItemsProps {
  block: Block;
  ydoc?: Y.Doc | null;
  readOnly?: boolean;
  references: AcademicReference[];
  refIndexMap: Map<string, number>;
  citationStyle: 'uppercase' | 'titlecase';
  citationFormat?: CitationFormat;
  autoFocus: boolean;
  openCitationTrigger: number;
  interimDictationText?: string;
  onTriggerDictation?: (blockId: string) => void;
  onOpenNewReferenceModal?: () => void;
  onUpdateContent: (id: string, content: string) => void;
  onUpdateMeta: (id: string, meta: NonNullable<Block['meta']>) => void;
  onAddBlock: (afterId: string, type: BlockType) => void;
  onRemoveBlock: (id: string) => void;
  onChangeBlockType: (id: string, type: BlockType) => void;
  onOpenSlashMenu: (id: string) => void;
}

export const RichTextBlockItems = React.memo<RichTextBlockItemsProps>(({
  block,
  ydoc = null,
  readOnly = false,
  references,
  refIndexMap,
  citationStyle,
  citationFormat,
  autoFocus,
  openCitationTrigger,
  interimDictationText,
  onTriggerDictation,
  onOpenNewReferenceModal,
  onUpdateContent,
  onUpdateMeta,
  onAddBlock,
  onRemoveBlock,
  onChangeBlockType,
  onOpenSlashMenu,
}) => {
  if (block.type === 'paragraph') {
    return (
      <RichTextInput
        blockId={block.id}
        value={block.content}
        ydoc={ydoc}
        readOnly={readOnly}
        references={references}
        refIndexMap={refIndexMap}
        citationStyle={citationStyle}
        citationFormat={citationFormat}
        autoFocus={autoFocus}
        openCitationTrigger={openCitationTrigger}
        interimDictationText={interimDictationText}
        onTriggerDictation={onTriggerDictation ? () => onTriggerDictation(block.id) : undefined}
        onOpenNewReferenceModal={onOpenNewReferenceModal}
        onChange={(html) => onUpdateContent(block.id, html)}
        onEnter={() => onAddBlock(block.id, 'paragraph')}
        onBackspaceEmpty={() => onRemoveBlock(block.id)}
        onSlashCommand={() => onOpenSlashMenu(block.id)}
        placeholder='Escreva aqui. Use "/" para blocos ABNT, "@" para citar ou selecione o texto para formatar.'
        className="text-sm leading-relaxed text-slate-800"
      />
    );
  }

  if (block.type === 'bullet') {
    return (
      <div className="flex items-start gap-2.5 pl-2">
        <span className="w-1.5 h-1.5 rounded-full bg-slate-500 mt-2 shrink-0" />
        <RichTextInput
          blockId={block.id}
          value={block.content}
          ydoc={ydoc}
          readOnly={readOnly}
          references={references}
          refIndexMap={refIndexMap}
          citationStyle={citationStyle}
          citationFormat={citationFormat}
          autoFocus={autoFocus}
          interimDictationText={interimDictationText}
          onTriggerDictation={onTriggerDictation ? () => onTriggerDictation(block.id) : undefined}
          onOpenNewReferenceModal={onOpenNewReferenceModal}
          onChange={(html) => onUpdateContent(block.id, html)}
          onEnter={() => onAddBlock(block.id, 'bullet')}
          onBackspaceEmpty={() => onChangeBlockType(block.id, 'paragraph')}
          placeholder="Item de lista..."
          className="text-sm leading-relaxed text-slate-800"
        />
      </div>
    );
  }

  if (block.type === 'numbered') {
    return (
      <div className="flex items-start gap-2.5 pl-2">
        <span className="text-xs font-bold text-slate-500 mt-1 shrink-0">1.</span>
        <RichTextInput
          blockId={block.id}
          value={block.content}
          ydoc={ydoc}
          readOnly={readOnly}
          references={references}
          refIndexMap={refIndexMap}
          citationStyle={citationStyle}
          citationFormat={citationFormat}
          autoFocus={autoFocus}
          interimDictationText={interimDictationText}
          onTriggerDictation={onTriggerDictation ? () => onTriggerDictation(block.id) : undefined}
          onOpenNewReferenceModal={onOpenNewReferenceModal}
          onChange={(html) => onUpdateContent(block.id, html)}
          onEnter={() => onAddBlock(block.id, 'numbered')}
          onBackspaceEmpty={() => onChangeBlockType(block.id, 'paragraph')}
          placeholder="Item numerado..."
          className="text-sm leading-relaxed text-slate-800"
        />
      </div>
    );
  }

  if (block.type === 'quote_long') {
    return (
      <div className="border-l-4 border-brand-500 bg-slate-50/90 p-3 sm:p-3.5 rounded-r-lg ml-0 sm:ml-8 text-xs text-slate-700 space-y-2">
        <div className="flex items-center justify-between text-brand-700 font-semibold">
          <span className="flex items-center gap-1.5">
            <Quote className="w-3.5 h-3.5" />
            Citação Direta Longa
          </span>
        </div>
        <RichTextInput
          blockId={block.id}
          value={block.content}
          ydoc={ydoc}
          readOnly={readOnly}
          references={references}
          refIndexMap={refIndexMap}
          citationStyle={citationStyle}
          citationFormat={citationFormat}
          autoFocus={autoFocus}
          interimDictationText={interimDictationText}
          onTriggerDictation={onTriggerDictation ? () => onTriggerDictation(block.id) : undefined}
          onOpenNewReferenceModal={onOpenNewReferenceModal}
          onChange={(html) => onUpdateContent(block.id, html)}
          onEnter={() => onAddBlock(block.id, 'paragraph')}
          placeholder="Digite ou cole o trecho de mais de 3 linhas (sem aspas)..."
          className="text-xs leading-normal text-slate-700"
        />
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 border-t border-slate-200/70">
          <input
            type="text"
            autoComplete="off"
            data-1p-ignore="true"
            data-lpignore="true"
            data-bwignore="true"
            data-form-type="other"
            value={block.meta?.author || ''}
            onChange={(e) => onUpdateMeta(block.id, { author: e.target.value })}
            placeholder="Autor (ex: SILVA)"
            aria-label="Autor da citação"
            className="px-2 py-1 text-xs bg-white border border-slate-200 rounded focus:outline-none focus:border-brand-600"
          />
          <input
            type="text"
            autoComplete="off"
            data-1p-ignore="true"
            data-lpignore="true"
            data-bwignore="true"
            data-form-type="other"
            value={block.meta?.year || ''}
            onChange={(e) => onUpdateMeta(block.id, { year: e.target.value })}
            placeholder="Ano (ex: 2024)"
            aria-label="Ano da citação"
            className="px-2 py-1 text-xs bg-white border border-slate-200 rounded focus:outline-none focus:border-brand-600"
          />
          <input
            type="text"
            autoComplete="off"
            data-1p-ignore="true"
            data-lpignore="true"
            data-bwignore="true"
            data-form-type="other"
            value={block.meta?.page || ''}
            onChange={(e) => onUpdateMeta(block.id, { page: e.target.value })}
            placeholder="Página (ex: 42)"
            aria-label="Página da citação"
            className="px-2 py-1 text-xs bg-white border border-slate-200 rounded focus:outline-none focus:border-brand-600"
          />
        </div>
      </div>
    );
  }

  return (
    <div className="flex items-start gap-2 bg-amber-50/70 border border-amber-200/80 rounded-lg p-2.5 text-xs">
      <MessageSquareQuote className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
      <div className="flex-1">
        <span className="text-xs font-bold uppercase text-amber-700 block mb-0.5">
          Nota de Rodapé
        </span>
        <RichTextInput
          blockId={block.id}
          value={block.content}
          ydoc={ydoc}
          readOnly={readOnly}
          references={references}
          refIndexMap={refIndexMap}
          citationStyle={citationStyle}
          citationFormat={citationFormat}
          autoFocus={autoFocus}
          interimDictationText={interimDictationText}
          onTriggerDictation={onTriggerDictation ? () => onTriggerDictation(block.id) : undefined}
          onOpenNewReferenceModal={onOpenNewReferenceModal}
          onChange={(html) => onUpdateContent(block.id, html)}
          onEnter={() => onAddBlock(block.id, 'paragraph')}
          placeholder="Texto explicativo que aparecerá no rodapé da página..."
          className="text-xs text-slate-700"
        />
      </div>
    </div>
  );
});
RichTextBlockItems.displayName = 'RichTextBlockItems';
