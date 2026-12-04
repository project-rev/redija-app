import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import JSZip from 'jszip';
import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import type { DocumentProject } from '@/types/document';
import {
  createProjectFromTemplate,
  PROJECT_TEMPLATES,
} from '@/core/storage/projectTemplates';
import { normalizeProject } from '@/core/storage/schemaNormalizer';
import {
  CollabConversionError,
  getTrackedRoots,
  LOCAL_YJS_ORIGIN,
  mergeCollaborativeProjects,
  parseRedijaPayload,
  projectToYDoc,
  REMOTE_YJS_ORIGIN,
  serializeRedijaPayload,
  syncProjectIntoYDoc,
  uint8ToBase64,
  yDocToProject,
} from '@/core/collaboration/yjsDocument';
import {
  addReplyToThread,
  applySuggestionDecision,
  buildSuggestionMarkup,
  createCommentThread,
  deleteThreadReply,
  editThreadReplyContent,
  editThreadRootContent,
  MAX_COMMENT_CHARS,
  reconcileAndOrderComments,
  recordVersionSnapshot,
  reopenCommentThread,
  resolveCommentThread,
  restoreVersionNonDestructively,
} from '@/core/collaboration/editorialReview';
import { richTextToTypst, stripPendingEditorialMarkup } from '@/core/transpiler/escape';
import { buildDocxArchive } from '@/core/transpiler/docxExporter';
import { saveProjectToDrive } from '@/core/storage/googleDriveService';
import {
  InMemoryCollabHub,
  type CollabServerMessage,
  type PeerSocketLike,
} from '../../../../server-collab/src/collabRoomServer';

function makeBaseProject(overrides: Partial<DocumentProject> = {}): DocumentProject {
  const base = createProjectFromTemplate('tcc', 'Projeto Teste');
  return {
    ...base,
    ...overrides,
  };
}

describe('RDJ-03.7 — Y.Doc schema, binary assets outside Yjs, and .redija v1/v2', () => {
  it('preserves all 9 built-in templates across projectToYDoc -> yDocToProject round-trip', () => {
    expect(PROJECT_TEMPLATES.length).toBeGreaterThanOrEqual(9);
    for (const tpl of PROJECT_TEMPLATES) {
      const original = normalizeProject(createProjectFromTemplate(tpl.type, `Teste ${tpl.type}`));
      const { ydoc, assets } = projectToYDoc(original);
      const restored = yDocToProject(ydoc, assets, original);

      expect(restored.name).toBe(original.name);
      expect(restored.templateType).toBe(original.templateType);
      expect(restored.metadata).toMatchObject(original.metadata);
      expect(restored.blocks.length).toBe(original.blocks.length);
      expect(restored.blocks.map((b) => ({ id: b.id, type: b.type, content: b.content }))).toEqual(
        original.blocks.map((b) => ({ id: b.id, type: b.type, content: b.content })),
      );
      expect(restored.references).toMatchObject(original.references);
      ydoc.destroy();
    }
  });

  it('extracts base64 images out of Y.Doc into external assets map and rehydrates faithfully', () => {
    const fakePng = 'data:image/png;base64,' + 'A'.repeat(256);
    const project = makeBaseProject({
      blocks: [
        {
          id: 'img-1',
          type: 'image',
          content: '',
          meta: {
            caption: 'Figura de arquitetura',
            imageDataUrl: fakePng,
            imageMime: 'image/png',
            subImages: [{ id: 'sub-1', dataUrl: fakePng, mime: 'image/png', label: 'A' }],
          },
        },
      ],
    });

    const { ydoc, assets } = projectToYDoc(project);
    const assetKeys = Object.keys(assets);
    expect(assetKeys.length).toBe(1);
    expect(assets[assetKeys[0]]).toBe(fakePng);

    // Raw base64 payload must NOT be stored inside the Yjs binary state
    const rawYjsBytes = Y.encodeStateAsUpdate(ydoc);
    const yjsText = Buffer.from(rawYjsBytes).toString('utf8');
    expect(yjsText).not.toContain('A'.repeat(100));

    const restored = yDocToProject(ydoc, assets, project);
    expect(restored.blocks[0].meta?.imageDataUrl).toBe(fakePng);
    expect(restored.blocks[0].meta?.subImages?.[0]?.dataUrl).toBe(fakePng);
    ydoc.destroy();
  });

  it('reads legacy .redija v1 and serializes/parses .redija v2', () => {
    const original = makeBaseProject();
    const v1Json = JSON.stringify({
      version: 1,
      exportedAt: new Date().toISOString(),
      project: original,
    });

    const parsedV1 = parseRedijaPayload(v1Json);
    expect(parsedV1.project.name).toBe(original.name);
    expect(parsedV1.project.blocks.length).toBe(original.blocks.length);

    const v2Json = serializeRedijaPayload(original);
    const parsedRaw = JSON.parse(v2Json) as { version: number; yjsState: string };
    expect(parsedRaw.version).toBe(2);
    expect(typeof parsedRaw.yjsState).toBe('string');

    const parsedV2 = parseRedijaPayload(v2Json);
    expect(parsedV2.project.name).toBe(original.name);
    expect(parsedV2.project.blocks.map((b) => b.content)).toEqual(
      original.blocks.map((b) => b.content),
    );
  });

  it('throws CollabConversionError when .redija payload is malformed', () => {
    expect(() => parseRedijaPayload('not-valid-json')).toThrow(CollabConversionError);
  });
});

