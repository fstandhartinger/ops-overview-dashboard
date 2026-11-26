'use strict';
// node --test tests/stats.test.cjs   (kein DOM nötig: api ist ein Stub, Diagramme werden über mount/columns/lines erfasst)
const test = require('node:test'), assert = require('node:assert/strict'), path = require('node:path');
require(path.join(__dirname, '..', 'static', 'stats.js'));
const create = globalThis.createBusinessStats, I = create._internals;
const NOW = Date.UTC(2026, 10, 26, 12, 0, 0); // 26.11.2026 12:00 UTC
const iso = (y, m, d) => new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);
const day = n => new Date(n * 864e5).toISOString().slice(0, 10);

function harness(opts = {}) {
  const mounts = new Map(), cap = {cols: {}, lines: {}}; let refreshes = 0;
  const nf = (d = 0) => new Intl.NumberFormat('de-DE', {minimumFractionDigits: d, maximumFractionDigits: d});
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const api = {
    now: () => NOW, refresh: () => { refreshes++; },
    card: ({title, sub = '', as_of, maxAge, body, cls = '', error, id = ''}) => `<article class="card ${cls}" id="${id}" data-asof="${as_of || ''}" data-max="${maxAge}"><h3>${title}</h3><p class="sub">${sub}</p>${error ? `<p class="err-note">${esc(error)}</p>` : ''}${body}</article>`,
    mount: (id, draw) => mounts.set(id, draw),
    columns: (node, o) => { node.last = ['cols', o]; },
    lines: (node, o) => { node.last = ['lines', o]; },
    legend: items => `<div class="legend">${items.map(i => `<span>${esc(i.name)}</span>`).join('')}</div>`,
    esc, num: (v, d = 0) => (typeof v === 'number' && isFinite(v) ? nf(d).format(v) : '–'),
    eur: (v, d) => nf(d ?? (Math.abs(v) < 100 ? 2 : 0)).format(v) + ' €', pct: (v, d = 1) => nf(d).format(v * 100) + ' %',
    tick: v => String(v), noData: w => `<p class="muted">${esc(w || 'Keine Daten')}</p>`, isNum: v => typeof v === 'number' && isFinite(v), el: () => ({}),
  };
  const render = create(api);
  const draw = id => { const draw = mounts.get(id); assert.ok(draw, 'mount ' + id + ' fehlt: ' + [...mounts.keys()]); const node = {clientWidth: 360}; draw(node); return node.last; };
  return {api, render, mounts, draw, refreshes: () => refreshes, st: render.state, act: (k, v, t) => render.act(k, v, t)};
}
const stats0 = (over = {}) => Object.assign({as_of: new Date(NOW).toISOString(), errors: {}}, over);
const asof = new Date(NOW - 5 * 60e3).toISOString();

test('Datumshilfen: Montag-Raster und Kalendermonate', () => {
  assert.equal(day(I.mondayOf(I.dn('2026-11-26'))), '2026-11-23'); // Donnerstag -> Montag
  assert.equal(day(I.mondayOf(I.dn('2026-11-23'))), '2026-11-23');
  assert.equal(day(I.monthsBack(I.dn('2026-03-31'), 1)), '2026-02-28');
  assert.equal(day(I.monthsBack(I.dn('2026-11-26'), 12)), '2025-11-26');
});

test('keine erfundenen Nullen vor Erfassungsbeginn; Fenster endet am Stand der Quelle', () => {
  const h = harness();
  const daily = []; for (let d = I.dn('2026-11-10'); d <= I.dn('2026-11-20'); d++) daily.push([day(d), 'eu', 2, 10, 5]);
  const stats = stats0({billing: {as_of: '2026-11-20T10:00:00Z', since: '2026-11-10', fx_source: 'EZB', daily, models: [], cohort: [], cohort_since: '2026-11-10'}});
  const html = h.render(stats);
  const [, o] = h.draw('bs-ch-signups');
  assert.equal(o.cats[0].label, '10.11.'); assert.equal(o.cats.at(-1).label, '20.11.'); // 30T-Fenster beginnt 28.10., Erfassung 10.11.; Stand 20.11. (heute 26.11.)
  assert.equal(o.cats.length, 11); assert.equal(o.series[0].values.reduce((a, b) => a + b, 0), 22);
  assert.ok(!o.cats.some(c => c.partial), 'Stand 20.11. ist nicht „heute“');
  assert.match(html, /Erfassung erst ab 10\.11\.2026/); assert.match(html, /Stand bis 20\.11\.2026/);
  assert.match(html, /Registrierungen: 22 in 30 Tagen/);
});

