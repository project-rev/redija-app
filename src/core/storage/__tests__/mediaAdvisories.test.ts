import { describe, it, expect, beforeEach } from 'vitest';
import {
  ALLOWED_IMAGE_MIMES,
  buildProjectAdvisoryDismissalKey,
  dismissProjectMediaAdvisory,
  evaluateFileMediaAdvisory,
  evaluateProjectMediaAdvisories,
  isProjectMediaAdvisoryDismissed,
  MEDIA_ADVISORY_THRESHOLDS,
} from '../imageQuota';
import { Block, DEFAULT_TEMPLATE_CONFIG, DocumentProject } from '@/types/document';

const MB = 1024 * 1024;

function createBase64ImageOfBytes(byteLength: number, mime = 'image/png'): string {
  // Cada 4 caracteres Base64 representam 3 bytes
  const base64Chars = Math.ceil(byteLength / 3) * 4;
  return `data:${mime};base64,${'A'.repeat(base64Chars)}`;
}

function createTestProject(blocks: Block[], id = 'proj-media-test'): DocumentProject {
  return {
    id,
    name: 'Projeto Teste Mídia',
    templateType: 'tcc',
    updatedAt: '2026-01-01T00:00:00.000Z',
    metadata: {
      title: 'Teste',
      author: 'Autor',
      advisor: 'Orientador',
      institution: 'Instituição',
      course: 'Curso',
      location: 'Cidade',
      year: '2026',
      abstract: '',
      keywords: [],
    },
    templateConfig: { ...DEFAULT_TEMPLATE_CONFIG },
    blocks,
    references: [],
  };
}

describe('MEDIA_ADVISORY_THRESHOLDS & formatos suportados', () => {
  it('mantém suporte completo a PNG, JPEG, WebP e GIF', () => {
    expect(ALLOWED_IMAGE_MIMES).toEqual(
      expect.arrayContaining(['image/png', 'image/jpeg', 'image/webp', 'image/gif']),
    );
  });

  it('expõe limiares unitários e acumulados esperados', () => {
    expect(MEDIA_ADVISORY_THRESHOLDS.file.sizeInfoBytes).toBe(5 * MB);
    expect(MEDIA_ADVISORY_THRESHOLDS.file.sizeWarningBytes).toBe(12 * MB);
    expect(MEDIA_ADVISORY_THRESHOLDS.file.resolutionInfoMaxSidePx).toBe(2500);
    expect(MEDIA_ADVISORY_THRESHOLDS.file.resolutionInfoMaxPixels).toBe(6_000_000);
    expect(MEDIA_ADVISORY_THRESHOLDS.file.resolutionWarningMaxSidePx).toBe(4500);
    expect(MEDIA_ADVISORY_THRESHOLDS.project.imageCountInfo).toBe(25);
    expect(MEDIA_ADVISORY_THRESHOLDS.project.imageCountWarning).toBe(50);
    expect(MEDIA_ADVISORY_THRESHOLDS.project.totalBytesInfo).toBe(65 * MB);
    expect(MEDIA_ADVISORY_THRESHOLDS.project.totalBytesWarning).toBe(115 * MB);
  });
});

describe('evaluateFileMediaAdvisory', () => {
  it('retorna lista vazia para imagem saudável abaixo dos limiares', () => {
    const result = evaluateFileMediaAdvisory({
      byteSize: 800 * 1024,
      width: 1600,
      height: 1000,
      mime: 'image/jpeg',
    });
    expect(result).toEqual([]);
  });

  it('emite aviso leve (info) para arquivo entre 5 MB e 12 MB', () => {
    const result = evaluateFileMediaAdvisory({
      byteSize: 6 * MB,
      width: 1920,
      height: 1080,
      mime: 'image/png',
    });
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      id: 'file:size:info',
      severity: 'info',
      scope: 'file',
      metric: 'file_size',
    });
    expect(result[0].message).toContain('PDF');
  });

  it('emite aviso forte (warning) para arquivo único gigante (>= 12 MB) e resolução > 4500 px', () => {
    const result = evaluateFileMediaAdvisory({
      byteSize: 15 * MB,
      width: 6000,
      height: 4000,
      mime: 'image/png',
    });
    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({
      id: 'file:size:warning',
      severity: 'warning',
      scope: 'file',
      metric: 'file_size',
    });
    expect(result[1]).toMatchObject({
      id: 'file:resolution:warning',
      severity: 'warning',
      scope: 'file',
      metric: 'image_resolution',
    });
    expect(result[0].message).toContain('RAM/VRAM');
    expect(result[1].message).toContain('6000×4000 px');
  });

  it('emite aviso leve (info) de resolução quando área excede 6 MP mesmo com maior lado <= 2500 px', () => {
    // 2500 x 2500 = 6.25 MP (> 6 MP), mas maxSide = 2500
    const result = evaluateFileMediaAdvisory({
      byteSize: 2 * MB,
      width: 2500,
      height: 2500,
      mime: 'image/webp',
    });
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      id: 'file:resolution:info',
      severity: 'info',
      scope: 'file',
      metric: 'image_resolution',
    });
  });

  it('emite aviso leve (info) quando maior lado está entre 2501 px e 4500 px', () => {
    const result = evaluateFileMediaAdvisory({
      byteSize: 1.5 * MB,
      width: 3000,
      height: 1200,
      mime: 'image/jpeg',
    });
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      id: 'file:resolution:info',
      severity: 'info',
      scope: 'file',
      metric: 'image_resolution',
    });
  });
});

