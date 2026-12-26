import { execFile } from 'node:child_process';
import { chmod, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { config } from './config.ts';
import { runPandoc } from './pandoc.ts';
import { findUnsafeLatexIncludes, findUnsafeTypstIncludes, resolveInside } from './pathSafety.ts';
import { ImportError, safeUnzip } from './zip.ts';

const execFileAsync = promisify(execFile);

export type SourceFormat = 'docx' | 'latex' | 'markdown' | 'typst';

/**
 * Contrato da resposta de POST /convert. O front (src/core/storage/importer/pandoc/types.ts)
 * mantém uma cópia deste tipo — altere os dois juntos.
 */
export interface ConvertResponse {
  /** Formato de origem detectado para o arquivo principal. */
  format: SourceFormat;
  /** Caminho (relativo ao upload) do arquivo principal convertido. */
  mainFile: string;
  /** AST JSON do Pandoc (`pandoc -t json`). */
  ast: unknown;
  /** Equações: TeX original (como aparece no AST) → sintaxe matemática Typst. */
  mathTypst: Record<string, string>;
  /** Imagens referenciadas no AST: alvo do `Image` → data URL. */
  media: Record<string, string>;
  /** Entradas CSL-JSON extraídas de arquivos .bib do upload. */
  bibliography: unknown[];
  /** Fonte do arquivo principal (LaTeX/Typst) para extração de metadados de template no front. */
  mainSource?: string;
  /** Contagem de ambientes no fonte LaTeX (tabelas, figuras…), para o relatório de compatibilidade. */
  sourceStats?: SourceStats;
  /** Pacotes `.sty` do próprio projeto carregados no documento (ex.: `cchetex`). */
  localPackages?: string[];
  /** Siglas declaradas com `\newacronym`/`\newabbreviation` ("SIGLA: descrição"). */
  acronyms?: string[];
  warnings: string[];
}

export interface SourceStats {
  tables: number;
  figures: number;
  subfigures: number;
  acronyms: number;
  listings: number;
}

const PANDOC_READER: Record<SourceFormat, string> = {
  docx: 'docx',
  latex: 'latex',
  markdown: 'markdown',
  typst: 'typst',
};

const EXT_TO_FORMAT: Record<string, SourceFormat> = {
  '.docx': 'docx',
  '.tex': 'latex',
  '.latex': 'latex',
  '.md': 'markdown',
  '.markdown': 'markdown',
  '.typ': 'typst',
};

const IMAGE_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};

/** Arquivos de texto que o Pandoc lê (principal, incluídos, pacotes e bibliografia). */
const TEXT_SOURCE_FILE = /\.(tex|latex|typ|md|markdown|bib|sty|cls|ltx|def|cfg|clo|bbx|cbx)$/i;
/** Os que o serviço mantém em cache para escolher o principal e validar includes/pacotes locais. */
const CACHED_TEXT_FILE = /\.(tex|latex|typ|md|markdown|sty|cls|ltx|def|cfg|clo|bbx|cbx)$/i;

const strictUtf8 = new TextDecoder('utf-8', { fatal: true });

/**
 * Decodifica um arquivo de texto do upload. O Pandoc só aceita UTF-8 ("Cannot decode byte '\xe3'"),
 * mas projetos LaTeX antigos ou feitos no Windows (`\usepackage[latin1]{inputenc}`) vêm em
 * Latin-1/Windows-1252, e o Bloco de Notas pode salvar em UTF-16. `transcoded` indica que o
 * arquivo precisa ser regravado em UTF-8 (sem BOM) antes de chamar o Pandoc.
 */
export function decodeTextSource(bytes: Uint8Array): { text: string; transcoded: boolean } {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return { text: new TextDecoder('utf-8').decode(bytes.subarray(3)), transcoded: true };
  }
  if (bytes[0] === 0xff && bytes[1] === 0xfe) {
    return { text: new TextDecoder('utf-16le').decode(bytes.subarray(2)), transcoded: true };
  }
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    return { text: new TextDecoder('utf-16be').decode(bytes.subarray(2)), transcoded: true };
  }
  try {
    return { text: strictUtf8.decode(bytes), transcoded: false };
  } catch {
    return { text: new TextDecoder('windows-1252').decode(bytes), transcoded: true };
  }
}

export function formatFromFileName(name: string): SourceFormat | 'zip' | null {
  const ext = path.extname(name).toLowerCase();
  if (ext === '.zip') return 'zip';
  return EXT_TO_FORMAT[ext] ?? null;
}

