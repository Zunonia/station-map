// plans.js — 2D 도면. data.js의 좌표에서 평면도와 단면도를 SVG 문자열로 만든다.
import {
  SITE, OUTLINE, LEVELS, DOORS, WINDOWS, COLS, colSize, GRID_X, GRID_Y, ACCESS, ACC_FIX, CEIL_H, GIRDER, SHEAR, SHAFTS, BAY, NOTCH, REC, CORE_PARTS, hallS, HALL_END, DESK, deskList, NE_DESK, loungeSet, LOUNGE_PLANTERS, EVV_LEVELS, LIFT_DOORS, RAMP, S1, S2, STUDIOS,
  seatsOf, stageSet, stalls, compacts, ACCESSIBLE, WALKS, STACKERS, SIGHT, SEATS, centroid, bbox, level, ys, tierZ, YARD, FACADE, EL, PV,
} from './data.js';

const f = v => String(Math.round(v * 10) / 10);
const est = s => [...s].reduce((a, ch) => a + (ch.charCodeAt(0) > 255 ? 1 : 0.56), 0); // 글자 폭 (한글 한 자 = 1)
const pct = v => (v * 100).toFixed(1) + '%';

// 좌표 → 화면. 평면도는 (x, y), 단면도는 (가로, 높이)를 넣는다.
const mk = (S, X0, Y1) => {
  const sx = x => (x - X0) * S, sy = y => (Y1 - y) * S;
  const pts = p => p.map(([x, y]) => `${f(sx(x))},${f(sy(y))}`).join(' ');
  return {
    S, sx, sy, pts,
    poly: (p, cls, extra = '') => `<polygon points="${pts(p)}" class="${cls}" ${extra}/>`,
    path: (p, cls, extra = '') => `<polyline points="${pts(p)}" class="${cls}" ${extra}/>`,
    rect: (x0, y0, x1, y1, cls, extra = '') => `<rect x="${f(sx(Math.min(x0, x1)))}" y="${f(sy(Math.max(y0, y1)))}" width="${f(Math.abs(x1 - x0) * S)}" height="${f(Math.abs(y1 - y0) * S)}" class="${cls}" ${extra}/>`,
    line: (x0, y0, x1, y1, cls, extra = '') => `<line x1="${f(sx(x0))}" y1="${f(sy(y0))}" x2="${f(sx(x1))}" y2="${f(sy(y1))}" class="${cls}" ${extra}/>`,
    circ: (x, y, r, cls) => `<circle cx="${f(sx(x))}" cy="${f(sy(y))}" r="${f(r * S)}" class="${cls}"/>`,
    text: (x, y, s, cls = 'pl-t', anchor = 'middle') => `<text x="${f(sx(x))}" y="${f(sy(y))}" class="${cls}" text-anchor="${anchor}">${s}</text>`,
    vtext: (x, y, s, cls = 'pl-tx') => `<text transform="translate(${f(sx(x))},${f(sy(y))}) rotate(-90)" class="${cls}" text-anchor="middle">${s}</text>`,
  };
};

const DEFS = `<defs>
  <pattern id="hatch" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="7" class="pl-hatch"/></pattern>
  <pattern id="fireh" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="9" class="pl-fireh"/></pattern>
  <pattern id="earth" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="9" class="sc-hatch"/></pattern>
  <marker id="arr" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" class="pl-arrh"/></marker>
  <marker id="arrA" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0,0 L10,5 L0,10 z" class="pl-fa"/></marker>
  <marker id="arrP" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0,0 L10,5 L0,10 z" class="pl-fp"/></marker>
  <marker id="arrE" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0,0 L10,5 L0,10 z" class="pl-fe"/></marker>
</defs>`;

// ── 평면 요소 ───────────────────────────────────────────────
const isLift = d => LIFT_DOORS.some(l => l[0] === d[0] && l[1] === d[1]);

function door(h, d) {
  const [x0, y0, x1, y1] = d;
  if (isLift(d)) return h.line(x0, y0, x1, y1, 'pl-gap') + h.line(x0, y0, x1, y1, 'pl-door');
  const dc = d[4] === 'f' ? 'pl-door pl-fire' : 'pl-door';   // 'f' = 양문형 방화문
  const leaf = (hx, hy, ex, ey, sweep) => {
    const ux = ex - hx, uy = ey - hy, r = f(Math.hypot(ux, uy) * h.S);
    const lx = hx - (sweep ? uy : -uy), ly = hy + (sweep ? ux : -ux);
    return h.line(hx, hy, lx, ly, dc) + `<path d="M${f(h.sx(lx))},${f(h.sy(ly))} A${r},${r} 0 0 ${sweep} ${f(h.sx(ex))},${f(h.sy(ey))}" class="${dc}"/>`;
  };
  const gap = h.line(x0, y0, x1, y1, 'pl-gap');
  if (d[4] === 'o') return gap;   // 문 없는 열린 개구부
  if (d[4] === 's') {   // 미닫이: 문짝이 벽을 따라 옆으로 밀려 들어간다 (열린 문짝은 굵은 선, 닫힐 자리는 점선)
    const L = Math.hypot(x1 - x0, y1 - y0), ux = (x1 - x0) / L, uy = (y1 - y0) / L, nx = -uy * 0.12, ny = ux * 0.12;
    return gap + h.line(x1 + nx, y1 + ny, x1 + ux * L + nx, y1 + uy * L + ny, 'pl-door pl-slide') + h.line(x0 + nx, y0 + ny, x1 + nx, y1 + ny, 'pl-door pl-track');
  }
  if (Math.hypot(x1 - x0, y1 - y0) <= 1.45) return gap + leaf(x0, y0, x1, y1, 1);
  const mx = (x0 + x1) / 2, my = (y0 + y1) / 2; // 넓은 문은 두 짝
  return gap + leaf(x0, y0, mx, my, 1) + leaf(x1, y1, mx, my, 0);
}

function label(h, r) {
  if (r.noLabel) return '';
  const b = bbox(r.p), [cx, cy] = r.lbl || centroid(r.p);
  const w = (b.x1 - b.x0) * h.S, hh = (b.y1 - b.y0) * h.S;
  const vert = w < 66 && hh > w * 1.5;
  const avail = ((vert ? hh : w) - 10) / 11.5;
  const fit = s => est(s) <= avail;
  let name = r.pn || r.n;   // pn: 평면도에만 쓰는 짧은 이름
  if (!fit(name) && r.s) name = r.s;
  let lines = [name];
  if (!fit(name) && !r.thin) {
    lines = [];
    let cur = '';
    name.split(/ · | /).forEach(p => {
      if (cur && !fit(cur + ' ' + p)) { lines.push(cur); cur = p; } else cur = cur ? cur + ' ' + p : p;
    });
    lines.push(cur);
  }
  const small = r.thin || lines.some(l => !fit(l)) || (!vert && hh < 44);
  const cls = (small ? 'pl-ts' : 'pl-t') + ' pl-halo' + (r.c === 'void' ? ' pl-red' : '');
  const lh = small ? 11 : 13.5;
  const showA = !r.noArea && !r.thin && r.c !== 'void' && (vert ? w : hh) > (lines.length + 1) * lh;
  const n = lines.length + (showA ? 1 : 0), y0 = -((n - 1) * lh) / 2 + 4;
  const t = lines.map((l, i) => `<text x="0" y="${f(y0 + i * lh)}" class="${cls}" text-anchor="middle">${l}</text>`).join('') +
    (showA ? `<text x="0" y="${f(y0 + lines.length * lh)}" class="pl-a pl-halo" text-anchor="middle">${r.a.toFixed(1)}㎡</text>` : '');
  return `<g transform="translate(${f(h.sx(cx))},${f(h.sy(cy))})${vert ? ' rotate(-90)' : ''}">${t}</g>`;
}

function treads(h, p, o, ht) {
  // 단 높이 0.18m 이하, 디딤판 0.26m 이상. 두 줄(계단참 1.3m 둘)에 안 들어가면 계단참을 1.24m로 줄이고,
  // 그래도 안 들어가는 층고(지하 1층 5.5m)는 네 줄로 나눠 두 번 돌아 오른다
  const [a, , c] = p, mx = (a[0] + c[0]) / 2, N = Math.ceil((ht || 3.5) / 0.18), len = c[1] - a[1], need = (Math.ceil(N / 2) - 1) * 0.26;
  let land = 1.3, fl = 2;
  if (need > len - 2 * land + 0.001) land = 1.24;
  if (need > len - 2 * land + 0.001) { land = 1.3; fl = 4; }
  const n = Math.ceil(N / fl), y0 = a[1] + land, y1 = c[1] - land;
  for (let i = 0; i < n; i++) { const y = y0 + (y1 - y0) * i / (n - 1); o.push(h.line(a[0], y, c[0], y, 'pl-tread')); }
  o.push(h.line(mx, y0, mx, y1, 'pl-evx'));
  if (ht) o.push(h.text((a[0] + mx) / 2, y0 - 0.45, `▲ ${n * fl}단`, 'pl-tx'), fl === 4 ? h.text((c[0] + mx) / 2, y1 + 0.45, '두 번 돎', 'pl-tx') : land < 1.3 ? h.text((c[0] + mx) / 2, y1 + 0.45, '참 1.24', 'pl-tx') : '');
}

function coreDetail(h, lv) {
  const base = lv.el < 0, P = CORE_PARTS, o = [];
  const lift = (p, name) => {
    const [a, , c] = p;
    return h.poly(p, 'pl-ev') + h.line(a[0], a[1], c[0], c[1], 'pl-evx') + h.line(a[0], c[1], c[0], a[1], 'pl-evx') +
      h.text((a[0] + c[0]) / 2, (a[1] + c[1]) / 2 - 0.15, name, 'pl-tx pl-halo');
  };
  o.push(h.poly(hallS(base, HALL_END[lv.id]), 'pl-ev'), h.text(22.85, 10.2, '직원 홀', 'pl-tx'));
  o.push(lift(P.evS.p, '직원·출연자'));
  if (EVV_LEVELS.includes(lv.id)) o.push(lift(P.evV.p, '방문객'));
  o.push(h.poly(P.stair.p, 'pl-ev'));
  treads(h, P.stair.p, o, lv.h);
  o.push(h.text(26.2, 9.75, '공용 계단', 'pl-tx pl-halo'));
  if (!base) o.push(h.poly(P.ps.p, 'pl-shaft'), h.vtext(20.6, 10.85, '전력·통신'));
  o.push(h.line(22.6, 11.6, 24.2, 11.6, 'pl-gap'));                                              // 홀 ↔ 승강기
  return o.join('');
}

const distSeg = (p, a, b) => {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
};
const inside = (p, poly) => {
  let c = false;
  poly.forEach((a, i) => {
    const b = poly[(i + 1) % poly.length];
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < a[0] + (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1])) c = !c;
  });
  return c || poly.some((a, i) => distSeg(p, a, poly[(i + 1) % poly.length]) < 0.05);
};
// 지상 4~6층은 앞을 물렸지만 신촌로 쪽 기둥 줄은 7층을 받치러 그대로 올라간다.
const colOutline = lv => OUTLINE[lv.el < 0 ? 'base' : lv.el >= EL['4F'] ? 'f7' : 'above'];
const columns = (h, lv) => COLS.filter(c => inside(c, colOutline(lv))).map(c => { const [x, y] = c, k = colSize(c) / 2; return h.rect(x - k, y - k, x + k, y + k, 'pl-colm'); }).join('');

const arcPts = (c, r, a0, a1, north, n = 16) => Array.from({ length: n + 1 }, (_, i) => {
  const t = (a0 + (a1 - a0) * i / n) * Math.PI / 180;
  return [c[0] - r * Math.cos(t), c[1] + (north ? 1 : -1) * r * Math.sin(t)];
});

