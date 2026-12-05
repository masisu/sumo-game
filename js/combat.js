// 相撲の駆け引き: 立ち合い・突き押し・差し手争い・四つ相撲の状態機械
// 物理は移動・土俵際・転倒を担い、ここで「今なにができるか」と技の成否を決める。
import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { RING_R } from './dohyo.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export function hasSashi(r) { return r.hands.L === 'sashi' || r.hands.R === 'sashi'; }
export function hasUwate(r) { return r.hands.L === 'uwate' || r.hands.R === 'uwate'; }
export function hasMawashi(r) { return hasSashi(r) || hasUwate(r); }
export function bothHandsIn(r) { return r.hands.L === 'sashi' && r.hands.R === 'sashi'; }
export function isYotsuForm(r) { return (r.hands.R === 'sashi' && r.hands.L === 'uwate') || (r.hands.L === 'sashi' && r.hands.R === 'uwate'); }

export function markWaza(game, loser, type, name) {
  game.lastWaza = { loser, type, name, t: performance.now() / 1000 };
}

export function rangeOf(a, b) {
  if (hasMawashi(a) || hasMawashi(b)) return 'yotsu';
  if (a.reaching > 0 || b.reaching > 0 || a.hands.L === 'ottsuke' || a.hands.R === 'ottsuke'
    || b.hands.L === 'ottsuke' || b.hands.R === 'ottsuke' || a.tel?.move === 'sashi' || b.tel?.move === 'sashi')
    return 'sashi';
  return 'tsuki';
}

/** 右四つ / 左四つ / もろ差し / 片上手 など */
export function formLabel(r, opp) {
  const rng = rangeOf(r, opp);
  if (rng === 'tsuki') return '突き押し';
  if (rng === 'sashi') return '差し手争い';
  if (bothHandsIn(r)) return 'もろ差し';
  const rightY = r.hands.R === 'sashi';
  const leftY = r.hands.L === 'sashi';
  const uw = hasUwate(r);
  if (rightY && r.hands.L === 'uwate') return '右四つ・上手あり';
  if (leftY && r.hands.R === 'uwate') return '左四つ・上手あり';
  if (rightY && leftY) return 'もろ差し';
  if (rightY && uw) return '右四つ・上手あり';
  if (leftY && uw) return '左四つ・上手あり';
  if (rightY) return '右差し';
  if (leftY) return '左差し';
  if (uw) return '片上手';
  return '四つ';
}

export function gripPower(me, opp) {
  let g = 1;
  if (bothHandsIn(me)) g = 1.42;
  else if (hasSashi(me) && hasUwate(me)) g = 1.32;
  else if (hasSashi(me)) g = 1.16;
  else if (hasUwate(me)) g = 1.08;
  if (bothHandsIn(opp)) g *= 0.78;
  else if (hasSashi(opp) && hasUwate(opp)) g *= 0.84;
  else if (hasSashi(opp)) g *= 0.92;
  if (me.yoriWindow > 0) g *= 1.5;
  if (opp.yoriWindow > 0) g *= 0.72;
  if (me.maki > 0) g *= 0.55;
  return g;
}

export function controlLabels(me, opp, phase) {
  const F = '腰を落とす';
  if (phase === 'hakkeyoi' || phase === 'shikiri' || phase === 'miatte') {
    return { A: '張り差し', S: '差しにいく', D: '変化', F, Space: 'ぶちかまし' };
  }
  const rng = rangeOf(me, opp);
  if (rng === 'yotsu') {
    const throwName = hasUwate(me) ? '上手投げ' : hasSashi(me) ? '下手投げ' : '投げ';
    const aName = hasUwate(opp) ? '上手を切る' : '巻き替え';
    return { A: aName, S: throwName, D: '掛け・吊り', F, Space: '寄る' };
  }
  if (rng === 'sashi') {
    const sName = (opp.reaching > 0 || opp.tel?.move === 'sashi') && me.reaching <= 0 ? 'おっつけ' : 'まわしを取る';
    return { A: '突き放す', S: sName, D: 'いなし', F, Space: '押し込む' };
  }
  return { A: '突っ張り', S: 'まわしを取りにいく', D: '引き・はたき', F, Space: '押し' };
}

