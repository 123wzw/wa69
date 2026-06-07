const API_BASE = '/api';

async function fetchProjects() {
  const res = await fetch(`${API_BASE}/projects`);
  return res.json();
}

async function createProject(name) {
  const res = await fetch(`${API_BASE}/projects`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name })
  });
  return res.json();
}

async function deleteProject(id) {
  await fetch(`${API_BASE}/projects/${id}`, { method: 'DELETE' });
}

function formatDate(ts) {
  return new Date(ts).toLocaleString('zh-CN');
}

function renderProjects(projects) {
  const list = document.getElementById('projectList');
  
  if (projects.length === 0) {
    list.innerHTML = '<div class="empty-state">暂无项目，点击右上角创建第一个项目</div>';
    return;
  }

  list.innerHTML = projects.map(p => `
    <div class="project-card">
      <h3>${escapeHtml(p.name)}</h3>
      <div class="meta">
        创建于: ${formatDate(p.created_at)}<br>
        更新于: ${formatDate(p.updated_at)}
      </div>
      <div class="actions">
        <button class="btn btn-primary" onclick="openProject('${p.id}')">打开</button>
        <button class="btn btn-danger" onclick="confirmDelete('${p.id}', '${escapeHtml(p.name)}')">删除</button>
      </div>
    </div>
  `).join('');
}

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

function openProject(id) {
  window.location.href = `project.html?id=${id}`;
}

function confirmDelete(id, name) {
  if (confirm(`确定要删除项目"${name}"吗？此操作不可恢复。`)) {
    deleteProject(id).then(() => loadProjects());
  }
}

async function loadProjects() {
  const projects = await fetchProjects();
  renderProjects(projects);
}

document.getElementById('createProjectBtn').addEventListener('click', () => {
  document.getElementById('createModal').classList.add('active');
});

document.getElementById('cancelBtn').addEventListener('click', () => {
  document.getElementById('createModal').classList.remove('active');
});

document.getElementById('confirmBtn').addEventListener('click', async () => {
  const name = document.getElementById('projectName').value.trim() || '未命名项目';
  await createProject(name);
  document.getElementById('createModal').classList.remove('active');
  loadProjects();
});

document.getElementById('createModal').addEventListener('click', (e) => {
  if (e.target.id === 'createModal') {
    document.getElementById('createModal').classList.remove('active');
  }
});

loadProjects();
