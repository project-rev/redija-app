// =====================================================================
// RedijaApp — Conversão de Comandos de Pontuação Falados em pt-BR (RDJ-12.1)
// =====================================================================

interface SpokenCommandRule {
  pattern: RegExp;
  replacement: string;
}

const SPOKEN_PUNCTUATION_RULES: readonly SpokenCommandRule[] = [
  { pattern: /\bponto\s+de\s+interroga[çc][ãa]o\b/gi, replacement: '?' },
  { pattern: /\bponto\s+de\s+exclama[çc][ãa]o\b/gi, replacement: '!' },
  { pattern: /\bponto\s+e\s+v[íi]rgula\b/gi, replacement: ';' },
  { pattern: /\bdois\s+pontos\b/gi, replacement: ':' },
  { pattern: /\bponto\s+final\b/gi, replacement: '.' },
  { pattern: /\bnova\s+linha\b/gi, replacement: '\n' },
  { pattern: /\bv[íi]rgula\b/gi, replacement: ',' },
];

/**
 * Converte comandos de pontuação falados em português ("vírgula", "ponto final",
 * "ponto de interrogação", "nova linha" etc.) nos sinais gráficos correspondentes,
 * ajustando espaços antes/depois da pontuação e maiúsculas após fim de frase.
 */
export function applySpokenPunctuation(rawTranscript: string): string {
  if (!rawTranscript) return '';

  let result = rawTranscript;
  for (const rule of SPOKEN_PUNCTUATION_RULES) {
    result = result.replace(rule.pattern, rule.replacement);
  }

  // Remove espaços antes de sinais de pontuação (, . ? ! ; :)
  result = result.replace(/[ \t]+([,.?!;:])/g, '$1');

  // Garante espaço após pontuação quando seguida diretamente por letra ou número
  result = result.replace(/([,.?!;:])([A-Za-zÀ-ÖØ-öø-ÿ0-9])/g, '$1 $2');

  // Limpa espaços em torno de quebras de linha ("nova linha")
  result = result.replace(/[ \t]*\n[ \t]*/g, '\n');

  // Colapsa espaços horizontais múltiplos preservando \n
  result = result.replace(/[ \t]{2,}/g, ' ');

  // Capitaliza letra logo após ponto final, interrogação, exclamação ou nova linha
  result = result.replace(
    /([.?!]\s+|\n)([a-zà-öø-ÿ])/g,
    (_full, prefix: string, letter: string) => `${prefix}${letter.toUpperCase()}`,
  );

  return result;
}

/**
 * Formata o segmento confirmado para inserção contínua a partir do texto anterior ao cursor:
 * adiciona espaço inicial se necessário (exceto quando começa com pontuação ou quebra de linha)
 * e capitaliza o início de frase.
 */
export function formatSegmentForInsertion(rawSegment: string, charBeforeCursor: string): string {
  const punctuated = applySpokenPunctuation(rawSegment).trim();
  if (!punctuated) return '';

  const lastChar = charBeforeCursor.slice(-1);
  const startsWithPunctuationOrNewline = /^([,.?!;:]|\n)/.test(punctuated);
  const needsLeadingSpace =
    !startsWithPunctuationOrNewline && lastChar.length > 0 && !/[\s\n([{"'“]/.test(lastChar);

  const shouldCapitalizeFirst =
    charBeforeCursor.length === 0 ||
    /[.?!]\s*$/.test(charBeforeCursor) ||
    /\n$/.test(charBeforeCursor);

  let normalized = punctuated;
  if (shouldCapitalizeFirst && /^[a-zà-öø-ÿ]/.test(normalized)) {
    normalized = normalized.charAt(0).toUpperCase() + normalized.slice(1);
  }

  return `${needsLeadingSpace ? ' ' : ''}${normalized}`;
}