export function ensureConstraint(me, opp) {
  if (!hasMawashi(me) && !hasMawashi(opp)) {
    me.removeGrip();
    opp.removeGrip();
    return;
  }
  if (me.gripConstraint || opp.gripConstraint) {
    if (hasMawashi(me)) me.gripTarget = opp;
    if (hasMawashi(opp)) opp.gripTarget = me;
    return;
  }
  const d = me.pos().distanceTo(opp.pos());
  const owner = hasMawashi(me) ? me : opp;
  const other = owner === me ? opp : me;
  owner.gripTarget = other;
  other.gripTarget = other.gripTarget || owner;
  owner.gripConstraint = new CANNON.DistanceConstraint(owner.body, other.body, Math.min(Math.max(d, 0.85), 1.08), 2800);
  owner.world.addConstraint(owner.gripConstraint);
}

export function clearHands(r) {
  r.hands.L = 'none';
  r.hands.R = 'none';
  r.reaching = 0;
  r.settledYotsu = false;
}

export function grantGrip(me, opp, hands) {
  me.hands.L = hands.L || 'none';
  me.hands.R = hands.R || 'none';
  me.reaching = 0;
  me.tel = null;
  me.settledYotsu = true;
  ensureConstraint(me, opp);
}

function facingOk(me, opp) {
  const to = opp.pos().sub(me.pos());
  const d = to.length();
  to.normalize();
  return { to, d, facing: me.fwd().dot(to) };
}

function isLow(r) { return !!(r.ctrl.low && !r.crouch) || r.h < 0.88; }

function chargingReckless(r, towardMe) {
  const v = r.vel().dot(towardMe);
  const drive = !!r.ctrl.drive && !isLow(r);
  return drive || v > 1.15 || r.overcommit > 0.2;
}

function steadyLowPush(r, towardMe) {
  return isLow(r) && (r.ctrl.drive || r.vel().dot(towardMe) > 0.35);
}

export function beginTel(me, move, dur, data = {}) {
  me.tel = { move, t: dur, dur, data };
}

export function tickCombat(dt, me, opp, game) {
  if (me.yoriWindow > 0) me.yoriWindow = Math.max(0, me.yoriWindow - dt);
  if (me.maki > 0) me.maki = Math.max(0, me.maki - dt);
  if (me.initiative > 0) me.initiative = Math.max(0, me.initiative - dt * 0.35);
  if (me.ottsukeT > 0) me.ottsukeT = Math.max(0, me.ottsukeT - dt);
  if (me.inashiT > 0) me.inashiT = Math.max(0, me.inashiT - dt);
  if (me.ottsukeT <= 0 && me.hands.L === 'ottsuke') me.hands.L = 'none';
  if (me.ottsukeT <= 0 && me.hands.R === 'ottsuke') me.hands.R = 'none';
  if (me.reaching > 0) {
    me.reaching = Math.max(0, me.reaching - dt);
    if (me.reaching <= 0 && me.tel?.move !== 'sashi') {
      // 伸び切っても取れなければ下ろす
    }
  }
  if (hasMawashi(me) || hasMawashi(opp)) {
    me.settledYotsu = true;
    ensureConstraint(me, opp);
  }
  // 寄り中、時間とともに上手・差しを足していく（相手が切らなければ）
  if (me.ctrl.drive && hasMawashi(me) && rangeOf(me, opp) === 'yotsu') {
    me._gripImprove = (me._gripImprove || 0) + dt;
    if (me._gripImprove > 0.85) {
      me._gripImprove = 0;
      improveGrip(me, opp, game, false);
    }
  } else me._gripImprove = 0;

  if (me.tel) {
    me.tel.t -= dt;
    if (me.tel.t <= 0) {
      const tel = me.tel;
      me.tel = null;
      resolveTel(me, opp, game, tel);
    }
  }
}

function improveGrip(me, opp, game, announce) {
  if (bothHandsIn(me) || (hasSashi(me) && hasUwate(me))) return false;
  const pref = me.prefInside || 'R';
  const other = pref === 'R' ? 'L' : 'R';
  if (me.hands[pref] === 'none' && opp.hands[pref] !== 'ottsuke') {
    me.hands[pref] = 'sashi';
    if (announce !== false) { game.event('差した！'); game.pop?.('差した！'); }
    ensureConstraint(me, opp);
    return true;
  }
  if (me.hands[other] === 'none') {
    me.hands[other] = 'uwate';
    if (announce !== false) { game.event('上手を取った！'); game.pop?.('上手あり'); }
    ensureConstraint(me, opp);
    return true;
  }
  if (me.hands[pref] === 'uwate' && me.hands[other] === 'none') {
    me.hands[other] = 'sashi';
    ensureConstraint(me, opp);
    return true;
  }
  return false;
}

