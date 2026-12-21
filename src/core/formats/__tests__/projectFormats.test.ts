import { describe, expect, it } from 'vitest';
import { createProjectFromTemplate } from '@/core/storage/projectTemplates';
import { normalizeProject } from '@/core/storage/schemaNormalizer';
import { autoMergeProjects } from '@/core/storage/projectMerger';
import {
  buildBlankDefenseVariant,
  buildBlankPosterVariant,
  buildDefenseVariantFromWork,
  buildPosterVariantFromWork,
  getActiveFormat,
  getEffectiveProject,
  getExportProjectForFormat,
  hasFormatVariant,
  supportsUnifiedFormats,
  updateProjectBlocksForActiveFormat,
  updateProjectTemplateConfigForActiveFormat,
} from '@/core/formats/projectFormats';

describe('projectFormats — formatos unificados (Trabalho | Defesa | Pôster)', () => {
  it('suporta formatos unificados em projetos de texto e não em apresentações/pôsteres avulsos', () => {
    const tcc = createProjectFromTemplate('tcc', 'Meu TCC');
    const standaloneSlides = createProjectFromTemplate('presentation', 'Slides Avulsos');
    const standalonePoster = createProjectFromTemplate('poster', 'Pôster Avulso');

    expect(supportsUnifiedFormats(tcc)).toBe(true);
    expect(supportsUnifiedFormats(standaloneSlides)).toBe(false);
    expect(supportsUnifiedFormats(standalonePoster)).toBe(false);
    expect(getActiveFormat(tcc)).toBe('work');
    expect(getActiveFormat(standaloneSlides)).toBe('work');
  });

  it('gera Defesa e Pôster vinculados ao mesmo projeto preservando o Trabalho principal intacto', () => {
    const tcc = createProjectFromTemplate('tcc', 'Pesquisa Sociometria');
    const originalBlocksCount = tcc.blocks.length;

    const defenseVariant = buildDefenseVariantFromWork(tcc);
    const posterVariant = buildPosterVariantFromWork(tcc);

    const unified = {
      ...tcc,
      activeFormat: 'defense' as const,
      formats: {
        defense: defenseVariant,
        poster: posterVariant,
      },
    };

    expect(hasFormatVariant(unified, 'work')).toBe(true);
    expect(hasFormatVariant(unified, 'defense')).toBe(true);
    expect(hasFormatVariant(unified, 'poster')).toBe(true);

    // O trabalho principal permanece intacto no topo
    expect(unified.blocks.length).toBe(originalBlocksCount);
    expect(unified.templateType).toBe('tcc');

    // Projeção efetiva no modo Defesa
    const defenseEffective = getEffectiveProject(unified);
    expect(defenseEffective.id).toBe(tcc.id);
    expect(defenseEffective.templateType).toBe('presentation');
    expect(defenseEffective.blocks).toEqual(defenseVariant.blocks);
    expect(defenseEffective.metadata).toEqual(tcc.metadata);
    expect(defenseEffective.references).toEqual(tcc.references);

    // Projeção efetiva no modo Pôster
    const posterEffective = getEffectiveProject(unified, 'poster');
    expect(posterEffective.id).toBe(tcc.id);
    expect(posterEffective.templateType).toBe('poster');
    expect(posterEffective.blocks).toEqual(posterVariant.blocks);
    expect(posterEffective.metadata).toEqual(tcc.metadata);

    // Nome de exportação sufixado por formato
    expect(getExportProjectForFormat(unified, 'work').name).toBe('Pesquisa Sociometria');
    expect(getExportProjectForFormat(unified, 'defense').name).toBe('Pesquisa Sociometria - Defesa');
    expect(getExportProjectForFormat(unified, 'poster').name).toBe('Pesquisa Sociometria - Poster');
  });

  it('atualiza blocos e templateConfig apenas na variante ativa sem afetar os outros formatos', () => {
    const tcc = createProjectFromTemplate('tcc', 'Projeto Teste');
    const originalWorkBlocks = tcc.blocks;
    const withDefense = {
      ...tcc,
      activeFormat: 'defense' as const,
      formats: {
        defense: buildBlankDefenseVariant(),
        poster: buildBlankPosterVariant(),
      },
    };

    const editedBlocks = [
      ...withDefense.formats.defense.blocks,
      { id: 'b-new', type: 'bullet' as const, content: 'Novo tópico na defesa' },
    ];
    const afterBlocks = updateProjectBlocksForActiveFormat(withDefense, editedBlocks);
    expect(afterBlocks.blocks).toEqual(originalWorkBlocks);
    expect(afterBlocks.formats?.defense?.blocks).toEqual(editedBlocks);

    const afterConfig = updateProjectTemplateConfigForActiveFormat(afterBlocks, {
      ...afterBlocks.formats!.defense!.templateConfig!,
      presentationTheme: 'dark',
    });
    expect(afterConfig.formats?.defense?.templateConfig?.presentationTheme).toBe('dark');
    expect(afterConfig.templateConfig?.presentationTheme).not.toBe('dark');
  });

  it('preserva activeFormat e formats no schemaNormalizer e mescla variantes no autoMergeProjects', () => {
    const tcc = createProjectFromTemplate('tcc', 'Projeto Sync');
    const local = {
      ...tcc,
      activeFormat: 'defense' as const,
      formats: {
        defense: buildBlankDefenseVariant(),
      },
    };
    const remote = {
      ...tcc,
      formats: {
        poster: buildBlankPosterVariant(),
      },
    };

    const normalized = normalizeProject(local);
    expect(normalized.activeFormat).toBe('defense');
    expect(normalized.formats?.defense?.blocks.length).toBeGreaterThan(0);

    const { mergedProject, hasMergedRemoteChanges } = autoMergeProjects(local, remote);
    expect(hasMergedRemoteChanges).toBe(true);
    expect(mergedProject.formats?.defense?.blocks.length).toBeGreaterThan(0);
    expect(mergedProject.formats?.poster?.blocks.length).toBeGreaterThan(0);
  });
});
