let allCommits = [];
let selectedCommitIndex = -1;

const TRACK_COLORS = ['#ff5252', '#448aff', '#69f0ae', '#ffd740', '#e040fb', '#18ffff', '#ff4081', '#7c4dff'];

async function apiFetch(endpoint) {
    const res = await fetch(endpoint);
    const data = await res.json();
    if (res.status >= 400) {
        const error = data.error || data || 'API Error';
        alert(`Error: ${error}`);
        throw new Error(error);
    }
    return data;
}

async function loadRepos() {
    const data = await apiFetch('/api/repos');
    const list = document.getElementById('repo-list');
    list.innerHTML = data.repos.map(path => {
        const name = path.split(/[\\/]/).pop();
        const isActive = path === data.currentRepoPath;
        return `
            <div class="list-item ${isActive ? 'active' : ''}" onclick="selectRepo('${path}')" title="${path}">
                <span style="flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${name}</span>
                <span class="delete-btn" onclick="deleteRepo(event, '${path}')">&times;</span>
            </div>
        `;
    }).join('');

    if (data.currentRepoPath) {
        document.getElementById('current-repo').innerText = data.currentRepoPath.split(/[\\/]/).pop();
        initGraph();
        loadStatus();
    } else {
        document.getElementById('commit-list').innerHTML = `
            <div style="padding: 40px; text-align: center; color: var(--text-dim);">
                <h2>Welcome to GitViewer</h2>
                <p>Select a repository from the sidebar,</p>
                <p>or <strong>drag and drop</strong> a folder anywhere on this page to add it.</p>
            </div>
        `;
        document.getElementById('status-list').innerHTML = '';
        document.getElementById('branch-list').innerHTML = '';
        document.getElementById('stash-list').innerHTML = '';
        hideDetails();
    }
}

function hideDetails() {
    document.getElementById('details-pane').classList.remove('active');
    document.getElementById('resizer').classList.remove('visible');
}

async function deleteRepo(event, repoPath) {
    event.stopPropagation();
    if (confirm(`Remove ${repoPath} from the list?`)) {
        await fetch('/api/repos/delete', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ repoPath })
        });
        loadRepos();
    }
}

async function addRepoWithPath(repoPath) {
    try {
        await fetch('/api/repos', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ repoPath })
        });
        loadRepos();
    } catch (e) {
        alert(e.message);
    }
}

async function selectRepo(repoPath) {
    await fetch('/api/repos/select', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repoPath })
    });
    loadRepos();
}

async function renderBranches(branches) {
    const list = document.getElementById('branch-list');
    list.innerHTML = branches.map(b => {
        return `<div class="list-item ${b.isCurrent ? 'active' : ''}" onclick="checkoutBranch('${b.name}')">${b.name}</div>`;
    }).join('');
}

async function renderStashes(stashes) {
    const list = document.getElementById('stash-list');
    if (stashes.length === 0) {
        list.innerHTML = '<div style="color: var(--text-dim); font-size: 0.8rem;">No stashes</div>';
        return;
    }
    list.innerHTML = stashes.map(s => `
        <div class="list-item" style="font-size: 0.85rem;">
            <span style="flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;" title="${s.message}">${s.message}</span>
            <button onclick="popStash('${s.id}')" style="background: none; border: none; color: var(--accent); cursor: pointer; padding: 0 5px; font-size: 0.75rem;">Pop</button>
        </div>
    `).join('');
}

async function initGraph() {
    try {
        const data = await apiFetch('/api/log');
        allCommits = data.nodes;
        renderCommits(allCommits);
        renderBranches(data.branches);
        renderStashes(data.stashes);
    } catch (e) { console.error(e); }
}

async function createStash() {
    const message = prompt('Enter stash message (optional):');
    if (message === null) return;
    await fetch('/api/stash', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message })
    });
    initGraph();
    loadStatus();
}

async function popStash(id) {
    if (confirm('Pop this stash? This will apply changes and remove it from the stash list.')) {
        try {
            await apiFetch('/api/stash/pop', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id })
            });
            initGraph();
            loadStatus();
        } catch (e) {
            alert('Error popping stash: ' + e.message);
        }
    }
}