describe('RDJ-03.8 — Per-user Y.UndoManager preserves remote edits', () => {
  it('undoes only local user changes while keeping remote collaborator edits intact', () => {
    const initial = makeBaseProject({
      blocks: [
        { id: 'b1', type: 'paragraph', content: '<p>Parágrafo A</p>' },
        { id: 'b2', type: 'paragraph', content: '<p>Parágrafo B</p>' },
      ],
    });

    const peerA = projectToYDoc(initial);
    // Peer B joins from Peer A's initial Yjs state (shared CRDT roots)
    const peerBDoc = new Y.Doc();
    Y.applyUpdate(peerBDoc, Y.encodeStateAsUpdate(peerA.ydoc));
    const peerB = { ydoc: peerBDoc, assets: { ...peerA.assets } };
    const undoA = new Y.UndoManager(getTrackedRoots(peerA.ydoc), {
      trackedOrigins: new Set([LOCAL_YJS_ORIGIN]),
      captureTimeout: 0,
    });

    // User A edits b1 locally
    const aUpdated: DocumentProject = {
      ...initial,
      blocks: [
        { id: 'b1', type: 'paragraph', content: '<p>Parágrafo A editado por A</p>' },
        initial.blocks[1],
      ],
    };
    peerA.assets = syncProjectIntoYDoc(peerA.ydoc, aUpdated, peerA.assets, LOCAL_YJS_ORIGIN);

    // User B edits b2 remotely and syncs update into A
    const bUpdated: DocumentProject = {
      ...initial,
      blocks: [
        initial.blocks[0],
        { id: 'b2', type: 'paragraph', content: '<p>Parágrafo B editado por B</p>' },
      ],
    };
    peerB.assets = syncProjectIntoYDoc(peerB.ydoc, bUpdated, peerB.assets, LOCAL_YJS_ORIGIN);
    Y.applyUpdate(peerA.ydoc, Y.encodeStateAsUpdate(peerB.ydoc), REMOTE_YJS_ORIGIN);

    // User A hits Ctrl+Z: b1 must revert, b2 (from User B) MUST stay
    expect(undoA.canUndo()).toBe(true);
    undoA.undo();

    const afterUndo = yDocToProject(peerA.ydoc, peerA.assets, initial);
    expect(afterUndo.blocks.find((b) => b.id === 'b1')?.content).toBe('<p>Parágrafo A</p>');
    expect(afterUndo.blocks.find((b) => b.id === 'b2')?.content).toBe(
      '<p>Parágrafo B editado por B</p>',
    );

    undoA.destroy();
    peerA.ydoc.destroy();
    peerB.ydoc.destroy();
  });
});

