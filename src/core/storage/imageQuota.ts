// =====================================================================
// RedijaApp — Controle de Quota de Imagens por Projeto (250 MB)
// =====================================================================

import { Block, DocumentMetadata, DocumentProject, SubImageItem } from '@/types/document';

/**
 * Limite máximo de imagens compostas dentro de um único bloco de Figura.
 */
export const MAX_IMAGES_PER_BLOCK = 4;

/**
 * Limite máximo de armazenamento de imagens por projeto: 250 MB (250 * 1024 * 1024 bytes).
 * Não há limite de quantidade de imagens — apenas o peso total acumulado no projeto.
 */
export const MAX_PROJECT_IMAGE_BYTES = 250 * 1024 * 1024; // 262.144.000 bytes

/**
 * Limite de tamanho para o relato de problemas (Bug Report):
 * - Até 5 imagens
 * - Até 5 MB por imagem (ou 15 MB no total dos 5 anexos, compatível com servidores SMTP)
 */
export const MAX_BUG_REPORT_IMAGES = 5;
export const MAX_BUG_REPORT_SINGLE_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_BUG_REPORT_TOTAL_IMAGE_BYTES = 15 * 1024 * 1024; // 15 MB

export const ALLOWED_IMAGE_MIMES = [
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
];

/**
 * Limite máximo para o brasão da instituição na capa (RDJ-02.4): 2 MB.
 */
export const MAX_INSTITUTION_LOGO_BYTES = 2 * 1024 * 1024; // 2 MB

export const ALLOWED_INSTITUTION_LOGO_MIMES = [
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/svg+xml',
];

/**
 * Estima o tamanho real em bytes de uma Data URL (`data:image/...;base64,...`).
 */
export function getDataUrlByteSize(
  dataUrl?: string | null,
  assetByteSizesByHash?: Record<string, number>,
): number {
  if (!dataUrl) return 0;
  if (assetByteSizesByHash && dataUrl in assetByteSizesByHash) {
    return Math.max(0, assetByteSizesByHash[dataUrl]);
  }
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return new Blob([dataUrl]).size;
  const base64 = dataUrl.slice(commaIdx + 1);
  // Cada 4 caracteres Base64 representam 3 bytes binários
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
}

/**
 * Retorna a lista normalizada de imagens (1 a 4) presentes em um bloco de figura,
 * mantendo retrocompatibilidade total com blocos que possuem apenas `imageDataUrl`.
 */
export function getBlockImages(block: Block): SubImageItem[] {
  if (block.type !== 'image') return [];
  const sub = block.meta?.subImages;
  if (Array.isArray(sub) && sub.length > 0) {
    return sub
      .filter((item): item is SubImageItem => Boolean(item && typeof item.dataUrl === 'string' && item.dataUrl))
      .slice(0, MAX_IMAGES_PER_BLOCK);
  }
  if (typeof block.meta?.imageDataUrl === 'string' && block.meta.imageDataUrl) {
    return [
      {
        id: `${block.id}_0`,
        dataUrl: block.meta.imageDataUrl,
        mime: block.meta.imageMime,
        label: '',
      },
    ];
  }
  return [];
}

/**
 * Calcula o peso em bytes de todas as imagens pertencentes a um único bloco de figura.
 */
export function calculateBlockImageBytes(block: Block): number {
  let bytes = 0;
  for (const item of getBlockImages(block)) {
    bytes += getDataUrlByteSize(item.dataUrl);
  }
  return bytes;
}

/**
 * Calcula o uso total em bytes de todas as imagens de um projeto
 * (soma de todos os blocos de imagem + brasão da capa se houver),
 * opcionalmente ignorando um bloco específico (útil ao substituir a imagem daquele bloco).
 */
export function calculateProjectImageBytes(
  blocks: Block[],
  metadata?: DocumentMetadata,
  excludeBlockId?: string,
): number {
  let total = 0;

  if (metadata?.institutionLogoDataUrl) {
    total += getDataUrlByteSize(metadata.institutionLogoDataUrl);
  }
  if (metadata?.coverBackgroundImageDataUrl) {
    total += getDataUrlByteSize(metadata.coverBackgroundImageDataUrl);
  }

  for (const block of blocks) {
    if (excludeBlockId && block.id === excludeBlockId) continue;
    if (block.type === 'image') {
      total += calculateBlockImageBytes(block);
    }
  }

  return total;
}

/**
 * Conta quantas imagens ativas existem no projeto.
 */
export function countProjectImages(blocks: Block[], metadata?: DocumentMetadata): number {
  let count = 0;
  if (metadata?.institutionLogoDataUrl) count += 1;
  if (metadata?.coverBackgroundImageDataUrl) count += 1;
  for (const block of blocks) {
    if (block.type === 'image') {
      count += getBlockImages(block).length;
    }
  }
  return count;
}

