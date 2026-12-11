/* ==========================================================================
   main.js — screens, input, the loop
   Everything happens on one URL: menus are overlays, the address bar never
   changes, no routing, no history entries.
   ========================================================================== */

import { buildWorld, CFG, TRACK_LEN } from './world.js';
import { Renderer } from './renderer.js';
import { Drive, SPEED } from './game.js';
import { Soundscape } from './audio.js';
import { loadArt, CAR_INFO, CAR_ORDER } from './assets.js';

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ── persisted preferences ─────────────────────────────────────────────── */

const DEFAULTS = {
  music: 70,
  engine: 35,
  grain: true,
  vignette: true,
  assist: false,
  minimal: false,
  car: 'silver',
};

const store = {
  read() {
    try {
      const raw = localStorage.getItem('coastline-drift');
      return raw ? { ...DEFAULTS, ...JSON.parse(raw) } : { ...DEFAULTS };
    } catch (e) {
      return { ...DEFAULTS };
    }
  },
  write(v) {
    try { localStorage.setItem('coastline-drift', JSON.stringify(v)); } catch (e) { /* ignore */ }
  },
};

const prefs = store.read();

/* ── boot ─────────────────────────────────────────────────────────────── */

const canvas = $('#scene');
const renderer = new Renderer(canvas);
const world = buildWorld();
const sound = new Soundscape();
let drive = null;
let art = null;

const loaderEl = $('#loader');
const loaderFill = $('#loader-fill');
const hud = $('#hud');

const screens = {
  title: $('#screen-title'),
  garage: $('#screen-garage'),
  settings: $('#screen-settings'),
  help: $('#screen-help'),
  pause: $('#screen-pause'),
};

let screen = 'loader';
let screenFrom = 'title';
let paused = false;

function showScreen(name) {
  Object.entries(screens).forEach(([key, el]) => {
    const on = key === name;
    el.classList.toggle('is-active', on);
    el.setAttribute('aria-hidden', on ? 'false' : 'true');
  });
  screen = name;
  const inDrive = name === null;
  hud.classList.toggle('is-hidden', !inDrive);
  document.body.dataset.screen = name || 'drive';
}

function hideScreens() {
  Object.values(screens).forEach((el) => {
    el.classList.remove('is-active');
    el.setAttribute('aria-hidden', 'true');
  });
  screen = null;
  hud.classList.remove('is-hidden');
  document.body.dataset.screen = 'drive';
}

/* ── audio & prefs wiring ──────────────────────────────────────────────── */

function applyPrefs() {
  sound.musicVol = prefs.music / 100;
  sound.engineVol = prefs.engine / 100;
  sound.setMusicVol(sound.musicVol);
  sound.setEngineVol(sound.engineVol);

  $('#fx-grain').classList.toggle('is-off', !prefs.grain);
  $('#fx-vignette').classList.toggle('is-off', !prefs.vignette);
  hud.classList.toggle('is-minimal', prefs.minimal);
  if (drive) drive.assist = prefs.assist;

  $('#vol-music').value = prefs.music;
  $('#out-music').textContent = prefs.music;
  $('#vol-engine').value = prefs.engine;
  $('#out-engine').textContent = prefs.engine;
  $('#opt-grain').checked = prefs.grain;
  $('#opt-vignette').checked = prefs.vignette;
  $('#opt-assist').checked = prefs.assist;
  $('#opt-hudlook').checked = prefs.minimal;

  const btn = $('#btn-music');
  btn.setAttribute('aria-pressed', String(sound.muted));
  btn.setAttribute('aria-label', sound.muted ? 'Musiqini aç' : 'Musiqini söndür');
}

/* ── garage ────────────────────────────────────────────────────────────── */

function buildGarage() {
  const grid = $('#car-grid');
  grid.innerHTML = '';
  CAR_ORDER.forEach((key) => {
    const info = CAR_INFO[key];
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'car-card' + (prefs.car === key ? ' is-selected' : '');
    card.dataset.car = key;
    card.setAttribute('aria-pressed', String(prefs.car === key));
    const img = document.createElement('img');
    img.alt = info.name;
    img.src = `/assets/img/cars/${key}-straight.webp`;
    img.width = 152;
    img.height = 117;
    img.loading = 'lazy';
    const meta = document.createElement('div');
    meta.className = 'car-meta';
    meta.innerHTML = `<span class="car-name">${info.name}</span>`;
    const sw = document.createElement('span');
    sw.className = 'car-swatch';
    sw.style.background = info.swatch;
    const tag = document.createElement('span');
    tag.className = 'car-tag';
    tag.textContent = info.tag.split('·')[1].trim();
    const row = document.createElement('div');
    row.className = 'car-meta';
    row.append(tag, sw);
    card.append(img, meta, row);

    card.addEventListener('click', () => {
      prefs.car = key;
      store.write(prefs);
      if (drive) drive.car = key;
      $$('.car-card').forEach((c) => {
        const on = c.dataset.car === key;
        c.classList.toggle('is-selected', on);
        c.setAttribute('aria-pressed', String(on));
      });
      const note = $('#garage-note');
      if (note) note.textContent = `${info.name} hazırdır. Sahil yolu gözləyir.`;
    });

    grid.append(card);
  });
}

