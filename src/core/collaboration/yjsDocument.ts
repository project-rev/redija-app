// =====================================================================
// RedijaApp — Modelo Colaborativo Yjs (CRDT) e Formato .redija v2 (RDJ-03)
// =====================================================================
//
// Converte `DocumentProject` ↔ `Y.Doc` sem perda de dados:
// - Imagens (data URLs) ficam fora do CRDT em um mapa `assets` endereçado por hash,
//   mantendo o `Y.Doc` leve e alinhado à cota de imagens.
// - Blocos de texto rico vinculam-se diretamente a `Y.XmlFragment` (`tiptap:<blockId>`)
//   via `@tiptap/extension-collaboration`, permitindo edição simultânea no MESMO parágrafo
//   sem sobrescrita ou corrupção de tags HTML, mantendo `Y.Text` como espelho/fallback.
// - Exclusões de blocos e referências geram tombstones nativos do Yjs.

import * as Y from 'yjs';
import { mergeWritingGoals } from '@/core/goals/mergeWritingGoals';
import { mergeProjectFormats, mergeProjectJourney } from '@/core/storage/projectMerger';
import type {
  AcademicReference,
  Block,
  DocumentMetadata,
  DocumentProject,
  ProjectFormat,
  ProjectFormatsMap,
  ProjectJourneyData,
  RedijaBackupFile,
  SidebarConfig,
  SourceProjectOrigin,
  SubImageItem,
  TemplateConfig,
  WritingGoals,
} from '@/types/document';
import type { DriveAssetRef } from '@/core/storage/driveAssetsService';
import { normalizeProject } from '@/core/storage/schemaNormalizer';

export const LOCAL_YJS_ORIGIN = 'local-user';
export const REMOTE_YJS_ORIGIN = 'remote-sync';
export const ASSET_REF_PREFIX = 'redija-asset:';
const TIPTAP_FRAGMENT_PREFIX = 'tiptap:';
/**
 * Teto de segurança para `yjsStateBase64` (somente texto/metadados, pois imagens ficam em `assets`).
 * Se um estado binário ultrapassar ~3 MB (4M chars Base64), reconstrói um `Y.Doc` enxuto a partir
 * do snapshot legível para evitar estouro de memória (auto-compactação defensiva).
 */
const MAX_YJS_STATE_BASE64_CHARS = 4 * 1024 * 1024;

let collabV2EnabledFlag = true;

export function isCollabV2Enabled(): boolean {
  return collabV2EnabledFlag;
}

export function setCollabV2EnabledForTests(enabled: boolean): void {
  collabV2EnabledFlag = enabled;
}

export class CollabConversionError extends Error {
  readonly rawBackupJson: string;

  constructor(message: string, rawBackupJson: string) {
    super(message);
    this.name = 'CollabConversionError';
    this.rawBackupJson = rawBackupJson;
  }
}

export function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function base64ToUint8(base64: string): Uint8Array {
  const clean = base64.trim();
  if (!clean) return new Uint8Array(0);
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

const MAX_DATA_URL_HASH_CACHE = 256;
const dataUrlHashCache = new Map<string, string>();

function hashStringFNV1a(input: string): string {
  let h1 = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h1 ^= input.charCodeAt(i);
    h1 = Math.imul(h1, 0x01000193);
  }
  return `${(h1 >>> 0).toString(16)}_${input.length.toString(36)}`;
}

export function getAssetKeyForDataUrl(dataUrl: string): string {
  if (isAssetReference(dataUrl)) return dataUrl;
  const cached = dataUrlHashCache.get(dataUrl);
  if (cached) return cached;
  const key = `${ASSET_REF_PREFIX}${hashStringFNV1a(dataUrl)}`;
  if (dataUrlHashCache.size >= MAX_DATA_URL_HASH_CACHE) {
    const oldestKey = dataUrlHashCache.keys().next().value;
    if (oldestKey !== undefined) {
      dataUrlHashCache.delete(oldestKey);
    }
  }
  dataUrlHashCache.set(dataUrl, key);
  return key;
}

function isBinaryDataUrl(val?: string): val is string {
  return Boolean(val && val.startsWith('data:'));
}

export function isAssetReference(val?: string): val is string {
  return Boolean(val && val.startsWith(ASSET_REF_PREFIX));
}

export interface CollectAssetReferencesOptions {
  /** `'all'` (padrão) varre trabalho + slides + pôster; `'active'` varre apenas o formato ativo. */
  scope?: 'all' | 'active';
  /** Formato específico quando `scope === 'active'` (padrão: `project.activeFormat ?? 'work'`). */
  format?: ProjectFormat;
}

/**
 * Coleta as referências `redija-asset:<hash>` únicas presentes no projeto.
 * Com `{ scope: 'active' }`, restringe a coleta ao brasão institucional e ao formato ativo,
 * evitando hidratar imagens de Slides e Pôster quando o usuário abre apenas o Trabalho principal.
 */
