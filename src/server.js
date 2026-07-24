const express  = require('express');
const Database = require('better-sqlite3');
const path     = require('path');
const fs       = require('fs');
const multer   = require('multer');
const archiver = require('archiver');
const unzipper = require('unzipper');

const app = express();
const PORT = process.env.PORT || 3000;
const DB_PATH    = process.env.DB_PATH    || path.join(__dirname, '..', 'data', 'flota.db');
const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(__dirname, '..', 'data', 'uploads');

const dataDir = path.dirname(DB_PATH);
if (!fs.existsSync(dataDir))   fs.mkdirSync(dataDir,   { recursive: true });
if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const db = new Database(DB_PATH);

db.exec(`
  CREATE TABLE IF NOT EXISTS vehicles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    plate TEXT NOT NULL,
    year INTEGER NOT NULL,
    icon_id TEXT NOT NULL DEFAULT 'truck_rigid',
    archived INTEGER NOT NULL DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS suppliers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    type TEXT NOT NULL DEFAULT 'taller',
    phone TEXT,
    address TEXT,
    notes TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    vehicle_id INTEGER NOT NULL,
    text TEXT NOT NULL,
    priority TEXT NOT NULL DEFAULT 'med',
    date_from TEXT,
    date_to TEXT,
    done INTEGER NOT NULL DEFAULT 0,
    done_at TEXT,
    supplier_id INTEGER,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d', 'now')),
    FOREIGN KEY (vehicle_id) REFERENCES vehicles(id) ON DELETE CASCADE,
    FOREIGN KEY (supplier_id) REFERENCES suppliers(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS subtasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    task_id INTEGER NOT NULL,
    text TEXT NOT NULL,
    done INTEGER NOT NULL DEFAULT 0,
    done_at TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d', 'now')),
    FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS pinchazos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    vehicle_id INTEGER NOT NULL,
    fecha TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d', 'now')),
    ubicacion TEXT,
    maps_url TEXT,
    rueda TEXT,
    tipo_reparacion TEXT,
    taller TEXT,
    coste TEXT,
    hora_aviso TEXT,
    hora_fin TEXT,
    n_expediente TEXT,
    cerrado INTEGER NOT NULL DEFAULT 0,
    cerrado_at TEXT,
    notas TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d', 'now')),
    FOREIGN KEY (vehicle_id) REFERENCES vehicles(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS pinchazo_photos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    pinchazo_id INTEGER NOT NULL,
    filename TEXT NOT NULL,
    caption TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d', 'now')),
    FOREIGN KEY (pinchazo_id) REFERENCES pinchazos(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS siniestros (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    vehicle_id INTEGER NOT NULL,
    fecha TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d', 'now')),
    ubicacion TEXT,
    maps_url TEXT,
    matricula_contrario TEXT,
    danos_propios TEXT,
    danos_ajenos TEXT,
    parte_amistoso INTEGER NOT NULL DEFAULT 0,
    cerrado INTEGER NOT NULL DEFAULT 0,
    cerrado_at TEXT,
    notas TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d', 'now')),
    FOREIGN KEY (vehicle_id) REFERENCES vehicles(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS siniestro_photos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    siniestro_id INTEGER NOT NULL,
    filename TEXT NOT NULL,
    caption TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d', 'now')),
    FOREIGN KEY (siniestro_id) REFERENCES siniestros(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS task_photos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    task_id INTEGER NOT NULL,
    filename TEXT NOT NULL,
    caption TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d', 'now')),
    FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
  );
`);

// Migrations for databases created before certain columns/tables existed
// Each runs in its own try/catch — safe to run on any version
const migrations = [
  'ALTER TABLE tasks ADD COLUMN supplier_id INTEGER REFERENCES suppliers(id) ON DELETE SET NULL',
  'ALTER TABLE tasks ADD COLUMN date_from TEXT',
  'ALTER TABLE tasks ADD COLUMN date_to TEXT',
  'ALTER TABLE tasks ADD COLUMN done_at TEXT',
  'ALTER TABLE vehicles ADD COLUMN archived INTEGER NOT NULL DEFAULT 0',
  'ALTER TABLE siniestros ADD COLUMN maps_url TEXT',
  'ALTER TABLE siniestros ADD COLUMN cerrado INTEGER NOT NULL DEFAULT 0',
  'ALTER TABLE siniestros ADD COLUMN cerrado_at TEXT',
  'ALTER TABLE pinchazos ADD COLUMN hora_aviso TEXT',
  'ALTER TABLE pinchazos ADD COLUMN hora_fin TEXT',
  'ALTER TABLE pinchazos ADD COLUMN n_expediente TEXT',
];
migrations.forEach(sql => { try { db.exec(sql); } catch (_) {} });

db.exec(`
  CREATE INDEX IF NOT EXISTS idx_tasks_vehicle ON tasks(vehicle_id);
  CREATE INDEX IF NOT EXISTS idx_tasks_done ON tasks(done);
  CREATE INDEX IF NOT EXISTS idx_tasks_date_to ON tasks(date_to);
  CREATE INDEX IF NOT EXISTS idx_subtasks_task ON subtasks(task_id);
  CREATE INDEX IF NOT EXISTS idx_photos_task ON task_photos(task_id);
  CREATE INDEX IF NOT EXISTS idx_siniestros_vehicle ON siniestros(vehicle_id);
  CREATE INDEX IF NOT EXISTS idx_siniestro_photos ON siniestro_photos(siniestro_id);
  CREATE INDEX IF NOT EXISTS idx_pinchazos_vehicle ON pinchazos(vehicle_id);
  CREATE INDEX IF NOT EXISTS idx_pinchazo_photos ON pinchazo_photos(pinchazo_id);
`);

// ── Multer (file uploads) ─────────────────────────────────────────────────────
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) => {
    const ext  = path.extname(file.originalname).toLowerCase().replace(/[^.a-z0-9]/g, '') || '.jpg';
    const name = `task-${req.params.taskId}-${Date.now()}${ext}`;
    cb(null, name);
  }
});
const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB max per photo
  fileFilter: (req, file, cb) => {
    const allowed = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'];
    cb(null, allowed.includes(file.mimetype));
  }
});

app.use(express.json());
app.use(express.static(path.join(__dirname, '..', 'public')));
// Serve uploaded photos
app.use('/uploads', express.static(UPLOAD_DIR));

// ── Validation helpers ────────────────────────────────────────────────────────