/** Escolhe o arquivo principal de um projeto descompactado (Overleaf, Typst, Markdown ou Word). */
export function pickMainFile(files: string[], readText: (f: string) => string): string | null {
  const byDepth = (a: string, b: string) => a.split('/').length - b.split('/').length || a.localeCompare(b);
  const ofExt = (exts: string[]) =>
    files.filter((f) => exts.includes(path.extname(f).toLowerCase())).sort(byDepth);

  const texFiles = ofExt(['.tex', '.latex']);
  const preferName = (list: string[]) =>
    list.find((f) => /^(main|documento|tese|tcc|monografia|dissertacao)\.tex$/i.test(path.basename(f))) ?? list[0];
  // O principal é quem tem \begin{document}; o \documentclass pode estar num preâmbulo incluído via \input
  const texWithBody = texFiles.filter((f) => /^[^%\n]*\\begin\s*\{document\}/m.test(readText(f)));
  if (texWithBody.length > 0) {
    const withClass = texWithBody.filter((f) => /\\documentclass\b/.test(readText(f)));
    return preferName(withClass.length > 0 ? withClass : texWithBody);
  }
  const texWithClass = texFiles.filter((f) => /\\documentclass\b/.test(readText(f)));
  if (texWithClass.length > 0) return preferName(texWithClass);

  const typFiles = ofExt(['.typ']);
  if (typFiles.length > 0) {
    const preferred = typFiles.find((f) => /^(main|documento|tese|tcc)\.typ$/i.test(path.basename(f)));
    return preferred ?? typFiles.find((f) => /^#(show|set)\b/m.test(readText(f))) ?? typFiles[0];
  }

  const mdFiles = ofExt(['.md', '.markdown']);
  if (mdFiles.length > 0) {
    return mdFiles.find((f) => !/^readme\.md$/i.test(path.basename(f))) ?? mdFiles[0];
  }

  const docxFiles = ofExt(['.docx']);
  if (docxFiles.length > 0) return docxFiles[0];

  return texFiles[0] ?? null;
}

/**
 * Remove imports de pacotes do Typst Universe e o `#show: template.with(...)` correspondente:
 * o leitor Typst do Pandoc não baixa pacotes e falharia ao avaliá-los. Os metadados do template
 * continuam disponíveis no front via `mainSource`.
 */
export function stripTypstTemplateWrappers(source: string): string {
  let out = source.replace(/^[ \t]*#import\s+"@[^"]+"[^\n]*$/gm, '');
  const showRe = /#show:\s*[\w.-]+\.with\s*\(/g;
  let m: RegExpExecArray | null;
  while ((m = showRe.exec(out)) !== null) {
    let depth = 1;
    let i = m.index + m[0].length;
    let inString = false;
    for (; i < out.length && depth > 0; i++) {
      const ch = out[i];
      if (inString) {
        if (ch === '\\') i++;
        else if (ch === '"') inString = false;
      } else if (ch === '"') inString = true;
      else if (ch === '(') depth++;
      else if (ch === ')') depth--;
    }
    out = out.slice(0, m.index) + out.slice(i);
    showRe.lastIndex = m.index;
  }
  return out;
}

/**
 * Macros do abntex2 que o Pandoc descarta. Definidas com \providecommand para que uma definição
 * do próprio documento prevaleça. Viram parágrafos "Fonte: …" que o front associa à figura/tabela.
 */
export const LATEX_PRELUDE = [
  '\\providecommand{\\legend}[1]{\\par #1\\par}',
  '\\providecommand{\\fonte}[1]{\\par Fonte: #1\\par}',
  '\\providecommand{\\nota}[1]{\\par Nota: #1\\par}',
  // abntex2cite → comandos natbib que o Pandoc reconhece como citação
  '\\providecommand{\\citeonline}[2][]{\\citet[#1]{#2}}',
  '\\providecommand{\\citeauthoronline}[1]{\\citeauthor{#1}}',
  '\\providecommand{\\apud}[3][]{\\citep{#2} apud \\citep[#1]{#3}}',
  '\\providecommand{\\apudonline}[3][]{\\citet{#2} apud \\citet[#1]{#3}}',
].join('\n');

const BRACED_ARG = String.raw`\{(?:[^{}]|\{[^{}]*\})*\}`;
const TABLE_ENV = /\\begin\{table\*?\}[\s\S]*?\\end\{table\*?\}/g;
const TABLE_NOTE = new RegExp(String.raw`\\(?:fonte|legend|nota)\s*(?:\[[^\]]*\])?\s*${BRACED_ARG}`, 'g');

/**
 * Reescreve ambientes do abntex2 que o Pandoc não entende para equivalentes que ele entende,
 * envolvidos num ambiente marcador que vira `Div` com a classe correspondente no AST:
 * - `siglas`/`simbolos` (listas com `\item[SIGLA]`) → `description` dentro de `redijasiglas`/`redijasimbolos`
 * - `quadro` → `table` dentro de `redijaquadro` (o front marca a tabela como Quadro)
 * - `longtable` dentro de floats → `tabular`, para a legenda (`\caption`) não se perder
 */
export function normalizeAbntexEnvironments(source: string): string {
  let out = source
    .replace(/\\begin\{(siglas|simbolos)\}/g, '\\begin{redija$1}\\begin{description}')
    .replace(/\\end\{(siglas|simbolos)\}/g, '\\end{description}\\end{redija$1}')
    .replace(/\\begin\{quadro\}(\s*\[[^\]]*\])?/g, '\\begin{redijaquadro}\\begin{table}$1')
    .replace(/\\end\{quadro\}/g, '\\end{table}\\end{redijaquadro}')
    // \setlength antes do primeiro \item impede o Pandoc de reconhecer a lista
    .replace(/\\setlength\s*\{\\(?:parskip|itemsep|parsep|topsep)\}\s*\{[^}]*\}/g, '')
    // Linha-modelo de tabulação (`xxxx \= xxxx \kill`) do ambiente tabbing não é conteúdo
    .replace(/^[^\n%]*\\kill[ \t]*$/gm, '')
    // `\centering{...}`: o Pandoc descarta o argumento (a linha "Fonte:" some). Vira um grupo `{...}`
    .replace(/\\centering\s*\{/g, '{')
    // `\resizebox{L}{A}{<tabela>}` e similares são só ajuste de tamanho: o Pandoc perderia a tabela
    .replace(/\\(?:resizebox\*?|scalebox|adjustbox)\s*\{[^{}]*\}\s*(?:\{[^{}]*\}\s*)?\{/g, '{')
    // Opções do `lstlisting` (literate, basicstyle…) vazam para o código: mantém só a linguagem
    .replace(/\\begin\{lstlisting\}\s*\[((?:[^[\]]|\[[^\]]*\])*)\]/g, (_w, opts: string) => {
      const lang = opts.match(/language\s*=\s*\{?([A-Za-z+#]+)\}?/)?.[1];
      return lang ? `\\begin{lstlisting}[language=${lang}]` : '\\begin{lstlisting}';
    });

  out = out.replace(TABLE_ENV, (env) =>
    env
      .replace(/\\(begin|end)\{longtable\}/g, '\\$1{tabular}')
      .replace(/\\end(?:firsthead|head|foot|lastfoot)\b/g, ''),
  );
  return out;
}

/** Ambientes de pré-texto cujo conteúdo costuma vir de `\input{...}` e que o Pandoc não expande bem. */
const INPUT_IN_ENV = /\\begin\{(siglas|simbolos|epigrafe|dedicatoria)\}([\s\S]*?)\\end\{\1\}/g;

const NEWACRONYM = new RegExp(
  String.raw`\\(?:newacronym|newabbreviation)\s*(?:\[[^\]]*\])?\s*\{[^{}]*\}\s*(${BRACED_ARG})\s*(${BRACED_ARG})(?:\s*${BRACED_ARG})?`,
  'g',
);

/** Converte `\newacronym{chave}{SIGLA}{descrição}` (glossaries) em `\item[SIGLA] descrição`. */
export function acronymsToItems(text: string): string {
  return text.replace(
    NEWACRONYM,
    (_w, short: string, long: string) => `\n\\item[${short.slice(1, -1)}] ${long.slice(1, -1)}\n`,
  );
}

/** Deixa o conteúdo da epígrafe só com o texto (sem minipage, flushright, vspace, \textit{…} externo). */
function simplifyEpigraph(body: string): string {
  let out = body
    .replace(/\\(?:begin|end)\{(?:flushright|flushleft|center|minipage)\}(?:\s*\{[^{}]*\})?/g, ' ')
    .replace(/\\vspace\*?\s*\{[^{}]*\}/g, '')
    .trim();
  const wrapped = out.match(/^\\(?:textit|emph)\s*\{([\s\S]*)\}$/);
  if (wrapped) out = wrapped[1].trim();
  return out;
}

/**
 * Traz o conteúdo de `\input{arquivo}` para dentro dos ambientes siglas/simbolos/epigrafe/dedicatoria
 * (o Pandoc os deixaria como `Div` vazia) e ajusta o texto para virar lista/parágrafos.
 */
export function inlineEnvironmentInputs(
  source: string,
  mainFile: string,
  readText: (f: string) => string | undefined,
): string {
  const mainDir = path.posix.dirname(mainFile);
  const read = (name: string): string | undefined => {
    const clean = name.trim().replace(/^"|"$/g, '');
    const base = path.posix.normalize(path.posix.join(mainDir === '.' ? '' : mainDir, clean));
    for (const candidate of [base, `${base}.tex`]) {
      const text = readText(candidate);
      if (text !== undefined) return text;
    }
    return undefined;
  };
  return source.replace(INPUT_IN_ENV, (whole, env: string, body: string) => {
    const expanded = stripLatexComments(body).replace(/\\(?:input|include)\s*\{([^}]+)\}/g, (_w, name: string) =>
      stripLatexComments(read(name) ?? ''),
    );
    if (expanded === stripLatexComments(body)) return whole;
    const content = env === 'epigrafe' ? simplifyEpigraph(expanded) : acronymsToItems(expanded);
    return `\\begin{${env}}\n${content}\n\\end{${env}}`;
  });
}

/**
 * Coleta os textos `.tex` efetivamente incluídos a partir de `mainFile` (seguindo `\input`/`\include`
 * não comentados). Evita contar arquivos órfãos/comentados no `.zip` nas estatísticas de compatibilidade.
 */
export function collectIncludedTexTexts(
  mainFile: string,
  readText: (f: string) => string | undefined,
): string[] {
  const mainDir = path.posix.dirname(mainFile);
  const resolve = (name: string, fromDir: string): string | undefined => {
    const clean = name.trim().replace(/^"|"$/g, '');
    if (!clean || clean.includes('\\')) return undefined;
    for (const baseDir of [fromDir, mainDir]) {
      const joined = path.posix.normalize(path.posix.join(baseDir === '.' ? '' : baseDir, clean));
      for (const candidate of [joined, `${joined}.tex`]) {
        if (readText(candidate) !== undefined) return candidate;
      }
    }
    return undefined;
  };

  const seen = new Set<string>([mainFile]);
  const queue = [mainFile];
  const texts: string[] = [];
  while (queue.length > 0) {
    const current = queue.shift()!;
    const text = readText(current);
    if (text === undefined) continue;
    texts.push(text);
    const currentDir = path.posix.dirname(current);
    for (const m of stripLatexComments(text).matchAll(/\\(?:input|include|subfile)\s*\{([^}]+)\}/g)) {
      const target = resolve(m[1], currentDir);
      if (target && !seen.has(target)) {
        seen.add(target);
        queue.push(target);
      }
    }
  }
  return texts;
}

/** Siglas de `\newacronym{chave}{SIGLA}{descrição}` nos arquivos incluídos, como "SIGLA: descrição". */
export function extractAcronyms(texts: string[]): string[] {
  const seen = new Set<string>();
  for (const raw of texts) {
    for (const m of stripLatexComments(raw).matchAll(NEWACRONYM)) {
      seen.add(`${m[1].slice(1, -1).trim()}: ${m[2].slice(1, -1).trim()}`);
    }
  }
  return [...seen];
}

/** Totais de ambientes no fonte, para comparar com o que chegou ao projeto (relatório de compatibilidade). */
export function countSourceStructures(texts: string[]): SourceStats {
  const stats: SourceStats = { tables: 0, figures: 0, subfigures: 0, acronyms: 0, listings: 0 };
  for (const raw of texts) {
    const t = stripLatexComments(raw);
    // Conta `table`/`quadro` que contêm `tabular`/`longtable` (ignora floats `table` usados só para código)
    const tableFloats = t.match(/\\begin\{(?:table|quadro)\*?\}[\s\S]*?\\end\{(?:table|quadro)\*?\}/g) ?? [];
    for (const env of tableFloats) {
      if (/\\begin\{(?:tabular|tabularx|tabulary|longtable|array)\b/.test(env)) {
        stats.tables += 1;
      }
    }
    // `longtable` solto fora de `table`/`quadro`
    const outsideFloats = t.replace(/\\begin\{(?:table|quadro)\*?\}[\s\S]*?\\end\{(?:table|quadro)\*?\}/g, '');
    stats.tables += (outsideFloats.match(/\\begin\{longtable\}/g) ?? []).length;
    stats.figures += (t.match(/\\begin\{figure\*?\}/g) ?? []).length;
    stats.subfigures += (t.match(/\\begin\{subfigure\}/g) ?? []).length;
    stats.acronyms += (t.match(/\\(?:newacronym|newabbreviation)\b/g) ?? []).length;
    stats.listings += (t.match(/\\begin\{(?:lstlisting|verbatim|minted)\}/g) ?? []).length;
  }
  return stats;
}

/** Nomes pelos quais os .sty enviados no upload podem ser carregados (`style/ucsal` e `ucsal`). */
export function localPackageNames(files: string[]): Set<string> {
  const names = new Set<string>();
  for (const f of files) {
    if (!/\.sty$/i.test(f)) continue;
    const withoutExt = f.replace(/\.sty$/i, '');
    names.add(withoutExt.toLowerCase());
    names.add(path.posix.basename(withoutExt).toLowerCase());
  }
  return names;
}

/** Pacotes `.sty` do upload que o documento principal carrega (`\usepackage{./nao_editar/config/cchetex}`). */
export function usedLocalPackages(mainSource: string, files: string[]): Set<string> {
  const local = localPackageNames(files);
  const used = new Set<string>();
  for (const m of stripLatexComments(mainSource).matchAll(/\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/g)) {
    for (const raw of m[1].split(',')) {
      const name = raw.trim().replace(/^\.\//, '').replace(/\.sty$/i, '');
      if (name && (local.has(name.toLowerCase()) || local.has(path.posix.basename(name).toLowerCase()))) {
        used.add(path.posix.basename(name));
      }
    }
  }
  return used;
}

/** Remove `\usepackage`/`\RequirePackage` de pacotes locais, mantendo os demais da mesma lista. */
export function removeLocalPackages(source: string, localNames: Set<string>): string {
  if (localNames.size === 0) return source;
  return source.replace(
    /\\(usepackage|RequirePackage)\s*(\[[^\]]*\])?\s*\{([^}]*)\}/g,
    (whole, cmd: string, opts: string | undefined, list: string) => {
      const kept = list
        .split(',')
        .map((n) => n.trim())
        .filter((n) => n && !localNames.has(n.replace(/\.sty$/i, '').toLowerCase()));
      if (kept.length === list.split(',').filter((n) => n.trim()).length) return whole;
      return kept.length > 0 ? `\\${cmd}${opts ?? ''}{${kept.join(',')}}` : '';
    },
  );
}

/** Remove comentários LaTeX (`% …` até o fim da linha), preservando `\%`. */
export function stripLatexComments(source: string): string {
  return source.replace(/(^|[^\\])%.*$/gm, '$1');
}

/**
 * O leitor LaTeX do Pandoc só aproveita o `tabular` e a legenda de um ambiente `table`.
 * Move `\fonte{}`, `\legend{}` e `\nota{}` para logo depois do `\end{table}` para não perdê-los.
 * Tabelas comentadas (`%\begin{table}`) ficam intocadas.
 */
export function moveTableNotesOutside(source: string): string {
  return source.replace(TABLE_ENV, (env, offset: number) => {
    const lineStart = source.lastIndexOf('\n', offset - 1) + 1;
    if (source.slice(lineStart, offset).includes('%')) return env;
    const clean = stripLatexComments(env);
    const notes = clean.match(TABLE_NOTE);
    if (!notes) return env;
    return `${clean.replace(TABLE_NOTE, '')}\n${notes.join('\n')}\n`;
  });
}

type JsonNode ={ t?: string; c?: unknown } & Record<string, unknown>;

/**
 * Monta o preâmbulo do documento principal com os `\input`/`\include` expandidos (sem comentários),
 * para que o front encontre \titulo, \autor, \orientador… mesmo quando estão em arquivos separados
 * (ex.: `configuracoes/metadados.tex`). Só o trecho antes de `\begin{document}` é expandido.
 */
export function expandLatexPreamble(mainFile: string, readText: (f: string) => string | undefined): string {
  const mainDir = path.posix.dirname(mainFile);
  const stripComments = stripLatexComments;
  const resolve = (name: string): string | undefined => {
    const clean = name.trim().replace(/^"|"$/g, '');
    const base = path.posix.normalize(path.posix.join(mainDir === '.' ? '' : mainDir, clean));
    for (const candidate of [base, `${base}.tex`]) {
      if (readText(candidate) !== undefined) return candidate;
    }
    return undefined;
  };

  const seen = new Set<string>();
  const expand = (text: string, depth: number): string =>
    stripComments(text).replace(/\\(?:input|include)\s*\{([^}]+)\}/g, (_whole, name: string) => {
      const target = resolve(name);
      if (!target || seen.has(target) || depth > 8) return '';
      seen.add(target);
      return `\n${expand(readText(target) ?? '', depth + 1)}\n`;
    });

  const main = readText(mainFile) ?? '';
  const bodyStart = main.search(/\\begin\s*\{document\}/);
  const preamble = bodyStart >= 0 ? main.slice(0, bodyStart) : main;
  return `${expand(preamble, 0)}\n${bodyStart >= 0 ? main.slice(bodyStart) : ''}`;
}

/** Percorre o AST e chama `visit` em cada nó `{t, c}`. */
function walkAst(node: unknown, visit: (n: JsonNode) => void): void {
  if (Array.isArray(node)) {
    for (const child of node) walkAst(child, visit);
    return;
  }
  if (node && typeof node === 'object') {
    const obj = node as JsonNode;
    if (typeof obj.t === 'string') visit(obj);
    for (const value of Object.values(obj)) {
      if (value && typeof value === 'object') walkAst(value, visit);
    }
  }
}

function collectMathAndImages(ast: unknown): { math: string[]; images: string[] } {
  const math = new Set<string>();
  const images = new Set<string>();
  walkAst(ast, (n) => {
    if (n.t === 'Math' && Array.isArray(n.c) && typeof n.c[1] === 'string') {
      math.add(n.c[1]);
    } else if (n.t === 'Image' && Array.isArray(n.c)) {
      const target = n.c[2];
      if (Array.isArray(target) && typeof target[0] === 'string') images.add(target[0]);
    }
  });
  return { math: [...math], images: [...images] };
}

const MATH_SEPARATOR = 'REDIJAMATHSEP';

/**
 * Converte todas as equações TeX do documento para Typst numa única chamada ao Pandoc
 * (writer `typst`, que usa o texmath), separando-as por marcadores.
 */
async function convertMathToTypst(
  expressions: string[],
  apiVersion: unknown,
  cwd: string,
): Promise<Record<string, string>> {
  const result: Record<string, string> = Object.create(null);
  if (expressions.length === 0) return result;
  const blocks = expressions.flatMap((tex, i) => [
    { t: 'Para', c: [{ t: 'Str', c: `${MATH_SEPARATOR}${i}` }] },
    { t: 'Para', c: [{ t: 'Math', c: [{ t: 'InlineMath' }, tex] }] },
  ]);
  const doc = { 'pandoc-api-version': apiVersion, meta: {}, blocks };
  const out = await runPandoc(['--sandbox', '-f', 'json', '-t', 'typst', '--wrap=none'], {
    cwd,
    stdin: JSON.stringify(doc),
  });

  const parts = out.split(new RegExp(`^${MATH_SEPARATOR}(\\d+)\\s*$`, 'm'));
  // parts = [antes, idx0, conteúdo0, idx1, conteúdo1, ...]
  for (let i = 1; i < parts.length; i += 2) {
    const idx = Number(parts[i]);
    let body = (parts[i + 1] ?? '').trim();
    if (body.startsWith('$') && body.endsWith('$') && body.length >= 2) body = body.slice(1, -1).trim();
    if (Number.isInteger(idx) && idx >= 0 && idx < expressions.length && body) {
      result[expressions[idx]] = body;
    }
  }
  return result;
}

async function listFilesRecursive(root: string, rel = ''): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(path.join(root, rel), { withFileTypes: true })) {
    const childRel = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...(await listFilesRecursive(root, childRel)));
    else if (entry.isFile()) out.push(childRel);
  }
  return out;
}

