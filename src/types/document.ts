export type BlockType =
  | 'h1'
  | 'h2'
  | 'h3'
  | 'h4'
  | 'h5'
  | 'unnumbered_heading'
  | 'paragraph'
  | 'quote_long'
  | 'equation'
  | 'code'
  | 'raw_typst'
  | 'image'
  | 'table'
  | 'box'
  | 'footnote'
  | 'pagebreak'
  | 'bullet'
  | 'numbered';

export type ImageGridLayout = 'auto' | 'row' | 'grid_2x2' | 'stack';
export type BlockAlignment = 'inherit' | 'left' | 'center' | 'right' | 'justify';
export type HorizontalAlign = 'left' | 'center' | 'right';
export type CaptionPosition = 'top' | 'bottom';
export type BlockCaptionPosition = 'inherit' | CaptionPosition;
export type ListMarkerStyle = 'default' | 'dash' | 'alpha_paren' | 'roman';
export type TableFontSizeScale = 100 | 90 | 80 | 75;

export type HeadingLevelKey = 'h1' | 'h2' | 'h3' | 'h4' | 'h5';

export interface HeadingLevelStyle {
  sizePt?: number;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  uppercase?: boolean;
}

export type HeadingStylesMap = Partial<Record<HeadingLevelKey, HeadingLevelStyle>>;

export type DocumentPreTextualElementId =
  | 'approval_page'
  | 'dedicatory'
  | 'acknowledgments'
  | 'epigraph'
  | 'abstract'
  | 'foreign_abstract'
  | 'figures_list'
  | 'boxes_list'
  | 'tables_list'
  | 'abbreviations'
  | 'symbols'
  | 'toc';

export interface TableMergeRange {
  /** -1 para linha de cabeçalho; >= 0 para linhas do corpo. */
  row: number;
  col: number;
  rowspan: number;
  colspan: number;
}

export interface SubImageItem {
  id: string;
  dataUrl: string;
  mime?: string;
  label?: string;
}

export interface Block {
  id: string;
  type: BlockType;
  content: string;
  updatedAt?: number;
  meta?: {
    author?: string;
    year?: string;
    page?: string;
    caption?: string;
    source?: string;
    url?: string;
    imageDataUrl?: string;
    imageMime?: string;
    /** Largura percentual da figura na página (10 a 100). */
    imageWidthPct?: number;
    /** Altura máxima da figura em cm (2 a 25). */
    imageMaxHeightCm?: number;
    /** Alinhamento horizontal da figura na página. */
    imageAlign?: HorizontalAlign;
    /** Exibe moldura sutil ao redor da imagem (útil para prints com fundo branco). */
    imageBorder?: boolean;
    /** Pesos relativos das colunas em layout lado a lado (ex.: [2, 1]). */
    imageColumnRatios?: number[];
    imageLayout?: ImageGridLayout;
    subImages?: SubImageItem[];
    /** Sobrescrita local da posição da legenda (imagem, tabela ou quadro). */
    captionPosition?: BlockCaptionPosition;
    /** Oculta a linha "Fonte: ..." abaixo de figuras, tabelas, quadros e códigos. */
    hideSource?: boolean;
    headers?: string[];
    rows?: string[][];
    /** Alinhamento horizontal por coluna em tabelas e quadros. */
    tableColAligns?: HorizontalAlign[];
    /** Pesos relativos de largura por coluna em tabelas e quadros (ex.: [2, 1, 1]). */
    tableColWidths?: number[];
    /** Mesclagens de células (colspan / rowspan). */
    tableMerges?: TableMergeRange[];
    /** Escala tipográfica da tabela/quadro (100%, 90%, 80%, 75%). */
    tableFontSizeScale?: TableFontSizeScale;
    /** Renderiza a tabela/quadro em página em modo paisagem. */
    tableLandscape?: boolean;
    language?: string;
    /** Exibe numeração de linhas em blocos de código. */
    codeLineNumbers?: boolean;
    /** Prefixo personalizado do rótulo de código (ex.: Algoritmo, Código, Listagem, Quadro, none). */
    codeLabelPrefix?: string;
    equationNumbered?: boolean;
    /** Nível de aninhamento (0, 1 ou 2) em listas. */
    listLevel?: 0 | 1 | 2;
    /** Marcador/enumeração customizada em listas (ex.: alíneas ABNT a), travessão —). */
    listMarker?: ListMarkerStyle;
    /** Alinhamento horizontal individual do bloco (parágrafo, título ou citação). */
    textAlign?: BlockAlignment;
  };
}

