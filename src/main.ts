// ─── Quality & FPS Monitor ─────────────────────────────────
interface QualityState { level: 'low' | 'medium' | 'high'; }

function detectQuality(): QualityState {
  const isMobile = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);
  const mem = (navigator as any).deviceMemory;
  const lowMemory = mem !== undefined && mem <= 4;
  const lowCores = navigator.hardwareConcurrency <= 4;
  if (isMobile || lowMemory || lowCores) return { level: 'low' };
  if (mem !== undefined && mem <= 8) return { level: 'medium' };
  return { level: 'high' };
}

function createFpsMonitor(quality: QualityState, onDegrade: () => void) {
  const el = document.getElementById('fps-display')!;
  const frames: number[] = [];
  let lastTime = performance.now();
  let lowCount = 0;
  return (now: number) => {
    const delta = now - lastTime;
    lastTime = now;
    const fps = Math.round(1000 / delta);
    frames.push(fps);
    if (frames.length > 30) frames.shift();
    const avg = frames.reduce((a, b) => a + b, 0) / frames.length;
    el.textContent = `${Math.round(avg)} FPS`;
    if (avg < 20 && quality.level !== 'low') {
      lowCount++;
      if (lowCount > 5) onDegrade();
    } else { lowCount = 0; }
  };
}

const quality = detectQuality();
const badge = document.getElementById('quality-badge')!;
badge.textContent = quality.level === 'high' ? 'HD' : quality.level === 'medium' ? 'SD' : 'ECO';

// ─── Types ─────────────────────────────────────────────────
type ItemType = 'note' | 'color' | 'image';

interface BoardItem {
  id: string;
  type: ItemType;
  x: number;
  y: number;
  width: number;
  height: number;
  content?: string;
  color?: string;
  imageData?: string;
}

// ─── State ─────────────────────────────────────────────────
let items: BoardItem[] = [];
let nextId = 1;

// ─── DOM refs ──────────────────────────────────────────────
const board = document.getElementById('board')!;
const container = document.getElementById('items-container')!;
const addNoteBtn = document.getElementById('add-note-btn')!;
const addColorBtn = document.getElementById('add-color-btn')!;
const imageUpload = document.getElementById('image-upload') as HTMLInputElement;
const clearBtn = document.getElementById('clear-btn')!;
const exportBtn = document.getElementById('export-btn')!;

// ─── Drag state ────────────────────────────────────────────
interface DragInfo {
  itemId: string;
  startX: number;
  startY: number;
  itemStartX: number;
  itemStartY: number;
  lastX: number;
  lastY: number;
  velocities: number[];
}

let drag: DragInfo | null = null;
let inertiaAnim: number | null = null;

// ─── Board pan state ──────────────────────────────────────
let isPanning = false;
let panStartX = 0;
let panStartY = 0;
let panOffset = { x: 0, y: 0 };
let panVelocity = { x: 0, y: 0 };
let panInertiaAnim: number | null = null;
let panLastX = 0;
let panLastY = 0;

// ─── Load / Save ──────────────────────────────────────────
function saveState() {
  localStorage.setItem('moodboard-items', JSON.stringify(items));
}

function loadState() {
  try {
    const data = localStorage.getItem('moodboard-items');
    if (data) items = JSON.parse(data);
    nextId = items.reduce((max, it) => Math.max(max, parseInt(it.id) || 0), 0) + 1;
  } catch {}
}

// ─── Item factory ─────────────────────────────────────────
function createItem(type: ItemType, x: number, y: number, extra?: Partial<BoardItem>): BoardItem {
  const id = String(nextId++);
  const base: BoardItem = { id, type, x, y, width: 140, height: 100 };
  if (type === 'color') { base.width = 60; base.height = 60; base.color = extra?.color || '#6c5ce7'; }
  if (type === 'image') { base.width = extra?.width || 160; base.height = extra?.height || 160; base.imageData = extra?.imageData; }
  if (type === 'note') { base.content = extra?.content || 'Type here...'; }
  return { ...base, ...extra, id, type, x, y };
}

