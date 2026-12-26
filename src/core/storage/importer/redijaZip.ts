import JSZip from 'jszip';
import { DocumentProject } from '@/types/document';
import { getVirtualImagePath } from '@/core/transpiler/typstGenerator';
import { parseBackup } from '../db';
import { ImportFailure, throwIfCancelled } from './errors';
import { uint8ArrayToDataUrl } from './shared';
import { ImportOptions } from './types';

/**
 * Arquivos que o macOS grava ao compactar uma pasta: `__MACOSX/` e os `._*` (AppleDouble, com os
 * atributos estendidos). Um `__MACOSX/projeto/._projeto.redija` termina em `.redija` mas é binário.
 */
export function isSystemJunkEntry(name: string): boolean {
  const parts = name.split('/').filter(Boolean);
  const base = parts.pop() ?? '';
  return base.startsWith('._') || parts.some((part) => part.toLowerCase() === '__macosx');
}

/** O `.redija` do pacote exportado pelo próprio Redija (o mais próximo da raiz), se houver. */
export function findRedijaEntry(zip: JSZip): string | undefined {
  return Object.keys(zip.files)
    .filter(
      (n) => !zip.files[n].dir && n.toLowerCase().endsWith('.redija') && !isSystemJunkEntry(n),
    )
    .sort((a, b) => a.split('/').length - b.split('/').length)[0];
}

/** `assets/img_<id>.png` → `img_<id>`, no mesmo formato de nome que a exportação usa. */
const assetStem = (fileName: string) =>
  (fileName.split('/').pop() ?? '').replace(/\.[^.]+$/, '').toLowerCase();

/**
 * Restaura um projeto a partir de um ZIP exportado pelo RedijaApp (`*.redija` + `assets/img_<id>.*`).
 * Importação 100% local, sem passar pelo serviço de conversão.
 */
export async function importFromRedijaZip(
  zip: JSZip,
  redijaEntry: string,
  { onProgress, signal }: ImportOptions = {},
): Promise<DocumentProject> {
  const json = await zip.files[redijaEntry].async('string', (meta) =>
    onProgress?.({ stage: 'extracting', percent: meta.percent }),
  );
  throwIfCancelled(signal);
  onProgress?.({ stage: 'building' });

  let project: DocumentProject;
  try {
    project = parseBackup(json);
  } catch (err) {
    throw new ImportFailure(
      `O .redija dentro do .zip não pôde ser lido: ${err instanceof Error ? err.message : 'arquivo inválido.'}`,
    );
  }

  const assetsByStem = new Map<string, string>();
  for (const name of Object.keys(zip.files)) {
    if (zip.files[name].dir || isSystemJunkEntry(name)) continue;
    assetsByStem.set(assetStem(name), name);
  }

  const readAssetAsDataUrl = async (stem: string): Promise<string | undefined> => {
    const candidate = assetsByStem.get(stem.toLowerCase());
    if (!candidate) return undefined;
    const bytes = await zip.files[candidate].async('uint8array');
    throwIfCancelled(signal);
    const ext = candidate.split('.').pop() || 'png';
    return uint8ArrayToDataUrl(bytes, ext);
  };

  if (!project.metadata.institutionLogoDataUrl) {
    const logoUrl = await readAssetAsDataUrl('logo_instituicao');
    if (logoUrl) {
      project.metadata = { ...project.metadata, institutionLogoDataUrl: logoUrl };
    }
  }

  if (!project.metadata.coverBackgroundImageDataUrl) {
    const coverBgUrl = await readAssetAsDataUrl('capa_fundo');
    if (coverBgUrl) {
      project.metadata = { ...project.metadata, coverBackgroundImageDataUrl: coverBgUrl };
    }
  }

  const rehydrateBlocks = async (blocks: DocumentProject['blocks']) => {
    for (const block of blocks) {
      if (block.type !== 'image') continue;
      if (!block.meta?.imageDataUrl) {
        // Nome exato: `img_b1` não pode pegar `img_b10.png` nem `img_b1_2.png` (subimagem)
        const expectedStem = assetStem(getVirtualImagePath(block.id, 'x'));
        const dataUrl = await readAssetAsDataUrl(expectedStem);
        if (dataUrl) {
          block.meta = {
            ...block.meta,
            caption: block.meta?.caption || 'Figura importada',
            source: block.meta?.source || 'do autor',
            imageDataUrl: dataUrl,
          };
        }
      }

      if (block.meta?.subImages && block.meta.subImages.length > 0) {
        const updatedSubImages = [...block.meta.subImages];
        for (let idx = 0; idx < updatedSubImages.length; idx++) {
          const sub = updatedSubImages[idx];
          if (sub.dataUrl) continue;
          const subStem = assetStem(getVirtualImagePath(`${block.id}_${idx + 2}`, 'x'));
          const subUrl = await readAssetAsDataUrl(subStem);
          if (subUrl) {
            updatedSubImages[idx] = { ...sub, dataUrl: subUrl };
          }
        }
        block.meta = { ...block.meta, subImages: updatedSubImages };
      }
    }
  };

  await rehydrateBlocks(project.blocks);
  if (project.formats?.defense?.blocks) {
    await rehydrateBlocks(project.formats.defense.blocks);
  }
  if (project.formats?.poster?.blocks) {
    await rehydrateBlocks(project.formats.poster.blocks);
  }

  return project;
}