/* ── HUD ───────────────────────────────────────────────────────────────── */

const hudEls = {
  speed: $('#speed'),
  fill: $('#speed-fill'),
  km: $('#trip-km'),
  time: $('#trip-time'),
  caption: $('#caption'),
};

function fmtKm(km) {
  return km.toFixed(1).replace('.', ',');
}

function fmtTime(sec) {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
}

let captionTimer = 0;
const CAPTIONS = [
  'kabrio üstü açıq, külək saçında',
  'sahil yolu · gün batımına doğru',
  'radio yumşaq, pedal yumşaq',
  'sağda Sakit okean, solda qayalar',
  'heç yerə tələsmirik',
  'dəniz duzu havada',
  'yol uzanır, sən də onunla',
  'hər döngə bir nəfəs',
];

function updateHud(dt) {
  const kmh = Math.round(Math.abs(drive.speed) / 100 * 3.6);
  hudEls.speed.textContent = String(kmh);
  hudEls.fill.style.width = Math.min(100, (kmh / 125) * 100) + '%';
  hudEls.km.textContent = fmtKm(drive.distance / 1000);
  hudEls.time.textContent = fmtTime(drive.elapsed);

  if (captionTimer > 0) {
    captionTimer -= dt;
    if (captionTimer <= 0) hudEls.caption.classList.remove('is-on');
  } else {
    captionTimer = 26 + Math.random() * 18;
    hudEls.caption.textContent = CAPTIONS[(Math.random() * CAPTIONS.length) | 0];
    hudEls.caption.classList.add('is-on');
    // fade out after a while but keep the timer running
    setTimeout(() => hudEls.caption.classList.remove('is-on'), 9000);
  }
}

/* ── input ─────────────────────────────────────────────────────────────── */

const input = { left: false, right: false, gas: false, brake: false };
const keysDown = new Set();

function setKey(code, down) {
  switch (code) {
    case 'ArrowUp': case 'KeyW':
      input.gas = down; return true;
    case 'ArrowDown': case 'KeyS':
      input.brake = down; return true;
    case 'ArrowLeft': case 'KeyA':
      input.left = down; return true;
    case 'ArrowRight': case 'KeyD':
      input.right = down; return true;
    default: return false;
  }
}

window.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;

  if (e.code === 'Escape') {
    e.preventDefault();
    if (screen === null) pauseDrive();
    else if (screen === 'pause') resumeDrive();
    else if (screen === 'garage' || screen === 'settings' || screen === 'help') back();
    return;
  }

  if (e.code === 'KeyM') { toggleMute(); return; }
  if (e.code === 'KeyH' && screen === null) { toggleMinimal(); return; }

  if (e.code === 'Space' || e.code === 'Enter') {
    if (screen === 'title') { e.preventDefault(); startDrive(); return; }
    if (screen === 'pause') { e.preventDefault(); resumeDrive(); return; }
  }

  if (setKey(e.code, true)) {
    e.preventDefault();
    if (screen !== null) return;
    keysDown.add(e.code);
  }
});

window.addEventListener('keyup', (e) => {
  if (setKey(e.code, false)) {
    e.preventDefault();
    keysDown.delete(e.code);
  }
});

window.addEventListener('blur', () => {
  input.gas = input.brake = input.left = input.right = false;
  keysDown.clear();
  if (screen === null) pauseDrive();
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    input.gas = input.brake = input.left = input.right = false;
    keysDown.clear();
    if (screen === null) pauseDrive();
  }
});

/* touch / pointer */
$$('[data-touch]').forEach((btn) => {
  const which = btn.dataset.touch;
  const on = (e) => {
    e.preventDefault();
    btn.classList.add('is-down');
    if (which === 'gas') input.gas = true;
    if (which === 'brake') input.brake = true;
    if (which === 'left') input.left = true;
    if (which === 'right') input.right = true;
  };
  const off = (e) => {
    if (e) e.preventDefault();
    btn.classList.remove('is-down');
    if (which === 'gas') input.gas = false;
    if (which === 'brake') input.brake = false;
    if (which === 'left') input.left = false;
    if (which === 'right') input.right = false;
  };
  btn.addEventListener('pointerdown', on);
  btn.addEventListener('pointerup', off);
  btn.addEventListener('pointercancel', off);
  btn.addEventListener('pointerleave', off);
});

/* ── actions ───────────────────────────────────────────────────────────── */

async function startDrive() {
  if (!drive) return;
  hideScreens();
  paused = false;
  drive.running = true;
  try {
    await sound.start();
  } catch (e) { /* audio is optional */ }
  if (sound.ctx && sound.ctx.state === 'suspended') sound.resume();
}

function pauseDrive() {
  if (!drive) return;
  paused = true;
  drive.running = false;
  sound.suspend();
  $('#pause-km').textContent = fmtKm(drive.distance / 1000);
  $('#pause-time').textContent = fmtTime(drive.elapsed);
  $('#pause-car').textContent = CAR_INFO[drive.car].name;
  showScreen('pause');
}

