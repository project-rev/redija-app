// =====================================================================
// RedijaApp — Motor de Salas Efêmeras em Memória (redija-collab, RDJ-03.12)
// =====================================================================
//
// Privacidade por design:
// - Nenhum conteúdo de documento é gravado em banco de dados ou registrado em log.
// - A autorização é sempre delegada ao Google Drive (`files.get?fields=id,capabilities(canEdit)`).
// - Se o servidor reiniciar, os clientes reconectam e recompõem o estado da sala via Yjs.

import * as Y from 'yjs';

export interface DrivePermissionCheckResult {
  allowed: boolean;
  canEdit: boolean;
}

export type DrivePermissionVerifier = (
  fileId: string,
  oauthToken: string,
) => Promise<DrivePermissionCheckResult>;

export interface PeerSocketLike {
  send: (payload: string) => void;
  close: (code?: number, reason?: string) => void;
}

export interface CollabServerMessage {
  type: 'auth' | 'yjs-update' | 'awareness' | 'leave' | 'request-state' | 'auth-ok' | 'error';
  roomId: string;
  senderId: string;
  token?: string;
  canEdit?: boolean;
  updateBase64?: string;
  assets?: Record<string, string>;
  presence?: unknown;
  reason?: string;
}

interface RoomPeer {
  socket: PeerSocketLike;
  senderId: string;
  canEdit: boolean;
}

interface ActiveRoom {
  doc: Y.Doc;
  peers: Set<RoomPeer>;
}

/**
 * Valida acesso ao arquivo no Google Drive usando o próprio token OAuth do usuário.
 */
export async function verifyGoogleDriveFileAccess(
  fileId: string,
  oauthToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<DrivePermissionCheckResult> {
  if (!fileId || !oauthToken) {
    return { allowed: false, canEdit: false };
  }
  const fields = encodeURIComponent('id,capabilities(canEdit)');
  const res = await fetchImpl(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=${fields}`,
    {
      headers: { Authorization: `Bearer ${oauthToken}` },
    },
  );
  if (!res.ok) {
    return { allowed: false, canEdit: false };
  }
  const data = (await res.json().catch(() => ({}))) as {
    id?: string;
    capabilities?: { canEdit?: boolean };
  };
  if (!data.id) {
    return { allowed: false, canEdit: false };
  }
  return {
    allowed: true,
    canEdit: Boolean(data.capabilities?.canEdit),
  };
}

export class InMemoryCollabHub {
  private readonly rooms = new Map<string, ActiveRoom>();
  private readonly verifyAccess: DrivePermissionVerifier;

  constructor(verifyAccess: DrivePermissionVerifier = verifyGoogleDriveFileAccess) {
    this.verifyAccess = verifyAccess;
  }

  getActiveRoomCount(): number {
    return this.rooms.size;
  }

  private getOrCreateRoom(roomId: string): ActiveRoom {
    let room = this.rooms.get(roomId);
    if (!room) {
      room = { doc: new Y.Doc(), peers: new Set() };
      this.rooms.set(roomId, room);
    }
    return room;
  }

  private cleanupRoomIfEmpty(roomId: string): void {
    const room = this.rooms.get(roomId);
    if (room && room.peers.size === 0) {
      room.doc.destroy();
      this.rooms.delete(roomId);
    }
  }

  async authenticatePeer(
    roomId: string,
    senderId: string,
    token: string,
    socket: PeerSocketLike,
  ): Promise<RoomPeer | null> {
    const perm = await this.verifyAccess(roomId, token).catch(() => ({
      allowed: false,
      canEdit: false,
    }));

    if (!perm.allowed) {
      socket.send(
        JSON.stringify({
          type: 'error',
          roomId,
          senderId: 'server',
          reason: 'Acesso negado ao arquivo no Google Drive.',
        } satisfies CollabServerMessage),
      );
      socket.close(4403, 'Forbidden');
      return null;
    }

    const room = this.getOrCreateRoom(roomId);
    const peer: RoomPeer = { socket, senderId, canEdit: perm.canEdit };
    room.peers.add(peer);

    socket.send(
      JSON.stringify({
        type: 'auth-ok',
        roomId,
        senderId: 'server',
        canEdit: perm.canEdit,
      } satisfies CollabServerMessage),
    );

    // Envia o estado atual em memória da sala (se já houver edições em andamento)
    const stateUpdate = Y.encodeStateAsUpdate(room.doc);
    if (stateUpdate.byteLength > 2) {
      socket.send(
        JSON.stringify({
          type: 'yjs-update',
          roomId,
          senderId: 'server',
          updateBase64: Buffer.from(stateUpdate).toString('base64'),
        } satisfies CollabServerMessage),
      );
    }

    return peer;
  }

  handleMessage(roomId: string, peer: RoomPeer, rawData: string): void {
    const room = this.rooms.get(roomId);
    if (!room) return;

    let msg: CollabServerMessage;
    try {
      msg = JSON.parse(rawData) as CollabServerMessage;
    } catch {
      return;
    }

    if (msg.type === 'yjs-update') {
      // Usuários somente leitura recebem atualizações, mas nunca podem gravar na sala (RDJ-03.12 Cenário 3)
      if (!peer.canEdit || !msg.updateBase64) return;
      try {
        const bytes = new Uint8Array(Buffer.from(msg.updateBase64, 'base64'));
        Y.applyUpdate(room.doc, bytes);
      } catch {
        return;
      }
      this.broadcast(room, peer, rawData);
      return;
    }

    if (msg.type === 'awareness' || msg.type === 'request-state') {
      this.broadcast(room, peer, rawData);
    }
  }

  removePeer(roomId: string, peer: RoomPeer): void {
    const room = this.rooms.get(roomId);
    if (!room) return;
    room.peers.delete(peer);
    const leaveMsg = JSON.stringify({
      type: 'leave',
      roomId,
      senderId: peer.senderId,
    } satisfies CollabServerMessage);
    this.broadcast(room, peer, leaveMsg);
    this.cleanupRoomIfEmpty(roomId);
  }

  private broadcast(room: ActiveRoom, sender: RoomPeer, rawData: string): void {
    for (const other of room.peers) {
      if (other !== sender) {
        try {
          other.socket.send(rawData);
        } catch {
          // Ignora peer desconectado
        }
      }
    }
  }
}
