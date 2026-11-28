const FILE_NAME = '가고지마.md';
const DEFAULT_CONFIG = {
  owner: 'solchan413',
  repo: 'website',
  branch: 'main',
  author: '',
  token: '',
};

const editorCanvas = document.getElementById('editorCanvas');
const docMeta = document.getElementById('docMeta');
const syncStatus = document.getElementById('syncStatus');

const refreshBtn = document.getElementById('refreshBtn');
const saveGithubBtn = document.getElementById('saveGithubBtn');
const downloadBtn = document.getElementById('downloadBtn');
const settingsBtn = document.getElementById('settingsBtn');
const settingsModal = document.getElementById('settingsModal');
const closeModalBtn = document.getElementById('closeModalBtn');
const saveSettingsBtn = document.getElementById('saveSettingsBtn');
const clearSettingsBtn = document.getElementById('clearSettingsBtn');

const ghOwner = document.getElementById('ghOwner');
const ghRepo = document.getElementById('ghRepo');
const ghBranch = document.getElementById('ghBranch');
const ghAuthor = document.getElementById('ghAuthor');
const ghToken = document.getElementById('ghToken');

let currentSha = null;
let blocks = [];

function getConfig() {
  try {
    const saved = JSON.parse(localStorage.getItem('yuzawa_gh_config') || '{}');
    return { ...DEFAULT_CONFIG, ...saved };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

function setStatus(text, isError = false) {
  syncStatus.textContent = text;
  syncStatus.className = isError ? 'sync-status error' : 'sync-status';
}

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

function htmlToInlineMd(node) {
  if (node.nodeType === Node.TEXT_NODE) {
    return node.textContent.replace(/\u00a0/g, ' ');
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return '';
  const tag = node.tagName;
  if (tag === 'BR') return ' ';
  let inner = '';
  node.childNodes.forEach((child) => {
    inner += htmlToInlineMd(child);
  });
  if (tag === 'STRONG' || tag === 'B') return `**${inner}**`;
  if (tag === 'EM' || tag === 'I') return `*${inner}*`;
  if (tag === 'CODE') return `\`${inner}\``;
  return inner;
}

function parseMarkdownToBlocks(md) {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const result = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Table
    if (
      line.trim().startsWith('|') &&
      i + 1 < lines.length &&
      /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1])
    ) {
      const headers = line.trim().slice(1, -1).split('|').map((c) => c.trim());
      const alignLine = lines[i + 1].trim();
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        rows.push(lines[i].trim().slice(1, -1).split('|').map((c) => c.trim()));
        i++;
      }
      result.push({ type: 'table', headers, alignLine, rows });
      continue;
    }

    // Horizontal rule
    if (/^---+$/.test(line.trim())) {
      result.push({ type: 'hr' });
      i++;
      continue;
    }

    // Heading
    const hMatch = line.match(/^(#{1,3})\s+(.*)$/);
    if (hMatch) {
      result.push({ type: 'heading', level: hMatch[1].length, text: hMatch[2] });
      i++;
      continue;
    }

    // Blockquote
    if (line.startsWith('>')) {
      const quoteLines = [];
      while (i < lines.length && lines[i].startsWith('>')) {
        quoteLines.push(lines[i].replace(/^>\s?/, ''));
        i++;
      }
      result.push({ type: 'blockquote', lines: quoteLines });
      continue;
    }

    // List (tasks + bullets grouped together)
    if (/^-\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^-\s+/.test(lines[i])) {
        const taskMatch = lines[i].match(/^-\s+\[([ xX])\]\s+(.*)$/);
        if (taskMatch) {
          items.push({
            kind: 'task',
            checked: taskMatch[1].toLowerCase() === 'x',
            text: taskMatch[2],
          });
        } else {
          items.push({
            kind: 'bullet',
            text: lines[i].replace(/^-\s+/, ''),
          });
        }
        i++;
      }
      result.push({ type: 'list', items });
      continue;
    }

    if (line.trim() === '') {
      result.push({ type: 'blank' });
      i++;
      continue;
    }

    result.push({ type: 'paragraph', text: line });
    i++;
  }

  return result;
}