function resolveTel(me, opp, game, tel) {
  if (me.state !== 'stand' || me.crouch) return;
  switch (tel.move) {
    case 'tsuppari': return doTsuppari(me, opp, game, tel.data?.release);
    case 'sashi': return finishSashi(me, opp, game);
    case 'hataki': return finishHataki(me, opp, game, tel.data || {});
    case 'inage': return finishInashi(me, opp, game);
    case 'nage': return finishNage(me, opp, game, tel.data || {});
    case 'tsuri': return finishTsuri(me, opp, game);
    case 'gake': return finishGake(me, opp, game, tel.data || {});
    default: break;
  }
}

/** キー A/S/D を局面に応じて技にする */
export function press(me, opp, key, game) {
  if (me.state !== 'stand' || me.crouch || game.phase !== 'bout') return;
  if (me.tel) return; // 既に仕掛け中
  const rng = rangeOf(me, opp);
  const dir = inputDir(me, opp);
  if (key === 'A') {
    if (rng === 'yotsu') return startCutOrMaki(me, opp, game);
    return startTsuppari(me, opp, game, rng === 'sashi');
  }
  if (key === 'S') {
    if (rng === 'yotsu' && me.settledYotsu && hasMawashi(me)) return startNage(me, opp, game, dir);
    return startSashiOrOttsuke(me, opp, game);
  }
  if (key === 'D') {
    if (rng === 'yotsu' && hasMawashi(me)) return startTsuriOrGake(me, opp, game, dir);
    return startHikiHatakiInashi(me, opp, game, dir);
  }
}

function inputDir(me, opp) {
  const to = opp.pos().sub(me.pos()); to.y = 0;
  const d = to.length() || 1; to.multiplyScalar(1 / d);
  const side = new THREE.Vector3(to.z, 0, -to.x);
  const inp = new THREE.Vector3(me.ctrl.x, 0, me.ctrl.z);
  const fwd = inp.dot(to);
  const lat = inp.dot(side);
  return { to, side, inp, fwd, lat, back: fwd < -0.35, sideway: Math.abs(lat) > 0.4 && fwd < 0.35 };
}

function startTsuppari(me, opp, game, release) {
  if (me.cool.A > 0 || me.stamina < 4) return;
  me.cool.A = 0.42;
  me.stamina -= 5;
  me.thrust = 1; me.thrustHand ^= 1;
  beginTel(me, 'tsuppari', 0.12, { release });
}

function doTsuppari(me, opp, game, release) {
  const { to, d, facing } = facingOk(me, opp);
  if (d > 1.85 || opp.state !== 'stand' || facing < 0.15) return;
  // 差しにいくところを突き放す
  if (opp.tel?.move === 'sashi' || opp.reaching > 0) {
    opp.tel = null;
    opp.reaching = 0;
    opp.body.velocity.x += to.x * 1.6; opp.body.velocity.z += to.z * 1.6;
    me.body.velocity.x -= to.x * 0.2; me.body.velocity.z -= to.z * 0.2;
    game.event('突き放した！'); game.pop?.('突き放した');
    game.sfx('slap'); game.impact?.(0.22);
    opp.hit('tsuppari', me);
    return;
  }
  // いなし／潜り込みで読まれていたら空振り
  if (opp.tel?.move === 'inage' || opp.inashiT > 0) {
    game.event(`${me.shikona} の突っ張りをいなされた`);
    game.pop?.('いなし');
    me.overcommit = Math.max(me.overcommit, 0.5);
    return;
  }
  const resist = (isLow(opp) ? 0.62 : 1);
  const power = (0.9 + 0.3 * me.stamina / 100) * resist * (1 + me.initiative * 0.2);
  opp.body.velocity.x += to.x * 1.35 * power;
  opp.body.velocity.z += to.z * 1.35 * power;
  opp.balance -= 9 * resist * (1.15 - opp.stamina / 280);
  opp.stamina -= 2;
  opp.hit('tsuppari', me);
  me.body.velocity.x -= to.x * 0.3; me.body.velocity.z -= to.z * 0.3;
  game.impact?.(0.2); game.pop?.(release ? '突き放す' : '突っ張り');
  game.sfx('slap');
  if (hasMawashi(opp) && Math.random() < 0.2) {
    clearHands(opp);
    ensureConstraint(me, opp);
    game.event('まわしを切った！');
  }
}

