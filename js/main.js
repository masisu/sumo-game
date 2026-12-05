// 大相撲 3D — メイン
import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { buildArena, buildGyoji, RING_R, TOP } from './dohyo.js';
import { Rikishi } from './rikishi.js';
import { CpuAI } from './ai.js';
import { press, resolveTachiai, decideKimarite, controlLabels, formLabel, grantGrip, placeNearEdge, hasMawashi, rangeOf } from './combat.js';
import { H_STAND } from './rikishi.js';

const params = new URLSearchParams(location.search);
const IS_TOUCH = params.has('touch') || matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;
if (IS_TOUCH) document.body.classList.add('touch');
const errors = [];
window.addEventListener('error', e => errors.push(String(e.message)));

// ---------- レンダラ / シーン ----------
const renderer = new THREE.WebGLRenderer({ antialias: !IS_TOUCH, powerPreference: 'high-performance', preserveDrawingBuffer: params.has('auto') });
renderer.setPixelRatio(Math.min(IS_TOUCH ? 1.5 : 2, devicePixelRatio));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
document.body.prepend(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x140d08);
scene.fog = new THREE.Fog(0x140d08, 16, 42);
const camera = new THREE.PerspectiveCamera(42, innerWidth / innerHeight, 0.1, 100);
function applyCameraFraming() {
  camera.aspect = innerWidth / innerHeight;
  if (IS_TOUCH && camera.aspect > 1.15) camera.fov = 34;
  else if (camera.aspect < 1) camera.fov = 48;
  else camera.fov = 36;
  if (IS_TOUCH && camera.aspect > 1.15) {
    const lift = Math.round(innerHeight * 0.08);
    camera.setViewOffset(innerWidth, innerHeight, 0, -lift, innerWidth, innerHeight);
  } else if (camera.view) camera.clearViewOffset();
  camera.updateProjectionMatrix();
}
camera.position.set(0, 3.2, 6);
applyCameraFraming();
addEventListener('resize', () => {
  renderer.setSize(innerWidth, innerHeight);
  applyCameraFraming();
});

// ---------- 物理 ----------
const world = new CANNON.World({ gravity: new CANNON.Vec3(0, 0, 0) }); // 重力は力士ごとに手動で適用
world.solver.iterations = 12;
const rikMat = new CANNON.Material('rikishi');
const groundMat = new CANNON.Material('ground');
world.addContactMaterial(new CANNON.ContactMaterial(rikMat, rikMat, { friction: 0.35, restitution: 0.0 }));
world.addContactMaterial(new CANNON.ContactMaterial(rikMat, groundMat, { friction: 0.7, restitution: 0.05 }));

buildArena(scene, world, groundMat);
if (IS_TOUCH) scene.traverse(o => { if (o.isSpotLight && o.castShadow) o.shadow.mapSize.set(1024, 1024); });
const gyoji = buildGyoji(scene);

const east = new Rikishi({ world, scene, shikona: '雷電山', side: -1, mawashiColor: 0x5b2a86, skinColor: 0xe2b597, material: rikMat });
const west = new Rikishi({ world, scene, shikona: '黒鷲', side: 1, mawashiColor: 0x0e4f4c, skinColor: 0xd09c78, material: rikMat });
const rik = [east, west];

