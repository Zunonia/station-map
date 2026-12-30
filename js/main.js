// main.js — 화면 연결. 도면과 표는 3D가 실패해도 그려진다.
import { planSVG, sectionSVG, sectionNSSVG, studioSectionSVG, stagePlanSVG, elevationSVG, sideElevationSVG } from './plans.js';
import { LEVELS, SEATS, level } from './data.js';
import { planInfo, tableRows, elTxt } from './tables.js';

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const press = (group, btn) => $$(`${group} button`).forEach(b => b.setAttribute('aria-pressed', b === btn ? 'true' : 'false'));

let viewer = null;
const ui = { view: 'aerial', floor: null, plan: 'B1', labels: true, neighbors: true, s2mode: 'seat' };

const CAPTION = {
  aerial: '북동쪽 교차로 위에서 본 전경. 짙은 금속 패널 몸체에 흰 액자 둘을 얹었습니다. 아래 액자가 스튜디오 1과 2를 쌓은 랜턴이고, 위 액자가 모퉁이를 돌아 감싸는 7층 라디오 층입니다. 땅에 닿는 층은 노출 콘크리트 기단입니다.',
  street: '신촌로 건너편 보도, 눈높이 1.7m. 흰 액자 안의 아래 띠창이 스튜디오 1, 위 띠창이 스튜디오 2이고 그 사이가 LED 미디어 월입니다. 액자 안쪽 붉은 선은 녹화 중에 켜집니다. 밤으로 바꿔 보세요.',
  s1: `스튜디오 1 맨 뒷단 뒤 통로(+3.0m)에서 본 무대. 8단 ${SEATS.s1}석이 발아래로 내려갑니다. 높이 1.0m 무대의 반원 세트에 출연자 15명이 앉아 있습니다. 오른쪽 위 띠창 너머가 신촌로입니다.`,
  walk: '건물 걷기. 지하 1층 로비에서 시작합니다. 화면을 끌어 둘러보고 바닥을 누르면 걸어갑니다.',
  walk1: '스튜디오 1 걷기. 사람 눈높이 1.6m에서 빈 스튜디오를 걸어 다닙니다. 화면을 끌면 둘러보고, 바닥을 누르면 그 자리로 걸어갑니다. 방향키나 W·A·S·D, 마우스 휠로도 움직입니다.',
  walk2: '스튜디오 2 걷기. 사람 눈높이 1.6m에서 빈 스튜디오를 걸어 다닙니다. 화면을 끌면 둘러보고, 바닥을 누르면 그 자리로 걸어갑니다. 아래 단추로 좌석과 스탠딩 배치를 바꿉니다.',
  s2: '스튜디오 2 맨 뒷줄에서 본 무대. 평바닥에서 높이 1.2m 무대를 올려다봅니다. 아래 단추로 스탠딩 배치로 바꿉니다.',
  section: '남쪽에서 본 동서 단면. 왼쪽 위 막대로 자르는 위치를 남북으로 옮깁니다. 두 스튜디오가 위아래로 쌓인 모습이 보입니다.',
  explode: '층을 4.4m씩 띄운 분해도. 벽은 1.2m 높이에서 잘랐습니다.',
};
const S2DESC = {
  seat: `좌석 ${SEATS.s2}석. 평바닥에 의자를 놓고 높이 1.2m 무대를 올려다봅니다.`,
  stand: '스탠딩 약 190명. 의자를 무대 밑 수납 공간에 넣은 배치입니다.',
};

// 걷기 보기: 지금 위치와, 가까이 있는 승강기·계단의 층 단추
const isWalk = () => ui.view === 'walk' || ui.view === 'walk1' || ui.view === 'walk2';
const LIFT_NAME = { lift: '직원 · 출연자 승강기', vlift: '방문객 승강기', stair: '공용 계단', stair2: '비상계단' };
function onWalk(w) { ui.walk = w; hud(); }
function liftbar() {
  const el = $('#liftbar'), n = isWalk() && ui.walk && ui.walk.near;
  el.classList.toggle('on', !!n);
  if (!n) return;
  const sig = n.kind + n.levels.join() + ui.walk.lv;
  if (el.dataset.sig === sig) return;
  el.dataset.sig = sig;
  const lift = n.kind === 'lift' || n.kind === 'vlift', here = ui.walk.lv;
  const list = lift ? [...n.levels].reverse() : [...n.levels].reverse();
  el.innerHTML = `<strong>${LIFT_NAME[n.kind]}</strong><span>${lift ? '갈 층을 누르세요' : '한 층씩 오르내립니다'}</span>` +
    list.map(id => `<button data-ride="${id}"${id === here ? ' disabled' : ''}>${lift ? id : (LEVELS.findIndex(l => l.id === id) > LEVELS.findIndex(l => l.id === here) ? '▲ ' : '▼ ') + id}</button>`).join('');
}
function hud() {
  if (ui.view === 'floor') {
    const lv = level(ui.floor);
    $('#hud').textContent = `${lv.name} · ${elTxt(lv)} · ${lv.sub}. 벽을 1.2m에서 자른 모습입니다.`;
  } else if (isWalk() && ui.walk) $('#hud').textContent = `지금 위치: ${ui.walk.level}${ui.walk.room ? ' · ' + ui.walk.room : ''}. 화면을 끌어 둘러보고 바닥을 누르면 걸어갑니다. 벽은 지나갈 수 없고 문으로만 다닙니다. 승강기나 계단 앞에 서면 오른쪽 위에 층 단추가 나옵니다.`;
  else $('#hud').textContent = CAPTION[ui.view];
  $('#gl').parentElement.classList.toggle('walking', isWalk());
  liftbar();
  $('#secctl').classList.toggle('on', ui.view === 'section');
  $('#walkbar').classList.toggle('on', ui.view === 'walk1' || ui.view === 'walk2');
}

