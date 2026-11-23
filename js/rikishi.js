// 力士: 物理ボディ (複合剛体) + 手続き的な脚・腕のアニメーション
import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { RING_R, TOP, G_GROUND, G_RIK, groundHeightAt } from './dohyo.js';

export const H_STAND = 1.0, H_LOW = 0.8, H_CROUCH = 0.58;
const GRAV = 9.82;
const UP = new THREE.Vector3(0, 1, 0);
const tA = new THREE.Vector3(), tB = new THREE.Vector3();

function limbMesh(mat, rBottom, rTop) {
  const g = new THREE.CylinderGeometry(rTop, rBottom, 1, 14, 1);
  g.translate(0, 0.5, 0);
  const m = new THREE.Mesh(g, mat);
  m.castShadow = true;
  return m;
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
    const skin = new THREE.MeshStandardMaterial({ color: skinColor, roughness: 0.55, metalness: 0.0 });
    const mawashi = new THREE.MeshStandardMaterial({ color: mawashiColor, roughness: 0.6, metalness: 0.15 });
    const hair = new THREE.MeshStandardMaterial({ color: 0x0d0b0a, roughness: 0.35 });
    this.skinMat = skin; this.baseSkin = new THREE.Color(skinColor); this.redSkin = new THREE.Color(0xe0806a);
    const g = new THREE.Group();
    const add = (geo, mat, x, y, z, sx = 1, sy = 1, sz = 1) => {
      const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.scale.set(sx, sy, sz);
      m.castShadow = true; m.receiveShadow = true; g.add(m); return m;
    };
    add(new THREE.SphereGeometry(0.58, 32, 24), skin, 0, -0.02, 0.08, 1.0, 0.95, 0.95); // 腹
    add(new THREE.SphereGeometry(0.46, 28, 20), skin, 0, 0.5, 0.0, 1.12, 0.9, 0.85);   // 胸
    add(new THREE.SphereGeometry(0.2, 16, 12), skin, -0.17, 0.55, 0.3, 1, 0.75, 0.6);   // 胸筋
    add(new THREE.SphereGeometry(0.2, 16, 12), skin, 0.17, 0.55, 0.3, 1, 0.75, 0.6);
    add(new THREE.SphereGeometry(0.24, 16, 12), skin, -0.42, 0.68, 0, 1, 0.9, 1);      // 肩
    add(new THREE.SphereGeometry(0.24, 16, 12), skin, 0.42, 0.68, 0, 1, 0.9, 1);
    add(new THREE.CylinderGeometry(0.17, 0.2, 0.2, 14), skin, 0, 0.86, 0.03);          // 首
    const head = add(new THREE.SphereGeometry(0.2, 24, 18), skin, 0, 1.03, 0.07, 0.95, 1.05, 1);
    add(new THREE.SphereGeometry(0.205, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.5), hair, 0, 1.05, 0.05, 0.98, 1.0, 1.02).rotation.x = -0.35;
    add(new THREE.SphereGeometry(0.075, 12, 8), hair, 0, 1.24, -0.02, 0.8, 0.5, 1.6); // 髷
    add(new THREE.SphereGeometry(0.03, 8, 6), new THREE.MeshStandardMaterial({ color: 0x111111 }), -0.07, 1.06, 0.25);
    add(new THREE.SphereGeometry(0.03, 8, 6), new THREE.MeshStandardMaterial({ color: 0x111111 }), 0.07, 1.06, 0.25);
    // まわし
    add(new THREE.CylinderGeometry(0.56, 0.6, 0.3, 32), mawashi, 0, -0.27, 0.05);
    add(new THREE.BoxGeometry(0.34, 0.42, 0.1), mawashi, 0, -0.5, 0.56);   // 前袋
    add(new THREE.BoxGeometry(0.22, 0.24, 0.16), mawashi, 0, -0.18, -0.55); // 後ろの結び目
    add(new THREE.BoxGeometry(0.12, 0.55, 0.08), mawashi, 0, -0.55, -0.48);
    const sagari = new THREE.MeshStandardMaterial({ color: mawashiColor, roughness: 0.7 });
    for (let i = 0; i < 9; i++) {
      const x = -0.28 + i * 0.07;
      add(new THREE.CylinderGeometry(0.012, 0.012, 0.42, 5), sagari, x, -0.55, 0.62);
    }
    this.headMesh = head;
    // 脚と腕 (毎フレーム配置)
    this.limbs = {
      thighL: limbMesh(skin, 0.2, 0.23), thighR: limbMesh(skin, 0.2, 0.23),
      shinL: limbMesh(skin, 0.12, 0.17), shinR: limbMesh(skin, 0.12, 0.17),
      uarmL: limbMesh(skin, 0.11, 0.14), uarmR: limbMesh(skin, 0.11, 0.14),
      farmL: limbMesh(skin, 0.08, 0.1), farmR: limbMesh(skin, 0.08, 0.1),
    };
    for (const k in this.limbs) g.add(this.limbs[k]);
    this.kneeL = add(new THREE.SphereGeometry(0.15, 12, 10), skin, 0, 0, 0);
    this.kneeR = add(new THREE.SphereGeometry(0.15, 12, 10), skin, 0, 0, 0);
    this.footL = add(new THREE.BoxGeometry(0.15, 0.08, 0.3), skin, 0, 0, 0);
    this.footR = add(new THREE.BoxGeometry(0.15, 0.08, 0.3), skin, 0, 0, 0);
    this.handL = add(new THREE.SphereGeometry(0.095, 12, 10), skin, 0, 0, 0, 1, 0.8, 1.2);
    this.handR = add(new THREE.SphereGeometry(0.095, 12, 10), skin, 0, 0, 0, 1, 0.8, 1.2);
    this.elbowL = add(new THREE.SphereGeometry(0.11, 10, 8), skin, 0, 0, 0);
    this.elbowR = add(new THREE.SphereGeometry(0.11, 10, 8), skin, 0, 0, 0);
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
    this.ctrl = { x: 0, z: 0, low: false };
    this.cool = { tsuppari: 0, grip: 0, throw: 0 };
    this.thrust = 0; this.thrustHand = 0;
    this.gripTarget = null; this.gripConstraint = null;
    this.lastHit = null;
    this.contactAge = 99; this.lostContact = 99;
    this.overcommit = 0;
    this.fallTime = 0; this.fallDir = new THREE.Vector3();
    this.touched = false;
    this.edgeMsgCool = 0; this.drive = 0; this.surge = 1; this.surgeSeed = Math.random() * 6.28; this.surgePhase = Math.random() * 6.28;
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
  vel() { return new THREE.Vector3(this.body.velocity.x, 0, this.body.velocity.z); }

  // ---------- 技 ----------
  hit(type, by, extra = {}) { this.lastHit = { type, by, t: performance.now() / 1000, ...extra }; }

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
      game.sfx('grip');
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
        game.sfx('throw');
      } else {
        opp.body.velocity.x += side.x * 0.8; opp.body.velocity.z += side.z * 0.8;
        opp.balance -= 14;
        this.balance -= 22;
        this.hit('selfthrow', opp);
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
        opp.fallDir.copy(to).negate();
        game.event('はたいた！');
        game.sfx('slap');
      } else {
        this.balance -= 12;
        game.event(`${this.shikona} 引いてしまった`);
      }
    }
  }

  removeGrip() {
    if (this.gripConstraint) { this.world.removeConstraint(this.gripConstraint); }
    this.gripConstraint = null; this.gripTarget = null;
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
    this.yaw += clamp(dy, -3.2 * dt, 3.2 * dt);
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

    if (!this.crouch) {
      // 推進力
      const stam = 0.45 + 0.55 * clamp(this.stamina / 100, 0, 1);
      const bal = 0.55 + 0.45 * clamp(this.balance / 100, 0, 1);
      let P = 2700 * stam * bal * (low ? 0.88 : 1);
      const towardOpp = inp.dot(to);
      if (this.gripTarget && towardOpp > 0.3) P *= 1.35;           // 寄り
      if (contact && towardOpp > 0.3 && this.h < opp.h - 0.08) P *= 1.18; // 低い方が有利
      P *= this.surge;
      b.force.x += inp.x * P; b.force.z += inp.z * P;
      this.drive = Math.max(0, towardOpp) * P;
      // 地面の摩擦 (踏ん張り)
      let mu = 0.75 * (low ? 1.4 : 1) * (edge ? 1.45 : 1);
      const fricMax = mu * this.mass * GRAV;
      if (speed > 1e-4) {
        const cosv = il < 0.1 ? -1 : inp.dot(v) / (speed * Math.max(il, 1e-3));
        const k = il < 0.1 ? 1.0 : (cosv < -0.3 ? 0.55 : 0.2); // 踏ん張り / 押し返し / 前進
        const fm = Math.min(fricMax * k, this.mass * speed / dt);
        b.force.x -= v.x / speed * fm; b.force.z -= v.z / speed * fm;
      }
      // スタミナ
      this.stamina += (il > 0.1 ? -3.2 * il : 9) * dt;
      if (this.gripTarget) this.stamina -= 0.8 * dt;
      if (low) this.stamina -= 0.5 * dt;
      this.stamina = clamp(this.stamina, 0, 100);

      // バランス
      const back = -v.dot(fw);
      const lat = Math.abs(v.dot(new THREE.Vector3(fw.z, 0, -fw.x)));
      let loss = 0;
      if (back > 0.25 && contact) {
        loss += back * 16 * (low ? 0.6 : 1);
        if (!this.lastHit || performance.now() / 1000 - this.lastHit.t > 0.6 || this.lastHit.type === 'push' || this.lastHit.type === 'yori')
          this.hit(opp.gripTarget === this ? 'yori' : 'push', opp);
      }
      if (lat > 0.9) loss += (lat - 0.9) * 10;
      // 圧力: 相手の押す力が自分より強いとバランスを削られる
      if (contact) {
        const diff = (opp.drive || 0) - (this.drive || 0) * 0.9;
        if (diff > 0) loss += diff / 2700 * 26 * (low ? 0.7 : 1) * (this.h > opp.h + 0.1 ? 1.4 : 1);
      }
      // 前のめり (相手がいなくなって空振り)
      if (inp.dot(fw) > 0.5 && !contact && this.lostContact < 0.6 && speed > 1.3 && v.dot(fw) > 0.9) {
        loss += 22 * speed * (low ? 0.6 : 1);
        this.overcommit = 1;
      } else this.overcommit = Math.max(0, this.overcommit - dt);
      if (loss > 0) this.balance -= loss * dt;
      else this.balance += (low ? 11 : 7) * dt * (0.35 + 0.65 * this.stamina / 100);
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
    if (speed > 3.6) { b.velocity.x *= 3.6 / speed; b.velocity.z *= 3.6 / speed; }

    this.updateFeet(dt);

    if (this.balance <= 0) this.fall(game, opp);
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
        f.lift = Math.sin(k * Math.PI) * 0.12;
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
    this.removeGrip();
    if (opp.gripTarget === this) { opp.removeGrip(); opp.balance -= 15; }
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
    g.updateMatrixWorld(true);
    const L = this.limbs;
    const h = this.h;
    // 足 (ローカル)
    if (this.state === 'stand') {
      for (let i = 0; i < 2; i++) {
        const f = this.feet[i];
        tB.set(f.pos.x, TOP + f.lift + 0.04, f.pos.z);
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
    this.footL.position.copy(fl).y -= 0.0; this.footR.position.copy(fr);
    this.footL.position.z += 0.06; this.footR.position.z += 0.06;
    this.footL.rotation.y = 0.35; this.footR.rotation.y = -0.35;

    // 腕
    const targets = [new THREE.Vector3(), new THREE.Vector3()];
    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? -1 : 1;
      if (this.state !== 'stand') targets[i].set(s * 0.75, 0.3, 0.45);
      else if (this.crouch) targets[i].set(s * 0.3, -h + 0.08, 0.55);
      else if (this.gripTarget) {
        const ext = Math.min(1.1, opp.pos().distanceTo(this.pos()) - 0.2);
        targets[i].set(s * 0.42, -0.2, ext);
      } else if (this.thrust > 0 && i === this.thrustHand) {
        const k = Math.sin(this.thrust * Math.PI);
        targets[i].set(s * 0.25, 0.55, 0.45 + 0.75 * k);
      } else if (this.ctrl.low) targets[i].set(s * 0.45, 0.05, 0.6);
      else targets[i].set(s * 0.5, 0.15, 0.55);
      this.handPos[i].lerp(targets[i], Math.min(1, dt * 14));
      const sh = new THREE.Vector3(s * 0.46, 0.66, 0.0);
      const hand = this.handPos[i];
      const el = sh.clone().lerp(hand, 0.5).add(new THREE.Vector3(s * 0.18, -0.18, -0.05));
      placeLimb(i === 0 ? L.uarmL : L.uarmR, sh, el);
      placeLimb(i === 0 ? L.farmL : L.farmR, el, hand);
      (i === 0 ? this.elbowL : this.elbowR).position.copy(el);
      (i === 0 ? this.handL : this.handR).position.copy(hand);
    }
    // 疲れると赤くなる
    const flush = 1 - this.stamina / 100;
    this.skinMat.color.copy(this.baseSkin).lerp(this.redSkin, flush * 0.7);
  }
}
