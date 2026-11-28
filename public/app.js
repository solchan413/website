const editor = document.getElementById('editor');
const preview = document.getElementById('preview');
const docMeta = document.getElementById('docMeta');
const presenceList = document.getElementById('presenceList');
const nicknameInput = document.getElementById('nicknameInput');
const connBadge = document.getElementById('connBadge');
const syncStatus = document.getElementById('syncStatus');
const workspace = document.getElementById('workspace');
const downloadBtn = document.getElementById('downloadBtn');
const historyToggleBtn = document.getElementById('historyToggleBtn');
const historyDrawer = document.getElementById('historyDrawer');

let ws = null;
let currentVersion = 0;
let isRemoteUpdate = false;
let sendTimer = null;
let editingTimer = null;

function escapeHtml(str) {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function formatInline(text) {
  let html = escapeHtml(text);
  html = html.replace(/`([^`]+)`/g, '<code>$1</code>');
  html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  return html;
}

function renderMarkdown(md) {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  let html = '';
  let inList = false;
  let inBlockquote = false;
  let i = 0;

  const closeList = () => {
    if (inList) {
      html += '</ul>';
      inList = false;
    }
  };
  const closeQuote = () => {
    if (inBlockquote) {
      html += '</blockquote>';
      inBlockquote = false;
    }
  };

  while (i < lines.length) {
    const line = lines[i];

    // Table detection
    if (
      line.trim().startsWith('|') &&
      i + 1 < lines.length &&
      /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1])
    ) {
      closeList();
      closeQuote();
      const headers = line.trim().slice(1, -1).split('|').map((c) => c.trim());
      i += 2; // skip separator
      html += '<table><thead><tr>';
      headers.forEach((h) => {
        html += `<th>${formatInline(h)}</th>`;
      });
      html += '</tr></thead><tbody>';
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        const cells = lines[i].trim().slice(1, -1).split('|').map((c) => c.trim());
        html += '<tr>';
        cells.forEach((c) => {
          html += `<td>${formatInline(c)}</td>`;
        });
        html += '</tr>';
        i++;
      }
      html += '</tbody></table>';
      continue;
    }

    if (/^---+$/.test(line.trim())) {
      closeList();
      closeQuote();
      html += '<hr />';
      i++;
      continue;
    }

    const hMatch = line.match(/^(#{1,3})\s+(.*)$/);
    if (hMatch) {
      closeList();
      closeQuote();
      const level = hMatch[1].length;
      html += `<h${level}>${formatInline(hMatch[2])}</h${level}>`;
      i++;
      continue;
    }

    if (line.startsWith('>')) {
      closeList();
      if (!inBlockquote) {
        html += '<blockquote>';
        inBlockquote = true;
      }
      html += `<div>${formatInline(line.replace(/^>\s?/, ''))}</div>`;
      i++;
      continue;
    } else {
      closeQuote();
    }

    const taskMatch = line.match(/^-\s+\[([ xX])\]\s+(.*)$/);
    if (taskMatch) {
      if (!inList) {
        html += '<ul>';
        inList = true;
      }
      const checked = taskMatch[1].toLowerCase() === 'x';
      html += `<li class="task-item ${checked ? 'checked' : ''}">
        <input type="checkbox" data-line="${i}" ${checked ? 'checked' : ''} />
        <span>${formatInline(taskMatch[2])}</span>
      </li>`;
      i++;
      continue;
    }

    const ulMatch = line.match(/^-\s+(.*)$/);
    if (ulMatch) {
      if (!inList) {
        html += '<ul>';
        inList = true;
      }
      html += `<li>${formatInline(ulMatch[1])}</li>`;
      i++;
      continue;
    }

    closeList();
    if (line.trim() === '') {
      i++;
      continue;
    }
    html += `<p>${formatInline(line)}</p>`;
    i++;
  }

  closeList();
  closeQuote();
  preview.innerHTML = html;
}

function updateMeta(doc) {
  currentVersion = doc.version;
  const timeStr = doc.lastModifiedAt
    ? new Date(doc.lastModifiedAt).toLocaleTimeString('ko-KR', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
    : '';
  docMeta.textContent = `v${doc.version} · 마지막 수정: ${doc.lastModifiedBy} (${timeStr})`;
}

function renderHistory(history = []) {
  if (!history.length) {
    historyDrawer.innerHTML = '<div class="history-item">아직 수정 기록이 없습니다.</div>';
    return;
  }
  historyDrawer.innerHTML = history
    .map((h) => {
      const t = new Date(h.timestamp).toLocaleTimeString('ko-KR');
      return `<div class="history-item"><span>v${h.version} · <strong>${escapeHtml(h.author)}</strong></span><span>${t}</span></div>`;
    })
    .join('');
}

function renderPresence(users = []) {
  presenceList.innerHTML = users
    .map(
      (u) => `<span class="user-pill ${u.isEditing ? 'editing' : ''}" title="${u.isEditing ? '수정 중' : '접속 중'}">
        <span class="user-dot" style="background:${u.color}"></span>
        <span>${escapeHtml(u.name)}${u.isEditing ? ' ✏️' : ''}</span>
      </span>`
    )
    .join('');
}

function sendDocUpdate(content) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    syncStatus.textContent = '저장 중...';
    ws.send(JSON.stringify({ type: 'doc:update', content }));
    syncStatus.textContent = '동기화됨';
  }
}

function connect() {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  ws = new WebSocket(`${proto}//${location.host}`);

  ws.addEventListener('open', () => {
    connBadge.textContent = '실시간 연결됨';
    connBadge.className = 'conn-badge online';
    const savedName = localStorage.getItem('yuzawa_nickname');
    if (savedName) {
      nicknameInput.value = savedName;
      ws.send(JSON.stringify({ type: 'user:rename', name: savedName }));
    }
  });

  ws.addEventListener('message', (event) => {
    const msg = JSON.parse(event.data);
    if (msg.type === 'init') {
      if (!localStorage.getItem('yuzawa_nickname')) {
        nicknameInput.value = msg.user.name;
      }
      isRemoteUpdate = true;
      editor.value = msg.doc.content;
      renderMarkdown(msg.doc.content);
      updateMeta(msg.doc);
      renderHistory(msg.history);
      isRemoteUpdate = false;
    } else if (msg.type === 'doc:update') {
      updateMeta(msg);
      if (msg.history) renderHistory(msg.history);
      if (editor.value !== msg.content) {
        const start = editor.selectionStart;
        const end = editor.selectionEnd;
        isRemoteUpdate = true;
        editor.value = msg.content;
        renderMarkdown(msg.content);
        if (document.activeElement === editor) {
          editor.setSelectionRange(start, end);
        }
        isRemoteUpdate = false;
      }
    } else if (msg.type === 'presence') {
      renderPresence(msg.users);
    }
  });

  ws.addEventListener('close', () => {
    connBadge.textContent = '연결 끊김 · 재연결 중';
    connBadge.className = 'conn-badge offline';
    setTimeout(connect, 2000);
  });
}

