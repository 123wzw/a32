import express, { Express, Request, Response } from 'express';
import cors from 'cors';
import { Server as HttpServer } from 'http';
import { DocumentManager } from './DocumentManager';
import { PersistenceManager, VersionHistoryInfo } from './PersistenceManager';

export class ApiServer {
  private app: Express;
  private server: HttpServer;
  private documentManager: DocumentManager;
  private persistenceManager: PersistenceManager;

  constructor(
    documentManager: DocumentManager,
    persistenceManager: PersistenceManager,
    port: number = 3000
  ) {
    this.app = express();
    this.documentManager = documentManager;
    this.persistenceManager = persistenceManager;
    this.server = new HttpServer(this.app);
    
    this.setupMiddleware();
    this.setupRoutes();
  }

  private setupMiddleware(): void {
    this.app.use(cors());
    this.app.use(express.json({ limit: '10mb' }));
    this.app.use(express.urlencoded({ extended: true }));
  }

  private setupRoutes(): void {
    this.app.get('/health', this.healthCheck.bind(this));
    this.app.get('/doc/:id', this.getDocument.bind(this));
    this.app.post('/doc/:id', this.createDocument.bind(this));
    this.app.get('/docs', this.listDocuments.bind(this));
    this.app.delete('/doc/:id', this.deleteDocument.bind(this));
    
    this.app.get('/doc/:id/history', this.getDocumentHistory.bind(this));
    this.app.post('/doc/:id/rollback', this.rollbackToVersion.bind(this));
    this.app.post('/doc/:id/snapshot', this.createSnapshot.bind(this));
    this.app.get('/doc/:id/version/:version', this.getVersionSnapshot.bind(this));
  }

  private healthCheck(req: Request, res: Response): void {
    res.json({
      status: 'ok',
      timestamp: new Date().toISOString(),
      clients: this.getWebSocketClientCount()
    });
  }

  private async getDocument(req: Request, res: Response): Promise<void> {
    try {
      const docId = req.params.id;
      
      await this.persistenceManager.loadDocument(docId);
      
      const state = this.documentManager.getDocumentState(docId);
      const base64State = Buffer.from(state).toString('base64');
      const currentVersion = this.documentManager.getCurrentVersion(docId);
      
      res.json({
        docId,
        data: base64State,
        version: currentVersion,
        timestamp: new Date().toISOString()
      });
    } catch (error) {
      console.error('Error getting document:', error);
      res.status(500).json({ error: 'Failed to get document' });
    }
  }

  private async createDocument(req: Request, res: Response): Promise<void> {
    try {
      const docId = req.params.id;
      const { data, description } = req.body;
      
      if (data) {
        const state = Buffer.from(data, 'base64');
        this.documentManager.loadDocumentState(docId, new Uint8Array(state));
      } else {
        this.documentManager.getOrCreateDocument(docId);
      }
      
      await this.persistenceManager.saveDocument(docId, true, description || 'Initial version');
      
      const state = this.documentManager.getDocumentState(docId);
      const base64State = Buffer.from(state).toString('base64');
      const currentVersion = this.documentManager.getCurrentVersion(docId);
      
      res.status(201).json({
        docId,
        data: base64State,
        version: currentVersion,
        message: 'Document created successfully'
      });
    } catch (error) {
      console.error('Error creating document:', error);
      res.status(500).json({ error: 'Failed to create document' });
    }
  }

  private async listDocuments(req: Request, res: Response): Promise<void> {
    try {
      const docs = await this.persistenceManager.getDocumentList();
      res.json({ documents: docs });
    } catch (error) {
      console.error('Error listing documents:', error);
      res.status(500).json({ error: 'Failed to list documents' });
    }
  }