test('Fenster komplett vor Erfassung -> Hinweis statt Nullen', () => {
  const h = harness(); h.st.ranges.money = '7';
  const stats = stats0({billing: {as_of: '2026-11-01T00:00:00Z', since: '2026-10-01', daily: [['2026-10-02', 'eu', 1, 0, 0]], models: [], cohort: []}});
  const html = h.render(stats);
  assert.ok(!h.mounts.has('bs-ch-signups')); assert.match(html, /Keine Daten im gewählten Zeitraum/);
});

test('wöchentlich ab Spanne > 3 Monate: Montag-Wochen, Summen bleiben erhalten, letzte Woche laufend', () => {
  const h = harness(); h.st.ranges.money = '1y';
  const daily = []; let total = 0; for (let d = I.dn('2025-10-01'); d <= I.dn('2026-11-26'); d++) { daily.push([day(d), d % 2 ? 'eu' : 'global', 1, 0, 0]); total++; }
  const html = h.render(stats0({billing: {as_of: new Date(NOW).toISOString(), since: '2025-10-01', daily, models: [], cohort: []}}));
  const [, o] = h.draw('bs-ch-signups');
  assert.ok(o.cats.length >= 52 && o.cats.length <= 54);
  assert.equal(o.cats.at(-1).partial, true); // Woche ab 23.11. läuft noch
  // Wochen beginnen Montag: Label der letzten Woche = 23.11.
  assert.equal(o.cats.at(-1).label, '23.11.');
  const sum = o.series[0].values.reduce((a, b) => a + b, 0);
  const expected = daily.filter(r => I.dn(r[0]) >= I.dn('2025-11-27')).length;
  assert.equal(sum, expected);
  assert.match(html, /Wochensummen/);
  // 3M bleibt täglich
  h.st.ranges.money = '3m'; h.render(stats0({billing: {as_of: new Date(NOW).toISOString(), since: '2025-10-01', daily, models: [], cohort: []}}));
  const [, o3] = h.draw('bs-ch-signups'); assert.ok(o3.cats.length >= 89 && o3.cats.length <= 92); assert.equal(o3.cats[0].label.includes('.'), true);
});

test('kumulierte Registrierungen enthalten Konten vor dem Fenster (seit Erfassungsbeginn)', () => {
  const h = harness(); h.st.ranges.money = '7';
  const daily = [['2026-01-05', 'eu', 100, 0, 0], ['2026-11-25', 'global', 3, 0, 0], ['2026-11-26', 'eu', 2, 0, 0]];
  h.render(stats0({billing: {as_of: new Date(NOW).toISOString(), since: '2026-01-01', daily, models: [], cohort: []}}));
  const [, o] = h.draw('bs-ch-cum'); const last = o.series[0].pts.at(-1);
  assert.equal(last[1], 105); assert.equal(o.series[0].pts[0][1], 100); // Start des Fensters: Basis 100
});