/**
 * Formata bytes em string legível (KB / MB).
 */
export function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 KB';
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) {
    return `${mb.toFixed(1).replace('.', ',')} MB`;
  }
  const kb = Math.max(1, Math.round(bytes / 1024));
  return `${kb} KB`;
}

/**
 * Valida se um arquivo de imagem pode ser adicionado ao projeto respeitando o teto de 250 MB.
 */
export function validateImageUploadForProject(
  file: File,
  currentProjectBytes: number,
): { valid: boolean; error?: string } {
  if (!file.type.startsWith('image/') || !ALLOWED_IMAGE_MIMES.includes(file.type.toLowerCase())) {
    return {
      valid: false,
      error: 'Formato de imagem não suportado. Envie arquivos PNG, JPG, WebP ou GIF.',
    };
  }

  const nextTotalBytes = currentProjectBytes + file.size;
  if (nextTotalBytes > MAX_PROJECT_IMAGE_BYTES) {
    const availableBytes = Math.max(0, MAX_PROJECT_IMAGE_BYTES - currentProjectBytes);
    return {
      valid: false,
      error: `Limite de 250 MB de imagens por projeto excedido! Esta imagem tem ${formatBytes(
        file.size,
      )}, mas o projeto possui apenas ${formatBytes(availableBytes)} livres (uso atual: ${formatBytes(
        currentProjectBytes,
      )} / 250 MB).`,
    };
  }

  return { valid: true };
}

/**
 * Valida o upload de um ou vários arquivos de imagem para um bloco de figura,
 * garantindo até 4 imagens por bloco e o teto de 250 MB do projeto.
 */
export function validateMultipleImageUploadsForProject(
  files: File[],
  currentProjectBytes: number,
  existingBlockImageCount = 0,
): { valid: boolean; error?: string } {
  if (files.length === 0) {
    return { valid: false, error: 'Nenhuma imagem selecionada.' };
  }

  if (existingBlockImageCount + files.length > MAX_IMAGES_PER_BLOCK) {
    return {
      valid: false,
      error: `Cada bloco de Figura comporta até ${MAX_IMAGES_PER_BLOCK} imagens juntas (atualmente: ${existingBlockImageCount}/${MAX_IMAGES_PER_BLOCK}).`,
    };
  }

  let runningBytes = currentProjectBytes;
  for (const file of files) {
    const check = validateImageUploadForProject(file, runningBytes);
    if (!check.valid) return check;
    runningBytes += file.size;
  }

  return { valid: true };
}

/**
 * Valida o envio de brasão/logotipo da instituição (RDJ-02.4):
 * - Formatos aceitos: PNG, JPG ou SVG
 * - Tamanho máximo: 2 MB
 * - Respeita a cota geral de 250 MB de imagens do projeto
 */
export function validateInstitutionLogoUpload(
  file: File,
  currentProjectBytesWithoutLogo: number,
): { valid: boolean; error?: string } {
  const mime = (file.type || '').toLowerCase();
  const ext = (file.name || '').toLowerCase().split('.').pop() ?? '';
  const hasAllowedMime = ALLOWED_INSTITUTION_LOGO_MIMES.includes(mime);
  const hasAllowedExt = ext === 'png' || ext === 'jpg' || ext === 'jpeg' || ext === 'svg';

  if (!hasAllowedMime && !(mime === '' && hasAllowedExt)) {
    return {
      valid: false,
      error: 'Formato não suportado para o brasão. Envie uma imagem PNG, JPG ou SVG de até 2 MB.',
    };
  }

  if (file.size > MAX_INSTITUTION_LOGO_BYTES) {
    return {
      valid: false,
      error: `O brasão excede o limite de 2 MB (arquivo selecionado: ${formatBytes(file.size)}). Envie uma imagem PNG, JPG ou SVG de até 2 MB.`,
    };
  }

  const nextTotalBytes = currentProjectBytesWithoutLogo + file.size;
  if (nextTotalBytes > MAX_PROJECT_IMAGE_BYTES) {
    const availableBytes = Math.max(0, MAX_PROJECT_IMAGE_BYTES - currentProjectBytesWithoutLogo);
    return {
      valid: false,
      error: `Limite de 250 MB de imagens por projeto excedido. O brasão tem ${formatBytes(
        file.size,
      )}, mas restam apenas ${formatBytes(availableBytes)} livres no projeto.`,
    };
  }

  return { valid: true };
}

/**
 * Valida se o projeto inteiro (ex.: ao importar backup .redija) respeita o limite de 250 MB de imagens.
 */
