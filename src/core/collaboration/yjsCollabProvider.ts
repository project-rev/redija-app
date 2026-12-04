// =====================================================================
// RedijaApp — Provedor de Colaboração em Tempo Real (WebSocket + Awareness) (RDJ-03.6 / RDJ-03.12)
// =====================================================================
//
// Substitui integralmente o antigo PeerJS P2P:
// - Conecta via HTTPS/WSS padrão ao serviço `redija-collab` autenticado pelo token Google Drive,
//   funcionando em qualquer rede (4G, universidade, firewall corporativo) e suportando > 5 pessoas.
// - Inclui canal local `BroadcastChannel` para sincronia instantânea entre abas do mesmo navegador.
// - Quando o servidor de tempo real está indisponível, sinaliza `status = 'offline'` para que o
//   app avise o usuário e continue salvando/mesclando normalmente pelo Google Drive (RDJ-03.5).

import { base64ToUint8, uint8ToBase64 } from './yjsDocument';

export interface CollaboratorPresence {
  peerId: string;
  user: {
    name: string;
    email: string;
    picture?: string;
    color: string;
  };
  activeBlockId?: string | null;
  cursorOffset?: number | null;
  lastSeen: number;
}

export type RealtimeConnectionStatus = 'idle' | 'connecting' | 'connected' | 'offline' | 'denied';

const COLLABORATOR_PALETTE = [
  '#059669',
  '#2563eb',
  '#d97706',
  '#7c3aed',
  '#db2777',
  '#0891b2',
  '#ea580c',
  '#4f46e5',
];

export function pickCollaboratorColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return COLLABORATOR_PALETTE[hash % COLLABORATOR_PALETTE.length];
}

export function getCollabWsBaseUrl(): string | null {
  const configured = import.meta.env.VITE_COLLAB_WS_URL as string | undefined;
  if (configured && configured.trim()) {
    return configured.trim().replace(/\/+$/, '');
  }
  return null;
}

export interface CollabWireMessage {
  type: 'auth' | 'yjs-update' | 'awareness' | 'leave' | 'request-state' | 'auth-ok' | 'error';
  roomId: string;
  senderId: string;
  token?: string;
  canEdit?: boolean;
  updateBase64?: string;
  assets?: Record<string, string>;
  presence?: CollaboratorPresence;
  reason?: string;
}

export interface YjsCollabClientOptions {
  roomId: string;
  user: { name: string; email: string; picture?: string };
  canEdit: boolean;
  getAccessToken: () => Promise<string | null>;
  getLocalState: () => { base64: string; assets: Record<string, string> } | null;
  onRemoteUpdate: (update: Uint8Array, assets?: Record<string, string>) => void;
  onPresenceChange: (collaborators: CollaboratorPresence[]) => void;
  onStatusChange: (status: RealtimeConnectionStatus) => void;
}

export class YjsCollabClient {
  private readonly clientId = `col_${crypto.randomUUID()}`;
  private readonly opts: YjsCollabClientOptions;
  private readonly peers = new Map<string, CollaboratorPresence>();
  private channel: BroadcastChannel | null = null;
  private ws: WebSocket | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pruneTimer: ReturnType<typeof setInterval> | null = null;
  private activeBlockId: string | null = null;
  private cursorOffset: number | null = null;
  private destroyed = false;

  constructor(opts: YjsCollabClientOptions) {
    this.opts = opts;
  }

  private buildSelfPresence(): CollaboratorPresence {
    return {
      peerId: this.clientId,
      user: {
        name: this.opts.user.name,
        email: this.opts.user.email,
        picture: this.opts.user.picture,
        color: pickCollaboratorColor(this.opts.user.email || this.clientId),
      },
      activeBlockId: this.activeBlockId,
      cursorOffset: this.cursorOffset,
      lastSeen: Date.now(),
    };
  }

  private emitPeers(): void {
    const now = Date.now();
    for (const [id, p] of this.peers.entries()) {
      if (now - p.lastSeen > 35_000) {
        this.peers.delete(id);
      }
    }
    this.opts.onPresenceChange(Array.from(this.peers.values()));
  }

  private handleIncomingMessage(msg: CollabWireMessage): void {
    if (!msg || msg.senderId === this.clientId || msg.roomId !== this.opts.roomId) return;

    if (msg.type === 'awareness' && msg.presence) {
      this.peers.set(msg.senderId, { ...msg.presence, lastSeen: Date.now() });
      this.emitPeers();
      return;
    }

    if (msg.type === 'leave') {
      this.peers.delete(msg.senderId);
      this.emitPeers();
      return;
    }

    if (msg.type === 'request-state') {
      this.broadcastAwareness();
      const local = this.opts.getLocalState();
      if (local && this.opts.canEdit) {
        this.sendWire({
          type: 'yjs-update',
          roomId: this.opts.roomId,
          senderId: this.clientId,
          updateBase64: local.base64,
          assets: local.assets,
        });
      }
      return;
    }

    if (msg.type === 'yjs-update' && msg.updateBase64) {
      try {
        const bytes = base64ToUint8(msg.updateBase64);
        if (bytes.byteLength > 0) {
          this.opts.onRemoteUpdate(bytes, msg.assets);
        }
      } catch {
        // Ignora frame inválido
      }
    }
  }

