// tables.js — 표와 범례의 HTML. 화면(main.js)과 인쇄용 도면집(print.js)이 함께 쓴다.
import { LEVELS, CATS, TOTALS, SITE_AREA, RAMP, SEATS, floorArea, level } from './data.js';

export const n2 = v => v.toLocaleString('ko-KR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const n1 = v => v.toLocaleString('ko-KR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const pct = v => (v * 100).toFixed(1) + '%';
export const elTxt = lv => `EL ${lv.el > 0 ? '+' : ''}${lv.el.toFixed(1)}`;

// 평면도 동선 범례: [색 변수, 이름]
export const FLOWKEY = {
  B1: [['public', '관객'], ['support', '출연자'], ['control', '장비']],
  '1F': [['support', '직원·출연자']],
  '2F': [['public', '관객'], ['support', '출연자']],
  '3F': [['public', '방문객'], ['control', '어린이집']],
  '7F': [['support', '출연자']],
};

// 평면도 한 장에 딸린 것: 제원, 범례, 동선 범례, 실 목록
export function planInfo(id) {
  const lv = level(id), fa = floorArea(lv);
  const cats = [...new Set(lv.rooms.map(r => r.c))].filter(c => CATS[c]);
  const seen = new Set();
  return {
    lv,
    meta: `${elTxt(lv)}${lv.h ? ` · 층고 ${lv.h.toFixed(1)}m · 바닥 ${n2(fa)}㎡` : ''}`,
    legend: cats.map(c => `<span><i style="background:${CATS[c].color}"></i><b>${CATS[c].name}</b></span>`).join('')
      + [['전단벽', 'height:3px;background:var(--accent);border:0'], ['창', 'height:3px;background:var(--tech);border:0'], ['방화문', 'background:#d9a400'], ['휠체어석 · 리프트', 'background:rgba(47,111,214,.35);border-color:#2f6fd6'], ['기둥', 'background:#fff']].map(([n, s]) => `<span><i style="${s}"></i><b>${n}</b></span>`).join(''),
    flowkey: (FLOWKEY[id] || []).map(([c, n]) => `<span><i style="border-color:var(--c-${c})"></i><b>${n}</b></span>`).join(''),
    rooms: lv.rooms.filter(r => !r.noLabel || r.note).filter(r => (seen.has(r.n + r.a) ? false : seen.add(r.n + r.a))).map(r =>
      `<tr><td>${r.n}</td><td class="num">${r.noArea ? '' : n2(r.a) + '㎡'}</td><td>${r.note || ''}</td></tr>`).join(''),
  };
}

// 층 구성, 주차, 법규 점검 표의 <tbody> 내용
export function tableRows() {
  const order = [...LEVELS].reverse();
  const T = TOTALS;
  const zone = l => (l.id === 'RF' ? '' : l.el < 0 ? (l.id === 'B2' ? '방문객 주차' : '직원 주차') : ['B1', '1F', '2F', '3F'].includes(l.id) ? '방문객 층' : '직원 층');
  const areas = order.map(l =>
    `<tr><td>${l.name}</td><td class="num">${l.el > 0 ? '+' : ''}${l.el.toFixed(1)}</td><td class="num">${l.h ? l.h.toFixed(1) + 'm' : ''}</td><td class="num">${l.h ? n2(floorArea(l)) + '㎡' : ''}</td><td>${zone(l)}</td><td>${l.sub}</td></tr>`).join('') +
    `<tr><td><b>합계</b></td><td></td><td></td><td class="num"><b>${n2(T.total)}㎡</b></td><td></td><td>지상 ${n2(T.far)}㎡ (용적률 산정) + 지하 ${n2(T.base)}㎡</td></tr>`;

  // 주차
  const short = T.parkNeedN - T.parkPlan, shortTxt = short > 0 ? `${short}대 모자람` : short < 0 ? `${-short}대 여유` : '추정 대수와 같음';
  const cpTxt = `경형 ${T.compactAll}대 중 ${T.compactOk}대 인정(전체 구획의 10%까지)`;
  const pk = [
    ['지상 1층 뒷마당', '출연자·직원·어린이집', `${T.stallN['1F']}대`, '남쪽 도로에서 진입. 대지 안 차로 6m, 직각 주차'],
    ['지하 2층', '방문객', `${T.stallN.B2 + T.compactN.B2}대 (장애인 2대, 경형 ${T.compactN.B2}대 포함)`, '방문객 승강기 전실 앞. 경형은 북서 곡선 경사로 안쪽'],
    ['지하 3층', '직원·출연자', `${T.stallN.B3 + T.compactN.B3}대 (경형 ${T.compactN.B3}대 포함)`, '직원·출연자 승강기. 경형은 북서 곡선 경사로 안쪽'],
    ['지하 4층', '직원·출연자', `${T.stallN.B4}대`, '자주식만. 2단 주차는 두지 않음'],
  ];
  const park = pk.map(r => `<tr><td>${r[0]}</td><td>${r[1]}</td><td class="num">${r[2]}</td><td>${r[3]}</td></tr>`).join('') +
    `<tr><td><b>합계</b></td><td></td><td class="num"><b>자주식 ${T.parkAll}대</b></td><td>일반 ${T.selfN}대 + 경형 ${T.compactAll}대. ${cpTxt} → 인정 ${T.parkPlan}대. 법정 추정 ${T.parkNeed.toFixed(1)} → ${T.parkNeedN}대. ${shortTxt}</td></tr>`;

  // 법규 점검
  const ok = '<span class="pill ok">충족</span>', ask = '<span class="pill ask">확인 필요</span>';
  const f1 = level('1F'), b1 = level('B1'), noHall = (T.rec1 - f1.rooms.find(r => r.id === 'staffIn').a) / T.f1a * 100;
  const rows = [
    ['건폐율', `${n2(T.coverage)} ÷ ${SITE_AREA}`, `${T.covPct.toFixed(2)}%`, `60% 이하 (여유 ${n2(SITE_AREA * 0.6 - T.coverage)}㎡)`, ok],
    ['용적률 산정 면적', T.floors.map(f => n2(f[1])).join(' + '), `${n2(T.far)}㎡`, `${n2(T.farLimit)}㎡ 이하 (여유 ${n2(T.farLimit - T.far)}㎡)`, ok],
    ['용적률', `${n2(T.far)} ÷ ${SITE_AREA}`, `${T.farPct.toFixed(2)}%`, `350% 이하 (기준 250% + 인센티브 ${(T.farPct - 250).toFixed(1)}%p)`, ok],
    ['지상 1층 권장용도 면적', `${n2(T.rec1)} ÷ ${n2(T.f1a)}`, `${T.rec1Pct.toFixed(2)}%`, `50% 이상이면 계수 0.2 (여유 ${n2(T.rec1 - T.f1a / 2)}㎡). 관리 사무소와 방재·감시실을 업무시설로 본 값. 인정되지 않으면 ${T.rec1NoOfficePct.toFixed(1)}%, 직원·출연자 출입 홀만 빼면 ${noHall.toFixed(1)}%`, ask],
    ['인센티브 합계', `${T.incFront.toFixed(1)} + ${T.incF1.toFixed(1)} + 20 + 10 + 10 + 7.7`, `${T.incTotal.toFixed(1)}%p`, `${(T.farPct - 250).toFixed(1)}%p 필요 (여유 ${(T.incTotal - T.farPct + 250).toFixed(1)}%p)`, ask],
    ['공연장 용도 면적', T.venue.map(v => `${v[0]} ${n1(v[1])}`).join(' + '), `${n2(T.venueSum)}㎡`, '500㎡ 이상이면 문화 및 집회시설', ok],
    ['관람실 면적 (층별)', '스튜디오 1 15.5 × 12.5 · 스튜디오 2 14.5 × 11.0', '193.75㎡ · 159.50㎡', '층마다 200㎡ 미만 (지침의 기준)', ok],
    ['지하층 면적', `${n2(floorArea(b1))} + ${n2(floorArea(level('B2')))} × 3개 층`, `${n2(T.base)}㎡`, '용적률에서 제외. 지하 1층은 옥외 진입 평지를 뺀 값', ok],
    ['전체 바닥면적', `${n2(T.far)} + ${n2(T.base)}`, `${n2(T.total)}㎡`, '', ''],
    ['법정 주차 (추정)', `(${n2(T.facility)} − ${n1(T.food)} − ${n1(T.care)}) ÷ 100 + ${n1(T.food)} ÷ 134 + ${n1(T.care)} ÷ 200`, `${T.parkNeed.toFixed(1)} → ${T.parkNeedN}대`, `계획 ${T.parkAll}대 (지하 ${T.parkAll - T.stallN['1F']} + 뒷마당 ${T.stallN['1F']}, 모두 자주식). ${cpTxt} → 인정 ${T.parkPlan}대. ${shortTxt}`, ask],
    ['두 계단 출입구 사이 거리', '비상계단 방화문 ↔ 공용 계단 북쪽 방화문 (2~7층 같음, 문 가운데끼리)', `${T.stairGap.toFixed(1)}m`, `평면 최대 대각선 ${T.diag.toFixed(1)}m의 1/2 = ${(T.diag / 2).toFixed(1)}m에는 못 미침. 스프링클러를 둘 때의 1/3 = ${(T.diag / 3).toFixed(1)}m는 넘음`, ask],
    ['업무 자리', '4·5·6층 사무실', `${n1(T.deskArea)}㎡`, `1인 8.7㎡로 ${Math.floor(T.deskArea / 8.7)}석. 상주 60여 명. 건물 관리 6명은 따로 1층 관리 사무소(${n1(f1.rooms.find(r => r.id === 'mgmt').a)}㎡)에 책상 6석`, ok],
    ['진입 평지', '신촌로 대지 경계에서 경사 시작까지', '3.0m', '요청: 3m 이상', ok],
    ['장애인 편의', '장애인 화장실 지하 1층·2층, 다목적 화장실 3층 · 휠체어 관람석 스튜디오마다 2자리 · 무대 리프트 2곳', `${SEATS.s1} + 2 · ${SEATS.s2} + 2석`, '관람석의 1% 이상이 기준인 것으로 기억. 조문 확인 필요', ''],
    ['경사로 경사', `직선 ${pct(RAMP.top.sStraight)} · 곡선 ${pct(RAMP.top.sCurve)} · 아래층 곡선 ${pct(RAMP.low.s)}`, `최대 ${pct(RAMP.top.sStraight)}`, '직선 17% 이하, 곡선 14% 이하. 여유 0.4%p와 0.5%p. 완화 구간은 넣지 않은 값', ask],
    ['경사로 곡선', `안쪽 반지름 ${RAMP.ri.toFixed(1)}m · 1차로 · 남서 곡선 차로 폭 3.6 → ${RAMP.outS.wMid} → ${RAMP.outS.wEnd}m`, `${RAMP.ri.toFixed(1)}m`, `50대 이하: 안쪽 반지름 5m 이상, 1차로 가능. 대형 승용차(${RAMP.sweep.car}) 회전 궤적과 벽 사이 여유 ${RAMP.sweep.before} → ${RAMP.sweep.after}m (자체 계산)`, ask],
    ['높이', '신촌로(EL 0)에서 옥상 바닥까지', `${T.height.toFixed(1)}m`, '60m 이하', ok],
  ];
  const legal = rows.map(r => `<tr><td>${r[0]}</td><td class="mono">${r[1]}</td><td class="num">${r[2]}</td><td>${r[3]}</td><td>${r[4]}</td></tr>`).join('');
  return { areas, park, legal };
}
