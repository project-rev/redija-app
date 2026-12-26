import { afterEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import type { DocumentProject } from '@/types/document';
import {
  CollabConversionError,
  getBlockXmlFragment,
  getTrackedRoots,
  LOCAL_YJS_ORIGIN,
  mergeCollaborativeProjects,
  parseRedijaPayload,
  projectToYDoc,
  REMOTE_YJS_ORIGIN,
  serializeRedijaPayload,
  setCollabV2EnabledForTests,
  syncProjectIntoYDoc,
  yDocToProject,
} from '@/core/collaboration/yjsDocument';
import {
  buildSharedOpenUrl,
  DriveRequestError,
  getDriveFileAccessInfo,
  inviteCollaborator,
  saveProjectPdfToDrive,
  saveProjectToDrive,
} from '@/core/storage/googleDriveService';
import { resolveRouteFromLocation } from '@/hooks/useAppRoute';
import { isRealtimeWsEnabled, resolveCollabWsBaseUrl } from '@/core/collaboration/yjsCollabProvider';
import { InMemoryCollabHub, type CollabSocketLike } from '../../../../server-collab/src/collabRoomServer';

function makeBaseProject(overrides: Partial<DocumentProject> = {}): DocumentProject {
  return {
    id: 'proj-collab-1',
    name: 'TCC Colaborativo',
    templateType: 'tcc',
    institutionalTemplateSlug: 'ifsp-tcc',
    institutionAcronym: 'IFSP',
    writingGoals: {
      deadlineDate: '2026-12-01',
      deadlineLabel: 'entrega',
      targetUnit: 'words',
      targetValue: 10000,
      milestones: [],
      dailyHistory: [],
    },
    metadata: {
      title: 'Estudo sobre Colaboração Científica',
      subtitle: '',
      author: 'Ana Silva',
      advisor: 'Prof. Carlos',
      nature: 'TCC',
      institution: 'IFSP',
      course: 'Engenharia',
      location: 'São Paulo - SP',
      year: '2026',
      abstract: 'Resumo inicial.',
      keywords: ['CRDT', 'Yjs'],
    },
    blocks: [
      { id: 'b1', type: 'h1', content: 'Introdução', updatedAt: 1000 },
      { id: 'b2', type: 'paragraph', content: 'Primeiro parágrafo do estudo.', updatedAt: 1000 },
      { id: 'b3', type: 'paragraph', content: 'Segundo parágrafo do estudo.', updatedAt: 1000 },
    ],
    references: [
      {
        id: 'r1',
        type: 'book',
        authors: 'SILVA, Ana',
        title: 'Sistemas Distribuídos',
        city: 'São Paulo',
        publisher: 'Editora X',
        year: '2025',
      },
    ],
    updatedAt: '2026-10-10T10:00:00.000Z',
    ...overrides,
  };
}

class FakeSocket implements CollabSocketLike {
  public readyState = 1;
  public sent: Array<Record<string, unknown>> = [];
  public closedWith: { code?: number; reason?: string } | null = null;

  send(data: string): void {
    this.sent.push(JSON.parse(data) as Record<string, unknown>);
  }

  close(code?: number, reason?: string): void {
    this.readyState = 3;
    this.closedWith = { code, reason };
  }
}

describe('RDJ-03 — Modelo Colaborativo Yjs (.redija v2)', () => {
  afterEach(() => {
    setCollabV2EnabledForTests(true);
    vi.restoreAllMocks();
  });

  it('serializa em .redija v2 preservando campos de develop (writingGoals, institutionalTemplateSlug) e separando imagens em assets', () => {
    const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const project = makeBaseProject({
      metadata: {
        ...makeBaseProject().metadata,
        institutionLogoDataUrl: tinyPng,
      },
      blocks: [
        ...makeBaseProject().blocks,
        {
          id: 'img-1',
          type: 'image',
          content: '',
          meta: { caption: 'Figura 1', imageDataUrl: tinyPng },
        },
      ],
    });

    const json = serializeRedijaPayload(project);
    const parsedRaw = JSON.parse(json) as {
      version: number;
      yjsState: string;
      assets: Record<string, string>;
    };

    expect(parsedRaw.version).toBe(2);
    expect(parsedRaw.yjsState.length).toBeGreaterThan(10);
    expect(Object.keys(parsedRaw.assets).length).toBe(1);
    expect(Object.values(parsedRaw.assets)[0]).toBe(tinyPng);
    // O Base64 da imagem deve aparecer uma única vez em todo o JSON (somente em `assets`)
    expect(json.split(tinyPng).length - 1).toBe(1);
    // Payload compactado (sem indentação multi-linha)
    expect(json.includes('\n  ')).toBe(false);

    const { project: restored } = parseRedijaPayload(json, { assignNewId: false });
    expect(restored.id).toBe(project.id);
    expect(restored.institutionalTemplateSlug).toBe('ifsp-tcc');
    expect(restored.institutionAcronym).toBe('IFSP');
    expect(restored.writingGoals?.targetValue).toBe(10000);
    expect(restored.metadata.institutionLogoDataUrl).toBe(tinyPng);
    expect(restored.blocks.find((b) => b.id === 'img-1')?.meta?.imageDataUrl).toBe(tinyPng);

    // Fallback (v2 sem yjsState válido / acima do teto): ainda rehidrata `assets` a partir do snapshot
    const fallbackPayload = JSON.parse(json) as Record<string, unknown>;
    delete fallbackPayload.yjsState;
    const { project: fallbackRestored } = parseRedijaPayload(JSON.stringify(fallbackPayload), {
      assignNewId: false,
    });
    expect(fallbackRestored.metadata.institutionLogoDataUrl).toBe(tinyPng);
    expect(fallbackRestored.blocks.find((b) => b.id === 'img-1')?.meta?.imageDataUrl).toBe(tinyPng);
  });

  it('converte arquivo legado .redija v1 transparentemente para v2 e lança CollabConversionError com backup bruto em JSON inválido', () => {
    setCollabV2EnabledForTests(false);
    const v1Json = serializeRedijaPayload(makeBaseProject());
    expect(JSON.parse(v1Json).version).toBe(1);

    setCollabV2EnabledForTests(true);
    const { project: converted } = parseRedijaPayload(v1Json, { assignNewId: false });
    expect(converted.yjsStateBase64).toBeTruthy();
    expect(converted.blocks).toHaveLength(3);

    expect(() => parseRedijaPayload('{ invalid json')).toThrow(CollabConversionError);
  });

  it('mescla edições simultâneas em parágrafos diferentes e no mesmo parágrafo via Yjs CRDT sem duplicar blocos', () => {
    const base = makeBaseProject();
    const { ydoc: baseDoc } = projectToYDoc(base);
    const baseSnapshot = yDocToProject(baseDoc, {}, base);

    // Usuário A edita o final do parágrafo b2 e adiciona b4
    const userA: DocumentProject = {
      ...baseSnapshot,
      blocks: [
        baseSnapshot.blocks[0],
        { ...baseSnapshot.blocks[1], content: 'Primeiro parágrafo do estudo (revisado por A).' },
        baseSnapshot.blocks[2],
        { id: 'b4', type: 'paragraph', content: 'Novo parágrafo de A.', updatedAt: 2000 },
      ],
    };

    // Usuário B edita o início do parágrafo b2 e edita b3
    const userB: DocumentProject = {
      ...baseSnapshot,
      blocks: [
        baseSnapshot.blocks[0],
        { ...baseSnapshot.blocks[1], content: '[B] Primeiro parágrafo do estudo.' },
        { ...baseSnapshot.blocks[2], content: 'Segundo parágrafo atualizado por B.' },
      ],
    };

    const { mergedProject } = mergeCollaborativeProjects(userA, userB);
    expect(mergedProject.blocks.map((b) => b.id)).toEqual(['b1', 'b2', 'b3', 'b4']);

    const mergedB2 = mergedProject.blocks.find((b) => b.id === 'b2')!.content;
    expect(mergedB2).toContain('[B]');
    expect(mergedB2).toContain('(revisado por A)');
    expect(mergedProject.blocks.find((b) => b.id === 'b3')!.content).toBe(
      'Segundo parágrafo atualizado por B.',
    );
  });

  it('converge edições simultâneas no mesmo parágrafo via Y.XmlFragment (TipTap Collaboration CRDT)', () => {
    const docA = new Y.Doc();
    const docB = new Y.Doc();

    const fragA = getBlockXmlFragment(docA, 'b2');
    const pA = new Y.XmlElement('paragraph');
    const textA = new Y.XmlText('Texto inicial do parágrafo.');
    pA.insert(0, [textA]);
    fragA.insert(0, [pA]);

    // Sincroniza estado inicial para B
    Y.applyUpdate(docB, Y.encodeStateAsUpdate(docA));

    // A insere no final, B insere no início, ambos offline/simultaneamente
    const fragB = getBlockXmlFragment(docB, 'b2');
    const textB = (fragB.get(0) as Y.XmlElement).get(0) as Y.XmlText;

    textA.insert(textA.length, ' Fim por A.');
    textB.insert(0, 'Início por B. ');

    // Troca de deltas bidirecional
    const updateA = Y.encodeStateAsUpdate(docA);
    const updateB = Y.encodeStateAsUpdate(docB);
    Y.applyUpdate(docA, updateB, REMOTE_YJS_ORIGIN);
    Y.applyUpdate(docB, updateA, REMOTE_YJS_ORIGIN);

    const finalA = ((getBlockXmlFragment(docA, 'b2').get(0) as Y.XmlElement).get(0) as Y.XmlText).toString();
    const finalB = ((getBlockXmlFragment(docB, 'b2').get(0) as Y.XmlElement).get(0) as Y.XmlText).toString();

    expect(finalA).toBe(finalB);
    expect(finalA).toContain('Início por B.');
    expect(finalA).toContain('Texto inicial do parágrafo.');
    expect(finalA).toContain('Fim por A.');
  });

  it('Y.UndoManager desfaz apenas edições locais (LOCAL_YJS_ORIGIN) preservando edições remotas', () => {
    const base = makeBaseProject();
    const { ydoc } = projectToYDoc(base);
    const initialState = Y.encodeStateAsUpdate(ydoc);
    const undoManager = new Y.UndoManager(getTrackedRoots(ydoc), {
      trackedOrigins: new Set([LOCAL_YJS_ORIGIN]),
      captureTimeout: 0,
    });

    // Edição local no bloco b2
    syncProjectIntoYDoc(
      ydoc,
      {
        ...base,
        blocks: base.blocks.map((b) => (b.id === 'b2' ? { ...b, content: 'Editado localmente' } : b)),
      },
      {},
      LOCAL_YJS_ORIGIN,
    );

    // Edição remota concorrente no bloco b3 a partir do estado inicial compartilhado
    const remoteDoc = new Y.Doc();
    Y.applyUpdate(remoteDoc, initialState);
    syncProjectIntoYDoc(
      remoteDoc,
      {
        ...base,
        blocks: base.blocks.map((b) =>
          b.id === 'b3' ? { ...b, content: 'Editado remotamente por colega' } : b,
        ),
      },
      {},
      'peer-b',
    );
    Y.applyUpdate(ydoc, Y.encodeStateAsUpdate(remoteDoc), REMOTE_YJS_ORIGIN);

    // Ctrl+Z do usuário local desfaz SOMENTE b2, mantendo b3 intacto!
    undoManager.undo();
    const afterUndo = yDocToProject(ydoc, {}, base);
    expect(afterUndo.blocks.find((b) => b.id === 'b2')?.content).toBe('Primeiro parágrafo do estudo.');
    expect(afterUndo.blocks.find((b) => b.id === 'b3')?.content).toBe('Editado remotamente por colega');
  });

  it('syncProjectIntoYDoc com prevProject pula subárvores inalteradas e sincroniza apenas o bloco editado', () => {
    const base = makeBaseProject();
    const { ydoc, assets } = projectToYDoc(base);

    const edited: DocumentProject = {
      ...base,
      blocks: [
        base.blocks[0],
        { ...base.blocks[1], content: 'Parágrafo editado rapidamente.' },
        base.blocks[2],
      ],
    };

    const stringifySpy = vi.spyOn(JSON, 'stringify');
    try {
      syncProjectIntoYDoc(ydoc, edited, assets, LOCAL_YJS_ORIGIN, base);
      expect(stringifySpy).not.toHaveBeenCalled();
    } finally {
      stringifySpy.mockRestore();
    }

    const restored = yDocToProject(ydoc, assets, edited);
    expect(restored.blocks.find((b) => b.id === 'b2')?.content).toBe('Parágrafo editado rapidamente.');
    expect(restored.blocks.find((b) => b.id === 'b3')?.content).toBe('Segundo parágrafo do estudo.');
  });
});

describe('RDJ-03 — Google Drive Sharing, Somente Leitura e Rota /abrir', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('resolve corretamente a rota /abrir?file=<id> preservando rotas existentes', () => {
    expect(resolveRouteFromLocation('/abrir', '?file=abc_123', '')).toEqual({
      route: 'open-shared',
      sharedFileId: 'abc_123',
    });
    expect(buildSharedOpenUrl('abc 123')).toContain('/abrir?file=abc%20123');
  });

  it('bloqueia gravação de projeto somente leitura (canEdit === false) e não cria pasta/PDF em arquivo compartilhado', async () => {
    const readOnlyProject = makeBaseProject({
      driveFileId: 'file-ro-1',
      canEdit: false,
      isSharedWithMe: true,
    });

    await expect(saveProjectToDrive(readOnlyProject, 'real_token')).rejects.toThrow(DriveRequestError);
    const pdfRes = await saveProjectPdfToDrive(readOnlyProject, new Uint8Array([1, 2, 3]), 'real_token');
    expect(pdfRes).toBeNull();
  });

  it('retorna DriveRequestError 404/403 em getDriveFileAccessInfo para acionar o Google Picker', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { message: 'File not found' } }), { status: 404 }),
    );
    await expect(getDriveFileAccessInfo('shared-file-1', 'real_token')).rejects.toMatchObject({
      status: 404,
    });
  });

  it('gera link direto /abrir no convite de colaborador (mock_dev_token)', async () => {
    const res = await inviteCollaborator('file-xyz', 'colega@gmail.com', 'mock_dev_token', 'reader');
    expect(res.openUrl).toContain('/abrir?file=file-xyz');
  });

  it('mantém WebSocket remoto desabilitado quando VITE_COLLAB_WS_URL não está configurado', () => {
    expect(resolveCollabWsBaseUrl(undefined)).toBeNull();
    expect(isRealtimeWsEnabled()).toBe(false);
    expect(resolveCollabWsBaseUrl('wss://collab.redija.com.br/')).toBe('wss://collab.redija.com.br');
  });
});