test('Umsatz nach Modell: Gesamtzeilen (leer) nie addiert, feste Farben, Andere, Modell-Selektor', () => {
  const h = harness();
  const models = [], names = 'abcdefghij'.split('').map(c => 'model-' + c);
  names.forEach((m, i) => models.push([day(I.dn('2026-11-20')), m, 'eu', 100 - i * 10]));
  models.push(['2026-11-20', '', 'eu', 9999]); // Gesamt-Aggregat
  models.push(['2026-02-01', 'model-j', 'eu', 5000]); // alt: model-j ist insgesamt Rang 1 (alle Zeit)
  const stats = stats0({billing: {as_of: asof, since: '2026-01-01', daily: [['2026-11-20', 'eu', 0, 0, 600]], models, cohort: []}});
  const html = h.render(stats); const [, o] = h.draw('bs-ch-models');
  const names2 = o.series.map(s => s.name);
  assert.ok(!names2.includes('')); assert.ok(names2.some(n => n.startsWith('Andere')));
  const total = o.series.reduce((a, s) => a + s.values.reduce((x, y) => x + y, 0), 0);
  assert.equal(total, 100 + 90 + 80 + 70 + 60 + 50 + 40 + 30 + 20 + 10); // ohne 9999 und ohne den alten Eintrag (außerhalb 30T)
  // feste Farbe: model-j (Rang 1 nach Gesamtumsatz) hat --s1, auch wenn es im Fenster klein ist
  const col = I.colorRank(I.prep(stats)); assert.ok(col.get('model-j')); assert.equal(col.size, 7);
  const jSeries = o.series.find(s => s.name === 'model-j'); assert.ok(!jSeries || jSeries.color === col.get('model-j'));
  assert.equal(o.series.find(s => s.name.startsWith('Andere')).color, '--s-other');
  assert.match(html, /Abgleich: Modellzeilen/);
  // Selektor: ein Modell
  h.act('model', 'model-a', {tagName: 'BUTTON', dataset: {fk: 'pick|model-a'}}); h.render(stats);
  const [, o2] = h.draw('bs-ch-models'); assert.equal(o2.series.length, 1); assert.equal(o2.series[0].name, 'model-a'); assert.equal(o2.series[0].values.reduce((a, b) => a + b, 0), 100);
  // nochmaliges Antippen derselben Zeile hebt die Auswahl auf
  h.act('model', 'model-a', {tagName: 'BUTTON', dataset: {fk: 'pick|model-a'}}); assert.equal(h.st.model, '');
  // unbekanntes Modell (nach Refresh verschwunden) fällt auf Gesamt zurück
  h.st.model = 'gibt-es-nicht'; h.render(stats); assert.ok(h.draw('bs-ch-models')[1].series.length > 1);
});

test('EU vs. Global: Tiers getrennt, unknown separat, Anfragen mit eigenem Erfassungsfenster', () => {
  const h = harness(); h.st.metric = 'requests';
  const stats = stats0({
    billing: {as_of: asof, since: '2026-01-01', daily: [['2026-11-20', 'eu', 5, 100, 50], ['2026-11-20', 'global', 3, 20, 10], ['2026-11-21', 'weird', 1, 5, 2]], models: [], cohort: []},
    requests: {as_of: asof, since: '2026-11-18', daily: [['2026-11-18', 'eu', 1000], ['2026-11-19', 'global', 400], ['2026-11-19', 'unknown', 7]]},
  });
  const html = h.render(stats); const [, o] = h.draw('bs-ch-region');
  assert.equal(o.cats[0].label, '18.11.'); // erste Anfrage-Erfassung, nicht 28.10.
  const by = Object.fromEntries(o.series.map(s => [s.name, s.values.reduce((a, b) => a + b, 0)]));
  assert.deepEqual(by, {EU: 1000, Global: 400, Unbekannt: 7});
  assert.match(html, /EU vs\. Global: Anfragen/); assert.match(html, /<table/);
  h.st.metric = 'signups'; h.render(stats); const o2 = h.draw('bs-ch-region')[1];
  assert.equal(o2.series.find(s => s.name === 'Unbekannt').values.reduce((a, b) => a + b, 0), 1); // 'weird' -> Unbekannt
});

test('Besucher: Wochen zeigen Ø pro Tag, nicht Summe eindeutiger Tagesbesucher', () => {
  const h = harness(); h.st.ranges.traffic = '1y';
  const vis = []; for (let d = I.dn('2026-01-05'); d <= I.dn('2026-11-26'); d++) vis.push([day(d), 100]);
  const html = h.render(stats0({analytics: {as_of: new Date(NOW).toISOString(), dm_since: '2026-01-05', bh_since: null, click_since: null, arrival_since: null, visitors: vis, funnel: []}}));
  const [, o] = h.draw('bs-ch-visitors'); assert.ok(o.series[0].values.every(v => v === 100)); assert.match(html, /keine eindeutigen Wochenbesucher/);
});

