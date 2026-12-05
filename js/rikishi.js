// 力士: 物理ボディ (複合剛体) + 手続き的な脚・腕のアニメーション
import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { RING_R, TOP, G_GROUND, G_RIK, groundHeightAt } from './dohyo.js';
import { tickCombat, gripPower, hasMawashi, rangeOf, finishPressure, clearHands } from './combat.js';

export const H_STAND = 1.0, H_LOW = 0.8, H_CROUCH = 0.58;
const GRAV = 9.82;
const UP = new THREE.Vector3(0, 1, 0);
const tA = new THREE.Vector3(), tB = new THREE.Vector3();

function limbMesh(mat, rBottom, rTop, bulge = 0) {
  // 円柱を長さ方向に伸ばす前提なので、 Lathe の縦圧縮で団子にならないようテーパー円柱にする
  const g = new THREE.CylinderGeometry(rTop, rBottom + bulge * 0.3, 1, 18, 3);
  g.translate(0, 0.5, 0);
  const m = new THREE.Mesh(g, mat);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}
function makeSkinMat(skinColor) {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#e8c4ab'; ctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 9000; i++) {
    const v = (Math.random() - 0.5) * 36;
    ctx.fillStyle = `rgba(${200 + v},${150 + v * 0.7},${120 + v * 0.5},${0.12})`;
    ctx.fillRect(Math.random() * 256, Math.random() * 256, 1 + Math.random() * 1.5, 1);
  }
  for (let i = 0; i < 12; i++) {
    ctx.fillStyle = `rgba(180,80,70,${0.03 + Math.random() * 0.04})`;
    ctx.beginPath(); ctx.ellipse(Math.random() * 256, Math.random() * 256, 20 + Math.random() * 40, 12 + Math.random() * 20, Math.random(), 0, 7); ctx.fill();
  }
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshPhysicalMaterial({
    color: skinColor, map, roughness: 0.46, metalness: 0,
    sheen: 0.55, sheenRoughness: 0.42, sheenColor: new THREE.Color(0xe8a090),
    clearcoat: 0.1, clearcoatRoughness: 0.45,
    envMapIntensity: 0.3,
  });
}
function makeClothMat(color) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#' + new THREE.Color(color).getHexString();
  ctx.fillRect(0, 0, 128, 128);
  ctx.strokeStyle = 'rgba(0,0,0,0.12)';
  for (let i = 0; i < 32; i++) { ctx.beginPath(); ctx.moveTo(i * 4, 0); ctx.lineTo(i * 4, 128); ctx.stroke(); }
  for (let i = 0; i < 16; i++) { ctx.beginPath(); ctx.moveTo(0, i * 8); ctx.lineTo(128, i * 8); ctx.stroke(); }
  const map = new THREE.CanvasTexture(c);
  map.wrapS = map.wrapT = THREE.RepeatWrapping; map.repeat.set(3, 1);
  map.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshPhysicalMaterial({
    color, map, roughness: 0.62, metalness: 0.04, sheen: 0.25, sheenRoughness: 0.7,
    sheenColor: new THREE.Color(color).lerp(new THREE.Color(0xffffff), 0.2),
  });
}
function torsoGeometry() {
  const pts = [
    new THREE.Vector2(0.04, -0.76),
    new THREE.Vector2(0.2, -0.75),
    new THREE.Vector2(0.34, -0.66),
    new THREE.Vector2(0.44, -0.5),
    new THREE.Vector2(0.55, -0.26),
    new THREE.Vector2(0.63, -0.02),
    new THREE.Vector2(0.60, 0.16),
    new THREE.Vector2(0.52, 0.34),
    new THREE.Vector2(0.50, 0.5),
    new THREE.Vector2(0.47, 0.64),
    new THREE.Vector2(0.34, 0.76),
    new THREE.Vector2(0.2, 0.86),
    new THREE.Vector2(0.16, 0.98),
  ];
  const geo = new THREE.LatheGeometry(pts, 36);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i), z = pos.getZ(i);
    const belly = Math.exp(-((y + 0.04) ** 2) / 0.2) * 0.09;
    pos.setZ(i, z + belly * (z >= -0.05 ? 1.35 : 0.35));
    if (y > 0.4 && y < 0.7) {
      const pec = Math.exp(-((y - 0.52) ** 2) / 0.03) * 0.03;
      pos.setZ(i, pos.getZ(i) + pec * (z > 0 ? 1 : 0));
    }
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}
function makeHand(skin) {
  const g = new THREE.Group();
  const palm = new THREE.Mesh(new THREE.SphereGeometry(0.055, 12, 10), skin);
  palm.scale.set(1.05, 0.7, 1.35); palm.castShadow = true; g.add(palm);
  const fingers = new THREE.Mesh(new THREE.CapsuleGeometry(0.022, 0.09, 4, 8), skin);
  fingers.rotation.x = Math.PI / 2; fingers.position.set(0, -0.01, 0.1); fingers.castShadow = true; g.add(fingers);
  const thumb = new THREE.Mesh(new THREE.CapsuleGeometry(0.018, 0.05, 3, 8), skin);
  thumb.position.set(0.05, 0.0, 0.03); thumb.rotation.z = -0.8; thumb.rotation.x = 0.4; thumb.castShadow = true; g.add(thumb);
  return g;
}
function makeFoot(skin) {
  const g = new THREE.Group();
  const sole = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.055, 0.28), skin);
  sole.castShadow = true; sole.receiveShadow = true; g.add(sole);
  const toes = new THREE.Mesh(new THREE.SphereGeometry(0.055, 10, 8), skin);
  toes.scale.set(1.15, 0.7, 1.0); toes.position.set(0, -0.005, 0.12); toes.castShadow = true; g.add(toes);
  const heel = new THREE.Mesh(new THREE.SphereGeometry(0.045, 8, 8), skin);
  heel.scale.set(1.1, 0.85, 0.9); heel.position.set(0, 0.0, -0.12); g.add(heel);
  const instep = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 8), skin);
  instep.scale.set(1.05, 0.7, 1.3); instep.position.set(0, 0.03, 0.02); g.add(instep);
  return g;
}
function placeLimb(mesh, a, b) {
  tA.subVectors(b, a);
  const len = Math.max(0.001, tA.length());
  mesh.position.copy(a);
  mesh.scale.set(1, len, 1);
  mesh.quaternion.setFromUnitVectors(UP, tA.multiplyScalar(1 / len));
}
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
function angDiff(a, b) { let d = b - a; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; }