export interface DocumentMetadata {
  title: string;
  subtitle?: string;
  author: string;
  advisor: string;
  coadvisor?: string;
  nature?: string;
  institution: string;
  course: string;
  location: string;
  year: string;
  abstract: string;
  keywords: string[];
  // Folha de Aprovação (NBR 14724)
  includeApprovalPage?: boolean;
  approvalDate?: string;
  committeeMembers?: string[];
  // Elementos pré-textuais opcionais (NBR 14724)
  dedicatory?: string;
  acknowledgments?: string;
  epigraph?: string;
  epigraphAuthor?: string;
  foreignAbstract?: string;
  foreignKeywords?: string[];
  includeFiguresList?: boolean;
  includeTablesList?: boolean;
  includeBoxesList?: boolean;
  // Lista de Abreviaturas, Siglas e Símbolos (pré-textuais) e Glossário / Apêndices / Anexos (pós-textuais)
  abbreviations?: string;
  symbols?: string;
  glossary?: string;
  appendices?: string;
  annexes?: string;
  // Brasão / Logotipo da Instituição na capa (Data URL ou redija-asset:<hash>)
  institutionLogoDataUrl?: string;
  // Imagem / Arte de fundo opcional na capa (Data URL ou redija-asset:<hash>)
  coverBackgroundImageDataUrl?: string;
}

export type NormPresetId =
  | 'abnt_classic'
  | 'abnt_2023'
  | 'article_1col'
  | 'article_2col'
  | 'apa_7'
  | 'sbc'
  | 'ieee'
  | 'poster'
  | 'presentation'
  | 'universe_custom'
  | 'custom';

export type PresentationTheme = 'sobrio' | 'institucional' | 'dark';
export type PresentationAspectRatio = '16:9' | '4:3';

export type FontFamilyId =
  | 'serif'
  | 'sans'
  | 'libertinus'
  | 'new_cm'
  | 'lora'
  | 'eb_garamond'
  | 'inter'
  | 'roboto'
  | 'fira_sans'
  | 'jetbrains_mono'
  | 'custom';

export type CitationFormat =
  'abnt_upper' | 'abnt_titlecase' | 'ieee_numeric' | 'superscript' | 'author_date';

export type ReferenceHighlight = 'bold' | 'italic' | 'underline' | 'none';
export type ReferenceAlignment = 'left' | 'justify';
export type ReferenceSpacing = 'single_blank' | 'compact' | 'double';

export type PaperSize = 'a4' | 'letter' | 'a5';
export type PageOrientation = 'portrait' | 'landscape';
export type DocumentLanguage = 'pt' | 'en' | 'es';
export type BodyAlignment = 'justify' | 'left';
export type PageNumberingPosition = 'top_right' | 'bottom_center' | 'bottom_right' | 'none';
export type HeadingNumberingStyle = '1.1' | 'I.A' | '1.' | 'none';
export type ReferenceOrdering = 'alphabetical' | 'citation_order';
export type ReferenceEntryFormat = 'auto' | 'abnt' | 'apa' | 'ieee';
export type BibliographyEngine = 'redija_custom' | 'typst_csl';
export type CslStyle =
  | 'associacao-brasileira-de-normas-tecnicas'
  | 'apa'
  | 'ieee'
  | 'chicago-author-date'
  | 'vancouver'
  | 'harvard-cite-them-right';

