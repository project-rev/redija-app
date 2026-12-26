import path from 'node:path';

/**
 * Caminho relativo seguro: sem raiz absoluta, sem letra de drive, sem `..`, sem `~`,
 * sem segmentos iniciados por `-` (evita argument injection em CLIs como o Pandoc)
 * e sem barras invertidas / caracteres de controle.
 */
export function isSafeRelativePath(p: string): boolean {
  if (!p || p.length > 512) return false;
  if (p.includes('\\') || [...p].some((ch) => ch.charCodeAt(0) < 0x20)) return false;
  if (p.startsWith('/') || p.startsWith('~') || /^[a-zA-Z]:/.test(p)) return false;
  const segments = p.split('/').filter(Boolean);
  if (segments.length === 0) return false;
  return !segments.some((seg) => seg === '..' || seg.startsWith('-'));
}

/** Resolve `rel` dentro de `root`, ou devolve null se escapar da raiz. */
export function resolveInside(root: string, rel: string): string | null {
  if (!isSafeRelativePath(rel)) return null;
  const resolved = path.resolve(root, rel);
  const normalizedRoot = path.resolve(root) + path.sep;
  return resolved.startsWith(normalizedRoot) ? resolved : null;
}

/**
 * Remove comentários LaTeX como o próprio TeX faz: `%` descarta até o fim da linha
 * (incluindo a quebra de linha e espaços iniciais da linha seguinte), impedindo bypass
 * por quebra de comando como `\input%comentario\n{/etc/passwd}`.
 */
function stripTeXCommentsForScan(source: string): string {
  return source.replace(/(^|[^\\])%(?:[^\n]*\n[ \t]*|[^\n]*$)/g, '$1');
}

const LATEX_LOW_LEVEL_IO =
  /\\(?:@@input|openin)(?![a-zA-Z@])|\\csname\s*(?:input|@@input|include|includeonly|openin|InputIfFileExists|IfFileExists|verbatiminput|VerbatimInput|lstinputlisting|inputminted|import|subimport|includefrom|subincludefrom|inputfrom|subinputfrom)\s*\\endcsname/g;

const LATEX_TWO_ARG_IMPORT_COMMANDS = new Set([
  'import',
  'subimport',
  'includefrom',
  'subincludefrom',
  'inputfrom',
  'subinputfrom',
]);

const LATEX_COMMA_LIST_COMMANDS = new Set([
  'bibliography',
  'addbibresource',
  'includeonly',
  'usepackage',
  'RequirePackage',
  'LoadClass',
  'LoadClassWithOptions',
  'documentclass',
]);

const LATEX_FILE_COMMANDS =
  /\\(input|include|includeonly|subfile|import|subimport|includefrom|subincludefrom|inputfrom|subinputfrom|InputIfFileExists|IfFileExists|lstinputlisting|verbatiminput|inputminted|VerbatimInput|includegraphics|graphicspath|bibliography|addbibresource|usepackage|RequirePackage|LoadClass|LoadClassWithOptions|documentclass)(?![a-zA-Z@])\s*(\[[^\]]*\])?\s*(\{[^}]*\}|\S+)?(?:\s*(\{[^}]*\}))?/g;

/**
 * Lista referências a arquivos em LaTeX que poderiam ler algo fora do projeto enviado
 * (ex.: `\input{/etc/passwd}`, `\subimport{cap/}{../../x}`, `\InputIfFileExists{/etc/passwd}{}{}`
 * ou argumentos montados com macros/primitivas TeX).
 */
export function findUnsafeLatexIncludes(source: string): string[] {
  const cleaned = stripTeXCommentsForScan(source);
  const problems: string[] = [];

  for (const low of cleaned.matchAll(LATEX_LOW_LEVEL_IO)) {
    problems.push(low[0].replace(/\s+/g, ' ').trim());
  }

  for (const m of cleaned.matchAll(LATEX_FILE_COMMANDS)) {
    const cmd = m[1];
    const rawArgs: string[] = [];
    if (m[3]) rawArgs.push(m[3]);
    if (m[4] && LATEX_TWO_ARG_IMPORT_COMMANDS.has(cmd)) rawArgs.push(m[4]);
    if (rawArgs.length === 0) continue;

    for (const rawArg of rawArgs) {
      const arg = rawArg.startsWith('{') ? rawArg.slice(1, -1).trim() : rawArg.trim();
      if (!arg) continue;
      const parts = LATEX_COMMA_LIST_COMMANDS.has(cmd) ? arg.split(',') : [arg];
      for (const part of parts) {
        const candidate = part.trim().replace(/^"|"$/g, '');
        if (!candidate) continue;
        if (candidate.includes('\\') || !isSafeRelativePath(candidate)) {
          problems.push(`\\${cmd}{${candidate}}`);
        }
      }
    }
  }
  return problems;
}

const TYPST_FILE_FUNCTIONS =
  /(?:^|[^\w-])(read|json|csv|yaml|toml|xml|cbor|include|import|image|plugin|bibliography)\b\s*(\(?)\s*/g;

/**
 * Em Typst, só aceitamos funções de leitura de arquivo com string literal segura como argumento.
 * Expressões (`read("/et" + "c")`, variáveis) são rejeitadas porque não dá para validá-las.
 */
export function findUnsafeTypstIncludes(source: string): string[] {
  const problems: string[] = [];
  for (const m of source.matchAll(TYPST_FILE_FUNCTIONS)) {
    const fn = m[1];
    const hasParen = m[2] === '(';
    const isKeyword = fn === 'include' || fn === 'import';
    // `image`, `read` etc. só contam como chamada quando seguidos de parênteses
    if (!hasParen && !isKeyword) continue;
    const rest = source.slice((m.index ?? 0) + m[0].length);
    const literal = rest.match(/^"((?:[^"\\]|\\.)*)"/);
    if (!literal) {
      // `#import "x": a` sem aspas não é import de arquivo; `read(variavel)` é rejeitado
      if (hasParen && !rest.startsWith(')')) {
        const arg = rest.slice(0, 30).split(/[)\n]/)[0];
        problems.push(`${fn}(${arg})`);
      }
      continue;
    }
    const target = literal[1];
    // O literal precisa ser o argumento inteiro: `read("/et" + "c/passwd")` é recusado
    const afterLiteral = rest.slice(literal[0].length);
    if (!/^[ \t]*(?:[),:;\]\n]|$)/.test(afterLiteral)) {
      problems.push(`${fn}("${target}"…)`);
      continue;
    }
    if (target.startsWith('@')) continue; // pacotes do Typst Universe (@preview/...)
    if (target.startsWith('/')) {
      // Em Typst, "/x" é relativo à raiz do projeto, não do sistema
      if (!isSafeRelativePath(target.slice(1))) problems.push(`${fn}("${target}")`);
      continue;
    }
    if (!isSafeRelativePath(target)) problems.push(`${fn}("${target}")`);
  }
  return problems;
}
