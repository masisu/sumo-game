// CPU 力士: 押し相撲 / 四つ相撲。相手の予備動作を読んで駆け引きする。
import * as THREE from 'three';
import { RING_R } from './dohyo.js';
import { rangeOf, hasMawashi, hasSashi } from './combat.js';

export class CpuAI {
  constructor(me, opp, level = 0.7) {
    this.me = me; this.opp = opp; this.level = level; // 0.7 = やさしい（初期）
    this.script = null;
    this.newBout();
  }
  newBout() {
    this.style = Math.random() < 0.5 ? 'oshi' : 'yotsu';
    this.chargeDelay = 0.14 + Math.random() * (this.level < 0.8 ? 0.55 : 0.35);
    this.think = 0;
    this.circle = Math.random() < 0.5 ? 1 : -1;
    this.lowPref = this.style === 'oshi' ? Math.random() < 0.75 : Math.random() < 0.6;
    this.restT = 0;
    this.reactIn = 0;
    this._tachiaiSent = false;
    this._boutT = 0;
    this.tachiai = this.style === 'yotsu'
      ? (Math.random() < 0.62 ? 'sashi' : (Math.random() < 0.7 ? 'buchi' : 'tsuki'))
      : (Math.random() < 0.55 ? 'buchi' : (Math.random() < 0.55 ? 'tsuki' : (Math.random() < 0.35 ? 'henka' : 'buchi')));
    if (this.tachiai === 'henka' && this.level < 0.85 && Math.random() < 0.55) this.tachiai = 'buchi';
  }

  update(dt, phase, hakkeyoiT) {
    const me = this.me, opp = this.opp, c = me.ctrl;
    const acts = [];
    const p = me.pos(), op = opp.pos();
    const to = op.clone().sub(p); const dist = to.length(); to.normalize();
    if (this.script) return this.runScript(dt, phase, hakkeyoiT, to, dist);

    if (phase === 'hakkeyoi') {
      if (hakkeyoiT > this.chargeDelay) {
        c.x = to.x; c.z = to.z;
        c.drive = this.tachiai === 'buchi';
        c.low = false;
        if (!this._tachiaiSent) {
          this._tachiaiSent = true;
          if (this.tachiai === 'sashi') acts.push('S');
          else if (this.tachiai === 'tsuki') acts.push('A');
          else if (this.tachiai === 'henka') acts.push('D');
        }
      } else { c.x = 0; c.z = 0; c.drive = false; }
      return acts;
    }
    if (phase !== 'bout' || me.state !== 'stand' || opp.state !== 'stand') {
      c.x = 0; c.z = 0; c.drive = false; return acts;
    }

    const rng = rangeOf(me, opp);
    const myR = p.length();
    const center = myR > 0.01 ? p.clone().multiplyScalar(-1 / myR) : to.clone();
    let low = this.lowPref && me.stamina > 18;
    let dir = to.clone();

    if (myR > RING_R - 0.8 && center.dot(to) > 0.15) {
      const tan = new THREE.Vector3(-center.z, 0, center.x).multiplyScalar(this.circle);
      dir = to.clone().multiplyScalar(0.5).add(tan.multiplyScalar(0.95)).add(center.clone().multiplyScalar(0.45)).normalize();
      low = true;
    }
    if (me.stamina < 12) this.restT = 0.7;
    if (this.restT > 0) { this.restT -= dt; dir.multiplyScalar(0.4); }

    // 投げられそうなら腰を落とす
    if (opp.tel?.move === 'nage' || opp.tel?.move === 'tsuri') low = true;
    // はたきを読まれないよう、出足が速いときは低く
    if (c.drive && !hasMawashi(me) && Math.random() < 0.02) low = true;

    const late = (this._boutT = (this._boutT || 0) + dt) > 6;

    const wob = Math.sin(performance.now() / 700 + this.circle) * 0.12;
    dir.add(new THREE.Vector3(-to.z, 0, to.x).multiplyScalar(wob)).normalize();
    if (late) {
      const out = op.length() > 0.2 ? op.clone().normalize() : to;
      dir = to.clone().multiplyScalar(0.45).add(out.multiplyScalar(0.8)).normalize();
      low = true;
    }
    c.x = dir.x; c.z = dir.z; c.low = low;

    if (rng === 'yotsu' || hasMawashi(me)) {
      c.drive = me.stamina > 12 && (late || me.yoriWindow > 0 || myR > RING_R - 1.3 || this.style === 'yotsu' || Math.random() < 0.1);
      if (me.yoriWindow > 0 || late) c.drive = true;
    } else if (this.style === 'oshi') {
      c.drive = dist < 1.65 && me.stamina > 14 && (late || dist < 1.25);
      if (late) c.drive = true;
    } else {
      c.drive = dist < 1.3 && (late || me.stamina > 30);
      if (late && dist < 1.5) c.drive = true;
    }

    // 予備動作への反応（やさしいほど遅い・漏れが多い）
    this.reactIn = Math.max(0, this.reactIn - dt);
    const see = 0.28 + (1 - this.level) * 0.35;
    if (opp.tel && this.reactIn <= 0) {
      this.reactIn = see;
      const reactChance = 0.32 + this.level * 0.5;
      if (Math.random() < reactChance) {
        const mv = opp.tel.move;
        if (mv === 'sashi') acts.push(Math.random() < 0.65 ? 'S' : 'A'); // おっつけ or 突き放す
        else if (mv === 'tsuppari') acts.push(this.style === 'yotsu' ? 'S' : 'D'); // 潜る / いなし
        else if (mv === 'hataki') c.low = true;
        else if (mv === 'nage' || mv === 'tsuri') c.low = true;
        else if (mv === 'gake') { c.low = true; dir.add(center); }
      }
    }

    this.think -= dt;
    if (this.think <= 0 && acts.length === 0) {
      this.think = (0.28 + Math.random() * 0.4) / Math.max(0.5, this.level);
      const r = Math.random();
      if (rng === 'tsuki') {
        if (this.style === 'yotsu' && dist < 1.45 && r < 0.55) acts.push('S');
        else if (dist < 1.7 && r < (this.style === 'oshi' ? 0.45 : 0.22)) acts.push('A');
        const rush = opp.vel().dot(to.clone().negate());
        if (!isNaN(rush) && rush > 1.15 && !opp.ctrl.low && dist < 1.65 && Math.random() < 0.35 * this.level) acts.push('D');
        if (late && this.style === 'yotsu' && dist < 1.5) acts.push('S');
      } else if (rng === 'sashi') {
        if (opp.reaching > 0 || opp.tel?.move === 'sashi') acts.push(Math.random() < 0.7 ? 'S' : 'A');
        else if (this.style === 'yotsu' || r < 0.5) acts.push('S');
        else acts.push('A');
      } else {
        // 四つ
        if (me.yoriWindow > 0) { /* 寄る（drive 済み） */ }
        else if (opp.ctrl.drive && !opp.ctrl.low && hasMawashi(me) && r < 0.22 * this.level) acts.push('S'); // 投げ
        else if (myR > RING_R - 0.7 && hasMawashi(me) && r < 0.18) acts.push('S'); // うっちゃり狙いは方向依存
        else if (r < 0.08 && hasMawashi(me)) acts.push('D');
        else if (hasMawashi(opp) && r < 0.1) acts.push('A'); // 上手切り / 巻き替え
      }
    }
    return acts;
  }