// ---------- 入力 ----------
const keys = new Set();
const pending = [[], []];
const P1 = {
  up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight',
  low: ['KeyF'], drive: ['Space'],
  acts: { KeyA: 'A', KeyS: 'S', KeyD: 'D' },
};
const P2 = {
  up: 'KeyI', down: 'KeyK', left: 'KeyJ', right: 'KeyL',
  alt: { up: ['Numpad8', 'Numpad7', 'Numpad9'], down: ['Numpad2', 'Numpad1', 'Numpad3'], left: ['Numpad4', 'Numpad7', 'Numpad1'], right: ['Numpad6', 'Numpad9', 'Numpad3'] },
  low: ['ShiftRight', 'Numpad0', 'Semicolon'],
  drive: ['Enter', 'NumpadEnter'],
  acts: { KeyU: 'A', KeyO: 'S', KeyP: 'D', Numpad7: 'A', Numpad9: 'S', Numpad3: 'D', Comma: 'A', Period: 'S', Slash: 'D' },
};
addEventListener('keydown', e => {
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Slash', 'Enter', 'NumpadEnter'].includes(e.code)) e.preventDefault();
  initAudio();
  if (e.repeat) { keys.add(e.code); return; }
  keys.add(e.code);
  if (P1.acts[e.code]) pending[0].push({ act: P1.acts[e.code], t: performance.now() });
  if (P2.acts[e.code] && game.mode === '2p') pending[1].push({ act: P2.acts[e.code], t: performance.now() });
  if (e.code === 'KeyR' && (game.phase === 'result' || game.phase === 'bout')) startBout();
  if (e.code === 'Escape') toTitle();
  if (e.code === 'KeyV') { voiceOn = !voiceOn; event(voiceOn ? '実況音声 ON' : '実況音声 OFF'); }
  if (e.code === 'KeyH') toggleHowto();
});
addEventListener('keyup', e => keys.delete(e.code));
addEventListener('blur', () => { if (document.hidden) keys.clear(); });
// ---------- タッチ操作 ----------
const touchIn = { x: 0, y: 0, low: false, drive: false };
(function setupTouch() {
  const pad = document.getElementById('dpad');
  let sid = null;
  const DEAD = 0.2;
  function applyPad(e) {
    const r = pad.getBoundingClientRect();
    const dx = e.clientX - (r.left + r.width / 2);
    const dy = e.clientY - (r.top + r.height / 2);
    const m = Math.hypot(dx, dy) / (Math.min(r.width, r.height) / 2);
    pad.classList.remove('press-u', 'press-d', 'press-l', 'press-r');
    if (m < DEAD) { touchIn.x = touchIn.y = 0; return; }
    // 8方向: 十字の腕の間を押す／滑らせると斜め
    const step = Math.round(Math.atan2(dy, dx) / (Math.PI / 4));
    const a = step * (Math.PI / 4);
    let x = Math.cos(a), y = Math.sin(a);
    if (Math.abs(x) < 0.01) x = 0;
    if (Math.abs(y) < 0.01) y = 0;
    touchIn.x = x; touchIn.y = y;
    if (y < -0.3) pad.classList.add('press-u');
    if (y > 0.3) pad.classList.add('press-d');
    if (x < -0.3) pad.classList.add('press-l');
    if (x > 0.3) pad.classList.add('press-r');
  }
  pad.addEventListener('pointerdown', e => {
    e.preventDefault(); initAudio();
    sid = e.pointerId; pad.setPointerCapture(e.pointerId);
    applyPad(e);
  });
  pad.addEventListener('pointermove', e => {
    if (e.pointerId !== sid) return;
    e.preventDefault();
    applyPad(e);
  });
  const end = e => {
    if (e.pointerId !== sid) return;
    sid = null; touchIn.x = touchIn.y = 0;
    pad.classList.remove('press-u', 'press-d', 'press-l', 'press-r');
  };
  pad.addEventListener('pointerup', end); pad.addEventListener('pointercancel', end); pad.addEventListener('lostpointercapture', end);
  document.querySelectorAll('#btns .tb').forEach(b => {
    const act = b.dataset.act;
    b.addEventListener('pointerdown', e => {
      e.preventDefault(); initAudio(); b.classList.add('down');
      b.setPointerCapture(e.pointerId);
      if (act === 'drive') touchIn.drive = true;
      else if (act) pending[0].push({ act, t: performance.now() });
      else touchIn.low = true;
      if (navigator.vibrate) try { navigator.vibrate(12); } catch (_) {}
    });
    const up = () => { b.classList.remove('down'); if (act === 'drive') touchIn.drive = false; else if (!act) touchIn.low = false; };
    b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up); b.addEventListener('lostpointercapture', up);
  });
  // ページのスクロール・ズーム・ダブルタップ拡大を防ぐ
  const stop = e => e.preventDefault();
  document.addEventListener('touchmove', e => { if (e.touches.length > 1 || !e.target.closest('.card')) e.preventDefault(); }, { passive: false });
  document.addEventListener('gesturestart', stop);
  document.addEventListener('dblclick', stop);
  let lastTap = 0;
  document.addEventListener('touchend', e => { const n = Date.now(); if (n - lastTap < 300 && !e.target.closest('button')) e.preventDefault(); lastTap = n; }, { passive: false });
  document.addEventListener('contextmenu', stop);
})();
function updateTouchUi() {
  const play = ['shikiri', 'miatte', 'hakkeyoi', 'bout'].includes(game.phase);
  const on = IS_TOUCH && game.mode !== 'auto' && play;
  document.getElementById('touch').classList.toggle('on', on);
  document.getElementById('rotateHint').classList.toggle('on', IS_TOUCH && innerWidth < innerHeight && game.phase !== 'result');
  const labels = controlLabels(east, west, game.phase);
  const cool = { A: east.cool.A / 0.5, S: east.cool.S / 0.9, D: east.cool.D / 0.9 };
  document.querySelectorAll('#btns .tb[data-act]').forEach(b => {
    const a = b.dataset.act;
    const v = Math.max(0, Math.min(1, cool[a] || 0));
    b.style.setProperty('--cool', v);
    b.classList.toggle('cooling', v > 0.02);
    const mainLbl = labels[a === 'drive' ? 'Space' : a];
    if (mainLbl) {
      const small = b.querySelector('small');
      const main = mainLbl;
      // ラベル更新（small は残す）
      const first = [...b.childNodes].find(n => n.nodeType === 3);
      if (first) first.textContent = main;
      else if (!small) b.insertBefore(document.createTextNode(main), b.firstChild);
      else b.insertBefore(document.createTextNode(main), small);
      // 重複テキストを掃除
      [...b.childNodes].filter(n => n.nodeType === 3).slice(1).forEach(n => n.remove());
    }
  });
  const bS = document.getElementById('bS');
  if (bS) {
    const small = bS.querySelector('small');
    const first = [...bS.childNodes].find(n => n.nodeType === 3);
    if (first) first.textContent = labels.F;
    [...bS.childNodes].filter(n => n.nodeType === 3).slice(1).forEach(n => n.remove());
  }
  const kg = document.getElementById('keyGuide');
  if (kg) {
    kg.classList.toggle('on', !IS_TOUCH && play && game.mode !== 'auto');
    kg.classList.toggle('p2', game.mode === '2p');
    const map = { A: labels.A, S: labels.S, D: labels.D, low: labels.F, drive: labels.Space };
    kg.querySelectorAll('[data-act]').forEach(el => {
      const a = el.dataset.act;
      const v = Math.max(0, Math.min(1, cool[a] || 0));
      el.style.setProperty('--cool', v);
      el.classList.toggle('cooling', v > 0.02);
      el.classList.toggle('held', a === 'low' ? east.ctrl.low : a === 'drive' ? !!east.ctrl.drive : false);
      const kbd = el.querySelector('kbd');
      if (kbd && map[a]) el.lastChild.textContent = ' ' + map[a];
    });
  }
}
function heldDir(map, which) {
  if (keys.has(map[which])) return true;
  return !!(map.alt && map.alt[which] && map.alt[which].some(k => keys.has(k)));
}
function readHuman(map, r) {
  let x = 0, z = 0;
  if (heldDir(map, 'right')) x += 1; if (heldDir(map, 'left')) x -= 1;
  if (heldDir(map, 'down')) z += 1; if (heldDir(map, 'up')) z -= 1;
  if (map === P1 && (touchIn.x || touchIn.y)) { x += touchIn.x; z += touchIn.y; }
  const f = new THREE.Vector3(); camera.getWorldDirection(f); f.y = 0; f.normalize();
  const rgt = new THREE.Vector3(-f.z, 0, f.x);
  const d = rgt.multiplyScalar(x).addScaledVector(f, -z);
  r.ctrl.x = d.x; r.ctrl.z = d.z;
  r.ctrl.low = map.low.some(k => keys.has(k)) || (map === P1 && touchIn.low);
  r.ctrl.drive = map.drive.some(k => keys.has(k)) || (map === P1 && touchIn.drive);
}

