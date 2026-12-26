import {
  AcademicReference,
  Block,
  DocumentMetadata,
  DocumentProject,
  ProjectTemplateType,
  SubImageItem,
  TableMergeRange,
} from '@/types/document';
import { createProjectFromTemplate } from '../../projectTemplates';
import {
  createProjectFromInstitutionalTemplate,
  getAllInstitutionalTemplates,
  getInstitutionalTemplateBySlug,
} from '@/core/templates/institutions';
import { cslToReference } from './cslToReference';
import { extractLatexMetadata } from './latexMetadata';
import { texToPlain } from './texToPlain';
import {
  detectDocxTemplate,
  detectLatexTemplate,
  detectTypstTemplate,
  extractTypstMetadata,
  extractTypstUniverseInfo,
} from './templateDetection';
import {
  ConvertResponse,
  PandocBlock,
  PandocCitation,
  PandocInline,
  PandocMetaValue,
} from './types';

/* -------------------------------------------------------------------------- */
/* Utilitários de texto                                                        */
/* -------------------------------------------------------------------------- */

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function normalizeKey(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[.:]+$/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** Texto puro de uma lista de inlines (sem marcação). */
export function inlinesToText(inlines: PandocInline[]): string {
  let out = '';
  for (const node of inlines) {
    switch (node.t) {
      case 'Str':
        out += node.c;
        break;
      case 'Space':
      case 'SoftBreak':
      case 'LineBreak':
        out += ' ';
        break;
      case 'Emph':
      case 'Underline':
      case 'Strong':
      case 'Strikeout':
      case 'Superscript':
      case 'Subscript':
      case 'SmallCaps':
        out += inlinesToText(node.c);
        break;
      case 'Quoted':
        out += `“${inlinesToText(node.c[1])}”`;
        break;
      case 'Cite':
        out += inlinesToText(node.c[1]);
        break;
      case 'Code':
        out += node.c[1];
        break;
      case 'Math':
        out += texToPlain(node.c[1]);
        break;
      case 'Link':
      case 'Image':
        out += inlinesToText(node.c[1]);
        break;
      case 'Span':
        out += inlinesToText(node.c[1]);
        break;
      default:
        break;
    }
  }
  return out.replace(/\s+/g, ' ').trim();
}

function blocksToText(blocks: PandocBlock[]): string {
  return blocks
    .map((b) => {
      switch (b.t) {
        case 'Plain':
        case 'Para':
          return inlinesToText(b.c);
        case 'Header':
          return inlinesToText(b.c[2]);
        case 'LineBlock':
          return b.c.map(inlinesToText).join(' ');
        case 'BlockQuote':
          return blocksToText(b.c);
        case 'Div':
          return blocksToText(b.c[1]);
        case 'BulletList':
          return b.c.map(blocksToText).join(' ');
        case 'OrderedList':
          return b.c[1].map(blocksToText).join(' ');
        case 'CodeBlock':
          return b.c[1];
        default:
          return '';
      }
    })
    .filter(Boolean)
    .join('\n');
}

/* -------------------------------------------------------------------------- */
/* Contexto de conversão                                                       */
/* -------------------------------------------------------------------------- */

interface MapContext {
  mathTypst: Record<string, string>;
  media: Record<string, string>;
  citeKeyToRef: Map<string, AcademicReference>;
  /** Notas de rodapé e imagens encontradas dentro de inlines, emitidas após o bloco pai. */
  pendingNotes: Block[];
  pendingImages: Block[];
  format: ConvertResponse['format'];
}

const newId = () => crypto.randomUUID();

function firstAuthorSurname(ref: AcademicReference): string {
  const first = ref.authors.split(';')[0]?.trim() ?? '';
  const surname = first.split(',')[0]?.trim() ?? first;
  return surname || 'AUTOR';
}

function extractPage(suffix: PandocInline[]): string | undefined {
  const text = inlinesToText(suffix);
  const m = text.match(/(?:p{1,2}\.?\s*)?(\d+(?:\s*[-–]\s*\d+)?)/i);
  return m ? m[1].replace(/\s+/g, '') : undefined;
}

function citationToHtml(cit: PandocCitation, ctx: MapContext): string | null {
  const ref = ctx.citeKeyToRef.get(cit.citationId);
  if (!ref) return null;
  const mode = cit.citationMode.t === 'AuthorInText' ? 'narrative' : 'parenthetical';
  const page = extractPage(cit.citationSuffix);
  const label = `${firstAuthorSurname(ref)}, ${ref.year}`;
  const pageAttr = page ? ` data-cite-page="${escapeHtml(page)}"` : '';
  return `<cite data-cite-id="${ref.id}" data-cite-mode="${mode}"${pageAttr}>${escapeHtml(label)}</cite>`;
}

function mathToTypst(tex: string, ctx: MapContext): string | null {
  const converted = ctx.mathTypst[tex];
  return converted && converted.trim() ? converted.trim() : null;
}

type PandocAttr = [string, string[], [string, string][]];

const CONTENT_WIDTH_CM = 16; // A4 (21cm) - margens ABNT (3cm + 2cm)

function getAttrValue(attr: unknown, key: string): string | undefined {
  if (!Array.isArray(attr) || !Array.isArray(attr[2])) return undefined;
  const pair = (attr[2] as [string, string][]).find(
    (entry) => Array.isArray(entry) && entry[0]?.toLowerCase() === key.toLowerCase(),
  );
  return pair?.[1]?.trim() || undefined;
}

/** Converte medidas CSS/LaTeX/Word (`4.2cm`, `42mm`, `1.5in`, `120pt`, `0.5\textwidth`, `60%`) para cm. */
function parsePandocDimensionCm(raw?: string): number | undefined {
  if (!raw) return undefined;
  const s = raw.trim().toLowerCase();
  const pct = s.match(/^([\d.]+)\s*%$/);
  if (pct) return (Number.parseFloat(pct[1]) / 100) * CONTENT_WIDTH_CM;
  const texFrac = s.match(/^([\d.]+)\s*\\(?:textwidth|linewidth|columnwidth)$/);
  if (texFrac) return Number.parseFloat(texFrac[1]) * CONTENT_WIDTH_CM;
  const unit = s.match(/^([\d.]+)\s*(cm|mm|in|pt|px)$/);
  if (!unit) return undefined;
  const val = Number.parseFloat(unit[1]);
  if (!Number.isFinite(val) || val <= 0) return undefined;
  switch (unit[2]) {
    case 'cm':
      return val;
    case 'mm':
      return val / 10;
    case 'in':
      return val * 2.54;
    case 'pt':
      return val * 0.0352778;
    case 'px':
      return val * 0.0264583;
    default:
      return undefined;
  }
}

/** Converte `width` de um nó `Image` do Pandoc para percentual (20–100) usado em `meta.imageWidth`. */
function parsePandocImageWidthPct(attr?: unknown): number | undefined {
  const rawWidth = getAttrValue(attr, 'width');
  if (!rawWidth) return undefined;
  const s = rawWidth.trim().toLowerCase();
  const pct = s.match(/^([\d.]+)\s*%$/);
  if (pct) {
    const n = Math.round(Number.parseFloat(pct[1]));
    return Number.isFinite(n) ? Math.max(20, Math.min(100, n)) : undefined;
  }
  const texFrac = s.match(/^([\d.]+)\s*\\(?:textwidth|linewidth|columnwidth)$/);
  if (texFrac) {
    const n = Math.round(Number.parseFloat(texFrac[1]) * 100);
    return Number.isFinite(n) ? Math.max(20, Math.min(100, n)) : undefined;
  }
  const cm = parsePandocDimensionCm(rawWidth);
  if (cm !== undefined) {
    const n = Math.round((cm / CONTENT_WIDTH_CM) * 100);
    return Number.isFinite(n) ? Math.max(20, Math.min(100, n)) : undefined;
  }
  return undefined;
}

function imageBlock(
  target: string,
  captionText: string,
  ctx: MapContext,
  attr?: PandocAttr | unknown,
): Block {
  const dataUrl = ctx.media[target];
  const imageWidth = parsePandocImageWidthPct(attr);
  return {
    id: newId(),
    type: 'image',
    content: '',
    meta: {
      caption: captionText || 'Figura importada',
      source: 'Arquivo importado',
      ...(dataUrl ? { imageDataUrl: dataUrl } : {}),
      ...(imageWidth !== undefined ? { imageWidth } : {}),
    },
  };
}

/** HTML inline compatível com o editor (TipTap) e com richTextToTypst. */
function inlinesToHtml(inlines: PandocInline[], ctx: MapContext): string {
  let out = '';
  for (const node of inlines) {
    switch (node.t) {
      case 'Str':
        out += escapeHtml(node.c);
        break;
      case 'Space':
      case 'SoftBreak':
        out += ' ';
        break;
      case 'LineBreak':
        out += '<br/>';
        break;
      case 'Emph':
        out += `<em>${inlinesToHtml(node.c, ctx)}</em>`;
        break;
      case 'Strong':
        out += `<strong>${inlinesToHtml(node.c, ctx)}</strong>`;
        break;
      case 'Underline':
        out += `<u>${inlinesToHtml(node.c, ctx)}</u>`;
        break;
      case 'Strikeout':
        out += `<s>${inlinesToHtml(node.c, ctx)}</s>`;
        break;
      case 'Superscript':
        out += `<sup>${inlinesToHtml(node.c, ctx)}</sup>`;
        break;
      case 'Subscript':
        out += `<sub>${inlinesToHtml(node.c, ctx)}</sub>`;
        break;
      case 'SmallCaps':
        out += inlinesToHtml(node.c, ctx);
        break;
      case 'Quoted': {
        const [open, close] = node.c[0].t === 'SingleQuote' ? ['‘', '’'] : ['“', '”'];
        out += `${open}${inlinesToHtml(node.c[1], ctx)}${close}`;
        break;
      }
      case 'Cite': {
        const rendered = node.c[0].map((cit) => citationToHtml(cit, ctx));
        if (rendered.every((r) => r !== null)) {
          out += rendered.join(' ');
        } else {
          out += inlinesToHtml(node.c[1], ctx);
        }
        break;
      }
      case 'Code':
        out += `<code>${escapeHtml(node.c[1])}</code>`;
        break;
      case 'Math': {
        const typst = mathToTypst(node.c[1], ctx);
        if (typst) {
          out += `<span data-inline-math="true" data-math="${escapeHtml(typst)}">${escapeHtml(typst)}</span>`;
        } else {
          out += `<code>${escapeHtml(node.c[1])}</code>`;
        }
        break;
      }
      case 'Link': {
        const url = node.c[2][0];
        const inner = inlinesToHtml(node.c[1], ctx);
        out += /^(https?:|mailto:)/i.test(url)
          ? `<a href="${escapeHtml(url)}">${inner}</a>`
          : inner;
        break;
      }
      case 'Image':
        ctx.pendingImages.push(imageBlock(node.c[2][0], inlinesToText(node.c[1]), ctx, node.c[0]));
        break;
      case 'Note': {
        const noteText = blocksToHtmlInline(node.c, ctx);
        if (noteText) ctx.pendingNotes.push({ id: newId(), type: 'footnote', content: noteText });
        break;
      }
      case 'Span':
        out += inlinesToHtml(node.c[1], ctx);
        break;
      case 'RawInline':
        // Comandos LaTeX/Typst/HTML crus não são confiáveis nem renderizáveis no editor
        break;
      default:
        break;
    }
  }
  return out.replace(/\s+/g, ' ').trim();
}

/** Achata blocos simples (Para/Plain) em HTML inline, separando parágrafos com <br/>. */
function blocksToHtmlInline(blocks: PandocBlock[], ctx: MapContext): string {
  return blocks
    .map((b) => {
      if (b.t === 'Para' || b.t === 'Plain') return inlinesToHtml(b.c, ctx);
      if (b.t === 'LineBlock') return b.c.map((l) => inlinesToHtml(l, ctx)).join('<br/>');
      if (b.t === 'Div') return blocksToHtmlInline(b.c[1], ctx);
      return '';
    })
    .filter(Boolean)
    .join('<br/>');
}

function flushPending(ctx: MapContext, out: Block[]): void {
  out.push(...ctx.pendingImages, ...ctx.pendingNotes);
  ctx.pendingImages = [];
  ctx.pendingNotes = [];
}

/* -------------------------------------------------------------------------- */
/* Seções especiais (Resumo, Abstract, Referências…)                           */
/* -------------------------------------------------------------------------- */

type SpecialSection =
  | 'none'
  | 'resumo'
  | 'abstract'
  | 'references'
  | 'acknowledgments'
  | 'dedicatory'
  | 'epigraph'
  | 'skip';

const SPECIAL_HEADINGS: Record<string, SpecialSection> = {
  resumo: 'resumo',
  abstract: 'abstract',
  resumen: 'abstract',
  referencias: 'references',
  'referencias bibliograficas': 'references',
  bibliografia: 'references',
  references: 'references',
  agradecimentos: 'acknowledgments',
  agradecimento: 'acknowledgments',
  dedicatoria: 'dedicatory',
  epigrafe: 'epigraph',
  sumario: 'skip',
  'lista de figuras': 'skip',
  'lista de ilustracoes': 'skip',
  'lista de tabelas': 'skip',
  'lista de quadros': 'skip',
  'lista de abreviaturas e siglas': 'skip',
  'lista de siglas': 'skip',
  'lista de simbolos': 'skip',
};

/** Ambientes de capa/folha de rosto/folha de aprovação dos modelos (abntex2 e variantes institucionais). */
const COVER_DIV_CLASSES = new Set(['capa', 'folhadeaprovacao', 'folhaderosto', 'folhaderostoo', 'titlepage', 'frontcover']);

/** Verdadeiro se o HTML tem texto ou imagem (descarta `<strong></strong>` e similares). */
function hasVisibleContent(html: string): boolean {
  return /<img\b/i.test(html) || /\S/.test(html.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' '));
}

