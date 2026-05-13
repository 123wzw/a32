import { WebSocketServer, WebSocket } from 'ws';
import { Server as HttpServer } from 'http';
import { DocumentManager } from './DocumentManager';

interface ClientMessage {
  type: string;
  docId: string;
  data?: string;
}

interface ConnectedClient {
  ws: WebSocket;
  docId: string;
  broadcastUpdate?: (update: Uint8Array) => void;
}

export class YjsWebSocketServer {
  private wss: WebSocketServer;
  private documentManager: DocumentManager;
  private clients: Set<ConnectedClient> = new Set();
  private docClients: Map<string, Set<ConnectedClient>> = new Map();

  constructor(server: HttpServer, documentManager: DocumentManager) {
    this.wss = new WebSocketServer({ server, path: '/ws' });
    this.documentManager = documentManager;
    this.setupHandlers();
  }

  private setupHandlers(): void {
    this.wss.on('connection', (ws: WebSocket) => {
      console.log('New client connected');
      const client: ConnectedClient = { ws, docId: '' };
      this.clients.add(client);

      ws.on('message', (message: Buffer) => {
        try {
          const parsed: ClientMessage = JSON.parse(message.toString());
          this.handleMessage(client, parsed);
        } catch (error) {
          console.error('Failed to parse message:', error);
        }
      });

      ws.on('close', () => {
        console.log('Client disconnected');
        this.handleDisconnect(client);
      });

      ws.on('error', (error) => {
        console.error('WebSocket error:', error);
        this.handleDisconnect(client);
      });
    });
  }

  private handleMessage(client: ConnectedClient, message: ClientMessage): void {
    const { type, docId } = message;

    switch (type) {
      case 'sync':
        this.handleSync(client, docId);
        break;
      case 'update':
        this.handleUpdate(client, docId, message.data);
        break;
      default:
        console.warn('Unknown message type:', type);
    }
  }

  private handleSync(client: ConnectedClient, docId: string): void {
    if (client.docId && client.docId !== docId) {
      this.removeClientFromDoc(client, client.docId);
    }

    client.docId = docId;
    this.documentManager.getOrCreateDocument(docId);
    
    this.addClientToDoc(client, docId);

    const stateVector = this.documentManager.getDocumentState(docId);
    client.ws.send(JSON.stringify({
      type: 'sync',
      docId,
      data: Buffer.from(stateVector).toString('base64')
    }));

    const broadcastUpdate = (update: Uint8Array) => {
      if (client.ws.readyState === WebSocket.OPEN && client.docId === docId) {
        client.ws.send(JSON.stringify({
          type: 'update',
          docId,
          data: Buffer.from(update).toString('base64')
        }));
      }
    };

    this.documentManager.onUpdate(docId, broadcastUpdate);
    client.broadcastUpdate = broadcastUpdate;
  }

  private handleUpdate(client: ConnectedClient, docId: string, data?: string): void {
    if (!data) return;
    if (client.docId !== docId) {
      console.warn(`Client tried to update doc ${docId} but is synced to ${client.docId}`);
      return;
    }

    try {
      const update = Buffer.from(data, 'base64');
      this.documentManager.applyUpdate(docId, new Uint8Array(update));
    } catch (error) {
      console.error('Failed to apply update:', error);
    }
  }

  private addClientToDoc(client: ConnectedClient, docId: string): void {
    if (!this.docClients.has(docId)) {
      this.docClients.set(docId, new Set());
    }
    this.docClients.get(docId)!.add(client);
  }

  private removeClientFromDoc(client: ConnectedClient, docId: string): void {
    if (client.broadcastUpdate) {
      this.documentManager.offUpdate(docId, client.broadcastUpdate);
    }
    const clients = this.docClients.get(docId);
    if (clients) {
      clients.delete(client);
      if (clients.size === 0) {
        this.docClients.delete(docId);
      }
    }
  }

  private handleDisconnect(client: ConnectedClient): void {
    if (client.docId) {
      this.removeClientFromDoc(client, client.docId);
    }
    this.clients.delete(client);
  }

  getClientsCount(): number {
    return this.clients.size;
  }

  getClientsForDoc(docId: string): number {
    const clients = this.docClients.get(docId);
    return clients ? clients.size : 0;
  }

  close(): void {
    this.wss.close();
  }
}