function funnelStats(over = {}) {
  const f = [], coh = [];
  for (let d = I.dn('2026-10-20'); d <= I.dn('2026-11-26'); d++) {
    f.push([day(d), '', 'visitors', 100]);
    if (d >= I.dn('2026-11-01')) f.push([day(d), '', 'clicks', 10], [day(d), 'm1', 'clicks', 4]);
    if (d >= I.dn('2026-11-10')) f.push([day(d), '', 'arrivals', 6], [day(d), 'm1', 'arrivals', 2]);
    if (d >= I.dn('2026-11-01')) { coh.push([day(d), 'm1', 'eu', 2, 1, 1], [day(d), 'unknown', 'global', 1, 1, 0], [day(d), 'm2', 'global', 3, 9, 9]); }
  }
  return stats0(Object.assign({
    billing: {as_of: asof, since: '2026-09-01', daily: [['2026-11-20', 'eu', 1, 0, 0]], models: [], cohort: coh, cohort_since: '2026-11-01', cohort_model_since: '2026-11-01'},
    analytics: {as_of: asof, dm_since: '2026-10-20', bh_since: '2026-10-20', click_since: '2026-11-01', arrival_since: '2026-11-10', visitors: [['2026-11-20', 100]], funnel: f},
  }, over));
}
test('Funnel gesamt: Raten nur im gemeinsamen Zeitraum, Aggregat statt Konversion, Kohorte echt', () => {
  const stats = funnelStats(), P = I.prep(stats);
  const rs = I.dn('2026-11-26') - 29; // 30T
  const F = I.funnelModel(P, {model: '', region: 'all'}, rs, I.dn('2026-11-26'));
  const [v, c, a, s, t, b] = F.stages;
  assert.equal(v.count, 100 * 30); // 28.10.–26.11. (Besucher seit 20.10.)
  assert.equal(c.cov.from, I.dn('2026-11-01')); assert.equal(c.count, 10 * 26);
  assert.equal(c.rate.ok, true); assert.equal(c.rate.from, I.dn('2026-11-01'));
  assert.equal(c.rate.den, 100 * 26); assert.equal(c.rate.num, 260); assert.equal(c.rate.kind, 'agg'); // nur ab 1.11., nicht 30 Tage
  assert.equal(a.rate.from, I.dn('2026-11-10'));
  assert.equal(s.count, 6 * 26);
  assert.equal(s.rate.ok, false);
  assert.match(s.rate.why, /keine gemeinsame Kennung/);
  // Kohorte: Prefix-Raten (Zähler <= Nenner, geklemmt): m2 meldet topup 9 > signups 3 -> auf 3 geklemmt
  assert.equal(t.rate.kind, 'cohort'); assert.ok(t.rate.r <= 1); assert.equal(b.rate.kind, 'cohort');
  assert.equal(t.count, (1 + 1 + 3) * 26); // m1:1, unknown:1, m2: min(9,3)=3
});
test('Funnel: Zähler > Nenner -> Rate „nicht gemessen“ mit Begründung', () => {
  const stats = funnelStats(); const P = I.prep(stats);
  stats.analytics.funnel.push(['2026-11-25', '', 'clicks', 100000]);
  const P2 = I.prep(stats); const F = I.funnelModel(P2, {model: '', region: 'all'}, I.dn('2026-11-26') - 29, I.dn('2026-11-26'));
  assert.equal(F.stages[1].rate.ok, false); assert.match(F.stages[1].rate.why, /nicht gemessen.*übersteigt/);
  assert.ok(F.stages[1].count > 100000); // Zähler bleibt sichtbar, nur die Rate entfällt
});
test('Funnel Modell: Besucher je Modell nicht erfasst -> Rate nicht messbar, Konten-Kohorte des Modells', () => {
  const P = I.prep(funnelStats()); const F = I.funnelModel(P, {model: 'm1', region: 'all'}, I.dn('2026-11-26') - 29, I.dn('2026-11-26'));
  assert.equal(F.stages[0].avail, false); assert.match(F.stages[0].why, /auf einer Modellseite/);
  assert.equal(F.stages[1].rate.ok, false); assert.match(F.stages[1].rate.why, /nicht gemessen/);
  assert.equal(F.stages[1].count, 4 * 26); assert.equal(F.stages[3].count, 2 * 26); assert.equal(F.stages[4].count, 26);
  assert.equal(F.stages[4].rate.kind, 'cohort'); assert.equal(F.stages[4].rate.r, 0.5);
});
test('Funnel Region: obere Stufen nach Tier nicht verfügbar, Kohorte nach Tier', () => {
  const P = I.prep(funnelStats()); const F = I.funnelModel(P, {model: '', region: 'eu'}, I.dn('2026-11-26') - 29, I.dn('2026-11-26'));
  assert.ok(F.stages.slice(0, 3).every(s => !s.avail && /Region/.test(s.why)));
  assert.equal(F.stages[3].count, 2 * 26); assert.equal(F.stages[3].rate.ok, false); assert.match(F.stages[3].rate.why, /nicht gemessen/);
  assert.equal(F.stages[4].rate.ok, true);
  const Fg = I.funnelModel(P, {model: '', region: 'global'}, I.dn('2026-11-26') - 29, I.dn('2026-11-26'));
  assert.equal(Fg.stages[3].count, (1 + 3) * 26);
});
test('Funnel: Erfassung beginnt nach dem Zeitraum / keine Überlappung -> nicht gemessen', () => {
  const stats = funnelStats(); stats.analytics.arrival_since = '2026-11-25'; stats.analytics.click_since = '2026-11-01';
  const P = I.prep(stats); const rs = I.dn('2026-11-26') - 6; // 7T: 20.–26.11.
  const F = I.funnelModel(P, {model: '', region: 'all'}, rs, I.dn('2026-11-26'));
  assert.equal(F.stages[2].cov.from, I.dn('2026-11-25')); assert.ok(F.stages[2].rate.ok); assert.equal(F.stages[2].rate.from, I.dn('2026-11-25'));
  const F2 = I.funnelModel(P, {model: '', region: 'all'}, I.dn('2026-11-26') - 1 + 1, I.dn('2026-11-26'));
  assert.ok(F2.stages[2].avail);
  const st2 = funnelStats(); st2.analytics.arrival_since = '2026-11-27'; const F3 = I.funnelModel(I.prep(st2), {model: '', region: 'all'}, rs, I.dn('2026-11-26'));
  assert.equal(F3.stages[2].avail, false); assert.match(F3.stages[2].why, /beginnt nach/);
});
test('Funnel-HTML: kennzeichnet Aggregate, ohne Inline-JS/Style', () => {
  const h = harness(); const html = h.render(funnelStats());
  assert.match(html, /Aggregatverhältnis/); assert.match(html, /keine echte Konversion/); assert.match(html, /Konversion: .* von .* Registrierten/);
  assert.ok(!/ style=|onclick=|<script|javascript:/i.test(html));
  h.st.region = 'eu'; const h2 = h.render(funnelStats()); assert.match(h2, /nach Region nicht verfügbar/); assert.match(h2, /Rate nicht gemessen/);
});