const VALID_ICON_IDS = ['truck_rigid','truck_carrozada','truck_road_train','truck_trailer','truck_gondola','truck_semionly'];
const VALID_PRIORITIES = ['high', 'med', 'low'];
const VALID_SUPPLIER_TYPES = ['taller', 'proveedor', 'concesionario', 'otro'];
const CURRENT_YEAR = new Date().getFullYear();

function validateVehicle({ name, plate, year, icon_id }) {
  if (!name || typeof name !== 'string' || !name.trim()) return 'El nombre es obligatorio';
  if (!plate || typeof plate !== 'string' || !plate.trim()) return 'La matrícula es obligatoria';
  const y = parseInt(year, 10);
  if (isNaN(y) || y < 1950 || y > CURRENT_YEAR + 2) return `El año debe estar entre 1950 y ${CURRENT_YEAR + 2}`;
  if (icon_id && !VALID_ICON_IDS.includes(icon_id)) return 'Tipo de vehículo no válido';
  return null;
}

function validateTask({ text, priority, date_from, date_to, supplier_id }) {
  if (!text || typeof text !== 'string' || !text.trim()) return 'La descripción es obligatoria';
  if (priority && !VALID_PRIORITIES.includes(priority)) return 'Prioridad no válida';
  const dateRe = /^\d{4}-\d{2}-\d{2}$/;
  if (date_from && !dateRe.test(date_from)) return 'Formato de fecha inválido (date_from)';
  if (date_to && !dateRe.test(date_to)) return 'Formato de fecha inválido (date_to)';
  if (supplier_id !== undefined && supplier_id !== null) {
    const sid = parseInt(supplier_id, 10);
    if (isNaN(sid) || sid <= 0) return 'supplier_id no válido';
  }
  return null;
}

function validateSupplier({ name, type }) {
  if (!name || typeof name !== 'string' || !name.trim()) return 'El nombre es obligatorio';
  if (type && !VALID_SUPPLIER_TYPES.includes(type)) return 'Tipo de proveedor no válido';
  return null;
}

function supplierExists(id) {
  if (!id) return true;
  return !!db.prepare('SELECT id FROM suppliers WHERE id = ?').get(parseInt(id, 10));
}

// ── Query helpers ─────────────────────────────────────────────────────────────

const taskWithSupplier = `
  SELECT t.*, s.name as supplier_name, s.type as supplier_type, s.phone as supplier_phone
  FROM tasks t LEFT JOIN suppliers s ON t.supplier_id = s.id
`;

// ── Version ───────────────────────────────────────────────────────────────────
const PKG_VERSION = (() => {
  try { return require('../package.json').version; } catch(_) { return '0.0.0'; }
})();

app.get('/api/version', (req, res) => res.json({ version: PKG_VERSION }));

// ── Vehicles ──────────────────────────────────────────────────────────────────

app.get('/api/vehicles', (req, res) => {
  const showArchived = req.query.archived === '1';
  const vehicles = db.prepare(`SELECT * FROM vehicles WHERE archived = ? ORDER BY name COLLATE NOCASE ASC`).all(showArchived ? 1 : 0);
  const tasks    = db.prepare(taskWithSupplier).all();
  const subtasks = db.prepare('SELECT * FROM subtasks ORDER BY sort_order ASC, id ASC').all();
  const photos   = db.prepare('SELECT * FROM task_photos ORDER BY created_at ASC').all();
  res.json(vehicles.map(v => ({
    ...v,
    tasks: tasks.filter(t => t.vehicle_id === v.id).map(t => ({
      ...t,
      done: t.done === 1,
      subtasks: subtasks.filter(s => s.task_id === t.id).map(s => ({ ...s, done: s.done === 1 })),
      photos: photos.filter(p => p.task_id === t.id)
    }))
  })));
});

app.post('/api/vehicles', (req, res) => {
  const { name, plate, year, icon_id } = req.body;
  const err = validateVehicle({ name, plate, year, icon_id });
  if (err) return res.status(400).json({ error: err });
  const info = db.prepare('INSERT INTO vehicles (name, plate, year, icon_id) VALUES (?, ?, ?, ?)').run(
    name.trim(), plate.trim().toUpperCase(), parseInt(year, 10), icon_id || 'truck_rigid'
  );
  res.json({ ...db.prepare('SELECT * FROM vehicles WHERE id = ?').get(info.lastInsertRowid), tasks: [] });
});

app.put('/api/vehicles/:id', (req, res) => {
  const { name, plate, year, icon_id } = req.body;
  const err = validateVehicle({ name, plate, year, icon_id });
  if (err) return res.status(400).json({ error: err });
  const existing = db.prepare('SELECT id FROM vehicles WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Vehículo no encontrado' });
  db.prepare('UPDATE vehicles SET name=?, plate=?, year=?, icon_id=? WHERE id=?').run(
    name.trim(), plate.trim().toUpperCase(), parseInt(year, 10), icon_id, req.params.id
  );
  const vehicle = db.prepare('SELECT * FROM vehicles WHERE id = ?').get(req.params.id);
  const tasks = db.prepare(taskWithSupplier + ' WHERE t.vehicle_id = ?').all(req.params.id);
  const subtasks = db.prepare('SELECT * FROM subtasks WHERE task_id IN (SELECT id FROM tasks WHERE vehicle_id = ?) ORDER BY sort_order ASC, id ASC').all(req.params.id);
  res.json({ ...vehicle, tasks: tasks.map(t => ({
    ...t, done: t.done === 1,
    subtasks: subtasks.filter(s => s.task_id === t.id).map(s => ({ ...s, done: s.done === 1 }))
  }))});
});