export function collectProjectAssetReferences(
  project: DocumentProject,
  options?: CollectAssetReferencesOptions,
): string[] {
  const refs = new Set<string>();
  const addIfRef = (val?: string) => {
    if (isAssetReference(val)) {
      refs.add(val);
    }
  };

  addIfRef(project.metadata?.institutionLogoDataUrl);
  addIfRef(project.metadata?.coverBackgroundImageDataUrl);

  const scanBlocks = (blocks?: Block[]) => {
    if (!blocks) return;
    for (const block of blocks) {
      if (!block.meta) continue;
      addIfRef(block.meta.imageDataUrl);
      if (Array.isArray(block.meta.subImages)) {
        for (const sub of block.meta.subImages) {
          addIfRef(sub.dataUrl);
        }
      }
    }
  };

  if (options?.scope === 'active' || options?.format) {
    const targetFormat: ProjectFormat = options.format ?? project.activeFormat ?? 'work';
    if (targetFormat === 'defense') {
      scanBlocks(project.formats?.defense?.blocks);
    } else if (targetFormat === 'poster') {
      scanBlocks(project.formats?.poster?.blocks);
    } else {
      scanBlocks(project.blocks);
    }
    return Array.from(refs);
  }

  scanBlocks(project.blocks);
  scanBlocks(project.formats?.defense?.blocks);
  scanBlocks(project.formats?.poster?.blocks);

  return Array.from(refs);
}

/**
 * Retorna o `Y.XmlFragment` dedicado à edição colaborativa TipTap (y-prosemirror)
 * de um bloco específico dentro do `Y.Doc`.
 */
export function getBlockXmlFragment(ydoc: Y.Doc, blockId: string): Y.XmlFragment {
  return ydoc.getXmlFragment(`${TIPTAP_FRAGMENT_PREFIX}${blockId}`);
}

/**
 * Extrai imagens em Base64 (`data:...`) do projeto para um dicionário separado `assets`,
 * deixando apenas referências leves `redija-asset:<id>` dentro da estrutura colaborativa.
 */
export function extractProjectBinaryAssets(
  project: DocumentProject,
  existingAssets: Record<string, string> = {},
): { strippedProject: DocumentProject; assets: Record<string, string> } {
  const assets: Record<string, string> = { ...existingAssets };

  const storeAsset = (dataUrl: string): string => {
    if (isAssetReference(dataUrl)) return dataUrl;
    const key = getAssetKeyForDataUrl(dataUrl);
    assets[key] = dataUrl;
    return key;
  };

  let nextMetadata: DocumentMetadata = project.metadata;
  if (isBinaryDataUrl(project.metadata.institutionLogoDataUrl)) {
    nextMetadata = {
      ...nextMetadata,
      institutionLogoDataUrl: storeAsset(project.metadata.institutionLogoDataUrl),
    };
  }
  if (isBinaryDataUrl(project.metadata.coverBackgroundImageDataUrl)) {
    nextMetadata = {
      ...nextMetadata,
      coverBackgroundImageDataUrl: storeAsset(project.metadata.coverBackgroundImageDataUrl),
    };
  }

  const stripBlocks = (blocks: Block[]): Block[] =>
    blocks.map((block) => {
      if (!block.meta) return block;
      let metaChanged = false;
      const nextMeta = { ...block.meta };

      if (isBinaryDataUrl(nextMeta.imageDataUrl)) {
        nextMeta.imageDataUrl = storeAsset(nextMeta.imageDataUrl);
        metaChanged = true;
      }

      if (Array.isArray(nextMeta.subImages) && nextMeta.subImages.length > 0) {
        const mappedSubs: SubImageItem[] = nextMeta.subImages.map((sub) => {
          if (isBinaryDataUrl(sub.dataUrl)) {
            metaChanged = true;
            return { ...sub, dataUrl: storeAsset(sub.dataUrl) };
          }
          return sub;
        });
        if (metaChanged) {
          nextMeta.subImages = mappedSubs;
        }
      }

      return metaChanged ? { ...block, meta: nextMeta } : block;
    });

  const nextBlocks: Block[] = stripBlocks(project.blocks);
  const nextFormats: ProjectFormatsMap | undefined = project.formats
    ? {
        ...(project.formats.defense
          ? {
              defense: {
                ...project.formats.defense,
                blocks: stripBlocks(project.formats.defense.blocks),
              },
            }
          : {}),
        ...(project.formats.poster
          ? {
              poster: {
                ...project.formats.poster,
                blocks: stripBlocks(project.formats.poster.blocks),
              },
            }
          : {}),
      }
    : undefined;

  return {
    strippedProject: {
      ...project,
      metadata: nextMetadata,
      blocks: nextBlocks,
      ...(nextFormats ? { formats: nextFormats } : {}),
    },
    assets,
  };
}

/**
 * Restaura as imagens Base64 a partir do dicionário `assets` de volta para o `DocumentProject`.
 * Preserva as referências originais em memória de blocos/formatos que não sofreram substituição.
 */