test('GPU: gewichtete Summe (Σbusy/Σobserved), Lücke bei 0 beobachteten Sekunden, Wochenbucket', () => {
  const rows = [['2026-11-02', 'n1', 'pA', 100, 100], ['2026-11-03', 'n1', 'pA', 0, 900], ['2026-11-04', 'n1', 'pA', 0, 0], ['2026-11-03', 'n2', 'pB', 50, 100]];
  const P = I.prep(stats0({gpu: {as_of: asof, since: '2026-11-01', daily: rows}}));
  const w = I.windowFor(I.dn('2026-11-02'), I.dn('2026-11-26'), P.gpu.from, P.gpu.to);
  const bk = I.makeBuckets(w, I.dn('2026-11-26')); assert.equal(bk.weekly, false);
  const [n1] = I.gpuSeries(P.gpu.byNode, ['n1'], bk.buckets, w);
  assert.equal(n1.values[0], 1); assert.equal(n1.values[1], 0); assert.equal(n1.values[2], null); // Lücke, keine 0
  const wk = {from: I.dn('2026-11-02'), to: I.dn('2026-11-08')}; // eine Wochenklammer
  const [wn] = I.gpuSeries(P.gpu.byNode, ['n1'], [wk], w); assert.ok(Math.abs(wn.values[0] - 0.1) < 1e-9); // 100/1000, nicht Mittel der Tageswerte 0,5
  const [pool] = I.gpuSeries(P.gpu.byPool, ['pA'], [wk], w); assert.ok(Math.abs(pool.values[0] - 0.1) < 1e-9);
});
test('GPU-Render: Knotenauswahl in der Closure, Standard = 4 aktivste, Obergrenze 8', () => {
  const h = harness(); const rows = []; for (let i = 0; i < 10; i++) rows.push(['2026-11-20', 'node' + i, 'p', 10, 100 + i]);
  const stats = stats0({gpu: {as_of: asof, since: '2026-11-01', daily: rows}});
  const html = h.render(stats); assert.match(html, /je Knoten \(4 von 10\)/);
  assert.ok(h.mounts.has('bs-ch-gpupool') && h.mounts.has('bs-ch-gpunode'));
  h.act('node', 'node0', {tagName: 'BUTTON', dataset: {fk: 'node|node0'}}); // Standardmenge + node0
  assert.equal(h.st.nodes.size, 5); assert.equal(h.refreshes(), 1); assert.equal(h.st.focus, 'node|node0');
  for (let i = 1; i < 10; i++) h.act('node', 'node' + i, {tagName: 'BUTTON', dataset: {fk: 'x'}}); assert.ok(h.st.nodes.size <= 8);
  h.render(stats);
});

