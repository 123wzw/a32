import * as Y from 'yjs';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';

export interface SnapshotInfo {
  version: number;
  timestamp: Date;
  stateVector: Uint8Array;
  snapshot: Uint8Array;
  clientId?: string;
  description?: string;
}

export class DocumentManager {
  private documents: Map<string, Y.Doc> = new Map();
  private documentCallbacks: Map<string, Set<(update: Uint8Array) => void>> = new Map();
  private documentVersions: Map<string, number> = new Map();

  getOrCreateDocument(docId: string): Y.Doc {
    let doc = this.documents.get(docId);
    if (!doc) {
      doc = new Y.Doc();
      this.documents.set(docId, doc);
      this.documentCallbacks.set(docId, new Set());
      this.documentVersions.set(docId, 0);
      
      doc.on('update', (update: Uint8Array) => {
        const callbacks = this.documentCallbacks.get(docId);
        if (callbacks) {
          callbacks.forEach(cb => cb(update));
        }
      });
    }
    return doc;
  }

  getDocument(docId: string): Y.Doc | undefined {
    return this.documents.get(docId);
  }

  hasDocument(docId: string): boolean {
    return this.documents.has(docId);
  }

  applyUpdate(docId: string, update: Uint8Array): void {
    const doc = this.getOrCreateDocument(docId);
    Y.applyUpdate(doc, update);
  }

  getDocumentState(docId: string): Uint8Array {
    const doc = this.getOrCreateDocument(docId);
    return Y.encodeStateAsUpdate(doc);
  }

  getStateVector(docId: string): Uint8Array {
    const doc = this.getOrCreateDocument(docId);
    return Y.encodeStateVector(doc);
  }

  loadDocumentState(docId: string, state: Uint8Array): void {
    const doc = this.getOrCreateDocument(docId);
    Y.applyUpdate(doc, state);
  }

  onUpdate(docId: string, callback: (update: Uint8Array) => void): void {
    const callbacks = this.documentCallbacks.get(docId);
    if (callbacks) {
      callbacks.add(callback);
    }
  }

  offUpdate(docId: string, callback: (update: Uint8Array) => void): void {
    const callbacks = this.documentCallbacks.get(docId);
    if (callbacks) {
      callbacks.delete(callback);
    }
  }

  getAllDocumentIds(): string[] {
    return Array.from(this.documents.keys());
  }

  getNextVersion(docId: string): number {
    const current = this.documentVersions.get(docId) || 0;
    const next = current + 1;
    this.documentVersions.set(docId, next);
    return next;
  }

  getCurrentVersion(docId: string): number {
    return this.documentVersions.get(docId) || 0;
  }

  createSnapshot(docId: string, description?: string, clientId?: string): SnapshotInfo {
    const doc = this.getOrCreateDocument(docId);
    const version = this.getNextVersion(docId);
    
    return {
      version,
      timestamp: new Date(),
      stateVector: Y.encodeStateVector(doc),
      snapshot: Y.encodeStateAsUpdate(doc),
      clientId,
      description
    };
  }

  restoreSnapshot(docId: string, snapshot: Uint8Array): void {
    const doc = this.documents.get(docId);
    if (doc) {
      doc.destroy();
    }
    
    const newDoc = new Y.Doc();
    Y.applyUpdate(newDoc, snapshot);
    
    this.documents.set(docId, newDoc);
    
    const callbacks = this.documentCallbacks.get(docId);
    if (callbacks) {
      newDoc.on('update', (update: Uint8Array) => {
        callbacks.forEach(cb => cb(update));
      });
    }
    
    callbacks?.forEach(cb => cb(snapshot));
  }

  closeDocument(docId: string): void {
    const doc = this.documents.get(docId);
    if (doc) {
      doc.destroy();
      this.documents.delete(docId);
      this.documentCallbacks.delete(docId);
      this.documentVersions.delete(docId);
    }
  }
}
