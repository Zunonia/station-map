// print.js — 인쇄용 도면집. 도면은 plans.js, 표는 tables.js, 설명 글은 index.html의 설명 패널에서 가져온다.
// 3D 장면은 img/의 캡처를 쓴다 (모델을 바꾸면 다시 찍어야 한다).
import { planSVG, sectionSVG, sectionNSSVG, studioSectionSVG, stagePlanSVG, elevationSVG, sideElevationSVG } from './plans.js';
import { LEVELS, SEATS } from './data.js';
import { planInfo, tableRows } from './tables.js';

const src = new DOMParser().parseFromString(await (await fetch('index.html')).text(), 'text/html');
const html = sel => src.querySelector(sel)?.outerHTML || '';
// 설명 패널에서 제목(h3) 아래 딸린 글
function under(panel, heading) {
  const h = [...src.querySelectorAll(`#${panel} > h3`)].find(x => x.textContent.trim().startsWith(heading));
  let out = '';
  for (let el = h?.nextElementSibling; el && el.tagName !== 'H3'; el = el.nextElementSibling) out += el.outerHTML;
  return out;
}
// 패널 머리말 (맨 앞의 문단들)
const lead = panel => { let out = ''; for (let el = src.querySelector(`#${panel}`)?.firstElementChild; el && el.tagName === 'P'; el = el.nextElementSibling) out += el.outerHTML; return out; };
const figT = id => { const h = src.querySelector(`#${id}`)?.previousElementSibling; return h ? [h.firstChild.textContent.trim(), h.querySelector('small')?.textContent || ''] : ['', '']; };

const DATE = (src.querySelector('.title .eyebrow')?.textContent.match(/\d{4}-\d{2}-\d{2}/) || [''])[0];
const shot = (name, alt, pos) => `<img src="img/${name}.jpg" alt="${alt}"${pos ? ` style="object-position:${pos}"` : ''}>`;
const rows = tableRows();
const pages = [];
const page = (title, meta, body, cls = '') => pages.push({ title, meta, body, cls });

// 1 표지
pages.push({ cover: true, title: '조감도', body: `
  <div class="col" style="flex:0 0 82mm">
    <h1>겸손방송국</h1>
    <p class="eyebrow">${src.querySelector('.title .eyebrow')?.textContent || ''}</p>
    ${html('.tblock')}
    <div class="fit grow sub">${src.querySelector('#p-concept > p')?.outerHTML || ''}</div>
    <h3>도면 목록</h3>
    <ol class="toc" id="toc"></ol>
  </div>
  <div class="col grow">
    <div class="shot grow">${shot('aerial-day', '북동쪽 교차로 위에서 본 조감도 (낮)')}</div>
    <p class="cap">조감도 · 북동쪽 교차로 위에서 본 모습. 앞쪽 큰길이 신촌로입니다.</p>
  </div>` });

// 2 야경과 설계 개념
page('조감도 (밤)와 설계 개념', '', `
  <div class="col grow">
    <div class="two grow">
      <div class="col"><div class="shot grow">${shot('aerial-night', '조감도 (밤)')}</div><p class="cap">조감도 (밤). 흰 액자 둘과 붉은 온에어 선이 켜집니다.</p></div>
      <div class="col"><div class="shot grow">${shot('street-night', '신촌로 건너편 보도에서 본 모습 (밤)')}</div><p class="cap">신촌로 건너편 보도, 눈높이 1.7m. 아래 띠창이 스튜디오 1, 위 띠창이 스튜디오 2, 그 사이가 LED 미디어 월입니다.</p></div>
    </div>
    <div>${html('#p-concept .moves')}</div>
  </div>`);

// 3 층 구성
page('층 구성', '분해도 · 층을 4.4m씩 띄움', `
  <div class="col" style="flex:0 0 78mm">
    <div class="shot grow">${shot('explode', '층을 띄운 분해도', '64% 50%')}</div>
    <p class="cap">분해도. 벽은 1.2m 높이에서 잘랐습니다. 붉은 방이 스튜디오입니다.</p>
  </div>
  <div class="col grow">
    <div class="fit" style="flex:0 1 auto">${lead('p-zoning')}<table>${html('#areas thead')}<tbody>${rows.areas}</tbody></table></div>
    <h3>관객이 겪는 순서</h3>
    <div class="fit grow">${under('p-concept', '관객이 겪는 순서')}</div>
  </div>`);

// 평면도: 아래층부터. 실 목록이 길면 평면도 옆에는 실 이름과 면적만 두고, 설계 메모는 다음 장에 싣는다.
const TH = '<thead><tr><th>실</th><th class="num">면적</th><th>설계 메모</th></tr></thead>';
LEVELS.forEach(l => {
  const p = planInfo(l.id), long = p.rooms.replace(/<[^>]+>/g, '').length > 1500;
  const side = long
    ? `<table><thead><tr><th>실</th><th class="num">면적</th></tr></thead><tbody>${p.rooms.replace(/<td>((?!<td).)*<\/td><\/tr>/gs, '</tr>')}</tbody></table><p class="note">설계 메모는 다음 장에 있습니다.</p>`
    : `<table>${TH}<tbody>${p.rooms}</tbody></table>`;
  page(`${p.lv.name} 평면도`, p.meta, `
    <div class="dw" style="flex:0 0 174mm">${planSVG(l.id)}</div>
    <div class="col grow">
      <p class="sub">${p.lv.sub}</p>
      <div class="legend">${p.legend}</div>
      ${p.flowkey ? `<div class="legend flowkey">${p.flowkey}</div>` : ''}
      <div class="fit grow">${side}</div>
    </div>`);
  if (long) page(`${p.lv.name} 실 목록`, p.meta, `<div class="fit grow cols"><table>${TH}<tbody>${p.rooms}</tbody></table></div>`);
});