app.delete('/api/vehicles/:id', (req, res) => {
  const existing = db.prepare('SELECT id FROM vehicles WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Vehículo no encontrado' });
  db.prepare('DELETE FROM vehicles WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

app.put('/api/vehicles/:id/archive', (req, res) => {
  const { archived } = req.body;
  const existing = db.prepare('SELECT id FROM vehicles WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Vehículo no encontrado' });
  db.prepare('UPDATE vehicles SET archived = ? WHERE id = ?').run(archived ? 1 : 0, req.params.id);
  res.json({ ok: true });
});

// ── Suppliers ─────────────────────────────────────────────────────────────────

app.get('/api/suppliers', (req, res) => {
  res.json(db.prepare('SELECT * FROM suppliers ORDER BY name ASC').all());
});

app.post('/api/suppliers', (req, res) => {
  const { name, type, phone, address, notes } = req.body;
  const err = validateSupplier({ name, type });
  if (err) return res.status(400).json({ error: err });
  const info = db.prepare('INSERT INTO suppliers (name, type, phone, address, notes) VALUES (?, ?, ?, ?, ?)').run(
    name.trim(), type || 'taller', phone?.trim() || null, address?.trim() || null, notes?.trim() || null
  );
  res.json(db.prepare('SELECT * FROM suppliers WHERE id = ?').get(info.lastInsertRowid));
});

app.put('/api/suppliers/:id', (req, res) => {
  const { name, type, phone, address, notes } = req.body;
  const err = validateSupplier({ name, type });
  if (err) return res.status(400).json({ error: err });
  const existing = db.prepare('SELECT id FROM suppliers WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Proveedor no encontrado' });
  db.prepare('UPDATE suppliers SET name=?, type=?, phone=?, address=?, notes=? WHERE id=?').run(
    name.trim(), type, phone?.trim() || null, address?.trim() || null, notes?.trim() || null, req.params.id
  );
  res.json(db.prepare('SELECT * FROM suppliers WHERE id = ?').get(req.params.id));
});