export function validateProjectQuota(project: DocumentProject): { valid: boolean; error?: string } {
  const totalBytes = calculateProjectImageBytes(project.blocks, project.metadata);
  if (totalBytes > MAX_PROJECT_IMAGE_BYTES) {
    return {
      valid: false,
      error: `O projeto excede o limite máximo de 250 MB de imagens (${formatBytes(totalBytes)}).`,
    };
  }
  return { valid: true };
}

// =====================================================================
// Avisos Não Bloqueantes de Mídia (Soft Warnings — escopo unitário e acumulado)
// =====================================================================

/**
 * Limiares centralizados para avisos não bloqueantes de mídia.
 * Separados em escopo unitário (`file`) e acumulado (`project`).
 */
export const MEDIA_ADVISORY_THRESHOLDS = {
  file: {
    /** Aviso leve por tamanho de arquivo: 5 MB */
    sizeInfoBytes: 5 * 1024 * 1024,
    /** Aviso forte por tamanho de arquivo: 12 MB */
    sizeWarningBytes: 12 * 1024 * 1024,
    /** Aviso leve de resolução: maior lado > 2500 px */
    resolutionInfoMaxSidePx: 2500,
    /** Aviso leve de resolução por área: > 6 MP */
    resolutionInfoMaxPixels: 6_000_000,
    /** Aviso forte de resolução: maior lado > 4500 px */
    resolutionWarningMaxSidePx: 4500,
  },
  project: {
    /** Aviso leve por quantidade de imagens no projeto */
    imageCountInfo: 25,
    /** Aviso forte por quantidade de imagens no projeto */
    imageCountWarning: 50,
    /** Aviso leve por soma total de mídia no projeto: 65 MB */
    totalBytesInfo: 65 * 1024 * 1024,
    /** Aviso forte por soma total de mídia no projeto: 115 MB */
    totalBytesWarning: 115 * 1024 * 1024,
  },
} as const;

export type MediaAdvisorySeverity = 'info' | 'warning';
export type MediaAdvisoryScope = 'file' | 'project';
export type MediaAdvisoryMetric =
  | 'file_size'
  | 'image_resolution'
  | 'project_image_count'
  | 'project_total_bytes';

export interface MediaAdvisory {
  id: string;
  severity: MediaAdvisorySeverity;
  scope: MediaAdvisoryScope;
  metric: MediaAdvisoryMetric;
  message: string;
}

export interface FileMediaAdvisoryInput {
  byteSize: number;
  width?: number;
  height?: number;
  mime?: string;
}

/**
 * Avalia se um arquivo de imagem individual cruza limiares leves ou fortes
 * de tamanho em bytes ou resolução em pixels. Nunca bloqueia o upload.
 */
export function evaluateFileMediaAdvisory(input: FileMediaAdvisoryInput): MediaAdvisory[] {
  const advisories: MediaAdvisory[] = [];
  const byteSize = Number.isFinite(input.byteSize) ? Math.max(0, input.byteSize) : 0;

  if (byteSize >= MEDIA_ADVISORY_THRESHOLDS.file.sizeWarningBytes) {
    advisories.push({
      id: 'file:size:warning',
      severity: 'warning',
      scope: 'file',
      metric: 'file_size',
      message: `Esta imagem pesa ${formatBytes(byteSize)} (acima de 12 MB). Arquivos muito pesados aumentam o uso de RAM/VRAM, deixam a primeira compilação do PDF mais lenta e atrasam o download inicial em outro dispositivo.`,
    });
  } else if (byteSize >= MEDIA_ADVISORY_THRESHOLDS.file.sizeInfoBytes) {
    advisories.push({
      id: 'file:size:info',
      severity: 'info',
      scope: 'file',
      metric: 'file_size',
      message: `Esta imagem pesa ${formatBytes(byteSize)} (acima de 5 MB). Imagens grandes podem deixar a primeira compilação do PDF e o download inicial em outro dispositivo um pouco mais lentos.`,
    });
  }

  const width =
    typeof input.width === 'number' && Number.isFinite(input.width) && input.width > 0
      ? Math.round(input.width)
      : undefined;
  const height =
    typeof input.height === 'number' && Number.isFinite(input.height) && input.height > 0
      ? Math.round(input.height)
      : undefined;

  if (width !== undefined && height !== undefined) {
    const maxSide = Math.max(width, height);
    const totalPixels = width * height;
    const megapixels = (totalPixels / 1_000_000).toFixed(1).replace('.', ',');

    if (maxSide > MEDIA_ADVISORY_THRESHOLDS.file.resolutionWarningMaxSidePx) {
      advisories.push({
        id: 'file:resolution:warning',
        severity: 'warning',
        scope: 'file',
        metric: 'image_resolution',
        message: `Resolução muito alta (${width}×${height} px, ${megapixels} MP). Para impressão A4, redimensionar para até ${MEDIA_ADVISORY_THRESHOLDS.file.resolutionInfoMaxSidePx} px reduz bastante o consumo de RAM/VRAM e acelera a primeira compilação do PDF.`,
      });
    } else if (
      maxSide > MEDIA_ADVISORY_THRESHOLDS.file.resolutionInfoMaxSidePx ||
      totalPixels > MEDIA_ADVISORY_THRESHOLDS.file.resolutionInfoMaxPixels
    ) {
      advisories.push({
        id: 'file:resolution:info',
        severity: 'info',
        scope: 'file',
        metric: 'image_resolution',
        message: `Resolução alta (${width}×${height} px, ${megapixels} MP). Acima de ${MEDIA_ADVISORY_THRESHOLDS.file.resolutionInfoMaxSidePx} px, o ganho visual na página A4 é mínimo, mas o uso de RAM/VRAM e o tempo da primeira compilação do PDF aumentam.`,
      });
    }
  }

  return advisories;
}