describe('RDJ-03.5 — CRDT merge scenarios (no silent overwrite & idempotent)', () => {
  it('merges edits on different paragraphs without data loss', () => {
    const base = makeBaseProject({
      blocks: [
        { id: 'p1', type: 'paragraph', content: '<p>Introdução original</p>' },
        { id: 'p2', type: 'paragraph', content: '<p>Conclusão original</p>' },
      ],
    });
    const baseDoc = projectToYDoc(base);
    const baseYjs = uint8ToBase64(Y.encodeStateAsUpdate(baseDoc.ydoc));
    baseDoc.ydoc.destroy();

    const withBase: DocumentProject = { ...base, yjsStateBase64: baseYjs };
    const local: DocumentProject = {
      ...withBase,
      blocks: [
        { id: 'p1', type: 'paragraph', content: '<p>Introdução revisada por Alice</p>' },
        withBase.blocks[1],
      ],
      updatedAt: '2026-05-01T10:00:00.000Z',
    };
    const remote: DocumentProject = {
      ...withBase,
      blocks: [
        withBase.blocks[0],
        { id: 'p2', type: 'paragraph', content: '<p>Conclusão revisada por Bob</p>' },
      ],
      updatedAt: '2026-05-01T10:00:05.000Z',
    };

    const { mergedProject } = mergeCollaborativeProjects(local, remote);
    expect(mergedProject.blocks.find((b) => b.id === 'p1')?.content).toContain('Alice');
    expect(mergedProject.blocks.find((b) => b.id === 'p2')?.content).toContain('Bob');
  });

  it('merges concurrent edits in the same paragraph cleanly and is idempotent', () => {
    const base = makeBaseProject({
      blocks: [{ id: 'p1', type: 'paragraph', content: '<p>Texto base acadêmico.</p>' }],
    });
    const baseDoc = projectToYDoc(base);
    const baseBytes = Y.encodeStateAsUpdate(baseDoc.ydoc);
    baseDoc.ydoc.destroy();

    // Alice edits from shared base state and persists her yjsStateBase64
    const aliceDoc = new Y.Doc();
    Y.applyUpdate(aliceDoc, baseBytes);
    const localDraft: DocumentProject = {
      ...base,
      blocks: [{ id: 'p1', type: 'paragraph', content: '<p>Início: Texto base acadêmico.</p>' }],
    };
    syncProjectIntoYDoc(aliceDoc, localDraft, {}, LOCAL_YJS_ORIGIN);
    const local: DocumentProject = {
      ...localDraft,
      yjsStateBase64: uint8ToBase64(Y.encodeStateAsUpdate(aliceDoc)),
    };

    // Bob edits concurrently from the same base state and persists his yjsStateBase64
    const bobDoc = new Y.Doc();
    Y.applyUpdate(bobDoc, baseBytes);
    const remoteDraft: DocumentProject = {
      ...base,
      blocks: [{ id: 'p1', type: 'paragraph', content: '<p>Texto base acadêmico. Fim.</p>' }],
    };
    syncProjectIntoYDoc(bobDoc, remoteDraft, {}, LOCAL_YJS_ORIGIN);
    const remote: DocumentProject = {
      ...remoteDraft,
      yjsStateBase64: uint8ToBase64(Y.encodeStateAsUpdate(bobDoc)),
    };

    aliceDoc.destroy();
    bobDoc.destroy();

    const merged1 = mergeCollaborativeProjects(local, remote);
    const content1 = merged1.mergedProject.blocks[0].content;
    expect(content1).toContain('Início:');
    expect(content1).toContain('Fim.');

    // Idempotency: merging again produces the exact same content
    const merged2 = mergeCollaborativeProjects(merged1.mergedProject, remote);
    expect(merged2.mergedProject.blocks[0].content).toBe(content1);
  });

  it('preserves added block from one user while respecting deleted block from another', () => {
    const base = makeBaseProject({
      blocks: [
        { id: 'p1', type: 'paragraph', content: '<p>Manter</p>' },
        { id: 'p2', type: 'paragraph', content: '<p>Remover</p>' },
      ],
    });
    const baseDoc = projectToYDoc(base);
    const baseYjs = uint8ToBase64(Y.encodeStateAsUpdate(baseDoc.ydoc));
    baseDoc.ydoc.destroy();

    const withBase: DocumentProject = { ...base, yjsStateBase64: baseYjs };
    const local: DocumentProject = {
      ...withBase,
      blocks: [{ id: 'p1', type: 'paragraph', content: '<p>Manter</p>' }],
    };
    const remote: DocumentProject = {
      ...withBase,
      blocks: [
        ...withBase.blocks,
        { id: 'p3', type: 'paragraph', content: '<p>Novo bloco do coautor</p>' },
      ],
    };

    const { mergedProject } = mergeCollaborativeProjects(local, remote);
    expect(mergedProject.blocks.some((b) => b.id === 'p3')).toBe(true);
    expect(mergedProject.blocks.some((b) => b.id === 'p1')).toBe(true);
  });
});