function renderCommits(commits) {
    const list = document.getElementById('commit-list');
    
    // Calculate max graph depth
    let maxGraphLen = 0;
    commits.forEach(c => { if (c.graph && c.graph.length > maxGraphLen) maxGraphLen = c.graph.length; });
    const graphWidth = Math.max(80, maxGraphLen * 10);

    const html = commits.map((c, index) => {
        if (c.isGraphOnly && (!c.graph || !c.graph.trim())) return '';

        const refs = c.refs ? c.refs.replace(/[()]/g, '').split(',').map(ref => {
            const name = ref.trim();
            const isHead = name.startsWith('HEAD ->');
            const isStash = name.includes('refs/stash') || name.startsWith('stash@') || name === 'stash';
            const displayName = isHead ? name.replace('HEAD ->', '').trim() : (isStash ? name.split('/').pop() : name);
            const cls = isHead ? 'head' : (isStash ? 'stash' : '');
            return `<span class="ref-badge ${cls}">${displayName}</span>`;
        }).join('') : '';

        const graphHtml = (c.graph || '').split('').map((char, i) => {
            const trackIdx = Math.floor(i / 2);
            const color = TRACK_COLORS[trackIdx % TRACK_COLORS.length];
            if (char === ' ') return '<span class="graph-char"> </span>';
            if (char === '*' || char === '●') return `<span class="graph-char node" style="color: ${color}">●</span>`;
            return `<span class="graph-char" style="color: ${color}; opacity: 0.6;">${char}</span>`;
        }).join('');

        if (c.isGraphOnly) {
            return `
                <div class="commit graph-only" data-index="${index}">
                    <div class="commit-graph-col" style="min-width: ${graphWidth}px; width: ${graphWidth}px;">
                        ${graphHtml}
                    </div>
                </div>
            `;
        }

        return `
            <div class="commit" data-index="${index}" onclick="showDetails('${c.hash}', ${index})">
                <div class="commit-graph-col" style="min-width: ${graphWidth}px; width: ${graphWidth}px;">
                    ${graphHtml}
                </div>
                <span class="commit-hash">${c.hash.substring(0, 7)}</span>
                <div class="commit-subject">
                    <span class="commit-refs">${refs}</span>
                    ${c.subject}
                </div>
                <span class="commit-author" title="${c.author}">${c.author}</span>
                <span class="commit-date">${c.date}</span>
            </div>
        `;
    }).join('');

    list.innerHTML = html;
}

function filterCommits() {
    const term = document.getElementById('log-search').value.toLowerCase();
    const filtered = allCommits.filter(c => {
        if (c.isGraphOnly) return true;
        return (c.subject || '').toLowerCase().includes(term) || 
               (c.author || '').toLowerCase().includes(term) || 
               (c.hash || '').toLowerCase().includes(term);
    });
    renderCommits(filtered);
}

async function showDetails(hash, index) {
    selectedCommitIndex = index;
    const details = await apiFetch('/api/commit/' + hash);
    const pane = document.getElementById('details-pane');
    const header = document.getElementById('details-header');
    const content = document.getElementById('details-content');
    const resizer = document.getElementById('resizer');
    
    header.innerHTML = `
        <div style="display: flex; justify-content: space-between; align-items: flex-start;">
            <h3 style="margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; padding-right: 10px;">${details.subject || 'Commit Details'}</h3>
            <button onclick="hideDetails()" style="background: none; border: none; color: var(--text-dim); cursor: pointer; font-size: 1.2rem; padding: 0;">&times;</button>
        </div>
        <div style="margin-top: 10px; font-size: 0.85rem; color: var(--text-dim);">
            <div><strong>${details.author}</strong> committed ${details.date}</div>
            <div class="commit-hash" style="margin-top: 4px;">${details.hash}</div>
        </div>
    `;

    const fileList = details.files.split('\n').filter(l => l).map(line => {
        const parts = line.split('\t');
        return `
            <div class="file-item" onclick="showDiff('${hash}', '${parts[1]}')">
                <span class="file-status status-${parts[0][0]}">${parts[0]}</span>
                <span class="file-name" style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${parts[1]}</span>
            </div>
        `;
    }).join('');

    content.innerHTML = `
        <div style="margin-bottom: 20px; white-space: pre-wrap; line-height: 1.5;">${details.body || 'No description provided.'}</div>
        <h4 style="border-bottom: 1px solid var(--border); padding-bottom: 5px; color: var(--text-dim); text-transform: uppercase; font-size: 0.75rem; letter-spacing: 1px;">Files Changed</h4>
        <div id="file-list">${fileList}</div>
    `;
    
    pane.classList.add('active');
    resizer.classList.add('visible');

    document.querySelectorAll('.commit').forEach(el => {
        if (parseInt(el.dataset.index) === index) el.classList.add('selected');
        else el.classList.remove('selected');
    });
}

