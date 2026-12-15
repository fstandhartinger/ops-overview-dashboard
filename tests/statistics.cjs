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
const optionalArrivalCard = html => html.match(/<article[^>]*id="funnel-consented-arrival"[^>]*>[\s\S]*?<\/article>/)?.[0];
const optionalArrivalSource = rows => ({
  as_of: asof, starts_on: '2026-11-16', ends_before: '2026-11-23', rows,
});

test('optionale Registrierungsmessung zeigt dieselbe feste Woche mit Alter und echter Null', () => {
  const h = harness();
  assert.equal(optionalArrivalCard(h.render(funnelStats())), undefined);
  const stats = funnelStats({consented_arrival: optionalArrivalSource([
    {category: 'organic_search', status: 'measured', visits: '20', registrations: '0'},
    {category: 'no_referrer', status: 'measured', visits: '20', registrations: '5'},
  ])});
  const shown = optionalArrivalCard(h.render(stats));
  assert.match(shown, /16\.11\.2026–22\.11\.2026 .*Kohortenalter mindestens 84 Stunden/s);
  assert.match(shown, /Organische Suche<\/th>.*0 % \(0 von 20\)/);
  assert.match(shown, /Ohne übermittelte Verweisinformation<\/th>.*25,0 % \(5 von 20\)/);
  h.st.model = 'm1';
  h.st.region = 'eu';
  h.st.ranges.traffic = '7';
  assert.equal(optionalArrivalCard(h.render(stats)), shown);
});

test('optionale Registrierungsmessung zeigt keine Rate für gesperrte oder unreife Zellen', () => {
  const h = harness();
  const stats = funnelStats({consented_arrival: optionalArrivalSource([
    {category: 'organic_search', status: 'small_conversion_count', visits: '9', registrations: '<5'},
    {category: 'no_referrer', status: 'small_nonconversion_count', visits: '*', registrations: '*'},
  ])});
  const shown = optionalArrivalCard(h.render(stats));
  assert.match(shown, /&lt;5 von 9/);
  assert.match(shown, /Verdeckt zum Schutz kleiner Fallzahlen/);
  assert.doesNotMatch(shown, / %/);
  const incomplete = funnelStats({consented_arrival: optionalArrivalSource([
    {category: 'organic_search', status: 'pending_expiry_or_cleanup', visits: '20', registrations: '5'},
    {category: 'no_referrer', status: 'pending_expiry_or_cleanup'},
  ])});
  const pending = optionalArrivalCard(h.render(incomplete));
  assert.match(pending, /Frist oder Bereinigung läuft/);
  assert.doesNotMatch(pending, / %|5 von 20/);
  const empty = funnelStats({consented_arrival: optionalArrivalSource([
    {category: 'organic_search', status: 'empty', visits: '0', registrations: '0'},
    {category: 'no_referrer', status: 'measured', visits: '10', registrations: '3'},
  ])});
  const guarded = optionalArrivalCard(h.render(empty));
  assert.match(guarded, /Keine Besuche mit Einwilligung \(0 von 0\)/);
  assert.match(guarded, /Keine bestätigten Daten/);
  assert.doesNotMatch(guarded, / %|3 von 10/);
});

test('optionale Registrierungsmessung zeigt einen Quellfehler ohne Wochendaten', () => {
  const h = harness();
  const stats = funnelStats({errors: {consented_arrival: {error: 'Standby nicht erreichbar'}}});
  const shown = optionalArrivalCard(h.render(stats));
  assert.match(shown, /Standby nicht erreichbar/);
  assert.match(shown, /Keine vollständig erfasste UTC-Woche verfügbar/);
  assert.doesNotMatch(shown, / %/);
});

// ---------- Funnel (dm-funnel-measurable-growth): alte Snapshots degradieren, neue Kohortenraten ----------
const T26 = I.dn('2026-11-26'), R30 = T26 - 29, R7 = T26 - 6;
const FM = (stats, st = {}, rs = R30) => I.funnelModel(I.prep(stats), Object.assign({model: '', region: 'all', range: '30'}, st), rs, T26);
/** Neuer Snapshot (Vertrag v2, Ankunft v2.1, nur Labels): Kohortenzeilen (Tag, Modell) ab 22.11., Klicks mit Sitzung und
 *  damit beidseitig dedupliziert ab 24.11., Schätzung (Sitzung+Modell) ab 10.11. bis 23.11. */