// ─── Render ────────────────────────────────────────────────
function renderItems(animate = false) {
  container.innerHTML = '';
  for (const item of items) {
    const el = document.createElement('div');
    el.className = `board-item ${item.type}`;
    el.dataset.id = item.id;
    el.style.left = item.x + 'px';
    el.style.top = item.y + 'px';

    if (item.type === 'note') {
      const ta = document.createElement('textarea');
      ta.value = item.content || '';
      ta.addEventListener('input', () => { item.content = ta.value; saveState(); });
      el.appendChild(ta);
      const del = createDeleteBtn(item.id);
      el.appendChild(del);
    } else if (item.type === 'color') {
      el.style.background = item.color || '#6c5ce7';
      const del = createDeleteBtn(item.id);
      el.appendChild(del);
    } else if (item.type === 'image' && item.imageData) {
      const img = document.createElement('img');
      img.src = item.imageData;
      el.style.width = item.width + 'px';
      el.style.height = item.height + 'px';
      el.appendChild(img);
      const del = createDeleteBtn(item.id);
      el.appendChild(del);
    }

    // Drag events
    el.addEventListener('mousedown', (e) => startDrag(item.id, e.clientX, e.clientY));
    el.addEventListener('touchstart', (e) => {
      const t = e.touches[0];
      startDrag(item.id, t.clientX, t.clientY);
    }, { passive: true });

    container.appendChild(el);
  }
}

function createDeleteBtn(itemId: string): HTMLElement {
  const btn = document.createElement('button');
  btn.className = 'delete-btn';
  btn.textContent = '✕';
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    deleteItem(itemId);
  });
  return btn;
}

function deleteItem(itemId: string) {
  items = items.filter(i => i.id !== itemId);
  saveState();
  renderItems();
}

// ─── Drag with inertia ────────────────────────────────────
function startDrag(itemId: string, cx: number, cy: number) {
  if (inertiaAnim) { cancelAnimationFrame(inertiaAnim); inertiaAnim = null; }

  const item = items.find(i => i.id === itemId);
  if (!item) return;

  const rect = board.getBoundingClientRect();
  drag = {
    itemId,
    startX: cx,
    startY: cy,
    itemStartX: item.x,
    itemStartY: item.y,
    lastX: cx,
    lastY: cy,
    velocities: [],
  };

  // Bring to front
  const idx = items.indexOf(item);
  items.splice(idx, 1);
  items.push(item);
  renderItems();

  const el = container.querySelector(`[data-id="${itemId}"]`);
  if (el) el.classList.add('dragging');
}

function onDragMove(cx: number, cy: number) {
  const d = drag;
  if (!d) return;
  const dx = cx - d.startX;
  const dy = cy - d.startY;

  // Track velocity for inertia
  const vx = cx - d.lastX;
  const vy = cy - d.lastY;
  d.velocities.push(vx, vy);
  if (d.velocities.length > 10) d.velocities.splice(0, 2);
  d.lastX = cx;
  d.lastY = cy;

  const item = items.find(i => i.id === d.itemId);
  if (!item) return;
  item.x = d.itemStartX + dx;
  item.y = d.itemStartY + dy;
  renderItems();
}

function endDrag() {
  if (!drag) return;
  const el = container.querySelector(`[data-id="${drag.itemId}"]`);
  if (el) el.classList.remove('dragging');

  // Compute average velocity
  if (drag.velocities.length >= 2) {
    let vx = 0, vy = 0;
    for (let i = 0; i < drag.velocities.length; i += 2) {
      vx += drag.velocities[i];
      vy += drag.velocities[i + 1];
    }
    const n = drag.velocities.length / 2;
    vx /= n; vy /= n;

    // Apply inertia if velocity is significant
    const speed = Math.sqrt(vx * vx + vy * vy);
    if (speed > 3) {
      startInertia(vx * 2, vy * 2);
      drag = null;
      saveState();
      return;
    }
  }

  drag = null;
  saveState();
}