export function rehydrateProjectBinaryAssets(
  project: DocumentProject,
  assets: Record<string, string> = {},
): DocumentProject {
  const resolveAsset = (val?: string): string | undefined => {
    if (!val) return val;
    if (isAssetReference(val)) {
      return assets[val] ?? val;
    }
    return val;
  };

  let projectChanged = false;
  let nextMetadata = project.metadata;
  if (isAssetReference(project.metadata.institutionLogoDataUrl)) {
    const resolvedLogo = resolveAsset(project.metadata.institutionLogoDataUrl);
    if (resolvedLogo !== project.metadata.institutionLogoDataUrl) {
      nextMetadata = {
        ...nextMetadata,
        institutionLogoDataUrl: resolvedLogo,
      };
      projectChanged = true;
    }
  }
  if (isAssetReference(project.metadata.coverBackgroundImageDataUrl)) {
    const resolvedCoverBg = resolveAsset(project.metadata.coverBackgroundImageDataUrl);
    if (resolvedCoverBg !== project.metadata.coverBackgroundImageDataUrl) {
      nextMetadata = {
        ...nextMetadata,
        coverBackgroundImageDataUrl: resolvedCoverBg,
      };
      projectChanged = true;
    }
  }

  const hydrateBlocks = (blocks: Block[]): { blocks: Block[]; changed: boolean } => {
    let anyChanged = false;
    const mapped = blocks.map((block) => {
      if (!block.meta) return block;
      let changed = false;
      const nextMeta = { ...block.meta };

      if (isAssetReference(nextMeta.imageDataUrl)) {
        const resolved = resolveAsset(nextMeta.imageDataUrl);
        if (resolved !== nextMeta.imageDataUrl) {
          nextMeta.imageDataUrl = resolved;
          changed = true;
        }
      }

      if (Array.isArray(nextMeta.subImages) && nextMeta.subImages.length > 0) {
        let subChanged = false;
        const mappedSubs = nextMeta.subImages.map((sub) => {
          if (isAssetReference(sub.dataUrl)) {
            const resolved = resolveAsset(sub.dataUrl) ?? sub.dataUrl;
            if (resolved !== sub.dataUrl) {
              subChanged = true;
              return { ...sub, dataUrl: resolved };
            }
          }
          return sub;
        });
        if (subChanged) {
          nextMeta.subImages = mappedSubs;
          changed = true;
        }
      }

      if (changed) {
        anyChanged = true;
        return { ...block, meta: nextMeta };
      }
      return block;
    });
    return anyChanged ? { blocks: mapped, changed: true } : { blocks, changed: false };
  };

  const hydratedMain = hydrateBlocks(project.blocks);
  if (hydratedMain.changed) projectChanged = true;

  let nextFormats: ProjectFormatsMap | undefined = project.formats;
  if (project.formats) {
    const hydratedDefense = project.formats.defense
      ? hydrateBlocks(project.formats.defense.blocks)
      : null;
    const hydratedPoster = project.formats.poster
      ? hydrateBlocks(project.formats.poster.blocks)
      : null;

    if (hydratedDefense?.changed || hydratedPoster?.changed) {
      projectChanged = true;
      nextFormats = {
        ...(project.formats.defense
          ? {
              defense: hydratedDefense?.changed
                ? { ...project.formats.defense, blocks: hydratedDefense.blocks }
                : project.formats.defense,
            }
          : {}),
        ...(project.formats.poster
          ? {
              poster: hydratedPoster?.changed
                ? { ...project.formats.poster, blocks: hydratedPoster.blocks }
                : project.formats.poster,
            }
          : {}),
      };
    }
  }

  if (!projectChanged) {
    return project;
  }

  return {
    ...project,
    metadata: nextMetadata,
    blocks: hydratedMain.blocks,
    ...(nextFormats ? { formats: nextFormats } : {}),
  };
}

/**
 * Aplica a diferença mínima (prefixo/sufixo comum) entre o conteúdo atual de `Y.Text`
 * e `nextStr`, preservando edições concorrentes em posições distintas do mesmo parágrafo.
 */
export function applyMinimalDiffToYText(ytext: Y.Text, nextStr: string): void {
  const prevStr = ytext.toString();
  if (prevStr === nextStr) return;

  let start = 0;
  const minLen = Math.min(prevStr.length, nextStr.length);
  while (start < minLen && prevStr.charCodeAt(start) === nextStr.charCodeAt(start)) {
    start++;
  }

  let endPrev = prevStr.length;
  let endNext = nextStr.length;
  while (
    endPrev > start &&
    endNext > start &&
    prevStr.charCodeAt(endPrev - 1) === nextStr.charCodeAt(endNext - 1)
  ) {
    endPrev--;
    endNext--;
  }

  const deleteLen = endPrev - start;
  const insertText = nextStr.slice(start, endNext);

  if (deleteLen > 0) {
    ytext.delete(start, deleteLen);
  }
  if (insertText.length > 0) {
    ytext.insert(start, insertText);
  }
}

function syncOrderedIdArray(yarr: Y.Array<string>, targetIds: string[]): void {
  const current = yarr.toArray();
  if (
    current.length === targetIds.length &&
    current.every((val, idx) => val === targetIds[idx])
  ) {
    return;
  }

  const targetSet = new Set(targetIds);
  for (let i = current.length - 1; i >= 0; i--) {
    if (!targetSet.has(current[i])) {
      yarr.delete(i, 1);
    }
  }

  for (let targetIdx = 0; targetIdx < targetIds.length; targetIdx++) {
    const id = targetIds[targetIdx];
    const nowArr = yarr.toArray();
    if (nowArr[targetIdx] === id) continue;
    const existingIdx = nowArr.indexOf(id);
    if (existingIdx !== -1) {
      yarr.delete(existingIdx, 1);
    }
    yarr.insert(Math.min(targetIdx, yarr.length), [id]);
  }
}