export class Rikishi {
  constructor({ world, scene, shikona, side, mawashiColor, skinColor, material }) {
    this.shikona = shikona;
    this.side = side; // -1 = 東(左), +1 = 西(右)
    this.world = world;
    this.mass = 165;
    const body = new CANNON.Body({
      mass: this.mass, fixedRotation: true, material,
      collisionFilterGroup: G_RIK, collisionFilterMask: G_RIK,
    });
    // 腹 / 胸 / 頭 (球) + 下半身 (箱)。原点 = 腹の中心 = 重心 (低い重心)
    this.spheres = [
      { r: 0.56, o: new CANNON.Vec3(0, 0, 0.05) },
      { r: 0.44, o: new CANNON.Vec3(0, 0.52, 0) },
      { r: 0.2, o: new CANNON.Vec3(0, 1.0, 0.06) },
    ];
    for (const s of this.spheres) body.addShape(new CANNON.Sphere(s.r), s.o);
    body.addShape(new CANNON.Box(new CANNON.Vec3(0.34, 0.26, 0.2)), new CANNON.Vec3(0, -0.6, 0));
    world.addBody(body);
    this.body = body;
    this.buildMesh(scene, mawashiColor, skinColor);
    this.reset(0, 0, 0);
  }

  buildMesh(scene, mawashiColor, skinColor) {
    const skin = makeSkinMat(skinColor);
    const mawashi = makeClothMat(mawashiColor);
    const hair = new THREE.MeshPhysicalMaterial({ color: 0x0c0a09, roughness: 0.32, metalness: 0.02, sheen: 0.2, sheenColor: 0x222222 });
    this.skinMat = skin; this.baseSkin = new THREE.Color(skinColor); this.redSkin = new THREE.Color(0xe0806a);
    const g = new THREE.Group();
    const add = (geo, mat, x, y, z, sx = 1, sy = 1, sz = 1) => {
      const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.scale.set(sx, sy, sz);
      m.castShadow = true; m.receiveShadow = true; g.add(m); return m;
    };
    add(torsoGeometry(), skin, 0, 0, 0);
    add(new THREE.SphereGeometry(0.2, 16, 12), skin, -0.16, 0.54, 0.32, 1.05, 0.72, 0.62);
    add(new THREE.SphereGeometry(0.2, 16, 12), skin, 0.16, 0.54, 0.32, 1.05, 0.72, 0.62);
    add(new THREE.SphereGeometry(0.24, 16, 12), skin, -0.4, 0.7, 0.02, 1.05, 0.95, 1.05);
    add(new THREE.SphereGeometry(0.24, 16, 12), skin, 0.4, 0.7, 0.02, 1.05, 0.95, 1.05);
    add(new THREE.CylinderGeometry(0.15, 0.19, 0.2, 16), skin, 0, 0.9, 0.04);
    // 頭
    const head = add(new THREE.SphereGeometry(0.195, 28, 22), skin, 0, 1.08, 0.07, 0.96, 1.08, 1.02);
    add(new THREE.SphereGeometry(0.14, 16, 12), skin, 0, 0.98, 0.08, 1.15, 0.7, 1.05); // 顎
    add(new THREE.SphereGeometry(0.04, 8, 6), skin, -0.175, 1.08, 0.04, 0.7, 1.1, 0.85); // 耳
    add(new THREE.SphereGeometry(0.04, 8, 6), skin, 0.175, 1.08, 0.04, 0.7, 1.1, 0.85);
    const brow = new THREE.MeshStandardMaterial({ color: 0x2a1c16, roughness: 0.7 });
    add(new THREE.BoxGeometry(0.07, 0.015, 0.02), brow, -0.065, 1.13, 0.23).rotation.z = 0.12;
    add(new THREE.BoxGeometry(0.07, 0.015, 0.02), brow, 0.065, 1.13, 0.23).rotation.z = -0.12;
    const eyeW = new THREE.MeshStandardMaterial({ color: 0xf4f0e8, roughness: 0.35 });
    const iris = new THREE.MeshStandardMaterial({ color: 0x3a2418, roughness: 0.25 });
    const pup = new THREE.MeshStandardMaterial({ color: 0x0a0806, roughness: 0.2 });
    add(new THREE.SphereGeometry(0.028, 10, 8), eyeW, -0.062, 1.085, 0.235, 1, 0.85, 0.7);
    add(new THREE.SphereGeometry(0.028, 10, 8), eyeW, 0.062, 1.085, 0.235, 1, 0.85, 0.7);
    add(new THREE.SphereGeometry(0.016, 8, 6), iris, -0.062, 1.085, 0.252);
    add(new THREE.SphereGeometry(0.016, 8, 6), iris, 0.062, 1.085, 0.252);
    add(new THREE.SphereGeometry(0.008, 6, 5), pup, -0.062, 1.085, 0.262);
    add(new THREE.SphereGeometry(0.008, 6, 5), pup, 0.062, 1.085, 0.262);
    add(new THREE.SphereGeometry(0.032, 8, 6), skin, 0, 1.05, 0.25, 0.7, 0.7, 1.15); // 鼻
    add(new THREE.SphereGeometry(0.018, 6, 5), new THREE.MeshStandardMaterial({ color: 0xb07070, roughness: 0.5 }), 0, 1.015, 0.248, 1.5, 0.45, 0.7); // 口
    // 丁髭
    const hige = new THREE.MeshStandardMaterial({ color: 0x1a1410, roughness: 0.7 });
    add(new THREE.SphereGeometry(0.03, 8, 6), hige, -0.028, 1.028, 0.246, 1.35, 0.35, 0.7);
    add(new THREE.SphereGeometry(0.03, 8, 6), hige, 0.028, 1.028, 0.246, 1.35, 0.35, 0.7);
    add(new THREE.SphereGeometry(0.02, 6, 5), hige, 0, 0.995, 0.22, 0.9, 0.4, 0.7);
    // 大銀杏
    add(new THREE.SphereGeometry(0.2, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.55), hair, 0, 1.1, 0.05, 1.05, 0.95, 1.08).rotation.x = -0.55;
    add(new THREE.SphereGeometry(0.09, 14, 10), hair, 0, 1.26, -0.01, 1.05, 0.7, 1.0);
    const icho = add(new THREE.SphereGeometry(0.13, 16, 12), hair, 0, 1.32, -0.04, 1.25, 0.38, 0.9);
    icho.rotation.x = 0.35;
    add(new THREE.SphereGeometry(0.04, 10, 8), hair, 0, 1.24, 0.09, 1.15, 0.65, 0.9);
    // まわし（帯＋前袋＋後ろの結び＋さがり）
    const belt = add(new THREE.TorusGeometry(0.56, 0.13, 14, 36, Math.PI * 1.85), mawashi, 0, -0.26, 0.06);
    belt.rotation.x = Math.PI / 2; belt.rotation.z = 0.08;
    add(new THREE.CylinderGeometry(0.58, 0.6, 0.26, 28), mawashi, 0, -0.28, 0.05);
    const flap = add(new THREE.BoxGeometry(0.32, 0.46, 0.08), mawashi, 0, -0.52, 0.58);
    flap.geometry.translate(0, -0.05, 0);
    add(new THREE.SphereGeometry(0.12, 10, 8), mawashi, 0, -0.16, -0.56, 1.1, 0.85, 0.9);
    add(new THREE.BoxGeometry(0.1, 0.22, 0.12), mawashi, -0.08, -0.22, -0.52).rotation.z = 0.5;
    add(new THREE.BoxGeometry(0.1, 0.22, 0.12), mawashi, 0.08, -0.22, -0.52).rotation.z = -0.5;
    add(new THREE.BoxGeometry(0.1, 0.5, 0.07), mawashi, 0, -0.52, -0.5);
    const sagari = new THREE.MeshPhysicalMaterial({ color: mawashiColor, roughness: 0.7, sheen: 0.15 });
    for (let i = 0; i < 13; i++) {
      const x = -0.3 + i * 0.05;
      add(new THREE.CylinderGeometry(0.01, 0.008, 0.46, 6), sagari, x, -0.58, 0.64);
    }
    this.headMesh = head;
    this.limbs = {
      thighL: limbMesh(skin, 0.16, 0.26, 0.04), thighR: limbMesh(skin, 0.16, 0.26, 0.04),
      shinL: limbMesh(skin, 0.1, 0.155, 0.025), shinR: limbMesh(skin, 0.1, 0.155, 0.025),
      uarmL: limbMesh(skin, 0.1, 0.15, 0.02), uarmR: limbMesh(skin, 0.1, 0.15, 0.02),
      farmL: limbMesh(skin, 0.075, 0.1, 0.01), farmR: limbMesh(skin, 0.075, 0.1, 0.01),
    };
    for (const k in this.limbs) g.add(this.limbs[k]);
    this.kneeL = add(new THREE.SphereGeometry(0.155, 14, 12), skin, 0, 0, 0);
    this.kneeR = add(new THREE.SphereGeometry(0.155, 14, 12), skin, 0, 0, 0);
    this.hipCapL = add(new THREE.SphereGeometry(0.14, 12, 10), skin, -0.22, -0.5, 0.02);
    this.hipCapR = add(new THREE.SphereGeometry(0.14, 12, 10), skin, 0.22, -0.5, 0.02);
    this.footL = makeFoot(skin); this.footR = makeFoot(skin);
    this.footR.scale.x = -1;
    g.add(this.footL, this.footR);
    this.handL = makeHand(skin); this.handR = makeHand(skin);
    this.handR.scale.x = -1;
    g.add(this.handL, this.handR);
    this.elbowL = add(new THREE.SphereGeometry(0.1, 12, 10), skin, 0, 0, 0);
    this.elbowR = add(new THREE.SphereGeometry(0.1, 12, 10), skin, 0, 0, 0);
    this.group = g;
    scene.add(g);
    this.handPos = [new THREE.Vector3(-0.55, 0, 0.3), new THREE.Vector3(0.55, 0, 0.3)];
    this.footLocal = [new THREE.Vector3(-0.35, -1, 0), new THREE.Vector3(0.35, -1, 0)];
  }

