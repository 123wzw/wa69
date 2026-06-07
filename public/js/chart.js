const API_BASE = '/api';
const params = new URLSearchParams(window.location.search);
const projectId = params.get('id');
const userId = 'user_' + Math.random().toString(36).substr(2, 9);

let timeSeriesData = [];
let annotations = [];
let ws = null;
let canvas, ctx;
let padding = { top: 30, right: 30, bottom: 50, left: 60 };
let chartWidth, chartHeight;
let isDragging = false;
let dragStart = null;
let dragCurrent = null;
let dataRange = { minTime: 0, maxTime: 1, minValue: 0, maxValue: 1 };

function timeToX(t) {
  return padding.left + (t - dataRange.minTime) / (dataRange.maxTime - dataRange.minTime) * chartWidth;
}

function valueToY(v) {
  return padding.top + (1 - (v - dataRange.minValue) / (dataRange.maxValue - dataRange.minValue)) * chartHeight;
}

function xToTime(x) {
  return dataRange.minTime + (x - padding.left) / chartWidth * (dataRange.maxTime - dataRange.minTime);
}

function initCanvas() {
  canvas = document.getElementById('chartCanvas');
  ctx = canvas.getContext('2d');
  resizeCanvas();
  window.addEventListener('resize', resizeCanvas);
}

function resizeCanvas() {
  const rect = canvas.parentElement.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  canvas.width = rect.width * dpr;
  canvas.height = 400 * dpr;
  canvas.style.width = rect.width + 'px';
  canvas.style.height = '400px';
  ctx.scale(dpr, dpr);
  chartWidth = rect.width - padding.left - padding.right;
  chartHeight = 400 - padding.top - padding.bottom;
  draw();
}

function draw() {
  if (!ctx) return;
  
  const rect = canvas.getBoundingClientRect();
  ctx.clearRect(0, 0, rect.width, 400);
  
  drawGrid();
  drawAxes();
  drawAnnotations();
  drawLine();
  drawDragRect();
}

function drawGrid() {
  ctx.strokeStyle = '#e0e0e0';
  ctx.lineWidth = 1;
  
  const timeSteps = 5;
  for (let i = 0; i <= timeSteps; i++) {
    const t = dataRange.minTime + (dataRange.maxTime - dataRange.minTime) * i / timeSteps;
    const x = timeToX(t);
    ctx.beginPath();
    ctx.moveTo(x, padding.top);
    ctx.lineTo(x, padding.top + chartHeight);
    ctx.stroke();
  }
  
  const valueSteps = 5;
  for (let i = 0; i <= valueSteps; i++) {
    const v = dataRange.minValue + (dataRange.maxValue - dataRange.minValue) * i / valueSteps;
    const y = valueToY(v);
    ctx.beginPath();
    ctx.moveTo(padding.left, y);
    ctx.lineTo(padding.left + chartWidth, y);
    ctx.stroke();
  }
}