app.delete('/api/suppliers/:id', (req, res) => {
  const existing = db.prepare('SELECT id FROM suppliers WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Proveedor no encontrado' });
  db.prepare('DELETE FROM suppliers WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// ── Tasks ─────────────────────────────────────────────────────────────────────

app.post('/api/vehicles/:vehicleId/tasks', (req, res) => {
  const { text, priority, date_from, date_to, supplier_id } = req.body;
  const err = validateTask({ text, priority, date_from, date_to, supplier_id });
  if (err) return res.status(400).json({ error: err });
  const vehicle = db.prepare('SELECT id FROM vehicles WHERE id = ?').get(req.params.vehicleId);
  if (!vehicle) return res.status(404).json({ error: 'Vehículo no encontrado' });
  if (supplier_id && !supplierExists(supplier_id)) return res.status(400).json({ error: 'El proveedor indicado no existe' });
  const today = new Date().toISOString().slice(0, 10);
  const info = db.prepare(
    'INSERT INTO tasks (vehicle_id, text, priority, date_from, date_to, supplier_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(req.params.vehicleId, text.trim(), priority || 'med', date_from || null, date_to || null, supplier_id ? parseInt(supplier_id, 10) : null, today);
  const task = db.prepare(taskWithSupplier + ' WHERE t.id = ?').get(info.lastInsertRowid);
  res.json({ ...task, done: false });
});

app.put('/api/tasks/:id', (req, res) => {
  const { text, priority, date_from, date_to, done, supplier_id } = req.body;
  const err = validateTask({ text, priority, date_from, date_to, supplier_id });
  if (err) return res.status(400).json({ error: err });
  const existing = db.prepare('SELECT done, done_at FROM tasks WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Tarea no encontrada' });
  if (supplier_id && !supplierExists(supplier_id)) return res.status(400).json({ error: 'El proveedor indicado no existe' });
  const wasNotDone = !existing.done;
  const done_at = done && wasNotDone ? new Date().toISOString() : (done ? existing.done_at : null);
  db.prepare('UPDATE tasks SET text=?, priority=?, date_from=?, date_to=?, done=?, done_at=?, supplier_id=? WHERE id=?').run(
    text.trim(), priority, date_from || null, date_to || null, done ? 1 : 0, done_at,
    supplier_id ? parseInt(supplier_id, 10) : null, req.params.id
  );
  const task = db.prepare(taskWithSupplier + ' WHERE t.id = ?').get(req.params.id);
  res.json({ ...task, done: task.done === 1 });
});

app.delete('/api/tasks/:id', (req, res) => {
  const existing = db.prepare('SELECT id FROM tasks WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Tarea no encontrada' });
  db.prepare('DELETE FROM tasks WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

app.post('/api/tasks/:id/copy', (req, res) => {
  const { vehicle_ids } = req.body;
  if (!Array.isArray(vehicle_ids) || !vehicle_ids.length) return res.status(400).json({ error: 'vehicle_ids debe ser un array no vacío' });
  const source = db.prepare('SELECT * FROM tasks WHERE id = ?').get(req.params.id);
  if (!source) return res.status(404).json({ error: 'Tarea no encontrada' });
  const today = new Date().toISOString().slice(0, 10);
  const created = [];
  const copyAll = db.transaction(() => {
    for (const vid of vehicle_ids) {
      const vehicle = db.prepare('SELECT id FROM vehicles WHERE id = ?').get(vid);
      if (!vehicle) continue;
      const info = db.prepare(
        'INSERT INTO tasks (vehicle_id, text, priority, date_from, date_to, supplier_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).run(vid, source.text, source.priority, source.date_from, source.date_to, source.supplier_id, today);
      created.push(info.lastInsertRowid);
    }
  });
  copyAll();
  res.json({ ok: true, created_ids: created });
});

// ── Photos ────────────────────────────────────────────────────────────────────

app.get('/api/tasks/:taskId/photos', (req, res) => {
  const task = db.prepare('SELECT id FROM tasks WHERE id = ?').get(req.params.taskId);
  if (!task) return res.status(404).json({ error: 'Tarea no encontrada' });
  res.json(db.prepare('SELECT * FROM task_photos WHERE task_id = ? ORDER BY created_at ASC').all(req.params.taskId));
});

app.post('/api/tasks/:taskId/photos', upload.single('photo'), (req, res) => {
  const task = db.prepare('SELECT id FROM tasks WHERE id = ?').get(req.params.taskId);
  if (!task) {
    if (req.file) fs.unlink(path.join(UPLOAD_DIR, req.file.filename), () => {});
    return res.status(404).json({ error: 'Tarea no encontrada' });
  }
  if (!req.file) return res.status(400).json({ error: 'No se recibió ninguna imagen válida (jpg, png, webp, heic)' });

  const caption = req.body.caption?.trim() || null;
  const today   = new Date().toISOString().slice(0, 10);
  const info = db.prepare('INSERT INTO task_photos (task_id, filename, caption, created_at) VALUES (?, ?, ?, ?)').run(
    req.params.taskId, req.file.filename, caption, today
  );
  res.json(db.prepare('SELECT * FROM task_photos WHERE id = ?').get(info.lastInsertRowid));
});

app.put('/api/photos/:id', (req, res) => {
  const { caption } = req.body;
  const existing = db.prepare('SELECT id FROM task_photos WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Foto no encontrada' });
  db.prepare('UPDATE task_photos SET caption = ? WHERE id = ?').run(caption?.trim() || null, req.params.id);
  res.json(db.prepare('SELECT * FROM task_photos WHERE id = ?').get(req.params.id));
});

app.delete('/api/photos/:id', (req, res) => {
  const photo = db.prepare('SELECT * FROM task_photos WHERE id = ?').get(req.params.id);
  if (!photo) return res.status(404).json({ error: 'Foto no encontrada' });
  db.prepare('DELETE FROM task_photos WHERE id = ?').run(req.params.id);
  // Delete file from disk
  fs.unlink(path.join(UPLOAD_DIR, photo.filename), err => {
    if (err) console.warn('[photos] No se pudo borrar el archivo:', photo.filename, err.message);
  });
  res.json({ ok: true });
});

// ── Subtasks ──────────────────────────────────────────────────────────────────

app.get('/api/tasks/:taskId/subtasks', (req, res) => {
  const task = db.prepare('SELECT id FROM tasks WHERE id = ?').get(req.params.taskId);
  if (!task) return res.status(404).json({ error: 'Tarea no encontrada' });
  const rows = db.prepare('SELECT * FROM subtasks WHERE task_id = ? ORDER BY sort_order ASC, id ASC').all(req.params.taskId);
  res.json(rows.map(s => ({ ...s, done: s.done === 1 })));
});

app.post('/api/tasks/:taskId/subtasks', (req, res) => {
  const { text } = req.body;
  if (!text || typeof text !== 'string' || !text.trim()) return res.status(400).json({ error: 'El texto es obligatorio' });
  const task = db.prepare('SELECT id FROM tasks WHERE id = ?').get(req.params.taskId);
  if (!task) return res.status(404).json({ error: 'Tarea no encontrada' });
  const maxOrder = db.prepare('SELECT MAX(sort_order) as m FROM subtasks WHERE task_id = ?').get(req.params.taskId);
  const nextOrder = (maxOrder.m || 0) + 1;
  const today = new Date().toISOString().slice(0, 10);
  const info = db.prepare(
    'INSERT INTO subtasks (task_id, text, sort_order, created_at) VALUES (?, ?, ?, ?)'
  ).run(req.params.taskId, text.trim(), nextOrder, today);
  const sub = db.prepare('SELECT * FROM subtasks WHERE id = ?').get(info.lastInsertRowid);
  res.json({ ...sub, done: sub.done === 1 });
});

app.put('/api/subtasks/:id', (req, res) => {
  const { text, done } = req.body;
  const existing = db.prepare('SELECT * FROM subtasks WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Subtarea no encontrada' });
  if (text !== undefined && (typeof text !== 'string' || !text.trim())) return res.status(400).json({ error: 'El texto no puede estar vacío' });
  const newText  = text !== undefined ? text.trim() : existing.text;
  const newDone  = done !== undefined ? (done ? 1 : 0) : existing.done;
  const wasNotDone = !existing.done;
  const done_at  = newDone && wasNotDone ? new Date().toISOString() : (newDone ? existing.done_at : null);
  db.prepare('UPDATE subtasks SET text=?, done=?, done_at=? WHERE id=?').run(newText, newDone, done_at, req.params.id);
  const sub = db.prepare('SELECT * FROM subtasks WHERE id = ?').get(req.params.id);
  res.json({ ...sub, done: sub.done === 1 });
});

app.delete('/api/subtasks/:id', (req, res) => {
  const existing = db.prepare('SELECT id FROM subtasks WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Subtarea no encontrada' });
  db.prepare('DELETE FROM subtasks WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// Reorder subtasks (drag & drop)
app.put('/api/tasks/:taskId/subtasks/reorder', (req, res) => {
  const { order } = req.body; // array of subtask ids in new order
  if (!Array.isArray(order)) return res.status(400).json({ error: 'order debe ser un array' });
  const reorder = db.transaction(() => {
    order.forEach((id, idx) => {
      db.prepare('UPDATE subtasks SET sort_order = ? WHERE id = ? AND task_id = ?').run(idx + 1, id, req.params.taskId);
    });
  });
  reorder();
  res.json({ ok: true });
});

// ── Export / Import ───────────────────────────────────────────────────────────

app.get('/api/export', (req, res) => {
  const format = req.query.format || 'zip';
  const vehicles        = db.prepare('SELECT * FROM vehicles ORDER BY name COLLATE NOCASE ASC').all();
  const suppliers       = db.prepare('SELECT * FROM suppliers ORDER BY id ASC').all();
  const tasks           = db.prepare('SELECT * FROM tasks ORDER BY id ASC').all();
  const subtasks        = db.prepare('SELECT * FROM subtasks ORDER BY task_id ASC, sort_order ASC').all();
  const taskPhotos      = db.prepare('SELECT * FROM task_photos ORDER BY task_id ASC, created_at ASC').all();
  const siniestros      = db.prepare('SELECT * FROM siniestros ORDER BY fecha DESC, id DESC').all();
  const siniestroPhotos = db.prepare('SELECT * FROM siniestro_photos ORDER BY siniestro_id ASC, created_at ASC').all();
  const pinchazos       = db.prepare('SELECT * FROM pinchazos ORDER BY fecha DESC, id DESC').all();
  const pinchazoPhotos  = db.prepare('SELECT * FROM pinchazo_photos ORDER BY pinchazo_id ASC, created_at ASC').all();

  // Todas las fotos para incluir en el ZIP
  const allPhotos = [...taskPhotos, ...siniestroPhotos, ...pinchazoPhotos];

  // ── CSV (solo tareas) ─────────────────────────────────────────────────────
  if (format === 'csv') {
    const rows = [
      ['id','vehiculo','matricula','año','tarea','prioridad','desde','hasta','hecho','hecho_en','taller','creada_en'].join(',')
    ];
    const supMap = Object.fromEntries(suppliers.map(s => [s.id, s.name]));
    const vMap   = Object.fromEntries(vehicles.map(v => [v.id, v]));
    for (const t of tasks) {
      const v = vMap[t.vehicle_id] || {};
      rows.push([
        t.id,
        `"${(v.name||'').replace(/"/g,'""')}"`,
        `"${(v.plate||'').replace(/"/g,'""')}"`,
        v.year || '',
        `"${(t.text||'').replace(/"/g,'""')}"`,
        t.priority,
        t.date_from || '',
        t.date_to   || '',
        t.done ? 'sí' : 'no',
        t.done_at   || '',
        `"${(supMap[t.supplier_id]||'').replace(/"/g,'""')}"`,
        t.created_at || '',
      ].join(','));
    }
    const filename = `flota-tareas-${new Date().toISOString().slice(0,10)}.csv`;
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.send('\uFEFF' + rows.join('\r\n'));
    return;
  }

  // ── ZIP: datos JSON completos + todas las fotos ───────────────────────────
  const payload = {
    version: 5,
    exported_at: new Date().toISOString(),
    suppliers,
    vehicles: vehicles.map(v => ({
      ...v,
      tasks: tasks.filter(t => t.vehicle_id === v.id).map(t => ({
        ...t,
        subtasks: subtasks.filter(s => s.task_id === t.id),
        photos:   taskPhotos.filter(p => p.task_id === t.id)
      }))
    })),
    siniestros: siniestros.map(s => ({
      ...s,
      photos: siniestroPhotos.filter(p => p.siniestro_id === s.id)
    })),
    pinchazos: pinchazos.map(p => ({
      ...p,
      photos: pinchazoPhotos.filter(ph => ph.pinchazo_id === p.id)
    }))
  };

  const filename = `flota-backup-${new Date().toISOString().slice(0,10)}.zip`;
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Content-Type', 'application/zip');

  const archive = archiver('zip', { zlib: { level: 6 } });
  archive.on('error', err => { console.error('[export] archiver error:', err); res.end(); });
  archive.pipe(res);

  archive.append(JSON.stringify(payload, null, 2), { name: 'flota-backup.json' });

  // Todas las fotos (tareas + siniestros + pinchazos)
  for (const photo of allPhotos) {
    const filePath = path.join(UPLOAD_DIR, photo.filename);
    if (fs.existsSync(filePath)) {
      archive.file(filePath, { name: `uploads/${photo.filename}` });
    }
  }

  archive.finalize();
});

// Multer for ZIP/JSON import (500MB max), field name 'backup'
const importUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 500 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ok = ['application/zip','application/x-zip-compressed','application/json','text/plain'].includes(file.mimetype)
      || file.originalname.endsWith('.zip')
      || file.originalname.endsWith('.json');
    cb(null, ok);
  }
});

app.post('/api/import', (req, res, next) => {
  // Try multer first; if Content-Type is JSON, skip to next handler
  const ct = req.headers['content-type'] || '';
  if (ct.includes('application/json')) return next();
  importUpload.single('backup')(req, res, next);
}, async (req, res) => {
  let payload;
  const extractedPhotos = {};

  if (req.file) {
    // ── File upload (ZIP or JSON) ───────────────────────────────────────────
    const ext = req.file.originalname.split('.').pop().toLowerCase();
    if (ext === 'zip') {
      try {
        const dir = await unzipper.Open.buffer(req.file.buffer);
        for (const entry of dir.files) {
          if (entry.path === 'flota-backup.json') {
            payload = JSON.parse((await entry.buffer()).toString('utf8'));
          } else if (entry.path.startsWith('uploads/') && !entry.path.endsWith('/')) {
            const fname = require('path').basename(entry.path);
            if (fname) extractedPhotos[fname] = await entry.buffer();
          }
        }
        if (!payload) return res.status(400).json({ error: 'El ZIP no contiene flota-backup.json' });
      } catch(e) {
        return res.status(400).json({ error: 'No se pudo leer el ZIP: ' + e.message });
      }
    } else {
      try { payload = JSON.parse(req.file.buffer.toString('utf8')); }
      catch(_) { return res.status(400).json({ error: 'JSON no válido' }); }
    }
  } else {
    // ── Raw JSON body (versión anterior del cliente) ────────────────────────
    payload = req.body;
  }

  const { suppliers: impSuppliers, vehicles: impVehicles, mode: payloadMode } = payload;
  const resolvedMode = req.body?.mode || payloadMode || 'merge';

  // ── Validate ──────────────────────────────────────────────────────────────
  if (!Array.isArray(impVehicles))
    return res.status(400).json({ error: 'El campo vehicles debe ser un array' });
  if (impSuppliers !== undefined && !Array.isArray(impSuppliers))
    return res.status(400).json({ error: 'El campo suppliers debe ser un array' });
  if (!['merge','replace'].includes(resolvedMode))
    return res.status(400).json({ error: 'Modo no válido' });

  const safeSuppliers = (impSuppliers || []).filter(s => s && typeof s.name === 'string' && s.name.trim());
  for (const v of impVehicles) {
    if (!v || typeof v !== 'object') return res.status(400).json({ error: 'Vehículo no válido' });
    if (!v.name || !v.plate || v.year === undefined)
      return res.status(400).json({ error: `Vehículo "${v.name||'?'}" tiene campos obligatorios faltantes` });
    const y = parseInt(v.year, 10);
    if (isNaN(y) || y < 1950 || y > CURRENT_YEAR + 2)
      return res.status(400).json({ error: `Año inválido para "${v.name}"` });
    for (const t of (v.tasks || [])) {
      if (!t || !t.text || typeof t.text !== 'string')
        return res.status(400).json({ error: `Tarea sin texto en "${v.name}"` });
    }
  }

  const impSiniestros = payload.siniestros || [];
  const impPinchazos  = payload.pinchazos  || [];

  // ── Write extracted photos to disk ────────────────────────────────────────
  for (const [fname, buf] of Object.entries(extractedPhotos)) {
    const dest = path.join(UPLOAD_DIR, fname);
    if (!fs.existsSync(dest)) fs.writeFileSync(dest, buf);
  }

  // ── DB transaction ────────────────────────────────────────────────────────
  const importAll = db.transaction(() => {
    if (resolvedMode === 'replace') {
      // Borrar fotos del disco
      const allOldPhotos = [
        ...db.prepare('SELECT filename FROM task_photos').all(),
        ...db.prepare('SELECT filename FROM siniestro_photos').all(),
        ...db.prepare('SELECT filename FROM pinchazo_photos').all(),
      ];
      db.prepare('DELETE FROM task_photos').run();
      db.prepare('DELETE FROM siniestro_photos').run();
      db.prepare('DELETE FROM pinchazo_photos').run();
      db.prepare('DELETE FROM subtasks').run();
      db.prepare('DELETE FROM tasks').run();
      db.prepare('DELETE FROM siniestros').run();
      db.prepare('DELETE FROM pinchazos').run();
      db.prepare('DELETE FROM vehicles').run();
      db.prepare('DELETE FROM suppliers').run();
      for (const p of allOldPhotos) {
        try { const fp = path.join(UPLOAD_DIR, p.filename); if (fs.existsSync(fp)) fs.unlinkSync(fp); } catch(_) {}
      }
    }

    const supplierIdMap = {};
    for (const s of safeSuppliers) {
      const existing = db.prepare('SELECT id FROM suppliers WHERE name=? AND type=?').get(s.name, s.type||'taller');
      if (existing) { supplierIdMap[s.id] = existing.id; }
      else {
        const info = db.prepare('INSERT INTO suppliers (name,type,phone,address,notes) VALUES (?,?,?,?,?)').run(
          s.name.trim(), s.type||'taller', s.phone||null, s.address||null, s.notes||null);
        supplierIdMap[s.id] = info.lastInsertRowid;
      }
    }

    // Mapa de vehicle_id antiguo → nuevo (para siniestros y pinchazos)
    const vehicleIdMap = {};

    for (const v of impVehicles) {
      const info = db.prepare('INSERT INTO vehicles (name,plate,year,icon_id) VALUES (?,?,?,?)').run(
        v.name.trim(), v.plate.trim(), parseInt(v.year,10),
        VALID_ICON_IDS.includes(v.icon_id) ? v.icon_id : 'truck_rigid');
      const newVehicleId = info.lastInsertRowid;
      vehicleIdMap[v.id] = newVehicleId;

      for (const t of (v.tasks||[])) {
        const newSupplierId = t.supplier_id ? (supplierIdMap[t.supplier_id] ?? t.supplier_id ?? null) : null;
        const safePriority  = VALID_PRIORITIES.includes(t.priority) ? t.priority : 'med';
        db.prepare(
          'INSERT INTO tasks (vehicle_id,text,priority,date_from,date_to,done,done_at,supplier_id,created_at) VALUES (?,?,?,?,?,?,?,?,?)'
        ).run(newVehicleId, t.text.trim(), safePriority,
          t.date_from||null, t.date_to||null, t.done?1:0, t.done_at||null,
          newSupplierId, t.created_at||new Date().toISOString().slice(0,10));
        const newTaskId = db.prepare('SELECT last_insert_rowid() as id').get().id;
        for (const sub of (t.subtasks||[])) {
          if (!sub?.text) continue;
          db.prepare('INSERT INTO subtasks (task_id,text,done,done_at,sort_order,created_at) VALUES (?,?,?,?,?,?)').run(
            newTaskId, sub.text.trim(), sub.done?1:0, sub.done_at||null, sub.sort_order||0,
            sub.created_at||new Date().toISOString().slice(0,10));
        }
        for (const p of (t.photos||[])) {
          if (!p?.filename) continue;
          if (fs.existsSync(path.join(UPLOAD_DIR, p.filename))) {
            db.prepare('INSERT INTO task_photos (task_id,filename,caption,created_at) VALUES (?,?,?,?)').run(
              newTaskId, p.filename, p.caption||null, p.created_at||new Date().toISOString().slice(0,10));
          }
        }
      }
    }

    // Importar siniestros
    for (const s of impSiniestros) {
      if (!s.vehicle_id) continue;
      const newVehicleId = vehicleIdMap[s.vehicle_id] || s.vehicle_id;
      const info = db.prepare(
        'INSERT INTO siniestros (vehicle_id,fecha,ubicacion,maps_url,matricula_contrario,danos_propios,danos_ajenos,parte_amistoso,cerrado,cerrado_at,notas,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)'
      ).run(newVehicleId, s.fecha||new Date().toISOString().slice(0,10),
        s.ubicacion||null, s.maps_url||null, s.matricula_contrario||null,
        s.danos_propios||null, s.danos_ajenos||null,
        s.parte_amistoso?1:0, s.cerrado?1:0, s.cerrado_at||null,
        s.notas||null, s.created_at||new Date().toISOString().slice(0,10));
      const newSinId = info.lastInsertRowid;
      for (const p of (s.photos||[])) {
        if (!p?.filename || !fs.existsSync(path.join(UPLOAD_DIR, p.filename))) continue;
        db.prepare('INSERT INTO siniestro_photos (siniestro_id,filename,caption,created_at) VALUES (?,?,?,?)').run(
          newSinId, p.filename, p.caption||null, p.created_at||new Date().toISOString().slice(0,10));
      }
    }

    // Importar pinchazos
    for (const p of impPinchazos) {
      if (!p.vehicle_id) continue;
      const newVehicleId = vehicleIdMap[p.vehicle_id] || p.vehicle_id;
      const info = db.prepare(
        'INSERT INTO pinchazos (vehicle_id,fecha,ubicacion,maps_url,rueda,tipo_reparacion,taller,coste,hora_aviso,hora_fin,n_expediente,cerrado,cerrado_at,notas,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)'
      ).run(newVehicleId, p.fecha||new Date().toISOString().slice(0,10),
        p.ubicacion||null, p.maps_url||null, p.rueda||null,
        p.tipo_reparacion||null, p.taller||null, p.coste||null,
        p.hora_aviso||null, p.hora_fin||null, p.n_expediente||null,
        p.cerrado?1:0, p.cerrado_at||null,
        p.notas||null, p.created_at||new Date().toISOString().slice(0,10));
      const newPinId = info.lastInsertRowid;
      for (const ph of (p.photos||[])) {
        if (!ph?.filename || !fs.existsSync(path.join(UPLOAD_DIR, ph.filename))) continue;
        db.prepare('INSERT INTO pinchazo_photos (pinchazo_id,filename,caption,created_at) VALUES (?,?,?,?)').run(
          newPinId, ph.filename, ph.caption||null, ph.created_at||new Date().toISOString().slice(0,10));
      }
    }
  });

  try {
    importAll();
    res.json({ ok: true, photos_imported: Object.keys(extractedPhotos).length });
  } catch(err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Siniestros ────────────────────────────────────────────────────────────────

const sinWithPhotos = (rows) => {
  const photos = db.prepare('SELECT * FROM siniestro_photos ORDER BY created_at ASC').all();
  return rows.map(s => ({
    ...s,
    parte_amistoso: s.parte_amistoso === 1,
    cerrado: s.cerrado === 1,
  })).map(s => ({ ...s, photos: photos.filter(p => p.siniestro_id === s.id) }));
};

app.get('/api/siniestros', (req, res) => {
  const showClosed = req.query.cerrados === '1';
  const rows = db.prepare(
    `SELECT * FROM siniestros WHERE cerrado = ? ORDER BY fecha DESC, id DESC`
  ).all(showClosed ? 1 : 0);
  res.json(sinWithPhotos(rows));
});

app.get('/api/siniestros/:id', (req, res) => {
  const row = db.prepare('SELECT * FROM siniestros WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'Siniestro no encontrado' });
  res.json(sinWithPhotos([row])[0]);
});

app.post('/api/siniestros', (req, res) => {
  const { vehicle_id, fecha, ubicacion, maps_url, matricula_contrario, danos_propios, danos_ajenos, parte_amistoso, cerrado, notas } = req.body;
  if (!vehicle_id) return res.status(400).json({ error: 'vehicle_id es obligatorio' });
  const vehicle = db.prepare('SELECT id FROM vehicles WHERE id = ?').get(vehicle_id);
  if (!vehicle) return res.status(404).json({ error: 'Vehículo no encontrado' });
  const today = new Date().toISOString().slice(0, 10);
  const cerrado_at = cerrado ? new Date().toISOString() : null;
  const info = db.prepare(
    'INSERT INTO siniestros (vehicle_id, fecha, ubicacion, maps_url, matricula_contrario, danos_propios, danos_ajenos, parte_amistoso, cerrado, cerrado_at, notas, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)'
  ).run(vehicle_id, fecha || today, ubicacion?.trim() || null, maps_url?.trim() || null,
    matricula_contrario?.trim()?.toUpperCase() || null,
    danos_propios?.trim() || null, danos_ajenos?.trim() || null,
    parte_amistoso ? 1 : 0, cerrado ? 1 : 0, cerrado_at, notas?.trim() || null, today);
  res.json(sinWithPhotos([db.prepare('SELECT * FROM siniestros WHERE id = ?').get(info.lastInsertRowid)])[0]);
});

app.put('/api/siniestros/:id', (req, res) => {
  const existing = db.prepare('SELECT id FROM siniestros WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Siniestro no encontrado' });
  const { vehicle_id, fecha, ubicacion, maps_url, matricula_contrario, danos_propios, danos_ajenos, parte_amistoso, cerrado, notas } = req.body;
  const current = db.prepare('SELECT cerrado, cerrado_at FROM siniestros WHERE id = ?').get(req.params.id);
  const wasNotClosed = !current.cerrado;
  const cerrado_at = cerrado && wasNotClosed ? new Date().toISOString() : (cerrado ? current.cerrado_at : null);
  db.prepare(
    'UPDATE siniestros SET vehicle_id=?, fecha=?, ubicacion=?, maps_url=?, matricula_contrario=?, danos_propios=?, danos_ajenos=?, parte_amistoso=?, cerrado=?, cerrado_at=?, notas=? WHERE id=?'
  ).run(vehicle_id, fecha, ubicacion?.trim() || null, maps_url?.trim() || null,
    matricula_contrario?.trim()?.toUpperCase() || null,
    danos_propios?.trim() || null, danos_ajenos?.trim() || null,
    parte_amistoso ? 1 : 0, cerrado ? 1 : 0, cerrado_at, notas?.trim() || null, req.params.id);
  res.json(sinWithPhotos([db.prepare('SELECT * FROM siniestros WHERE id = ?').get(req.params.id)])[0]);
});

app.delete('/api/siniestros/:id', (req, res) => {
  const sin = db.prepare('SELECT id FROM siniestros WHERE id = ?').get(req.params.id);
  if (!sin) return res.status(404).json({ error: 'Siniestro no encontrado' });
  // Borrar fotos del disco
  const photos = db.prepare('SELECT filename FROM siniestro_photos WHERE siniestro_id = ?').all(req.params.id);
  photos.forEach(p => { try { const fp = path.join(UPLOAD_DIR, p.filename); if (fs.existsSync(fp)) fs.unlinkSync(fp); } catch(_) {} });
  db.prepare('DELETE FROM siniestros WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// Siniestro photos
const sinUpload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, UPLOAD_DIR),
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase().replace(/[^.a-z0-9]/g, '') || '.jpg';
      cb(null, `sin-${req.params.sinId}-${Date.now()}${ext}`);
    }
  }),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => cb(null, ['image/jpeg','image/png','image/webp','image/heic','image/heif'].includes(file.mimetype))
});

app.post('/api/siniestros/:sinId/photos', sinUpload.single('photo'), (req, res) => {
  const sin = db.prepare('SELECT id FROM siniestros WHERE id = ?').get(req.params.sinId);
  if (!sin) { if (req.file) fs.unlink(path.join(UPLOAD_DIR, req.file.filename), () => {}); return res.status(404).json({ error: 'Siniestro no encontrado' }); }
  if (!req.file) return res.status(400).json({ error: 'No se recibió imagen válida' });
  const info = db.prepare('INSERT INTO siniestro_photos (siniestro_id, filename, caption, created_at) VALUES (?,?,?,?)').run(
    req.params.sinId, req.file.filename, req.body.caption?.trim() || null, new Date().toISOString().slice(0,10));
  res.json(db.prepare('SELECT * FROM siniestro_photos WHERE id = ?').get(info.lastInsertRowid));
});

app.delete('/api/siniestros/photos/:id', (req, res) => {
  const photo = db.prepare('SELECT * FROM siniestro_photos WHERE id = ?').get(req.params.id);
  if (!photo) return res.status(404).json({ error: 'Foto no encontrada' });
  db.prepare('DELETE FROM siniestro_photos WHERE id = ?').run(req.params.id);
  try { const fp = path.join(UPLOAD_DIR, photo.filename); if (fs.existsSync(fp)) fs.unlinkSync(fp); } catch(_) {}
  res.json({ ok: true });
});

// ── Pinchazos ─────────────────────────────────────────────────────────────────

const pinWithPhotos = (rows) => {
  const photos = db.prepare('SELECT * FROM pinchazo_photos ORDER BY created_at ASC').all();
  return rows.map(p => ({
    ...p,
    cerrado: p.cerrado === 1,
    photos: photos.filter(ph => ph.pinchazo_id === p.id)
  }));
};

app.get('/api/pinchazos', (req, res) => {
  const showClosed = req.query.cerrados === '1';
  const rows = db.prepare('SELECT * FROM pinchazos WHERE cerrado = ? ORDER BY fecha DESC, id DESC').all(showClosed ? 1 : 0);
  res.json(pinWithPhotos(rows));
});

app.get('/api/pinchazos/:id', (req, res) => {
  const row = db.prepare('SELECT * FROM pinchazos WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'Pinchazo no encontrado' });
  res.json(pinWithPhotos([row])[0]);
});

app.post('/api/pinchazos', (req, res) => {
  const { vehicle_id, fecha, ubicacion, maps_url, rueda, tipo_reparacion, taller, coste, hora_aviso, hora_fin, n_expediente, cerrado, notas } = req.body;
  if (!vehicle_id) return res.status(400).json({ error: 'vehicle_id es obligatorio' });
  const vehicle = db.prepare('SELECT id FROM vehicles WHERE id = ?').get(vehicle_id);
  if (!vehicle) return res.status(404).json({ error: 'Vehículo no encontrado' });
  const today = new Date().toISOString().slice(0, 10);
  const cerrado_at = cerrado ? new Date().toISOString() : null;
  const info = db.prepare(
    'INSERT INTO pinchazos (vehicle_id,fecha,ubicacion,maps_url,rueda,tipo_reparacion,taller,coste,hora_aviso,hora_fin,n_expediente,cerrado,cerrado_at,notas,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)'
  ).run(vehicle_id, fecha||today, ubicacion?.trim()||null, maps_url?.trim()||null,
    rueda?.trim()||null, tipo_reparacion?.trim()||null, taller?.trim()||null,
    coste?.trim()||null, hora_aviso?.trim()||null, hora_fin?.trim()||null,
    n_expediente?.trim()||null, cerrado?1:0, cerrado_at, notas?.trim()||null, today);
  res.json(pinWithPhotos([db.prepare('SELECT * FROM pinchazos WHERE id = ?').get(info.lastInsertRowid)])[0]);
});

app.put('/api/pinchazos/:id', (req, res) => {
  const existing = db.prepare('SELECT id FROM pinchazos WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Pinchazo no encontrado' });
  const { vehicle_id, fecha, ubicacion, maps_url, rueda, tipo_reparacion, taller, coste, hora_aviso, hora_fin, n_expediente, cerrado, notas } = req.body;
  const current = db.prepare('SELECT cerrado, cerrado_at FROM pinchazos WHERE id = ?').get(req.params.id);
  const cerrado_at = cerrado && !current.cerrado ? new Date().toISOString() : (cerrado ? current.cerrado_at : null);
  db.prepare(
    'UPDATE pinchazos SET vehicle_id=?,fecha=?,ubicacion=?,maps_url=?,rueda=?,tipo_reparacion=?,taller=?,coste=?,hora_aviso=?,hora_fin=?,n_expediente=?,cerrado=?,cerrado_at=?,notas=? WHERE id=?'
  ).run(vehicle_id, fecha, ubicacion?.trim()||null, maps_url?.trim()||null,
    rueda?.trim()||null, tipo_reparacion?.trim()||null, taller?.trim()||null,
    coste?.trim()||null, hora_aviso?.trim()||null, hora_fin?.trim()||null,
    n_expediente?.trim()||null, cerrado?1:0, cerrado_at, notas?.trim()||null, req.params.id);
  res.json(pinWithPhotos([db.prepare('SELECT * FROM pinchazos WHERE id = ?').get(req.params.id)])[0]);
});

app.delete('/api/pinchazos/:id', (req, res) => {
  const pin = db.prepare('SELECT id FROM pinchazos WHERE id = ?').get(req.params.id);
  if (!pin) return res.status(404).json({ error: 'Pinchazo no encontrado' });
  const photos = db.prepare('SELECT filename FROM pinchazo_photos WHERE pinchazo_id = ?').all(req.params.id);
  photos.forEach(p => { try { const fp = path.join(UPLOAD_DIR, p.filename); if (fs.existsSync(fp)) fs.unlinkSync(fp); } catch(_) {} });
  db.prepare('DELETE FROM pinchazos WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

const pinUpload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, UPLOAD_DIR),
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase().replace(/[^.a-z0-9]/g,'')||'.jpg';
      cb(null, `pin-${req.params.pinId}-${Date.now()}${ext}`);
    }
  }),
  limits: { fileSize: 10*1024*1024 },
  fileFilter: (req, file, cb) => cb(null, ['image/jpeg','image/png','image/webp','image/heic','image/heif'].includes(file.mimetype))
});