export function getTrackedRoots(ydoc: Y.Doc): ConstructorParameters<typeof Y.UndoManager>[0] {
  return [
    ydoc.getMap('meta'),
    ydoc.getMap('config'),
    ydoc.getArray('blockOrder'),
    ydoc.getMap('blocks'),
    ydoc.getArray('referenceOrder'),
    ydoc.getMap('references'),
  ];
}

function setConfigJsonIfChanged(
  configMap: Y.Map<unknown>,
  key: string,
  value: unknown,
): void {
  const serialized = JSON.stringify(value ?? null);
  if (configMap.get(key) !== serialized) {
    configMap.set(key, serialized);
  }
}

/**
 * Sincroniza um `DocumentProject` para dentro de um `Y.Doc` existente dentro de uma transação atômica.
 */
export function syncProjectIntoYDoc(
  ydoc: Y.Doc,
  project: DocumentProject,
  existingAssets: Record<string, string> = {},
  origin: unknown = LOCAL_YJS_ORIGIN,
  prevProject?: DocumentProject | null,
): Record<string, string> {
  const canDiffAgainstPrev = Boolean(prevProject && prevProject.id === project.id);
  if (canDiffAgainstPrev && prevProject === project) {
    return existingAssets;
  }

  const metadataChanged = !canDiffAgainstPrev || prevProject!.metadata !== project.metadata;
  const blocksChanged = !canDiffAgainstPrev || prevProject!.blocks !== project.blocks;
  const formatsChanged = !canDiffAgainstPrev || prevProject!.formats !== project.formats;
  const referencesChanged = !canDiffAgainstPrev || prevProject!.references !== project.references;

  const { strippedProject, assets } =
    metadataChanged || blocksChanged || formatsChanged
      ? extractProjectBinaryAssets(project, existingAssets)
      : { strippedProject: project, assets: existingAssets };

  if (assets !== existingAssets) {
    Object.assign(existingAssets, assets);
  }

  ydoc.transact(() => {
    const configMap = ydoc.getMap<unknown>('config');
    if (configMap.get('id') !== strippedProject.id) configMap.set('id', strippedProject.id);
    if (configMap.get('name') !== strippedProject.name) configMap.set('name', strippedProject.name);
    const tplType = strippedProject.templateType ?? 'tcc';
    if (configMap.get('templateType') !== tplType) configMap.set('templateType', tplType);

    const instSlug = strippedProject.institutionalTemplateSlug ?? null;
    if (configMap.get('institutionalTemplateSlug') !== instSlug) {
      configMap.set('institutionalTemplateSlug', instSlug);
    }
    const instAcronym = strippedProject.institutionAcronym ?? null;
    if (configMap.get('institutionAcronym') !== instAcronym) {
      configMap.set('institutionAcronym', instAcronym);
    }
    const srcProjId = strippedProject.sourceProjectId ?? null;
    if (configMap.get('sourceProjectId') !== srcProjId) {
      configMap.set('sourceProjectId', srcProjId);
    }
    const srcProjName = strippedProject.sourceProjectName ?? null;
    if (configMap.get('sourceProjectName') !== srcProjName) {
      configMap.set('sourceProjectName', srcProjName);
    }

    const activeFmt = strippedProject.activeFormat ?? null;
    if (configMap.get('activeFormat') !== activeFmt) {
      configMap.set('activeFormat', activeFmt);
    }

    if (!canDiffAgainstPrev || prevProject!.templateConfig !== project.templateConfig) {
      setConfigJsonIfChanged(configMap, 'templateConfigJson', strippedProject.templateConfig);
    }
    if (!canDiffAgainstPrev || prevProject!.sidebarConfig !== project.sidebarConfig) {
      setConfigJsonIfChanged(configMap, 'sidebarConfigJson', strippedProject.sidebarConfig);
    }
    if (!canDiffAgainstPrev || prevProject!.journey !== project.journey) {
      setConfigJsonIfChanged(configMap, 'journeyJson', strippedProject.journey);
    }
    if (!canDiffAgainstPrev || prevProject!.writingGoals !== project.writingGoals) {
      setConfigJsonIfChanged(configMap, 'writingGoalsJson', strippedProject.writingGoals);
    }
    if (!canDiffAgainstPrev || prevProject!.generatedFrom !== project.generatedFrom) {
      setConfigJsonIfChanged(configMap, 'generatedFromJson', strippedProject.generatedFrom);
    }
    if (formatsChanged) {
      setConfigJsonIfChanged(configMap, 'formatsJson', strippedProject.formats);
    }

    if (metadataChanged) {
      const metaMap = ydoc.getMap<unknown>('meta');
      for (const [k, v] of Object.entries(strippedProject.metadata)) {
        const serialized = v === undefined ? null : JSON.stringify(v);
        if (metaMap.get(k) !== serialized) {
          metaMap.set(k, serialized);
        }
      }
    }

    if (blocksChanged) {
      const blockOrder = ydoc.getArray<string>('blockOrder');
      const blocksMap = ydoc.getMap<Y.Map<unknown>>('blocks');
      const prevBlocks = canDiffAgainstPrev ? prevProject!.blocks : null;
      const sameLength = Boolean(prevBlocks && prevBlocks.length === project.blocks.length);
      let sameOrder = sameLength;

      if (!sameLength) {
        const nextBlockIdSet = new Set(strippedProject.blocks.map((b) => b.id));
        for (const existingId of Array.from(blocksMap.keys())) {
          if (!nextBlockIdSet.has(existingId)) {
            blocksMap.delete(existingId);
          }
        }
      }

      for (let i = 0; i < strippedProject.blocks.length; i++) {
        const rawBlock = project.blocks[i];
        const b = strippedProject.blocks[i];
        if (sameLength && prevBlocks![i].id !== rawBlock.id) {
          sameOrder = false;
        }
        if (sameLength && prevBlocks![i] === rawBlock && blocksMap.has(b.id)) {
          continue;
        }

        let bMap = blocksMap.get(b.id);
        if (!bMap) {
          bMap = new Y.Map<unknown>();
          bMap.set('id', b.id);
          bMap.set('type', b.type);
          const ytext = new Y.Text();
          if (b.content) ytext.insert(0, b.content);
          bMap.set('content', ytext);
          bMap.set('metaJson', JSON.stringify(b.meta ?? null));
          bMap.set('updatedAt', b.updatedAt ?? Date.now());
          blocksMap.set(b.id, bMap);
        } else {
          if (bMap.get('type') !== b.type) bMap.set('type', b.type);
          let ytext = bMap.get('content') as Y.Text | undefined;
          if (!(ytext instanceof Y.Text)) {
            ytext = new Y.Text();
            bMap.set('content', ytext);
          }
          applyMinimalDiffToYText(ytext, b.content);
          const prevBlockSameSlot = sameLength && prevBlocks![i].id === rawBlock.id ? prevBlocks![i] : null;
          if (!prevBlockSameSlot || prevBlockSameSlot.meta !== rawBlock.meta) {
            const metaJson = JSON.stringify(b.meta ?? null);
            if (bMap.get('metaJson') !== metaJson) {
              bMap.set('metaJson', metaJson);
            }
          }
          if (b.updatedAt && bMap.get('updatedAt') !== b.updatedAt) {
            bMap.set('updatedAt', b.updatedAt);
          }
        }
      }

      if (!sameOrder) {
        const nextBlockIds = strippedProject.blocks.map((b) => b.id);
        const nextBlockIdSet = new Set(nextBlockIds);
        for (const existingId of Array.from(blocksMap.keys())) {
          if (!nextBlockIdSet.has(existingId)) {
            blocksMap.delete(existingId);
          }
        }
        syncOrderedIdArray(blockOrder, nextBlockIds);
      }
    }

    if (referencesChanged) {
      const refOrder = ydoc.getArray<string>('referenceOrder');
      const refsMap = ydoc.getMap<string>('references');
      const nextRefIds = strippedProject.references.map((r) => r.id);
      const nextRefSet = new Set(nextRefIds);
      for (const existingRefId of Array.from(refsMap.keys())) {
        if (!nextRefSet.has(existingRefId)) {
          refsMap.delete(existingRefId);
        }
      }
      for (const ref of strippedProject.references) {
        const refJson = JSON.stringify(ref);
        if (refsMap.get(ref.id) !== refJson) {
          refsMap.set(ref.id, refJson);
        }
      }
      syncOrderedIdArray(refOrder, nextRefIds);
    }
  }, origin);

  return assets;
}

