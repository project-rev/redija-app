import React from 'react';
import { Code2, Scissors, Sigma, Terminal } from 'lucide-react';
import { Block } from '@/types/document';

const EQUATION_SNIPPETS = [
  { label: 'Fração (a/b)', snippet: '(a) / (b) ' },
  { label: 'Potência (x²)', snippet: 'x^2 ' },
  { label: 'Índice (x₁)', snippet: 'x_1 ' },
  { label: 'Raiz √x', snippet: 'sqrt(x) ' },
  { label: 'Somatório ∑', snippet: 'sum_(i=1)^n ' },
  { label: 'Integral ∫', snippet: 'integral_a^b ' },
  { label: 'Limite', snippet: 'lim_(x -> oo) ' },
  { label: 'Matriz 2×2', snippet: 'mat(a, b; c, d) ' },
  { label: 'α', snippet: 'alpha ' },
  { label: 'β', snippet: 'beta ' },
  { label: 'Δ', snippet: 'Delta ' },
  { label: 'π', snippet: 'pi ' },
  { label: '≠', snippet: '!= ' },
  { label: '≤', snippet: '<= ' },
  { label: '≥', snippet: '>= ' },
  { label: '≈', snippet: 'approx ' },
];

const CODE_LANGUAGES = [
  { value: 'python', label: 'Python' },
  { value: 'javascript', label: 'JavaScript' },
  { value: 'typescript', label: 'TypeScript' },
  { value: 'sql', label: 'SQL' },
  { value: 'c', label: 'C' },
  { value: 'cpp', label: 'C++' },
  { value: 'csharp', label: 'C#' },
  { value: 'java', label: 'Java' },
  { value: 'rust', label: 'Rust' },
  { value: 'go', label: 'Go' },
  { value: 'r', label: 'R' },
  { value: 'matlab', label: 'MATLAB' },
  { value: 'julia', label: 'Julia' },
  { value: 'php', label: 'PHP' },
  { value: 'kotlin', label: 'Kotlin' },
  { value: 'swift', label: 'Swift' },
  { value: 'bash', label: 'Bash / Shell' },
  { value: 'html', label: 'HTML' },
  { value: 'css', label: 'CSS' },
  { value: 'json', label: 'JSON' },
  { value: 'yaml', label: 'YAML' },
  { value: 'xml', label: 'XML' },
  { value: 'latex', label: 'LaTeX' },
  { value: 'typst', label: 'Typst' },
  { value: 'dockerfile', label: 'Dockerfile' },
  { value: 'txt', label: 'Pseudocódigo / Texto' },
];

interface CodeAndMathBlockItemsProps {
  block: Block;
  autoFocus: boolean;
  onUpdateContent: (id: string, content: string) => void;
  onUpdateMeta: (id: string, meta: NonNullable<Block['meta']>) => void;
}