  reset(x, z, yaw) {
    const b = this.body;
    this.removeGrip();
    b.type = CANNON.Body.DYNAMIC;
    b.fixedRotation = true;
    b.updateMassProperties();
    b.position.set(x, TOP + H_CROUCH, z);
    b.velocity.setZero(); b.angularVelocity.setZero(); b.force.setZero(); b.torque.setZero();
    b.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), yaw);
    b.collisionFilterMask = G_RIK;
    b.linearDamping = 0.01; b.angularDamping = 0.2;
    this.yaw = yaw;
    this.h = H_CROUCH;
    this.crouch = true;
    this.state = 'stand';
    this.balance = 100; this.stamina = 100;
    this.ctrl = { x: 0, z: 0, low: false, drive: false };
    this.cool = { tsuppari: 0, grip: 0, throw: 0, A: 0, S: 0, D: 0 };
    this.thrust = 0; this.thrustHand = 0;
    this.gripTarget = null; this.gripConstraint = null;
    this.hands = { L: 'none', R: 'none' };
    this.reaching = 0; this.reachHand = 'R';
    this.prefInside = Math.random() < 0.5 ? 'R' : 'L';
    this.tel = null; this.yoriWindow = 0; this.maki = 0;
    this.initiative = 0; this.tachiai = null; this.settledYotsu = false; this.winWaza = null;
    this.ottsukeT = 0; this.inashiT = 0; this._gripImprove = 0;
    this.lastHit = null;
    this.contactAge = 99; this.lostContact = 99;
    this.overcommit = 0; this.underPressure = false;
    this.fallTime = 0; this.fallDir = new THREE.Vector3();
    this.touched = false;
    this.edgeMsgCool = 0; this.drive = 0; this.surge = 1; this.hitFlash = 0; this._impact = 0; this.visualLean = 0; this._driveHeld = false; this.surgeSeed = Math.random() * 6.28; this.surgePhase = Math.random() * 6.28;
    this.lastPos = new THREE.Vector3(x, 0, z);
    const fw = this.fwd();
    const right = new THREE.Vector3(fw.z, 0, -fw.x);
    this.feet = [-1, 1].map(s => ({
      pos: new THREE.Vector3(x + right.x * s * 0.42 - fw.x * 0.05, 0, z + right.z * s * 0.42 - fw.z * 0.05),
      stepping: false, t: 0, from: new THREE.Vector3(), to: new THREE.Vector3(), lift: 0,
    }));
  }

  fwd() { return new THREE.Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw)); }
  pos() { return new THREE.Vector3(this.body.position.x, 0, this.body.position.z); }
  snapFeet() {
    const fw = this.fwd();
    const right = new THREE.Vector3(fw.z, 0, -fw.x);
    const p = this.pos();
    const w = this.crouch || this.ctrl.low ? 0.5 : 0.42;
    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? -1 : 1;
      this.feet[i].pos.copy(p).addScaledVector(right, s * w).addScaledVector(fw, -0.05);
      this.feet[i].stepping = false; this.feet[i].lift = 0;
    }
  }
  vel() { return new THREE.Vector3(this.body.velocity.x, 0, this.body.velocity.z); }

  // ---------- 技 ----------
  hit(type, by, extra = {}) {
    const now = performance.now() / 1000;
    const prev = this.lastHit;
    const decisive = ['throw', 'hataki', 'hiki', 'gake', 'tsuri', 'utchari', 'tsukiotoshi'];
    if (prev && now - prev.t < 1.8 && decisive.includes(prev.type) && ['push', 'yori', 'tsuppari'].includes(type))
      return;
    this.lastHit = { type, by, t: now, ...extra };
    this.hitFlash = 0.3;
    if (by && by !== this) this._impact = 0.22;
  }

  tsuppari(opp, game) {
    if (this.state !== 'stand' || this.crouch || this.cool.tsuppari > 0 || this.stamina < 4) return;
    this.cool.tsuppari = 0.42;
    this.thrust = 1; this.thrustHand ^= 1;
    this.stamina -= 5;
    if (this.gripTarget) this.removeGrip();
    const to = opp.pos().sub(this.pos()); const d = to.length(); to.normalize();
    if (d < 1.75 && opp.state === 'stand') {
      const facing = this.fwd().dot(to);
      if (facing < 0.3) return;
      const resist = (opp.ctrl.low ? 0.6 : 1) * (opp.gripTarget ? 0.75 : 1);
      const power = (0.85 + 0.35 * this.stamina / 100) * resist;
      opp.body.velocity.x += to.x * 1.25 * power;
      opp.body.velocity.z += to.z * 1.25 * power;
      opp.balance -= 11 * resist * (1.2 - opp.stamina / 250);
      opp.stamina -= 2;
      opp.hit('tsuppari', this);
      game.impact?.(0.2); game.pop?.('突っ張り');
      this.body.velocity.x -= to.x * 0.25; this.body.velocity.z -= to.z * 0.25;
      if (opp.gripTarget === this && Math.random() < 0.3) { opp.removeGrip(); game.event('まわしを切った！'); }
      game.sfx('slap');
    }
  }

  grip(opp, game) {
    if (this.state !== 'stand' || this.crouch || this.cool.grip > 0) return;
    this.cool.grip = 0.5;
    if (this.gripTarget) { this.removeGrip(); game.event(`${this.shikona} まわしを離した`); return; }
    const d = opp.pos().distanceTo(this.pos());
    if (d > 1.35 || opp.state !== 'stand') return;
    let chance = 0.72 - (opp.thrust > 0.3 ? 0.3 : 0) + (opp.gripTarget ? 0.15 : 0);
    if (Math.random() < chance) {
      this.gripTarget = opp;
      this.gripConstraint = new CANNON.DistanceConstraint(this.body, opp.body, Math.min(d, 1.12), 2600);
      this.world.addConstraint(this.gripConstraint);
      this.stamina -= 3;
      game.event(opp.gripTarget === this ? 'がっぷり四つ！' : `${this.shikona} まわしを取った！`);
      game.pop?.(opp.gripTarget === this ? 'がっぷり四つ' : '組んだ');
      game.sfx('grip'); game.impact?.(0.08);
    } else {
      game.event(`${this.shikona} 差し手を阻まれた`);
    }
  }

  // L: 組んでいれば投げ、組んでいなければ はたき
  waza(opp, game) {
    if (this.state !== 'stand' || this.crouch || this.cool.throw > 0 || this.stamina < 8) return;
    this.cool.throw = 1.1;
    const to = opp.pos().sub(this.pos()); const d = to.length(); to.normalize();
    const side = new THREE.Vector3(to.z, 0, -to.x).multiplyScalar(Math.random() < 0.5 ? 1 : -1);
    if (this.gripTarget === opp && opp.state === 'stand') {
      this.stamina -= 14;
      const shitate = this.h < opp.h - 0.05;
      const name = shitate ? '下手投げ' : '上手投げ';
      let chance = 0.18 + (1 - opp.balance / 100) * 0.75 + (this.stamina - opp.stamina) / 300 - (opp.ctrl.low ? 0.12 : 0);
      if (opp.gripTarget === this) chance -= 0.08;
      this.thrust = 1;
      if (Math.random() < clamp(chance, 0.05, 0.92)) {
        opp.hit('throw', this, { name });
        opp.body.velocity.x += side.x * 1.5 + to.x * 0.2; opp.body.velocity.z += side.z * 1.5 + to.z * 0.2;
        opp.balance = -1;
        opp.fallDir.copy(side).addScaledVector(to, 0.3).normalize();
        game.event(`${name}！`);
        game.pop?.(name); game.sfx('throw'); game.impact?.(0.35);
      } else {
        opp.body.velocity.x += side.x * 0.8; opp.body.velocity.z += side.z * 0.8;
        opp.balance -= 10;
        // こらえられただけでは自分は倒れない（スタミナは既に消費）
        game.event(`${this.shikona} 投げをこらえられた`);
      }
    } else if (opp.state === 'stand') {
      // はたき込み: 後ろに引きながら叩く
      this.removeGrip();
      this.stamina -= 8;
      this.thrust = 1;
      this.body.velocity.x += -to.x * 1.3 + side.x * 1.4;
      this.body.velocity.z += -to.z * 1.3 + side.z * 1.4;
      const oppDrive = opp.ctrl.x * -to.x + opp.ctrl.z * -to.z; // 相手が自分に向かって押しているか
      const oppSpeed = opp.vel().dot(to.clone().negate());
      if (d < 1.7 && (oppDrive > 0.4 || oppSpeed > 0.8)) {
        const dmg = (35 + oppSpeed * 18) * (opp.ctrl.low ? 0.55 : 1);
        opp.balance -= dmg;
        opp.body.velocity.x += -to.x * 1.2; opp.body.velocity.z += -to.z * 1.2;
        opp.hit('hataki', this);
        opp.overcommit = 1;
        opp.fallDir.copy(to).negate();
        game.event('はたいた！');
        game.pop?.('はたき込み'); game.sfx('slap'); game.impact?.(0.28);
      } else {
        game.event(`${this.shikona} 引いてしまった`);
      }
    }
  }

  removeGrip() {
    if (this.gripConstraint) { this.world.removeConstraint(this.gripConstraint); }
    this.gripConstraint = null; this.gripTarget = null;
  }
  clearCombat() {
    this.removeGrip();
    clearHands(this);
    this.tel = null; this.reaching = 0; this.yoriWindow = 0; this.maki = 0;
  }

  // ---------- 物理ステップ ----------
  step(dt, opp, game) {
    for (const k in this.cool) this.cool[k] = Math.max(0, this.cool[k] - dt);
    this.thrust = Math.max(0, this.thrust - dt * 3.2);
    if (this.state === 'stand') this.stepStanding(dt, opp, game);
    else this.stepFallen(dt, game);
  }

  stepStanding(dt, opp, game) {
    const b = this.body;
    this.surgePhase += dt * (0.9 + 0.5 * Math.sin(this.surgeSeed));
    this.surge = this.ai ? 0.9 + 0.18 * Math.sin(this.surgePhase * 2.1) + 0.08 * Math.sin(this.surgePhase * 5.3 + this.surgeSeed) : 1;
    const c = this.ctrl;
    const low = c.low && !this.crouch;
    // 腰の高さ
    const targetH = this.crouch ? H_CROUCH : (low ? H_LOW : H_STAND);
    this.h += (targetH - this.h) * Math.min(1, dt * 7);
    b.position.y = TOP + this.h;
    b.velocity.y = 0;
    // 相手の方を向く (旋回速度に限界あり)
    const to = opp.pos().sub(this.pos());
    const dist = to.length();
    to.normalize();
    const want = Math.atan2(to.x, to.z);
    const dy = angDiff(this.yaw, want);
    this.yaw += clamp(dy, -4.2 * dt, 4.2 * dt);
    b.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), this.yaw);
    const fw = this.fwd();

    const v = this.vel();
    const speed = v.length();
    const inp = new THREE.Vector3(c.x, 0, c.z);
    const il = inp.length(); if (il > 1) inp.multiplyScalar(1 / il);
    const contact = dist < 1.3 && opp.state === 'stand';
    if (contact) { this.contactAge += dt; this.lostContact = 0; } else { if (this.contactAge > 0.15) this.lostContact = 0; this.contactAge = 0; this.lostContact += dt; }

    // 土俵際 (足が俵にかかっている)
    let edge = false;
    for (const f of this.feet) if (f.pos.length() > RING_R - 0.2) edge = true;

    tickCombat(dt, this, opp, game);
    const gp = gripPower(this, opp);
    const rng = rangeOf(this, opp);
    const press = finishPressure(game.phase === 'bout' ? game.t : 0);

    if (!this.crouch) {
      // 推進力
      const stam = 0.45 + 0.55 * clamp(this.stamina / 100, 0, 1);
      const bal = 0.55 + 0.45 * clamp(this.balance / 100, 0, 1);
      let P = 3300 * stam * bal * (low ? 0.88 : 1);
      const towardOpp = inp.dot(to);
      if (hasMawashi(this) && towardOpp > 0.3) P *= 1.28 * gp;      // 寄り
      if (contact && towardOpp > 0.3 && this.h < opp.h - 0.08) P *= 1.18;
      if (low && c.drive && rng === 'yotsu') P *= 1.12; // がぶり寄り
      P *= this.surge * press;
      b.force.x += inp.x * P; b.force.z += inp.z * P;
      this.drive = Math.max(0, towardOpp) * P;
      // Space: 突き押しでは「押し」、四つでは「寄り」
      if (c.drive) {
        let dp = 2600 * stam * bal * (rng === 'yotsu' ? gp : (low ? 1.22 : 1));
        if ((opp.drive || 0) < 350) dp *= 1.28; // 相手が踏み込んでいないと持っていきやすい
        dp *= press;
        b.force.x += to.x * dp; b.force.z += to.z * dp;
        this.drive += dp;
        this.stamina -= 18 * dt;
        this.visualLean += ((rng === 'yotsu' ? 0.2 : 0.16) - this.visualLean) * Math.min(1, dt * 8);
        if (contact && towardOpp > 0.15) {
          const typ = hasMawashi(this) ? 'yori' : 'push';
          if (!opp.lastHit || performance.now() / 1000 - opp.lastHit.t > 0.45)
            opp.hit(typ, this, { name: typ === 'yori' ? (low ? 'がぶり寄り' : '寄り') : '押し' });
          // 長く続いたら、勝っている側が相手を俵へ運ぶ（膠着防止）
          if (game.t > 6 && this.drive > (opp.drive || 0) + 200) {
            const out = opp.pos();
            const orl = Math.hypot(out.x, out.z);
            if (orl > 0.15) {
              const k = 900 * press;
              b.force.x += out.x / orl * k;
              b.force.z += out.z / orl * k;
            }
          }
        }
      } else this.visualLean += (0 - this.visualLean) * Math.min(1, dt * 6);
      // 地面の摩擦 (踏ん張り)
      let mu = 0.75 * (low ? 1.4 : 1) * (edge ? 1.45 : 1);
      const receding = -v.dot(fw);
      if (contact && receding > 0.4 && (opp.drive || 0) > (this.drive || 0) + 400) mu *= 0.72;
      const fricMax = mu * this.mass * GRAV;
      if (speed > 1e-4) {
        const cosv = il < 0.1 ? -1 : inp.dot(v) / (speed * Math.max(il, 1e-3));
        const k = il < 0.1 ? 1.0 : (cosv < -0.3 ? 0.5 : 0.1); // 踏ん張り / 押し返し / 前進（加速を機敏に）
        const fm = Math.min(fricMax * k, this.mass * speed / dt);
        b.force.x -= v.x / speed * fm; b.force.z -= v.z / speed * fm;
      }
      // スタミナ
      this.stamina += (il > 0.1 ? -3.2 * il : 9) * dt;
      if (this.gripTarget) this.stamina -= 0.8 * dt;
      if (low) this.stamina -= 0.5 * dt;
      this.stamina = clamp(this.stamina, 0, 100);

      // バランス: 一人で走・旋回・停止・低い構え・空振りの寄りでは絶対に減らない。
      // 削られるのは、相手の持続的な圧力・技が決まったとき・土俵際で押し込まれたときだけ。
      const back = -v.dot(fw);
      let loss = 0;
      this.underPressure = false;
      if (contact && opp.state === 'stand') {
        const resist = low ? 0.32 : 1;
        if (back > 0.35) {
          loss += back * 9 * resist;
          this.underPressure = true;
          if (!this.lastHit || performance.now() / 1000 - this.lastHit.t > 0.6 || this.lastHit.type === 'push' || this.lastHit.type === 'yori')
            this.hit(opp.gripTarget === this ? 'yori' : 'push', opp);
        }
        const diff = (opp.drive || 0) - (this.drive || 0) * 0.9;
        if (diff > 500) {
          loss += (diff / 3300) * 14 * resist * (this.h > opp.h + 0.1 ? 1.2 : 1);
          this.underPressure = true;
          if (edge && back > 0.15) loss *= 1.55;
        }
      }
      this.overcommit = Math.max(0, this.overcommit - dt);
      if (loss > 0) this.balance -= loss * dt;
      else this.balance += (low ? 52 : 40) * dt;
      this.balance = Math.min(100, this.balance);

      if (edge && contact && back > 0.2) {
        this.edgeMsgCool -= dt;
        if (this.edgeMsgCool <= 0) { game.event('土俵際！'); this.edgeMsgCool = 3; }
      }
    } else {
      // 仕切り中はその場に留める
      b.velocity.x *= 0.8; b.velocity.z *= 0.8;
    }
    // 速度上限
    const vmax = c.drive ? 4.3 : 4.0;
    if (speed > vmax) { b.velocity.x *= vmax / speed; b.velocity.z *= vmax / speed; }

    this.updateFeet(dt);

    // 立ち中は剛体を直立に固定。倒れるのは相手にバランスを切られたときだけ。
    b.fixedRotation = true;
    b.angularVelocity.setZero();
    b.velocity.y = 0;
    b.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), this.yaw);

    if (this.balance <= 0) {
      const recent = this.lastHit && this.lastHit.by && this.lastHit.by !== this && (performance.now() / 1000 - this.lastHit.t < 2.2);
      if (recent || this.underPressure) this.fall(game, opp);
      else this.balance = 8; // 自分の動きだけでは倒さない
    }
  }

  updateFeet(dt) {
    const fw = this.fwd();
    const right = new THREE.Vector3(fw.z, 0, -fw.x); // ローカル+X方向
    const p = this.pos();
    const v = this.vel();
    const w = this.crouch ? 0.5 : (this.ctrl.low ? 0.5 : 0.42);
    const stride = this.crouch ? 0 : -0.05;
    for (let i = 0; i < 2; i++) {
      const f = this.feet[i];
      const s = i === 0 ? -1 : 1;
      const desired = p.clone().addScaledVector(right, s * w).addScaledVector(fw, stride + (i === 0 ? 0.08 : -0.08));
      const other = this.feet[1 - i];
      if (f.stepping) {
        f.t += dt / 0.17;
        const k = Math.min(1, f.t);
        f.pos.lerpVectors(f.from, f.to, k);
        f.lift = Math.sin(k * Math.PI) * ((this.ctrl.low || this.crouch) ? 0.035 : 0.08);
        if (k >= 1) { f.stepping = false; f.lift = 0; }
        continue;
      }
      const off = f.pos.distanceTo(desired);
      if (off > 0.26 && !other.stepping && !this.crouch) {
        f.stepping = true; f.t = 0; f.from.copy(f.pos);
        f.to.copy(desired).addScaledVector(v, 0.1);
      } else if (off > 0.5) {
        // 押されて足が滑る (すり足のまま後退)
        const d = desired.clone().sub(f.pos).normalize();
        f.pos.addScaledVector(d, off - 0.5);
      }
    }
  }

  // 足が土俵の外に出たか (俵の外側の砂に着地)
  outOfRing() {
    if (this.state !== 'stand') return false;
    return this.feet.some(f => !f.stepping && f.pos.length() > RING_R + 0.1);
  }

  fall(game, opp) {
    if (this.state !== 'stand') return;
    const b = this.body;
    this.state = 'fall';
    this.fallTime = 0;
    // 倒れる方向
    if (this.fallDir.lengthSq() < 0.01) {
      const v = this.vel();
      if (v.length() > 0.4) this.fallDir.copy(v).normalize();
      else this.fallDir.copy(this.fwd());
    }
    this.clearCombat();
    if (opp.gripTarget === this || hasMawashi(opp)) {
      // 投げられた側が落ちると相手の組みもほどける
      opp.removeGrip();
    }
    b.fixedRotation = false;
    b.updateMassProperties();
    b.collisionFilterMask = G_GROUND | G_RIK;
    b.linearDamping = 0.05;
    const d = this.fallDir;
    // 足元を支点に倒れる: 上 × 方向 の回転
    b.angularVelocity.set(d.z * 2.4, 0, -d.x * 2.4);
    b.velocity.x += d.x * 1.2; b.velocity.z += d.z * 1.2;
    // 倒れる時、脚の見た目を固定
    game.sfx('fall');
  }

  stepFallen(dt, game) {
    const b = this.body;
    this.fallTime += dt;
    b.force.y -= this.mass * GRAV;
    if (!this.touched) {
      for (const s of this.spheres) {
        const wp = b.pointToWorldFrame(s.o);
        if (wp.y - s.r <= groundHeightAt(wp.x, wp.z) + 0.05) { this.touched = true; b.linearDamping = 0.5; b.angularDamping = 0.6; this.touchPoint = new THREE.Vector3(wp.x, wp.y, wp.z); break; }
      }
      if (this.fallTime > 1.6) this.touched = true;
    }
  }

  // ---------- 見た目の更新 ----------
  syncVisual(dt, opp) {
    const b = this.body, g = this.group;
    g.position.set(b.position.x, b.position.y, b.position.z);
    g.quaternion.set(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w);
    const lean = (this.visualLean || 0) + this.thrust * 0.1;
    if (lean) g.rotateX(lean);
    g.updateMatrixWorld(true);
    const L = this.limbs;
    const h = this.h;
    if (this.state === 'stand') {
      for (let i = 0; i < 2; i++) {
        const f = this.feet[i];
        tB.set(f.pos.x, TOP + f.lift + 0.035, f.pos.z);
        this.footLocal[i].copy(g.worldToLocal(tB.clone()));
      }
    }
    const hipL = new THREE.Vector3(-0.27, -0.42, 0), hipR = new THREE.Vector3(0.27, -0.42, 0);
    const fl = this.footLocal[0], fr = this.footLocal[1];
    const bend = clamp((H_STAND + 0.05 - h) * 1.6, 0.05, 1);
    const kneeL = hipL.clone().lerp(fl, 0.5).add(new THREE.Vector3(-0.12 - bend * 0.22, 0.02, 0.1 + bend * 0.15));
    const kneeR = hipR.clone().lerp(fr, 0.5).add(new THREE.Vector3(0.12 + bend * 0.22, 0.02, 0.1 + bend * 0.15));
    placeLimb(L.thighL, hipL, kneeL); placeLimb(L.thighR, hipR, kneeR);
    placeLimb(L.shinL, kneeL, fl); placeLimb(L.shinR, kneeR, fr);
    this.kneeL.position.copy(kneeL); this.kneeR.position.copy(kneeR);
    this.hipCapL.position.copy(hipL); this.hipCapR.position.copy(hipR);
    this.footL.position.copy(fl); this.footR.position.copy(fr);
    this.footL.position.z += 0.05; this.footR.position.z += 0.05;
    this.footL.rotation.set(0, 0.15, 0); this.footR.rotation.set(0, -0.15, 0);

    const targets = [new THREE.Vector3(), new THREE.Vector3()];
    for (let i = 0; i < 2; i++) {
      const si = i === 0 ? -1 : 1;
      const hk = i === 0 ? 'L' : 'R';
      const kind = this.hands[hk];
      const ext = Math.min(1.05, opp.pos().distanceTo(this.pos()) - 0.18);
      if (this.state !== 'stand') targets[i].set(si * 0.75, 0.3, 0.45);
      else if (this.crouch) targets[i].set(si * 0.22, -h + 0.02, 0.62);
      else if (kind === 'sashi') targets[i].set(-si * 0.12, 0.1, ext * 0.9); // 差し: 相手の脇の下へ横断
      else if (kind === 'uwate') targets[i].set(si * 0.58, -0.44, ext * 0.5); // 上手: 外側からまわし
      else if (kind === 'ottsuke') targets[i].set(si * 0.58, 0.18, 0.42); // おっつけ
      else if (this.reaching > 0 && this.reachHand === hk) targets[i].set(si * 0.12, -0.22, 0.9);
      else if (this.tel?.move === 'sashi' && (this.reachHand || this.prefInside) === hk) targets[i].set(si * 0.1, -0.2, 0.88);
      else if (this.tel?.move === 'hataki') targets[i].set(si * 0.35, 0.35, 0.35 + (i === this.thrustHand ? 0.4 : 0));
      else if (this.thrust > 0 && i === this.thrustHand) {
        const k = Math.sin(this.thrust * Math.PI);
        targets[i].set(si * 0.18, 0.5, 0.4 + 0.85 * k);
      } else if (this.ctrl.drive) targets[i].set(si * 0.28, 0.05, 0.7);
      else if (this.ctrl.low) targets[i].set(si * 0.42, 0.02, 0.62);
      else targets[i].set(si * 0.48, 0.12, 0.55);
      this.handPos[i].lerp(targets[i], Math.min(1, dt * 16));
      const sh = new THREE.Vector3(si * 0.44, 0.68, 0.04);
      const hand = this.handPos[i];
      const flare = kind === 'ottsuke' ? 0.32 : kind === 'sashi' ? 0.06 : 0.16;
      const el = sh.clone().lerp(hand, 0.5).add(new THREE.Vector3(si * flare, kind === 'sashi' ? -0.08 : -0.16, kind === 'uwate' ? 0.04 : -0.04));
      placeLimb(i === 0 ? L.uarmL : L.uarmR, sh, el);
      placeLimb(i === 0 ? L.farmL : L.farmR, el, hand);
      (i === 0 ? this.elbowL : this.elbowR).position.copy(el);
      const hg = i === 0 ? this.handL : this.handR;
      hg.position.copy(hand);
      const dir = hand.clone().sub(el); if (dir.lengthSq() < 1e-6) dir.set(0, 0, 1);
      hg.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir.normalize());
    }
    const flush = 1 - this.stamina / 100;
    this.skinMat.color.copy(this.baseSkin).lerp(this.redSkin, flush * 0.7);
    this.skinMat.clearcoat = 0.1 + flush * 0.35;
    this.skinMat.roughness = 0.46 - flush * 0.14;
    if (this.hitFlash > 0) {
      this.hitFlash = Math.max(0, this.hitFlash - dt);
      const f = this.hitFlash / 0.3;
      this.skinMat.emissive.setRGB(0.55 * f, 0.12 * f, 0.04 * f);
    } else this.skinMat.emissive.setRGB(0, 0, 0);
  }
}
