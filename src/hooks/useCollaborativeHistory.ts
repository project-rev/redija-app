// =====================================================================
// RedijaApp — Histórico de Desfazer/Refazer Colaborativo via Y.UndoManager (RDJ-03.8)
// =====================================================================
//
// Substitui o histórico antigo por snapshot:
// - Rastreia exclusivamente `LOCAL_YJS_ORIGIN` ('local-user'), de modo que `Ctrl+Z`
//   desfaz SOMENTE as alterações feitas pelo próprio usuário atual, preservando intactas
//   quaisquer edições concorrentes recebidas de outros colaboradores.
// - Expõe o `Y.Doc` ativo para vinculação direta com `@tiptap/extension-collaboration`.

import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as Y from 'yjs';
import type { DocumentProject } from '@/types/document';
import {
  getTrackedRoots,
  LOCAL_YJS_ORIGIN,
  projectToYDoc,
  REMOTE_YJS_ORIGIN,
  syncProjectIntoYDoc,
  uint8ToBase64,
  yDocToProject,
} from '@/core/collaboration/yjsDocument';

export function useCollaborativeHistory(
  project: DocumentProject,
  setProject: React.Dispatch<React.SetStateAction<DocumentProject>>,
  onLocalYjsUpdate?: (update: Uint8Array, assets?: Record<string, string>) => void,
) {
  const docRef = useRef<{
    projectId: string;
    ydoc: Y.Doc;
    undoManager: Y.UndoManager;
    assets: Record<string, string>;
    broadcastedAssetKeys: Set<string>;
    lastSyncedProject: DocumentProject | null;
  } | null>(null);

  const [activeYDoc, setActiveYDoc] = useState<Y.Doc | null>(null);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const isApplyingUndoRedoRef = useRef(false);
  const pendingStopCapturingRef = useRef(false);
  const onLocalYjsUpdateRef = useRef(onLocalYjsUpdate);

  useEffect(() => {
    onLocalYjsUpdateRef.current = onLocalYjsUpdate;
  }, [onLocalYjsUpdate]);

  useEffect(() => {
    return () => {
      docRef.current?.undoManager.destroy();
      docRef.current?.ydoc.destroy();
      docRef.current = null;
    };
  }, []);

  const ensureDocSession = useCallback((target: DocumentProject) => {
    if (docRef.current && docRef.current.projectId === target.id) {
      return docRef.current;
    }

    docRef.current?.undoManager.destroy();
    docRef.current?.ydoc.destroy();

    const { ydoc, assets } = projectToYDoc(target);
    const undoManager = new Y.UndoManager(getTrackedRoots(ydoc), {
      trackedOrigins: new Set([LOCAL_YJS_ORIGIN]),
      captureTimeout: 450,
    });

    const updateStackFlags = () => {
      setCanUndo(undoManager.undoStack.length > 0);
      setCanRedo(undoManager.redoStack.length > 0);
    };

    undoManager.on('stack-item-added', updateStackFlags);
    undoManager.on('stack-item-popped', updateStackFlags);
    undoManager.on('stack-cleared', updateStackFlags);
    updateStackFlags();

    const session = {
      projectId: target.id,
      ydoc,
      undoManager,
      assets,
      broadcastedAssetKeys: new Set<string>(Object.keys(assets)),
      lastSyncedProject: target,
    };
    docRef.current = session;
    setActiveYDoc(ydoc);

    // Quando o TipTap (y-prosemirror) ou outra edição local muta o Y.Doc diretamente,
    // propaga o delta binário para os outros peers em tempo real, anexando apenas novos assets.
    ydoc.on('update', (update: Uint8Array, origin: unknown) => {
      if (origin === REMOTE_YJS_ORIGIN || origin === 'init' || origin === 'hydrate') {
        return;
      }
      let deltaAssets: Record<string, string> | undefined;
      for (const [key, val] of Object.entries(session.assets)) {
        if (!session.broadcastedAssetKeys.has(key)) {
          if (!deltaAssets) deltaAssets = {};
          deltaAssets[key] = val;
          session.broadcastedAssetKeys.add(key);
        }
      }
      onLocalYjsUpdateRef.current?.(update, deltaAssets);
    });

    return session;
  }, []);

  // Mantém o Y.Doc sincronizado quando o projeto muda localmente
  useEffect(() => {
    if (!project.id) return;
    const session = ensureDocSession(project);
    if (isApplyingUndoRedoRef.current) {
      isApplyingUndoRedoRef.current = false;
      pendingStopCapturingRef.current = false;
      session.lastSyncedProject = project;
      return;
    }
    if (pendingStopCapturingRef.current) {
      pendingStopCapturingRef.current = false;
      session.undoManager.stopCapturing();
    }
    session.assets = syncProjectIntoYDoc(
      session.ydoc,
      project,
      session.assets,
      LOCAL_YJS_ORIGIN,
      session.lastSyncedProject,
    );
    session.lastSyncedProject = project;
    setCanUndo(session.undoManager.undoStack.length > 0);
    setCanRedo(session.undoManager.redoStack.length > 0);
  }, [project, ensureDocSession]);

  /**
   * Compatível com a assinatura de `useProjectWorkspace`: pode ser chamado dentro de updaters
   * de `setProject`, portanto não executa efeitos colaterais síncronos no `Y.Doc`; apenas
   * agenda o fechamento do grupo atual do `Y.UndoManager` quando `forceNewEntry === true`.
   */
  const recordHistorySnapshot = useCallback(
    (_currentProj: DocumentProject, forceNewEntry = false) => {
      if (forceNewEntry) {
        pendingStopCapturingRef.current = true;
      }
    },
    [],
  );

  /** Aplica uma atualização binária remota no Y.Doc sem contaminar a pilha de Undo local. */
  const applyRemoteYjsUpdate = useCallback(
    (remoteUpdate: Uint8Array, remoteAssets?: Record<string, string>) => {
      const session = docRef.current;
      if (!session) return;
      if (remoteAssets) {
        Object.assign(session.assets, remoteAssets);
        for (const key of Object.keys(remoteAssets)) {
          session.broadcastedAssetKeys.add(key);
        }
      }
      Y.applyUpdate(session.ydoc, remoteUpdate, REMOTE_YJS_ORIGIN);
      isApplyingUndoRedoRef.current = true;
      setProject((prev) => {
        if (prev.id !== session.projectId) return prev;
        return yDocToProject(session.ydoc, session.assets, prev);
      });
    },
    [setProject],
  );

  const getEncodedYjsState = useCallback((): {
    update: Uint8Array;
    base64: string;
    assets: Record<string, string>;
  } | null => {
    const session = docRef.current;
    if (!session) return null;
    const update = Y.encodeStateAsUpdate(session.ydoc);
    return {
      update,
      base64: uint8ToBase64(update),
      assets: { ...session.assets },
    };
  }, []);

  const handleUndo = useCallback(() => {
    const session = docRef.current;
    if (!session || session.undoManager.undoStack.length === 0) return;
    session.undoManager.undo();
    isApplyingUndoRedoRef.current = true;
    setCanUndo(session.undoManager.undoStack.length > 0);
    setCanRedo(session.undoManager.redoStack.length > 0);
    setProject((prev) => {
      if (prev.id !== session.projectId) return prev;
      return yDocToProject(session.ydoc, session.assets, prev);
    });
  }, [setProject]);

  const handleRedo = useCallback(() => {
    const session = docRef.current;
    if (!session || session.undoManager.redoStack.length === 0) return;
    session.undoManager.redo();
    isApplyingUndoRedoRef.current = true;
    setCanUndo(session.undoManager.undoStack.length > 0);
    setCanRedo(session.undoManager.redoStack.length > 0);
    setProject((prev) => {
      if (prev.id !== session.projectId) return prev;
      return yDocToProject(session.ydoc, session.assets, prev);
    });
  }, [setProject]);

  const clearHistory = useCallback(() => {
    const session = docRef.current;
    if (!session) {
      setCanUndo(false);
      setCanRedo(false);
      return;
    }
    session.undoManager.clear();
    setCanUndo(false);
    setCanRedo(false);
  }, []);

  // Atalhos globais Ctrl+Z / Ctrl+Y / Cmd+Shift+Z para ações estruturais fora do TipTap
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.isContentEditable || target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA') {
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          handleRedo();
        } else {
          handleUndo();
        }
      } else if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleUndo, handleRedo]);

  return {
    activeYDoc,
    canUndo,
    canRedo,
    recordHistorySnapshot,
    handleUndo,
    handleRedo,
    clearHistory,
    applyRemoteYjsUpdate,
    getEncodedYjsState,
  };
}