describe('RDJ-03.10 & RDJ-03.11 — Guest Drive save without addParents & read-only guard', () => {
  it('saves a shared file as guest editor without calling addParents or moving folders', async () => {
    const calls: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.includes('fields=id,name,headRevisionId')) {
        return new Response(
          JSON.stringify({
            id: 'file-shared-1',
            name: 'TCC.redija',
            headRevisionId: 'rev-1',
            ownedByMe: false,
            capabilities: { canEdit: true },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('upload/drive/v3/files/file-shared-1')) {
        return new Response(
          JSON.stringify({ id: 'file-shared-1', headRevisionId: 'rev-2' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 200 });
    });

    vi.stubGlobal('fetch', fetchMock);
    try {
      const project = makeBaseProject({
        driveFileId: 'file-shared-1',
        driveHeadRevisionId: 'rev-1',
        isSharedWithMe: true,
        canEdit: true,
      });
      const result = await saveProjectToDrive(project, 'fake-token');
      expect(result.fileId).toBe('file-shared-1');
      expect(result.headRevisionId).toBe('rev-2');
      expect(calls.some((u) => u.includes('addParents'))).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('refuses to save to Drive when project has canEdit === false', async () => {
    const project = makeBaseProject({
      driveFileId: 'file-readonly-1',
      isSharedWithMe: true,
      canEdit: false,
    });
    await expect(saveProjectToDrive(project, 'fake-token')).rejects.toThrow(
      /read-only|somente leitura/i,
    );
  });
});

describe('RDJ-03.12 — InMemoryCollabHub auth, read-only enforcement, and restart recovery', () => {
  function createMockSocket() {
    const sent: CollabServerMessage[] = [];
    const closed: Array<{ code?: number; reason?: string }> = [];
    const socket: PeerSocketLike = {
      send: (payload) => sent.push(JSON.parse(payload) as CollabServerMessage),
      close: (code, reason) => closed.push({ code, reason }),
    };
    return { socket, sent, closed };
  }

  it('authorizes valid editors, blocks unauthorized with 4403, and enforces read-only', async () => {
    const hub = new InMemoryCollabHub(async (_fileId, token) => {
      if (token === 'editor-tok') return { allowed: true, canEdit: true };
      if (token === 'reader-tok') return { allowed: true, canEdit: false };
      return { allowed: false, canEdit: false };
    });

    const editor = createMockSocket();
    const reader = createMockSocket();
    const intruder = createMockSocket();

    const editorPeer = await hub.authenticatePeer('room-1', 'u-editor', 'editor-tok', editor.socket);
    expect(editorPeer).not.toBeNull();
    expect(editor.sent.some((m) => m.type === 'auth-ok' && m.canEdit === true)).toBe(true);

    const readerPeer = await hub.authenticatePeer('room-1', 'u-reader', 'reader-tok', reader.socket);
    expect(readerPeer).not.toBeNull();
    expect(reader.sent.some((m) => m.type === 'auth-ok' && m.canEdit === false)).toBe(true);

    const intruderPeer = await hub.authenticatePeer('room-1', 'u-intruder', 'bad-tok', intruder.socket);
    expect(intruderPeer).toBeNull();
    expect(intruder.closed.some((c) => c.code === 4403)).toBe(true);

    // Reader attempting to send a yjs-update must be ignored (not broadcast to editor)
    const dummyDoc = new Y.Doc();
    dummyDoc.getText('t').insert(0, 'tentativa');
    const dummyB64 = uint8ToBase64(Y.encodeStateAsUpdate(dummyDoc));
    hub.handleMessage(
      'room-1',
      readerPeer!,
      JSON.stringify({
        type: 'yjs-update',
        roomId: 'room-1',
        senderId: 'u-reader',
        updateBase64: dummyB64,
      }),
    );
    expect(editor.sent.some((m) => m.type === 'yjs-update')).toBe(false);

    // Editor update broadcasts to reader
    hub.handleMessage(
      'room-1',
      editorPeer!,
      JSON.stringify({
        type: 'yjs-update',
        roomId: 'room-1',
        senderId: 'u-editor',
        updateBase64: dummyB64,
      }),
    );
    expect(reader.sent.some((m) => m.type === 'yjs-update')).toBe(true);

    // Server restart recovery: fresh hub instance recovers state when reconnecting clients re-send
    const restartedHub = new InMemoryCollabHub(async () => ({ allowed: true, canEdit: true }));
    const reconnectedEditor = createMockSocket();
    const reconnectedPeer = await restartedHub.authenticatePeer(
      'room-1',
      'u-editor',
      'editor-tok',
      reconnectedEditor.socket,
    );
    restartedHub.handleMessage(
      'room-1',
      reconnectedPeer!,
      JSON.stringify({
        type: 'yjs-update',
        roomId: 'room-1',
        senderId: 'u-editor',
        updateBase64: dummyB64,
      }),
    );
    expect(restartedHub.getActiveRoomCount()).toBe(1);
    dummyDoc.destroy();
  });
});

describe('RDJ-03.13 — PeerJS complete removal', () => {
  it('has no peerjs dependency or peerjs.com CSP entries', () => {
    const root = resolve(__dirname, '../../../..');
    const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    expect(pkg.dependencies?.peerjs).toBeUndefined();
    expect(pkg.devDependencies?.peerjs).toBeUndefined();

    const vercel = readFileSync(resolve(root, 'vercel.json'), 'utf8');
    const netlify = readFileSync(resolve(root, 'netlify.toml'), 'utf8');
    expect(vercel).not.toContain('peerjs.com');
    expect(netlify).not.toContain('peerjs.com');
  });
});

describe('RDJ-03.1–03.4, 03.14 & 03.15 — Comments, Suggestions, Export Stripping & Versions', () => {
  const alice = { name: 'Alice', email: 'alice@uni.edu' };
  const bob = { name: 'Bob', email: 'bob@uni.edu' };

  it('handles comment lifecycle, author-only edit/delete, max 5000 chars, and anchorRemoved ordering', () => {
    expect(() =>
      createCommentThread({
        blockId: 'b1',
        quotedText: 'trecho',
        content: 'a'.repeat(MAX_COMMENT_CHARS + 1),
        author: alice,
      }),
    ).toThrow(/5000/);

    let thread = createCommentThread({
      id: 'c1',
      blockId: 'b1',
      quotedText: 'hipótese central',
      content: 'Precisa de citação.',
      author: alice,
    });

    thread = addReplyToThread(thread, 'Vou adicionar Silva (2024).', bob);
    expect(thread.replies.length).toBe(1);

    // Non-author cannot edit root or other's reply
    expect(() => editThreadRootContent(thread, 'Hack', bob.email)).toThrow();
    expect(() => editThreadReplyContent(thread, thread.replies[0].id, 'Hack', alice.email)).toThrow();

    // Author can edit and mark editedAt
    thread = editThreadRootContent(thread, 'Precisa de citação ABNT.', alice.email);
    expect(thread.editedAt).toBeTruthy();

    // Resolve and reopen
    thread = resolveCommentThread(thread, bob);
    expect(thread.status).toBe('resolved');
    thread = reopenCommentThread(thread);
    expect(thread.status).toBe('open');

    // Author can delete own reply
    thread = deleteThreadReply(thread, thread.replies[0].id, bob.email);
    expect(thread.replies.length).toBe(0);

    // Reconcile anchorRemoved puts detached comments at the bottom
    const second = createCommentThread({
      id: 'c2',
      blockId: 'b1',
      quotedText: 'metodologia',
      content: 'Detalhar amostra.',
      author: bob,
    });
    const ordered = reconcileAndOrderComments(
      [thread, second],
      [
        {
          id: 'b1',
          type: 'paragraph',
          content: '<p>A <span data-comment-ids="c2">metodologia</span> foi aplicada.</p>',
        },
      ],
    );
    expect(ordered[0].id).toBe('c2');
    expect(ordered[0].anchorRemoved).toBeFalsy();
    expect(ordered[1].id).toBe('c1');
    expect(ordered[1].anchorRemoved).toBe(true);
  });

  it('strips comments and pending suggestions from Typst PDF and DOCX exports', async () => {
    const sugMarkup = buildSuggestionMarkup({
      id: 'sug-1',
      authorName: 'Bob',
      originalText: 'texto antigo',
      suggestedText: 'texto sugerido',
    });
    const html = `<p>Veja <span data-comment-ids="c1">este trecho</span> e ${sugMarkup}.</p>`;

    // Strip pending editorial markup keeps original (<del>) and removes pending <ins> and comment wrapper
    const clean = stripPendingEditorialMarkup(html);
    expect(clean).toContain('este trecho');
    expect(clean).toContain('texto antigo');
    expect(clean).not.toContain('texto sugerido');
    expect(clean).not.toContain('data-comment-ids');

    const typst = richTextToTypst(html);
    expect(typst).toContain('este trecho');
    expect(typst).toContain('texto antigo');
    expect(typst).not.toContain('texto sugerido');

    const project = makeBaseProject({
      blocks: [{ id: 'b1', type: 'paragraph', content: html }],
    });
    const docxResult = await buildDocxArchive(project);
    const zip = await JSZip.loadAsync(docxResult.bytes);
    const docXml = await zip.file('word/document.xml')!.async('string');
    expect(docXml).toContain('este trecho');
    expect(docXml).toContain('texto antigo');
    expect(docXml).not.toContain('texto sugerido');

    // Accept & reject suggestions
    const accepted = applySuggestionDecision(project, 'sug-1', 'accept');
    expect(accepted.blocks[0].content).toContain('texto sugerido');
    expect(accepted.blocks[0].content).not.toContain('texto antigo');

    const rejected = applySuggestionDecision(project, 'sug-1', 'reject');
    expect(rejected.blocks[0].content).toContain('texto antigo');
    expect(rejected.blocks[0].content).not.toContain('texto sugerido');
  });

  it('records and restores version snapshots non-destructively', () => {
    let proj = makeBaseProject({
      blocks: [{ id: 'b1', type: 'paragraph', content: '<p>Versão 1</p>' }],
    });
    const v1List = recordVersionSnapshot(proj, alice, { label: 'V1', force: true });
    proj = {
      ...proj,
      blocks: [{ id: 'b1', type: 'paragraph', content: '<p>Versão 2</p>' }],
      versions: v1List,
    };

    const restored = restoreVersionNonDestructively(proj, v1List[0].id, alice);
    expect(restored.blocks[0].content).toBe('<p>Versão 1</p>');
    // Non-destructive: V1, "Antes da restauração" (V2), and "Restaurada de ..." all exist
    expect((restored.versions ?? []).length).toBeGreaterThanOrEqual(3);
  });
});
