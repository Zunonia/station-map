// scene.js — 3D 모델 (설계안 v8). data.js의 좌표로 대지·건물·스튜디오를 세운다.
// 좌표 변환: 대지 (x 동, y 북, EL) → three (X = x − CX, Y = EL, Z = −(y − CY)).
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { ACCESSIBLE, WALKS as PWALKS } from './data.js';
import { OUTLINE, LEVELS, CATS, COLS, colSize, GIRDER, CORE_PARTS, EVV_LEVELS, RAMP, S1, S2, STACKERS, BAY, REC, YARD, FACADE, EL, seatsOf, stageSet, stalls, compacts, centroid, tierZ, PV, DOORS, ACCESS, ACC_FIX, DESK, deskList, NE_DESK, loungeSet, LOUNGE_PLANTERS } from './data.js';

const CX = 14, CY = 15;
const V = (x, y, el = 0) => new THREE.Vector3(x - CX, el, -(y - CY));
const R = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const lerp = (a, b, t) => a + (b - a) * t;
const ease = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

// ── 기하 도우미 ─────────────────────────────────────────────
// 세로 판: x0~x1 구간에서 아래·위 높이가 각각 직선으로 변한다 (경사 난간, 손스침)
function slopeGeo(x0, x1, y, t, b0, b1, t0, t1) {
  const sh = new THREE.Shape([[x0, b0], [x1, b1], [x1, t1], [x0, t0]].map(([x, e]) => new THREE.Vector2(x - CX, e)));
  return new THREE.ExtrudeGeometry(sh, { depth: t, bevelEnabled: false }).translate(0, 0, -(y - CY) - t / 2);
}
function prismGeo(poly, h, holes) {
  const s = new THREE.Shape();
  poly.forEach(([x, y], i) => (i ? s.lineTo(x - CX, y - CY) : s.moveTo(x - CX, y - CY)));
  s.closePath();
  (holes || []).forEach(hp => s.holes.push(new THREE.Path(hp.map(([x, y]) => new THREE.Vector2(x - CX, y - CY)))));
  const g = new THREE.ExtrudeGeometry(s, { depth: h, bevelEnabled: false });
  g.rotateX(-Math.PI / 2); // 도형 y → −Z(북), 돌출 → +Y(위)
  return g;
}
// (y, EL) 단면을 x 방향으로 뽑는다.
function profileGeo(profile, x0, x1) {
  const s = new THREE.Shape();
  profile.forEach(([y, el], i) => (i ? s.lineTo(y - CY, el) : s.moveTo(y - CY, el)));
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: x1 - x0, bevelEnabled: false });
  g.rotateY(Math.PI / 2); // (u, v, w) → (w, v, −u)
  g.translate(x0 - CX, 0, 0);
  return g;
}
// a→b 선분 위의 벽. off = 진행 방향 오른쪽(반시계 외곽선의 바깥)으로 밀기.
function wallGeo(a, b, el0, el1, t, off = 0) {
  const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy);
  const g = new THREE.BoxGeometry(L, el1 - el0, t);
  const mx = (a[0] + b[0]) / 2 + (dy / L) * off, my = (a[1] + b[1]) / 2 + (-dx / L) * off;
  g.rotateY(Math.atan2(dy, dx));
  g.translate(mx - CX, (el0 + el1) / 2, -(my - CY));
  return g;
}
function boxGeo(x0, y0, x1, y1, el0, el1) {
  const g = new THREE.BoxGeometry(x1 - x0, el1 - el0, y1 - y0);
  g.translate((x0 + x1) / 2 - CX, (el0 + el1) / 2, -((y0 + y1) / 2 - CY));
  return g;
}
const distSeg = (p, a, b) => {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
};
const onOutline = (a, b, outline) =>
  outline.some((p, i) => {
    const q = outline[(i + 1) % outline.length];
    return distSeg(a, p, q) < 0.02 && distSeg(b, p, q) < 0.02;
  });

export function createViewer(host, hooks = {}) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const state = { view: 'aerial', floor: null, night: false, s2mode: 'seat', sectionY: 21.5, labels: true };

  // ── 렌더러 ────────────────────────────────────────────────
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  host.appendChild(renderer.domElement);
  const labelR = new CSS2DRenderer();
  labelR.domElement.className = 'label-layer';
  host.appendChild(labelR.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xcfe0ee);
  scene.fog = new THREE.Fog(0xcfe0ee, 150, 560);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

  const camera = new THREE.PerspectiveCamera(38, 1.6, 0.15, 900);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.maxPolarAngle = Math.PI * 0.497;
  controls.addEventListener('start', () => (tween = null));

  const rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 });
  const composer = new EffectComposer(renderer, rt);
  composer.addPass(new RenderPass(scene, camera));
  // 모서리 음영(주변광 차폐). 스튜디오 1 상세 실내에서만 켠다. 유리·빛줄기 같은 투명한 것은 깊이 계산에서 뺀다.
  const gtao = new GTAOPass(scene, camera, 4, 4, undefined, { radius: 0.45, distanceExponent: 1.4, thickness: 1.2, scale: 1.25, samples: 16 }, { lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 12 });
  gtao.enabled = false;
  gtao.blendIntensity = 0.9;
  {
    let list = null;
    const ov = gtao.overrideVisibility.bind(gtao), rv = gtao.restoreVisibility.bind(gtao);
    gtao.overrideVisibility = () => {
      ov();
      list ||= (() => { const l = []; scene.traverse(o => { if (o.isMesh && o.material && o.material.transparent) l.push(o); }); return l; })();
      list.forEach(o => { o.userData.aoVis = o.visible; o.visible = false; });
    };
    gtao.restoreVisibility = () => { rv(); list.forEach(o => (o.visible = o.userData.aoVis)); };
  }
  composer.addPass(gtao);
  const bloom = new UnrealBloomPass(new THREE.Vector2(4, 4), 0, 0.55, 0.82);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  const hemi = new THREE.HemisphereLight(0xeaf3ff, 0x8d8676, 1.0);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff1dc, 2.8);
  sun.position.copy(V(78, 58, 62));
  sun.target.position.copy(V(14, 15, 8));
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -62, right: 62, top: 62, bottom: -62, near: 10, far: 220 });
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.05;
  scene.add(sun, sun.target);

  // ── 재질 ──────────────────────────────────────────────────
  const mats = [];   // 환경 반사 세기를 낮밤에 따라 바꿀 재질
  const glows = [];  // { m, day, night } 발광 세기
  const M = (color, o = {}) => {
    const m = new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0, ...o });
    mats.push(m);
    return m;
  };
  const G = (color, day, night, o = {}) => {
    const { base = 0x111111, ...rest } = o;
    const m = M(base, { emissive: color, emissiveIntensity: day, ...rest });
    glows.push({ m, day, night });
    return m;
  };
  const mGround = M(0xcbc8c0, { side: THREE.DoubleSide });
  const mAsphalt = M(0x4b4e54, { roughness: 0.95 });
  const mBusLane = M(0x8b3d35, { roughness: 0.95 });
  const mPave = M(0xb9b5ab);
  const mSlab = M(0xdedbd3, { side: THREE.DoubleSide });
  const mWall = M(0xf0eee9, { side: THREE.DoubleSide });
  const mWallDark = M(0x30343b, { side: THREE.DoubleSide });
  const mPerim = M(0x3a3e45);
  const mPanelLight = M(0xd8d5cd, { roughness: 0.7 });
  const mSteel = M(0xf4f4f1, { roughness: 0.4, metalness: 0.3 });
  const mDarkMetal = M(0x17191c, { roughness: 0.5, metalness: 0.6 });
  const mStage = M(0x1a1b1e, { roughness: 0.55 });
  const mSeat = M(0x7a2a28, { roughness: 0.8 });
  const mWood = M(0xb48a5a, { roughness: 0.7 });
  const mGreen = M(0x6fa35c);
  const mCtx = M(0xbfc3c7, { roughness: 0.9 });
  const mGlass = new THREE.MeshStandardMaterial({ color: 0x9cc3d6, transparent: true, opacity: 0.26, roughness: 0.04, metalness: 0.15, depthWrite: false, side: THREE.DoubleSide });
  const mGlassClear = new THREE.MeshStandardMaterial({ color: 0xcfe6ee, transparent: true, opacity: 0.1, roughness: 0.02, metalness: 0.1, depthWrite: false, side: THREE.DoubleSide });
  const mGlassDark = new THREE.MeshStandardMaterial({ color: 0x4f6672, transparent: true, opacity: 0.5, roughness: 0.04, metalness: 0.3, depthWrite: false, side: THREE.DoubleSide });
  mats.push(mGlass, mGlassClear, mGlassDark);
  const mRed = G(0xff2a22, 0.5, 2.6, { base: 0x5a0f0c });
  const mWarm = G(0xffdcae, 0.0, 1.0, { base: 0x2a2a2a });
  const mLamp = G(0xffe9c4, 0.0, 3.0, { base: 0x444444 });
  // 외피 재질: 줄눈이 보이는 짙은 금속 패널(3.0 × 1.2m)과 노출 콘크리트(2.0 × 1.2m), 흰 프레임, 불투명 스팬드럴 유리
  const ceilTex = (cols, rows, rgb, joint, vary, ties) => {
    const c = document.createElement('canvas');
    c.width = c.height = 512;
    const x = c.getContext('2d'), pw = 512 / cols, ph = 512 / rows;
    for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
      const k = 1 + vary * (((i * 7 + j * 13) % 5) / 2 - 1);   // 판마다 조금 다른 밝기
      x.fillStyle = `rgb(${rgb.map(v => Math.round(v * k)).join(',')})`;
      x.fillRect(i * pw, j * ph, pw, ph);
      if (ties) {
        x.fillStyle = joint;
        [[0.2, 0.3], [0.8, 0.3], [0.2, 0.7], [0.8, 0.7]].forEach(([u, v]) => { x.beginPath(); x.arc((i + u) * pw, (j + v) * ph, 2.4, 0, 7); x.fill(); });
      }
    }
    x.strokeStyle = joint; x.lineWidth = 3;
    for (let i = 0; i <= cols; i++) { x.beginPath(); x.moveTo(i * pw, 0); x.lineTo(i * pw, 512); x.stroke(); }
    for (let j = 0; j <= rows; j++) { x.beginPath(); x.moveTo(0, j * ph); x.lineTo(512, j * ph); x.stroke(); }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
    return t;
  };
  const mClad = M(0xffffff, { map: ceilTex(2, 4, [98, 101, 107], '#1c1e22', 0.045), roughness: 0.6, metalness: 0.15 });
  const mConc = M(0xffffff, { map: ceilTex(3, 4, [188, 185, 177], '#8c8982', 0.035, true), roughness: 0.95 });
  const mFrame = M(0xfafaf7, { roughness: 0.55 });
  const mSpandrel = M(0x1b2530, { roughness: 0.1, metalness: 0.55 });
  const catMat = Object.fromEntries(Object.entries(CATS).map(([k, c]) => [k, M(c.color, { roughness: 0.9 })]));

  const mesh = (geo, mat, o = {}) => {
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = o.cast ?? true;
    m.receiveShadow = o.recv ?? true;
    return m;
  };
  const glass = (geo, mat = mGlass) => mesh(geo, mat, { cast: false, recv: false });

  const world = new THREE.Group();
  scene.add(world);
  const terrain = new THREE.Group(), context = new THREE.Group(), facade = new THREE.Group(), building = new THREE.Group();
  world.add(terrain, context, facade, building);
  const neighbors = new THREE.Group();   // 주변 건물 덩어리만 따로 묶어 켜고 끈다 (도로·가로수·사람은 남긴다)
  context.add(neighbors);

  // ── 지형과 주변 ───────────────────────────────────────────
  const eastEL = y => (y >= 27.6 ? 0 : y >= 23.9 ? lerp(1, 0, (y - 23.9) / 3.7) : y >= 5.4 ? lerp(5.5, 1, (y - 5.4) / 18.5) : 5.5);
  {
    const D = -22;
    const n = mesh(prismGeo([[-46, 27.6], [23.05, 27.6], [27.7, 23.45], [27.7, 104], [-46, 104]], -D), mGround, { cast: false });
    n.position.y = D;
    const s = mesh(prismGeo([[-46, -56], [27.7, -56], [27.7, 6.2], [25, 3.6], [1, 2], [-46, 2]], 5.5 - D), mGround, { cast: false });
    s.position.y = D;
    const w = mesh(profileGeo([[2, D], [27.6, D], [27.6, 0], [2, 5.5]], -46, 1), mGround, { cast: false });
    const prof = [[-56, D], [104, D], [104, 0], [27.6, 0], [23.9, 1], [5.4, 5.5], [-56, 5.5]];
    const e1 = mesh(profileGeo(prof, 27.7, 31.4), mPave, { cast: false });
    const e2 = mesh(profileGeo(prof, 31.4, 51.4), mAsphalt, { cast: false });
    const e3 = mesh(profileGeo(prof, 51.4, 82), mGround, { cast: false });
    terrain.add(n, s, w, e1, e2, e3);
    // 지상 조경 띠: 서쪽과 동쪽 대지 경계를 따라 땅의 경사(남쪽 +5.5m → 신촌로 0m)를 그대로 따른다
    const westEL = y => (y <= 2 ? 5.5 : lerp(5.5, 0, (y - 2) / 25.6));
    const band = (y0, y1, xa, xb, el) => {
      const pos = [], idx = [], N = Math.ceil((y1 - y0) / 0.5);
      for (let i = 0; i <= N; i++) { const y = y0 + ((y1 - y0) * i) / N, h = el(y) + 0.1; [xa(y), xb(y)].forEach(x => pos.push(x - CX, h, -(y - CY))); }
      for (let i = 0; i < N; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
      const q = new THREE.BufferGeometry();
      q.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); q.setIndex(idx); q.computeVertexNormals();
      return q;
    };
    const mBank = M(0x6fa35c, { side: THREE.DoubleSide, roughness: 1 });
    terrain.add(mesh(band(0.5, 27.6, y => -0.4 * y / 29.2, () => 1.0, westEL), mBank, { cast: false }));
    terrain.add(mesh(band(3.75, 23.45, () => 27.7, y => (y < 5.4 ? 27.7 + ((y - 3.75) * 1.7) / 1.65 : 29.4 - 0.0378 * (y - 5.4)), eastEL), mBank, { cast: false }));
    // 신촌로: 차도, 중앙 버스 전용 차로, 차선
    terrain.add(mesh(boxGeo(-46, 34, 31.4, 62, 0, 0.03), mAsphalt, { cast: false }));
    terrain.add(mesh(boxGeo(-46, 45, 82, 51, 0.03, 0.05), mBusLane, { cast: false }));
    const lines = [];
    for (let x = -44; x < 80; x += 6) [38, 41.5, 54.5, 58].forEach(y => lines.push(boxGeo(x, y - 0.07, x + 3, y + 0.07, 0.04, 0.06)));
    terrain.add(mesh(mergeGeometries(lines), M(0xe8e6df), { cast: false }));
    // 남쪽 이면도로
    terrain.add(mesh(boxGeo(-46, -9, 31.4, 0.2, 5.5, 5.53), mAsphalt, { cast: false }));
    // 지하철 2호선 (추정 위치) — 단면 보기에서만 드러난다
    terrain.add(mesh(boxGeo(-46, 41, 82, 51, -17, -10.5), M(0x7d8087, { side: THREE.DoubleSide }), { cast: false }));

    // 주변 건물 (창 불빛 텍스처 공유)
    const cv = document.createElement('canvas');
    cv.width = 128; cv.height = 256;
    const cx = cv.getContext('2d');
    cx.fillStyle = '#000'; cx.fillRect(0, 0, 128, 256);
    let sd = 11;
    const rnd = () => ((sd = (sd * 16807) % 2147483647) / 2147483647);
    for (let j = 0; j < 32; j++) for (let i = 0; i < 12; i++) {
      if (rnd() < 0.45) continue;
      cx.fillStyle = rnd() < 0.7 ? '#ffd9a0' : '#cfe4ff';
      cx.globalAlpha = 0.35 + rnd() * 0.65;
      cx.fillRect(4 + i * 10.2, 4 + j * 7.9, 6.5, 4.6);
    }
    const winTex = new THREE.CanvasTexture(cv);
    winTex.colorSpace = THREE.SRGBColorSpace;
    const mCtxWin = M(0xb8bcc1, { emissive: 0xffffff, emissiveMap: winTex, emissiveIntensity: 0 });
    glows.push({ m: mCtxWin, day: 0, night: 0.75 });
    const blocks = [
      // 신촌로 건너편
      [-40, 67, -22, 86, 0, 22], [-19, 67, -2, 84, 0, 34], [1, 68, 16, 82, 0, 16], [19, 67, 38, 88, 0, 46], [42, 68, 58, 84, 0, 26], [62, 67, 80, 90, 0, 38],
      // 동쪽 도로 건너편
      [55, 30, 72, 60, 0.5, 18], [55, 8, 70, 26, 3, 24], [56, -22, 74, 2, 5.5, 14],
      // 남쪽 도로 건너편 (아파트)
      [-38, -40, -20, -16, 5.5, 62], [-12, -44, 6, -18, 5.5, 74], [14, -40, 30, -16, 5.5, 58],
      // 서쪽 인접 대지
      [-24, 5, -3, 24, 2.6, 11], [-9, 9, -4.5, 13.5, 2.6, 19],
      [-44, 4, -28, 26, 2.6, 15], [-44, 30, -30, 50, 0, 9],
    ];
    blocks.forEach(([x0, y0, x1, y1, base, h], i) => {
      const b = mesh(boxGeo(x0, y0, x1, y1, base - 3, base + h), h > 13 ? mCtxWin : mCtx);
      neighbors.add(b);
    });
    // 가로수, 가로등
    const trunks = [], crowns = [], poles = [], heads = [];
    const tree = (x, y, el, s = 1) => {
      const t = new THREE.CylinderGeometry(0.14, 0.18, 3.2 * s, 6); t.translate(x - CX, el + 1.6 * s, -(y - CY)); trunks.push(t);
      const c = new THREE.IcosahedronGeometry(2.0 * s, 1); c.scale(1, 1.15, 1); c.translate(x - CX, el + 4.6 * s, -(y - CY)); crowns.push(c);
    };
    [-34, -26, -18, -10, -3, 21.5, 36, 46, 58, 70].forEach(x => tree(x, 32.6, 0));
    [-30, -14, 2, 18, 34, 50, 66].forEach(x => tree(x, 63.6, 0, 1.1));
    [1, 9, 17].forEach(y => tree(30.2, y, eastEL(y), 0.8));
    [-30, -20, 34].forEach(x => tree(x, -10.6, 5.5, 0.9));
    context.add(mesh(mergeGeometries(trunks), M(0x5b4a3a)), mesh(mergeGeometries(crowns), M(0x5f8f52, { flatShading: true })));
    [-36, -20, -4, 26, 42, 58, 74].forEach(x => {
      poles.push(boxGeo(x - 0.06, 33.2, x + 0.06, 33.32, 0, 7), boxGeo(x - 0.06, 33.2, x + 0.06, 35.2, 6.9, 7));
      heads.push(boxGeo(x - 0.18, 34.6, x + 0.18, 35.3, 6.82, 6.9));
    });
    context.add(mesh(mergeGeometries(poles), mDarkMetal), mesh(mergeGeometries(heads), mLamp, { cast: false }));
  }

  // ── 차량 모형 ─────────────────────────────────────────────
  // 옆모습 윤곽을 차폭만큼 밀어내 차체를 만들고(모서리는 둥글게), 유리 캐빈·지붕·바퀴·등을 따로 얹는다.
  // 앞이 +X, 위가 +Y, 차폭이 Z. kind: sedan(4.5m) · suv(4.6m) · compact(3.5m 경형) · bus(11m)
  const mCarGlass = M(0x10161d, { roughness: 0.08, metalness: 0.6 }), mTire = M(0x0d0d0e, { roughness: 0.9 }), mHub = M(0xb9bcc0, { roughness: 0.3, metalness: 0.9 }), mTrim = M(0x15171a, { roughness: 0.6 });
  const mHead = G(0xfff3d6, 0.25, 4, { base: 0x888888 }), mTail = G(0xff2b1c, 0.25, 3, { base: 0x551111 }), mBusWin = G(0xfff0d0, 0, 0.9, { base: 0x1b2430 });
  const carParts = (() => {
    const ext = (pts, w, bevel = 0.05) => {
      const sh = new THREE.Shape();
      pts.forEach(([x, y], i) => (i ? sh.lineTo(x, y) : sh.moveTo(x, y)));
      const q = new THREE.ExtrudeGeometry(sh, { depth: w - bevel * 2, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2, curveSegments: 10 });
      q.translate(0, 0, -(w - bevel * 2) / 2);
      return q;
    };
    const cyl = (r, w, x, y, z, seg = 18) => { const q = new THREE.CylinderGeometry(r, r, w, seg); q.rotateX(Math.PI / 2); q.translate(x, y, z); return q; };
    const B = (w, h, d, x, y, z) => { const q = new THREE.BoxGeometry(w, h, d); q.translate(x, y, z); return q; };
    const strip = q => { const o = q.index ? q.toNonIndexed() : q; o.deleteAttribute('uv'); return o; };
    const join = list => mergeGeometries(list.map(strip));
    const car = (L, W, H, o) => {
      const f = L / 2, r = -L / 2, belt = H * 0.66, wr = o.wr, ax = L * 0.31, ay = wr;   // 바퀴 축
      // 차체 아랫부분: 범퍼, 보닛, 트렁크, 바퀴집
      const R0 = wr + 0.07, arch = cx => Array.from({ length: 9 }, (_, i) => [cx + R0 * Math.cos((Math.PI * i) / 8), ay + R0 * Math.sin((Math.PI * i) / 8)]);   // 앞에서 뒤로 넘어가는 반원
      const low = [[r + 0.08, 0.24], [r, 0.5], [r + 0.03, belt - 0.08], [r + o.trunk, belt], [f - o.hood, belt], [f - 0.3, belt - 0.14], [f - 0.02, belt - 0.32], [f, 0.42], [f - 0.1, 0.24],
        [ax + R0, 0.24], ...arch(ax), [ax - R0, 0.24], [-ax + R0, 0.24], ...arch(-ax), [-ax - R0, 0.24]];
      const body = ext(low, W, 0.06);
      // 캐빈(유리)과 지붕
      const c0 = r + o.trunk + 0.02, c3 = f - o.hood - 0.02, c1 = c0 + o.rearRake, c2 = c3 - o.frontRake;
      const glass = ext([[c0, belt - 0.02], [c1, H - 0.05], [c2, H - 0.05], [c3, belt - 0.02]], W - 0.22, 0.03);
      const roof = ext([[c1 - 0.04, H - 0.08], [c1 + 0.05, H], [c2 - 0.05, H], [c2 + 0.04, H - 0.08]], W - 0.2, 0.03);
      const pillars = [c1 + (c2 - c1) * 0.5].map(x => B(0.09, H - belt - 0.02, W - 0.17, x, (H + belt) / 2 - 0.03, 0));
      const tires = [], hubs = [], lamps = [], tails = [], trim = [];
      [ax, -ax].forEach(x => [1, -1].forEach(s => { tires.push(cyl(wr, 0.22, x, ay, s * (W / 2 - 0.12))); hubs.push(cyl(wr * 0.58, 0.03, x, ay, s * (W / 2 - 0.005))); }));
      [1, -1].forEach(s => {
        lamps.push(B(0.06, 0.12, 0.42, f - 0.03, belt - 0.26, s * (W / 2 - 0.32)));
        tails.push(B(0.06, 0.13, 0.46, r + 0.02, belt - 0.2, s * (W / 2 - 0.3)));
        trim.push(B(0.09, 0.07, 0.16, c3 - 0.12, belt + 0.06, s * (W / 2 + 0.03)));   // 거울
      });
      trim.push(B(0.05, 0.14, W * 0.5, f - 0.01, 0.52, 0), B(0.05, 0.1, 0.5, r + 0.01, 0.6, 0));   // 그릴, 뒤 번호판
      return { paint: join([body, roof, ...pillars]), glass: join([glass]), tire: join(tires), hub: join(hubs), head: join(lamps), tail: join(tails), trim: join(trim), L, W, H };
    };
    const bus = () => {
      const L = 11, W = 2.5, H = 3.1, f = L / 2, wr = 0.5, tires = [], hubs = [], win = [], lamps = [], tails = [], trim = [];
      const body = new RoundedBoxGeometry(L, H - 0.35, W, 3, 0.18); body.translate(0, (H - 0.35) / 2 + 0.35, 0);
      [3.3, -3.0].forEach(x => [1, -1].forEach(s => { tires.push(cyl(wr, 0.3, x, wr, s * (W / 2 - 0.16))); hubs.push(cyl(wr * 0.55, 0.03, x, wr, s * (W / 2 - 0.005))); }));
      [1, -1].forEach(s => {
        win.push(B(L - 1.6, 0.95, 0.03, -0.2, 2.05, s * (W / 2 + 0.005)));
        lamps.push(B(0.05, 0.16, 0.4, f + 0.005, 0.75, s * 0.85));
        tails.push(B(0.05, 0.3, 0.2, -f - 0.005, 1.0, s * 0.95));
        trim.push(B(1.1, 1.9, 0.03, 3.9, 1.45, s * (W / 2 + 0.006)), B(1.1, 1.9, 0.03, -0.6, 1.45, s * (W / 2 + 0.006)));   // 문
        trim.push(B(0.12, 0.3, 0.2, f - 0.05, 2.3, s * (W / 2 + 0.14)));   // 거울
      });
      win.push(B(0.03, 1.35, W - 0.3, f + 0.005, 1.9, 0), B(0.03, 0.8, W - 0.5, -f - 0.005, 2.15, 0));
      trim.push(B(L - 0.3, 0.12, W + 0.02, 0, 0.42, 0), B(1.6, 0.25, 1.4, -1, H + 0.1, 0));   // 아래 띠, 지붕 가스통 덮개
      return { paint: join([body]), glass: join(win), tire: join(tires), hub: join(hubs), head: join(lamps), tail: join(tails), trim: join(trim), L, W, H, lit: join([B(0.03, 0.26, 1.5, f + 0.012, 2.8, 0)]) };
    };
    return {
      sedan: car(4.5, 1.82, 1.44, { wr: 0.33, trunk: 0.5, hood: 1.15, rearRake: 0.62, frontRake: 0.75 }),
      suv: car(4.6, 1.88, 1.68, { wr: 0.37, trunk: 0.12, hood: 1.1, rearRake: 0.32, frontRake: 0.62 }),
      compact: car(3.5, 1.56, 1.52, { wr: 0.29, trunk: 0.06, hood: 0.72, rearRake: 0.22, frontRake: 0.5 }),
      bus: bus(),
    };
  })();
  const CAR_MATS = [['glass', mCarGlass], ['tire', mTire], ['hub', mHub], ['head', mHead], ['tail', mTail], ['trim', mTrim]];
  // 움직이는 차 한 대
  const carGroup = (kind, color) => {
    const P = carParts[kind], g = new THREE.Group();
    g.add(mesh(P.paint, M(color, { roughness: 0.35, metalness: 0.35 })));
    CAR_MATS.forEach(([k, m]) => g.add(mesh(P[k], k === 'glass' && kind === 'bus' ? mBusWin : m, { cast: false })));
    if (P.lit) g.add(mesh(P.lit, mLamp, { cast: false }));
    return g;
  };
  // 주차된 차 여러 대 (같은 차종을 한 번에 그린다). list: [{ x, y, z, rot, color }]
  const carPark = (kind, list, parent) => {
    if (!list.length) return;
    const P = carParts[kind], mPaint = M(0xffffff, { roughness: 0.35, metalness: 0.35 });
    [['paint', mPaint], ...CAR_MATS].forEach(([k, m]) => {
      const im = new THREE.InstancedMesh(P[k], m, list.length);
      list.forEach((p, i) => {
        tmpO.position.copy(V(p.x, p.y, p.z));
        tmpO.rotation.set(0, p.rot || 0, 0);
        tmpO.scale.setScalar(1);
        tmpO.updateMatrix();
        im.setMatrixAt(i, tmpO.matrix);
        if (k === 'paint') im.setColorAt(i, tmpC.setHex(p.color));
      });
      im.castShadow = k === 'paint';
      im.receiveShadow = true;
      parent.add(im);
    });
  };

  // 차량 (신촌로)
  const vehicles = [];
  {
    const spec = [
      ['bus', 0x2b5fb5, 47, 1, -30], ['bus', 0x3f9a52, 49.1, -1, 40], ['bus', 0x2b5fb5, 47, 1, 34],
      ['car', 0xe7e7e2, 36.3, 1, -8], ['car', 0x22252a, 39.8, 1, 26], ['car', 0x9a2e2a, 36.3, 1, 55], ['car', 0xcfd3d6, 39.8, 1, -34],
      ['car', 0x2a3f5c, 56.3, -1, 12], ['car', 0xe7e7e2, 59.8, -1, -22], ['car', 0x55585c, 56.3, -1, 60], ['car', 0xd9b23a, 59.8, -1, 44],
    ];
    spec.forEach(([kind, color, y, dir, x], n) => {
      const g = carGroup(kind === 'bus' ? 'bus' : n % 3 === 2 ? 'suv' : 'sedan', color);
      g.rotation.y = dir > 0 ? 0 : Math.PI;
      g.position.copy(V(x, y, 0.04));
      g.userData = { dir, speed: (kind === 'bus' ? 6.5 : 9) + Math.abs(x % 3) };
      context.add(g);
      vehicles.push(g);
    });
  }

  // ── 사람과 의자 ───────────────────────────────────────────
  // 머리·몸통·팔·다리를 따로 빚은 저폴리 인체. 윗옷, 아랫도리, 피부, 머리카락을 나눠 색을 준다. 앞 = +Z.
  const tmpO = new THREE.Object3D(), tmpC = new THREE.Color();
  const P3 = (g, x, y, z, rx, rz) => { if (rx) g.rotateX(rx); if (rz) g.rotateZ(rz); g.translate(x, y, z); return g; };
  const cyl = (rt, rb, len, x, y, z, rx, rz) => P3(new THREE.CylinderGeometry(rt, rb, len, 12), x, y, z, rx, rz);
  const bx = (w, hh, d, x, y, z, rx) => P3(new THREE.BoxGeometry(w, hh, d), x, y, z, rx);
  const sph = (r, x, y, z, sy = 1) => { const g = new THREE.SphereGeometry(r, 16, 12); g.scale(1, sy, 1); g.translate(x, y, z); return g; };
  const cap = (x, y, z) => { const g = new THREE.SphereGeometry(0.124, 16, 8, 0, Math.PI * 2, 0, Math.PI * 0.58); g.scale(1, 1.12, 1.04); g.translate(x, y, z); return g; };
  // 몸통: 어깨가 넓고 허리가 들어간 둥근 윤곽을 돌려 만든다
  const torso = (y, z, rx) => {
    const g = new THREE.LatheGeometry([[0.001, -0.27], [0.15, -0.26], [0.165, -0.18], [0.15, -0.04], [0.165, 0.1], [0.195, 0.19], [0.17, 0.245], [0.07, 0.27], [0.001, 0.275]].map(([r, h]) => new THREE.Vector2(r, h)), 14);
    g.scale(1, 1, 0.62);
    return P3(g, 0, y, z, rx);
  };
  const both = fn => [fn(1), fn(-1)];
  const HUMAN = {
    stand: {
      top: mergeGeometries([torso(1.25, 0), ...both(s => sph(0.07, s * 0.2, 1.46, 0)), ...both(s => cyl(0.05, 0.042, 0.56, s * 0.245, 1.19, 0, 0, s * 0.07))]),
      bottom: mergeGeometries([bx(0.33, 0.2, 0.2, 0, 0.93, 0), ...both(s => cyl(0.075, 0.055, 0.84, s * 0.09, 0.46, 0)), ...both(s => bx(0.09, 0.07, 0.25, s * 0.09, 0.035, 0.05))]),
      skin: mergeGeometries([sph(0.112, 0, 1.66, 0.005, 1.15), cyl(0.045, 0.05, 0.1, 0, 1.54, 0), ...both(s => sph(0.048, s * 0.265, 0.89, 0.01))]),
      hair: cap(0, 1.675, -0.012),
    },
    sit: {
      top: mergeGeometries([torso(0.82, -0.03, -0.07), ...both(s => sph(0.07, s * 0.2, 1.03, -0.05)), ...both(s => cyl(0.05, 0.045, 0.3, s * 0.24, 0.89, -0.02, 0.18)), ...both(s => cyl(0.042, 0.04, 0.3, s * 0.225, 0.71, 0.14, -1.25)), ...both(s => sph(0.05, s * 0.232, 0.752, -0.03))]),
      bottom: mergeGeometries([bx(0.33, 0.17, 0.24, 0, 0.53, 0), ...both(s => cyl(0.065, 0.075, 0.44, s * 0.09, 0.53, 0.24, Math.PI / 2)), ...both(s => cyl(0.06, 0.05, 0.46, s * 0.09, 0.27, 0.46)), ...both(s => bx(0.09, 0.07, 0.25, s * 0.09, 0.035, 0.52))]),
      skin: mergeGeometries([sph(0.112, 0, 1.24, -0.04, 1.15), cyl(0.045, 0.05, 0.1, 0, 1.12, -0.045), ...both(s => sph(0.048, s * 0.21, 0.65, 0.29))]),
      hair: cap(0, 1.255, -0.057),
    },
  };
  const PAL = {
    top: [0x2f3640, 0x576574, 0x8395a7, 0xc8d6e5, 0x7f5539, 0x9c6644, 0x3d405b, 0x81b29a, 0xe07a5f, 0xf2cc8f, 0x4a4e69, 0xb5838d, 0x386fa4, 0xd9d2c5],
    bottom: [0x23262d, 0x2f3640, 0x3b4252, 0x4a4e69, 0x54433a, 0x1f2a44, 0x6b7280],
    skin: [0xf1c9a5, 0xe3b48c, 0xd29c74, 0xf6d7b8],
    hair: [0x1c1a19, 0x2b2320, 0x3a2d26, 0x15161a, 0x5a4634],
  };
  const mFig = M(0xffffff, { roughness: 0.85 });
  const face = p => Math.atan2(p.dx ?? 0, -(p.dy ?? -1)); // 모델 방향(dx 동, dy 북) → Y축 회전
  // list: [{ x, y, z, dx, dy, seated, h, color }] — z는 그룹 기준 높이
  function people(list, parent) {
    const out = [];
    [['stand', p => !p.seated], ['sit', p => p.seated]].forEach(([pose, pred]) => {
      const ls = list.filter(pred);
      if (!ls.length) return;
      ['top', 'bottom', 'skin', 'hair'].forEach((k, pi) => {
        const im = new THREE.InstancedMesh(HUMAN[pose][k], mFig, ls.length);
        ls.forEach((p, i) => {
          tmpO.position.copy(V(p.x, p.y, p.z || 0));
          tmpO.rotation.set(0, face(p), 0);
          tmpO.scale.setScalar((p.h || 1.7) / 1.81);   // 모형 원본의 머리끝이 1.81이므로, h가 곧 머리끝 높이가 되게 맞춘다
          tmpO.updateMatrix();
          im.setMatrixAt(i, tmpO.matrix);
          const seed = Math.abs(Math.floor(p.x * 31 + p.y * 17 + i * 7)) + pi * 3;
          im.setColorAt(i, tmpC.setHex(k === 'top' && p.color ? p.color : PAL[k][seed % PAL[k].length]));
        });
        im.castShadow = true;
        parent.add(im);
        out.push(im);
      });
    });
    return out;
  }
  const seatGeo = mergeGeometries([bx(0.48, 0.07, 0.46, 0, 0.43, 0), bx(0.48, 0.52, 0.07, 0, 0.72, -0.22), bx(0.1, 0.4, 0.34, 0, 0.2, -0.02)]);
  // 가구는 모서리를 둥글린 실제 형태로 만든다 (앞이 +Z)
  const rbx = (w, h, d, x, y, z, r = 0.03, tilt = 0) => { const q = new RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2.1, h / 2.1, d / 2.1)); if (tilt) q.rotateX(tilt); q.translate(x, y, z); return q; };
  const cylY = (r0, r1, h, x, y, z, seg = 10) => { const q = new THREE.CylinderGeometry(r0, r1, h, seg); q.translate(x, y, z); return q; };
  // 의자: 쿠션 좌판, 뒤로 살짝 기운 등받이, 등받이 기둥, 아래로 가늘어지는 다리 4개와 가로대
  const mergeNI = list => mergeGeometries(list.map(q => (q.index ? q.toNonIndexed() : q)));   // 둥근 상자는 색인이 없어 맞춰서 합친다
  const chairGeo = mergeNI([
    rbx(0.46, 0.07, 0.44, 0, 0.45, 0.01, 0.03), rbx(0.44, 0.3, 0.045, 0, 0.8, -0.235, 0.02, -0.14),
    ...both(s => cylY(0.014, 0.014, 0.3, s * 0.18, 0.58, -0.215, 6)),
    ...[[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([a, b]) => cylY(0.02, 0.013, 0.42, a * 0.19, 0.21, b * 0.18, 6)),
    ...both(s => bx(0.02, 0.02, 0.34, s * 0.19, 0.16, 0)),
  ]);
  // 1인 소파: 받침, 좌판 쿠션, 기운 등 쿠션, 팔걸이, 짧은 다리
  const sofaGeo = mergeNI([
    rbx(0.72, 0.14, 0.66, 0, 0.19, 0, 0.04), rbx(0.52, 0.14, 0.52, 0, 0.33, 0.05, 0.06), rbx(0.52, 0.42, 0.15, 0, 0.6, -0.24, 0.06, -0.16),
    ...both(s => rbx(0.11, 0.38, 0.66, s * 0.315, 0.38, 0, 0.05)),
    ...[[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([a, b]) => cylY(0.02, 0.015, 0.12, a * 0.3, 0.06, b * 0.27, 6)),
  ]);
  function furn(geo, mat, list, parent) {
    const im = new THREE.InstancedMesh(geo, mat, Math.max(1, list.length));
    list.forEach((p, i) => {
      tmpO.position.copy(V(p.x, p.y, p.z || 0));
      tmpO.rotation.set(0, face(p), 0);
      tmpO.scale.setScalar(1);
      tmpO.updateMatrix();
      im.setMatrixAt(i, tmpO.matrix);
    });
    im.count = list.length;
    im.castShadow = true;
    im.receiveShadow = true;
    parent.add(im);
    return im;
  }
  let sd = 5;
  const rnd = () => ((sd = (sd * 16807) % 2147483647) / 2147483647);

  // 랜턴 앞 보도의 사람들
  {
    const list = [];
    for (let i = 0; i < 18; i++) list.push({ x: 5 + rnd() * 12, y: 28.7 + rnd() * 2.2, h: 1.56 + rnd() * 0.24, dx: rnd() - 0.5, dy: -1 });
    for (let i = 0; i < 14; i++) list.push({ x: -30 + rnd() * 100, y: 31.2 + rnd() * 2, h: 1.56 + rnd() * 0.24, dx: rnd() < 0.5 ? 1 : -1, dy: 0 });
    for (let i = 0; i < 5; i++) list.push({ x: 24.6 + rnd() * 3, y: 27.4 + rnd() * 2, h: 1.6 + rnd() * 0.2, dx: -0.6, dy: -0.8 });
    people(list, context);
  }

  // ── 층 ────────────────────────────────────────────────────
  const inPoly = (p, poly) => {
    let c = false;
    poly.forEach((a, i) => {
      const b = poly[(i + 1) % poly.length];
      if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < a[0] + (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1])) c = !c;
    });
    return c || poly.some((a, i) => distSeg(p, a, poly[(i + 1) % poly.length]) < 0.05);
  };
  // 지상 4~6층은 앞을 물렸지만 신촌로 쪽 기둥 줄은 7층을 받치러 그대로 올라간다.
  const colOutline = lv => OUTLINE[lv.el < 0 ? 'base' : lv.el >= EL['4F'] ? 'f7' : 'above'];
  const mColumn = M(0xb9b6ae, { roughness: 0.7 });
  // 비상구 유도등: 초록 바탕에 달리는 사람과 문
  const exitTex = (() => {
    const cv = document.createElement('canvas'); cv.width = 320; cv.height = 128;
    const c = cv.getContext('2d');
    c.fillStyle = '#12a150'; c.fillRect(0, 0, 320, 128);
    c.fillStyle = '#fff'; c.fillRect(212, 14, 78, 100);
    c.fillStyle = '#12a150'; c.fillRect(222, 24, 58, 90);
    c.strokeStyle = '#fff'; c.fillStyle = '#fff'; c.lineWidth = 13; c.lineCap = 'round'; c.lineJoin = 'round';
    c.beginPath(); c.arc(196, 30, 12, 0, 7); c.fill();
    c.beginPath(); c.moveTo(186, 50); c.lineTo(164, 78); c.stroke();                                   // 몸
    c.beginPath(); c.moveTo(186, 50); c.lineTo(156, 44); c.lineTo(140, 60); c.stroke();                  // 뒤 팔
    c.beginPath(); c.moveTo(186, 50); c.lineTo(212, 58); c.lineTo(226, 46); c.stroke();                  // 앞 팔
    c.beginPath(); c.moveTo(164, 78); c.lineTo(190, 92); c.lineTo(196, 114); c.stroke();                 // 앞 다리
    c.beginPath(); c.moveTo(164, 78); c.lineTo(140, 96); c.lineTo(112, 96); c.stroke();                  // 뒤 다리
    c.lineWidth = 11; c.beginPath(); c.moveTo(88, 64); c.lineTo(28, 64); c.moveTo(52, 40); c.lineTo(28, 64); c.lineTo(52, 88); c.stroke();   // 화살표
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
    return t;
  })();
  const mExitSign = new THREE.MeshStandardMaterial({ map: exitTex, emissive: 0xffffff, emissiveMap: exitTex, emissiveIntensity: 0.9, side: THREE.DoubleSide, roughness: 0.6 });
  const mExitBox = M(0x2b2f35, { roughness: 0.5, metalness: 0.4 });
  const mLeaf = M(0x9a7550, { roughness: 0.6 }), mLeafF = M(0x7d838c, { roughness: 0.45, metalness: 0.5 });   // 나무 문짝, 방화문
  // 문이 서는 바닥 높이: 스튜디오 무대 옆 문은 무대 높이에 맞춘다
  const doorBase = (id, d) => {
    if (d[1] !== d[3]) return 0;
    const x = Math.min(d[0], d[2]);
    if (id === 'B1' && d[1] === S1.box[0][1] && x < S1.stage[2][0]) return S1.stageZ - S1.z0;
    if (id === '2F' && d[1] === S2.box[0][1] && x < S2.stage[2][0]) return S2.stageZ - S2.z0;
    return 0;
  };
  // 걷기 보기에서 쓰는 구역별 바닥 마감 (평소에는 용도 색)
  const patches = [], ceils = [], mCeilWhite = M(0xf3f1ec, { roughness: 0.95, side: THREE.DoubleSide });
  const tileM = (rgb, joint, size, o) => { const m = M(0xffffff, o); m.map = ceilTex(1, 1, rgb, joint, 0); m.map.repeat.set(1 / size, 1 / size); return m; };
  const realMat = {
    hall: M(0x24262a, { roughness: 0.4 }), public: tileM([206, 200, 189], '#aaa49a', 0.6, { roughness: 0.35 }), core: tileM([150, 153, 157], '#7c7f84', 0.6, { roughness: 0.5 }),
    support: M(0x8c8880, { roughness: 0.6 }), control: M(0x3d4450, { roughness: 1 }), office: tileM([108, 113, 120], '#5b6068', 0.5, { roughness: 1 }), rest: M(0xb08d62, { roughness: 0.55 }),
    mech: M(0x8e8e8a, { roughness: 0.9 }), care: M(0xd9b98a, { roughness: 0.6 }), outdoor: tileM([156, 143, 124], '#6f6658', 0.15, { roughness: 0.8 }), parking: M(0x5d6166, { roughness: 0.5 }),
  };
  const GAP = 4.4, B1I = LEVELS.findIndex(l => l.id === 'B1');
  const lvObjs = [];
  LEVELS.forEach((lv, i) => {
    const g = new THREE.Group();
    g.position.y = lv.el;
    building.add(g);
    const outline = OUTLINE[lv.outline];
    const fullH = lv.id === 'RF' ? 3.6 : lv.h - 0.3;
    const overhead = new THREE.Group();
    g.add(overhead);

    // 슬래브는 실마다 깐다. 보이드와 내려가는 경사로 자리는 비운다.
    const slabs = [];
    // 비상계단은 2층부터 계단참만 바닥을 깔고 계단 자리는 뚫어 둔다 (아래층에서 걸어 올라온다)
    const wellP = r => (r.id === 'stair2' && lv.id !== '1F' ? R(12.1, 13.9, 15.1, 15.1) : r.p);
    const wellH = r => (r.id === 'core' && lv.id !== 'B4' ? [[[24.9, 9.3], [24.9, 13.7], [27.5, 13.7], [27.5, 9.3]]] : undefined);   // 공용 계단 자리 (북쪽 참은 남긴다)
    if (lv.id === 'RF') slabs.push(prismGeo(OUTLINE.f7, 0.3));
    else lv.rooms.forEach(r => {
      if (r.c === 'void') return;
      if (r.id === 'ramp' && lv.id !== 'B4') return;
      slabs.push(prismGeo(wellP(r), 0.3, wellH(r)));
    });
    const slab = mesh(mergeGeometries(slabs), mSlab);
    slab.position.y = -0.3;
    g.add(slab);

    const light = [], dark = [], low = [], ceil = [], labels = [], lintL = [], lintD = [];
    lv.rooms.forEach(r => {
      const downRamp = r.id === 'ramp' && lv.id !== 'B4';
      if (r.c !== 'void' && !downRamp) {
        const patch = mesh(prismGeo(wellP(r), 0.03, wellH(r)), catMat[r.c], { cast: false });
        patches.push({ m: patch, c: r.c });
        patch.position.y = r.out ? 0.006 : 0.012;
        g.add(patch);
      }
      const isHall = r.id === 's1' || r.id === 's2';
      if (r.walls !== 0) r.p.forEach((a, k) => {
        const b = r.p[(k + 1) % r.p.length];
        if (onOutline(a, b, outline)) return;
        if (r.id === 's1' && a[0] === S1.strip && b[0] === S1.strip) return; // 객석이 화장실·전실 위로 이어진다
        const list = r.wh ? low : isHall ? dark : light, th = isHall ? 0.4 : 0.16;
        // 문 없는 열린 개구부(DOORS의 'o')와 겹치는 벽은 그 구간을 비운다 (가로·세로 벽)
        const ax = a[0] === b[0] ? 1 : a[1] === b[1] ? 0 : -1;   // 벽이 뻗는 축 (1 = y, 0 = x)
        // 문과 열린 개구부가 걸친 구간은 벽을 비운다. 문은 2.1m 위로 인방을 남기고, 문 없는 개구부('o')는 천장까지 연다
        const cuts = ax < 0 ? [] : (DOORS[lv.id] || []).filter(d => d[1 - ax] === d[3 - ax] && Math.abs(a[1 - ax] - d[1 - ax]) < 0.01 && Math.min(a[ax], b[ax]) < Math.max(d[ax], d[ax + 2]) - 0.01 && Math.max(a[ax], b[ax]) > Math.min(d[ax], d[ax + 2]) + 0.01)
          .map(d => [Math.min(d[ax], d[ax + 2]), Math.max(d[ax], d[ax + 2]), d]).sort((p, q) => p[0] - q[0]);
        if (cuts.length) {
          const lo = Math.min(a[ax], b[ax]), hi = Math.max(a[ax], b[ax]), c = a[1 - ax], pt = v => (ax ? [c, v] : [v, c]);
          let cur = lo;
          cuts.forEach(([c0, c1, d]) => {
            c0 = Math.max(c0, lo); c1 = Math.min(c1, hi);
            if (c0 - cur > 0.05) list.push(wallGeo(pt(cur), pt(c0), 0, 1, th));
            const top = doorBase(lv.id, d) + 2.1;
            if (d[4] !== 'o' && !r.wh && fullH - top > 0.1) (isHall ? lintD : lintL).push(wallGeo(pt(c0), pt(c1), top, fullH, th));
            cur = Math.max(cur, c1);
          });
          if (hi - cur > 0.05) list.push(wallGeo(pt(cur), pt(hi), 0, 1, th));
          return;
        }
        list.push(wallGeo(a, b, 0, 1, th));
      });
      if (lv.el > 0 && lv.h && !isHall && r.c !== 'void' && !r.out && r.id !== 'stair2') ceil.push(prismGeo(r.p, 0.03, r.id === 'core' ? [[[24.9, 9.3], [24.9, 13.7], [27.5, 13.7], [27.5, 9.3]]] : undefined));
      if (!r.noLabel) {
        const el = document.createElement('div');
        el.className = 'lbl' + (r.chg ? ' chg' : '');
        el.innerHTML = `<b>${r.s || r.n}</b>${r.noArea || r.c === 'void' ? '' : `<span>${r.a.toFixed(1)}㎡</span>`}`;
        const o = new CSS2DObject(el);
        const [cxp, cyp] = r.lbl || centroid(r.p);
        o.position.copy(V(cxp, cyp, 1.6));
        o.visible = false;
        g.add(o);
        labels.push(o);
      }
    });
    const walls = [];
    const addW = (list, mat, full) => {
      if (!list.length) return;
      const m = mesh(mergeGeometries(list), mat);
      m.userData.full = full;
      g.add(m);
      walls.push(m);
    };
    addW(light, mWall, fullH);
    addW(dark, mWallDark, fullH);
    addW(low, mWall, 2.1);
    if (lv.h) addW(COLS.filter(c => inPoly(c, colOutline(lv))).map(c => { const [x, y] = c, k = colSize(c) / 2; return boxGeo(x - k, y - k, x + k, y + k, 0, 1); }), mColumn, fullH);
    const perim = mesh(mergeGeometries(outline.map((a, k) => wallGeo(a, outline[(k + 1) % outline.length], 0, 1, 0.3))), mPerim);
    perim.visible = false;
    g.add(perim);

    // 층 이름표 (분해도·단면)
    const tag = document.createElement('div');
    tag.className = 'lvl';
    tag.innerHTML = `<b>${lv.name}</b><span>EL ${lv.el > 0 ? '+' : ''}${lv.el.toFixed(1)}<em> · ${lv.sub}</em></span>`;
    const name = new CSS2DObject(tag);
    name.position.copy(V(30, 7.5, 1.2));
    name.center.set(1, 0.5);
    name.visible = false;
    g.add(name);

    // 창 불빛 (지상층 천장)
    if (ceil.length) {
      const c = mesh(mergeGeometries(ceil), mWarm, { cast: false, recv: false });
      ceils.push(c);
      c.position.y = lv.h - 0.36;
      overhead.add(c);
    }
    // 문 위 인방과 열린 문짝. 벽을 자르는 보기(층·분해도)에서는 끈다
    const doorsG = new THREE.Group(), leafW = [], leafF = [], exitBox = [], exitPos = [], exitUv = [];
    const stEx = [S1.exitN, S2.exitS];   // 스튜디오 비상구: 문짝과 유도등은 스튜디오 쪽에서 닫힌 모습으로 만든다
    (DOORS[lv.id] || []).forEach(d => {
      if (d[4] === 'o' || !fullH || (d[0] === 22.7 && d[1] === 17.5)) return;   // 방문객 승강기 문은 따로 만든다
      if (stEx.some(e => e && e[0] === d[0] && e[1] === d[1] && e[2] === d[2])) return;
      if (d[4] === 'f') {
        // 방화문(비상구): 닫아 두고 패닉바를 달고, 문 위 양쪽에 유도등을 붙인다
        const w = Math.hypot(d[2] - d[0], d[3] - d[1]), ux = (d[2] - d[0]) / w, uy = (d[3] - d[1]) / w, nx = -uy, ny = ux, z0 = lv.id === 'B1' ? doorBase(lv.id, d) : 0;
        const mx = (d[0] + d[2]) / 2, my = (d[1] + d[3]) / 2, at = t => [d[0] + ux * t, d[1] + uy * t];
        leafF.push(wallGeo(at(0.03), at(w / 2 - 0.008), z0 + 0.02, z0 + 2.08, 0.05), wallGeo(at(w / 2 + 0.008), at(w - 0.03), z0 + 0.02, z0 + 2.08, 0.05));
        exitBox.push(wallGeo(at(0.12), at(w - 0.12), z0 + 0.98, z0 + 1.03, 0.15));
        exitBox.push(wallGeo([mx - ux * 0.27, my - uy * 0.27], [mx + ux * 0.27, my + uy * 0.27], z0 + 2.2, z0 + 2.44, 0.34));
        [1, -1].forEach(sd => {
          const cx = mx + nx * 0.176 * sd, cy = my + ny * 0.176 * sd, P = (k, z) => [cx + ux * 0.25 * k * sd - CX, z0 + z, -(cy + uy * 0.25 * k * sd - CY)];
          [[-1, 2.22, 0, 0], [1, 2.22, 1, 0], [1, 2.42, 1, 1], [-1, 2.22, 0, 0], [1, 2.42, 1, 1], [-1, 2.42, 0, 1]].forEach(([k, z, u, v]) => { exitPos.push(...P(k, z)); exitUv.push(u, v); });
        });
        return;
      }
      const w = Math.hypot(d[2] - d[0], d[3] - d[1]), ux = (d[2] - d[0]) / w, uy = (d[3] - d[1]) / w, nx = -uy, ny = ux, z0 = lv.id === 'B1' ? doorBase(lv.id, d) : 0;
      const list = d[4] === 'f' ? leafF : leafW, C = Math.cos(1.4), Sn = Math.sin(1.4);
      const swing = (hx, hy, dx, dy, len) => list.push(wallGeo([hx, hy], [hx + (dx * C + nx * Sn) * len, hy + (dy * C + ny * Sn) * len], z0 + 0.02, z0 + 2.08, 0.045));
      if (d[4] === 's') list.push(wallGeo([d[2] + ux * 0.05, d[3] + uy * 0.05], [d[2] + ux * (w + 0.05), d[3] + uy * (w + 0.05)], z0 + 0.02, z0 + 2.08, 0.04, 0.12));   // 미닫이: 옆으로 밀어 둔 문짝
      else if (d[4] === 'f' || w > 1.4) { swing(d[0], d[1], ux, uy, w / 2); swing(d[2], d[3], -ux, -uy, w / 2); }
      else swing(d[0], d[1], ux, uy, w);
    });
    if (lintL.length) doorsG.add(mesh(mergeGeometries(lintL), mWall));
    if (lintD.length) doorsG.add(mesh(mergeGeometries(lintD), mWallDark));
    if (leafW.length) doorsG.add(mesh(mergeGeometries(leafW), mLeaf));
    if (leafF.length) doorsG.add(mesh(mergeGeometries(leafF), mLeafF));
    if (exitBox.length) {
      doorsG.add(mesh(mergeGeometries(exitBox), mExitBox));
      const q = new THREE.BufferGeometry();
      q.setAttribute('position', new THREE.Float32BufferAttribute(exitPos, 3)); q.setAttribute('uv', new THREE.Float32BufferAttribute(exitUv, 2)); q.computeVertexNormals();
      doorsG.add(mesh(q, mExitSign, { cast: false, recv: false }));
    }
    g.add(doorsG);
    lvObjs.push({ lv, g, walls, perim, labels, name, fullH, overhead, doorsG, idx: i - B1I });
  });
  const L = id => lvObjs.find(o => o.lv.id === id);

  // ── 주차층: 구획, 차, 곡선 경사로 ─────────────────────────
  const mRamp = M(0x54575d, { roughness: 0.95, side: THREE.DoubleSide }), mRampWall = M(0xcbc8c0, { roughness: 0.9 });
  const arcP = (c, r, a0, a1, north, n = 14) => Array.from({ length: n + 1 }, (_, i) => {
    const t = (a0 + (a1 - a0) * i / n) * Math.PI / 180;
    return [c[0] - r * Math.cos(t), c[1] + (north ? 1 : -1) * r * Math.sin(t)];
  });
  const withZ = (pts, z0, z1) => { // 길이에 비례해 내려간다
    let len = 0;
    const d = [0];
    for (let i = 1; i < pts.length; i++) d.push((len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])));
    return pts.map((p, i) => [p[0], p[1], z0 + (z1 - z0) * d[i] / len]);
  };
  function ribbon(pts, w) {
    const pos = [], idx = [];
    pts.forEach((p, i) => {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
      const tx = b[0] - a[0], ty = b[1] - a[1], len = Math.hypot(tx, ty) || 1, nx = (-ty / len) * w / 2, ny = (tx / len) * w / 2;
      const l = V(p[0] + nx, p[1] + ny, p[2]), r = V(p[0] - nx, p[1] - ny, p[2]);
      pos.push(l.x, l.y, l.z, r.x, r.y, r.z);
      if (i) { const k = i * 2; idx.push(k - 2, k - 1, k, k - 1, k + 1, k); }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  }
  {
    // 남서 곡선의 경사면: 안쪽 반지름 5.0m, 바깥 변은 건물 모서리 쪽으로 넓힌다 (RAMP.outS). 들머리 z0에서 날머리 z1까지 내려간다
    const curveS = (z0, z1, n = 18) => {
      const cs = RAMP.cS, q = RAMP.outS, ri = RAMP.ri + 0.15, ro = q.r - 0.15, S = [[[RAMP.x1 - 0.15, cs[1]], [RAMP.x0 + 0.15, cs[1]], z0]];
      for (let i = 0; i <= n; i++) {
        const a = (i / n) * Math.PI / 2;
        S.push([[cs[0] - ri * Math.cos(a), cs[1] - ri * Math.sin(a)], [q.c[0] - ro * Math.cos(a), q.c[1] - ro * Math.sin(a)], z0 + (z1 - z0) * i / n]);
      }
      S.push([[11.2, cs[1] - ri], [11.2, q.y + 0.15], z1]);
      const pos = [], idx = [];
      S.forEach(([a, b, zz], i) => {
        const l = V(a[0], a[1], zz), r = V(b[0], b[1], zz);
        pos.push(l.x, l.y, l.z, r.x, r.y, r.z);
        if (i) { const k = i * 2; idx.push(k - 2, k - 1, k, k - 1, k + 1, k); }
      });
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setIndex(idx);
      g.computeVertexNormals();
      return g;
    };
    const cy = RAMP.cS[1], zs = -RAMP.top.straight * RAMP.top.sStraight;
    L('B1').g.add(mesh(ribbon([[2.8, 27.6, 0], [2.8, 24.6, 0], [2.8, cy, zs]], 3.3), mRamp), mesh(curveS(zs, -3.5), mRamp));
    const zA = -RAMP.low.s * RAMP.quarter, zB = -RAMP.low.s * (RAMP.quarter + RAMP.low.straight);
    const C = [[11.2, 25.8, 0], ...withZ(arcP(RAMP.cN, RAMP.rc, 90, 0, 1), 0, zA), [2.8, cy, zB]];
    ['B2', 'B3'].forEach(id => L(id).g.add(mesh(ribbon(C, 3.3), mRamp), mesh(curveS(zB, -3.5), mRamp)));
  }
  ['B4', 'B3', 'B2'].forEach((id, n) => {
    const o = L(id), st = stalls(id), lines = [];
    // 주차선(바닥 마감 위로 올린다), 칸 안쪽 끝선, 바퀴 스토퍼. 통로는 x 9.6~15.6이라 서쪽 줄은 서쪽 끝, 동쪽 줄은 동쪽 끝이 안쪽이다
    const stops = [], Z0 = 0.044, Z1 = 0.052;
    const stopper = (xb, dir, y0, y1) => { const x = xb + dir * 0.95, ym = (y0 + y1) / 2; [-0.55, 0.55].forEach(k => stops.push(boxGeo(x - 0.08, ym + k - 0.3, x + 0.08, ym + k + 0.3, 0.044, 0.16))); };
    st.forEach(s => {
      const [x0, y0] = s[0], [x1, y1] = s[2], west = x0 < 12, xb = west ? x0 : x1;
      lines.push(boxGeo(x0, y0 - 0.05, x1, y0 + 0.05, Z0, Z1), boxGeo(x0, y1 - 0.05, x1, y1 + 0.05, Z0, Z1), boxGeo(xb - 0.05, y0, xb + 0.05, y1, Z0, Z1));
      stopper(xb, west ? 1 : -1, y0, y1);
    });
    o.g.add(mesh(mergeGeometries(lines), M(0xf2f0ea), { cast: false }));
    // 보행 통로 빗금과 장애인 주차 칸 바탕
    const zeb = [], acc = [];
    PWALKS(id).forEach(w => { const [x0, y0] = w[0], [x1, y1] = w[2]; for (let x = x0 + 0.3; x < x1 - 0.3; x += 0.9) zeb.push(boxGeo(x, y0 + 0.15, x + 0.45, y1 - 0.15, Z0, Z1)); });
    (ACCESSIBLE[id] || []).forEach(a => { const [x0, y0] = a[0], [x1, y1] = a[2]; acc.push(boxGeo(x0 + 1.6, (y0 + y1) / 2 - 0.9, x0 + 3.4, (y0 + y1) / 2 + 0.9, Z0, Z1 - 0.003)); });
    if (zeb.length) o.g.add(mesh(mergeGeometries(zeb), M(0xe9d98a), { cast: false }));
    if (acc.length) o.g.add(mesh(mergeGeometries(acc), M(0x2f6fd0), { cast: false }));
    // 회전 경사로 안쪽 벽: 북서 곡선 → 서쪽 직선 → 남서 곡선(날머리 앞 78°에서 끝낸다). 바닥에서 슬래브까지
    {
      const rw = [], seg = (a, b) => rw.push(wallGeo(a, b, 0, 1, 0.2));   // 높이 1로 만들고 다른 벽처럼 늘린다 (층 보기에서는 1.2m에서 자른다)
      const pn = arcP(RAMP.cN, RAMP.ri, 90, 0, 1, 16), ps = Array.from({ length: 14 }, (_, i) => { const t = (RAMP.noseDeg * i / 13) * Math.PI / 180; return [RAMP.cS[0] - RAMP.ri * Math.cos(t), RAMP.cS[1] - RAMP.ri * Math.sin(t)]; });
      [...pn, ...ps].forEach((q, i, all) => { if (i) seg(all[i - 1], q); });   // 지하 4층도 같은 벽이 내려와 위층 경사로를 받친다 (벽 안쪽은 쓰지 않는다)
      const wm = mesh(mergeGeometries(rw), mRampWall);
      wm.userData.full = o.fullH; wm.scale.y = o.fullH;
      o.g.add(wm); o.walls.push(wm);
    }
    // 경형 전용 구획: 파란 선, 작은 차
    const cp = compacts(id);
    if (cp.length) {
      const bl = [];
      cp.forEach(s => {
        const [x0, y0] = s[0], [x1, y1] = s[2];
        bl.push(boxGeo(x0, y0 - 0.05, x1, y0 + 0.05, Z0, Z1), boxGeo(x0, y1 - 0.05, x1, y1 + 0.05, Z0, Z1), boxGeo(x0 - 0.05, y0, x0 + 0.05, y1, Z0, Z1));
        stopper(x0, 1, y0, y1);
      });
      o.g.add(mesh(mergeGeometries(bl), M(0x2f6fd0), { cast: false }));
      carPark('compact', cp.filter((s, j) => !((j + n) % 2)).map((s, j) => ({ x: (s[0][0] + s[2][0]) / 2, y: (s[0][1] + s[2][1]) / 2, z: 0.04, rot: j % 2 ? Math.PI : 0, color: [0xd8b23a, 0x6aa6c9, 0xe7e7e2][(j + n) % 3] })), o.g);
    }
    o.g.add(mesh(mergeGeometries(stops), M(0xe2b21c, { roughness: 0.7 })));
    const stack = STACKERS[id] || [];
    const carCols = [0xe7e7e2, 0x22252a, 0x8d9499, 0x2a3f5c, 0x9a2e2a, 0xcfd3d6, 0x3b5b45];
    const parked = { sedan: [], suv: [] };
    const park = (s, j, zc, low) => {
      const x = (s[0][0] + s[2][0]) / 2, y = (s[0][1] + s[2][1]) / 2;
      const under = low && stack.some(q => x > q[0][0] && x < q[2][0] && y > q[0][1] && y < q[2][1]);   // 2단 받침판 밑에는 낮은 차만
      parked[!under && low && (j + n) % 3 === 1 ? 'suv' : 'sedan'].push({ x, y, z: zc, rot: (j % 2) * Math.PI, color: carCols[(j + n * 2) % carCols.length] });
    };
    st.forEach((s, j) => { if ((j * 5 + n * 3) % 7) park(s, j, 0.04, true); });
    if (stack.length) {
      // 피트식 2단: 위 단 차와 받침판
      const decks = stack.map(s => boxGeo(s[0][0] + 0.2, s[0][1] + 0.15, s[2][0] - 0.2, s[2][1] - 0.15, 1.66, 1.74));
      o.g.add(mesh(mergeGeometries(decks), mSteel));
      stack.forEach((s, j) => { if (j % 3 !== 1) park(s, j + 3, 1.75); });
    }
    carPark('sedan', parked.sedan, o.g);
    carPark('suv', parked.suv, o.g);
  });

  // ── 무대형 스튜디오 2곳 ───────────────────────────────────
  const led = (() => {
    const cv = document.createElement('canvas');
    cv.width = 512; cv.height = 288;
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    return { cx: cv.getContext('2d'), tex };
  })();
  const mLed = new THREE.MeshStandardMaterial({ color: 0x050505, emissive: 0xffffff, emissiveMap: led.tex, emissiveIntensity: 1.3, roughness: 0.4 });
  const mTier = M(0x2d3036, { roughness: 0.9 }), mRug = M(0x4a3552, { roughness: 1 }), mSofa = M(0xc9523f, { roughness: 0.85 }), mChair = M(0x1d1f23, { roughness: 0.6 });
  const mFloorDark = M(0x24262a, { roughness: 0.35, metalness: 0.1 }), mRaise = M(0xb9976a, { roughness: 0.8 }), mCeilDark = M(0x1b1d21, { side: THREE.DoubleSide });
  const lip = G(0xffffff, 0.6, 1.4);
  const beamGeo = new THREE.ConeGeometry(1, 1, 24, 1, true);
  beamGeo.translate(0, -0.5, 0); // 꼭짓점이 원점
  const fadeCv = document.createElement('canvas');
  fadeCv.width = 4; fadeCv.height = 64;
  {
    const fc = fadeCv.getContext('2d'), fg = fc.createLinearGradient(0, 0, 0, 64);
    fg.addColorStop(0, '#fff'); fg.addColorStop(0.35, '#8a8a8a'); fg.addColorStop(1, '#161616');
    fc.fillStyle = fg; fc.fillRect(0, 0, 4, 64);
  }
  const beamFade = new THREE.CanvasTexture(fadeCv);
  const show = { beams: [], t: 0 };
  const PERF = [0xf4f1ea, 0xd0453a, 0x2e6f9e, 0xd9a441, 0x6a4c93, 0x2a9d8f, 0xe76f51, 0x264653, 0xf4a261, 0xb5179e, 0x4361ee, 0xffffff, 0x8ac926, 0xff595e, 0x1982c4];

  function camAt(parent, x, y, zz, jib) {
    const cg = new THREE.Group();
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.22, 1.4, 6), mDarkMetal);
    leg.position.y = 0.7;
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.26, 0.6), mDarkMetal);
    body.position.y = 1.55;
    cg.add(leg, body);
    if (jib) {
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 4.2), mDarkMetal);
      arm.position.set(0, 2.2, 1.2);
      arm.rotation.x = 0.42;
      cg.add(arm);
      body.position.set(0, 3.05, 3.1);
    }
    cg.position.copy(V(x, y, zz));
    cg.rotation.y = -Math.PI / 2; // 렌즈가 서쪽(무대)을 본다
    parent.add(cg);
  }

  // a→b 벽에 창 하나 (a에서 t0~t1 구간, 높이 z0~z1)
  function windowWall(parent, a, b, top, t0, t1, z0, z1, mat) {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]), at = t => [a[0] + (b[0] - a[0]) * t / len, a[1] + (b[1] - a[1]) * t / len];
    const solid = [wallGeo(a, b, 0, z0, 0.3), wallGeo(a, b, z1, top, 0.3)];
    if (t0 > 0.01) solid.push(wallGeo(a, at(t0), z0, z1, 0.3));
    if (t1 < len - 0.01) solid.push(wallGeo(at(t1), b, z0, z1, 0.3));
    parent.add(mesh(mergeGeometries(solid), mat), glass(wallGeo(at(t0), at(t1), z0, z1, 0.05), mGlassClear));
  }

  const studio = {};
  function buildStudio(st) {
    const o = L(st.level), g = o.g, oh = o.overhead, e0 = o.lv.el, z = v => v - e0;
    const [bx0, by0] = st.box[0], [bx1, by1] = st.box[2], [sx0, sy0] = st.stage[0], [sx1] = st.stage[2];
    const set = stageSet(st), cy = set.cy, sz = z(st.stageZ), yN = st.yIn, S = { st };
    // 바닥 마감, 무대, LED 월
    const fl = mesh(prismGeo(R(sx1, by0 + 0.2, st.strip, yN), 0.02), mFloorDark, { cast: false });
    fl.position.y = 0.045;
    g.add(fl);
    g.add(mesh(boxGeo(sx0 + 0.2, sy0 + 0.2, sx1, yN, 0.03, sz), mStage));
    g.add(mesh(boxGeo(sx1, sy0 + 0.2, sx1 + 0.04, yN, sz - 0.1, sz - 0.02), lip, { cast: false }));
    g.add(mesh(boxGeo(6.2, cy - 4.9, 9.3, cy + 4.9, sz, sz + 0.012), mRug, { cast: false }));
    const ledM = new THREE.Mesh(new THREE.PlaneGeometry(st.led.y1 - st.led.y0, st.led.z1 - st.led.z0), mLed);
    ledM.rotation.y = Math.PI / 2;
    ledM.position.copy(V(st.led.x, (st.led.y0 + st.led.y1) / 2, z((st.led.z0 + st.led.z1) / 2)));
    g.add(ledM);
    g.add(mesh(boxGeo(st.led.x - 0.14, st.led.y0 - 0.1, st.led.x - 0.02, st.led.y1 + 0.1, z(st.led.z0) - 0.1, z(st.led.z1) + 0.1), mDarkMetal));

    // 계단식 객석: 뒤로 갈수록 단이 높아진다. 앞 7단은 바닥에서 쌓고, 맨 뒷단과 뒤 통로는 화장실·전실 위를 건넌다
    if (st.rise) {
      const kS = Math.round((st.strip - st.rowX0) / st.rowD), tiers = [];
      for (let k = 1; k < st.rows; k++) {
        const x0 = st.rowX0 + st.rowD * k, x1 = k === st.rows - 1 ? bx1 : x0 + st.rowD, top = tierZ(st, k);
        if (k < kS) tiers.push(boxGeo(x0, by0 + 0.2, x1, st.aisle[0], 0.03, top), boxGeo(x0, st.aisle[1], x1, yN, 0.03, top));
        else tiers.push(boxGeo(x0, by0 + 0.2, x1, by1, st.under, top));
      }
      g.add(mesh(mergeGeometries(tiers), mTier));
      // 진입로 난간(유리)
      // 단마다 판을 나누고 윗선은 계단 통로의 경사를 따라 올라간다 (각 단 바닥에서 1.0m)
      const rail = [];
      for (let k = 1; k < kS; k++) st.aisle.forEach(y => rail.push(slopeGeo(st.rowX0 + st.rowD * k, st.rowX0 + st.rowD * (k + 1), y, 0.04, tierZ(st, k), tierZ(st, k), tierZ(st, k) + 1.0, tierZ(st, k + 1) + 1.0)));
      g.add(glass(mergeGeometries(rail), mGlassClear));
      // 진입로 양옆 계단 통로: 단 사이마다 디딤판 하나를 더 둔다
      const treads = [];
      (st.lanes || []).forEach(([a, b]) => { for (let k = 1; k < st.rows; k++) { const x = st.rowX0 + st.rowD * k; treads.push(boxGeo(x - 0.32, a, x, b, tierZ(st, k - 1), (tierZ(st, k - 1) + tierZ(st, k)) / 2)); } });
      if (treads.length) g.add(mesh(mergeGeometries(treads), mTier));
      // 맨 뒷단 뒤 통로: 카메라 감독과 진행 요원
      const zr = tierZ(st, st.rows - 1);
      S.crew = people([{ x: st.rear[0] + 0.62, y: 20.9, z: zr, dx: -1, dy: 0.1, h: 1.72 }, { x: st.rear[0] + 0.55, y: 25.6, z: zr, dx: -1, dy: -0.2, h: 1.64 }], g);
    }

    // 객석 의자와 관객
    const seats = seatsOf(st).map(s => ({ x: s.x, y: s.y, z: z(s.z) + (st.rise ? 0 : 0.045), dx: -1, dy: 0 }));
    S.seats = furn(seatGeo, mSeat, seats, g);
    S.aud = people(seats.filter((s, i) => (i * 7 + 3) % 11).map(s => ({ ...s, x: s.x + 0.08, seated: 1, h: 1.58 + rnd() * 0.2 })), g);
    if (!st.rise) {
      // 스탠딩 배치 (의자를 무대 밑에 넣었을 때)
      const crowd = [];
      for (let ix = 0; ix < 14; ix++) for (let iy = 0; iy < 14; iy++) {
        const p = { x: 10.3 + ix * 0.6 + rnd() * 0.25, y: 17.1 + iy * 0.7 + rnd() * 0.3, z: 0.045, dx: -1, dy: (rnd() - 0.5) * 0.4, h: 1.56 + rnd() * 0.24 };
        if ((p.x < 14.6 || Math.abs(p.y - 22.2) > 1.5) && p.x < 18.7) crowd.push(p); // 뒤쪽 가운데는 카메라 자리로 비운다
      }
      S.stand = people(crowd, g);
      S.stand.forEach(m => (m.visible = false));
    }

    // 무대 세트: 15명이 앉는 반원. 소파 9, 의자 6, 낮은 탁자 3
    const onStage = set.seats.map(s => ({ x: s.x, y: s.y, z: sz, dx: s.face[0], dy: s.face[1], kind: s.kind }));
    S.sofas = furn(sofaGeo, mSofa, onStage.filter(s => s.kind === 'sofa'), g);
    furn(chairGeo, mChair, onStage.filter(s => s.kind === 'chair'), g);
    S.cast = people(onStage.map((s, i) => ({ ...s, x: s.x - s.dx * 0.06, y: s.y - s.dy * 0.06, seated: 1, h: 1.62 + ((i * 5) % 4) * 0.045, color: PERF[i % PERF.length] })), g);
    const tb = [];
    set.tables.forEach(t => tb.push(boxGeo(t[0], t[1], t[2], t[3], sz + 0.36, sz + 0.42), boxGeo(t[0] + 0.12, t[1] + 0.2, t[2] - 0.12, t[3] - 0.2, sz, sz + 0.36)));
    S.tables = mesh(mergeGeometries(tb), mWood);
    g.add(S.tables);
    st.cams.forEach(([x, y, zz], i) => camAt(g, x, y, z(zz) + 0.045, i === 1));

    // 조명 그리드, 큰보, 천장, 안쪽 유리
    const gz = z(st.gridZ), pipes = [], units = [];
    [5.6, 7.2, 8.8, 10.6, 12.2, 13.8, 15.4].forEach(x => pipes.push(boxGeo(x - 0.03, by0 + 0.5, x + 0.03, yN - 0.3, gz - 0.03, gz + 0.03)));
    for (let y = by0 + 1.2; y < yN - 0.5; y += 2.4) pipes.push(boxGeo(5.2, y - 0.03, st.strip - 0.6, y + 0.03, gz + 0.04, gz + 0.1));
    [5.6, 8.8, 10.6].forEach(x => { for (let y = cy - 4.5; y <= cy + 4.6; y += 1.5) units.push(boxGeo(x - 0.14, y - 0.14, x + 0.14, y + 0.14, gz - 0.5, gz - 0.06)); });
    oh.add(mesh(mergeGeometries(pipes), mDarkMetal));
    S.units = mesh(mergeGeometries(units), mDarkMetal);
    oh.add(S.units);
    oh.add(mesh(mergeGeometries([9.25, 15.95].flatMap(x => (st.key === 's1'   // 스튜디오 1 위 트러스는 1층 복도 밑(y 16.6 남쪽)에서 하현재를 꺾어 올린다 (복도 머리 위 2.3m)
      ? [boxGeo(x - GIRDER.b / 2, by0, x + GIRDER.b / 2, 16.6, z(7.8), z(st.zTop) - 0.3), boxGeo(x - GIRDER.b / 2, 16.6, x + GIRDER.b / 2, by1, z(st.girderZ), z(st.zTop) - 0.3)]
      : [boxGeo(x - GIRDER.b / 2, by0, x + GIRDER.b / 2, by1, z(st.girderZ), z(st.zTop) - 0.3)]))), mColumn));
    oh.add(mesh(prismGeo(R(bx0, by0, bx1, by1), 0.06), mCeilDark, { cast: false }).translateY(z(st.zTop) - 0.38));
    // 신촌로 쪽 안쪽 벽: 띠창 높이만 유리(바깥 유리와 0.6m 공기층), 아래위는 막힌 방음벽
    const wz0 = z(st.winN.z0), wz1 = z(st.winN.z1);
    oh.add(glass(boxGeo(bx0, yN - 0.02, st.strip, yN + 0.02, wz0, wz1), mGlassClear));
    oh.add(mesh(mergeGeometries([boxGeo(bx0, yN - 0.06, st.strip, yN + 0.06, 0, wz0), boxGeo(bx0, yN - 0.06, st.strip, yN + 0.06, wz1, z(st.zTop) - 0.3)]), mWallDark));

    // 조명: 실제 스포트 3개 + 보이는 빔
    const rig = new THREE.Group(), pw = st.rise ? 640 : 400;
    const defs = [
      { from: [11.0, cy - 3.2, gz - 0.5], to: [7.6, cy - 2.6, sz + 1.0], color: 0xfff0dc, power: pw, angle: 0.44, real: 1, op: 0.045 },
      { from: [11.0, cy + 3.2, gz - 0.5], to: [7.6, cy + 2.6, sz + 1.0], color: 0xfff0dc, power: pw, angle: 0.44, real: 1, op: 0.045 },
      { from: [5.6, cy, gz - 0.5], to: [8.4, cy, sz + 0.2], color: 0xff3fa0, power: pw * 0.8, angle: 0.55, real: 1, op: 0.09 },
      { from: [5.6, cy - 4, gz - 0.5], to: [8.0, cy - 3.2, sz], color: 0x2fc6ff, angle: 0.16, sway: 0.5, op: 0.14 },
      { from: [5.6, cy + 4, gz - 0.5], to: [8.0, cy + 3.2, sz], color: 0x2fc6ff, angle: 0.16, sway: 0.5, op: 0.14 },
      { from: [8.8, cy - 2, gz - 0.5], to: [10.8, cy - 2.4, 0.05], color: 0xffb13d, angle: 0.11, sway: 0.7, op: 0.13 },
      { from: [8.8, cy + 2, gz - 0.5], to: [10.8, cy + 2.4, 0.05], color: 0xffb13d, angle: 0.11, sway: 0.7, op: 0.13 },
    ];
    defs.forEach(d => {
      const from = V(...d.from), to = V(...d.to);
      if (d.real) {
        const s = new THREE.SpotLight(d.color, d.power * 0.5, 0, d.angle, 0.6, 2);
        s.position.copy(from);
        s.target.position.copy(to);
        rig.add(s, s.target);
      }
      const dir = to.clone().sub(from), len = dir.length();
      const cone = new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({ color: d.color, transparent: true, opacity: (d.op ?? 0.07) * 0.9, alphaMap: beamFade, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }));
      cone.position.copy(from);
      cone.scale.set(Math.tan(d.angle) * len, len, Math.tan(d.angle) * len);
      cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir.normalize());
      cone.userData = { from, to, sway: d.sway || 0, phase: from.x * 1.7 + from.z, op: cone.material.opacity };
      rig.add(cone);
      show.beams.push(cone);
      const lens = new THREE.Mesh(new THREE.SphereGeometry(0.11, 10, 8), new THREE.MeshBasicMaterial({ color: d.color }));
      lens.position.copy(from);
      rig.add(lens);
    });
    const house = new THREE.PointLight(0xffe2bd, st.rise ? 60 : 36, 0, 2);
    house.position.copy(V(13.6, cy, z(st.z0) + (st.rise ? 6.2 : 4.6)));
    rig.add(house);
    oh.add(rig);
    studio[st.key] = S;
  }
  buildStudio(S1);
  buildStudio(S2);

  // ── 스튜디오 상세 실내 (실내 보기 전용) ────────────────────
  // 스튜디오마다 'fine' 묶음을 만들어 안 보기와 걷기에서만 켠다. 그때 간략한 의자·소파·탁자·조명 상자는 끈다.
  const FINE = {};
  {
    // 질감: 캔버스에 그려 반복한다
    const cv = (w, h, draw, srgb = true) => {
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      draw(c.getContext('2d'), w, h);
      const t = new THREE.CanvasTexture(c);
      if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = 8;
      return t;
    };
    const speck = (x, w, h, n, a) => { for (let i = 0; i < n; i++) { x.fillStyle = `rgba(${rnd() < 0.5 ? '0,0,0' : '255,255,255'},${a * rnd()})`; x.fillRect(rnd() * w, rnd() * h, 1.5, 1.5); } };
    const slat = bump => cv(512, 512, (x, w, h) => {
      x.fillStyle = bump ? '#000' : '#120f0c'; x.fillRect(0, 0, w, h);
      for (let i = 0; i < 12; i++) {
        const k = 0.9 + 0.2 * rnd(), x0 = i * (w / 12) + 5;
        x.fillStyle = bump ? '#fff' : `rgb(${Math.round(172 * k)},${Math.round(126 * k)},${Math.round(80 * k)})`;
        x.fillRect(x0, 0, w / 12 - 12, h);
        if (!bump) for (let j = 0; j < 5; j++) { x.fillStyle = `rgba(70,42,20,${0.1 + 0.16 * rnd()})`; x.fillRect(x0 + 2 + rnd() * (w / 12 - 18), 0, 1 + rnd() * 1.5, h); }
      }
    }, !bump);
    const tSlat = slat(false), tSlatB = slat(true);
    const tFab = cv(512, 512, (x, w, h) => { x.fillStyle = '#3a3e47'; x.fillRect(0, 0, w, h); speck(x, w, h, 9000, 0.1); x.strokeStyle = '#17191d'; x.lineWidth = 5; x.strokeRect(0, 0, w, h); });
    const tCarpet = cv(256, 256, (x, w, h) => { x.fillStyle = '#2b2d36'; x.fillRect(0, 0, w, h); speck(x, w, h, 7000, 0.16); });
    const tPlank = cv(512, 512, (x, w, h) => {
      for (let i = 0; i < 6; i++) {
        const k = 0.82 + 0.36 * rnd();
        x.fillStyle = `rgb(${Math.round(38 * k)},${Math.round(34 * k)},${Math.round(31 * k)})`;
        x.fillRect(0, i * (h / 6), w, h / 6);
        for (let j = 0; j < 7; j++) { x.fillStyle = `rgba(0,0,0,${0.08 + 0.12 * rnd()})`; x.fillRect(0, i * (h / 6) + rnd() * (h / 6), w, 1); }
        x.fillStyle = '#0a0908'; x.fillRect(0, i * (h / 6), w, 2); x.fillRect(((i * 197) % w), i * (h / 6), 2, h / 6);
      }
    });
    // 크기에 맞춰 반복 횟수를 정한 재질을 돌려준다 (tw × th = 무늬 한 장의 실제 크기 m)
    const surf = (tex, tw, th, o = {}, bump) => (w, h) => {
      const m = M(o.tint ?? 0xffffff, { side: THREE.DoubleSide, roughness: o.roughness, metalness: o.metalness ?? 0 });
      m.map = tex.clone(); m.map.repeat.set(w / tw, h / th); m.map.needsUpdate = true;
      if (bump) { m.bumpMap = bump.clone(); m.bumpMap.repeat.copy(m.map.repeat); m.bumpMap.needsUpdate = true; m.bumpScale = 3; }
      return m;
    };
    const sSlat = surf(tSlat, 0.6, 0.6, { roughness: 0.62, tint: 0xb9b2aa }, tSlatB), sFab = surf(tFab, 1.2, 1.2, { roughness: 0.97 });
    const sCarpet = surf(tCarpet, 0.5, 0.5, { roughness: 1 }), sPlank = surf(tPlank, 1.6, 1.2, { roughness: 0.32, metalness: 0.05 });
    // 여러 스튜디오가 함께 쓰는 재질과 형상
    const mNosing = M(0x8d9096, { roughness: 0.35, metalness: 0.85 }), mGlowWarm = new THREE.MeshBasicMaterial({ color: 0xffc98a });
    const mSeatFab = M(0x86302b, { roughness: 0.96 }), mSeatFrame = M(0x1b1c20, { roughness: 0.45, metalness: 0.35 }), mSofaFab = M(0xc5533f, { roughness: 0.92 });
    const mTop = M(0x5a3d26, { roughness: 0.45 }), mRail = M(0xb9bcc0, { roughness: 0.3, metalness: 0.9 }), mVelvet = M(0x14151b, { roughness: 1, side: THREE.DoubleSide });
    const mDoor = M(0x3b4048, { roughness: 0.5, metalness: 0.3 }), mExit = new THREE.MeshBasicMaterial({ color: 0x1fd08a });
    const mSec = M(0x24262a, { roughness: 0.8 }), mLampD = new THREE.MeshBasicMaterial({ color: 0xffe2b8 }), mDuct = M(0x9aa0a6, { roughness: 0.38, metalness: 0.85 }), mSpk = M(0x0f1012, { roughness: 0.6 });
    const rb = (w, hh, d, x, y, zz, rx, r = 0.035) => { const q = new RoundedBoxGeometry(w, hh, d, 3, r); if (rx) q.rotateX(rx); q.translate(x, y, zz); return q; };
    const seatFab = mergeGeometries([rb(0.44, 0.1, 0.42, 0, 0.45, 0.03, 0.06), rb(0.45, 0.56, 0.085, 0, 0.8, -0.21, -0.16, 0.04)]);
    const seatFrame = mergeGeometries([...both(s => bx(0.035, 0.6, 0.34, s * 0.258, 0.31, -0.04)), ...both(s => bx(0.055, 0.03, 0.36, s * 0.258, 0.63, -0.03)), bx(0.42, 0.03, 0.03, 0, 0.36, -0.14), bx(0.44, 0.34, 0.02, 0, 0.72, -0.262, -0.16)]);
    const sofaFab = mergeGeometries([rb(0.7, 0.26, 0.64, 0, 0.3, 0.02, 0, 0.06), rb(0.7, 0.46, 0.17, 0, 0.62, -0.28, -0.12, 0.06), ...both(s => rb(0.13, 0.32, 0.64, s * 0.33, 0.5, 0.02, 0, 0.05))]);
    const sofaLeg = mergeGeometries([[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([a, b]) => bx(0.04, 0.16, 0.04, a * 0.3, 0.08, b * 0.26)));
    const canGeo = new THREE.CylinderGeometry(0.135, 0.095, 0.36, 14);
    canGeo.rotateX(Math.PI / 2); canGeo.translate(0, 0, 0.08);
    const lensGeo = new THREE.CircleGeometry(0.118, 16);
    lensGeo.translate(0, 0, 0.262);
    const yokeGeo = mergeGeometries([bx(0.03, 0.3, 0.03, 0, 0.17, 0), bx(0.34, 0.025, 0.05, 0, 0.19, 0), ...both(s => bx(0.02, 0.2, 0.05, s * 0.16, 0.1, 0))]);
    const lensM = c => new THREE.MeshBasicMaterial({ color: c });
    const lWarm = lensM(0xfff0d8), lPink = lensM(0xff5fb0), lCyan = lensM(0x5fd4ff);

    // 높이는 모두 그 층 바닥 기준(Z). 계단식(st.rise)과 평바닥을 함께 다룬다.
    const buildFine = st => {
      const fine = new THREE.Group(), S = studio[st.key], o = L(st.level), g = o.g, e0 = o.lv.el, Z = v => v - e0;
      const set = stageSet(st), cy = set.cy, gz = Z(st.gridZ), sz = Z(st.stageZ), top = Z(st.zTop);
      const yS = st.box[0][1] + 0.23, yN = st.yIn - 0.08, xW = st.box[0][0] + 0.22, xE = st.box[2][0] - 0.17, xSt = st.stage[2][0];
      const xBack = st.rise ? xE : st.box[2][0] + 1.95;   // 평바닥은 객석이 위층 밑 뒤 띠(2.0m)까지 이어진다
      g.add(fine);
      const vPanel = (a, b, z0, z1, mk) => {
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]), m = mesh(new THREE.PlaneGeometry(len, z1 - z0), mk(len, z1 - z0), { cast: false });
        m.position.copy(V((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (z0 + z1) / 2));
        m.rotation.y = Math.atan2(b[1] - a[1], b[0] - a[0]);
        fine.add(m);
      };
      const hPanel = (x0, y0, x1, y1, zz, mk) => {
        const m = mesh(new THREE.PlaneGeometry(x1 - x0, y1 - y0), mk(x1 - x0, y1 - y0), { cast: false });
        m.position.copy(V((x0 + x1) / 2, (y0 + y1) / 2, zz));
        m.rotation.x = -Math.PI / 2;
        fine.add(m);
      };
      const box = (list, mat, oo) => fine.add(mesh(mergeGeometries(list), mat, oo));

      // 벽: 객석 옆은 나무 살 흡음벽, 무대 옆과 뒷벽은 패브릭 흡음 패널
      const wS = Z(st.winS.z0) - 0.1, wN = Z(st.winN.z0) - 0.05;
      // 남쪽 벽 패널은 문 자리를 비운다 (문 위로만 덮는다)
      const holes = (DOORS[st.level] || []).filter(d => d[1] === d[3] && Math.abs(d[1] - st.box[0][1]) < 0.01).map(d => [Math.min(d[0], d[2]), Math.max(d[0], d[2])]).map(([h0, h1]) => [h0, h1, h0 < xSt ? sz : 0]);
      const sWall = (x0, x1, z0, z1, mk) => {
        let cur = x0;
        holes.filter(h => h[0] > x0 && h[1] < x1).sort((p, q) => p[0] - q[0]).forEach(([h0, h1, hb]) => {
          vPanel([cur, yS], [h0 - 0.05, yS], z0, z1, mk);
          if (z1 - hb - 2.18 > 0.1) vPanel([h0 - 0.05, yS], [h1 + 0.05, yS], hb + 2.18, z1, mk);
          cur = h1 + 0.05;
        });
        vPanel([cur, yS], [x1, yS], z0, z1, mk);
      };
      sWall(xSt, xE, 0.05, wS, sSlat);
      vPanel([xSt, yN], [st.strip, yN], 0.05, wN, sSlat);
      sWall(xW, xSt, sz, wS, sFab);
      vPanel([xW, yN], [xSt, yN], sz, wN, sFab);
      if (st.rise) vPanel([xE, yS], [xE, yN], tierZ(st, st.rows - 1), Z(st.winE.z0) - 0.1, sFab);
      else vPanel([xE, yS], [xE, yN], Z(EL[st.upper]) - 0.3, Z(st.winE.z0) - 0.1, sFab);   // 뒤 띠 위, 위층 창 아래의 띠
      vPanel([xW + 0.02, yS], [xW + 0.02, st.led.y0 - 0.15], sz, top - 0.4, sFab);
      vPanel([xW + 0.02, st.led.y1 + 0.15], [xW + 0.02, yN], sz, top - 0.4, sFab);
      vPanel([xW + 0.02, st.led.y0 - 0.15], [xW + 0.02, st.led.y1 + 0.15], Z(st.led.z1) + 0.12, top - 0.4, sFab);

      // 바닥: 무대는 검게 칠한 마루, 객석은 카펫
      hPanel(xW, yS, xSt, yN, sz + 0.004, sPlank);
      if (!st.rise) hPanel(xSt + 0.05, yS, xBack, yN, 0.07, sCarpet);
      else {
        hPanel(xSt + 0.05, yS, st.rowX0 + st.rowD, yN, 0.07, sCarpet);
        hPanel(st.rowX0 + st.rowD, st.aisle[0], st.strip, st.aisle[1], 0.07, sCarpet);
        const nosing = [], glow = [];
        for (let k = 1; k < st.rows; k++) {
          const x0 = st.rowX0 + st.rowD * k, last = k === st.rows - 1, x1 = last ? xE : x0 + st.rowD, tz = tierZ(st, k), mid = (tierZ(st, k - 1) + tz) / 2;
          (last ? [[yS, yN]] : [[yS, st.aisle[0]], [st.aisle[1], yN]]).forEach(([a, b]) => {
            hPanel(x0, a, x1, b, tz + 0.004, sCarpet);
            nosing.push(boxGeo(x0 - 0.004, a, x0 + 0.045, b, tz - 0.03, tz + 0.008));
          });
          st.lanes.forEach(([a, b]) => {
            glow.push(boxGeo(x0 - 0.016, a + 0.08, x0 - 0.004, b - 0.08, tz - 0.07, tz - 0.045), boxGeo(x0 - 0.336, a + 0.08, x0 - 0.324, b - 0.08, mid - 0.07, mid - 0.045));
            nosing.push(boxGeo(x0 - 0.324, a, x0 - 0.275, b, mid - 0.004, mid + 0.006));
          });
        }
        box(nosing, mNosing, { cast: false });
        box(glow, mGlowWarm, { cast: false, recv: false });
        // 진입로 유리 난간 위 손스침
        const rails = [], kR = Math.round((st.strip - st.rowX0) / st.rowD);
        for (let k = 1; k < kR; k++) st.aisle.forEach(y => rails.push(slopeGeo(st.rowX0 + st.rowD * k, st.rowX0 + st.rowD * (k + 1), y, 0.06, tierZ(st, k) + 1.0, tierZ(st, k + 1) + 1.0, tierZ(st, k) + 1.04, tierZ(st, k + 1) + 1.04)));
        box(rails, mRail, { cast: false });
      }

      // 객석 의자: 접이식 극장 의자 (천 방석·등받이, 팔걸이, 옆판)
      const seats = seatsOf(st).map(s => ({ x: s.x, y: s.y, z: Z(s.z) + (st.rise ? 0.004 : 0.07), dx: -1, dy: 0 }));
      const seatM = [furn(seatFab, mSeatFab, seats, fine), furn(seatFrame, mSeatFrame, seats, fine)];

      // 무대: 소파(둥근 모서리), 낮은 탁자, 오르는 계단, 옆 막
      const sofas = set.seats.filter(s => s.kind === 'sofa').map(s => ({ x: s.x, y: s.y, z: sz, dx: s.face[0], dy: s.face[1] }));
      furn(sofaFab, mSofaFab, sofas, fine);
      furn(sofaLeg, mDarkMetal, sofas, fine);
      const tops = [], legs = [];
      set.tables.forEach(([a, b, c, d]) => {
        const q = new RoundedBoxGeometry(c - a, 0.05, d - b, 3, 0.02); q.translate((a + c) / 2 - CX, sz + 0.4, -((b + d) / 2 - CY)); tops.push(q);
        [[a + 0.1, b + 0.1], [c - 0.1, b + 0.1], [a + 0.1, d - 0.1], [c - 0.1, d - 0.1]].forEach(([x, y]) => legs.push(boxGeo(x - 0.02, y - 0.02, x + 0.02, y + 0.02, sz, sz + 0.38)));
      });
      box(tops, mTop);
      box(legs, mDarkMetal);
      const steps = [], nStep = Math.round(sz / 0.17);
      (st.key === 's1' ? [st.aisle] : [[yN - 1.35, yN - 0.15]])   /* 스튜디오 2: 북쪽은 계단, 남쪽은 수직 리프트 */.forEach(([a, b]) => { for (let i = 0; i < nStep - 1; i++) steps.push(boxGeo(xSt + 0.27 * i, a, xSt + 0.27 * (i + 1), b, 0.05, sz - (sz / nStep) * (i + 1))); });
      box(steps, mTier);
      [[yS + 0.02, st.led.y0 - 0.2], [st.led.y1 + 0.2, yN - 0.02]].forEach(([a, b]) => {
        const w = b - a, hh = top - 0.5 - sz, geo = new THREE.PlaneGeometry(w, hh, Math.round(w * 30), 1), p = geo.attributes.position;
        for (let i = 0; i < p.count; i++) p.setZ(i, Math.sin(p.getX(i) * 24) * 0.05);
        geo.computeVertexNormals();
        const m = mesh(geo, mVelvet);
        m.position.copy(V(xW + 0.14, (a + b) / 2, sz + hh / 2));
        m.rotation.y = Math.PI / 2;
        fine.add(m);
      });

      // 문과 유도등. 벽 안쪽 면에 붙인다 (north: 신촌로 쪽 벽)
      const leaf = [], frame = [], sign = [];
      // 유도등 앞면: 달리는 사람 그림
      const sgP = [], sgU = [];
      const face = (a, b, e0, e1) => [[a, e0, 0, 0], [b, e0, 1, 0], [b, e1, 1, 1], [a, e0, 0, 0], [b, e1, 1, 1], [a, e1, 0, 1]].forEach(([q, e, u, v]) => { sgP.push(q[0] - CX, e, -(q[1] - CY)); sgU.push(u, v); });
      const door = (x0, x1, north, zb, closed) => {
        const y = north ? yN : yS, s = north ? -1 : 1, ys2 = (a, b) => [Math.min(y + s * a, y + s * b), Math.max(y + s * a, y + s * b)];
        const [l0, l1] = ys2(0.005, 0.045), [f0, f1] = ys2(0, 0.06), [h0, h1] = ys2(0.05, 0.09), [g0, g1] = ys2(0.02, 0.07), xm = (x0 + x1) / 2;
        if (!closed) { /* 드나드는 문: 문짝은 층 모델의 열린 문짝을 쓴다 */ } else if (x1 - x0 > 1.3) leaf.push(boxGeo(x0 + 0.03, l0, xm - 0.01, l1, zb, zb + 2.1), boxGeo(xm + 0.01, l0, x1 - 0.03, l1, zb, zb + 2.1));
        else leaf.push(boxGeo(x0 + 0.03, l0, x1 - 0.03, l1, zb, zb + 2.1));
        frame.push(boxGeo(x0 - 0.05, f0, x0 + 0.03, f1, zb, zb + 2.18), boxGeo(x1 - 0.03, f0, x1 + 0.05, f1, zb, zb + 2.18), boxGeo(x0 - 0.05, f0, x1 + 0.05, f1, zb + 2.1, zb + 2.18));
        if (closed) frame.push(boxGeo(x0 + 0.1, h0, x1 - 0.1, h1, zb + 0.95, zb + 0.99));
        sign.push(boxGeo(xm - 0.24, g0, xm + 0.24, g1, zb + 2.29, zb + 2.47));
        face([xm + 0.23 * s, y + s * 0.073], [xm - 0.23 * s, y + s * 0.073], zb + 2.3, zb + 2.46);
      };
      if (st.exitN) door(st.exitN[0], st.exitN[2], true, 0.07, true);   // 신촌로 쪽 비상구는 닫아 둔다
      if (st.exitS) door(st.exitS[0], st.exitS[2], false, 0.07, true);
      if (st.wing) door(st.wing.door[0], st.wing.door[2], false, sz);
      if (st.rise) sign.push(boxGeo(st.strip - 0.06, (st.aisle[0] + st.aisle[1]) / 2 - 0.24, st.strip - 0.01, (st.aisle[0] + st.aisle[1]) / 2 + 0.24, 2.3, 2.48));
      if (leaf.length) box(leaf, mDoor);
      box(frame, mDarkMetal);
      box(sign, mExit, { cast: false, recv: false });
      if (st.rise) { const ym = (st.aisle[0] + st.aisle[1]) / 2; face([st.strip - 0.063, ym - 0.23], [st.strip - 0.063, ym + 0.23], 2.31, 2.47); }
      const sgG = new THREE.BufferGeometry();
      sgG.setAttribute('position', new THREE.Float32BufferAttribute(sgP, 3)); sgG.setAttribute('uv', new THREE.Float32BufferAttribute(sgU, 2)); sgG.computeVertexNormals();
      fine.add(mesh(sgG, mExitSign, { cast: false, recv: false }));

      // 천장: 작은보, 공조 덕트와 취출구, 객석 등
      const sec = [], lampD = [], lampH = [], duct = [];
      for (let y = yS + 1.3; y < yN; y += 2.5) {
        sec.push(boxGeo(xW, y - 0.1, xE, y + 0.1, top - 0.8, top - 0.38));
        [11.6, 13.6, 17.4, 19.3].filter(x => x < xE - 0.3).forEach(x => {
          const d = new THREE.CircleGeometry(0.075, 16); d.rotateX(Math.PI / 2); d.translate(x - CX, top - 0.925, -(y - CY)); lampD.push(d);
          const hsg = new THREE.CylinderGeometry(0.095, 0.095, 0.12, 16); hsg.translate(x - CX, top - 0.86, -(y - CY)); lampH.push(hsg);
        });
      }
      [12.6, 18.5].filter(x => x < xE - 0.5).forEach(x => {
        const d = new THREE.CylinderGeometry(0.26, 0.26, yN - yS - 0.6, 20); d.rotateX(Math.PI / 2); d.translate(x - CX, top - 1.14, -((yS + yN) / 2 - CY)); duct.push(d);
        for (let y = yS + 1.6; y < yN - 1; y += 2.4) { const q = new THREE.CylinderGeometry(0.13, 0.2, 0.2, 16); q.translate(x - CX, top - 1.48, -(y - CY)); duct.push(q); }
      });
      box(sec, mSec, { cast: false });
      box(lampH, mDarkMetal, { cast: false });
      box(lampD, mLampD, { cast: false, recv: false });
      box(duct, mDuct, { cast: false });

      // 무대 조명기: 파이프에 매단 통과 렌즈. 앞줄은 무대 정면, 뒷줄은 색 조명
      [5.6, 8.8, 10.6, 12.2].forEach((x, xi) => {
        for (let y = cy - 4.5, j = 0; y <= cy + 4.6; y += 1.5, j++) {
          const grp = new THREE.Group(), head = new THREE.Group();
          grp.position.copy(V(x, y, gz - 0.36));
          head.add(new THREE.Mesh(canGeo, mDarkMetal), new THREE.Mesh(lensGeo, xi ? lWarm : j % 2 ? lCyan : lPink));
          grp.add(new THREE.Mesh(yokeGeo, mDarkMetal), head);
          fine.add(grp);
          grp.updateWorldMatrix(true, false);
          head.lookAt(xi ? V(7.6, cy + (y - cy) * 0.7, st.stageZ + 1.2) : V(8.0, y, st.stageZ + 0.6));   // lookAt은 세계 좌표
        }
      });
      // 라인 어레이 스피커 (무대 앞 양옆)
      const spk = Math.min(5.2, (yN - yS) / 2 - 0.75);
      [cy - spk, cy + spk].forEach(y => {
        for (let i = 0; i < 6; i++) {
          const b = mesh(new THREE.BoxGeometry(0.42, 0.25, 0.74), mSpk);
          b.position.copy(V(10.05 - 0.012 * i * i, y, gz - 0.35 - 0.265 * i));
          b.rotation.z = -0.045 * i;
          fine.add(b);
        }
        fine.add(mesh(boxGeo(10.03, y - 0.02, 10.07, y + 0.02, gz - 0.22, gz), mDarkMetal, { cast: false }));
      });

      // 조명: 그림자를 내는 무대 정면 조명 하나와 객석 등
      const key = new THREE.SpotLight(0xfff2e0, st.rise ? 260 : 200, 0, 0.6, 0.55, 2);
      key.position.copy(V(12.2, cy, gz - 0.5));
      key.target.position.copy(V(7.4, cy, sz + 0.8));
      key.castShadow = true;
      key.shadow.mapSize.set(1024, 1024);
      key.shadow.bias = -0.0006;
      Object.assign(key.shadow.camera, { near: 1, far: 18 });
      fine.add(key, key.target);
      const xl = Math.min(16.6, xE - 1.4);
      [[12.6, cy, gz + 0.1, 14], [xl, cy - 3.4, gz + 0.3, 12], [xl, cy + 3.4, gz + 0.3, 12]].forEach(([x, y, zz, p]) => {
        const pl = new THREE.PointLight(0xffdcb0, p, 0, 2);
        pl.position.copy(V(x, y, zz));
        fine.add(pl);
      });
      fine.visible = false;
      FINE[st.key] = { st, S, fine, seatM, coarse: [S.sofas, S.units, S.tables], walk: st.key === 's1' ? 'walk1' : 'walk2' };
    };
    buildFine(S1);
    buildFine(S2);
  }
  // 상세 실내와 간략 모형, 사람을 보기에 맞춰 켜고 끈다. 걷기에서는 사람을 빼고 빈 스튜디오를 본다
  function applyFine() {
    const v = state.view;
    Object.values(FINE).forEach(F => {
      const walking = !!WALKS[v], on = v === F.st.key || walking, stand = F.st.key === 's2' && state.s2mode === 'stand', S = F.S;
      F.fine.visible = on;
      F.coarse.forEach(m => (m.visible = !on));
      S.seats.visible = !on && !stand;
      F.seatM.forEach(m => (m.visible = !stand));
      S.aud.forEach(m => (m.visible = !walking && !stand));
      (S.stand || []).forEach(m => (m.visible = !walking && stand));
      [...S.cast, ...(S.crew || [])].forEach(m => (m.visible = !walking));
    });
  }

  // 건물 전체를 걸어 다니는 보기. 끌어서 둘러보고, 바닥을 누르거나 방향키·WASD로 걷는다.
  // 벽은 통과하지 못하고 문과 열린 개구부로만 지나간다. 층은 승강기와 계단 앞에서만 바꾼다.
  const walk = { on: false, lv: 'B1', x: 0, y: 0, eye: 0, yaw: 0, pitch: 0, up: false, keys: new Set(), to: null, drag: null, hover: false, sig: '', acc: 1 };
  const WALKS = {
    walk: { lv: 'B1', x: 24.2, y: 22.6, pitch: 0 },                     // 로비, 주 출입구 안쪽
    walk1: { lv: 'B1', x: 19.45, y: 21.7, pitch: -0.2, up: true },      // 스튜디오 1 맨 뒷단
    walk2: { lv: '2F', x: 18.3, y: 22.1, pitch: -0.05 },                // 스튜디오 2 맨 뒤
  }, EYE = 1.6, RAD = 0.25;
  // 걸어 오르는 계단 두 곳: 서쪽 줄(반 층) → 남쪽 참 → 동쪽 줄(위층까지). yT 북쪽은 그 층의 계단참
  const STAIRS = [
    { x0: 12.1, x1: 15.1, y0: 9.1, yL: 10.5, yT: 13.9, xm: 13.6, on: id => LEVELS.find(l => l.id === id).rooms.some(r => r.id === 'stair2') },   // 비상계단 (1~7층)
    { x0: 24.9, x1: 27.5, y0: 9.3, yL: 10.5, yT: 13.7, xm: 26.2, on: () => true },                                                                  // 공용 계단 (전 층)
  ];
  const LIDS = LEVELS.map(l => l.id), stairAdj = (S, id, d) => { const n = LIDS[LIDS.indexOf(id) + d]; return n && S.on(n) ? n : null; };
  const inR = (x, y, p) => x > p[0][0] && x < p[2][0] && y > p[0][1] && y < p[2][1];
  const rectD = (x, y, p) => Math.hypot(Math.max(p[0][0] - x, 0, x - p[2][0]), Math.max(p[0][1] - y, 0, y - p[2][1]));
  // 서 있는 자리의 바닥 높이 (그 층 바닥 기준). 스튜디오 1의 맨 뒷단은 화장실·전실 위를 건너므로 위·아래(up)를 따로 기억한다
  const floorH = (lv, x, y) => {
    if (lv === 'B1') {
      const st = S1;
      if (inR(x, y, st.box)) {
        if (x >= st.strip) return walk.up ? tierZ(st, st.rows - 1) : 0;
        const h = x < st.stage[2][0] ? st.stageZ - st.z0 : y > st.aisle[0] && y < st.aisle[1] ? 0 : tierZ(st, Math.max(0, Math.floor((x - st.rowX0) / st.rowD)));
        walk.up = h > 1.5;
        return h;
      }
      walk.up = false;
      const r = st.wing.raise, [s0, s1] = st.wing.steps;   // 후면 통로 서쪽 끝: 무대 높이 대기 자리와 계단
      if (y > r[0][1] && y < r[2][1] && x < s1) return x < s0 ? st.stageZ - st.z0 : ((s1 - x) / (s1 - s0)) * (st.stageZ - st.z0);
      return 0;
    }
    if (lv === '2F' && inR(x, y, S2.box) && x < S2.stage[2][0]) return S2.stageZ - S2.z0;
    for (const S of STAIRS) if (x > S.x0 && x < S.x1 && y > S.y0 && y < S.yT && S.on(lv)) {
      const H = L(lv).fullH, t = Math.max(0, Math.min(1, (S.yT - y) / (S.yT - S.yL)));
      return x < S.xm ? (H / 2) * t : H - (H / 2) * t;
    }
    return 0;
  };
  const inStudio = () => (walk.lv === 'B1' && inR(walk.x, walk.y, S1.box) && (walk.x < S1.strip || walk.up)) || (walk.lv === '2F' && inR(walk.x, walk.y, [[4.6, 16.6], 0, [19.1, 27.6]]));
  // 층마다 막는 선분: 외곽선, 방의 벽, 승강기·계단·샤프트. 문과 열린 개구부 구간은 뺀다
  const SEG = {};
  const segsOf = id => (SEG[id] ||= (() => {
    const lv = LEVELS.find(l => l.id === id), out = [], doors = DOORS[id] || [];
    const add = (a, b) => {
      const ax = a[0] === b[0] ? 1 : a[1] === b[1] ? 0 : -1;
      if (ax < 0) {   // 사선 벽: 같은 선 위의 문(주 출입구)만 뺀다
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]), tOf = p => ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / len, at = t => [a[0] + (b[0] - a[0]) * t / len, a[1] + (b[1] - a[1]) * t / len];
        const cuts = doors.filter(d => distSeg([d[0], d[1]], a, b) < 0.05 && distSeg([d[2], d[3]], a, b) < 0.05).map(d => [tOf([d[0], d[1]]), tOf([d[2], d[3]])].sort((p, q) => p - q)).sort((p, q) => p[0] - q[0]);
        let cur = 0;
        cuts.forEach(([p, q]) => { if (p - cur > 0.02) out.push([at(cur), at(p)]); cur = Math.max(cur, q); });
        if (len - cur > 0.02) out.push([at(cur), b]);
        return;
      }
      const c = a[1 - ax], lo = Math.min(a[ax], b[ax]), hi = Math.max(a[ax], b[ax]), pt = v => (ax ? [c, v] : [v, c]);
      const cuts = doors.filter(d => d[1 - ax] === d[3 - ax] && Math.abs(d[1 - ax] - c) < 0.01).map(d => [Math.min(d[ax], d[ax + 2]), Math.max(d[ax], d[ax + 2])]).filter(([p, q]) => q > lo && p < hi).sort((p, q) => p[0] - q[0]);
      let cur = lo;
      cuts.forEach(([p, q]) => { if (p - cur > 0.02) out.push([pt(cur), pt(p)]); cur = Math.max(cur, q); });
      if (hi - cur > 0.02) out.push([pt(cur), pt(hi)]);
    };
    const poly = p => p.forEach((a, k) => add(a, p[(k + 1) % p.length]));
    poly(OUTLINE[lv.outline]);
    lv.rooms.forEach(r => { if (r.walls !== 0 || r.out) poly(r.p); });
    if (id !== 'RF') {
      poly(CORE_PARTS.ps.p);
      out.push([[22.1, 11.6], [22.1, 14.9]], [[24.7, 11.6], [24.7, 14.9]], [[22.1, 14.9], [24.7, 14.9]], [[22.1, 11.6], [22.75, 11.6]], [[24.05, 11.6], [24.7, 11.6]]);   // 직원 승강기: 남쪽(직원 홀) 문만 연다
    }
    STAIRS.forEach(S => {
      if (!S.on(id)) return;
      out.push([[S.xm, S.yL], [S.xm, S.yT]]);                                        // 두 줄 사이 난간
      if (!stairAdj(S, id, -1)) out.push([[S.xm, S.yT], [S.x1, S.yT]]);              // 맨 아래층: 내려가는 줄 없음
      if (!stairAdj(S, id, 1)) out.push([[S.x0, S.yT], [S.xm, S.yT]]);               // 맨 위층: 올라가는 줄 없음
    });
    { const q = CORE_PARTS.stair.p; out.push([q[0], q[1]], [q[0], q[3]], [q[1], q[2]].map(v => v)); }
    if (id === 'B1') S1.aisle.forEach(y => out.push([[S1.rowX0 + S1.rowD, y], [S1.strip, y]]));   // 진입로 유리 난간
    if (['B2', 'B3', 'B4'].includes(id)) {   // 회전 경사로 안쪽 벽 (모델과 같은 선)
      const pn = arcP(RAMP.cN, RAMP.ri, 90, 0, 1, 16), ps = Array.from({ length: 14 }, (_, i) => { const t = (RAMP.noseDeg * i / 13) * Math.PI / 180; return [RAMP.cS[0] - RAMP.ri * Math.cos(t), RAMP.cS[1] - RAMP.ri * Math.sin(t)]; });
      [...pn, ...ps].forEach((q, i, all) => { if (i) out.push([all[i - 1], q]); });
    }
    return out;
  })());
  // 스튜디오 1 맨 뒷단 위에 있을 때: 스튜디오 벽과 난간, 진입로 위 끝만 막는다
  const UPPER = [...S1.box.map((a, k) => [a, S1.box[(k + 1) % 4]]), ...S1.aisle.map(y => [[S1.rowX0 + S1.rowD, y], [S1.strip, y]]), [[S1.strip, S1.aisle[0]], [S1.strip, S1.aisle[1]]]];
  const collide = (p, segs) => {
    for (let it = 0; it < 2; it++) for (const [a, b] of segs) {
      const dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((p.x - a[0]) * dx + (p.y - a[1]) * dy) / (dx * dx + dy * dy || 1)));
      const ex = p.x - (a[0] + dx * t), ey = p.y - (a[1] + dy * t), d = Math.hypot(ex, ey);
      if (d < RAD && d > 1e-6) { p.x += (ex / d) * (RAD - d); p.y += (ey / d) * (RAD - d); }
    }
  };
  // 가까이 있는 승강기·계단과 갈 수 있는 층
  const IDS = LEVELS.map(l => l.id), hasRoom = (id, rid) => LEVELS.find(l => l.id === id).rooms.some(r => r.id === rid);
  const nearLift = () => {
    const { x, y, lv } = walk, i = IDS.indexOf(lv), adj = f => [IDS[i - 1], IDS[i + 1]].filter(n => n && f(n));
    const sv = CORE_PARTS.evS.p, sp = CORE_PARTS.stair.p, c = [];
    if (lv !== 'RF' && (x < sv[0][0] || y < sv[0][1] || inR(x, y, sv))) c.push([rectD(x, y, sv), 'lift', IDS.filter(n => n !== 'RF')]);
    c.push([rectD(x, y, sp), 'stair', adj(() => true)]);
    if (EVV_LEVELS.includes(lv) && (y > 17.5 || inR(x, y, CORE_PARTS.evV.p))) c.push([y > 17.5 ? Math.hypot(x - 23.3, y - 17.5) - 0.3 : 0, 'vlift', EVV_LEVELS]);   // 문 앞이나 승강기 안
    if (hasRoom(lv, 'stair2') && inR(x, y, [[12.1, 9.1], 0, [15.1, 15.1]])) c.push([0, 'stair2', adj(n => hasRoom(n, 'stair2'))]);
    const best = c.filter(q => q[0] < 1.0).sort((p, q) => p[0] - q[0])[0];
    return best ? { kind: best[1], levels: best[2] } : null;
  };
  const whereNow = () => {
    const lv = LEVELS.find(l => l.id === walk.lv), p = [walk.x, walk.y];
    const r = (walk.up && lv.rooms.find(q => q.id === 's1')) || lv.rooms.find(q => q.c !== 'void' && q.id !== 'core' && inPoly(p, q.p)) || lv.rooms.find(q => inPoly(p, q.p));
    return { lv: lv.id, level: lv.name, room: r ? (r.id === 'core' ? '직원 홀 · 코어' : r.n) : '', near: nearLift() };
  };
  {
    const el = renderer.domElement, ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), nrm = new THREE.Vector3();
    ray.far = 16;
    el.addEventListener('pointerenter', () => (walk.hover = true));
    el.addEventListener('pointerleave', () => (walk.hover = false));
    el.addEventListener('pointerdown', e => { if (!walk.on) return; walk.drag = { x: e.clientX, y: e.clientY, moved: 0 }; el.setPointerCapture(e.pointerId); });
    el.addEventListener('pointermove', e => {
      const d = walk.drag;
      if (!walk.on || !d) return;
      const dx = e.clientX - d.x, dy = e.clientY - d.y;
      d.x = e.clientX; d.y = e.clientY; d.moved += Math.abs(dx) + Math.abs(dy);
      walk.yaw += dx * 0.0042;
      walk.pitch = Math.max(-1.25, Math.min(1.25, walk.pitch + dy * 0.0042));
    });
    el.addEventListener('pointerup', e => {
      const d = walk.drag;
      walk.drag = null;
      if (!walk.on || !d || d.moved > 6) return;
      const r = el.getBoundingClientRect();
      ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ndc, camera);
      const hit = ray.intersectObject(L(walk.lv).g, true).find(h => h.face && h.object.visible && h.object.parent.visible && nrm.copy(h.face.normal).transformDirection(h.object.matrixWorld).y > 0.7);
      if (hit) walk.to = { x: hit.point.x + CX, y: CY - hit.point.z };
    });
    el.addEventListener('wheel', e => {
      if (!walk.on) return;
      e.preventDefault();
      const s = e.deltaY < 0 ? 0.6 : -0.6;
      walk.to = { x: walk.x - Math.sin(walk.yaw) * s, y: walk.y + Math.cos(walk.yaw) * s };
    }, { passive: false });
    const KEYS = { ArrowUp: 'f', KeyW: 'f', ArrowDown: 'b', KeyS: 'b', ArrowLeft: 'l', KeyA: 'l', ArrowRight: 'r', KeyD: 'r' };
    addEventListener('keydown', e => { const k = KEYS[e.code]; if (!walk.on || !k || !walk.hover || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return; e.preventDefault(); walk.keys.add(k); walk.to = null; });
    addEventListener('keyup', e => walk.keys.delete(KEYS[e.code]));
  }
  // 걷기 보기 전용: 천장 조명판(2.4m 간격)과, 서 있는 자리를 밝히는 실내 조명
  const mPanelLamp = G(0xfff4e0, 2.0, 2.6);
  const walkLamps = [], walkLight = new THREE.PointLight(0xfff0dc, 0, 11, 1.4);
  walkLight.castShadow = true;   // 가구와 사람이 바닥·벽에 그림자를 떨군다
  walkLight.shadow.mapSize.set(512, 512);
  walkLight.shadow.bias = -0.004;
  walkLight.shadow.camera.near = 0.1;
  walkLight.shadow.camera.far = 11;
  scene.add(walkLight);
  // ── 화장실·샤워실: 변기 칸, 소변기, 세면대, 거울 ─────────────────
  //  문이 없는 긴 벽(S)을 따라 문에서 먼 끝부터 변기 칸 → 소변기(남) → 세면대 순으로 놓는다. 통로는 S 맞은편에 남긴다
  {
    const mWhite = M(0xf4f4f1, { roughness: 0.2 }), mPart = M(0x8fa3b5, { roughness: 0.55 }), mPartF = M(0xc8a7a0, { roughness: 0.55 }), mTop = M(0x3b3e44, { roughness: 0.25 }), mMirror = M(0xcfe1ea, { roughness: 0.05, metalness: 0.9 }), mTray = M(0xdfe3e6, { roughness: 0.3 });
    lvObjs.forEach(o => {
      const white = [], part = [], partF = [], top = [], metal = [], mirror = [], tray = [], wood = [];
      o.lv.rooms.forEach(r => {
        const isWc = /^wc/.test(r.id), isSh = /^shower/.test(r.id);
        if (!isWc && !isSh) return;
        if (r.acc) {   // 장애인·다목적 화장실: 대변기 하나, 양옆 손잡이, 낮은 세면대, 거울 [벽 원점 x, y, 벽 방향(0 서쪽 벽, 1 남쪽 벽), 변기 자리, 세면대 자리]
          const [ox, oy, rot, uT, uB] = ACC_FIX[r.id];
          const lb = (u0, u1, v0, v1, za, zb) => (rot ? boxGeo(ox + u0, oy + v0, ox + u1, oy + v1, za, zb) : boxGeo(ox + v0, oy + u0, ox + v1, oy + u1, za, zb));
          white.push(lb(uT - 0.2, uT + 0.2, 0.06, 0.24, 0.4, 0.82), lb(uT - 0.19, uT + 0.19, 0.24, 0.72, 0.02, 0.43), lb(uB - 0.28, uB + 0.28, 0.06, 0.46, 0.68, 0.8));
          metal.push(lb(uT - 0.42, uT - 0.38, 0.06, 0.78, 0.68, 0.72), lb(uT + 0.38, uT + 0.42, 0.06, 0.78, 0.68, 0.72), lb(uB - 0.02, uB + 0.02, 0.08, 0.14, 0.8, 0.95));
          mirror.push(lb(uB - 0.25, uB + 0.25, 0.05, 0.07, 0.95, 1.65));
          return;
        }
        const xs = r.p.map(q => q[0]), ys = r.p.map(q => q[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
        const d = (DOORS[o.lv.id] || []).find(q => { const mx = (q[0] + q[2]) / 2, my = (q[1] + q[3]) / 2; return mx > x0 - 0.05 && mx < x1 + 0.05 && my > y0 - 0.05 && my < y1 + 0.05 && (Math.abs(mx - x0) < 0.06 || Math.abs(mx - x1) < 0.06 || Math.abs(my - y0) < 0.06 || Math.abs(my - y1) < 0.06); });
        if (!d) return;
        const mx = (d[0] + d[2]) / 2, my = (d[1] + d[3]) / 2, onX = Math.abs(mx - x0) < 0.06 || Math.abs(mx - x1) < 0.06;   // 문이 동·서 벽에 있다
        const W = x1 - x0, H = y1 - y0;
        // S: 세로 벽(x 고정)인가, 그 좌표, 통로 쪽 방향, 칸을 시작하는 끝과 진행 방향
        let vert, sc, dir, s0, sd, L;
        if (onX ? H >= W : W > H) {   // 문이 긴 벽에 있다 → 맞은편 벽
          vert = onX; sc = vert ? (Math.abs(mx - x0) < 0.06 ? x1 : x0) : (Math.abs(my - y0) < 0.06 ? y1 : y0);
          const dc = vert ? my : mx, lo = vert ? y0 : x0, hi = vert ? y1 : x1;
          L = hi - lo; if (dc - lo < hi - dc) { s0 = hi; sd = -1; } else { s0 = lo; sd = 1; }
        } else {                       // 문이 짧은 벽에 있다 → 문 가운데에서 먼 긴 벽, 문 맞은편 끝에서 시작
          vert = !onX; const dc = vert ? mx : my, lo = vert ? x0 : y0, hi = vert ? x1 : y1;
          sc = dc - lo > hi - dc + 0.01 ? lo : hi - dc > dc - lo + 0.01 ? hi : lo;
          const a0 = vert ? y0 : x0, a1 = vert ? y1 : x1, dw = vert ? my : mx;
          L = a1 - a0; if (Math.abs(dw - a0) < 0.06) { s0 = a1; sd = -1; } else { s0 = a0; sd = 1; }
        }
        dir = sc === (vert ? x0 : y0) ? 1 : -1;
        const pt = (sv, t) => (vert ? [sc + dir * t, s0 + sd * sv] : [s0 + sd * sv, sc + dir * t]);
        const bx = (sa, sb, ta, tb, za, zb) => { const [ax, ay] = pt(sa, ta), [bx2, by] = pt(sb, tb); return boxGeo(Math.min(ax, bx2), Math.min(ay, by), Math.max(ax, bx2), Math.max(ay, by), za, zb); };
        const cylAt = (sv, t, r0, r1, z0, z1, st = 1) => { const q = new THREE.CylinderGeometry(r0, r1, z1 - z0, 20); q.scale(vert ? st : 1, 1, vert ? 1 : st); const [x, y] = pt(sv, t); q.translate(x - CX, (z0 + z1) / 2, -(y - CY)); return q; };
        const P = /F/.test(r.id) ? partF : part, male = !/F/.test(r.id), wl = 0.1;   // 벽 두께 여유
        let c = wl;
        if (isSh) {
          // 샤워 칸 2개, 긴 의자
          for (let i = 0; i < 2; i++, c += 1.0) {
            tray.push(bx(c, c + 1.0, wl, 1.1, 0.02, 0.06));
            P.push(bx(c + 0.985, c + 1.015, wl, 1.1, 0.1, 2.0), bx(c + 0.3, c + 0.95, 1.085, 1.115, 0.1, 2.0));
            metal.push(bx(c + 0.48, c + 0.52, wl, wl + 0.03, 1.0, 2.05), bx(c + 0.42, c + 0.58, wl, wl + 0.18, 2.03, 2.06), bx(c + 0.44, c + 0.56, wl, wl + 0.06, 1.0, 1.12));
          }
          if (L - c > 1.0) { wood.push(bx(c + 0.25, Math.min(L - 0.15, c + 1.25), wl + 0.05, wl + 0.45, 0.4, 0.45)); metal.push(bx(c + 0.3, c + 0.34, wl + 0.1, wl + 0.4, 0.02, 0.4), bx(Math.min(L - 0.15, c + 1.25) - 0.09, Math.min(L - 0.15, c + 1.25) - 0.05, wl + 0.1, wl + 0.4, 0.02, 0.4)); }
          return;
        }
        const nb = L >= 5 ? 2 : 1, lenB = nb * 0.8 + 0.2, nu = male ? (L >= 5 ? 2 : 1) : 0;
        const Wp = vert ? W : H, narrow = Wp < 2.3;   // 폭이 좁은 방은 변기 칸 2개를 먼 끝에 나란히 놓고, 소변기와 세면대만 긴 벽에 붙인다
        const ns = narrow ? 0 : Math.max(1, Math.min(4, Math.floor((L - 2 * wl - lenB - nu * 0.75 - 0.1) / 0.95)));
        if (narrow) {
          const sw = (Wp - 2 * wl) / 2;
          for (let i = 0; i < 2; i++) {
            const t0 = wl + i * sw, tc = t0 + sw / 2;
            if (i) P.push(bx(wl, 1.45, t0 - 0.015, t0 + 0.015, 0.15, 2.0));
            P.push(bx(1.435, 1.465, t0, t0 + 0.12, 0.15, 2.0), bx(1.435, 1.465, t0 + sw - 0.12, t0 + sw, 0.15, 2.0), bx(1.44, 1.46, t0 + 0.12, t0 + sw - 0.12, 0.2, 1.95));
            white.push(cylAt(wl + 0.44, tc, 0.19, 0.14, 0.02, 0.4), bx(wl, wl + 0.2, tc - 0.18, tc + 0.18, 0.36, 0.78));
            metal.push(bx(1.465, 1.495, t0 + 0.16, t0 + 0.2, 0.95, 1.07));
          }
          c = 1.7;
        } else P.push(bx(c - 0.015, c + 0.015, wl, 1.45, 0.15, 2.0));
        for (let i = 0; i < ns; i++, c += 0.95) {
          P.push(bx(c + 0.935, c + 0.965, wl, 1.45, 0.15, 2.0), bx(c, c + 0.17, 1.435, 1.465, 0.15, 2.0), bx(c + 0.82, c + 0.95, 1.435, 1.465, 0.15, 2.0));
          if (i === ns - 1) P.push(bx(c + 0.8, c + 0.83, 0.8, 1.44, 0.2, 1.95));        // 마지막 칸은 문을 안으로 열어 둔다
          else P.push(bx(c + 0.17, c + 0.82, 1.44, 1.46, 0.2, 1.95));
          metal.push(bx(c + 0.2, c + 0.24, 1.46, 1.49, 0.95, 1.07));
          white.push(cylAt(c + 0.475, wl + 0.42, 0.19, 0.14, 0.02, 0.4, 1.3), bx(c + 0.29, c + 0.66, wl, wl + 0.2, 0.36, 0.78));
          const seat = new THREE.TorusGeometry(0.155, 0.03, 8, 20); seat.rotateX(Math.PI / 2); seat.scale(vert ? 1.3 : 1, 1, vert ? 1 : 1.3); const [sx, sy] = pt(c + 0.475, wl + 0.42); seat.translate(sx - CX, 0.41, -(sy - CY)); white.push(seat);
          metal.push(bx(c + 0.44, c + 0.51, wl + 0.06, wl + 0.12, 0.78, 0.8), bx(c + 0.06, c + 0.09, wl + 0.5, wl + 0.64, 0.62, 0.74));   // 물 내림 단추, 휴지 걸이
        }
        for (let i = 0; i < nu; i++, c += 0.75) {
          white.push(bx(c + 0.2, c + 0.55, wl, wl + 0.3, 0.38, 1.02), bx(c + 0.23, c + 0.52, wl + 0.3, wl + 0.36, 0.38, 0.6));
          metal.push(bx(c + 0.355, c + 0.395, wl, wl + 0.06, 1.02, 1.2));
          P.push(bx(c + 0.72, c + 0.75, wl, 0.5, 0.45, 1.4));
        }
        // 세면대: 남은 길이 가운데에 놓는다
        const b0 = c + Math.max(0.1, (L - wl - c - nb * 0.8) / 2), b1 = b0 + nb * 0.8;
        top.push(bx(b0, b1, wl, 0.55, 0.8, 0.85)); P.push(bx(b0 + 0.03, b1 - 0.03, wl, 0.5, 0.25, 0.8));
        for (let i = 0; i < nb; i++) { const cs = b0 + 0.4 + i * 0.8; white.push(cylAt(cs, wl + 0.3, 0.18, 0.13, 0.84, 0.93)); metal.push(bx(cs - 0.015, cs + 0.015, wl + 0.03, wl + 0.06, 0.85, 1.02), bx(cs - 0.015, cs + 0.015, wl + 0.03, wl + 0.17, 1.0, 1.02)); }
        mirror.push(bx(b0 + 0.05, b1 - 0.05, wl - 0.005, wl + 0.015, 1.05, 1.9));
      });
      const add = (list, mat, oo) => { if (list.length) o.g.add(mesh(mergeGeometries(list.map(q => { const k = q.index ? q.toNonIndexed() : q; k.deleteAttribute('uv'); return k; })), mat, oo)); };
      add(white, mWhite); add(part, mPart); add(partF, mPartF); add(top, mTop); add(metal, mSteel); add(mirror, mMirror, { cast: false }); add(tray, mTray); add(wood, mWood);
    });
  }

  // 천장 마감과 설비 (걷기 보기에서만 켠다)
  //  마감하는 방: 슬래브 밑에 설비 공간을 두고 600각 흡음 천장판을 단다. 매립 조명, 급기·환기 디퓨저, 스프링클러, 감지기
  //  라디오 스튜디오: 조명 파이프 그리드를 달아야 해서 천장을 더 높이고(슬래브 밑 0.45m) 어두운 흡음 마감으로 한다
  //  주차장·기계실: 천장을 마감하지 않고 덕트, 소화 배관, 케이블 트레이, 매단 등기구를 드러낸다
  const ceilTileTex = (() => {
    const cv = document.createElement('canvas'); cv.width = cv.height = 128;
    const c = cv.getContext('2d');
    c.fillStyle = '#efede7'; c.fillRect(0, 0, 128, 128);
    for (let k = 0; k < 500; k++) { c.fillStyle = `rgba(120,118,110,${0.05 + ((k * 37) % 10) / 100})`; c.fillRect((k * 53) % 128, (k * 97) % 128, 1.5, 1.5); }
    c.strokeStyle = '#c9c7c0'; c.lineWidth = 3; c.strokeRect(0, 0, 128, 128);
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1 / 0.6, 1 / 0.6); t.anisotropy = 8;
    return t;
  })();
  const mCeilPanel = new THREE.MeshStandardMaterial({ map: ceilTileTex, roughness: 0.95, side: THREE.DoubleSide });
  const mCeilPanelDark = M(0x1d1f23, { roughness: 1, side: THREE.DoubleSide });
  const mDiff = M(0xdcdad4, { roughness: 0.6 }), mSlot = M(0x3a3d42, { roughness: 0.8 }), mGalv = M(0xaeb4ba, { roughness: 0.45, metalness: 0.65 }), mFireP = M(0xb5392e, { roughness: 0.5, metalness: 0.3 }), mDet = M(0xf5f4f0, { roughness: 0.4 });
  const ceilOf = (o, r) => {
    if (!r || ['void', 'outdoor'].includes(r.c) || ['s1', 's2', 'stair2', 'ramp', 'apron', 'evV', 'psw', 'ad', 'pw', 'kx', 'buf2a', 'buf2b'].includes(r.id)) return null;
    if (o.lv.id === 'B1' && inR(...centroid(r.p), S1.box)) return null;   // 객석 뒷단 밑은 단 밑면이 천장이다
    if (o.lv.id === '2F' && inR(...centroid(r.p), S2.box)) return null;
    if (r.c === 'parking' || r.c === 'mech') return { open: true, h: o.fullH };
    if (r.id === 'r1' || r.id === 'r2') return { studio: true, h: Math.min(o.fullH - 0.45, 3.15) };
    return { h: Math.min(o.fullH - 0.4, Math.max(2.5, Math.min(3.0, o.fullH - 0.9))) };
  };
  lvObjs.forEach(o => {
    if (!o.fullH || o.lv.id === 'RF') return;
    const grp = new THREE.Group(), lamps = [], frame = [], slot = [], galv = [], fire = [], det = [], dark = [], tiles = [], tilesD = [];
    const roomAt = (x, y) => o.lv.rooms.find(q => inPoly([x, y], q.p));
    const fits = (r, x, y, hx, hy) => [[-hx, -hy], [hx, -hy], [hx, hy], [-hx, hy]].every(([a, b]) => roomAt(x + a, y + b) === r) && !COLS.some(c => Math.abs(c[0] - x) < hx + 0.5 && Math.abs(c[1] - y) < hy + 0.5);
    const lit = new Set();
    const lamp = (r, C, x, y) => {
      const rot = fits(r, x, y, 0.62, 0.17) ? 0 : fits(r, x, y, 0.17, 0.62) ? 1 : -1;
      if (rot < 0) return false;
      const hx = rot ? 0.15 : 0.6, hy = rot ? 0.6 : 0.15;
      if (C.open) { lamps.push(boxGeo(x - hx, y - hy * 0.5, x + hx, y + hy * 0.5, C.h - 0.4, C.h - 0.34)); dark.push(boxGeo(x - 0.01, y - 0.01, x + 0.01, y + 0.01, C.h - 0.34, C.h)); }
      else { lamps.push(boxGeo(x - hx, y - hy, x + hx, y + hy, C.h - 0.012, C.h + 0.02)); frame.push(boxGeo(x - hx - 0.02, y - hy - 0.02, x + hx + 0.02, y + hy + 0.02, C.h - 0.006, C.h + 0.02)); }
      lit.add(r);
      return true;
    };
    o.lv.rooms.forEach(r => {
      const C = ceilOf(o, r);
      if (!C || C.open) return;
      const sh = new THREE.Shape(r.p.map(([x, y]) => new THREE.Vector2(x - CX, y - CY)));
      if (r.id === 'core' && o.lv.id !== 'B4') sh.holes.push(new THREE.Path([[24.9, 9.3], [24.9, 13.7], [27.5, 13.7], [27.5, 9.3]].map(([x, y]) => new THREE.Vector2(x - CX, y - CY))));
      const q = new THREE.ShapeGeometry(sh); q.rotateX(-Math.PI / 2); q.translate(0, C.h, 0);
      (C.studio ? tilesD : tiles).push(q);
      if (C.studio) {
        // 조명 파이프 그리드(바닥에서 3.0m)와 스튜디오 조명
        const xs = r.p.map(p => p[0]), ys = r.p.map(p => p[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), zg = C.h - 0.2;
        for (let x = x0 + 0.8; x < x1 - 0.5; x += 1.2) for (let y = y0 + 0.6; y < y1 - 0.6; y += 0.6) if (roomAt(x, y) === r && roomAt(x, y + 0.6) === r) dark.push(boxGeo(x - 0.025, y, x + 0.025, y + 0.6, zg, zg + 0.05));
        for (let y = y0 + 0.9; y < y1 - 0.5; y += 1.8) for (let x = x0 + 0.6; x < x1 - 0.6; x += 0.6) if (roomAt(x, y) === r && roomAt(x + 0.6, y) === r) dark.push(boxGeo(x, y - 0.025, x + 0.6, y + 0.025, zg + 0.05, zg + 0.1));
        for (let x = x0 + 0.8; x < x1 - 0.5; x += 1.2) for (let y = y0 + 0.9; y < y1 - 0.5; y += 1.8) if (roomAt(x, y) === r) {
          dark.push(boxGeo(x - 0.02, y - 0.02, x + 0.02, y + 0.02, zg, C.h));
          if ((Math.round(x / 1.2) + Math.round(y / 1.8)) % 2 === 0) { dark.push(boxGeo(x - 0.11, y - 0.11, x + 0.11, y + 0.11, zg - 0.28, zg - 0.04)); lamps.push(boxGeo(x - 0.09, y - 0.09, x + 0.09, y + 0.09, zg - 0.295, zg - 0.28)); lit.add(r); }
        }
      }
    });
    let gi = 0;
    for (let x = 2.2; x < 27.5; x += 2.4, gi++) {
      let gj = 0;
      for (let y = 4.3; y < 27.5; y += 2.4, gj++) {
        const r = roomAt(x, y), C = ceilOf(o, r);
        if (C && !C.studio) lamp(r, C, x, y);
        // 디퓨저 (급기: 네모 4방향, 환기: 줄눈 그릴)
        const dx = x + 1.2, r2 = roomAt(dx, y), C2 = ceilOf(o, r2);
        if (C2 && !C2.open && fits(r2, dx, y, 0.32, 0.32)) {
          const h = C2.h;
          frame.push(boxGeo(dx - 0.3, y - 0.3, dx + 0.3, y + 0.3, h - 0.015, h + 0.02));
          if ((gi + gj) % 2 === 0) [0.24, 0.16, 0.08].forEach((k, n) => slot.push(boxGeo(dx - k, y - k, dx + k, y + k, h - 0.02 - n * 0.004, h - 0.014)));
          else for (let k = -0.22; k < 0.23; k += 0.073) slot.push(boxGeo(dx - 0.24, y + k - 0.02, dx + 0.24, y + k + 0.02, h - 0.02, h - 0.014));
        }
        // 스프링클러와 감지기
        const sy = y + 1.2, r3 = roomAt(dx, sy), C3 = ceilOf(o, r3);
        if (C3 && fits(r3, dx, sy, 0.1, 0.1)) {
          const h = C3.open ? C3.h - 0.2 : C3.h;
          det.push(boxGeo(dx - 0.04, sy - 0.04, dx + 0.04, sy + 0.04, h - 0.008, h + 0.01));
          galv.push(boxGeo(dx - 0.012, sy - 0.012, dx + 0.012, sy + 0.012, h - 0.05, h), boxGeo(dx - 0.03, sy - 0.03, dx + 0.03, sy + 0.03, h - 0.056, h - 0.05));
          if (C3.open) fire.push(boxGeo(dx - 0.025, sy - 1.2, dx + 0.025, sy + 1.2, h, h + 0.05));
        }
        const r4 = roomAt(x, sy), C4 = ceilOf(o, r4);
        if (C4 && !C4.open && (gi + gj) % 2 === 1 && fits(r4, x, sy, 0.1, 0.1)) det.push(boxGeo(x - 0.06, sy - 0.06, x + 0.06, sy + 0.06, C4.h - 0.035, C4.h + 0.01), boxGeo(x - 0.035, sy - 0.035, x + 0.035, sy + 0.035, C4.h - 0.05, C4.h - 0.035));
      }
    }
    // 격자에 걸리지 않은 작은 방에도 등을 하나 단다
    o.lv.rooms.forEach(r => { const C = ceilOf(o, r); if (C && !C.studio && !lit.has(r)) { const [cx, cy] = r.lbl || centroid(r.p); if (roomAt(cx, cy) === r) lamp(r, C, cx, cy); } });
    // 주차장: 덕트 없이 유인 팬으로 환기한다. 차로 위에 유인 팬, 케이블 트레이, 소화 주배관
    const pk = o.lv.rooms.find(r => r.c === 'parking' && r.id === 'park');
    if (pk) for (let y = 3.6; y < 27.4; y += 1.2) {
      if (roomAt(12.6, y) !== pk || roomAt(12.6, y + 1.2) !== pk) continue;
      const h = o.fullH;
      if (Math.round(y / 1.2) % 6 === 0) { galv.push(boxGeo(12.35, y, 12.85, y + 1.1, h - 0.7, h - 0.3)); dark.push(boxGeo(12.4, y - 0.02, 12.8, y, h - 0.65, h - 0.35), boxGeo(12.58, y + 0.5, 12.62, y + 0.6, h - 0.3, h)); }
      dark.push(boxGeo(14.2, y, 14.6, y + 1.2, h - 0.34, h - 0.32), boxGeo(14.2, y, 14.22, y + 1.2, h - 0.34, h - 0.26), boxGeo(14.58, y, 14.6, y + 1.2, h - 0.34, h - 0.26), boxGeo(14.38, y + 0.5, 14.42, y + 0.54, h - 0.26, h));
      fire.push(boxGeo(11.55, y, 11.65, y + 1.2, h - 0.3, h - 0.2));

    }
    const add = (list, mat, oo = { cast: false }) => { if (list.length) grp.add(mesh(mergeGeometries(list.map(q => (q.index ? q.toNonIndexed() : q))), mat, oo)); };
    add(tiles, mCeilPanel, { cast: false, recv: false }); add(tilesD, mCeilPanelDark, { cast: false, recv: false });
    add(lamps, mPanelLamp); add(frame, mDiff); add(slot, mSlot); add(galv, mGalv); add(fire, mFireP); add(det, mDet); add(dark, mDarkMetal);
    if (!grp.children.length) return;
    grp.visible = false;
    o.g.add(grp);
    walkLamps.push(grp);
  });
  const walkEye = () => L(walk.lv).lv.el + floorH(walk.lv, walk.x, walk.y) + EYE;
  function walkStep(dt) {
    const k = walk.keys, fx = -Math.sin(walk.yaw), fy = Math.cos(walk.yaw);   // 평면에서 앞쪽 (x 동, y 북)
    let mx = 0, my = 0;
    const f = (k.has('f') ? 1 : 0) - (k.has('b') ? 1 : 0), s = (k.has('r') ? 1 : 0) - (k.has('l') ? 1 : 0);
    if (f || s) { mx = fx * f + fy * s; my = fy * f - fx * s; }
    else if (walk.to) {
      const dx = walk.to.x - walk.x, dy = walk.to.y - walk.y, d = Math.hypot(dx, dy);
      if (d < 0.08) walk.to = null; else { mx = dx / d; my = dy / d; }
    }
    if (mx || my) {
      const p = { x: walk.x + mx * 2.4 * dt, y: walk.y + my * 2.4 * dt }, ox = walk.x, oy = walk.y;
      collide(p, walk.lv === 'B1' && walk.up ? UPPER : segsOf(walk.lv));
      // 계단 동쪽 줄의 위 끝(yT)을 넘으면 층이 바뀐다
      for (const S of STAIRS) if (p.x >= S.xm && p.x < S.x1 && p.y > S.y0 && S.on(walk.lv) && (oy >= S.yT) !== (p.y >= S.yT)) {
        const to = stairAdj(S, walk.lv, p.y >= S.yT ? 1 : -1);
        if (to) { walk.lv = to; walk.acc = 1; }
        break;
      }
      walk.x = p.x; walk.y = p.y;
      if (walk.to && Math.hypot(p.x - ox, p.y - oy) < 0.6 * dt) walk.to = null;   // 벽에 막혀 더 못 가면 멈춘다
    }
    walk.eye += (walkEye() - walk.eye) * Math.min(1, dt * 8);
    camera.position.copy(V(walk.x, walk.y, walk.eye));
    camera.rotation.set(walk.pitch, walk.yaw, 0, 'YXZ');
    walkLight.position.copy(V(walk.x, walk.y, walk.eye + 0.7));
    walkLight.intensity += ((inStudio() ? 0 : 11) - walkLight.intensity) * Math.min(1, dt * 4);
    walk.acc += dt;
    if (walk.acc > 0.2) {
      walk.acc = 0;
      const w = whereNow(), sig = JSON.stringify(w);
      if (sig !== walk.sig) { walk.sig = sig; hooks.onWalk?.(w); }
    }
  }

  function applyS2Mode() { applyFine(); }

  // 스튜디오 윗부분을 두르는 벽과 관찰창, 무대 높이로 올린 대기실 바닥
  {
    const f1 = L('1F').overhead, f3 = L('3F').overhead, e1 = EL['1F'], e3 = EL['3F'], h1 = L('1F').lv.h - 0.3, h3 = L('3F').lv.h - 0.3;
    f1.add(mesh(wallGeo([4.6, 16.6], [4.6, 27.6], 0, h1, 0.4), mWallDark));
    windowWall(f1, [4.6, 16.6], [20.1, 16.6], h1, S1.winS.x0 - 4.6, S1.winS.x1 - 4.6, S1.winS.z0 - e1, S1.winS.z1 - e1, mWallDark);
    windowWall(f1, [20.1, 16.6], [20.1, 27.6], h1, S1.winE.y0 - 16.6, S1.winE.y1 - 16.6, S1.winE.z0 - e1, S1.winE.z1 - e1, mWallDark);
    f3.add(mesh(wallGeo([4.6, 16.6], [4.6, 27.6], 0, h3, 0.4), mWallDark));
    windowWall(f3, [4.6, 16.6], [17.1, 16.6], h3, S2.winS.x0 - 4.6, S2.winS.x1 - 4.6, S2.winS.z0 - e3, S2.winS.z1 - e3, mWallDark);
    windowWall(f3, [17.1, 16.6], [17.1, 27.6], h3, S2.winE.y0 - 16.6, S2.winE.y1 - 16.6, S2.winE.z0 - e3, S2.winE.z1 - e3, mWallDark);
    // 지하 1층 후면 통로 서쪽 끝: 무대 높이(+1.0m)로 올린 대기 자리
    L('B1').overhead.add(mesh(prismGeo(S1.wing.raise, 0.97), mRaise).translateY(0.03));
  }

  // ── 실내 가구와 사람 ──────────────────────────────────────
  const folk = {}, chairs = {};
  const put = (id, ...ps) => (folk[id] ||= []).push(...ps);
  const sit = (id, x, y, dx, dy, o = {}) => {
    (chairs[id] ||= []).push({ x, y, z: o.z || 0, dx, dy });
    put(id, { x: x - dx * 0.06, y: y - dy * 0.06, z: o.z || 0, dx, dy, seated: 1, h: o.h || 1.6 + rnd() * 0.18 });
  };
  const mLegs = M(0x2a2c30, { roughness: 0.4, metalness: 0.8 }), mSeam = M(0x17191c, { roughness: 0.7 }), mStone = M(0x35363a, { roughness: 0.25, metalness: 0.1 }), mHandle = M(0xc4c7cb, { roughness: 0.3, metalness: 0.9 });
  // 탁자: 상판 아래에 다리 4개와 긴 쪽 보강대
  const tbl = (g, list, mat, hh = 0.74) => {
    list.forEach(([x, y, w, d]) => obst(g, [x - w / 2, y - d / 2, x + w / 2, y + d / 2], '탁자'));
    g.add(mesh(mergeGeometries(list.map(([x, y, w, d]) => boxGeo(x - w / 2, y - d / 2, x + w / 2, y + d / 2, hh - 0.04, hh))), mat));
    const legs = [];
    list.forEach(([x, y, w, d]) => {
      const ix = Math.min(0.08, w / 4), iy = Math.min(0.08, d / 4);
      [[1, 1], [1, -1], [-1, 1], [-1, -1]].forEach(([a, b]) => { const lx = x + a * (w / 2 - ix), ly = y + b * (d / 2 - iy); legs.push(boxGeo(lx - 0.02, ly - 0.02, lx + 0.02, ly + 0.02, 0.02, hh - 0.04)); });
      if (w >= d) [1, -1].forEach(b => legs.push(boxGeo(x - w / 2 + ix, y + b * (d / 2 - iy) - 0.012, x + w / 2 - ix, y + b * (d / 2 - iy) + 0.012, hh - 0.1, hh - 0.04)));
      else [1, -1].forEach(a => legs.push(boxGeo(x + a * (w / 2 - ix) - 0.012, y - d / 2 + iy, x + a * (w / 2 - ix) + 0.012, y + d / 2 - iy, hh - 0.1, hh - 0.04)));
    });
    g.add(mesh(mergeGeometries(legs), mLegs));
  };
  // 상자 가구. 높이에 따라 실제 물품으로 다듬는다:
  //  카운터·작업대(0.7~1.15m): 걸레받이를 들이고 돌 상판을 얹고 문짝 줄눈을 넣는다
  //  수납장·랙(1.6m 이상): 받침, 문짝 줄눈, 손잡이
  //  낮은 긴 의자(0.5m 이하, 소파 재질): 등받이 쿠션을 벽 쪽에 세운다
  let propsAll = {};
  const OBST = new Map(), obst = (g, r, what) => { if (!OBST.has(g)) OBST.set(g, []); OBST.get(g).push([...r, what]); };   // 동선 점검용: 가구가 차지한 자리
  const blocks = (g, list, mat) => {
    list.forEach(([x0, y0, x1, y1, z0]) => { if (z0 < 2.0) obst(g, [x0, y0, x1, y1], '가구'); });
    const body = [], seam = [], top = [], handle = [];
    list.forEach(([x0, y0, x1, y1, z0, z1]) => {
      const w = x1 - x0, d = y1 - y0, alongX = w >= d, len = alongX ? w : d, h = z1 - z0;
      const counter = z0 < 0.1 && z1 >= 0.7 && z1 <= 1.15 && Math.min(w, d) >= 0.35, tall = z0 < 0.1 && z1 >= 1.6 && Math.min(w, d) >= 0.3;
      if (!counter && !tall) { body.push(boxGeo(x0, y0, x1, y1, z0, z1)); return; }
      const kick = 0.1, zt = counter ? z1 - 0.04 : z1;
      body.push(boxGeo(x0, y0, x1, y1, z0 + kick, zt));
      seam.push(boxGeo(x0 + 0.04, y0 + 0.04, x1 - 0.04, y1 - 0.04, z0, z0 + kick));
      if (counter) top.push(boxGeo(x0 - 0.02, y0 - 0.02, x1 + 0.02, y1 + 0.02, zt, z1));
      const n = Math.max(1, Math.round(len / 0.6)), mod = len / n;
      for (let i = 0; i <= n; i++) {
        const c = (alongX ? x0 : y0) + i * mod;
        if (i > 0 && i < n) seam.push(alongX ? boxGeo(c - 0.006, y0 - 0.004, c + 0.006, y1 + 0.004, z0 + kick, zt - 0.02) : boxGeo(x0 - 0.004, c - 0.006, x1 + 0.004, c + 0.006, z0 + kick, zt - 0.02));
        if (i < n) {
          const hc = c + mod - 0.07, hz = tall ? Math.min(1.05, z0 + h * 0.5) : zt - 0.14, hl = tall ? 0.16 : 0.02;
          [-1, 1].forEach(sd => handle.push(alongX ? boxGeo(hc - 0.012, (sd < 0 ? y0 : y1) + sd * 0.025 - 0.008, hc + 0.012, (sd < 0 ? y0 : y1) + sd * 0.025 + 0.008, hz - hl / 2 - 0.05, hz + hl / 2 + 0.05)
            : boxGeo((sd < 0 ? x0 : x1) + sd * 0.025 - 0.008, hc - 0.012, (sd < 0 ? x0 : x1) + sd * 0.025 + 0.008, hc + 0.012, hz - hl / 2 - 0.05, hz + hl / 2 + 0.05)));
        }
      }
    });
    g.add(mesh(mergeGeometries(body), mat));
    if (seam.length) g.add(mesh(mergeGeometries(seam), mSeam, { cast: false }));
    if (top.length) g.add(mesh(mergeGeometries(top), mStone));
    if (handle.length) g.add(mesh(mergeGeometries(handle), mHandle, { cast: false }));
  };
  const scr = G(0x9fd0ff, 0.9, 1.6), onAir = G(0xff2a22, 1.2, 3.0, { base: 0x5a0f0c });
  {
    // 지하 1층: 로비 검표대, 대기 관객, 무대 조정실, 무대장치 기계실, 게스트 대기실, 장비 창고
    const g = L('B1').g;
    blocks(g, [[21.95, 19.5, 22.45, 21.5, 0.02, 1.05], [26.7, 18.2, 27.3, 21.4, 0.02, 1.05]], mWood);   // 검표대, 안내·매표 데스크
    put('B1', { x: 21.6, y: 20.5, dx: 1, dy: 0 }, { x: 23.3, y: 21.3, dx: -1, dy: 0.2 }, { x: 23.6, y: 23.2, dx: -1, dy: 0 }, { x: 24.8, y: 22.2, dx: -0.8, dy: 0.4 }, { x: 22.9, y: 23.2, dx: -1, dy: 0 }, { x: 25.4, y: 21.0, dx: -1, dy: 0.6 });
    // 후면 통로 서쪽 끝의 계단 6단과 객석 앞 무대 리프트
    const wg = S1.wing, dx = (wg.steps[1] - wg.steps[0]) / 5;
    blocks(g, [0, 1, 2, 3, 4].map(i => [wg.steps[0] + i * dx, 13.6, wg.steps[0] + (i + 1) * dx, 15.1, 0.02, (5 - i) / 6]), mRaise);
    {
      // 무대 리프트(시저 리프트, 내린 상태): 바닥 틀, 접힌 가위 팔, 무늬강판 데크, 노란 안전 테두리, 파이프 난간, 조작반
      const [lx0, ly0] = wg.lift[0], [lx1, ly1] = wg.lift[2], fr = [], deck = [], edge = [], pipe = [];
      fr.push(boxGeo(lx0 + 0.05, ly0 + 0.05, lx1 - 0.05, ly0 + 0.13, 0.03, 0.09), boxGeo(lx0 + 0.05, ly1 - 0.13, lx1 - 0.05, ly1 - 0.05, 0.03, 0.09));
      [ly0 + 0.2, ly1 - 0.26].forEach(y => fr.push(boxGeo(lx0 + 0.1, y, lx1 - 0.1, y + 0.06, 0.09, 0.13), boxGeo(lx0 + 0.1, y + 0.08, lx1 - 0.1, y + 0.14, 0.13, 0.17)));
      deck.push(boxGeo(lx0 + 0.02, ly0 + 0.02, lx1 - 0.02, ly1 - 0.02, 0.17, 0.21));
      for (let x = lx0 + 0.12; x < lx1 - 0.1; x += 0.12) deck.push(boxGeo(x, ly0 + 0.1, x + 0.03, ly1 - 0.1, 0.21, 0.216));
      edge.push(boxGeo(lx0, ly0, lx1, ly0 + 0.05, 0.17, 0.22), boxGeo(lx0, ly1 - 0.05, lx1, ly1, 0.17, 0.22), boxGeo(lx0, ly0, lx0 + 0.05, ly1, 0.17, 0.22), boxGeo(lx1 - 0.05, ly0, lx1, ly1, 0.17, 0.22));
      // 난간은 북쪽과 동쪽 두 변 (서쪽은 무대, 남쪽은 장비 문 쪽이라 열어 둔다)
      const post = (x, y) => pipe.push(boxGeo(x - 0.02, y - 0.02, x + 0.02, y + 0.02, 0.21, 1.31));
      [lx0 + 0.05, (lx0 + lx1) / 2, lx1 - 0.05].forEach(x => post(x, ly1 - 0.05));
      [ly0 + 0.05, (ly0 + ly1) / 2].forEach(y => post(lx1 - 0.05, y));
      [0.76, 1.29].forEach(z => pipe.push(boxGeo(lx0 + 0.05, ly1 - 0.07, lx1 - 0.05, ly1 - 0.03, z, z + 0.04), boxGeo(lx1 - 0.07, ly0 + 0.05, lx1 - 0.03, ly1 - 0.05, z, z + 0.04)));
      pipe.push(boxGeo(lx0 + 0.05, ly1 - 0.06, lx1 - 0.05, ly1 - 0.04, 0.21, 0.31), boxGeo(lx1 - 0.06, ly0 + 0.05, lx1 - 0.04, ly1 - 0.05, 0.21, 0.31));
      g.add(mesh(mergeGeometries(fr), mDarkMetal), mesh(mergeGeometries(deck), mSteel), mesh(mergeGeometries(edge), M(0xe2b21c, { roughness: 0.6 })), mesh(mergeGeometries(pipe), M(0xd9a514, { roughness: 0.5, metalness: 0.3 })));
      g.add(mesh(boxGeo(lx1 - 0.2, ly1 - 0.34, lx1 - 0.08, ly1 - 0.1, 0.95, 1.2), mDarkMetal), mesh(boxGeo(lx1 - 0.215, ly1 - 0.25, lx1 - 0.2, ly1 - 0.19, 1.08, 1.14), M(0xd23a2e, { emissive: 0xd23a2e, emissiveIntensity: 0.4 })));
    }
    put('B1', { x: 6.9, y: 14.35, z: 1.0, dx: 0.1, dy: 1, color: PERF[1] }, { x: 12.2, y: 14.3, dx: -1, dy: 0 });
    // 무대 조정실: 조정 탁자 두 줄과 북쪽 모니터 벽
    blocks(g, [[6.6, 12.3, 11.4, 12.8, 0.02, 0.85], [7.0, 10.0, 11.0, 10.5, 0.02, 0.8]], mDarkMetal);
    g.add(mesh(boxGeo(6.2, 13.44, 11.8, 13.48, 1.1, 2.6), scr, { cast: false }));
    [7.4, 9.0, 10.6].forEach(x => sit('B1', x, 11.85, 0, 1));
    [8.2, 9.8].forEach(x => sit('B1', x, 9.55, 0, 1));
    // 무대장치 기계실: 서버·영상·음향 랙, 딤머·앰프 랙
    blocks(g, [[10.1, 3.4, 12.9, 3.9, 0.02, 2.1], [10.1, 6.4, 12.9, 6.9, 0.02, 2.1], [7.7, 8.1, 11.4, 8.6, 0.02, 2.1]], mDarkMetal);
    // 게스트 대기실: 벽을 따라 앉는 소파, 간이 분장대
    // (소파는 아래 '세트 드레싱'에서 같은 자리에 빚는다)
    blocks(g, [[14.7, 10.4, 15.0, 12.9, 0.02, 0.8]], mWood);
    put('B1', { x: 17.0, y: 11.5, dx: -0.3, dy: -1, color: PERF[2] }, { x: 18.3, y: 12.1, dx: 1, dy: 0.2, color: PERF[3] }, { x: 15.7, y: 11.7, dx: -1, dy: 0.1, color: PERF[0] });
    // 장비 창고: 선반
    blocks(g, [[15.4, 3.6, 18.6, 4.2, 0.02, 1.8], [15.4, 6.7, 18.6, 7.3, 0.02, 1.8]], mDarkMetal);
    const lob = new THREE.PointLight(0xffe2bd, 40, 0, 2);
    lob.position.copy(V(23.6, 23.2, 4.2));
    L('B1').overhead.add(lob);
  }
  {
    // 지상 1층: 굿즈 숍, 관리 사무소(6석), 방재·감시실, 굿즈 숍 창고, 뒷마당
    const o = L('1F'), g = o.g;
    blocks(g, [[23.4, 20.5, 25.8, 21.3, 0.02, 0.9], [24.0, 23.2, 26.0, 24.0, 0.02, 0.9], [25.6, 17.6, 27.2, 18.4, 0.02, 0.9]], mWood);
    put('1F', { x: 20.7, y: 21.5, dx: -1, dy: 0 }, { x: 20.75, y: 23.3, dx: -1, dy: 0.1 }, { x: 20.8, y: 25.2, dx: -1, dy: -0.2 }, { x: 24.6, y: 22.2, dx: 0.3, dy: -1 }, { x: 25.2, y: 24.8, dx: -0.5, dy: -1 });
    // 관리 사무소: 2인 책상 3개(6석)와 회의 탁자
    tbl(g, [[6.3, 13.8, 2.6, 1.2], [6.3, 10.5, 2.6, 1.2], [8.95, 10.5, 2.6, 1.2]], mPanelLight);
    tbl(g, [[9.0, 13.4, 1.3, 1.3]], mWood, 0.72);
    [[6.3, 12.85, 1], [6.3, 14.75, -1], [6.3, 9.55, 1], [6.3, 11.45, -1], [8.95, 9.55, 1], [8.95, 11.45, -1]].forEach(([x, y, d]) => sit('1F', x, y, 0, d));
    // 방재·감시실: 감시 탁자와 서쪽 벽 감시 화면, 수신반
    blocks(g, [[1.4, 9.8, 2.0, 13.4, 0.02, 0.85], [4.0, 9.5, 4.45, 10.9, 0.02, 2.0]], mDarkMetal);
    g.add(mesh(boxGeo(1.12, 10.2, 1.16, 13.0, 1.1, 2.3), scr, { cast: false }));
    sit('1F', 2.5, 11.6, -1, 0);
    // 굿즈 숍 창고: 선반
    blocks(g, [[1.4, 17.4, 1.9, 23.8, 0.02, 2.0], [3.7, 18.4, 4.2, 23.8, 0.02, 2.0]], mDarkMetal);
    blocks(g, [[19.3, 10.2, 19.8, 12.0, 0.02, 1.05]], mWood);
    put('1F', { x: 18.9, y: 11.1, dx: -1, dy: 0.2 }, { x: 13.4, y: 7.6, dx: 1, dy: 0.1 }, { x: 17.9, y: 7.8, dx: -0.2, dy: 1 });
    // 하역장과 소방차 전용구역 바닥 표시 (중계차 자리는 두지 않는다). 글자는 북쪽에서 내려다볼 때 바로 읽힌다.
    const mark = (poly, draw) => {
      const xs = poly.map(p => p[0]), ys = poly.map(p => p[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), k = 100;
      const cv = document.createElement('canvas');
      cv.width = Math.round((x1 - x0) * k); cv.height = Math.round((y1 - y0) * k);
      const c = cv.getContext('2d');
      const path = () => { c.beginPath(); poly.forEach(([x, y], i) => c[i ? 'lineTo' : 'moveTo']((x - x0) * k, (y1 - y) * k)); c.closePath(); };
      draw(c, path, cv.width, cv.height);
      const t = new THREE.CanvasTexture(cv);
      t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
      const m = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, y1 - y0), new THREE.MeshStandardMaterial({ map: t, transparent: true, depthWrite: false, roughness: 0.9 }));
      m.rotation.x = -Math.PI / 2;
      m.position.copy(V((x0 + x1) / 2, (y0 + y1) / 2, 0.1));
      g.add(m);
    };
    const word = (c, w, hh, s, px, rot) => {
      c.save(); c.translate(w / 2, hh / 2); c.rotate(rot);
      c.font = `700 ${px}px sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.lineWidth = px * 0.16; c.strokeStyle = 'rgba(38,40,44,0.9)'; c.strokeText(s, 0, 0);
      c.fillStyle = '#f6f5f0'; c.fillText(s, 0, 0); c.restore();
    };
    mark(YARD.fire, (c, path, w, hh) => {
      path(); c.save(); c.clip();
      c.strokeStyle = 'rgba(244,190,30,0.7)'; c.lineWidth = 10;
      for (let d = -hh; d < w; d += 50) { c.beginPath(); c.moveTo(d, hh); c.lineTo(d + hh, 0); c.stroke(); }
      path(); c.strokeStyle = '#f4be1e'; c.lineWidth = 60; c.stroke();   // 테두리 0.3m (바깥 절반은 잘린다)
      c.restore();
      word(c, w, hh, '소방차 전용', 96, Math.PI);
    });
    mark(YARD.bay, (c, path, w, hh) => {
      path(); c.save(); c.clip(); c.strokeStyle = '#f2f0ea'; c.lineWidth = 30; c.stroke(); c.restore();
      word(c, w, hh, '하역장', 84, -Math.PI / 2);
    });
    // 뒷마당 주차: 포장 면, 보행로, 구획선, 차 (남쪽 도로에서 폭 6m 차로로 들어온다)
    g.add(mesh(prismGeo(YARD.court, 0.03), mAsphalt, { cast: false }).translateY(0.04));
    g.add(mesh(prismGeo(YARD.walk, 0.03), mPave, { cast: false }).translateY(0.04));
    g.add(mesh(prismGeo(YARD.green[2], 0.12), mGreen, { cast: false }).translateY(0.04));   // 창 밑 조경 (서쪽·동쪽 띠는 지형 쪽에서 경사를 따라 깐다)
    const yl = [];
    YARD.stalls.forEach(s => {
      const [x0, y0] = s[0], [x1, y1] = s[2];
      yl.push(boxGeo(x0, y0 - 0.05, x1, y0 + 0.05, 0.07, 0.09), boxGeo(x0, y1 - 0.05, x1, y1 + 0.05, 0.07, 0.09));
    });
    g.add(mesh(mergeGeometries(yl), M(0xf2f0ea), { cast: false }));
    carPark('sedan', [0x22252a, 0xe7e7e2, null, 0x2a3f5c].map((c, j) => c && { x: (YARD.stalls[j][0][0] + YARD.stalls[j][2][0]) / 2, y: (YARD.stalls[j][0][1] + YARD.stalls[j][2][1]) / 2, z: 0.18, rot: (j % 2) * Math.PI, color: c }).filter(Boolean), g);
    carPark('suv', [{ x: (YARD.stalls[4][0][0] + YARD.stalls[4][2][0]) / 2, y: (YARD.stalls[4][0][1] + YARD.stalls[4][2][1]) / 2, z: 0.18, color: 0x8d9499 }], g);
    const sl = new THREE.PointLight(0xfff0dc, 30, 0, 2);
    sl.position.copy(V(23.4, 22.6, 3.6));
    o.overhead.add(sl);
  }
  {
    // 지상 2층: 포이어, 스튜디오 2 조정실, 출연자 대기실, 분장실·의상실, 창고, 기계실
    const g = L('2F').g;
    put('2F', { x: 23.0, y: 21.6, dx: -1, dy: 0.2 }, { x: 24.0, y: 22.8, dx: -1, dy: -0.2 }, { x: 25.2, y: 21.6, dx: -0.6, dy: 0.6 }, { x: 24.4, y: 24.5, dx: 0.2, dy: -1 });
    blocks(g, [[3.3, 18.2, 3.9, 23.0, 0.02, 0.85]], mDarkMetal);                       // 조정 탁자
    g.add(mesh(boxGeo(4.3, 17.4, 4.34, 23.8, 1.1, 2.6), scr, { cast: false }));         // 모니터 벽 (무대 쪽)
    [19.4, 21.0, 22.4].forEach(y => sit('2F', 2.85, y, 1, 0));
    blocks(g, [[1.3, 8.4, 1.8, 11.1, 0.02, 0.8]], mWood);   // 분장대 (의상 행거는 '세트 드레싱'의 이동식 옷걸이)
    [9.2, 10.4].forEach(y => sit('2F', 2.3, y, -1, 0));
    blocks(g, [[1.3, 11.9, 1.9, 14.1, 0.02, 2.0], [5.4, 11.9, 5.9, 14.7, 0.02, 2.1], [4.6, 11.8, 5.1, 13.2, 0.02, 2.1]], mDarkMetal);   // 창고 선반, 기계실 랙
    put('2F', { x: 8.0, y: 10.4, dx: 0.3, dy: 1 }, { x: 9.2, y: 12.0, dx: -1, dy: 0.2 }, { x: 4.4, y: 10.0, dx: -1, dy: -0.3 });
  }
  {
    // 지상 3층: 음식점(스튜디오 창가 자리 포함), 주방, 어린이집
    const o = L('3F'), g = o.g, tops = [];
    [[21.9, 20.4], [23.8, 20.4], [25.7, 20.4], [21.9, 22.9], [23.8, 22.9], [25.6, 22.7], [21.9, 25.4], [23.6, 25.2]].forEach(([x, y], i) => {
      g.add(mesh(new THREE.CylinderGeometry(0.5, 0.5, 0.05, 28), mWood).translateX(x - CX).translateY(0.74).translateZ(-(y - CY)));
      g.add(mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.68, 12), mDarkMetal).translateX(x - CX).translateY(0.375).translateZ(-(y - CY)));   // 기둥
      g.add(mesh(new THREE.CylinderGeometry(0.1, 0.26, 0.04, 20), mDarkMetal).translateX(x - CX).translateY(0.04).translateZ(-(y - CY)));     // 받침
      sit('3F', x, y - 0.8, 0, 1);   // 탁자 간격이 동서로 1.9m뿐이라 의자는 남북으로 마주 앉힌다
      if (i % 2 === 0) sit('3F', x, y + 0.8, 0, -1);
    });
    [19.2, 20.7, 22.2, 23.7, 25.2, 26.7].forEach(y => { tops.push([17.9, y, 0.8, 0.7]);   // 주방 배식문 앞 첫 자리는 비운다
  sit('3F', 18.7, y - 0.2, -1, 0); sit('3F', 18.7, y + 0.2, -1, 0); });   // 스튜디오 창가 2인 탁자 7개
    tbl(g, tops, mWood);
    blocks(g, [[19.3, 10.9, 20.0, 13.4, 0.02, 0.9], [16.2, 12.25, 17.4, 12.85, 0.02, 0.9], [15.3, 10.8, 18.4, 11.4, 0.02, 0.9], [17.6, 14.3, 18.3, 14.95, 0.02, 0.9]], mSteel);   // 주방: 화구(동쪽 벽), 가운데 조리대, 남쪽 벽 개수대, 배식대
    blocks(g, [[15.2, 11.5, 15.85, 12.85, 0.02, 1.9], [17.6, 13.0, 18.0, 14.2, 0.02, 1.8]], mSteel);   // 주방 서쪽 벽: 냉장·냉동고, 식자재 선반
    put('3F', { x: 18.8, y: 12.4, dx: 1, dy: 0, color: 0xf4f1ea }, { x: 16.8, y: 11.85, dx: 0, dy: -1, color: 0xf4f1ea });
    blocks(g, [[1.4, 20.7, 2.0, 22.5, 0.02, 0.74], [2.9, 22.9, 4.3, 24.0, 0.02, 0.74]], mWood);   // 어린이집 부속 사무실 책상
    blocks(g, [[1.2, 16.8, 1.6, 20.0, 0.02, 1.8]], mWood);   // 창고 선반
    sit('3F', 2.5, 21.6, -1, 0);
    // 어린이집 (서쪽 띠): 놀이 매트, 수납장, 유아 화장실
    [[3.0, 10.6, 1.3, 0xe8c24a], [6.4, 12.7, 1.0, 0xd6584c], [8.6, 10.2, 1.1, 0x3f79c4], [5.7, 8.9, 0.8, 0x2c9d96]].forEach(([x, y, r, c]) => {
      g.add(mesh(new THREE.CylinderGeometry(r, r, 0.05, 28), M(c), { cast: false }).translateX(x - CX).translateY(0.05).translateZ(-(y - CY)));
    });
    blocks(g, [[1.3, 8.6, 1.9, 13.6, 0.02, 0.9]], mWood);
    {
      // 유아 화장실: 유아용 변기 3칸(낮은 칸막이), 낮은 세면대 2개, 거울. 벽과 문은 방 데이터에서 만든다
      const white = [], part = [], top = [], metal = [];
      [12.8, 13.65, 14.5].forEach(y => {
        const bowl = new THREE.CylinderGeometry(0.17, 0.12, 0.26, 20); bowl.scale(1.25, 1, 1); bowl.translate(11.62 - CX, 0.15, -(y - CY));
        const seat = new THREE.TorusGeometry(0.14, 0.03, 8, 20); seat.rotateX(Math.PI / 2); seat.scale(1.25, 1, 1); seat.translate(11.62 - CX, 0.29, -(y - CY));
        white.push(bowl.toNonIndexed(), seat.toNonIndexed(), boxGeo(11.8, y - 0.17, 11.97, y + 0.17, 0.02, 0.6).toNonIndexed());
        metal.push(boxGeo(11.84, y - 0.03, 11.9, y + 0.03, 0.6, 0.63));
      });
      [13.22, 14.08].forEach(y => part.push(boxGeo(11.0, y - 0.02, 12.0, y + 0.02, 0.12, 1.2)));
      top.push(boxGeo(9.5, 12.42, 10.9, 12.82, 0.46, 0.5));
      part.push(boxGeo(9.52, 12.44, 10.88, 12.8, 0.02, 0.46));
      [9.85, 10.55].forEach(x => {
        const basin = new THREE.CylinderGeometry(0.16, 0.12, 0.08, 20); basin.translate(x - CX, 0.53, -(12.62 - CY)); white.push(basin.toNonIndexed());
        metal.push(boxGeo(x - 0.015, 12.44, x + 0.015, 12.47, 0.5, 0.64), boxGeo(x - 0.015, 12.44, x + 0.015, 12.56, 0.62, 0.64));
      });
      white.forEach(q => q.deleteAttribute('uv'));
      const wh = mergeGeometries(white); wh.computeVertexNormals();
      g.add(mesh(wh, M(0xf4f4f1, { roughness: 0.25 })), mesh(mergeGeometries(part), M(0x9fd0c8, { roughness: 0.6 })), mesh(mergeGeometries(top), M(0xe9e6df, { roughness: 0.3 })), mesh(mergeGeometries(metal), mSteel));
      g.add(mesh(boxGeo(9.6, 12.42, 10.8, 12.44, 0.75, 1.35), M(0xcfe1ea, { roughness: 0.05, metalness: 0.9 }), { cast: false }));
    }
    [[2.8, 10.9], [3.5, 10.2], [6.2, 12.9], [6.9, 12.3], [8.4, 10.5], [9.0, 9.8], [5.4, 9.1], [6.1, 8.6], [3.9, 8.8]].forEach(([x, y], i) => put('3F', { x, y, h: 1.0 + (i % 3) * 0.06, dx: i % 2 ? 1 : -1, dy: 0.5, color: [0xf2cc8f, 0x81b29a, 0xe07a5f][i % 3] }));
    put('3F', { x: 4.6, y: 12.2, dx: -1, dy: -0.2 }, { x: 7.8, y: 10.9, dx: 1, dy: 0.3 }, { x: 7.2, y: 8.7, dx: -1, dy: 0.2 });
    const rl = new THREE.PointLight(0xffd9b8, 30, 0, 2);
    rl.position.copy(V(23.0, 22.8, 3.2));
    o.overhead.add(rl);
  }
  // 사무실 책상: 2인 책상(2.6 × 1.2m)을 두 줄로 놓고, 북동 모퉁이에 두 개 더
  // 사무실 책상: 1인 책상을 남북으로 길게 놓고 둘씩 맞붙인다. every번째 자리마다 사람을 앉힌다
  const officeDesks = (id, ne, every) => {
    const d = deskList(ne), g = L(id).g;
    tbl(g, d.map(([x, y]) => [x, y, DESK.w, DESK.d]), mPanelLight);
    d.forEach(([x, y, side], i) => { if (i % every === 0) sit(id, x + side * (DESK.w / 2 + 0.4), y, -side, 0); });
    // 책상 위: 모니터(받침·목·화면), 키보드, 마우스, 서랍장
    const dark = [], glow = [];
    d.forEach(([x, y, side]) => {
      const mx = x - side * (DESK.w / 2 - 0.16), kx = x + side * (DESK.w / 2 - 0.3), T = 0.74;
      dark.push(boxGeo(mx - 0.09, y - 0.12, mx + 0.09, y + 0.12, T, T + 0.012), boxGeo(mx - 0.015, y - 0.025, mx + 0.015, y + 0.025, T, T + 0.2), boxGeo(mx - 0.02, y - 0.3, mx + 0.02, y + 0.3, T + 0.14, T + 0.5));
      glow.push(boxGeo(mx + side * 0.021 - 0.002, y - 0.285, mx + side * 0.021 + 0.002, y + 0.285, T + 0.16, T + 0.485));
      dark.push(boxGeo(kx - 0.07, y - 0.21, kx + 0.07, y + 0.21, T, T + 0.018), boxGeo(kx - 0.05, y + 0.27, kx + 0.05, y + 0.33, T, T + 0.03));
    });
    if (dark.length) { g.add(mesh(mergeGeometries(dark), mDarkMetal), mesh(mergeGeometries(glow), scr, { cast: false })); }
    // 응접 자리: 낮은 탁자, 소파 둘, 나무 화분 둘
    const Q = loungeSet(id);
    if (Q) {
      const [tx0, ty0, tx1, ty1] = Q.table;
      tbl(g, [[(tx0 + tx1) / 2, (ty0 + ty1) / 2, tx1 - tx0, ty1 - ty0]], mWood, 0.42);
      Q.pots.forEach(([x, y]) => {
        const at = (geo, m, h) => g.add(mesh(geo, m).translateX(x - CX).translateY(h).translateZ(-(y - CY)));
        at(new THREE.CylinderGeometry(0.26, 0.2, 0.45, 14), mPanelLight, 0.24);
        at(new THREE.CylinderGeometry(0.035, 0.045, 0.9, 8), mWood, 0.9);
        at(new THREE.IcosahedronGeometry(0.5, 1), mGreen, 1.65);
      });
      // (탁자와 소파 사이에 서 있던 사람은 뺐다)
    }
    if (ne) {
      // 북동쪽: 창가 간이 책상, 동쪽 벽 캐비닛
      const N = NE_DESK;
      blocks(g, [[...N.cabinet, 0.02, 1.2]], mPanelLight);
      blocks(g, [[...N.barN, 0.98, 1.03]], mWood);
      g.add(mesh(prismGeo(N.barC, 0.05), mWood).translateY(0.98));
      N.stools.forEach(([x, y, dx, dy], i) => { if (i % 2 === 0) sit(id, x, y, dx, dy); });
    }
    return d;
  };
  {
    // 지상 4층: 제작·편집 사무실(벽 없이), 숙직실과 샤워실, 랜턴 위 테라스
    const g = L('4F').g, d = officeDesks('4F', 2, 2);
    d.slice(0, 12).forEach(([x, y, side]) => g.add(mesh(boxGeo(x - side * 0.3 - 0.03, y - 0.4, x - side * 0.3 + 0.03, y + 0.4, 0.78, 1.2), scr, { cast: false })));   // 편집 자리 모니터 (서쪽 두 줄)
    // (숙직실 침대는 '세트 드레싱'에서 같은 자리에 빚는다)
    // 랜턴 위 테라스: 덱, 야외 세션 무대, 화단
    g.add(mesh(prismGeo(R(4.75, REC + 0.2, 19.9, 27.4), 0.04), mWood, { cast: false }).translateY(0.03));
    blocks(g, [[4.9, 26.5, 7.1, 27.2, 0.05, 0.6], [14.6, 26.5, 19.0, 27.2, 0.05, 0.6]], mGreen);
    blocks(g, [[7.4, 24.9, 12.6, 26.7, 0.05, 0.3]], mStage);
    put('4F', { x: 9.0, y: 25.7, z: 0.3, dx: 0, dy: 1 }, { x: 11.0, y: 25.5, z: 0.3, dx: 0, dy: 1 }, { x: 6.2, y: 25.2, dx: 1, dy: 0.5 }, { x: 14.0, y: 25.4, dx: -1, dy: 0.2 }, { x: 16.4, y: 24.6, dx: -1, dy: 0.6 });
  }
  {
    // 지상 5층: 업무용 사무실, 소회의실 3곳(각 6인)
    const g = L('5F').g;
    officeDesks('5F', 3, 3);
    const mx = [0, 1, 2].map(i => 1 + 10.6 / 3 * (i + 0.5));   // 소회의실 3곳의 가운데
    tbl(g, mx.map(x => [x, 11.2, 1.2, 2.4]), mWood);
    mx.forEach(x => [10.5, 11.9].forEach(y => { sit('5F', x - 0.95, y, 1, 0); sit('5F', x + 0.95, y, -1, 0); }));
  }
  {
    // 지상 6층: 대회의실, 업무용 사무실, 직원 라운지
    const g = L('6F').g;
    officeDesks('6F', 0, 2);
    tbl(g, [[6.4, 12.1, 7.6, 1.8]], mWood);   // 대회의실 탁자 (남쪽 띠)
    [3.2, 4.5, 5.8, 7.1, 8.4, 9.6].forEach(x => { sit('6F', x, 10.85, 0, 1); sit('6F', x, 13.35, 0, -1); });
    // 북동 모퉁이 라운지: 동쪽 벽에 냉장고·탕비대(커피 머신), 남쪽에 탁자 3개, 창가에 소파
    blocks(g, LOUNGE_PLANTERS.map(r => [...r, 0.02, 0.5]), mPanelLight);   // 화분 파티션: 화분 상자 위에 풀
    blocks(g, LOUNGE_PLANTERS.map(([x0, y0, x1, y1]) => [x0 + 0.04, y0 + 0.04, x1 - 0.04, y1 - 0.04, 0.5, 1.25]), mGreen);
    blocks(g, [[26.9, 19.1, 27.4, 22.9, 0.02, 0.9]], mWood);
    blocks(g, [[26.7, 18.2, 27.4, 18.95, 0.02, 1.85]], mPanelLight);                 // 냉장고
    blocks(g, [[26.95, 19.3, 27.35, 19.8, 0.9, 1.3]], mDarkMetal);                   // 커피 머신
    tbl(g, [[22.0, 19.8, 1.2, 1.2], [24.4, 20.4, 1.2, 1.2], [22.4, 22.2, 1.2, 1.2]], mWood, 0.72);
    tbl(g, [[22.0, 25.2, 1.0, 0.8]], mWood, 0.4);
    put('6F', { x: 23.0, y: 20.2, dx: -1, dy: -0.4 }, { x: 25.4, y: 20.6, dx: -1, dy: 0.3 }, { x: 21.3, y: 25.1, dx: 1, dy: 0 }, { x: 26.2, y: 19.6, dx: 1, dy: 0 });
  }
  {
    // 지상 7층: 라디오 스튜디오 2곳, 조정실 2곳, 공용 기계실, 출연자 대기실
    const g = L('7F').g;
    [[5.6, 21.2], [23.0, 21.2]].forEach(([x, y]) => {
      g.add(mesh(new THREE.CylinderGeometry(1.05, 1.05, 0.06, 28), mWood).translateX(x - CX).translateY(0.74).translateZ(-(y - CY)));
      [0, 1.26, 2.51, 3.77, 5.03].forEach(t => sit('7F', x + Math.cos(t) * 1.55, y + Math.sin(t) * 1.55, -Math.cos(t), -Math.sin(t)));
    });
    [10.95, 17.25].forEach(x => g.add(mesh(boxGeo(x, 16.72, x + 0.6, 16.78, 2.3, 2.55), onAir, { cast: false })));   // 조정실 문 위 온에어 등
    // 조정 탁자(스튜디오 창을 향한다)와 공용 기계실 랙
    blocks(g, [[10.5, 19.2, 11.1, 23.4, 0.02, 0.85], [17.7, 19.2, 18.3, 23.4, 0.02, 0.85]], mDarkMetal);
    blocks(g, [[10.8, 26.6, 18.0, 27.1, 0.02, 2.0], [13.6, 25.0, 15.2, 25.5, 0.02, 2.0]], mDarkMetal);
    sit('7F', 11.75, 20.4, -1, 0); sit('7F', 11.75, 22.2, -1, 0); sit('7F', 17.05, 21.3, 1, 0);
    // 스튜디오 1 연주 단, 스튜디오 2 소파
    blocks(g, [[2.0, 17.4, 4.0, 19.0, 0.02, 0.3]], mStage);
    put('7F', { x: 2.9, y: 18.3, z: 0.3, dx: 1, dy: 0.6 }, { x: 25.9, y: 18.4, dx: -1, dy: 0.3 });
    // 출연자 대기실, 회의실
    [6.4, 9.9].forEach(x => g.add(mesh(new THREE.CylinderGeometry(0.5, 0.5, 0.05, 20), mWood).translateX(x - CX).translateY(0.42).translateZ(-(12.0 - CY))));
    put('7F', { x: 9.4, y: 10.9, dx: 0, dy: 1 }, { x: 9.3, y: 13.0, dx: 1, dy: -0.2 }, { x: 10.8, y: 13.7, dx: -0.6, dy: -1 }, { x: 6.0, y: 10.9, dx: 0, dy: 1 }, { x: 7.2, y: 13.0, dx: -1, dy: -0.4 });
    tbl(g, [[2.8, 12.2, 1.4, 4.0]], mWood);   // 회의실 탁자 (10석)
    [10.8, 11.8, 12.8, 13.8].forEach(y => { sit('7F', 1.7, y, 1, 0); sit('7F', 3.9, y, -1, 0); });
  }
  Object.entries(folk).forEach(([id, list]) => people(list, L(id).g));
  Object.entries(chairs).forEach(([id, list]) => furn(chairGeo, mChair, list, L(id).g));

  // 옥상: 녹화, 태양광, 설비, 옥탑
  const sign = {};
  {
    const gr = L('RF').g;
    gr.add(mesh(boxGeo(9.6, 16.0, 19.6, 26.0, 0.02, 0.35), mGreen));
    const pv = [];
    // 태양광 패널: 정남향으로 15° 기울인다 (남쪽 끝이 낮고 북쪽 끝이 높다). 북쪽 끝에 받침대
    const pvLeg = [], TILT = (15 * Math.PI) / 180;
    PV.forEach(([a, b, c, d]) => {
      const dep = (d - b) / Math.cos(TILT) * 0.98, q = new THREE.BoxGeometry(c - a, 0.05, dep), rise = Math.sin(TILT) * dep;
      q.rotateX(TILT);
      q.translate((a + c) / 2 - CX, 0.3 + rise / 2, -((b + d) / 2 - CY));
      pv.push(q);
      for (let x = a + 0.3; x <= c - 0.25; x += 1.6) pvLeg.push(boxGeo(x - 0.03, d - 0.12, x + 0.03, d - 0.06, 0.02, 0.3 + rise - 0.03), boxGeo(x - 0.03, b + 0.06, x + 0.03, b + 0.12, 0.02, 0.29));
    });
    gr.add(mesh(mergeGeometries(pv), M(0x1c2a4a, { roughness: 0.25, metalness: 0.6 })));
    gr.add(mesh(mergeGeometries(pvLeg), mDarkMetal));
    gr.add(mesh(mergeGeometries([boxGeo(2.0, 10.2, 4.8, 12.8, 0.02, 1.9), boxGeo(5.4, 10.2, 8.2, 12.8, 0.02, 1.9), boxGeo(2.0, 13.4, 8.2, 15.6, 0.02, 1.5)]), M(0x8d949b, { metalness: 0.4, roughness: 0.5 })));
    gr.add(mesh(boxGeo(20.3, 9.4, 27.4, 15.0, 3.6, 3.85), mSlab));
    // 공조기 마당: 옥외형 공조기 3대와 방음 루버 스크린 (높이 3.0m, 지붕 없음). 화장실·비상계단 위라 라디오 스튜디오를 피한다
    gr.add(mesh(mergeGeometries([boxGeo(12.9, 10.1, 15.3, 12.0, 0.02, 2.1), boxGeo(15.9, 10.1, 18.3, 12.0, 0.02, 2.1), boxGeo(12.9, 12.6, 16.4, 14.4, 0.02, 1.9)]), M(0x8d949b, { metalness: 0.4, roughness: 0.5 })));
    gr.add(mesh(mergeGeometries([boxGeo(12.3, 9.5, 20.0, 9.62, 0.02, 3.0), boxGeo(12.3, 14.88, 20.0, 15.0, 0.02, 3.0), boxGeo(12.3, 9.5, 12.42, 15.0, 0.02, 3.0), boxGeo(19.88, 9.5, 20.0, 15.0, 0.02, 3.0)]), mDarkMetal));
  }

  // ── 구역별 소품 ───────────────────────────────────────────
  {
    const cyl = (x, y, z0, z1, r0, r1 = r0, seg = 12) => { const q = new THREE.CylinderGeometry(r1, r0, z1 - z0, seg); q.translate(x - CX, (z0 + z1) / 2, -(y - CY)); return q.toNonIndexed(); };
    const bxs = (...a) => boxGeo(...a).toNonIndexed(), ball = (x, y, z, r) => { const q = new THREE.IcosahedronGeometry(r, 1); q.translate(x - CX, z, -(y - CY)); q.deleteAttribute('uv'); return q; };
    const add = (g, list, mat, cast = true) => { if (!list.length) return; const m = mergeGeometries(list.map(q => { const o = q.index ? q.toNonIndexed() : q; o.deleteAttribute('uv'); return o; })); g.add(mesh(m, mat, { cast })); };
    const mPot = M(0xe6e2d8, { roughness: 0.5 }), mBrass = M(0xb08a48, { roughness: 0.3, metalness: 0.9 }), mRope = M(0x8a1f24, { roughness: 0.8 }), mShade = G(0xffd9a0, 1.6, 2.4, { base: 0x3a3028 });
    const mPoster = G(0xffe2c8, 0.9, 1.5, { base: 0xa33a2c }), mToy = [0xe2574c, 0x3f8fd6, 0xf2c14e, 0x5bb36a].map(c => M(c, { roughness: 0.6 })), mPan = M(0x2b2d30, { roughness: 0.4, metalness: 0.7 });
    const PROPS = (propsAll = {}), mark = (x, y, r, n) => (PROPS[propLv] ||= []).push([x, y, r, n]);   // 점검용: 소품이 차지한 자리
    let propLv = 'B1';
    const plant = (pots, leaf, x, y, s = 1) => { mark(x, y, 0.3 * s, '화분'); pots.push(cyl(x, y, 0.02, 0.5 * s, 0.17 * s, 0.24 * s)); leaf.push(ball(x, y, 1.0 * s, 0.38 * s), ball(x + 0.14 * s, y - 0.1 * s, 1.35 * s, 0.3 * s), ball(x - 0.12 * s, y + 0.1 * s, 0.75 * s, 0.26 * s)); };
    const stand = (metal, x, y) => mark(x, y, 0.16, '안내봉') && metal.push(cyl(x, y, 0.02, 0.05, 0.16), cyl(x, y, 0.05, 0.95, 0.02), cyl(x, y, 0.95, 1.0, 0.035));
    const mic = (metal, x, y, dx) => mark(x, y, 0.15, '마이크') && metal.push(cyl(x, y, 0.02, 0.05, 0.14), cyl(x, y, 0.05, 1.25, 0.012), bxs(Math.min(x, x + dx), y - 0.012, Math.max(x, x + dx), y + 0.012, 1.24, 1.265), cyl(x + dx, y, 1.12, 1.26, 0.028));
    { // 지하 1층 로비: 줄 서는 안내봉과 줄, 공연 포스터 조명판, 긴 의자, 화분
      const g = L('B1').g, brass = [], rope = [], pots = [], leaf = [];
      
      [22.3, 23.5, 24.7].forEach(x => { stand(brass, x, 22.7); stand(brass, x, 23.7); });   // 장애인 화장실 문 앞 1.2m를 비운다
      [22.7, 23.7].forEach(y => rope.push(bxs(22.3, y - 0.015, 24.7, y + 0.015, 0.84, 0.88)));
      add(g, brass, mBrass); add(g, rope, mRope);
      add(g, [bxs(21.07, 22.55, 21.1, 23.55, 0.9, 2.4), bxs(23.32, 25.3, 23.35, 26.7, 0.9, 2.4)], mPoster, false);
      
      plant(pots, leaf, 27.3, 23.05); plant(pots, leaf, 27.25, 17.2);
      add(g, pots, mPot); add(g, leaf, mGreen);
    }
    { // 지상 3층: 식당 펜던트 조명과 차림판, 화분 / 주방 후드·냄비·벽 선반 / 어린이집 낮은 탁자·의자·블록·책장
      propLv = '3F';
      const g = L('3F').g, cord = [], shade = [], pots = [], leaf = [], steel = [], pan = [], toys = [[], [], [], []], wood = [];
      mark(4.6, 13.6, 0.5, '낮은 탁자'); [[4.0, 13.6], [5.2, 13.6], [4.6, 13.0], [4.6, 14.2]].forEach(([x, y]) => mark(x, y, 0.14, '유아 의자')); [9.5, 10.3, 11.1].forEach(x => mark(x, 8.15, 0.3, '책장')); mark(9.6, 10.5, 0.4, '블록');
      [19.6, 22.2, 24.8].forEach(x => [19.2, 21.7, 24.2].forEach(y => { cord.push(cyl(x, y, 2.5, 4.4, 0.006, 0.006, 5)); shade.push(cyl(x, y, 2.25, 2.5, 0.2, 0.07, 14)); }));
      add(g, cord, mLegs, false); add(g, shade, mShade, false);
      add(g, [bxs(17.6, 16.62, 18.3, 16.65, 1.45, 2.25)], mPoster, false);
      plant(pots, leaf, 27.2, 17.4);
      steel.push(bxs(19.15, 10.8, 20.0, 13.5, 1.95, 2.3), bxs(19.35, 10.72, 19.85, 11.3, 2.3, 3.4));   // 후드와, 남동 귀퉁이 주방 배기 샤프트로 올라가는 덕트
      [[19.65, 11.4, 0.14, 0.16], [19.65, 12.1, 0.11, 0.1], [19.65, 12.9, 0.16, 0.22]].forEach(([x, y, r, h]) => pan.push(cyl(x, y, 0.9, 0.9 + h, r)));
      add(g, steel, mSteel); add(g, pan, mPan);
      wood.push(cyl(4.6, 13.6, 0.44, 0.48, 0.5, 0.5, 20), cyl(4.6, 13.6, 0.02, 0.44, 0.05), bxs(9.2, 8.0, 11.4, 8.3, 0.02, 0.8));
      [[4.0, 13.6], [5.2, 13.6], [4.6, 13.0], [4.6, 14.2]].forEach(([x, y], i) => toys[i].push(cyl(x, y, 0.02, 0.28, 0.14)));
      [[9.5, 10.3], [9.75, 10.35], [9.6, 10.6], [9.62, 10.33], [9.9, 10.7], [9.3, 10.8]].forEach(([x, y], i) => toys[i % 4].push(bxs(x - 0.1, y - 0.1, x + 0.1, y + 0.1, i === 3 ? 0.22 : 0.02, i === 3 ? 0.42 : 0.22)));
      for (let i = 0; i < 14; i++) toys[i % 4].push(bxs(9.3 + i * 0.14, 8.04, 9.3 + i * 0.14 + 0.1, 8.24, 0.82, 1.02 + (i % 3) * 0.04));
      add(g, wood, mWood); toys.forEach((t, i) => add(g, t, mToy[i]));
      add(g, pots, mPot); add(g, leaf, mGreen);
    }
    { // 지상 7층 라디오 스튜디오: 마이크 스탠드, 흡음 벽판, 화분
      propLv = '7F';
      const g = L('7F').g, metal = [], pots = [], leaf = [], foam = [];
      [[3.6, 21.2, 0.45], [5.4, 22.6, -0.45], [6.4, 20.6, 0.45], [22.2, 22.2, 0.45], [24.2, 23.2, -0.45], [25.4, 21.4, 0.45]].forEach(([x, y, d]) => mic(metal, x, y, d));
      for (let i = 0; i < 5; i++) { foam.push(bxs(1.02, 17.6 + i * 1.3, 1.08, 18.6 + i * 1.3, 0.9, 2.5)); foam.push(bxs(27.6, 20.0 + i * 1.3, 27.66, 21.0 + i * 1.3, 0.9, 2.5)); }
      add(g, metal, mDarkMetal); add(g, foam, M(0x4a4f58, { roughness: 1 })); add(g, pots, mPot); add(g, leaf, mGreen);
    }
    { // 지상 1층 굿즈 숍과 6층 라운지: 화분
      [['1F', [[27.3, 17.0], [20.6, 26.0]]], ['6F', [[1.6, 23.0]]]].forEach(([id, ps]) => { propLv = id; const pots = [], leaf = []; ps.forEach(([x, y]) => plant(pots, leaf, x, y)); add(L(id).g, pots, mPot); add(L(id).g, leaf, mGreen); });
    }
    // ── 세트 드레싱: 방의 쓰임새가 한눈에 읽히게 하는 소품 ─────────────────
    //  색은 꼭짓점 색으로 넣어 층마다 재질 몇 개(큰 가구 c · 작은 소품 s · 금속 m · 발광 · 거울)로 합친다.
    //  바닥에서 1.2m 위에만 걸리는 벽걸이(h*)는 overhead에 넣어, 벽을 자른 층 보기에서는 숨긴다.
    //  소품마다 자리 좌표 at(x, y, 향) 를 잡고 그 안에서 u(오른쪽)·v(앞)·z(높이)로 빚는다. 향: 0 북, π/2 서, π 남, −π/2 동. at() = 대지 좌표 그대로
    {
      const mTint = M(0xffffff, { vertexColors: true, roughness: 0.74 }), mTintM = M(0xffffff, { vertexColors: true, roughness: 0.34, metalness: 0.75 });
      const mMirror = M(0xdfe8ee, { roughness: 0.04, metalness: 0.95 }), mLedG = G(0x58e07a, 1.1, 1.9, { base: 0x0c2a14 }), mArm = M(0x4f6272, { roughness: 0.9 });
      const tc = new THREE.Color(), UP = new THREE.Vector3(0, 1, 0), tq = new THREE.Quaternion(), tvec = new THREE.Vector3();
      const tint = (hex, q) => {
        const o = q.index ? q.toNonIndexed() : q, n = o.attributes.position.count, a = new Float32Array(n * 3);
        o.deleteAttribute('uv'); tc.set(hex);
        for (let i = 0; i < n; i++) { a[i * 3] = tc.r; a[i * 3 + 1] = tc.g; a[i * 3 + 2] = tc.b; }
        o.setAttribute('color', new THREE.BufferAttribute(a, 3));
        return o;
      };
      const raw = q => { const o = q.index ? q.toNonIndexed() : q; o.deleteAttribute('uv'); return o; };
      const dim = (hex, k) => new THREE.Color(hex).multiplyScalar(k).getHex();
      let rs = 11; const rr = () => ((rs = (rs * 16807) % 2147483647) / 2147483647), pick = a => a[Math.floor(rr() * a.length)];
      const yawTo = (x, y, tx, ty) => Math.atan2(-(tx - x), ty - y);
      const WD = 0xb48a5a, WAL = 0x6b4a2e, WH = 0xf2f0ea, DK = 0x1d1f23, GR = 0x8d9499, AL = 0xc9ccd0, BIRCH = 0xe3d3b0, KRAFT = 0xb9925e, BRAND = 0xd6584c;
      const BOOK = [0x8c2f2a, 0x2f5d8c, 0x3d7a55, 0xd9a441, 0x5a4a7a, 0xe8e2d0, 0x2b2d30, 0xc8643c], CLOTH = [0x1d1f23, 0xf2f0ea, 0xc9523f, 0x2f5d8c, 0xd9a441, 0x6a7f5a, 0x8d6fb0, 0xe6a4a0], TOY = [0xe2574c, 0x3f8fd6, 0xf2c14e, 0x5bb36a, 0xf08a3c, 0x9a6fd0];
      // 자리와 묶음
      let K, kg, ox = 0, oy = 0, oa = 0;
      const at = (x = 0, y = 0, yaw = 0) => { ox = x; oy = y; oa = yaw; };
      const Wd = q => { if (oa) q.rotateY(oa); q.translate(ox - CX, 0, -(oy - CY)); return q; };
      const b = (u0, v0, u1, v1, z0, z1) => Wd(new THREE.BoxGeometry(Math.abs(u1 - u0), z1 - z0, Math.abs(v1 - v0)).translate((u0 + u1) / 2, (z0 + z1) / 2, -(v0 + v1) / 2));
      const rb = (u0, v0, u1, v1, z0, z1, r = 0.05) => Wd(new RoundedBoxGeometry(u1 - u0, z1 - z0, v1 - v0, 2, Math.min(r, (u1 - u0) / 2.1, (z1 - z0) / 2.1, (v1 - v0) / 2.1)).translate((u0 + u1) / 2, (z0 + z1) / 2, -(v0 + v1) / 2));
      const cy = (u, v, z0, z1, r0, r1 = r0, seg = 10) => Wd(new THREE.CylinderGeometry(r1, r0, z1 - z0, seg).translate(u, (z0 + z1) / 2, -v));
      const bl = (u, v, z, r, sy = 1, det = 1) => { const q = new THREE.IcosahedronGeometry(r, det); if (sy !== 1) q.scale(1, sy, 1); return Wd(q.translate(u, z, -v)); };
      const rod = (u0, v0, z0, u1, v1, z1, r = 0.012, seg = 6) => { tvec.set(u1 - u0, z1 - z0, -(v1 - v0)); const q = new THREE.CylinderGeometry(r, r, tvec.length(), seg); q.applyQuaternion(tq.setFromUnitVectors(UP, tvec.normalize())); return Wd(q.translate((u0 + u1) / 2, (z0 + z1) / 2, -(v0 + v1) / 2)); };
      const tb = (u0, u1, vc, zc, len, th, ang) => Wd(new THREE.BoxGeometry(u1 - u0, th, len).rotateX(ang).translate((u0 + u1) / 2, zc, -vc));   // v 쪽으로 갈수록 올라가는 기운 판
      const wedge = (pts, u0, u1) => { const q = new THREE.ExtrudeGeometry(new THREE.Shape(pts.map(([v, z]) => new THREE.Vector2(v, z))), { depth: u1 - u0, bevelEnabled: false }); q.rotateY(Math.PI / 2); q.translate(u0, 0, 0); return Wd(q); };   // (v, z) 단면을 u로 뽑는다
      const C = (hex, ...q) => q.forEach(o => K.c.push(tint(hex, o))), S = (hex, ...q) => q.forEach(o => K.s.push(tint(hex, o))), Mt = (hex, ...q) => q.forEach(o => K.m.push(tint(hex, o))), HC = (hex, ...q) => q.forEach(o => K.hc.push(tint(hex, o)));
      const E = (k, ...q) => q.forEach(o => K[k].push(raw(o)));
      const begin = id => { propLv = id; kg = L(id).g; K = { id, c: [], s: [], m: [], hc: [], scr: [], warm: [], red: [], grn: [], mir: [], post: [], leaf: [], pots: [], hscr: [], hwarm: [], hred: [], arm: [], chair: [] }; };
      const end = () => {
        const o = L(K.id), out = (grp, l, m, cast) => { if (l.length) grp.add(mesh(mergeGeometries(l), m, { cast })); };
        out(o.g, K.c, mTint, true); out(o.g, K.s, mTint, false); out(o.g, K.m, mTintM, true); out(o.overhead, K.hc, mTint, false);
        [['scr', scr], ['warm', mShade], ['red', onAir], ['grn', mLedG], ['mir', mMirror], ['post', mPoster]].forEach(([k, m]) => out(o.g, K[k], m, false));
        [['hscr', scr], ['hwarm', mShade], ['hred', onAir]].forEach(([k, m]) => out(o.overhead, K[k], m, false));
        add(o.g, K.pots, mPot); add(o.g, K.leaf, mGreen);
        if (K.arm.length) furn(sofaGeo, mArm, K.arm, o.g);
        if (K.chair.length) { furn(chairGeo, mChair, K.chair, o.g); (chairs[K.id] ||= []).push(...K.chair); }
      };
      // 점검용 자리 표시: 가구 자리(OBST)와, 긴 변을 따라 놓은 원(소품 점검). old = 원래 있던 가구를 같은 자리에서 바꾼 것
      const wpt = (u, v) => [+(ox + u * Math.cos(oa) - v * Math.sin(oa)).toFixed(2), +(oy + u * Math.sin(oa) + v * Math.cos(oa)).toFixed(2)];
      const dot = (u, v, r, n) => mark(...wpt(u, v), r, n);
      const foot = (u0, v0, u1, v1, n, old) => {
        if (K.id === 'RF') return;
        const P = [wpt(u0, v0), wpt(u1, v0), wpt(u1, v1), wpt(u0, v1)], xs = P.map(p => p[0]), ys = P.map(p => p[1]);
        obst(kg, [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], old ? '가구' : '세트');
        if (old) return;
        const w = Math.abs(u1 - u0), d = Math.abs(v1 - v0), r = Math.min(w, d) / 2, long = Math.max(w, d) - 2 * r, nn = Math.max(1, Math.ceil(long / (2 * r) - 0.01) + 1), um = (u0 + u1) / 2, vm = (v0 + v1) / 2;
        for (let i = 0; i < nn; i++) { const t = nn === 1 ? 0 : (i / (nn - 1) - 0.5) * long; dot(w >= d ? um + t : um, w >= d ? vm : vm + t, r, n); }
      };

      // ── 가구 ──
      // 소파: 등받이가 v = 0 (벽 쪽). 받침, 팔걸이, 좌판·등 쿠션, 금속 다리, 쿠션 하나
      const sofa = (x, y, yaw, w, d, hex = 0xc9523f, old = 1) => {
        at(x, y, yaw); foot(-w / 2, 0, w / 2, d, '소파', old);
        const n = Math.max(1, Math.round((w - 0.24) / 0.8)), cw = (w - 0.24) / n;
        C(dim(hex, 0.8), b(-w / 2 + 0.02, 0.03, w / 2 - 0.02, d - 0.02, 0.1, 0.28));
        C(hex, rb(-w / 2, 0, -w / 2 + 0.13, d, 0.1, 0.6), rb(w / 2 - 0.13, 0, w / 2, d, 0.1, 0.6));
        for (let i = 0; i < n; i++) { const u = -w / 2 + 0.12 + i * cw; C(hex, rb(u + 0.008, 0.2, u + cw - 0.008, d + 0.02, 0.27, 0.45, 0.06)); C(dim(hex, 0.9), rb(u + 0.008, 0.02, u + cw - 0.008, 0.24, 0.4, 0.86, 0.07)); }
        if (w > 1.6) S(pick([0xe8d9b5, 0x3d4a5c, 0xd9a441]), rb(-w / 2 + 0.16, 0.2, -w / 2 + 0.52, 0.36, 0.45, 0.78, 0.07));
        Mt(DK, ...[-1, 1].flatMap(a => [0.08, d - 0.08].map(v => cy(a * (w / 2 - 0.08), v, 0.02, 0.1, 0.02))));
      };
      const pouf = (x0, y0, x1, y1, hex) => { at(); obst(kg, [x0, y0, x1, y1], '가구'); C(hex, rb(x0, y0, x1, y1, 0.06, 0.42, 0.09)); S(DK, b(x0 + 0.06, y0 + 0.06, x1 - 0.06, y1 - 0.06, 0.02, 0.06)); };
      const armchair = (x, y, dx, dy) => { K.arm.push({ x, y, dx, dy }); mark(x, y, 0.36, '1인 소파'); };
      const chair = (x, y, dx, dy) => K.chair.push({ x, y, z: 0, dx, dy });
      const rug = (x, y, yaw, w, d, hex) => { at(x, y, yaw); S(hex, b(-w / 2, -d / 2, w / 2, d / 2, 0.03, 0.054)); S(dim(hex, 0.78), b(-w / 2 + 0.14, -d / 2 + 0.14, w / 2 - 0.14, d / 2 - 0.14, 0.054, 0.058)); S(hex, b(-w / 2 + 0.2, -d / 2 + 0.2, w / 2 - 0.2, d / 2 - 0.2, 0.058, 0.062)); };
      const roundRug = (x, y, r, hex) => { at(x, y); S(hex, cy(0, 0, 0.03, 0.054, r, r, 40)); S(dim(hex, 0.78), cy(0, 0, 0.054, 0.058, r - 0.15, r - 0.15, 40)); S(hex, cy(0, 0, 0.058, 0.062, r - 0.22, r - 0.22, 40)); };
      const coffeeTable = (x, y, yaw, w, d, hex = WAL) => {
        at(x, y, yaw); foot(-w / 2, -d / 2, w / 2, d / 2, '낮은 탁자');
        C(hex, b(-w / 2, -d / 2, w / 2, d / 2, 0.38, 0.42)); S(dim(hex, 0.85), b(-w / 2 + 0.06, -d / 2 + 0.06, w / 2 - 0.06, d / 2 - 0.06, 0.13, 0.15));
        Mt(DK, ...[-1, 1].flatMap(a => [-1, 1].map(c => b(a * (w / 2 - 0.05) - 0.015, c * (d / 2 - 0.05) - 0.015, a * (w / 2 - 0.05) + 0.015, c * (d / 2 - 0.05) + 0.015, 0.02, 0.38))));
        mags(-w * 0.2, 0, 0.42); mug(w * 0.25, d * 0.15, 0.42, pick(CLOTH));
      };
      const sideTable = (x, y, lamp) => {
        at(x, y); dot(0, 0, 0.22, '보조 탁자');
        Mt(DK, cy(0, 0, 0.02, 0.04, 0.16, 0.16, 14), cy(0, 0, 0.04, 0.5, 0.015)); C(WAL, cy(0, 0, 0.5, 0.53, 0.22, 0.22, 18));
        if (lamp) { Mt(0xb08a48, cy(0, 0, 0.53, 0.55, 0.07, 0.06), cy(0, 0, 0.55, 0.82, 0.011)); E('warm', cy(0, 0, 0.8, 1.0, 0.14, 0.09, 14)); }
      };
      const floorLamp = (x, y) => { at(x, y); dot(0, 0, 0.15, '스탠드 조명'); Mt(DK, cy(0, 0, 0.02, 0.045, 0.15, 0.14, 14), cy(0, 0, 0.045, 1.52, 0.012)); E('warm', cy(0, 0, 1.5, 1.78, 0.2, 0.13, 16)); };
      const hiTable = (x, y) => { at(x, y); dot(0, 0, 0.32, '스탠딩 탁자'); Mt(DK, cy(0, 0, 0.02, 0.05, 0.25, 0.22, 18), cy(0, 0, 0.05, 1.04, 0.03, 0.03, 8)); C(WAL, cy(0, 0, 1.04, 1.08, 0.32, 0.32, 22)); mug(0.12, 0.05, 1.08, WH); mug(-0.1, -0.12, 1.08, 0xd9a441); };
      // 책상 위 물건 (지금 자리 좌표 안에서). f = 화면이 보는 쪽 (+1 = +v)
      const mon = (u, v, z, w = 0.55, f = -1) => {
        S(DK, b(u - 0.1, v - 0.08, u + 0.1, v + 0.08, z, z + 0.012), b(u - 0.02, v - 0.012, u + 0.02, v + 0.012, z, z + 0.2), b(u - w / 2, v - 0.014, u + w / 2, v + 0.014, z + 0.13, z + 0.13 + w * 0.6));
        E('scr', b(u - w / 2 + 0.015, v + f * 0.0145, u + w / 2 - 0.015, v + f * 0.018, z + 0.145, z + 0.115 + w * 0.6));
      };
      const kbd = (u, v, z) => S(0x2a2c30, b(u - 0.2, v - 0.065, u + 0.2, v + 0.065, z, z + 0.016), b(u + 0.27, v - 0.05, u + 0.33, v + 0.05, z, z + 0.028));
      const lap = (u, v, z, f = -1) => { S(0xb9bcc0, b(u - 0.16, v - 0.11, u + 0.16, v + 0.11, z, z + 0.014), tb(u - 0.16, u + 0.16, v - f * 0.13, z + 0.11, 0.012, 0.21, -f * 0.25)); };
      const paper = (u, v, z, n = 2) => { for (let i = 0; i < n; i++) S(i % 2 ? 0xe9e6dc : 0xfbfaf6, b(u - 0.105 + i * 0.03, v - 0.148 + i * 0.02, u + 0.105 + i * 0.03, v + 0.148 + i * 0.02, z + i * 0.003, z + 0.003 + i * 0.003)); };
      const mags = (u, v, z) => { [0x2f5d8c, 0xe8e2d0, 0xc8643c].forEach((c, i) => S(c, b(u - 0.11 + i * 0.015, v - 0.15, u + 0.11 + i * 0.015, v + 0.15, z + i * 0.012, z + 0.012 + i * 0.012))); };
      const mug = (u, v, z, hex = WH) => S(hex, cy(u, v, z, z + 0.09, 0.036, 0.04, 10));
      const bottles = (u0, u1, v, z, n) => { for (let i = 0; i < n; i++) { const u = u0 + (u1 - u0) * (i + rr() * 0.6) / n, h = 0.08 + rr() * 0.12, r = 0.018 + rr() * 0.016; S(pick([0xf2f0ea, 0xe6a4a0, 0x2b2d30, 0xd9a441, 0x9cc8e8, 0xb48a5a]), cy(u, v + (rr() - 0.5) * 0.1, z, z + h, r, r, 8)); S(DK, cy(u, v, z + h, z + h + 0.025, r * 0.5, r * 0.5, 6)); } };
      const tablePot = (u, v, z) => { S(WH, cy(u, v, z, z + 0.11, 0.05, 0.065, 10)); const q = bl(u, v, z + 0.2, 0.11, 1.1); K.leaf.push(q); };
      const speaker = (u, v, z, f = -1, s = 1) => {   // 모니터 스피커: 상자, 우퍼, 트위터
        C(0x18191c, b(u - 0.11 * s, v - 0.12 * s, u + 0.11 * s, v + 0.12 * s, z, z + 0.36 * s));
        const disc = (zz, r) => Wd(new THREE.CylinderGeometry(r, r, 0.014, 16).rotateX(Math.PI / 2).translate(u, zz, -(v + f * 0.12 * s)));
        S(0x3b3e44, disc(z + 0.13 * s, 0.075 * s)); S(0x6b6f76, disc(z + 0.28 * s, 0.03 * s));
      };
      // 믹싱 콘솔: 앞이 낮고 뒤가 높은 쐐기 몸체, 페이더 밭, 색 노브 줄, 미터 브리지. 조작자는 v0 쪽
      const mixer = (u0, u1, v0, v1, z) => {
        const D = v1 - v0, a = Math.atan2(0.11, D * 0.8), at2 = s => [v0 + D * (0.2 + 0.8 * s), z + 0.06 + 0.11 * s];
        C(0x24272c, wedge([[v0, z], [v1, z], [v1, z + 0.17], [v0 + D * 0.2, z + 0.06], [v0, z + 0.05]], u0, u1));
        const [vf, zf] = at2(0.27), L = Math.hypot(D * 0.8, 0.11);
        S(0x0e0f12, tb(u0 + 0.03, u1 - 0.03, vf, zf + 0.004, L * 0.42, 0.006, a));
        for (let u = u0 + 0.05, i = 0; u < u1 - 0.05; u += 0.045, i++) { const [vc, zc] = at2(0.1 + rr() * 0.32); S(i % 8 === 7 ? 0xd6584c : 0xe6e4de, tb(u, u + 0.022, vc, zc + 0.014, 0.035, 0.016, a)); }
        [0.6, 0.72, 0.84].forEach((s, j) => { const [vc, zc] = at2(s); for (let u = u0 + 0.04, i = 0; u < u1 - 0.2; u += 0.2, i++) S([0x3f8fd6, 0xe2574c, 0xf2c14e, 0x5bb36a][(i + j) % 4], tb(u, u + 0.17, vc, zc + 0.008, 0.022, 0.012, a)); });
        C(0x1a1c20, b(u0, v1 - 0.05, u1, v1, z + 0.17, z + 0.3)); E('scr', b(u0 + 0.03, v1 - 0.054, u1 - 0.03, v1 - 0.05, z + 0.19, z + 0.285));
        for (let u = u0 + 0.06; u < u1 - 0.06; u += 0.09) E('grn', b(u, v1 - 0.057, u + 0.02, v1 - 0.054, z + 0.2, z + 0.2 + 0.02 + rr() * 0.06));
      };
      // 모니터 벽의 칸 나눔: 발광 판 앞에 베젤 격자를 덧대고, 몇 칸은 어두운 화면으로 덮는다 (멀티뷰어)
      const grid = (x, y, yaw, w, z0, z1, nc, nr) => {
        at(x, y, yaw); const cw = w / nc, ch = (z1 - z0) / nr;
        for (let i = 0; i <= nc; i++) S(0x0c0d10, b(-w / 2 + i * cw - 0.02, 0, -w / 2 + i * cw + 0.02, 0.03, z0, z1));
        for (let j = 0; j <= nr; j++) S(0x0c0d10, b(-w / 2, 0, w / 2, 0.03, z0 + j * ch - 0.02, z0 + j * ch + 0.02));
        for (let i = 0; i < nc; i++) for (let j = 0; j < nr; j++) {
          const t = rr(), u0 = -w / 2 + i * cw, u1 = u0 + cw, a0 = z0 + j * ch, a1 = a0 + ch;
          if (t < 0.5) S(pick([0x10151c, 0x2a3440, 0x4a3a30, 0x24382c, 0x3a2a3a, 0x565d66]), b(u0 + 0.02, 0, u1 - 0.02, 0.012, a0 + 0.02, a1 - 0.02));
          if (t > 0.3 && t < 0.62) E('red', b(u1 - 0.12, 0.03, u1 - 0.05, 0.034, a1 - 0.08, a1 - 0.045));
        }
      };
      // 장비 랙 앞면: 1U·2U·3U 장비 판과 표시등
      const rackFace = (x, y, yaw, w, h) => {
        at(x, y, yaw); const n = Math.max(1, Math.round(w / 0.6)), bw = w / n;
        for (let i = 0; i < n; i++) {
          const u0 = -w / 2 + i * bw + 0.05, u1 = u0 + bw - 0.1;
          for (let z = 0.22; z < h - 0.26;) {
            const uh = pick([0.045, 0.09, 0.09, 0.135, 0.18]), t = rr();
            S(t < 0.3 ? 0x2c3036 : t < 0.6 ? 0x3d424a : t < 0.8 ? 0x9a9fa6 : 0x15171a, b(u0, 0.028, u1, 0.04, z, z + uh - 0.008));
            if (rr() < 0.75) { const k = pick(['grn', 'grn', 'scr', 'red']), m = 1 + Math.floor(rr() * 5); for (let j = 0; j < m; j++) E(k, b(u0 + 0.03 + j * 0.035, 0.04, u0 + 0.048 + j * 0.035, 0.043, z + uh / 2 - 0.012, z + uh / 2 + 0.004)); }
            z += uh;
          }
        }
      };
      const rack = (x, y, yaw, w, h, d = 0.6) => { at(x, y, yaw); foot(-w / 2, 0, w / 2, d, '장비 랙'); C(0x17191c, b(-w / 2, 0, w / 2, d - 0.03, 0.06, h)); S(0x0b0c0e, b(-w / 2 + 0.04, 0.04, w / 2 - 0.04, d - 0.06, 0.02, 0.06)); const p = wpt(0, d - 0.045); rackFace(p[0], p[1], yaw, w, h); };
      // 벽걸이: 화면, 액자, 화이트보드, 로고(음량 막대), 알림판
      const tv = (x, y, yaw, w, z0, hi = 1) => { at(x, y, yaw); const h = w * 0.5625; (hi ? HC : S)(0x0d0e10, b(-w / 2, 0, w / 2, 0.045, z0, z0 + h)); E(hi ? 'hscr' : 'scr', b(-w / 2 + 0.025, 0.045, w / 2 - 0.025, 0.05, z0 + 0.025, z0 + h - 0.025)); };
      const frames = (x, y, yaw, list) => { at(x, y, yaw); list.forEach(([u, z, w, h, hex, fr = 0x2b2d30]) => { HC(fr, b(u - w / 2, 0, u + w / 2, 0.025, z, z + h)); HC(WH, b(u - w / 2 + 0.025, 0.025, u + w / 2 - 0.025, 0.03, z + 0.025, z + h - 0.025)); HC(hex, b(u - w / 2 + 0.08, 0.03, u + w / 2 - 0.08, 0.034, z + 0.08, z + h - 0.08)); }); };
      const whiteboard = (x, y, yaw, w) => {
        at(x, y, yaw); S(AL, b(-w / 2, 0, w / 2, 0.025, 0.9, 2.1), b(-w / 2 + 0.1, 0.025, w / 2 - 0.1, 0.09, 0.9, 0.918)); S(0xfbfbf8, b(-w / 2 + 0.03, 0.025, w / 2 - 0.03, 0.03, 0.93, 2.07));
        for (let i = 0; i < 7; i++) { const u = -w / 2 + 0.15 + rr() * (w - 0.9), z = 1.15 + i * 0.12; S(pick([0x2f5d8c, 0xc8281e, 0x1d1f23, 0x3d7a55]), b(u, 0.03, u + 0.25 + rr() * 0.45, 0.032, z, z + 0.014)); }
        S(0xc8281e, b(-0.2, 0.04, -0.08, 0.06, 0.918, 0.934)); S(0x2f5d8c, b(0, 0.04, 0.12, 0.06, 0.918, 0.934)); S(DK, b(0.2, 0.035, 0.34, 0.075, 0.918, 0.95));
      };
      const logo = (x, y, yaw, s = 1, z = 1.7, hi = 1) => { at(x, y, yaw); [0.35, 0.7, 1, 0.55, 0.85, 0.4, 0.2].forEach((h, i) => E(hi ? 'hwarm' : 'warm', b((i - 3) * 0.13 * s - 0.04 * s, 0, (i - 3) * 0.13 * s + 0.04 * s, 0.03, z - h * 0.3 * s, z + h * 0.3 * s))); };
      const board = (x, y, yaw, w) => { at(x, y, yaw); HC(0xb9925e, b(-w / 2, 0, w / 2, 0.02, 1.3, 2.0)); HC(AL, b(-w / 2 - 0.02, 0, w / 2 + 0.02, 0.025, 1.28, 1.3), b(-w / 2 - 0.02, 0, w / 2 + 0.02, 0.025, 2.0, 2.02)); for (let u = -w / 2 + 0.08; u < w / 2 - 0.25; u += 0.27) HC(pick([WH, 0xf2c14e, 0xe6a4a0, 0x9cc8e8, WH]), b(u, 0.02, u + 0.2, 0.024, 1.4 + rr() * 0.2, 1.7 + rr() * 0.22)); };
      // 수납: 책장(책·상자·바인더·장난감 통), 사물함·옷장, 서류장, 낮은 장
      const shelf = (x, y, yaw, w, h, kind = 'book', hex = WD) => {
        at(x, y, yaw); foot(-w / 2, 0, w / 2, 0.32, '책장');
        C(hex, b(-w / 2, 0, -w / 2 + 0.025, 0.32, 0.02, h), b(w / 2 - 0.025, 0, w / 2, 0.32, 0.02, h), b(-w / 2, 0, w / 2, 0.32, h - 0.025, h), b(-w / 2, 0, w / 2, 0.02, 0.02, h));
        const gap = kind === 'toy' ? 0.38 : 0.36, n = Math.max(1, Math.floor((h - 0.1) / gap));
        if (w > 1.3) S(hex, b(-0.012, 0.02, 0.012, 0.31, 0.02, h - 0.025));
        for (let j = 0; j < n; j++) {
          const z = 0.08 + j * gap; S(hex, b(-w / 2 + 0.025, 0.02, w / 2 - 0.025, 0.31, z - 0.025, z));
          for (let u = -w / 2 + 0.045; u < w / 2 - 0.1;) {
            if (kind === 'book') { const bw = 0.035 + rr() * 0.04, bh = 0.19 + rr() * 0.1; if (rr() < 0.1) { u += 0.1; continue; } S(pick(BOOK), b(u, 0.07, u + bw, 0.28, z, z + bh)); u += bw + 0.004; }
            else if (kind === 'binder') { if (rr() < 0.08) { u += 0.12; continue; } S(pick([WH, WH, 0x2b2d30, 0x2f5d8c, 0xc8281e, 0x8d9499]), b(u, 0.05, u + 0.065, 0.3, z, z + 0.3)); u += 0.072; }
            else { const bw = Math.min(0.26 + rr() * 0.16, w / 2 - 0.05 - u), bh = 0.2 + rr() * 0.08; if (bw < 0.12) break; S(kind === 'toy' ? pick(TOY) : pick([KRAFT, KRAFT, WH, BRAND, 0x2b2d30, 0xd9a441]), b(u, 0.04, u + bw, 0.3, z, z + bh)); u += bw + 0.03; }
          }
        }
      };
      const lockers = (x, y, yaw, n, hex = 0x7f8f9c, h = 1.8, dw = 0.3, d = 0.45) => {
        const w = n * dw; at(x, y, yaw); foot(-w / 2, 0, w / 2, d, h > 1.85 ? '옷장' : '사물함');
        C(hex, b(-w / 2, 0, w / 2, d - 0.02, 0.08, h)); S(0x101113, b(-w / 2 + 0.03, 0.03, w / 2 - 0.03, d - 0.05, 0.02, 0.08));
        for (let i = 0; i < n; i++) { const u = -w / 2 + i * dw; C(dim(hex, 1.06), b(u + 0.008, d - 0.02, u + dw - 0.008, d, 0.1, h - 0.02)); Mt(AL, b(u + dw - 0.06, d, u + dw - 0.04, d + 0.025, h * 0.5 - 0.06, h * 0.5 + 0.06)); if (h < 1.85) [0, 1, 2].forEach(j => S(0x101113, b(u + 0.08, d, u + dw - 0.08, d + 0.003, h - 0.2 - j * 0.035, h - 0.185 - j * 0.035))); }
      };
      const fileCab = (x, y, yaw, w, h = 1.25, hex = AL, d = 0.45) => {
        at(x, y, yaw); foot(-w / 2, 0, w / 2, d, '서류장'); C(hex, b(-w / 2, 0, w / 2, d, 0.04, h));
        const n = Math.round((h - 0.04) / 0.3), dh = (h - 0.04) / n; for (let j = 0; j < n; j++) { S(dim(hex, 0.55), b(-w / 2, d, w / 2, d + 0.003, 0.04 + j * dh, 0.05 + j * dh)); Mt(0x6b6f76, b(-0.09, d, 0.09, d + 0.02, 0.04 + (j + 0.72) * dh, 0.04 + (j + 0.72) * dh + 0.014)); }
      };
      const credenza = (x, y, yaw, w, h = 0.75, hex = WAL, d = 0.42) => {
        at(x, y, yaw); foot(-w / 2, 0, w / 2, d, '낮은 장'); C(hex, b(-w / 2, 0, w / 2, d, 0.1, h - 0.03)); C(dim(hex, 1.15), b(-w / 2 - 0.01, -0.005, w / 2 + 0.01, d + 0.01, h - 0.03, h)); S(0x101113, b(-w / 2 + 0.04, 0.03, w / 2 - 0.04, d - 0.04, 0.02, 0.1));
        const n = Math.max(2, Math.round(w / 0.6)); for (let i = 1; i < n; i++) S(dim(hex, 0.5), b(-w / 2 + i * w / n - 0.004, d, -w / 2 + i * w / n + 0.004, d + 0.003, 0.12, h - 0.05));
        for (let i = 0; i < n; i++) Mt(AL, b(-w / 2 + (i + 0.5) * w / n - 0.05, d, -w / 2 + (i + 0.5) * w / n + 0.05, d + 0.018, h - 0.12, h - 0.108));
      };
      const counter = (x, y, yaw, w, d, h, hex, top = 0x35363a) => {
        at(x, y, yaw); foot(-w / 2, 0, w / 2, d, '카운터'); C(hex, b(-w / 2, 0, w / 2, d - 0.02, 0.1, h - 0.04)); C(top, b(-w / 2 - 0.015, -0.005, w / 2 + 0.015, d + 0.015, h - 0.04, h)); S(0x101113, b(-w / 2 + 0.04, 0.03, w / 2 - 0.04, d - 0.06, 0.02, 0.1));
        const n = Math.max(2, Math.round(w / 0.55)); for (let i = 0; i < n; i++) { const u = -w / 2 + i * w / n; C(dim(hex, 1.08), b(u + 0.01, d - 0.02, u + w / n - 0.01, d - 0.005, 0.12, h - 0.06)); Mt(AL, b(u + w / n - 0.07, d - 0.005, u + w / n - 0.05, d + 0.015, h - 0.22, h - 0.1)); }
      };
      // 분장 거울: 틀, 거울, 양옆·위의 전구
      const vanity = (x, y, yaw, n, pitch = 0.8, z0 = 0.95) => {
        at(x, y, yaw);
        for (let i = 0; i < n; i++) {
          const u = (i - (n - 1) / 2) * pitch;
          S(WH, b(u - 0.36, 0, u + 0.36, 0.04, z0, z0 + 0.95)); E('mir', b(u - 0.29, 0.04, u + 0.29, 0.045, z0 + 0.07, z0 + 0.88));
          for (let j = 0; j < 5; j++) E('warm', bl(u - 0.325, 0.05, z0 + 0.14 + j * 0.17, 0.027, 1, 0), bl(u + 0.325, 0.05, z0 + 0.14 + j * 0.17, 0.027, 1, 0));
          for (let j = 0; j < 3; j++) E('warm', bl(u - 0.17 + j * 0.17, 0.05, z0 + 0.915, 0.027, 1, 0));
        }
      };
      // 이동식 옷걸이: 바퀴 달린 받침, 기둥 둘, 가로 봉, 옷걸이에 걸린 옷
      const garmentRack = (x, y, yaw, w, pal = CLOTH, old = 0) => {
        at(x, y, yaw); foot(-w / 2, -0.25, w / 2, 0.25, '옷걸이', old);
        Mt(AL, b(-w / 2, -0.015, w / 2, 0.015, 0.1, 0.125), ...[-1, 1].flatMap(a => [b(a * w / 2 - 0.015, -0.24, a * w / 2 + 0.015, 0.24, 0.1, 0.125), cy(a * w / 2, 0, 0.125, 1.66, 0.014)]), rod(-w / 2, 0, 1.66, w / 2, 0, 1.66, 0.014));
        S(DK, ...[-1, 1].flatMap(a => [-0.22, 0.22].map(v => cy(a * w / 2, v, 0.02, 0.1, 0.03, 0.03, 8))));
        for (let u = -w / 2 + 0.09; u < w / 2 - 0.07; u += 0.085 + rr() * 0.05) { const len = 0.62 + rr() * 0.5, c = pick(pal); S(c, b(u - 0.02, -0.21, u + 0.02, 0.21, 1.58 - len, 1.58), b(u - 0.014, -0.13, u + 0.014, 0.13, 1.58, 1.615)); Mt(AL, cy(u, 0, 1.615, 1.66, 0.005, 0.005, 5)); }
      };
      const coatStand = (x, y) => { at(x, y); dot(0, 0, 0.2, '옷걸이 기둥'); Mt(DK, cy(0, 0, 0.02, 0.05, 0.2, 0.18, 14), cy(0, 0, 0.05, 1.72, 0.016), rod(-0.14, 0, 1.6, 0.14, 0, 1.68), rod(0, -0.14, 1.6, 0, 0.14, 1.68)); S(pick(CLOTH), rb(0.05, -0.16, 0.17, 0.16, 0.85, 1.62, 0.04)); };
      // 생활 소품
      const cooler = (x, y, yaw) => { at(x, y, yaw); foot(-0.16, 0, 0.16, 0.32, '정수기'); C(WH, b(-0.16, 0, 0.16, 0.32, 0.02, 0.98)); S(0x2b2d30, b(-0.11, 0.32, 0.11, 0.325, 0.62, 0.86)); S(0xc8281e, b(-0.07, 0.325, -0.03, 0.35, 0.72, 0.75)); S(0x2f5d8c, b(0.03, 0.325, 0.07, 0.35, 0.72, 0.75)); C(0x9cc8e8, cy(0, 0.16, 1.0, 1.32, 0.125, 0.125, 14), cy(0, 0.16, 0.98, 1.0, 0.06, 0.125, 14)); S(WH, cy(0.21, 0.2, 0.5, 0.86, 0.042, 0.042, 8)); };
      const ext = (x, y) => { at(x, y); dot(0, 0, 0.1, '소화기'); S(0xc8281e, cy(0, 0, 0.05, 0.44, 0.065, 0.065, 12), cy(0, 0, 0.44, 0.49, 0.065, 0.03, 12), b(-0.09, -0.09, 0.09, 0.09, 0.02, 0.05)); S(DK, cy(0, 0, 0.49, 0.55, 0.018), b(-0.012, -0.07, 0.012, 0.02, 0.53, 0.56), rod(0.03, 0, 0.5, 0.075, 0, 0.2, 0.009)); };
      const bin = (x, y, hex = 0x3a3d42) => { at(x, y); dot(0, 0, 0.15, '휴지통'); S(hex, cy(0, 0, 0.02, 0.36, 0.12, 0.15, 14)); S(0x08090a, cy(0, 0, 0.355, 0.364, 0.135, 0.135, 14)); };
      const recycle = (x, y, yaw) => { at(x, y, yaw); foot(-0.5, 0, 0.5, 0.36, '분리수거함'); [0x2f5d8c, 0x3d7a55, 0xd9a441].forEach((c, i) => { C(0xd8d5cd, b(-0.5 + i * 0.335, 0, -0.17 + i * 0.335, 0.34, 0.02, 0.62)); S(c, b(-0.505 + i * 0.335, -0.005, -0.165 + i * 0.335, 0.36, 0.62, 0.68)); S(0x08090a, b(-0.42 + i * 0.335, 0.36, -0.25 + i * 0.335, 0.363, 0.63, 0.67)); }); };
      const copier = (x, y, yaw) => {
        at(x, y, yaw); foot(-0.3, 0, 0.3, 0.6, '복합기');
        C(0xe9e7e1, b(-0.3, 0, 0.3, 0.58, 0.06, 0.95)); C(0xd3d1cb, b(-0.31, 0, 0.31, 0.56, 0.95, 1.04)); S(0x8d9499, b(-0.27, 0.58, 0.27, 0.585, 0.14, 0.3), b(-0.27, 0.58, 0.27, 0.585, 0.34, 0.5), b(-0.27, 0.58, 0.27, 0.585, 0.54, 0.7));
        S(DK, tb(0.02, 0.28, 0.6, 1.0, 0.16, 0.02, -0.5), ...[-1, 1].flatMap(a => [0.08, 0.5].map(v => cy(a * 0.25, v, 0.02, 0.06, 0.03, 0.03, 8)))); E('scr', tb(0.06, 0.2, 0.61, 1.012, 0.1, 0.004, -0.5)); S(0xe9e7e1, b(-0.48, 0.1, -0.3, 0.5, 0.6, 0.62)); paper(-0.39, 0.3, 0.62, 1);
      };
      const vending = (x, y, yaw, hex) => { at(x, y, yaw); foot(-0.45, 0, 0.45, 0.75, '자판기'); C(hex, b(-0.45, 0, 0.45, 0.74, 0.02, 1.85)); E('scr', b(-0.38, 0.74, 0.2, 0.745, 0.62, 1.75)); S(0x101113, b(0.25, 0.74, 0.4, 0.745, 0.9, 1.5), b(-0.38, 0.74, 0.2, 0.745, 0.22, 0.45)); for (let j = 0; j < 4; j++) for (let i = 0; i < 6; i++) S(pick(TOY), cy(-0.33 + i * 0.095, 0.7, 0.7 + j * 0.26, 0.82 + j * 0.26, 0.03, 0.03, 6)); };
      const kiosk = (x, y, yaw) => { at(x, y, yaw); foot(-0.25, 0, 0.25, 0.3, '무인 발권기'); C(WH, b(-0.24, 0.02, 0.24, 0.26, 0.02, 1.02)); C(BRAND, b(-0.25, 0, 0.25, 0.05, 0.02, 1.5)); C(0x17191c, tb(-0.24, 0.24, 0.17, 1.24, 0.06, 0.46, 1.2)); E('scr', tb(-0.2, 0.2, 0.182, 1.27, 0.004, 0.38, 1.2)); S(0x101113, b(-0.12, 0.26, 0.12, 0.265, 0.62, 0.68), b(0.08, 0.26, 0.2, 0.265, 0.8, 0.9)); };
      const boxes = (x, y, yaw, n = 3) => { at(x, y, yaw); dot(0, 0, 0.32, '상자 더미'); let z = 0.02; for (let i = 0; i < n; i++) { const w = 0.5 - i * 0.06 - rr() * 0.05, h = 0.28 + rr() * 0.1, o = (rr() - 0.5) * 0.08; C(dim(KRAFT, 0.92 + rr() * 0.16), b(o - w / 2, -w * 0.38, o + w / 2, w * 0.38, z, z + h)); S(0xd9c9a3, b(o - 0.03, -w * 0.381, o + 0.03, w * 0.381, z + 0.001, z + h + 0.002)); z += h; } };
      const flightCase = (x, y, yaw, w, d, h, stack = 0) => {   // 장비 운반 상자: 검은 판, 알루미늄 모서리, 잠금쇠, 바퀴
        at(x, y, yaw); foot(-w / 2, -d / 2, w / 2, d / 2, '장비 상자');
        const one = (w, d, z0, z1) => {
          C(0x1b1d21, b(-w / 2 + 0.01, -d / 2 + 0.01, w / 2 - 0.01, d / 2 - 0.01, z0, z1));
          Mt(AL, ...[-1, 1].flatMap(a => [-1, 1].map(c => b(a * w / 2 - (a > 0 ? 0.03 : 0), c * d / 2 - (c > 0 ? 0.03 : 0), a * w / 2 + (a > 0 ? 0 : 0.03), c * d / 2 + (c > 0 ? 0 : 0.03), z0, z1))));
          [z0, z1 - 0.03, z0 + (z1 - z0) * 0.62].forEach((z, i) => Mt(AL, b(-w / 2, -d / 2, w / 2, -d / 2 + 0.012, z, z + (i > 1 ? 0.02 : 0.03)), b(-w / 2, d / 2 - 0.012, w / 2, d / 2, z, z + (i > 1 ? 0.02 : 0.03)), b(-w / 2, -d / 2, -w / 2 + 0.012, d / 2, z, z + (i > 1 ? 0.02 : 0.03)), b(w / 2 - 0.012, -d / 2, w / 2, d / 2, z, z + (i > 1 ? 0.02 : 0.03))));
          [-0.25, 0.25].forEach(t => Mt(0x8d9499, b(t * w - 0.04, d / 2, t * w + 0.04, d / 2 + 0.012, z0 + (z1 - z0) * 0.62 - 0.04, z0 + (z1 - z0) * 0.62 + 0.06)));
        };
        one(w, d, 0.1, h); S(0x0b0c0e, ...[-1, 1].flatMap(a => [-1, 1].map(c => cy(a * (w / 2 - 0.1), c * (d / 2 - 0.09), 0.02, 0.1, 0.04, 0.04, 8))));
        if (stack) one(w * 0.8, d * 0.86, h, h + stack);
      };
      const tripodLegs = (z, sp, r = 0.013, z0 = 0.03) => [0, 2.09, 4.19].forEach(a => Mt(DK, rod(0, 0, z, Math.cos(a) * sp, Math.sin(a) * sp, z0, r)));
      const lightStand = (x, y, yaw, h = 1.9, kind = 'par') => {   // 조명 스탠드: 삼각 다리, 기둥, 위에 파 캔 또는 LED 판
        at(x, y, yaw); dot(0, 0, 0.3, '조명 스탠드'); tripodLegs(0.55, 0.36); Mt(DK, cy(0, 0, 0.3, h, 0.014));
        if (kind === 'par') { C(0x17191c, rod(0, -0.1, h + 0.08, 0, 0.14, h + 0.02, 0.085, 12)); S(0x6b6f76, rod(0, 0.14, h + 0.02, 0, 0.146, h + 0.0185, 0.075, 12)); }
        else { C(0x17191c, b(-0.3, -0.035, 0.3, 0.02, h - 0.2, h + 0.2)); E('warm', b(-0.27, 0.02, 0.27, 0.026, h - 0.17, h + 0.17)); }
      };
      const camTripod = (x, y, yaw) => {   // 방송 카메라: 삼각대, 헤드, 몸체, 렌즈, 뷰파인더, 탤리 등
        at(x, y, yaw); dot(0, 0, 0.38, '카메라'); tripodLegs(1.02, 0.42, 0.018); Mt(DK, cy(0, 0, 0.98, 1.08, 0.05, 0.05, 10), rod(-0.03, -0.05, 1.08, -0.3, -0.42, 0.92, 0.01));
        C(0x202226, b(-0.085, -0.16, 0.085, 0.2, 1.08, 1.27)); S(0x101113, rod(0, 0.2, 1.175, 0, 0.36, 1.175, 0.055, 12), rod(0, 0.36, 1.175, 0, 0.4, 1.175, 0.07, 12), b(-0.07, -0.26, 0.07, -0.16, 1.2, 1.3));
        E('scr', b(-0.06, -0.264, 0.06, -0.26, 1.21, 1.29)); E('red', b(-0.02, 0.2, 0.02, 0.204, 1.275, 1.295));
      };
      const bed = (x, y, yaw, hex) => {   // 침대: 틀과 다리, 머리판, 매트리스, 베개, 이불, 발치의 담요. 머리가 v = 0
        at(x, y, yaw); foot(-0.5, 0, 0.5, 2.0, '침대', 1);
        C(WD, b(-0.5, 0, 0.5, 0.05, 0.06, 0.86), b(-0.5, 0.05, 0.5, 2.0, 0.17, 0.27)); Mt(DK, ...[-1, 1].flatMap(a => [0.1, 1.92].map(v => cy(a * 0.44, v, 0.02, 0.17, 0.022))));
        C(0xf4f2ec, rb(-0.48, 0.06, 0.48, 1.98, 0.27, 0.46, 0.05)); S(0xfbfaf6, rb(-0.3, 0.1, 0.3, 0.46, 0.45, 0.56, 0.05)); C(hex, rb(-0.5, 0.62, 0.5, 1.99, 0.42, 0.5, 0.04)); S(dim(hex, 0.7), rb(-0.5, 1.5, 0.5, 1.82, 0.495, 0.53, 0.02));
      };
      const nightstand = (x, y, yaw) => { at(x, y, yaw); foot(-0.22, 0, 0.22, 0.4, '협탁'); C(WD, b(-0.22, 0, 0.22, 0.4, 0.08, 0.5)); S(dim(WD, 0.55), b(-0.2, 0.4, 0.2, 0.403, 0.28, 0.29)); Mt(DK, ...[-1, 1].flatMap(a => [0.04, 0.36].map(v => cy(a * 0.18, v, 0.02, 0.08, 0.015)))); Mt(0xb08a48, cy(-0.06, 0.2, 0.5, 0.52, 0.06, 0.05), cy(-0.06, 0.2, 0.52, 0.72, 0.01)); E('warm', cy(-0.06, 0.2, 0.7, 0.86, 0.1, 0.07, 12)); S(pick(BOOK), b(0.04, 0.12, 0.18, 0.32, 0.5, 0.53)); };
      const bench = (x, y, yaw, w) => { at(x, y, yaw); foot(-w / 2, -0.2, w / 2, 0.2, '긴 의자'); for (let i = 0; i < 4; i++) C(WD, b(-w / 2, -0.2 + i * 0.105, w / 2, -0.2 + i * 0.105 + 0.085, 0.41, 0.45)); Mt(DK, ...[-1, 1].flatMap(a => [b(a * (w / 2 - 0.15) - 0.02, -0.18, a * (w / 2 - 0.15) + 0.02, 0.18, 0.37, 0.41), b(a * (w / 2 - 0.15) - 0.02, -0.18, a * (w / 2 - 0.15) + 0.02, -0.14, 0.02, 0.37), b(a * (w / 2 - 0.15) - 0.02, 0.14, a * (w / 2 - 0.15) + 0.02, 0.18, 0.02, 0.37)])); };
      // 책상 한 자리 차림: 모니터, 키보드, 서류, 컵. 자리 좌표는 앉은 사람 자리, 책상 앞 모서리가 v = v0
      const ws = (x, y, yaw, v0 = 0.35, z = 0.74, o = {}) => { at(x, y, yaw); mon(o.u ?? 0.12, v0 + 0.44, z, 0.55, -1); kbd(o.u ?? 0.12, v0 + 0.17, z); if (!o.bare) { paper(-0.42, v0 + 0.22, z); mug(0.52, v0 + 0.3, z, pick(CLOTH)); } };
      const meetSet = (x, y, yaw, len, z = 0.74) => { at(x, y, yaw); S(0x2a2c30, cy(0, 0, z, z + 0.035, 0.11, 0.07, 3)); lap(-0.25, -len * 0.25, z, 1); lap(0.25, len * 0.2, z, -1); paper(0.28, -len * 0.3, z); paper(-0.3, len * 0.32, z); [[-0.4, -len * 0.1], [0.42, len * 0.05], [-0.36, len * 0.42], [0.38, -len * 0.42]].forEach(([u, v]) => S(0x9cc8e8, cy(u, v, z, z + 0.19, 0.03, 0.03, 8), cy(u, v, z + 0.19, z + 0.21, 0.015, 0.015, 6))); };
      const espresso = (u, v, z) => {   // 에스프레소 머신: 몸체, 그룹 헤드 둘과 손잡이, 스팀 봉, 위에 엎어 둔 잔
        Mt(0xd5d8dc, b(u - 0.32, v - 0.2, u + 0.32, v + 0.2, z + 0.06, z + 0.4), b(u - 0.32, v - 0.2, u + 0.32, v - 0.18, z + 0.4, z + 0.44)); S(DK, b(u - 0.3, v - 0.18, u + 0.3, v + 0.24, z, z + 0.06), b(u - 0.3, v + 0.2, u + 0.3, v + 0.205, z + 0.28, z + 0.38));
        [-0.15, 0.15].forEach(a => { Mt(AL, cy(u + a, v + 0.24, z + 0.2, z + 0.28, 0.035, 0.035, 10)); S(DK, rod(u + a, v + 0.24, z + 0.2, u + a + 0.07, v + 0.37, z + 0.19, 0.012)); });
        Mt(AL, rod(u - 0.3, v + 0.22, z + 0.3, u - 0.36, v + 0.3, z + 0.12, 0.007)); for (let i = 0; i < 5; i++) S(WH, cy(u - 0.22 + i * 0.11, v - 0.04, z + 0.4, z + 0.47, 0.035, 0.04, 8));
      };
      const grinder = (u, v, z) => { S(DK, b(u - 0.08, v - 0.1, u + 0.08, v + 0.1, z, z + 0.3), cy(u, v, z + 0.46, z + 0.475, 0.092, 0.092, 10)); S(0x9c8466, cy(u, v, z + 0.3, z + 0.46, 0.05, 0.09, 10)); };
      const displayCart = (x, y, yaw, w = 1.3) => { at(x, y, yaw); foot(-w / 2, -0.3, w / 2, 0.3, '이동식 화면'); const h = w * 0.5625; Mt(DK, b(-0.4, -0.28, 0.4, 0.28, 0.07, 0.11), b(-0.05, -0.04, 0.05, 0.02, 0.11, 1.5)); S(0x0b0c0e, ...[-1, 1].flatMap(a => [-1, 1].map(c => cy(a * 0.36, c * 0.24, 0.02, 0.08, 0.03, 0.03, 8)))); C(0x0d0e10, b(-w / 2, 0.02, w / 2, 0.07, 1.0, 1.0 + h)); E('scr', b(-w / 2 + 0.025, 0.07, w / 2 - 0.025, 0.075, 1.025, 0.975 + h)); S(0x2a2c30, b(-0.3, -0.2, 0.3, 0.2, 0.5, 0.52)); };
      const slats = (x, y, yaw, u0, u1) => { at(x, y, yaw); C(0x2b2520, b(u0, 0, u1, 0.015, 0.12, 2.8)); for (let u = u0 + 0.03; u < u1 - 0.06; u += 0.12) S(0xa9825a, b(u, 0.015, u + 0.06, 0.045, 0.12, 2.8)); };   // 목재 루버 흡음 벽
      // 어린이집
      const cubbies = (x, y, yaw, n) => {   // 유아 사물함: 위 칸에 가방과 겉옷, 아래 칸에 색 바구니, 이름표
        const w = n * 0.32; at(x, y, yaw); foot(-w / 2, 0, w / 2, 0.35, '유아 사물함');
        C(BIRCH, b(-w / 2, 0, w / 2, 0.02, 0.02, 1.15), b(-w / 2, 0, w / 2, 0.35, 1.13, 1.15), b(-w / 2, 0, w / 2, 0.35, 0.02, 0.06), b(-w / 2, 0.02, w / 2, 0.35, 0.44, 0.46));
        for (let i = 0; i <= n; i++) C(BIRCH, b(-w / 2 + i * 0.32 - 0.01, 0, -w / 2 + i * 0.32 + 0.01, 0.35, 0.02, 1.15));
        for (let i = 0; i < n; i++) { const u = -w / 2 + i * 0.32 + 0.16; S(TOY[i % 6], b(u - 0.13, 0.06, u + 0.13, 0.355, 0.07, 0.4)); S(WH, b(u - 0.05, 0.355, u + 0.05, 0.358, 0.28, 0.33)); if (rr() < 0.8) S(pick(TOY), rb(u - 0.1, 0.08, u + 0.1, 0.24, 0.48, 0.8, 0.05)); if (rr() < 0.6) S(pick(CLOTH), rb(u - 0.12, 0.05, u + 0.12, 0.18, 0.64, 1.08, 0.04)); S(pick(TOY), b(u - 0.1, 0.345, u + 0.1, 0.352, 1.07, 1.12)); }
      };
      const slide = (x, y, yaw) => {   // 미끄럼틀: 사다리(v = 0 쪽), 단, 난간, 빨간 미끄럼판
        at(x, y, yaw); foot(-0.35, 0, 0.35, 2.2, '미끄럼틀');
        C(0xf2c14e, ...[-1, 1].flatMap(a => [0.5, 1.0].map(v => b(a * 0.3 - 0.03, v - 0.03, a * 0.3 + 0.03, v + 0.03, 0.02, 1.3))), b(-0.3, 0.5, 0.3, 1.0, 0.76, 0.8), rod(-0.3, 0.5, 1.28, -0.3, 1.0, 1.28, 0.02), rod(0.3, 0.5, 1.28, 0.3, 1.0, 1.28, 0.02));
        C(0x3f8fd6, ...[0.2, 0.4, 0.6].map((z, i) => b(-0.27, 0.12 + i * 0.13, 0.27, 0.2 + i * 0.13, z - 0.02, z + 0.02)), rod(-0.3, 0.06, 0.03, -0.3, 0.5, 0.8, 0.025), rod(0.3, 0.06, 0.03, 0.3, 0.5, 0.8, 0.025));
        const a = -Math.atan2(0.72, 1.2); C(0xe2574c, tb(-0.25, 0.25, 1.6, 0.43, 1.4, 0.04, a), tb(-0.29, -0.25, 1.6, 0.5, 1.4, 0.16, a), tb(0.25, 0.29, 1.6, 0.5, 1.4, 0.16, a));
      };
      const teepee = (x, y, r) => { at(x, y); dot(0, 0, r, '놀이 텐트'); const rz = z => r - (r - 0.05) * (z - 0.03) / 1.47; C(0xf2e6cf, cy(0, 0, 0.03, 1.5, r, 0.05, 6)); S(0xe07a5f, cy(0, 0, 0.3, 0.42, rz(0.3) + 0.008, rz(0.42) + 0.008, 6)); S(0x3f8fd6, cy(0, 0, 0.52, 0.58, rz(0.52) + 0.008, rz(0.58) + 0.008, 6)); [0, 2.09, 4.19].forEach(t => C(WD, rod(Math.cos(t) * 0.03, Math.sin(t) * 0.03, 1.4, -Math.cos(t) * 0.14, -Math.sin(t) * 0.14, 1.8, 0.012))); };
      const beanbag = (x, y, hex) => { at(x, y); dot(0, 0, 0.36, '빈백'); C(hex, bl(0, 0, 0.2, 0.38, 0.6), bl(0.05, -0.08, 0.38, 0.22, 0.7)); };
      const easel = (x, y, yaw) => { at(x, y, yaw); dot(0, 0, 0.3, '이젤'); C(WD, ...[-0.25, 0.25].flatMap(u => [rod(u, 0.2, 0.03, u, 0, 1.2, 0.015), rod(u, -0.2, 0.03, u, 0, 1.2, 0.015)]), b(-0.3, 0.11, 0.3, 0.17, 0.5, 0.53)); S(WH, tb(-0.27, 0.27, 0.08, 0.84, 0.01, 0.6, 0.165)); [[-0.12, 0.95, 0xe2574c], [0.05, 0.86, 0x3f8fd6], [-0.02, 0.74, 0xf2c14e]].forEach(([u, z, c]) => S(c, tb(u - 0.08, u + 0.08, 0.092 - (z - 0.84) * 0.166, z, 0.004, 0.07, 0.165))); };
      const kidTable = (x, y) => { at(x, y); dot(0, 0, 0.5, '낮은 탁자'); C(BIRCH, cy(0, 0, 0.44, 0.48, 0.5, 0.5, 22)); Mt(DK, cy(0, 0, 0.02, 0.44, 0.04)); [[0.64, 0], [-0.64, 0], [0, 0.64], [0, -0.64]].forEach(([u, v], i) => { dot(u, v, 0.14, '유아 의자'); S(TOY[i], cy(u, v, 0.02, 0.28, 0.14, 0.14, 12)); }); paper(0.1, 0.1, 0.48); [0xe2574c, 0x3f8fd6, 0x5bb36a].forEach((c, i) => S(c, rod(-0.2 + i * 0.03, -0.1, 0.487, -0.1 + i * 0.03, -0.16, 0.487, 0.006))); };
      const PI = Math.PI, W_ = PI / 2, E_ = -PI / 2;   // 향: 서, 동
      // 사무실 공통: 책상 밑 서랍장, 컵·서류·작은 화분, 창가 낮은 장, 정수기, (남쪽 벽) 복합기·분리수거함·서류장·알림판
      const officeDress = (ne, south) => {
        at();
        deskList(ne).forEach(([x, y, side], i) => {
          C(AL, b(x - 0.22, y + 0.32, x + 0.22, y + 0.68, 0.05, 0.6)); S(0x55595f, b(x + side * 0.221, y + 0.33, x + side * 0.224, y + 0.67, 0.22, 0.23), b(x + side * 0.221, y + 0.33, x + side * 0.224, y + 0.67, 0.4, 0.41));
          if (i % 3 !== 1) mug(x + side * 0.1, y - 0.52, 0.74, pick(CLOTH)); if (i % 2) paper(x - side * 0.05, y + 0.48, 0.74); if (i % 5 === 2) tablePot(x - side * 0.24, y - 0.56, 0.74);
        });
        [3.4, 10.0, 14.8].forEach((x, i) => {
          credenza(x, 23.43, PI, 2.4, 0.75, i === 1 ? 0xd8d5cd : WAL); tablePot(-0.9, 0.2, 0.75);
          if (i === 1) { C(0xe9e7e1, b(-0.3, 0.03, 0.2, 0.4, 0.75, 0.98)); S(DK, b(-0.3, 0.4, 0.2, 0.403, 0.8, 0.86)); paper(0.6, 0.2, 0.75, 3); } else { mags(0.45, 0.2, 0.75); for (let j = 0; j < 6; j++) S(pick(BOOK), b(-0.35 + j * 0.05, 0.08, -0.31 + j * 0.05, 0.3, 0.75, 0.98 + (j % 3) * 0.03)); }
        });
        cooler(1.17, 22.2, E_);
        if (south) { copier(5.6, 15.19, 0); recycle(6.55, 15.19, 0); fileCab(7.5, 15.19, 0, 0.9); fileCab(8.3, 15.19, 0, 0.7, 1.25, 0xd8d5cd); board(6.55, 15.185, 0, 1.6); }
      };
      const loungeSofas = () => { sofa(21.65, 24.4, E_, 1.0, 0.6, 0x4f6272); sofa(24.15, 24.4, W_, 1.0, 0.6, 0x4f6272); at(22.9, 24.4); mags(0.05, 0, 0.42); mug(-0.3, 0.12, 0.42, 0xd9a441); };

      { // 지하 1층: 로비, 무대 조정실, 무대장치 기계실, 게스트 대기실, 장비 창고
        begin('B1');
        at(); ACCESS.B1.seats.forEach(p => S(0x2f6fd6, b(p[0][0] + 0.05, p[0][1] + 0.05, p[2][0] - 0.05, p[2][1] - 0.05, 0.075, 0.09)));   // 휠체어 관람석 바닥 표시
        at(27.3, 19.8, W_); mon(-0.95, 0.24, 1.05, 0.45, 1); mon(-0.4, 0.24, 1.05, 0.45, 1); [0.55, 0.8, 1.05].forEach((u, i) => S([BRAND, 0xd9a441, 0x2f5d8c][i], b(u - 0.08, 0.36, u + 0.08, 0.44, 1.05, 1.27)));   // 안내 데스크: 안내 화면, 리플릿
        at(27.535, 19.8, W_); HC(0x17191c, b(-1.3, 0, 1.3, 0.015, 1.45, 2.35)); logo(27.52, 19.8, W_, 1.6, 1.9);
        at(); S(DK, b(22.1, 20.25, 22.3, 20.45, 1.05, 1.13)); E('scr', b(22.12, 20.27, 22.28, 20.43, 1.13, 1.134)); paper(22.2, 20.9, 1.05, 3);   // 검표대: 검표기, 좌석표
        kiosk(27.53, 21.9, W_); kiosk(27.53, 22.65, W_);
        rug(24.78, 24.85, -0.726, 1.8, 1.1, 0x3a3d42);
        ext(21.22, 16.82); bin(21.56, 16.86); tv(21.14, 17.75, E_, 1.2, 1.45);
        // 무대 조정실: 멀티뷰 모니터 벽, 영상 스위처·음향 콘솔, 조명 콘솔, 스피커, 랙
        grid(9.0, 13.435, PI, 5.6, 1.1, 2.6, 6, 2);
        at(9.0, 12.3, 0); mixer(-0.6, 0.6, 0.04, 0.46, 0.85); mixer(-2.05, -0.95, 0.04, 0.46, 0.85); mon(1.25, 0.36, 0.85, 0.5, -1); mon(1.85, 0.36, 0.85, 0.5, -1); kbd(1.5, 0.13, 0.85); speaker(-2.27, 0.32, 0.85, -1); speaker(2.27, 0.32, 0.85, -1); mug(0.78, 0.2, 0.85, 0xd9a441); mug(-0.8, 0.26, 0.85);
        at(9.0, 10.0, 0); mixer(-1.4, -0.3, 0.04, 0.44, 0.8); mon(-1.7, 0.34, 0.8, 0.42, -1); lap(0.8, 0.2, 0.8, -1); mon(1.35, 0.34, 0.8, 0.5, -1); paper(1.75, 0.2, 0.8); mug(0.3, 0.3, 0.8, 0x2f5d8c);
        rack(12.91, 10.75, W_, 1.0, 1.2, 0.5); bin(5.6, 11.2);
        rackFace(11.5, 3.9, 0, 2.8, 2.1); rackFace(11.5, 6.4, PI, 2.8, 2.1); rackFace(9.55, 8.1, PI, 3.7, 2.1);
        // 게스트 대기실: 소파, 러그, 낮은 탁자, 분장 거울, 화면, 정수기, 옷걸이, 액자
        sofa(17.3, 9.35, 0, 4.8, 0.6); sofa(19.85, 11.75, W_, 2.9, 0.6);
        rug(17.3, 11.0, 0, 3.4, 2.0, 0x7b6f63); coffeeTable(17.6, 10.75, 0, 1.1, 0.5);
        vanity(14.6, 11.65, E_, 3, 0.8); bottles(-1.1, 1.1, 0.25, 0.8, 12);
        tv(18.0, 13.51, PI, 1.2, 1.45); cooler(17.6, 13.5, PI); garmentRack(18.6, 13.2, 0, 1.0);
        frames(17.9, 9.19, 0, [[-0.7, 1.45, 0.5, 0.7, 0x2f5d8c], [0.1, 1.45, 0.5, 0.7, 0xd9a441], [0.9, 1.45, 0.5, 0.7, 0xc8643c]]);
        // 장비 창고: 운반 상자, 조명 스탠드, 상자
        flightCase(19.35, 5.0, 0, 0.8, 1.2, 0.85, 0.45); flightCase(17.0, 8.6, 0, 1.0, 0.6, 0.75); flightCase(18.1, 8.6, 0, 0.9, 0.6, 0.95);
        lightStand(14.3, 5.2, 0.4); lightStand(14.25, 6.0, 1.6); lightStand(14.15, 4.4, 2.6); boxes(19.2, 3.95, 0.2, 3);
        end();
      }
      { // 지상 1층: 굿즈 숍, 관리 사무소, 방재·감시실, 창고, 출입 홀
        begin('1F');
        at(24.6, 20.5, 0);   // 진열대 1: 접은 티셔츠, 머그, 모자, 응원봉
        [[-1.0, 0.22, BRAND], [-0.65, 0.22, DK], [-1.0, 0.57, WH], [-0.65, 0.57, 0x2f5d8c]].forEach(([u, v, c], k) => { for (let i = 0; i < 4 + k % 2; i++) S(i % 2 ? dim(c, 0.9) : c, b(u - 0.14, v - 0.12, u + 0.14, v + 0.12, 0.9 + i * 0.022, 0.92 + i * 0.022)); });
        for (let i = 0; i < 4; i++) for (let j = 0; j < 2; j++) mug(-0.2 + i * 0.11, 0.25 + j * 0.13, 0.9, [BRAND, WH, DK, 0xd9a441][(i + j) % 4]);
        [[0.5, 0.25, DK], [0.74, 0.25, BRAND], [0.5, 0.55, WH]].forEach(([u, v, c]) => S(c, bl(u, v, 0.9, 0.085), b(u - 0.07, v + 0.04, u + 0.07, v + 0.15, 0.9, 0.912)));
        C(DK, b(0.92, 0.36, 1.1, 0.6, 0.9, 0.93)); [0.96, 1.01, 1.06].forEach((u, i) => { S(WH, cy(u, 0.42 + i * 0.06, 0.93, 1.12, 0.012, 0.012, 6)); E('warm', bl(u, 0.42 + i * 0.06, 1.15, 0.035, 1, 0)); });
        at(25.0, 23.2, 0);   // 진열대 2: LP 상자, 에코백, 책
        [-0.65, -0.15].forEach(u => { C(WD, b(u - 0.18, 0.2, u + 0.18, 0.6, 0.9, 0.92), b(u - 0.18, 0.2, u - 0.165, 0.6, 0.92, 1.08), b(u + 0.165, 0.2, u + 0.18, 0.6, 0.92, 1.08), b(u - 0.18, 0.2, u + 0.18, 0.215, 0.92, 1.08), b(u - 0.18, 0.585, u + 0.18, 0.6, 0.92, 1.08)); for (let i = 0; i < 10; i++) S(pick(BOOK), b(u - 0.158, 0.225 + i * 0.035, u + 0.158, 0.232 + i * 0.035, 0.92, 1.235)); });
        for (let i = 0; i < 5; i++) S(i % 2 ? BIRCH : 0xefe6d0, b(0.38, 0.22, 0.7, 0.58, 0.9 + i * 0.02, 0.92 + i * 0.02)); S(BRAND, b(0.46, 0.32, 0.62, 0.48, 1.0, 1.002));
        for (let i = 0; i < 6; i++) S(pick(BOOK), b(0.8, 0.25, 0.96, 0.47, 0.9 + i * 0.025, 0.925 + i * 0.025));
        at(26.4, 17.6, 0); mon(-0.35, 0.4, 0.9, 0.34, -1); S(DK, b(-0.07, 0.56, 0.05, 0.72, 0.9, 0.94)); S(KRAFT, b(0.32, 0.25, 0.62, 0.55, 0.9, 1.0)); tablePot(0.6, 0.66, 0.9);   // 계산대
        shelf(27.53, 21.6, W_, 2.8, 2.0, 'box', WAL); garmentRack(22.4, 19.3, 0, 1.5, [BRAND, DK, WH, 0x2f5d8c]); logo(24.59, 16.3, E_, 1.3, 1.9); bin(27.25, 18.85);
        // 관리 사무소
        [[6.3, 12.85, 1], [6.3, 14.75, -1], [6.3, 9.55, 1], [6.3, 11.45, -1], [8.95, 9.55, 1], [8.95, 11.45, -1]].forEach(([x, y, d]) => ws(x, y, d > 0 ? 0 : PI));
        at(9.0, 13.4); lap(0.2, 0.1, 0.72, -1); paper(-0.25, -0.2, 0.72); mug(-0.35, 0.3, 0.72, 0x3d7a55);
        whiteboard(10.31, 13.5, W_, 1.6); copier(10.31, 11.95, W_); cooler(10.05, 15.01, PI); bin(5.2, 9.5);
        at(4.89, 13.6, E_); HC(AL, b(-0.25, 0, 0.25, 0.08, 1.3, 1.75)); HC(0x6b6f76, b(0.17, 0.08, 0.2, 0.1, 1.48, 1.56));   // 열쇠함
        // 방재·감시실: CCTV 격자, 감시 탁자의 화면·마이크, 화재 수신반 앞면, 소화기
        grid(1.165, 11.6, E_, 2.8, 1.1, 2.3, 4, 2);
        at(2.0, 11.6, W_); [-0.7, 0, 0.7].forEach(u => mon(u, 0.42, 0.85, 0.5, -1)); kbd(0, 0.16, 0.85); S(DK, b(-0.56, 0.1, -0.42, 0.3, 0.85, 0.9), cy(0.48, 0.2, 0.85, 0.87, 0.05), rod(0.48, 0.2, 0.87, 0.48, 0.1, 1.1, 0.006), bl(0.48, 0.09, 1.11, 0.022, 1, 0)); paper(1.0, 0.25, 0.85); mug(-1.0, 0.3, 0.85);
        at(4.0, 10.2, W_); S(0xb3261e, b(-0.6, 0.028, 0.6, 0.04, 1.02, 1.8)); S(GR, b(-0.6, 0.028, 0.6, 0.04, 0.3, 0.95)); E('scr', b(-0.48, 0.04, -0.05, 0.043, 1.52, 1.72)); S(WH, b(0.05, 0.04, 0.5, 0.042, 1.55, 1.7));
        for (let j = 0; j < 4; j++) for (let i = 0; i < 10; i++) E((i * 7 + j * 3) % 5 === 0 ? 'red' : 'grn', b(-0.5 + i * 0.1, 0.04, -0.47 + i * 0.1, 0.043, 1.1 + j * 0.09, 1.125 + j * 0.09));
        ext(1.45, 14.0); ext(1.45, 13.72); at(4.71, 13.6, W_); HC(AL, b(-0.3, 0, 0.3, 0.08, 1.3, 1.8));
        // 굿즈 숍 창고, 출입 홀
        boxes(2.3, 24.15, 0, 3); boxes(3.2, 24.2, 0.3, 2);
        at(19.8, 11.1, W_); mon(-0.35, 0.2, 1.05, 0.5, 1); paper(0.3, 0.28, 1.05); S(DK, b(0.55, 0.15, 0.75, 0.4, 1.05, 1.07)); board(20.01, 11.1, W_, 1.4); ext(19.85, 12.35);
        end();
      }
      { // 지상 2층: 포이어, 스튜디오 2 조정실, 출연자 대기실, 분장실·의상실, 기계실
        begin('2F');
        at(); ACCESS['2F'].seats.forEach(p => S(0x2f6fd6, b(p[0][0] + 0.05, p[0][1] + 0.05, p[2][0] - 0.05, p[2][1] - 0.05, 0.075, 0.09)));   // 휠체어 관람석 바닥 표시
        { const [[lx0, ly0], , [lx1, ly1]] = ACCESS['2F'].lift;   // 무대 수직 리프트 (+1.2m)
          S(0x8a9099, b(lx0, ly0, lx1, ly1, 0.05, 0.13)); S(0xd9a441, b(lx0, ly0, lx1, ly0 + 0.04, 0.13, 1.15), b(lx0, ly1 - 0.04, lx1, ly1, 0.13, 1.15)); S(0x4a4f57, b(lx0 - 0.03, ly0 + 0.02, lx0 + 0.07, ly1 - 0.02, 0.05, 1.6)); }
        sofa(27.53, 21.6, W_, 2.6, 0.7, 0x3d4a5c, 0); hiTable(25.4, 19.0); hiTable(25.6, 24.0); hiTable(25.3, 25.0);
        at(27.53, 17.9, W_); E('post', b(-0.75, 0, 0.15, 0.03, 0.9, 2.4), b(0.45, 0, 1.35, 0.03, 0.9, 2.4));
        plant(K.pots, K.leaf, 26.95, 19.85); plant(K.pots, K.leaf, 27.2, 16.5);
        logo(22.19, 22.1, E_, 1.0, 2.42); rug(23.2, 22.1, 0, 1.8, 1.5, 0x7a2a28);
        grid(4.295, 20.6, W_, 6.4, 1.1, 2.6, 6, 2);
        at(3.3, 20.6, E_); mixer(-1.0, 0.2, 0.05, 0.55, 0.85); mixer(0.65, 1.85, 0.05, 0.55, 0.85); mon(-2.1, 0.42, 0.85, 0.5, -1); mon(-1.5, 0.42, 0.85, 0.5, -1); kbd(-1.8, 0.15, 0.85); speaker(2.27, 0.32, 0.85, -1); mug(0.42, 0.2, 0.85, 0xd9a441);
        shelf(1.17, 19.25, E_, 2.4, 1.1, 'binder', 0x3d424a); speaker(-0.9, 0.16, 1.1, 1, 0.9); speaker(0.9, 0.16, 1.1, 1, 0.9); tablePot(0, 0.16, 1.1);
        rack(1.17, 23.2, E_, 1.2, 1.6, 0.5); at(2.8, 16.69, 0); E('hred', b(-0.3, 0, 0.3, 0.05, 2.25, 2.45));
        // 출연자 대기실
        sofa(8.35, 8.3, 0, 2.9, 0.7); rug(8.35, 9.95, 0, 3.2, 1.9, 0x5d6b7a); coffeeTable(7.75, 9.75, 0, 1.1, 0.5);
        counter(11.51, 10.6, W_, 2.4, 0.5, 0.9, WH, WAL);   // 간식·음료 카운터: 커피 메이커, 컵, 주전자, 과일, 생수, 전자레인지
        C(DK, b(-0.95, 0.12, -0.65, 0.4, 0.9, 1.25)); S(0x4a3a30, cy(-0.8, 0.42, 0.93, 1.07, 0.06, 0.06, 10)); for (let i = 0; i < 3; i++) S(WH, cy(-0.45, 0.2 + i * 0.1, 0.9, 0.98, 0.036, 0.04, 8)); Mt(AL, cy(-0.2, 0.25, 0.9, 1.1, 0.07, 0.06, 10));
        Mt(0xb9bcc0, cy(0.15, 0.25, 0.9, 0.96, 0.08, 0.14, 14)); [[0.1, 0.22, 0xc8281e], [0.2, 0.28, 0xf08a3c], [0.15, 0.2, 0xf2c14e]].forEach(([u, v, c]) => S(c, bl(u, v, 0.98, 0.045)));
        C(0xe9e7e1, b(0.5, 0.1, 1.05, 0.42, 0.9, 1.2)); S(0x17191c, b(0.52, 0.42, 0.9, 0.425, 0.93, 1.17)); for (let i = 0; i < 6; i++) S(0x9cc8e8, cy(-0.55 + (i % 3) * 0.07, 0.38 - Math.floor(i / 3) * 0.07, 0.9, 1.09, 0.03, 0.03, 8));
        tv(10.4, 15.01, PI, 1.3, 1.4); armchair(11.6, 12.9, -1, 0); armchair(11.6, 13.9, -1, 0);
        lockers(6.29, 13.15, E_, 6); at(6.29, 11.55, E_); S(WAL, b(-0.28, 0, 0.28, 0.03, 0.3, 1.95)); E('mir', b(-0.24, 0.03, 0.24, 0.035, 0.34, 1.91));
        floorLamp(6.55, 8.4); plant(K.pots, K.leaf, 11.1, 8.45);
        // 분장실·의상실: 이동식 옷걸이, 전구 거울, 화장품, 북쪽 벽 분장대
        garmentRack(3.5, 8.33, 0, 1.25); garmentRack(4.9, 8.33, 0, 1.25);
        vanity(1.41, 9.1, E_, 1); vanity(1.16, 10.4, E_, 1); at(1.3, 9.75, E_); bottles(-1.2, 1.2, 0.26, 0.8, 14);
        counter(4.6, 11.41, PI, 1.0, 0.45, 0.78, WH, WD); vanity(4.6, 11.415, PI, 1); bottles(-0.4, 0.4, 0.2, 0.78, 6); counter(2.68, 11.41, PI, 0.85, 0.45, 0.78, WH, WD); vanity(2.68, 11.415, PI, 1); bottles(-0.35, 0.35, 0.2, 0.78, 5);
        at(3.62, 11.415, PI); S(WAL, b(-0.3, 0, 0.3, 0.03, 0.25, 2.0)); E('mir', b(-0.26, 0.03, 0.26, 0.035, 0.29, 1.96));   // 두 분장대 사이 전신 거울
        chair(4.6, 10.5, 0, 1); bin(5.68, 8.35);
        rackFace(5.4, 13.3, W_, 2.8, 2.1); rackFace(4.6, 12.5, W_, 1.4, 2.1);
        end();
      }
      { // 지상 3층: 음식점 음료 스테이션과 상차림, 주방, 어린이집
        begin('3F');
        counter(27.53, 21.55, W_, 2.9, 0.55, 0.92, WAL);   // 음료 스테이션 (동쪽 벽): 에스프레소 머신, 그라인더, 빵 진열, 계산 화면
        espresso(-0.85, 0.27, 0.92); grinder(-0.28, 0.25, 0.92);
        Mt(AL, ...[0.15, 0.95].flatMap(u => [0.1, 0.45].map(v => cy(u, v, 0.92, 1.32, 0.008)))); [0.92, 1.12, 1.32].forEach(z => S(z > 1.3 ? AL : WH, b(0.13, 0.08, 0.97, 0.47, z, z + 0.012)));
        for (let i = 0; i < 5; i++) { S([0xc8873c, 0xe0b060, 0x8a5a34, 0xe6a4a0, 0xd9a441][i], bl(0.24 + i * 0.16, 0.2, 0.96, 0.05, 0.7), bl(0.24 + i * 0.16, 0.36, 1.16, 0.045, 0.7)); }
        mon(1.25, 0.2, 0.92, 0.3, 1); for (let i = 0; i < 3; i++) S(WH, cy(-1.3, 0.15 + i * 0.1, 0.92, 1.04, 0.04, 0.045, 8));
        at(27.535, 21.55, W_); HC(0x1d1f23, b(-1.2, 0, 1.2, 0.03, 1.6, 2.35)); HC(0xd9a441, b(-1.1, 0.03, -0.4, 0.034, 2.2, 2.26)); for (let j = 0; j < 5; j++) [-1.1, -0.3, 0.5].forEach(u => HC(0xe9e6dc, b(u, 0.03, u + 0.35 + ((j * 3 + u * 10) % 3) * 0.08, 0.034, 1.7 + j * 0.09, 1.72 + j * 0.09)));
        at(21.6, 18.2, 0); dot(0, 0, 0.3, '안내대'); C(WAL, b(-0.3, -0.2, 0.3, 0.2, 0.02, 1.1)); C(0x35363a, b(-0.32, -0.22, 0.32, 0.22, 1.1, 1.13)); mon(-0.05, 0.02, 1.13, 0.3, -1); mags(0.18, -0.02, 1.13);   // 입구 안내대
        [[21.9, 20.4], [23.8, 20.4], [25.7, 20.4], [21.9, 22.9], [23.8, 22.9], [25.6, 22.7], [21.9, 25.4], [23.6, 25.2]].forEach(([x, y], i) => {   // 둥근 탁자: 접시, 잔, 꽃병
          at(x, y); [-1, i % 2 ? 0 : 1].forEach(sd => { if (!sd) return; S(WH, cy(0, sd * 0.27, 0.765, 0.778, 0.11, 0.09, 14)); S([0xc8643c, 0x5bb36a, 0xd9a441][i % 3], cy(0, sd * 0.27, 0.778, 0.8, 0.06, 0.05, 10)); S(0x9cc8e8, cy(0.17, sd * 0.2, 0.765, 0.875, 0.03, 0.025, 8)); });
          S(0x3d4a5c, cy(-0.02, 0, 0.765, 0.86, 0.025, 0.03, 8)); K.leaf.push(bl(-0.02, 0, 0.9, 0.055));
        });
        [19.2, 20.7, 22.2, 23.7, 25.2, 26.7].forEach((y, i) => { at(17.9, y); mug(0.15, -0.2, 0.74, i % 2 ? WH : 0xd9a441); mug(0.15, 0.2, 0.74); S(WH, cy(-0.1, 0, 0.74, 0.752, 0.1, 0.08, 12)); });
        // 주방: 화구 삼발이와 손잡이, 개수대와 수전, 식기 건조대, 육수통, 벽 선반, 도마와 채소, 배식대의 접시와 보온등, 바닥 매트
        at();
        [11.4, 12.1, 12.9].forEach(y => S(0x0e0f11, b(19.42, y - 0.2, 19.88, y + 0.2, 0.9, 0.915)));
        for (let i = 0; i < 6; i++) S(0x0e0f11, b(19.27, 11.2 + i * 0.36, 19.3, 11.26 + i * 0.36, 0.76, 0.82));
        Mt(0xd5d8dc, b(16.1, 10.88, 17.1, 11.32, 0.9, 0.912), cy(16.6, 10.9, 0.9, 1.18, 0.014), rod(16.6, 10.9, 1.18, 16.6, 11.08, 1.16, 0.012), b(17.3, 10.9, 17.9, 11.3, 0.9, 0.925)); S(0x5b6066, b(16.14, 10.92, 17.06, 11.28, 0.912, 0.916));
        for (let i = 0; i < 8; i++) S(WH, b(17.35 + i * 0.065, 10.95, 17.362 + i * 0.065, 11.25, 0.925, 1.12));
        Mt(0xb9bcc0, cy(15.72, 11.1, 0.9, 1.22, 0.16, 0.16, 16), cy(15.72, 11.1, 1.22, 1.24, 0.17, 0.17, 16));
        HC(0xd5d8dc, b(15.4, 10.78, 18.3, 11.06, 1.5, 1.53)); for (let i = 0; i < 9; i++) HC(i % 3 ? WH : 0xb9bcc0, i % 2 ? cy(15.6 + i * 0.3, 10.92, 1.53, 1.65 + (i % 3) * 0.04, 0.09, 0.1, 10) : b(15.5 + i * 0.3, 10.82, 15.72 + i * 0.3, 11.02, 1.53, 1.7));
        C(0xd9b98a, b(16.4, 12.38, 16.9, 12.73, 0.9, 0.925)); S(0xc8281e, bl(16.52, 12.5, 0.96, 0.04)); S(0x5bb36a, bl(16.64, 12.6, 0.965, 0.045), bl(16.76, 12.48, 0.955, 0.035)); S(0xf08a3c, bl(16.8, 12.63, 0.955, 0.035));
        Mt(AL, b(16.95, 12.4, 17.2, 12.43, 0.9, 0.906), cy(17.2, 12.68, 0.9, 0.98, 0.09, 0.14, 14), cy(17.05, 12.55, 0.9, 0.96, 0.07, 0.11, 14));
        [17.78, 18.1].forEach((x, i) => { S(WH, cy(x, 14.62, 0.9, 0.914, 0.12, 0.1, 14)); S([0xc8643c, 0x5bb36a, 0xd9a441][i], cy(x, 14.62, 0.914, 0.945, 0.07, 0.06, 10)); E('hwarm', cy(x, 14.62, 1.5, 1.62, 0.11, 0.05, 12)); });
        HC(AL, b(17.6, 14.6, 18.3, 14.64, 1.62, 1.65)); rug(18.8, 12.6, 0, 0.75, 1.9, 0x24262a); bin(18.85, 11.1, 0x6b7076);
        // 어린이집: 유아 사물함, 미끄럼틀, 놀이 텐트, 낮은 탁자, 장난감 책장, 빈백, 이젤, 장난감 통, 벽 그림, 공
        cubbies(6.75, 16.5, PI, 8); slide(1.95, 16.3, PI); teepee(7.4, 14.4, 0.7); kidTable(2.9, 13.1);
        shelf(3.6, 8.05, 0, 2.0, 0.8, 'toy', BIRCH); beanbag(10.3, 9.0, 0x3f8fd6); beanbag(10.95, 9.65, 0xf2c14e); easel(10.8, 11.3, W_);
        at(); for (let i = 0; i < 8; i++) S(TOY[i % 6], b(1.42, 8.75 + i * 0.6, 1.82, 9.15 + i * 0.6, 0.9, 1.12)); [[3.3, 11.3], [8.9, 11.0], [6.0, 13.3], [5.2, 9.7]].forEach(([x, y], i) => S(TOY[i], bl(x, y, 0.13, 0.09)));
        frames(1.16, 11.2, E_, [[-1.6, 1.4, 0.5, 0.4, 0xf2c14e, WD], [-0.8, 1.5, 0.5, 0.4, 0x3f8fd6, WD], [0, 1.38, 0.5, 0.4, 0xe2574c, WD], [0.8, 1.5, 0.5, 0.4, 0x5bb36a, WD], [1.6, 1.42, 0.5, 0.4, 0xf08a3c, WD]]);
        ws(2.5, 21.6, W_, 0.5); shelf(4.51, 21.5, W_, 1.8, 1.8, 'binder', BIRCH); at(3.6, 22.9, 0); lap(0, 0.5, 0.74, -1); paper(-0.4, 0.4, 0.74); mug(0.45, 0.6, 0.74, 0xe07a5f);
        end();
      }
      { // 지상 4층: 사무실, 숙직실, 테라스 야외 무대
        begin('4F'); officeDress(2, 1); loungeSofas();
        bed(1.8, 9.4, 0, 0x4f6272); bed(1.8, 13.7, PI, 0x4f6272); bed(10.9, 9.4, 0, 0xa0606a); bed(10.9, 13.7, PI, 0xa0606a);
        lockers(4.51, 13.1, W_, 4, WD, 1.9, 0.5); lockers(7.89, 10.6, E_, 4, WD, 1.9, 0.5); nightstand(1.17, 13.98, E_); nightstand(12.01, 13.98, W_);
        rug(3.15, 11.5, 0, 1.3, 2.2, 0x8a7f72); rug(9.45, 11.5, 0, 1.3, 2.2, 0x8a7f72);
        [[7.75, 26.4], [12.25, 26.4]].forEach(([x, y]) => { at(x, y); tripodLegs(0.9, 0.38, 0.016, 0.33); Mt(DK, cy(0, 0, 0.6, 1.45, 0.018)); speaker(0, 0, 1.45, 1, 1.5); });   // 무대: 스피커, 마이크, 모니터 스피커, 앰프, 줄 전구
        [[9.0, 26.05], [11.0, 25.85]].forEach(([x, y]) => { at(x, y); Mt(DK, cy(0, 0, 0.3, 0.33, 0.13, 0.13, 12), cy(0, 0, 0.33, 1.66, 0.011), rod(0, 0.04, 1.62, 0, -0.22, 1.72, 0.008)); S(0x8d9499, bl(0, -0.24, 1.73, 0.035, 1, 0)); });
        [[9.6, 26.4], [10.4, 26.4]].forEach(([x, y]) => { at(x, y, PI); C(0x18191c, wedge([[0, 0.3], [0.4, 0.3], [0.4, 0.4], [0.1, 0.6], [0, 0.6]], -0.25, 0.25)); S(0x3b3e44, tb(-0.22, 0.22, 0.253, 0.505, 0.3, 0.01, -0.588)); });
        at(8.1, 25.1, 0); C(0x18191c, b(-0.3, -0.13, 0.3, 0.13, 0.3, 0.75)); S(0x6b6f76, b(-0.27, 0.13, 0.27, 0.135, 0.33, 0.62)); S(0xb08a48, b(-0.27, 0.13, 0.27, 0.135, 0.65, 0.72));
        at(); Mt(DK, cy(7.5, 24.98, 0.3, 2.9, 0.02), cy(12.5, 24.98, 0.3, 2.9, 0.02)); for (let i = 0; i < 10; i++) { const z = k => 2.86 - 0.35 * Math.sin(PI * k / 10); S(DK, rod(7.5 + i * 0.5, 24.98, z(i), 8.0 + i * 0.5, 24.98, z(i + 1), 0.004, 4)); if (i) E('warm', bl(7.5 + i * 0.5, 24.98, z(i) - 0.05, 0.04, 1, 0)); }
        bench(15.6, 25.8, 0, 1.6); bench(17.6, 25.0, 0, 1.6);
        end();
      }
      { // 지상 5층: 사무실, 소회의실 3곳
        begin('5F'); officeDress(3, 0); loungeSofas();
        [0, 1, 2].forEach(i => { const xw = 1 + 10.6 / 3 * i; whiteboard(i ? xw + 0.09 : 1.16, 11.2, E_, 1.8); tv(i === 2 ? 11.51 : xw + 10.6 / 3 - 0.09, 11.2, W_, 1.4, 1.1, 0); meetSet(xw + 10.6 / 6, 11.2, 0, 2.4); plant(K.pots, K.leaf, [4.0, 7.6, 11.05][i], 9.75); });
        end();
      }
      { // 지상 6층: 사무실, 대회의실, 직원 라운지
        begin('6F'); officeDress(0, 1);
        rug(6.4, 12.1, 0, 9.2, 3.8, 0x4a5560); tv(1.16, 12.1, E_, 2.0, 1.0, 0); meetSet(4.5, 12.1, W_, 3.4); meetSet(8.3, 12.1, E_, 3.4);
        credenza(11.51, 10.7, W_, 2.2, 0.8); Mt(AL, cy(-0.7, 0.2, 0.8, 1.08, 0.06, 0.05, 10), cy(-0.5, 0.2, 0.8, 1.08, 0.06, 0.05, 10)); S(0x2a2c30, b(-0.3, 0.06, 0.3, 0.36, 0.8, 0.815)); for (let i = 0; i < 8; i++) S(WH, cy(-0.22 + (i % 4) * 0.15, 0.14 + Math.floor(i / 4) * 0.14, 0.815, 0.89, 0.035, 0.04, 8)); tablePot(0.8, 0.2, 0.8);
        plant(K.pots, K.leaf, 1.75, 9.85); frames(6.4, 15.02, PI, [[-1.2, 1.4, 0.8, 0.6, 0x2f5d8c], [0, 1.4, 0.8, 0.6, 0xc8643c], [1.2, 1.4, 0.8, 0.6, 0x3d7a55]]);
        sofa(21.95, 27.2, PI, 2.1, 0.6, 0x4f6272); sofa(20.3, 25.1, E_, 2.2, 0.6, 0x4f6272); pouf(23.6, 24.6, 24.3, 25.3, 0xd9a441); pouf(24.9, 23.4, 25.6, 24.1, 0xc9523f);
        rug(22.2, 25.3, 0, 3.2, 2.4, 0x8a7f72); sideTable(20.6, 26.7, 1); at(22.0, 25.2); mags(0.05, 0, 0.4); mug(-0.25, 0.1, 0.4, 0x3d7a55);
        [[22.0, 19.0, 0, 1], [22.0, 20.6, 0, -1], [24.4, 19.6, 0, 1], [24.4, 21.2, 0, -1], [21.6, 22.2, 1, 0], [23.2, 22.2, -1, 0], [22.4, 23.0, 0, -1]].forEach(c => chair(...c));
        at(22.0, 19.8); lap(0, -0.2, 0.72, 1); mug(0.3, 0.25, 0.72, 0xc9523f); at(24.4, 20.4); mug(-0.2, -0.25, 0.72); mug(0.2, 0.3, 0.72, 0x2f5d8c); S(0xd9a441, cy(0, 0, 0.72, 0.77, 0.08, 0.1, 12)); at(22.4, 22.2); mags(0, 0, 0.72); mug(0.3, -0.2, 0.72, 0xd9a441);
        at();   // 탕비대: 커피 머신 앞판과 잔, 개수대, 전자레인지, 주전자, 간식 통, 벽 선반
        Mt(0xd5d8dc, b(26.935, 19.34, 26.95, 19.76, 1.0, 1.26), b(27.0, 20.3, 27.32, 20.9, 0.9, 0.912), cy(27.3, 20.6, 0.9, 1.15, 0.012), rod(27.3, 20.6, 1.15, 27.16, 20.6, 1.13, 0.01), cy(27.15, 22.05, 0.9, 1.1, 0.07, 0.06, 10));
        for (let i = 0; i < 4; i++) S(WH, cy(27.05 + (i % 2) * 0.12, 19.45 + Math.floor(i / 2) * 0.14, 1.3, 1.37, 0.035, 0.04, 8));
        S(0x5b6066, b(27.03, 20.33, 27.29, 20.87, 0.912, 0.916)); C(0xe9e7e1, b(26.98, 21.2, 27.36, 21.75, 0.9, 1.2)); S(0x17191c, b(26.975, 21.23, 26.98, 21.6, 0.93, 1.17));
        [0xc8643c, 0xd9a441, 0x5bb36a].forEach((c, i) => { S(c, cy(27.15, 22.35 + i * 0.17, 0.9, 1.04, 0.055, 0.055, 10)); S(AL, cy(27.15, 22.35 + i * 0.17, 1.04, 1.06, 0.058, 0.058, 10)); });
        HC(WAL, b(27.26, 19.3, 27.54, 22.7, 1.55, 1.58)); for (let i = 0; i < 12; i++) HC(pick(CLOTH), cy(27.4, 19.5 + i * 0.27, 1.58, 1.67, 0.04, 0.045, 8));
        end();
      }
      { // 지상 7층: 라디오 스튜디오 2곳, 조정실 2곳, 기계실, 출연자 대기실, 회의실
        begin('7F');
        const radioSet = (x, y) => {   // 둥근 탁자: 자리마다 붐 암 마이크·헤드폰·원고, 가운데 온에어 등. 바닥 러그
          roundRug(x, y, 2.45, 0x5a3d3d);
          [0, 1.26, 2.51, 3.77, 5.03].forEach((t, i) => {
            at(x, y, t - PI / 2);
            S(DK, b(0.2, 0.74, 0.3, 0.84, 0.77, 0.8), cy(-0.28, 0.66, 0.77, 0.8, 0.045, 0.045, 10), cy(-0.18, 0.66, 0.77, 0.8, 0.045, 0.045, 10), b(-0.28, 0.65, -0.18, 0.67, 0.8, 0.81));
            Mt(DK, cy(0.25, 0.79, 0.8, 1.13, 0.012), rod(0.25, 0.79, 1.13, 0.02, 0.72, 1.1, 0.011)); Mt(0x4a4e55, rod(0, 0.66, 1.09, 0, 0.84, 1.09, 0.028, 10));
            S(0x101113, Wd(new THREE.CylinderGeometry(0.055, 0.055, 0.008, 14).rotateX(PI / 2).translate(0, 1.09, -0.9)));
            paper(-0.02, 0.52, 0.77); if (i % 2) mug(0.42, 0.56, 0.77, pick(CLOTH));
          });
          at(x, y); C(0x24272c, cy(0, 0, 0.77, 0.82, 0.24, 0.27, 20), b(-0.14, -0.05, 0.14, 0.05, 0.82, 0.94)); E('red', b(-0.12, 0.05, 0.12, 0.054, 0.84, 0.92), b(-0.12, -0.054, 0.12, -0.05, 0.84, 0.92));
        };
        radioSet(5.6, 21.2); radioSet(23.0, 21.2);
        [[8.7, 23.6], [2.4, 23.0], [8.8, 19.3]].forEach(([x, y]) => camTripod(x, y, yawTo(x, y, 5.6, 21.2))); [[20.2, 23.9], [20.2, 19.6], [25.9, 23.0]].forEach(([x, y]) => camTripod(x, y, yawTo(x, y, 23.0, 21.2)));
        [[7.6, 25.6, 5.6], [3.3, 23.4, 5.6], [26.3, 20.3, 23.0], [20.4, 25.9, 23.0]].forEach(([x, y, tx]) => lightStand(x, y, yawTo(x, y, tx, 21.2), 1.9, 'led'));
        slats(5.5, 16.985, 0, -4.3, 4.2); slats(23.2, 16.985, 0, -4.2, 3.4); logo(6.4, 17.03, 0, 1.5, 2.0); logo(22.6, 17.03, 0, 1.5, 2.0);
        // 스튜디오 1 연주 단: 건반, 기타, 앰프
        at(3.5, 18.45, yawTo(2.9, 18.3, 3.5, 18.45)); Mt(DK, rod(-0.4, 0, 0.32, 0.4, 0, 0.95, 0.014), rod(0.4, 0, 0.32, -0.4, 0, 0.95, 0.014)); C(0x17191c, b(-0.5, -0.15, 0.5, 0.15, 0.96, 1.04)); S(WH, b(-0.48, -0.14, 0.48, -0.03, 1.04, 1.048));
        at(2.35, 17.75, 0.4); Mt(DK, rod(0, -0.12, 0.32, 0, 0.02, 1.0, 0.01), rod(-0.15, 0.1, 0.32, 0, 0.02, 0.6, 0.01), rod(0.15, 0.1, 0.32, 0, 0.02, 0.6, 0.01));
        C(0xc8643c, Wd(new THREE.CylinderGeometry(0.19, 0.19, 0.09, 18).rotateX(PI / 2).translate(0, 0.62, -0.08)), Wd(new THREE.CylinderGeometry(0.14, 0.14, 0.09, 18).rotateX(PI / 2).translate(0, 0.86, -0.07))); S(WAL, tb(-0.025, 0.025, 0.045, 1.25, 0.03, 0.62, 0.1)); S(DK, tb(-0.04, 0.04, 0.012, 1.6, 0.03, 0.14, 0.1));
        at(3.4, 17.46, 0); C(0x18191c, b(-0.3, 0, 0.3, 0.26, 0.3, 0.78)); S(0x6b6f76, b(-0.27, 0.26, 0.27, 0.265, 0.33, 0.64)); S(0xb08a48, b(-0.27, 0.26, 0.27, 0.265, 0.67, 0.74));
        sofa(27.4, 18.1, W_, 2.4, 0.65);
        // 조정실: 방송 콘솔, 모니터, 스피커, 마이크, 낮은 장(턴테이블·LP), 장비 랙
        at(11.1, 21.3, W_); mixer(-1.6, -0.2, 0.05, 0.55, 0.85); mon(0.55, 0.42, 0.85, 0.5, -1); mon(1.2, 0.42, 0.85, 0.5, -1); kbd(0.85, 0.15, 0.85); speaker(-1.92, 0.36, 0.85, -1); speaker(1.92, 0.36, 0.85, -1); mug(-1.78, 0.14, 0.85, 0xd9a441);
        S(DK, cy(0, 0.3, 0.85, 0.87, 0.05), rod(0, 0.3, 0.87, 0, 0.16, 1.12, 0.006), bl(0, 0.15, 1.13, 0.022, 1, 0)); paper(0.3, 0.2, 0.85);
        at(17.7, 21.3, E_); mixer(-0.7, 0.7, 0.05, 0.55, 0.85); mon(-1.3, 0.42, 0.85, 0.5, -1); mon(1.3, 0.42, 0.85, 0.5, -1); speaker(-1.92, 0.36, 0.85, -1); speaker(1.92, 0.36, 0.85, -1); paper(0.95, 0.18, 0.85); mug(-0.9, 0.14, 0.85);
        [[14.26, W_], [14.44, E_]].forEach(([x, a]) => {
          credenza(x, 20.6, a, 2.4); C(0x2b2520, b(-0.9, 0.04, -0.45, 0.38, 0.75, 0.82)); S(0x101113, cy(-0.7, 0.21, 0.82, 0.835, 0.15, 0.15, 20)); S(BRAND, cy(-0.7, 0.21, 0.835, 0.838, 0.05, 0.05, 12)); Mt(AL, rod(-0.52, 0.32, 0.845, -0.62, 0.18, 0.845, 0.006));
          for (let i = 0; i < 14; i++) S(pick(BOOK), b(-0.2 + i * 0.03, 0.06, -0.176 + i * 0.03, 0.37, 0.75, 1.06)); tablePot(0.8, 0.2, 0.75); rack(x, 17.6, a, 1.2, 1.6, 0.5);
        });
        rackFace(14.4, 26.6, PI, 7.2, 2.0); rackFace(14.4, 25.0, PI, 1.6, 2.0); rackFace(14.4, 25.5, 0, 1.6, 2.0);
        // 출연자 대기실 1·2: 소파, 러그, 1인 소파, 분장대와 전구 거울, 화면, 옷걸이 기둥, 화분
        sofa(6.45, 9.5, 0, 2.9, 0.8); sofa(9.95, 9.5, 0, 2.5, 0.8); rug(6.4, 11.7, 0, 2.6, 2.4, 0x7b6f63); rug(9.9, 11.7, 0, 2.4, 2.4, 0x5d6b7a);
        at(6.4, 12.0); mags(0.1, 0, 0.445); mug(-0.2, 0.15, 0.445, 0xd9a441); at(9.9, 12.0); mags(-0.1, 0.05, 0.445); mug(0.22, -0.12, 0.445);
        armchair(5.35, 12.0, 1, 0); armchair(11.0, 12.0, -1, 0);
        counter(8.21, 12.2, W_, 2.0, 0.4, 0.78, WH, WD); vanity(8.215, 12.2, W_, 2, 0.9); bottles(-0.9, 0.9, 0.18, 0.78, 10);
        counter(8.39, 12.2, E_, 2.0, 0.4, 0.78, WH, WD); vanity(8.385, 12.2, E_, 2, 0.9); bottles(-0.9, 0.9, 0.18, 0.78, 10);
        tv(4.69, 12.4, E_, 1.2, 1.45); tv(12.01, 13.5, W_, 1.2, 1.45); coatStand(7.9, 14.5); coatStand(11.8, 14.3); plant(K.pots, K.leaf, 7.9, 10.75, 0.9); plant(K.pots, K.leaf, 8.72, 10.75, 0.9);
        // 회의실
        whiteboard(2.6, 16.51, PI, 1.8); displayCart(2.8, 9.62, 0, 1.3); meetSet(2.8, 12.2, 0, 4.0); plant(K.pots, K.leaf, 1.65, 16.05);
        end();
      }
      { // 옥상: 냉각탑 팬과 루버, 실외기 팬, 배관, 공조기 덕트, 옥상 정원의 관목·나무·디딤돌·긴 의자, 위성 안테나
        begin('RF'); at();
        [[2.0, 10.2, 4.8, 12.8], [5.4, 10.2, 8.2, 12.8]].forEach(([x0, y0, x1, y1]) => {
          const xm = (x0 + x1) / 2, ym = (y0 + y1) / 2;
          Mt(0x9aa1a8, cy(xm, ym, 1.9, 2.3, 0.95, 0.85, 24)); S(0x15171a, cy(xm, ym, 2.3, 2.31, 0.8, 0.8, 24)); S(0x8d9499, b(xm - 0.78, ym - 0.05, xm + 0.78, ym + 0.05, 2.31, 2.33), b(xm - 0.05, ym - 0.78, xm + 0.05, ym + 0.78, 2.31, 2.33), cy(xm, ym, 2.31, 2.37, 0.14, 0.1, 10));
          for (let z = 0.45; z < 1.6; z += 0.2) S(0x4a5058, b(x0 + 0.15, y0 - 0.014, x1 - 0.15, y0, z, z + 0.11), b(x0 + 0.15, y1, x1 - 0.15, y1 + 0.014, z, z + 0.11));
          C(0xb9b6ae, b(x0 - 0.12, y0 - 0.12, x1 + 0.12, y1 + 0.12, 0.02, 0.12));
        });
        Mt(0x7b858f, rod(4.8, 11.0, 0.6, 5.4, 11.0, 0.6, 0.09, 10), rod(4.8, 12.0, 0.6, 5.4, 12.0, 0.6, 0.09, 10), rod(8.2, 11.5, 0.5, 9.0, 11.5, 0.5, 0.08, 10), rod(9.0, 11.5, 0.5, 9.0, 11.5, 0.02, 0.08, 10), rod(5.1, 12.8, 0.5, 5.1, 13.4, 0.5, 0.07, 10));
        [2.8, 4.35, 5.9, 7.45].forEach(x => { Mt(0x9aa1a8, cy(x, 14.5, 1.5, 1.55, 0.68, 0.68, 22)); S(0x15171a, cy(x, 14.5, 1.55, 1.556, 0.6, 0.6, 22)); S(0x8d9499, b(x - 0.58, 14.46, x + 0.58, 14.54, 1.556, 1.575), b(x - 0.04, 13.92, x + 0.04, 15.08, 1.556, 1.575)); });
        for (let z = 0.3; z < 1.3; z += 0.16) S(0x4a5058, b(2.2, 15.6, 8.0, 15.612, z, z + 0.09));
        [[12.9, 10.1, 15.3, 12.0, 2.1], [15.9, 10.1, 18.3, 12.0, 2.1], [12.9, 12.6, 16.4, 14.4, 1.9]].forEach(([x0, y0, x1, y1, h], i) => {
          for (let x = x0 + 0.8; x < x1 - 0.2; x += 0.8) S(0x5b6066, b(x - 0.012, y1, x + 0.012, y1 + 0.008, 0.1, h - 0.1), b(x - 0.012, y0 - 0.008, x + 0.012, y0, 0.1, h - 0.1));
          for (let x = x0 + 0.4; x < x1 - 0.2; x += 0.8) Mt(0x3a3d42, b(x - 0.02, y1 + 0.008, x + 0.02, y1 + 0.03, h * 0.45, h * 0.45 + 0.16));
          const xm = (x0 + x1) / 2;
          if (i < 2) C(0xb7bcc2, b(xm - 0.45, 9.7, xm + 0.45, y0 + 1.1, h + 0.02, h + 0.5), b(xm - 0.45, 9.7, xm + 0.45, 10.02, 0.02, h + 0.02)); else C(0xb7bcc2, b(16.4, 13.1, 17.6, 13.9, 1.0, 1.5), b(17.0, 13.1, 17.6, 13.9, 0.02, 1.0));
        });
        C(WAL, b(9.5, 15.9, 19.7, 16.0, 0.02, 0.43), b(9.5, 26.0, 19.7, 26.1, 0.02, 0.43), b(9.5, 16.0, 9.6, 26.0, 0.02, 0.43), b(19.6, 16.0, 19.7, 26.0, 0.02, 0.43));
        for (let i = 0; i < 24; i++) { const x = 10.2 + rr() * 8.8, y = 16.6 + rr() * 8.8, r = 0.28 + rr() * 0.34; if (Math.abs(y - 21 - Math.sin((x - 10.5) * 0.8) * 0.5) < 0.9) continue; K.leaf.push(bl(x, y, 0.35 + r * 0.55, r, 0.8)); }
        [[11.5, 18.0], [17.6, 24.2], [16.9, 17.7]].forEach(([x, y]) => { C(0x6b4a2e, cy(x, y, 0.35, 1.75, 0.07, 0.05, 8)); K.leaf.push(bl(x, y, 2.25, 0.95, 0.9), bl(x + 0.45, y - 0.3, 1.9, 0.6), bl(x - 0.4, y + 0.3, 2.0, 0.55)); });
        for (let i = 0; i < 9; i++) { const x = 10.5 + i, y = 21 + Math.sin(i * 0.8) * 0.5; C(0xcfc8b8, b(x - 0.3, y - 0.3, x + 0.3, y + 0.3, 0.35, 0.39)); }
        bench(14.6, 15.5, 0, 1.6); bench(12.0, 15.5, 0, 1.6);
        [[10.4, 11.4, PI, 0.9], [10.6, 13.4, PI - 0.5, 0.6]].forEach(([x, y, a, r]) => {
          at(x, y, a); C(0xb9b6ae, b(-0.3, -0.3, 0.3, 0.3, 0.02, 0.14)); Mt(0x8d9499, cy(0, 0, 0.14, 1.4, 0.05), rod(0, 0, 1.5, 0, 0.78 * r * 1.15, 1.5 + 0.62 * r * 1.15, 0.012));
          C(WH, Wd(new THREE.CylinderGeometry(r, r * 0.15, r * 0.3, 24).rotateX(-0.9).translate(0, 1.5, 0))); S(0x2a2c30, bl(0, 0.78 * r * 1.15, 1.5 + 0.62 * r * 1.15, 0.06, 1, 0));
        });
        end();
      }
    }
  }

  // ── 승강기 칸과 계단 ───────────────────────────────────────
  {
    const mCab = M(0xc9ccd0, { roughness: 0.28, metalness: 0.85 }), mCabFloor = M(0x3a3c40, { roughness: 0.5 }), mBtn = G(0xffb347, 1.4, 1.8, { base: 0x222222 }), mStep = M(0xa9a59c, { roughness: 0.8 });
    const put = (g, list, mat, cast = true) => g.add(mesh(mergeGeometries(list), mat, { cast }));
    lvObjs.forEach(o => {
      const id = o.lv.id, g = o.doorsG, H = o.fullH;   // 벽을 자르는 보기(층·분해도)에서는 문짝과 함께 끈다
      if (!H) return;
      if (EVV_LEVELS.includes(id)) {
        // 방문객 승강기: 반쯤 열린 철문, 스테인리스 벽, 손잡이, 천장 조명, 층 단추판
        const [x0, y0] = [22.1, 15.1], x1 = 24.5, y1 = 17.5, t = 0.06, hc = Math.min(2.4, H - 0.3);
        put(g, [boxGeo(x0 + 0.02, y0 + 0.02, x0 + t, y1 - 0.02, 0.02, hc), boxGeo(x1 - t, y0 + 0.02, x1 - 0.02, y1 - 0.02, 0.02, hc), boxGeo(x0 + 0.02, y0 + 0.02, x1 - 0.02, y0 + t, 0.02, hc),
          boxGeo(x0 + 0.02, y1 - t, 22.7, y1 - 0.02, 0.02, hc), boxGeo(23.9, y1 - t, x1 - 0.02, y1 - 0.02, 0.02, hc), boxGeo(x0 + 0.02, y0 + 0.02, x1 - 0.02, y1 - 0.02, hc, hc + 0.04),
          boxGeo(22.7, y1 - 0.03, 23.02, y1 + 0.01, 0.02, 2.1), boxGeo(23.58, y1 - 0.03, 23.9, y1 + 0.01, 0.02, 2.1), boxGeo(22.62, y1 + 0.08, 22.7, y1 + 0.14, 0.02, 2.18), boxGeo(23.9, y1 + 0.08, 23.98, y1 + 0.14, 0.02, 2.18), boxGeo(22.62, y1 + 0.08, 23.98, y1 + 0.14, 2.1, 2.18),
          boxGeo(x0 + 0.1, y0 + 0.1, x0 + 0.14, y1 - 0.2, 0.88, 0.92), boxGeo(x1 - 0.14, y0 + 0.1, x1 - 0.1, y1 - 0.2, 0.88, 0.92), boxGeo(x0 + 0.1, y0 + 0.1, x1 - 0.1, y0 + 0.14, 0.88, 0.92)], mCab);
        put(g, [boxGeo(x0 + t, y0 + t, x1 - t, y1 - t, 0.02, 0.045)], mCabFloor);
        put(g, [boxGeo(22.8, 15.8, 23.8, 16.8, hc - 0.02, hc - 0.005), boxGeo(24.02, y1 - t - 0.02, 24.2, y1 - t, 1.0, 1.45), boxGeo(24.1, y1 + 0.14, 24.2, y1 + 0.16, 1.05, 1.2), boxGeo(23.05, y1 + 0.14, 23.55, y1 + 0.16, 2.22, 2.34)], mBtn, false);
      }
      // 직원·출연자 승강기: 남쪽 직원 홀 쪽에 반쯤 열린 철문, 승강로 벽, 스테인리스 칸, 손잡이, 단추판
      {
        const x0 = 22.1, y0 = 11.6, x1 = 24.7, y1 = 14.9, t = 0.06, hc = Math.min(2.4, H - 0.3), d0 = 22.75, d1 = 24.05;
        put(g, [boxGeo(x0, y0, x0 + 0.03, y1, 0.02, H), boxGeo(x1 - 0.03, y0, x1, y1, 0.02, H), boxGeo(x0, y1 - 0.03, x1, y1, 0.02, H), boxGeo(x0, y0, d0, y0 + 0.03, 0.02, H), boxGeo(d1, y0, x1, y0 + 0.03, 0.02, H), boxGeo(d0, y0, d1, y0 + 0.03, 2.1, H)], mWall);
        put(g, [boxGeo(x0 + 0.03, y0 + 0.03, x0 + 0.03 + t, y1 - 0.03, 0.02, hc), boxGeo(x1 - 0.03 - t, y0 + 0.03, x1 - 0.03, y1 - 0.03, 0.02, hc), boxGeo(x0 + 0.03, y1 - 0.03 - t, x1 - 0.03, y1 - 0.03, 0.02, hc),
          boxGeo(x0 + 0.03, y0 + 0.03, d0, y0 + 0.03 + t, 0.02, hc), boxGeo(d1, y0 + 0.03, x1 - 0.03, y0 + 0.03 + t, 0.02, hc), boxGeo(x0 + 0.03, y0 + 0.03, x1 - 0.03, y1 - 0.03, hc, hc + 0.04),
          boxGeo(d0, y0 - 0.01, d0 + 0.34, y0 + 0.03, 0.02, 2.1), boxGeo(d1 - 0.34, y0 - 0.01, d1, y0 + 0.03, 0.02, 2.1), boxGeo(d0 - 0.08, y0 - 0.14, d0, y0 - 0.08, 0.02, 2.18), boxGeo(d1, y0 - 0.14, d1 + 0.08, y0 - 0.08, 0.02, 2.18), boxGeo(d0 - 0.08, y0 - 0.14, d1 + 0.08, y0 - 0.08, 2.1, 2.18),
          boxGeo(x0 + 0.13, y0 + 0.3, x0 + 0.17, y1 - 0.13, 0.88, 0.92), boxGeo(x1 - 0.17, y0 + 0.3, x1 - 0.13, y1 - 0.13, 0.88, 0.92), boxGeo(x0 + 0.13, y1 - 0.17, x1 - 0.13, y1 - 0.13, 0.88, 0.92)], mCab);
        put(g, [boxGeo(x0 + 0.03, y0 + 0.03, x1 - 0.03, y1 - 0.03, 0.02, 0.045)], mCabFloor);
        put(g, [boxGeo(22.9, 12.7, 23.9, 13.8, hc - 0.02, hc - 0.005), boxGeo(d1 + 0.1, y0 + 0.03 + t, d1 + 0.3, y0 + 0.05 + t, 1.0, 1.45), boxGeo(d1 + 0.2, y0 - 0.1, d1 + 0.3, y0 - 0.08, 1.05, 1.2), boxGeo(23.15, y0 - 0.1, 23.65, y0 - 0.08, 2.22, 2.34)], mBtn, false);
      }
      // 계단 두 곳: 꺾이는 계단과 난간 (위층이 있는 층에만)
      STAIRS.forEach((S, k) => {
        if (!S.on(id) || !stairAdj(S, id, 1)) return;
        const n = Math.ceil(H / 2 / 0.17), rise = H / 2 / n, run = (S.yT - S.yL) / n, st = [], rail = [];
        for (let i = 0; i < n; i++) {
          const ya = S.yT - i * run, yb = S.yL + i * run;
          st.push(boxGeo(S.x0 + 0.1, ya - run, S.xm - 0.1, ya, Math.max(0.02, i * rise - 0.12), (i + 1) * rise));
          st.push(boxGeo(S.xm + 0.1, yb, S.x1 - 0.1, yb + run, H / 2 + i * rise - 0.12, H / 2 + (i + 1) * rise));
        }
        st.push(boxGeo(S.x0 + 0.1, S.y0 + 0.1, S.x1 - 0.1, S.yL, H / 2 - 0.15, H / 2));
        for (let i = 0; i <= n; i += 2) { rail.push(boxGeo(S.xm - 0.08, S.yT - i * run - 0.02, S.xm - 0.04, S.yT - i * run + 0.02, i * rise, i * rise + 0.95)); rail.push(boxGeo(S.xm + 0.04, S.yL + i * run - 0.02, S.xm + 0.08, S.yL + i * run + 0.02, H / 2 + i * rise, H / 2 + i * rise + 0.95)); }
        put(g, st, mStep); put(g, rail, mLegs);
        if (k === 1) put(g, [boxGeo(S.x0, S.y0, S.x0 + 0.08, 14.9, 0.02, H), boxGeo(S.x1 - 0.08, S.y0, S.x1, 14.9, 0.02, H), boxGeo(S.x0, S.y0, S.x1, S.y0 + 0.08, 0.02, H)], mWall);   // 공용 계단실 벽
      });
    });
  }

  // ── 외피 ──────────────────────────────────────────────────
  // 짙은 금속 패널 몸체에 흰 액자 프레임 둘을 얹는다: 랜턴(공연)과 7층(라디오). 땅에 닿는 층은 노출 콘크리트 기단.
  {
    const clad = [], conc = [], light = [], span = [], gl = [], glc = [], gld = [], mull = [], frame = [], louv = [];
    const fp = (bucket, a, b, e0, e1, off = 0.12, t = 0.12) => bucket.push(wallGeo(a, b, e0, e1, t, off));
    // 줄눈 무늬가 벽을 따라 이어지도록 UV를 미터로 준 벽 (무늬 한 장 = 6.0 × 4.8m). 기둥을 덮도록 벽선 밖 0.20~0.34m에 건다
    const fc = (bucket, a, b, e0, e1, off = 0.27, t = 0.14) => {
      const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy), s0 = (a[0] * dx + a[1] * dy) / L;
      const g = new THREE.BoxGeometry(L, e1 - e0, t), p = g.attributes.position, uv = g.attributes.uv;
      for (let k = 0; k < p.count; k++) uv.setXY(k, (s0 + L / 2 + p.getX(k)) / 6, ((e0 + e1) / 2 + p.getY(k)) / 4.8);
      g.rotateY(Math.atan2(dy, dx));
      g.translate((a[0] + b[0]) / 2 + (dy / L) * off - CX, (e0 + e1) / 2, -((a[1] + b[1]) / 2 - (dx / L) * off - CY));
      bucket.push(g);
    };
    // 꺾은선을 바깥으로 d만큼 민 선(모서리는 연귀)과, 두 선 사이를 채운 띠
    const nrm = (a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy); return [dy / L, -dx / L]; };
    const offPath = (pts, d) => pts.map((p, i) => {
      const n1 = i ? nrm(pts[i - 1], p) : null, n2 = i < pts.length - 1 ? nrm(p, pts[i + 1]) : null;
      if (!n1 || !n2) { const n = n1 || n2; return [p[0] + n[0] * d, p[1] + n[1] * d]; }
      const k = d / (1 + n1[0] * n2[0] + n1[1] * n2[1]);
      return [p[0] + (n1[0] + n2[0]) * k, p[1] + (n1[1] + n2[1]) * k];
    });
    const slab = (bucket, poly, e0, e1) => { const g = prismGeo(poly, e1 - e0); g.translate(0, e0, 0); bucket.push(g); };
    const strip = (bucket, pts, e0, e1, d0, d1) => slab(bucket, [...offPath(pts, d0), ...offPath(pts, d1).reverse()], e0, e1);
    // a→b 벽을 n칸으로 나누는 세로 멀리언, 한 줄 가로 멀리언
    const mv = (a, b, n, e0, e1) => {
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]), ux = (b[0] - a[0]) / L * 0.03, uy = (b[1] - a[1]) / L * 0.03;
      for (let i = 1; i < n; i++) {
        const px = a[0] + (b[0] - a[0]) * i / n, py = a[1] + (b[1] - a[1]) * i / n;
        mull.push(wallGeo([px - ux, py - uy], [px + ux, py + uy], e0, e1, 0.14, 0.13));
      }
    };
    const mh = (a, b, el) => mull.push(wallGeo(a, b, el - 0.03, el + 0.03, 0.14, 0.13));
    // 패널 띠 [e0, e1] 사이사이를 유리로 채운다 (마지막 띠 위는 top까지)
    const rib = (a, b, solids, top = 0) => solids.forEach(([s0, s1], i) => {
      fc(clad, a, b, s0, s1);
      const g1 = i < solids.length - 1 ? solids[i + 1][0] : top;
      if (g1 > s1) fp(gld, a, b, s1, g1);
    });

    const N1 = [1, 24.6], NQ = [4.6, 24.6], NR = [4.6, 27.6], NL = [17.1, 27.6], ND = [20.1, 27.6], NC = [23.05, 27.6], EC = [27.7, 23.45], NE0 = [27.7, 19.6];
    const RE = [20.1, REC], RW = [1, REC];   // 지상 4~6층의 물러난 북쪽 벽
    const E1F = EL['1F'], F2 = EL['2F'], F3 = EL['3F'], F4 = EL['4F'], F5 = EL['5F'], F6 = EL['6F'], F7 = EL['7F'], FR = EL.RF;
    const UP = [[F4, F5], [F5, F6], [F6, F7], [F7, FR]];
    const PL = FACADE.plinth, FD = FACADE.frameD, FT = FACADE.frameT, [c0, c1] = FACADE.crown;   // 기단 윗선, 프레임 깊이와 굵기, 7층 유리 높이
    const wa = S1.winN, wb = S2.winN;

    // 북서 모퉁이: 3m 물러난 벽 (아래는 지붕 없는 차량 진입 평지)
    fc(clad, NQ, [4.1, 24.6], 3.4, F4); fc(clad, [1.5, 24.6], N1, 3.4, F4);
    fc(clad, [4.1, 24.6], [1.5, 24.6], 3.4, F2 + 1.1); fp(gld, [4.1, 24.6], [1.5, 24.6], F2 + 1.1, F2 + 2.9); fc(clad, [4.1, 24.6], [1.5, 24.6], F2 + 2.9, F4);
    fc(conc, NR, NQ, 0, PL); fc(clad, NR, NQ, PL, F4);     // 랜턴 서쪽 옆벽 (무대 뒷벽)
    // 랜턴: 기단은 콘크리트. 액자 안은 띠창 두 줄(지상 1층·3층 높이)과 그 사이 불투명 스팬드럴 유리 (뒤는 막힌 벽)
    fc(conc, NL, NR, 0, PL); fc(clad, NL, NR, PL, wa.z0);
    fp(glc, NL, NR, wa.z0, wa.z1, 0.03, 0.05); fp(span, NL, NR, wa.z1, wb.z0, 0.05, 0.08); fp(glc, NL, NR, wb.z0, wb.z1, 0.03, 0.05);
    fc(clad, NL, NR, wb.z1, F4);
    fc(conc, ND, NL, 0, PL); fc(clad, ND, NL, PL, F4);     // 랜턴과 모퉁이 사이 (화장실 띠)
    // 랜턴 액자: 아래 부재는 0.9m 내밀어 보도 위 차양이 된다
    const LP = [[17.1 + FT, 27.6], [4.6 - FT, 27.6]];
    strip(frame, LP, PL, wa.z0, 0, FACADE.canopyD); strip(frame, LP, wb.z1, wb.z1 + FT, 0, FD);
    slab(frame, R(4.6 - FT, 27.1, 4.6, 27.6 + FD), wa.z0, wb.z1); slab(frame, R(17.1, 27.6, 17.1 + FT, 27.6 + FD), wa.z0, wb.z1);

    // 북동 모퉁이 탑: 기단은 콘크리트와 로비 유리, 위는 패널 띠와 창 띠가 번갈아 올라간다
    const dC = [(NC[0] - EC[0]) / 6.233, (NC[1] - EC[1]) / 6.233];
    const ECp = [EC[0] + dC[0] * 0.7, EC[1] + dC[1] * 0.7], NCp = [NC[0] - dC[0] * 0.7, NC[1] - dC[1] * 0.7];
    const BANDS = FACADE.bands, LOB = BANDS[0][0];
    fc(conc, NC, [21.05, 27.6], 0, 0.9); fp(gl, NC, [21.05, 27.6], 0.9, LOB); fc(conc, [21.05, 27.6], ND, 0, LOB);   // x 20.1~21.05는 여자 화장실 앞이라 막힌 벽
    fc(conc, EC, ECp, 0, LOB); fp(gl, ECp, NCp, 0, LOB); fc(conc, NCp, NC, 0, LOB);
    fc(conc, NE0, EC, 0, LOB);
    [[NC, ND], [EC, NC], [NE0, EC]].forEach(([a, b]) => rib(a, b, BANDS, F7 - 0.4));
    rib(ND, RE, BANDS.slice(3).map(([s0, s1], i) => [i ? s0 : F4, s1]), F7 - 0.4);   // 테라스를 보는 옆벽
    mv(NC, ND, 2, BANDS[0][1], c0 - FT); mv(EC, NC, 4, BANDS[0][1], c0 - FT); mv(NE0, EC, 3, BANDS[0][1], c0 - FT); mv(ECp, NCp, 3, 0, LOB);
    // 지상 4~6층: 신촌로 쪽을 4.0m 물린 유리벽. 층 선마다 패널 띠
    fp(gld, RE, RW, F4, F7);
    [F5, F6].forEach(e => fc(clad, RE, RW, e - 0.4, e + 0.12, 0.16, 0.1));
    // 랜턴 위 테라스 난간
    fp(gl, ND, NR, F4, F4 + 1.15, 0.04, 0.03); fp(gl, NR, NQ, F4, F4 + 1.15, 0.04, 0.03); fp(gl, NQ, N1, F4, F4 + 1.15, 0.04, 0.03); fp(gl, N1, RW, F4, F4 + 1.15, 0.04, 0.03);

    // 7층 라디오 층: 흰 액자가 신촌로에서 모퉁이를 돌아 동쪽까지 감싼다. 북서 물러난 쪽은 패널에 띠창
    const CROWN = [[NE0, EC], [EC, NC], [NC, NR]], CP = [[27.7, 19.6 - FT], EC, NC, [4.6 - FT, 27.6]];
    CROWN.forEach(([a, b]) => { fp(gl, a, b, c0, c1); mh(a, b, c0 + 1.1); });
    mv(NE0, EC, 3, c0, c1); mv(EC, NC, 4, c0, c1); mv(NC, NR, 12, c0, c1);
    [[NR, NQ], [NQ, N1]].forEach(([a, b]) => rib(a, b, [[F7 - 0.4, F7 + 0.9], [F7 + 2.9, FR]]));
    strip(frame, CP, c0 - FT, c0, 0, FD); strip(frame, CP, c1, c1 + FT, 0, FD);
    slab(frame, R(10.147, 27.5, 18.552, 27.6 + 0.36), c0, c1);   // 방송장비 기계실 앞은 창 없이 막은 벽
    slab(frame, R(4.6 - FT, 27.1, 4.6, 27.6 + FD), c0, c1); slab(frame, R(27.7, 19.6 - FT, 27.7 + FD, 19.6), c0, c1);
    const glowLine = [];
    [[c0, c0 + 0.05], [c1 - 0.05, c1]].forEach(([e0, e1]) => strip(glowLine, [NE0, EC, NC, NR], e0, e1, 0.3, 0.5));
    facade.add(mesh(mergeGeometries(glowLine), mLamp, { cast: false }));
    // 수평 루버: 두 액자의 유리 윗부분에 세 줄씩
    FACADE.louvers.lantern.forEach(e => strip(louv, [NL, NR], e, e + 0.07, 0.16, 0.54));
    FACADE.louvers.crown.forEach(e => strip(louv, [NE0, EC, NC, NR], e, e + 0.07, 0.16, 0.54));

    // 동쪽: 코어 벽. 공용 계단 자리에 세로 창 두 줄과 그 사이 밝은 패널
    const E0 = [27.7, 9.1], E1 = [27.7, 10.3], E2 = [27.7, 11.3], E3 = [27.7, 12.5], E4 = [27.7, 13.5];
    [[E0, E1], [E4, NE0]].forEach(([a, b]) => { fc(conc, a, b, 0, F2); fc(clad, a, b, F2, FR); });
    fc(conc, E1, E4, 0, 6.5); fc(clad, E1, E4, FR - 0.6, FR);
    fp(gld, E1, E2, 6.5, FR - 0.6); fp(light, E2, E3, 6.5, FR - 0.6, 0.3); fp(gld, E3, E4, 6.5, FR - 0.6);

    // 남쪽 (지상 1층 = 뒷마당 높이부터). 1층은 콘크리트 기단, 위는 금속 패널
    const SW0 = [1, 9.1], SW1 = [11.6, 9.1], ST0 = [12.6, 9.1], ST1 = [13.8, 9.1], WC0 = [15.1, 9.1], WC1 = [17.7, 9.1], S1w = [20.1, 9.1];
    const SB0 = [1, BAY], SB1 = [11.6, BAY];
    // 1층 관리 사무소와 방재·감시실: 콘크리트 벽에 뒷마당 쪽 창 두 칸 (창대 0.9m, 창 높이 1.6m)
    const w0 = E1F + 0.9, w1 = E1F + 2.5;
    fc(conc, SW0, [10.5, 9.1], E1F, w0); fc(conc, [11.5, 9.1], SW1, E1F, w0); fc(conc, SW0, SW1, w1, F2);
    [[1, 1.5], [4.4, 5.3], [10.1, 10.5], [11.5, 11.6]].forEach(([a, b]) => fc(conc, [a, 9.1], [b, 9.1], w0, w1));
    fc(conc, [10.5, 9.1], [11.5, 9.1], E1F + 2.1, w1);
    [[1.5, 4.4, 2], [5.3, 10.1, 4]].forEach(([a, b, n]) => { fp(gl, [a, 9.1], [b, 9.1], w0, w1); mv([a, 9.1], [b, 9.1], n, w0, w1); });
    // 지상 2·3층 서쪽 띠는 뒷마당 쪽으로 1.22m 내민다 (어린이집, 출연자 대기실·분장실). 작은 흰 액자로 두른다
    [[F2, F2 + 0.8], [F2 + 3.1, F3 + 0.8], [F3 + 3.1, F4 - 0.3]].forEach(([e0, e1]) => fp(span, SB0, SB1, e0, e1, 0.1, 0.08));
    fp(gl, SB0, SB1, F2 + 0.8, F2 + 3.1); fp(gl, SB0, SB1, F3 + 0.8, F3 + 3.1);
    mv([1.5, BAY], [11.1, BAY], 6, F2 + 0.1, F4 - 0.4);
    slab(frame, R(1, BAY - 0.5, 11.6, 9.1), F2 - 0.4, F2 + 0.1); slab(frame, R(1, BAY - 0.5, 11.6, 9.1), F4 - 0.4, F4 + 0.1);
    slab(frame, R(1, BAY - 0.5, 1.5, 9.1), F2 + 0.1, F4 - 0.4); slab(frame, R(11.1, BAY - 0.5, 11.6, 9.1), F2 + 0.1, F4 - 0.4);
    UP.forEach(([e0, e1]) => rib(SW0, SW1, [[e0, e0 + 1.0], [e0 + 2.7, e1]]));
    // 샤프트와 비상계단: 세로 창 한 줄과 그 옆 밝은 패널. 1층은 뒷마당으로 나가는 문
    fc(conc, SW1, ST0, E1F, F2); fc(clad, SW1, ST0, F2, FR);
    fc(clad, ST0, ST1, E1F, 7.7); fp(gld, ST0, ST1, 7.7, FR - 0.6); fc(clad, ST0, ST1, FR - 0.6, FR);
    fc(conc, ST1, WC0, E1F, F2); fp(light, ST1, WC0, F2, FR - 0.6, 0.3); fc(clad, ST1, WC0, FR - 0.6, FR);
    // 화장실 두 칸: 층마다 높은 띠창. 1층 동쪽 칸은 직원·출연자 출입 홀
    fc(conc, WC0, WC1, E1F, F2); fp(gl, WC1, S1w, E1F, E1F + 2.5); fc(conc, WC1, S1w, E1F + 2.5, F2);
    [[F2, F3], [F3, F4], ...UP].forEach(([e0, e1]) => rib(WC0, S1w, [[e0, e0 + 2.0], [e0 + 2.7, e1]]));
    // 코어 남쪽 벽과 직원 홀의 남쪽 문
    [[[20.1, 9.1], [21.6, 9.1]], [[23.4, 9.1], [27.7, 9.1]]].forEach(([a, b]) => { fc(conc, a, b, E1F, F2); fc(clad, a, b, F2, FR); });
    fc(conc, [21.6, 9.1], [23.4, 9.1], E1F + 2.3, F2); fc(clad, [21.6, 9.1], [23.4, 9.1], F2, FR);
    // 서쪽 (인접 대지 쪽, 막힌 벽)
    fc(clad, N1, RW, 0, F4); fc(clad, N1, RW, F7 - 0.4, FR); fc(clad, RW, [1, 9.1], 0, FR);
    // 파라펫: 흰 액자 위로 짙은 패널이 한 단 더 올라간다
    OUTLINE.f7.forEach((a, k) => fc(clad, a, OUTLINE.f7[(k + 1) % OUTLINE.f7.length], FR, FR + 1.1, 0.24, 0.2));

    // 랜턴 멀리언 (세로 8칸, 띠창 위아래 가로선)
    for (let i = 1; i < 8; i++) mull.push(boxGeo(4.6 + 12.5 * i / 8 - 0.03, 27.62, 4.6 + 12.5 * i / 8 + 0.03, 27.76, wa.z0, wb.z1));
    [wa.z1, wb.z0].forEach(e => mull.push(boxGeo(4.6, 27.62, 17.1, 27.76, e - 0.04, e + 0.04)));

    // 7층을 받치는 신촌로 쪽 기둥 (4~6층 로지아를 지나 올라간다)
    facade.add(mesh(mergeGeometries([[4.6, 27.6], [9.25, 27.6], [15.95, 27.6], [1, 24.6]].map(([x, y]) => boxGeo(x - 0.31, y - 0.31, x + 0.31, y + 0.31, F4, c0 - FT + 0.1))), mPerim));
    facade.add(mesh(mergeGeometries(clad), mClad), mesh(mergeGeometries(conc), mConc), mesh(mergeGeometries(light), mPanelLight), mesh(mergeGeometries(span), mSpandrel));
    facade.add(mesh(mergeGeometries(frame), mFrame), mesh(mergeGeometries(louv), mDarkMetal), mesh(mergeGeometries(mull), mDarkMetal));
    facade.add(glass(mergeGeometries(gl)), glass(mergeGeometries(glc), mGlassClear), glass(mergeGeometries(gld), mGlassDark));

    // 가운데 스팬드럴의 LED 미디어 월: 안의 공연을 밖으로 중계한다 (9.5 × 3.6m)
    const LW = FACADE.led;
    facade.add(mesh(boxGeo(LW.x0 - 0.1, 27.78, LW.x1 + 0.1, 27.85, LW.z0 - 0.1, LW.z1 + 0.1), mDarkMetal, { cast: false }));
    const wallLed = new THREE.Mesh(new THREE.PlaneGeometry(LW.x1 - LW.x0, LW.z1 - LW.z0), mLed);
    wallLed.rotation.y = Math.PI;   // 신촌로(북)를 본다
    wallLed.position.copy(V((LW.x0 + LW.x1) / 2, 27.86, (LW.z0 + LW.z1) / 2));
    facade.add(wallLed);
    // 랜턴 비상구 (밖에서는 열리지 않는 철문)
    facade.add(mesh(boxGeo(S1.exitN[0], 27.93, S1.exitN[2], 27.97, 0, 2.3), mDarkMetal, { cast: false }));
    // 차량 돌진을 막는 볼라드 (신촌로 쪽, 건물에서 1.2m)
    const bol = [];
    for (let x = 5.2; x < 23; x += 1.5) bol.push(boxGeo(x - 0.11, 28.75, x + 0.11, 28.97, 0, 0.9));
    facade.add(mesh(mergeGeometries(bol), mDarkMetal));
    // 온에어 선: 랜턴 액자 안쪽 테두리를 도는 붉은 선과 녹화 표시등
    facade.add(mesh(mergeGeometries([
      boxGeo(4.6, 27.95, 17.1, 28.15, wb.z1 - 0.06, wb.z1), boxGeo(4.6, 27.95, 17.1, 28.15, wa.z0, wa.z0 + 0.06),
      boxGeo(4.6, 27.95, 4.66, 28.15, wa.z0, wb.z1), boxGeo(17.04, 27.95, 17.1, 28.15, wa.z0, wb.z1),
    ]), mRed, { cast: false }));
    sign.rec = mesh(new THREE.SphereGeometry(0.28, 16, 12), G(0xff1d14, 1.2, 5, { base: 0x400 }), { cast: false });
    sign.rec.position.copy(V(4.15, 28.32, wb.z1 - 0.8));
    facade.add(sign.rec);
    // 직원 홀 남쪽 문 캐노피 (차량 진입 평지는 하늘이 열려 있다)
    facade.add(mesh(boxGeo(20.9, 7.3, 24.1, 9.1, E1F + 2.3, E1F + 2.5), mDarkMetal));

    // 전광 띠: 기단 윗단을 따라 랜턴에서 모퉁이 출입구를 돌아 동쪽까지
    const tc = document.createElement('canvas');
    tc.width = 2048; tc.height = 64;
    const tx = tc.getContext('2d');
    tx.fillStyle = '#0a0a0c'; tx.fillRect(0, 0, 2048, 64);
    tx.font = '700 40px "IBM Plex Sans KR", "Malgun Gothic", sans-serif';
    tx.textBaseline = 'middle';
    let px = 20;
    ['ON AIR', '공개방송 진행 중', 'LIVE STAGE', '아현 804-2', 'ON AIR', '오늘 저녁 8시 라이브', 'LIVE'].forEach((s, i) => {
      tx.fillStyle = '#ff3b30'; tx.beginPath(); tx.arc(px + 12, 32, 10, 0, 7); tx.fill();
      tx.fillStyle = i % 2 ? '#ffe9c9' : '#ffffff';
      tx.fillText(s, px + 36, 34);
      px += tx.measureText(s).width + 96;
    });
    sign.ticker = new THREE.CanvasTexture(tc);
    sign.ticker.colorSpace = THREE.SRGBColorSpace;
    sign.ticker.wrapS = THREE.RepeatWrapping;
    const mTick = new THREE.MeshStandardMaterial({ color: 0x050505, emissive: 0xffffff, emissiveMap: sign.ticker, emissiveIntensity: 1.0 });
    glows.push({ m: mTick, day: 0.9, night: 1.8 });
    const band = (a, b, rep, el, off) => {
      const dx = b[0] - a[0], dy = b[1] - a[1], Ls = Math.hypot(dx, dy);
      const pg = new THREE.PlaneGeometry(Ls, 0.7);
      const uv = pg.attributes.uv;
      for (let k = 0; k < uv.count; k++) uv.setX(k, rep[0] + uv.getX(k) * (rep[1] - rep[0]));
      const p = new THREE.Mesh(pg, mTick);
      p.rotation.y = Math.atan2(dy, dx); // 면의 앞(+Z)이 바깥을 본다
      p.position.copy(V((a[0] + b[0]) / 2 + (dy / Ls) * off, (a[1] + b[1]) / 2 + (-dx / Ls) * off, el));
      facade.add(p);
    };
    const tickEl = (FACADE.ticker[0] + FACADE.ticker[1]) / 2;
    band(NC, NR, [0.0, 0.647], tickEl, 0.36);
    band(EC, NC, [0.647, 0.865], tickEl, 0.36);
    band(NE0, EC, [0.865, 1.0], tickEl, 0.36);

    // 온에어 비콘 (모퉁이 수직선: 기단에서 7층 액자까지) · 주 출입구 캐노피
    facade.add(mesh(boxGeo(23.2, 27.7, 23.38, 27.88, BANDS[0][1] + 0.1, c0 - FT), mRed, { cast: false }));
    const cn = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.18, 2.4), mFrame);
    cn.position.copy(V(25.375 + 0.666 * 1.3, 25.525 + 0.746 * 1.3, 3.3));
    cn.rotation.y = Math.atan2(4.15, -4.65);
    cn.castShadow = true;
    facade.add(cn);
    const cnl = new THREE.Mesh(new THREE.BoxGeometry(4.0, 0.04, 2.0), mLamp);
    cnl.position.copy(cn.position).y -= 0.11;
    cnl.rotation.y = cn.rotation.y;
    facade.add(cnl);
    sign.spill = new THREE.PointLight(0xffd7b0, 0, 0, 2);
    sign.spill.position.copy(V(11, 30.4, 4.5));
    facade.add(sign.spill);
  }

  // ── LED 영상 ──────────────────────────────────────────────
  function drawLed(t) {
    const c = led.cx, W = 512, Hh = 288;
    const g = c.createLinearGradient(0, 0, W, Hh);
    g.addColorStop(0, '#1b0b3a'); g.addColorStop(0.5, '#7a1245'); g.addColorStop(1, '#0c2a5a');
    c.fillStyle = g; c.fillRect(0, 0, W, Hh);
    for (let i = 0; i < 48; i++) {
      const hh = (0.2 + 0.8 * Math.abs(Math.sin(i * 0.37 + t * 2.1) * Math.sin(i * 0.11 + t * 0.9))) * Hh * 0.62;
      c.fillStyle = `hsla(${(330 + i * 2.6 + t * 14) % 360}, 95%, ${52 + 14 * Math.sin(i + t)}%, 0.9)`;
      c.fillRect(i * 10.7 + 2, Hh - hh, 7, hh);
    }
    c.fillStyle = 'rgba(255,255,255,0.94)';
    c.font = '800 58px "IBM Plex Sans KR", "Malgun Gothic", sans-serif';
    c.fillText('ON AIR', 30, 78);
    c.fillStyle = '#ff3b30'; c.beginPath(); c.arc(286, 56, 15, 0, 7); c.fill();
    led.tex.needsUpdate = true;
  }

  // ── 보기 전환 ─────────────────────────────────────────────
  const plane = new THREE.Plane(new THREE.Vector3(0, 0, -1), CY - state.sectionY); // y ≥ sectionY만 남긴다
  const VIEWS = {
    aerial: { pos: [60, 76, 46], tgt: [13, 19, 15], fov: 36 },
    street: { pos: [15.5, 59, 1.7], tgt: [11.4, 27.6, 10.6], fov: 60 },
    explode: { pos: [115.5, 80.75, 152.5], tgt: [28, 2, 23], fov: 33 },
    section: { pos: [14, -86, 16], tgt: [14, 21.5, 11], fov: 31 },
    s1: { pos: [19.5, 19.0, 4.85], tgt: [6.0, 21.3, 2.3], fov: 74 },
    s2: { pos: [16.7, 22.3, S2.z0 + 1.85], tgt: [6.0, 22.1, S2.z0 + 2.4], fov: 72 },
  };
  const INSIDE = ['s1', 's2', 'walk', 'walk1', 'walk2'];
  let tween = null, explodeT = 0, nightT = 0, cutT = 0, interiorT = 0;

  function flyTo(v, instant) {
    const pos = V(...v.pos), tgt = V(...v.tgt);
    if (instant || reduced) {
      camera.position.copy(pos); controls.target.copy(tgt); camera.fov = v.fov; camera.updateProjectionMatrix();
      tween = null;
      return;
    }
    tween = { t: 0, p0: camera.position.clone(), p1: pos, t0: controls.target.clone(), t1: tgt, f0: camera.fov, f1: v.fov };
  }

  function applyView(instant) {
    const v = state.view, cut = v === 'explode' || v === 'floor';
    host.dataset.view = v;
    scene.fog.near = cut ? 420 : 150;
    scene.fog.far = cut ? 900 : 560;
    facade.visible = terrain.visible = context.visible = !cut;
    lvObjs.forEach(o => {
      o.g.visible = v !== 'floor' || o.lv.id === state.floor;
      o.perim.visible = cut;
      o.overhead.visible = !cut;
      const showL = state.labels && v === 'floor' && o.lv.id === state.floor;
      o.labels.forEach(l => (l.visible = showL));
      o.name.visible = state.labels && (v === 'explode' || v === 'section');
      o.name.position.copy(v === 'section' ? V(-0.6, state.sectionY, 1.6) : V(30, 7.5, 1.2));
    });
    renderer.clippingPlanes = v === 'section' ? [plane] : [];
    controls.maxPolarAngle = INSIDE.includes(v) || v === 'street' ? Math.PI * 0.6 : Math.PI * 0.497;
    applyFine();
    const W = WALKS[v], anyFine = Object.values(FINE).some(F => F.fine.visible);
    walk.on = !!W;
    gtao.enabled = anyFine;
    camera.far = walk.on ? 420 : anyFine ? 160 : 900;
    show.beams.forEach(b => (b.material.opacity = b.userData.op * (walk.on ? 0.4 : 1)));   // 가까이서 보면 빛줄기가 화면을 덮으므로 걷기에서는 옅게
    patches.forEach(q => (q.m.material = walk.on ? realMat[q.c] || catMat[q.c] : catMat[q.c]));   // 걷기에서는 용도 색 대신 바닥 마감
    lvObjs.forEach(o => (o.doorsG.visible = !cut));
    walkLamps.forEach(m => (m.visible = walk.on));
    ceils.forEach(c => (c.material = walk.on ? mCeilWhite : mWarm));
    walkLight.intensity = 0;
    controls.enabled = !walk.on;
    camera.near = walk.on ? 0.05 : 0.15;
    if (walk.on) {
      tween = null;
      Object.assign(walk, { lv: W.lv, x: W.x, y: W.y, yaw: Math.PI / 2, pitch: W.pitch, up: !!W.up, to: null, sig: '', acc: 1 });
      walk.eye = walkEye();
      walk.keys.clear();
      camera.fov = 72;
      camera.updateProjectionMatrix();
      return;
    }
    if (v === 'floor') {
      const o = L(state.floor);
      flyTo({ pos: [14.3, -17, o.lv.el + 43], tgt: [14.3, 14.2, o.lv.el], fov: 33 }, instant);
    } else flyTo(VIEWS[v], instant);
  }

  function setNightNow() {
    const n = nightT, inT = interiorT;
    scene.background.setHex(0xcfe0ee).lerp(new THREE.Color(0x070b16), n);
    scene.fog.color.copy(scene.background);
    hemi.intensity = lerp(lerp(1.0, 0.16, n), lerp(0.12, 0.05, n), inT);
    sun.intensity = lerp(2.8, 0.0, n);
    sun.castShadow = n < 0.9;
    renderer.toneMappingExposure = lerp(1.0, 1.25, n);
    bloom.strength = lerp(lerp(0.0, 0.62, n), 0.34, inT);
    const env = lerp(lerp(0.45, 0.05, n), 0.04, inT);
    mats.forEach(m => (m.envMapIntensity = env));
    glows.forEach(gw => (gw.m.emissiveIntensity = lerp(gw.day, gw.night, n)));
    sign.spill.intensity = 40 * n;
  }

  // ── 루프 ──────────────────────────────────────────────────
  const clock = new THREE.Clock();
  let running = true, ledAcc = 1;
  const down = new THREE.Vector3(0, -1, 0), tmpV = new THREE.Vector3();
  function frame() {
    requestAnimationFrame(frame);
    if (!running) return;
    const dt = Math.min(clock.getDelta(), 0.05);
    show.t += reduced ? 0 : dt;
    const t = show.t;
    if (tween) {
      tween.t = Math.min(1, tween.t + dt / 1.25);
      const k = ease(tween.t);
      camera.position.lerpVectors(tween.p0, tween.p1, k);
      controls.target.lerpVectors(tween.t0, tween.t1, k);
      camera.fov = lerp(tween.f0, tween.f1, k);
      camera.updateProjectionMatrix();
      if (tween.t >= 1) tween = null;
    }
    if (walk.on) walkStep(dt); else controls.update();
    // 분해·벽 높이·낮밤 보간
    const step = (cur, target, rate) => (Math.abs(target - cur) < 0.002 ? target : cur + (target - cur) * Math.min(1, dt * rate));
    const v = state.view, cut = v === 'explode' || v === 'floor', inside = INSIDE.includes(v);
    const pe = explodeT, pn = nightT, pi = interiorT;
    explodeT = reduced ? (v === 'explode' ? 1 : 0) : step(explodeT, v === 'explode' ? 1 : 0, 4);
    cutT = reduced ? (cut ? 1 : 0) : step(cutT, cut ? 1 : 0, 6);
    nightT = reduced ? (state.night ? 1 : 0) : step(nightT, state.night ? 1 : 0, 3);
    const dark = walk.on ? (inStudio() ? 1 : 0.3) : inside ? 1 : 0;   // 걷기에서는 스튜디오 안에서만 어둡게
    interiorT = reduced ? dark : step(interiorT, dark, 3);
    if (pe !== explodeT || frame.first) lvObjs.forEach(o => (o.g.position.y = o.lv.el + o.idx * GAP * ease(explodeT)));
    lvObjs.forEach(o => o.walls.forEach(w => (w.scale.y = lerp(w.userData.full, Math.min(1.2, w.userData.full), cutT))));
    lvObjs.forEach(o => (o.perim.scale.y = 1.2));
    if (pn !== nightT || pi !== interiorT || frame.first) setNightNow();
    frame.first = false;
    if (!reduced || ledAcc) {
      ledAcc += dt;
      if (ledAcc > 0.066) { drawLed(t); ledAcc = reduced ? 0 : 0.0001; }
    }
    // 빔 흔들림, 표시등 깜박임, 전광 띠, 차량
    show.beams.forEach(b => {
      const u = b.userData;
      if (!u.sway) return;
      tmpV.copy(u.to);
      tmpV.x += Math.sin(t * 0.7 + u.phase) * 1.6 * u.sway;
      tmpV.z += Math.cos(t * 0.5 + u.phase) * 1.2 * u.sway;
      tmpV.sub(u.from).normalize();
      b.quaternion.setFromUnitVectors(down, tmpV);
    });
    const blink = 0.55 + 0.45 * Math.sin(t * 3.2);
    sign.rec.scale.setScalar(0.85 + 0.25 * blink);
    sign.ticker.offset.x = (t * 0.02) % 1;
    vehicles.forEach(g => {
      g.position.x += g.userData.dir * g.userData.speed * dt * (reduced ? 0 : 1);
      if (g.position.x > 66) g.position.x = -58;
      if (g.position.x < -58) g.position.x = 66;
    });
    composer.render();
    labelR.render(scene, camera);
  }
  frame.first = true;

  function resize() {
    const w = host.clientWidth, h = host.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h);
    composer.setSize(w, h);
    labelR.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  new ResizeObserver(resize).observe(host);
  new IntersectionObserver(es => (running = es[0].isIntersecting), { threshold: 0.01 }).observe(host);

  applyS2Mode();
  drawLed(0);
  resize();
  applyView(true);
  frame();

  // ── 공개 API ──────────────────────────────────────────────
  return {
    state,
    setView(v) { state.view = v; if (v !== 'floor') state.floor = null; applyView(); },
    setFloor(id) { state.floor = id; state.view = id ? 'floor' : 'aerial'; applyView(); },
    setNight(n) { state.night = n; },
    setS2Mode(m) { state.s2mode = m; applyS2Mode(); },
    setSectionY(y) {
      state.sectionY = y;
      plane.constant = CY - y;
      lvObjs.forEach(o => { if (state.view === 'section') o.name.position.copy(V(-0.6, y, 1.6)); });
    },
    setLabels(b) { state.labels = b; applyView(true); },
    setNeighbors(b) { neighbors.visible = b; },
walkTo(o) { Object.assign(walk, { up: false }, o, { to: null }); walk.eye = walkEye(); },   // 걷기 보기의 자리와 시선 {lv, x, y, yaw, pitch, up}
    // 점검용: 문 앞뒤 0.9m 안에 가구·기둥·객석이 걸리는 곳을 찾는다
    audit() {
      const out = [];
      lvObjs.forEach(o => {
        const id = o.lv.id, ob = [...(OBST.get(o.g) || [])];
        (chairs[id] || []).forEach(q => ob.push([q.x - 0.25, q.y - 0.25, q.x + 0.25, q.y + 0.25, '의자']));
        COLS.forEach(c => { const h = colSize(c) / 2; ob.push([c[0] - h, c[1] - h, c[0] + h, c[1] + h, '기둥']); });
        if (id === 'B1') seatsOf(S1).forEach(q => ob.push([q.x - 0.3, q.y - 0.25, q.x + 0.3, q.y + 0.25, '객석']));
        if (id === '2F') seatsOf(S2).forEach(q => ob.push([q.x - 0.3, q.y - 0.25, q.x + 0.3, q.y + 0.25, '객석']));
        (DOORS[id] || []).forEach(d => {
          if ((d[0] !== d[2] && d[1] !== d[3]) || Math.hypot(d[2] - d[0], d[3] - d[1]) > 3) return;
          const ax = d[1] === d[3] ? 0 : 1, lo = Math.min(d[ax], d[ax + 2]) + 0.05, hi = Math.max(d[ax], d[ax + 2]) - 0.05, c = d[1 - ax];
          const z = ax ? [c - 0.9, lo, c + 0.9, hi] : [lo, c - 0.9, hi, c + 0.9];
          ob.forEach(r => { if (r[0] < z[2] - 0.02 && r[2] > z[0] + 0.02 && r[1] < z[3] - 0.02 && r[3] > z[1] + 0.02) out.push(`${id} 문[${d.slice(0, 4)}] ← ${r[4]}[${r.slice(0, 4).map(v => +v.toFixed(2))}]`); });
        });
      });
      return out;
    },
    // 점검용: 층마다 직원 홀에서 출발해 걸어서 닿는 곳을 채워 보고, 못 들어가는 방 / 폭 0.85m로는 못 지나가는 방 / 가구·기둥·벽에 겹친 사람을 찾는다
    audit2() {
      const out = [], N = 0.2, X0 = 0, Y0 = 0, W = 145, Hh = 150;
      lvObjs.forEach(o => {
        const id = o.lv.id;
        if (id === 'RF') return;
        const segs = segsOf(id), rects = [...(OBST.get(o.g) || []).filter(r => !(r[2] - r[0] > 6 && r[3] - r[1] > 6))];
        COLS.forEach(c => { const h = colSize(c) / 2; rects.push([c[0] - h, c[1] - h, c[0] + h, c[1] + h, '기둥']); });
        const flood = (rad, useF) => {
          const free = (x, y) => {
            for (const [a, b] of segs) if (distSeg([x, y], a, b) < rad) return false;
            for (const r of rects) if ((useF || r[4] === '기둥') && x > r[0] - rad && x < r[2] + rad && y > r[1] - rad && y < r[3] + rad) return false;
            return true;
          };
          const seen = new Uint8Array(W * Hh), q = [], push = (i, j) => { if (i < 0 || j < 0 || i >= W || j >= Hh || seen[j * W + i]) return; seen[j * W + i] = 1; if (free(X0 + i * N, Y0 + j * N)) { seen[j * W + i] = 2; q.push(i, j); } };
          push(Math.round(23.4 / N), Math.round(10.6 / N));
          if (id === 'B1') push(Math.round(24.2 / N), Math.round(22.6 / N));   // 방문객 쪽은 로비에서도 출발
          while (q.length) { const j = q.pop(), i = q.pop(); push(i + 1, j); push(i - 1, j); push(i, j + 1); push(i, j - 1); }
          return (x, y) => seen[Math.round(y / N) * W + Math.round(x / N)] === 2;
        };
        const thin = flood(0.25, false), wide = flood(0.36, true);
        o.lv.rooms.forEach(r => {
          if (r.c === 'void' || r.noArea) return;
          const xs = r.p.map(p => p[0]), ys = r.p.map(p => p[1]);
          let a = 0, b = 0;
          for (let x = Math.min(...xs) + 0.3; x < Math.max(...xs); x += 0.3) for (let y = Math.min(...ys) + 0.3; y < Math.max(...ys); y += 0.3) if (inPoly([x, y], r.p)) { if (thin(x, y)) a++; if (wide(x, y)) b++; }
          if (!a) out.push(`${id} ${r.id} ${r.n}: 못 들어감`); else if (!b) out.push(`${id} ${r.id} ${r.n}: 폭 0.7m로는 못 지나감`);
        });
        (folk[id] || []).forEach(p => {
          if (p.seated || p.z) return;
          const hit = rects.find(r => p.x > r[0] - 0.1 && p.x < r[2] + 0.1 && p.y > r[1] - 0.1 && p.y < r[3] + 0.1), wall = segs.find(([a, b]) => distSeg([p.x, p.y], a, b) < 0.15);
          if (hit || wall) out.push(`${id} 사람(${p.x},${p.y}) ← ${hit ? hit[4] + '[' + hit.slice(0, 4).map(v => +v.toFixed(1)) + ']' : '벽'}`);
        });
      });
      return out;
    },
    // 점검용: 소품이 가구·기둥·의자·사람·벽·문 앞과 겹치는 곳
    audit3() {
      const out = [];
      lvObjs.forEach(o => {
        const id = o.lv.id, segs = segsOf(id);
        (propsAll[id] || []).forEach(([x, y, r, n]) => {
          const hits = [];
          (OBST.get(o.g) || []).forEach(q => { if (!(q[2] - q[0] > 6 && q[3] - q[1] > 6) && x > q[0] - r && x < q[2] + r && y > q[1] - r && y < q[3] + r) hits.push(q[4] + '[' + q.slice(0, 4).map(v => +v.toFixed(1)) + ']'); });
          COLS.forEach(c => { const h = colSize(c) / 2; if (x > c[0] - h - r && x < c[0] + h + r && y > c[1] - h - r && y < c[1] + h + r) hits.push('기둥(' + c[0] + ',' + c[1] + ')'); });
          (chairs[id] || []).forEach(q => { if (Math.hypot(q.x - x, q.y - y) < r + 0.25) hits.push('의자(' + q.x.toFixed(1) + ',' + q.y.toFixed(1) + ')'); });
          (folk[id] || []).forEach(q => { if (!q.seated && !q.z && Math.hypot(q.x - x, q.y - y) < r + 0.2) hits.push('사람(' + q.x.toFixed(1) + ',' + q.y.toFixed(1) + ')'); });
          if (segs.some(([a, b]) => distSeg([x, y], a, b) < r * 0.6)) hits.push('벽에 박힘');
          (DOORS[id] || []).forEach(d => { if (Math.hypot(d[2] - d[0], d[3] - d[1]) < 3 && distSeg([x, y], [d[0], d[1]], [d[2], d[3]]) < 0.9 + r) hits.push('문 앞[' + d.slice(0, 4) + ']'); });
          const rm = o.lv.rooms.find(q => q.c !== 'void' && inPoly([x, y], q.p));
          if (!rm) hits.push('방 밖');
          if (hits.length) out.push(`${id} ${n}(${x},${y}) ← ${hits.join(', ')}`); else out.push(`${id} ${n}(${x},${y}) ok ${rm.id}`);
        });
      });
      return out;
    },
    walkSim(o, secs) { Object.assign(walk, { up: false }, o, { to: null }); walk.keys.add('f'); for (let t = 0; t < secs; t += 0.05) walkStep(0.05); walk.keys.clear(); return { x: +walk.x.toFixed(2), y: +walk.y.toFixed(2), h: +floorH(walk.lv, walk.x, walk.y).toFixed(2), ...whereNow() }; },   // 점검용: 앞으로 secs초 걸은 결과
    ride(id) { Object.assign(walk, { lv: id, up: false, to: null }); walk.eye = walkEye(); walk.acc = 1; },   // 승강기·계단으로 층 이동 (같은 자리, 다른 층)
  };
}
