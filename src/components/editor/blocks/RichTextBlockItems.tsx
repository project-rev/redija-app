import React from 'react';
import type * as Y from 'yjs';
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  IndentDecrease,
  IndentIncrease,
  MessageSquareQuote,
  Quote,
} from 'lucide-react';
import {
  AcademicReference,
  Block,
  BlockAlignment,
  BlockType,
  CitationFormat,
  ListMarkerStyle,
} from '@/types/document';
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
  onSplitBlock?: (id: string, beforeHtml: string, afterHtml: string, nextType?: BlockType) => void;
  onMergeWithPrevious?: (id: string, remainingHtml: string) => void;
  onNavigateBlock?: (id: string, direction: 'up' | 'down') => void;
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
  onSplitBlock,
  onMergeWithPrevious,
  onNavigateBlock,
}) => {
  if (block.type === 'paragraph') {
    const currentAlign: BlockAlignment = block.meta?.textAlign ?? 'inherit';
    const alignTextClass =
      currentAlign === 'center'
        ? 'text-center'
        : currentAlign === 'right'
          ? 'text-right'
          : currentAlign === 'justify'
            ? 'text-justify'
            : 'text-left';

    return (
      <div className="group/para relative">
        {!readOnly && (
          <div className="opacity-0 group-hover/para:opacity-100 focus-within:opacity-100 transition-opacity absolute -top-6 right-0 z-10 flex items-center gap-0.5 bg-white/95 border border-slate-200 rounded-md px-1 py-0.5 shadow-xs">
            {(
              [
                { id: 'left', icon: AlignLeft, label: 'Alinhar à esquerda' },
                { id: 'center', icon: AlignCenter, label: 'Centralizar parágrafo' },
                { id: 'right', icon: AlignRight, label: 'Alinhar à direita' },
                { id: 'justify', icon: AlignJustify, label: 'Justificar parágrafo' },
              ] as const
            ).map(({ id, icon: Icon, label }) => (
              <button
                key={id}
                type="button"
                onClick={() =>
                  onUpdateMeta(block.id, {
                    textAlign: currentAlign === id ? 'inherit' : id,
                  })
                }
                title={currentAlign === id ? `${label} (ativo — clique para restaurar padrão)` : label}
                aria-label={label}
                className={`p-0.5 rounded ${
                  currentAlign === id
                    ? 'bg-brand-100 text-brand-800'
                    : 'text-slate-400 hover:text-slate-700 hover:bg-slate-100'
                }`}
              >
                <Icon className="w-3 h-3" />
              </button>
            ))}
          </div>
        )}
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
          onSplitBlock={
            onSplitBlock
              ? (beforeHtml, afterHtml) => onSplitBlock(block.id, beforeHtml, afterHtml, 'paragraph')
              : undefined
          }
          onMergeWithPrevious={
            onMergeWithPrevious
              ? (remainingHtml) => onMergeWithPrevious(block.id, remainingHtml)
              : undefined
          }
          onNavigateBlock={
            onNavigateBlock ? (dir) => onNavigateBlock(block.id, dir) : undefined
          }
          placeholder='Escreva aqui. Use "/" para blocos ABNT, "@" para citar ou selecione o texto para formatar.'
          className={`text-sm leading-relaxed text-slate-800 ${alignTextClass}`}
        />
      </div>
    );
  }

  if (block.type === 'bullet') {
    const level = block.meta?.listLevel ?? 0;
    const marker: ListMarkerStyle = block.meta?.listMarker ?? 'default';
    const paddingClass = level === 2 ? 'pl-12' : level === 1 ? 'pl-7' : 'pl-2';
    return (
      <div className={`group/list relative flex items-start gap-2.5 ${paddingClass}`}>
        {marker === 'dash' ? (
          <span className="text-xs font-semibold text-slate-500 mt-0.5 shrink-0">—</span>
        ) : (
          <span className="w-1.5 h-1.5 rounded-full bg-slate-500 mt-2 shrink-0" />
        )}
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
        {!readOnly && (
          <div className="opacity-0 group-hover/list:opacity-100 focus-within:opacity-100 transition-opacity flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              disabled={level <= 0}
              onClick={() =>
                onUpdateMeta(block.id, { listLevel: Math.max(0, level - 1) as 0 | 1 | 2 })
              }
              title="Diminuir recuo do item"
              className="p-0.5 rounded text-slate-400 hover:text-slate-700 hover:bg-slate-100 disabled:opacity-30"
            >
              <IndentDecrease className="w-3 h-3" />
            </button>
            <button
              type="button"
              disabled={level >= 2}
              onClick={() =>
                onUpdateMeta(block.id, { listLevel: Math.min(2, level + 1) as 0 | 1 | 2 })
              }
              title="Aumentar recuo (sub-item)"
              className="p-0.5 rounded text-slate-400 hover:text-slate-700 hover:bg-slate-100 disabled:opacity-30"
            >
              <IndentIncrease className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() =>
                onUpdateMeta(block.id, {
                  listMarker: marker === 'dash' ? 'default' : 'dash',
                })
              }
              title={marker === 'dash' ? 'Trocar para marcador ponto (•)' : 'Trocar para travessão ABNT (—)'}
              className="px-1 py-0.5 text-[10px] font-mono rounded border border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
            >
              {marker === 'dash' ? '—' : '•'}
            </button>
          </div>
        )}
      </div>
    );
  }

  if (block.type === 'numbered') {
    const level = block.meta?.listLevel ?? 0;
    const marker: ListMarkerStyle = block.meta?.listMarker ?? 'default';
    const paddingClass = level === 2 ? 'pl-12' : level === 1 ? 'pl-7' : 'pl-2';
    const markerLabel = marker === 'alpha_paren' ? 'a)' : marker === 'roman' ? 'i.' : '1.';
    const cycleMarker = () => {
      const order: ListMarkerStyle[] = ['default', 'alpha_paren', 'roman'];
      const next = order[(order.indexOf(marker) + 1) % order.length];
      onUpdateMeta(block.id, { listMarker: next });
    };
    return (
      <div className={`group/list relative flex items-start gap-2.5 ${paddingClass}`}>
        <span className="text-xs font-bold text-slate-500 mt-1 shrink-0">{markerLabel}</span>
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
        {!readOnly && (
          <div className="opacity-0 group-hover/list:opacity-100 focus-within:opacity-100 transition-opacity flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              disabled={level <= 0}
              onClick={() =>
                onUpdateMeta(block.id, { listLevel: Math.max(0, level - 1) as 0 | 1 | 2 })
              }
              title="Diminuir recuo do item"
              className="p-0.5 rounded text-slate-400 hover:text-slate-700 hover:bg-slate-100 disabled:opacity-30"
            >
              <IndentDecrease className="w-3 h-3" />
            </button>
            <button
              type="button"
              disabled={level >= 2}
              onClick={() =>
                onUpdateMeta(block.id, { listLevel: Math.min(2, level + 1) as 0 | 1 | 2 })
              }
              title="Aumentar recuo (sub-item)"
              className="p-0.5 rounded text-slate-400 hover:text-slate-700 hover:bg-slate-100 disabled:opacity-30"
            >
              <IndentIncrease className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={cycleMarker}
              title="Alternar estilo: 1. / a) Alínea ABNT / i. Romano"
              className="px-1 py-0.5 text-[10px] font-mono rounded border border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
            >
              {markerLabel}
            </button>
          </div>
        )}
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