function serializeBlocksToMarkdown(blockList) {
  return blockList
    .map((b) => {
      if (b.type === 'blank') return '';
      if (b.type === 'hr') return '---';
      if (b.type === 'heading') return `${'#'.repeat(b.level)} ${b.text}`;
      if (b.type === 'blockquote') return b.lines.map((l) => `> ${l}`).join('\n');
      if (b.type === 'paragraph') return b.text;
      if (b.type === 'table') {
        const head = `| ${b.headers.join(' | ')} |`;
        const sep = b.alignLine || `| ${b.headers.map(() => ':---').join(' | ')} |`;
        const rows = b.rows.map((r) => `| ${r.join(' | ')} |`);
        return [head, sep, ...rows].join('\n');
      }
      if (b.type === 'list') {
        return b.items
          .map((item) =>
            item.kind === 'task'
              ? `- [${item.checked ? 'x' : ' '}] ${item.text}`
              : `- ${item.text}`
          )
          .join('\n');
      }
      return '';
    })
    .join('\n');
}

function markDirty() {
  const md = serializeBlocksToMarkdown(blocks);
  localStorage.setItem('kagoshima_draft', md);
  setStatus('수정됨 (저장 전)');
}

function renderInteractiveEditor() {
  editorCanvas.innerHTML = '';

  blocks.forEach((block) => {
    if (block.type === 'blank') return;

    if (block.type === 'hr') {
      editorCanvas.appendChild(document.createElement('hr'));
      return;
    }

    if (block.type === 'heading') {
      const el = document.createElement(`h${block.level}`);
      el.contentEditable = 'true';
      el.innerHTML = formatInline(block.text);
      el.addEventListener('input', () => {
        block.text = htmlToInlineMd(el).trim();
        markDirty();
      });
      editorCanvas.appendChild(el);
      return;
    }

    if (block.type === 'blockquote') {
      const bq = document.createElement('blockquote');
      block.lines.forEach((lineText, idx) => {
        const div = document.createElement('div');
        div.contentEditable = 'true';
        div.innerHTML = formatInline(lineText);
        div.addEventListener('input', () => {
          block.lines[idx] = htmlToInlineMd(div).trim();
          markDirty();
        });
        bq.appendChild(div);
      });
      editorCanvas.appendChild(bq);
      return;
    }

    if (block.type === 'paragraph') {
      const p = document.createElement('p');
      p.contentEditable = 'true';
      p.innerHTML = formatInline(block.text);
      p.addEventListener('input', () => {
        block.text = htmlToInlineMd(p).trim();
        markDirty();
      });
      editorCanvas.appendChild(p);
      return;
    }

    if (block.type === 'table') {
      const wrap = document.createElement('div');
      wrap.className = 'table-wrap';
      const table = document.createElement('table');

      const thead = document.createElement('thead');
      const trHead = document.createElement('tr');
      block.headers.forEach((h, colIdx) => {
        const th = document.createElement('th');
        const thInner = document.createElement('div');
        thInner.className = 'th-inner';

        const thText = document.createElement('span');
        thText.contentEditable = 'true';
        thText.innerHTML = formatInline(h);
        thText.addEventListener('input', () => {
          block.headers[colIdx] = htmlToInlineMd(thText).trim();
          markDirty();
        });
        thInner.appendChild(thText);

        if (block.headers.length > 1) {
          const delColBtn = document.createElement('button');
          delColBtn.type = 'button';
          delColBtn.className = 'del-btn';
          delColBtn.textContent = '×';
          delColBtn.title = '열 삭제';
          delColBtn.addEventListener('click', () => {
            block.headers.splice(colIdx, 1);
            block.rows.forEach((r) => r.splice(colIdx, 1));
            block.alignLine = `| ${block.headers.map(() => ':---').join(' | ')} |`;
            markDirty();
            renderInteractiveEditor();
          });
          thInner.appendChild(delColBtn);
        }

        th.appendChild(thInner);
        trHead.appendChild(th);
      });
      const thAction = document.createElement('th');
      thAction.className = 'row-actions';
      trHead.appendChild(thAction);
      thead.appendChild(trHead);
      table.appendChild(thead);

      const tbody = document.createElement('tbody');
      block.rows.forEach((row, rowIdx) => {
        const tr = document.createElement('tr');
        block.headers.forEach((_, colIdx) => {
          const td = document.createElement('td');
          td.contentEditable = 'true';
          td.innerHTML = formatInline(row[colIdx] ?? '');
          td.addEventListener('input', () => {
            row[colIdx] = htmlToInlineMd(td).trim();
            markDirty();
          });
          tr.appendChild(td);
        });
        const tdDel = document.createElement('td');
        tdDel.className = 'row-actions';
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'del-btn';
        delBtn.textContent = '×';
        delBtn.title = '행 삭제';
        delBtn.addEventListener('click', () => {
          block.rows.splice(rowIdx, 1);
          markDirty();
          renderInteractiveEditor();
        });
        tdDel.appendChild(delBtn);
        tr.appendChild(tdDel);
        tbody.appendChild(tr);
      });
      table.appendChild(tbody);
      wrap.appendChild(table);

      const tableActions = document.createElement('div');
      tableActions.className = 'table-actions';

      const addRowBtn = document.createElement('button');
      addRowBtn.type = 'button';
      addRowBtn.className = 'add-inline-btn';
      addRowBtn.textContent = '+ 행 추가';
      addRowBtn.addEventListener('click', () => {
        block.rows.push(block.headers.map(() => '-'));
        markDirty();
        renderInteractiveEditor();
      });

      const addColBtn = document.createElement('button');
      addColBtn.type = 'button';
      addColBtn.className = 'add-inline-btn';
      addColBtn.textContent = '+ 열 추가';
      addColBtn.addEventListener('click', () => {
        block.headers.push('새 열');
        block.alignLine = `| ${block.headers.map(() => ':---').join(' | ')} |`;
        block.rows.forEach((r) => r.push('-'));
        markDirty();
        renderInteractiveEditor();
      });

      tableActions.appendChild(addRowBtn);
      tableActions.appendChild(addColBtn);
      wrap.appendChild(tableActions);
      editorCanvas.appendChild(wrap);
      return;
    }

    if (block.type === 'list') {
      const group = document.createElement('div');
      group.className = 'list-group';

      block.items.forEach((item, itemIdx) => {
        const row = document.createElement('div');
        row.className = `list-row ${item.kind === 'task' && item.checked ? 'checked' : ''}`;

        if (item.kind === 'task') {
          const cb = document.createElement('input');
          cb.type = 'checkbox';
          cb.checked = item.checked;
          cb.addEventListener('change', () => {
            item.checked = cb.checked;
            row.classList.toggle('checked', item.checked);
            markDirty();
          });
          row.appendChild(cb);
        } else {
          const dot = document.createElement('span');
          dot.className = 'bullet-dot';
          dot.textContent = '•';
          row.appendChild(dot);
        }

        const span = document.createElement('div');
        span.className = 'item-text';
        span.contentEditable = 'true';
        span.innerHTML = formatInline(item.text);
        span.addEventListener('input', () => {
          item.text = htmlToInlineMd(span).trim();
          markDirty();
        });
        row.appendChild(span);

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'del-btn';
        delBtn.textContent = '×';
        delBtn.title = '항목 삭제';
        delBtn.addEventListener('click', () => {
          block.items.splice(itemIdx, 1);
          markDirty();
          renderInteractiveEditor();
        });
        row.appendChild(delBtn);

        group.appendChild(row);
      });

      const addItemBtn = document.createElement('button');
      addItemBtn.type = 'button';
      addItemBtn.className = 'add-inline-btn';
      addItemBtn.textContent = '+ 일정/체크리스트 추가';
      addItemBtn.addEventListener('click', () => {
        block.items.push({ kind: 'task', checked: false, text: '새 항목 입력' });
        markDirty();
        renderInteractiveEditor();
      });
      group.appendChild(addItemBtn);
      editorCanvas.appendChild(group);
    }
  });
}