export interface TemplateConfig {
  preset: NormPresetId;
  fontFamily: FontFamilyId;
  customFontFamily?: string;
  fontSizePt: number;
  lineSpacing: '1.5' | '1.0' | '2.0';
  paragraphIndentCm: number;
  marginTopCm: number;
  marginLeftCm: number;
  marginBottomCm: number;
  marginRightCm: number;
  columns: 1 | 2 | 3;
  includeCoverPage: boolean;
  includeTitlePage: boolean;
  includeToc: boolean;
  citationStyle: 'uppercase' | 'titlecase';
  citationFormat?: CitationFormat;
  referenceHighlight: ReferenceHighlight;
  referenceAlignment?: ReferenceAlignment;
  referenceSpacing?: ReferenceSpacing;

  // Paridade Tipográfica e de Página (Typst)
  bodyAlignment?: BodyAlignment;
  paragraphSpacingEm?: number;
  paperSize?: PaperSize;
  pageOrientation?: PageOrientation;
  documentLanguage?: DocumentLanguage;
  pageNumbering?: PageNumberingPosition;
  hideFirstPageNumber?: boolean;
  romanPreTextual?: boolean;
  runningHeader?: string;
  headingNumbering?: HeadingNumberingStyle;
  h1PageBreak?: boolean;

  // Personalização de Capa, Brasão e Folha de Rosto
  coverLogoHeightCm?: number;
  coverLogoPosition?: 'top' | 'below_institution';
  coverLogoAlign?: HorizontalAlign;
  coverUppercaseInstitution?: boolean;
  coverUppercaseTitle?: boolean;
  coverShowCourse?: boolean;
  coverBackgroundOpacity?: number;
  titlePageNatureWidthPct?: number;

  // Personalização de Títulos H1–H5, Legendas e Ordem Pré-Textual
  headingStyles?: HeadingStylesMap;
  figureCaptionPosition?: CaptionPosition;
  tableCaptionPosition?: CaptionPosition;
  preTextualOrder?: DocumentPreTextualElementId[];

  // Cor institucional personalizada para Pôsteres e Slides (#RRGGBB)
  customAccentColor?: string;

  // Engine e Formatação Multi-Norma da Bibliografia
  referenceOrdering?: ReferenceOrdering;
  referenceEntryFormat?: ReferenceEntryFormat;
  bibliographyEngine?: BibliographyEngine;
  cslStyle?: CslStyle;

  // Configurações Específicas de Pôster Acadêmico A0/A1
  posterDimensions?: 'a0' | 'a1' | 'a2';
  posterOrientation?: 'portrait' | 'landscape';
  posterColumns?: 2 | 3;
  posterTheme?: 'emerald' | 'blue' | 'classic_dark' | 'clean';

  // Configurações Específicas de Apresentação de Defesa (Slides — RDJ-09)
  presentationTheme?: PresentationTheme;
  presentationAspectRatio?: PresentationAspectRatio;

  // Configurações de Conexão com o Typst Universe
  universePackage?: string;
  universeEntrypoint?: string;
}

export const DEFAULT_TEMPLATE_CONFIG: TemplateConfig = {
  preset: 'abnt_classic',
  fontFamily: 'serif',
  fontSizePt: 12,
  lineSpacing: '1.5',
  paragraphIndentCm: 1.25,
  marginTopCm: 3,
  marginLeftCm: 3,
  marginBottomCm: 2,
  marginRightCm: 2,
  columns: 1,
  includeCoverPage: true,
  includeTitlePage: true,
  includeToc: true,
  citationStyle: 'titlecase',
  citationFormat: 'abnt_titlecase',
  referenceHighlight: 'bold',
  referenceAlignment: 'left',
  referenceSpacing: 'single_blank',
};

export type ReferenceType = 'book' | 'article' | 'thesis' | 'website' | 'legislation';

export interface AcademicReference {
  id: string;
  type?: ReferenceType;
  authors: string;
  title: string;
  subtitle?: string;
  edition?: string;
  city: string;
  publisher: string;
  year: string;
  // Campos adicionais NBR 6023
  journal?: string;
  volume?: string;
  issue?: string;
  pages?: string;
  institution?: string;
  degree?: string;
  url?: string;
  accessDate?: string;
  doi?: string;
  isbn?: string;
  /** Identificador da referência de origem na biblioteca pessoal (RDJ-07.6). */
  libraryRefId?: string;
  /** Timestamp ISO da última versão da biblioteca sincronizada ou reconhecida no projeto (RDJ-07.6). */
  librarySyncedAt?: string;
}

