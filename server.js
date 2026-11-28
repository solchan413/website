const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const fs = require('fs');
const path = require('path');
const os = require('os');

const PORT = process.env.PORT || 3000;
const MD_FILE = path.join(__dirname, '에치고유자와.md');

const app = express();
app.use(express.json({ limit: '2mb' }));
app.use(express.static(path.join(__dirname, 'public')));

const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

let docState = {
  content: '',
  version: 1,
  lastModifiedBy: '시스템',
  lastModifiedAt: new Date().toISOString(),
};

const editHistory = [];
let ignoreNextWatch = false;

function loadFromDisk() {
  if (fs.existsSync(MD_FILE)) {
    docState.content = fs.readFileSync(MD_FILE, 'utf8');
  } else {
    docState.content = '# 에치고유자와 여행 플래너\n';
    fs.writeFileSync(MD_FILE, docState.content, 'utf8');
  }
}

function saveToDisk(newContent, author = '익명') {
  if (newContent === docState.content) return false;
  ignoreNextWatch = true;
  fs.writeFileSync(MD_FILE, newContent, 'utf8');
  docState.content = newContent;
  docState.version += 1;
  docState.lastModifiedBy = author;
  docState.lastModifiedAt = new Date().toISOString();

  editHistory.unshift({
    version: docState.version,
    author,
    timestamp: docState.lastModifiedAt,
    length: newContent.length,
  });
  if (editHistory.length > 30) editHistory.pop();

  setTimeout(() => {
    ignoreNextWatch = false;
  }, 200);
  return true;
}

loadFromDisk();

// Watch external edits (e.g., from VS Code)
let watchTimeout = null;
fs.watch(MD_FILE, () => {
  if (ignoreNextWatch) return;
  clearTimeout(watchTimeout);
  watchTimeout = setTimeout(() => {
    try {
      const diskContent = fs.readFileSync(MD_FILE, 'utf8');
      if (diskContent !== docState.content) {
        docState.content = diskContent;
        docState.version += 1;
        docState.lastModifiedBy = '외부 편집기 (VS Code 등)';
        docState.lastModifiedAt = new Date().toISOString();
        broadcast({
          type: 'doc:update',
          ...docState,
        });
      }
    } catch (err) {
      console.error('파일 감시 오류:', err.message);
    }
  }, 150);
});

const clients = new Map();
const USER_COLORS = [
  '#38bdf8', '#f472b6', '#34d399', '#fbbf24',
  '#a78bfa', '#fb7185', '#2dd4bf', '#60a5fa',
];
let nextClientId = 1;

function broadcast(payload, excludeWs = null) {
  const data = JSON.stringify(payload);
  for (const [ws] of clients.entries()) {
    if (ws !== excludeWs && ws.readyState === WebSocket.OPEN) {
      ws.send(data);
    }
  }
}

function broadcastPresence() {
  const users = Array.from(clients.values()).map((u) => ({
    id: u.id,
    name: u.name,
    color: u.color,
    isEditing: u.isEditing,
  }));
  broadcast({ type: 'presence', users });
}

wss.on('connection', (ws) => {
  const id = nextClientId++;
  const color = USER_COLORS[(id - 1) % USER_COLORS.length];
  const user = {
    id,
    name: `여행자 ${id}`,
    color,
    isEditing: false,
  };
  clients.set(ws, user);

  ws.send(JSON.stringify({
    type: 'init',
    user,
    doc: docState,
    history: editHistory.slice(0, 10),
  }));
  broadcastPresence();

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }

    const currentUser = clients.get(ws);
    if (!currentUser) return;

    if (msg.type === 'user:rename' && typeof msg.name === 'string') {
      const trimmed = msg.name.trim().slice(0, 24);
      if (trimmed) {
        currentUser.name = trimmed;
        broadcastPresence();
      }
    } else if (msg.type === 'user:editing') {
      currentUser.isEditing = Boolean(msg.isEditing);
      broadcastPresence();
    } else if (msg.type === 'doc:update' && typeof msg.content === 'string') {
      const changed = saveToDisk(msg.content, currentUser.name);
      if (changed) {
        broadcast({
          type: 'doc:update',
          ...docState,
          history: editHistory.slice(0, 10),
        });
      }
    }
  });

  ws.on('close', () => {
    clients.delete(ws);
    broadcastPresence();
  });
});

// REST API endpoints
app.get('/api/doc', (req, res) => {
  res.json({ ...docState, history: editHistory.slice(0, 10) });
});

app.post('/api/doc', (req, res) => {
  const { content, author } = req.body || {};
  if (typeof content !== 'string') {
    return res.status(400).json({ error: 'content 문자열이 필요합니다.' });
  }
  const changed = saveToDisk(content, (author || '웹 사용자').slice(0, 24));
  if (changed) {
    broadcast({
      type: 'doc:update',
      ...docState,
      history: editHistory.slice(0, 10),
    });
  }
  res.json({ ok: true, ...docState });
});

function getLocalIPs() {
  const interfaces = os.networkInterfaces();
  const ips = [];
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) {
        ips.push(iface.address);
      }
    }
  }
  return ips;
}

if (require.main === module) {
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`\n❄️ 에치고유자와 협업 플래너 서버가 실행 중입니다!`);
    console.log(`   로컬 접속: http://localhost:${PORT}`);
    for (const ip of getLocalIPs()) {
      console.log(`   같은 네트워크 접속: http://${ip}:${PORT}`);
    }
    console.log('');
  });
}

module.exports = { app, server, wss };