function cohortStats(over = {}, aOver = {}, tOver = {}) {
  const f = [], uv = [], cj = [], ca = [], est = [], ent = [], rows = [];
  for (let d = I.dn('2026-10-20'); d <= T26; d++) {
    const D = day(d);
    f.push([D, '', 'visitors', 300]);
    if (d >= I.dn('2026-11-01')) { f.push([D, '', 'clicks', 10], [D, 'm1', 'clicks', 4]); uv.push([D, 100, d >= I.dn('2026-11-24') ? 8 : 0]); cj.push([D, 10, d >= I.dn('2026-11-24') ? 9 : 0]); }
    if (d >= I.dn('2026-11-10')) f.push([D, '', 'arrivals', 9], [D, 'm1', 'arrivals', 3]);
    if (d >= I.dn('2026-11-10') && d < I.dn('2026-11-24')) est.push([D, 'm1', 2], [D, 'm2', 4]);
    if (d >= I.dn('2026-11-22')) ca.push([D, 'm1', 4, 3], [D, 'm2', 6, 3]);
    if (d >= I.dn('2026-11-01')) ent.push([D, 'x', 5], [D, 'direct', 7]);
    if (d >= I.dn('2026-11-01')) rows.push([D, 'bh-use', 'm1', 'eu', 1, 0, 0], [D, 'unknown', '', 'unknown', 2, 1, 0]);
  }
  rows.push(['2026-11-25', 'x', '', 'global', 3, 1, 1], ['2026-11-25', 'reax14', '', 'unknown', 1, 0, 0]);
  return stats0(Object.assign({
    billing: {as_of: asof, since: '2026-09-01', daily: [['2026-11-20', 'eu', 1, 0, 0]], models: [], cohort: [], cohort_since: '2026-11-01', cohort_model_since: '2026-11-01'},
    analytics: Object.assign({as_of: asof, dm_since: '2026-10-20', bh_since: '2026-10-20', click_since: '2026-11-01', arrival_since: '2026-11-10',
      visitors: [['2026-11-20', 100]], funnel: f, use_visitors: uv, click_join: cj, click_arrival: ca, arrivals_est: est, entries: ent,
      use_visitors_since: '2026-11-01', click_session_since: '2026-11-24', click_day_since: '2026-11-22', use_arrival_since: '2026-11-22', click_arrival_since: '2026-11-24', entries_since: '2026-11-01'}, aOver),
    attribution: Object.assign({as_of: asof, since: '2026-11-01', model_since: '2026-11-01', attribution_since: '2026-11-10', touch_day_available: false, touch_day_since: null, rows, touch_windows: {}}, tOver),
  }, over));
}

/** Fensterzellen nach Erstkontakt-Tag, wie der Collector sie liefert (kleine Zellen schon als „<5“ bzw. „*“). */
const TW = {'30': [['bh-use', '', '2026-11-25', '2026-11-26', 7, '<5', 0], ['bh-use', 'm1', '2026-11-25', '2026-11-26', '<5', 0, 0],
  ['bh-use', 'unknown', '2026-11-25', '2026-11-26', '*', '<5', 0], ['x', '', '2026-11-25', '2026-11-26', '<5', 0, 0],
  ['direct', '', '2026-11-25', '2026-11-26', 0, 0, 0]]};
const touchedStats = (tw = TW) => cohortStats({}, {}, {touch_day_available: true, touch_day_since: '2026-11-25', touch_windows: tw});