/**
 * Avalia o uso acumulado de mídia no projeto inteiro (quantidade de imagens e MB totais).
 * Nunca bloqueia a edição — retorna avisos informativos/de atenção para transparência.
 */
export function evaluateProjectMediaAdvisories(
  project: DocumentProject,
  options?: { totalBytesOverride?: number },
): MediaAdvisory[] {
  const advisories: MediaAdvisory[] = [];
  const imageCount = countProjectImages(project.blocks, project.metadata);
  const totalBytes =
    typeof options?.totalBytesOverride === 'number' && Number.isFinite(options.totalBytesOverride)
      ? Math.max(0, options.totalBytesOverride)
      : calculateProjectImageBytes(project.blocks, project.metadata);

  if (imageCount >= MEDIA_ADVISORY_THRESHOLDS.project.imageCountWarning) {
    advisories.push({
      id: 'project:image_count:warning',
      severity: 'warning',
      scope: 'project',
      metric: 'project_image_count',
      message: `Este projeto reúne ${imageCount} imagens (50 ou mais). Muitas figuras elevam o consumo de RAM/VRAM na compilação local do PDF (Typst WASM) e o tempo de download inicial em outro dispositivo.`,
    });
  } else if (imageCount >= MEDIA_ADVISORY_THRESHOLDS.project.imageCountInfo) {
    advisories.push({
      id: 'project:image_count:info',
      severity: 'info',
      scope: 'project',
      metric: 'project_image_count',
      message: `Este projeto já tem ${imageCount} imagens (25 ou mais). A partir dessa quantidade, a primeira compilação do PDF e a abertura inicial em outro dispositivo podem ficar mais lentas.`,
    });
  }

  if (totalBytes >= MEDIA_ADVISORY_THRESHOLDS.project.totalBytesWarning) {
    advisories.push({
      id: 'project:total_bytes:warning',
      severity: 'warning',
      scope: 'project',
      metric: 'project_total_bytes',
      message: `O total de mídia do projeto chegou a ${formatBytes(totalBytes)} (acima de 115 MB). Esse volume pode pressionar a RAM/VRAM do navegador no Typst WASM e tornar mais lento o download inicial pelo Google Drive.`,
    });
  } else if (totalBytes >= MEDIA_ADVISORY_THRESHOLDS.project.totalBytesInfo) {
    advisories.push({
      id: 'project:total_bytes:info',
      severity: 'info',
      scope: 'project',
      metric: 'project_total_bytes',
      message: `O total de mídia do projeto atingiu ${formatBytes(totalBytes)} (acima de 65 MB). Otimizar figuras grandes ajuda a manter a primeira compilação do PDF e a sincronização inicial em outro dispositivo rápidas.`,
    });
  }

  return advisories;
}

const PROJECT_MEDIA_ADVISORY_DISMISS_PREFIX = 'redija:mediaAdvisoryDismissed:';

/**
 * Monta a chave persistida de dispensa por `projectId + faixa` (id do aviso acumulado).
 */
export function buildProjectAdvisoryDismissalKey(projectId: string, advisoryId: string): string {
  return `${PROJECT_MEDIA_ADVISORY_DISMISS_PREFIX}${projectId}:${advisoryId}`;
}

export function isProjectMediaAdvisoryDismissed(projectId: string, advisoryId: string): boolean {
  if (!projectId || !advisoryId) return false;
  try {
    if (typeof localStorage === 'undefined') return false;
    return localStorage.getItem(buildProjectAdvisoryDismissalKey(projectId, advisoryId)) === '1';
  } catch {
    return false;
  }
}

export function dismissProjectMediaAdvisory(projectId: string, advisoryId: string): void {
  if (!projectId || !advisoryId) return;
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(buildProjectAdvisoryDismissalKey(projectId, advisoryId), '1');
  } catch {
    // Ignora erros de quota/modo privado no localStorage
  }
}