const IMAGE_FALLBACK_EXTS = ['.png', '.jpg', '.jpeg', '.svg', '.webp', '.gif'];

async function loadMedia(
  targets: string[],
  mainDir: string,
  root: string,
  allFiles: string[],
  warnings: string[],
): Promise<Record<string, string>> {
  const byBase = new Map<string, string>();
  for (const f of allFiles) {
    const base = path.basename(f).toLowerCase();
    byBase.set(base, f);
    byBase.set(base.replace(/\.[^.]+$/, ''), f);
  }

  const media: Record<string, string> = Object.create(null);
  let total = 0;
  for (const target of targets) {
    if (/^(https?:|data:)/i.test(target)) continue;
    const clean = decodeURIComponent(target.split('#')[0].split('?')[0]);
    const candidates: string[] = [];
    const relToRoot = path.posix.normalize(path.posix.join(path.relative(root, mainDir).split(path.sep).join('/'), clean));
    candidates.push(relToRoot);
    if (!path.extname(clean)) candidates.push(...IMAGE_FALLBACK_EXTS.map((e) => relToRoot + e));
    const viaBase = byBase.get(path.basename(clean).toLowerCase());
    if (viaBase) candidates.push(viaBase);

    let found: string | null = null;
    for (const c of candidates) {
      const abs = resolveInside(root, c);
      if (!abs) continue;
      try {
        if ((await stat(abs)).isFile()) {
          found = abs;
          break;
        }
      } catch {
        // tenta o próximo candidato
      }
    }
    if (!found) {
      warnings.push(`Imagem não encontrada no upload: ${clean}`);
      continue;
    }
    const ext = path.extname(found).toLowerCase();
    let mime = IMAGE_MIME[ext];
    let bytes: Uint8Array;
    if (!mime && ext === '.pdf') {
      const converted = await convertPdfFigureToPng(found, root);
      if (!converted) {
        warnings.push(`Figura vetorial .pdf não pôde ser convertida automaticamente (converta para PNG/SVG): ${clean}`);
        continue;
      }
      mime = 'image/png';
      bytes = converted;
    } else if (!mime) {
      warnings.push(`Formato de imagem não suportado no editor (converta para PNG/JPG): ${clean}`);
      continue;
    } else {
      bytes = await readFile(found);
    }
    if (bytes.byteLength > config.maxImageBytes || total + bytes.byteLength > config.maxTotalMediaBytes) {
      warnings.push(`Imagem ignorada por exceder o limite de tamanho: ${clean}`);
      continue;
    }
    total += bytes.byteLength;
    media[target] = `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`;
  }
  return media;
}