describe('evaluateProjectMediaAdvisories', () => {
  it('não retorna avisos para projeto saudável com poucas imagens leves', () => {
    const smallDataUrl = createBase64ImageOfBytes(100 * 1024);
    const blocks: Block[] = Array.from({ length: 4 }, (_, i) => ({
      id: `img-${i}`,
      type: 'image',
      content: '',
      meta: {
        subImages: [{ id: `sub-${i}`, dataUrl: smallDataUrl, mime: 'image/png', label: '' }],
      },
    }));
    const project = createTestProject(blocks);
    expect(evaluateProjectMediaAdvisories(project)).toEqual([]);
  });

  it('emite aviso leve (25 imagens) e forte (50 imagens) para muitas imagens médias', () => {
    const tinyDataUrl = createBase64ImageOfBytes(10 * 1024);
    const makeImageBlocks = (count: number): Block[] =>
      Array.from({ length: count }, (_, i) => ({
        id: `img-${i}`,
        type: 'image',
        content: '',
        meta: {
          subImages: [{ id: `sub-${i}`, dataUrl: tinyDataUrl, mime: 'image/webp', label: '' }],
        },
      }));

    const advisories25 = evaluateProjectMediaAdvisories(createTestProject(makeImageBlocks(25)));
    expect(advisories25).toHaveLength(1);
    expect(advisories25[0]).toMatchObject({
      id: 'project:image_count:info',
      severity: 'info',
      scope: 'project',
      metric: 'project_image_count',
    });

    const advisories50 = evaluateProjectMediaAdvisories(createTestProject(makeImageBlocks(50)));
    expect(advisories50).toHaveLength(1);
    expect(advisories50[0]).toMatchObject({
      id: 'project:image_count:warning',
      severity: 'warning',
      scope: 'project',
      metric: 'project_image_count',
    });
    expect(advisories50[0].message).toContain('Typst WASM');
  });

  it('emite avisos acumulados de soma total de mídia em 65 MB (info) e 115 MB (warning)', () => {
    const project = createTestProject([
      {
        id: 'img-1',
        type: 'image',
        content: '',
        meta: {
          subImages: [
            { id: 'sub-1', dataUrl: createBase64ImageOfBytes(1024), mime: 'image/png', label: '' },
          ],
        },
      },
    ]);

    const advisories65 = evaluateProjectMediaAdvisories(project, {
      totalBytesOverride: 65 * MB,
    });
    expect(advisories65).toHaveLength(1);
    expect(advisories65[0]).toMatchObject({
      id: 'project:total_bytes:info',
      severity: 'info',
      scope: 'project',
      metric: 'project_total_bytes',
    });

    const advisories115 = evaluateProjectMediaAdvisories(project, {
      totalBytesOverride: 115 * MB,
    });
    expect(advisories115).toHaveLength(1);
    expect(advisories115[0]).toMatchObject({
      id: 'project:total_bytes:warning',
      severity: 'warning',
      scope: 'project',
      metric: 'project_total_bytes',
    });
    expect(advisories115[0].message).toContain('Google Drive');
  });

  it('combina avisos acumulados de contagem e peso total quando ambos os limiares são cruzados', () => {
    const tinyDataUrl = createBase64ImageOfBytes(1024);
    const blocks: Block[] = Array.from({ length: 30 }, (_, i) => ({
      id: `img-${i}`,
      type: 'image',
      content: '',
      meta: {
        subImages: [{ id: `sub-${i}`, dataUrl: tinyDataUrl, mime: 'image/jpeg', label: '' }],
      },
    }));
    const project = createTestProject(blocks);

    const advisories = evaluateProjectMediaAdvisories(project, {
      totalBytesOverride: 120 * MB,
    });
    expect(advisories.map((a) => a.id)).toEqual([
      'project:image_count:info',
      'project:total_bytes:warning',
    ]);
  });
});

describe('persistência de dispensa por projectId + faixa', () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
        removeItem: (k: string) => {
          store.delete(k);
        },
        clear: () => {
          store.clear();
        },
      },
    });
  });

  it('persiste dispensa isolada por projectId e por faixa (info vs warning)', () => {
    expect(buildProjectAdvisoryDismissalKey('proj-1', 'project:total_bytes:info')).toBe(
      'redija:mediaAdvisoryDismissed:proj-1:project:total_bytes:info',
    );
    expect(isProjectMediaAdvisoryDismissed('proj-1', 'project:total_bytes:info')).toBe(false);

    dismissProjectMediaAdvisory('proj-1', 'project:total_bytes:info');

    expect(isProjectMediaAdvisoryDismissed('proj-1', 'project:total_bytes:info')).toBe(true);
    // Outra faixa no mesmo projeto continua ativa
    expect(isProjectMediaAdvisoryDismissed('proj-1', 'project:total_bytes:warning')).toBe(false);
    // Mesmo aviso em outro projeto continua ativo
    expect(isProjectMediaAdvisoryDismissed('proj-2', 'project:total_bytes:info')).toBe(false);
  });
});
