// =====================================================================
// RedijaApp — Núcleo do Servidor Efêmero de Colaboração em Tempo Real (RDJ-03.12)
// =====================================================================
//
// Invariantes de segurança e privacidade (Privacy by Design / BYOS):
// 1. NENHUM conteúdo de documento, Y.Doc ou token OAuth é gravado em disco ou banco de dados.
//    As salas existem exclusivamente em memória RAM e são destruídas (`room.ydoc.destroy()`)
//    assim que o último participante desconecta.
// 2. NENHUMA atualização é retransmitida antes da autenticação via Google Drive API v3:
//    - 401/403/404 -> conexão encerrada imediatamente (4403).
//    - `capabilities.canEdit === false` -> peer aceito somente como leitor; qualquer
//      `yjs-update` enviado por um leitor é rejeitado com `READ_ONLY`.
// 3. Limite estrito de tamanho por mensagem (`maxMessageBytes`, padrão 2 MB) para proteção
//    contra abuso de memória/DoS.
// 4. Revalidação periódica das permissões no Google Drive: se o proprietário revogar o acesso
//    enquanto o peer está conectado, a conexão é encerrada (4403); se rebaixar para leitor,
//    `canEdit` é rebaixado imediatamente em memória.

import * as Y from 'yjs';

export const DEFAULT_MAX_MESSAGE_BYTES = 2 * 1024 * 1024; // 2 MB
export const DEFAULT_REVALIDATE_INTERVAL_MS = 5 * 60 * 1000; // 5 min

export interface DrivePermissionCheckResult {
  allowed: boolean;
  canEdit: boolean;
  role: 'owner' | 'writer' | 'reader' | 'none';
}

export type DrivePermissionVerifier = (
  fileId: string,
  accessToken: string,
) => Promise<DrivePermissionCheckResult>;

export interface CollabSocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

export type CollabServerMessage =
  | { type: 'auth'; senderId: string; token: string }
  | { type: 'yjs-update'; senderId: string; updateBase64: string; assets?: Record<string, string> }
  | { type: 'sync-request'; senderId: string }
  | { type: 'presence'; senderId: string; payload: Record<string, unknown> }
  | { type: 'leave'; senderId: string };

interface ConnectedPeer {
  senderId: string;
  socket: CollabSocketLike;
  canEdit: boolean;
  role: 'owner' | 'writer' | 'reader';
  accessToken: string;
}

interface CollabRoom {
  roomId: string;
  ydoc: Y.Doc;
  peers: Set<ConnectedPeer>;
}

export interface InMemoryCollabHubOptions {
  maxMessageBytes?: number;
}