const DIV_SECTIONS: Record<string, SpecialSection> = {
  resumo: 'resumo',
  abstract: 'abstract',
  dedicatoria: 'dedicatory',
  agradecimentos: 'acknowledgments',
  epigrafe: 'epigraph',
};

/** Linhas "TERMO: definição" de listas de siglas/símbolos (DefinitionList ou parágrafos soltos). */
function definitionEntries(blocks: PandocBlock[]): string[] {
  const entries: string[] = [];
  for (const b of blocks) {
    if (b.t === 'DefinitionList') {
      for (const [term, defs] of b.c) {
        const t = inlinesToText(term);
        const d = defs.map(blocksToText).join(' ').replace(/\s+/g, ' ').trim();
        if (t || d) entries.push(t && d ? `${t}: ${d}` : t || d);
      }
    } else if (b.t === 'Div') {
      entries.push(...definitionEntries(b.c[1]));
    } else {
      const text = blocksToText([b]);
      if (text) entries.push(text);
    }
  }
  return entries;
}

/** Linhas "SIGLA: descrição" de um ambiente tabbing (linhas separadas por `\\`). */
function tabbingEntries(blocks: PandocBlock[]): string[] {
  const entries: string[] = [];
  for (const b of blocks) {
    if (b.t !== 'Para' && b.t !== 'Plain') continue;
    let line: PandocInline[] = [];
    const flush = () => {
      const m = inlinesToText(line).match(/^(\S+)\s+(.+)$/);
      if (m) entries.push(`${m[1]}: ${m[2]}`);
      line = [];
    };
    for (const node of b.c) {
      if (node.t === 'LineBreak') flush();
      else line.push(node);
    }
    flush();
  }
  return entries;
}