// ---------- 音 ----------
let audio = null, voiceOn = !params.has('auto');
function initAudio() {
  if (audio) return;
  try { audio = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { audio = null; }
}
function sfx(kind) {
  if (!audio || audio.state !== 'running') { if (audio) audio.resume?.(); return; }
  const t = audio.currentTime;
  const len = kind === 'fall' ? 0.35 : 0.12;
  const buf = audio.createBuffer(1, audio.sampleRate * len, audio.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, kind === 'fall' ? 2 : 4);
  const src = audio.createBufferSource(); src.buffer = buf;
  const flt = audio.createBiquadFilter(); flt.type = 'lowpass';
  flt.frequency.value = kind === 'slap' ? 2600 : kind === 'fall' ? 500 : kind === 'drive' ? 280 : 1200;
  const g = audio.createGain(); g.gain.value = kind === 'fall' ? 0.9 : kind === 'drive' ? 0.35 : 0.5;
  src.connect(flt).connect(g).connect(audio.destination); src.start(t);
}
function say(text) {
  if (!voiceOn || !('speechSynthesis' in window)) return;
  try {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text); u.lang = 'ja-JP'; u.rate = 1.05; u.pitch = 0.8;
    speechSynthesis.speak(u);
  } catch (e) { /* 音声なしで続行 */ }
}