function setView(v) {
  ui.view = v; ui.floor = null;
  press('#views', $(`#views [data-view="${v}"]`));
  press('#floors', null);
  viewer?.setView(v);
  hud();
}
function setFloor(id) {
  if (ui.floor === id) return setView('aerial');
  ui.view = 'floor'; ui.floor = id;
  press('#views', null);
  press('#floors', $(`#floors [data-floor="${id}"]`));
  viewer?.setFloor(id);
  setPlan(id);
  hud();
}

// ── 평면도 ──────────────────────────────────────────────────
function setPlan(id) {
  ui.plan = id;
  const { lv, meta, legend, flowkey, rooms } = planInfo(id);
  press('#ptabs', $(`#ptabs [data-plan="${id}"]`));
  $('#plan').innerHTML = planSVG(id);
  $('#ptitle').textContent = `${lv.name} 평면도`;
  $('#pmeta').textContent = meta;
  $('#psub').textContent = lv.sub;
  $('#proomsT').textContent = `${lv.name} 실 목록`;
  $('#legend').innerHTML = legend;
  $('#flowkey').innerHTML = flowkey;
  $('#rooms tbody').innerHTML = rooms;
}

// ── 설명 레이어 (왼쪽에서 펼친다, 처음에는 닫혀 있다) ──────────
const BOARDS = [['model', 'p-concept'], ['plans', 'p-plans'], ['section', 'p-section'], ['studio1', 'p-s1'], ['studio2', 'p-s2']];
const layer = { id: null };
function syncLayer() {
  const open = document.body.classList.contains('ly-open');
  $$('[data-layer]').forEach(b => {
    const on = open && (b.dataset.layer === layer.id || (b.dataset.layer === 'auto' && BOARDS.some(x => x[1] === layer.id)));
    if (b.hasAttribute('aria-expanded')) b.setAttribute('aria-expanded', String(on));
    if (b.hasAttribute('aria-pressed')) b.setAttribute('aria-pressed', String(b.dataset.layer === layer.id));
  });
}
function setWide(on) {
  document.body.classList.toggle('ly-wide', on);
  $('#lywide').textContent = on ? '좁게' : '넓게';
  $('#lywide').setAttribute('aria-pressed', String(on));
}
function closeLayer() { document.body.classList.remove('ly-open'); syncLayer(); }
function openLayer(id) {
  const p = document.getElementById(id);
  if (!p) return;
  $$('#layer .panel').forEach(x => { x.hidden = x !== p; });
  layer.id = id;
  $('#lytitle').textContent = p.dataset.title;
  setWide(p.hasAttribute('data-wide'));
  document.body.classList.add('ly-open');
  $('#lybody').scrollTop = 0;
  syncLayer();
}
// 지금 화면에 걸친 도면의 설명
function boardInView() {
  const mid = innerHeight * 0.4;
  let cur = BOARDS[0][1];
  BOARDS.forEach(([sid, pid]) => { const el = document.getElementById(sid); if (el && el.getBoundingClientRect().top <= mid) cur = pid; });
  return cur;
}
function wireLayer() {
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-layer]');
    if (!b) return;
    const id = b.dataset.layer === 'auto' ? boardInView() : b.dataset.layer;
    const open = document.body.classList.contains('ly-open');
    if (open && layer.id === id && !b.closest('#lynav')) closeLayer();
    else openLayer(id);
  });
  $('#lyclose').addEventListener('click', closeLayer);
  $('#lywide').addEventListener('click', () => setWide(!document.body.classList.contains('ly-wide')));
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && document.body.classList.contains('ly-open')) closeLayer(); });
}