/** Linhas de cabeçalho que alguns modelos repetem dentro do Resumo (título, autor, orientador). */
function isAbstractHeaderLine(text: string): boolean {
  if (/^(autor|autora|autores|author|authors|orientador|orientadora|coorientador|advisor|supervisor)\s*:/i.test(text)) {
    return true;
  }
  const letters = text.replace(/[^A-Za-zÀ-ÿ]/g, '');
  return letters.length > 20 && letters === letters.toUpperCase();
}

/**
 * `\begin{otherlanguage*}{english}` chega como Div cujo primeiro parágrafo começa com um Span
 * contendo o nome do idioma ("english"). Remove esse marcador.
 */
function stripLanguageMarker(div: Extract<PandocBlock, { t: 'Div' }>): PandocBlock[] {
  const [attr, blocks] = div.c;
  if (!attr[1].some((c) => /^(other|foreign)language\*?$/.test(c))) return blocks;
  const [first, ...rest] = blocks;
  if (!first || (first.t !== 'Para' && first.t !== 'Plain') || first.c[0]?.t !== 'Span') return blocks;
  let inlines = first.c.slice(1);
  while (inlines[0] && (inlines[0].t === 'SoftBreak' || inlines[0].t === 'Space')) inlines = inlines.slice(1);
  return [{ t: first.t, c: inlines }, ...rest];
}

/** Heurística simples para parágrafos de referências ABNT sem .bib: "AUTOR. Título. Local: Editora, Ano." */
function parseReferenceParagraph(text: string): AcademicReference | null {
  const clean = text.trim();
  if (clean.length < 10) return null;
  const yearMatch = clean.match(/\b(1[5-9]\d{2}|20\d{2})\b/);
  const parts = clean.split('. ');
  // Iniciais abreviadas ("SILVA, J. A.") pertencem ao bloco de autoria
  let authorEnd = 0;
  while (authorEnd + 1 < parts.length && /^[A-ZÀ-Ý]$/.test(parts[authorEnd + 1].trim())) {
    authorEnd += 1;
  }
  const authorPart = parts.slice(0, authorEnd + 1).join('. ');
  const authors = /(?:^|[\s,])[A-ZÀ-Ý]$/.test(authorPart) ? `${authorPart}.` : authorPart;
  return {
    id: newId(),
    type: 'book',
    authors: authors.trim() || 'AUTOR DESCONHECIDO',
    title: (parts[authorEnd + 1] || clean).replace(/\.$/, '').trim(),
    year: yearMatch ? yearMatch[1] : '',
    city: '',
    publisher: '',
  };
}

/** Blocos que recebem legenda e fonte ABNT. */
const isFloat = (b: Block) => b.type === 'image' || b.type === 'table' || b.type === 'box';