// ---------- HUD ----------
const $ = id => document.getElementById(id);
const callEl = $('call');
let callTimer = 0;
function call(text, dur = 1.4, speak = true) {
  callEl.textContent = text; callEl.classList.add('on'); callTimer = dur;
  if (speak) say(text);
}
function event(text) {
  game.log.push(`${game.phase}@${game.t.toFixed(2)} ${text}`);
  const el = document.createElement('div'); el.textContent = text;
  $('events').appendChild(el);
  setTimeout(() => el.remove(), 2300);
  while ($('events').children.length > 3) $('events').firstChild.remove();
}
function pop(text) {
  const host = $('pops'); if (!host) return;
  const el = document.createElement('div'); el.className = 'pop'; el.textContent = text;
  host.appendChild(el);
  setTimeout(() => el.remove(), 720);
}
function impact(n = 0.2) { game.shake = Math.max(game.shake || 0, n); }
function updateHud() {
  for (const [r, s] of [[east, 'E'], [west, 'W']]) {
    $('st' + s).firstChild.style.width = Math.max(0, r.stamina) + '%';
    $('bl' + s).firstChild.style.width = Math.max(0, r.balance) + '%';
    $('bl' + s).classList.toggle('danger', r.balance < 35);
    $('g' + s).classList.toggle('on', !!r.gripTarget || (r.hands && (r.hands.L !== 'none' || r.hands.R !== 'none')));
    $('l' + s).classList.toggle('on', r.state === 'stand' && r.ctrl.low && !r.crouch);
    const fm = $('fm' + s);
    if (fm) fm.textContent = formLabel(r, r === east ? west : east);
  }
  $('score').textContent = `東 ${game.score[0]} − ${game.score[1]} 西`;
}

// ---------- ゲーム進行 ----------
const game = {
  mode: 'cpu', phase: 'title', t: 0, score: [0, 0], timeScale: 1, nokottaT: 0,
  charged: [false, false], chargeT: [0, 0], result: null, log: [], shake: 0,
  event, sfx, pop, impact,
};
let ais = [null, new CpuAI(west, east)];

function setHelp() {
  const h = {
    cpu: '東: 矢印 移動 ／ A・S・D は局面で技が変わる ／ F 腰を落とす ／ Space 押し・寄り ／ H あそびかた ／ R もう一番 ／ Esc タイトル',
    '2p': '東: 矢印・A/S/D/F/Space　|　西: IJKL（またはテンキー8/4/6/2）・U/O/P・;または右Shift・Enter　／ H あそびかた',
    auto: '観戦モード ／ R もう一番 ／ Esc タイトル ／ H あそびかた',
  }[game.mode];
  $('help').textContent = h;
  if (IS_TOUCH && game.mode === '2p') game.mode = 'cpu';
}

