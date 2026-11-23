// 土俵・会場の生成
import * as THREE from 'three';
import * as CANNON from 'cannon-es';

export const RING_R = 2.275;     // 土俵の内径 4.55m の半径
export const TOP = 0.6;          // 土俵の高さ
export const PLAT_HALF = 3.35;   // 土俵上面 6.7m 四方
export const G_GROUND = 1, G_RIK = 2;

export function groundHeightAt(x, z) {
  return (Math.abs(x) <= PLAT_HALF + 0.2 && Math.abs(z) <= PLAT_HALF + 0.2) ? TOP : 0;
}

function noiseTexture(base, vary, size = 512, grains = 26000) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  g.fillStyle = base; g.fillRect(0, 0, size, size);
  for (let i = 0; i < grains; i++) {
    const v = (Math.random() - 0.5) * vary;
    g.fillStyle = `rgba(${v > 0 ? '255,240,210' : '60,35,15'},${Math.abs(v)})`;
    g.fillRect(Math.random() * size, Math.random() * size, 1 + Math.random() * 2, 1 + Math.random() * 2);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function buildArena(scene, world, groundMat) {
  // --- 物理: 土俵(箱) と 床 ---
  const plat = new CANNON.Body({ mass: 0, material: groundMat, collisionFilterGroup: G_GROUND, collisionFilterMask: G_RIK });
  plat.addShape(new CANNON.Box(new CANNON.Vec3(PLAT_HALF, TOP / 2, PLAT_HALF)));
  plat.position.set(0, TOP / 2, 0);
  world.addBody(plat);
  const floor = new CANNON.Body({ mass: 0, material: groundMat, collisionFilterGroup: G_GROUND, collisionFilterMask: G_RIK });
  floor.addShape(new CANNON.Plane());
  floor.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
  world.addBody(floor);

  // --- 見た目 ---
  const sand = noiseTexture('#b98d5f', 0.35);
  sand.repeat.set(3, 3);
  const clay = new THREE.MeshStandardMaterial({ color: 0xc9a173, map: sand, roughness: 0.95 });
  const sideTex = noiseTexture('#9c6f45', 0.4); sideTex.repeat.set(4, 1);
  const clayside = new THREE.MeshStandardMaterial({ color: 0xa77a50, map: sideTex, roughness: 1 });
  // 台形の土俵 (四角錐台)
  const pg = new THREE.CylinderGeometry(PLAT_HALF * Math.SQRT2, (PLAT_HALF + 0.55) * Math.SQRT2, TOP, 4, 1);
  pg.rotateY(Math.PI / 4);
  const platform = new THREE.Mesh(pg, [clayside, clay, clayside]);
  platform.position.y = TOP / 2;
  platform.receiveShadow = true;
  scene.add(platform);
  // 上面 (砂を撒いた円)
  const top = new THREE.Mesh(new THREE.PlaneGeometry(PLAT_HALF * 2, PLAT_HALF * 2), clay);
  top.rotation.x = -Math.PI / 2; top.position.y = TOP + 0.002; top.receiveShadow = true;
  scene.add(top);
  const innerSand = new THREE.Mesh(new THREE.CircleGeometry(RING_R, 64),
    new THREE.MeshStandardMaterial({ color: 0xd8b585, map: sand, roughness: 1 }));
  innerSand.rotation.x = -Math.PI / 2; innerSand.position.y = TOP + 0.004; innerSand.receiveShadow = true;
  scene.add(innerSand);
  // 蛇の目 (外側の砂の帯)
  const janome = new THREE.Mesh(new THREE.RingGeometry(RING_R + 0.12, RING_R + 0.35, 64),
    new THREE.MeshStandardMaterial({ color: 0xe3c79c, roughness: 1 }));
  janome.rotation.x = -Math.PI / 2; janome.position.y = TOP + 0.005; janome.receiveShadow = true;
  scene.add(janome);

  // 俵 (勝負俵) - 徳俵の切れ目を4か所
  const straw = new THREE.MeshStandardMaterial({ color: 0xcdb27a, roughness: 0.9, map: noiseTexture('#cdb27a', 0.5, 256, 6000) });
  const segs = 4, gap = 0.16;
  for (let i = 0; i < segs; i++) {
    const a0 = i * Math.PI / 2 + Math.PI / 4 + gap / 2;
    const arc = Math.PI / 2 - gap;
    const tg = new THREE.TorusGeometry(RING_R + 0.06, 0.075, 10, 40, arc);
    const m = new THREE.Mesh(tg, straw);
    m.rotation.x = -Math.PI / 2; m.rotation.z = a0;
    m.position.y = TOP + 0.03; m.castShadow = true; m.receiveShadow = true;
    scene.add(m);
    // 徳俵 (少し外側にずらした俵)
    const am = a0 - gap / 2;
    const tk = new THREE.Mesh(new THREE.TorusGeometry(RING_R + 0.13, 0.075, 10, 8, gap + 0.1), straw);
    tk.rotation.x = -Math.PI / 2; tk.rotation.z = am - (gap + 0.1) / 2;
    tk.position.y = TOP + 0.03; tk.castShadow = true;
    scene.add(tk);
  }
  // 角俵 (外周)
  for (let i = 0; i < 4; i++) {
    const b = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, PLAT_HALF * 2 - 0.3, 10), straw);
    b.rotation.z = Math.PI / 2;
    const g = new THREE.Group(); g.add(b);
    g.rotation.y = i * Math.PI / 2;
    b.position.set(0, TOP + 0.03, PLAT_HALF - 0.2);
    scene.add(g);
  }
  // 仕切り線
  const white = new THREE.MeshStandardMaterial({ color: 0xf4f1ea, roughness: 0.7 });
  for (const sx of [-0.35, 0.35]) {
    const l = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.006, 0.9), white);
    l.position.set(sx, TOP + 0.007, 0); l.receiveShadow = true;
    scene.add(l);
  }

  // 床・升席の観客
  const floorMesh = new THREE.Mesh(new THREE.PlaneGeometry(80, 80),
    new THREE.MeshStandardMaterial({ color: 0x3a2818, roughness: 0.85 }));
  floorMesh.rotation.x = -Math.PI / 2; floorMesh.receiveShadow = true;
  scene.add(floorMesh);
  // 赤い座布団の溜席
  const cushion = new THREE.MeshStandardMaterial({ color: 0x8c2233, roughness: 0.9 });
  const capG = new THREE.CapsuleGeometry(0.2, 0.35, 4, 8);
  const headG = new THREE.SphereGeometry(0.13, 8, 6);
  const spots = [];
  for (let ring = 0; ring < 7; ring++) {
    const d = 5.2 + ring * 1.05;
    const step = 0.75;
    for (let s = -d; s <= d; s += step) {
      for (let side = 0; side < 4; side++) {
        if (Math.random() < 0.12) continue;
        let x, z;
        if (side === 0) { x = s; z = d; } else if (side === 1) { x = s; z = -d; } else if (side === 2) { x = d; z = s; } else { x = -d; z = s; }
        spots.push([x + (Math.random() - 0.5) * 0.15, ring * 0.32, z + (Math.random() - 0.5) * 0.15]);
      }
    }
  }
  const bodies = new THREE.InstancedMesh(capG, new THREE.MeshStandardMaterial({ roughness: 0.8 }), spots.length);
  const heads = new THREE.InstancedMesh(headG, new THREE.MeshStandardMaterial({ color: 0x2a1d16, roughness: 0.7 }), spots.length);
  const tiers = new THREE.Group();
  const m4 = new THREE.Matrix4(), col = new THREE.Color();
  const palette = [0x24324a, 0x3b3b3b, 0x6b2b2b, 0x8a7a5a, 0x2f4a3a, 0xd8d2c4, 0x4a3a5a, 0x1d1d1d];
  spots.forEach((p, i) => {
    m4.makeTranslation(p[0], p[1] + 0.45, p[2]);
    bodies.setMatrixAt(i, m4);
    bodies.setColorAt(i, col.setHex(palette[(Math.random() * palette.length) | 0]));
    m4.makeTranslation(p[0], p[1] + 0.98, p[2]);
    heads.setMatrixAt(i, m4);
  });
  tiers.add(bodies, heads);
  for (let ring = 0; ring < 7; ring++) {
    const d = 5.2 + ring * 1.05;
    for (let side = 0; side < 4; side++) {
      const t = new THREE.Mesh(new THREE.BoxGeometry(d * 2 + 1.05, ring * 0.32 + 0.12, 1.0), ring === 0 ? cushion : new THREE.MeshStandardMaterial({ color: 0x5a3a22, roughness: 0.9 }));
      const g = new THREE.Group(); g.rotation.y = side * Math.PI / 2;
      t.position.set(0, (ring * 0.32 + 0.12) / 2 - 0.01, d); t.receiveShadow = true;
      g.add(t); tiers.add(g);
    }
  }
  scene.add(tiers);

  // 吊り屋根 + 四房
  const roof = new THREE.Group();
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x2b2420, roughness: 0.6 });
  const r1 = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 5.6, 1.6, 4, 1), roofMat);
  r1.rotation.y = Math.PI / 4; r1.position.y = 9.4;
  const band = new THREE.Mesh(new THREE.CylinderGeometry(5.0, 5.0, 0.7, 4, 1, true),
    new THREE.MeshStandardMaterial({ color: 0x4b2a6b, roughness: 0.8, side: THREE.DoubleSide }));
  band.rotation.y = Math.PI / 4; band.position.y = 8.3;
  roof.add(r1, band);
  const fusa = [[0x2d5fb0, -1, -1], [0xb02d2d, 1, -1], [0xeeeeee, 1, 1], [0x111111, -1, 1]];
  for (const [c, sx, sz] of fusa) {
    const f = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.28, 1.4, 12), new THREE.MeshStandardMaterial({ color: c, roughness: 0.8 }));
    f.position.set(sx * 3.45, 7.25, sz * 3.45); roof.add(f);
  }
  scene.add(roof);

  // 照明
  scene.add(new THREE.HemisphereLight(0xfff1dd, 0x2a1b10, 0.55));
  const key = new THREE.SpotLight(0xfff3e0, 260, 30, Math.PI / 4.2, 0.45, 1.4);
  key.position.set(0.5, 12.5, 2.5); key.target.position.set(0, TOP, 0);
  key.castShadow = true; key.shadow.mapSize.set(2048, 2048); key.shadow.bias = -0.0004;
  key.shadow.camera.near = 4; key.shadow.camera.far = 20;
  scene.add(key, key.target);
  const fill = new THREE.DirectionalLight(0xdfe8ff, 0.6); fill.position.set(-6, 8, 10); scene.add(fill);
  const rim = new THREE.DirectionalLight(0xffd8a8, 0.45); rim.position.set(6, 6, -8); scene.add(rim);
  return { platform };
}

