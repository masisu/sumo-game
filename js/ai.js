// CPU 力士の思考
import * as THREE from 'three';
import { RING_R } from './dohyo.js';

export class CpuAI {
  constructor(me, opp, level = 1) {
    this.me = me; this.opp = opp; this.level = level;
    this.newBout();
  }
  newBout() {
    this.style = Math.random() < 0.5 ? 'oshi' : 'yotsu'; // 押し相撲 / 四つ相撲
    this.chargeDelay = 0.12 + Math.random() * 0.45;
    this.think = 0;
    this.circle = Math.random() < 0.5 ? 1 : -1;
    this.lowPref = Math.random() < 0.7;
    this.restT = 0;
  }
  // 戻り値: アクションのリスト ['tsuppari'|'grip'|'waza']
  update(dt, phase, hakkeyoiT) {
    const me = this.me, opp = this.opp, c = me.ctrl;
    const acts = [];
    const p = me.pos(), op = opp.pos();
    const to = op.clone().sub(p); const dist = to.length(); to.normalize();
    if (phase === 'hakkeyoi') {
      if (hakkeyoiT > this.chargeDelay) { c.x = to.x; c.z = to.z; } else { c.x = 0; c.z = 0; }
      c.low = false;
      return acts;
    }
    if (phase !== 'bout' || me.state !== 'stand' || opp.state !== 'stand') { c.x = 0; c.z = 0; c.drive = false; return acts; }
    let dir = to.clone();
    const myR = p.length();
    const center = myR > 0.01 ? p.clone().multiplyScalar(-1 / myR) : to.clone();
    let low = this.lowPref && me.stamina > 20;
    // 土俵際で追い込まれた: 回り込む
    if (myR > RING_R - 0.75 && center.dot(to) > 0.2) {
      const tan = new THREE.Vector3(-center.z, 0, center.x).multiplyScalar(this.circle);
      dir = to.clone().multiplyScalar(0.55).add(tan.multiplyScalar(0.9)).add(center.clone().multiplyScalar(0.4)).normalize();
      low = true;
    }
    // 疲れたら少し休む
    if (me.stamina < 12) this.restT = 0.8;
    if (this.restT > 0) { this.restT -= dt; dir.multiplyScalar(0.35); }
    // 相手のバランスが崩れたら一気に
    if (opp.balance < 35) dir = to.clone();
    // 少しのゆらぎ
    const wob = Math.sin(performance.now() / 700 + this.circle) * 0.15;
    dir.add(new THREE.Vector3(-to.z, 0, to.x).multiplyScalar(wob)).normalize();
    c.x = dir.x; c.z = dir.z; c.low = low;
    c.drive = !!(me.gripTarget && me.stamina > 22 && (opp.balance < 65 || myR > RING_R - 1.0));

    this.think -= dt;
    if (this.think <= 0) {
      this.think = (0.22 + Math.random() * 0.3) / this.level;
      let r = Math.random();
      if (me.contactAge > 5) r *= 0.6; // 膠着したら技を仕掛ける
      if (!me.gripTarget) {
        if (this.style === 'yotsu' && dist < 1.3 && r < 0.45) acts.push('grip');
        else if (dist < 1.7 && r < (this.style === 'oshi' ? 0.6 : 0.3)) acts.push('tsuppari');
        // 相手が突っ込んでくるなら はたき
        const oppRush = opp.vel().dot(to.clone().negate());
        if ((oppRush > 1.2 && dist < 1.6 && Math.random() < 0.12) || (me.contactAge > 6 && Math.random() < 0.08)) acts.push('waza');
        if (myR > RING_R - 0.5 && center.dot(to) > 0.3 && Math.random() < 0.15) acts.push('waza');
      } else {
        if (opp.balance < 50 && r < 0.35) acts.push('waza');
        else if (opp.balance >= 50 && r < 0.05) acts.push('waza');
        if (me.stamina < 25 && Math.random() < 0.2) acts.push('grip'); // 離す
      }
    }
    return acts;
  }
}