async function convertPdfFigureToPng(pdfPath: string, root: string): Promise<Uint8Array | null> {
  const outPrefix = path.join(root, `.redija-pdf-fig-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  const outPng = `${outPrefix}.png`;
  try {
    await execFileAsync(
      'pdftocairo',
      ['-png', '-r', '300', '-f', '1', '-l', '1', '-singlefile', pdfPath, outPrefix],
      { timeout: 15_000 },
    );
    const bytes = await readFile(outPng);
    return bytes;
  } catch {
    return null;
  } finally {
    await rm(outPng, { force: true }).catch(() => {});
  }
}

async function convertBibliographies(bibFiles: string[], root: string, warnings: string[]): Promise<unknown[]> {
  const entries: unknown[] = [];
  for (const bib of bibFiles) {
    try {
      const out = await runPandoc(['--sandbox', '-f', 'bibtex', '-t', 'csljson', '--', path.basename(bib)], {
        cwd: path.dirname(path.join(root, bib)),
      });
      const parsed = JSON.parse(out) as unknown;
      if (Array.isArray(parsed)) entries.push(...parsed);
    } catch {
      warnings.push(`Não foi possível ler a bibliografia ${bib}.`);
    }
  }
  return entries;
}

const LATEX_SOURCE_EXT = /\.(tex|latex|sty|cls|ltx|def|cfg|clo|bbx|cbx)$/i;
const LOCAL_LATEX_INCLUDE_RE =
  /\\(?:input|include|subfile|InputIfFileExists|IfFileExists)(?![a-zA-Z@])\s*(?:\[[^\]]*\])?\s*\{([^}]+)\}/g;
const LOCAL_LATEX_TWO_ARG_INCLUDE_RE =
  /\\(?:import|subimport|includefrom|subincludefrom|inputfrom|subinputfrom)(?![a-zA-Z@])\s*\{([^}]+)\}\s*\{([^}]+)\}/g;
const LOCAL_TYPST_INCLUDE_RE = /(?:^|[^\w-])(?:include|import)\b\s*\(?\s*"((?:[^"\\]|\\.)*)"/g;

/**
 * Inspeciona todos os arquivos LaTeX/pacotes locais (`.tex`, `.sty`, `.cls`, …) e segue
 * recursivamente quaisquer arquivos incluídos com extensões arbitrárias (ex.: `\input{trecho.txt}`).
 */
export async function collectUnsafeLatexIncludesInProject(
  files: string[],
  mainFile: string,
  loadText: (relPath: string) => Promise<string>,
): Promise<string[]> {
  const fileSet = new Set(files);
  const mainDir = path.posix.dirname(mainFile);
  const queue = files.filter((f) => LATEX_SOURCE_EXT.test(f));
  const visited = new Set<string>(queue);
  const problems: string[] = [];

  const enqueueCandidate = (rawRef: string, fromDir: string) => {
    const clean = rawRef.trim().replace(/^"|"$/g, '');
    if (!clean || clean.includes('\\')) return;
    for (const baseDir of [fromDir, mainDir]) {
      const joined = path.posix.normalize(path.posix.join(baseDir === '.' ? '' : baseDir, clean));
      for (const candidate of [joined, `${joined}.tex`, `${joined}.sty`, `${joined}.cls`]) {
        if (fileSet.has(candidate) && !visited.has(candidate)) {
          visited.add(candidate);
          queue.push(candidate);
        }
      }
    }
  };

  while (queue.length > 0) {
    const current = queue.shift()!;
    const text = await loadText(current);
    problems.push(...findUnsafeLatexIncludes(text));

    const stripped = stripLatexComments(text);
    const currentDir = path.posix.dirname(current);
    for (const m of stripped.matchAll(LOCAL_LATEX_INCLUDE_RE)) {
      enqueueCandidate(m[1], currentDir);
    }
    for (const m of stripped.matchAll(LOCAL_LATEX_TWO_ARG_INCLUDE_RE)) {
      enqueueCandidate(path.posix.join(m[1].trim(), m[2].trim()), currentDir);
    }
  }

  return problems;
}

/**
 * Inspeciona todos os arquivos `.typ` e segue recursivamente alvos locais de `include`/`import`
 * mesmo que usem outra extensão (ex.: `#include "capitulo.txt"`).
 */
export async function collectUnsafeTypstIncludesInProject(
  files: string[],
  loadText: (relPath: string) => Promise<string>,
): Promise<string[]> {
  const fileSet = new Set(files);
  const queue = files.filter((f) => /\.typ$/i.test(f));
  const visited = new Set<string>(queue);
  const problems: string[] = [];

  while (queue.length > 0) {
    const current = queue.shift()!;
    const text = await loadText(current);
    problems.push(...findUnsafeTypstIncludes(text));

    const currentDir = path.posix.dirname(current);
    for (const m of text.matchAll(LOCAL_TYPST_INCLUDE_RE)) {
      const target = m[1];
      if (!target || target.startsWith('@')) continue;
      const resolved = target.startsWith('/')
        ? path.posix.normalize(target.slice(1))
        : path.posix.normalize(path.posix.join(currentDir === '.' ? '' : currentDir, target));
      if (fileSet.has(resolved) && !visited.has(resolved)) {
        visited.add(resolved);
        queue.push(resolved);
      }
    }
  }

  return problems;
}

/**
 * Converte um upload (arquivo único ou .zip) para o AST do Pandoc + mídia + bibliografia.
 * Trabalha numa pasta temporária exclusiva, apagada ao final.
 */
export async function convertUpload(fileName: string, bytes: Uint8Array): Promise<ConvertResponse> {
  const uploadFormat = formatFromFileName(fileName);
  if (!uploadFormat) {
    throw new ImportError('Formato não suportado. Envie .docx, .tex, .md, .typ ou .zip.', 415);
  }

  const root = await mkdtemp(path.join(os.tmpdir(), 'redija-import-'));
  await chmod(root, 0o700).catch(() => {});
  try {
    let files: string[];
    if (uploadFormat === 'zip') {
      files = await safeUnzip(bytes, root, {
        maxEntries: config.maxZipEntries,
        maxUnzippedBytes: config.maxUnzippedBytes,
      });
    } else {
      const safeName = `documento${path.extname(fileName).toLowerCase()}`;
      await writeFile(path.join(root, safeName), bytes);
      files = [safeName];
    }

    const textCache = new Map<string, string>();
    const readText = (f: string): string => textCache.get(f) ?? '';
    const loadOrDecodeText = async (f: string): Promise<string> => {
      const cached = textCache.get(f);
      if (cached !== undefined) return cached;
      const abs = resolveInside(root, f);
      if (!abs) return '';
      const { text, transcoded } = decodeTextSource(await readFile(abs));
      if (transcoded) await writeFile(abs, text, 'utf8');
      textCache.set(f, text);
      return text;
    };

    for (const f of files) {
      if (!TEXT_SOURCE_FILE.test(f)) continue;
      const abs = path.join(root, f);
      const { text, transcoded } = decodeTextSource(await readFile(abs));
      // O Pandoc lê do disco os arquivos incluídos (\input, .bib): a cópia no tmp precisa estar em UTF-8
      if (transcoded) await writeFile(abs, text, 'utf8');
      if (CACHED_TEXT_FILE.test(f)) textCache.set(f, text);
    }

    const mainFile = pickMainFile(files, readText);
    if (!mainFile) {
      throw new ImportError('Nenhum documento .tex, .typ, .md ou .docx foi encontrado no .zip.');
    }
    const format = EXT_TO_FORMAT[path.extname(mainFile).toLowerCase()];
    const warnings: string[] = [];

    // Bloqueia leituras fora da pasta do upload antes de chamar o Pandoc
    if (format === 'latex') {
      const unsafe = await collectUnsafeLatexIncludesInProject(files, mainFile, loadOrDecodeText);
      if (unsafe.length > 0) {
        throw new ImportError(`O documento referencia arquivos fora do projeto: ${unsafe.slice(0, 3).join(', ')}`);
      }
    }
    if (format === 'typst') {
      const unsafe = await collectUnsafeTypstIncludesInProject(files, loadOrDecodeText);
      if (unsafe.length > 0) {
        throw new ImportError(`O documento referencia arquivos fora do projeto: ${unsafe.slice(0, 3).join(', ')}`);
      }
    }

    const mainAbs = path.join(root, mainFile);
    const mainDir = path.dirname(mainAbs);
    let inputName = path.basename(mainFile);

    // As cópias no tmp podem ser ajustadas: o upload original não é tocado
    const writeLatexCopies = async (ignoreLocalPackages: boolean) => {
      const localPackages = ignoreLocalPackages ? localPackageNames(files) : new Set<string>();
      let mainAdjusted = textCache.get(mainFile) ?? '';
      for (const f of files.filter((name) => /\.(tex|latex)$/i.test(name))) {
        const original = textCache.get(f) ?? '';
        let adjusted = moveTableNotesOutside(
          normalizeAbntexEnvironments(inlineEnvironmentInputs(original, f, (name) => textCache.get(name))),
        );
        if (ignoreLocalPackages) adjusted = removeLocalPackages(adjusted, localPackages);
        if (adjusted !== original) await writeFile(path.join(root, f), adjusted, 'utf8');
        if (f === mainFile) mainAdjusted = adjusted;
      }
      await writeFile(path.join(mainDir, '.redija-main.tex'), `${LATEX_PRELUDE}\n${mainAdjusted}`, 'utf8');
    };

    if (format === 'latex') {
      inputName = '.redija-main.tex';
      await writeLatexCopies(false);
    }

    if (format === 'typst') {
      const stripped = stripTypstTemplateWrappers(textCache.get(mainFile) ?? '');
      inputName = '.redija-main.typ';
      await writeFile(path.join(mainDir, inputName), stripped, 'utf8');
    }

    const args: string[] = [];
    if (format === 'markdown' || (uploadFormat !== 'zip' && format !== 'docx')) {
      args.push('--sandbox');
    }
    args.push('-f', PANDOC_READER[format], '-t', 'json');
    if (format === 'docx') args.push('--extract-media=.redija-media');
    args.push('--', inputName);

    let astJson: string;
    try {
      astJson = await runPandoc(args, { cwd: mainDir });
    } catch (err) {
      // Pacotes .sty próprios da instituição costumam usar programação TeX (\if, \@empty, …) que o
      // Pandoc não consegue expandir. Nova tentativa ignorando-os: os comandos desconhecidos são
      // descartados e os metadados continuam vindo de `mainSource` no front.
      const hasLocalPackages = localPackageNames(files).size > 0;
      if (format !== 'latex' || !hasLocalPackages || !(err instanceof ImportError) || err.status !== 422) throw err;
      await writeLatexCopies(true);
      astJson = await runPandoc(args, { cwd: mainDir });
      warnings.push('Os pacotes .sty do próprio projeto foram ignorados para conseguir ler o documento.');
    }
    const ast = JSON.parse(astJson) as { 'pandoc-api-version'?: unknown };

    const { math, images } = collectMathAndImages(ast);
    let mathTypst: Record<string, string> = {};
    try {
      mathTypst = await convertMathToTypst(math, ast['pandoc-api-version'], mainDir);
    } catch {
      warnings.push('Algumas equações não puderam ser convertidas para Typst.');
    }

    const allFiles = await listFilesRecursive(root);
    const media = await loadMedia(images, mainDir, root, allFiles, warnings);

    let mainSource: string | undefined;
    let includedTexTexts: string[] | undefined;
    if (format === 'latex') {
      mainSource = expandLatexPreamble(mainFile, (f) => textCache.get(f)).slice(0, config.maxSourceEchoBytes);
      includedTexTexts = collectIncludedTexTexts(mainFile, (f) => textCache.get(f));
    } else if (format === 'typst') {
      mainSource = (textCache.get(mainFile) ?? '').slice(0, config.maxSourceEchoBytes);
    }

    const allBibFiles = files.filter((f) => /\.bib$/i.test(f));
    let bibFiles = allBibFiles;
    if (format === 'latex' && allBibFiles.length > 0) {
      const texPool = [mainSource ?? '', ...(includedTexTexts ?? [])].join('\n');
      const declaredBibs = new Set<string>();
      for (const m of texPool.matchAll(/^[^%\n]*\\(?:bibliography|addbibresource)\s*\{([^}]+)\}/gm)) {
        for (const raw of m[1].split(',')) {
          const clean = raw.trim().replace(/^["']|["']$/g, '');
          if (!clean) continue;
          const base = path.basename(clean).toLowerCase().replace(/\.bib$/i, '');
          if (base) declaredBibs.add(base);
        }
      }
      if (declaredBibs.size > 0) {
        const filtered = allBibFiles.filter((f) =>
          declaredBibs.has(path.basename(f).toLowerCase().replace(/\.bib$/i, '')),
        );
        if (filtered.length > 0) bibFiles = filtered;
      }
    }
    const bibliography = await convertBibliographies(bibFiles, root, warnings);

    return {
      format,
      mainFile: uploadFormat === 'zip' ? mainFile : fileName,
      ast,
      mathTypst,
      media,
      bibliography,
      mainSource,
      sourceStats: includedTexTexts ? countSourceStructures(includedTexTexts) : undefined,
      localPackages: format === 'latex' ? [...usedLocalPackages(textCache.get(mainFile) ?? '', files)] : undefined,
      acronyms: includedTexTexts ? extractAcronyms(includedTexTexts) : undefined,
      warnings,
    };
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