const CAPTION_RE =/^(figura|imagem|gr[aá]fico|ilustra[cç][aã]o|fotografia|tabela|quadro)\s+\d+[a-z]?\s*[-–—:.]\s*(.+)$/i;
const SOURCE_RE = /^fonte\s*:\s*(.+)$/i;
const QUOTE_TAIL_RE = /\(([A-ZÀ-Ý][^,()]{1,80}),\s*(\d{4}[a-z]?)(?:,\s*p{1,2}\.\s*([\d\s–-]+))?\)\s*\.?\s*$/;

/* -------------------------------------------------------------------------- */
/* Conversão de blocos                                                         */
/* -------------------------------------------------------------------------- */

interface ExtractedSections {
  resumo: string[];
  abstract: string[];
  keywords: string[] | null;
  foreignKeywords: string[] | null;
  acknowledgments: string[];
  dedicatory: string[];
  epigraph: string[];
  referenceParagraphs: string[];
  abbreviations: string[];
  symbols: string[];
}

class BlockMapper {
  private readonly out: Block[] = [];
  private section: SpecialSection = 'none';
  /** Antes do primeiro título estamos na parte pré-textual (listas, resumo…). */
  private seenHeading = false;
  readonly sections: ExtractedSections = {
    resumo: [],
    abstract: [],
    keywords: null,
    foreignKeywords: null,
    acknowledgments: [],
    dedicatory: [],
    epigraph: [],
    referenceParagraphs: [],
    abbreviations: [],
    symbols: [],
  };
  private readonly ctx: MapContext;

  constructor(ctx: MapContext) {
    this.ctx = ctx;
  }

  get blocks(): Block[] {
    return this.out;
  }

  /** Dentro de `apendicesenv`/`anexosenv`: prefixo dos títulos de capítulo. */
  private appendixKind: 'APÊNDICE' | 'ANEXO' | null = null;
  private appendixCount = 0;

  /** Logotipo encontrado na capa do modelo (data URL), usado como brasão da instituição. */
  coverLogo?: string;
  /** Altura original do brasão na capa (em cm), quando informada no AST. */
  coverLogoHeightCm?: number;

  private captureCoverLogo(blocks: PandocBlock[]): void {
    if (this.coverLogo) return;
    const visit = (node: unknown): void => {
      if (this.coverLogo || !node || typeof node !== 'object') return;
      if (Array.isArray(node)) {
        node.forEach(visit);
        return;
      }
      const n = node as { t?: string; c?: unknown };
      if (n.t === 'Image') {
        const parts = n.c as [unknown, unknown, [string, string]];
        const target = parts[2]?.[0];
        const data = target ? this.ctx.media[target] : undefined;
        if (data) {
          this.coverLogo = data;
          const heightCm =
            parsePandocDimensionCm(getAttrValue(parts[0], 'height')) ??
            parsePandocDimensionCm(getAttrValue(parts[0], 'width'));
          if (heightCm !== undefined) {
            this.coverLogoHeightCm = Math.round(Math.max(1.2, Math.min(6.5, heightCm)) * 10) / 10;
          }
        }
        return;
      }
      if (n.c) visit(n.c);
    };
    visit(blocks);
  }

  private emit(block: Block): void {
    this.out.push(block);
    flushPending(this.ctx, this.out);
  }

  private parseKeywords(text: string, re: RegExp): string[] | null {
    const m = text.match(re);
    if (!m) return null;
    return m[1]
      .split(/[;,.]/)
      .map((k) => k.trim())
      .filter(Boolean);
  }

  /** Captura conteúdo de seções especiais; devolve true se o bloco foi consumido. */
  private captureSpecial(block: PandocBlock): boolean {
    if (this.section === 'none') return false;
    if (this.section === 'skip') return true;
    if (block.t === 'Div') {
      for (const inner of stripLanguageMarker(block)) this.captureSpecial(inner);
      return true;
    }
    const text = blocksToText([block]);
    if (!text) return true;

    switch (this.section) {
      case 'resumo': {
        const kw = this.parseKeywords(text, /^palavras[- ]chaves?\s*:\s*(.+)$/i);
        if (kw) this.sections.keywords = kw;
        else if (!isAbstractHeaderLine(text)) this.sections.resumo.push(text);
        return true;
      }
      case 'abstract': {
        const kw = this.parseKeywords(text, /^(?:key[- ]?words?|index terms|palabras clave)\s*:\s*(.+)$/i);
        if (kw) this.sections.foreignKeywords = kw;
        else if (!isAbstractHeaderLine(text)) this.sections.abstract.push(text);
        return true;
      }
      case 'references':
        if (block.t === 'Para' || block.t === 'Plain') {
          this.sections.referenceParagraphs.push(text);
          return true;
        }
        return true;
      case 'acknowledgments':
        this.sections.acknowledgments.push(text);
        return true;
      case 'dedicatory':
        this.sections.dedicatory.push(text);
        return true;
      case 'epigraph':
        this.sections.epigraph.push(text);
        return true;
      default:
        return false;
    }
  }

  processBlocks(blocks: PandocBlock[]): void {
    for (let i = 0; i < blocks.length; i++) {
      const block = blocks[i];

      if (block.t === 'Header') {
        const title = inlinesToText(block.c[2]);
        const special = SPECIAL_HEADINGS[normalizeKey(title)];
        if (special) {
          this.section = special;
          // Mantém o título "Referências" fora do corpo: o gerador já cria a seção
          continue;
        }
        this.section = 'none';
        this.processHeader(block.c[0], block.c[1], block.c[2]);
        continue;
      }

      if (this.captureSpecial(block)) continue;

      // Legenda ABNT acima da figura/tabela ("Figura 1 – Título") seguida do elemento
      if (block.t === 'Para' || block.t === 'Plain') {
        const text = inlinesToText(block.c);
        const captionMatch = text.match(CAPTION_RE);
        const next = blocks[i + 1];
        const nextCanHoldCaption =
          next && (next.t === 'Figure' || next.t === 'Table' || next.t === 'Para' || next.t === 'Plain');
        if (captionMatch && nextCanHoldCaption) {
          const before = this.out.length;
          this.processBlock(next);
          const produced = this.out.slice(before);
          const target = produced.find(isFloat);
          if (target) {
            target.meta = { ...target.meta, caption: captionMatch[2].trim() };
            if (target.type === 'table' && /^quadro/i.test(captionMatch[1])) target.type = 'box';
            i += 1;
            i = this.consumeSourceLine(blocks, i, target);
            continue;
          }
          // Não era legenda: desfaz e trata como parágrafo comum
          this.out.splice(before);
        }
      }

      const before = this.out.length;
      this.processBlock(block);
      const last = this.out.slice(before).find(isFloat);
      if (last) i = this.consumeSourceLine(blocks, i, last);
    }
  }