export type ProjectTemplateType =
  | 'tcc'
  | 'artigo'
  | 'relatorio'
  | 'projeto_pesquisa'
  | 'em_branco'
  | 'sbc'
  | 'ieee'
  | 'poster'
  | 'presentation'
  | 'universe_custom';

export interface SourceProjectOrigin {
  id: string;
  name: string;
  sourceProjectId?: string;
  sourceProjectName?: string;
}

export interface SidebarConfig {
  isCustomized?: boolean;
  enabledFieldIds?: string[];
  hiddenFieldIds?: string[];
}

export interface UnlockedAchievementRecord {
  id: string;
  unlockedAt: string;
}

export interface ProjectPdfExportEvent {
  id: string;
  exportedAt: string;
  wordCount: number;
}

export interface ProjectMilestoneEvent {
  id: string;
  title: string;
  dueDate?: string;
  completedAt?: string;
}

export interface ProjectJourneyData {
  createdAt: string;
  /** IDs das referências iniciais do template para distinguir referências adicionadas pelo autor. */
  baselineReferenceIds?: string[];
  /** Contagem inicial de palavras na criação/importação do projeto. */
  baselineWordsCount?: number;
  unlockedAchievements: Record<string, UnlockedAchievementRecord>;
  pdfExports: ProjectPdfExportEvent[];
  milestones?: ProjectMilestoneEvent[];
}

export type WritingGoalUnit = 'words' | 'pages';

export interface WritingMilestone {
  id: string;
  chapterBlockId?: string;
  title: string;
  dueDate: string;
  completed?: boolean;
  updatedAt?: string;
}

export interface DailyWritingLogEntry {
  /** Data local no formato YYYY-MM-DD */
  date: string;
  /** Total de palavras do projeto no último salvamento deste dia */
  totalWords: number;
  /** Palavras líquidas escritas neste dia */
  netWords: number;
  /** Timestamp ISO da última atualização deste registro */
  updatedAt: string;
}

export interface DailyTargetLock {
  /** Data local YYYY-MM-DD em que a meta diária foi fixada */
  date: string;
  /** Meta diária fixada na primeira abertura do dia */
  target: number;
  unit: WritingGoalUnit;
  deadlineDate?: string;
  totalTarget?: number;
}

export interface WritingReminderConfig {
  enabled: boolean;
  /** Horário local HH:mm (padrão "20:00") */
  time: string;
  /** Última data local YYYY-MM-DD em que o lembrete foi enviado */
  lastNotifiedDate?: string;
}

export interface WritingGoals {
  /** Data de entrega ou defesa no formato YYYY-MM-DD */
  deadlineDate?: string;
  deadlineLabel?: 'entrega' | 'defesa';
  targetUnit: WritingGoalUnit;
  targetValue?: number;
  milestones: WritingMilestone[];
  dailyHistory: DailyWritingLogEntry[];
  /** Ponto de partida em palavras (ex.: importação) para não inflar o primeiro dia */
  baselineWords?: number;
  baselineDate?: string;
  dailyTargetLock?: DailyTargetLock;
  reminder?: WritingReminderConfig;
  /** Última contagem conhecida de páginas textuais do PDF compilado */
  lastCompiledTextualPages?: number;
  updatedAt?: string;
}

/**
 * Estado da lixeira de um projeto em relação ao Google Drive:
 * - `pending-trash`: está na lixeira local, mas o Drive ainda não confirmou o envio à lixeira.
 * - `pending-restore`: foi restaurado localmente, mas o Drive ainda não confirmou a restauração.
 * - `local-only`: a lixeira só vale neste dispositivo (ex.: arquivo compartilhado por outra pessoa).
 * - `synced`: está na lixeira local E o Drive confirmou que o arquivo está na lixeira dele.
 *   Só nesse estado um arquivo ativo no Drive significa "restaurado em outro dispositivo".
 */
export type DriveTrashSyncState = 'pending-trash' | 'pending-restore' | 'local-only' | 'synced';