function drawAxes() {
  ctx.strokeStyle = '#333';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(padding.left, padding.top);
  ctx.lineTo(padding.left, padding.top + chartHeight);
  ctx.lineTo(padding.left + chartWidth, padding.top + chartHeight);
  ctx.stroke();
  
  ctx.fillStyle = '#666';
  ctx.font = '12px sans-serif';
  ctx.textAlign = 'center';
  
  const timeSteps = 5;
  for (let i = 0; i <= timeSteps; i++) {
    const t = dataRange.minTime + (dataRange.maxTime - dataRange.minTime) * i / timeSteps;
    const x = timeToX(t);
    ctx.fillText(t.toFixed(2), x, padding.top + chartHeight + 20);
  }
  
  ctx.textAlign = 'right';
  const valueSteps = 5;
  for (let i = 0; i <= valueSteps; i++) {
    const v = dataRange.minValue + (dataRange.maxValue - dataRange.minValue) * i / valueSteps;
    const y = valueToY(v);
    ctx.fillText(v.toFixed(2), padding.left - 10, y + 4);
  }
  
  ctx.textAlign = 'center';
  ctx.fillText('时间', padding.left + chartWidth / 2, padding.top + chartHeight + 40);
  ctx.save();
  ctx.translate(15, padding.top + chartHeight / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.fillText('数值', 0, 0);
  ctx.restore();
}

function drawLine() {
  if (timeSeriesData.length === 0) return;
  
  ctx.strokeStyle = '#3498db';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  
  timeSeriesData.forEach((point, i) => {
    const x = timeToX(point.timestamp);
    const y = valueToY(point.value);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  
  ctx.stroke();
}

function drawAnnotations() {
  annotations.forEach(ann => {
    const x1 = timeToX(ann.startTime);
    const x2 = timeToX(ann.endTime);
    
    ctx.fillStyle = ann.color + '30';
    ctx.fillRect(x1, padding.top, x2 - x1, chartHeight);
    
    ctx.strokeStyle = ann.color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x1, padding.top);
    ctx.lineTo(x1, padding.top + chartHeight);
    ctx.moveTo(x2, padding.top);
    ctx.lineTo(x2, padding.top + chartHeight);
    ctx.stroke();
    
    if (ann.label) {
      ctx.fillStyle = ann.color;
      ctx.font = '11px sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(ann.label, x1 + 4, padding.top + 15);
    }
  });
}

function drawDragRect() {
  if (!isDragging || !dragStart || !dragCurrent) return;
  
  const x1 = Math.min(dragStart.x, dragCurrent.x);
  const x2 = Math.max(dragStart.x, dragCurrent.x);
  const color = document.getElementById('annotColor').value;
  
  ctx.fillStyle = color + '40';
  ctx.fillRect(x1, padding.top, x2 - x1, chartHeight);
  
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.setLineDash([5, 5]);
  ctx.strokeRect(x1, padding.top, x2 - x1, chartHeight);
  ctx.setLineDash([]);
}

function setupCanvasEvents() {
  canvas.addEventListener('mousedown', (e) => {
    if (timeSeriesData.length === 0) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    if (x < padding.left || x > padding.left + chartWidth) return;
    isDragging = true;
    dragStart = { x };
    dragCurrent = { x };
  });
  
  canvas.addEventListener('mousemove', (e) => {
    if (!isDragging) return;
    const rect = canvas.getBoundingClientRect();
    let x = e.clientX - rect.left;
    x = Math.max(padding.left, Math.min(padding.left + chartWidth, x));
    dragCurrent = { x };
    draw();
  });
  
  canvas.addEventListener('mouseup', (e) => {
    if (!isDragging) return;
    isDragging = false;
    
    if (dragStart && dragCurrent) {
      const x1 = Math.min(dragStart.x, dragCurrent.x);
      const x2 = Math.max(dragStart.x, dragCurrent.x);
      
      if (x2 - x1 > 5) {
        const startTime = xToTime(x1);
        const endTime = xToTime(x2);
        const label = document.getElementById('annotLabel').value;
        const color = document.getElementById('annotColor').value;
        
        const annotation = {
          id: 'ann_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5),
          startTime,
          endTime,
          label,
          color,
          createdAt: Date.now(),
          createdBy: userId
        };
        
        sendAnnotation(annotation);
      }
    }
    
    dragStart = null;
    dragCurrent = null;
    draw();
  });
  
  canvas.addEventListener('mouseleave', () => {
    if (isDragging) {
      isDragging = false;
      dragStart = null;
      dragCurrent = null;
      draw();
    }
  });
}

function sendAnnotation(annotation) {
  if (ws && ws.readyState === 1) {
    ws.send(JSON.stringify({
      type: 'add_annotation',
      annotation,
      userId
    }));
  }
  annotations.push(annotation);
  updateAnnotationList();
  draw();
}

function deleteAnnotation(id) {
  annotations = annotations.filter(a => a.id !== id);
  if (ws && ws.readyState === 1) {
    ws.send(JSON.stringify({
      type: 'delete_annotation',
      annotationId: id,
      userId
    }));
  }
  updateAnnotationList();
  draw();
}

function updateAnnotationList() {
  document.getElementById('annotCount').textContent = annotations.length;
  const container = document.getElementById('annotationItems');
  
  if (annotations.length === 0) {
    container.innerHTML = '<div class="empty-state">暂无标注，在图表上拖拽鼠标开始标注</div>';
    return;
  }
  
  container.innerHTML = annotations.map(a => `
    <div class="annotation-item">
      <div class="annotation-color" style="background: ${a.color}"></div>
      <div class="annotation-info">
        <div><strong>${escapeHtml(a.label || '未命名')}</strong></div>
        <div class="time-range">${a.startTime.toFixed(3)} - ${a.endTime.toFixed(3)}</div>
      </div>
      <button class="btn btn-danger" style="padding: 0.3rem 0.6rem; font-size: 0.8rem;" onclick="deleteAnnotation('${a.id}')">删除</button>
    </div>
  `).join('');
}

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

function initWebSocket() {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  ws = new WebSocket(`${protocol}//${window.location.host}`);
  
  ws.onopen = () => {
    document.getElementById('connStatus').textContent = '已连接';
    document.getElementById('connStatus').className = 'connection-status status-connected';
    ws.send(JSON.stringify({ type: 'join_project', projectId }));
  };
  
  ws.onclose = () => {
    document.getElementById('connStatus').textContent = '未连接';
    document.getElementById('connStatus').className = 'connection-status status-disconnected';
    setTimeout(initWebSocket, 3000);
  };
  
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    
    if (msg.type === 'init_annotations') {
      annotations = msg.annotations.map(a => ({
        id: a.id,
        startTime: a.start_time || a.startTime,
        endTime: a.end_time || a.endTime,
        label: a.label,
        color: a.color,
        createdAt: a.created_at || a.createdAt,
        createdBy: a.created_by || a.createdBy
      }));
      updateAnnotationList();
      draw();
    }
    
    if (msg.type === 'annotation_added') {
      if (!annotations.find(a => a.id === msg.annotation.id)) {
        annotations.push(msg.annotation);
        updateAnnotationList();
        draw();
      }
    }
    
    if (msg.type === 'annotation_deleted') {
      annotations = annotations.filter(a => a.id !== msg.annotationId);
      updateAnnotationList();
      draw();
    }
    
    if (msg.type === 'rollback') {
      annotations = msg.annotations;
      updateAnnotationList();
      draw();
    }
  };
}

async function loadProject() {
  const res = await fetch(`${API_BASE}/projects/${projectId}`);
  const project = await res.json();
  document.getElementById('projectTitle').textContent = project.name;
}

async function loadData() {
  const res = await fetch(`${API_BASE}/projects/${projectId}/data`);
  timeSeriesData = await res.json();
  
  if (timeSeriesData.length > 0) {
    const times = timeSeriesData.map(d => d.timestamp);
    const values = timeSeriesData.map(d => d.value);
    dataRange.minTime = Math.min(...times);
    dataRange.maxTime = Math.max(...times);
    dataRange.minValue = Math.min(...values);
    dataRange.maxValue = Math.max(...values);
    
    const vPadding = (dataRange.maxValue - dataRange.minValue) * 0.1;
    dataRange.minValue -= vPadding;
    dataRange.maxValue += vPadding;
  }
  
  draw();
}

async function uploadCSV(file) {
  const formData = new FormData();
  formData.append('file', file);
  
  const res = await fetch(`${API_BASE}/projects/${projectId}/upload`, {
    method: 'POST',
    body: formData
  });
  
  if (res.ok) {
    await loadData();
  } else {
    const err = await res.json();
    alert('上传失败: ' + err.error);
  }
}

async function loadSnapshots() {
  const res = await fetch(`${API_BASE}/projects/${projectId}/snapshots`);
  const snapshots = await res.json();
  const container = document.getElementById('snapshotList');
  
  if (snapshots.length === 0) {
    container.innerHTML = '<div class="empty-state">暂无快照</div>';
    return;
  }
  
  container.innerHTML = snapshots.map(s => `
    <div class="snapshot-item" onclick="rollbackTo(${s.id})">
      <div><strong>#${s.id}</strong> ${escapeHtml(s.createdBy || 'system')}</div>
      <div class="time">${new Date(s.createdAt).toLocaleString('zh-CN')}</div>
    </div>
  `).join('');
}

async function rollbackTo(snapshotId) {
  if (!confirm('确定回滚到此快照？当前标注将被替换。')) return;
  
  await fetch(`${API_BASE}/projects/${projectId}/rollback/${snapshotId}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userId })
  });
  
  closeSidebar();
}

function toggleSidebar() {
  const sidebar = document.getElementById('sidebar');
  const overlay = document.getElementById('overlay');
  const active = sidebar.classList.toggle('active');
  overlay.classList.toggle('active', active);
  if (active) loadSnapshots();
}

function closeSidebar() {
  document.getElementById('sidebar').classList.remove('active');
  document.getElementById('overlay').classList.remove('active');
}

let currentExportTaskId = null;
let exportPollInterval = null;

function openExportModal() {
  document.getElementById('exportModal').classList.add('active');
  document.getElementById('exportStatus').textContent = '准备导出...';
  document.getElementById('progressBar').style.width = '0%';
  document.getElementById('progressText').textContent = '0%';
  document.getElementById('closeExportBtn').disabled = true;
  document.getElementById('downloadBtn').style.display = 'none';
  document.getElementById('downloadBtn').disabled = true;
  startExport();
}

function closeExportModal() {
  document.getElementById('exportModal').classList.remove('active');
  if (exportPollInterval) {
    clearInterval(exportPollInterval);
    exportPollInterval = null;
  }
  currentExportTaskId = null;
}

async function startExport() {
  if (annotations.length === 0) {
    document.getElementById('exportStatus').textContent = '⚠️ 没有标注数据可导出';
    document.getElementById('progressText').textContent = '';
    document.getElementById('closeExportBtn').disabled = false;
    return;
  }
  
  try {
    document.getElementById('exportStatus').textContent = '正在生成导出文件...';
    const res = await fetch(`${API_BASE}/projects/${projectId}/export`, { method: 'POST' });
    const data = await res.json();
    currentExportTaskId = data.taskId;
    
    exportPollInterval = setInterval(() => pollExportProgress(), 500);
  } catch (err) {
    document.getElementById('exportStatus').textContent = '导出启动失败: ' + err.message;
    document.getElementById('closeExportBtn').disabled = false;
  }
}

async function pollExportProgress() {
  if (!currentExportTaskId) return;
  
  try {
    const res = await fetch(`${API_BASE}/projects/${projectId}/export/${currentExportTaskId}`);
    
    if (res.status === 404) {
      clearInterval(exportPollInterval);
      document.getElementById('exportStatus').textContent = '导出任务不存在';
      document.getElementById('closeExportBtn').disabled = false;
      return;
    }
    
    const data = await res.json();
    
    if (res.headers.get('Content-Disposition') || data.status === 'completed') {
      clearInterval(exportPollInterval);
      
      if (res.headers.get('Content-Disposition')) {
        const blob = await res.blob();
        downloadBlob(blob, getFilenameFromDisposition(res.headers));
        document.getElementById('exportStatus').textContent = '✅ 导出完成，已开始下载';
        document.getElementById('progressBar').style.width = '100%';
        document.getElementById('progressText').textContent = '100%';
      } else {
        document.getElementById('exportStatus').textContent = '✅ 导出完成';
        document.getElementById('progressBar').style.width = '100%';
        document.getElementById('progressText').textContent = '100%';
        triggerDownload();
      }
      
      document.getElementById('closeExportBtn').disabled = false;
      document.getElementById('downloadBtn').style.display = 'inline-block';
      document.getElementById('downloadBtn').disabled = false;
      return;
    }
    
    if (data.status === 'failed') {
      clearInterval(exportPollInterval);
      document.getElementById('exportStatus').textContent = '❌ 导出失败: ' + (data.error || '未知错误');
      document.getElementById('closeExportBtn').disabled = false;
      return;
    }
    
    const percent = data.percent || 0;
    document.getElementById('progressBar').style.width = percent + '%';
    document.getElementById('progressText').textContent = percent + '%';
    
    if (data.status === 'running') {
      document.getElementById('exportStatus').textContent = `正在处理中 (${data.progress || 0}/${data.total || 0})...`;
    }
    
  } catch (err) {
    console.error('Poll export error:', err);
  }
}

async function triggerDownload() {
  if (!currentExportTaskId) return;
  try {
    const res = await fetch(`${API_BASE}/projects/${projectId}/export/${currentExportTaskId}`);
    if (res.ok && res.headers.get('Content-Disposition')) {
      const blob = await res.blob();
      downloadBlob(blob, getFilenameFromDisposition(res.headers));
    }
  } catch (err) {
    alert('下载失败: ' + err.message);
  }
}

function getFilenameFromDisposition(headers) {
  const disp = headers.get('Content-Disposition');
  if (disp) {
    const match = disp.match(/filename="?([^"]+)"?/);
    if (match) return match[1];
  }
  return 'annotations.json';
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

async function init() {
  if (!projectId) {
    window.location.href = 'index.html';
    return;
  }
  
  initCanvas();
  setupCanvasEvents();
  
  document.getElementById('csvFile').addEventListener('change', (e) => {
    if (e.target.files[0]) uploadCSV(e.target.files[0]);
  });
  
  document.getElementById('historyBtn').addEventListener('click', toggleSidebar);
  document.getElementById('overlay').addEventListener('click', closeSidebar);
  
  document.getElementById('exportBtn').addEventListener('click', openExportModal);
  document.getElementById('closeExportBtn').addEventListener('click', closeExportModal);
  document.getElementById('downloadBtn').addEventListener('click', triggerDownload);
  
  document.getElementById('exportModal').addEventListener('click', (e) => {
    if (e.target.id === 'exportModal' && document.getElementById('closeExportBtn').disabled === false) {
      closeExportModal();
    }
  });
  
  await loadProject();
  await loadData();
  initWebSocket();
}

window.deleteAnnotation = deleteAnnotation;
window.rollbackTo = rollbackTo;

init();