export async function verifyDriveAccessWithGoogle(
  fileId: string,
  accessToken: string,
): Promise<DrivePermissionCheckResult> {
  if (!fileId || !accessToken) {
    return { allowed: false, canEdit: false, role: 'none' };
  }
  const fields = encodeURIComponent('id,ownedByMe,capabilities(canEdit)');
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=${fields}`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  );
  if (!res.ok) {
    return { allowed: false, canEdit: false, role: 'none' };
  }
  const data = (await res.json()) as {
    id?: string;
    ownedByMe?: boolean;
    capabilities?: { canEdit?: boolean };
  };
  const canEdit = data.capabilities?.canEdit !== false;
  const role: 'owner' | 'writer' | 'reader' = data.ownedByMe
    ? 'owner'
    : canEdit
      ? 'writer'
      : 'reader';
  return { allowed: true, canEdit, role };
}

function uint8ToBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64');
}

function base64ToUint8(b64: string): Uint8Array {
  return new Uint8Array(Buffer.from(b64, 'base64'));
}

export class InMemoryCollabHub {
  private readonly rooms = new Map<string, CollabRoom>();
  private readonly verifyPermission: DrivePermissionVerifier;
  private readonly maxMessageBytes: number;

  constructor(
    verifyPermission: DrivePermissionVerifier = verifyDriveAccessWithGoogle,
    options: InMemoryCollabHubOptions = {},
  ) {
    this.verifyPermission = verifyPermission;
    this.maxMessageBytes = options.maxMessageBytes ?? DEFAULT_MAX_MESSAGE_BYTES;
  }

  public getActiveRoomCount(): number {
    return this.rooms.size;
  }

  public hasRoom(roomId: string): boolean {
    return this.rooms.has(roomId);
  }

  public getRoomPeerCount(roomId: string): number {
    return this.rooms.get(roomId)?.peers.size ?? 0;
  }

  private getOrCreateRoom(roomId: string): CollabRoom {
    let room = this.rooms.get(roomId);
    if (!room) {
      room = {
        roomId,
        ydoc: new Y.Doc(),
        peers: new Set(),
      };
      this.rooms.set(roomId, room);
    }
    return room;
  }

  public async authenticatePeer(
    roomId: string,
    senderId: string,
    accessToken: string,
    socket: CollabSocketLike,
  ): Promise<ConnectedPeer | null> {
    const check = await this.verifyPermission(roomId, accessToken);
    if (!check.allowed || check.role === 'none') {
      socket.send(
        JSON.stringify({
          type: 'error',
          code: 'FORBIDDEN',
          message: 'Acesso negado ao documento no Google Drive.',
        }),
      );
      socket.close(4403, 'Forbidden');
      return null;
    }

    const room = this.getOrCreateRoom(roomId);
    const peer: ConnectedPeer = {
      senderId,
      socket,
      canEdit: check.canEdit,
      role: check.role,
      accessToken,
    };
    room.peers.add(peer);

    socket.send(
      JSON.stringify({
        type: 'auth-ok',
        canEdit: check.canEdit,
        role: check.role,
      }),
    );

    // Envia imediatamente o estado consolidado em memória da sala (se já houver edições)
    const state = Y.encodeStateAsUpdate(room.ydoc);
    if (state.byteLength > 2) {
      socket.send(
        JSON.stringify({
          type: 'yjs-update',
          senderId: '__server__',
          updateBase64: uint8ToBase64(state),
        }),
      );
    }

    return peer;
  }

  public handleMessage(roomId: string, peer: ConnectedPeer, rawJson: string): void {
    const room = this.rooms.get(roomId);
    if (!room || !room.peers.has(peer)) return;

    if (Buffer.byteLength(rawJson, 'utf8') > this.maxMessageBytes) {
      peer.socket.send(
        JSON.stringify({
          type: 'error',
          code: 'PAYLOAD_TOO_LARGE',
          message: `Mensagem excede o limite máximo permitido (${this.maxMessageBytes} bytes).`,
        }),
      );
      return;
    }

    let msg: CollabServerMessage;
    try {
      msg = JSON.parse(rawJson) as CollabServerMessage;
    } catch {
      return;
    }

    if ('senderId' in msg && msg.senderId !== peer.senderId) {
      peer.socket.send(
        JSON.stringify({
          type: 'error',
          code: 'INVALID_SENDER',
          message: 'Identificador de remetente inválido para esta sessão.',
        }),
      );
      return;
    }

    if (msg.type === 'yjs-update') {
      if (!peer.canEdit) {
        peer.socket.send(
          JSON.stringify({
            type: 'error',
            code: 'READ_ONLY',
            message: 'Permissão somente leitura: alterações não são aceitas.',
          }),
        );
        return;
      }

      try {
        const update = base64ToUint8(msg.updateBase64);
        if (update.byteLength > 0) {
          Y.applyUpdate(room.ydoc, update);
        }
      } catch {
        return;
      }

      this.broadcastToOthers(room, peer, rawJson);
      return;
    }

    if (msg.type === 'sync-request') {
      const state = Y.encodeStateAsUpdate(room.ydoc);
      if (state.byteLength > 2) {
        peer.socket.send(
          JSON.stringify({
            type: 'yjs-update',
            senderId: '__server__',
            updateBase64: uint8ToBase64(state),
          }),
        );
      }
      this.broadcastToOthers(room, peer, rawJson);
      return;
    }

    if (msg.type === 'presence' || msg.type === 'leave') {
      this.broadcastToOthers(room, peer, rawJson);
    }
  }

  /**
   * Revalida as permissões de todos os peers conectados nas salas ativas.
   * Desconecta (4403) peers cujo acesso foi revogado no Google Drive e rebaixa
   * imediatamente peers que passaram a ser somente leitura.
   */
  public async revalidateAllPeers(): Promise<void> {
    const entries: Array<{ roomId: string; peer: ConnectedPeer }> = [];
    for (const [roomId, room] of Array.from(this.rooms.entries())) {
      for (const peer of Array.from(room.peers)) {
        entries.push({ roomId, peer });
      }
    }
    if (entries.length === 0) return;

    const permissionCache = new Map<string, Promise<DrivePermissionCheckResult>>();
    const checkWithDedupe = (roomId: string, token: string): Promise<DrivePermissionCheckResult> => {
      const key = `${roomId}:${token}`;
      let pending = permissionCache.get(key);
      if (!pending) {
        pending = this.verifyPermission(roomId, token);
        permissionCache.set(key, pending);
      }
      return pending;
    };

    const MAX_CONCURRENCY = 10;
    let cursor = 0;
    const worker = async () => {
      while (cursor < entries.length) {
        const current = entries[cursor++];
        if (!current) break;
        const { roomId, peer } = current;
        try {
          const check = await checkWithDedupe(roomId, peer.accessToken);
          if (!check.allowed || check.role === 'none') {
            peer.socket.send(
              JSON.stringify({
                type: 'error',
                code: 'PERMISSION_REVOKED',
                message: 'Seu acesso a este documento no Google Drive foi revogado.',
              }),
            );
            peer.socket.close(4403, 'Permission revoked');
            this.removePeer(roomId, peer);
          } else if (peer.canEdit && !check.canEdit) {
            peer.canEdit = false;
            peer.role = 'reader';
            peer.socket.send(
              JSON.stringify({
                type: 'error',
                code: 'READ_ONLY',
                message: 'Sua permissão foi alterada para somente leitura.',
              }),
            );
          } else {
            peer.canEdit = check.canEdit;
            peer.role = check.role;
          }
        } catch {
          // Erro transitório de rede com o Google: mantém conexão até próxima rodada
        }
      }
    };

    const workerCount = Math.min(MAX_CONCURRENCY, entries.length);
    await Promise.all(Array.from({ length: workerCount }, () => worker()));
  }

  private broadcastToOthers(room: CollabRoom, sender: ConnectedPeer, payload: string): void {
    for (const other of room.peers) {
      if (other === sender) continue;
      if (other.socket.readyState === 1) {
        other.socket.send(payload);
      }
    }
  }

  public removePeer(roomId: string, peer: ConnectedPeer): void {
    const room = this.rooms.get(roomId);
    if (!room) return;
    room.peers.delete(peer);
    this.broadcastToOthers(room, peer, JSON.stringify({ type: 'leave', senderId: peer.senderId }));

    // Quando o último participante sai, destrói o Y.Doc e apaga a sala da memória RAM
    if (room.peers.size === 0) {
      room.ydoc.destroy();
      this.rooms.delete(roomId);
    }
  }
}