function rampBits(h, id) {
  const o = [], r = RAMP, b1 = id === 'B1', low = id === 'B4', q = r.outS, cs = r.cS;
  // 남서 곡선: 안쪽 벽은 날머리 앞에서 끝나고, 바깥 변은 건물 모서리 쪽으로 넓힌다
  o.push(h.path(arcPts(cs, r.ri, 0, r.noseDeg), 'pl-arc'), h.path([...arcPts(q.c, q.r, 0, 90), [9.6, q.y]], 'pl-arc'));
  if (!b1 && !low) o.push(h.path(arcPts(r.cN, r.ri, 0, 90, 1), 'pl-arc'), h.path(arcPts(r.cN, r.ro, 0, 90, 1), 'pl-arc'));
  if (!b1) o.push(h.line(4.6, cs[1], 4.6, r.cN[1], 'pl-arc'));
  const south = [[2.8, cs[1]], ...arcPts(cs, r.rc, 0, 90)];
  const line = b1 ? [[2.8, 27.3], ...south] : low ? [[2.8, 19.0], ...south] : [...arcPts(r.cN, r.rc, 90, 0, 1), ...south];
  o.push(h.path(line, 'pl-rampc', 'marker-end="url(#arr)"'));
  o.push(h.text(4.3, 6.75, `폭 ${q.wMid.toFixed(1)}m`, 'pl-tx pl-halo'));
  if (b1) {
    o.push(h.rect(1, 24.6, 4.6, 27.6, 'pl-flat'), h.text(2.8, 26.3, '평지 3.0m', 'pl-tx pl-halo'), h.text(2.8, 25.6, '옥외 진입', 'pl-tx pl-halo'));
    o.push(h.vtext(1.9, 15.4, `직선 ${r.top.straight.toFixed(1)}m · ${pct(r.top.sStraight)} 내림`), h.text(5.2, 4.6, `곡선 ${pct(r.top.sCurve)}`, 'pl-tx pl-halo'), h.text(8.2, 4.1, '지하 2층 →', 'pl-tx pl-halo'));
  } else if (low) {
    o.push(h.vtext(1.9, 15.6, '위층에서 내려옴'), h.text(5.2, 4.6, `곡선 ${pct(r.low.s)}`, 'pl-tx pl-halo'), h.poly([...Array.from({ length: 13 }, (_, i) => { const t = i / 12 * Math.PI / 2; return [RAMP.cN[0] - RAMP.ri * Math.cos(t), RAMP.cN[1] + RAMP.ri * Math.sin(t)]; }), [9.6, 27.4], [1.2, 27.4], [1.2, 19.2]], 'pl-lock'), h.vtext(2.8, 23.3, '경사로 밑 (쓰지 않음)'), h.text(6.6, 25.6, '머리 위 1.95~2.5m', 'pl-tx pl-halo'));
  } else {
    o.push(h.vtext(1.9, 19.4, `${pct(r.low.s)} 내림 · 중심선 ${r.low.len.toFixed(1)}m`), h.text(5.4, 25.7, '아래층으로', 'pl-tx pl-halo'), h.text(5.2, 4.6, '위층에서 닿음', 'pl-tx pl-halo'));
  }
  return o.join('');
}

function studioBits(h, st, big) {
  const o = [], y0 = st.box[0][1], yN = st.yIn, set = stageSet(st);
  for (let k = 0; k <= st.rows; k++) {
    const x = st.rowX0 + st.rowD * k;
    if (st.rise || k === 0 || k === st.rows) o.push(h.line(x, y0, x, yN, 'pl-tier' + (x > st.strip + 0.01 && st.rise ? ' pl-over' : '')));
  }
  if (st.rise) {
    o.push(h.rect(st.rowX0, st.aisle[0], st.strip, st.aisle[1], 'pl-trench'));
    // 계단 통로: 단 사이마다 디딤판 하나를 더 둔다
    (st.lanes || []).forEach(([a, b]) => { for (let k = 1; k < st.rows; k++) { const x = st.rowX0 + st.rowD * k - 0.32; o.push(h.line(x, a, x, b, 'pl-tread')); } });
  }
  seatsOf(st).forEach(s => o.push(h.rect(s.x - 0.2, s.y - 0.21, s.x + 0.22, s.y + 0.21, 'pl-seat' + (st.rise && s.x > st.strip ? ' pl-over' : ''))));
  const [a, , c] = st.stage;
  o.push(h.rect(a[0], a[1], c[0], c[1], 'pl-stage'), h.rect(st.led.x - 0.1, st.led.y0, st.led.x + 0.12, st.led.y1, 'pl-led'));
  set.tables.forEach(t => o.push(h.rect(t[0], t[1], t[2], t[3], 'pl-tbl', 'rx="2"')));
  set.seats.forEach(s => {
    const ang = Math.atan2(s.face[1], s.face[0]) * 180 / Math.PI;
    const w = (s.kind === 'sofa' ? 0.68 : 0.5) * h.S, d = (s.kind === 'sofa' ? 0.74 : 0.5) * h.S;
    o.push(`<g transform="translate(${f(h.sx(s.x))},${f(h.sy(s.y))}) rotate(${f(-ang)})"><rect x="${f(-d / 2)}" y="${f(-w / 2)}" width="${f(d)}" height="${f(w)}" rx="2" class="pl-${s.kind}"/><rect x="${f(-d / 2)}" y="${f(-w / 2)}" width="${f(0.15 * h.S)}" height="${f(w)}" class="pl-back"/>${big ? `<circle cx="${f(0.04 * h.S)}" cy="0" r="${f(0.17 * h.S)}" class="pl-head"/>` : ''}</g>`);
  });
  st.cams.forEach(([x, y]) => o.push(h.circ(x, y, 0.26, 'pl-cam')));
  return o.join('');
}

const flow = (h, p, k) => h.path(p, `pl-flow pl-flow-${k}`, `marker-end="url(#arr${k.toUpperCase()})"`);