export const CodeAndMathBlockItems = React.memo<CodeAndMathBlockItemsProps>(({
  block,
  autoFocus,
  onUpdateContent,
  onUpdateMeta,
}) => {
  if (block.type === 'equation') {
    const isNumbered = block.meta?.equationNumbered !== false;
    return (
      <div className="border border-indigo-200 rounded-xl p-4 bg-indigo-50/30 space-y-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold text-indigo-900 flex items-center gap-1.5">
            <Sigma className="w-4 h-4 text-indigo-600" />
            Equação Matemática
          </span>
          <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer bg-white px-2 py-1 rounded border border-indigo-200">
            <input
              type="checkbox"
              checked={isNumbered}
              onChange={(e) => onUpdateMeta(block.id, { equationNumbered: e.target.checked })}
              className="rounded text-indigo-600"
            />
            <span>Numerar equação (1)</span>
          </label>
        </div>

        {/* Barra Visual de Símbolos e Estruturas Matemáticas */}
        <div className="flex flex-wrap gap-1 bg-white p-2 rounded-lg border border-slate-200">
          {EQUATION_SNIPPETS.map((btn) => (
            <button
              key={btn.label}
              type="button"
              onClick={() => onUpdateContent(block.id, `${block.content}${btn.snippet}`)}
              className="px-2 py-1 text-xs font-mono bg-slate-50 hover:bg-indigo-100 text-slate-800 rounded border border-slate-200 transition-colors"
            >
              {btn.label}
            </button>
          ))}
        </div>

        <input
          type="text"
          autoComplete="off"
          spellCheck={false}
          data-1p-ignore="true"
          data-lpignore="true"
          data-bwignore="true"
          data-form-type="other"
          value={block.content}
          autoFocus={autoFocus}
          onChange={(e) => onUpdateContent(block.id, e.target.value)}
          placeholder="Ex: f(x) = sum_(i=1)^n (x_i - mu)^2 / sigma^2"
          className="w-full font-mono text-xs px-3 py-2 bg-white border border-slate-200 rounded-md focus:outline-none focus:border-indigo-600"
        />
      </div>
    );
  }

  if (block.type === 'code') {
    const lineNumbers = Boolean(block.meta?.codeLineNumbers);
    const labelPrefix = block.meta?.codeLabelPrefix ?? 'Algoritmo';
    const hideSource = Boolean(block.meta?.hideSource);
    return (
      <div className="border border-sky-200 rounded-xl p-4 bg-slate-50/80 space-y-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold text-slate-800 flex items-center gap-1.5">
            <Code2 className="w-4 h-4 text-sky-600" />
            Bloco de Código-Fonte / Algoritmo
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Linguagem do código"
              value={block.meta?.language || 'python'}
              onChange={(e) => onUpdateMeta(block.id, { language: e.target.value })}
              className="px-2 py-1 text-xs bg-white border border-slate-200 rounded focus:outline-none focus:border-sky-600"
            >
              {CODE_LANGUAGES.map((lang) => (
                <option key={lang.value} value={lang.value}>
                  {lang.label}
                </option>
              ))}
            </select>

            <select
              aria-label="Prefixo do rótulo do código"
              value={labelPrefix}
              onChange={(e) => onUpdateMeta(block.id, { codeLabelPrefix: e.target.value })}
              title="Prefixo exibido antes do título do código"
              className="px-2 py-1 text-xs bg-white border border-slate-200 rounded focus:outline-none focus:border-sky-600"
            >
              <option value="Algoritmo">Rótulo: Algoritmo</option>
              <option value="Código">Rótulo: Código</option>
              <option value="Listagem">Rótulo: Listagem</option>
              <option value="Quadro">Rótulo: Quadro</option>
              <option value="none">Sem prefixo</option>
            </select>

            <label className="inline-flex items-center gap-1 text-xs text-slate-700 cursor-pointer bg-white px-2 py-1 rounded border border-slate-200">
              <input
                type="checkbox"
                checked={lineNumbers}
                onChange={(e) => onUpdateMeta(block.id, { codeLineNumbers: e.target.checked })}
                className="rounded text-sky-600"
              />
              <span>Nº linhas</span>
            </label>

            <label className="inline-flex items-center gap-1 text-xs text-slate-700 cursor-pointer bg-white px-2 py-1 rounded border border-slate-200">
              <input
                type="checkbox"
                checked={hideSource}
                onChange={(e) => onUpdateMeta(block.id, { hideSource: e.target.checked })}
                className="rounded text-sky-600"
              />
              <span>Ocultar fonte</span>
            </label>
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
          placeholder="Título do Algoritmo / Código (ex: Cálculo da regressão linear)"
          className="w-full text-xs px-2.5 py-1.5 bg-white border border-slate-200 rounded-md focus:outline-none focus:border-sky-600"
        />

        <textarea
          rows={5}
          autoComplete="off"
          spellCheck={false}
          data-1p-ignore="true"
          data-lpignore="true"
          data-bwignore="true"
          data-form-type="other"
          value={block.content}
          autoFocus={autoFocus}
          onChange={(e) => onUpdateContent(block.id, e.target.value)}
          placeholder="Cole ou digite o código-fonte aqui..."
          className="w-full font-mono text-xs p-3 bg-slate-900 text-slate-100 rounded-lg focus:outline-none leading-relaxed"
        />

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
            placeholder="Fonte (ex: Elaborado pelo autor)"
            className="w-full text-xs px-2.5 py-1.5 bg-white border border-slate-200 rounded-md focus:outline-none focus:border-sky-600"
          />
        )}
      </div>
    );
  }

  if (block.type === 'raw_typst') {
    return (
      <div className="border border-amber-300 rounded-xl p-3.5 bg-amber-50/40 space-y-2 text-xs">
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold text-amber-900 flex items-center gap-1.5">
            <Terminal className="w-4 h-4 text-amber-600" />
            Bloco Typst Avançado
          </span>
          <span className="text-xs text-amber-800 bg-amber-100/80 border border-amber-200 px-2 py-0.5 rounded font-medium">
            Código Typst direto (sem escape automático)
          </span>
        </div>
        <textarea
          rows={4}
          autoComplete="off"
          spellCheck={false}
          data-1p-ignore="true"
          data-lpignore="true"
          data-bwignore="true"
          data-form-type="other"
          value={block.content}
          autoFocus={autoFocus}
          onChange={(e) => onUpdateContent(block.id, e.target.value)}
          placeholder="#rect(fill: luma(245), inset: 10pt, radius: 4pt)[Conteúdo Typst livre]"
          className="w-full font-mono text-xs p-3 bg-slate-900 text-slate-100 rounded-lg focus:outline-none leading-relaxed"
        />
      </div>
    );
  }

  return (
    <div className="my-2 flex items-center gap-3 text-xs text-slate-500 select-none">
      <div className="flex-1 border-t border-dashed border-slate-300" />
      <span className="flex items-center gap-1 font-medium uppercase tracking-wider">
        <Scissors className="w-3 h-3" /> Quebra de Página A4
      </span>
      <div className="flex-1 border-t border-dashed border-slate-300" />
    </div>
  );
});
CodeAndMathBlockItems.displayName = 'CodeAndMathBlockItems';
