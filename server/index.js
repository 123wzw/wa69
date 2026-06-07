const express = require('express');
const cors = require('cors');
const multer = require('multer');
const { WebSocketServer } = require('ws');
const http = require('http');
const { v4: uuidv4 } = require('uuid');
const fs = require('fs');
const path = require('path');
const { initDB, run, get, all } = require('./db');
const sqlite3 = require('sqlite3').verbose();

const app = express();

const db = new sqlite3.Database(path.join(__dirname, '..', 'data', 'app.db'));
const server = http.createServer(app);
const wss = new WebSocketServer({ server });

const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, '..', 'public')));

const upload = multer({ dest: path.join(__dirname, '..', 'data', 'uploads') });

const projectConnections = new Map();
const projectOperationQueues = new Map();
const exportTasks = new Map();

const EXPORT_DIR = path.join(__dirname, '..', 'data', 'exports');
if (!fs.existsSync(EXPORT_DIR)) {
  fs.mkdirSync(EXPORT_DIR, { recursive: true });
}

function enqueueProjectOperation(projectId, operation) {
  if (!projectOperationQueues.has(projectId)) {
    projectOperationQueues.set(projectId, Promise.resolve());
  }
  const queue = projectOperationQueues.get(projectId);
  const newPromise = queue.then(
    () => operation(),
    (err) => {
      console.error(`[Project ${projectId}] Previous operation failed, continuing queue:`, err.message);
      return operation();
    }
  );
  projectOperationQueues.set(projectId, newPromise);
  return newPromise;
}

function broadcastToProject(projectId, message, excludeWs = null) {
  const clients = projectConnections.get(projectId) || new Set();
  const msgStr = JSON.stringify(message);
  clients.forEach(client => {
    try {
      if (client !== excludeWs && client.readyState === 1) {
        client.send(msgStr);
      }
    } catch (err) {
      console.error(`[Project ${projectId}] Failed to send message to client:`, err.message);
    }
  });
}

function parseCSV(content) {
  const lines = content.trim().split('\n');
  if (lines.length < 2) return [];
  
  const headers = lines[0].split(',').map(h => h.trim().toLowerCase());
  const timeIdx = headers.findIndex(h => h.includes('time') || h.includes('timestamp') || h === 't');
  const valueIdx = headers.findIndex(h => h.includes('value') || h.includes('sensor') || h === 'v' || timeIdx === 0 ? 1 : 0);
  
  const data = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(',').map(c => c.trim());
    if (cols.length >= 2) {
      const t = parseFloat(cols[timeIdx >= 0 ? timeIdx : 0]);
      const v = parseFloat(cols[valueIdx >= 0 ? valueIdx : 1]);
      if (!isNaN(t) && !isNaN(v)) {
        data.push({ timestamp: t, value: v });
      }
    }
  }
  return data.sort((a, b) => a.timestamp - b.timestamp);
}