function startBout() {
  $('result').classList.remove('on'); $('title').classList.remove('on');
  east.reset(-0.82, 0, Math.PI / 2);
  west.reset(0.82, 0, -Math.PI / 2);
  const lv = game.mode === 'auto' ? 0.85 : 0.7; // 対人はやさしい、観戦は少し積極的
  ais = [game.mode === 'auto' ? new CpuAI(east, west, lv) : null, game.mode === '2p' ? null : new CpuAI(west, east, lv)];
  east.ai = !!ais[0]; west.ai = !!ais[1];
  if (ais[0]) ais[0]._boutT = 0; if (ais[1]) ais[1]._boutT = 0;
  game.phase = 'shikiri'; game.t = 0; game.timeScale = 1;
  game.charged = [false, false]; game.chargeT = [0, 0]; game.result = null; game.log = [];
  game.tachiaiResolved = false;
  pending[0].length = 0; pending[1].length = 0;
  call('仕切り', 1.6, false);
  setHelp();
}
function toTitle() {
  game.phase = 'title';
  $('result').classList.remove('on'); $('title').classList.add('on');
}
document.querySelectorAll('#title button[data-mode]').forEach(b => b.addEventListener('click', () => {
  initAudio(); game.mode = b.dataset.mode; game.score = [0, 0]; startBout();
}));
$('again').addEventListener('click', () => startBout());
$('toTitle').addEventListener('click', () => toTitle());
$('howToBtn')?.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); toggleHowto(true); });
$('howClose')?.addEventListener('click', e => { e.preventDefault(); toggleHowto(false); });
document.getElementById('howto')?.addEventListener('click', e => { if (e.target.id === 'howto') toggleHowto(false); });

function readTachiai(i) {
  const r = rik[i];
  for (let k = pending[i].length - 1; k >= 0; k--) {
    const act = pending[i][k].act || pending[i][k];
    if (act === 'S' || act === 'grip') return 'sashi';
    if (act === 'A' || act === 'tsuppari') return 'tsuki';
    if (act === 'D' || act === 'waza') return 'henka';
  }
  if (r.ctrl.drive) return 'buchi';
  return 'buchi';
}
function charge(i) {
  const r = rik[i];
  if (game.charged[i]) return;
  game.charged[i] = true; game.chargeT[i] = game.t;
  r.crouch = false;
  r.tachiai = readTachiai(i);
  const f = r.fwd();
  const other = game.charged[1 - i] ? game.t - game.chargeT[1 - i] : -1;
  let power = r.tachiai === 'henka' ? 1.6 : 3.0;
  if (other < 0) r.initiative = 0.75;
  else if (other > 0.45) { r.stamina -= 8; r.initiative = 0; power = Math.min(power, 2.0); event(`${r.shikona} 立ち遅れ！`); }
  else r.initiative = Math.max(0.1, 0.55 - other);
  if (r.tachiai === 'henka') {
    const side = new THREE.Vector3(f.z, 0, -f.x).multiplyScalar(Math.random() < 0.5 ? 1 : -1);
    r.body.velocity.x += side.x * 2.4 + f.x * power;
    r.body.velocity.z += side.z * 2.4 + f.z * power;
  } else {
    r.body.velocity.x += f.x * power; r.body.velocity.z += f.z * power;
  }
}

function kimarite(loser, winner, how) {
  return decideKimarite(loser, winner, how);
}

function decide(li, how) {
  if (game.phase === 'result') return;
  const loser = rik[li], winner = rik[1 - li];
  const [k, detail] = kimarite(loser, winner, how);
  game.log.push(`DECIDE ${how} loser=${loser.shikona} ${k} pos=${loser.body.position.x.toFixed(2)},${loser.body.position.z.toFixed(2)} feet=${loser.feet.map(f => f.pos.length().toFixed(2))} v=${loser.vel().length().toFixed(2)}`);
  game.phase = 'result'; game.t = 0; game.timeScale = 0.35;
  game.score[1 - li]++;
  game.result = { winner: 1 - li, kimarite: k, how };
  winner.ctrl.x = winner.ctrl.z = 0;
  loser.ctrl.x = loser.ctrl.z = 0;
  call('勝負あり！', 1.2, false);
  $('rWinner').textContent = `${winner.side < 0 ? '東' : '西'}・${winner.shikona} の勝ち`;
  $('rKimarite').textContent = k;
  $('rDetail').textContent = detail;
  setTimeout(() => { if (game.phase === 'result') { $('result').classList.add('on'); say(`${k}で、${winner.shikona}`); } }, 1700);
}