export function projectToYDoc(
  project: DocumentProject,
  existingAssets: Record<string, string> = {},
): { ydoc: Y.Doc; assets: Record<string, string> } {
  const ydoc = new Y.Doc();
  if (
    project.yjsStateBase64 &&
    project.yjsStateBase64.length <= MAX_YJS_STATE_BASE64_CHARS
  ) {
    try {
      const bytes = base64ToUint8(project.yjsStateBase64);
      if (bytes.byteLength > 0) {
        Y.applyUpdate(ydoc, bytes, 'hydrate');
      }
    } catch {
      // Se o estado binário estiver ausente/inválido, reconstrói a partir do snapshot do projeto
    }
  }
  const assets = syncProjectIntoYDoc(ydoc, project, existingAssets, 'init');
  return { ydoc, assets };
}

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function yDocToProject(
  ydoc: Y.Doc,
  assets: Record<string, string> = {},
  envelopeFields?: Partial<DocumentProject>,
): DocumentProject {
  const configMap = ydoc.getMap<unknown>('config');
  const metaMap = ydoc.getMap<unknown>('meta');
  const blockOrder = ydoc.getArray<string>('blockOrder');
  const blocksMap = ydoc.getMap<Y.Map<unknown>>('blocks');
  const refOrder = ydoc.getArray<string>('referenceOrder');
  const refsMap = ydoc.getMap<string>('references');

  const rawMeta: Record<string, unknown> = {};
  metaMap.forEach((val, key) => {
    if (val === null || val === undefined) return;
    rawMeta[key] = typeof val === 'string' ? safeJsonParse(val, val) : val;
  });

  const seenBlockIds = new Set<string>();
  const orderedBlockIds: string[] = [];
  for (const id of blockOrder.toArray()) {
    if (blocksMap.has(id) && !seenBlockIds.has(id)) {
      seenBlockIds.add(id);
      orderedBlockIds.push(id);
    }
  }
  blocksMap.forEach((_val, id) => {
    if (!seenBlockIds.has(id)) {
      seenBlockIds.add(id);
      orderedBlockIds.push(id);
    }
  });

  const blocks: Block[] = orderedBlockIds.map((id) => {
    const bMap = blocksMap.get(id)!;
    const contentField = bMap.get('content');
    const content =
      contentField instanceof Y.Text
        ? contentField.toString()
        : typeof contentField === 'string'
          ? contentField
          : '';
    const meta = safeJsonParse<Block['meta'] | null>(bMap.get('metaJson'), null) ?? undefined;
    const updatedAt =
      typeof bMap.get('updatedAt') === 'number' ? (bMap.get('updatedAt') as number) : Date.now();
    return {
      id,
      type: (bMap.get('type') as Block['type']) || 'paragraph',
      content,
      updatedAt,
      ...(meta ? { meta } : {}),
    };
  });

  const seenRefIds = new Set<string>();
  const references: AcademicReference[] = [];
  for (const refId of refOrder.toArray()) {
    if (seenRefIds.has(refId)) continue;
    const raw = refsMap.get(refId);
    const parsed = safeJsonParse<AcademicReference | null>(raw, null);
    if (parsed) {
      seenRefIds.add(refId);
      references.push(parsed);
    }
  }
  refsMap.forEach((raw, refId) => {
    if (seenRefIds.has(refId)) return;
    const parsed = safeJsonParse<AcademicReference | null>(raw, null);
    if (parsed) {
      seenRefIds.add(refId);
      references.push(parsed);
    }
  });

  const templateConfig =
    safeJsonParse<TemplateConfig | null>(configMap.get('templateConfigJson'), null) ??
    envelopeFields?.templateConfig;
  const sidebarConfig =
    safeJsonParse<SidebarConfig | null>(configMap.get('sidebarConfigJson'), null) ??
    envelopeFields?.sidebarConfig;
  const journey =
    safeJsonParse<ProjectJourneyData | null>(configMap.get('journeyJson'), null) ??
    envelopeFields?.journey;
  const writingGoals =
    safeJsonParse<WritingGoals | null>(configMap.get('writingGoalsJson'), null) ??
    envelopeFields?.writingGoals;
  const generatedFrom =
    safeJsonParse<SourceProjectOrigin | null>(configMap.get('generatedFromJson'), null) ??
    envelopeFields?.generatedFrom;
  const formats =
    safeJsonParse<ProjectFormatsMap | null>(configMap.get('formatsJson'), null) ??
    envelopeFields?.formats;
  const activeFormat =
    typeof configMap.get('activeFormat') === 'string'
      ? (configMap.get('activeFormat') as ProjectFormat)
      : envelopeFields?.activeFormat;

  const institutionalTemplateSlug =
    typeof configMap.get('institutionalTemplateSlug') === 'string'
      ? (configMap.get('institutionalTemplateSlug') as string)
      : envelopeFields?.institutionalTemplateSlug;
  const institutionAcronym =
    typeof configMap.get('institutionAcronym') === 'string'
      ? (configMap.get('institutionAcronym') as string)
      : envelopeFields?.institutionAcronym;
  const sourceProjectId =
    typeof configMap.get('sourceProjectId') === 'string'
      ? (configMap.get('sourceProjectId') as string)
      : envelopeFields?.sourceProjectId;
  const sourceProjectName =
    typeof configMap.get('sourceProjectName') === 'string'
      ? (configMap.get('sourceProjectName') as string)
      : envelopeFields?.sourceProjectName;

  const yjsStateBase64 = uint8ToBase64(Y.encodeStateAsUpdate(ydoc));

  const candidateRaw: Record<string, unknown> = {
    ...envelopeFields,
    id: (configMap.get('id') as string) || envelopeFields?.id || crypto.randomUUID(),
    name: (configMap.get('name') as string) || envelopeFields?.name || 'Sem Título',
    templateType: (configMap.get('templateType') as string) || envelopeFields?.templateType || 'tcc',
    ...(institutionalTemplateSlug ? { institutionalTemplateSlug } : {}),
    ...(institutionAcronym ? { institutionAcronym } : {}),
    ...(templateConfig ? { templateConfig } : {}),
    ...(sidebarConfig ? { sidebarConfig } : {}),
    ...(journey ? { journey } : {}),
    ...(writingGoals ? { writingGoals } : {}),
    ...(sourceProjectId ? { sourceProjectId } : {}),
    ...(sourceProjectName ? { sourceProjectName } : {}),
    ...(generatedFrom ? { generatedFrom } : {}),
    ...(activeFormat ? { activeFormat } : {}),
    ...(formats ? { formats } : {}),
    metadata: rawMeta,
    blocks,
    references,
    yjsStateBase64,
    updatedAt: envelopeFields?.updatedAt || new Date().toISOString(),
  };

  const normalized = normalizeProject(candidateRaw);
  return rehydrateProjectBinaryAssets(normalized, assets);
}