wss.on('connection', (ws) => {
  let currentProjectId = null;

  ws.on('message', async (data) => {
    try {
      const msg = JSON.parse(data.toString());
      
      if (msg.type === 'join_project') {
        if (currentProjectId) {
          const prevClients = projectConnections.get(currentProjectId);
          if (prevClients) prevClients.delete(ws);
        }
        currentProjectId = msg.projectId;
        if (!projectConnections.has(currentProjectId)) {
          projectConnections.set(currentProjectId, new Set());
        }
        projectConnections.get(currentProjectId).add(ws);
        
        const annotations = await all(
          'SELECT * FROM annotations WHERE project_id = ? ORDER BY start_time',
          [currentProjectId]
        );
        ws.send(JSON.stringify({ type: 'init_annotations', annotations }));
      }
      
      if (msg.type === 'add_annotation' && currentProjectId) {
        const annotation = {
          id: msg.annotation.id || uuidv4(),
          project_id: currentProjectId,
          start_time: msg.annotation.startTime,
          end_time: msg.annotation.endTime,
          label: msg.annotation.label || '',
          color: msg.annotation.color || '#ff6b6b',
          created_at: Date.now(),
          created_by: msg.userId || 'anonymous'
        };
        
        enqueueProjectOperation(currentProjectId, async () => {
          await run(
            `INSERT INTO annotations (id, project_id, start_time, end_time, label, color, created_at, created_by)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [annotation.id, annotation.project_id, annotation.start_time, annotation.end_time, 
             annotation.label, annotation.color, annotation.created_at, annotation.created_by]
          );
          
          await run(
            `UPDATE projects SET updated_at = ? WHERE id = ?`,
            [Date.now(), currentProjectId]
          );
          
          const annotations = await all(
            'SELECT * FROM annotations WHERE project_id = ? ORDER BY start_time',
            [currentProjectId]
          );
          await run(
            `INSERT INTO snapshots (project_id, annotations_json, created_at, created_by)
             VALUES (?, ?, ?, ?)`,
            [currentProjectId, JSON.stringify(annotations), Date.now(), msg.userId || 'anonymous']
          );
          
          broadcastToProject(currentProjectId, {
            type: 'annotation_added',
            annotation: {
              id: annotation.id,
              startTime: annotation.start_time,
              endTime: annotation.end_time,
              label: annotation.label,
              color: annotation.color,
              createdAt: annotation.created_at,
              createdBy: annotation.created_by
            }
          }, ws);
        }).catch(err => {
          console.error(`[Project ${currentProjectId}] add_annotation failed:`, err.message);
        });
      }
      
      if (msg.type === 'delete_annotation' && currentProjectId) {
        const annotationId = msg.annotationId;
        
        enqueueProjectOperation(currentProjectId, async () => {
          await run('DELETE FROM annotations WHERE id = ? AND project_id = ?', 
            [annotationId, currentProjectId]);
          
          await run(
            `UPDATE projects SET updated_at = ? WHERE id = ?`,
            [Date.now(), currentProjectId]
          );
          
          const annotations = await all(
            'SELECT * FROM annotations WHERE project_id = ? ORDER BY start_time',
            [currentProjectId]
          );
          await run(
            `INSERT INTO snapshots (project_id, annotations_json, created_at, created_by)
             VALUES (?, ?, ?, ?)`,
            [currentProjectId, JSON.stringify(annotations), Date.now(), msg.userId || 'anonymous']
          );
          
          broadcastToProject(currentProjectId, {
            type: 'annotation_deleted',
            annotationId: annotationId
          }, ws);
        }).catch(err => {
          console.error(`[Project ${currentProjectId}] delete_annotation failed:`, err.message);
        });
      }
      
    } catch (err) {
      console.error('WebSocket error:', err);
    }
  });

  ws.on('close', () => {
    try {
      if (currentProjectId) {
        const clients = projectConnections.get(currentProjectId);
        if (clients) clients.delete(ws);
      }
    } catch (err) {
      console.error('Error during WebSocket close cleanup:', err.message);
    }
  });

  ws.on('error', (err) => {
    console.error('WebSocket connection error:', err.message);
  });
});

app.get('/api/projects', async (req, res) => {
  try {
    const projects = await all('SELECT * FROM projects ORDER BY updated_at DESC');
    res.json(projects);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/projects', async (req, res) => {
  try {
    const id = uuidv4();
    const now = Date.now();
    await run(
      'INSERT INTO projects (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)',
      [id, req.body.name || 'New Project', now, now]
    );
    const project = await get('SELECT * FROM projects WHERE id = ?', [id]);
    res.status(201).json(project);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/projects/:id', async (req, res) => {
  try {
    const project = await get('SELECT * FROM projects WHERE id = ?', [req.params.id]);
    if (!project) return res.status(404).json({ error: 'Project not found' });
    res.json(project);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/projects/:id', async (req, res) => {
  try {
    await run('DELETE FROM projects WHERE id = ?', [req.params.id]);
    res.status(204).send();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/projects/:id/upload', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
    
    const content = fs.readFileSync(req.file.path, 'utf-8');
    const data = parseCSV(content);
    
    if (data.length === 0) {
      fs.unlinkSync(req.file.path);
      return res.status(400).json({ error: 'No valid data found in CSV' });
    }
    
    await run('DELETE FROM timeseries_data WHERE project_id = ?', [req.params.id]);
    
    const stmt = db.prepare('INSERT INTO timeseries_data (project_id, timestamp, value) VALUES (?, ?, ?)');
    for (const point of data) {
      await new Promise((resolve, reject) => {
        stmt.run(req.params.id, point.timestamp, point.value, (err) => {
          if (err) reject(err);
          else resolve();
        });
      });
    }
    
    await run('UPDATE projects SET updated_at = ? WHERE id = ?', [Date.now(), req.params.id]);
    
    fs.unlinkSync(req.file.path);
    
    res.json({ count: data.length, minTime: data[0].timestamp, maxTime: data[data.length - 1].timestamp });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/projects/:id/data', async (req, res) => {
  try {
    const data = await all(
      'SELECT timestamp, value FROM timeseries_data WHERE project_id = ? ORDER BY timestamp',
      [req.params.id]
    );
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/projects/:id/annotations', async (req, res) => {
  try {
    const annotations = await all(
      'SELECT * FROM annotations WHERE project_id = ? ORDER BY start_time',
      [req.params.id]
    );
    res.json(annotations.map(a => ({
      id: a.id,
      startTime: a.start_time,
      endTime: a.end_time,
      label: a.label,
      color: a.color,
      createdAt: a.created_at,
      createdBy: a.created_by
    })));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/projects/:id/snapshots', async (req, res) => {
  try {
    const snapshots = await all(
      'SELECT id, created_at, created_by FROM snapshots WHERE project_id = ? ORDER BY created_at DESC LIMIT 50',
      [req.params.id]
    );
    res.json(snapshots.map(s => ({
      id: s.id,
      createdAt: s.created_at,
      createdBy: s.created_by
    })));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/projects/:id/rollback/:snapshotId', async (req, res) => {
  const projectId = req.params.id;
  
  try {
    await enqueueProjectOperation(projectId, async () => {
      const snapshot = await get(
        'SELECT * FROM snapshots WHERE id = ? AND project_id = ?',
        [req.params.snapshotId, projectId]
      );
      if (!snapshot) {
        res.status(404).json({ error: 'Snapshot not found' });
        return;
      }
      
      const annotations = JSON.parse(snapshot.annotations_json);
      
      await run('DELETE FROM annotations WHERE project_id = ?', [projectId]);
      
      for (const a of annotations) {
        await run(
          `INSERT INTO annotations (id, project_id, start_time, end_time, label, color, created_at, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [a.id, projectId, a.start_time, a.end_time, a.label, a.color, a.created_at, a.created_by]
        );
      }
      
      await run('UPDATE projects SET updated_at = ? WHERE id = ?', [Date.now(), projectId]);
      
      const newAnnotations = await all(
        'SELECT * FROM annotations WHERE project_id = ? ORDER BY start_time',
        [projectId]
      );
      await run(
        `INSERT INTO snapshots (project_id, annotations_json, created_at, created_by)
         VALUES (?, ?, ?, ?)`,
        [projectId, JSON.stringify(newAnnotations), Date.now(), req.body.userId || 'rollback']
      );
      
      broadcastToProject(projectId, {
        type: 'rollback',
        annotations: newAnnotations.map(a => ({
          id: a.id,
          startTime: a.start_time,
          endTime: a.end_time,
          label: a.label,
          color: a.color,
          createdAt: a.created_at,
          createdBy: a.created_by
        }))
      });
      
      res.json({ success: true });
    });
  } catch (err) {
    console.error(`[Project ${projectId}] Rollback failed:`, err.message);
    if (!res.headersSent) {
      res.status(500).json({ error: err.message });
    }
  }
});

app.post('/api/projects/:id/export', async (req, res) => {
  const projectId = req.params.id;
  const taskId = uuidv4();
  
  const task = {
    id: taskId,
    projectId,
    status: 'pending',
    progress: 0,
    total: 0,
    filePath: null,
    createdAt: Date.now(),
    error: null
  };
  exportTasks.set(taskId, task);
  
  res.json({ taskId });
  
  setImmediate(async () => {
    try {
      task.status = 'running';
      task.progress = 0;
      
      const project = await get('SELECT * FROM projects WHERE id = ?', [projectId]);
      if (!project) {
        task.status = 'failed';
        task.error = 'Project not found';
        return;
      }
      
      const annotations = await all(
        'SELECT * FROM annotations WHERE project_id = ? ORDER BY start_time',
        [projectId]
      );
      const dataPoints = await all(
        'SELECT COUNT(*) as count FROM timeseries_data WHERE project_id = ?',
        [projectId]
      );
      
      task.total = annotations.length + dataPoints[0].count;
      
      const safeName = project.name.replace(/[<>:"/\\|?*]/g, '_');
      const fileName = `${safeName}_annotations_${Date.now()}.json`;
      const filePath = path.join(EXPORT_DIR, taskId + '_' + fileName);
      
      const writeStream = fs.createWriteStream(filePath, { encoding: 'utf8' });
      
      writeStream.write('{\n');
      writeStream.write(`  "projectId": "${projectId}",\n`);
      writeStream.write(`  "projectName": ${JSON.stringify(project.name)},\n`);
      writeStream.write(`  "exportedAt": ${Date.now()},\n`);
      writeStream.write(`  "totalAnnotations": ${annotations.length},\n`);
      writeStream.write('  "annotations": [\n');
      
      for (let i = 0; i < annotations.length; i++) {
        const a = annotations[i];
        const isLast = i === annotations.length - 1;
        const entry = JSON.stringify({
          startTime: a.start_time,
          endTime: a.end_time,
          type: a.label || '异常',
          label: a.label || '',
          color: a.color,
          createdAt: a.created_at,
          createdBy: a.created_by
        });
        writeStream.write(`    ${entry}${isLast ? '' : ','}\n`);
        
        task.progress = i + 1;
        if (i % 100 === 0) {
          await new Promise(r => setImmediate(r));
        }
      }
      
      writeStream.write('  ],\n');
      writeStream.write(`  "dataStats": {\n`);
      writeStream.write(`    "totalPoints": ${dataPoints[0].count}\n`);
      writeStream.write(`  }\n`);
      writeStream.write('}\n');
      
      await new Promise((resolve, reject) => {
        writeStream.end((err) => {
          if (err) reject(err);
          else resolve();
        });
      });
      
      task.filePath = filePath;
      task.fileName = fileName;
      task.status = 'completed';
      task.progress = task.total;
      
    } catch (err) {
      console.error(`[Export ${taskId}] Failed:`, err.message);
      task.status = 'failed';
      task.error = err.message;
    }
  });
});

app.get('/api/projects/:id/export/:taskId', (req, res) => {
  const taskId = req.params.taskId;
  const task = exportTasks.get(taskId);
  
  if (!task) {
    return res.status(404).json({ error: 'Export task not found' });
  }
  
  if (task.status !== 'completed') {
    return res.json({
      taskId: task.id,
      status: task.status,
      progress: task.progress,
      total: task.total,
      percent: task.total > 0 ? Math.round((task.progress / task.total) * 100) : 0,
      error: task.error
    });
  }
  
  if (!fs.existsSync(task.filePath)) {
    return res.status(410).json({ error: 'Export file no longer available' });
  }
  
  res.download(task.filePath, task.fileName, (err) => {
    if (!err) {
      setTimeout(() => {
        try {
          fs.unlinkSync(task.filePath);
          exportTasks.delete(taskId);
        } catch (e) {
          console.error('Cleanup export file failed:', e.message);
        }
      }, 60000);
    }
  });
});

setInterval(() => {
  const now = Date.now();
  for (const [taskId, task] of exportTasks) {
    if (task.createdAt < now - 3600000) {
      if (task.filePath && fs.existsSync(task.filePath)) {
        try { fs.unlinkSync(task.filePath); } catch (e) {}
      }
      exportTasks.delete(taskId);
    }
  }
}, 300000);

async function start() {
  await initDB();
  server.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

start();
