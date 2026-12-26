// =====================================================================
// RedijaApp: Normalizador e Validador de Schema de Projetos
// Blindagem contra regressão de dados e retrocompatibilidade com versões antigas.
// =====================================================================

import {
  DocumentProject,
  DocumentMetadata,
  Block,
  AcademicReference,
  TemplateConfig,
  DEFAULT_TEMPLATE_CONFIG,
  ProjectTemplateType,
  NormPresetId,
  PresentationAspectRatio,
  PresentationTheme,
  SidebarConfig,
  ProjectJourneyData,
  UnlockedAchievementRecord,
  ProjectPdfExportEvent,
  ProjectMilestoneEvent,
  FontFamilyId,
  CitationFormat,
  ReferenceHighlight,
  ReferenceAlignment,
  ReferenceSpacing,
  PaperSize,
  PageOrientation,
  DocumentLanguage,
  BodyAlignment,
  PageNumberingPosition,
  HeadingNumberingStyle,
  ReferenceOrdering,
  ReferenceEntryFormat,
  BibliographyEngine,
  CslStyle,
  WritingGoals,
  WritingMilestone,
  DailyWritingLogEntry,
  DailyTargetLock,
  WritingReminderConfig,
  ProjectFormat,
  ProjectFormatsMap,
  HeadingLevelKey,
  HeadingStylesMap,
  DocumentPreTextualElementId,
  HorizontalAlign,
  BlockAlignment,
  ListMarkerStyle,
  TableFontSizeScale,
  TableMergeRange,
} from '@/types/document';
import { VALID_FONT_FAMILY_IDS, sanitizeCustomFontFamily } from '@/core/typst/fontCatalog';

/**
 * Normaliza e valida um objeto desconhecido para o schema DocumentProject estrito.
 * Preenche lacunas de dados antigos com padrões seguros da ABNT.
 */
