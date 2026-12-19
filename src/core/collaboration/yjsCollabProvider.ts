// =====================================================================
// RedijaApp — Cliente Colaborativo em Tempo Real (Yjs + WebSocket / BroadcastChannel)
// =====================================================================
//
// Substitui o antigo `RealtimeCollabManager` (PeerJS / WebRTC):
// - Conecta ao servidor efêmero em memória `redija-collab` (`VITE_COLLAB_WS_URL`) quando configurado,
//   autenticando via token OAuth do Google Drive (o servidor valida permissão no arquivo).
// - Quando `VITE_COLLAB_WS_URL` não está configurado, o transporte remoto fica desabilitado
//   (modo assíncrono via Drive + `BroadcastChannel` local entre abas do mesmo navegador).
// - Reconexão exponencial automática com re-sincronização completa do estado Yjs.

import { base64ToUint8, uint8ToBase64 } from './yjsDocument';

export interface CollaboratorPresence {
  peerId: string;
  name: string;
  email: string;
  picture?: string;
  color: string;
  activeBlockId?: string;
  canEdit?: boolean;
  lastActive: number;
}

export type RealtimeConnectionStatus = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'offline';

export interface YjsCollabClientOptions {
  roomId: string;
  user: {
    name: string;
    email: string;
    picture?: string;
  };
  canEdit: boolean;
  getAccessToken: () => Promise<string | null>;
  getLocalState: () => { base64: string; assets: Record<string, string> } | null;
  onRemoteUpdate: (update: Uint8Array, assets?: Record<string, string>) => void;
  onPresenceChange: (peers: CollaboratorPresence[]) => void;
  onStatusChange?: (status: RealtimeConnectionStatus) => void;
  /** URL base do servidor WebSocket (`wss://collab.redija.com.br`). Opcional. */
  wsBaseUrl?: string;
}

const PRESENCE_COLORS = [
  '#2563eb', // Blue
  '#059669', // Emerald
  '#d97706', // Amber
  '#9333ea', // Purple
  '#e11d48', // Rose
  '#0891b2', // Cyan
];

type WireMessage =
  | { type: 'auth'; senderId: string; token: string }
  | { type: 'yjs-update'; senderId: string; updateBase64: string; assets?: Record<string, string> }
  | { type: 'sync-request'; senderId: string }
  | { type: 'presence'; senderId: string; payload: CollaboratorPresence }
  | { type: 'leave'; senderId: string }
  | { type: 'auth-ok'; canEdit: boolean; role: string }
  | { type: 'error'; code: string; message: string };

export function resolveCollabWsBaseUrl(explicit?: string): string | null {
  if (explicit && explicit.trim()) return explicit.trim().replace(/\/+$/, '');
  const envUrl = (import.meta as unknown as { env?: Record<string, string | undefined> }).env
    ?.VITE_COLLAB_WS_URL;
  if (envUrl && envUrl.trim()) {
    return envUrl.trim().replace(/\/+$/, '');
  }
  return null;
}

/**
 * Indica se o servidor WebSocket de colaboração em tempo real está habilitado neste ambiente.
 */
export function isRealtimeWsEnabled(): boolean {
  return resolveCollabWsBaseUrl() !== null;
}

export class YjsCollabClient {
  private readonly options: YjsCollabClientOptions;
  private readonly senderId: string;
  private readonly userColor: string;
  private readonly wsBaseUrl: string | null;
  private ws: WebSocket | null = null;
  private channel: BroadcastChannel | null = null;
  private destroyed = false;
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private peers = new Map<string, CollaboratorPresence>();
  private activeBlockId: string | undefined;
  private canEdit: boolean;

  constructor(options: YjsCollabClientOptions) {
    this.options = options;
    this.canEdit = options.canEdit;
    this.wsBaseUrl = resolveCollabWsBaseUrl(options.wsBaseUrl);
    this.senderId = `${options.user.email.replace(/[^a-zA-Z0-9]/g, '')}_${Math.random()
      .toString(36)
      .slice(2, 8)}`;
    let hash = 0;
    for (let i = 0; i < options.user.email.length; i++) {
      hash = options.user.email.charCodeAt(i) + ((hash << 5) - hash);
    }
    this.userColor = PRESENCE_COLORS[Math.abs(hash) % PRESENCE_COLORS.length];
  }