// ---------- 物理更新 ----------
const FIXED = 1 / 120;
function physicsStep(dt) {
  const active = game.phase === 'hakkeyoi' || game.phase === 'bout' || game.phase === 'result';
  const now = performance.now();
  for (let i = 0; i < 2; i++) {
    const keep = [];
    for (const item of pending[i]) {
      const act = typeof item === 'string' ? item : item.act;
      const t = typeof item === 'string' ? now : item.t;
      if (now - t > 400) continue;
      if (!active) { keep.push({ act, t }); continue; }
      if (game.phase === 'hakkeyoi' && !game.charged[i]) { charge(i); keep.push({ act, t }); continue; }
      if (game.phase === 'result' || game.phase === 'shikiri' || game.phase === 'miatte') { keep.push({ act, t }); continue; }
      const me = rik[i], opp = rik[1 - i];
      if (me.crouch) { keep.push({ act, t }); continue; }
      const key = act === 'tsuppari' ? 'A' : act === 'grip' ? 'S' : act === 'waza' ? 'D' : act;
      const onCool = (key === 'A' && me.cool.A > 0) || (key === 'S' && me.cool.S > 0) || (key === 'D' && me.cool.D > 0);
      if (onCool) { keep.push({ act, t }); continue; }
      press(me, opp, key, game);
    }
    pending[i] = keep;
  }
  east.step(dt, west, game);
  west.step(dt, east, game);
  world.step(dt);
  if (params.has('debug')) for (const r of rik) {
    const sp = r.vel().length();
    if (r.state === 'stand' && sp > 3.0 && !r._dbg) { r._dbg = 1; game.log.push(`FAST ${r.shikona} sp=${sp.toFixed(2)} grip=${!!r.gripTarget}/${!!rik[1 - rik.indexOf(r)].gripTarget} dist=${r.pos().distanceTo(rik[1 - rik.indexOf(r)].pos()).toFixed(2)} ctrl=${r.ctrl.x.toFixed(2)},${r.ctrl.z.toFixed(2)} bal=${r.balance | 0} hit=${r.lastHit && r.lastHit.type}`); }
    if (sp < 2) r._dbg = 0;
  }
  if (game.phase === 'bout' && !game.tachiaiResolved) {
    const d = east.pos().distanceTo(west.pos());
    if (d < 1.5 || game.t > 0.55) { resolveTachiai(east, west, game); game.tachiaiResolved = true; }
  }
  if (game.phase === 'bout' || game.phase === 'hakkeyoi') {
    const wazaFall = rik.find(r => r.winWaza && (r.state === 'fall' || r.balance <= 0));
    if (wazaFall) {
      if (wazaFall.state === 'stand' && wazaFall.balance <= 0) wazaFall.fall(game, rik[1 - rik.indexOf(wazaFall)]);
      if (wazaFall.touched || wazaFall.fallTime > 0.8) decide(rik.indexOf(wazaFall), 'fall');
    } else {
      for (let i = 0; i < 2; i++) {
        const r = rik[i];
        if (r.state !== 'stand' && r.touched) { decide(i, 'fall'); break; }
      }
      if (game.phase !== 'result') {
        for (let i = 0; i < 2; i++) {
          if (rik[i].outOfRing()) { decide(i, 'out'); break; }
        }
      }
    }
  }
}