  /** Texto de uma linha "Fonte: …" com citações escritas como "Sobrenome (ano)". */
  private inlinesToSourceText(inlines: PandocInline[]): string {
    const withCites = inlines.map((node): PandocInline => {
      if (node.t !== 'Cite') return node;
      const labels = node.c[0].map((cit) => {
        const ref = this.ctx.citeKeyToRef.get(cit.citationId);
        if (!ref) return cit.citationId;
        const pretty = firstAuthorSurname(ref)
          .toLowerCase()
          .replace(/(^|[\s-])(\p{L})/gu, (_m, sep: string, ch: string) => sep + ch.toUpperCase());
        return `${pretty} (${ref.year})`;
      });
      return { t: 'Str', c: labels.join('; ') };
    });
    return inlinesToText(withCites);
  }

  /** Se o próximo parágrafo for "Fonte: ...", grava na figura/tabela e o consome. */
  private consumeSourceLine(blocks: PandocBlock[], index: number, target: Block): number {
    // Pula parágrafos vazios (ex.: `\label{}` solto entre a tabela e a fonte)
    let j = index + 1;
    while (j < blocks.length && (blocks[j].t === 'Para' || blocks[j].t === 'Plain') && !blocksToText([blocks[j]])) {
      j++;
    }
    const next = blocks[j];
    if (next && (next.t === 'Para' || next.t === 'Plain')) {
      const m = this.inlinesToSourceText(next.c).match(SOURCE_RE);
      if (m) {
        target.meta = { ...target.meta, source: m[1].replace(/\.$/, '').trim() };
        return j;
      }
    }
    return index;
  }

  private processHeader(level: number, attr: [string, string[], unknown], inlines: PandocInline[]): void {
    const plain = inlinesToText(inlines);
    if (!plain) return;
    if (this.appendixKind && level === 1) {
      const letter = String.fromCharCode(65 + (this.appendixCount++ % 26));
      this.seenHeading = true;
      this.emit({ id: newId(), type: 'unnumbered_heading', content: `${this.appendixKind} ${letter} – ${plain}` });
      return;
    }
    const unnumbered = attr[1].includes('unnumbered');
    const type: Block['type'] = unnumbered
      ? 'unnumbered_heading'
      : (`h${Math.min(Math.max(level, 1), 5)}` as Block['type']);
    // Títulos guardam texto puro no Redija
    this.seenHeading = true;
    this.emit({ id: newId(), type, content: plain });
  }

  private processParagraph(inlines: PandocInline[]): void {
    // Divide o parágrafo em torno de equações em destaque
    let current: PandocInline[] = [];
    const flushParagraph = () => {
      const html = inlinesToHtml(current, this.ctx);
      if (html && hasVisibleContent(html)) {
        this.out.push({ id: newId(), type: 'paragraph', content: `<p>${html}</p>` });
      }
      flushPending(this.ctx, this.out);
      current = [];
    };

    for (const node of inlines) {
      if (node.t === 'Math' && node.c[0].t === 'DisplayMath') {
        flushParagraph();
        const typst = mathToTypst(node.c[1], this.ctx);
        if (typst) {
          this.out.push({ id: newId(), type: 'equation', content: typst, meta: { equationNumbered: true } });
        } else {
          this.out.push({ id: newId(), type: 'code', content: node.c[1], meta: { language: 'latex' } });
        }
        continue;
      }
      current.push(node);
    }
    flushParagraph();
  }

  private processList(items: PandocBlock[][], type: 'bullet' | 'numbered'): void {
    for (const item of items) {
      const [first, ...rest] = item;
      if (first && (first.t === 'Plain' || first.t === 'Para')) {
        const html = inlinesToHtml(first.c, this.ctx);
        if (html) this.emit({ id: newId(), type, content: html });
        else flushPending(this.ctx, this.out);
        this.processBlocks(rest);
      } else {
        this.processBlocks(item);
      }
    }
  }