function furniture(h, lv) {
  const o = [], id = lv.id;
  if (lv.el < 0) {
    o.push(rampBits(h, id));
    WALKS(id).forEach(w => o.push(h.poly(w, 'pl-walk')));
    o.push(h.text(18.1, 15.7, '보행 통로', 'pl-tx pl-halo'));
    (ACCESSIBLE[id] || []).forEach(a => { const b = bbox(a); o.push(h.poly(a, 'pl-acc'), h.text(18.1, (b.y0 + b.y1) / 2 - 0.15, '장애인 주차', 'pl-tx')); });
    stalls(id).forEach(s => o.push(h.poly(s, 'pl-stall')));
    compacts(id).forEach(s => { const b = bbox(s); o.push(h.poly(s, 'pl-compact'), h.text((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2 - 0.15, '경형', 'pl-tx')); });
    (STACKERS[id] || []).forEach(s => { const b = bbox(s); o.push(h.rect(b.x0 + 0.25, b.y0 + 0.25, b.x1 - 0.25, b.y1 - 0.25, 'pl-stack'), h.text((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2 - 0.15, '2단', 'pl-tx pl-red')); });
    o.push(h.path([[12.6, 6.6], [12.6, 25.6]], 'pl-rampc', 'marker-end="url(#arr)" marker-start="url(#arr)"'), h.vtext(12.2, 20.6, '차로 6.0m'));
    const cp = compacts(id).length, n = stalls(id).length + cp, st = (STACKERS[id] || []).length;
    o.push(h.text(12.6, 4.3, `자주식 ${n}대${cp ? ` (경형 ${cp}대 포함)` : ''}${st ? ` + 2단 ${st}대` : ''}`, 'pl-t pl-halo'), h.text(12.6, 3.6, id === 'B2' ? '방문객 주차' : '직원·출연자 주차', 'pl-ts pl-halo'));
  }
  if (id === 'B1') {
    o.push(rampBits(h, id), studioBits(h, S1));
    o.push(h.vtext(5.75, 21.35, '무대 +1.0m · 5.0 × 12.5m', 'pl-tw'), h.text(10.55, 28.15, '비상구', 'pl-tx'));
    // 후면 통로 서쪽 끝: 무대 높이(+1.0m) 대기 자리, 계단 6단, 객석 앞 무대 리프트
    const wg = S1.wing;
    o.push(h.poly(wg.raise, 'pl-raise'), h.text(6.75, 14.2, '+1.0m', 'pl-tx'));
    for (let i = 0; i <= 6; i++) { const x = wg.steps[0] + (wg.steps[1] - wg.steps[0]) * i / 6; o.push(h.line(x, 13.6, x, 15.1, 'pl-tread')); }
    o.push(h.poly(wg.lift, 'pl-set'), h.text(10.35, 15.75, '리프트', 'pl-tx'));
    // 무대 조정실(조정 탁자 두 줄, 모니터 벽), 무대장치 기계실(랙), 게스트 대기실(소파, 분장대), 장비 창고(선반)
    o.push(h.rect(6.2, 13.2, 11.8, 13.4, 'pl-set'), h.rect(6.6, 12.3, 11.4, 12.8, 'pl-foh'), h.rect(7.0, 10.0, 11.0, 10.5, 'pl-foh'));
    o.push(h.rect(10.1, 3.4, 12.9, 3.9, 'pl-set'), h.rect(10.1, 6.4, 12.9, 6.9, 'pl-set'), h.rect(7.7, 8.1, 12.2, 8.6, 'pl-set'));
    o.push(h.rect(14.9, 9.35, 19.7, 9.95, 'pl-set'), h.rect(19.25, 10.3, 19.85, 13.2, 'pl-set'), h.rect(14.7, 10.4, 15.15, 12.9, 'pl-set'));
    o.push(h.rect(15.4, 3.6, 18.6, 4.2, 'pl-set'), h.rect(15.4, 6.7, 18.6, 7.3, 'pl-set'));
    o.push(h.rect(21.95, 19.5, 22.45, 21.5, 'pl-foh'), h.text(22.2, 19.05, '검표', 'pl-tx'), h.rect(26.7, 18.2, 27.3, 21.4, 'pl-set'), h.text(25.75, 19.65, '안내·매표', 'pl-tx'));
    // 관객: 로비 → 방음 전실 → 진입로로 객석 앞까지 → 양옆 계단 통로로 돌아 오른다
    o.push(flow(h, [[28.7, 28.1], [25.4, 25.5], [22.7, 21.6], [17.4, 21.7], [10.9, 21.7], [10.9, 20.7], [14.4, 20.7]], 'a'));
    // 출연자: 직원 홀 → 후면 통로 → 게스트 대기실, 대기실 → 통로 서쪽 끝 계단 → 무대
    o.push(flow(h, [[21.2, 14.0], [15.6, 14.0], [15.6, 12.7]], 'p'), flow(h, [[14.9, 14.0], [7.2, 14.0], [7.2, 16.4]], 'p'));
    // 장비: 직원 홀 남쪽 문 → 장비 전실 → 장비 창고 → 연결 통로 → 후면 통로 → 객석 앞 장비 문 → 무대 리프트
    o.push(flow(h, [[22.5, 9.9], [22.5, 7.6], [19.0, 7.6], [15.2, 8.35], [14.1, 8.35], [14.1, 14.65], [10.55, 14.65], [10.55, 15.9]], 'e'));
  }
  if (id === '1F') {
    // 관리 사무소(2인 책상 3개 = 6석, 회의 탁자), 방재·감시실(감시 탁자, 수신반), 굿즈 숍 창고(선반), 출입 홀 보안 데스크
    o.push(h.rect(5.0, 13.2, 7.6, 14.4, 'pl-set'), h.rect(5.0, 9.9, 7.6, 11.1, 'pl-set'), h.rect(7.65, 9.9, 10.25, 11.1, 'pl-set'), h.circ(9.0, 13.4, 0.65, 'pl-set'));
    o.push(h.rect(1.4, 9.8, 2.0, 13.4, 'pl-foh'), h.rect(4.0, 9.5, 4.45, 10.9, 'pl-set'));
    o.push(h.rect(1.4, 17.4, 1.9, 23.8, 'pl-set'), h.rect(3.7, 18.4, 4.2, 23.8, 'pl-set'));
    o.push(h.rect(19.3, 10.2, 19.8, 12.0, 'pl-set'));
    // 하역장과 소방차 전용구역 바닥 표시 (중계차 자리는 두지 않는다)
    o.push(h.poly(YARD.fire, 'pl-fire'), h.text(23.9, 3.3, '소방차 전용 7.4 × 5.0m', 'pl-tx pl-halo'), h.poly(YARD.bay, 'pl-bay'));
    // 뒷마당 주차: 남쪽 도로에서 폭 6m 차로로 들어와 양옆에 직각 주차
    o.push(h.poly(YARD.court, 'pl-court'), h.poly(YARD.walk, 'pl-walk'));
    YARD.green.forEach(q => o.push(h.poly(q, 'pl-green')));
    o.push(h.vtext(0.45, 14.0, '조경'), h.vtext(28.45, 14.0, '조경'), h.text(3.5, 8.45, '조경', 'pl-tx'));
    YARD.stalls.forEach(s => o.push(h.poly(s, 'pl-stall')));
    const ax = (YARD.aisle[0] + YARD.aisle[1]) / 2;
    o.push(h.path([[ax, -0.7], [ax, 5.0]], 'pl-rampc', 'marker-end="url(#arr)" marker-start="url(#arr)"'), h.vtext(ax - 0.45, 2.6, '차로 6.0m'));
    o.push(h.text(9.2, 8.45, '보행로', 'pl-tx'), h.vtext(18.6, 4.0, '하역장 2.8 × 4.8m'));
    o.push(h.rect(21.2, 21.6, 22.0, 25.6, 'pl-set'), h.rect(23.4, 20.6, 25.8, 21.4, 'pl-set'), h.rect(25.6, 17.6, 27.2, 18.4, 'pl-set'), h.rect(24.6, 23.0, 25.4, 24.6, 'pl-set'));   // 굿즈 진열대
    // 직원·출연자: 뒷마당 → 출입 홀 → 복도 → 복도 끝에서 직원 홀. 굿즈 재고: 창고 → 복도 → 직원 홀 → 숍의 직원 문
    o.push(flow(h, [[19.0, 6.9], [19.0, 15.5], [21.3, 15.5]], 'p'), flow(h, [[19.7, 6.0], [19.7, 8.3], [22.5, 8.3], [22.5, 10.5]], 'e'));
    o.push(flow(h, [[2.8, 17.8], [2.8, 16.15], [21.0, 16.15], [21.0, 18.2]], 'e'), h.text(21.0, 17.1, '직원 문', 'pl-tx pl-halo'));
  }
  if (id === '2F') {
    o.push(studioBits(h, S2), h.vtext(5.75, 22.1, '무대 +1.2m · 5.0 × 11.0m', 'pl-tw'));
    // 스튜디오 2 조정실(조정 탁자, 모니터 벽), 분장대와 의상 행거, 창고 선반, 기계실 랙, 대기실 소파
    o.push(h.rect(3.3, 18.2, 3.9, 23.0, 'pl-foh'), h.rect(4.25, 17.4, 4.45, 23.8, 'pl-set'));
    o.push(h.rect(1.4, 8.4, 1.9, 11.1, 'pl-set'), h.rect(2.8, 8.15, 5.6, 8.5, 'pl-set'), h.rect(1.4, 11.9, 1.9, 14.1, 'pl-set'), h.rect(5.4, 11.9, 5.9, 14.7, 'pl-set'), h.rect(4.6, 11.8, 5.1, 13.2, 'pl-set'), h.rect(6.9, 8.3, 9.8, 9.0, 'pl-set'));
    // 복도에서 무대 남쪽 윙으로 오르는 계단 7단
    for (let i = 1; i <= 7; i++) o.push(h.line(5.0, 16.6 + i * 0.27, 6.2, 16.6 + i * 0.27, 'pl-tread'));
    o.push(h.text(12.8, 17.1, '비상문', 'pl-tx'));
    o.push(h.rect(26.7, 17.8, 27.3, 21.6, 'pl-set'), h.text(25.9, 19.7, '간이 바', 'pl-tx'));
    o.push(flow(h, [[23.3, 17.8], [23.3, 22.1], [17.4, 22.1], [10.3, 22.1]], 'a'));
    // 출연자: 직원 홀 → 복도 → 출연자 대기실, 대기실 → 복도 → 무대 남쪽 문
    o.push(flow(h, [[21.2, 15.85], [7.9, 15.85], [7.9, 14.2]], 'p'), flow(h, [[8.5, 14.2], [8.5, 16.2], [5.6, 16.2], [5.6, 18.9]], 'p'));
  }
  if (id === '3F') {
    [[21.9, 20.4], [23.8, 20.4], [25.7, 20.4], [21.9, 22.9], [23.8, 22.9], [25.6, 22.7], [21.9, 25.4], [23.6, 25.2]].forEach(([x, y]) => o.push(h.circ(x, y, 0.55, 'pl-set')));   // 4인 탁자 8개
    o.push(h.rect(26.9, 16.9, 27.3, 19.3, 'pl-set'));   // 창가 바 자리
    [19.2, 20.7, 22.2, 23.7, 25.2, 26.7].forEach(y => o.push(h.rect(17.5, y - 0.4, 18.3, y + 0.4, 'pl-set')));   // 스튜디오 창가 2인 탁자 6개 (배식문 앞은 비움)
    o.push(h.rect(19.3, 10.9, 20.0, 13.4, 'pl-set'), h.rect(17.3, 12.0, 18.3, 13.5, 'pl-set'), h.rect(15.3, 10.8, 18.4, 11.4, 'pl-set'), h.rect(16.6, 14.3, 18.2, 14.95, 'pl-set'));   // 주방: 화구, 조리대, 개수대, 배식대
    o.push(h.rect(15.2, 11.7, 15.95, 13.5, 'pl-set'), h.rect(15.2, 13.6, 15.7, 14.4, 'pl-set'));   // 주방: 냉장·냉동고, 선반
    // 어린이집: 놀이 매트
    [[3.0, 10.6, 1.3], [6.4, 12.7, 1.0], [8.6, 10.2, 1.1], [5.7, 8.9, 0.8]].forEach(([x, y, r]) => o.push(h.circ(x, y, r, 'pl-play')));
    [12.8, 13.65, 14.5].forEach(y => o.push(h.rect(11.45, y - 0.18, 11.95, y + 0.18, 'pl-set')));   // 유아 변기 3칸
    [13.22, 14.08].forEach(y => o.push(h.rect(11.0, y - 0.02, 12.0, y + 0.02, 'pl-set')));
    o.push(h.rect(9.5, 12.4, 10.9, 12.8, 'pl-set'));   // 낮은 세면대   // 유아 화장실: 입구 옆, 비상계단 서쪽 벽
    o.push(h.rect(1.4, 20.7, 2.0, 22.5, 'pl-set'), h.rect(2.9, 22.9, 4.3, 24.0, 'pl-set'), h.rect(1.2, 16.8, 1.6, 20.0, 'pl-set'));   // 부속 사무실 책상, 창고 선반
    o.push(flow(h, [[21.1, 13.2], [16.95, 13.2], [16.95, 15.9], [10.6, 15.9], [8.2, 14.2]], 'e'));
    o.push(flow(h, [[23.3, 17.8], [23.3, 18.7], [20.8, 18.7], [20.8, 21.6], [19.0, 21.6]], 'a'));
  }
  // 사무실 책상: 1인 책상을 남북으로 길게 놓고 둘씩 맞붙인다. 작은 원은 의자
  const desks = ne => {
    deskList(ne).forEach(([x, y, side]) =>
      o.push(h.rect(x - DESK.w / 2, y - DESK.d / 2, x + DESK.w / 2, y + DESK.d / 2, 'pl-set'), h.circ(x + side * (DESK.w / 2 + 0.45), y, 0.22, 'pl-set')));
    // 응접 자리: 낮은 탁자, 소파 둘, 나무 화분 둘
    const Q = loungeSet(id);
    if (Q) o.push(h.rect(...Q.table, 'pl-set'), ...Q.sofas.map(r => h.rect(...r, 'pl-set')), ...Q.pots.map(([x, y]) => h.circ(x, y, 0.28, 'pl-green')), h.text(...Q.lbl, '응접 자리', 'pl-tx'));
    if (!ne) return;
    // 북동쪽: 창가 간이 책상, 동쪽 벽 캐비닛
    const N = NE_DESK;
    o.push(h.rect(...N.cabinet, 'pl-set'), h.text(26.6, 20.6, '캐비닛', 'pl-tx'));
    o.push(h.rect(...N.barN, 'pl-set'), h.poly(N.barC, 'pl-set'), ...N.stools.map(([x, y]) => h.circ(x, y, 0.18, 'pl-set')));
  };
  if (id === '4F') {
    // 제작·편집 사무실: 벽 없이 책상만. 서쪽 두 줄이 편집 자리
    desks(2);
    o.push(h.text(5.2, 16.5, '편집 자리', 'pl-tx'), h.text(14.8, 16.5, '업무 자리', 'pl-tx'));
    [[1.3, 9.4], [1.3, 11.7], [10.4, 9.4], [10.4, 11.7]].forEach(([x, y]) => o.push(h.rect(x, y, x + 1.0, y + 2.0, 'pl-set')));   // 숙직실 침대
    o.push(h.rect(7.4, 24.9, 12.6, 26.7, 'pl-set'), h.text(10.0, 25.65, '야외 세션 무대', 'pl-tx'));
  }
  if (id === '5F') {
    desks(3);
    [0, 1, 2].forEach(i => { const x = 1 + 10.6 / 3 * (i + 0.5); o.push(h.rect(x - 0.6, 10.0, x + 0.6, 12.4, 'pl-set')); });   // 소회의실 탁자 (6인) 3곳
  }
  if (id === '6F') {
    desks(0);
    o.push(h.rect(2.6, 11.2, 10.2, 13.0, 'pl-set'));                                              // 대회의실 탁자 (24석, 남쪽 띠)
    // 북동 모퉁이 라운지: 동쪽 벽에 냉장고·탕비대(커피 머신), 남쪽에 탁자 3개, 창가에 소파
    o.push(...LOUNGE_PLANTERS.map(r => h.rect(...r, 'pl-green')), h.text(22.0, 17.4, '화분 파티션', 'pl-tx'));
    o.push(h.rect(26.7, 18.2, 27.4, 18.95, 'pl-foh'), h.text(26.1, 18.5, '냉장고', 'pl-tx'), h.rect(26.9, 19.1, 27.4, 22.9, 'pl-set'), h.rect(26.95, 19.3, 27.35, 19.8, 'pl-foh'), h.text(26.1, 19.5, '커피 머신', 'pl-tx'));
    o.push(...[[22.0, 19.8], [24.4, 20.4], [22.4, 22.2]].map(([x, y]) => h.circ(x, y, 0.6, 'pl-set')));
    o.push(h.rect(20.9, 26.6, 23.0, 27.2, 'pl-set'), h.rect(20.3, 24.0, 20.9, 26.2, 'pl-set'), h.rect(21.5, 24.8, 22.5, 25.6, 'pl-set'), h.rect(23.6, 24.6, 24.3, 25.3, 'pl-set'), h.rect(24.9, 23.4, 25.6, 24.1, 'pl-set'), h.text(22.0, 23.6, '소파 자리', 'pl-tx'));
  }
  if (id === '5F' || id === '6F') o.push(h.text(11.0, 25.7, '7층이 덮는 자리 · 아래는 4층 테라스', 'pl-tx'));
  if (id === '7F') {
    // 라디오 스튜디오의 진행 탁자, 조정실 조정 탁자, 기계실 랙
    o.push(h.circ(5.6, 21.2, 1.05, 'pl-set'), h.circ(23.0, 21.2, 1.05, 'pl-set'), h.rect(2.0, 17.4, 4.0, 19.0, 'pl-set'), h.rect(26.75, 16.9, 27.4, 19.3, 'pl-set'));
    o.push(h.rect(10.5, 19.2, 11.1, 23.4, 'pl-foh'), h.rect(17.7, 19.2, 18.3, 23.4, 'pl-foh'));                       // 조정 탁자 (스튜디오 창을 향한다)
    o.push(h.rect(10.8, 26.6, 18.0, 27.1, 'pl-set'), h.rect(13.6, 25.0, 15.2, 25.5, 'pl-set'));                      // 공용 기계실 랙
    // 출연자 대기실 소파, 회의실 탁자
    o.push(h.rect(5.0, 9.5, 7.9, 10.3, 'pl-set'), h.rect(8.7, 9.5, 11.2, 10.3, 'pl-set'), h.circ(6.4, 12.0, 0.5, 'pl-set'), h.circ(9.9, 12.0, 0.5, 'pl-set'));
    o.push(h.rect(2.1, 10.2, 3.5, 14.2, 'pl-set'));
    o.push(flow(h, [[21.3, 15.85], [11.25, 15.85], [11.25, 17.75], [8.6, 17.75]], 'p'), flow(h, [[17.55, 15.85], [17.55, 17.75], [20.2, 17.75]], 'p'));
  }
  if (id === 'RF') {
    PV.forEach(([a, b, c, d]) => o.push(h.rect(a, b, c, d, 'pl-pv')));
    [[12.9, 10.1, 15.3, 12.0], [15.9, 10.1, 18.3, 12.0], [12.9, 12.6, 16.4, 14.4]].forEach(([a, b, c, d]) => o.push(h.rect(a, b, c, d, 'pl-set')));   // 옥외형 공조기
  }
  return o.join('');
}

export function planSVG(id) {
  const lv = level(id), h = mk(21, -5.2, 35.2), o = [DEFS];
  const outline = OUTLINE[lv.outline];
  o.push(h.text(12, 32.9, '신촌로 · EL 0.0', 'pl-ctx'), h.text(12, -2.6, '남쪽 도로 · EL +5.5', 'pl-ctx'), h.vtext(32.6, 14, '동쪽 도로 (남쪽으로 오르막)', 'pl-ctx'), h.vtext(-2.6, 14, '인접 대지', 'pl-ctx'));
  o.push(h.poly(SITE, 'pl-site'));
  // 기둥열과 번호, 기둥열 사이 치수
  const bub = (x, y, s) => `<circle cx="${f(h.sx(x))}" cy="${f(h.sy(y))}" r="9" class="pl-bub"/>` + h.text(x, y - 0.15, s, 'pl-bubt');
  GRID_X.forEach((x, i) => {
    o.push(h.line(x, 0.6, x, 31.25, 'pl-grid'), bub(x, 31.7, 'X' + (i + 1)), h.line(x, 30.3, x, 30.6, 'pl-dimln'));
    if (i) o.push(h.text((x + GRID_X[i - 1]) / 2, 30.6, (x - GRID_X[i - 1]).toFixed(2), 'pl-a'));
  });
  o.push(h.line(GRID_X[0], 30.45, GRID_X[5], 30.45, 'pl-dimln'));
  GRID_Y.forEach((y, i) => {
    o.push(h.line(-1.2, y, 30.95, y, 'pl-grid'), bub(31.4, y, 'Y' + (i + 1)), h.line(29.85, y, 30.15, y, 'pl-dimln'));
    if (i) o.push(h.vtext(29.85, (y + GRID_Y[i - 1]) / 2, (y - GRID_Y[i - 1]).toFixed(2), 'pl-a'));
  });
  o.push(h.line(30.0, GRID_Y[0], 30.0, GRID_Y[2], 'pl-dimln'), h.line(-1.2, 16.6, 29.4, 16.6, 'pl-grid'));
  if (lv.h) o.push(h.poly(outline, 'pl-floor'));
  lv.rooms.forEach(r => {
    const cls = r.c === 'void' ? 'pl-void' : `cat-${r.c} ` + (r.out ? 'pl-room pl-out' : r.walls === 0 ? 'pl-nowall' : 'pl-room');
    o.push(h.poly(r.p, cls));
  });
  o.push(furniture(h, lv));
  o.push(h.poly(outline, 'pl-outl'));
  if (!lv.h) Object.entries(SHAFTS).forEach(([k, q]) => o.push(h.poly(q, 'pl-shaft'), h.text((q[0][0] + q[1][0]) / 2, 9.75, { ad: '공조 덕트', pw: '통기', kx: '배기 ↑' }[k], 'pl-tx')));
  if (id === '4F') o.push(h.poly(OUTLINE.above, 'pl-rail'));                    // 랜턴 지붕(테라스)과 2·3층 돌출부 지붕의 가장자리
  if (id === '5F' || id === '6F') o.push(h.poly(OUTLINE.f7, 'pl-rail'));       // 위에서 덮는 7층 윤곽
  if (lv.h) o.push(coreDetail(h, lv));
  const st2 = lv.rooms.find(r => r.id === 'stair2'), psw = lv.rooms.find(r => r.id === 'psw');
  if (st2) { const t = []; treads(h, st2.p, t, lv.h); o.push(t.join('')); }
  if (psw) o.push(h.poly(psw.p, 'pl-shaft'), h.vtext(11.98, 10.6, 'PS'));
  [['ad', '공조 덕트'], ['pw', '상하수도'], ['kx', '배기']].forEach(([k, t]) => { const r = lv.rooms.find(q => q.id === k); if (r) o.push(h.poly(r.p, 'pl-shaft'), h.text((r.p[0][0] + r.p[1][0]) / 2, 9.75, t, 'pl-tx')); });
  ['buf2a', 'buf2b'].forEach(k => { const r = lv.rooms.find(q => q.id === k); if (r) o.push(h.poly(r.p, 'pl-shaft')); });
  // 휠체어 관람석, 무대 리프트, 장애인 화장실 기구와 회전 원
  const acc = ACCESS[lv.id];
  if (acc) { const [ya, yb, n] = lv.id === 'B1' ? [21.1, 22.3, 5] : [26.25, 27.45, 6]; for (let i = 1; i <= n; i++) o.push(h.line(9.6 + 0.27 * i, ya, 9.6 + 0.27 * i, yb, 'pl-tread')); }   // 객석 → 무대 계단
  if (acc) {
    acc.seats.forEach(p => o.push(h.poly(p, 'pl-acc'), h.text((p[0][0] + p[2][0]) / 2, (p[0][1] + p[2][1]) / 2 - 0.13, '휠체어', 'pl-tx')));
    if (acc.lift) { const [p0, , p2] = acc.lift; o.push(h.poly(acc.lift, 'pl-acc'), h.line(p0[0], p0[1], p2[0], p2[1], 'pl-turn'), h.line(p0[0], p2[1], p2[0], p0[1], 'pl-turn'), h.text((p0[0] + p2[0]) / 2, p2[1] + 0.2, '무대 리프트', 'pl-tx')); }
  }
  lv.rooms.filter(r => r.acc).forEach(r => {
    const [ox, oy, rot, uT, uB, cx, cy] = ACC_FIX[r.id], lb = (u0, u1, v0, v1) => (rot ? h.rect(ox + u0, oy + v0, ox + u1, oy + v1, 'pl-fix') : h.rect(ox + v0, oy + u0, ox + v1, oy + u1, 'pl-fix'));
    o.push(lb(uT - 0.2, uT + 0.2, 0.06, 0.72), lb(uB - 0.28, uB + 0.28, 0.06, 0.46), `<circle cx="${f(h.sx(cx))}" cy="${f(h.sy(cy))}" r="${f(0.75 * h.S)}" class="pl-turn"/>`);
  });
  SHEAR.forEach(([x0, y0, x1, y1, a, b]) => { const ids = LEVELS.map(l => l.id), i = ids.indexOf(lv.id); if (i >= ids.indexOf(a) && i <= ids.indexOf(b)) o.push(h.line(x0, y0, x1, y1, 'pl-shear')); });
  if (lv.h) o.push(columns(h, lv));
  (WINDOWS[id] || []).forEach(w => o.push(h.line(w[0], w[1], w[2], w[3], 'pl-win')));
  (DOORS[id] || []).forEach(d => o.push(door(h, d)));
  lv.rooms.forEach(r => o.push(label(h, r)));
  // 단면 표시, 방위, 축척
  o.push(h.line(12.5, 31.4, 12.5, -0.6, 'pl-sec'), h.text(12.5, 31.7, 'A′', 'pl-secT'), h.text(12.5, -1.4, 'A', 'pl-secT'));
  o.push(h.line(-1.6, 22.05, 31.0, 22.05, 'pl-sec'), h.text(-2.1, 21.9, 'B', 'pl-secT'), h.text(31.6, 21.9, 'B′', 'pl-secT'));
  o.push(`<g transform="translate(${f(h.sx(-3.3))},${f(h.sy(32.6))})"><path d="M0,-17 L6,6 L0,2 L-6,6 z" class="pl-north"/><text x="0" y="-21" class="pl-ts" text-anchor="middle">N</text></g>`);
  o.push(h.rect(-3.9, -4.0, 1.1, -3.75, 'pl-bar1'), h.rect(1.1, -4.0, 6.1, -3.75, 'pl-bar2'), h.text(-3.9, -4.7, '0', 'pl-dim'), h.text(1.1, -4.7, '5', 'pl-dim'), h.text(6.1, -4.7, '10m', 'pl-dim'));
  return `<svg viewBox="0 0 840 850" role="img" aria-label="${lv.name} 평면도">${o.join('')}</svg>`;
}

// ── 단면 ────────────────────────────────────────────────────
// 다각형을 x = v(axis 'x') 또는 y = v(axis 'y') 선으로 자른 구간들.
const spans = (poly, axis, v) => {
  const k = axis === 'x' ? 0 : 1, c = [];
  poly.forEach((a, i) => {
    const b = poly[(i + 1) % poly.length];
    if ((a[k] - v) * (b[k] - v) < 0) c.push(a[1 - k] + (b[1 - k] - a[1 - k]) * (v - a[k]) / (b[k] - a[k]));
  });
  c.sort((p, q) => p - q);
  const o = [];
  for (let i = 0; i + 1 < c.length; i += 2) o.push([c[i], c[i + 1]]);
  return o;
};
const ROOF = { '1F': 'yard', '4F': 'above' }; // 아래층 지붕까지 잇는 슬래브

// 옆에서 본 사람. dir = 바라보는 쪽(−1 = 왼쪽). 머리, 몸통, 팔, 다리를 따로 그린다.
function figure(h, u, z, { seated, dir = -1, cls = 'sc-aud', sw = 1.2 } = {}) {
  const P = (du, dz) => `${f(h.sx(u + du * dir))},${f(h.sy(z + dz))}`;
  const head = zz => `<circle cx="${f(h.sx(u + 0.03 * dir))}" cy="${f(h.sy(z + zz))}" r="${f(0.115 * h.S)}"/>`;
  const pl = p => `<polyline points="${p}" class="sc-figl" stroke-width="${sw}"/>`;
  if (seated) return `<g class="sc-fig ${cls}">${head(1.2)}${pl(`${P(0, 1.05)} ${P(-0.05, 0.5)} ${P(0.38, 0.48)} ${P(0.4, 0.04)}`)}${pl(`${P(0, 0.95)} ${P(0.16, 0.7)} ${P(0.36, 0.68)}`)}</g>`;
  return `<g class="sc-fig ${cls}">${head(1.6)}${pl(`${P(0, 1.45)} ${P(0, 0.85)} ${P(0.1, 0.02)}`)}${pl(`${P(0, 0.85)} ${P(-0.11, 0.02)}`)}${pl(`${P(0, 1.38)} ${P(0.14, 1.08)} ${P(0.22, 0.86)}`)}</g>`;
}
// 앞이나 뒤에서 본 앉은 사람
function figFront(h, u, z, cls, sw = 1) {
  const P = (du, dz) => `${f(h.sx(u + du))},${f(h.sy(z + dz))}`;
  return `<g class="sc-fig ${cls}"><circle cx="${f(h.sx(u))}" cy="${f(h.sy(z + 1.2))}" r="${f(0.115 * h.S)}"/>` +
    `<polyline points="${P(-0.2, 0.62)} ${P(-0.19, 1.0)} ${P(0.19, 1.0)} ${P(0.2, 0.62)}" class="sc-figl" stroke-width="${sw}"/>` +
    `<polyline points="${P(-0.1, 0.05)} ${P(-0.1, 0.5)} ${P(0.1, 0.5)} ${P(0.1, 0.05)}" class="sc-figl" stroke-width="${sw}"/></g>`;
}

const rowFront = (st, k) => st.rowX0 + st.rowD * k;
const eyeOf = (st, k) => [rowFront(st, k) + 0.59, st.z0 + tierZ(st, k) + 1.2];

// 동서 단면(가운데 통로를 따라 자름)의 스튜디오 안쪽
function studioEW(h, st, detail) {
  const o = [], sw = detail ? 2 : 1.1, zk = k => st.z0 + tierZ(st, k);
  if (st.rise) {
    // 통로 건너로 보이는 앞쪽 단(옅게)과, 방음 전실 위를 건너는 뒤쪽 단
    const kS = Math.round((st.strip - st.rowX0) / st.rowD), far = [[st.rowX0, st.z0]], near = [[st.strip, st.z0 + st.under]];
    for (let k = 0; k < kS; k++) far.push([rowFront(st, k), zk(k)], [rowFront(st, k + 1), zk(k)]);
    far.push([st.strip, st.z0]);
    for (let k = kS; k < st.rows; k++) near.push([rowFront(st, k), zk(k)], [k === st.rows - 1 ? st.box[2][0] : rowFront(st, k + 1), zk(k)]);
    near.push([st.box[2][0], st.z0 + st.under]);
    o.push(h.poly(far, 'sc-tier sc-far'), h.poly(near, 'sc-tier'));
  }
  o.push(h.rect(st.stage[0][0], st.z0, st.stage[2][0], st.stageZ, 'sc-stage'));
  o.push(h.rect(st.led.x - 0.12, st.led.z0, st.led.x + 0.12, st.led.z1, 'sc-led'));
  // 큰보(남북 방향)와 조명 그리드
  // 철골 H형강 큰보의 자른 면 (플랜지 두 장과 웨브)
  [9.25, 15.95].forEach(x => { const b = GIRDER.b / 2, t = st.zTop - 0.3; o.push(h.rect(x - b, t - 0.06, x + b, t, 'sc-girder'), h.rect(x - b, st.girderZ, x + b, st.girderZ + 0.06, 'sc-girder'), h.rect(x - 0.03, st.girderZ, x + 0.03, t, 'sc-girder')); });
  o.push(h.rect(st.box[0][0] + 0.5, st.gridZ - 0.05, st.strip - 0.4, st.gridZ + 0.05, 'sc-pipe'));
  for (let x = 5.4; x < st.strip - 0.5; x += 1.6) o.push(h.line(x, st.gridZ, x, st.girderZ + 0.4, 'sc-wire'));
  [5.6, 7.2, 10.6, 12.2, 13.8].forEach(x => o.push(h.rect(x - 0.16, st.gridZ - 0.5, x + 0.16, st.gridZ - 0.08, 'sc-pipe')));
  if (detail) {
    const beam = (x, tx, w, cls) => o.push(h.poly([[x, st.gridZ - 0.5], [tx - w, st.stageZ], [tx + w, st.stageZ]], 'sc-beam ' + cls));
    beam(10.6, 7.2, 1.0, 'sc-beamW'); beam(12.2, 8.6, 0.9, 'sc-beamW'); beam(5.6, 6.9, 0.8, 'sc-beamM'); beam(7.2, 8.8, 0.7, 'sc-beamA');
  }
  // 출연자(무대 위, 객석을 본다)와 탁자
  [6.75, 7.45, 8.95].forEach(x => o.push(figure(h, x, st.stageZ, { seated: 1, dir: 1, cls: 'sc-perf', sw })));
  o.push(h.rect(7.8, st.stageZ + 0.38, 8.45, st.stageZ + 0.45, 'sc-pipe'), h.line(8.12, st.stageZ, 8.12, st.stageZ + 0.4, 'sc-wire'));
  // 관객
  for (let k = 0; k < st.rows; k++) {
    const x = rowFront(st, k), z = zk(k);
    o.push(h.path([[x + 0.3, z + 0.45], [x + 0.78, z + 0.45], [x + 0.84, z + 0.95]], 'sc-seat'));
    o.push(figure(h, x + 0.62, z, { seated: 1, sw }));
  }
  if (detail) {
    const fe = [st.stage[2][0], st.stageZ];
    if (st.rise) {
      [1, 4, st.rows - 1].forEach(k => { const e = eyeOf(st, k); o.push(h.line(e[0], e[1], fe[0], fe[1], 'sc-sight')); });
      o.push(figure(h, 15.2, st.z0, { sw }), figure(h, st.rear[0] + 0.6, zk(st.rows - 1), { sw }));
    } else {
      const e = eyeOf(st, st.rows - 1), low = st.stageZ + SIGHT.s2straight;
      o.push(h.line(e[0], e[1], fe[0], low, 'sc-sight'), h.line(e[0], e[1], st.led.x, st.led.z1, 'sc-sight'));
      o.push(h.line(fe[0] - 0.35, low, fe[0] + 0.1, low, 'sc-dim'));
    }
  }
  return o.join('');
}

// 남북 단면(서쪽을 본다)의 스튜디오 안쪽: 무대와 LED 월을 정면으로 본다
function studioNS(h, st, x) {
  const o = [], set = stageSet(st), [a, , c] = st.stage;
  o.push(h.rect(a[1], st.girderZ, st.yIn + 0.6, st.zTop - 0.3, 'sc-girder'));
  o.push(h.rect(st.led.y0, st.led.z0, st.led.y1, st.led.z1, 'sc-led sc-far'));
  o.push(h.rect(a[1], st.z0, Math.min(c[1], st.yIn), st.stageZ, 'sc-stage'));
  set.seats.forEach(s => o.push(figFront(h, s.y, st.stageZ, 'sc-perf')));
  const k = Math.max(0, Math.min(st.rows - 1, Math.floor((x - st.rowX0) / st.rowD))), z = st.z0 + tierZ(st, k);
  if (st.rise && k > 0) st.blocks.forEach(([y0, n]) => o.push(h.rect(y0 - 0.3, st.z0, y0 + n * 0.55 + 0.3, z, 'sc-tier')));
  seatsOf(st).filter(s => s.row === k).forEach(s => o.push(figFront(h, s.y, z, 'sc-aud')));
  o.push(h.rect(a[1] + 0.4, st.gridZ - 0.05, st.yIn - 0.4, st.gridZ + 0.05, 'sc-pipe'));
  for (let y = a[1] + 1.2; y < st.yIn - 0.6; y += 1.5) o.push(h.rect(y - 0.14, st.gridZ - 0.45, y + 0.14, st.gridZ - 0.06, 'sc-pipe'));
  // 신촌로 쪽 안쪽 벽: 띠창 높이만 유리, 아래위는 막힌 벽
  o.push(h.rect(st.yIn - 0.1, st.z0, st.yIn + 0.1, st.winN.z0, 'sc-wall'), h.rect(st.yIn - 0.1, st.winN.z1, st.yIn + 0.1, st.zTop - 0.3, 'sc-wall'));
  o.push(h.line(st.yIn, st.winN.z0, st.yIn, st.winN.z1, 'sc-glass sc-thin'));
  return o.join('');
}

const secName = (r, fit, tall) => {
  const cand = [r.n, r.s].filter(Boolean);
  for (const s of cand) if (fit(s)) return [s];
  for (const s of cand) { const parts = s.split(/ · | /); if (tall && parts.length <= 3 && parts.every(fit)) return parts; }
  const first = r.n.split(/ · | /)[0];
  return fit(first) ? [first] : null;
};

function buildSection(axis, v, c) {
  const ew = axis === 'y', h = mk(c.K, c.u0 - c.padL / c.K, c.zT), o = [DEFS];
  const W = c.padL + (c.u1 - c.u0) * c.K + c.padR, H = (c.zT - c.zB) * c.K;
  o.push(h.poly([...c.ground, [c.u1, c.zB], [c.u0, c.zB]], 'sc-earth'));
  (c.under || []).forEach(u => o.push(u(h)));
  const built = LEVELS.filter(l => l.h);
  built.forEach(lv => spans(OUTLINE[lv.outline], axis, v).forEach(([a, b]) => o.push(h.rect(a, lv.el - 0.3, b, lv.el + lv.h, 'pl-floor'))));
  Object.values(STUDIOS).forEach(st => spans(st.box, axis, v).forEach(([a, b]) => o.push(h.rect(a, st.z0, b, st.zTop - 0.3, 'cat-hall'))));
  // 실
  const labels = [];
  built.forEach(lv => lv.rooms.forEach(r => {
    if (r.noArea || r.c === 'void' || r.id === 's1' || r.id === 's2') return;
    spans(r.p, axis, v).forEach(([a, b], i) => {
      const top = lv.el + (r.wh || lv.h - 0.3);
      if (!r.out) o.push(h.rect(a, lv.el, b, top, `sc-room cat-${r.c}`));
      if (!r.out && CEIL_H[lv.id] && !['core', 'tech'].includes(r.c) && !r.wh && b - a > 0.9) o.push(h.line(a + 0.15, lv.el + CEIL_H[lv.id], b - 0.15, lv.el + CEIL_H[lv.id], 'sc-ceil'));
      if (i || r.id === 'psw' || r.id === 'core') return;
      const name = secName(r, s => est(s) * 9.4 <= (b - a) * c.K - 6, (top - lv.el) * c.K > 30);
      if (!name) return;
      const mid = lv.el + (r.out ? 1.5 : (top - lv.el) / 2);
      name.forEach((s, j) => labels.push(`<text x="${f(h.sx((a + b) / 2))}" y="${f(h.sy(mid) + 3 + (j - (name.length - 1) / 2) * 10.5)}" class="sc-ts sc-halo" text-anchor="middle">${s}</text>`));
    });
  }));
  // 슬래브와 바깥벽
  LEVELS.forEach(lv => {
    const sp = [...spans(OUTLINE[lv.outline], axis, v), ...(ROOF[lv.id] ? spans(OUTLINE[ROOF[lv.id]], axis, v) : [])];
    sp.forEach(([a, b]) => o.push(h.rect(a, lv.el - (lv.id === 'B4' ? 0.9 : 0.3), b, lv.el, 'sc-slab')));
    if (lv.h) spans(OUTLINE[lv.outline], axis, v).forEach(([a, b]) => o.push(h.rect(a, lv.el, a + 0.3, lv.el + lv.h, 'sc-wall'), h.rect(b - 0.3, lv.el, b, lv.el + lv.h, 'sc-wall')));
    else spans(OUTLINE[lv.outline], axis, v).forEach(([a, b]) => o.push(h.rect(a, lv.el, a + 0.2, lv.el + 1.1, 'sc-wall'), h.rect(b - 0.2, lv.el, b, lv.el + 1.1, 'sc-wall')));   // 옥상 파라펫 1.1m
  });
  Object.values(STUDIOS).forEach(st => o.push(ew ? studioEW(h, st, false) : studioNS(h, st, v)));
  (c.glass || []).forEach(([u, z0, z1]) => o.push(h.rect(u - 0.18, z0, u + 0.18, z1, 'pl-floor'), h.line(u, z0, u, z1, 'sc-glass')));
  (c.over || []).forEach(u => o.push(u(h)));
  // 층 높이 표
  const tx = c.tagLeft ? 8 : W - c.padR + 10;
  LEVELS.forEach(lv => {
    const y = f(h.sy(lv.el));
    o.push(`<line x1="${f(c.tagLeft ? 8 : W - c.padR + 4)}" y1="${y}" x2="${f(c.tagLeft ? c.padL - 4 : W - 8)}" y2="${y}" class="sc-el"/>`);
    o.push(`<text x="${f(tx)}" y="${f(h.sy(lv.el) - 4)}" class="sc-t">${lv.id}</text><text x="${f(tx + 28)}" y="${f(h.sy(lv.el) - 4)}" class="sc-d">EL ${lv.el > 0 ? '+' : ''}${lv.el.toFixed(1)}</text>`);
    if (lv.h) o.push(`<text x="${f(tx + 28)}" y="${f(h.sy(lv.el + lv.h / 2) + 3)}" class="pl-tx">층고 ${lv.h.toFixed(1)}</text>`);
  });
  o.push(labels.join(''));
  return `<svg viewBox="0 0 ${f(W)} ${f(H)}" role="img" aria-label="${c.title}">${o.join('')}</svg>`;
}

const vdim = (h, u, z0, z1, s) => h.line(u, z0, u, z1, 'sc-dim') + h.line(u - 0.3, z0, u + 0.3, z0, 'sc-dim') + h.line(u - 0.3, z1, u + 0.3, z1, 'sc-dim') + h.vtext(u - 0.45, (z0 + z1) / 2, s, 'sc-d sc-halo');
const frameBits = (h, u, dir, lantern) => {
  const F = FACADE, T = F.frameT, d = F.frameD * dir, [c0, c1] = F.crown, o = [];
  o.push(h.rect(u, c0 - T, u + d, c0, 'el-frame'), h.rect(u, c1, u + d, c1 + T, 'el-frame'));
  F.louvers.crown.forEach(e => o.push(h.line(u + 0.16 * dir, e, u + 0.54 * dir, e, 'el-louv')));
  if (lantern) {
    o.push(h.rect(u, F.plinth, u + F.canopyD * dir, S1.winN.z0, 'el-frame'), h.rect(u, S2.winN.z1, u + d, S2.winN.z1 + T, 'el-frame'));
    o.push(h.line(u + d, S1.winN.z0, u + d, S2.winN.z1, 'el-fold'));   // 옆에서 본 세로 부재
    F.louvers.lantern.forEach(e => o.push(h.line(u + 0.16 * dir, e, u + 0.54 * dir, e, 'el-louv')));
  }
  return o.join('');
};
const FR = EL.RF, F4 = EL['4F'], F7 = EL['7F'], SEC_TOP = FR + 6.0;   // 옥상 바닥, 4층·7층 바닥, 도면 윗선
const roofBits = (u0, u1, um) => h => h.rect(u0, FR, u1, FR + 3.6, 'sc-room cat-core sc-far');

// B–B′ : 동서 단면 (y = 22.05, 두 스튜디오의 가운데 통로)
export function sectionSVG() {
  const j = -(24.6 - 22.05) * RAMP.top.sStraight;
  return buildSection('y', 22.05, {
    K: 14, u0: -7, u1: 36, zB: -13, zT: SEC_TOP, padL: 14, padR: 108, title: '동서 단면도 B–B′',
    ground: [[-7, 2.6], [1, 2.6], [1, -11.4], [27.7, -11.4], [27.7, 1.45], [36, 1.45]],
    glass: [...FACADE.bands.map(([, s1], i) => [27.55, s1, i < FACADE.bands.length - 1 ? FACADE.bands[i + 1][0] : FACADE.crown[0] - FACADE.frameT]), [27.55, ...FACADE.crown], [27.1, F7 + 0.1, FR - 0.4], [S1.winE.x, S1.winE.z0, S1.winE.z1], [S2.winE.x, S2.winE.z0, S2.winE.z1]],   // 7층 동쪽은 이중창: 외창과 안쪽 방음 유리벽(x 27.1)
    over: [
      h => h.rect(1.3, j - 0.25, 4.6, j, 'sc-ramp') + h.rect(1.3, -4.55, 5.6, -4.3, 'sc-ramp') + h.rect(1.3, -8.05, 5.6, -7.8, 'sc-ramp'),
      h => h.rect(17.1, S2.z0, 19.1, EL['3F'] - 0.3, 'cat-hall'),   // 스튜디오 2 객석 뒤 2.0m (3층 밑)
      h => figure(h, 23.6, 0) + figure(h, 25.2, 0) + figure(h, 21.2, EL['1F']) + figure(h, 22.6, EL['2F']) + figure(h, 18.4, EL['3F'], { seated: 1 }) + figure(h, 2.8, S2.z0, { seated: 1, dir: 1 }),
      h => figure(h, 31.2, 1.45) + h.rect(32.4, 1.45, 35.6, 2.9, 'sc-car') + h.text(33.6, 4.0, '동쪽 도로', 'sc-ts') + h.text(-3.6, 3.4, '인접 대지', 'sc-ts'),
      h => frameBits(h, 27.7, 1, false) + h.text(30.4, (FACADE.crown[0] + FACADE.crown[1]) / 2 + 0.3, '7층 액자', 'sc-ts sc-halo') + h.text(30.4, (FACADE.crown[0] + FACADE.crown[1]) / 2 - 0.5, '이중창', 'sc-ts sc-halo'),
      h => vdim(h, 10.4, S1.z0, S1.zTop, `${(S1.zTop - S1.z0).toFixed(1)}m`) + vdim(h, 16.6, S2.z0, S2.zTop, `${(S2.zTop - S2.z0).toFixed(1)}m`) + vdim(h, -2.4, 0, FR, `높이 ${FR.toFixed(1)}m (신촌로 EL 0 기준)`),
      h => h.text(7.1, 0.3, '무대 +1.0', 'pl-tw sc-sm') + h.text(7.1, S2.z0 + 0.3, '무대 +1.2', 'pl-tw sc-sm') + h.text(13.6, 5.4, `스튜디오 1 · 계단식 ${SEATS.s1}석`, 'sc-tb sc-halo') + h.text(10.6, S2.z0 + 4.9, `스튜디오 2 · 평면 ${SEATS.s2}석`, 'sc-tb sc-halo'),
    ],
  });
}

// A–A′ : 남북 단면 (x = 12.5, 서쪽을 본다)
export function sectionNSSVG() {
  const s = ys(12.5);
  return buildSection('x', 12.5, {
    K: 12.4, u0: -7, u1: 56, zB: -19, zT: SEC_TOP, padL: 104, padR: 14, tagLeft: 1, title: '남북 단면도 A–A′',
    ground: [[-7, 5.5], [s, 5.5], [s, -11.4], [27.6, -11.4], [27.6, 0], [56, 0]],
    // 랜턴은 띠창 두 줄만 유리(지상 1층·3층 높이). 4~6층 창은 4.0m 물러나 있고 7층이 다시 앞으로 나온다.
    glass: [[27.45, S1.winN.z0, S1.winN.z1], [27.45, S2.winN.z0, S2.winN.z1], [23.45, F4 + 0.3, F7 - 0.3], [16.45, S1.winS.z0, S1.winS.z1], [16.45, S2.winS.z0, S2.winS.z1]],   // 7층은 이 자리가 방송장비 기계실의 막은 벽이라 유리가 없다
    under: [h => h.rect(41, -17, 51, -10.5, 'sc-tunnel') + h.text(46, -13.2, '지하철 2호선', 'sc-ts') + h.text(46, -14.3, '(추정 위치)', 'sc-ts')],
    over: [
      h => [29.4, 30.6, 32.0, 33.1].map(u => figure(h, u, 0)).join('') + h.rect(37.2, 0, 41.6, 1.45, 'sc-car') + h.rect(44, 0, 55, 3.1, 'sc-bus') + h.text(43, 5.2, '신촌로', 'sc-tb') + h.text(-3.6, 6.6, '남쪽 도로', 'sc-ts'),
      // 옥상: 이 단면(x = 12.5)은 공조기 마당을 지난다. 방음 스크린 높이 3.0m, 지붕 없음.
      h => h.rect(9.5, FR, 15.0, FR + 3.0, 'sc-room cat-mech') + h.text(12.25, FR + 1.3, '공조기 마당', 'sc-ts sc-halo'),
      h => frameBits(h, 27.6, 1, true),
      h => vdim(h, 35.4, 0, F4, `두 스튜디오가 쌓인 랜턴 ${F4.toFixed(1)}m (흰 액자 안에 띠창 두 줄)`) + vdim(h, 56.6, 0, FR, `${FR.toFixed(1)}m`),
      h => h.text(21.4, 4.9, '스튜디오 1', 'sc-tb sc-halo') + h.text(21.4, S2.z0 + 3.5, '스튜디오 2', 'sc-tb sc-halo') + h.text(30.9, 2.6, '콘크리트 기단', 'sc-ts sc-halo') + h.text(30.4, (S1.winN.z0 + S1.winN.z1) / 2 - 0.15, '띠창', 'sc-ts sc-halo') + h.text(30.4, (S2.winN.z0 + S2.winN.z1) / 2 - 0.15, '띠창', 'sc-ts sc-halo') + h.text(31.2, (S1.winN.z1 + S2.winN.z0) / 2, '랜턴 액자', 'sc-ts sc-halo') + h.text(31.0, (FACADE.crown[0] + FACADE.crown[1]) / 2 + 0.3, '7층 액자', 'sc-ts sc-halo') + h.text(31.0, (FACADE.crown[0] + FACADE.crown[1]) / 2 - 0.5, '(기계실 앞은 벽)', 'sc-ts sc-halo'),
    ],
  });
}

// 스튜디오 확대 단면 (동서, 가운데 통로)
export function studioSectionSVG(key) {
  const st = STUDIOS[key], one = key === 's1', K = 34, zB = st.z0 - 1.0, zT = st.zTop + 1.2;
  const h = mk(K, 0.2, zT), o = [DEFS], W = 28.6 * K, H = (zT - zB) * K;
  const z0 = st.z0, zc = st.zTop - 0.3, mid = EL[st.upper], east = st.strip;
  const lab = (x, z, s, cls = 'sc-ts') => h.text(x, z, s, cls);
  if (one) o.push(h.rect(0.2, zB, 28.8, 0, 'sc-earth'), h.rect(0.2, 0, 1, 2.6, 'sc-earth'), h.rect(27.7, 0, 28.8, 1.45, 'sc-earth'));
  // 바탕과 슬래브
  o.push(h.rect(1, z0, 27.7, zc, 'pl-floor'), h.rect(4.6, z0, st.box[2][0], zc, 'cat-hall'));
  o.push(h.rect(1, z0 - 0.3, 27.7, z0, 'sc-slab'), h.rect(1, zc, 27.7, st.zTop, 'sc-slab'));
  // 서쪽 띠
  if (one) {
    const j = -(24.6 - 22.05) * RAMP.top.sStraight;
    o.push(h.rect(1.3, j, 4.3, 5.2, 'sc-room cat-parking'), h.rect(1.3, j - 0.25, 4.3, j, 'sc-ramp'), lab(2.8, 2.7, '차량 경사로'), lab(2.8, 2.25, '(이 자리 −0.4m)'));
    o.push(h.rect(1.3, mid, 4.3, zc, 'sc-room cat-public'), lab(2.8, mid + 1.8, '굿즈 숍'), lab(2.8, mid + 1.35, '창고'));
    o.push(h.rect(4.3, z0, 4.45, zc, 'sc-wall'), h.rect(4.55, z0, 4.7, zc, 'sc-wall'), lab(3.3, zc + 0.55, '이중벽 →'));
  } else {
    o.push(h.rect(1.3, z0, 4.45, mid - 0.3, 'sc-room cat-control'), lab(2.9, z0 + 3.0, '스튜디오 2'), lab(2.9, z0 + 2.55, '조정실'), h.rect(3.3, z0, 3.9, z0 + 0.85, 'sc-pipe'));
    o.push(h.rect(1.3, mid, 4.45, zc, 'sc-room cat-care'), lab(2.9, mid + 2.5, '어린이집'), lab(2.9, mid + 2.05, '부속 사무실'));
    o.push(h.rect(4.45, z0, 4.7, zc, 'sc-wall'), figure(h, 2.6, z0, { seated: 1, dir: 1, sw: 2 }));
  }
  o.push(h.rect(1, z0, 1.3, zc, 'sc-wall'), h.rect(1, mid - 0.3, 4.6, mid, 'sc-slab'));
  // 동쪽: 전실, 로비·포이어, 위층
  if (one) o.push(h.rect(east, z0, 20.1, z0 + 2.1, 'sc-room cat-public'));
  else o.push(h.rect(east, z0, 19.1, mid - 0.3, 'cat-hall'), h.rect(19.1, z0, 22.1, mid - 0.3, 'sc-room cat-public'), lab(20.6, z0 + 1.0, '방음 전실'), lab(18.1, z0 + 3.0, '객석 뒤', 'sc-ts sc-halo'));   // 스튜디오 2: 객석 뒤 2.0m는 3층 밑, 전실은 x 19.1~22.1
  o.push(h.rect(one ? 20.1 : 22.1, z0, 27.7, mid - 0.3, 'sc-room cat-public'), lab(one ? 24 : 25, z0 + 2.6, one ? '로비' : '스튜디오 2 포이어', 'sc-t'));
  if (one) o.push(h.rect(20.1, z0, 21.05, z0 + st.under, 'sc-room cat-public'), h.rect(20.1, z0 + st.under, 21.13, z0 + st.under + 0.12, 'sc-slab'), h.rect(20.97, z0, 21.13, z0 + st.under, 'sc-wall'), h.rect(20.96, z0, 21.14, z0 + 2.05, 'cat-public'), lab(19.1, z0 + 1.0, '방음 전실'));   // 로비 쪽으로 나온 방음 전실
  o.push(h.rect(one ? 20.1 : east, mid, 27.7, zc, 'sc-room cat-public'), h.rect(20.1, mid - 0.3, 27.7, mid, 'sc-slab'), lab(24.4, mid + (one ? 1.5 : 2.8), one ? '굿즈 숍' : '음식점 · 카페', 'sc-t'));
  if (!one) o.push(h.rect(east, mid - 0.3, 20.1, mid, 'sc-slab'), lab(18.7, mid + 3.3, '창가 자리'));
  // 벽, 문, 창
  const wx = one ? 20.1 : east, wn = st.winE;
  if (one) o.push(h.rect(19.95, z0, 20.25, zc, 'sc-wall'), h.rect(19.94, z0, 20.26, z0 + 2.05, 'cat-public'), h.rect(east - 0.16, z0, east + 0.16, z0 + 2.05, 'cat-hall'));
  else o.push(h.rect(east - 0.15, mid - 0.3, east + 0.15, zc, 'sc-wall'), ...[19.1, 22.1].map(x => h.rect(x - 0.15, z0, x + 0.15, mid - 0.3, 'sc-wall') + h.rect(x - 0.16, z0, x + 0.16, z0 + 2.05, 'cat-public')));
  o.push(h.rect(wx - 0.17, wn.z0, wx + 0.17, wn.z1, 'pl-floor'), h.line(wx, wn.z0, wx, wn.z1, 'sc-glass'));
  o.push(h.rect(27.4, z0, 27.7, zc, 'pl-floor'), h.line(27.55, z0 + 0.2, 27.55, zc, 'sc-glass'));
  o.push(studioEW(h, st, true));
  // 사람: 로비·포이어, 위층 창가
  o.push(figure(h, one ? 22.2 : 23.2, z0, { sw: 2 }), figure(h, one ? 23.4 : 24.3, z0, { sw: 2 }), figure(h, 25.6, z0, { dir: 1, sw: 2 }), one ? '' : figure(h, 18.2, z0, { sw: 2 }));
  o.push(one ? figure(h, 20.9, mid, { sw: 2 }) + figure(h, 22.4, mid, { sw: 2 }) : figure(h, 18.3, mid, { seated: 1, sw: 2 }) + figure(h, 19.6, mid, { seated: 1, sw: 2 }) + figure(h, 22.6, mid, { seated: 1, dir: 1, sw: 2 }));
  // 치수와 설명
  // 무대 높이: 치수선은 무대 앞끝 옆에, 글자는 무대 단면 위에 가로로 쓴다 (세로 글자는 1m 안에 들어가지 않는다)
  o.push(h.line(10.0, z0, 10.0, st.stageZ, 'sc-dim'), h.line(9.75, z0, 10.25, z0, 'sc-dim'), h.line(9.6, st.stageZ, 10.25, st.stageZ, 'sc-dim'));
  o.push(h.text(9.3, one ? z0 + 0.37 : st.stageZ - 0.5, `무대 높이 ${(st.stageZ - z0).toFixed(1)}m`, 'pl-tw', 'end'));
  o.push(vdim(h, 10.8, z0, st.zTop, `스튜디오 높이 ${(st.zTop - z0).toFixed(1)}m`));
  // 사람 크기 기준: 선 사람 1.7m, 앉은 사람 머리끝 1.3m
  o.push(vdim(h, 26.6, z0, z0 + 1.7, '키 1.7m'));
  o.push(h.text(11.0, z0 - 0.78, `앉은 사람 머리끝 1.3m · 선 사람 1.7m · 무대 바닥 ${(st.stageZ - z0).toFixed(1)}m`, 'sc-ts sc-halo', 'start'));
  o.push(lab(7.3, st.gridZ + 0.22, `조명 그리드 · 무대에서 ${(st.gridZ - st.stageZ).toFixed(1)}m`, 'sc-ts sc-halo'), lab(12.7, st.girderZ + 0.3, st.key === 's1' ? `철골 트러스 큰보 춤 ${GIRDER.d2}m · 12.5m 경간` : '철골 큰보 H-900 · 12.5m 경간', 'sc-ts sc-halo'));
  o.push(lab(6.6, Math.min(st.led.z1 + 0.18, st.gridZ - 1.05), `LED 월 ${(st.led.y1 - st.led.y0).toFixed(1)} × ${(st.led.z1 - st.led.z0).toFixed(1)}m`, 'sc-ts sc-halo'));
  if (one) {
    o.push(lab(14.2, 6.1, `시선 여유(C값) 모든 줄 ${SIGHT.s1min.toFixed(2)}m 이상`, 'sc-ts sc-red sc-halo'), lab(14.2, 5.65, `단 높이 ${SIGHT.s1riseMin.toFixed(2)} → ${SIGHT.s1riseMax.toFixed(2)}m, 뒤로 갈수록 높아진다`, 'sc-ts sc-halo'));
    o.push(lab(18.7, 5.25, `뒷단 +${SIGHT.s1top.toFixed(2)}m · 뒤 통로`, 'sc-ts sc-halo'), lab(14.6, 0.25, '진입로 (EL 0)', 'sc-ts sc-halo'));
  } else {
    o.push(lab(13.9, z0 + 4.25, `맨 뒷줄 시선: 무대 바닥 ＋${SIGHT.s2straight.toFixed(2)}m부터 보임`, 'sc-ts sc-red sc-halo'), lab(13.9, z0 + 3.85, `좌석을 엇갈리면 ＋${SIGHT.s2stagger.toFixed(2)}m부터`, 'sc-ts sc-halo'), lab(7.1, z0 + 0.18, '무대 밑 의자 수납', 'pl-tw sc-sm'));
  }
  return `<svg viewBox="0 0 ${f(W)} ${f(H)}" role="img" aria-label="${st.name} 확대 단면도">${o.join('')}</svg>`;
}

// 무대 확대 평면: 15명이 앉는 세트
export function stagePlanSVG(key) {
  const st = STUDIOS[key], [a, , c] = st.stage, K = 36, x0 = 3.7, x1 = 13.0, y0 = a[1] - 0.9, y1 = c[1] + 0.7;
  const h = mk(K, x0, y1), o = [DEFS], set = stageSet(st);
  o.push(h.rect(a[0], a[1], st.box[2][0], c[1], 'hp-room'));
  o.push(studioBits(h, st, true));
  o.push(h.line(a[0], st.yIn, 13, st.yIn, 'pl-rail'), h.line(a[0], c[1], 13, c[1], 'pl-outl'));   // 무대 높이의 신촌로 쪽은 막힌 이중벽
  (key === 's1' ? [S1.wing.door, S1.exitN] : S2.stageDoors).forEach(d => o.push(door(h, d)));
  o.push(h.vtext(5.55, (a[1] + c[1]) / 2, `무대 ${(c[0] - a[0]).toFixed(1)} × ${(c[1] - a[1]).toFixed(1)}m · 높이 +${(st.stageZ - st.z0).toFixed(1)}m`, 'pl-tw'));
  o.push(h.text(11.6, set.cy + 0.1, '객석 →', 'pl-ts pl-halo'));
  o.push(key === 's1' ? h.text(7.6, a[1] - 0.5, '후면 통로 · 무대 높이 대기 자리', 'pl-tx') : h.vtext(4.2, 19.0, '조정실') + h.text(5.6, a[1] - 0.5, '복도 · 무대 문', 'pl-tx'));
  return `<svg viewBox="0 0 ${f((x1 - x0) * K)} ${f((y1 - y0) * K)}" role="img" aria-label="${st.name} 무대 평면">${o.join('')}</svg>`;
}

// ── 입면 ────────────────────────────────────────────────────
// 신촌로 쪽 입면도. 북쪽에서 남쪽을 보므로 동쪽이 왼쪽이다. 프레임과 띠의 높이는 data.js의 FACADE와 띠창 값에서 읽는다.
export function elevationSVG() {
  const K = 14, zT = SEC_TOP, zB = -2.2, u0 = -3.2, u1 = 31.6, padR = 96;
  const h = mk(K, u0, zT), X = x => 28.7 - x, o = [];
  const W = (u1 - u0) * K + padR, H = (zT - zB) * K;
  const r = (x0, z0, x1, z1, cls) => h.rect(X(x0), z0, X(x1), z1, cls);
  const ln = (x0, z0, x1, z1, cls) => h.line(X(x0), z0, X(x1), z1, cls);
  const tx = (x, z, s, cls) => h.text(X(x), z, s, cls);
  const F = FACADE, wa = S1.winN, wb = S2.winN, T = F.frameT, [c0, c1] = F.crown, lob = F.bands[0][0];
  const pw = 3 * K, cw = 2 * K, ph = f(1.2 * K), ox = f(h.sx(X(27.7)) % pw), oy = f(h.sy(0) % (1.2 * K));
  o.push(DEFS, `<defs>
  <pattern id="clad" width="${pw}" height="${ph}" patternUnits="userSpaceOnUse" patternTransform="translate(${ox},${oy})"><rect width="${pw}" height="${ph}" class="el-cladf"/><path d="M0,0H${pw}M0,0V${ph}" class="el-joint"/></pattern>
  <pattern id="conc" width="${cw}" height="${ph}" patternUnits="userSpaceOnUse" patternTransform="translate(${ox},${oy})"><rect width="${cw}" height="${ph}" class="el-concf"/><path d="M0,0H${cw}M0,0V${ph}" class="el-cjoint"/><circle cx="${f(0.4 * K)}" cy="${f(0.6 * K)}" r="0.9" class="el-tie"/><circle cx="${f(1.6 * K)}" cy="${f(0.6 * K)}" r="0.9" class="el-tie"/></pattern>
  <linearGradient id="ledg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2a1160"/><stop offset="0.5" stop-color="#b01a5c"/><stop offset="1" stop-color="#123c80"/></linearGradient>
</defs>`);
  o.push(h.poly([[u0, 0], [u1, 0], [u1, zB], [u0, zB]], 'sc-earth'));
  // 옥탑 (뒤쪽)
  o.push(r(12.3, FR, 20.0, FR + 3.0, 'sc-room cat-mech sc-far'), r(20.3, FR, 27.4, FR + 3.6, 'sc-room cat-core sc-far'));
  // 지상 4~6층: 4.0m 물러난 유리벽과 층 띠, 테라스 난간, 7층을 받치는 기둥
  o.push(r(1, F4, 20.1, c0 - T, 'el-glassd el-far'));
  [EL['5F'], EL['6F']].forEach(e => o.push(r(1, e - 0.4, 20.1, e + 0.12, 'el-clad el-far')));
  o.push(ln(1, F4 + 1.15, 20.1, F4 + 1.15, 'el-mull'));
  [[4.29, 4.91], [8.94, 9.56], [15.64, 16.26], [1, 1.31]].forEach(([a, b]) => o.push(r(a, F4, b, c0 - T, 'el-col')));
  // 북서 모퉁이 (3m 물러난 벽): 아래는 차량 진입, 위는 패널
  o.push(r(1, 0, 4.6, 3.4, 'el-void'), r(1, 3.4, 4.6, F4, 'el-clad'), r(1.5, EL['2F'] + 1.1, 4.1, EL['2F'] + 2.9, 'el-glassd'), r(1.5, EL['3F'] + 0.9, 4.1, EL['3F'] + 2.7, 'el-glassd'));
  o.push(r(1, F7 - 0.4, 4.6, FR, 'el-clad'), r(1, F7 + 0.9, 4.6, F7 + 2.9, 'el-glassd'));
  // 파라펫
  o.push(r(1, FR, 27.7, FR + 1.1, 'el-clad'));
  // 기단: 노출 콘크리트 (랜턴과 화장실 띠), 그 위 패널. 랜턴 비상구는 밖에서 열리지 않는다
  o.push(r(4.6, 0, 20.1, F.plinth, 'el-conc'), r(17.1, F.plinth, 20.1, F4, 'el-clad'), r(S1.exitN[0], 0, S1.exitN[2], 2.3, 'el-door'));
  // 모퉁이 탑: 로비 유리와 주 출입구, 위는 창 띠와 패널 띠
  o.push(r(20.1, 0, 21.05, lob, 'el-conc'), r(21.05, 0, 23.05, 0.9, 'el-conc'), r(21.05, 0.9, 23.05, lob, 'el-glass'), r(23.05, 0, 27.7, lob, 'el-glass'));   // x 20.1~21.05는 여자 화장실 앞이라 막힌 벽
  o.push(r(23.05, 0, 23.57, lob, 'el-conc'), r(27.18, 0, 27.7, lob, 'el-conc'));
  [24.77, 25.98].forEach(x => o.push(ln(x, 0, x, lob, 'el-mull')));
  o.push(r(20.1, lob, 27.7, c0 - T, 'el-glassd'));
  [21.575, 24.21, 25.375, 26.54].forEach(x => o.push(ln(x, lob, x, c0 - T, 'el-mull')));
  F.bands.forEach(([s0, s1]) => o.push(r(20.1, s0, 27.7, s1, 'el-clad')));
  o.push(ln(23.05, 0, 23.05, FR + 1.1, 'el-edge'), ln(23.2, F.bands[0][1], 23.2, c0 - T, 'el-onair'));
  // 전광 띠와 주 출입구 캐노피
  o.push(r(4.6, F.ticker[0], 27.7, F.ticker[1], 'el-tick'), tx(13, F.ticker[0] + 0.18, '● ON AIR · 공개방송 진행 중 · LIVE STAGE', 'el-tk'), r(23.8, 3.3, 28.7, 3.48, 'el-frame'));
  // 랜턴 액자: 흰 프레임 안에 띠창 두 줄, 그 사이 스팬드럴 유리와 LED 미디어 월
  o.push(r(4.6 - T, F.plinth, 17.1 + T, wb.z1 + T, 'el-frame'));
  o.push(r(4.6, wa.z0, 17.1, wa.z1, 'el-glass'), r(4.6, wa.z1, 17.1, wb.z0, 'el-span'), r(4.6, wb.z0, 17.1, wb.z1, 'el-glass'));
  for (let i = 1; i < 8; i++) o.push(ln(4.6 + 12.5 * i / 8, wa.z0, 4.6 + 12.5 * i / 8, wb.z1, 'el-mull'));
  o.push(r(F.led.x0, F.led.z0, F.led.x1, F.led.z1, 'el-led'));
  F.louvers.lantern.forEach(e => o.push(ln(4.6, e, 17.1, e, 'el-louv')));
  o.push(r(4.6, wa.z0, 17.1, wb.z1, 'el-onair'));
  // 7층 액자: 신촌로에서 모퉁이를 돌아 동쪽까지 감싼다
  o.push(r(4.6, c1 + T, 27.7, FR, 'el-clad'), r(4.6 - T, c0 - T, 27.7 + F.frameD, c1 + T, 'el-frame'), r(4.6, c0, 27.7, c1, 'el-glass'));
  for (let i = 1; i < 12; i++) o.push(ln(4.6 + 18.45 * i / 12, c0, 4.6 + 18.45 * i / 12, c1, 'el-mull'));
  [24.21, 25.375, 26.54].forEach(x => o.push(ln(x, c0, x, c1, 'el-mull')));
  o.push(ln(4.6, c0 + 1.1, 27.7, c0 + 1.1, 'el-mull'), ln(23.05, c0 - T, 23.05, c1 + T, 'el-fold'));
  F.louvers.crown.forEach(e => o.push(ln(4.6, e, 27.7, e, 'el-louv')));
  o.push(r(10.147, c0, 18.552, c1, 'el-clad'));   // 방송장비 기계실 앞은 창 없이 막은 벽
  // 사람 (키 1.7m)
  [6.2, 7.3, 8.1, 12.6, 13.4, 14.6, 19.2, 25.0, 26.1].forEach((x, i) => o.push(figure(h, X(x), 0, { dir: i % 2 ? 1 : -1 })));
  // 이름표
  o.push(
    tx(10.85, wb.z1 + 0.24, '랜턴 액자 · 흰 프레임 (공연)', 'el-td'), tx(15.2, c1 + 0.24, '7층 액자 · 흰 프레임 (라디오)', 'el-td'), tx(10.85, F.plinth + 0.24, '아래 부재 = 0.9m 내민 차양', 'el-td'),
    tx(10.85, wb.z0 + 1.0, `스튜디오 2 띠창 12.5 × ${f(wb.z1 - wb.z0)}m`, 'el-td'), tx(10.85, wa.z0 + 0.75, `스튜디오 1 띠창 12.5 × ${f(wa.z1 - wa.z0)}m`, 'el-td'),
    tx(10.85, F.led.z0 + 1.6, 'LED 미디어 월 9.5 × 3.6m', 'el-tw el-tb'), tx(10.85, wa.z1 + 0.55, '스팬드럴 유리 · 뒤는 막힌 벽', 'el-tw'),
    tx(13.6, 2.3, '노출 콘크리트 기단', 'el-td'), tx(13.5, FR + 0.38, '짙은 금속 패널 3.0 × 1.2m', 'el-tw'),
    tx(10.6, EL['5F'] + 1.5, '4~6층 유리벽 (4.0m 물러남)', 'el-tw'), tx(10.6, F4 + 1.5, '4층 테라스', 'el-tw'),
    tx(22.05, 2.3, '로비', 'el-td'), tx(25.4, 1.5, '주 출입구', 'el-td'), tx(2.8, 1.4, '차량 진입', 'el-tw'), tx(19.05, F.louvers.lantern[1] - 0.15, '루버 ▸', 'el-tw'),
    tx(23.9, (F.bands[0][1] + F.bands[1][0]) / 2 - 0.2, '방문객 층', 'el-tw'), tx(23.9, (F.bands[4][1] + F.bands[5][0]) / 2 - 0.2, '사무실', 'el-tw'), tx(15.2, c0 + 0.4, '라디오 스튜디오 · 기계실(벽) · 라디오 스튜디오', 'el-td'),
  );
  // 치수와 층 높이
  o.push(vdim(h, X(1) + 1.2, F.plinth, wb.z1 + T, `랜턴 액자 ${f(wb.z1 + T - F.plinth)}m`), vdim(h, X(1) + 2.5, 0, FR + 1.1, `파라펫 윗선 ${(FR + 1.1).toFixed(1)}m (신촌로 EL 0 기준)`));
  LEVELS.filter(lv => lv.el >= 0).forEach(lv => {
    const y = h.sy(lv.el);
    o.push(`<line x1="${f(W - padR + 4)}" y1="${f(y)}" x2="${f(W - 8)}" y2="${f(y)}" class="sc-el"/>`);
    o.push(`<text x="${f(W - padR + 10)}" y="${f(y - 4)}" class="sc-t">${lv.id}</text><text x="${f(W - padR + 38)}" y="${f(y - 4)}" class="sc-d">EL +${lv.el.toFixed(1)}</text>`);
  });
  o.push(tx(30.2, 1.0, '동쪽 도로', 'sc-ts'), tx(-0.7, 1.0, '인접 대지', 'sc-ts'), tx(14, -1.3, '신촌로 보도 EL 0', 'sc-ts'));
  return `<svg viewBox="0 0 ${f(W)} ${f(H)}" role="img" aria-label="신촌로 쪽 입면도">${o.join('')}</svg>`;
}

// 배면도(남쪽)와 동·서 측면도. 창은 WINDOWS의 외벽 창, 층 높이는 LEVELS에서 읽는다 (개략 입면)
export function sideElevationSVG(kind) {
  const K = 14, zT = SEC_TOP, zB = -2.2, u0 = -3.2, u1 = 31.6, padR = 96;
  const h = mk(K, u0, zT), o = [], F = FACADE, T = F.frameT, [c0, c1] = F.crown;
  const W = (u1 - u0) * K + padR, H = (zT - zB) * K;
  const U = kind === 'S' ? v => v : kind === 'E' ? v => v : v => 29.7 - v;   // 남: x 그대로(왼쪽이 서쪽). 동: y 그대로(오른쪽이 신촌로). 서: 왼쪽이 신촌로
  const r = (a, z0, b, z1, cls) => h.rect(Math.min(U(a), U(b)), z0, Math.max(U(a), U(b)), z1, cls);
  const ln = (a, z0, b, z1, cls) => h.line(U(a), z0, U(b), z1, cls);
  const tx = (a, z, t, cls) => h.text(U(a), z, t, cls);
  const up = LEVELS.filter(l => l.h && l.el >= 9), win = (l, a, b, lo, hi, cls = 'el-glass') => r(a, l.el + lo, b, l.el + Math.min(hi, l.h - 0.9), cls);
  const floors = (a, b) => LEVELS.filter(l => l.el > 5.5).forEach(l => o.push(ln(a, l.el, b, l.el, 'el-mull')));
  let ground, title, minEl = 0;
  if (kind === 'S') {
    minEl = 5.5; title = '배면도 (남쪽)';
    o.push(r(12.3, FR, 20.0, FR + 3.0, 'sc-room cat-mech'), r(20.3, FR, 27.4, FR + 3.6, 'sc-room cat-core'), r(19.4, FR + 3.0, 19.9, FR + 4.2, 'el-col'));
    o.push(r(1, 5.5, 27.7, 9.0, 'el-conc'), r(1, 9.0, 27.7, FR + 1.1, 'el-clad'));
    o.push(r(1 - 0.3, 9.0 - 0.3, 11.6 + 0.3, F4 + 0.3, 'el-frame'), r(1, 9.0, 11.6, F4, 'el-clad'));           // 2·3층 내민 부분과 작은 액자
    up.forEach(l => { o.push(win(l, 1.3, 11.3, 0.9, 2.9)); o.push(win(l, 12.5, 14.7, 1.0, 2.6, 'el-glassd')); });   // 남쪽 창, 비상계단 창
    o.push(r(4.6, F4 + 0.9, 7.8, F4 + 2.9, 'el-glassd'));                                                       // 4층 샤워실(남)은 불투명 유리
    o.push(r(1.5, 6.4, 4.4, 8.0, 'el-glass'), r(5.3, 6.4, 10.1, 8.0, 'el-glass'));                             // 1층 방재·감시실, 관리 사무소 창
    [[10.5, 11.5], [18.2, 19.5], [21.6, 23.4]].forEach(([a, b]) => o.push(r(a, 5.5, b, 7.7, 'el-door')));       // 피난 통로 문, 직원 출입문, 직원 홀 문
    o.push(r(17.8, 7.9, 23.8, 8.05, 'el-frame'));                                                               // 출입문 위 캐노피
    floors(1, 27.7);
    [15.1, 20.1].forEach(x => o.push(ln(x, 9.0, x, FR, 'el-mull')));
    o.push(tx(6.3, F4 - 0.7, '2·3층 내민 부분 (1.22m) · 작은 액자', 'el-tw'), tx(6.3, EL['6F'] + 3.3, '4~7층 남쪽 창', 'el-tw'), tx(13.6, EL['5F'] + 3.2, '비상계단', 'el-tw'),
      tx(17.6, EL['5F'] + 1.6, '샤프트 띠 (막힌 벽)', 'el-tw'), tx(23.9, EL['5F'] + 1.6, '코어 (막힌 벽)', 'el-tw'), tx(16.1, FR + 1.9, '공조기 방음 스크린', 'el-tw'), tx(23.9, FR + 2.2, '옥탑', 'el-tw'),
      tx(19.65, FR + 4.5, '주방 배기', 'el-tw'), tx(15.1, 6.5, '노출 콘크리트 기단', 'el-td'), tx(11, 8.3, '피난 통로 문', 'el-td'), tx(20.8, 8.4, '직원·출연자 출입', 'el-td'));
    [3, 8.2, 14.2, 25.4].forEach((x, i) => o.push(figure(h, U(x), 5.5, { dir: i % 2 ? 1 : -1 })));
    ground = [[u0, 5.5], [u1, 5.5], [u1, zB], [u0, zB]];
    o.push(tx(-1.2, 6.3, '인접 대지', 'sc-ts'), tx(29.8, 6.3, '동쪽 도로', 'sc-ts'), tx(8, 4.6, '뒷마당 · 남쪽 도로 EL +5.5', 'sc-ts'));
  } else if (kind === 'E') {
    title = '동측면도';
    o.push(r(9.4, FR, 15.0, FR + 3.6, 'sc-room cat-core'));
    o.push(r(9.1, 0, 15.1, FR + 1.1, 'el-clad'), r(15.1, 0, 27.6, c0 - T, 'el-glass'));
    F.bands.forEach(([a, b]) => o.push(r(15.1, a, 27.6, b, 'el-clad')));
    up.forEach(l => o.push(win(l, 10.0, 14.2, 1.0, 2.6, 'el-glassd')));                                         // 공용 계단 창
    o.push(r(15.1, c1 + T, 27.6, FR + 1.1, 'el-clad'), r(15.1, c0 - T, 27.6 + F.frameD, c1 + T, 'el-frame'), r(15.1 + 0.3, c0, 20.0, c1, 'el-clad'), r(20.0, c0, 27.6, c1, 'el-glass'));
    [19.6, 23.45].forEach(y => o.push(ln(y, 0, y, c0 - T, y === 23.45 ? 'el-fold' : 'el-mull')));
    o.push(ln(23.45, c0 - T, 23.45, c1 + T, 'el-fold'));
    o.push(r(24.6, 0, 26.6, 2.3, 'el-door'));                                                                   // 모퉁이 주 출입구 (사선 벽)
    floors(9.1, 27.6);
    o.push(tx(12.1, EL['5F'] + 3.2, '공용 계단 창', 'el-tw'), tx(12.1, EL['3F'] + 1.6, '코어 (패널)', 'el-tw'), tx(21.3, (F.bands[1][1] + F.bands[2][0]) / 2 - 0.2, '모퉁이 탑 · 유리와 패널 띠', 'el-td'),
      tx(23.6, c0 + 1.3, '7층 액자가 모퉁이를 돈다', 'el-td'), tx(25.5, 13.5, '사선 벽 ▸', 'el-td'), tx(12.2, FR + 2.2, '옥탑', 'el-tw'), tx(25.6, 2.8, '주 출입구', 'el-td'));
    ground = [[u0, 5.5], [5.4, 5.5], [23.9, 1], [27.6, 0], [u1, 0], [u1, zB], [u0, zB]];
    [7, 17, 29.5].forEach((y, i) => o.push(figure(h, U(y), y < 5.4 ? 5.5 : y > 27.6 ? 0 : 5.5 - 4.5 * (y - 5.4) / 18.5, { dir: i % 2 ? 1 : -1 })));
    o.push(tx(2.5, 6.3, '남쪽 도로 EL +5.5', 'sc-ts'), tx(5, 2.6, '동쪽 도로 (신촌로 쪽으로 내려감)', 'sc-ts'), tx(29.9, 2.4, '신촌로 EL 0', 'sc-ts'));
  } else {
    title = '서측면도';
    o.push(r(NOTCH, 0, 27.6, F4, 'el-clad el-far'), r(NOTCH, 0, 27.6, 3.4, 'el-void'), r(NOTCH, F7 - 0.4, 27.6, FR + 1.1, 'el-clad el-far'));   // 3.6m 물러난 북서 모퉁이 (뒤쪽)
    o.push(ln(REC, F4 + 1.1, 27.6, F4 + 1.1, 'el-mull'), ln(27.6, F4, 27.6, F4 + 1.1, 'el-mull'));   // 4층 테라스 난간
    o.push(r(9.1, 0, NOTCH, FR + 1.1, 'el-clad'), r(BAY, 9.0, 9.1, F4, 'el-clad'), r(BAY - 0.3, 9.0 - 0.3, BAY, F4 + 0.3, 'el-frame'));
    o.push(r(NOTCH, c0 - T, 27.6 + 0.3, c1 + T, 'el-frame'), r(NOTCH, c0, 27.6, c1, 'el-clad el-far'));
    floors(9.1, NOTCH);
    o.push(tx(16.8, EL['4F'] + 1.6, '창 없는 서쪽 외벽 = 전단벽 (지하 4층 ~ 7층)', 'el-tw'), tx(26.1, EL['5F'] + 1.6, '4~6층 물러남', 'el-tw'), tx(26.1, 2.5, '차량 진입 (북쪽)', 'el-tw'),
      tx(5.3, EL['3F'] - 0.6, '내민 부분', 'el-tw'), tx(26.1, c0 + 1.3, '7층 액자', 'el-td'));
    ground = [[u0, 0], [29.7 - 27.6, 0], [29.7 - 9.1, 5.5], [u1, 5.5], [u1, zB], [u0, zB]].map(([u, z]) => [29.7 - u, z]);
    o.push(tx(29.3, 1.0, '신촌로 EL 0', 'sc-ts'), tx(16, -0.55, '인접 대지 (지면 높이는 추정, 북쪽으로 내려감)', 'sc-ts'), tx(4.5, 6.3, '남쪽 도로 EL +5.5', 'sc-ts'));
  }
  o.push(h.poly(ground.map(([a, z]) => [kind === 'W' ? U(a) : a, z]), 'sc-earth'));
  LEVELS.filter(lv => lv.el >= minEl).forEach(lv => {
    const y = h.sy(lv.el);
    o.push(`<line x1="${f(W - padR + 4)}" y1="${f(y)}" x2="${f(W - 8)}" y2="${f(y)}" class="sc-el"/>`);
    o.push(`<text x="${f(W - padR + 10)}" y="${f(y - 4)}" class="sc-t">${lv.id}</text><text x="${f(W - padR + 38)}" y="${f(y - 4)}" class="sc-d">EL +${lv.el.toFixed(1)}</text>`);
  });
  return `<svg viewBox="0 0 ${f(W)} ${f(H)}" role="img" aria-label="${title}">${o.join('')}</svg>`;
}
