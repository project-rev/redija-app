import { useCallback, useEffect, useRef, useState } from 'react';
import type { GoogleUserProfile } from '@/core/auth/GoogleAuthContext';
import {
  YjsCollabClient,
  type CollaboratorPresence,
  type RealtimeConnectionStatus,
} from '@/core/collaboration/yjsCollabProvider';

interface UseCollabSessionOptions {
  isAuthenticated: boolean;
  user: GoogleUserProfile | null;
  driveFileId?: string;
  /** Só abre sessão WebSocket em tempo real quando o documento é compartilhado (`isSharedWithMe` ou `hasCollaborators`). */
  isSharedDocument: boolean;
  canEdit: boolean;
  getValidAccessToken: (interactive?: boolean) => Promise<string | null>;
  getLocalState: () => { base64: string; assets: Record<string, string> } | null;
  onRemoteUpdate: (update: Uint8Array, assets?: Record<string, string>) => void;
}

export function useCollabSession({
  isAuthenticated,
  user,
  driveFileId,
  isSharedDocument,
  canEdit,
  getValidAccessToken,
  getLocalState,
  onRemoteUpdate,
}: UseCollabSessionOptions) {
  const [activeCollaborators, setActiveCollaborators] = useState<CollaboratorPresence[]>([]);
  const [realtimeStatus, setRealtimeStatus] = useState<RealtimeConnectionStatus>('idle');
  const clientRef = useRef<YjsCollabClient | null>(null);
  const getLocalStateRef = useRef(getLocalState);
  const onRemoteUpdateRef = useRef(onRemoteUpdate);

  useEffect(() => {
    getLocalStateRef.current = getLocalState;
    onRemoteUpdateRef.current = onRemoteUpdate;
  }, [getLocalState, onRemoteUpdate]);

  useEffect(() => {
    if (!isAuthenticated || !user || !driveFileId || !isSharedDocument) {
      clientRef.current?.destroy();
      clientRef.current = null;
      return;
    }

    const client = new YjsCollabClient({
      roomId: driveFileId,
      user: {
        name: user.name,
        email: user.email,
        picture: user.picture,
      },
      canEdit,
      getAccessToken: () => getValidAccessToken(false),
      getLocalState: () => getLocalStateRef.current(),
      onRemoteUpdate: (upd, assets) => onRemoteUpdateRef.current(upd, assets),
      onPresenceChange: setActiveCollaborators,
      onStatusChange: setRealtimeStatus,
    });

    clientRef.current = client;
    client.start();

    return () => {
      client.destroy();
      if (clientRef.current === client) {
        clientRef.current = null;
      }
      setActiveCollaborators([]);
      setRealtimeStatus('idle');
    };
  }, [isAuthenticated, user, driveFileId, isSharedDocument, canEdit, getValidAccessToken]);

  const broadcastCursor = useCallback((blockId: string) => {
    clientRef.current?.updateCursor(blockId);
  }, []);

  const broadcastYjsState = useCallback((update: Uint8Array, assets?: Record<string, string>) => {
    clientRef.current?.broadcastYjsUpdate(update, assets);
  }, []);

  return {
    activeCollaborators,
    realtimeStatus,
    broadcastCursor,
    broadcastYjsState,
  };
}