function startSashiOrOttsuke(me, opp, game) {
  if (me.cool.S > 0) return;
  const oppReaching = opp.reaching > 0 || opp.tel?.move === 'sashi';
  // おっつけ: 相手が差しにきたところを肘で塞ぐ
  if (oppReaching) {
    me.cool.S = 0.38;
    me.stamina -= 3;
    const hand = opp.reachHand || opp.prefInside || 'R';
    // 相手の差し手と同じ側を塞ぐ（向かい合うので相手の右差しは自分の左でおっつけ）
    const block = hand === 'R' ? 'L' : 'R';
    me.hands[block] = 'ottsuke';
    me.ottsukeT = 0.7;
    if (opp.tel?.move === 'sashi') opp.tel = null;
    opp.reaching = 0;
    game.event('おっつけて差させない');
    game.pop?.('おっつけて差させない');
    game.sfx('grip');
    return;
  }
  // 突っ張りを潜って差しにいく
  if (opp.tel?.move === 'tsuppari' || (opp.thrust > 0.4 && !hasMawashi(opp))) {
    me.cool.S = 0.45;
    me.stamina -= 4;
    me.inashiT = 0.3;
    me.reaching = 0.55;
    me.reachHand = me.prefInside || 'R';
    beginTel(me, 'sashi', 0.18);
    game.event('突っ張りを潜った');
    return;
  }
  if (me.stamina < 4) return;
  me.cool.S = 0.5;
  me.stamina -= 4;
  me.reaching = 0.7;
  me.reachHand = me.prefInside || 'R';
  beginTel(me, 'sashi', 0.28);
  game.pop?.('差しにいく');
}

function finishSashi(me, opp, game) {
  me.reaching = 0.15;
  const { d, facing } = facingOk(me, opp);
  if (d > 1.5 || opp.state !== 'stand' || facing < 0.2) {
    game.event(`${me.shikona} 手が届かなかった`);
    me.reaching = 0;
    return;
  }
  if (opp.tel?.move === 'tsuppari') {
    game.event('突き放された');
    me.reaching = 0;
    me.body.velocity.x -= me.fwd().x * 0.8; me.body.velocity.z -= me.fwd().z * 0.8;
    return;
  }
  const hand = me.reachHand || me.prefInside || 'R';
  const block = hand === 'R' ? 'L' : 'R';
  if (opp.hands[block] === 'ottsuke' || opp.ottsukeT > 0.05) {
    game.event('おっつけて差させない');
    game.pop?.('おっつけて差させない');
    me.reaching = 0;
    return;
  }
  const got = improveGrip(me, opp, game, true);
  me.reaching = 0;
  me.settledYotsu = hasMawashi(me);
  if (got) game.sfx('grip');
}

function startHikiHatakiInashi(me, opp, game, dir) {
  if (me.cool.D > 0 || me.stamina < 6) return;
  me.cool.D = 0.75;
  me.stamina -= 8;
  // 突っ張りをいなす
  if (opp.tel?.move === 'tsuppari' || (opp.thrust > 0.35 && dir.sideway)) {
    me.inashiT = 0.45;
    beginTel(me, 'inage', 0.14);
    const s = dir.lat >= 0 ? 1 : -1;
    me.body.velocity.x += dir.side.x * s * 2.0 - dir.to.x * 0.4;
    me.body.velocity.z += dir.side.z * s * 2.0 - dir.to.z * 0.4;
    return;
  }
  if (dir.sideway && !(chargingReckless(opp, dir.to))) {
    me.inashiT = 0.4;
    beginTel(me, 'inage', 0.12);
    const s = dir.lat >= 0 ? 1 : -1;
    me.body.velocity.x += dir.side.x * s * 1.8;
    me.body.velocity.z += dir.side.z * s * 1.8;
    return;
  }
  const pull = dir.back;
  beginTel(me, 'hataki', 0.2, { pull });
  me.thrust = 1;
}

function finishInashi(me, opp, game) {
  me.inashiT = Math.max(me.inashiT, 0.25);
  game.pop?.('いなし');
  game.event(`${me.shikona} いなした`);
  // 突っ張りを空に。潜り込む余地
  if (opp.tel?.move === 'tsuppari') opp.tel = null;
}

