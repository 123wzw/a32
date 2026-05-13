import { DocumentManager } from './DocumentManager';
import { PersistenceManager } from './PersistenceManager';
import { ApiServer } from './ApiServer';
import { YjsWebSocketServer } from './WebSocketServer';

const PORT = process.env.PORT ? parseInt(process.env.PORT) : 3000;
const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost:27017/markdown-editor';
const MONGODB_DB_NAME = process.env.MONGODB_DB_NAME || 'markdown-editor';
const SAVE_INTERVAL = process.env.SAVE_INTERVAL ? parseInt(process.env.SAVE_INTERVAL) : 30000;

class Application {
  private documentManager!: DocumentManager;
  private persistenceManager!: PersistenceManager;
  private apiServer!: ApiServer;
  private webSocketServer!: YjsWebSocketServer;
  private isShuttingDown: boolean = false;

  constructor() {
    this.setupShutdownHandlers();
  }

  async start(): Promise<void> {
    console.log('Starting Markdown Editor Backend...');
    console.log(`Configuration:
  - Port: ${PORT}
  - MongoDB URI: ${MONGODB_URI}
  - Database: ${MONGODB_DB_NAME}
  - Auto-save interval: ${SAVE_INTERVAL}ms
`);

    this.documentManager = new DocumentManager();

    this.persistenceManager = new PersistenceManager(
      MONGODB_URI,
      MONGODB_DB_NAME,
      this.documentManager,
      SAVE_INTERVAL
    );

    try {
      await this.persistenceManager.connect();
    } catch (error) {
      console.error('Failed to connect to MongoDB:', error);
      console.warn('Continuing without persistence...');
    }

    this.apiServer = new ApiServer(
      this.documentManager,
      this.persistenceManager,
      PORT
    );

    const httpServer = this.apiServer.getHttpServer();

    this.webSocketServer = new YjsWebSocketServer(
      httpServer,
      this.documentManager
    );

    await this.apiServer.start(PORT);

    console.log('\nServer started successfully!');
    console.log('Available endpoints:');
    console.log(`  GET  /health          - Health check`);
    console.log(`  GET  /doc/:id         - Get document state (binary)`);
    console.log(`  POST /doc/:id         - Create/update document`);
    console.log(`  GET  /docs            - List all documents`);
    console.log(`  DELETE /doc/:id       - Delete document`);
    console.log(`  WS   /ws              - WebSocket endpoint for real-time sync`);
  }

  private setupShutdownHandlers(): void {
    const shutdown = async (signal: string) => {
      if (this.isShuttingDown) return;
      this.isShuttingDown = true;
      
      console.log(`\nReceived ${signal}, shutting down gracefully...`);
      
      try {
        if (this.webSocketServer) {
          this.webSocketServer.close();
          console.log('WebSocket server closed');
        }
        
        if (this.apiServer) {
          await this.apiServer.stop();
          console.log('HTTP server closed');
        }
        
        if (this.persistenceManager) {
          await this.persistenceManager.close();
          console.log('Persistence manager closed');
        }
        
        console.log('Shutdown complete');
        process.exit(0);
      } catch (error) {
        console.error('Error during shutdown:', error);
        process.exit(1);
      }
    };

    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));
  }
}

const app = new Application();
app.start().catch((error) => {
  console.error('Failed to start application:', error);
  process.exit(1);
});