  private processQuote(blocks: PandocBlock[]): void {
    let html = blocksToHtmlInline(blocks, this.ctx);
    if (!html) return;
    const meta: Block['meta'] = {};

    // Citação com referência explícita ao final: "(SILVA, 2020, p. 12)"
    const tail = html.match(QUOTE_TAIL_RE);
    if (tail) {
      meta.author = tail[1].trim();
      meta.year = tail[2];
      if (tail[3]) meta.page = tail[3].replace(/\s+/g, '');
      html = html.slice(0, tail.index).trim();
    } else {
      const citeId = html.match(/data-cite-id="([^"]+)"/)?.[1];
      const ref = citeId ? [...this.ctx.citeKeyToRef.values()].find((r) => r.id === citeId) : undefined;
      if (ref) {
        meta.author = firstAuthorSurname(ref);
        meta.year = ref.year;
        const page = html.match(/data-cite-page="([^"]+)"/)?.[1];
        if (page) meta.page = page;
      }
    }
    this.emit({ id: newId(), type: 'quote_long', content: html, meta });
  }

  private processTable(block: Extract<PandocBlock, { t: 'Table' }>): void {
    const [, caption, , head, bodies, foot] = block.c;
    type PandocCell = [unknown, unknown, number, number, PandocBlock[]];
    type PandocRow = [unknown, PandocCell[]];

    const rawHeadRows = (head[1] ?? []) as PandocRow[];
    const rawBodyRows = bodies.flatMap((b) => [...b[2], ...b[3]]) as PandocRow[];
    const rawFootRows = ((foot as [unknown, PandocRow[]] | undefined)?.[1] ?? []) as PandocRow[];
    const allRawRows: PandocRow[] = [...rawHeadRows, ...rawBodyRows, ...rawFootRows];
    if (allRawRows.length === 0) return;

    const grid: string[][] = [];
    const occupied = new Set<string>();
    const merges: TableMergeRange[] = [];

    for (let rIdx = 0; rIdx < allRawRows.length; rIdx++) {
      const cells = allRawRows[rIdx][1];
      if (!grid[rIdx]) grid[rIdx] = [];
      let cIdx = 0;
      for (const cell of cells) {
        while (occupied.has(`${rIdx}:${cIdx}`)) cIdx++;
        const rowspan = Math.max(1, Number(cell[2]) || 1);
        const colspan = Math.max(1, Number(cell[3]) || 1);
        const text = blocksToText(cell[4]).replace(/\n/g, ' ').trim();
        grid[rIdx][cIdx] = text;

        if (rowspan > 1 || colspan > 1) {
          merges.push({ row: rIdx, col: cIdx, rowspan, colspan });
        }
        for (let dr = 0; dr < rowspan; dr++) {
          for (let dc = 0; dc < colspan; dc++) {
            if (dr === 0 && dc === 0) continue;
            occupied.add(`${rIdx + dr}:${cIdx + dc}`);
            if (!grid[rIdx + dr]) grid[rIdx + dr] = [];
            if (grid[rIdx + dr][cIdx + dc] === undefined) {
              grid[rIdx + dr][cIdx + dc] = '';
            }
          }
        }
        cIdx += colspan;
      }
    }

    const colCount = Math.max(...grid.map((r) => r.length), 0);
    if (colCount === 0) return;
    const normalizedGrid = grid.map((r) =>
      Array.from({ length: colCount }, (_, i) => r[i] ?? ''),
    );

    const headers = normalizedGrid[0] ?? [];
    const rows = normalizedGrid.slice(1);
    if (headers.length === 0) return;

    const captionText = blocksToText(caption[1]);
    const captionMatch = captionText.match(CAPTION_RE);
    this.emit({
      id: newId(),
      type: captionMatch && /^quadro/i.test(captionMatch[1]) ? 'box' : 'table',
      content: '',
      meta: {
        headers,
        rows,
        ...(merges.length > 0 ? { tableMerges: merges } : {}),
        caption: (captionMatch ? captionMatch[2] : captionText) || 'Tabela importada',
        source: 'Arquivo importado',
      },
    });
  }

  private processBlock(block: PandocBlock): void {
    switch (block.t) {
      case 'Para':
      case 'Plain':
        this.processParagraph(block.c);
        return;
      case 'LineBlock': {
        const html = block.c.map((l) => inlinesToHtml(l, this.ctx)).join('<br/>');
        if (html) this.emit({ id: newId(), type: 'paragraph', content: `<p>${html}</p>` });
        return;
      }
      case 'Header':
        this.processHeader(block.c[0], block.c[1], block.c[2]);
        return;
      case 'BulletList':
        this.processList(block.c, 'bullet');
        return;
      case 'OrderedList':
        this.processList(block.c[1], 'numbered');
        return;
      case 'DefinitionList':
        for (const [term, defs] of block.c) {
          const termHtml = inlinesToHtml(term, this.ctx);
          const defHtml = defs.map((d) => blocksToHtmlInline(d, this.ctx)).join(' ');
          this.emit({
            id: newId(),
            type: 'paragraph',
            content: `<p><strong>${termHtml}</strong>: ${defHtml}</p>`,
          });
        }
        return;
      case 'BlockQuote':
        this.processQuote(block.c);
        return;
      case 'CodeBlock': {
        const lang = block.c[0][1][0];
        this.emit({
          id: newId(),
          type: 'code',
          content: block.c[1],
          meta: lang ? { language: lang } : undefined,
        });
        return;
      }
      case 'Table':
        this.processTable(block);
        return;
      case 'Figure': {
        const [, caption, content] = block.c;
        const captionText = blocksToText(caption[1]);
        const before = this.out.length;
        this.processBlocks(content);
        const emitted = this.out.slice(before);
        const imageBlocks = emitted.filter((b) => b.type === 'image');
        if (imageBlocks.length > 1) {
          // Consolida subfiguras (\begin{subfigure}) em um único bloco com meta.subImages (até 4 imagens)
          const [primary, ...extras] = imageBlocks;
          const subImages: SubImageItem[] = extras.slice(0, 3).map((extra, idx) => ({
            id: extra.id,
            dataUrl: extra.meta?.imageDataUrl ?? '',
            label:
              extra.meta?.caption && extra.meta.caption !== 'Figura importada'
                ? extra.meta.caption
                : `(${String.fromCharCode(97 + idx + 1)})`,
          }));
          primary.meta = {
            ...primary.meta,
            subImages: [...(primary.meta?.subImages ?? []), ...subImages].slice(0, 3),
          };
          const extraIds = new Set(extras.slice(0, 3).map((e) => e.id));
          for (let i = this.out.length - 1; i >= before; i--) {
            if (extraIds.has(this.out[i].id)) {
              this.out.splice(i, 1);
            }
          }
        }
        const img = this.out.slice(before).find(isFloat);
        if (img && captionText) {
          const m = captionText.match(CAPTION_RE);
          img.meta = { ...img.meta, caption: m ? m[2] : captionText };
        }
        return;
      }
      case 'Div': {
        const classes = block.c[0][1];
        if (classes.includes('citacao')) {
          this.processQuote(block.c[1]);
          return;
        }
        if (classes.includes('redijaquadro') || classes.includes('quadro')) {
          const before = this.out.length;
          this.processBlocks(block.c[1]);
          for (const b of this.out.slice(before)) if (b.type === 'table') b.type = 'box';
          return;
        }
        // Apêndices/anexos (abntex2): capítulos viram títulos "APÊNDICE A – …", sem numeração de capítulo
        const appendixKind = classes.includes('apendicesenv')
          ? 'APÊNDICE'
          : classes.includes('anexosenv')
            ? 'ANEXO'
            : null;
        if (appendixKind) {
          const previous = this.appendixKind;
          this.appendixKind = appendixKind;
          this.appendixCount = 0;
          this.section = 'none';
          this.processBlocks(block.c[1]);
          this.appendixKind = previous;
          return;
        }
        // Capa, folha de rosto e folha de aprovação vêm do modelo: o Redija gera as suas a partir dos
        // metadados. Só aproveitamos o brasão/logotipo da capa.
        if (classes.some((c) => COVER_DIV_CLASSES.has(c))) {
          this.captureCoverLogo(block.c[1]);
          return;
        }
        const listTarget = classes.includes('redijasiglas') || classes.includes('siglas')
          ? this.sections.abbreviations
          : classes.includes('redijasimbolos') || classes.includes('simbolos')
            ? this.sections.symbols
            : null;
        if (listTarget) {
          listTarget.push(...definitionEntries(block.c[1]));
          return;
        }
        // Lista de siglas montada com `tabbing` (SIGLA \> descrição) antes do primeiro capítulo
        if (classes.includes('tabbing') && !this.seenHeading) {
          this.sections.abbreviations.push(...tabbingEntries(block.c[1]));
          return;
        }
        const divSection = classes.map((c) => DIV_SECTIONS[c]).find(Boolean);
        if (divSection) {
          const previous = this.section;
          // abntex2: o segundo ambiente "resumo" costuma ser o resumo em língua estrangeira
          this.section =
            divSection === 'resumo' && this.sections.resumo.length > 0 ? 'abstract' : divSection;
          for (const inner of block.c[1]) {
            if (inner.t === 'Header') continue;
            this.captureSpecial(inner);
          }
          this.section = previous;
          return;
        }
        this.processBlocks(stripLanguageMarker(block));
        return;
      }
      case 'RawBlock': {
        const [fmt, raw] = block.c;
        if (fmt === 'typst' && raw.trim()) {
          this.emit({ id: newId(), type: 'raw_typst', content: raw.trim() });
        } else if (fmt === 'latex' && /\\(?:newpage|clearpage|pagebreak)\b/.test(raw)) {
          this.emit({ id: newId(), type: 'pagebreak', content: '' });
        }
        return;
      }
      case 'HorizontalRule':
      default:
        return;
    }
  }
}