export function normalizeProject(raw: unknown): DocumentProject {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Formato de projeto inválido: esperado um objeto estruturado.');
  }

  const data = raw as Record<string, unknown>;

  // ID do projeto
  const id = typeof data.id === 'string' && data.id.trim() ? data.id.trim() : crypto.randomUUID();

  // Nome do projeto
  const name =
    typeof data.name === 'string' && data.name.trim()
      ? data.name.trim()
      : 'Trabalho Acadêmico sem Título';

  // Template Type
  const validTemplates: ProjectTemplateType[] = [
    'tcc',
    'artigo',
    'relatorio',
    'projeto_pesquisa',
    'em_branco',
    'sbc',
    'ieee',
    'poster',
    'presentation',
    'universe_custom',
  ];
  const templateType: ProjectTemplateType =
    typeof data.templateType === 'string' &&
    validTemplates.includes(data.templateType as ProjectTemplateType)
      ? (data.templateType as ProjectTemplateType)
      : 'tcc';

  // Metadados
  const rawMeta = (
    data.metadata && typeof data.metadata === 'object' ? data.metadata : {}
  ) as Record<string, unknown>;

  const DEMO_TCC_TITLE =
    'Desenvolvimento de uma Plataforma Automatizada para Redação Científica em Conformidade com as Normas da ABNT';
  const rawTitle = typeof rawMeta.title === 'string' ? rawMeta.title : name;
  const rawAuthor = typeof rawMeta.author === 'string' ? rawMeta.author : 'Nome do Autor';
  // Migra o nome do autor do documento de exemplo legado (antes usava o nome do mantenedor).
  const isLegacyDemoAuthor =
    rawTitle === DEMO_TCC_TITLE && /^vin[ií]cius\s+candeias$/i.test(rawAuthor.trim());

  const metadata: DocumentMetadata = {
    title: rawTitle,
    subtitle: typeof rawMeta.subtitle === 'string' ? rawMeta.subtitle : '',
    author: isLegacyDemoAuthor ? 'Nome do Autor' : rawAuthor,
    advisor: typeof rawMeta.advisor === 'string' ? rawMeta.advisor : '',
    coadvisor: typeof rawMeta.coadvisor === 'string' ? rawMeta.coadvisor : undefined,
    nature: typeof rawMeta.nature === 'string' ? rawMeta.nature : '',
    institution:
      typeof rawMeta.institution === 'string' && rawMeta.institution
        ? rawMeta.institution
        : 'Nome da Instituição de Ensino',
    course: typeof rawMeta.course === 'string' ? rawMeta.course : '',
    location:
      typeof rawMeta.location === 'string' && rawMeta.location ? rawMeta.location : 'Cidade - UF',
    year:
      typeof rawMeta.year === 'string' && rawMeta.year
        ? rawMeta.year
        : String(new Date().getFullYear()),
    abstract: typeof rawMeta.abstract === 'string' ? rawMeta.abstract : '',
    keywords: Array.isArray(rawMeta.keywords)
      ? rawMeta.keywords.filter((k): k is string => typeof k === 'string')
      : [],
    includeApprovalPage: Boolean(rawMeta.includeApprovalPage),
    approvalDate: typeof rawMeta.approvalDate === 'string' ? rawMeta.approvalDate : undefined,
    committeeMembers: Array.isArray(rawMeta.committeeMembers)
      ? rawMeta.committeeMembers.filter((m): m is string => typeof m === 'string')
      : undefined,
    dedicatory: typeof rawMeta.dedicatory === 'string' ? rawMeta.dedicatory : undefined,
    acknowledgments:
      typeof rawMeta.acknowledgments === 'string' ? rawMeta.acknowledgments : undefined,
    epigraph: typeof rawMeta.epigraph === 'string' ? rawMeta.epigraph : undefined,
    epigraphAuthor: typeof rawMeta.epigraphAuthor === 'string' ? rawMeta.epigraphAuthor : undefined,
    foreignAbstract:
      typeof rawMeta.foreignAbstract === 'string' ? rawMeta.foreignAbstract : undefined,
    foreignKeywords: Array.isArray(rawMeta.foreignKeywords)
      ? rawMeta.foreignKeywords.filter((k): k is string => typeof k === 'string')
      : undefined,
    includeFiguresList: Boolean(rawMeta.includeFiguresList),
    includeTablesList: Boolean(rawMeta.includeTablesList),
    includeBoxesList: Boolean(rawMeta.includeBoxesList),
    abbreviations: typeof rawMeta.abbreviations === 'string' ? rawMeta.abbreviations : undefined,
    symbols: typeof rawMeta.symbols === 'string' ? rawMeta.symbols : undefined,
    glossary: typeof rawMeta.glossary === 'string' ? rawMeta.glossary : undefined,
    appendices: typeof rawMeta.appendices === 'string' ? rawMeta.appendices : undefined,
    annexes: typeof rawMeta.annexes === 'string' ? rawMeta.annexes : undefined,
    institutionLogoDataUrl:
      typeof rawMeta.institutionLogoDataUrl === 'string'
        ? rawMeta.institutionLogoDataUrl
        : undefined,
    coverBackgroundImageDataUrl:
      typeof rawMeta.coverBackgroundImageDataUrl === 'string'
        ? rawMeta.coverBackgroundImageDataUrl
        : undefined,
  };

  // Configuração do Template com validação estrita e coerção de tipos
  const rawConfig = (
    data.templateConfig && typeof data.templateConfig === 'object' ? data.templateConfig : {}
  ) as Record<string, unknown>;

  const SAFE_PKG_REGEX = /^@[a-zA-Z0-9_-]+\/[a-zA-Z0-9_-]+:[0-9.]+$/;
  const SAFE_IDENT_REGEX = /^[a-zA-Z0-9_-]+$/;

  const validPresets: NormPresetId[] = [
    'abnt_classic',
    'abnt_2023',
    'article_1col',
    'article_2col',
    'apa_7',
    'sbc',
    'ieee',
    'poster',
    'presentation',
    'universe_custom',
    'custom',
  ];

  const validCitationFormats: CitationFormat[] = [
    'abnt_upper',
    'abnt_titlecase',
    'ieee_numeric',
    'superscript',
    'author_date',
  ];
  const validHighlights: ReferenceHighlight[] = ['bold', 'italic', 'underline', 'none'];
  const validAlignments: ReferenceAlignment[] = ['left', 'justify'];
  const validSpacings: ReferenceSpacing[] = ['single_blank', 'compact', 'double'];

  const sanitizedPreset: NormPresetId =
    typeof rawConfig.preset === 'string' && validPresets.includes(rawConfig.preset as NormPresetId)
      ? (rawConfig.preset as NormPresetId)
      : DEFAULT_TEMPLATE_CONFIG.preset;

  const sanitizedFontFamily: FontFamilyId =
    typeof rawConfig.fontFamily === 'string' &&
    VALID_FONT_FAMILY_IDS.has(rawConfig.fontFamily as FontFamilyId)
      ? (rawConfig.fontFamily as FontFamilyId)
      : DEFAULT_TEMPLATE_CONFIG.fontFamily;

  const sanitizedCustomFont = sanitizeCustomFontFamily(
    typeof rawConfig.customFontFamily === 'string' ? rawConfig.customFontFamily : undefined,
  );

  const sanitizedCitationFormat: CitationFormat =
    typeof rawConfig.citationFormat === 'string' &&
    validCitationFormats.includes(rawConfig.citationFormat as CitationFormat)
      ? (rawConfig.citationFormat as CitationFormat)
      : rawConfig.citationStyle === 'uppercase'
        ? 'abnt_upper'
        : sanitizedPreset === 'ieee'
          ? 'ieee_numeric'
          : (DEFAULT_TEMPLATE_CONFIG.citationFormat ?? 'abnt_titlecase');

  const sanitizedCitationStyle: 'uppercase' | 'titlecase' =
    rawConfig.citationStyle === 'uppercase'
      ? 'uppercase'
      : rawConfig.citationStyle === 'titlecase'
        ? 'titlecase'
        : sanitizedCitationFormat === 'abnt_upper'
          ? 'uppercase'
          : DEFAULT_TEMPLATE_CONFIG.citationStyle;

  const sanitizedHighlight: ReferenceHighlight =
    typeof rawConfig.referenceHighlight === 'string' &&
    validHighlights.includes(rawConfig.referenceHighlight as ReferenceHighlight)
      ? (rawConfig.referenceHighlight as ReferenceHighlight)
      : DEFAULT_TEMPLATE_CONFIG.referenceHighlight;

  const sanitizedAlignment: ReferenceAlignment =
    typeof rawConfig.referenceAlignment === 'string' &&
    validAlignments.includes(rawConfig.referenceAlignment as ReferenceAlignment)
      ? (rawConfig.referenceAlignment as ReferenceAlignment)
      : (DEFAULT_TEMPLATE_CONFIG.referenceAlignment ?? 'left');

  const sanitizedSpacing: ReferenceSpacing =
    typeof rawConfig.referenceSpacing === 'string' &&
    validSpacings.includes(rawConfig.referenceSpacing as ReferenceSpacing)
      ? (rawConfig.referenceSpacing as ReferenceSpacing)
      : (DEFAULT_TEMPLATE_CONFIG.referenceSpacing ?? 'single_blank');

  const clampFontSize = (raw: unknown): number => {
    if (typeof raw !== 'number' || !Number.isFinite(raw)) {
      return DEFAULT_TEMPLATE_CONFIG.fontSizePt;
    }
    const clamped = Math.min(24, Math.max(8, raw));
    return Math.round(clamped * 2) / 2;
  };

  const validBodyAlignments: BodyAlignment[] = ['justify', 'left'];
  const validPaperSizes: PaperSize[] = ['a4', 'letter', 'a5'];
  const validOrientations: PageOrientation[] = ['portrait', 'landscape'];
  const validLanguages: DocumentLanguage[] = ['pt', 'en', 'es'];
  const validPageNumberings: PageNumberingPosition[] = [
    'top_right',
    'bottom_center',
    'bottom_right',
    'none',
  ];
  const validHeadingNumberings: HeadingNumberingStyle[] = ['1.1', 'I.A', '1.', 'none'];
  const validRefOrderings: ReferenceOrdering[] = ['alphabetical', 'citation_order'];
  const validRefEntryFormats: ReferenceEntryFormat[] = ['auto', 'abnt', 'apa', 'ieee'];
  const validBibEngines: BibliographyEngine[] = ['redija_custom', 'typst_csl'];
  const validCslStyles: CslStyle[] = [
    'associacao-brasileira-de-normas-tecnicas',
    'apa',
    'ieee',
    'chicago-author-date',
    'vancouver',
    'harvard-cite-them-right',
  ];

  const sanitizedRunningHeader =
    typeof rawConfig.runningHeader === 'string'
      ? rawConfig.runningHeader
          .replace(/[\r\n\t]+/g, ' ')
          .trim()
          .slice(0, 120)
      : undefined;

  const templateConfig: TemplateConfig = {
    ...DEFAULT_TEMPLATE_CONFIG,
    preset: sanitizedPreset,
    fontFamily: sanitizedFontFamily,
    ...(sanitizedCustomFont ? { customFontFamily: sanitizedCustomFont } : {}),
    fontSizePt: clampFontSize(rawConfig.fontSizePt),
    lineSpacing:
      rawConfig.lineSpacing === '1.0' || rawConfig.lineSpacing === '2.0'
        ? rawConfig.lineSpacing
        : '1.5',
    paragraphIndentCm:
      typeof rawConfig.paragraphIndentCm === 'number' &&
      Number.isFinite(rawConfig.paragraphIndentCm) &&
      rawConfig.paragraphIndentCm >= 0
        ? rawConfig.paragraphIndentCm
        : DEFAULT_TEMPLATE_CONFIG.paragraphIndentCm,
    marginTopCm:
      typeof rawConfig.marginTopCm === 'number' &&
      Number.isFinite(rawConfig.marginTopCm) &&
      rawConfig.marginTopCm >= 0
        ? rawConfig.marginTopCm
        : DEFAULT_TEMPLATE_CONFIG.marginTopCm,
    marginLeftCm:
      typeof rawConfig.marginLeftCm === 'number' &&
      Number.isFinite(rawConfig.marginLeftCm) &&
      rawConfig.marginLeftCm >= 0
        ? rawConfig.marginLeftCm
        : DEFAULT_TEMPLATE_CONFIG.marginLeftCm,
    marginBottomCm:
      typeof rawConfig.marginBottomCm === 'number' &&
      Number.isFinite(rawConfig.marginBottomCm) &&
      rawConfig.marginBottomCm >= 0
        ? rawConfig.marginBottomCm
        : DEFAULT_TEMPLATE_CONFIG.marginBottomCm,
    marginRightCm:
      typeof rawConfig.marginRightCm === 'number' &&
      Number.isFinite(rawConfig.marginRightCm) &&
      rawConfig.marginRightCm >= 0
        ? rawConfig.marginRightCm
        : DEFAULT_TEMPLATE_CONFIG.marginRightCm,
    columns: rawConfig.columns === 3 ? 3 : rawConfig.columns === 2 ? 2 : 1,
    includeCoverPage:
      typeof rawConfig.includeCoverPage === 'boolean'
        ? rawConfig.includeCoverPage
        : DEFAULT_TEMPLATE_CONFIG.includeCoverPage,
    includeTitlePage:
      typeof rawConfig.includeTitlePage === 'boolean'
        ? rawConfig.includeTitlePage
        : DEFAULT_TEMPLATE_CONFIG.includeTitlePage,
    includeToc:
      typeof rawConfig.includeToc === 'boolean'
        ? rawConfig.includeToc
        : DEFAULT_TEMPLATE_CONFIG.includeToc,
    citationStyle: sanitizedCitationStyle,
    citationFormat: sanitizedCitationFormat,
    referenceHighlight: sanitizedHighlight,
    referenceAlignment: sanitizedAlignment,
    referenceSpacing: sanitizedSpacing,
    ...(typeof rawConfig.bodyAlignment === 'string' &&
    validBodyAlignments.includes(rawConfig.bodyAlignment as BodyAlignment)
      ? { bodyAlignment: rawConfig.bodyAlignment as BodyAlignment }
      : {}),
    ...(typeof rawConfig.paragraphSpacingEm === 'number' &&
    Number.isFinite(rawConfig.paragraphSpacingEm)
      ? {
          paragraphSpacingEm:
            Math.round(Math.min(3, Math.max(0, rawConfig.paragraphSpacingEm)) * 100) / 100,
        }
      : {}),
    ...(typeof rawConfig.paperSize === 'string' &&
    validPaperSizes.includes(rawConfig.paperSize as PaperSize)
      ? { paperSize: rawConfig.paperSize as PaperSize }
      : {}),
    ...(typeof rawConfig.pageOrientation === 'string' &&
    validOrientations.includes(rawConfig.pageOrientation as PageOrientation)
      ? { pageOrientation: rawConfig.pageOrientation as PageOrientation }
      : {}),
    ...(typeof rawConfig.documentLanguage === 'string' &&
    validLanguages.includes(rawConfig.documentLanguage as DocumentLanguage)
      ? { documentLanguage: rawConfig.documentLanguage as DocumentLanguage }
      : {}),
    ...(typeof rawConfig.pageNumbering === 'string' &&
    validPageNumberings.includes(rawConfig.pageNumbering as PageNumberingPosition)
      ? { pageNumbering: rawConfig.pageNumbering as PageNumberingPosition }
      : {}),
    ...(typeof rawConfig.hideFirstPageNumber === 'boolean'
      ? { hideFirstPageNumber: rawConfig.hideFirstPageNumber }
      : {}),
    ...(typeof rawConfig.romanPreTextual === 'boolean'
      ? { romanPreTextual: rawConfig.romanPreTextual }
      : {}),
    ...(sanitizedRunningHeader ? { runningHeader: sanitizedRunningHeader } : {}),
    ...(typeof rawConfig.headingNumbering === 'string' &&
    validHeadingNumberings.includes(rawConfig.headingNumbering as HeadingNumberingStyle)
      ? { headingNumbering: rawConfig.headingNumbering as HeadingNumberingStyle }
      : {}),
    ...(typeof rawConfig.h1PageBreak === 'boolean' ? { h1PageBreak: rawConfig.h1PageBreak } : {}),
    ...(typeof rawConfig.referenceOrdering === 'string' &&
    validRefOrderings.includes(rawConfig.referenceOrdering as ReferenceOrdering)
      ? { referenceOrdering: rawConfig.referenceOrdering as ReferenceOrdering }
      : {}),
    ...(typeof rawConfig.referenceEntryFormat === 'string' &&
    validRefEntryFormats.includes(rawConfig.referenceEntryFormat as ReferenceEntryFormat)
      ? { referenceEntryFormat: rawConfig.referenceEntryFormat as ReferenceEntryFormat }
      : {}),
    ...(typeof rawConfig.bibliographyEngine === 'string' &&
    validBibEngines.includes(rawConfig.bibliographyEngine as BibliographyEngine)
      ? { bibliographyEngine: rawConfig.bibliographyEngine as BibliographyEngine }
      : {}),
    ...(typeof rawConfig.cslStyle === 'string' &&
    validCslStyles.includes(rawConfig.cslStyle as CslStyle)
      ? { cslStyle: rawConfig.cslStyle as CslStyle }
      : {}),
    posterDimensions:
      rawConfig.posterDimensions === 'a1' || rawConfig.posterDimensions === 'a2'
        ? rawConfig.posterDimensions
        : rawConfig.posterDimensions === 'a0'
          ? 'a0'
          : undefined,
    posterOrientation:
      rawConfig.posterOrientation === 'landscape'
        ? 'landscape'
        : rawConfig.posterOrientation === 'portrait'
          ? 'portrait'
          : undefined,
    posterColumns:
      rawConfig.posterColumns === 2 || rawConfig.posterColumns === 3
        ? rawConfig.posterColumns
        : undefined,
    posterTheme:
      rawConfig.posterTheme === 'blue' ||
      rawConfig.posterTheme === 'classic_dark' ||
      rawConfig.posterTheme === 'clean' ||
      rawConfig.posterTheme === 'emerald'
        ? rawConfig.posterTheme
        : undefined,
    presentationTheme:
      rawConfig.presentationTheme === 'sobrio' ||
      rawConfig.presentationTheme === 'institucional' ||
      rawConfig.presentationTheme === 'dark'
        ? (rawConfig.presentationTheme as PresentationTheme)
        : undefined,
    presentationAspectRatio:
      rawConfig.presentationAspectRatio === '16:9' ||
      rawConfig.presentationAspectRatio === '4:3'
        ? (rawConfig.presentationAspectRatio as PresentationAspectRatio)
        : undefined,
    universePackage:
      typeof rawConfig.universePackage === 'string' &&
      SAFE_PKG_REGEX.test(rawConfig.universePackage.trim())
        ? rawConfig.universePackage.trim()
        : undefined,
    universeEntrypoint:
      typeof rawConfig.universeEntrypoint === 'string' &&
      SAFE_IDENT_REGEX.test(rawConfig.universeEntrypoint.trim())
        ? rawConfig.universeEntrypoint.trim()
        : undefined,
    ...(typeof rawConfig.coverLogoHeightCm === 'number' &&
    Number.isFinite(rawConfig.coverLogoHeightCm)
      ? {
          coverLogoHeightCm: Math.round(
            Math.min(8, Math.max(1, rawConfig.coverLogoHeightCm)) * 10,
          ) / 10,
        }
      : {}),
    ...(rawConfig.coverLogoPosition === 'top' || rawConfig.coverLogoPosition === 'below_institution'
      ? { coverLogoPosition: rawConfig.coverLogoPosition }
      : {}),
    ...(rawConfig.coverLogoAlign === 'left' ||
    rawConfig.coverLogoAlign === 'center' ||
    rawConfig.coverLogoAlign === 'right'
      ? { coverLogoAlign: rawConfig.coverLogoAlign as HorizontalAlign }
      : {}),
    ...(typeof rawConfig.coverUppercaseInstitution === 'boolean'
      ? { coverUppercaseInstitution: rawConfig.coverUppercaseInstitution }
      : {}),
    ...(typeof rawConfig.coverUppercaseTitle === 'boolean'
      ? { coverUppercaseTitle: rawConfig.coverUppercaseTitle }
      : {}),
    ...(typeof rawConfig.coverShowCourse === 'boolean'
      ? { coverShowCourse: rawConfig.coverShowCourse }
      : {}),
    ...(typeof rawConfig.coverBackgroundOpacity === 'number' &&
    Number.isFinite(rawConfig.coverBackgroundOpacity)
      ? {
          coverBackgroundOpacity:
            Math.round(Math.min(1, Math.max(0.05, rawConfig.coverBackgroundOpacity)) * 100) / 100,
        }
      : {}),
    ...(typeof rawConfig.titlePageNatureWidthPct === 'number' &&
    Number.isFinite(rawConfig.titlePageNatureWidthPct)
      ? {
          titlePageNatureWidthPct: Math.round(
            Math.min(80, Math.max(35, rawConfig.titlePageNatureWidthPct)),
          ),
        }
      : {}),
    ...(rawConfig.figureCaptionPosition === 'top' || rawConfig.figureCaptionPosition === 'bottom'
      ? { figureCaptionPosition: rawConfig.figureCaptionPosition }
      : {}),
    ...(rawConfig.tableCaptionPosition === 'top' || rawConfig.tableCaptionPosition === 'bottom'
      ? { tableCaptionPosition: rawConfig.tableCaptionPosition }
      : {}),
    ...(typeof rawConfig.customAccentColor === 'string' &&
    /^#[0-9a-fA-F]{6}$/.test(rawConfig.customAccentColor.trim())
      ? { customAccentColor: rawConfig.customAccentColor.trim().toLowerCase() }
      : {}),
    ...(() => {
      if (!rawConfig.headingStyles || typeof rawConfig.headingStyles !== 'object') return {};
      const src = rawConfig.headingStyles as Record<string, unknown>;
      const validLevels: HeadingLevelKey[] = ['h1', 'h2', 'h3', 'h4', 'h5'];
      const cleaned: HeadingStylesMap = {};
      for (const lvl of validLevels) {
        const entry = src[lvl];
        if (!entry || typeof entry !== 'object') continue;
        const e = entry as Record<string, unknown>;
        const lvlStyle: HeadingStylesMap[HeadingLevelKey] = {};
        if (typeof e.sizePt === 'number' && Number.isFinite(e.sizePt)) {
          lvlStyle.sizePt = Math.round(Math.min(36, Math.max(8, e.sizePt)) * 2) / 2;
        }
        if (typeof e.bold === 'boolean') lvlStyle.bold = e.bold;
        if (typeof e.italic === 'boolean') lvlStyle.italic = e.italic;
        if (typeof e.underline === 'boolean') lvlStyle.underline = e.underline;
        if (typeof e.uppercase === 'boolean') lvlStyle.uppercase = e.uppercase;
        if (Object.keys(lvlStyle).length > 0) {
          cleaned[lvl] = lvlStyle;
        }
      }
      return Object.keys(cleaned).length > 0 ? { headingStyles: cleaned } : {};
    })(),
    ...(() => {
      if (!Array.isArray(rawConfig.preTextualOrder)) return {};
      const validIds = new Set<DocumentPreTextualElementId>([
        'approval_page',
        'dedicatory',
        'acknowledgments',
        'epigraph',
        'abstract',
        'foreign_abstract',
        'figures_list',
        'boxes_list',
        'tables_list',
        'abbreviations',
        'symbols',
        'toc',
      ]);
      const seen = new Set<DocumentPreTextualElementId>();
      const cleaned: DocumentPreTextualElementId[] = [];
      for (const item of rawConfig.preTextualOrder) {
        if (
          typeof item === 'string' &&
          validIds.has(item as DocumentPreTextualElementId) &&
          !seen.has(item as DocumentPreTextualElementId)
        ) {
          seen.add(item as DocumentPreTextualElementId);
          cleaned.push(item as DocumentPreTextualElementId);
        }
      }
      return cleaned.length > 0 ? { preTextualOrder: cleaned } : {};
    })(),
  };

  // Blocos de Conteúdo
  let blocks: Block[] = [];
  if (Array.isArray(data.blocks)) {
    const validBlockTypes: Block['type'][] = [
      'paragraph',
      'h1',
      'h2',
      'h3',
      'h4',
      'h5',
      'unnumbered_heading',
      'bullet',
      'numbered',
      'quote_long',
      'equation',
      'code',
      'raw_typst',
      'image',
      'table',
      'box',
      'footnote',
      'pagebreak',
    ];
    const validHorizontalAligns = new Set<HorizontalAlign>(['left', 'center', 'right']);
    const validBlockAligns = new Set<BlockAlignment>([
      'inherit',
      'left',
      'center',
      'right',
      'justify',
    ]);
    const validListMarkers = new Set<ListMarkerStyle>(['default', 'dash', 'alpha_paren', 'roman']);
    const validTableScales = new Set<TableFontSizeScale>([100, 90, 80, 75]);

    blocks = data.blocks
      .filter((b): b is Record<string, unknown> => Boolean(b && typeof b === 'object'))
      .map((b) => {
        const rawMeta = (b.meta && typeof b.meta === 'object' ? b.meta : undefined) as
          Record<string, unknown> | undefined;
        let sanitizedMeta: Block['meta'] = undefined;
        if (rawMeta) {
          const headers = Array.isArray(rawMeta.headers)
            ? rawMeta.headers.filter((h): h is string => typeof h === 'string')
            : undefined;
          const rows = Array.isArray(rawMeta.rows)
            ? rawMeta.rows
                .filter((row): row is unknown[] => Array.isArray(row))
                .map((row) =>
                  row.map((cell) => (typeof cell === 'string' ? cell : String(cell ?? ''))),
                )
            : undefined;
          const colCount = headers?.length ?? 0;
          const rowCount = rows?.length ?? 0;

          const tableMerges: TableMergeRange[] | undefined = Array.isArray(rawMeta.tableMerges)
            ? rawMeta.tableMerges
                .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === 'object'))
                .map((m) => ({
                  row: typeof m.row === 'number' && Number.isInteger(m.row) ? m.row : 0,
                  col: typeof m.col === 'number' && Number.isInteger(m.col) ? m.col : 0,
                  rowspan:
                    typeof m.rowspan === 'number' && Number.isInteger(m.rowspan)
                      ? Math.max(1, m.rowspan)
                      : 1,
                  colspan:
                    typeof m.colspan === 'number' && Number.isInteger(m.colspan)
                      ? Math.max(1, m.colspan)
                      : 1,
                }))
                .filter(
                  (m) =>
                    (m.rowspan > 1 || m.colspan > 1) &&
                    m.row >= -1 &&
                    m.col >= 0 &&
                    (colCount === 0 || m.col + m.colspan <= colCount) &&
                    (m.row === -1
                      ? m.rowspan === 1
                      : rowCount === 0 || m.row + m.rowspan <= rowCount),
                )
            : undefined;

          sanitizedMeta = {
            author: typeof rawMeta.author === 'string' ? rawMeta.author : undefined,
            year: typeof rawMeta.year === 'string' ? rawMeta.year : undefined,
            page: typeof rawMeta.page === 'string' ? rawMeta.page : undefined,
            caption: typeof rawMeta.caption === 'string' ? rawMeta.caption : undefined,
            source: typeof rawMeta.source === 'string' ? rawMeta.source : undefined,
            imageDataUrl:
              typeof rawMeta.imageDataUrl === 'string' ? rawMeta.imageDataUrl : undefined,
            imageMime: typeof rawMeta.imageMime === 'string' ? rawMeta.imageMime : undefined,
            imageWidthPct:
              typeof rawMeta.imageWidthPct === 'number' && Number.isFinite(rawMeta.imageWidthPct)
                ? Math.min(100, Math.max(10, Math.round(rawMeta.imageWidthPct)))
                : undefined,
            imageMaxHeightCm:
              typeof rawMeta.imageMaxHeightCm === 'number' &&
              Number.isFinite(rawMeta.imageMaxHeightCm)
                ? Math.round(Math.min(25, Math.max(2, rawMeta.imageMaxHeightCm)) * 10) / 10
                : undefined,
            imageAlign:
              typeof rawMeta.imageAlign === 'string' &&
              validHorizontalAligns.has(rawMeta.imageAlign as HorizontalAlign)
                ? (rawMeta.imageAlign as HorizontalAlign)
                : undefined,
            imageBorder:
              typeof rawMeta.imageBorder === 'boolean' ? rawMeta.imageBorder : undefined,
            imageColumnRatios: Array.isArray(rawMeta.imageColumnRatios)
              ? rawMeta.imageColumnRatios
                  .filter((n): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0)
                  .slice(0, 4)
                  .map((n) => Math.round(Math.min(5, Math.max(0.5, n)) * 10) / 10)
              : undefined,
            imageLayout:
              rawMeta.imageLayout === 'auto' ||
              rawMeta.imageLayout === 'row' ||
              rawMeta.imageLayout === 'grid_2x2' ||
              rawMeta.imageLayout === 'stack'
                ? rawMeta.imageLayout
                : undefined,
            subImages: Array.isArray(rawMeta.subImages)
              ? rawMeta.subImages
                  .filter((item): item is Record<string, unknown> =>
                    Boolean(
                      item &&
                      typeof item === 'object' &&
                      typeof (item as Record<string, unknown>).dataUrl === 'string' &&
                      (item as Record<string, unknown>).dataUrl,
                    ),
                  )
                  .slice(0, 4)
                  .map((item, idx) => ({
                    id:
                      typeof item.id === 'string' && item.id
                        ? item.id
                        : `sub_${idx}_${crypto.randomUUID()}`,
                    dataUrl: item.dataUrl as string,
                    mime: typeof item.mime === 'string' ? item.mime : undefined,
                    label: typeof item.label === 'string' ? item.label : undefined,
                  }))
              : undefined,
            captionPosition:
              rawMeta.captionPosition === 'inherit' ||
              rawMeta.captionPosition === 'top' ||
              rawMeta.captionPosition === 'bottom'
                ? rawMeta.captionPosition
                : undefined,
            hideSource: typeof rawMeta.hideSource === 'boolean' ? rawMeta.hideSource : undefined,
            equationNumbered:
              typeof rawMeta.equationNumbered === 'boolean' ? rawMeta.equationNumbered : undefined,
            language:
              typeof rawMeta.language === 'string' &&
              /^[a-zA-Z0-9_+-]+$/.test(rawMeta.language.trim())
                ? rawMeta.language.trim()
                : undefined,
            codeLineNumbers:
              typeof rawMeta.codeLineNumbers === 'boolean' ? rawMeta.codeLineNumbers : undefined,
            codeLabelPrefix:
              typeof rawMeta.codeLabelPrefix === 'string' && rawMeta.codeLabelPrefix.trim()
                ? rawMeta.codeLabelPrefix.trim().slice(0, 40)
                : undefined,
            headers,
            rows,
            tableColAligns: Array.isArray(rawMeta.tableColAligns)
              ? rawMeta.tableColAligns.map((a) =>
                  typeof a === 'string' && validHorizontalAligns.has(a as HorizontalAlign)
                    ? (a as HorizontalAlign)
                    : 'left',
                )
              : undefined,
            tableColWidths: Array.isArray(rawMeta.tableColWidths)
              ? rawMeta.tableColWidths.map((w) =>
                  typeof w === 'number' && Number.isFinite(w)
                    ? Math.round(Math.min(6, Math.max(0.5, w)) * 10) / 10
                    : 1,
                )
              : undefined,
            tableMerges: tableMerges && tableMerges.length > 0 ? tableMerges : undefined,
            tableFontSizeScale:
              typeof rawMeta.tableFontSizeScale === 'number' &&
              validTableScales.has(rawMeta.tableFontSizeScale as TableFontSizeScale)
                ? (rawMeta.tableFontSizeScale as TableFontSizeScale)
                : undefined,
            tableLandscape:
              typeof rawMeta.tableLandscape === 'boolean' ? rawMeta.tableLandscape : undefined,
            listLevel:
              rawMeta.listLevel === 0 || rawMeta.listLevel === 1 || rawMeta.listLevel === 2
                ? rawMeta.listLevel
                : undefined,
            listMarker:
              typeof rawMeta.listMarker === 'string' &&
              validListMarkers.has(rawMeta.listMarker as ListMarkerStyle)
                ? (rawMeta.listMarker as ListMarkerStyle)
                : undefined,
            textAlign:
              typeof rawMeta.textAlign === 'string' &&
              validBlockAligns.has(rawMeta.textAlign as BlockAlignment)
                ? (rawMeta.textAlign as BlockAlignment)
                : undefined,
          };
        }

        return {
          id: typeof b.id === 'string' && b.id ? b.id : crypto.randomUUID(),
          type: (typeof b.type === 'string' && validBlockTypes.includes(b.type as Block['type'])
            ? b.type
            : 'paragraph') as Block['type'],
          content: typeof b.content === 'string' ? b.content : '',
          updatedAt:
            typeof b.updatedAt === 'number' && Number.isFinite(b.updatedAt)
              ? b.updatedAt
              : Date.now(),
          meta: sanitizedMeta,
        };
      });
  }

  // Referências Bibliográficas
  let references: AcademicReference[] = [];
  if (Array.isArray(data.references)) {
    references = data.references
      .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
      .map((r) => ({
        id: typeof r.id === 'string' && r.id ? r.id : crypto.randomUUID(),
        type: typeof r.type === 'string' ? (r.type as AcademicReference['type']) : 'book',
        authors: typeof r.authors === 'string' ? r.authors : '',
        title: typeof r.title === 'string' ? r.title : '',
        subtitle: typeof r.subtitle === 'string' ? r.subtitle : undefined,
        edition: typeof r.edition === 'string' ? r.edition : undefined,
        city: typeof r.city === 'string' ? r.city : '',
        publisher: typeof r.publisher === 'string' ? r.publisher : '',
        year: typeof r.year === 'string' ? r.year : '',
        journal: typeof r.journal === 'string' ? r.journal : undefined,
        volume: typeof r.volume === 'string' ? r.volume : undefined,
        issue: typeof r.issue === 'string' ? r.issue : undefined,
        pages: typeof r.pages === 'string' ? r.pages : undefined,
        institution: typeof r.institution === 'string' ? r.institution : undefined,
        degree: typeof r.degree === 'string' ? r.degree : undefined,
        url: typeof r.url === 'string' ? r.url : undefined,
        accessDate: typeof r.accessDate === 'string' ? r.accessDate : undefined,
        doi: typeof r.doi === 'string' ? r.doi : undefined,
        isbn: typeof r.isbn === 'string' ? r.isbn : undefined,
        libraryRefId: typeof r.libraryRefId === 'string' ? r.libraryRefId : undefined,
        librarySyncedAt: typeof r.librarySyncedAt === 'string' ? r.librarySyncedAt : undefined,
      }));
  }

  // Data de atualização e lixeira
  const updatedAt =
    typeof data.updatedAt === 'string' && !Number.isNaN(new Date(data.updatedAt).getTime())
      ? data.updatedAt
      : new Date().toISOString();

  const deletedAt =
    typeof data.deletedAt === 'string' && !Number.isNaN(new Date(data.deletedAt).getTime())
      ? data.deletedAt
      : null;

  // Configuração opcional da aba lateral (Sidebar)
  let sidebarConfig: SidebarConfig | undefined = undefined;
  if (data.sidebarConfig && typeof data.sidebarConfig === 'object') {
    const rawSb = data.sidebarConfig as Record<string, unknown>;
    const sanitizedEnabled = Array.isArray(rawSb.enabledFieldIds)
      ? rawSb.enabledFieldIds
          .filter((f): f is string => typeof f === 'string' && f.trim().length > 0)
          .map((f) => f.trim())
      : undefined;
    const sanitizedHidden = Array.isArray(rawSb.hiddenFieldIds)
      ? rawSb.hiddenFieldIds
          .filter((f): f is string => typeof f === 'string' && f.trim().length > 0)
          .map((f) => f.trim())
      : undefined;
    sidebarConfig = {
      isCustomized: Boolean(rawSb.isCustomized),
      ...(sanitizedEnabled ? { enabledFieldIds: sanitizedEnabled } : {}),
      ...(sanitizedHidden ? { hiddenFieldIds: sanitizedHidden } : {}),
    };
  }

  let publicLink: DocumentProject['publicLink'] = undefined;
  if (data.publicLink === null) {
    publicLink = null;
  } else if (data.publicLink && typeof data.publicLink === 'object') {
    const rawLink = data.publicLink as Record<string, unknown>;
    const pdfFileId = typeof rawLink.pdfFileId === 'string' ? rawLink.pdfFileId.trim() : '';
    const publishedAt =
      typeof rawLink.publishedAt === 'string' &&
      !Number.isNaN(new Date(rawLink.publishedAt).getTime())
        ? rawLink.publishedAt
        : '';
    if (pdfFileId && publishedAt) {
      publicLink = {
        pdfFileId,
        ...(typeof rawLink.permissionId === 'string' && rawLink.permissionId.trim()
          ? { permissionId: rawLink.permissionId.trim() }
          : {}),
        allowRedijaDownload: Boolean(rawLink.allowRedijaDownload),
        ...(typeof rawLink.redijaFileId === 'string' && rawLink.redijaFileId.trim()
          ? { redijaFileId: rawLink.redijaFileId.trim() }
          : {}),
        ...(typeof rawLink.redijaPermissionId === 'string' && rawLink.redijaPermissionId.trim()
          ? { redijaPermissionId: rawLink.redijaPermissionId.trim() }
          : {}),
        publishedAt,
        ...(typeof rawLink.publishedContentSignature === 'string' &&
        rawLink.publishedContentSignature
          ? { publishedContentSignature: rawLink.publishedContentSignature }
          : {}),
      };
    }
  }

  // Dados opcionais de Minha Jornada (RDJ-11)
  let journey: ProjectJourneyData | undefined = undefined;
  if (data.journey && typeof data.journey === 'object') {
    const rawJ = data.journey as Record<string, unknown>;
    const createdAt =
      typeof rawJ.createdAt === 'string' && !Number.isNaN(new Date(rawJ.createdAt).getTime())
        ? rawJ.createdAt
        : updatedAt;

    const baselineReferenceIds = Array.isArray(rawJ.baselineReferenceIds)
      ? rawJ.baselineReferenceIds.filter((idVal): idVal is string => typeof idVal === 'string')
      : undefined;

    const baselineWordsCount =
      typeof rawJ.baselineWordsCount === 'number' && Number.isFinite(rawJ.baselineWordsCount)
        ? Math.max(0, Math.floor(rawJ.baselineWordsCount))
        : undefined;

    const unlockedAchievements: Record<string, UnlockedAchievementRecord> = {};
    if (rawJ.unlockedAchievements && typeof rawJ.unlockedAchievements === 'object') {
      for (const [achId, rec] of Object.entries(
        rawJ.unlockedAchievements as Record<string, unknown>,
      )) {
        if (!rec || typeof rec !== 'object') continue;
        const r = rec as Record<string, unknown>;
        if (typeof r.unlockedAt === 'string' && !Number.isNaN(new Date(r.unlockedAt).getTime())) {
          unlockedAchievements[achId] = { id: achId, unlockedAt: r.unlockedAt };
        }
      }
    }

    const pdfExports: ProjectPdfExportEvent[] = Array.isArray(rawJ.pdfExports)
      ? rawJ.pdfExports
          .filter((e): e is Record<string, unknown> => Boolean(e && typeof e === 'object'))
          .filter(
            (e) =>
              typeof e.exportedAt === 'string' && !Number.isNaN(new Date(e.exportedAt).getTime()),
          )
          .map((e) => ({
            id: typeof e.id === 'string' && e.id ? e.id : crypto.randomUUID(),
            exportedAt: e.exportedAt as string,
            wordCount:
              typeof e.wordCount === 'number' && Number.isFinite(e.wordCount)
                ? Math.max(0, Math.floor(e.wordCount))
                : 0,
          }))
      : [];

    const milestones: ProjectMilestoneEvent[] | undefined = Array.isArray(rawJ.milestones)
      ? rawJ.milestones
          .filter((m): m is Record<string, unknown> =>
            Boolean(
              m &&
              typeof m === 'object' &&
              typeof (m as Record<string, unknown>).title === 'string',
            ),
          )
          .map((m) => ({
            id: typeof m.id === 'string' && m.id ? m.id : crypto.randomUUID(),
            title: (m.title as string).trim(),
            dueDate: typeof m.dueDate === 'string' ? m.dueDate : undefined,
            completedAt: typeof m.completedAt === 'string' ? m.completedAt : undefined,
          }))
          .filter((m) => m.title.length > 0)
      : undefined;

    journey = {
      createdAt,
      ...(baselineReferenceIds ? { baselineReferenceIds } : {}),
      ...(baselineWordsCount !== undefined ? { baselineWordsCount } : {}),
      unlockedAchievements,
      pdfExports,
      ...(milestones ? { milestones } : {}),
    };
  }

  const institutionalTemplateSlug =
    typeof data.institutionalTemplateSlug === 'string' && data.institutionalTemplateSlug.trim()
      ? data.institutionalTemplateSlug.trim()
      : undefined;
  const institutionAcronym =
    typeof data.institutionAcronym === 'string' && data.institutionAcronym.trim()
      ? data.institutionAcronym.trim()
      : undefined;

  // Configuração opcional de prazos, metas e histórico de escrita (RDJ-06)
  const DATE_KEY_REGEX = /^\d{4}-\d{2}-\d{2}$/;
  const TIME_HHMM_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

  let writingGoals: WritingGoals | undefined = undefined;
  if (data.writingGoals && typeof data.writingGoals === 'object') {
    const rawGoals = data.writingGoals as Record<string, unknown>;
    const deadlineDate =
      typeof rawGoals.deadlineDate === 'string' && DATE_KEY_REGEX.test(rawGoals.deadlineDate.trim())
        ? rawGoals.deadlineDate.trim()
        : undefined;
    const deadlineLabel: WritingGoals['deadlineLabel'] =
      rawGoals.deadlineLabel === 'defesa'
        ? 'defesa'
        : rawGoals.deadlineLabel === 'entrega'
          ? 'entrega'
          : undefined;
    const targetUnit: WritingGoals['targetUnit'] =
      rawGoals.targetUnit === 'pages' ? 'pages' : 'words';
    const targetValue =
      typeof rawGoals.targetValue === 'number' &&
      Number.isFinite(rawGoals.targetValue) &&
      rawGoals.targetValue > 0
        ? Math.round(rawGoals.targetValue)
        : undefined;

    const milestones: WritingMilestone[] = Array.isArray(rawGoals.milestones)
      ? rawGoals.milestones
          .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === 'object'))
          .filter(
            (m) =>
              typeof m.title === 'string' &&
              m.title.trim().length > 0 &&
              typeof m.dueDate === 'string' &&
              DATE_KEY_REGEX.test(m.dueDate.trim()),
          )
          .map((m) => ({
            id: typeof m.id === 'string' && m.id.trim() ? m.id.trim() : crypto.randomUUID(),
            ...(typeof m.chapterBlockId === 'string' && m.chapterBlockId.trim()
              ? { chapterBlockId: m.chapterBlockId.trim() }
              : {}),
            title: (m.title as string).trim().slice(0, 200),
            dueDate: (m.dueDate as string).trim(),
            ...(typeof m.completed === 'boolean' ? { completed: m.completed } : {}),
            ...(typeof m.updatedAt === 'string' && !Number.isNaN(new Date(m.updatedAt).getTime())
              ? { updatedAt: m.updatedAt }
              : {}),
          }))
      : [];

    const dailyHistory: DailyWritingLogEntry[] = Array.isArray(rawGoals.dailyHistory)
      ? rawGoals.dailyHistory
          .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === 'object'))
          .filter(
            (entry) =>
              typeof entry.date === 'string' &&
              DATE_KEY_REGEX.test(entry.date.trim()) &&
              typeof entry.totalWords === 'number' &&
              Number.isFinite(entry.totalWords) &&
              entry.totalWords >= 0,
          )
          .map((entry) => ({
            date: (entry.date as string).trim(),
            totalWords: Math.round(entry.totalWords as number),
            netWords:
              typeof entry.netWords === 'number' && Number.isFinite(entry.netWords)
                ? Math.round(entry.netWords)
                : 0,
            updatedAt:
              typeof entry.updatedAt === 'string' && !Number.isNaN(new Date(entry.updatedAt).getTime())
                ? entry.updatedAt
                : updatedAt,
          }))
      : [];

    let dailyTargetLock: DailyTargetLock | undefined = undefined;
    if (rawGoals.dailyTargetLock && typeof rawGoals.dailyTargetLock === 'object') {
      const rawLock = rawGoals.dailyTargetLock as Record<string, unknown>;
      if (
        typeof rawLock.date === 'string' &&
        DATE_KEY_REGEX.test(rawLock.date.trim()) &&
        typeof rawLock.target === 'number' &&
        Number.isFinite(rawLock.target) &&
        rawLock.target >= 0
      ) {
        dailyTargetLock = {
          date: rawLock.date.trim(),
          target: Math.round(rawLock.target),
          unit: rawLock.unit === 'pages' ? 'pages' : 'words',
          ...(typeof rawLock.deadlineDate === 'string' && DATE_KEY_REGEX.test(rawLock.deadlineDate.trim())
            ? { deadlineDate: rawLock.deadlineDate.trim() }
            : {}),
          ...(typeof rawLock.totalTarget === 'number' &&
          Number.isFinite(rawLock.totalTarget) &&
          rawLock.totalTarget > 0
            ? { totalTarget: Math.round(rawLock.totalTarget) }
            : {}),
        };
      }
    }

    let reminder: WritingReminderConfig | undefined = undefined;
    if (rawGoals.reminder && typeof rawGoals.reminder === 'object') {
      const rawRem = rawGoals.reminder as Record<string, unknown>;
      reminder = {
        enabled: Boolean(rawRem.enabled),
        time:
          typeof rawRem.time === 'string' && TIME_HHMM_REGEX.test(rawRem.time.trim())
            ? rawRem.time.trim()
            : '20:00',
        ...(typeof rawRem.lastNotifiedDate === 'string' &&
        DATE_KEY_REGEX.test(rawRem.lastNotifiedDate.trim())
          ? { lastNotifiedDate: rawRem.lastNotifiedDate.trim() }
          : {}),
      };
    }

    writingGoals = {
      ...(deadlineDate ? { deadlineDate } : {}),
      ...(deadlineLabel ? { deadlineLabel } : {}),
      targetUnit,
      ...(targetValue !== undefined ? { targetValue } : {}),
      milestones,
      dailyHistory,
      ...(typeof rawGoals.baselineWords === 'number' &&
      Number.isFinite(rawGoals.baselineWords) &&
      rawGoals.baselineWords >= 0
        ? { baselineWords: Math.round(rawGoals.baselineWords) }
        : {}),
      ...(typeof rawGoals.baselineDate === 'string' && DATE_KEY_REGEX.test(rawGoals.baselineDate.trim())
        ? { baselineDate: rawGoals.baselineDate.trim() }
        : {}),
      ...(dailyTargetLock ? { dailyTargetLock } : {}),
      ...(reminder ? { reminder } : {}),
      ...(typeof rawGoals.lastCompiledTextualPages === 'number' &&
      Number.isFinite(rawGoals.lastCompiledTextualPages) &&
      rawGoals.lastCompiledTextualPages >= 0
        ? { lastCompiledTextualPages: Math.round(rawGoals.lastCompiledTextualPages) }
        : {}),
      ...(typeof rawGoals.updatedAt === 'string' && !Number.isNaN(new Date(rawGoals.updatedAt).getTime())
        ? { updatedAt: rawGoals.updatedAt }
        : {}),
    };
  }

  // Formato ativo e variantes vinculadas (Defesa e Pôster no mesmo projeto)
  const validFormats: ProjectFormat[] = ['work', 'defense', 'poster'];
  const activeFormat: ProjectFormat | undefined =
    typeof data.activeFormat === 'string' &&
    validFormats.includes(data.activeFormat as ProjectFormat)
      ? (data.activeFormat as ProjectFormat)
      : undefined;

  let formats: ProjectFormatsMap | undefined;
  if (data.formats && typeof data.formats === 'object') {
    const rawFormats = data.formats as Record<string, unknown>;
    const normalizedFormats: ProjectFormatsMap = {};

    for (const key of ['defense', 'poster'] as const) {
      const rawVariant = rawFormats[key];
      if (!rawVariant || typeof rawVariant !== 'object') continue;
      const rv = rawVariant as Record<string, unknown>;
      if (!Array.isArray(rv.blocks)) continue;
      const tempNorm = normalizeProject({
        id: 'variant-norm',
        name: 'variant-norm',
        templateType: key === 'defense' ? 'presentation' : 'poster',
        metadata: {},
        blocks: rv.blocks,
        templateConfig: rv.templateConfig,
        references: [],
      });
      normalizedFormats[key] = {
        blocks: tempNorm.blocks,
        ...(rv.templateConfig && typeof rv.templateConfig === 'object'
          ? { templateConfig: tempNorm.templateConfig }
          : {}),
        ...(typeof rv.updatedAt === 'string' && !Number.isNaN(new Date(rv.updatedAt).getTime())
          ? { updatedAt: rv.updatedAt }
          : {}),
      };
    }

    if (normalizedFormats.defense || normalizedFormats.poster) {
      formats = normalizedFormats;
    }
  }

  return {
    id,
    name,
    templateType,
    ...(institutionalTemplateSlug ? { institutionalTemplateSlug } : {}),
    ...(institutionAcronym ? { institutionAcronym } : {}),
    templateConfig,
    ...(sidebarConfig ? { sidebarConfig } : {}),
    ...(journey ? { journey } : {}),
    ...(writingGoals ? { writingGoals } : {}),
    metadata,
    blocks,
    references,
    ...(activeFormat ? { activeFormat } : {}),
    ...(formats ? { formats } : {}),
    updatedAt,
    deletedAt,
    ...(data.driveTrashSync === 'pending-trash' ||
    data.driveTrashSync === 'pending-restore' ||
    data.driveTrashSync === 'local-only' ||
    data.driveTrashSync === 'synced'
      ? { driveTrashSync: data.driveTrashSync }
      : {}),
    ownerEmail: typeof data.ownerEmail === 'string' ? data.ownerEmail : undefined,
    sourceProjectId:
      typeof data.sourceProjectId === 'string' && data.sourceProjectId.trim()
        ? data.sourceProjectId.trim()
        : data.generatedFrom &&
            typeof data.generatedFrom === 'object' &&
            typeof (data.generatedFrom as Record<string, unknown>).id === 'string'
          ? ((data.generatedFrom as Record<string, unknown>).id as string).trim()
          : undefined,
    sourceProjectName:
      typeof data.sourceProjectName === 'string' && data.sourceProjectName.trim()
        ? data.sourceProjectName.trim()
        : data.generatedFrom &&
            typeof data.generatedFrom === 'object' &&
            typeof (data.generatedFrom as Record<string, unknown>).name === 'string'
          ? ((data.generatedFrom as Record<string, unknown>).name as string).trim()
          : undefined,
    generatedFrom:
      data.generatedFrom &&
      typeof data.generatedFrom === 'object' &&
      typeof (data.generatedFrom as Record<string, unknown>).id === 'string' &&
      typeof (data.generatedFrom as Record<string, unknown>).name === 'string'
        ? {
            id: ((data.generatedFrom as Record<string, unknown>).id as string).trim(),
            name: ((data.generatedFrom as Record<string, unknown>).name as string).trim(),
          }
        : typeof data.sourceProjectId === 'string' &&
            typeof data.sourceProjectName === 'string' &&
            data.sourceProjectId.trim() &&
            data.sourceProjectName.trim()
          ? { id: data.sourceProjectId.trim(), name: data.sourceProjectName.trim() }
          : undefined,
    driveFileId: typeof data.driveFileId === 'string' ? data.driveFileId : undefined,
    driveSyncedAt: typeof data.driveSyncedAt === 'string' ? data.driveSyncedAt : undefined,
    driveHeadRevisionId:
      typeof data.driveHeadRevisionId === 'string' ? data.driveHeadRevisionId : undefined,
    canEdit: typeof data.canEdit === 'boolean' ? data.canEdit : undefined,
    isSharedWithMe: Boolean(data.isSharedWithMe),
    ...(typeof data.hasCollaborators === 'boolean'
      ? { hasCollaborators: data.hasCollaborators }
      : {}),
    sharedBy:
      data.sharedBy && typeof data.sharedBy === 'object'
        ? (data.sharedBy as DocumentProject['sharedBy'])
        : undefined,
    ...(publicLink !== undefined ? { publicLink } : {}),
    yjsStateBase64:
      typeof data.yjsStateBase64 === 'string' && data.yjsStateBase64.length > 0
        ? data.yjsStateBase64
        : undefined,
  };
}