function finishHataki(me, opp, game, data) {
  const { to, d } = facingOk(me, opp);
  const side = new THREE.Vector3(to.z, 0, -to.x).multiplyScalar(data.pull ? 0.4 : 1);
  me.body.velocity.x += -to.x * 1.35 + side.x * 1.1;
  me.body.velocity.z += -to.z * 1.35 + side.z * 1.1;
  if (d > 1.85 || opp.state !== 'stand') {
    game.event(`${me.shikona} 引いてしまった`);
    return;
  }
  const rush = opp.vel().dot(to.clone().multiplyScalar(-1));
  if (steadyLowPush(opp, to.clone().negate())) {
    // 低い安定した押しにははたきが負ける。引いた側が持っていかれる
    me.body.velocity.x += -to.x * 2.2;
    me.body.velocity.z += -to.z * 2.2;
    me.balance -= 18;
    me.hit('push', opp);
    me.underPressure = true;
    game.event('低い押しに負けた');
    game.pop?.('押されてしまった');
    game.sfx('drive');
    return;
  }
  if (chargingReckless(opp, to.clone().multiplyScalar(-1)) || rush > 0.7 || opp.ctrl.drive) {
    const reckless = chargingReckless(opp, to.clone().multiplyScalar(-1));
    const scale = isLow(opp) && !reckless ? 0.4 : 1;
    if (scale < 0.5) {
      game.event(`${me.shikona} 引いてしまった`);
      return;
    }
    // 高く出てきた相手にはたきが決まれば、ほぼ倒れる
    const dmg = reckless ? 120 : ((data.pull ? 40 : 58) + Math.max(0, rush) * 18);
    opp.balance -= dmg * scale;
    if (reckless) opp.balance = Math.min(opp.balance, -1);
    opp.body.velocity.x += -to.x * 0.6; // they come forward then get pulled down
    opp.body.velocity.z += -to.z * 0.6;
    const typ = data.pull ? 'hiki' : 'hataki';
    const nm = data.pull ? '引き落とし' : 'はたき込み';
    opp.hit(typ, me, { name: nm }); opp.winWaza = { type: typ, name: nm, t: performance.now() / 1000 };
    opp.overcommit = 1;
    opp.fallDir.copy(to).negate();
    game.event(data.pull ? '引いた！' : 'はたきが決まった');
    game.pop?.(data.pull ? '引き落とし' : 'はたきが決まった');
    game.sfx('slap'); game.impact?.(0.3);
    return;
  }
  game.event(`${me.shikona} 引いてしまった`);
}

function startNage(me, opp, game, dir) {
  if (me.cool.S > 0 || me.stamina < 8) return;
  me.cool.S = 1.05;
  me.stamina -= 14;
  const atEdge = me.feet.some(f => f.pos.length() > RING_R - 0.45) || opp.feet.some(f => f.pos.length() > RING_R - 0.35);
  let kind = hasUwate(me) ? '上手投げ' : hasSashi(me) ? '下手投げ' : '投げ';
  if (hasSashi(me) && me.h < opp.h - 0.08 && dir.sideway) kind = 'すくい投げ';
  if (dir.back && atEdge && hasMawashi(me)) kind = 'うっちゃり';
  else if (dir.back && hasMawashi(me)) kind = '引き付け';
  me.thrust = 1;
  beginTel(me, 'nage', kind === 'うっちゃり' ? 0.28 : 0.32, { kind, dir });
  game.pop?.(kind + 'を狙う');
}