function resumeDrive() {
  if (!drive) return;
  paused = false;
  hideScreens();
  drive.running = true;
  sound.resume();
  try { sound.start(); } catch (e) { /* ignore */ }
}

function toTitle() {
  paused = false;
  drive.running = false;
  drive.reset(true);
  showScreen('title');
}

function openScreen(name) {
  screenFrom = screen || 'title';
  showScreen(name);
}

function back() {
  if (screenFrom === 'pause') showScreen('pause');
  else showScreen('title');
}

function toggleMute() {
  sound.setMuted(!sound.muted);
  const btn = $('#btn-music');
  btn.setAttribute('aria-pressed', String(sound.muted));
  btn.setAttribute('aria-label', sound.muted ? 'Musiqini aç' : 'Musiqini söndür');
}

function toggleMinimal() {
  prefs.minimal = !prefs.minimal;
  store.write(prefs);
  $('#opt-hudlook').checked = prefs.minimal;
  hud.classList.toggle('is-minimal', prefs.minimal);
}

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (el) {
    const a = el.dataset.action;
    if (a === 'play') startDrive();
    else if (a === 'garage') openScreen('garage');
    else if (a === 'settings') openScreen('settings');
    else if (a === 'help') openScreen('help');
    else if (a === 'back') back();
    else if (a === 'resume') resumeDrive();
    else if (a === 'title') toTitle();
    return;
  }

  if (e.target.closest('#btn-music')) { toggleMute(); return; }
  if (e.target.closest('#btn-pause')) { pauseDrive(); return; }

  if (e.target.closest('#btn-fullscreen')) {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  }
});

/* settings */
$('#vol-music').addEventListener('input', (e) => {
  prefs.music = +e.target.value;
  $('#out-music').textContent = prefs.music;
  sound.setMusicVol(prefs.music / 100);
  store.write(prefs);
});

$('#vol-engine').addEventListener('input', (e) => {
  prefs.engine = +e.target.value;
  $('#out-engine').textContent = prefs.engine;
  sound.setEngineVol(prefs.engine / 100);
  store.write(prefs);
});

$('#opt-grain').addEventListener('change', (e) => {
  prefs.grain = e.target.checked;
  $('#fx-grain').classList.toggle('is-off', !prefs.grain);
  store.write(prefs);
});

$('#opt-vignette').addEventListener('change', (e) => {
  prefs.vignette = e.target.checked;
  $('#fx-vignette').classList.toggle('is-off', !prefs.vignette);
  store.write(prefs);
});

$('#opt-assist').addEventListener('change', (e) => {
  prefs.assist = e.target.checked;
  if (drive) drive.assist = prefs.assist;
  store.write(prefs);
});

$('#opt-hudlook').addEventListener('change', (e) => {
  prefs.minimal = e.target.checked;
  hud.classList.toggle('is-minimal', prefs.minimal);
  store.write(prefs);
});

/* ── loop ──────────────────────────────────────────────────────────────── */

let last = 0;
let acc = 0;
const STEP = 1 / 60;

function frame(now) {
  requestAnimationFrame(frame);
  if (!last) last = now;
  let dt = (now - last) / 1000;
  last = now;
  if (dt > 0.12) dt = 0.12;

  const driving = screen === null && !paused;

  if (!driving) {
    // attract mode: the world keeps breathing behind the menus
    drive.speed = 0;
    drive.step(dt * 0.35, { left: false, right: false, gas: false, brake: false });
    drive.speed = 0;
  } else {
    acc += dt;
    while (acc >= STEP) {
      drive.step(STEP, input);
      acc -= STEP;
    }
    updateHud(dt);
    sound.drive(
      Math.min(1, Math.abs(drive.speed) / SPEED.max),
      input.gas ? 1 : 0
    );
  }

  const snap = drive.snapshot();
  snap.camYBob = drive.bob;
  renderer.render(snap);
}

/* ── resize ────────────────────────────────────────────────────────────── */

let resizeRaf = 0;
function onResize() {
  cancelAnimationFrame(resizeRaf);
  resizeRaf = requestAnimationFrame(() => renderer.resize());
}
window.addEventListener('resize', onResize);
window.addEventListener('orientationchange', onResize);

/* ── boot ──────────────────────────────────────────────────────────────── */

async function boot() {
  renderer.resize();
  applyPrefs();
  drive = new Drive(renderer, world, null);
  drive.car = prefs.car;
  drive.assist = prefs.assist;

  // draggable-free, but the canvas shouldn't capture clicks meant for menus
  loaderFill.style.width = '6%';

  art = await loadArt((p) => {
    loaderFill.style.width = Math.round(10 + p * 88) + '%';
  });

  drive.art = art;
  renderer.setArt(art);
  buildGarage();

  // prime one frame so the canvas behind the menus is never blank
  renderer.render(drive.snapshot());

  loaderFill.style.width = '100%';
  await new Promise((r) => setTimeout(r, 260));
  loaderEl.classList.add('is-done');

  showScreen('title');
  document.body.dataset.screen = 'title';

  requestAnimationFrame(frame);
}

boot();