/* -------------------------------------------------------------------------- */
/* Metadados                                                                   */
/* -------------------------------------------------------------------------- */

function metaToText(value: PandocMetaValue | undefined): string {
  if (!value) return '';
  switch (value.t) {
    case 'MetaString':
      return value.c.trim();
    case 'MetaInlines':
      return inlinesToText(value.c);
    case 'MetaBlocks':
      return blocksToText(value.c);
    case 'MetaBool':
      return '';
    case 'MetaList':
      return value.c.map(metaToText).filter(Boolean).join('; ');
    case 'MetaMap':
      return metaToText(value.c.name ?? value.c.nome);
    default:
      return '';
  }
}

function metaToList(value: PandocMetaValue | undefined): string[] {
  if (!value) return [];
  if (value.t === 'MetaList') return value.c.map(metaToText).filter(Boolean);
  return metaToText(value)
    .split(/[;,]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

const META_KEYS: Record<string, (keyof DocumentMetadata)[]> = {
  title: ['title'],
  titulo: ['title'],
  subtitle: ['subtitle'],
  subtitulo: ['subtitle'],
  author: ['author'],
  autor: ['author'],
  autores: ['author'],
  advisor: ['advisor'],
  orientador: ['advisor'],
  orientadora: ['advisor'],
  coorientador: ['coadvisor'],
  institution: ['institution'],
  institute: ['institution'],
  instituicao: ['institution'],
  course: ['course'],
  curso: ['course'],
  location: ['location'],
  local: ['location'],
  abstract: ['abstract'],
  resumo: ['abstract'],
};

function metadataFromAst(meta: Record<string, PandocMetaValue>): {
  fields: Partial<DocumentMetadata>;
  keywords: string[];
} {
  const fields: Partial<DocumentMetadata> = {};
  for (const [rawKey, value] of Object.entries(meta)) {
    const key = normalizeKey(rawKey);
    const targets = META_KEYS[key];
    if (targets) {
      const text = metaToText(value);
      if (text) for (const t of targets) (fields as Record<string, string>)[t] = text;
    }
  }
  const dateText = metaToText(meta.date ?? meta.data ?? meta.ano ?? meta.year);
  const year = dateText.match(/\b(1[5-9]\d{2}|20\d{2})\b/)?.[1];
  if (year) fields.year = year;

  const keywords = metaToList(meta.keywords ?? meta['palavras-chave'] ?? meta.palavraschave);
  return { fields, keywords };
}

/* -------------------------------------------------------------------------- */
/* Projeto base (template + metadados do preâmbulo)                            */
/* -------------------------------------------------------------------------- */

function detectInstitutionalTemplate(
  response: ConvertResponse,
  plainText: string,
) {
  const localPkgs = (response.localPackages ?? []).join(' ');
  const haystack = [
    localPkgs,
    (response.mainSource ?? '').slice(0, 12_000),
    plainText.slice(0, 2_000),
  ]
    .join('\n')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  const templates = getAllInstitutionalTemplates();
  for (const model of templates) {
    // 1. Pacote .sty local específico (ex.: cchetex -> UNEB)
    if (
      localPkgs &&
      (model.aliases ?? []).some(
        (alias) =>
          alias.length >= 4 &&
          new RegExp(`\\b${alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(localPkgs),
      )
    ) {
      return model;
    }
    // 2. Nome oficial completo da instituição
    const normName = model.institutionName
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    if (
      normName.length >= 6 &&
      new RegExp(normName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i').test(haystack)
    ) {
      return model;
    }
    // 3. Sigla oficial exata em maiúsculas (ex.: UNEB, USP, UNICAMP, UFMG, IFSP, PUC-SP)
    const acronym = model.institutionAcronym
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    if (
      acronym.length >= 3 &&
      new RegExp(`\\b${acronym.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(haystack)
    ) {
      return model;
    }
  }
  return undefined;
}

function baseProjectFor(response: ConvertResponse, projectName: string, plainText: string): DocumentProject {
  const source = response.mainSource ?? '';
  const detectedInstitutional = detectInstitutionalTemplate(response, plainText);
  if (detectedInstitutional) {
    return createProjectFromInstitutionalTemplate(detectedInstitutional, { customName: projectName });
  }
  let template: ProjectTemplateType;
  if (response.format === 'latex') template = detectLatexTemplate(source);
  else if (response.format === 'typst') template = detectTypstTemplate(source);
  else template = detectDocxTemplate(plainText);

  const base = createProjectFromTemplate(template, projectName);
  if (template === 'universe_custom' && base.templateConfig) {
    const { pkg, entrypoint } = extractTypstUniverseInfo(source);
    if (pkg) base.templateConfig.universePackage = pkg;
    if (entrypoint) base.templateConfig.universeEntrypoint = entrypoint;
  }
  return base;
}

/** Metadados lidos direto do fonte (preâmbulo LaTeX ou parâmetros do `#show:` do Typst). */
function sourceMetadataFor(response: ConvertResponse): Partial<DocumentMetadata> {
  if (!response.mainSource) return {};
  if (response.format === 'latex') return extractLatexMetadata(response.mainSource);
  if (response.format === 'typst') return extractTypstMetadata(response.mainSource);
  return {};
}

/**
 * Campos de conteúdo que o modelo preenche com texto de exemplo ("Estudo experimental ou revisão
 * sistemática…"). Se o documento importado não trouxe valor próprio, o exemplo não deve virar
 * conteúdo do trabalho. Campos de identificação (autor, orientador, instituição) ficam como
 * estão, pois funcionam como lembrete do que preencher na capa.
 */
const CONTENT_PLACEHOLDER_FIELDS = [
  'subtitle',
  'course',
  'nature',
  'abstract',
  'keywords',
  'foreignAbstract',
  'foreignKeywords',
  'dedicatory',
  'acknowledgments',
  'epigraph',
  'epigraphAuthor',
  'abbreviations',
  'symbols',
] as const;

function clearTemplatePlaceholders(
  metadata: DocumentMetadata,
  template?: ProjectTemplateType,
  institutionalSlug?: string,
): void {
  const instModel = institutionalSlug ? getInstitutionalTemplateBySlug(institutionalSlug) : undefined;
  const defaults = instModel
    ? createProjectFromInstitutionalTemplate(instModel).metadata
    : createProjectFromTemplate(template ?? 'tcc').metadata;
  const record = metadata as unknown as Record<string, unknown>;
  const defaultRecord = defaults as unknown as Record<string, unknown>;
  for (const field of CONTENT_PLACEHOLDER_FIELDS) {
    const current = record[field];
    if (current === undefined || JSON.stringify(current) !== JSON.stringify(defaultRecord[field])) continue;
    // Para modelos institucionais (ex.: UNEB), mantém curso e natureza padrão se coincidirem com o original
    if (instModel && (field === 'course' || field === 'nature')) continue;
    record[field] = Array.isArray(current) ? [] : '';
  }
}

/* -------------------------------------------------------------------------- */
/* Ponto de entrada                                                            */
/* -------------------------------------------------------------------------- */

/**
 * Converte a resposta do serviço de importação (AST do Pandoc + mídia + bibliografia)
 * em um DocumentProject do Redija.
 */
export function pandocResponseToProject(response: ConvertResponse, projectName: string): DocumentProject {
  const bibRefs = (response.bibliography ?? []).map((item) => ({ key: item.id, ref: cslToReference(item) }));
  const citeKeyToRef = new Map(bibRefs.map(({ key, ref }) => [key, ref]));

  const ctx: MapContext = {
    mathTypst: response.mathTypst ?? {},
    media: response.media ?? {},
    citeKeyToRef,
    pendingNotes: [],
    pendingImages: [],
    format: response.format,
  };

  const mapper = new BlockMapper(ctx);
  mapper.processBlocks(response.ast.blocks ?? []);
  const blocks = mapper.blocks;
  const { sections } = mapper;

  const astMeta = metadataFromAst(response.ast.meta ?? {});
  const plainText = [astMeta.fields.title ?? '', blocksToText(response.ast.blocks ?? [])].join('\n');
  const base = baseProjectFor(response, projectName, plainText);
  const sourceMeta = sourceMetadataFor(response);

  const metadata: DocumentMetadata = { ...base.metadata, ...sourceMeta, ...astMeta.fields };
  if (sections.resumo.length > 0) {
    metadata.abstract = sections.resumo.join('\n');
    if (sections.abstract.length > 0) metadata.foreignAbstract = sections.abstract.join('\n');
  } else if (sections.abstract.length > 0) {
    if (astMeta.fields.abstract) metadata.foreignAbstract = sections.abstract.join('\n');
    else metadata.abstract = sections.abstract.join('\n');
  }
  if (sections.keywords?.length) metadata.keywords = sections.keywords;
  else if (astMeta.keywords.length > 0) metadata.keywords = astMeta.keywords;
  if (sections.foreignKeywords?.length) metadata.foreignKeywords = sections.foreignKeywords;
  if (sections.acknowledgments.length > 0) metadata.acknowledgments = sections.acknowledgments.join('\n');
  if (sections.dedicatory.length > 0) metadata.dedicatory = sections.dedicatory.join('\n');
  if (sections.epigraph.length > 0) metadata.epigraph = sections.epigraph.join('\n');
  if (sections.abbreviations.length > 0) metadata.abbreviations = sections.abbreviations.join('\n');
  else if (response.acronyms?.length) metadata.abbreviations = response.acronyms.join('\n');
  if (sections.symbols.length > 0) metadata.symbols = sections.symbols.join('\n');

  // Word/Markdown sem estilo "Título": usa o primeiro h1 como título do trabalho
  if (!astMeta.fields.title && (response.format === 'docx' || response.format === 'markdown')) {
    const firstH1 = blocks.find((b) => b.type === 'h1');
    if (firstH1) metadata.title = firstH1.content;
  }

  clearTemplatePlaceholders(metadata, base.templateType, base.institutionalTemplateSlug);

  // Aproveita o brasão/logotipo encontrado na capa do documento original (e sua altura real)
  if (mapper.coverLogo) metadata.institutionLogoDataUrl = mapper.coverLogo;
  const templateConfig =
    mapper.coverLogoHeightCm && base.templateConfig
      ? { ...base.templateConfig, coverLogoHeightCm: mapper.coverLogoHeightCm }
      : base.templateConfig;

  let references: AcademicReference[] = bibRefs.map(({ ref }) => ref);
  if (references.length === 0) {
    references = sections.referenceParagraphs
      .map(parseReferenceParagraph)
      .filter((r): r is AcademicReference => r !== null);
  }

  return {
    ...base,
    name: projectName,
    metadata,
    ...(templateConfig ? { templateConfig } : {}),
    blocks: blocks.length > 0 ? blocks : base.blocks,
    references,
    updatedAt: new Date().toISOString(),
  };
}