editor.addEventListener('input', () => {
  if (isRemoteUpdate) return;
  renderMarkdown(editor.value);
  syncStatus.textContent = '입력 중...';

  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: 'user:editing', isEditing: true }));
    clearTimeout(editingTimer);
    editingTimer = setTimeout(() => {
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'user:editing', isEditing: false }));
      }
    }, 1200);
  }

  clearTimeout(sendTimer);
  sendTimer = setTimeout(() => {
    sendDocUpdate(editor.value);
  }, 250);
});

// Toggle checkboxes directly from the preview
preview.addEventListener('change', (e) => {
  const cb = e.target;
  if (!cb.matches('input[type="checkbox"][data-line]')) return;
  const lineIdx = Number(cb.dataset.line);
  const lines = editor.value.replace(/\r\n/g, '\n').split('\n');
  if (lines[lineIdx]) {
    lines[lineIdx] = cb.checked
      ? lines[lineIdx].replace(/^-\s+\[[ ]\]/, '- [x]')
      : lines[lineIdx].replace(/^-\s+\[[xX]\]/, '- [ ]');
    const updated = lines.join('\n');
    editor.value = updated;
    renderMarkdown(updated);
    sendDocUpdate(updated);
  }
});

nicknameInput.addEventListener('change', () => {
  const name = nicknameInput.value.trim();
  if (!name) return;
  localStorage.setItem('yuzawa_nickname', name);
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: 'user:rename', name }));
  }
});

document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    workspace.className = `workspace mode-${btn.dataset.mode}`;
  });
});

downloadBtn.addEventListener('click', () => {
  const blob = new Blob([editor.value], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = '에치고유자와.md';
  a.click();
  URL.revokeObjectURL(url);
});

historyToggleBtn.addEventListener('click', () => {
  historyDrawer.classList.toggle('hidden');
});

connect();