  public start(): void {
    if (this.destroyed) return;

    // 1. BroadcastChannel local (funciona offline e entre abas do mesmo navegador)
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        this.channel = new BroadcastChannel(`redija_yjs_collab_${this.options.roomId}`);
        this.channel.onmessage = (event: MessageEvent<WireMessage>) => {
          this.handleWireMessage(event.data);
        };
        this.postLocal({ type: 'sync-request', senderId: this.senderId });
        this.postLocal({
          type: 'presence',
          senderId: this.senderId,
          payload: this.buildLocalPresence(),
        });
      } catch {
        this.channel = null;
      }
    }

    // 2. WebSocket efêmero `redija-collab` (somente quando VITE_COLLAB_WS_URL está configurado)
    if (this.wsBaseUrl) {
      void this.connectWebSocket();
    } else {
      this.options.onStatusChange?.('idle');
    }

    // Heartbeat de presença e limpeza de peers inativos
    this.heartbeatTimer = setInterval(() => {
      if (this.destroyed) return;
      this.broadcastPresence();
      const now = Date.now();
      let changed = false;
      for (const [id, peer] of this.peers.entries()) {
        if (now - peer.lastActive > 25000) {
          this.peers.delete(id);
          changed = true;
        }
      }
      if (changed) this.emitPresence();
    }, 8000);
  }

  private async connectWebSocket(): Promise<void> {
    if (this.destroyed || !this.wsBaseUrl || typeof WebSocket === 'undefined') return;
    const token = await this.options.getAccessToken();
    if (!token || token.startsWith('mock_dev_token') || this.destroyed) {
      this.options.onStatusChange?.('idle');
      return;
    }

    this.options.onStatusChange?.(this.reconnectAttempts > 0 ? 'reconnecting' : 'connecting');

    try {
      const wsUrl = `${this.wsBaseUrl}/collab/${encodeURIComponent(this.options.roomId)}`;
      const ws = new WebSocket(wsUrl);
      this.ws = ws;

      ws.onopen = () => {
        if (this.destroyed || this.ws !== ws) return;
        this.reconnectAttempts = 0;
        this.sendWs({
          type: 'auth',
          senderId: this.senderId,
          token,
        });
      };

      ws.onmessage = (event) => {
        if (this.destroyed) return;
        try {
          const parsed = JSON.parse(String(event.data)) as WireMessage;
          this.handleWireMessage(parsed);
        } catch {
          // Ignora frame malformado
        }
      };

      ws.onclose = (event) => {
        if (this.ws === ws) this.ws = null;
        if (this.destroyed) return;
        // 4401 / 4403: acesso negado/revogado — não tenta reconectar em loop
        if (event.code === 4401 || event.code === 4403) {
          this.options.onStatusChange?.('offline');
          return;
        }
        this.options.onStatusChange?.('reconnecting');
        this.scheduleReconnect();
      };

      ws.onerror = () => {
        // O encerramento subsequente disparará `onclose` + backoff exponencial
      };
    } catch {
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect(): void {
    if (this.destroyed || !this.wsBaseUrl) return;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    const delay = Math.min(30000, 1000 * Math.pow(2, this.reconnectAttempts));
    this.reconnectAttempts += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connectWebSocket();
    }, delay);
  }

  private handleWireMessage(msg: WireMessage): void {
    if (!msg || typeof msg !== 'object') return;
    if ('senderId' in msg && msg.senderId === this.senderId) return;

    switch (msg.type) {
      case 'auth-ok': {
        this.canEdit = msg.canEdit;
        this.options.onStatusChange?.('connected');
        this.sendWs({ type: 'sync-request', senderId: this.senderId });
        this.broadcastPresence();
        const local = this.options.getLocalState();
        if (local && this.canEdit) {
          this.sendWs({
            type: 'yjs-update',
            senderId: this.senderId,
            updateBase64: local.base64,
            assets: local.assets,
          });
        }
        break;
      }
      case 'yjs-update': {
        try {
          const bytes = base64ToUint8(msg.updateBase64);
          if (bytes.byteLength > 0) {
            this.options.onRemoteUpdate(bytes, msg.assets);
          }
        } catch {
          // Ignora update corrompido
        }
        break;
      }
      case 'sync-request': {
        const local = this.options.getLocalState();
        if (local) {
          const reply: WireMessage = {
            type: 'yjs-update',
            senderId: this.senderId,
            updateBase64: local.base64,
            assets: local.assets,
          };
          this.postLocal(reply);
          this.sendWs(reply);
        }
        this.broadcastPresence();
        break;
      }
      case 'presence': {
        this.peers.set(msg.senderId, {
          ...msg.payload,
          lastActive: Date.now(),
        });
        this.emitPresence();
        break;
      }
      case 'leave': {
        if (this.peers.delete(msg.senderId)) {
          this.emitPresence();
        }
        break;
      }
      case 'error': {
        if (msg.code === 'READ_ONLY') {
          this.canEdit = false;
        }
        break;
      }
    }
  }

  private buildLocalPresence(): CollaboratorPresence {
    return {
      peerId: this.senderId,
      name: this.options.user.name,
      email: this.options.user.email,
      picture: this.options.user.picture,
      color: this.userColor,
      activeBlockId: this.activeBlockId,
      canEdit: this.canEdit,
      lastActive: Date.now(),
    };
  }

  private postLocal(msg: WireMessage): void {
    try {
      this.channel?.postMessage(msg);
    } catch {
      // Canal encerrado
    }
  }

  private sendWs(msg: WireMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(JSON.stringify(msg));
      } catch {
        // Ignora erro transitório de envio
      }
    }
  }

  private broadcastPresence(): void {
    const msg: WireMessage = {
      type: 'presence',
      senderId: this.senderId,
      payload: this.buildLocalPresence(),
    };
    this.postLocal(msg);
    this.sendWs(msg);
  }

  private emitPresence(): void {
    this.options.onPresenceChange(Array.from(this.peers.values()));
  }

  public updateCursor(blockId: string): void {
    this.activeBlockId = blockId;
    this.broadcastPresence();
  }

  public broadcastYjsUpdate(update: Uint8Array, assets?: Record<string, string>): void {
    if (this.destroyed || !this.canEdit || update.byteLength === 0) return;
    const msg: WireMessage = {
      type: 'yjs-update',
      senderId: this.senderId,
      updateBase64: uint8ToBase64(update),
      ...(assets && Object.keys(assets).length > 0 ? { assets } : {}),
    };
    this.postLocal(msg);
    this.sendWs(msg);
  }

  public destroy(): void {
    this.destroyed = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    const leave: WireMessage = { type: 'leave', senderId: this.senderId };
    this.postLocal(leave);
    this.sendWs(leave);
    try {
      this.channel?.close();
    } catch {
      // ignora
    }
    this.channel = null;
    try {
      this.ws?.close(1000, 'Client closed');
    } catch {
      // ignora
    }
    this.ws = null;
    this.peers.clear();
  }
}