function finishNage(me, opp, game, data) {
  const kind = data.kind || '上手投げ';
  const dir = data.dir || inputDir(me, opp);
  if (opp.state !== 'stand' || !hasMawashi(me)) {
    game.event('間合いが合わなかった');
    return;
  }
  if (kind === '引き付け') {
    opp.body.velocity.x += dir.to.x * 0.2 - dir.to.x * 0; 
    // pull opponent toward/past me
    opp.body.velocity.x -= dir.to.x * 1.4; opp.body.velocity.z -= dir.to.z * 1.4;
    me.body.velocity.x -= dir.to.x * 0.6; me.body.velocity.z -= dir.to.z * 0.6;
    opp.balance -= 16 * (isLow(opp) ? 0.4 : 1);
    opp.hit('hiki', me, { name: '引き落とし' }); opp.winWaza = { type: 'hiki', name: '引き落とし', t: performance.now() / 1000 };
    game.event('引き付け'); game.pop?.('引き付け'); game.sfx('throw');
    return;
  }
  // 腰を落とすと投げが負ける
  const oppTowardMe = opp.vel().dot(dir.to.clone().negate()) + (opp.ctrl.drive ? 1.2 : 0) + (opp.drive > 800 ? 0.8 : 0);
  let score = 0.15;
  if (kind === '上手投げ' && hasUwate(me)) score += 0.28;
  else if (kind === '下手投げ' && hasSashi(me)) score += 0.24;
  else if (kind === 'すくい投げ' && hasSashi(me)) score += 0.26;
  else if (kind === 'うっちゃり' && hasMawashi(me)) score += 0.3;
  else score -= 0.2;
  if (oppTowardMe > 0.6) score += 0.42; // 相手が前に出てきたところ
  else if (oppTowardMe > 0.15) score += 0.18;
  else score -= 0.08;
  if (me.h < opp.h - 0.05) score += 0.14;
  if (isLow(opp)) score -= 0.38;
  score += (me.stamina - opp.stamina) / 400;
  if (me.stamina < 16) score -= 0.15;
  if (kind === 'うっちゃり') {
    const myEdge = me.pos().length() > RING_R - 0.7;
    if (!myEdge) score -= 0.4;
    else score += 0.15;
  }
  const ok = score >= 0.48;
  if (ok) {
    const side = dir.side.clone().multiplyScalar(dir.lat >= 0 ? 1 : -1);
    if (kind === 'うっちゃり') {
      // 自分は俵の中、相手を後ろへ
      const inward = me.pos().lengthSq() > 0.01 ? me.pos().clone().multiplyScalar(-1).normalize() : dir.to.clone().negate();
      opp.body.velocity.x = inward.x * -2.4 + dir.to.x * 0.2;
      opp.body.velocity.z = inward.z * -2.4 + dir.to.z * 0.2;
      me.body.velocity.x += inward.x * 1.6; me.body.velocity.z += inward.z * 1.6;
      opp.balance = -1;
      opp.fallDir.copy(inward).negate();
      opp.hit('utchari', me, { name: 'うっちゃり' }); opp.winWaza = { type: 'utchari', name: 'うっちゃり', t: performance.now() / 1000 };
    } else {
      opp.body.velocity.x += side.x * 1.6 + dir.to.x * 0.15;
      opp.body.velocity.z += side.z * 1.6 + dir.to.z * 0.15;
      opp.balance = -1;
      opp.fallDir.copy(side).addScaledVector(dir.to, 0.25).normalize();
      opp.hit('throw', me, { name: kind }); opp.winWaza = { type: 'throw', name: kind, t: performance.now() / 1000 };
    }
    game.event(`${kind}！`); game.pop?.(kind); game.sfx('throw'); game.impact?.(0.35);
  } else {
    // 失敗すると相手に寄りの隙を与える
    opp.yoriWindow = Math.max(opp.yoriWindow, 0.85);
    me.maki = Math.max(me.maki, 0.35);
    opp.body.velocity.x += dir.side.x * 0.4; opp.body.velocity.z += dir.side.z * 0.4;
    game.event(`${me.shikona} 投げをこらえられた`);
    game.pop?.('こらえられた・寄りの隙');
  }
}

function startTsuriOrGake(me, opp, game, dir) {
  if (me.cool.D > 0 || me.stamina < 8) return;
  if (dir.sideway || dir.back) {
    me.cool.D = 0.95;
    me.stamina -= 10;
    const name = dir.lat < 0 ? '内掛け' : '外掛け';
    beginTel(me, 'gake', 0.28, { name, dir });
    game.pop?.(name + 'を狙う');
    return;
  }
  me.cool.D = 1.15;
  me.stamina -= 16;
  beginTel(me, 'tsuri', 0.36);
  game.pop?.('吊りを狙う');
}

function finishTsuri(me, opp, game) {
  if (opp.state !== 'stand' || !hasMawashi(me)) return;
  let score = 0.2 + (hasSashi(me) && hasUwate(me) ? 0.2 : 0) + (bothHandsIn(me) ? 0.28 : 0);
  score += me.stamina / 400;
  if (isLow(opp)) score -= 0.4;
  if (me.stamina < 20) score -= 0.2;
  if (score >= 0.45) {
    const to = opp.pos().sub(me.pos()).normalize();
    opp.body.velocity.x += to.x * 1.3; opp.body.velocity.z += to.z * 1.3;
    opp.body.velocity.y = 0;
    opp.balance -= 40;
    opp.hit('tsuri', me, { name: '吊り出し' }); opp.winWaza = { type: 'tsuri', name: '吊り出し', t: performance.now() / 1000 };
    game.event('吊った！'); game.pop?.('吊り'); game.sfx('throw'); game.impact?.(0.3);
  } else {
    opp.yoriWindow = Math.max(opp.yoriWindow, 0.6);
    game.event('吊りを残された');
    game.pop?.('残した');
  }
}