function encodeBase64Utf8(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  bytes.forEach((b) => {
    bin += String.fromCharCode(b);
  });
  return btoa(bin);
}

function decodeBase64Utf8(b64) {
  const bin = atob(b64.replace(/\n/g, ''));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

async function loadDocument() {
  const cfg = getConfig();
  setStatus('불러오는 중...');

  if (cfg.owner && cfg.repo) {
    try {
      const apiUrl = `https://api.github.com/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/contents/${encodeURIComponent(FILE_NAME)}?ref=${encodeURIComponent(cfg.branch)}`;
      const headers = { Accept: 'application/vnd.github+json' };
      if (cfg.token) headers.Authorization = `Bearer ${cfg.token}`;

      const res = await fetch(apiUrl, { headers, cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        currentSha = data.sha;
        const content = decodeBase64Utf8(data.content);
        blocks = parseMarkdownToBlocks(content);
        renderInteractiveEditor();
        docMeta.textContent = `${cfg.owner}/${cfg.repo} (${cfg.branch}) · 최신 동기화됨`;
        setStatus('최신 상태');
        return;
      }
    } catch {
      // Fallback below
    }
  }

  try {
    const res = await fetch(`./${encodeURIComponent(FILE_NAME)}`, { cache: 'no-store' });
    if (!res.ok) throw new Error('파일을 불러올 수 없습니다.');
    const content = await res.text();
    blocks = parseMarkdownToBlocks(content);
    renderInteractiveEditor();
    docMeta.textContent = '공유 플래너 · 직접 클릭해서 수정하세요';
    setStatus('준비됨');
  } catch (err) {
    const draft = localStorage.getItem('kagoshima_draft');
    if (draft) {
      blocks = parseMarkdownToBlocks(draft);
      renderInteractiveEditor();
      setStatus('임시 저장본 불러옴');
    } else {
      setStatus(err.message, true);
    }
  }
}

async function saveToGitHub() {
  const cfg = getConfig();
  if (!cfg.token) {
    openSettings();
    setStatus('GitHub 토큰 설정이 필요합니다', true);
    return;
  }

  setStatus('GitHub에 저장 중...');
  const apiUrl = `https://api.github.com/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/contents/${encodeURIComponent(FILE_NAME)}`;

  try {
    if (!currentSha) {
      const getRes = await fetch(`${apiUrl}?ref=${encodeURIComponent(cfg.branch)}`, {
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${cfg.token}`,
        },
        cache: 'no-store',
      });
      if (getRes.ok) {
        const info = await getRes.json();
        currentSha = info.sha;
      }
    }

    const mdContent = serializeBlocksToMarkdown(blocks);
    const authorLabel = cfg.author ? `by ${cfg.author}` : '';
    const body = {
      message: `Update ${FILE_NAME} ${authorLabel}`.trim(),
      content: encodeBase64Utf8(mdContent),
      branch: cfg.branch,
    };
    if (currentSha) body.sha = currentSha;

    const putRes = await fetch(apiUrl, {
      method: 'PUT',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${cfg.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });

    const result = await putRes.json();
    if (!putRes.ok) {
      if (putRes.status === 409) {
        throw new Error('다른 사람이 먼저 수정했습니다. 새로고침 후 다시 시도해 주세요.');
      }
      throw new Error(result.message || 'GitHub 저장 실패');
    }

    currentSha = result.content.sha;
    localStorage.removeItem('kagoshima_draft');
    const now = new Date().toLocaleTimeString('ko-KR');
    docMeta.textContent = `${cfg.owner}/${cfg.repo} (${cfg.branch}) · 저장됨 (${now})`;
    setStatus('GitHub 저장 완료!');
  } catch (err) {
    setStatus(err.message, true);
  }
}

function openSettings() {
  const cfg = getConfig();
  ghOwner.value = cfg.owner;
  ghRepo.value = cfg.repo;
  ghBranch.value = cfg.branch;
  ghAuthor.value = cfg.author;
  ghToken.value = cfg.token;
  settingsModal.classList.remove('hidden');
}

refreshBtn.addEventListener('click', loadDocument);
saveGithubBtn.addEventListener('click', saveToGitHub);

downloadBtn.addEventListener('click', () => {
  const mdContent = serializeBlocksToMarkdown(blocks);
  const blob = new Blob([mdContent], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = FILE_NAME;
  a.click();
  URL.revokeObjectURL(url);
});

settingsBtn.addEventListener('click', openSettings);
closeModalBtn.addEventListener('click', () => settingsModal.classList.add('hidden'));

saveSettingsBtn.addEventListener('click', () => {
  const cfg = {
    owner: ghOwner.value.trim() || 'solchan413',
    repo: ghRepo.value.trim() || 'website',
    branch: ghBranch.value.trim() || 'main',
    author: ghAuthor.value.trim(),
    token: ghToken.value.trim(),
  };
  localStorage.setItem('yuzawa_gh_config', JSON.stringify(cfg));
  settingsModal.classList.add('hidden');
  loadDocument();
});

clearSettingsBtn.addEventListener('click', () => {
  localStorage.removeItem('yuzawa_gh_config');
  openSettings();
});

loadDocument();