/**
 * Metadados da versão pública de leitura do trabalho (`/ler/<pdfFileId>`),
 * armazenada no próprio Google Drive do autor (modelo BYOS).
 */
export interface PublicReadingLink {
  /** ID do arquivo PDF público no Google Drive (compõe o endereço `/ler/<pdfFileId>`). */
  pdfFileId: string;
  /** ID da permissão pública (`anyoneWithLink`) do PDF no Google Drive. */
  permissionId?: string;
  /** Indica se o leitor também pode baixar o arquivo `.redija` da versão publicada. */
  allowRedijaDownload: boolean;
  /** ID do snapshot `.redija` público no Google Drive (quando `allowRedijaDownload` é `true`). */
  redijaFileId?: string;
  /** ID da permissão pública do snapshot `.redija`. */
  redijaPermissionId?: string;
  /** Data/hora ISO da última versão publicada. */
  publishedAt: string;
  /** Assinatura determinística do conteúdo no instante da publicação (detecta edições posteriores). */
  publishedContentSignature?: string;
}

export type ProjectFormat = 'work' | 'defense' | 'poster';

export interface ProjectFormatVariant {
  blocks: Block[];
  templateConfig?: TemplateConfig;
  updatedAt?: string;
}

export interface ProjectFormatsMap {
  defense?: ProjectFormatVariant;
  poster?: ProjectFormatVariant;
}

export interface DocumentProject {
  id: string;
  name: string;
  templateType?: ProjectTemplateType;
  /** Slug do modelo institucional (ex.: 'ifsp-tcc'), quando criado a partir de um modelo de instituição. */
  institutionalTemplateSlug?: string;
  /** Sigla ou nome da instituição vinculada ao trabalho. */
  institutionAcronym?: string;
  templateConfig?: TemplateConfig;
  sidebarConfig?: SidebarConfig;
  journey?: ProjectJourneyData;
  writingGoals?: WritingGoals;
  metadata: DocumentMetadata;
  blocks: Block[];
  references: AcademicReference[];
  /** Formato ativo no editor para projetos unificados ('work' | 'defense' | 'poster'). */
  activeFormat?: ProjectFormat;
  /** Formatos derivados vinculados ao mesmo projeto (slides de defesa e pôster A0). */
  formats?: ProjectFormatsMap;
  updatedAt: string;
  deletedAt?: string | null;
  /** Ausente/`null` quando a lixeira local e o Drive estão de acordo. */
  driveTrashSync?: DriveTrashSyncState | null;

  // Vínculo legado com o trabalho de origem (projetos avulsos antigos)
  sourceProjectId?: string;
  sourceProjectName?: string;
  generatedFrom?: SourceProjectOrigin;

  // Gestão de Usuário, Permissões e Google Drive Sync
  ownerEmail?: string;
  driveFileId?: string;
  driveSyncedAt?: string;
  driveHeadRevisionId?: string;
  /** Permissão efetiva vinda de `capabilities.canEdit` do Google Drive (`true` por padrão para o dono). */
  canEdit?: boolean;
  isSharedWithMe?: boolean;
  /** Indica se o proprietário já compartilhou este documento com pelo menos um colaborador. */
  hasCollaborators?: boolean;
  sharedBy?: {
    name?: string;
    email?: string;
    photoLink?: string;
  };

  /** Link público de leitura ativo (`/ler/<pdfFileId>`), ou `null`/ausente quando não publicado. */
  publicLink?: PublicReadingLink | null;
  /** Estado colaborativo Yjs codificado em Base64 (persistência e junção CRDT). */
  yjsStateBase64?: string;
}

export interface RedijaBackupFile {
  version: 1 | 2;
  exportedAt: string;
  /** Estado binário do documento colaborativo Yjs em Base64 (.redija v2). */
  yjsState?: string;
  /** Mapa de binários de imagens por identificador de referência, fora do estado CRDT (.redija v2). */
  assets?: Record<string, string>;
  /** Retrato legível do documento (.redija v2). */
  snapshot?: DocumentProject;
  /** Mantido também em `project` para retrocompatibilidade de ferramentas. */
  project: DocumentProject;
}