function finishGake(me, opp, game, data) {
  if (opp.state !== 'stand') return;
  const moving = opp.vel().length() > 0.35 || opp.ctrl.drive;
  let score = 0.2 + (moving ? 0.3 : 0) + (hasMawashi(me) ? 0.15 : 0);
  if (isLow(opp)) score -= 0.2;
  if (score >= 0.48) {
    const dir = data.dir || inputDir(me, opp);
    const side = dir.side.clone().multiplyScalar(dir.lat >= 0 ? 1 : -1);
    opp.balance = -1;
    opp.fallDir.copy(side).addScaledVector(dir.to, 0.2).normalize();
    opp.body.velocity.x += side.x * 1.2; opp.body.velocity.z += side.z * 1.2;
    opp.hit('gake', me, { name: data.name || '外掛け' }); opp.winWaza = { type: 'gake', name: data.name || '外掛け', t: performance.now() / 1000 };
    game.event(`${data.name}！`); game.pop?.(data.name); game.sfx('throw'); game.impact?.(0.3);
  } else {
    game.event('掛けをかわされた');
    me.stamina -= 2;
  }
}

function startCutOrMaki(me, opp, game) {
  if (me.cool.A > 0 || me.stamina < 5) return;
  me.cool.A = 0.7;
  me.stamina -= 6;
  if (hasUwate(opp)) {
    // 上手を切る
    const chance = 0.55 + (isLow(me) ? 0.12 : 0) + (me.stamina - opp.stamina) / 250 - (opp.ctrl.drive ? 0.08 : 0);
    if (Math.random() < clamp(chance, 0.2, 0.9)) {
      if (opp.hands.L === 'uwate') opp.hands.L = 'none';
      if (opp.hands.R === 'uwate') opp.hands.R = 'none';
      ensureConstraint(me, opp);
      game.event('上手を切った'); game.pop?.('上手を切った'); game.sfx('grip');
    } else {
      game.event('上手が切れなかった');
    }
    return;
  }
  // 巻き替え: 差し手を入れ替える。その間、相手に寄りの隙
  me.maki = 0.55;
  opp.yoriWindow = Math.max(opp.yoriWindow, 0.55);
  me.prefInside = me.prefInside === 'R' ? 'L' : 'R';
  const tmp = me.hands.L;
  me.hands.L = me.hands.R;
  me.hands.R = tmp;
  game.event('巻き替えた'); game.pop?.('巻き替え'); game.sfx('grip');
}

export function resolveTachiai(a, b, game) {
  const sa = a.tachiai || 'buchi';
  const sb = b.tachiai || 'buchi';
  const first = (a.initiative >= b.initiative) ? a : b;
  const second = first === a ? b : a;
  const pair = `${sa}-${sb}`;
  game.log.push(`TACHIAI ${a.shikona}:${sa}(init=${a.initiative.toFixed(2)}) vs ${b.shikona}:${sb}`);

  const applyHenka = (henka, other) => {
    const late = henka.initiative + 0.12 < other.initiative;
    const side = new THREE.Vector3(henka.fwd().z, 0, -henka.fwd().x);
    if (late && (other.tachiai === 'buchi' || other.tachiai === 'tsuki')) {
      henka.balance -= 12;
      henka.body.velocity.x += other.fwd().x * 1.8;
      henka.body.velocity.z += other.fwd().z * 1.8;
      henka.hit('tsuppari', other);
      game.event(`${henka.shikona} の変化が遅れた`);
    } else if (other.tachiai === 'buchi' || other.tachiai === 'sashi') {
      henka.body.velocity.x += side.x * 2.2; henka.body.velocity.z += side.z * 2.2;
      other.overcommit = 1;
      other.body.velocity.x += other.fwd().x * 1.4; other.body.velocity.z += other.fwd().z * 1.4;
      game.event(`${henka.shikona} 変化！`);
      game.pop?.('変化');
    }
  };

  if (sa === 'henka') applyHenka(a, b);
  if (sb === 'henka') applyHenka(b, a);

  const trySashi = (who, other) => {
    if (who.tachiai !== 'sashi') return;
    if (other.tachiai === 'tsuki' && other.initiative >= who.initiative - 0.05) {
      game.event(`${other.shikona} 張り差しで突き放した`);
      game.pop?.('張り差し');
      who.body.velocity.x -= who.fwd().x * 1.0; who.body.velocity.z -= who.fwd().z * 1.0;
      return;
    }
    if (other.tachiai === 'henka' && other.initiative > who.initiative) return;
    who.prefInside = who.prefInside || 'R';
    who.hands[who.prefInside] = 'sashi';
    who.settledYotsu = true;
    ensureConstraint(who, other);
    game.event(`${who.shikona} 立ち合いで差した！`);
    game.pop?.('差した！');
  };
  trySashi(a, b);
  trySashi(b, a);

  if ((sa === 'buchi' || sa === 'tsuki') && (sb === 'buchi' || sb === 'tsuki')) {
    const mid = a.fwd();
    a.body.velocity.x += mid.x * 0.4; a.body.velocity.z += mid.z * 0.4;
    b.body.velocity.x += b.fwd().x * 0.4; b.body.velocity.z += b.fwd().z * 0.4;
    game.pop?.('立ち合い');
  }
  game.sfx?.('drive');
  game.impact?.(0.28);
}

