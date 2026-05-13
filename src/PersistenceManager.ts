import { MongoClient, Db, Binary, Collection } from 'mongodb';
import { DocumentManager, SnapshotInfo } from './DocumentManager';

interface DocumentRecord {
  docId: string;
  state: Binary;
  updatedAt: Date;
  createdAt: Date;
}

interface VersionHistoryRecord {
  docId: string;
  version: number;
  timestamp: Date;
  stateVector: Binary;
  snapshot: Binary;
  clientId?: string;
  description?: string;
}

export interface VersionHistoryInfo {
  version: number;
  timestamp: Date;
  clientId?: string;
  description?: string;
}

export class PersistenceManager {
  private mongoClient: MongoClient;
  private db!: Db;
  private documentManager: DocumentManager;
  private saveInterval: number;
  private intervalTimer?: NodeJS.Timeout;
  private isConnected: boolean = false;
  private dbName: string;

  constructor(
    mongoUri: string,
    dbName: string,
    documentManager: DocumentManager,
    saveInterval: number = 30000
  ) {
    this.mongoClient = new MongoClient(mongoUri);
    this.documentManager = documentManager;
    this.saveInterval = saveInterval;
    this.dbName = dbName;
  }

  async connect(): Promise<void> {
    if (this.isConnected) return;
    
    await this.mongoClient.connect();
    this.db = this.mongoClient.db(this.dbName);
    this.isConnected = true;
    console.log('Connected to MongoDB');
    
    await this.setupIndexes();
    this.startAutoSave();
  }

  private async setupIndexes(): Promise<void> {
    const documents = this.getDocumentsCollection();
    const history = this.getHistoryCollection();
    
    await documents.createIndex({ docId: 1 }, { unique: true });
    await documents.createIndex({ updatedAt: 1 });
    
    await history.createIndex({ docId: 1, version: 1 }, { unique: true });
    await history.createIndex({ docId: 1, timestamp: -1 });
  }

  private getDocumentsCollection(): Collection<DocumentRecord> {
    return this.db.collection<DocumentRecord>('documents');
  }

  private getHistoryCollection(): Collection<VersionHistoryRecord> {
    return this.db.collection<VersionHistoryRecord>('document_history');
  }

  async loadDocument(docId: string): Promise<boolean> {
    const collection = this.getDocumentsCollection();
    const record = await collection.findOne({ docId });
    
    if (record && record.state) {
      let stateBuffer: Buffer;
      
      if (record.state instanceof Binary) {
        stateBuffer = record.state.buffer;
      } else if (Buffer.isBuffer(record.state)) {
        stateBuffer = record.state;
      } else if (typeof record.state === 'string') {
        stateBuffer = Buffer.from(record.state, 'base64');
      } else {
        console.error(`Invalid state format for document ${docId}`);
        return false;
      }
      
      const state = new Uint8Array(stateBuffer);
      this.documentManager.loadDocumentState(docId, state);
      console.log(`Loaded document ${docId} from MongoDB (${stateBuffer.length} bytes)`);
      return true;
    }
    
    console.log(`Document ${docId} not found in MongoDB, creating new`);
    return false;
  }

  async saveDocument(docId: string, createSnapshot: boolean = false, description?: string, clientId?: string): Promise<void> {
    const collection = this.getDocumentsCollection();
    const state = this.documentManager.getDocumentState(docId);
    const now = new Date();
    
    const stateBuffer = Buffer.from(state);
    
    await collection.updateOne(
      { docId },
      {
        $set: {
          state: new Binary(stateBuffer),
          updatedAt: now
        },
        $setOnInsert: {
          createdAt: now
        }
      },
      { upsert: true }
    );
    
    console.log(`Saved document ${docId} to MongoDB (${stateBuffer.length} bytes)`);
    
    if (createSnapshot) {
      await this.createVersionSnapshot(docId, description, clientId);
    }
  }

  async createVersionSnapshot(docId: string, description?: string, clientId?: string): Promise<number> {
    const snapshot = this.documentManager.createSnapshot(docId, description, clientId);
    const historyCollection = this.getHistoryCollection();
    
    const record: VersionHistoryRecord = {
      docId,
      version: snapshot.version,
      timestamp: snapshot.timestamp,
      stateVector: new Binary(Buffer.from(snapshot.stateVector)),
      snapshot: new Binary(Buffer.from(snapshot.snapshot)),
      clientId: snapshot.clientId,
      description: snapshot.description
    };
    
    await historyCollection.insertOne(record);
    console.log(`Created version ${snapshot.version} snapshot for document ${docId}`);
    
    return snapshot.version;
  }

  async getVersionHistory(docId: string, limit: number = 50): Promise<VersionHistoryInfo[]> {
    const historyCollection = this.getHistoryCollection();
    
    const records = await historyCollection
      .find({ docId }, { 
        projection: { 
          version: 1, 
          timestamp: 1, 
          clientId: 1, 
          description: 1,
          _id: 0 
        } 
      })
      .sort({ version: -1 })
      .limit(limit)
      .toArray();
    
    return records;
  }

  async getVersionSnapshot(docId: string, version: number): Promise<Uint8Array | null> {
    const historyCollection = this.getHistoryCollection();
    
    const record = await historyCollection.findOne({ docId, version });
    
    if (!record) {
      return null;
    }
    
    let snapshotBuffer: Buffer;
    if (record.snapshot instanceof Binary) {
      snapshotBuffer = record.snapshot.buffer;
    } else if (Buffer.isBuffer(record.snapshot)) {
      snapshotBuffer = record.snapshot;
    } else {
      return null;
    }
    
    return new Uint8Array(snapshotBuffer);
  }

  async rollbackToVersion(docId: string, version: number): Promise<boolean> {
    const snapshot = await this.getVersionSnapshot(docId, version);
    
    if (!snapshot) {
      console.warn(`Version ${version} not found for document ${docId}`);
      return false;
    }
    
    this.documentManager.restoreSnapshot(docId, snapshot);
    await this.saveDocument(docId, true, `Rollback to version ${version}`);
    
    console.log(`Rolled back document ${docId} to version ${version}`);
    return true;
  }

  async saveAllDocuments(): Promise<void> {
    const docIds = this.documentManager.getAllDocumentIds();
    for (const docId of docIds) {
      await this.saveDocument(docId);
    }
  }

  private startAutoSave(): void {
    this.intervalTimer = setInterval(async () => {
      try {
        await this.saveAllDocuments();
      } catch (error) {
        console.error('Auto-save failed:', error);
      }
    }, this.saveInterval);
    
    console.log(`Auto-save started, interval: ${this.saveInterval}ms`);
  }

  stopAutoSave(): void {
    if (this.intervalTimer) {
      clearInterval(this.intervalTimer);
      this.intervalTimer = undefined;
      console.log('Auto-save stopped');
    }
  }

  async deleteDocument(docId: string): Promise<void> {
    const documents = this.getDocumentsCollection();
    const history = this.getHistoryCollection();
    
    await documents.deleteOne({ docId });
    await history.deleteMany({ docId });
    
    console.log(`Deleted document ${docId} and its history from MongoDB`);
  }

  async getDocumentList(): Promise<{ docId: string; updatedAt: Date; createdAt: Date }[]> {
    const collection = this.getDocumentsCollection();
    const records = await collection.find(
      {},
      { projection: { docId: 1, updatedAt: 1, createdAt: 1, _id: 0 } }
    ).toArray();
    return records;
  }

  async close(): Promise<void> {
    this.stopAutoSave();
    await this.saveAllDocuments();
    await this.mongoClient.close();
    this.isConnected = false;
    console.log('Persistence manager closed');
  }
}