test('Fehler/leere Quellen: Karten bleiben, Fehlertext je Quelle, Alter je Karte', () => {
  const h = harness();
  const html = h.render({as_of: asof, errors: {billing: 'timeout', gpu: {error: 'down'}}});
  assert.match(html, /Abrechnung: timeout/); assert.match(html, /VictoriaMetrics: down/); assert.match(html, /Quellen &amp; Erfassung/);
  assert.doesNotThrow(() => h.render({})); assert.doesNotThrow(() => h.render(null));
  const h2 = harness(); const html2 = h2.render(funnelStats()); // Alter pro Karte = älteste beteiligte Quelle
  assert.match(html2, /id="funnel" data-asof="[^"]+"/);
});
test('Zeitraum-Steuerung: 7 Optionen, Auswahl hält in der Closure, refresh wird gerufen', () => {
  const h = harness(); const html = h.render(funnelStats());
  for (const l of ['7T', '14T', '30T', '2M', '3M', '1Y', 'Alle']) assert.match(html, new RegExp('>' + l + '</button>'));
  h.act('range-money', '3m', {dataset: {fk: 'range|3m'}}); assert.equal(h.st.ranges.money, '3m'); assert.equal(h.refreshes(), 1);
  h.act('range-money', 'evil', {}); assert.equal(h.st.ranges.money, '3m'); assert.equal(h.refreshes(), 1); // ungültig -> ignoriert
  assert.match(h.render(funnelStats()), /data-v="3m"[^>]*aria-pressed="true"/);
});
test('Escaping: Modellnamen mit HTML landen nicht roh im Markup', () => {
  const h = harness(); const evil = '<img src=x onerror=alert(1)>';
  const html = h.render(stats0({billing: {as_of: asof, since: '2026-01-01', daily: [['2026-11-20', 'eu', 1, 1, 1]], models: [['2026-11-20', evil, 'eu', 5]], cohort: [['2026-11-20', evil, 'eu', 1, 1, 1]], cohort_since: '2026-01-01'}}));
  assert.ok(!html.includes(evil)); assert.ok(!/<img/i.test(html));
});

test('keine Modell-Kohortenzahlen vor verifizierter Zuordnung', () => {
  const stats = funnelStats();
  delete stats.billing.cohort_model_since;
  const model = I.funnelModel(I.prep(stats), {model: 'm1', region: 'all'}, I.dn('2026-11-01'), I.dn('2026-11-26'));
  assert.ok(model.stages.slice(3).every(s => !s.avail && /nicht verifiziert/.test(s.why)));
});