// 단면도
[['secEW', sectionSVG(), 'B–B′ 동서 단면'], ['secNS', sectionNSSVG(), 'A–A′ 남북 단면']].forEach(([id, svg, h]) => {
  const [t, sub] = figT(id);
  page(`${t}도`, sub, `<div class="dw" style="flex:0 0 ${id === 'secEW' ? 172 : 205}mm">${svg}</div><div class="col grow"><div class="fit grow sub">${id === 'secEW' ? lead('p-section') : ''}${under('p-section', h)}</div></div>`);
});
// 입면도: 두 장씩
[[['elevN', elevationSVG()], ['elevS', sideElevationSVG('S')]], [['elevE', sideElevationSVG('E')], ['elevW', sideElevationSVG('W')]]].forEach((pair, i) => {
  page(i ? '동측면도 · 서측면도' : '신촌로 쪽 입면도 · 배면도', '', pair.map(([id, svg]) => {
    const [t, sub] = figT(id);
    return `<div class="col grow"><div class="dw grow">${svg}</div><p class="cap"><b>${t}</b> · ${sub}${id === 'elevN' ? '. ' + (src.querySelector('#p-section > h3:nth-of-type(3) + p')?.textContent || '') : ''}</p></div>`;
  }).join(''));
});
// 외관 구성
page('외관 구성', '', `
  <div class="col" style="flex:0 0 118mm"><div class="shot" style="flex:0 0 74mm">${shot('street-day', '신촌로 건너편 보도에서 본 모습 (낮)')}</div><p class="cap">신촌로 건너편 보도에서 본 모습 (낮).</p>
    <div class="shot grow">${shot('section', '3D 단면')}</div><p class="cap">3D 동서 단면. 두 스튜디오가 위아래로 쌓여 있습니다.</p></div>
  <div class="col grow"><div class="fit grow">${under('p-section', '외관 구성')}</div></div>`);

// 스튜디오
[['s1', 'studio1', `스튜디오 1 · 계단식 ${SEATS.s1}석`, '맨 뒷단 뒤 통로에서 본 무대'], ['s2', 'studio2', `스튜디오 2 · 평면 ${SEATS.s2}석`, '맨 뒷줄에서 본 무대']].forEach(([k, img, title, cap]) => {
  const notes = [...src.querySelectorAll(`#p-${k} > p`)].map(p => p.outerHTML).join('');
  page(title, '단면 · 평면 · 내부', `
    <div class="col grow">
      <div class="dw" style="flex:0 0 ${k === 's1' ? 104 : 100}mm">${studioSectionSVG(k)}</div>
      <div class="body">
        <div class="dw" style="flex:0 0 ${k === 's1' ? 46 : 51}mm">${stagePlanSVG(k)}</div>
        <div class="col" style="flex:0 0 106mm"><div class="shot grow">${shot(img, cap)}</div><p class="cap">${cap}.</p></div>
        <div class="fit grow">${notes}</div>
      </div>
    </div>`);
});
page('스튜디오 제원', '', ['s1', 's2'].map((k, i) => `<div class="col grow"><h3>${src.querySelector(`#p-${k}`)?.dataset.title || ''}</h3><div class="fit grow">${html(`#p-${k} table`)}</div></div>`).join(''));

// 주차와 법규
page('주차와 법규 점검', '', `
  <div class="col grow">
    <h3>주차 대수</h3>
    <div class="fit" style="flex:0 1 auto"><table>${html('#park thead')}<tbody>${rows.park}</tbody></table></div>
    <h3>법규 점검</h3>
    <div class="fit grow"><table>${html('#legal thead')}<tbody>${rows.legal}</tbody></table></div>
  </div>`);

// 지면 조립
const no = i => 'A-' + String(i + 1).padStart(2, '0');
const foot = src.querySelector('footer p')?.textContent.split('.').slice(0, 2).join('.') + '.';
document.getElementById('book').innerHTML = pages.map((p, i) => `
<section class="page ${p.cover ? 'cover' : p.cls || ''}">
  ${p.cover ? '' : `<header class="ph"><span class="no">${no(i)}</span><h2>${p.title}</h2><span class="meta">${p.meta || ''}</span><span class="proj">겸손방송국 · 아현동 804-2 설계안 · ${DATE}</span></header>`}
  <div class="body">${p.body}</div>
  <footer class="pf"><span>${foot}</span><span>${no(i)} · ${i + 1} / ${pages.length}</span></footer>
</section>`).join('');
document.getElementById('toc').innerHTML = pages.map((p, i) => `<li><b>${no(i)}</b><span>${p.title}</span></li>`).join('');

// 넘치는 글 상자는 글자 크기를 줄여 맞춘다
await document.fonts.ready;
await Promise.all([...document.images].map(im => im.decode().catch(() => {})));
document.querySelectorAll('.fit').forEach(el => {
  let s = parseFloat(getComputedStyle(el).fontSize);
  const over = () => el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1;   // 단 나눔(.cols)은 옆으로 넘친다
  while (over() && s > 7.6) { s -= 0.2; el.style.fontSize = s + 'px'; }
  if (over()) el.dataset.over = '1';   // 점검용: 그래도 넘친 상자
});
document.documentElement.dataset.ready = '1';