  private async deleteDocument(req: Request, res: Response): Promise<void> {
    try {
      const docId = req.params.id;
      
      this.documentManager.closeDocument(docId);
      await this.persistenceManager.deleteDocument(docId);
      
      res.json({ message: `Document ${docId} deleted successfully` });
    } catch (error) {
      console.error('Error deleting document:', error);
      res.status(500).json({ error: 'Failed to delete document' });
    }
  }

  private async getDocumentHistory(req: Request, res: Response): Promise<void> {
    try {
      const docId = req.params.id;
      const limit = req.query.limit ? parseInt(req.query.limit as string) : 50;
      
      const history: VersionHistoryInfo[] = await this.persistenceManager.getVersionHistory(docId, limit);
      const currentVersion = this.documentManager.getCurrentVersion(docId);
      
      res.json({
        docId,
        currentVersion,
        history: history.map(h => ({
          version: h.version,
          timestamp: h.timestamp.toISOString(),
          clientId: h.clientId,
          description: h.description
        }))
      });
    } catch (error) {
      console.error('Error getting document history:', error);
      res.status(500).json({ error: 'Failed to get document history' });
    }
  }

  private async rollbackToVersion(req: Request, res: Response): Promise<void> {
    try {
      const docId = req.params.id;
      const { version } = req.body;
      
      if (typeof version !== 'number') {
        res.status(400).json({ error: 'Version must be a number' });
        return;
      }
      
      const success = await this.persistenceManager.rollbackToVersion(docId, version);
      
      if (!success) {
        res.status(404).json({ error: `Version ${version} not found` });
        return;
      }
      
      const state = this.documentManager.getDocumentState(docId);
      const base64State = Buffer.from(state).toString('base64');
      const newVersion = this.documentManager.getCurrentVersion(docId);
      
      res.json({
        docId,
        version: newVersion,
        rolledBackTo: version,
        data: base64State,
        message: `Rolled back to version ${version} successfully`
      });
    } catch (error) {
      console.error('Error rolling back document:', error);
      res.status(500).json({ error: 'Failed to rollback document' });
    }
  }

  private async createSnapshot(req: Request, res: Response): Promise<void> {
    try {
      const docId = req.params.id;
      const { description, clientId } = req.body;
      
      await this.persistenceManager.loadDocument(docId);
      const version = await this.persistenceManager.createVersionSnapshot(docId, description, clientId);
      
      res.status(201).json({
        docId,
        version,
        message: `Snapshot ${version} created successfully`
      });
    } catch (error) {
      console.error('Error creating snapshot:', error);
      res.status(500).json({ error: 'Failed to create snapshot' });
    }
  }

  private async getVersionSnapshot(req: Request, res: Response): Promise<void> {
    try {
      const docId = req.params.id;
      const version = parseInt(req.params.version);
      
      if (isNaN(version)) {
        res.status(400).json({ error: 'Invalid version number' });
        return;
      }
      
      const snapshot = await this.persistenceManager.getVersionSnapshot(docId, version);
      
      if (!snapshot) {
        res.status(404).json({ error: `Version ${version} not found` });
        return;
      }
      
      const base64State = Buffer.from(snapshot).toString('base64');
      
      res.json({
        docId,
        version,
        data: base64State
      });
    } catch (error) {
      console.error('Error getting version snapshot:', error);
      res.status(500).json({ error: 'Failed to get version snapshot' });
    }
  }

  getHttpServer(): HttpServer {
    return this.server;
  }

  private getWebSocketClientCount(): number {
    return 0;
  }

  async start(port: number): Promise<void> {
    return new Promise((resolve) => {
      this.server.listen(port, () => {
        console.log(`Server running on port ${port}`);
        console.log(`WebSocket endpoint: ws://localhost:${port}/ws`);
        console.log(`HTTP API endpoint: http://localhost:${port}/doc/:id`);
        console.log(`Version History API: http://localhost:${port}/doc/:id/history`);
        resolve();
      });
    });
  }

  async stop(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.server.close((err) => {
        if (err) reject(err);
        else resolve();
      });
    });
  }
}