// ── 표와 도면 채우기 ────────────────────────────────────────
function build() {
  const order = [...LEVELS].reverse();
  $('#floors').innerHTML = order.map(l => `<button data-floor="${l.id}" aria-pressed="false" title="${l.name}">${l.id}</button>`).join('');
  $('#ptabs').innerHTML = order.map(l => `<button data-plan="${l.id}" aria-pressed="false">${l.id}</button>`).join('');
  $('#secEW').innerHTML = sectionSVG();
  $('#secNS').innerHTML = sectionNSSVG();
  $('#elevN').innerHTML = elevationSVG();
  $('#elevS').innerHTML = sideElevationSVG('S'); $('#elevE').innerHTML = sideElevationSVG('E'); $('#elevW').innerHTML = sideElevationSVG('W');
  ['s1', 's2'].forEach(k => {
    $(`#${k}sec`).innerHTML = studioSectionSVG(k);
    $(`#${k}plan`).innerHTML = stagePlanSVG(k);
  });

  const rows = tableRows();
  $('#areas tbody').innerHTML = rows.areas;
  $('#park tbody').innerHTML = rows.park;
  $('#legal tbody').innerHTML = rows.legal;
}

function wire() {
  $('#views').addEventListener('click', e => { const b = e.target.closest('button'); if (b) setView(b.dataset.view); });
  $('#floors').addEventListener('click', e => { const b = e.target.closest('button'); if (b) setFloor(b.dataset.floor); });
  $('#ptabs').addEventListener('click', e => { const b = e.target.closest('button'); if (b) setPlan(b.dataset.plan); });
  $('#tod').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    press('#tod', b);
    viewer?.setNight(b.dataset.night === '1');
  });
  $('#lblbtn').addEventListener('click', e => {
    ui.labels = !ui.labels;
    e.currentTarget.setAttribute('aria-pressed', String(ui.labels));
    e.currentTarget.textContent = ui.labels ? '이름표 끄기' : '이름표 켜기';
    viewer?.setLabels(ui.labels);
  });
  $('#ctxbtn').addEventListener('click', e => {
    ui.neighbors = !ui.neighbors;
    e.currentTarget.setAttribute('aria-pressed', String(ui.neighbors));
    e.currentTarget.textContent = ui.neighbors ? '주변 건물 끄기' : '주변 건물 켜기';
    viewer?.setNeighbors(ui.neighbors);
  });
  $('#s2mode').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    ui.s2mode = b.dataset.mode;
    press('#s2mode', b);
    $('#hdesc').textContent = S2DESC[ui.s2mode];
    viewer?.setS2Mode(ui.s2mode);
    if (ui.view !== 's2' && ui.view !== 'walk2') setView('s2');   // 걷기 중이면 걷던 자리에서 배치만 바꾼다
  });
  $('#secy').addEventListener('input', e => {
    const y = +e.target.value;
    $('#secv').textContent = `${y.toFixed(1)}m`;
    viewer?.setSectionY(y);
  });
  $('#to3d').addEventListener('click', () => {
    if (ui.floor !== ui.plan) setFloor(ui.plan);
    $('#model').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  // 걷기 보기의 자리 단추 (yaw: 서쪽을 볼 때 π/2, 동쪽을 볼 때 −π/2)
  const W = Math.PI / 2;
  const WP = {
    walk1: { rear: { x: 19.45, y: 21.7, yaw: W, pitch: -0.2, up: true }, mid: { x: 14.8, y: 18.0, yaw: 1.14, pitch: -0.06 }, front: { x: 11.3, y: 21.7, yaw: W, pitch: 0.08 }, stage: { x: 7.4, y: 21.35, yaw: -W, pitch: -0.04 } },
    walk2: { rear: { x: 18.3, y: 22.1, yaw: W, pitch: -0.05 }, mid: { x: 14.0, y: 19.0, yaw: 1.13, pitch: 0 }, front: { x: 11.0, y: 22.1, yaw: W, pitch: 0.1 }, stage: { x: 7.4, y: 22.1, yaw: -W, pitch: -0.08 } },
  };
  $$('[data-wp]').forEach(b => b.addEventListener('click', () => viewer?.walkTo({ lv: ui.view === 'walk2' ? '2F' : 'B1', ...(WP[ui.view]?.[b.dataset.wp] || {}) })));
  $('#liftbar').addEventListener('click', e => {
    const b = e.target.closest('[data-ride]');
    if (!b || b.disabled) return;
    const f = $('#fade');
    f.classList.add('on');   // 잠깐 어두워졌다가 도착한 층에서 밝아진다
    setTimeout(() => { viewer?.ride(b.dataset.ride); setTimeout(() => f.classList.remove('on'), 250); }, 320);
  });
  $$('[data-go]').forEach(b => b.addEventListener('click', () => {
    setView(b.dataset.go);
    $('#model').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }));
}

build();
wire();
wireLayer();
setPlan('B1');
$('#hdesc').textContent = S2DESC.seat;
hud();

import('./scene.js')
  .then(m => { viewer = window.onairViewer = m.createViewer($('#gl'), { onWalk }); })   // window.onairViewer: 점검용
  .catch(err => {
    console.error(err);
    $('#gl').innerHTML = '<p class="glfail">3D 모델을 열지 못했습니다. WebGL을 쓸 수 있는 브라우저에서 다시 열어 주세요. 아래 평면도와 단면도는 그대로 볼 수 있습니다.</p>';
  });