// 行司 (見た目のみ)
export function buildGyoji(scene) {
  const g = new THREE.Group();
  const robe = new THREE.MeshStandardMaterial({ color: 0x7a1f4a, roughness: 0.75 });
  const b = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.38, 1.15, 14), robe); b.position.y = 0.58; b.castShadow = true;
  const chest = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.22, 0.4, 14), robe); chest.position.y = 1.32; chest.castShadow = true;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.12, 14, 10), new THREE.MeshStandardMaterial({ color: 0xd9ae8a })); head.position.y = 1.65;
  const hat = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.22, 12), new THREE.MeshStandardMaterial({ color: 0x111111 })); hat.position.y = 1.83;
  const gunbai = new THREE.Group();
  const paddle = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.025, 20), new THREE.MeshStandardMaterial({ color: 0x1b1b1b, metalness: 0.3, roughness: 0.4 }));
  paddle.rotation.x = Math.PI / 2; paddle.position.y = 0.22;
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.25), new THREE.MeshStandardMaterial({ color: 0x6b4a2a }));
  gunbai.add(paddle, handle); gunbai.position.set(0.3, 1.3, 0.15); gunbai.rotation.z = -0.4;
  const tassel = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.04, 0.3), new THREE.MeshStandardMaterial({ color: 0x8a2be2 }));
  tassel.position.set(0.32, 1.05, 0.15);
  g.add(b, chest, head, hat, gunbai, tassel);
  scene.add(g);
  g.userData.gunbai = gunbai;
  return g;
}
