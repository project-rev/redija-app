import { describe, it, expect } from 'vitest';
import { createProjectFromTemplate } from '@/core/storage/projectTemplates';
import { getProjectContentSignature } from '../useDriveSyncOrchestrator';

describe('useDriveSyncOrchestrator helpers', () => {
  it('getProjectContentSignature ignora metadados voláteis e detecta mudanças reais de conteúdo', () => {
    const base = createProjectFromTemplate('artigo', 'Artigo Redes');
    const updatedTimestampOnly = {
      ...base,
      updatedAt: '2026-12-01T10:00:00.000Z',
      driveSyncedAt: '2026-12-01T10:01:00.000Z',
    };

    expect(getProjectContentSignature(base)).toBe(getProjectContentSignature(updatedTimestampOnly));

    const contentChanged = {
      ...base,
      metadata: {
        ...base.metadata,
        title: 'Título Revisado',
      },
    };
    expect(getProjectContentSignature(base)).not.toBe(getProjectContentSignature(contentChanged));
  });

  it('getProjectContentSignature usa hashes leves em vez de embutir Base64 e detecta troca de imagem', () => {
    const base = createProjectFromTemplate('artigo', 'Artigo Figuras');
    const bigBase64A = `data:image/png;base64,${'A'.repeat(20_000)}`;
    const bigBase64B = `data:image/png;base64,${'B'.repeat(20_000)}`;

    const withImgA = {
      ...base,
      blocks: [
        ...base.blocks,
        {
          id: 'fig-1',
          type: 'image' as const,
          content: '',
          meta: {
            subImages: [{ id: 'sub-1', dataUrl: bigBase64A, mime: 'image/png', label: '' }],
          },
        },
      ],
    };
    const withImgB = {
      ...base,
      blocks: [
        ...base.blocks,
        {
          id: 'fig-1',
          type: 'image' as const,
          content: '',
          meta: {
            subImages: [{ id: 'sub-1', dataUrl: bigBase64B, mime: 'image/png', label: '' }],
          },
        },
      ],
    };

    const sigA = getProjectContentSignature(withImgA);
    const sigB = getProjectContentSignature(withImgB);

    expect(sigA).not.toContain('AAAAAAAAAA');
    expect(sigA.length).toBeLessThan(5_000);
    expect(sigA).not.toBe(sigB);
  });
});