export function mergeCollaborativeProjects(
  localProject: DocumentProject,
  remoteProject: DocumentProject,
  remoteAssets: Record<string, string> = {},
): { mergedProject: DocumentProject; yjsStateBase64: string; assets: Record<string, string> } {
  const localBuilt = projectToYDoc(localProject);
  const remoteBuilt = projectToYDoc(remoteProject, remoteAssets);
  const mergedDoc = new Y.Doc();

  try {
    const mergedAssets: Record<string, string> = {
      ...remoteBuilt.assets,
      ...localBuilt.assets,
    };

    const localUpdate = Y.encodeStateAsUpdate(localBuilt.ydoc);
    const remoteUpdate = Y.encodeStateAsUpdate(remoteBuilt.ydoc);

    Y.applyUpdate(mergedDoc, remoteUpdate, REMOTE_YJS_ORIGIN);
    Y.applyUpdate(mergedDoc, localUpdate, REMOTE_YJS_ORIGIN);

    const localUpdatedMs = localProject.updatedAt ? new Date(localProject.updatedAt).getTime() : 0;
    const remoteUpdatedMs = remoteProject.updatedAt
      ? new Date(remoteProject.updatedAt).getTime()
      : 0;
    const remoteIsNewer = remoteUpdatedMs > localUpdatedMs;

    const envelope: Partial<DocumentProject> = {
      ...remoteProject,
      ...localProject,
      id: localProject.id || remoteProject.id,
      driveFileId: localProject.driveFileId || remoteProject.driveFileId,
      driveHeadRevisionId: remoteProject.driveHeadRevisionId || localProject.driveHeadRevisionId,
      ownerEmail: localProject.ownerEmail || remoteProject.ownerEmail,
      isSharedWithMe: localProject.isSharedWithMe ?? remoteProject.isSharedWithMe,
      sharedBy: localProject.sharedBy ?? remoteProject.sharedBy,
      canEdit: remoteProject.canEdit ?? localProject.canEdit ?? true,
      updatedAt: remoteIsNewer ? remoteProject.updatedAt : localProject.updatedAt,
    };

    const rawMerged = yDocToProject(mergedDoc, mergedAssets, envelope);

    // Reconciliação determinística (independente do clientID aleatório do Y.Doc)
    // para campos monolíticos JSON (`meta`, `formats`, `writingGoals`, `journey`).
    const localBlockMap = new Map(localProject.blocks.map((b) => [b.id, b]));
    const remoteBlockMap = new Map(remoteProject.blocks.map((b) => [b.id, b]));
    const reconciledBlocks = rawMerged.blocks.map((block) => {
      const localBlock = localBlockMap.get(block.id);
      const remoteBlock = remoteBlockMap.get(block.id);
      if (localBlock && remoteBlock) {
        const localMeta = localBlock.meta;
        const remoteMeta = remoteBlock.meta;
        if (localMeta || remoteMeta) {
          const mergedMeta = remoteIsNewer
            ? { ...(localMeta ?? {}), ...(remoteMeta ?? {}) }
            : { ...(remoteMeta ?? {}), ...(localMeta ?? {}) };
          return { ...block, meta: mergedMeta };
        }
      }
      return block;
    });

    const reconciledFormats = mergeProjectFormats(localProject.formats, remoteProject.formats);
    const reconciledGoals = mergeWritingGoals(
      localProject.writingGoals,
      remoteProject.writingGoals,
    );
    const reconciledJourney = mergeProjectJourney(localProject.journey, remoteProject.journey);

    const reconciledProject: DocumentProject = {
      ...rawMerged,
      blocks: reconciledBlocks,
      ...(reconciledFormats ? { formats: reconciledFormats } : {}),
      ...(reconciledGoals ? { writingGoals: reconciledGoals } : {}),
      ...(reconciledJourney ? { journey: reconciledJourney } : {}),
    };

    const finalAssets = syncProjectIntoYDoc(
      mergedDoc,
      reconciledProject,
      mergedAssets,
      REMOTE_YJS_ORIGIN,
    );
    const finalYjsStateBase64 = uint8ToBase64(Y.encodeStateAsUpdate(mergedDoc));
    const mergedProject: DocumentProject = {
      ...reconciledProject,
      yjsStateBase64: finalYjsStateBase64,
    };

    return {
      mergedProject,
      yjsStateBase64: finalYjsStateBase64,
      assets: finalAssets,
    };
  } finally {
    localBuilt.ydoc.destroy();
    remoteBuilt.ydoc.destroy();
    mergedDoc.destroy();
  }
}