  runScript(dt, phase, hakkeyoiT, to, dist) {
    const me = this.me, opp = this.opp, c = me.ctrl, acts = [];
    const s = this.script;
    if (phase === 'hakkeyoi') {
      if (s === 'passive') { c.x = c.z = 0; c.drive = false; c.low = false; return acts; }
      if (hakkeyoiT > 0.12) { c.x = to.x; c.z = to.z; c.drive = s === 'charge' || s === 'low-oshi' || s === 'buchi'; }
      if (s === 'reach' || s === 'yori' || s === 'sashi') { if (hakkeyoiT > 0.12 && !this._tachiaiSent) { this._tachiaiSent = true; acts.push('S'); } }
      return acts;
    }
    if (phase !== 'bout' || me.state !== 'stand') { c.x = c.z = 0; c.drive = false; return acts; }
    if (s === 'passive') { c.x = 0; c.z = 0; c.drive = false; c.low = false; return acts; }
    if (s === 'charge') {
      c.x = to.x; c.z = to.z; c.drive = true; c.low = false;
      return acts;
    }
    if (s === 'low-oshi') {
      c.x = to.x; c.z = to.z; c.drive = true; c.low = true;
      return acts;
    }
    if (s === 'ottsuke') {
      c.x = 0; c.z = 0; c.drive = false; c.low = true;
      this.think -= dt;
      if ((opp.reaching > 0 || opp.tel?.move === 'sashi') && me.cool.S <= 0) acts.push('S');
      return acts;
    }
    if (s === 'reach') {
      c.x = to.x; c.z = to.z; c.drive = false; c.low = false;
      if (me.cool.S <= 0 && !hasMawashi(me) && !me.tel) acts.push('S');
      return acts;
    }
    if (s === 'yori') {
      c.x = to.x; c.z = to.z; c.low = true;
      if (!hasMawashi(me) && !hasMawashi(opp)) {
        c.drive = false;
        if (me.cool.S <= 0 && !me.tel) acts.push('S');
      } else {
        c.drive = true;
      }
      return acts;
    }
    c.x = to.x; c.z = to.z;
    return acts;
  }
}
