'use strict';
/* Cockpit v2 — vanilla JS + SVG, no external code (CSP: self only, no inline styles in markup). */
(() => {
const $ = (s, r = document) => r.querySelector(s);
const NS = 'http://www.w3.org/2000/svg';
const LOC = 'de-DE';
let S = null, lastLoad = 0, FOCUS = 'Hauptkunde';

/* ---------- formatting ---------- */
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const isNum = v => typeof v === 'number' && isFinite(v);
const nf = (d = 0) => new Intl.NumberFormat(LOC, {minimumFractionDigits: d, maximumFractionDigits: d});
const num = (v, d = 0) => isNum(v) ? nf(d).format(v) : '–';
const compact = v => !isNum(v) ? '–' : Math.abs(v) >= 1e6 ? nf(1).format(v / 1e6) + ' Mio.' : Math.abs(v) >= 1e4 ? nf(0).format(v / 1e3) + ' Tsd.' : nf(0).format(v);
const eur = (v, d) => isNum(v) ? nf(d ?? (Math.abs(v) < 100 ? 2 : 0)).format(v) + ' €' : '–';
const pct = (v, d = 1) => isNum(v) ? nf(d).format(v * 100) + ' %' : '–';
const ms = v => !isNum(v) ? '–' : v >= 1000 ? nf(2).format(v / 1000) + ' s' : nf(0).format(v) + ' ms';
const D = v => v ? new Date(v) : null;
function ago(iso) {
  const d = D(iso); if (!d || isNaN(d)) return 'unbekannt';
  const s = (Date.now() - d) / 1000;
  if (s < 90) return 'gerade eben';
  if (s < 3600) return `vor ${Math.round(s / 60)} min`;
  if (s < 48 * 3600) return `vor ${nf(s < 36000 ? 1 : 0).format(s / 3600)} h`;
  return `vor ${Math.round(s / 86400)} Tagen`;
}
const hhmm = d => d.toLocaleTimeString(LOC, {hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin'});
const dshort = d => d.toLocaleDateString(LOC, {day: 'numeric', month: 'numeric', timeZone: 'UTC'});
const wd = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];

/** delta: signed change vs a named period; colour = direction × whether up is good; never colour alone (arrow + sign). */
function delta(cur, prev, {upGood = true, label = '', abs = false, neutral = false} = {}) {
  if (!isNum(cur) || !isNum(prev)) return `<span class="delta flat">– ${esc(label)}</span>`;
  if (prev === 0 && cur === 0) return `<span class="delta flat">± 0 ${esc(label)}</span>`;
  let txt, ch;
  if (abs || prev === 0) { ch = cur - prev; txt = (ch >= 0 ? '+' : '−') + num(Math.abs(ch), Math.abs(ch) < 10 && ch % 1 ? 1 : 0); }
  else { ch = (cur - prev) / Math.abs(prev); txt = (ch >= 0 ? '+' : '−') + nf(Math.abs(ch) < .1 ? 1 : 0).format(Math.abs(ch) * 100) + ' %'; }
  const flat = Math.abs(abs || prev === 0 ? ch : ch * 100) < 0.5;
  const cls = flat || neutral ? 'flat' : (ch > 0) === upGood ? 'good' : 'bad';
  const arrow = flat ? '→' : ch > 0 ? '↑' : '↓';
  return `<span class="delta ${cls}">${arrow} ${txt} ${esc(label)}</span>`;
}

/* ---------- section meta: age + stale ---------- */
const lv = v => ({ok: 'ok', warn: 'warn', crit: 'crit'})[v] || 'off';
const STALE_MIN = {traffic: 30, money: 75, capacity: 30, sn92: 60 * 36, ops: 45};
function meta(name) {
  const s = S?.sections?.[name];
  if (!s) return {missing: true, data: null, stale: true, as_of: null};
  const d = s.data || null;
  const age = s.as_of ? (Date.now() - new Date(s.as_of)) / 60000 : Infinity;
  return {data: d, as_of: s.as_of, ok: s.ok !== false, error: s.error, stale: !s.as_of || age > (STALE_MIN[name] || 60) || s.ok === false};
}
function subAge(block, maxMin) {
  if (!block || !block.as_of) return {stale: true, txt: 'Stand unbekannt'};
  const m = (Date.now() - new Date(block.as_of)) / 60000;
  return {stale: m > maxMin, txt: 'Stand ' + ago(block.as_of)};
}
const ageTag = (iso, maxMin) => {
  const m = iso ? (Date.now() - new Date(iso)) / 60000 : Infinity;
  const st = m > maxMin;
  return `<span class="age${st ? ' stale' : ''}" title="${esc(iso || '')}">${st ? '⚠ veraltet · ' : ''}${iso ? ago(iso) : 'kein Stand'}</span>`;
};

/* ---------- card shell ---------- */
function card({title, sub = '', as_of, maxAge = 60, body, cls = '', error, id = ''}) {
  const m = as_of ? (Date.now() - new Date(as_of)) / 60000 : Infinity;
  const stale = m > maxAge;
  return `<article class="card ${cls}${stale ? ' stale' : ''}"${id ? ` id="${id}"` : ''}>
    <div class="card-head"><div><h3>${title}</h3>${sub ? `<p class="sub">${sub}</p>` : ''}</div>${ageTag(as_of, maxAge)}</div>
    ${stale && as_of ? `<p class="stale-note">Daten älter als ${maxAge >= 120 ? Math.round(maxAge / 60) + ' h' : maxAge + ' min'} — nicht als aktuell lesen.</p>` : ''}
    ${error ? `<p class="err-note">Quelle nicht erreichbar: ${esc(error)}</p>` : ''}
    ${body}
  </article>`;
}
const noData = (what = 'Keine Daten') => `<p class="muted">${esc(what)}</p>`;

/* ---------- SVG kit ---------- */
const el = (tag, attrs = {}, parent) => { const n = document.createElementNS(NS, tag); for (const k in attrs) n.setAttribute(k, attrs[k]); if (parent) parent.appendChild(n); return n; };
const cssVar = v => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
function divs(mx) { const m = mx / Math.pow(10, Math.floor(Math.log10(mx))); return Math.abs(m - 2) < 1e-9 || Math.abs(m - 4) < 1e-9 ? 4 : 5; }
function niceMax(v) { if (!(v > 0)) return 1; const p = Math.pow(10, Math.floor(Math.log10(v))); for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p; return 10 * p; }
const tick = v => Math.abs(v) >= 1e6 ? nf(Math.abs(v) % 1e6 ? 1 : 0).format(v / 1e6) + 'M' : Math.abs(v) >= 1e4 ? nf(0).format(v / 1e3) + 'K' : nf(Math.abs(v) < 10 && v % 1 ? 1 : 0).format(v);

const tip = $('#tip');
function showTip(html, ev) {
  tip.innerHTML = html; tip.hidden = false;
  const r = tip.getBoundingClientRect(), x = ev.clientX, y = ev.clientY;
  let L = x + 14, T = y - r.height - 12;
  if (L + r.width > innerWidth - 8) L = x - r.width - 14;
  if (L < 8) L = 8;
  if (T < 8) T = y + 16;
  tip.style.left = L + 'px'; tip.style.top = T + 'px';
}
const hideTip = () => { tip.hidden = true; };
const tipRow = (color, name, val) => `<div class="row"><span>${color ? `<i data-c="${color}"></i>` : ''}${esc(name)}</span><b class="num">${val}</b></div>`;
function paintTipSwatches() { tip.querySelectorAll('i[data-c]').forEach(i => { i.style.background = cssVar(i.dataset.c); }); }

function legend(items) {
  return `<div class="legend">${items.map(it => `<span><i class="${it.kind || ''}" data-c="${it.color}"></i>${esc(it.name)}</span>`).join('')}</div>`;
}
function paintLegends(root) { root.querySelectorAll('.legend i[data-c], .rl i[data-c]').forEach(i => { if (!i.classList.contains('dash')) i.style.background = cssVar(i.dataset.c); }); }

const charts = []; // {node, draw}
function mount(id, draw) { charts.push({id, draw}); }
function drawAll() { for (const c of charts) { const n = document.getElementById(c.id); if (n) { n.innerHTML = ''; try { c.draw(n); } catch (e) { n.textContent = 'Diagramm konnte nicht gezeichnet werden.'; console.error(e); } } } }

/** Column chart, optionally stacked. cats: [{label, date?, partial?}], series: [{name, color, values}] */
function columns(node, {cats, series, height = 180, yfmt = tick, tipfmt = v => num(v), labelEvery, partialNote = true}) {
  const W = node.clientWidth || 320, H = height, padL = 34, padR = 4, padT = 8, padB = 20;
  const n = cats.length; if (!n) { node.innerHTML = noData(); return; }
  const totals = cats.map((_, i) => series.reduce((a, s) => a + (s.values[i] || 0), 0));
  const ymax = niceMax(Math.max(...totals));
  const svg = el('svg', {viewBox: `0 0 ${W} ${H}`, height: H, role: 'img'}, node);
  const iw = W - padL - padR, ih = H - padT - padB, band = iw / n, bw = Math.max(1, Math.min(24, band - (band > 6 ? 2 : 0.5)));
  const y = v => padT + ih - (v / ymax) * ih;
  const dv = divs(ymax);
  for (let k = 0; k <= dv; k++) { const v = ymax * k / dv, yy = Math.round(y(v)) + .5; el('line', {x1: padL, x2: W - padR, y1: yy, y2: yy, class: k ? 'grid-l' : 'base-l'}, svg); const t = el('text', {x: padL - 6, y: yy + 3.5, 'text-anchor': 'end'}, svg); t.textContent = yfmt(v); }
  const every = labelEvery || Math.ceil(n / Math.max(2, Math.floor(iw / 52)));
  cats.forEach((c, i) => {
    const x = padL + i * band + (band - bw) / 2;
    let acc = 0;
    series.forEach((s, si) => {
      const v = s.values[i] || 0; if (v <= 0) return;
      const y0 = y(acc), y1 = y(acc + v); acc += v;
      const top = si === series.length - 1 || series.slice(si + 1).every(t => !(t.values[i] > 0));
      const h = Math.max(0, y0 - y1 - (acc > v ? 1 : 0)); // 1px surface gap between stacked segments (thin bars)
      const r = top ? Math.min(4, bw / 2, h) : 0;
      const p = el('path', {d: roundTop(x, y1, bw, h, r), fill: `var(${s.color})`}, svg);
      if (c.partial) p.setAttribute('fill-opacity', '.45');
    });
    if (i % every === 0 || i === n - 1) { const t = el('text', {x: x + bw / 2, y: H - 5, 'text-anchor': i === n - 1 ? 'end' : 'middle'}, svg); t.textContent = c.label; if (i !== n - 1 && i > n - 1 - every) t.remove(); }
    const hit = el('rect', {x: padL + i * band, y: padT, width: band, height: ih, class: 'hit'}, svg);
    const show = ev => { showTip(`<b>${esc(c.long || c.label)}${c.partial ? ' (laufend)' : ''}</b>` + series.slice().reverse().map(s => tipRow(s.color, s.name, tipfmt(s.values[i] || 0))).join('') + (series.length > 1 ? tipRow('', 'Summe', tipfmt(totals[i])) : ''), ev); paintTipSwatches(); };
    hit.addEventListener('pointermove', show); hit.addEventListener('pointerleave', hideTip);
  });
}
function roundTop(x, y, w, h, r) {
  if (h <= 0) return '';
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

/** Line chart with crosshair tooltip. series: [{name, color, pts:[[Date, v]], dash?, area?}] */
function lines(node, {series, height = 170, yfmt = tick, tipfmt = v => num(v), xfmt = hhmm, tipx = d => d.toLocaleString(LOC, {weekday: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin'}), ymin0 = true}) {
  const all = series.flatMap(s => s.pts); if (!all.length) { node.innerHTML = noData(); return; }
  const W = node.clientWidth || 320, H = height, padL = 34, padR = 8, padT = 8, padB = 20;
  const xs = all.map(p => +p[0]), x0 = Math.min(...xs), x1 = Math.max(...xs);
  const ymax = niceMax(Math.max(...all.map(p => p[1] || 0)));
  const svg = el('svg', {viewBox: `0 0 ${W} ${H}`, height: H, role: 'img'}, node);
  const iw = W - padL - padR, ih = H - padT - padB;
  const X = t => padL + (x1 === x0 ? iw / 2 : (t - x0) / (x1 - x0) * iw), Y = v => padT + ih - (v / ymax) * ih;
  const dv = divs(ymax);
  for (let k = 0; k <= dv; k++) { const v = ymax * k / dv, yy = Math.round(Y(v)) + .5; el('line', {x1: padL, x2: W - padR, y1: yy, y2: yy, class: k ? 'grid-l' : 'base-l'}, svg); const t = el('text', {x: padL - 6, y: yy + 3.5, 'text-anchor': 'end'}, svg); t.textContent = yfmt(v); }
  const nt = Math.max(2, Math.min(6, Math.floor(iw / 70)));
  for (let k = 0; k < nt; k++) { let t = x0 + (x1 - x0) * k / (nt - 1); if (x1 - x0 > 6 * 3.6e6) t = Math.round(t / 3.6e6) * 3.6e6; if (t < x0 || t > x1) continue; const tx = el('text', {x: X(t), y: H - 5, 'text-anchor': k === 0 ? 'start' : k === nt - 1 ? 'end' : 'middle'}, svg); tx.textContent = xfmt(new Date(t)); }
  series.slice().reverse().forEach(s => {
    if (!s.pts.length) return;
    const d = s.pts.map((p, i) => `${i ? 'L' : 'M'}${X(+p[0]).toFixed(1)},${Y(p[1] || 0).toFixed(1)}`).join('');
    if (s.area) el('path', {d: d + `L${X(+s.pts.at(-1)[0])},${Y(0)}L${X(+s.pts[0][0])},${Y(0)}Z`, fill: `var(${s.color})`, 'fill-opacity': '.10'}, svg);
    el('path', {d, fill: 'none', stroke: s.dash ? 'var(--muted)' : `var(${s.color})`, 'stroke-width': s.dash ? 1.5 : 2, 'stroke-dasharray': s.dash ? '4 3' : '', 'stroke-linejoin': 'round', 'stroke-linecap': 'round'}, svg);
  });
  const main = series[0]; const last = main.pts.at(-1);
  if (last) el('circle', {cx: X(+last[0]), cy: Y(last[1] || 0), r: 4, fill: `var(${main.color})`, stroke: 'var(--surface)', 'stroke-width': 2}, svg);
  const xh = el('line', {y1: padT, y2: padT + ih, class: 'xh', visibility: 'hidden'}, svg);
  const dots = series.map(s => el('circle', {r: 4, fill: s.dash ? 'var(--muted)' : `var(${s.color})`, stroke: 'var(--surface)', 'stroke-width': 2, visibility: 'hidden'}, svg));
  const hit = el('rect', {x: padL, y: padT, width: iw, height: ih, class: 'hit'}, svg);
  hit.addEventListener('pointermove', ev => {
    const r = svg.getBoundingClientRect(), px = (ev.clientX - r.left) * W / r.width;
    const t = x0 + (px - padL) / iw * (x1 - x0);
    const near = main.pts.reduce((b, p) => Math.abs(+p[0] - t) < Math.abs(+b[0] - t) ? p : b, main.pts[0]);
    const idx = main.pts.indexOf(near);
    xh.setAttribute('x1', X(+near[0])); xh.setAttribute('x2', X(+near[0])); xh.setAttribute('visibility', 'visible');
    let html = `<b>${esc(tipx(near[0]))}</b>`;
    series.forEach((s, i) => { const p = s.pts[idx] || s.pts.reduce((b, q) => Math.abs(+q[0] - +near[0]) < Math.abs(+b[0] - +near[0]) ? q : b, s.pts[0]); if (!p) return; dots[i].setAttribute('cx', X(+near[0])); dots[i].setAttribute('cy', Y(p[1] || 0)); dots[i].setAttribute('visibility', 'visible'); html += tipRow(s.dash ? '--muted' : s.color, s.name, tipfmt(p[1])); });
    showTip(html, ev); paintTipSwatches();
  });
  hit.addEventListener('pointerleave', () => { hideTip(); xh.setAttribute('visibility', 'hidden'); dots.forEach(d => d.setAttribute('visibility', 'hidden')); });
}

function sparkSVG(vals, color = '--s1') {
  const v = vals.filter(isNum); if (v.length < 2) return '';
  const W = 120, H = 26, mx = Math.max(...v), mn = Math.min(...v, 0), rng = mx - mn || 1;
  const pts = vals.map((x, i) => [i / (vals.length - 1) * (W - 4) + 2, H - 3 - ((isNum(x) ? x : mn) - mn) / rng * (H - 6)]);
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join('');
  const l = pts.at(-1);
  return `<svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><path d="${d}" fill="none" stroke="var(${color})" stroke-width="1.5" vector-effect="non-scaling-stroke" stroke-linejoin="round"/><circle cx="${l[0]}" cy="${l[1]}" r="2.5" fill="var(${color})"/></svg>`;
}
function hbar(share, color = '--s1') {
  const w = Math.max(0, Math.min(1, share || 0)) * 100;
  return `<svg viewBox="0 0 100 6" preserveAspectRatio="none" aria-hidden="true"><rect x="0" y="0" width="100" height="6" rx="3" fill="var(--surface-2)"/>${w > 0 ? `<rect x="0" y="0" width="${Math.max(w, 1.5).toFixed(2)}" height="6" rx="3" fill="var(${color})"/>` : ''}</svg>`;
}
function meterSVG(frac, warnAt = .8, critAt = .9, pace) {
  const f = Math.max(0, Math.min(1, frac || 0));
  const c = isNum(pace) ? (f > pace + .15 || f >= .97 ? '--crit' : f > pace ? '--warn' : '--s1') : f >= critAt ? '--crit' : f >= warnAt ? '--warn' : '--s1';
  const mark = isNum(pace) ? `<rect x="${(Math.min(1, pace) * 100 - .4).toFixed(2)}" y="0" width=".8" height="8" fill="var(--ink-2)"/>` : '';
  return `<svg viewBox="0 0 100 8" preserveAspectRatio="none" aria-hidden="true"><rect width="100" height="8" rx="4" fill="var(--surface-2)"/><rect width="${(f * 100).toFixed(2)}" height="8" rx="4" fill="var(${c})"/>${mark}</svg>`;
}

function heatmap(node, cells) {
  if (!cells?.length) { node.innerHTML = noData(); return; }
  const W = node.clientWidth || 320, padL = 22, padT = 4, padB = 16, cw = (W - padL) / 24, ch = Math.min(22, Math.max(14, cw * 1.1)), H = padT + ch * 7 + padB;
  const svg = el('svg', {viewBox: `0 0 ${W} ${H}`, height: H, role: 'img'}, node);
  const grid = Array.from({length: 7}, () => Array(24).fill(0));
  cells.forEach(([w, h, v]) => { grid[w][h] = v; });
  const mx = Math.max(...cells.map(c => c[2])) || 1;
  const ramp = ['--seq0', '--seq1', '--seq2', '--seq3', '--seq4', '--seq5', '--seq6', '--seq7'];
  for (let w = 0; w < 7; w++) {
    const t = el('text', {x: 0, y: padT + w * ch + ch / 2 + 3.5}, svg); t.textContent = wd[w];
    for (let h = 0; h < 24; h++) {
      const v = grid[w][h], k = v <= 0 ? 0 : Math.min(7, 1 + Math.floor(Math.sqrt(v / mx) * 6.999));
      const r = el('rect', {x: padL + h * cw + 1, y: padT + w * ch + 1, width: Math.max(1, cw - 2), height: ch - 2, rx: 3, fill: `var(${ramp[k]})`}, svg);
      r.addEventListener('pointermove', ev => showTip(`<b>${wd[w]} ${String(h).padStart(2, '0')}–${String(h + 1).padStart(2, '0')} Uhr UTC</b>${tipRow('', 'Anfragen (Summe 4 Wochen)', num(v))}${tipRow('', 'pro Woche Ø', num(v / 4))}`, ev));
      r.addEventListener('pointerleave', hideTip);
    }
  }
  for (const h of [0, 6, 12, 18, 23]) { const t = el('text', {x: padL + h * cw + cw / 2, y: H - 3, 'text-anchor': 'middle'}, svg); t.textContent = h; }
}

/* ---------- model colours: fixed by entity, never by rank ---------- */
const MODEL_ORDER = ['s1-pro', 's1-fast', 's1-vision', 's1-pro-5', 'reax-1.5', 'clef-flash', 'mammoth-1'];
const modelName = m => ({none: '(ohne Modell)', overloaded: '(abgewiesen: Überlast)', other: 'Sonstige', unknown: '(unbekannt)'})[m] || m;
const shortNode = n => String(n || '').replace(/^upcloud-fihel2-/, '').replace(/^gpuserverhub-eupl-/, 'kat·').replace(/^euburst-([0-9a-f]{8})[0-9a-f-]*-(\w+)$/, 'burst-$1 ($2)');
const custLabel = l => String(l || '').replace(/^acct /, 'Konto ');
function modelColor(m) { const i = MODEL_ORDER.indexOf(m); return i >= 0 && i < 6 ? ['--s1', '--s2', '--s3', '--s7', '--s5', '--s6'][i] : '--s-other'; }

/* ================= sections ================= */
const arr = x => Array.isArray(x) ? x : [];
const rows = x => arr(x).filter(r => r && typeof r === 'object' && !Array.isArray(r));
const tuples = x => arr(x).filter(Array.isArray);
const sourceError = (data, key) => data?.source_errors?.[key]?.error || data?.[key]?.error;
function sourceNotes(meta) {
  const data = meta.data || {};
  const errors = new Set([meta.error, ...Object.values(data.source_errors || {}).map(e => e?.error),
    ...Object.values(data).map(e => e?.ok === false ? e.error : null)].filter(Boolean));
  return [...errors].map(e => `<p class="err-note">Quelle nicht verfügbar: ${esc(e)}</p>`).join('');
}

function renderHero() {
  const st = S.status || {level: 'warn', headline: 'Status unbekannt', reasons: []};
  const t = meta('traffic').data?.now || {}, cap = meta('capacity').data || {}, mon = meta('money').data || {};
  const icon = {ok: '✓', warn: '!', crit: '×'}[st.level] || '?';
  const levelWord = {ok: 'Grün', warn: 'Gelb', crit: 'Rot'}[st.level] || '';
  const pe = st.errors;
  const gwOk = cap.gateway?.ok, att = cap.attesters || {};
  const kpi = (label, value, sub, extra, href, attn, stamp, maxAge = 30) => `<a class="kpi${attn === 'warn' ? ' attn-warn' : attn ? ' attn' : ''}" href="${href}"><span class="k-label">${label}</span><span class="k-value">${value}</span><span class="k-sub">${sub}</span>${ageTag(stamp, maxAge)}${extra}</a>`;
  const rpmSpark = tuples(meta('traffic').data?.minutely_2h).slice(0, -1).map(r => r[1]); // drop the open minute
  return `<section class="hero lvl-${lv(st.level)}" id="lage" aria-labelledby="verdict-h">
    <div>
      <div class="verdict"><div class="verdict-icon" aria-hidden="true">${icon}</div>
        <div><h1 id="verdict-h"><span class="sr">${levelWord}: </span>${esc(st.headline)}</h1><p>${esc(st.summary || '')}</p></div></div>
      ${rows(st.reasons).length ? `<ul class="reasons">${rows(st.reasons).map(r => `<li><span class="dot ${lv(r.level)}" aria-hidden="true"></span><span><span class="sr">${({ok: 'OK', warn: 'Achtung', crit: 'Kritisch', off: 'Info'})[lv(r.level)]}: </span>${esc(r.text)}</span></li>`).join('')}</ul>` : ''}
    </div>
    <div class="kpis">
      ${kpi('Anfragen / min (5 min)', num(t.req_per_min_5m, t.req_per_min_5m < 10 ? 1 : 0), `Ø 1 h: ${num(t.req_per_min_1h, 0)}`, sparkSVG(rpmSpark), '#kunden', false, t.as_of)}
      ${kpi('Plattform-Fehler 1 h', pct(pe?.platform_rate_1h), pe ? `+ Kundenfehler ${pct(pe.customer_rate_1h)} · alle 24 h ${pct(t.error_rate_24h)}` : `alle 24 h: ${pct(t.error_rate_24h)}`, '', '#kunden', pe?.platform_rate_1h > .05, t.as_of)}
      ${kpi('Antwortzeit', `${ms(t.p50_ms_1h)} <small>/ ${ms(t.p95_ms_1h)}</small>`, `p50/p95 1 h · 24 h p95 ${ms(t.p95_ms_24h)}`, '', '#kunden', st.latency?.level === 'warn' ? 'warn' : false, t.as_of)}
      ${kpi('API · Prüfknoten', `${gwOk === true ? '<span class="dot ok"></span> online' : gwOk === false ? '<span class="dot crit"></span> gestört' : '–'}`, isNum(att.total) ? `Prüfknoten ${num(att.up)}/${num(att.total)} aktiv` : 'Attester: kein Stand', '', '#kapazitaet', gwOk === false, [cap.gateway?.as_of, att.as_of].filter(Boolean).sort()[0])}
      ${kpi('Verbrauch heute (UTC)', eur(mon.revenue?.usage_value?.today), `7 T ${eur(mon.revenue?.usage_value?.d7, 0)} · Einzahlungen heute ${eur(mon.revenue?.today, 0)}`, sparkSVG(tuples(mon.revenue?.usage_value?.daily_30d).slice(-15, -1).map(d => d[1]), '--s1'), '#geld', false, mon.revenue?.usage_value?.as_of, 75)}
    </div>
  </section>`;
}

function renderMoney() {
  const m = meta('money'), d = m.data || {}, r = d.revenue || {}, sp = d.spend || {}, uv = r.usage_value || {};
  const ra = r.as_of, sa = sp.as_of, F = esc(FOCUS);
  const daily0 = rows(r.daily_60d).slice(-60), fi = daily0.findIndex(x => x.net > 0), daily = fi > 3 ? daily0.slice(fi - 1) : daily0;
  const focShare = r.focus_share_30d, top = rows(r.top_customers_30d);
  // one window for the whole title: the last 7 calendar days (incl. today) vs the 7 before
  const sum = (a, f) => a.reduce((x, y) => x + f(y), 0);
  const w = daily.slice(-7), wp = daily.slice(-14, -7);
  const tot7 = sum(w, x => x.net), totP = sum(wp, x => x.net), ex7 = sum(w, x => x.net - (x.focus || 0)), exP = sum(wp, x => x.net - (x.focus || 0));
  const chg = (a, b) => b > 0 ? `${a >= b ? '+' : '−'}${nf(0).format(Math.abs(a - b) / b * 100)} %` : '';
  const revTitle = daily.length ? `Einzahlungen 7 Kalendertage ${eur(tot7, 0)} (${chg(tot7, totP) || 'neu'}) — ohne ${FOCUS} ${eur(ex7, 0)} (${chg(ex7, exP) || '–'})` : 'Einzahlungen pro Tag';
  mount('ch-rev', n => columns(n, {cats: daily.map(x => ({label: dshort(new Date(x.date)), long: new Date(x.date).toLocaleDateString(LOC, {weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC'}), partial: x.date === daily.at(-1)?.date})), series: [{name: FOCUS, color: '--s2', values: daily.map(x => x.focus || 0)}, {name: 'Alle anderen', color: '--s1', values: daily.map(x => Math.max(0, x.net - (x.focus || 0)))}], tipfmt: v => eur(v), yfmt: v => tick(v) + ' €'}));
  const ud = tuples(uv.daily_30d).slice(-30);
  mount('ch-use', n => columns(n, {height: 120, cats: ud.map(x => ({label: dshort(new Date(x[0])), long: new Date(x[0]).toLocaleDateString(LOC, {weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC'}), partial: x === ud.at(-1)})), series: [{name: 'Verbrauch', color: '--s1', values: ud.map(x => x[1])}], tipfmt: v => eur(v), yfmt: v => tick(v) + ' €'}));
  const revenueCard = card({title: 'Geld rein', sub: 'Verbrauch = abgerechnete Nutzung · Einzahlungen = Guthaben-Aufladungen (netto, ohne interne Konten) · Tage in UTC' + (r.fx_source ? ' · ' + esc(r.fx_source) : ''), as_of: ra, maxAge: 75, error: r.ok === false ? r.error : null, body: `
    <div class="stats">
      <div class="stat"><div class="s-label">Verbrauch heute</div><div class="s-value">${eur(uv.today)}</div><div class="s-delta muted">Tag läuft noch</div></div>
      <div class="stat"><div class="s-label">Verbrauch 7 T</div><div class="s-value">${eur(uv.d7, 0)}</div><div class="s-delta muted">davon ${F} ${eur(uv.focus_d7, 0)}</div></div>
      <div class="stat"><div class="s-label">Einzahlungen heute</div><div class="s-value">${eur(r.today)}</div><div class="s-delta muted">läuft noch · gestern ${eur(r.yesterday, 0)}</div></div>
      <div class="stat"><div class="s-label">Einzahlungen 7 T</div><div class="s-value">${eur(r.d7, 0)}</div><div class="s-delta">${delta(r.d7, r.d7_prev, {label: 'vs. 7 T davor'})}</div></div>
      <div class="stat"><div class="s-label">Einzahlungen 30 T</div><div class="s-value">${eur(r.d30, 0)}</div><div class="s-delta">${delta(r.d30, r.d30_prev, {label: 'vs. 30 T davor'})}</div></div>
      <div class="stat"><div class="s-label">Zahlende Kunden 30 T</div><div class="s-value">${num(r.payers_30d)}</div><div class="s-delta">${delta(r.payers_30d, r.payers_30d_prev, {label: 'vs. 30 T davor', abs: true})}</div></div>
      <div class="stat"><div class="s-label">Neue Zahler 7 T</div><div class="s-value">${num(r.new_payers_7d)}</div><div class="s-delta">${delta(r.new_payers_7d, r.new_payers_prev_7d, {label: 'vs. 7 T davor', abs: true})}</div></div>
      <div class="stat"><div class="s-label">${F}-Anteil 30 T</div><div class="s-value">${pct(focShare, 0)}</div><div class="s-delta muted">der Einzahlungen</div></div>
      <div class="stat"><div class="s-label">Monat bisher</div><div class="s-value">${eur(r.mtd, 0)}</div><div class="s-delta muted">Einzahlungen seit 1. (UTC)</div></div>
    </div>
    ${ud.length ? `<p class="sub">Verbrauch pro Tag, 30 Tage</p><div class="chart" id="ch-use"></div>` : ''}`});
  const chartCard = card({title: esc(revTitle), sub: `Einzahlungen netto pro Tag seit ${daily.length ? dshort(new Date(daily[0].date)) : '–'} · heutiger Tag läuft noch (blass)`, as_of: ra, maxAge: 75, body: `${legend([{name: 'Alle anderen', color: '--s1'}, {name: FOCUS, color: '--s2'}])}<div class="chart" id="ch-rev"></div>`});
  const custCard = card({title: top.length ? `Top-Kunden 30 Tage — ${esc(custLabel(top[0].label))} ${pct(top[0].share, 0)}` : 'Top-Kunden 30 Tage', sub: 'Einzahlungen netto, Anteil an allen Einzahlungen der 30 Tage', as_of: ra, maxAge: 75, body: top.length ? `<div class="bars">${top.map(c => `<div class="bar-row"><span class="bl">${esc(custLabel(c.label))}</span><span class="bv">${eur(c.net)} · ${pct(c.share, 0)}</span>${hbar(c.share)}</div>`).join('')}</div>
      ${rows(r.new_payers).length ? `<details class="more"><summary>Neue Zahler (14 Tage): ${r.new_payers.length}</summary><div class="tbl-wrap"><table><thead><tr><th>Kunde</th><th class="r">Erste Zahlung</th><th class="r">Netto gesamt</th></tr></thead><tbody>${rows(r.new_payers).map(p => `<tr><td>${esc(custLabel(p.label))}</td><td class="r">${new Date(p.first_paid).toLocaleDateString(LOC, {day: 'numeric', month: 'short'})}</td><td class="r">${eur(p.net)}</td></tr>`).join('')}</tbody></table></div></details>` : ''}` : noData()});
  const burn = sp.burn_eur_per_h, allIn = isNum(sp.burn_all_in_eur_per_h) ? sp.burn_all_in_eur_per_h : burn;
  const stGpu = sp.standing && typeof sp.standing === 'object' ? sp.standing : null;
  const srGpu = sp.short_rentals && typeof sp.short_rentals === 'object' ? sp.short_rentals : null;
  const dv = S.derived?.spend || {}, trackedDays = tuples(dv.days).filter(x => dv.tracked_since && x[0] >= dv.tracked_since).length;
  const now_ = new Date(), dim = new Date(Date.UTC(now_.getUTCFullYear(), now_.getUTCMonth() + 1, 0)).getUTCDate();
  const standingH = stGpu && isNum(stGpu.eur_per_h) ? stGpu.eur_per_h : allIn;
  const runRateMonth = isNum(standingH) ? standingH * 24 * dim : null;
  const useDay = isNum(uv.d7) ? uv.d7 / 7 : null, costDay = isNum(standingH) ? standingH * 24 : null;
  const bal = isNum(useDay) && isNum(costDay) ? useDay - costDay : null;
  const runway = sp.upcloud_runway_days;
  const pts = rows(S.history?.points), spanH = pts.length > 1 ? (new Date(pts.at(-1).t) - new Date(pts[0].t)) / 3.6e6 : 0;
  const fxNote = isNum(sp.fx_usd_per_eur)
    ? `EZB-Kurs 1 € = ${num(sp.fx_usd_per_eur, 4)} $${sp.fx_rate_date ? ' (' + dshort(new Date(sp.fx_rate_date)) + ')' : ''}`
    : (sp.fx_source ? esc(sp.fx_source) : 'EZB-Kurs');
  const spendTitle = stGpu && srGpu
    ? `GPU-Kosten: ${eur(stGpu.eur_per_h, 2)}/h stehend${srGpu.eur_per_h > 0 ? ` + ${eur(srGpu.eur_per_h, 2)}/h Tests` : ' · keine laufenden Tests'}`
    : (isNum(allIn) ? `GPU-Kosten ${eur(allIn, 2)} pro Stunde — bei diesem Tempo ≈ ${eur(runRateMonth, 0)} im Monat` : 'GPU-Kosten');
  const catLabel = c => ({standing: 'Stehend', short_rental: 'Kurzzeit / Test', mixed: 'Gemischt'})[c] || '–';
  const detailRows = stGpu && srGpu
    ? [...rows(stGpu.providers).map(p => ({...p, cat: 'Stehend'})), ...rows(srGpu.providers).map(p => ({...p, cat: 'Kurzzeit / Test'}))]
    : rows(sp.by_provider).filter(p => p.eur_per_h > 0 || p.nodes > 0 || p.today_eur > 0).map(p => ({...p, cat: catLabel(p.category)}));
  const shortJobs = rows(srGpu?.jobs);
  const spendCard = card({title: spendTitle, sub: `Live aus dem Kosten-Monitor (nur gelesen) · nur GPU, ohne CPU-Server, Werbung, Gebühren · ${fxNote}`, as_of: sa, maxAge: 45, error: sp.ok === false ? sp.error : null, body: `
    <div class="stats">
      ${stGpu ? `<div class="stat"><div class="s-label">Stehende GPUs</div><div class="s-value">${eur(stGpu.eur_per_h, 2)}/h</div><div class="s-delta muted">${num(stGpu.nodes)} Knoten · heute ${eur(stGpu.today_eur, 0)} (Betrieb ${eur(stGpu.prod_eur_per_h, 2)}, Validator ${eur(stGpu.validator_eur_per_h, 2)})</div></div>
      <div class="stat"><div class="s-label">Kurzzeit- / Test-Mieten</div><div class="s-value">${eur(srGpu?.eur_per_h, 2)}/h</div><div class="s-delta muted">${num(srGpu?.nodes)} aktiv · heute ${eur(srGpu?.today_eur, 0)}</div></div>` : `<div class="stat"><div class="s-label">Kosten pro Stunde</div><div class="s-value">${eur(allIn, 2)}</div><div class="s-delta muted">davon Kundenbetrieb ${eur(burn, 2)}, Rest SN92-Prüfer/Forschung</div></div>`}
      <div class="stat"><div class="s-label">Gesamt heute (UTC)</div><div class="s-value">${eur(sp.today_eur, 0)}</div><div class="s-delta muted">aktuell ${eur(allIn, 2)}/h · stehend ≈ ${eur(runRateMonth, 0)}/Monat</div></div>
      <div class="stat"><div class="s-label">Monat bisher</div><div class="s-value">${trackedDays >= 3 ? eur(dv.mtd_tracked_eur, 0) : '–'}</div><div class="s-delta muted">${dv.tracked_since ? `erfasst seit ${new Date(dv.tracked_since).toLocaleDateString(LOC, {day: 'numeric', month: 'numeric', timeZone: 'UTC'})} (${trackedDays} Tag${trackedDays === 1 ? '' : 'e'})${trackedDays < 3 ? ' — Wert ab 3 Tagen' : ''}` : 'noch keine Erfassung'}</div></div>
      <div class="stat"><div class="s-label">Tagesbilanz (stehend)</div><div class="s-value">${isNum(bal) ? (bal >= 0 ? '+' : '−') + eur(Math.abs(bal), 0) : '–'}</div><div class="s-delta muted">Verbrauch Ø 7 T ${eur(useDay, 0)} − stehend ${eur(costDay, 0)} pro Tag</div></div>
      <div class="stat"><div class="s-label">UpCloud-Guthaben</div><div class="s-value">${eur(sp.upcloud_credit_eur, 0)}</div><div class="s-delta ${isNum(runway) && runway < .75 ? 'delta bad' : 'muted'}">${isNum(runway) ? `reicht ${runway < 2 ? nf(0).format(runway * 24) + ' h' : nf(1).format(runway) + ' Tage'} beim jetzigen Verbrauch` : 'Reichweite unbekannt'}</div></div>
      <div class="stat"><div class="s-label">Kosten-Verlauf</div>${spanH >= 24 ? sparkSVG(pts.map(p => p.burn), '--s2') : '<div class="s-value muted">–</div>'}<div class="s-delta muted">${spanH >= 24 ? `Kundenbetrieb €/h, letzte ${nf(0).format(spanH / 24)} Tage` : 'Verlauf erscheint nach 1 Tag Erfassung'}</div></div>
    </div>
    ${detailRows.length ? `<details class="more"><summary>Nach Typ &amp; Anbieter</summary><div class="tbl-wrap"><table><thead><tr><th>Anbieter</th><th>Typ</th><th class="r">Knoten</th><th class="r">€/h</th><th class="r">Heute</th></tr></thead><tbody>${detailRows.map(p => `<tr><td>${esc(p.provider)}</td><td>${esc(p.cat)}</td><td class="r">${num(p.nodes)}</td><td class="r">${eur(p.eur_per_h, 2)}</td><td class="r">${isNum(p.today_eur) ? eur(p.today_eur, 2) : '–'}</td></tr>`).join('')}</tbody></table></div>${shortJobs.length ? `<div class="tbl-wrap"><table><thead><tr><th>Kurzzeit- / Test-Job (heute)</th><th class="r">Heute</th></tr></thead><tbody>${shortJobs.map(j => `<tr><td>${esc(j.job)}</td><td class="r">${eur(j.today_eur, 2)}</td></tr>`).join('')}</tbody></table></div>` : ''}</details>` : ''}`});
  const hl = isNum(r.d30) ? `${isNum(bal) ? `Pro Tag ${eur(useDay, 0)} Verbrauch gegen ${eur(costDay, 0)} GPU-Kosten. ` : ''}${eur(r.d30, 0)} eingezahlt in 30 Tagen${isNum(focShare) ? `, ${pct(focShare, 0)} von ${FOCUS}` : ''}.` : 'Umsatzdaten fehlen.';
  return `<section class="sec" id="geld"><header><h2>Geld</h2><span class="sec-sum">${esc(hl)}</span></header>
    ${m.error && !d.revenue ? `<p class="err-note">${esc(m.error)}</p>` : ''}
    ${uv.error ? `<p class="err-note">Quelle nicht verfügbar: ${esc(uv.error)}</p>` : ''}
    <div class="grid g12">${revenueCard}${chartCard}</div>
    <div class="grid g12">${custCard}${spendCard}</div></section>`;
}

function renderTraffic() {
  const m = meta('traffic'), t = m.data || {}, now = t.now || {};
  const raw = rows(t.daily_60d), first = raw.findIndex(d => isNum(d.total) && d.total > 0);
  const days = first > 0 ? raw.slice(first) : raw;
  const models = (() => { const tot = {}; days.forEach(d => Object.entries(d.by_model || {}).forEach(([k, v]) => tot[k] = (tot[k] || 0) + v)); return Object.keys(tot).sort((a, b) => (MODEL_ORDER.indexOf(a) + 1 || 99) - (MODEL_ORDER.indexOf(b) + 1 || 99)); })();
  const shown = models.filter(x => MODEL_ORDER.slice(0, 6).includes(x)).slice(0, 5), other = models.filter(x => !shown.includes(x));
  const series = shown.map(x => ({name: x, color: modelColor(x), values: days.map(d => d.by_model?.[x] || 0)}));
  if (other.length) series.push({name: 'Andere', color: '--s-other', values: days.map(d => other.reduce((a, k) => a + (d.by_model?.[k] || 0), 0))});
  mount('ch-daily', n => columns(n, {cats: days.map(d => ({label: dshort(new Date(d.date)), long: new Date(d.date).toLocaleDateString(LOC, {weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC'}), partial: d.partial})), series, tipfmt: v => num(v)}));
  const curve = tuples(t.curve_24h_vs_last_week);
  mount('ch-curve', n => lines(n, {series: [{name: 'Letzte 24 h', color: '--s1', area: true, pts: curve.map(r => [new Date(r[0]), r[1]])}, {name: 'Gleiche Zeit vor 7 Tagen', color: '--muted', dash: true, pts: curve.map(r => [new Date(r[0]), r[2]])}]}));
  const cells = tuples(t.heatmap_28d).filter(([w, h, v]) => Number.isInteger(w) && w >= 0 && w < 7 && Number.isInteger(h) && h >= 0 && h < 24 && isNum(v));
  mount('ch-heat', n => heatmap(n, cells));
  const d24 = isNum(now.requests_24h) && isNum(now.requests_prev_24h) && now.requests_prev_24h ? (now.requests_24h - now.requests_prev_24h) / now.requests_prev_24h : null;
  const wk = curve.reduce((a, r) => a + (r[1] || 0), 0), wkPrev = curve.reduce((a, r) => a + (r[2] || 0), 0);
  const curveTitle = wkPrev ? `Letzte 24 h ${wk >= wkPrev ? '+' : '−'}${nf(0).format(Math.abs(wk - wkPrev) / wkPrev * 100)} % gegenüber der Vorwoche` : 'Letzte 24 h gegenüber der Vorwoche';
  const last7 = days.filter(d => !d.partial).slice(-7).reduce((a, d) => a + d.total, 0), prev7 = days.filter(d => !d.partial).slice(-14, -7).reduce((a, d) => a + d.total, 0);
  const wiz7 = days.filter(d => !d.partial).slice(-7).reduce((a, d) => a + (d.focus || 0), 0);
  const dailyTitle = prev7 ? `${compact(last7)} Anfragen in 7 Tagen (${last7 >= prev7 ? '+' : '−'}${nf(0).format(Math.abs(last7 - prev7) / prev7 * 100)} %), ${pct(last7 ? wiz7 / last7 : null, 0)} von ${esc(FOCUS)}` : 'Anfragen pro Tag nach Modell';
  const peak = cells.reduce((b, c) => c[2] > (b?.[2] || 0) ? c : b, null);
  const mt = rows(t.models_24h);
  const cust = t.customers_7d || {};
  const sig = meta('money').data?.revenue?.signups || {};
  const sigDaily = tuples(sig.daily_30d), customerRows = rows(cust.top);
  mount('ch-sig', n => columns(n, {height: 120, cats: sigDaily.map(r => ({label: dshort(new Date(r[0])), long: new Date(r[0]).toLocaleDateString(LOC, {weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC'})})), series: [{name: 'Registrierungen', color: '--s1', values: sigDaily.map(r => r[1])}]}));
  return `<section class="sec" id="kunden"><header><h2>Kunden &amp; Traffic</h2><span class="sec-sum">${isNum(now.requests_24h) ? `${compact(now.requests_24h)} Anfragen in 24 h ${d24 !== null ? `(${d24 >= 0 ? '+' : '−'}${nf(0).format(Math.abs(d24) * 100)} % gegenüber den 24 h davor)` : ''}, ${num(cust.active_accounts)} aktive Konten in 7 Tagen.` : 'Keine Traffic-Daten.'}</span></header>
    ${sourceNotes(m)}
    <div class="grid g21">
      ${card({title: esc(dailyTitle), sub: `${days.length < raw.length ? 'Seit Beginn der Log-Aufbewahrung (' + dshort(new Date(days[0].date)) + ')' : '60 Tage'}, nach Modell · Tag in UTC`, as_of: sourceError(t, 'daily_60d') ? null : m.as_of, maxAge: 30, body: `${legend(series.map(s => ({name: s.name, color: s.color})))}<div class="chart" id="ch-daily"></div>`})}
      ${card({title: esc(curveTitle), sub: 'Anfragen pro Stunde, Uhrzeit Berlin', as_of: sourceError(t, 'curve_24h_vs_last_week') ? null : m.as_of, maxAge: 30, body: `${legend([{name: 'Letzte 24 h', color: '--s1', kind: 'line'}, {name: 'Vor 7 Tagen', color: '--muted', kind: 'dash'}])}<div class="chart" id="ch-curve"></div>`})}
    </div>
    <div class="grid g21">
      ${card({title: mt.length ? `Modelle 24 h — ${esc(modelName(mt[0].model))} trägt ${pct(mt[0].requests / mt.reduce((a, x) => a + x.requests, 0), 0)}` : 'Modelle 24 h', sub: 'Latenz über erfolgreiche Anfragen', as_of: sourceError(t, 'models_24h') ? null : m.as_of, maxAge: 30, body: mt.length ? `<div class="tbl-wrap"><table><thead><tr><th>Modell</th><th class="r">Anfragen</th><th class="r hide-sm">Δ 24 h davor</th><th class="r">Fehler</th><th class="r hide-sm">p50</th><th class="r">p95</th></tr></thead><tbody>${mt.map(x => `<tr><td><span class="legend"><span><i data-c="${modelColor(x.model)}"></i>${esc(modelName(x.model))}</span></span></td><td class="r">${num(x.requests)}</td><td class="r hide-sm">${delta(x.requests, x.requests_prev_24h, {neutral: !['none', 'unknown', 'overloaded'].includes(x.model), upGood: false})}</td><td class="r">${x.error_rate > .05 ? '⚠ ' : ''}${pct(x.error_rate)}</td><td class="r hide-sm">${ms(x.p50_ms)}</td><td class="r">${ms(x.p95_ms)}</td></tr>`).join('')}</tbody></table></div>` : noData()})}
      ${card({title: peak ? `Meiste Last: ${wd[peak[0]]} ${peak[1]}–${peak[1] + 1} Uhr UTC (Summe 4 Wochen)` : 'Wochentag × Stunde', sub: `Anfragen der letzten 4 Wochen, Uhrzeit UTC, kräftigere Farbe = mehr · ${FOCUS} prägt das Bild im ausgewählten Zeitraum`, as_of: sourceError(t, 'heatmap_28d') ? null : m.as_of, maxAge: 30, body: `<div class="chart" id="ch-heat"></div>`})}
    </div>
    <div class="grid g2">
      ${card({title: customerRows.length ? `Aktivste Konten 7 Tage — ${esc(custLabel(customerRows[0].label))} ${pct(customerRows[0].share, 0)}` : 'Aktivste Konten 7 Tage', sub: `${num(cust.active_accounts)} aktive Konten ${delta(cust.active_accounts, cust.active_accounts_prev_7d, {label: 'vs. Vorwoche', abs: true})}`, as_of: m.as_of, maxAge: 30, body: customerRows.length ? `<div class="bars">${customerRows.map(c => `<div class="bar-row"><span class="bl">${esc(custLabel(c.label))}</span><span class="bv">${compact(c.requests)} · ${pct(c.share, c.share < .01 ? 1 : 0)}</span>${hbar(c.share)}</div>`).join('')}</div>` : noData()})}
      ${card({title: `Registrierungen: ${num(sig.d7)} in 7 Tagen`, sub: `${delta(sig.d7, sig.d7_prev, {label: 'vs. Vorwoche', abs: true})} · heute ${num(sig.today)} · Erstzahler 30 T: ${num(sigDaily.reduce((a, r) => a + (r[2] || 0), 0))}`, as_of: meta('money').data?.revenue?.as_of, maxAge: 75, body: sigDaily.length ? '<div class="chart" id="ch-sig"></div>' : noData()})}
    </div></section>`;
}

const PROVIDER_NAMES = {upcloud: 'UpCloud', gpuserverhub: 'GPUServerHub', verda: 'Verda', reax: 'REAX-Subnetz', borrowed: 'Geliehen'};
const providerName = key => PROVIDER_NAMES[key] || key || 'Unbekannt';
const roleName = server => ({Sandy: 'Steuerung & Automatisierung', LeChonk: 'Agenten, Rechenjobs & Datenbankreplik', 'sandy-prod': 'Produktivdienste & Datenbanken'})[server];

function renderFleetSources(c) {
  const registry = rows(c.registry?.list), lanes = rows(c.autoscalers?.list);
  const providers = ['upcloud', 'gpuserverhub', 'verda', 'reax'];
  const providerRows = providers.map(provider => {
    const nodes = registry.filter(n => n.provider === provider);
    const active = nodes.filter(n => n.active === true);
    return [providerName(provider), registry.length ? `${num(active.length)} aktiv · ${num(nodes.length)} registriert` : 'kein Stand'];
  });
  const borrowed = registry.filter(n => n.borrowed === true || n.provider === 'borrowed');
  const borrowedActive = borrowed.filter(n => n.active === true);
  providerRows.push(['Bekannte Leihknoten', borrowed.length
    ? `${num(borrowedActive.length)} aktiv · ${num(borrowed.length)} registriert` : 'keine Zuordnung verfügbar']);
  const scales = lanes.map(lane => `<li><span class="t">${esc(lane.name)}</span><span class="v">${num(lane.active)} / ${num(lane.max_nodes)}</span><span class="m">${esc(lane.provider || 'anbieterabhängig')} · ${lane.timer_active ? 'Timer aktiv' : 'Timer inaktiv'}</span><span class="vm">${ageTag(lane.as_of, 30)}</span></li>`).join('');
  return `<div class="grid g2">
    ${card({title: 'Anbieter im Routing-Register', sub: 'Aktive Replikate mit gültigem Lease · Standby-Datenbank', as_of: c.registry?.as_of, maxAge: 30,
      body: `<dl class="kv">${providerRows.map(([label, value]) => `<dt>${esc(label)}</dt><dd>${esc(value)}</dd>`).join('')}</dl>`})}
    ${card({title: 'Burst-Autoscaler', sub: 'Provisionierte Instanzen / konfiguriertes Maximum je Spur', as_of: c.autoscalers?.as_of, maxAge: 30,
      body: scales ? `<ul class="rl">${scales}</ul>` : noData()})}
  </div>`;
}

function renderLineup(data) {
  const lineup = rows(data?.list);
  const inputLabel = item => (item.image_input === true || arr(item.modalities).includes('image')) ? 'Text + Bild' : 'Text';
  const retireNote = item => item.deprecated
    ? ` <span class="small">· läuft aus${item.retires_at ? ' ' + new Date(item.retires_at).toLocaleDateString(LOC, {day: 'numeric', month: 'numeric', year: 'numeric', timeZone: 'UTC'}) : ''}</span>`
    : '';
  return card({title: 'Jev-compatible Modelle', sub: 'Öffentliches API-Modellverzeichnis von decisionmodels.io (ohne eingestellte Modelle)', as_of: data?.as_of, maxAge: 30,
    body: lineup.length ? `<div class="tbl-wrap"><table><thead><tr><th>Modell</th><th>API-ID</th><th>Eingabe</th><th>Tarife</th></tr></thead>
      <tbody>${lineup.map(item => `<tr><td>${esc(item.name)}${retireNote(item)}</td><td>${esc(item.id)}</td><td>${esc(inputLabel(item))}</td><td>${[item.eu && 'EU', item.global && 'Global'].filter(Boolean).join(' · ') || '–'}</td></tr>`).join('')}</tbody></table></div>` : noData()});
}

// "hidden blocker in <job> for 1.7 h, no card, owner running: ..." -> ein kurzer deutscher Satz
function plainFinding(f) {
  const t = String(f), b = /^hidden blocker in (\S+) for ([\d.]+) h, no card, owner (not running|running)/.exec(t);
  if (b) return `${b[1]} wartet seit ${num(+b[2], 1)} h ohne Karte an dich${b[3] === 'running' ? '' : ' (Job läuft gerade nicht)'}`;
  return t.length > 160 ? t.slice(0, 157) + ' …' : t;
}

function renderMilestones(m) {
  return `<div class="grid g3">${['round2', 'mining_v2', 'reax14'].map(key => {
    const item = m?.[key];
    // Meldungen werden von Hand gepflegt: nach sieben Tagen ausblenden statt Altes zu zeigen.
    const fresh = item?.as_of && Date.now() - Date.parse(item.as_of) < 7 * 86400000;
    return fresh ? card({title: esc(item.label), sub: esc(item.status), as_of: item.as_of, maxAge: 48 * 60,
      body: item.starts_at ? `<p class="sub">${new Date(item.starts_at).toLocaleString(LOC, {weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'UTC'})} UTC</p>` : noData(item.detail)}) : '';
  }).join('')}</div>`;
}

function renderCapacity() {
  const m = meta('capacity'), c = m.data || {};
  const nodes = rows(c.nodes), models = rows(c.models), sat = c.saturation || {};
  const serving = nodes.filter(n => n.state === 'serving').length;
  const stateWord = {serving: 'bedient', idle: 'leer', starting: 'startet', draining: 'fährt runter', down: 'aus'};
  const stateLvl = {serving: 'ok', idle: 'warn', starting: 'warn', draining: 'warn', down: 'crit'};
  const kindWord = {base: 'fest', burst: 'Zusatz (Burst)', rental: 'gemietet'};
  const maxReq = Math.max(1, ...nodes.map(n => n.req_15m || 0));
  const hl = nodes.length ? `${serving} von ${nodes.length} Knoten bedienen Anfragen; ${num(sat.capacity_rejections_1h)} Kapazitäts-Ablehnungen in der letzten Stunde.` : 'Keine Flottendaten.';
  return `<section class="sec" id="kapazitaet"><header><h2>Kapazität</h2><span class="sec-sum">${esc(hl)}</span></header>
    ${sourceNotes(m)}
    <div class="grid g21">
      ${card({title: `Flotte: ${serving} von ${nodes.length} Knoten bedienen${c.burst?.active ? `, ${c.burst.active} Burst aktiv` : ''}`, sub: 'Auslastung = Anfragen der letzten 15 min je Knoten; „leer“ = bereit, aber ohne Anfragen', as_of: m.as_of, maxAge: 30, body: nodes.length ? (() => {
        const order = {serving: 0, starting: 1, draining: 2, idle: 3, down: 4};
        const sorted = nodes.slice().sort((a, b) => (order[a.state] ?? 5) - (order[b.state] ?? 5) || (b.req_15m || 0) - (a.req_15m || 0));
        const row = n => `<li><span class="t"><span class="dot ${stateLvl[n.state] || 'off'}" aria-hidden="true"></span><span title="${esc(n.name)}">${esc(shortNode(n.name))}</span></span><span class="v">${isNum(n.req_15m) ? num(n.req_15m) : '–'}</span><span class="m">${esc([arr(n.models).join(', '), providerName(n.provider), kindWord[n.kind] || n.kind, n.gpu].filter(Boolean).join(' · '))}</span><span class="vm muted">${n.state ? esc(stateWord[n.state] || n.state) : 'Maschine'}</span>${isNum(n.req_15m) && n.req_15m > 0 ? `<span class="full">${hbar(n.req_15m / maxReq)}</span>` : ''}</li>`;
        return `<ul class="rl">${sorted.slice(0, 10).map(row).join('')}</ul>${sorted.length > 10 ? `<details class="more"><summary>Weitere ${sorted.length - 10} Knoten</summary><ul class="rl">${sorted.slice(10).map(row).join('')}</ul></details>` : ''}`; })() : noData()})}
      ${card({title: 'Sättigung', sub: 'Gateway, Attester und Warteschlange', as_of: m.as_of, maxAge: 30, body: `
        <dl class="kv">
          <dt>Gateway</dt><dd>${c.gateway ? `<span class="pill ${c.gateway.ok ? 'ok' : 'crit'}"><span class="dot ${c.gateway.ok ? 'ok' : 'crit'}"></span>${c.gateway.ok ? 'online' : 'gestört'}</span>` : '–'}</dd>
          <dt>Attester (Prüfknoten)</dt><dd>${isNum(c.attesters?.total) ? `${num(c.attesters.up)} / ${num(c.attesters.total)} aktiv` : '–'}</dd>
          <dt>Kapazitäts-Ablehnungen 1 h</dt><dd>${num(sat.capacity_rejections_1h)}</dd>
          <dt>Wartezeit p95 1 h</dt><dd>${ms(sat.queue_wait_p95_ms_1h)}</dd>
          <dt>Burst-Knoten aktiv</dt><dd>${num(c.burst?.active)}</dd>
          <dt>Freie Angebote am Markt</dt><dd>${isNum(c.market?.available_offers) ? `${num(c.market.available_offers)} von ${num(c.market.checked)}${isNum(c.market.unknown) ? ` · ${num(c.market.unknown)} unbekannt` : ''}` : '–'}</dd>
        </dl>
        <p class="sub">Attester gilt als aktiv, wenn er in den letzten 3 Minuten bestätigt hat. Marktangebote = freie GPU-Angebote je Modell/Region/GPU-Typ.</p>`})}
    </div>
    ${renderFleetSources(c)}
    ${card({title: 'Wo läuft welches Modell', sub: 'Lineup-Modelle, Knoten und Anfragen der letzten 15 min', as_of: m.as_of, maxAge: 30, body: models.length ? `<ul class="rl">${models.slice().sort((a, b) => (b.req_15m || 0) - (a.req_15m || 0)).map(x => `<li><span class="t"><i class="sw" data-c="${modelColor(x.model)}"></i><span>${esc(x.model)}</span></span><span class="v">${num(x.req_15m)} <span class="muted">Anfr.</span></span><span class="m full">${arr(x.nodes).length ? `${arr(x.nodes).length} Knoten: ${esc(arr(x.nodes).filter(n => typeof n === 'string').map(shortNode).join(', '))}` : ''}</span>${arr(x.nodes).length ? '' : '<span class="full"><span class="pill crit"><span class="dot crit"></span>auf keinem Knoten</span></span>'}</li>`).join('')}</ul>` : noData()})}
  </section>`;
}

function renderSN92() {
  const m = meta('sn92'), s = m.data || {};
  const rk = rows(s.rankings).filter(x => typeof x.index === 'string'), sub = s.subnet || {};
  const best = rk.filter(x => isNum(x.rank)).sort((a, b) => a.rank / (a.of || 1) - b.rank / (b.of || 1))[0];
  const hl = best ? `Bestes Ergebnis: ${best.model} auf Platz ${best.rank} von ${best.of} im ${best.index}.` : 'Keine Ranking-Daten.';
  const subRows = [];
  if (sub.validator) subRows.push(['Validator', `Block ${num(sub.validator.block)} · v${sub.validator.version || '?'}`]);
  if (sub.weights) subRows.push(['Gewicht Subnetz-Owner (UID ' + (sub.weights.owner_uid ?? '?') + ')', pct(sub.weights.owner_weight, 1)], ['Gewicht Referenzmodell (UID ' + (sub.weights.anchor_uid ?? '?') + ')', pct(sub.weights.anchor_weight, 2)]);
  rows(sub.engine_tracks?.list).forEach(t => subRows.push([`Engine-Track ${t.track}`, `Spitzenreiter UID ${t.champion_uid ?? '–'}${isNum(t.score) ? ' · Ratio ' + num(t.score, 2) : ''}${t.challenger_uid != null ? ' · Herausforderer ' + t.challenger_uid : ''}${t.status === 'paused' ? ' · pausiert' : ''}`]));
  rows(sub.miner_tracks?.list).forEach(t => {
    const statusNote = t.status === 'paused' ? ' · pausiert' : '';
    const winNote = t.window ? ` (Stand ${t.window})` : (t.since ? ' seit ' + new Date(t.since).toLocaleDateString(LOC, {day: 'numeric', month: 'short'}) : '');
    subRows.push([`Miner-Track ${t.track}${sub.miner_tracks?.partial ? ' (Stand unvollständig)' : ''}`, `Spitzenreiter UID ${t.champion_uid ?? '–'}${isNum(t.score) ? ' · Score ' + num(t.score, 2) : ''}${winNote}${statusNote}`]);
    if (isNum(t.entries_total)) {
      subRows.push(['Einreichungen', `${num(t.entries_total)} gesamt (${num(t.miners_count)} Miner) · ${num(t.done)} bewertet · Warteschlange ${num(t.queue_len)}`]);
    } else {
      const b = t.miners_by_status || {};
      subRows.push(['Einreichungen', `${num(Object.values(b).reduce((a, x) => a + x, 0))} gesamt · ${num(b.pending_confirm || 0)} in Prüfung · Warteschlange ${num(t.queue_len)}`]);
    }
  });
  const em = sub.emissions;
  if (em && em.ok !== false && isNum(em.total_alpha_per_tempo)) {
    subRows.push(['Emissionen (Chain)', `${num(em.total_alpha_per_tempo, 1)} α/Tempo (≈ ${num(em.total_alpha_per_day, 0)} α/Tag${isNum(em.total_tao_per_day) ? ', ≈ ' + num(em.total_tao_per_day, 1) + ' TAO/Tag' : ''}) · ${num(em.active_emitters)} UIDs · Block ${num(em.block)}`]);
    if (isNum(em.price_tao_per_alpha)) {
      subRows.push(['Alpha-Kurs · Pool', `${num(em.price_tao_per_alpha, 4)} TAO/α${isNum(em.tao_in) ? ' · Pool ' + num(em.tao_in, 0) + ' TAO' : ''}${isNum(em.miners_alpha_per_day) ? ' · ohne UID 3: ≈ ' + num(em.miners_alpha_per_day, 0) + ' α/Tag' : ''}`]);
    }
  } else {
    subRows.push(['Emissionen', em?.ok === false ? 'kein aktueller Stand' : '–']);
  }
  const idxOrder = idx => ({'HF Decision Index': 0, 'Decision Bench': 1, 'AA DI v2': 2})[idx] ?? 9;
  const rkSorted = rk.slice().sort((a, b) => idxOrder(a.index) - idxOrder(b.index) || (a.rank ?? 999) - (b.rank ?? 999) || String(a.model).localeCompare(String(b.model)));
  const rkStatus = x => isNum(x.rank)
    ? `<span class="rank">${num(x.rank)}</span> <span class="muted">/ ${num(x.of)}</span>`
    : `<span class="muted">${x.status === 'submitted' ? 'eingereicht · nicht gelistet' : x.index.startsWith('AA') ? 'nicht im AA-Abzug' : 'nicht gelistet'}</span>`;
  const rkSub = x => x.detail
    ? `${esc(x.index)} · ${esc(x.detail)} · ${x.as_of ? ago(x.as_of) : ''}`
    : `${esc(x.index)} · Score ${isNum(x.score) ? num(x.score, 1) : '–'} · ${x.as_of ? ago(x.as_of) : ''}`;
  const subStamps = [sub.validator?.as_of, sub.engine_tracks?.as_of, sub.miner_tracks?.as_of, sub.emissions?.as_of].filter(Boolean).sort();
  return `<section class="sec" id="sn92"><header><h2>SN92 &amp; Modelle</h2><span class="sec-sum">${esc(hl)}</span></header>
    ${sourceNotes({...m, error: null})}
    ${renderMilestones(s.milestones)}
    ${renderLineup(meta('capacity').data?.lineup)}
    <div class="grid g21">
      ${card({title: 'Unsere Modelle in den Rankings', sub: 'HF Decision Index, Decision Bench und AA DI v2 · Nur eigene Modelle · Offizielle Seiten · Stand je Zeile', as_of: rk.filter(x => x.as_of).map(x => x.as_of).sort()[0] || m.as_of, maxAge: 60 * 24, error: m.error, body: rkSorted.length ? `<ul class="rl">${rkSorted.map(x => `<li><span class="t"><span>${esc(x.model)}</span></span><span class="v">${rkStatus(x)}</span><span class="m">${rkSub(x)}</span><span class="vm">${isNum(x.previous_rank) && isNum(x.rank) ? delta(-x.rank, -x.previous_rank, {abs: true, label: 'Plätze seit ' + (x.previous_as_of ? dshort(new Date(x.previous_as_of)) : 'davor')}) : ''}</span></li>`).join('')}</ul>` : noData()})}
      ${card({title: 'Subnetz 92', sub: 'Spitzenreiter, Einreichungen, Gewichte und direkte Chain-Emissionen', as_of: subStamps[0] || sub.as_of || m.as_of, maxAge: 60 * 24, body: subRows.length ? `<dl class="kv">${subRows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl><p class="sub">Gewichte = Anteil im Gewichtsvektor unseres Validators; Emissionen direkt von der Finney-Chain (ohne TaoStats).</p>` : noData()})}
    </div></section>`;
}

function loadChart(node, row, end) {
  const start = end - 86400000;
  const pts = rows(row.history).filter(p => isNum(p.t) && isNum(p.mean_load1) && isNum(p.max_load1) && p.t * 1000 >= start - 600000 && p.t * 1000 <= end);
  const W = node.clientWidth || 320, H = 126, L = 28, R = W - 78, T = 12, B = 104;
  const ymax = niceMax(Math.max(row.hard_load * 1.2, ...pts.map(p => p.max_load1)));
  const X = t => Math.max(L, Math.min(R, L + (t - start) / 86400000 * (R - L)));
  const Y = v => B - v / ymax * (B - T);
  const svg = el('svg', {viewBox: `0 0 ${W} ${H}`, height: H, role: 'img', 'aria-label': `${row.server}: letzte 24 Stunden, Mittelwert und Maximum je 10 Minuten. Weiche Grenze ${num(row.soft_load, 1)}, harte Grenze ${num(row.hard_load, 1)}.`}, node);
  el('line', {x1: L, x2: R, y1: B, y2: B, class: 'base-l'}, svg);
  const zero = el('text', {x: L - 6, y: B + 3, 'text-anchor': 'end'}, svg); zero.textContent = '0';
  // Preserve missing buckets as gaps, rather than invented zeroes.
  const segments = [];
  pts.forEach(p => {
    if (!segments.length || p.t - segments.at(-1).at(-1).t > 600) segments.push([]);
    segments.at(-1).push(p);
  });
  for (const segment of segments) {
    const path = key => segment.map((p, i) => `${i ? 'L' : 'M'}${X(p.t * 1000)},${Y(p[key])}`).join('');
    el('path', {d: path('max_load1') + `L${X(Math.min(end, (segment.at(-1).t + 600) * 1000))},${Y(segment.at(-1).max_load1)}V${B}H${X(segment[0].t * 1000)}Z`, fill: 'var(--s1)', 'fill-opacity': '.12'}, svg);
    el('path', {d: path('mean_load1'), fill: 'none', stroke: 'var(--s1)', 'stroke-width': 2, 'stroke-linejoin': 'round'}, svg);
    segment.forEach(p => {
      const dot = el('circle', {cx: X(p.t * 1000), cy: Y(p.mean_load1), r: 2, fill: 'var(--s1)'}, svg);
      el('title', {}, dot).textContent = `${hhmm(new Date(p.t * 1000))} · Ø ${num(p.mean_load1, 1)} · Max. ${num(p.max_load1, 1)}`;
    });
  }
  const labelY = {soft_load: Math.min(B - 2, Y(row.soft_load) + 4)};
  labelY.hard_load = Math.min(Y(row.hard_load) + 4, labelY.soft_load - 14);
  [['soft_load', 'weich', '--warn-ink'], ['hard_load', 'hart', '--bad-ink']].forEach(([key, name, color]) => {
    const y = Y(row[key]);
    el('line', {x1: L, x2: R, y1: y, y2: y, stroke: `var(${color})`, 'stroke-width': 1.5, 'stroke-dasharray': '5 4'}, svg);
    el('line', {x1: R, x2: R + 4, y1: y, y2: labelY[key] - 4, stroke: `var(${color})`}, svg);
    const label = el('text', {x: R + 6, y: labelY[key], class: `load-${key}`}, svg); label.textContent = `${name} ${num(row[key], 1)}`;
  });
  [[L, 'vor 24 h', 'start'], [R, 'jetzt', 'end']].forEach(([x, text, anchor]) => {
    const label = el('text', {x, y: H - 4, 'text-anchor': anchor}, svg); label.textContent = text;
  });
}

function placementLine(p) {
  // sandy-load-rebalance-20261204: agent sessions per host and the share of job starts placed on LeChonk (24 h)
  if (!p || p.ok !== true) return '';
  const s = p.sessions || {};
  const st = p.starts_24h || {};
  const share = isNum(p.lechonk_share) ? `${num(p.lechonk_share * 100, 0)} %` : '–';
  return `<p class="sub">Agenten-Sitzungen jetzt: Sandy <b class="num">${isNum(s.sandy) ? num(s.sandy) : '–'}</b> · LeChonk <b class="num">${isNum(s.lechonk) ? num(s.lechonk) : '–'}</b> · Starts der letzten 24 h auf LeChonk: <b class="num">${share}</b> (${isNum(st.lechonk) ? num(st.lechonk) : '–'} von ${isNum(st.lechonk) && isNum(st.sandy) ? num(st.lechonk + st.sandy) : '–'}${isNum(p.rerouted_24h) && p.rerouted_24h ? `, davon ${num(p.rerouted_24h)} wegen Sandy-Last umgeleitet` : ''})</p>`;
}

function renderLoad(block) {
  const hosts = ['sandy', 'lechonk'].map(host => rows(block?.hosts).find(r => r.host === host) || {host, server: host === 'sandy' ? 'Sandy' : 'LeChonk'});
  const body = hosts.map(row => {
    const fresh = row.ok === true && row.as_of && Date.now() - new Date(row.as_of) <= 600000;  // load-only refresh every 2 min (sandy-load-rebalance-20261204)
    if (!fresh || ![row.load1, row.load5, row.threads, row.soft_load, row.hard_load].every(isNum)) {
      return `<div class="load-row"><div><strong>${esc(row.server)}</strong><p class="sub">Last nicht verfügbar${row.as_of ? ' · letzter Stand ' + esc(ago(row.as_of)) : ''}</p></div><p class="muted">Keine aktuelle Messung (höchstens 10 Min. alt erforderlich).</p></div>`;
    }
    const verdict = ({ok: ['ok', 'unter der weichen Grenze'], soft: ['warn', 'weiche Grenze erreicht'], hard: ['crit', 'harte Grenze erreicht']})[row.verdict] || ['off', 'Bewertung unbekannt'];
    const id = `ch-load-${row.host}`;
    const end = Date.parse(block.window_end) || Date.now();
    mount(id, n => loadChart(n, row, end));
    return `<div class="load-row"><div><div class="load-heading"><strong>${esc(row.server)}</strong><span class="age">${esc(ago(row.as_of).replace(' min', ' Min.'))}</span></div><p class="load-value ${verdict[0]}">1-min-Last <b class="num">${num(row.load1, 1)}</b> von ${num(row.threads)} Threads</p><p class="sub">5-min-Last ${num(row.load5, 1)} · <span class="pill ${verdict[0]}">${verdict[1]}</span></p></div><div><div class="chart load-chart" id="${id}"></div>${arr(row.history).length ? '' : '<p class="sub">Noch kein Verlauf verfügbar.</p>'}</div></div>`;
  }).join('') + placementLine(block?.placement);
  return card({title: 'Serverlast', sub: 'Letzte 24 h · Linie: Mittelwert · Fläche: Maximum je 10 Min. · Lücken: keine Messung', as_of: block?.as_of, maxAge: 10, id: 'serverlast', body});
}

function renderOps() {
  const m = meta('ops'), o = m.data || {};
  const q0 = rows(o.quota).filter(q => typeof q.engine === 'string');
  const quota = ['claude-A', 'claude-B', 'claude-C', 'codex', 'devin'].map(engine => q0.find(q => q.engine === engine) || {engine});
  const u = o.urgent_7d || {}, jobs = o.jobs || {}, disk = rows(o.disk), h = o.health || {};
  const fu = h.failed_units || {};
  const fuN = Object.values(fu).reduce((a, b) => a + (b || 0), 0);
  const fullest = disk.filter(d => isNum(d.used_pct)).sort((a, b) => b.used_pct - a.used_pct)[0];
  const hl = `${num(jobs.running)} Agenten-Jobs laufen; ${num(u.forwarded)} dringende Meldungen an dich in 7 Tagen, ${num(u.absorbed)} vom Filter abgefangen${fullest ? `; vollster Server ${fullest.server} mit ${nf(0).format(fullest.used_pct)} %` : ''}.`;
  const ud = tuples(u.daily), jobRows = rows(jobs.list), findings = arr(h.findings);
  mount('ch-urg', n => columns(n, {height: 110, cats: ud.map(r => ({label: new Date(r[0]).toLocaleDateString(LOC, {weekday: 'short', timeZone: 'UTC'}), long: new Date(r[0]).toLocaleDateString(LOC, {weekday: 'long', day: 'numeric', month: 'short', timeZone: 'UTC'})})), series: [{name: 'Abgefangen', color: '--s-other', values: ud.map(r => r[2])}, {name: 'An dich weitergeleitet', color: '--s1', values: ud.map(r => r[1])}]}));
  return `<section class="sec" id="betrieb"><header><h2>Betrieb</h2><span class="sec-sum">${esc(hl)}</span></header>
    ${sourceNotes(m)}
    ${card({title: 'Server und Aufgaben', sub: 'Stand der Infrastruktur', as_of: disk.map(d => d.as_of).filter(Boolean).sort()[0], maxAge: 45,
      body: `<dl class="kv">${['Sandy','LeChonk','sandy-prod'].map(server => `<dt>${server}</dt><dd>${esc(roleName(server))}</dd>`).join('')}</dl>`})}
    <div class="grid g3">
      ${card({title: `Dringend 7 Tage: ${num(u.forwarded)} weitergeleitet`, sub: `${num(u.absorbed)} vom Dringend-Filter abgefangen`, as_of: u.as_of, error: u.error, maxAge: 180, body: ud.length ? `${legend([{name: 'An dich', color: '--s1'}, {name: 'Abgefangen', color: '--s-other'}])}<div class="chart" id="ch-urg"></div>` : noData()})}
      ${card({title: 'Server-Speicher', sub: 'Systemplatten und LeChonk /home', as_of: disk.map(d => d.as_of).filter(Boolean).sort()[0] || m.as_of, maxAge: 45, body: disk.length ? `<div class="bars">${disk.map(d => `<div class="meter-row"><span>${d.used_pct >= 85 ? '⚠ ' : ''}${esc(d.server)} ${esc(d.path || "/")}</span><span class="num muted">${nf(0).format(d.used_pct)} % · ${num(d.free_gb)} GB frei${isNum(d.total_gb) ? ` / ${d.total_gb >= 1000 ? num(d.total_gb / 1000, 1) + " TB" : num(d.total_gb) + " GB"}` : ""}</span>${meterSVG(d.used_pct / 100, .85, .92)}</div>`).join('')}</div>` : noData()})}
      ${card({title: 'Kontingente der Agenten', sub: 'Verbrauch; Strich = Soll-Tempo bis zum Reset (darunter = im Plan)', as_of: quota.map(q => q.as_of).filter(Boolean).sort()[0] || m.as_of, maxAge: 45, body: quota.length ? `<div class="bars">${quota.map(q => `<div class="meter-row"><span>${esc(q.engine.replace(/^claude-([ABC])$/, 'Claude $1').replace(/^codex$/, 'Codex').replace(/^devin$/, 'Devin'))}</span><span class="num muted">${isNum(q.used_pct) ? pct(q.used_pct / 100, 0) : 'kein Stand'}${isNum(q.pace_pct) ? ` · Soll ${pct(q.pace_pct / 100, 0)}` : ''}</span>${isNum(q.used_pct) ? meterSVG(q.used_pct / 100, .8, .95, isNum(q.pace_pct) ? q.pace_pct / 100 : undefined) : ''}</div>`).join('')}</div>` : noData()})}
    </div>
    ${renderLoad(o.load)}
    <div class="grid g2">
      ${card({title: `${num(jobs.running)} Agenten-Jobs laufen`, sub: 'Jobs mit aktivem Prozess', as_of: jobs.as_of || m.as_of, maxAge: 45, body: jobRows.length ? `<div class="tbl-wrap"><table><thead><tr><th>Job</th><th>Engine</th><th class="r">seit</th></tr></thead><tbody>${jobRows.slice(0, 8).map(j => `<tr><td>${esc(j.name)}</td><td>${esc(j.engine || '')}</td><td class="r">${j.started ? ago(j.started).replace('vor ', '') : '–'}</td></tr>`).join('')}</tbody></table></div>${jobRows.length > 8 ? `<details class="more"><summary>Alle ${jobRows.length} anzeigen</summary><div class="tbl-wrap"><table><tbody>${jobRows.slice(8).map(j => `<tr><td>${esc(j.name)}</td><td>${esc(j.engine || '')}</td><td class="r">${j.started ? ago(j.started).replace('vor ', '') : '–'}</td></tr>`).join('')}</tbody></table></div></details>` : ''}` : noData('Keine laufenden Jobs gefunden.')})}
      ${card({title: fuN ? `${fuN} fehlgeschlagene Dienste` : 'Alle Dienste laufen', sub: `Sandy ${num(fu.Sandy)} · LeChonk ${num(fu.LeChonk)} · sandy-prod ${num(fu['sandy-prod'])}`, as_of: h.as_of, maxAge: 90, body: findings.length ? `<ul class="reasons">${findings.slice(0, 6).map(f => `<li><span class="dot warn" aria-hidden="true"></span><span>${esc(plainFinding(f))}</span></li>`).join('')}</ul>` : `<div class="empty"><span class="big" aria-hidden="true">✓</span><span>Keine offenen Befunde.</span></div>`})}
    </div></section>`;
}

/* ---------- render ---------- */
const businessStats = typeof window !== 'undefined' && typeof window.createBusinessStats === 'function'
  ? window.createBusinessStats({card, mount, columns, lines, legend, esc, num, eur, pct, tick, noData, isNum, el, refresh: () => render()})
  : null;
const renderStats = () => businessStats ? businessStats(S.stats) : '';
function render() {
  if (!S) return;
  charts.length = 0;
  if (tip) hideTip();
  const parts = [renderHero, renderMoney, renderTraffic, renderCapacity, renderSN92, renderOps, renderStats];
  $('#app').innerHTML = parts.map(f => { try { return f(); } catch (e) { console.error(e); return `<p class="err-note">Bereich konnte nicht angezeigt werden (${esc(e.message)}).</p>`; } }).join('');
  paintLegends(document);
  drawAll();
  const a = S.as_of ? new Date(S.as_of) : null;
  $('#stand').textContent = a ? `Stand ${hhmm(a)} Uhr · ${ago(S.as_of)}` : 'Kein Stand';
  // status dot on chips
  const lvl = {}; (S.status?.sections ? Object.entries(S.status.sections) : []).forEach(([k, v]) => lvl[k] = v);
  document.querySelectorAll('.chips a').forEach(a => { const k = {'#geld': 'money', '#kunden': 'traffic', '#kapazitaet': 'capacity', '#sn92': 'sn92', '#betrieb': 'ops'}[a.getAttribute('href')]; a.querySelector('.dot')?.remove(); if (k && lvl[k] && lvl[k] !== 'ok') a.insertAdjacentHTML('afterbegin', `<span class="dot ${lv(lvl[k])}" aria-label="${lvl[k] === 'crit' ? 'Kritisch' : 'Achtung'}"></span>`); });
}
async function load() {
  try {
    const r = await fetch('/api/data', {cache: 'no-store', credentials: 'same-origin'});
    if (r.status === 401) { location.reload(); return; }
    if (!r.ok) throw new Error('HTTP ' + r.status);
    S = await r.json(); FOCUS = S.focus_label || 'Hauptkunde'; lastLoad = Date.now(); render();
  } catch (e) { $('#stand').textContent = 'Laden fehlgeschlagen — zeige letzten Stand'; }
}
/* theme toggle: OS default, explicit choice wins */
const root = document.documentElement, saved = localStorage.getItem('theme');
if (saved) root.dataset.theme = saved;
$('#theme').addEventListener('click', () => { const dark = root.dataset.theme ? root.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches; root.dataset.theme = dark ? 'light' : 'dark'; localStorage.setItem('theme', root.dataset.theme); render(); });
let rt; addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(drawAll, 120); });
document.addEventListener('scroll', hideTip, {passive: true});
document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - lastLoad > 60000) load(); });
setInterval(() => { if (!document.hidden) load(); }, 60000);
load();
})();