export interface SerializeRedijaOptions {
  /**
   * Quando `'externalized'`, omite `assets` inline do envelope e grava `externalAssets`
   * (usado pelo sync do Drive em projetos solo). Padrão: `'inline'` (exportação manual,
   * projetos compartilhados e links públicos).
   */
  assetMode?: 'inline' | 'externalized';
  externalAssets?: Record<string, DriveAssetRef>;
}

/**
 * Serializa um projeto no formato `.redija` v2 (com `yjsState`, `assets` e `snapshot` legível).
 * Quando a feature flag v2 está desligada, gera o formato legado v1.
 */
export function serializeRedijaPayload(
  project: DocumentProject,
  options?: SerializeRedijaOptions,
): string {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { deletedAt: _del, driveTrashSync: _trash, ...cleanProject } = project;

  if (!isCollabV2Enabled()) {
    const v1: RedijaBackupFile = {
      version: 1,
      exportedAt: new Date().toISOString(),
      project: cleanProject,
    };
    return JSON.stringify(v1, null, 2);
  }

  const { strippedProject, assets } = extractProjectBinaryAssets(cleanProject);
  const { ydoc } = projectToYDoc(strippedProject, assets);
  try {
    const yjsState = uint8ToBase64(Y.encodeStateAsUpdate(ydoc));
    const snapshot: DocumentProject = {
      ...strippedProject,
      yjsStateBase64: yjsState,
    };

    const isExternalized =
      options?.assetMode === 'externalized' &&
      options.externalAssets &&
      Object.keys(options.externalAssets).length > 0;

    const payload: RedijaBackupFile & { externalAssets?: Record<string, DriveAssetRef> } = {
      version: 2,
      exportedAt: new Date().toISOString(),
      yjsState,
      assets: isExternalized ? {} : assets,
      ...(isExternalized ? { externalAssets: options.externalAssets } : {}),
      snapshot,
      project: snapshot,
    };

    return JSON.stringify(payload);
  } finally {
    ydoc.destroy();
  }
}

