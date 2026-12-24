import React, { useState } from 'react';
import { LayoutGrid, Table as TableIcon } from 'lucide-react';
import { Block } from '@/types/document';

interface TableGridBlockItemProps {
  block: Block;
  onUpdateMeta: (id: string, meta: NonNullable<Block['meta']>) => void;
}

type ActiveTableCell =
  | { kind: 'header'; cIdx: number }
  | { kind: 'cell'; rIdx: number; cIdx: number }
  | null;

export const TableGridBlockItem = React.memo<TableGridBlockItemProps>(({ block, onUpdateMeta }) => {
  const headers = block.meta?.headers ?? ['Coluna 1', 'Coluna 2'];
  const rows = block.meta?.rows ?? [['', '']];
  const [activeCell, setActiveCell] = useState<ActiveTableCell>(null);

  return (
    <div className="border border-slate-200 rounded-xl p-4 bg-slate-50/70 space-y-3 text-xs">
      <div className="flex items-center justify-between">
        <span className="font-semibold text-slate-700 flex items-center gap-1.5">
          {block.type === 'box' ? (
            <>
              <LayoutGrid className="w-3.5 h-3.5 text-teal-600" />
              Quadro
            </>
          ) : (
            <>
              <TableIcon className="w-3.5 h-3.5 text-purple-600" />
              Tabela
            </>
          )}
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              const nextHeaders = [...headers, `Coluna ${headers.length + 1}`];
              const nextRows = rows.map((r) => [...r, '']);
              onUpdateMeta(block.id, { headers: nextHeaders, rows: nextRows });
            }}
            className="px-2 py-1 bg-white border border-slate-200 rounded hover:bg-slate-100 text-xs"
          >
            + Coluna
          </button>
          <button
            type="button"
            onClick={() => {
              const nextRows = [...rows, Array(headers.length).fill('')];
              onUpdateMeta(block.id, { headers, rows: nextRows });
            }}
            className="px-2 py-1 bg-white border border-slate-200 rounded hover:bg-slate-100 text-xs"
          >
            + Linha
          </button>
        </div>
      </div>

      <input
        type="text"
        autoComplete="off"
        data-1p-ignore="true"
        data-lpignore="true"
        data-bwignore="true"
        data-form-type="other"
        value={block.meta?.caption || ''}
        onChange={(e) => onUpdateMeta(block.id, { caption: e.target.value })}
        placeholder="Título da Tabela (acima)"
        className="w-full text-xs px-2.5 py-1.5 bg-white border border-slate-200 rounded-md focus:outline-none focus:border-brand-600"
      />

      <div className="overflow-x-auto bg-white rounded-lg border border-slate-200">
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr className="bg-slate-100 border-b border-slate-300">
              {headers.map((h, cIdx) => {
                const isEditing = activeCell?.kind === 'header' && activeCell.cIdx === cIdx;
                return (
                  <th key={cIdx} className="p-1.5 border-r last:border-r-0 border-slate-200 text-left">
                    {isEditing ? (
                      <input
                        type="text"
                        autoFocus
                        autoComplete="off"
                        data-1p-ignore="true"
                        data-lpignore="true"
                        data-bwignore="true"
                        data-form-type="other"
                        value={h}
                        onChange={(e) => {
                          const nextHeaders = [...headers];
                          nextHeaders[cIdx] = e.target.value;
                          onUpdateMeta(block.id, { headers: nextHeaders });
                        }}
                        onBlur={() => setActiveCell(null)}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') {
                            e.currentTarget.blur();
                          }
                        }}
                        className="w-full font-bold bg-transparent focus:outline-none"
                      />
                    ) : (
                      <div
                        tabIndex={0}
                        onClick={() => setActiveCell({ kind: 'header', cIdx })}
                        onFocus={() => setActiveCell({ kind: 'header', cIdx })}
                        className="w-full min-h-[1.25rem] font-bold cursor-text focus:outline-none"
                      >
                        {h || <span className="text-slate-400 font-normal select-none">Coluna</span>}
                      </div>
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, rIdx) => (
              <tr key={rIdx} className="border-b last:border-b-0 border-slate-200">
                {headers.map((_, cIdx) => {
                  const isEditing =
                    activeCell?.kind === 'cell' &&
                    activeCell.rIdx === rIdx &&
                    activeCell.cIdx === cIdx;
                  const cellValue = row[cIdx] ?? '';
                  return (
                    <td key={cIdx} className="p-1.5 border-r last:border-r-0 border-slate-200">
                      {isEditing ? (
                        <input
                          type="text"
                          autoFocus
                          autoComplete="off"
                          data-1p-ignore="true"
                          data-lpignore="true"
                          data-bwignore="true"
                          data-form-type="other"
                          value={cellValue}
                          onChange={(e) => {
                            const nextRows = rows.map((r) => [...r]);
                            nextRows[rIdx][cIdx] = e.target.value;
                            onUpdateMeta(block.id, { rows: nextRows });
                          }}
                          onBlur={() => setActiveCell(null)}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') {
                              e.currentTarget.blur();
                            }
                          }}
                          placeholder="..."
                          className="w-full bg-transparent focus:outline-none"
                        />
                      ) : (
                        <div
                          tabIndex={0}
                          onClick={() => setActiveCell({ kind: 'cell', rIdx, cIdx })}
                          onFocus={() => setActiveCell({ kind: 'cell', rIdx, cIdx })}
                          className="w-full min-h-[1.25rem] cursor-text focus:outline-none"
                        >
                          {cellValue || <span className="text-slate-400 select-none">...</span>}
                        </div>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <input
        type="text"
        autoComplete="off"
        data-1p-ignore="true"
        data-lpignore="true"
        data-bwignore="true"
        data-form-type="other"
        value={block.meta?.source || ''}
        onChange={(e) => onUpdateMeta(block.id, { source: e.target.value })}
        placeholder="Fonte da Tabela (abaixo)"
        className="w-full text-xs px-2.5 py-1.5 bg-white border border-slate-200 rounded-md focus:outline-none focus:border-brand-600"
      />
    </div>
  );
});
TableGridBlockItem.displayName = 'TableGridBlockItem';