function startInertia(vx: number, vy: number) {
  const friction = 0.92;
  let ivx = vx;
  let ivy = vy;

  function step() {
    ivx *= friction;
    ivy *= friction;
    if (Math.abs(ivx) < 0.5 && Math.abs(ivy) < 0.5) { inertiaAnim = null; return; }

    for (const item of items) {
      item.x += ivx;
      item.y += ivy;
    }
    renderItems();
    inertiaAnim = requestAnimationFrame(step);
  }
  inertiaAnim = requestAnimationFrame(step);
}

// ─── Mouse / Touch handling ───────────────────────────────
document.addEventListener('mousemove', (e) => {
  if (drag) onDragMove(e.clientX, e.clientY);
  else if (isPanning) {
    const dx = e.clientX - panStartX;
    const dy = e.clientY - panStartY;
    panVelocity.x = e.clientX - panLastX;
    panVelocity.y = e.clientY - panLastY;
    panLastX = e.clientX;
    panLastY = e.clientY;
    board.scrollLeft -= dx;
    board.scrollTop -= dy;
    panStartX = e.clientX;
    panStartY = e.clientY;
  }
});

document.addEventListener('mouseup', () => {
  if (drag) endDrag();
  if (isPanning) {
    isPanning = false;
    // Pan inertia
    if (Math.abs(panVelocity.x) > 3 || Math.abs(panVelocity.y) > 3) {
      startPanInertia(panVelocity.x * 2, panVelocity.y * 2);
    }
  }
});

document.addEventListener('touchmove', (e) => {
  if (drag) { e.preventDefault(); onDragMove(e.touches[0].clientX, e.touches[0].clientY); }
}, { passive: false });

document.addEventListener('touchend', () => { if (drag) endDrag(); });

// ─── Board panning ────────────────────────────────────────
board.addEventListener('mousedown', (e) => {
  if ((e.target as HTMLElement).closest('.board-item')) return;
  isPanning = true;
  panStartX = e.clientX;
  panStartY = e.clientY;
  panLastX = e.clientX;
  panLastY = e.clientY;
  panVelocity = { x: 0, y: 0 };
  if (panInertiaAnim) { cancelAnimationFrame(panInertiaAnim); panInertiaAnim = null; }
});

function startPanInertia(vx: number, vy: number) {
  const friction = 0.9;
  let ivx = vx, ivy = vy;
  function step() {
    ivx *= friction; ivy *= friction;
    if (Math.abs(ivx) < 0.5 && Math.abs(ivy) < 0.5) { panInertiaAnim = null; return; }
    board.scrollLeft -= ivx;
    board.scrollTop -= ivy;
    panInertiaAnim = requestAnimationFrame(step);
  }
  panInertiaAnim = requestAnimationFrame(step);
}

// ─── Actions ───────────────────────────────────────────────
addNoteBtn.addEventListener('click', () => {
  const x = 40 + Math.random() * 100;
  const y = 40 + Math.random() * 100;
  const item = createItem('note', x, y);
  items.push(item);
  saveState();
  renderItems();
});

addColorBtn.addEventListener('click', () => {
  const hue = Math.random() * 360;
  const color = `hsl(${hue}, 70%, 55%)`;
  const x = 60 + Math.random() * 100;
  const y = 60 + Math.random() * 100;
  const item = createItem('color', x, y, { color });
  items.push(item);
  saveState();
  renderItems();
});

imageUpload.addEventListener('change', () => {
  const file = imageUpload.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (e) => {
    const dataUrl = e.target?.result as string;
    const img = new Image();
    img.onload = () => {
      const w = Math.min(img.width, 200);
      const h = Math.min(img.height, 200);
      const x = 40 + Math.random() * 100;
      const y = 40 + Math.random() * 100;
      const item = createItem('image', x, y, { imageData: dataUrl, width: w, height: h });
      items.push(item);
      saveState();
      renderItems();
      extractPalette(dataUrl);
    };
    img.src = dataUrl;
  };
  reader.readAsDataURL(file);
  imageUpload.value = '';
});

clearBtn.addEventListener('click', () => {
  if (items.length === 0) return;
  if (confirm('Clear the entire board?')) {
    items = [];
    saveState();
    renderItems();
  }
});