app.post('/api/pinchazos/:pinId/photos', pinUpload.single('photo'), (req, res) => {
  const pin = db.prepare('SELECT id FROM pinchazos WHERE id = ?').get(req.params.pinId);
  if (!pin) { if (req.file) fs.unlink(path.join(UPLOAD_DIR, req.file.filename), ()=>{}); return res.status(404).json({ error: 'Pinchazo no encontrado' }); }
  if (!req.file) return res.status(400).json({ error: 'No se recibió imagen válida' });
  const info = db.prepare('INSERT INTO pinchazo_photos (pinchazo_id,filename,caption,created_at) VALUES (?,?,?,?)').run(
    req.params.pinId, req.file.filename, req.body.caption?.trim()||null, new Date().toISOString().slice(0,10));
  res.json(db.prepare('SELECT * FROM pinchazo_photos WHERE id = ?').get(info.lastInsertRowid));
});

app.delete('/api/pinchazos/photos/:id', (req, res) => {
  const photo = db.prepare('SELECT * FROM pinchazo_photos WHERE id = ?').get(req.params.id);
  if (!photo) return res.status(404).json({ error: 'Foto no encontrada' });
  db.prepare('DELETE FROM pinchazo_photos WHERE id = ?').run(req.params.id);
  try { const fp = path.join(UPLOAD_DIR, photo.filename); if (fs.existsSync(fp)) fs.unlinkSync(fp); } catch(_) {}
  res.json({ ok: true });
});

app.get('*', (req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'index.html')));

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Servidor corriendo en http://0.0.0.0:${PORT}`);
  console.log(`Base de datos: ${DB_PATH}`);
});