export interface ParsedRedijaPayload {
  project: DocumentProject;
  assets: Record<string, string>;
  externalAssets?: Record<string, DriveAssetRef>;
}

/**
 * Lê e converte um arquivo `.redija` (v1 ou v2) em `DocumentProject` colaborativo pronto para uso.
 * Em caso de falha estrutural, lança `CollabConversionError` mantendo o JSON original intacto para backup.
 */
export function parseRedijaPayload(
  jsonString: string,
  options: { assignNewId?: boolean } = {},
): ParsedRedijaPayload {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonString);
  } catch {
    throw new CollabConversionError(
      'Arquivo inválido: o conteúdo não é um JSON válido.',
      jsonString,
    );
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new CollabConversionError('Estrutura de arquivo .redija inválida.', jsonString);
  }

  const obj = parsed as Record<string, unknown>;
  const rawAssets =
    obj.assets && typeof obj.assets === 'object'
      ? (obj.assets as Record<string, string>)
      : {};
  const externalAssets =
    obj.externalAssets && typeof obj.externalAssets === 'object'
      ? (obj.externalAssets as Record<string, DriveAssetRef>)
      : undefined;

  if (
    obj.version === 2 &&
    typeof obj.yjsState === 'string' &&
    obj.yjsState.trim().length > 0 &&
    obj.yjsState.length <= MAX_YJS_STATE_BASE64_CHARS
  ) {
    const ydoc = new Y.Doc();
    try {
      const bytes = base64ToUint8(obj.yjsState);
      Y.applyUpdate(ydoc, bytes, 'import-v2');
      const snapEnvelope =
        (obj.snapshot && typeof obj.snapshot === 'object'
          ? (obj.snapshot as Partial<DocumentProject>)
          : obj.project && typeof obj.project === 'object'
            ? (obj.project as Partial<DocumentProject>)
            : {}) ?? {};

      let restored = yDocToProject(ydoc, rawAssets, snapEnvelope);
      if (options.assignNewId) {
        const freshId = crypto.randomUUID();
        restored = {
          ...restored,
          id: freshId,
          driveFileId: undefined,
          driveSyncedAt: undefined,
          driveHeadRevisionId: undefined,
          updatedAt: new Date().toISOString(),
        };
        const rebuilt = projectToYDoc({ ...restored, yjsStateBase64: undefined }, rawAssets);
        try {
          restored.yjsStateBase64 = uint8ToBase64(Y.encodeStateAsUpdate(rebuilt.ydoc));
        } finally {
          rebuilt.ydoc.destroy();
        }
      }
      return {
        project: restored,
        assets: rawAssets,
        ...(externalAssets ? { externalAssets } : {}),
      };
    } catch {
      throw new CollabConversionError(
        'Não foi possível converter o estado colaborativo deste arquivo .redija. Seus dados originais foram preservados.',
        jsonString,
      );
    } finally {
      ydoc.destroy();
    }
  }

  const candidate =
    'project' in obj && obj.project && typeof obj.project === 'object'
      ? (obj.project as Record<string, unknown>)
      : 'snapshot' in obj && obj.snapshot && typeof obj.snapshot === 'object'
        ? (obj.snapshot as Record<string, unknown>)
        : obj;

  if (
    typeof candidate.name !== 'string' ||
    !candidate.metadata ||
    typeof candidate.metadata !== 'object' ||
    !Array.isArray(candidate.blocks) ||
    !Array.isArray(candidate.references)
  ) {
    throw new CollabConversionError(
      'O arquivo selecionado não contém os dados obrigatórios de um projeto do RedijaApp.',
      jsonString,
    );
  }

  let normalized = normalizeProject(candidate);
  if (Object.keys(rawAssets).length > 0) {
    normalized = rehydrateProjectBinaryAssets(normalized, rawAssets);
  }
  if (options.assignNewId) {
    normalized = {
      ...normalized,
      id: crypto.randomUUID(),
      driveFileId: undefined,
      driveSyncedAt: undefined,
      driveHeadRevisionId: undefined,
      updatedAt: new Date().toISOString(),
    };
  }

  if (!isCollabV2Enabled()) {
    return {
      project: normalized,
      assets: rawAssets,
      ...(externalAssets ? { externalAssets } : {}),
    };
  }

  const { ydoc, assets } = projectToYDoc(normalized, rawAssets);
  try {
    const converted = yDocToProject(ydoc, assets, normalized);
    return {
      project: converted,
      assets,
      ...(externalAssets ? { externalAssets } : {}),
    };
  } finally {
    ydoc.destroy();
  }
}
