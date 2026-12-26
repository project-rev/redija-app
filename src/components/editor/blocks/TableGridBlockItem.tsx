import React, { useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Combine,
  LayoutGrid,
  SlidersHorizontal,
  Split,
  Table as TableIcon,
  Trash2,
} from 'lucide-react';
import {
  Block,
  BlockCaptionPosition,
  HorizontalAlign,
  TableFontSizeScale,
  TableMergeRange,
} from '@/types/document';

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
  const colAligns = block.meta?.tableColAligns ?? [];
  const colWidths = block.meta?.tableColWidths ?? [];
  const merges = block.meta?.tableMerges ?? [];
  const fontScale: TableFontSizeScale = block.meta?.tableFontSizeScale ?? 100;
  const isLandscape = Boolean(block.meta?.tableLandscape);
  const hideSource = Boolean(block.meta?.hideSource);
  const captionPos: BlockCaptionPosition = block.meta?.captionPosition ?? 'inherit';

  const [activeCell, setActiveCell] = useState<ActiveTableCell>(null);
  const [showAdvanced, setShowAdvanced] = useState(false);

  const getColAlign = (cIdx: number): HorizontalAlign => colAligns[cIdx] ?? 'left';
  const getColWidth = (cIdx: number): number => colWidths[cIdx] ?? 1;

  const cycleColAlign = (cIdx: number) => {
    const order: HorizontalAlign[] = ['left', 'center', 'right'];
    const cur = getColAlign(cIdx);
    const nextAlign = order[(order.indexOf(cur) + 1) % order.length];
    const nextAligns = headers.map((_, i) => (i === cIdx ? nextAlign : getColAlign(i)));
    onUpdateMeta(block.id, { tableColAligns: nextAligns });
  };

  const cycleColWidth = (cIdx: number) => {
    const steps = [1, 1.5, 2, 3];
    const cur = getColWidth(cIdx);
    const idx = steps.indexOf(cur);
    const nextW = steps[(idx + 1) % steps.length];
    const nextWidths = headers.map((_, i) => (i === cIdx ? nextW : getColWidth(i)));
    onUpdateMeta(block.id, { tableColWidths: nextWidths });
  };

  const handleDeleteColumn = (cIdx: number) => {
    if (headers.length <= 1) return;
    const nextHeaders = headers.filter((_, i) => i !== cIdx);
    const nextRows = rows.map((r) => r.filter((_, i) => i !== cIdx));
    const nextAligns = headers.map((_, i) => getColAlign(i)).filter((_, i) => i !== cIdx);
    const nextWidths = headers.map((_, i) => getColWidth(i)).filter((_, i) => i !== cIdx);
    onUpdateMeta(block.id, {
      headers: nextHeaders,
      rows: nextRows,
      tableColAligns: nextAligns,
      tableColWidths: nextWidths,
      tableMerges: undefined,
    });
    setActiveCell(null);
  };

  const handleDeleteRow = (rIdx: number) => {
    if (rows.length <= 1) return;
    const nextRows = rows.filter((_, i) => i !== rIdx);
    onUpdateMeta(block.id, {
      rows: nextRows,
      tableMerges: undefined,
    });
    setActiveCell(null);
  };

  // Mapa de células mescladas para visualização e edição
  const coveredSet = new Set<string>();
  const originMap = new Map<string, TableMergeRange>();
  for (const m of merges) {
    originMap.set(`${m.row}:${m.col}`, m);
    for (let dr = 0; dr < m.rowspan; dr++) {
      for (let dc = 0; dc < m.colspan; dc++) {
        if (dr === 0 && dc === 0) continue;
        coveredSet.add(`${m.row + dr}:${m.col + dc}`);
      }
    }
  }

  const activeCoords =
    activeCell?.kind === 'header'
      ? { row: -1, col: activeCell.cIdx }
      : activeCell?.kind === 'cell'
        ? { row: activeCell.rIdx, col: activeCell.cIdx }
        : null;

  const activeMerge = activeCoords
    ? originMap.get(`${activeCoords.row}:${activeCoords.col}`)
    : undefined;

  const handleMergeRight = () => {
    if (!activeCoords) return;
    const { row, col } = activeCoords;
    const cur = originMap.get(`${row}:${col}`);
    const curColspan = cur?.colspan ?? 1;
    const curRowspan = cur?.rowspan ?? 1;
    if (col + curColspan >= headers.length) return;
    const nextRange: TableMergeRange = {
      row,
      col,
      rowspan: curRowspan,
      colspan: curColspan + 1,
    };
    const filtered = merges.filter(
      (m) =>
        !(m.row === row && m.col === col) &&
        !(m.row >= row && m.row < row + curRowspan && m.col === col + curColspan),
    );
    onUpdateMeta(block.id, { tableMerges: [...filtered, nextRange] });
  };

  const handleMergeDown = () => {
    if (!activeCoords || activeCoords.row < 0) return;
    const { row, col } = activeCoords;
    const cur = originMap.get(`${row}:${col}`);
    const curColspan = cur?.colspan ?? 1;
    const curRowspan = cur?.rowspan ?? 1;
    if (row + curRowspan >= rows.length) return;
    const nextRange: TableMergeRange = {
      row,
      col,
      rowspan: curRowspan + 1,
      colspan: curColspan,
    };
    const filtered = merges.filter(
      (m) =>
        !(m.row === row && m.col === col) &&
        !(m.row === row + curRowspan && m.col >= col && m.col < col + curColspan),
    );
    onUpdateMeta(block.id, { tableMerges: [...filtered, nextRange] });
  };

  const handleUnmergeActive = () => {
    if (!activeCoords) return;
    const next = merges.filter(
      (m) => !(m.row === activeCoords.row && m.col === activeCoords.col),
    );
    onUpdateMeta(block.id, { tableMerges: next.length > 0 ? next : undefined });
  };

  const alignClass = (a: HorizontalAlign) =>
    a === 'center' ? 'text-center' : a === 'right' ? 'text-right' : 'text-left';

  const AlignIcon = ({ align }: { align: HorizontalAlign }) =>
    align === 'center' ? (
      <AlignCenter className="w-3 h-3" />
    ) : align === 'right' ? (
      <AlignRight className="w-3 h-3" />
    ) : (
      <AlignLeft className="w-3 h-3" />
    );

  return (
    <div className="border border-slate-200 rounded-xl p-4 bg-slate-50/70 space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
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
        <div className="flex flex-wrap items-center gap-1.5">
          {activeCoords && (
            <>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={handleMergeRight}
                title="Mesclar célula selecionada com a da direita"
                className="inline-flex items-center gap-1 px-2 py-1 bg-white border border-slate-200 rounded hover:bg-slate-100 text-xs text-slate-700"
              >
                <Combine className="w-3 h-3" />
                Mesclar →
              </button>
              {activeCoords.row >= 0 && (
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={handleMergeDown}
                  title="Mesclar célula selecionada com a de baixo"
                  className="inline-flex items-center gap-1 px-2 py-1 bg-white border border-slate-200 rounded hover:bg-slate-100 text-xs text-slate-700"
                >
                  <Combine className="w-3 h-3" />
                  Mesclar ↓
                </button>
              )}
              {activeMerge && (
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={handleUnmergeActive}
                  title="Desfazer mesclagem desta célula"
                  className="inline-flex items-center gap-1 px-2 py-1 bg-amber-50 border border-amber-200 rounded hover:bg-amber-100 text-xs text-amber-800"
                >
                  <Split className="w-3 h-3" />
                  Desmesclar
                </button>
              )}
            </>
          )}

          <button
            type="button"
            onClick={() => setShowAdvanced((v) => !v)}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded border text-xs font-medium ${
              showAdvanced
                ? 'bg-brand-50 border-brand-300 text-brand-800'
                : 'bg-white border-slate-200 hover:bg-slate-100 text-slate-700'
            }`}
            title="Fonte reduzida, página em paisagem, legenda e fonte"
          >
            <SlidersHorizontal className="w-3 h-3" />
            Ajustes
          </button>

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

      {/* Painel de Ajustes Avançados da Tabela/Quadro */}
      {showAdvanced && (
        <div className="p-2.5 rounded-lg bg-white border border-slate-200 grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-0.5">
              Tamanho da fonte na tabela
            </label>
            <select
              value={fontScale}
              onChange={(e) =>
                onUpdateMeta(block.id, {
                  tableFontSizeScale: Number(e.target.value) as TableFontSizeScale,
                })
              }
              className="w-full px-2 py-1 text-xs bg-slate-50 border border-slate-200 rounded"
            >
              <option value={100}>100% (Normal)</option>
              <option value={90}>90% (Compacta)</option>
              <option value={80}>80% (Reduzida — tabelas largas)</option>
              <option value={75}>75% (Muito densa)</option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-0.5">
              Posição da legenda
            </label>
            <select
              value={captionPos}
              onChange={(e) =>
                onUpdateMeta(block.id, {
                  captionPosition: e.target.value as BlockCaptionPosition,
                })
              }
              className="w-full px-2 py-1 text-xs bg-slate-50 border border-slate-200 rounded"
            >
              <option value="inherit">Padrão do modelo</option>
              <option value="top">Acima (ABNT)</option>
              <option value="bottom">Abaixo</option>
            </select>
          </div>

          <div className="flex flex-col justify-center gap-1.5">
            <label className="flex items-center gap-1.5 text-[11px] text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={isLandscape}
                onChange={(e) => onUpdateMeta(block.id, { tableLandscape: e.target.checked })}
                className="rounded text-brand-700"
              />
              <span>Página em modo Paisagem (horizontal)</span>
            </label>
            <label className="flex items-center gap-1.5 text-[11px] text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={hideSource}
                onChange={(e) => onUpdateMeta(block.id, { hideSource: e.target.checked })}
                className="rounded text-brand-700"
              />
              <span>Ocultar linha &quot;Fonte:&quot;</span>
            </label>
          </div>
        </div>
      )}

      <input
        type="text"
        autoComplete="off"
        data-1p-ignore="true"
        data-lpignore="true"
        data-bwignore="true"
        data-form-type="other"
        value={block.meta?.caption || ''}
        onChange={(e) => onUpdateMeta(block.id, { caption: e.target.value })}
        placeholder={block.type === 'box' ? 'Título do Quadro (acima)' : 'Título da Tabela (acima)'}
        className="w-full text-xs px-2.5 py-1.5 bg-white border border-slate-200 rounded-md focus:outline-none focus:border-brand-600"
      />

      <div className="overflow-x-auto bg-white rounded-lg border border-slate-200">
        <table className="w-full border-collapse text-xs">
          <thead>
            {/* Barra de controle por coluna (alinhamento, largura, excluir) */}
            <tr className="bg-slate-50 border-b border-slate-200 text-[10px] text-slate-500">
              {headers.map((_, cIdx) => (
                <th
                  key={`ctrl-${cIdx}`}
                  className="px-1.5 py-1 border-r last:border-r-0 border-slate-200 font-normal"
                >
                  <div className="flex items-center justify-between gap-1">
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => cycleColAlign(cIdx)}
                        title={`Alinhamento da coluna ${cIdx + 1}: ${getColAlign(cIdx)} (clique para alternar)`}
                        className="p-0.5 rounded hover:bg-slate-200 text-slate-600"
                      >
                        <AlignIcon align={getColAlign(cIdx)} />
                      </button>
                      <button
                        type="button"
                        onClick={() => cycleColWidth(cIdx)}
                        title={`Peso de largura da coluna ${cIdx + 1} (clique para alternar)`}
                        className="px-1 rounded bg-white border border-slate-200 hover:bg-slate-100 text-[10px] font-mono text-slate-600"
                      >
                        {getColWidth(cIdx)}×
                      </button>
                    </div>
                    {headers.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleDeleteColumn(cIdx)}
                        title={`Excluir coluna ${cIdx + 1}`}
                        aria-label={`Excluir coluna ${cIdx + 1}`}
                        className="p-0.5 rounded text-slate-400 hover:text-red-600 hover:bg-red-50"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </th>
              ))}
              {rows.length > 1 && <th className="w-7 bg-slate-50" />}
            </tr>

            <tr className="bg-slate-100 border-b border-slate-300">
              {headers.map((h, cIdx) => {
                if (coveredSet.has(`-1:${cIdx}`)) return null;
                const merge = originMap.get(`-1:${cIdx}`);
                const isEditing = activeCell?.kind === 'header' && activeCell.cIdx === cIdx;
                return (
                  <th
                    key={cIdx}
                    colSpan={merge?.colspan ?? 1}
                    className={`p-1.5 border-r last:border-r-0 border-slate-200 ${alignClass(getColAlign(cIdx))}`}
                  >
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
                        className={`w-full font-bold bg-transparent focus:outline-none ${alignClass(getColAlign(cIdx))}`}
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
              {rows.length > 1 && <th className="w-7 bg-slate-100" />}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, rIdx) => (
              <tr key={rIdx} className="border-b last:border-b-0 border-slate-200 group">
                {headers.map((_, cIdx) => {
                  if (coveredSet.has(`${rIdx}:${cIdx}`)) return null;
                  const merge = originMap.get(`${rIdx}:${cIdx}`);
                  const isEditing =
                    activeCell?.kind === 'cell' &&
                    activeCell.rIdx === rIdx &&
                    activeCell.cIdx === cIdx;
                  const cellValue = row[cIdx] ?? '';
                  return (
                    <td
                      key={cIdx}
                      colSpan={merge?.colspan ?? 1}
                      rowSpan={merge?.rowspan ?? 1}
                      className={`p-1.5 border-r last:border-r-0 border-slate-200 ${alignClass(getColAlign(cIdx))}`}
                    >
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
                          aria-label={`Célula linha ${rIdx + 1}, coluna ${cIdx + 1}`}
                          placeholder="..."
                          className={`w-full bg-transparent focus:outline-none ${alignClass(getColAlign(cIdx))}`}
                        />
                      ) : (
                        <div
                          tabIndex={0}
                          onClick={() => setActiveCell({ kind: 'cell', rIdx, cIdx })}
                          onFocus={() => setActiveCell({ kind: 'cell', rIdx, cIdx })}
                          className="w-full min-h-[1.25rem] cursor-text focus:outline-none"
                        >
                          {cellValue || <span className="text-slate-300 select-none">...</span>}
                        </div>
                      )}
                    </td>
                  );
                })}
                {rows.length > 1 && (
                  <td className="w-7 p-1 text-center border-l border-slate-100">
                    <button
                      type="button"
                      tabIndex={-1}
                      onClick={() => handleDeleteRow(rIdx)}
                      title={`Excluir linha ${rIdx + 1}`}
                      aria-label={`Excluir linha ${rIdx + 1}`}
                      className="p-0.5 rounded text-slate-300 group-hover:text-red-500 hover:bg-red-50 transition-colors"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {!hideSource && (
        <input
          type="text"
          autoComplete="off"
          data-1p-ignore="true"
          data-lpignore="true"
          data-bwignore="true"
          data-form-type="other"
          value={block.meta?.source || ''}
          onChange={(e) => onUpdateMeta(block.id, { source: e.target.value })}
          placeholder="Fonte: Dados da pesquisa (2026)"
          className="w-full text-xs px-2.5 py-1.5 bg-white border border-slate-200 rounded-md focus:outline-none focus:border-brand-600"
        />
      )}
    </div>
  );
});
TableGridBlockItem.displayName = 'TableGridBlockItem';