function updatePhase(dt) {
  game.t += dt;
  if (callTimer > 0) { callTimer -= dt; if (callTimer <= 0) callEl.classList.remove('on'); }
  // 操作
  const human = [game.mode !== 'auto', game.mode === '2p'];
  const maps = [P1, P2];
  for (let i = 0; i < 2; i++) {
    if (game.phase === 'title' || game.phase === 'result') { rik[i].ctrl.x = rik[i].ctrl.z = 0; rik[i].ctrl.drive = false; continue; }
    if (ais[i]) {
      const acts = ais[i].update(dt, game.phase, game.t);
      for (const a of acts) pending[i].push(a);
    } else if (human[i]) readHuman(maps[i], rik[i]);
    if (rik[i].ctrl.drive && !rik[i]._driveHeld) { sfx('drive'); rik[i]._driveHeld = true; }
    else if (!rik[i].ctrl.drive) rik[i]._driveHeld = false;
    if (rik[i]._impact) { impact(rik[i]._impact); rik[i]._impact = 0; }
  }
  switch (game.phase) {
    case 'shikiri':
      for (const r of rik) { r.ctrl.x = r.ctrl.z = 0; }
      if (game.t > 1.8) { game.phase = 'miatte'; game.t = 0; call('見合って', 1.1); }
      break;
    case 'miatte':
      for (const r of rik) { r.ctrl.x = r.ctrl.z = 0; }
      if (game.t > 1.2) { game.phase = 'hakkeyoi'; game.t = 0; call('はっけよい！', 1.2); }
      break;
    case 'hakkeyoi':
      for (let i = 0; i < 2; i++) {
        const r = rik[i];
        if (!game.charged[i]) {
          const fwdIn = r.ctrl.x * r.fwd().x + r.ctrl.z * r.fwd().z;
          if (fwdIn > 0.5 || r.ctrl.drive || game.t > 2.5) charge(i);
          else { r.ctrl.x = r.ctrl.z = 0; }
        }
      }
      if (game.charged[0] && game.charged[1]) { game.phase = 'bout'; game.t = 0; game.nokottaT = 0.6; }
      break;
    case 'bout':
      game.nokottaT -= dt;
      if (game.nokottaT <= 0) { call('のこった！', 0.8, true); game.nokottaT = 2.2 + Math.random(); }
      break;
    case 'result':
      if (game.t > 1.0) game.timeScale = Math.min(1, game.timeScale + dt);
      break;
  }
}

// ---------- カメラ / 行司 ----------
const camTarget = new THREE.Vector3(0, TOP + 0.9, 0);
const camPos = new THREE.Vector3(0, 5, 10);
let orbit = 0;
function updateCamera(dt) {
  const a = east.group.position, b = west.group.position;
  const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
  const sep = Math.hypot(a.x - b.x, a.z - b.z);
  const maxR = Math.max(Math.hypot(a.x, a.z), Math.hypot(b.x, b.z), 0.4);
  let want, look;
  if (game.phase === 'title') {
    orbit += dt * 0.1;
    want = new THREE.Vector3(Math.sin(orbit) * 7.2, 3.4, Math.cos(orbit) * 7.2);
    look = new THREE.Vector3(0, TOP + 0.7, 0);
  } else {
    // 低め・寄りの中継アングル。土俵が画面の大半を占める。土俵際では少し引く。
    const edge = Math.max(0, maxR - RING_R * 0.4);
    const dist = 4.7 + sep * 0.3 + edge * 0.85 + (game.phase === 'result' ? -0.3 : 0);
    const ht = TOP + 1.95 + sep * 0.12 + edge * 0.2;
    want = new THREE.Vector3(mid.x * 0.45, ht, mid.z * 0.3 + dist);
    look = new THREE.Vector3(mid.x * 0.9, TOP + 0.85, mid.z * 0.75);
  }
  const k = Math.min(1, dt * 2.5);
  camPos.lerp(want, k); camTarget.lerp(look, k);
  camera.position.copy(camPos); camera.lookAt(camTarget);
  if (game.shake > 0) {
    const k = game.shake;
    camera.position.x += (Math.random() - 0.5) * k * 0.22;
    camera.position.y += (Math.random() - 0.5) * k * 0.12;
    game.shake = Math.max(0, game.shake - dt * 2.8);
  }

  // 行司は二人の横 (カメラの奥側) に立つ
  const axis = new THREE.Vector3(b.x - a.x, 0, b.z - a.z); if (axis.lengthSq() < 1e-4) axis.set(1, 0, 0); axis.normalize();
  const perp = new THREE.Vector3(-axis.z, 0, axis.x); if (perp.z > 0) perp.negate();
  const gp = new THREE.Vector3(mid.x, 0, mid.z).addScaledVector(perp, 2.3);
  if (gp.length() > RING_R + 0.4) gp.setLength(RING_R + 0.4);
  gyoji.position.lerp(new THREE.Vector3(gp.x, TOP, gp.z), Math.min(1, dt * 2));
  gyoji.lookAt(mid.x, TOP, mid.z);
  const gb = gyoji.userData.gunbai;
  let raise = 0;
  if (game.phase === 'miatte' || game.phase === 'shikiri') raise = 0.3;
  if (game.phase === 'hakkeyoi' || game.phase === 'bout') raise = 1.0 + Math.sin(performance.now() / 180) * 0.15;
  if (game.phase === 'result') raise = 1.4;
  gb.rotation.z += (-0.4 - raise - gb.rotation.z) * Math.min(1, dt * 6);
  if (game.phase === 'result' && game.result) {
    const w = rik[game.result.winner].group.position;
    const local = gyoji.worldToLocal(new THREE.Vector3(w.x, TOP + 1.3, w.z));
    gb.position.x += ((local.x > 0 ? 0.35 : -0.35) - gb.position.x) * Math.min(1, dt * 4);
  } else gb.position.x += (0.3 - gb.position.x) * Math.min(1, dt * 4);
}