export function decideKimarite(loser, winner, how) {
  const now = performance.now() / 1000;
  const w = loser.winWaza || null;
  const h = w || (loser.lastHit && now - loser.lastHit.t < 2.0 ? loser.lastHit : null);
  const type = h ? h.type : null;
  const name = h && h.name;
  const behind = loser.pos().sub(winner.pos()).normalize().dot(loser.fwd()) > 0.45;
  if (how === 'out') {
    if (type === 'utchari') return ['うっちゃり', '土俵際で残して後ろへ投げた'];
    if (behind && type !== 'throw' && type !== 'tsuri' && type !== 'gake') return ['送り出し', '背後から押し出した'];
    if (type === 'throw') return [name || '上手投げ', '投げで土俵の外へ'];
    if (type === 'tsuri') return ['吊り出し', '吊り上げて土俵の外へ'];
    if (type === 'gake') return [name || '外掛け', '掛けて土俵の外へ'];
    if (type === 'tsuppari' || type === 'tsukidashi') return ['突き出し', '突っ張りで土俵の外へ'];
    if (type === 'hataki') return ['はたき込み', 'はたいて土俵を割らせた'];
    if (type === 'hiki') return ['引き落とし', '引いて土俵の外へ'];
    if (type === 'yori' || hasMawashi(winner)) return ['寄り切り', 'まわしを取って寄り切った'];
    if (type === 'push' || type === 'oshi') return ['押し出し', '押して土俵の外へ'];
    return ['踏み出し', '非技：自ら土俵を踏み出した'];
  }
  if (type === 'throw') return [name || '上手投げ', 'まわしを引いて投げた'];
  if (type === 'hataki') return ['はたき込み', '相手の出足をはたいて落とした'];
  if (type === 'hiki') return ['引き落とし', '引いて落とした'];
  if (type === 'tsukiotoshi') return ['突き落とし', '前に出る勢いを利用して落とした'];
  if (type === 'gake') return [name || '外掛け', '足を掛けて倒した'];
  if (type === 'tsuri') return ['吊り出し', '吊り上げて倒した'];
  if (type === 'utchari') return ['うっちゃり', '土俵際で残して後ろへ投げた'];
  if (type === 'tsuppari') return ['突き倒し', '突っ張りで倒した'];
  if (type === 'yori') return ['寄り倒し', '寄って倒した'];
  if (type === 'push' || type === 'oshi') return ['押し倒し', '押して倒した'];
  if (type === 'selfthrow') return ['腰砕け', '非技：自ら体勢を崩した'];
  if (hasMawashi(winner)) return ['寄り倒し', '寄って倒した'];
  if (loser.overcommit > 0) return ['突き落とし', '前に出る勢いを利用して落とした'];
  return ['押し倒し', '押して倒した'];
}

export function placeNearEdge(winner, loser, along = null) {
  const dir = along ? along.clone().normalize() : new THREE.Vector3(0, 0, 1);
  const topY = winner.body.position.y;
  loser.body.position.set(dir.x * (RING_R - 0.45), topY, dir.z * (RING_R - 0.45));
  winner.body.position.set(dir.x * (RING_R - 1.55), topY, dir.z * (RING_R - 1.55));
  winner.body.velocity.setZero(); loser.body.velocity.setZero();
  const yawW = Math.atan2(dir.x, dir.z);
  winner.yaw = yawW; loser.yaw = yawW + Math.PI;
  winner.body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), winner.yaw);
  loser.body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), loser.yaw);
  winner.snapFeet(); loser.snapFeet();
}

export function finishPressure(t) {
  if (t < 6) return 1;
  return 1 + Math.min(0.9, (t - 6) * 0.1);
}
