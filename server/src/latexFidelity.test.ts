import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  collectIncludedTexTexts,
  countSourceStructures,
  extractAcronyms,
  inlineEnvironmentInputs,
  normalizeAbntexEnvironments,
  usedLocalPackages,
} from './convert.ts';

describe('LaTeX fidelity helpers', () => {
  it('desembrulha \\centering{...}, \\resizebox e limpa opções do lstlisting', () => {
    const src = [
      '\\centering{\\footnotesize Fonte: Elaborado pelo autor.}',
      '\\resizebox{\\textwidth}{!}{\\begin{tabular}{ll} A & B \\end{tabular}}',
      '\\begin{lstlisting}[basicstyle=\\ttfamily, language=Python, literate={∈}{{$\\in$}}1]',
      'x = 1',
      '\\end{lstlisting}',
    ].join('\n');

    const out = normalizeAbntexEnvironments(src);
    assert.match(out, /\{\\footnotesize Fonte: Elaborado pelo autor\.\}/);
    assert.doesNotMatch(out, /\\centering\s*\{/);
    assert.doesNotMatch(out, /\\resizebox/);
    assert.match(out, /\\begin\{lstlisting\}\[language=Python\]/);
    assert.doesNotMatch(out, /literate=/);
  });

  it('expande \\input dentro de simbolos e epigrafe', () => {
    const files: Record<string, string> = {
      'editar/simbolos.tex': '\\item[$\\Delta W$] Atualização de pesos',
      'editar/epigrafe.tex': "``Frase marcante.''\n(Autor)",
    };
    const main = [
      '\\begin{simbolos}\\input{./editar/simbolos}\\end{simbolos}',
      '\\begin{epigrafe}\\vspace*{\\fill}\\begin{flushright}\\textit{\\begin{minipage}{.8\\textwidth}\\input{./editar/epigrafe}\\end{minipage}}\\end{flushright}\\end{epigrafe}',
    ].join('\n');

    const out = inlineEnvironmentInputs(main, 'monografia.tex', (f) => files[f]);
    assert.match(out, /\\item\[\$\\Delta W\$\] Atualização de pesos/);
    assert.match(out, /Frase marcante/);
    assert.doesNotMatch(out, /\\begin\{minipage\}/);
  });

  it('coleta apenas arquivos .tex efetivamente incluídos (ignora órfãos/comentados)', () => {
    const files: Record<string, string> = {
      'main.tex': '\\input{caps/cap1}\n%\\input{caps/morto}',
      'caps/cap1.tex': '\\begin{table}\\begin{tabular}{c}1\\end{tabular}\\end{table}\n\\newacronym{uneb}{UNEB}{Universidade do Estado da Bahia}',
      'caps/morto.tex': '\\begin{table}\\begin{tabular}{c}2\\end{tabular}\\end{table}',
    };
    const included = collectIncludedTexTexts('main.tex', (f) => files[f]);
    assert.equal(included.length, 2);
    const stats = countSourceStructures(included);
    assert.equal(stats.tables, 1);
    assert.equal(stats.acronyms, 1);
    assert.deepEqual(extractAcronyms(included), ['UNEB: Universidade do Estado da Bahia']);
  });

  it('detecta pacotes .sty locais usados no documento principal', () => {
    const used = usedLocalPackages(
      '\\usepackage{./nao_editar/config/cchetex}\n\\usepackage{graphicx}',
      ['monografia.tex', 'nao_editar/config/cchetex.sty'],
    );
    assert.deepEqual([...used], ['cchetex']);
  });
});