describe('RDJ-03 — Servidor Efêmero server-collab (InMemoryCollabHub)', () => {
  it('autentica via Google Drive, bloqueia leitor de gravar, limita payload e destrói sala ao esvaziar', async () => {
    const permissions = new Map<string, { allowed: boolean; canEdit: boolean; role: 'owner' | 'writer' | 'reader' | 'none' }>([
      ['tok-editor', { allowed: true, canEdit: true, role: 'writer' }],
      ['tok-reader', { allowed: true, canEdit: false, role: 'reader' }],
      ['tok-denied', { allowed: false, canEdit: false, role: 'none' }],
    ]);

    const hub = new InMemoryCollabHub(
      async (_fileId, token) => permissions.get(token) ?? { allowed: false, canEdit: false, role: 'none' },
      { maxMessageBytes: 1024 },
    );

    // 1. Usuário sem permissão é encerrado com 4403
    const deniedSock = new FakeSocket();
    const deniedPeer = await hub.authenticatePeer('room-1', 'u-denied', 'tok-denied', deniedSock);
    expect(deniedPeer).toBeNull();
    expect(deniedSock.closedWith?.code).toBe(4403);
    expect(hub.getActiveRoomCount()).toBe(0);

    // 2. Editor e Leitor entram na sala
    const editorSock = new FakeSocket();
    const readerSock = new FakeSocket();
    const editorPeer = await hub.authenticatePeer('room-1', 'u-ed', 'tok-editor', editorSock);
    const readerPeer = await hub.authenticatePeer('room-1', 'u-rd', 'tok-reader', readerSock);
    expect(editorPeer).not.toBeNull();
    expect(readerPeer).not.toBeNull();
    expect(hub.getRoomPeerCount('room-1')).toBe(2);

    // 3. Leitor tentando enviar yjs-update recebe READ_ONLY e não propaga ao editor
    const doc = new Y.Doc();
    doc.getText('t').insert(0, 'tentativa');
    const b64 = Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64');
    hub.handleMessage(
      'room-1',
      readerPeer!,
      JSON.stringify({ type: 'yjs-update', senderId: 'u-rd', updateBase64: b64 }),
    );
    expect(readerSock.sent[readerSock.sent.length - 1]).toMatchObject({ type: 'error', code: 'READ_ONLY' });

    // 4. Mensagem acima de maxMessageBytes é rejeitada com PAYLOAD_TOO_LARGE
    hub.handleMessage('room-1', editorPeer!, JSON.stringify({ type: 'presence', senderId: 'u-ed', payload: { big: 'x'.repeat(2000) } }));
    expect(editorSock.sent[editorSock.sent.length - 1]).toMatchObject({ type: 'error', code: 'PAYLOAD_TOO_LARGE' });

    // 5. Revalidação periódica desconecta peer com acesso revogado
    permissions.set('tok-reader', { allowed: false, canEdit: false, role: 'none' });
    await hub.revalidateAllPeers();
    expect(readerSock.closedWith?.code).toBe(4403);
    expect(hub.getRoomPeerCount('room-1')).toBe(1);

    // 6. Último peer sai -> sala é destruída da memória RAM
    hub.removePeer('room-1', editorPeer!);
    expect(hub.hasRoom('room-1')).toBe(false);
    expect(hub.getActiveRoomCount()).toBe(0);
  });

  it('reconcilia meta de tabelas e formats de forma determinística por updatedAt (sem depender de clientID aleatório)', () => {
    const base = makeBaseProject({
      blocks: [
        {
          id: 'tbl-1',
          type: 'table',
          content: '',
          meta: {
            caption: 'Tabela 1',
            source: 'Autor (2026)',
            tableMerges: [{ row: 0, col: 0, rowspan: 1, colspan: 2 }],
          },
        },
      ],
    });

    const olderLocal: DocumentProject = {
      ...base,
      updatedAt: '2026-10-10T10:00:00.000Z',
      blocks: [
        {
          ...base.blocks[0],
          meta: {
            caption: 'Tabela 1 (antiga)',
            source: 'Fonte antiga',
            tableMerges: [{ row: 0, col: 0, rowspan: 1, colspan: 2 }],
          },
        },
      ],
    };

    const newerRemote: DocumentProject = {
      ...base,
      updatedAt: '2026-10-10T12:00:00.000Z',
      blocks: [
        {
          ...base.blocks[0],
          meta: {
            caption: 'Tabela 1 (atualizada)',
            source: 'Fonte atualizada',
            tableMerges: [{ row: 0, col: 0, rowspan: 2, colspan: 2 }],
          },
        },
      ],
    };

    // Executa múltiplas vezes para garantir independência do clientID aleatório do Y.Doc
    for (let i = 0; i < 10; i++) {
      const { mergedProject } = mergeCollaborativeProjects(olderLocal, newerRemote);
      expect(mergedProject.blocks[0].meta?.caption).toBe('Tabela 1 (atualizada)');
      expect(mergedProject.blocks[0].meta?.source).toBe('Fonte atualizada');
      expect(mergedProject.blocks[0].meta?.tableMerges?.[0]?.rowspan).toBe(2);
    }
  });
});