test('Funnel alt (Snapshot ohne Kohortenreihen): alle BH-Seiten, Verhältnis nicht verbunden, Schätzungen, Kohorte gemessen', () => {
  const F = FM(funnelStats());
  const [v, c, a, s, t, b] = F.stages;
  assert.match(v.label, /alle BH-Seiten/); assert.equal(v.count, 100 * 30); assert.match(v.note, /noch nicht vor/);
  assert.equal(c.rate.ratio.kind, 'ratio'); assert.equal(c.rate.ratio.from, I.dn('2026-11-01')); assert.equal(c.rate.ratio.num, 260); assert.equal(c.rate.ratio.den, 2600);
  assert.equal(c.rate.measured, undefined);
  assert.equal(a.rate.measured, undefined); assert.equal(a.rate.estimate.kind, 'estimate'); assert.equal(a.rate.estimate.legacy, true);
  assert.equal(a.rate.estimate.from, I.dn('2026-11-10')); assert.equal(a.parts.length, 1); assert.equal(a.parts[0].kind, 'estimate');
  assert.equal(s.rate.measured, undefined); assert.equal(s.rate.estimate.kind, 'estimate'); assert.equal(s.rate.estimate.window, true); // nie gemessen
  assert.equal(t.rate.measured.kind, 'cohort'); assert.ok(t.rate.measured.r <= 1); assert.equal(b.rate.measured.kind, 'cohort');
  assert.equal(t.count, (1 + 1 + 3) * 26); // Prefix geklemmt: m2 meldet 9 > 3
});
test('Funnel A: Basis = Seiten mit Use-Link, alle BH-Seiten als Nebenzeile, Sitzungsrate ab Verbindung, davor Verhältnis', () => {
  const F = FM(cohortStats()); const [v, c] = F.stages;
  assert.equal(v.label, 'Besucher auf Seiten mit Use-Link'); assert.equal(v.count, 100 * 26); // ab 1.11.
  assert.deepEqual(v.extra.map(x => [x.label, x.n]), [['alle BH-Seiten', 300 * 30]]);
  assert.equal(c.rate.measured.kind, 'session'); assert.equal(c.rate.measured.from, I.dn('2026-11-24'));
  assert.equal(c.rate.measured.num, 8 * 3); assert.equal(c.rate.measured.den, 300); assert.equal(c.rate.ratio, undefined);
  const early = FM(cohortStats({}, {click_session_since: null})).stages[1];
  assert.equal(early.rate.ratio.kind, 'ratio'); assert.equal(early.rate.measured, undefined);
  const m = FM(cohortStats(), {model: 'm1'}).stages;
  assert.equal(m[0].avail, false); assert.match(m[0].why, /keinem Modell zuordenbar/); assert.match(m[1].rate.why, /keinem Modell/);
});
test('Funnel B: Klick→Ankunft je Tag und Modell (Use-markierte Seitenaufrufe) ab Sitzungszuordnung der Klicks, davor Schätzung getrennt', () => {
  const F = FM(cohortStats()); const a = F.stages[2];
  const M = a.rate.aggregate, E = a.rate.estimate;
  assert.equal(a.rate.measured, undefined);
  assert.equal(M.kind, 'aggregate'); assert.equal(M.from, I.dn('2026-11-24')); assert.equal(M.den, 10 * 3); assert.equal(M.num, 6 * 3);
  assert.equal(E.kind, 'estimate'); assert.equal(E.from, I.dn('2026-11-10')); assert.equal(E.to, I.dn('2026-11-23')); assert.equal(E.num, 6 * 14); assert.equal(E.den, 10 * 14);
  assert.deepEqual(a.parts.map(p => [p.kind, p.n]), [['count', 6 * 3], ['estimate', 6 * 14]]);
  assert.equal(a.parts[0].label, 'Seitenaufrufe mit Use-Labels, je Sitzung, Modell und Tag');
  // deduplizierte Klicks als Nebenzeile erst ab Sitzungszuordnung (davor teilen alle weitergeleiteten Klicks eine Sitzung)
  assert.deepEqual(F.stages[1].extra.map(x => [x.label, x.n, x.from]), [['je Sitzung, Modell und Tag gezählt', 10 * 3, I.dn('2026-11-24')]]);
  const w7 = FM(cohortStats(), {}, I.dn('2026-11-24')).stages[2]; // Zeitraum ganz im gemessenen Abschnitt
  assert.equal(w7.rate.estimate, undefined); assert.equal(w7.parts.length, 1);
  const pm = FM(cohortStats(), {model: 'm1'}).stages[2].rate.aggregate; assert.equal(pm.num, 3 * 3); assert.equal(pm.den, 4 * 3);
  // Klicks noch ohne Sitzung (BH leitet die Client-IP noch nicht weiter): keine gemessene Rate, keine falsche 0 %
  const half = FM(cohortStats({}, {click_arrival_since: null, click_session_since: null})).stages[2];
  assert.equal(half.rate.aggregate, undefined); assert.ok(half.rate.estimate);
  assert.equal(FM(cohortStats({}, {click_arrival_since: null})).stages[1].extra.length, 0);
  // über 100 % (verschiedene Personen je Seite möglich): keine Prozentzahl
  const over = cohortStats(); over.analytics.click_arrival.push(['2026-11-26', 'm9', 0, 500]);
  assert.match(harness().render(over), /über 100 %/);
  const html = harness().render(cohortStats());
  assert.match(html, /bs-badge est">Schätzung \(Tag und Quelle\)<\/span> 60,0 % \(18 von 30\) Ankünfte \(Seitenaufrufe mit Use-Labels\) je Use-Klick/);
  assert.ok(!/Tageslabel je|tagged-arrival|Klicktag/.test(html.replace(/Klicks mit Tageslabel/g, '')));
});
test('Funnel C: Ankunft→Registrierung Schätzungen nach Zeitfenster oder Erstkontakt-Tag', () => {
  const s = FM(cohortStats()).stages[3];
  assert.equal(s.rate.measured, undefined); assert.equal(s.rate.estimate.kind, 'estimate');
  assert.equal(s.rate.estimate.from, I.dn('2026-11-10')); assert.equal(s.rate.estimate.num, 17); assert.equal(s.rate.estimate.den, 6 * 14 + 6 * 3);
  const m = FM(touchedStats()).stages[3].rate;
  assert.equal(m.estimate, undefined); assert.equal(m.measured, undefined); assert.equal(m.aggregate.kind, 'aggregate');
  assert.equal(m.aggregate.from, I.dn('2026-11-25')); assert.equal(m.aggregate.num, 7); assert.equal(m.aggregate.den, 6 * 2);
  const colOnly = FM(cohortStats({}, {}, {touch_day_available: true})).stages[3].rate; assert.ok(colOnly.estimate && !colOnly.measured);
  // anderer Zeitraum ohne Fensterzelle -> Schätzung; Fenster beginnt vor den deduplizierten Use-Ankünften -> nicht gemessen
  assert.ok(FM(touchedStats(), {range: '7'}).stages[3].rate.estimate);
  assert.ok(FM(cohortStats({}, {use_arrival_since: '2026-11-26'}, {touch_day_available: true, touch_windows: TW})).stages[3].rate.estimate);
  // alter v2-Stand (nur arrival_day_since = markiertes Ankunftsereignis): zählt nicht als Nenner -> Schätzung, kein Absturz
  const v2 = cohortStats({}, {use_arrival_since: undefined, arrival_day_since: '2026-11-22'}, {touch_day_available: true, touch_windows: TW});
  assert.ok(FM(v2).stages[3].rate.estimate && !FM(v2).stages[3].rate.measured);
  const v2src = I.sourceModel(I.prep(v2), {model: '', region: 'all', range: '30'}, R30, T26);
  assert.equal(v2src.rows.find(r => r.grp === 'bh-use').touch, null); assert.ok(v2src.rows.find(r => r.grp === 'x').touch);
  assert.doesNotThrow(() => harness().render(v2));
});
test('Funnel windows: a full touch-day numerator requires analytics coverage through the same day', () => {
  const lagging = touchedStats();
  lagging.analytics.as_of = '2026-11-25T19:00:00Z';
  assert.equal(FM(lagging).stages[3].rate.aggregate, undefined);
  const sources = I.sourceModel(I.prep(lagging), {model: '', region: 'all', range: '30'}, R30, T26);
  assert.equal(sources.hasTouchEstimate, false);
});
test('Funnel source estimates display unmatched positive counts without a percentage', () => {
  const windows = JSON.parse(JSON.stringify(TW));
  windows['30'].find(r => r[0] === 'x')[4] = 50;
  windows['30'].push(['search', '', '2026-11-25', '2026-11-26', 7, 0, 0]);
  const html = harness().render(touchedStats(windows));
  assert.match(html, /50 zu 10 \(über 100 %/);
  assert.match(html, /7 zu 0 \(keine Vergleichsbasis\)/);
});
test('Funnel kleine Zellen: Kontozahl 1–4 nach Erstkontakt-Tag als „<5 von N“ ohne Prozentzahl, auch wenn eine Zahl durchrutscht', () => {
  const m1 = FM(touchedStats(), {model: 'm1'}).stages[3].rate.aggregate;
  assert.equal(m1.num, '<5'); assert.equal(m1.den, 3 * 2); assert.equal(m1.r, null);
  const unk = FM(touchedStats(), {model: 'unknown'}).stages[3].rate.aggregate; assert.equal(unk.num, '*'); assert.equal(unk.r, null);
  const none = FM(touchedStats(), {model: 'm2'}).stages[3].rate.aggregate; assert.equal(none.num, 0); assert.equal(none.den, 3 * 2); // keine Zelle = 0 Konten
  const leak = JSON.parse(JSON.stringify(TW)); leak['30'][0][4] = 3; // Collector-Fehler: exakte 3 -> trotzdem „<5“
  assert.equal(FM(touchedStats(leak)).stages[3].rate.aggregate.num, '<5');
  const h = harness(); h.st.model = 'm1'; const html = h.render(touchedStats());
  assert.match(html, /&lt;5 von 6 Konten mit Erstkontakt-Tag/); assert.ok(!/% \(&lt;5|&lt;5 von 6\)/.test(html));
  const hid = JSON.parse(JSON.stringify(TW)); hid['30'][1][4] = '*';
  const h2 = harness(); h2.st.model = 'm1'; assert.match(h2.render(touchedStats(hid)), /verdeckt von 6 \(Schutz kleiner Zellen\)/);
});
test('Funnel D: 0 % (0 von N) mit Kohortenalter, 0 von 0 = „noch keine“, Erfassung im Zeitraum -> „seit“', () => {
  const h = harness(); const html = h.render(cohortStats());
  assert.match(html, /<\/span> 0 % \(0 von 26\) Registrierte mit erster Einzahlung/);
  assert.match(html, /Kohorte 0–25 Tage alt \(junge Kohorten konvertieren noch\)/);
  assert.match(html, /noch keine Einzahlungen in dieser Kohorte \(0 von 0\)/);
  assert.ok(!/nicht gemessen<\/span><\/li>/.test(html));
  const F = FM(cohortStats(), {model: 'm1'}, I.dn('2026-10-01'));
  assert.equal(F.stages[3].win.from, I.dn('2026-11-01')); // Modell-Zuordnung ab 1.11.
  h.st.ranges.traffic = '2m'; assert.match(h.render(cohortStats()), /seit 1\.11\.2026/);
});
test('Funnel E: Quellen-Sicht mit Kohortenraten, Ankunfts-Badges und Erklärung „Unbekannt“', () => {
  const P = I.prep(cohortStats()); const M = I.sourceModel(P, {model: '', region: 'all'}, R30, T26);
  assert.equal(M.avail, true);
  assert.deepEqual(M.rows.map(r => r.grp), ['bh-use', 'x', 'reax14', 'direct', 'unknown']);
  const bh = M.rows[0]; assert.deepEqual(bh.arrivals.parts.map(p => p.kind), ['count', 'estimate']);
  const x = M.rows[1]; assert.equal(x.n, 3); assert.equal(x.topup.num, 1); assert.equal(x.billed.num, 1); assert.equal(x.arrivals.parts[0].kind, 'count');
  const unk = M.rows.find(r => r.grp === 'unknown'); assert.equal(unk.n, 2 * 26); assert.equal(unk.topup.r, 0.5); assert.equal(M.unknownEarly, 2 * 9); // 1.–9.11.
  const html = harness().render(cohortStats());
  assert.match(html, /Funnel nach Quelle/); assert.match(html, /„Unbekannt“: Konten ohne gespeicherte Quelle/); assert.match(html, /GPC\/DNT/);
  assert.match(html, /Registrierung vor dem 10\.11\.2026/); assert.match(html, /bs-badge cnt">Zählung/);
  const m1 = I.sourceModel(P, {model: 'm1', region: 'all'}, R30, T26); assert.deepEqual(m1.rows.map(r => r.grp), ['bh-use']);
  assert.equal(I.sourceModel(I.prep(funnelStats()), {model: '', region: 'all'}, R30, T26).avail, false);
  assert.equal(M.hasTouchEstimate, false); assert.ok(!/Erstkontakt-Tag\)<\/th>/.test(html));
  // mit Fensterzellen nach Erstkontakt-Tag: Schätzung je Quelle, „<5“ ohne Prozentzahl
  const T = I.sourceModel(I.prep(touchedStats()), {model: '', region: 'all', range: '30'}, R30, T26);
  const bhT = T.rows.find(r => r.grp === 'bh-use').touch, xT = T.rows.find(r => r.grp === 'x').touch, dT = T.rows.find(r => r.grp === 'direct').touch;
  assert.deepEqual([bhT.num, bhT.den, xT.num, xT.den, xT.r, dT.num, dT.den, dT.r], [7, 12, '<5', 10, null, 0, 14, 0]);
  const th = harness().render(touchedStats());
  assert.match(th, /Ankunft → Registrierung \(Schätzung nach Erstkontakt-Tag\)<\/th>/); assert.match(th, /&lt;5<div class="small">von 10<\/div>/);
});
test('Funnel F: jede Rate mit Zähler, Nenner, Zeitraum; Schätzung sichtbar getrennt; kein Inline-JS/Style', () => {
  const html = harness().render(cohortStats());
  const steps = html.match(/<li class="bs-step[^"]*"><span class="m full">[^]*?<\/span><\/li>/g);
  assert.ok(steps.length >= 6);
  for (const li of steps) {
    assert.ok(!(li.includes('bs-badge meas') && li.includes('bs-badge est')), 'gemessen und Schätzung nie in einer Zeile');
    if (!/bs-un/.test(li)) assert.match(li, /\(\d[\d.]* von \d[\d.]*\)|zu \d/);
  }
  assert.match(html, /bs-badge est">Schätzung<\/span>/); assert.match(html, /Schätzung \(Zeitfenster\)/); assert.match(html, /bs-badge meas">gemessen/);
  assert.ok(!/ style=|onclick=|<script|javascript:/i.test(html));
  const legacy = harness().render(funnelStats()); assert.match(legacy, /Verhältnis, nicht verbunden/); assert.ok(!/keine echte Konversion/.test(legacy));
});
test('Funnel Region und Modell: obere Stufen nicht nach Tier, Kohorte nach Tier; Modell ohne Zuordnung nicht verifiziert', () => {
  const F = FM(cohortStats(), {region: 'eu'});
  assert.ok(F.stages.slice(0, 3).every(s => !s.avail && /Region/.test(s.why)));
  assert.equal(F.stages[3].count, 26); assert.match(F.stages[3].rate.why, /nicht nach Region/);
  assert.equal(FM(cohortStats(), {region: 'unknown'}).stages[3].count, 0);
  const st = funnelStats(); delete st.billing.cohort_model_since;
  const model = FM(st, {model: 'm1'}, I.dn('2026-11-01'));
  assert.ok(model.stages.slice(3).every(s => !s.avail && /nicht verifiziert/.test(s.why)));
  const ratio = FM(funnelStats()); ratio.stages; // Zähler > Nenner bei Verhältnis: keine Prozentzahl
  const big = funnelStats(); big.analytics.funnel.push(['2026-11-25', '', 'clicks', 100000]);
  assert.match(harness().render(big), /über 100 %: verschiedene Zählregeln, nicht verbunden/);
});
test('Funnel Fehler: Konto-Kohorten-Ausfall je Quelle sichtbar, übrige Stufen bleiben', () => {
  const st = cohortStats(); delete st.attribution; st.errors = {attribution: 'timeout'};
  const html = harness().render(st);
  assert.match(html, /Konto-Kohorten: timeout/); assert.match(html, /Quelle Konto-Kohorten liefert gerade keine Daten/);
  assert.match(html, /Besucher auf Seiten mit Use-Link/);
  const part = cohortStats({}, {source_errors: {funnel: {ok: false, error: 'Funnel-Kohorten aus Umami derzeit nicht verfügbar', as_of: null}}});
  assert.match(harness().render(part), /Funnel-Kohorten aus Umami derzeit nicht verfügbar · es gilt der letzte gespeicherte Stand/);
  const evil = cohortStats(); evil.attribution.rows.push(['2026-11-25', '<img src=x onerror=alert(1)>', '', 'eu', 1, 0, 0]);
  assert.ok(!/<img/i.test(harness().render(evil)));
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