async function showDiff(hash, path) {
    const res = await apiFetch(`/api/diff?hash=${hash}&path=${encodeURIComponent(path)}`);
    const header = document.getElementById('details-header');
    const content = document.getElementById('details-content');
    const isSpecial = hash === 'staged' || hash === 'unstaged';
    
    header.innerHTML = `
        <div style="display: flex; align-items: center; gap: 10px;">
            <button onclick="${isSpecial ? 'loadStatus()' : `showDetails('${hash}', ${selectedCommitIndex})`}" style="background: none; border: 1px solid var(--border); color: var(--text-main); cursor: pointer; padding: 4px 8px; border-radius: 4px;">&larr; Back</button>
            <h3 style="margin: 0; font-size: 1rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1;">${path}</h3>
        </div>
    `;

    if (!res.diff) {
        content.innerHTML = '<div style="padding: 20px; color: var(--text-dim);">No changes or binary file.</div>';
        return;
    }

    let l = 0, r = 0;
    const diffLines = res.diff.split('\n').map(line => {
        let cls = '';
        if (line.startsWith('@@')) {
            cls = 'diff-info';
            const m = line.match(/@@ -(\d+),?\d* \+(\d+),?\d* @@/);
            if (m) { l = parseInt(m[1]) - 1; r = parseInt(m[2]) - 1; }
        } else if (line.startsWith('+')) { cls = 'diff-add'; r++; }
        else if (line.startsWith('-')) { cls = 'diff-sub'; l++; }
        else if (line.startsWith('index') || line.startsWith('---') || line.startsWith('+++')) cls = 'diff-meta';
        else { l++; r++; }

        const n = cls === 'diff-add' ? r : (cls === 'diff-sub' ? l : (cls === 'diff-info' ? '@@' : l));
        return `<div class="diff-line ${cls}"><div class="diff-num">${n}</div><div class="diff-content">${line}</div></div>`;
    }).join('');

    content.innerHTML = `<pre>${diffLines}</pre>`;
}

async function loadStatus() {
    try {
        const data = await apiFetch('/api/status');
        const list = document.getElementById('status-list');
        const form = document.getElementById('commit-form');
        
        if (data.files.length === 0) {
            list.innerHTML = '<div style="color: var(--text-dim); font-size: 0.8rem;">No changes</div>';
            form.style.display = 'none';
            return;
        }

        form.style.display = 'block';
        list.innerHTML = data.files.map(f => {
            const isS = f.status[0] !== ' ' && f.status[0] !== '?';
            const action = isS ? 'unstageFile' : 'stageFile';
            const label = isS ? '−' : '+';
            const dHash = isS ? 'staged' : 'unstaged';
            return `
                <div class="file-item" style="padding: 2px 5px;">
                    <span class="file-status status-${f.status.trim()[0]}" style="font-size: 0.7rem;">${f.status}</span>
                    <span onclick="showDiff('${dHash}', '${f.path}')" style="flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${f.path}</span>
                    <button onclick="${action}('${f.path}')" style="background: none; border: none; color: var(--text-dim); cursor: pointer; padding: 0 5px; font-size: 1.1rem;">${label}</button>
                </div>
            `;
        }).join('');
    } catch (e) { console.error(e); }
}

async function stageFile(path) { await fetch('/api/stage', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path }) }); loadStatus(); }
async function unstageFile(path) { await fetch('/api/unstage', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path }) }); loadStatus(); }

async function commitChanges() {
    const msg = document.getElementById('commit-msg').value.trim();
    if (!msg) return alert('Enter a commit message');
    const res = await fetch('/api/commit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message: msg }) });
    if (res.ok) { document.getElementById('commit-msg').value = ''; loadRepos(); }
    else alert('Commit failed: ' + await res.text());
}

async function checkoutBranch(branch) {
    if (confirm(`Checkout branch ${branch}?`)) {
        const res = await fetch('/api/checkout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ branch }) });
        if (res.ok) loadRepos();
        else alert('Error: ' + await res.text());
    }
}

async function handleDrop(event) {
    event.preventDefault();
    const items = event.dataTransfer.items;
    if (items.length > 0) {
        const item = items[0].webkitGetAsEntry();
        if (item && item.isDirectory) {
            const path = prompt(`Detected folder: ${item.name}. Please confirm or enter the full absolute path:`, `C:\\git\\${item.name}`);
            if (path) addRepoWithPath(path);
        }
    }
}

// Keyboard Navigation
window.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
    
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const commits = allCommits.filter(c => !c.isGraphOnly);
        let nextIndex = selectedCommitIndex + (e.key === 'ArrowDown' ? 1 : -1);
        if (nextIndex >= 0 && nextIndex < commits.length) {
            const commit = commits[nextIndex];
            showDetails(commit.hash, nextIndex);
            document.querySelector(`[data-index="${nextIndex}"]`)?.scrollIntoView({ block: 'nearest' });
        }
    }
});

// Resizing Logic
const resizer = document.getElementById('resizer');
const rightPane = document.getElementById('details-pane');
let isResizing = false;

resizer.addEventListener('mousedown', (e) => {
    isResizing = true;
    document.body.style.cursor = 'col-resize';
    resizer.classList.add('active');
});

window.addEventListener('mousemove', (e) => {
    if (!isResizing) return;
    const width = window.innerWidth - e.clientX;
    if (width > 200 && width < window.innerWidth - 300) {
        rightPane.style.width = width + 'px';
        localStorage.setItem('details-pane-width', width);
    }
});

window.addEventListener('mouseup', () => {
    isResizing = false;
    document.body.style.cursor = 'default';
    resizer.classList.remove('active');
});

// Load saved width
const savedWidth = localStorage.getItem('details-pane-width');
if (savedWidth) {
    rightPane.style.width = savedWidth + 'px';
}

function init() { loadRepos(); }
init();