  private sendWire(msg: CollabWireMessage): void {
    try {
      this.channel?.postMessage(msg);
    } catch {
      // Ignora falha de BroadcastChannel
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(JSON.stringify(msg));
      } catch {
        // Ignora falha de socket
      }
    }
  }

  start(): void {
    if (this.destroyed) return;

    // 1. Sincronização local imediata entre abas do mesmo navegador
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        this.channel = new BroadcastChannel(`redija:yjs-room:${this.opts.roomId}`);
        this.channel.onmessage = (ev: MessageEvent<CollabWireMessage>) => {
          this.handleIncomingMessage(ev.data);
        };
      } catch {
        this.channel = null;
      }
    }

    this.pruneTimer = setInterval(() => this.emitPeers(), 10_000);

    const wsBase = getCollabWsBaseUrl();
    if (!wsBase) {
      this.opts.onStatusChange('idle');
      this.sendWire({
        type: 'request-state',
        roomId: this.opts.roomId,
        senderId: this.clientId,
      });
      this.broadcastAwareness();
      return;
    }

    void this.connectWebSocket(wsBase);
  }

  private async connectWebSocket(wsBase: string): Promise<void> {
    if (this.destroyed) return;
    this.opts.onStatusChange('connecting');

    const token = await this.opts.getAccessToken().catch(() => null);
    if (this.destroyed) return;
    if (!token || token.startsWith('mock_dev_token')) {
      this.opts.onStatusChange('idle');
      return;
    }

    try {
      const wsUrl = `${wsBase}/collab/${encodeURIComponent(this.opts.roomId)}`;
      const socket = new WebSocket(wsUrl);
      this.ws = socket;

      socket.onopen = () => {
        if (this.destroyed) {
          socket.close();
          return;
        }
        // Autentica com o token Google OAuth do próprio usuário (validado contra Drive API no servidor)
        socket.send(
          JSON.stringify({
            type: 'auth',
            roomId: this.opts.roomId,
            senderId: this.clientId,
            token,
          } satisfies CollabWireMessage),
        );
      };

      socket.onmessage = (event) => {
        try {
          const msg = JSON.parse(String(event.data)) as CollabWireMessage;
          if (msg.type === 'auth-ok') {
            this.opts.onStatusChange('connected');
            this.broadcastAwareness();
            const local = this.opts.getLocalState();
            if (local && msg.canEdit !== false && this.opts.canEdit) {
              this.sendWire({
                type: 'yjs-update',
                roomId: this.opts.roomId,
                senderId: this.clientId,
                updateBase64: local.base64,
                assets: local.assets,
              });
            }
            return;
          }
          this.handleIncomingMessage(msg);
        } catch {
          // Ignora frame malformado
        }
      };

      socket.onclose = (ev) => {
        this.ws = null;
        if (this.destroyed) return;
        if (ev.code === 4403 || ev.code === 4401) {
          this.opts.onStatusChange('denied');
          return;
        }
        this.opts.onStatusChange('offline');
        this.reconnectTimer = setTimeout(() => {
          void this.connectWebSocket(wsBase);
        }, 5_000);
      };

      socket.onerror = () => {
        // `onclose` tratará o status e reconexão
      };
    } catch {
      this.opts.onStatusChange('offline');
    }
  }

  broadcastAwareness(): void {
    if (this.destroyed) return;
    this.sendWire({
      type: 'awareness',
      roomId: this.opts.roomId,
      senderId: this.clientId,
      presence: this.buildSelfPresence(),
    });
  }

  updateCursor(blockId: string | null, cursorOffset: number | null = null): void {
    this.activeBlockId = blockId;
    this.cursorOffset = cursorOffset;
    this.broadcastAwareness();
  }

  broadcastYjsUpdate(update: Uint8Array, assets?: Record<string, string>): void {
    if (this.destroyed || !this.opts.canEdit) return;
    this.sendWire({
      type: 'yjs-update',
      roomId: this.opts.roomId,
      senderId: this.clientId,
      updateBase64: uint8ToBase64(update),
      assets,
    });
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.sendWire({
      type: 'leave',
      roomId: this.opts.roomId,
      senderId: this.clientId,
    });
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.pruneTimer) clearInterval(this.pruneTimer);
    this.channel?.close();
    this.ws?.close();
    this.peers.clear();
  }
}