// ─── Color Palette Extraction ─────────────────────────────
function extractPalette(dataUrl: string) {
  const img = new Image();
  img.onload = () => {
    const c = document.createElement('canvas');
    c.width = 50;
    c.height = 50;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0, 50, 50);
    const imageData = ctx.getImageData(0, 0, 50, 50).data;

    // Sample pixels and cluster into dominant colors
    const colorMap = new Map<string, number>();
    const step = quality.level === 'low' ? 8 : 4;
    for (let i = 0; i < imageData.length; i += step * 4) {
      const r = Math.round(imageData[i] / 20) * 20;
      const g = Math.round(imageData[i + 1] / 20) * 20;
      const b = Math.round(imageData[i + 2] / 20) * 20;
      const key = `${r},${g},${b}`;
      colorMap.set(key, (colorMap.get(key) || 0) + 1);
    }

    const sorted = [...colorMap.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8);

    const palettePanel = document.getElementById('palette-panel')!;
    const paletteColors = document.getElementById('palette-colors')!;
    paletteColors.innerHTML = '';
    for (const [key] of sorted) {
      const [r, g, b] = key.split(',').map(Number);
      const hex = `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
      const swatch = document.createElement('div');
      swatch.className = 'palette-swatch';
      swatch.style.background = hex;
      swatch.title = hex;
      swatch.addEventListener('click', () => {
        const x = 60 + Math.random() * 100;
        const y = 60 + Math.random() * 100;
        const item = createItem('color', x, y, { color: hex });
        items.push(item);
        saveState();
        renderItems();
      });
      paletteColors.appendChild(swatch);
    }
    palettePanel.classList.remove('hidden');
  };
  img.src = dataUrl;
}

document.getElementById('close-palette')!.addEventListener('click', () => {
  document.getElementById('palette-panel')!.classList.add('hidden');
});

// ─── Export as PNG ────────────────────────────────────────
exportBtn.addEventListener('click', () => {
  const c = document.createElement('canvas');
  const rect = board.getBoundingClientRect();
  c.width = rect.width;
  c.height = rect.height;
  const ctx = c.getContext('2d')!;

  // Background
  ctx.fillStyle = '#12122a';
  ctx.fillRect(0, 0, c.width, c.height);

  // Grid
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.03)';
  ctx.lineWidth = 1;
  for (let x = 0; x < c.width; x += 24) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, c.height); ctx.stroke();
  }
  for (let y = 0; y < c.height; y += 24) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(c.width, y); ctx.stroke();
  }

  // Items
  for (const item of items) {
    if (item.type === 'note') {
      ctx.fillStyle = '#2d2d1a';
      ctx.fillRect(item.x, item.y, item.width, item.height);
      ctx.fillStyle = '#d4d4c0';
      const text = item.content || '';
      const lines = text.split('\n');
      lines.forEach((line, i) => {
        ctx.fillText(line.slice(0, 30), item.x + 8, item.y + 20 + i * 18);
      });
    } else if (item.type === 'color') {
      ctx.fillStyle = item.color || '#6c5ce7';
      ctx.beginPath();
      ctx.roundRect(item.x, item.y, 60, 60, 12);
      ctx.fill();
    } else if (item.type === 'image' && item.imageData) {
      const img = new Image();
      img.src = item.imageData;
      ctx.drawImage(img, item.x, item.y, item.width, item.height);
    }
  }

  const link = document.createElement('a');
  link.download = 'moodboard-export.png';
  link.href = c.toDataURL('image/png');
  link.click();
});

// ─── FPS Loop ──────────────────────────────────────────────
const fpsMonitor = createFpsMonitor(quality, () => {
  if (quality.level === 'high') { quality.level = 'medium'; badge.textContent = 'SD'; }
  else if (quality.level === 'medium') { quality.level = 'low'; badge.textContent = 'ECO'; }
});

function loop(timestamp: number) {
  requestAnimationFrame(loop);
  fpsMonitor(timestamp);
}

// ─── Init ─────────────────────────────────────────────────
loadState();
renderItems();
requestAnimationFrame(loop);
