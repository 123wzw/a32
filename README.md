# Markdown Editor Backend

一个支持离线编辑、在线合并的 Markdown 编辑器后端，使用 Yjs CRDT 实现协作编辑功能。

## 技术栈

- **Yjs**: CRDT 算法实现，支持离线编辑和自动合并
- **WebSocket**: 实时同步服务，处理多客户端消息广播
- **MongoDB**: 持久化存储，定期保存 Yjs 二进制状态
- **Express**: HTTP API 服务
- **TypeScript**: 类型安全的开发语言

## 功能特性

- ✅ 离线编辑支持（客户端本地存储）
- ✅ 实时协作编辑（WebSocket 同步）
- ✅ 自动冲突合并（Yjs CRDT）
- ✅ 定时持久化到 MongoDB
- ✅ HTTP API 获取文档二进制状态
- ✅ 优雅关闭和数据保存

## 项目结构

```
.
├── src/
│   ├── index.ts              # 主入口文件
│   ├── DocumentManager.ts    # Yjs 文档管理器
│   ├── WebSocketServer.ts    # WebSocket 同步服务
│   ├── PersistenceManager.ts # MongoDB 持久化管理器
│   └── ApiServer.ts          # HTTP API 服务
├── package.json
├── tsconfig.json
├── .env.example
├── client-example.html       # 客户端示例
└── README.md
```

## 快速开始

### 前置要求

- Node.js 16+
- MongoDB (本地或远程)
- npm 或 yarn

### 安装依赖

```bash
npm install
```

### 配置环境变量

复制 `.env.example` 为 `.env` 并修改配置：

```bash
cp .env.example .env
```

配置项：
- `PORT`: 服务端口，默认 3000
- `MONGODB_URI`: MongoDB 连接地址
- `MONGODB_DB_NAME`: 数据库名称
- `SAVE_INTERVAL`: 自动保存间隔（毫秒），默认 30000

### 编译运行

```bash
# 编译 TypeScript
npm run build

# 启动服务
npm start
```

开发模式：
```bash
npm run dev
```

## API 接口

### 健康检查
```
GET /health
```

响应：
```json
{
  "status": "ok",
  "timestamp": "2024-01-01T00:00:00.000Z",
  "clients": 0
}
```

### 获取文档
```
GET /doc/:id
```

获取指定文档的 Yjs 二进制状态（base64 编码）。

响应：
```json
{
  "docId": "demo-doc",
  "data": "AAIB...",
  "timestamp": "2024-01-01T00:00:00.000Z"
}
```

### 创建/更新文档
```
POST /doc/:id
Content-Type: application/json

{
  "data": "AAIB..."  // 可选，Yjs 二进制状态
}
```

### 列出所有文档
```
GET /docs
```

响应：
```json
{
  "documents": [
    {
      "docId": "demo-doc",
      "updatedAt": "2024-01-01T00:00:00.000Z",
      "createdAt": "2024-01-01T00:00:00.000Z"
    }
  ]
}
```

### 删除文档
```
DELETE /doc/:id
```

## WebSocket 协议

连接地址：`ws://localhost:3000/ws`

### 消息格式

所有消息均为 JSON 格式：

#### 1. 同步消息（客户端 -> 服务端）
```json
{
  "type": "sync",
  "docId": "demo-doc"
}
```

服务端响应：
```json
{
  "type": "sync",
  "docId": "demo-doc",
  "data": "AAIB..."  // Yjs 状态向量
}
```

#### 2. 更新消息（双向）
```json
{
  "type": "update",
  "docId": "demo-doc",
  "data": "AAIB..."  // Yjs 更新数据
}
```

## 客户端使用示例

### 1. 获取初始文档状态
```javascript
async function getDocument(docId) {
  const response = await fetch(`http://localhost:3000/doc/${docId}`);
  const data = await response.json();
  
  // 将 base64 转换为 Uint8Array
  const state = Uint8Array.from(Buffer.from(data.data, 'base64'));
  
  // 应用到本地 Yjs 文档
  Y.applyUpdate(yDoc, state);
}
```

### 2. WebSocket 实时同步
```javascript
const ws = new WebSocket('ws://localhost:3000/ws');

// 连接后发送同步请求
ws.onopen = () => {
  ws.send(JSON.stringify({
    type: 'sync',
    docId: 'demo-doc'
  }));
};

// 监听远程更新
ws.onmessage = (event) => {
  const message = JSON.parse(event.data);
  if (message.type === 'update') {
    const update = Uint8Array.from(Buffer.from(message.data, 'base64'));
    Y.applyUpdate(yDoc, update);
  }
};

// 发送本地更新
yDoc.on('update', (update) => {
  ws.send(JSON.stringify({
    type: 'update',
    docId: 'demo-doc',
    data: Buffer.from(update).toString('base64')
  }));
});
```

### 3. 完整客户端示例
打开 `client-example.html` 查看浏览器端的简单示例。

## Yjs 文档结构建议

在客户端，建议使用以下 Yjs 文档结构：

```javascript
import * as Y from 'yjs';

const ydoc = new Y.Doc();

// Markdown 内容文本
const content = ydoc.getText('content');

// 元数据
const metadata = ydoc.getMap('metadata');
metadata.set('title', 'Untitled Document');
metadata.set('lastModifiedBy', 'user-id');
```

## 离线编辑工作流程

1. **首次加载**: 通过 HTTP API 获取完整文档状态
2. **在线编辑**: 通过 WebSocket 实时同步所有更改
3. **离线编辑**: 本地继续编辑，所有更改暂存本地
4. **重新连接**: 连接后发送所有本地更新，服务端自动合并
5. **冲突解决**: Yjs CRDT 自动处理冲突，无需人工干预

## 部署建议

### 生产环境配置
```env
PORT=3000
MONGODB_URI=mongodb://user:pass@host:port/dbname?replicaSet=rs0
MONGODB_DB_NAME=markdown-editor
SAVE_INTERVAL=10000
```

### Docker 部署
可以使用 Docker 部署 MongoDB：
```bash
docker run -d \
  --name mongodb \
  -p 27017:27017 \
  -v mongodb_data:/data/db \
  mongo:latest
```

## 性能优化建议

1. **消息压缩**: 对大的更新消息启用 gzip 压缩
2. **批量更新**: 客户端可以合并多个小更新
3. **连接池**: 配置 MongoDB 连接池大小
4. **索引优化**: 确保 `docId` 字段有唯一索引
5. **内存管理**: 定期关闭长时间未访问的文档

## 许可证

MIT