// ---------- ループ ----------
const speed = parseFloat(params.get('speed') || '1');
let acc = 0, last = performance.now();
function frame(now) {
  const rdt = Math.min(0.05, (now - last) / 1000); last = now;
  const dt = rdt * speed;
  updatePhase(dt);
  acc += dt * game.timeScale;
  let n = 0;
  while (acc >= FIXED && n < 12 * Math.max(1, speed)) { physicsStep(FIXED); acc -= FIXED; n++; }
  if (n >= 12 * Math.max(1, speed)) acc = 0;
  east.syncVisual(rdt, west); west.syncVisual(rdt, east);
  updateCamera(rdt);
  updateHud(); updateTouchUi();
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}

// 初期配置 (タイトル背景)
east.reset(-0.82, 0, Math.PI / 2);
west.reset(0.82, 0, -Math.PI / 2);
setHelp();
requestAnimationFrame(frame);

if (params.has('auto')) { game.mode = 'auto'; startBout(); }
function toggleHowto(force) {
  const el = document.getElementById('howto');
  if (!el) return;
  const on = force === true ? true : force === false ? false : !el.classList.contains('on');
  el.classList.toggle('on', on);
}
window.toggleHowto = toggleHowto;

function skipToBout() {
  if (game.phase === 'title') { game.mode = game.mode || 'cpu'; startBout(); }
  east.reset(-0.82, 0, Math.PI / 2);
  west.reset(0.82, 0, -Math.PI / 2);
  east.crouch = west.crouch = false;
  east.h = west.h = H_STAND;
  east.body.position.y = west.body.position.y = (east.body.position.y);
  game.phase = 'bout'; game.t = 0; game.charged = [true, true]; game.tachiaiResolved = true;
  game.result = null; game.timeScale = 1;
  document.getElementById('title').classList.remove('on');
  document.getElementById('result').classList.remove('on');
}

function setScript(i, name) {
  if (!ais[i]) ais[i] = new CpuAI(rik[i], rik[1 - i], 0.7);
  ais[i].script = name;
  ais[i]._tachiaiSent = false;
  rik[i].ai = true;
}

window.sumo = { touchIn, IS_TOUCH, game, east, west, errors, startBout, scene, camera, keys, ais,
  setPassive(i) {
    ais[i] = null;
    const r = rik[i];
    r.ctrl.x = r.ctrl.z = 0; r.ctrl.drive = false; r.ctrl.low = false;
    r.clearCombat ? r.clearCombat() : r.removeGrip();
    r.snapFeet();
  },
  setScript, skipToBout, grantGrip, placeNearEdge, formLabel, controlLabels, rangeOf, hasMawashi, toggleHowto, press,
};
