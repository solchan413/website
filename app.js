const FILE_NAME = '에치고유자와.md';
const DEFAULT_CONFIG = {
  owner: 'solchan413',
  repo: 'website',
  branch: 'main',
  author: '',
  token: '',
};

const editor = document.getElementById('editor');
const preview = document.getElementById('preview');
const docMeta = document.getElementById('docMeta');
const syncStatus = document.getElementById('syncStatus');
const workspace = document.getElementById('workspace');

const refreshBtn = document.getElementById('refreshBtn');
const saveGithubBtn = document.getElementById('saveGithubBtn');
const downloadBtn = document.getElementById('downloadBtn');
const copyBtn = document.getElementById('copyBtn');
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

    if (
      line.trim().startsWith('|') &&
      i + 1 < lines.length &&
      /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1])
    ) {
      closeList();
      closeQuote();
      const headers = line.trim().slice(1, -1).split('|').map((c) => c.trim());
      i += 2;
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

  // Try GitHub Contents API first for freshest content & SHA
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
        editor.value = content;
        renderMarkdown(content);
        docMeta.textContent = `${cfg.owner}/${cfg.repo} (${cfg.branch}) · 최신 동기화됨`;
        setStatus('불러오기 완료');
        return;
      }
    } catch {
      // Fallback to relative file fetch
    }
  }

  // Fallback: fetch local/GitHub Pages static file
  try {
    const res = await fetch(`./${encodeURIComponent(FILE_NAME)}`, { cache: 'no-store' });
    if (!res.ok) throw new Error('파일을 불러올 수 없습니다.');
    const content = await res.text();
    editor.value = content;
    renderMarkdown(content);
    docMeta.textContent = '정적 파일에서 불러옴 (GitHub 저장 시 설정 필요)';
    setStatus('불러오기 완료');
  } catch (err) {
    const draft = localStorage.getItem('yuzawa_draft');
    if (draft) {
      editor.value = draft;
      renderMarkdown(draft);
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
    // Always check latest SHA if we don't have one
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

    const authorLabel = cfg.author ? `by ${cfg.author}` : '';
    const body = {
      message: `Update ${FILE_NAME} ${authorLabel}`.trim(),
      content: encodeBase64Utf8(editor.value),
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
    localStorage.removeItem('yuzawa_draft');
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

editor.addEventListener('input', () => {
  renderMarkdown(editor.value);
  localStorage.setItem('yuzawa_draft', editor.value);
  setStatus('수정됨 (저장 전)');
});

preview.addEventListener('change', (e) => {
  const cb = e.target;
  if (!cb.matches('input[type="checkbox"][data-line]')) return;
  const lineIdx = Number(cb.dataset.line);
  const lines = editor.value.replace(/\r\n/g, '\n').split('\n');
  if (lines[lineIdx]) {
    lines[lineIdx] = cb.checked
      ? lines[lineIdx].replace(/^-\s+\[[ ]\]/, '- [x]')
      : lines[lineIdx].replace(/^-\s+\[[xX]\]/, '- [ ]');
    editor.value = lines.join('\n');
    renderMarkdown(editor.value);
    localStorage.setItem('yuzawa_draft', editor.value);
    setStatus('체크박스 수정됨 (저장 전)');
  }
});

document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    workspace.className = `workspace mode-${btn.dataset.mode}`;
  });
});

refreshBtn.addEventListener('click', loadDocument);
saveGithubBtn.addEventListener('click', saveToGitHub);

downloadBtn.addEventListener('click', () => {
  const blob = new Blob([editor.value], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = FILE_NAME;
  a.click();
  URL.revokeObjectURL(url);
});

copyBtn.addEventListener('click', async () => {
  await navigator.clipboard.writeText(editor.value);
  setStatus('클립보드에 복사됨!');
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
