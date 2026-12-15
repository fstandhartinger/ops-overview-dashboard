'use strict';
/* Geschäftsstatistik für das private dm-overview-Cockpit.
 *
 * window.createBusinessStats(api) -> render(stats) -> HTML-String
 *   api = {card, mount, columns, lines, legend, esc, num, eur, pct, tick, noData, isNum, el}  (aus app.js)
 *   optional: api.refresh (Pflicht für Bedienelemente), api.now (Test-Uhr), api.sources / api.maxAge (Überschreibungen)
 *
 * Vanilla JS, kein externer Code, KEIN Inline-Style/-JS (CSP: style-src 'self').
 * Zustand (Zeitraum, Modell, Region, Metrik, Knotenauswahl, Fokus) liegt in der Closure.
 * Alle Tage sind UTC-Kalendertage. Vor dem Erfassungsbeginn einer Quelle wird NIE eine 0 erfunden.
 */
(function (root) {
  const DAY = 864e5;
  const LOC = 'de-DE';
  const MODEL_COLORS = ['--s1', '--s2', '--s3', '--s4', '--s5', '--s6', '--s7', '--s8'];
  const FIXED_MODEL_COLORS = {'s1-pro': '--s1', 's1-fast': '--s2', 's1-vision': '--s3',
    'reax-1.3': '--s7', 's1-pro-3': '--s6', 's1-pro-5': '--s5', 'clef-flash': '--s4', 'bison-1': '--s8'};
  const SERIES_COLORS = ['--s1', '--s2', '--s3', '--s4', '--s5', '--s6', '--s7', '--s8'];
  const TIERS = ['eu', 'global', 'unknown'];
  const TIER_COLOR = {eu: '--s1', global: '--s2', unknown: '--s-other'};
  const TIER_NAME = {eu: 'EU', global: 'Global', unknown: 'Unbekannt'};
  const MAX_NODES = 8;
  const WEEKLY_ABOVE_DAYS = 92; // "ab 3 Monaten Spanne" -> Wochen
  const RANGES = [
    {k: '7', label: '7T', days: 7, long: '7 Tagen', last: '7 Tage'}, {k: '14', label: '14T', days: 14, long: '14 Tagen', last: '14 Tage'},
    {k: '30', label: '30T', days: 30, long: '30 Tagen', last: '30 Tage'}, {k: '2m', label: '2M', months: 2, long: '2 Monaten', last: '2 Monate'},
    {k: '3m', label: '3M', months: 3, long: '3 Monaten', last: '3 Monate'}, {k: '1y', label: '1Y', months: 12, long: '12 Monaten', last: '12 Monate'},
    {k: 'all', label: 'Alle', all: true, long: 'der gesamten Erfassung'},
  ];
  const METRICS = {
    signups: {label: 'Registrierungen', src: 'billing'}, topups: {label: 'Einzahlungen netto', src: 'billing'},
    revenue: {label: 'Umsatz', src: 'billing'}, requests: {label: 'Anfragen', src: 'requests'},
  };
  const SOURCES = {
    billing: {name: 'Abrechnung', type: 'System1-Standby in LeChonk'},
    analytics: {name: 'Umami', type: 'Eigene Web-Analytics, Standby'},
    attribution: {name: 'Konto-Kohorten', type: 'System1-Standby, Quelle je Konto'},
    consented_arrival: {name: 'Optionale Registrierungsmessung', type: 'System1-Standby, Wochensummen'},
    requests: {name: 'VictoriaLogs', type: 'Gateway-Anfragen'},
    gpu: {name: 'VictoriaMetrics', type: 'Gateway-Slot-Messungen und Routing-Register'},
  };
  const MAXAGE = {billing: 90, analytics: 90, attribution: 90, consented_arrival: 90, requests: 90, gpu: 90}; // Minuten bis „veraltet“
  const STAGE_LABEL = {
    visitors: 'Besucher auf JevBench und Benchmark Heaven', clicks: 'Use-Klicks zu decisionmodels.io', arrivals: 'Ankünfte auf decisionmodels.io',
    signups: 'Registrierungen (zugeordnet)', topup: 'Erste Einzahlung', billed: 'Erste Abrechnung',
  };

  /* ---------- reine Hilfen (ohne DOM) ---------- */
  const isArr = Array.isArray;
  const arr = v => (isArr(v) ? v : []);
  const fin = v => typeof v === 'number' && isFinite(v);
  const n0 = v => { const x = +v; return isFinite(x) ? x : 0; };
  const SMALL = '<5', HIDDEN = '*'; // kleine Zellen: Kontozahl 1–4 bzw. zum Schutz einer „<5“-Zelle verdeckt
  const dn = s => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s == null ? '' : s)); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) / DAY : NaN; };
  const instDay = s => { const t = Date.parse(s); return isFinite(t) ? Math.floor(t / DAY) : dn(s); };
  const dmy = n => new Date(n * DAY).toLocaleDateString(LOC, {day: 'numeric', month: 'numeric', year: 'numeric', timeZone: 'UTC'});
  const dshort = n => { const d = new Date(n * DAY); return `${d.getUTCDate()}.${d.getUTCMonth() + 1}.`; };
  const dlong = n => new Date(n * DAY).toLocaleDateString(LOC, {weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC'});
  const mondayOf = n => n - ((n + 3) % 7); // Tag 0 = Donnerstag
  const monthsBack = (n, k) => {
    const d = new Date(n * DAY); let y = d.getUTCFullYear(), m = d.getUTCMonth() - k; const day = d.getUTCDate();
    while (m < 0) { m += 12; y--; }
    return Date.UTC(y, m, Math.min(day, new Date(Date.UTC(y, m + 1, 0)).getUTCDate())) / DAY;
  };
  const minOf = a => a.reduce((x, y) => (y < x ? y : x), Infinity);
  const maxOf = a => a.reduce((x, y) => (y > x ? y : x), -Infinity);
  const tierOf = t => (t === 'eu' || t === 'global' ? t : 'unknown');
  function ago(iso, nowMs) {
    const t = Date.parse(iso); if (!isFinite(t)) return 'unbekannt';
    const s = (nowMs - t) / 1000;
    if (s < 90) return 'gerade eben';
    if (s < 3600) return `vor ${Math.round(s / 60)} min`;
    if (s < 48 * 3600) return `vor ${new Intl.NumberFormat(LOC, {maximumFractionDigits: s < 36000 ? 1 : 0}).format(s / 3600)} h`;
    return `vor ${Math.round(s / 86400)} Tagen`;
  }
  function getRec(map, d, len) { let r = map.get(d); if (!r) { r = new Array(len).fill(0); map.set(d, r); } return r; }
  function sumMap(map, from, to, i) { // Summe Spalte i über Tage [from,to]; Lücken = 0 (nur innerhalb Erfassung aufrufen)
    let s = 0; if (!map) return s;
    for (let d = from; d <= to; d++) { const r = map.get(d); if (r) s += i == null ? r : r[i]; }
    return s;
  }

  /* ---------- Aufbereitung der Rohdaten (einmal je stats-Objekt) ---------- */
  function prep(stats) {
    const P = {};
    const b = stats.billing;
    if (b && typeof b === 'object') {
      const all = new Map(), tier = {eu: new Map(), global: new Map(), unknown: new Map()}, days = [];
      for (const r of arr(b.daily)) {
        if (!isArr(r)) continue; const d = dn(r[0]); if (!isFinite(d)) continue;
        const t = tierOf(r[1]), v = [n0(r[2]), n0(r[3]), n0(r[4])]; days.push(d);
        for (const m of [all, tier[t]]) { const a = getRec(m, d, 3); a[0] += v[0]; a[1] += v[1]; a[2] += v[2]; }
      }
      const models = new Map(), mtotal = new Map(); let emptyModelRows = 0;
      for (const r of arr(b.models)) {
        if (!isArr(r)) continue; const d = dn(r[0]); if (!isFinite(d)) continue;
        const model = r[1] == null ? '' : String(r[1]);
        if (model === '') { emptyModelRows++; continue; } // Gesamt-Aggregat: nie mit Modellzeilen addieren
        let m = models.get(model); if (!m) { m = new Map(); models.set(model, m); }
        const a = getRec(m, d, 1); a[0] += n0(r[3]); mtotal.set(model, (mtotal.get(model) || 0) + n0(r[3])); days.push(d);
      }
      const rows = [];
      for (const r of arr(b.cohort)) {
        if (!isArr(r)) continue; const d = dn(r[0]); if (!isFinite(d)) continue;
        // Kohorten-Tripel sind geordnet (Registrierung >= erste Einzahlung >= erste Abrechnung)
        const s = n0(r[3]); const t = Math.min(n0(r[4]), s); const bl = Math.min(n0(r[5]), t);
        rows.push({d, model: r[1] == null || r[1] === '' ? 'unknown' : String(r[1]), tier: tierOf(r[2]), s, t, b: bl});
      }
      const sinceD = dn(b.since), csince = dn(b.cohort_since);
      P.bill = {
        as_of: b.as_of, all, tier, models, mtotal, emptyModelRows, fx: b.fx_source,
        from: fin(sinceD) ? sinceD : minOf(days), assumedFrom: !fin(sinceD) && days.length > 0,
        to: b.as_of ? instDay(b.as_of) : maxOf(days), hasDaily: days.length > 0,
      };
      P.cohort = {
        rows, from: fin(csince) ? csince : minOf(rows.map(r => r.d)), to: b.as_of ? instDay(b.as_of) : maxOf(rows.map(r => r.d)),
        sinceGiven: fin(csince), modelSince: dn(b.cohort_model_since),
      };
    }
    const a = stats.analytics;
    if (a && typeof a === 'object') {
      const stage = {visitors: new Map(), clicks: new Map(), arrivals: new Map()}, days = [];
      for (const r of arr(a.funnel)) {
        if (!isArr(r)) continue; const d = dn(r[0]); const st = String(r[2]);
        if (!isFinite(d) || !stage[st]) continue; const model = r[1] == null ? '' : String(r[1]);
        let m = stage[st].get(model); if (!m) { m = new Map(); stage[st].set(model, m); }
        getRec(m, d, 1)[0] += n0(r[3]); days.push(d);
      }
      const vis = new Map(); const vd = [];
      for (const r of arr(a.visitors)) { if (!isArr(r)) continue; const d = dn(r[0]); if (!isFinite(d)) continue; getRec(vis, d, 1)[0] += n0(r[1]); vd.push(d); }
      const sd = k => dn(a[k]);
      // Funnel-Kohorten (Vertrag v2, Ankunft v2.1, nur Labels): Use-Seiten-Sitzungen, Kohorten Klick -> Ankunft je (Tag, Modell), Schätzung, Einstiege je Quelle
      const uv = new Map(), ca = [], est = new Map(), estAll = new Map(), entries = new Map(), fd = [];
      for (const r of arr(a.use_visitors)) { if (!isArr(r)) continue; const d = dn(r[0]); if (!isFinite(d)) continue; const x = getRec(uv, d, 2); x[0] += n0(r[1]); x[1] += Math.min(n0(r[2]), n0(r[1])); fd.push(d); }
      for (const r of arr(a.click_arrival)) { // [UTC-Tag, Modell, Klicks, Ankünfte (Use-markierte Seitenaufrufe)], je (Sitzung, Modell, Tag) dedupliziert
        if (!isArr(r)) continue; const d = dn(r[0]); if (!isFinite(d)) continue;
        ca.push({d, model: r[1] == null || r[1] === '' ? 'unbekannt' : String(r[1]), clicks: n0(r[2]), arrivals: n0(r[3])}); fd.push(d);
      }
      for (const r of arr(a.arrivals_est)) {
        if (!isArr(r)) continue; const d = dn(r[0]); if (!isFinite(d)) continue; const model = String(r[1] == null ? '' : r[1]);
        let m = est.get(model); if (!m) { m = new Map(); est.set(model, m); } getRec(m, d, 1)[0] += n0(r[2]); getRec(estAll, d, 1)[0] += n0(r[2]); fd.push(d);
      }
      for (const r of arr(a.entries)) {
        if (!isArr(r)) continue; const d = dn(r[0]); if (!isFinite(d)) continue; const g = String(r[1]);
        let m = entries.get(g); if (!m) { m = new Map(); entries.set(g, m); } getRec(m, d, 1)[0] += n0(r[2]); fd.push(d);
      }
      const firstUV = minOf(Array.from(uv.keys()));
      P.ana = {
        as_of: a.as_of, stage, vis, since: {dm: sd('dm_since'), bh: sd('bh_since'), clicks: sd('click_since'), arrivals: sd('arrival_since'),
          uv: fin(sd('use_visitors_since')) ? sd('use_visitors_since') : firstUV, ca: sd('click_arrival_since'), clickDay: sd('click_day_since'), ua: sd('use_arrival_since'), // ua: erste deduplizierte Use-Ankunft; arrival_day_since (v2) zählt nicht mehr
          css: sd('click_session_since'), entries: fin(sd('entries_since')) ? sd('entries_since') : minOf(Array.from(entries.values()).flatMap(m => Array.from(m.keys())))},
        to: a.as_of ? instDay(a.as_of) : maxOf(days.concat(vd, fd)), visFrom: minOf(vd), anyFunnel: days.length > 0,
        uv, ca, est, estAll, entries, hasEst: isArr(a.arrivals_est),
      };
    }
    const at = stats.attribution;
    if (at && typeof at === 'object') {
      const norm = r => (isArr(r) && isFinite(dn(r[0])) ? {d: dn(r[0]), grp: String(r[1] == null ? 'unknown' : r[1]), model: r[2] == null || r[2] === '' ? 'unknown' : String(r[2]), tier: tierOf(r[3]),
        n: n0(r[4]), t: Math.min(n0(r[5]), n0(r[4])), b: Math.min(n0(r[6]), n0(r[5]), n0(r[4]))} : null); // Kohorten geordnet: n >= t >= b
      const rows = arr(at.rows).map(norm).filter(Boolean);
      // Konten nach Erstkontakt-Tag: nur Fenstersummen je Zeitraum, Kontozahlen 1–4 kommen als „<5“ (verdeckt: „*“).
      // Eine Zahl 1–4, die trotzdem ankommt, wird hier ebenfalls zu „<5“ (kleine Zellen, rechtliche Bedingung 3).
      const cnt = v => (v === SMALL || v === HIDDEN ? v : n0(v) > 0 && n0(v) < 5 ? SMALL : n0(v));
      const windows = {};
      if (at.touch_windows && typeof at.touch_windows === 'object' && !isArr(at.touch_windows)) {
        for (const k of Object.keys(at.touch_windows)) {
          windows[k] = arr(at.touch_windows[k]).filter(isArr).map(c => ({grp: String(c[0]), model: c[1] == null ? '' : String(c[1]), from: dn(c[2]), to: dn(c[3]), n: cnt(c[4]), t: cnt(c[5]), b: cnt(c[6])})).filter(c => fin(c.from) && fin(c.to));
        }
      }
      const since = dn(at.since);
      P.att = {as_of: at.as_of, rows, windows, since: fin(since) ? since : minOf(rows.map(r => r.d)), modelSince: dn(at.model_since), attributionSince: dn(at.attribution_since),
        touchAvail: at.touch_day_available === true, touchSince: dn(at.touch_day_since), to: at.as_of ? instDay(at.as_of) : maxOf(rows.map(r => r.d))};
    }
    const q = stats.requests;
    if (q && typeof q === 'object') {
      const all = new Map(), tier = {eu: new Map(), global: new Map(), unknown: new Map()}, days = [];
      for (const r of arr(q.daily)) {
        if (!isArr(r)) continue; const d = dn(r[0]); if (!isFinite(d)) continue; days.push(d);
        for (const m of [all, tier[tierOf(r[1])]]) getRec(m, d, 1)[0] += n0(r[2]);
      }
      const sd = dn(q.since);
      P.req = {as_of: q.as_of, all, tier, from: fin(sd) ? sd : minOf(days), to: q.as_of ? instDay(q.as_of) : maxOf(days), has: days.length > 0};
    }
    const g = stats.gpu;
    if (g && typeof g === 'object') {
      const byNode = new Map(), byPool = new Map(), poolsOfNode = new Map(), days = [], nodeObs = new Map();
      for (const r of arr(g.daily)) {
        if (!isArr(r)) continue; const d = dn(r[0]); if (!isFinite(d)) continue;
        const node = String(r[1] == null ? '?' : r[1]), pool = String(r[2] == null ? '?' : r[2]), busy = n0(r[3]), obs = n0(r[4]); days.push(d);
        for (const [m, key] of [[byNode, node], [byPool, pool]]) { let mm = m.get(key); if (!mm) { mm = new Map(); m.set(key, mm); } const a2 = getRec(mm, d, 2); a2[0] += busy; a2[1] += obs; }
        if (!poolsOfNode.has(node)) poolsOfNode.set(node, new Set()); poolsOfNode.get(node).add(pool);
        nodeObs.set(node, (nodeObs.get(node) || 0) + obs);
      }
      const sd = dn(g.since);
      P.gpu = {as_of: g.as_of, byNode, byPool, poolsOfNode, nodeObs, from: fin(sd) ? sd : minOf(days), to: g.as_of ? instDay(g.as_of) : maxOf(days), has: days.length > 0};
    }
    // Modellliste (für den Selektor): exakte IDs aus allen Quellen, nie '' (= Gesamt)
    const ms = new Set();
    if (P.bill) for (const m of P.bill.models.keys()) ms.add(m);
    if (P.ana) for (const st of Object.keys(P.ana.stage)) for (const m of P.ana.stage[st].keys()) if (m !== '') ms.add(m);
    if (P.cohort) for (const r of P.cohort.rows) ms.add(r.model);
    if (P.att) for (const r of P.att.rows) if (r.grp === 'bh-use') ms.add(r.model);
    if (P.ana) for (const r of P.ana.ca) ms.add(r.model);
    // Nur Modelle mit Umsatz oder Anmeldungen in die Auswahl; hunderte fremde Modelle nur mit einzelnen Klicks machen sie unbenutzbar.
    const main = new Set();
    if (P.bill) for (const m of P.bill.models.keys()) main.add(m);
    if (P.cohort) for (const r of P.cohort.rows) main.add(r.model);
    if (P.att) for (const r of P.att.rows) if (r.grp === 'bh-use') main.add(r.model);
    main.delete('');
    P.modelList = Array.from(main.size ? main : ms).filter(Boolean).sort((x, y) => x.localeCompare(y));
    return P;
  }

  /* ---------- Zeitfenster und Buckets ---------- */
  /** Fenster einer Quelle: angefragter Zeitraum ∩ Erfassung [from..to]. Nie Tage außerhalb der Erfassung. */
  function windowFor(reqStart, todayN, from, to) {
    const start = Math.max(reqStart, from), end = Math.min(todayN, to);
    return {start, end, empty: !fin(start) || !fin(end) || start > end, startClipped: from > reqStart && fin(reqStart), endClipped: to < todayN, covFrom: from, covTo: to};
  }
  /** Buckets: täglich, ab Spanne > 92 Tage wöchentlich (Mo–So, UTC). Tage werden auf die Erfassung beschnitten. */
  function makeBuckets(w, todayN, forceWeekly = false) {
    const out = [];
    if (w.empty) return {buckets: out, weekly: false};
    const weekly = forceWeekly || w.end - w.start + 1 > WEEKLY_ABOVE_DAYS;
    if (!weekly) {
      for (let d = w.start; d <= w.end; d++) out.push({from: d, to: d, label: dshort(d), long: dlong(d), partial: d === todayN});
      return {buckets: out, weekly};
    }
    for (let m = mondayOf(w.start); m <= w.end; m += 7) {
      const from = Math.max(m, w.start), to = Math.min(m + 6, w.end);
      let long = `Woche ${dshort(m)}–${dshort(m + 6)}`;
      const partial = m + 6 > w.end && w.end === todayN;
      if (m < w.covFrom) long += ` (erfasst ab ${dshort(w.covFrom)})`;
      if (m + 6 > w.end && w.end < todayN) long += ` (Stand bis ${dshort(w.end)})`;
      out.push({from, to, label: dshort(m), long, partial});
    }
    return {buckets: out, weekly};
  }
  const bsum = (map, b, i) => sumMap(map, b.from, b.to, i);

  /* ---------- Berechnungen (testbar) ---------- */
  function colorRank(P) {
    const rank = Array.from(P.bill ? P.bill.mtotal.entries() : []).sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]));
    const col = new Map();
    for (const [model] of rank.slice(0, 7)) {
      const hash = Array.from(model).reduce((n, c) => (Math.imul(n, 31) + c.codePointAt(0)) >>> 0, 0);
      col.set(model, FIXED_MODEL_COLORS[model] || MODEL_COLORS[hash % MODEL_COLORS.length]);
    }
    return col; // Modelle ohne Eintrag -> „Andere“
  }
  function revenueByModel(P, w, bk, selModel) {
    const col = colorRank(P); const cats = bk.buckets;
    const per = new Map(); let other = new Map(); let otherN = new Set();
    for (const [m, map] of P.bill.models) {
      const vals = cats.map(b => bsum(map, b, 0)); const tot = vals.reduce((a, c) => a + c, 0);
      if (selModel) { if (m === selModel) per.set(m, {vals, tot}); continue; }
      if (col.has(m)) { if (tot > 0) per.set(m, {vals, tot}); }
      else if (tot > 0) { otherN.add(m); vals.forEach((v, i) => other.set(i, (other.get(i) || 0) + v)); }
    }
    const series = Array.from(per.entries()).sort((x, y) => y[1].tot - x[1].tot).map(([m, o]) => ({name: m, color: col.get(m) || '--s1', values: o.vals, total: o.tot}));
    if (otherN.size) { const vals = cats.map((_, i) => other.get(i) || 0); series.push({name: `Andere (${otherN.size})`, color: '--s-other', values: vals, total: vals.reduce((a, c) => a + c, 0), others: Array.from(otherN)}); }
    return series;
  }
  function gpuSeries(map, keys, cats, w) { // gewichtet: Σbusy / Σobserved je Bucket, null bei 0 beobachteten Sekunden
    return keys.map(k => ({key: k, values: cats.map(b => { const m = map.get(k); if (!m) return null; let bu = 0, ob = 0; for (let d = Math.max(b.from, w.covFrom); d <= Math.min(b.to, w.end); d++) { const r = m.get(d); if (r) { bu += r[0]; ob += r[1]; } } return ob > 0 ? bu / ob : null; })}));
  }
  function gpuWindowUtil(m, w) { let bu = 0, ob = 0; for (let d = w.start; d <= w.end; d++) { const r = m.get(d); if (r) { bu += r[0]; ob += r[1]; } } return {util: ob > 0 ? bu / ob : null, obs: ob}; }

  /** Funnel (dm-funnel-measurable-growth, DESIGN.md 5/6): Stufen mit Zählung und Raten zwischen den Stufen.
   *  Vertrag v2: keine Klick- oder Besucherkennung, nur gemeinsame Labels (Tag, Modell, Quelle). Ankunft v2.1: kein eigenes
   *  Ankunftsereignis, Ankünfte sind die vorhandenen Seitenaufrufe mit Use-Button-Labels in der Adresse.
   *  'aggregate' vergleicht Klicks und Ankünfte bzw. Ankünfte und Konten nach gemeinsamen Labels.
   *  'cohort' zählt dieselben Konten, 'session' dieselben Sitzungen. Ältere Reihen liefern 'estimate' oder 'ratio'.
   *  Kontozahlen nach Erstkontakt-Tag kommen nur als Fenstersummen und sind 0, >= 5, „<5“ oder „*“ (verdeckt).
   *  Gemessene Raten und Schätzungen stehen getrennt, nie gemischt. Jede Rate nennt Zähler, Nenner und Zeitraum. */
  const SOURCE_GROUPS = ['bh-use', 'x', 'search', 'ai-assistant', 'partner', 'reax14', 'press', 'listing', 'integ', 'direct', 'other', 'unknown'];
  const GROUP_LABEL = {
    'bh-use': 'Benchmark Heaven Use-Button', x: 'X (t.co und X-Labels)', search: 'Suche', 'ai-assistant': 'KI-Assistenten',
    partner: 'Partner', reax14: 'Kampagne reax14-*', press: 'Kampagne press-*', listing: 'Kampagne listing-*', integ: 'Kampagne integ-*',
    direct: 'Direkt', other: 'Andere Quellen', unknown: 'Unbekannt',
  };
  function rateOf(kind, num, den, from, to, extra) { // num „<5“/„*“ -> keine Prozentzahl
    return Object.assign({kind, num, den, r: den > 0 && typeof num === 'number' ? num / den : null, from, to}, extra || {});
  }
  /** Klick -> Ankunft je (Tag, Modell): Summe einer Spalte ('clicks'/'arrivals') über [f, t] für ein Modell ('' = alle). */
  const caSum = (A, mk, f, t, key) => (A ? A.ca.reduce((n, r) => (r.d >= f && r.d <= t && (mk === '' || r.model === mk) ? n + r[key] : n), 0) : 0);
  /** Fensterzelle nach Erstkontakt-Tag: Gruppensumme (Modell '') oder Modellzelle; fehlt die Modellzelle, sind es 0 Konten. */
  function touchCell(T, range, grp, mk) {
    const cells = T && T.touchAvail && range ? T.windows[range] : null; if (!cells) return null;
    const head = cells.find(c => c.grp === grp && c.model === ''); if (!head) return null;
    if (!mk) return head;
    return cells.find(c => c.grp === grp && c.model === mk) || Object.assign({}, head, {model: mk, n: 0, t: 0, b: 0});
  }
  function funnelModel(P, st, rs, todayN) {
    const mk = st.model || '', reg = st.region || 'all';
    const A = P.ana, T = P.att, C = P.cohort;
    const stages = [];
    const mkStage = (k, label, group, src) => ({k, label, group, src, avail: false, why: '', parts: [], extra: [], count: 0});
    const na = (s, why) => { s.avail = false; s.why = why; return s; };
    const aEnd = A ? Math.min(todayN, A.to) : NaN;
    const regionWhy = 'nach Region nicht verfügbar (diese Stufe wird ohne Konto erfasst)';
    const sumUV = (i, f, t) => { let n = 0; if (A) for (let d = f; d <= t; d++) { const r = A.uv.get(d); if (r) n += r[i]; } return n; };
    const stageMap = (k, m) => (A && A.stage[k] ? A.stage[k].get(m) : null);
    const sumStage = (k, m, f, t) => sumMap(stageMap(k, m), f, t, 0);
    const sumCa = (f, t, key) => caSum(A, mk, f, t, key);
    const estMap = A ? (mk ? A.est.get(mk) : A.estAll) : null;
    const cs = A ? A.since.ca : NaN; // erster Tag, ab dem Klicks einer Besuchssitzung zugeordnet sind (beide Seiten deduplizierbar)

    // 1. Besucher auf Seiten mit Use-Link
    const vis = mkStage('visitors', 'Besucher auf Seiten mit Use-Link', 'traffic', 'analytics');
    let visFrom = NaN, legacyVis = false;
    if (reg !== 'all') na(vis, regionWhy);
    else if (!A) na(vis, 'Quelle Web-Analytics nicht verfügbar');
    else if (mk) na(vis, 'Die Seiten mit Use-Link listen alle Modelle; ein Besuch ist keinem Modell zuordenbar.');
    else if (A.uv.size) {
      visFrom = Math.max(rs, A.since.uv);
      if (visFrom > aEnd) na(vis, 'Erfassung beginnt nach dem gewählten Zeitraum (ab ' + dmy(A.since.uv) + ')');
      else {
        vis.avail = true; vis.count = sumUV(0, visFrom, aEnd); vis.win = {from: visFrom, to: aEnd};
        vis.note = 'Sitzungen auf JevBench /jev-models und /jev-models/all sowie ImageJevBench (je UTC-Tag eindeutig, summiert)';
        const bhFrom = Math.max(rs, fin(A.since.bh) ? A.since.bh : -Infinity);
        if (stageMap('visitors', '') && bhFrom <= aEnd) vis.extra.push({label: 'alle BH-Seiten', n: sumStage('visitors', '', bhFrom, aEnd), from: bhFrom, to: aEnd});
      }
    } else if (stageMap('visitors', '')) {
      legacyVis = true; visFrom = Math.max(rs, fin(A.since.bh) ? A.since.bh : -Infinity);
      vis.label = 'Besucher auf JevBench und Benchmark Heaven (alle BH-Seiten)';
      if (visFrom > aEnd) na(vis, 'Erfassung beginnt nach dem gewählten Zeitraum');
      else { vis.avail = true; vis.count = sumStage('visitors', '', visFrom, aEnd); vis.win = {from: visFrom, to: aEnd}; vis.note = 'Basis „Seiten mit Use-Link“ liegt in diesem Stand noch nicht vor'; }
    } else na(vis, 'keine Besucherwerte vorhanden');
    stages.push(vis);

    // 2. Use-Klicks
    const clk = mkStage('clicks', 'Use-Klicks zu decisionmodels.io', 'traffic', 'analytics');
    if (reg !== 'all') na(clk, regionWhy);
    else if (!A) na(clk, 'Quelle Web-Analytics nicht verfügbar');
    else if (!stageMap('clicks', mk)) na(clk, mk ? 'keine Use-Klicks für dieses Modell' : 'keine Klickwerte vorhanden');
    else {
      const f = Math.max(rs, fin(A.since.clicks) ? A.since.clicks : -Infinity);
      if (f > aEnd) na(clk, 'Erfassung beginnt nach dem gewählten Zeitraum (ab ' + dmy(A.since.clicks) + ')');
      else {
        clk.avail = true; clk.count = sumStage('clicks', mk, f, aEnd); clk.win = {from: f, to: aEnd}; clk.note = 'Klick-Ereignisse';
        const cf = Math.max(rs, cs);
        if (fin(cs) && cf <= aEnd) clk.extra.push({label: 'je Sitzung, Modell und Tag gezählt', n: sumCa(cf, aEnd, 'clicks'), from: cf, to: aEnd});
      }
    }
    clk.rate = {};
    if (!vis.avail || !clk.avail) clk.rate.why = mk && clk.avail ? 'Rate nicht gemessen: Besuche der Seiten mit Use-Link sind keinem Modell zuordenbar.' : `Rate nicht gemessen: ${(!vis.avail ? vis : clk).label} ist für diese Auswahl nicht verfügbar (${(!vis.avail ? vis : clk).why}).`;
    else if (!legacyVis && fin(A.since.css) && Math.max(visFrom, A.since.css) <= aEnd) {
      const f = Math.max(visFrom, A.since.css);
      clk.rate.measured = rateOf('session', sumUV(1, f, aEnd), sumUV(0, f, aEnd), f, aEnd);
    } else {
      const f = Math.max(visFrom, clk.win.from);
      const den = legacyVis ? sumStage('visitors', '', f, aEnd) : sumUV(0, f, aEnd);
      clk.rate.ratio = rateOf('ratio', sumStage('clicks', '', f, aEnd), den, f, aEnd);
    }
    stages.push(clk);

    // 3. Ankünfte (Use-markierte Seitenaufrufe): Zählungen je Tag und Modell aus zwei getrennten Websites.
    const arr = mkStage('arrivals', 'Ankünfte auf decisionmodels.io', 'traffic', 'analytics');
    arr.rate = {};
    let arrDedup = null, arrE = null;
    if (reg !== 'all') na(arr, regionWhy);
    else if (!A) na(arr, 'Quelle Web-Analytics nicht verfügbar');
    else {
      if (fin(cs) && Math.max(rs, cs) <= aEnd) {
        const f = Math.max(rs, cs);
        arrDedup = {kind: 'count', n: sumCa(f, aEnd, 'arrivals'), from: f, to: aEnd, label: 'Seitenaufrufe mit Use-Labels, je Sitzung, Modell und Tag'};
        arr.rate.aggregate = rateOf('aggregate', arrDedup.n, sumCa(f, aEnd, 'clicks'), f, aEnd);
      }
      const eTo = fin(cs) ? Math.min(aEnd, cs - 1) : aEnd;
      const eFrom = Math.max(rs, fin(A.since.arrivals) ? A.since.arrivals : -Infinity, fin(A.since.clicks) ? A.since.clicks : -Infinity);
      const legacy = !A.hasEst;
      const eMap = legacy ? stageMap('arrivals', mk) : estMap;
      if (eFrom <= eTo && (eMap || !legacy)) {
        arrE = {kind: 'estimate', n: sumMap(eMap, eFrom, eTo, 0), from: eFrom, to: eTo,
          label: legacy ? 'markierte Seitenaufrufe, nicht dedupliziert' : 'Sitzung+Modell dedupliziert'};
        if (clk.avail) arr.rate.estimate = rateOf('estimate', arrE.n, sumStage('clicks', mk, eFrom, eTo), eFrom, eTo, {legacy});
      }
      if (!arrDedup && !arrE) na(arr, fin(A.since.arrivals) ? 'Erfassung beginnt nach dem gewählten Zeitraum (ab ' + dmy(Math.min(A.since.arrivals, fin(cs) ? cs : Infinity)) + ')' : 'keine Ankunftswerte vorhanden');
      else { arr.avail = true; arr.parts = [arrDedup, arrE].filter(Boolean); arr.count = arr.parts.reduce((n, p) => n + p.n, 0); arr.win = {from: Math.min(...arr.parts.map(p => p.from)), to: aEnd}; }
    }
    if (!arr.avail) arr.rate.why = `Rate nicht gemessen: ${arr.label} ist für diese Auswahl nicht verfügbar (${arr.why}).`;
    else if (!clk.avail) arr.rate.why = `Rate nicht gemessen: ${clk.label} ist für diese Auswahl nicht verfügbar (${clk.why}).`;
    stages.push(arr);
    const arrivalsIn = (f, t) => { // dedupliziert: Sitzung+Modell+Tag ab cs, Sitzung+Modell davor
      let n = 0;
      if (fin(cs)) n += sumCa(Math.max(f, cs), t, 'arrivals');
      const eTo = fin(cs) ? Math.min(t, cs - 1) : t;
      if (A && A.hasEst) n += sumMap(estMap, Math.max(f, fin(A.since.arrivals) ? A.since.arrivals : -Infinity), eTo, 0);
      return n;
    };

    // 4.–6. Konten: Registrierungen (Use-zugeordnet) -> erste Einzahlung -> erste Abrechnung (dieselben Konten)
    const base = T ? T.rows.filter(r => r.grp === 'bh-use') : C ? C.rows.map(r => ({d: r.d, model: r.model, tier: r.tier, n: r.s, t: r.t, b: r.b})) : [];
    const modelSince = T ? T.modelSince : C ? C.modelSince : NaN;
    const cSince = T ? T.since : C ? C.from : NaN, cTo = T ? T.to : C ? C.to : NaN;
    const cEnd = Math.min(todayN, cTo);
    const rows = base.filter(r => (mk === '' || r.model === mk) && (reg === 'all' || r.tier === reg));
    const regFrom = Math.max(rs, mk && mk !== 'unknown' ? modelSince : cSince);
    const sumRows = (key, f, t) => rows.reduce((n, r) => (r.d >= f && r.d <= t ? n + r[key] : n), 0);
    const cohortStage = (k, label, key) => {
      const s = mkStage(k, label, 'cohort', T ? 'attribution' : 'billing');
      if (!T && !C) return na(s, 'Quelle Abrechnung nicht verfügbar');
      if (!base.length && !T) return na(s, 'keine Kohortendaten vorhanden');
      if (mk && mk !== 'unknown' && !fin(modelSince)) return na(s, 'Modellzuordnung bei der Registrierung bisher nicht verifiziert' + (fin(cSince) ? ' (Funnel erfasst ab ' + dmy(cSince) + ')' : ''));
      if (!fin(regFrom) || regFrom > cEnd) return na(s, 'Erfassung beginnt nach dem gewählten Zeitraum' + (fin(cSince) ? ' (ab ' + dmy(mk ? modelSince : cSince) + ')' : ''));
      s.avail = true; s.count = sumRows(key, regFrom, cEnd); s.win = {from: regFrom, to: cEnd};
      return s;
    };
    const sg = cohortStage('signups', 'Registrierungen (Use-zugeordnet)', 'n');
    const tp = cohortStage('topup', 'Erste Einzahlung', 't');
    const bl = cohortStage('billed', 'Erste Abrechnung', 'b');
    sg.rate = {};
    if (reg !== 'all') sg.rate.why = `Rate nicht gemessen: Ankünfte gibt es nicht nach Region, die Stufen sind für ${TIER_NAME[reg]} nicht verbindbar.`;
    else if (!arr.avail) sg.rate.why = `Rate nicht gemessen: ${arr.label} ist für diese Auswahl nicht verfügbar (${arr.why}).`;
    else if (!sg.avail) sg.rate.why = `Rate nicht gemessen: ${sg.label} ist für diese Auswahl nicht verfügbar (${sg.why}).`;
    else {
      const hi = Math.min(aEnd, cEnd);
      // Konten nach Erstkontakt-Tag und Ankünfte sind getrennte Zählungen im selben Fenster.
      const cell = touchCell(T, st.range, 'bh-use', mk);
      if (cell && fin(A.since.ua) && A.since.ua <= cell.from && cell.from <= cell.to && cell.to <= hi) {
        sg.rate.aggregate = rateOf('aggregate', cell.n, sumCa(cell.from, cell.to, 'arrivals'), cell.from, cell.to);
      } else {
        const cov = Math.min(fin(A.since.arrivals) ? A.since.arrivals : Infinity, fin(cs) ? cs : Infinity);
        const f = Math.max(regFrom, cov);
        if (f <= hi) sg.rate.estimate = rateOf('estimate', sumRows('n', f, hi), arrivalsIn(f, hi), f, hi, {window: true});
        else sg.rate.why = 'Rate nicht gemessen: Ankünfte und Registrierungen haben im gewählten Zeitraum keinen gemeinsamen Erfassungszeitraum.';
      }
    }
    const age = s => (s.avail ? {youngest: Math.max(0, todayN - s.win.to), oldest: todayN - s.win.from} : null);
    tp.rate = sg.avail && tp.avail ? {measured: rateOf('cohort', tp.count, sg.count, sg.win.from, sg.win.to, {age: age(sg), noun: 'Registrierungen'})} : {why: `Rate nicht gemessen: ${(sg.avail ? tp : sg).why}`};
    bl.rate = tp.avail && bl.avail ? {measured: rateOf('cohort', bl.count, tp.count, tp.win.from, tp.win.to, {age: age(tp), noun: 'Einzahlungen'})} : {why: `Rate nicht gemessen: ${(tp.avail ? bl : tp).why}`};
    stages.push(sg, tp, bl);
    return {stages, mk, reg};
  }

  /** Quellen-Sicht (S3-Daten): Registrierungen -> erste Einzahlung -> erste Abrechnung je Quellgruppe im Zeitraum. */
  function sourceModel(P, st, rs, todayN) {
    const T = P.att, A = P.ana, mk = st.model || '', reg = st.region || 'all';
    if (!T) return {avail: false, why: 'Konto-Kohorten nach Quelle liegen in diesem Stand noch nicht vor.'};
    const end = Math.min(todayN, T.to), from = Math.max(rs, T.since);
    if (!fin(from) || from > end) return {avail: false, why: 'Erfassung beginnt nach dem gewählten Zeitraum' + (fin(T.since) ? ' (ab ' + dmy(T.since) + ')' : '')};
    const groups = new Map();
    for (const r of T.rows) {
      if (r.d < from || r.d > end || (mk && r.model !== mk) || (reg !== 'all' && r.tier !== reg)) continue;
      const g = groups.get(r.grp) || {grp: r.grp, n: 0, t: 0, b: 0}; g.n += r.n; g.t += r.t; g.b += r.b; groups.set(r.grp, g);
    }
    const aEnd = A ? Math.min(todayN, A.to) : NaN;
    const out = [];
    for (const k of SOURCE_GROUPS.concat(Array.from(groups.keys()).filter(k => !SOURCE_GROUPS.includes(k)))) {
      const g = groups.get(k) || {grp: k, n: 0, t: 0, b: 0};
      let arrivals = null;
      if (A && reg === 'all') {
        if (k === 'bh-use') {
          const F = funnelModel(P, {model: mk, region: 'all'}, Math.max(rs, from), todayN).stages[2];
          if (F.avail) arrivals = {parts: F.parts};
        } else if (!mk && A.entries.get(k)) {
          const f = Math.max(from, A.since.entries);
          if (f <= aEnd) arrivals = {parts: [{kind: 'count', n: sumMap(A.entries.get(k), f, aEnd, 0), from: f, to: aEnd, label: 'Einstiegssitzungen'}]};
        }
      }
      // Ankunft -> Registrierung nach Erstkontakt-Tag (Schätzung): Use-Button gegen deduplizierte
      // Use-Ankünfte, andere Quellen gegen Einstiegssitzungen derselben Quellgruppe im selben Fenster
      let touch = null;
      const c = A && reg === 'all' && (!mk || k === 'bh-use') ? touchCell(T, st.range, k, mk) : null;
      if (c && c.from <= c.to && c.to <= Math.min(end, aEnd)) {
        const hi = c.to;
        const den = k === 'bh-use' ? (fin(A.since.ua) && A.since.ua <= c.from ? caSum(A, mk, c.from, hi, 'arrivals') : null)
          : (fin(A.since.entries) && A.since.entries <= c.from ? sumMap(A.entries.get(k), c.from, hi, 0) : null);
        if (den != null) touch = rateOf('aggregate', c.n, den, c.from, hi);
      }
      if (!g.n && !arrivals && !(touch && (touch.den > 0 || touch.num !== 0))) continue;
      out.push({grp: k, label: GROUP_LABEL[k] || k, n: g.n, arrivals, touch,
        topup: rateOf('cohort', g.t, g.n, from, end), billed: rateOf('cohort', g.b, g.t, from, end)});
    }
    const unknownEarly = T.rows.reduce((n, r) => (r.grp === 'unknown' && r.d >= from && r.d <= end && fin(T.attributionSince) && r.d < T.attributionSince && (!mk || r.model === mk) && (reg === 'all' || r.tier === reg) ? n + r.n : n), 0);
    return {avail: true, rows: out, from, to: end, unknownEarly, age: {youngest: Math.max(0, todayN - end), oldest: todayN - from},
      hasTouchEstimate: out.some(r => r.touch)};
  }

  /* ---------- Fabrik ---------- */
  function create(api) {
    const {card, mount, columns, lines, legend, esc, num, eur, pct, tick, noData, isNum, el} = api;
    const nowMs = () => (typeof api.now === 'function' ? api.now() : Date.now());
    const srcInfo = Object.assign({}, SOURCES, api.sources || {});
    const maxAge = Object.assign({}, MAXAGE, api.maxAge || {});
    const st = {ranges: {money: '30', regions: '30', traffic: '30', gpu: '30'}, model: '', region: 'all', metric: 'signups', nodes: null, focus: null};
    const cache = new WeakMap();
    const nf = (d = 0) => new Intl.NumberFormat(LOC, {minimumFractionDigits: d, maximumFractionDigits: d});
    const eurAx = v => tick(v) + ' €';

    /* Tooltip (gleiches Markup wie app.js, #tip existiert global) */
    function showTip(html, ev) {
      const tip = document.getElementById('tip'); if (!tip) return;
      tip.innerHTML = html; tip.hidden = false;
      const r = tip.getBoundingClientRect(), x = ev.clientX, y = ev.clientY;
      let L = x + 14, T = y - r.height - 12;
      if (L + r.width > innerWidth - 8) L = x - r.width - 14; if (L < 8) L = 8; if (T < 8) T = y + 16;
      tip.style.left = L + 'px'; tip.style.top = T + 'px';
      const cs = getComputedStyle(document.documentElement);
      tip.querySelectorAll('i[data-c]').forEach(i => { i.style.background = cs.getPropertyValue(i.dataset.c).trim(); });
    }
    const hideTip = () => { const t = document.getElementById('tip'); if (t) t.hidden = true; };
    const tipRow = (c, n, v) => `<div class="row"><span>${c ? `<i data-c="${esc(c)}"></i>` : ''}${esc(n)}</span><b class="num">${v}</b></div>`;

    /* kleine SVG-Balken ohne style= (CSP): Attribute only */
    const hbar = (share, color = '--s1') => { const w = Math.max(0, Math.min(1, share || 0)) * 100; return `<svg viewBox="0 0 100 6" preserveAspectRatio="none" aria-hidden="true"><rect x="0" y="0" width="100" height="6" rx="3" fill="var(--surface-2)"/>${w > 0 ? `<rect x="0" y="0" width="${Math.max(w, 1.5).toFixed(2)}" height="6" rx="3" fill="var(${color})"/>` : ''}</svg>`; };

    /* ---- Bedienelemente ---- */
    const fk = (kind, v) => `data-fk="${esc(kind + '|' + (v == null ? '' : v))}"`;
    const seg = (kind, label, opts, cur) => `<div class="bs-seg" role="group" aria-label="${esc(label)}">${opts.map(o => `<button type="button" data-bs="${kind}" data-v="${esc(o.k)}" ${fk(kind, o.k)} aria-pressed="${o.k === cur}">${esc(o.label)}</button>`).join('')}</div>`;
    const modelSelect = (P, idp) => `<label class="bs-field"><span>Modell</span><select data-bs="model" ${fk('model-' + idp, '')} aria-label="Modell prüfen"><option value="">Alle Modelle (gesamt)</option>${P.modelList.map(m => `<option value="${esc(m)}"${m === st.model ? ' selected' : ''}>${esc(modelLabel(m))}</option>`).join('')}</select></label>`;
    const modelLabel = m => (m === 'unknown' ? 'unbekannt (ohne Zuordnung)' : m);
    function contextFor(today, section) {
      const range = RANGES.find(r => r.k === st.ranges[section]) || RANGES[2];
      const rs = range.all ? -Infinity : range.months ? monthsBack(today, range.months) + 1 : today - range.days + 1;
      return {today, rs, range, weekly: range.k === '1y'};
    }

    /* ---- Karten-Hülle: Alter je Karte, Fehler je Quelle ---- */
    function srcState(stats, keys) {
      const errs = (stats && stats.errors) || {}; const msgs = []; const asofs = [];
      for (const k of keys) {
        const e = errs[k]; if (e) msgs.push(`${srcInfo[k].name}: ${typeof e === 'string' ? e : (e.error || e.message || 'Fehler')}`);
        const b = stats[k]; if (b && typeof b === 'object' && b.as_of) asofs.push(b.as_of);
      }
      asofs.sort((x, y) => Date.parse(x) - Date.parse(y)); // älteste Quelle bestimmt das Alter der Karte
      return {error: msgs.join(' · ') || null, as_of: asofs[0], maxAge: Math.min.apply(null, keys.map(k => maxAge[k]))};
    }
    function C(stats, keys, o) {
      const s = srcState(stats, keys);
      return card({title: o.title, sub: o.sub || '', as_of: s.as_of, maxAge: s.maxAge, error: s.error, body: o.body, id: o.id || '', cls: o.cls || ''});
    }
    const srcTag = k => `${esc(srcInfo[k].name)} (${esc(srcInfo[k].type)})`;
    const covText = (w, label) => {
      const parts = [];
      if (w.startClipped) parts.push(`Erfassung erst ab ${dmy(w.covFrom)} — davor keine Werte, nicht als 0 gezeigt`);
      if (w.endClipped) parts.push(`Stand bis ${dmy(w.covTo)}`);
      return parts.length ? `<p class="bs-note">${esc(parts.join(' · '))}${label ? ' · ' + esc(label) : ''}</p>` : '';
    };
    const emptyWin = (src, w, P) => noData(`Keine Daten im gewählten Zeitraum. Erfassung ${isFinite(w.covFrom) ? 'ab ' + dmy(w.covFrom) + ' bis ' + dmy(w.covTo) : 'unbekannt'} (${srcInfo[src].name}).`);
    const modeText = bk => (bk.weekly ? 'Wochensummen (Mo–So, UTC)' : 'Tageswerte (UTC)');

    /* ---- Diagramm-Registrierung ---- */
    const catsOf = bk => bk.buckets.map(b => ({label: b.label, long: b.long, partial: b.partial}));
    function timeTable(bk, series, format = num) {
      if (!bk.buckets.length || !series.length) return '';
      const columns = series.map(s => `<th class="r" scope="col">${esc(s.name)}</th>`).join('');
      const rows = bk.buckets.map((b, i) => `<tr><th scope="row">${esc(b.long)}${b.partial ? ' (laufend)' : ''}</th>${series.map(s => `<td class="r">${format(s.values[i])}</td>`).join('')}</tr>`).join('');
      return `<details class="more bs-time-table"><summary>Tabelle anzeigen</summary><div class="tbl-wrap"><table><thead><tr><th scope="col">Zeitraum (UTC)</th>${columns}</tr></thead><tbody>${rows}</tbody></table></div></details>`;
    }
    function colsChart(id, bk, series, o = {}) {
      mount(id, n => columns(n, Object.assign({height: 150, cats: catsOf(bk), series}, o)));
      return `<div class="chart" id="${id}"></div>` + timeTable(bk, series, o.tipfmt);
    }

    /* ---- Abschnitt: Registrierungen & Geld ---- */
    function sectionMoney(stats, P, ctx) {
      const out = [];
      const miss = (title, id) => C(stats, ['billing'], {title, id, body: noData(stats.errors && stats.errors.billing ? 'Quelle Abrechnung liefert gerade keine Daten.' : 'Noch keine Abrechnungsdaten.')});
      if (!P.bill || !P.bill.hasDaily) {
        for (const [t, id] of [['Registrierungen', 'stats-signups'], ['Registrierte Konten gesamt', 'stats-cum'], ['Einzahlungen netto', 'stats-topups'], ['Umsatz (abgerechnete Nutzung)', 'stats-revenue'], ['Umsatz nach Modell', 'stats-models']]) out.push(miss(t, id));
        return out.join('');
      }
      const B = P.bill, w = windowFor(ctx.rs, ctx.today, B.from, B.to), bk = makeBuckets(w, ctx.today, ctx.weekly);
      const unitNote = `${modeText(bk)} · Quelle: ${srcTag('billing')}${B.assumedFrom ? ' · Erfassungsbeginn nicht angegeben, ab erstem Datensatz' : ''}`;
      const inR = ctx.range.all ? 'gesamt' : `in ${ctx.range.long}`;
      const mk = (title, id, sub, body, cls) => C(stats, ['billing'], {title, id, sub, body, cls});
      if (w.empty) { const e = emptyWin('billing', w, P); return ['Registrierungen', 'Registrierte Konten gesamt', 'Einzahlungen netto', 'Umsatz (abgerechnete Nutzung)', 'Umsatz nach Modell'].map((t, i) => mk(t, 'stats-m' + i, unitNote, e)).join(''); }
      const col = (i, name, color, fmt, ax) => {
        const vals = bk.buckets.map(b => bsum(B.all, b, i)); const tot = vals.reduce((a, c) => a + c, 0);
        return {vals, tot, series: [{name, color, values: vals}]};
      };
      // Registrierungen
      const sg = col(0, 'Registrierungen', '--s1');
      out.push(mk(`Registrierungen: ${num(sg.tot)} ${inR}`, 'stats-signups', unitNote, covText(w) + colsChart('bs-ch-signups', bk, sg.series, {tipfmt: v => num(v)})));
      // kumuliert seit Erfassungsbeginn (nicht nur im Fenster)
      const lastDay = w.end; let base = 0; for (let d = B.from; d < w.start; d++) { const r = B.all.get(d); if (r) base += r[0]; }
      const pts = []; let run = base;
      bk.buckets.forEach(b => { run += bsum(B.all, b, 0); pts.push([new Date(Math.min(b.to, lastDay) * DAY), run]); });
      const cumEnd = pts.length ? pts[pts.length - 1][1] : base;
      mount('bs-ch-cum', n => lines(n, {series: [{name: 'Registrierte Konten (kumuliert)', color: '--s1', area: true, pts}], height: 150, tipfmt: v => num(v), xfmt: d => dshort(d / DAY), tipx: d => 'Bis ' + dlong(Math.floor(+d / DAY))}));
      out.push(mk(`Registrierte Konten gesamt: ${num(cumEnd)}`, 'stats-cum', `Kumuliert seit Erfassungsbeginn ${dmy(B.from)} (Konten davor nicht enthalten) · ${modeText(bk)} · Quelle: ${srcTag('billing')}`, covText(w) + '<div class="chart" id="bs-ch-cum"></div>' + timeTable(bk, [{name: 'Registrierte Konten', values: pts.map(p => p[1])}])));
      // Einzahlungen netto
      const tp = col(1, 'Einzahlungen netto', '--s3');
      out.push(mk(`Einzahlungen netto: ${eur(tp.tot)} ${inR}`, 'stats-topups', `Guthaben-Aufladungen in EUR${B.fx ? ' (Umrechnung: ' + esc(B.fx) + ')' : ''} · ${unitNote}`, covText(w) + colsChart('bs-ch-topups', bk, tp.series, {tipfmt: v => eur(v, 2), yfmt: eurAx})));
      // Umsatz
      const rv = col(2, 'Umsatz', '--s2');
      out.push(mk(`Umsatz (abgerechnete Nutzung): ${eur(rv.tot)} ${inR}`, 'stats-revenue', `Erlös aus abgerechnetem Verbrauch in EUR${B.fx ? ' (Umrechnung: ' + esc(B.fx) + ')' : ''} · ${unitNote}`, covText(w) + colsChart('bs-ch-revenue', bk, rv.series, {tipfmt: v => eur(v, 2), yfmt: eurAx})));
      // Umsatz nach Modell (gestapelt, feste Farben)
      const sel = P.modelList.includes(st.model) ? st.model : '';
      const ms = B.models.size ? revenueByModel(P, w, bk, sel) : [];
      let mbody;
      if (!B.models.size) mbody = noData(B.emptyModelRows ? 'Nur Gesamt-Aggregat ohne Modellaufschlüsselung vorhanden.' : 'Keine Umsatzzeilen nach Modell.');
      else {
        const total = ms.reduce((a, s) => a + s.total, 0), allRev = rv.tot;
        const leg = legend(ms.map(s => ({name: s.name, color: s.color})));
        const chart = colsChart('bs-ch-models', bk, ms.map(s => ({name: s.name, color: s.color, values: s.values})), {tipfmt: v => eur(v, 2), yfmt: eurAx});
        const rows = ms.map(s => `<tr><td><span class="legend"><span><i data-c="${s.color}"></i></span></span>${s.others ? `<span>${esc(s.name)}</span>` : `<button type="button" class="bs-pick" data-bs="model" data-v="${esc(s.name)}" ${fk('pick', s.name)} aria-pressed="${s.name === sel}" title="Modell prüfen">${esc(s.name)}</button>`}${s.others ? `<span class="small" title="${esc(s.others.join(', '))}">${esc(s.others.slice(0, 3).join(', '))}${s.others.length > 3 ? ' …' : ''}</span>` : ''}</td><td class="r">${eur(s.total)}</td><td class="r">${total > 0 ? pct(s.total / total, 1) : '–'}</td></tr>`).join('');
        const diff = Math.abs(total - allRev);
        const rec = !sel && diff > 0.5 ? `<p class="bs-note">Abgleich: Modellzeilen ${eur(total)} · Tagesaggregat ${eur(allRev)} (Differenz ${eur(diff)}: nicht zuordenbarer Umsatz oder anderer Schnitt). Gesamt-Zeilen ohne Modell werden nie dazuaddiert.</p>` : '';
        mbody = `<div class="bs-ctl">${modelSelect(P, 'rev')}</div>${covText(w)}${leg}${chart}<div class="tbl-wrap"><table class="bs-tbl"><thead><tr><th>Modell</th><th class="r">Umsatz</th><th class="r">Anteil</th></tr></thead><tbody>${rows || `<tr><td colspan="3" class="muted">Kein Umsatz im Zeitraum</td></tr>`}</tbody></table></div>${rec}<p class="bs-note">Bis zu sieben Modelle nach Gesamtumsatz, weitere unter „Andere“. Über die Tabelle lässt sich ein Modell auswählen.</p>`;
      }
      const top = ms[0];
      out.push(mk(sel ? `Umsatz Modell ${esc(sel)}: ${eur(ms.reduce((a, s) => a + s.total, 0))}` : (top ? `Umsatz nach Modell: ${esc(top.name)} führt mit ${pct(top.total / (ms.reduce((a, s) => a + s.total, 0) || 1), 0)}` : 'Umsatz nach Modell'), 'stats-models', `Anerkannter Verbrauchsumsatz in EUR · ${modeText(bk)} · Quelle: ${srcTag('billing')}`, mbody, 'span2'));
      return out.join('');
    }

    /* ---- Abschnitt: EU vs. Global ---- */
    function sectionRegions(stats, P, ctx) {
      const metric = METRICS[st.metric] ? st.metric : 'signups';
      const mdef = {signups: {m: P.bill && P.bill.tier, idx: 0, f: v => num(v), ax: tick, from: P.bill && P.bill.from, to: P.bill && P.bill.to, src: 'billing'},
        topups: {m: P.bill && P.bill.tier, idx: 1, f: v => eur(v, 2), ax: eurAx, from: P.bill && P.bill.from, to: P.bill && P.bill.to, src: 'billing'},
        revenue: {m: P.bill && P.bill.tier, idx: 2, f: v => eur(v, 2), ax: eurAx, from: P.bill && P.bill.from, to: P.bill && P.bill.to, src: 'billing'},
        requests: {m: P.req && P.req.tier, idx: 0, f: v => num(v), ax: tick, from: P.req && P.req.from, to: P.req && P.req.to, src: 'requests'}};
      const D = mdef[metric];
      const ctl = `<div class="bs-ctl">${seg('metric', 'Kennzahl', Object.keys(METRICS).map(k => ({k, label: METRICS[k].label})), metric)}</div>`;
      let chartHtml;
      if (!D.m || !(metric === 'requests' ? P.req.has : P.bill.hasDaily)) chartHtml = noData(`Quelle ${srcInfo[D.src].name} liefert für „${METRICS[metric].label}“ keine Daten.`);
      else {
        const w = windowFor(ctx.rs, ctx.today, D.from, D.to), bk = makeBuckets(w, ctx.today, ctx.weekly);
        if (w.empty) chartHtml = emptyWin(D.src, w, P);
        else {
          const ser = TIERS.map(t => ({name: TIER_NAME[t], color: TIER_COLOR[t], values: bk.buckets.map(b => bsum(D.m[t], b, D.idx))})).filter(s => s.values.some(v => v > 0) || s.name !== 'Unbekannt');
          chartHtml = covText(w) + legend(ser.map(s => ({name: s.name, color: s.color}))) + colsChart('bs-ch-region', bk, ser, {tipfmt: D.f, yfmt: D.ax});
        }
      }
      // Tabelle: alle vier Kennzahlen, jede im eigenen Erfassungsfenster
      const trs = Object.keys(METRICS).map(k => {
        const d = mdef[k]; const has = d.m && (k === 'requests' ? P.req.has : P.bill.hasDaily);
        if (!has) return `<tr><td>${esc(METRICS[k].label)}<div class="small">${esc(srcInfo[d.src].name)}: keine Daten</div></td><td class="r muted" colspan="4">nicht verfügbar</td></tr>`;
        const w = windowFor(ctx.rs, ctx.today, d.from, d.to);
        if (w.empty) return `<tr><td>${esc(METRICS[k].label)}<div class="small">Erfassung ab ${dmy(d.from)}</div></td><td class="r muted" colspan="4">kein Zeitraum</td></tr>`;
        const v = {}; let tot = 0; for (const t of TIERS) { v[t] = sumMap(d.m[t], w.start, w.end, d.idx); tot += v[t]; }
        const sh = t => (tot > 0 ? pct(v[t] / tot, 0) : '–');
        return `<tr><td>${esc(METRICS[k].label)}<div class="small">${dshort(w.start)}–${dshort(w.end)}${w.startClipped ? ' (Erfassung ab ' + dmy(w.covFrom) + ')' : ''}</div></td><td class="r">${d.f(v.eu)}<div class="small">${sh('eu')}</div></td><td class="r">${d.f(v.global)}<div class="small">${sh('global')}</div></td><td class="r">${d.f(v.unknown)}<div class="small">${sh('unknown')}</div></td><td class="r"><b>${d.f(tot)}</b></td></tr>`;
      }).join('');
      const table = `<div class="tbl-wrap"><table class="bs-tbl"><thead><tr><th>Kennzahl im Zeitraum</th><th class="r">EU</th><th class="r">Global</th><th class="r">Unbekannt</th><th class="r">Summe</th></tr></thead><tbody>${trs}</tbody></table></div><p class="bs-note">„Unbekannt“ = Region nicht zuordenbar; bleibt in der Summe. Jede Kennzahl nutzt ihr eigenes Erfassungsfenster (Quelle siehe Karte „Quellen“).</p>`;
      return C(stats, ['billing', 'requests'], {title: `EU vs. Global: ${METRICS[metric].label}`, id: 'stats-regions', sub: `Tarif der Anfrage für Umsatz und Anfragen. Tarif der ersten positiven Abrechnung für Registrierungen und Aufladungen. Ohne Erstabrechnung bleibt der Tarif unbekannt. · ${srcTag(D.src)}`, body: ctl + chartHtml + table, cls: 'span2'});
    }

    /* ---- Abschnitt: Traffic & Funnel ---- */
    function sectionTraffic(stats, P, ctx) {
      const out = [];
      // Besucher auf decisionmodels.io
      let vb;
      if (!P.ana || !P.ana.vis.size) vb = C(stats, ['analytics'], {title: 'Besucher auf decisionmodels.io', id: 'stats-visitors', body: noData(stats.errors && stats.errors.analytics ? 'Quelle Web-Analytics liefert gerade keine Daten.' : 'Noch keine Besucherdaten.')});
      else {
        const A = P.ana, from = fin(A.since.dm) ? A.since.dm : A.visFrom, w = windowFor(ctx.rs, ctx.today, from, A.to), bk = makeBuckets(w, ctx.today, ctx.weekly);
        if (w.empty) vb = C(stats, ['analytics'], {title: 'Besucher auf decisionmodels.io', id: 'stats-visitors', body: emptyWin('analytics', w, P)});
        else {
          const vals = bk.buckets.map(b => { const days = Math.min(b.to, w.end) - Math.max(b.from, w.covFrom) + 1; const s = bsum(A.vis, b, 0); return bk.weekly ? (days > 0 ? s / days : 0) : s; });
          const sumAll = bk.buckets.reduce((a, b) => a + bsum(A.vis, b, 0), 0), dcount = w.end - w.start + 1;
          const title = `decisionmodels.io · Ø ${num(sumAll / dcount, sumAll / dcount < 10 ? 1 : 0)} pro Tag`;
          const note = bk.weekly ? 'Wochen zeigen den Tagesdurchschnitt (Summe eindeutiger Tagesbesucher ÷ Tage), keine eindeutigen Wochenbesucher.' : 'Eindeutige Besucher je UTC-Tag, über alle Modelle dedupliziert.';
          vb = C(stats, ['analytics'], {title, id: 'stats-visitors', sub: `${note} · Quelle: ${srcTag('analytics')} · Erfassung ab ${dmy(w.covFrom)}`, body: covText(w) + colsChart('bs-ch-visitors', bk, [{name: bk.weekly ? 'Ø Besucher pro Tag' : 'Besucher', color: '--s1', values: vals}], {tipfmt: v => num(v, bk.weekly ? 1 : 0)})});
        }
      }
      out.push(vb);
      out.push(funnelCard(stats, P, ctx));
      const signupRates = stats.consented_arrival;
      if (signupRates || stats.errors?.consented_arrival) out.push(consentedArrivalCard(stats, signupRates));
      out.push(sourceCard(stats, P, ctx));
      return out.join('');
    }
    function funnelCard(stats, P, ctx) {
      const sel = P.modelList.includes(st.model) ? st.model : ''; const stState = Object.assign({}, st, {model: sel, range: ctx.range.k});
      const F = funnelModel(P, stState, ctx.rs, ctx.today);
      const regs = [{k: 'all', label: 'Alle'}, {k: 'eu', label: 'EU'}, {k: 'global', label: 'Global'}, {k: 'unknown', label: 'Unbekannt'}];
      const ctl = `<div class="bs-ctl">${modelSelect(P, 'fun')}${seg('region', 'Region', regs, st.region)}</div>`;
      const maxCount = Math.max(0, ...F.stages.map(s => s.count || 0));
      let html = '';
      F.stages.forEach((s, i) => {
        if (i === 0) html += '<li class="bs-grp"><b>Traffic</b> <span class="muted">Besuche und Klicks innerhalb derselben Website · Ankünfte nach Quelle</span></li>';
        if (i === 3) html += '<li class="bs-grp"><b>Konten</b> <span class="muted">dieselben Konten: Kohortenraten der Registrierten' + (F.reg !== 'all' ? ' · Region ' + esc(TIER_NAME[F.reg]) : '') + '</span></li>';
        if (i > 0) html += rateLines(s, F.stages[i - 1], ctx);
        const color = s.group === 'traffic' ? '--s1' : '--s3';
        if (!s.avail) { html += `<li class="bs-na"><span class="t"><i class="sw" data-c="--s-other"></i><span>${esc(s.label)}</span></span><span class="v muted">nicht verfügbar</span><span class="m full">${esc(s.why)}</span></li>`; return; }
        const src = `${srcInfo[s.src].name} · ${winText(s.win, ctx)}${s.note ? ' · ' + s.note : ''}`;
        const parts = s.parts.length ? s.parts.map(p => `<span class="m full bs-part">${badge(p.kind)} ${esc(p.label)}: <b class="num">${num(p.n)}</b> · ${esc(winText(p, ctx))}</span>`).join('') : '';
        const extra = s.extra.map(x => `<span class="m full">${esc(x.label)}: ${num(x.n)} · ${esc(winText(x, ctx))}</span>`).join('');
        const value = s.parts.length > 1 ? `${num(s.parts[0].n)} + ${num(s.parts[1].n)}` : num(s.count);
        html += `<li><span class="t"><i class="sw" data-c="${color}"></i><span>${esc(s.label)}</span></span><span class="v">${value}</span><span class="m full">${esc(src)}</span>${parts}${extra}${hbar(maxCount > 0 ? s.count / maxCount : 0, color)}</li>`;
      });
      const title = `Funnel: ${sel ? esc(modelLabel(sel)) : 'alle Modelle'}${st.region !== 'all' ? ' · ' + esc(TIER_NAME[st.region]) : ''}`;
      const fe = stats.analytics && stats.analytics.source_errors && stats.analytics.source_errors.funnel;
      const failNote = fe ? `<p class="bs-note bs-err">${esc(typeof fe === 'string' ? fe : fe.error || 'Funnel-Kohorten derzeit nicht verfügbar')} · es gilt der letzte gespeicherte Stand</p>` : '';
      const help = `<details class="more"><summary>So lesen</summary><div class="bs-help">`
        + '<p><b>Gemessen</b>: Besuche und Klicks werden innerhalb derselben Sitzung zugeordnet. Einzahlungen und Abrechnungen werden innerhalb derselben Konten gezählt.</p>'
        + '<p><b>Kleine Zellen</b>: Kontozahlen nach Erstkontakt-Tag von 1 bis 4 erscheinen als „&lt;5“, ohne Prozentzahl. „verdeckt“ schützt eine solche Zelle davor, aus der Summe errechnet zu werden.</p>'
        + '<p><b>Schätzung</b>: Für Klick → Ankunft werden die Klicks auf Benchmark Heaven und die markierten Seitenaufrufe auf decisionmodels.io getrennt gezählt. Sobald die Daten es erlauben, wird auf beiden Websites je Sitzung, Modell und UTC-Tag dedupliziert. Für Ankunft → Registrierung werden die Einstiegssitzungen und die Konten nach Erstkontakt-Tag und Quelle verglichen. Eine Schätzung vergleicht Summen im gemeinsamen Zeitraum. <b>Verhältnis, nicht verbunden</b>: Klick-Ereignisse je Besuchersitzung, solange Klicks keiner Besuchssitzung zugeordnet sind.</p>'
        + '<p>Registrierungen stammen aus Konten mit Benchmark-Heaven-Use als Quelle. Tag, Modell und Quelle dienen zur Gruppierung der Web- und Kontozahlen. Ein Konto zählt zur Abrechnungsstufe, wenn seine erste positive Abrechnung ab der ersten Einzahlung stattfand. Junge Kohorten konvertieren noch: eine Rate von 0 % bei wenigen Tagen Alter ist kein Endstand.</p>'
        + '<p>Gesamt-Zeilen (ohne Modell) werden nie mit Modellzeilen addiert. Regionen beziehen sich auf den Tarif der ersten positiven Abrechnung.</p></div></details>';
      const tableRows = F.stages.map(s => `<tr><th scope="row">${esc(s.label)}</th><td class="r">${s.avail ? num(s.count) : '–'}</td><td>${tableRate(s.rate)}</td></tr>`).join('');
      const table = `<details class="more"><summary>Tabelle anzeigen</summary><div class="tbl-wrap"><table><thead><tr><th>Stufe</th><th class="r">Anzahl</th><th>Zur Vorstufe</th></tr></thead><tbody>${tableRows}</tbody></table></div></details>`;
      return C(stats, ['analytics', 'billing', 'attribution'].filter(k => k !== 'attribution' || stats.attribution || (stats.errors && stats.errors.attribution)),
        {title, id: 'funnel', sub: `Zeitraum: ${ctx.range.label} · Quellen: ${srcTag('analytics')} und ${P.att ? srcTag('attribution') : srcTag('billing')} (Kohorten)`, body: ctl + failNote + `<ul class="rl bs-fun">${html}</ul>` + table + help, cls: 'span2'});
    }
    const BADGE = {cohort: ['meas', 'gemessen'], aggregate: ['est', 'Schätzung (Tag und Quelle)'], session: ['meas', 'gemessen'], measured: ['meas', 'gemessen'], estimate: ['est', 'Schätzung'], ratio: ['ratio', 'Verhältnis, nicht verbunden'], count: ['cnt', 'Zählung']};
    const badge = (kind, text) => { const b = BADGE[kind] || BADGE.count; return `<span class="bs-badge ${b[0]}">${esc(text || b[1])}</span>`; };
    /** Erfassung beginnt im Zeitraum -> „seit <Datum>“ (gemeinsamer Zeitraum), sonst „von–bis“ */
    const winText = (w, ctx) => (w.from > ctx.rs ? `seit ${dmy(w.from)}${w.to < ctx.today ? ' bis ' + dmy(w.to) : ''}` : `${dmy(w.from)}–${dmy(w.to)}`);
    const fmtP = r => (r === 0 ? '0 %' : pct(r, r < .1 ? 2 : 1));
    /** "x % (k von N)"; „<5 von N“ ohne Prozentzahl; 0/0 -> "noch keine <noun> (0 von 0)"; über 100 % (nicht dieselben
     *  Personen) -> keine Prozentzahl */
    function rateValue(R, noun) {
      if (R.num === SMALL) return `&lt;5 von ${num(R.den)}`;
      if (R.num === HIDDEN) return `verdeckt von ${num(R.den)} (Schutz kleiner Zellen)`;
      if (!(R.den > 0) && R.num > 0) return `${num(R.num)} zu 0 (keine Vergleichsbasis)`;
      if (!(R.den > 0)) return `noch keine ${noun || 'Werte'}${R.kind === 'cohort' ? ' in dieser Kohorte' : ' im Zeitraum'} (0 von 0)`;
      if (R.num > R.den && (R.kind === 'estimate' || R.kind === 'ratio' || R.kind === 'aggregate')) return `${num(R.num)} zu ${num(R.den)} (über 100 %: verschiedene Zählregeln, nicht verbunden)`;
      return `${fmtP(R.r)} (${num(R.num)} von ${num(R.den)})`;
    }
    function consentedArrivalCard(stats, source) {
      const title = 'Registrierungen nach Einwilligung';
      const unavailable = body => C(stats, ['consented_arrival'], {title, id: 'funnel-consented-arrival', body: noData(body), cls: 'span2'});
      const from = dn(source?.starts_on), end = dn(source?.ends_before);
      if (!fin(from) || from !== mondayOf(from) || end !== from + 7) {
        return unavailable('Keine vollständig erfasste UTC-Woche verfügbar.');
      }
      const channels = [['organic_search', 'Organische Suche'], ['no_referrer', 'Ohne übermittelte Verweisinformation']];
      const rows = new Map(arr(source.rows).map(row => [row?.category, row]));
      const sub = `${dmy(from)}–${dmy(end - 1)} (UTC) · Gesamt über alle Modelle und Regionen · ${srcTag('consented_arrival')}`;
      const age = Math.floor((nowMs() - end * DAY) / 3600000);
      const cell = row => {
        const status = row?.status;
        if (status === 'activation_gap') return 'Erfassung in dieser Woche unvollständig';
        if (status === 'pending_expiry_or_cleanup' || age < 2) return 'Frist oder Bereinigung läuft';
        if (status === 'small_cohort') return '&lt;5 Besuche mit Einwilligung';
        if (status === 'small_nonconversion_count') return 'Verdeckt zum Schutz kleiner Fallzahlen';
        if (status === 'empty') return 'Keine Besuche mit Einwilligung (0 von 0)';
        const visits = Number(row?.visits);
        if (!Number.isSafeInteger(visits) || visits < 5) return 'Keine bestätigten Daten';
        if (status === 'small_conversion_count' && row.registrations === SMALL) return `&lt;5 von ${num(visits)}`;
        const registrations = /^\d+$/.test(row?.registrations) ? Number(row.registrations) : NaN;
        if (status !== 'measured' || !Number.isSafeInteger(registrations)
            || registrations < 0 || registrations > visits || (registrations > 0 && registrations < 5)
            || (visits - registrations > 0 && visits - registrations < 5)) return 'Keine bestätigten Daten';
        const rate = registrations / visits;
        return `${badge('measured')} ${rate > 0 && rate < 0.00005 ? '&lt;0,01 %' : fmtP(rate)} (${num(registrations)} von ${num(visits)})`;
      };
      const table = channels.map(([key, label]) => `<tr><th scope="row">${esc(label)}</th><td class="r">${cell(rows.get(key))}</td></tr>`).join('');
      const body = `<div class="tbl-wrap"><table class="bs-tbl"><thead><tr><th scope="col">Quelle</th><th scope="col" class="r">Registrierungen je Besuch mit Einwilligung</th></tr></thead><tbody>${table}</tbody></table></div>`
        + '<p class="bs-note">Die Rate bezieht sich auf Besuche mit Einwilligung. Gezählt werden neue Konten im selben Browser innerhalb von zwei Stunden nach Einwilligung. Ohne Verweisinformation bleibt die Herkunft unbekannt.</p>'
        + (age >= 2 ? `<p class="bs-note">Kohortenalter mindestens ${num(age)} Stunden.</p>` : '');
      return C(stats, ['consented_arrival'], {title, id: 'funnel-consented-arrival', sub, body, cls: 'span2'});
    }
    const ageText = a => (a ? `Kohorte ${a.youngest}–${a.oldest} Tage alt${a.youngest < 30 ? ' (junge Kohorten konvertieren noch)' : ''}` : '');
    function rateLines(s, prev, ctx) {
      const r = s.rate || {}; const out = [];
      const li = (cls, body) => out.push(`<li class="bs-step ${cls}"><span class="m full">↓ ${body}</span></li>`);
      const w = R => esc(winText(R, ctx));
      if (r.measured) {
        const R = r.measured;
        if (s.k === 'clicks') li('', `${badge('session')} ${rateValue(R, 'Sitzungen')} Sitzungen mit Use-Klick unter den Sitzungen der Use-Seiten · ${w(R)}`);
        else li(R.den > 0 && R.num === 0 ? 'bs-zero' : '', `${badge('cohort', 'Kohorte')} ${rateValue(R, R.noun)}${R.den > 0 ? (s.k === 'topup' ? ' Registrierte mit erster Einzahlung' : ' Einzahler mit erster Abrechnung danach') : ''} · ${w(R)} · ${esc(ageText(R.age))}`);
      }
      if (r.aggregate) {
        const R = r.aggregate;
        const text = s.k === 'arrivals'
          ? `${rateValue(R, 'Use-Klicks')} Ankünfte (Seitenaufrufe mit Use-Labels) je Use-Klick desselben Tages und Modells (je Website nach Sitzung dedupliziert)`
          : `${rateValue(R, 'Ankünfte')} Konten mit Erstkontakt-Tag je deduplizierter Use-Ankunft im selben Zeitraum`;
        li('bs-est', `${badge('aggregate')} ${text} · ${w(R)}`);
      }
      if (r.estimate) {
        const R = r.estimate;
        if (s.k === 'arrivals') li('bs-est', `${badge('estimate')} ${rateValue(R, 'Use-Klicks')} ${R.legacy ? 'markierte Seitenaufrufe' : 'Ankünfte (Sitzung+Modell)'} je Use-Klick-Ereignis · ${w(R)}`);
        else li('bs-est', `${badge('estimate', 'Schätzung (Zeitfenster)')} ${rateValue(R, 'Ankünfte')} Use-zugeordnete Registrierungen je deduplizierter Ankunft im selben Zeitraum, keine gemeinsame Kennung · ${w(R)}`);
      }
      if (r.ratio) li('bs-est', `${badge('ratio')} ${rateValue(r.ratio, 'Sitzungen')} Klick-Ereignisse je Sitzung der Use-Seiten · ${w(r.ratio)} · Klicks sind noch keiner Besuchssitzung zugeordnet`);
      if (!out.length) li('bs-un', esc(r.why || 'Rate nicht gemessen.'));
      return out.join('');
    }
    function tableRate(r) {
      if (!r) return '–';
      const bits = [];
      if (r.measured) bits.push(`${badge(r.measured.kind)} ${rateValue(r.measured, r.measured.noun)}`);
      if (r.aggregate) bits.push(`${badge('aggregate')} ${rateValue(r.aggregate)}`);
      if (r.estimate) bits.push(`${badge('estimate')} ${rateValue(r.estimate)}`);
      if (r.ratio) bits.push(`${badge('ratio')} ${rateValue(r.ratio)}`);
      return bits.join('<br>') || '<span class="muted">nicht gemessen</span>';
    }
    function sourceCard(stats, P, ctx) {
      const sel = P.modelList.includes(st.model) ? st.model : '';
      const M = sourceModel(P, Object.assign({}, st, {model: sel, range: ctx.range.k}), ctx.rs, ctx.today);
      const keys = ['attribution', 'analytics'];
      const title = 'Funnel nach Quelle' + (sel ? ': ' + esc(modelLabel(sel)) : '') + (st.region !== 'all' ? ' · ' + esc(TIER_NAME[st.region]) : '');
      if (!M.avail) return C(stats, keys, {title, id: 'funnel-sources', body: noData(stats.errors && stats.errors.attribution ? 'Quelle Konto-Kohorten liefert gerade keine Daten.' : M.why), cls: 'span2'});
      const cell = R => (R.num === SMALL ? `&lt;5<div class="small">von ${num(R.den)}</div>` : R.num === HIDDEN ? `verdeckt<div class="small">von ${num(R.den)}</div>`
        : R.den > 0 ? `${fmtP(R.r)}<div class="small">${num(R.num)} von ${num(R.den)}</div>` : `<span class="muted">noch keine</span><div class="small">0 von 0</div>`);
      const touchCellHtml = R => (R ? (typeof R.num === 'number' && R.num > R.den ? rateValue(R) : cell(R)) + `<div class="small">${esc(winText(R, ctx))}</div>` : '<span class="muted">–</span>');
      const arrCell = a => (a ? a.parts.map(p => `${num(p.n)} ${badge(p.kind)}`).join('<br>') : '<span class="muted">–</span>');
      const tcol = M.hasTouchEstimate;
      const rows = M.rows.map(r => `<tr><th scope="row">${esc(r.label)}</th><td class="r">${arrCell(r.arrivals)}</td>${tcol ? `<td class="r">${touchCellHtml(r.touch)}</td>` : ''}<td class="r">${num(r.n)}</td><td class="r">${cell(r.topup)}</td><td class="r">${cell(r.billed)}</td></tr>`).join('');
      const unknown = `„Unbekannt“: Konten ohne gespeicherte Quelle. Gründe: Registrierung vor dem ${fin(P.att.attributionSince) ? dmy(P.att.attributionSince) : '10.11.2026'} (davor wurde keine Quelle gespeichert${M.unknownEarly ? `, ${num(M.unknownEarly)} Konten im Zeitraum` : ''}), GPC/DNT (dann wird bewusst nichts übertragen) oder ein Besuch ohne Labels und ohne Referrer.`;
      const body = `<div class="tbl-wrap"><table class="bs-tbl"><thead><tr><th>Quelle</th><th class="r">Ankünfte</th>${tcol ? '<th class="r">Ankunft → Registrierung (Schätzung nach Erstkontakt-Tag)</th>' : ''}<th class="r">Registrierungen</th><th class="r">→ erste Einzahlung</th><th class="r">→ erste Abrechnung</th></tr></thead><tbody>${rows || `<tr><td colspan="${tcol ? 6 : 5}" class="muted">Keine Registrierungen im Zeitraum</td></tr>`}</tbody></table></div>`
        + `<p class="bs-note">Kohorte: Registrierungen ${esc(winText(M, ctx))}, ${esc(ageText(M.age))}. Raten beziehen sich auf dieselben Konten.</p>`
        + `<p class="bs-note">Ankünfte: beim Use-Button Seitenaufrufe mit Use-Labels, je Sitzung, Modell und Tag gezählt bzw. als Schätzung davor. Bei anderen Quellen zeigt die Tabelle Einstiegssitzungen auf decisionmodels.io.${tcol ? ' Die Schätzung vergleicht Konten nach Erstkontakt-Tag mit Ankünften bzw. Einstiegssitzungen im selben Fenster. Kontozahlen 1–4 erscheinen als „&lt;5“ ohne Prozentzahl.' : P.att.touchAvail ? ' Für diesen Zeitraum liegt noch keine Fenstersumme nach Erstkontakt-Tag vor.' : ' Der Erstkontakt-Tag der Konten fehlt noch, daher fehlt die Schätzung Ankunft → Registrierung nach Erstkontakt-Tag.'}</p>`
        + `<p class="bs-note">${esc(unknown)}</p>`;
      return C(stats, keys, {title, id: 'funnel-sources', sub: `Zeitraum: ${ctx.range.label} · Quelle je Konto aus signup_source/medium/campaign · ${srcTag('attribution')}`, body, cls: 'span2'});
    }

    /* ---- Abschnitt: GPU ---- */
    function sectionGpu(stats, P, ctx) {
      if (!P.gpu || !P.gpu.has) return C(stats, ['gpu'], {title: 'GPU-Auslastung', id: 'stats-gpu', body: noData(stats.errors && stats.errors.gpu ? 'Quelle GPU-Monitor liefert gerade keine Daten.' : 'Noch keine GPU-Messungen.')});
      const G = P.gpu, w = windowFor(ctx.rs, ctx.today, G.from, G.to), bk = makeBuckets(w, ctx.today, ctx.weekly);
      if (w.empty) return C(stats, ['gpu'], {title: 'GPU-Auslastung', id: 'stats-gpu', body: emptyWin('gpu', w, P)});
      const sub = `Auslastung als Anteil belegter Slot-Zeit an gemessener verfügbarer Slot-Zeit, kapazitätsgewichtet · ${modeText(bk)} · Lücken ohne Messwert · Quelle: ${srcTag('gpu')} · Erfassung ab ${dmy(G.from)}`;
      const pools = Array.from(G.byPool.keys()).sort(), nodes = Array.from(G.byNode.keys()).sort();
      const allU = (map, keys) => { let bu = 0, ob = 0; for (const k of keys) { const r = gpuWindowUtil(map.get(k), w); bu += r.util == null ? 0 : r.util * r.obs; ob += r.obs; } return ob > 0 ? bu / ob : null; };
      const poolU = allU(G.byPool, pools);
      const poolSer = gpuSeries(G.byPool, pools, bk.buckets, w).map((s, i) => Object.assign(s, {name: s.key, color: SERIES_COLORS[i % SERIES_COLORS.length]}));
      const poolLegend = poolSer.map(s => ({name: `${s.name} ${gpuFmt(gpuWindowUtil(G.byPool.get(s.key), w).util)}`, color: s.color, kind: 'line'}));
      mount('bs-ch-gpupool', n => gapLines(n, bk, poolSer));
      const poolCard = C(stats, ['gpu'], {title: `GPU-Auslastung je Pool: Ø ${gpuFmt(poolU)}`, id: 'stats-gpu-pool', sub, body: covText(w) + legend(poolLegend) + '<div class="chart" id="bs-ch-gpupool"></div>' + timeTable(bk, poolSer, gpuFmt)});
      // Knoten: Auswahl (Standard: die 4 mit den meisten beobachteten Sekunden)
      const def = nodes.slice().sort((a, b) => (G.nodeObs.get(b) || 0) - (G.nodeObs.get(a) || 0)).slice(0, 4);
      st.defNodes = def;
      const chosen = (st.nodes ? nodes.filter(n => st.nodes.has(n)) : def).slice(0, MAX_NODES).sort();
      const nodeSer = gpuSeries(G.byNode, chosen, bk.buckets, w).map((s, i) => Object.assign(s, {name: s.key, color: SERIES_COLORS[i % SERIES_COLORS.length]}));
      mount('bs-ch-gpunode', n => gapLines(n, bk, nodeSer));
      const colOf = new Map(nodeSer.map(s => [s.key, s.color]));
      const trs = nodes.map(n => { const r = gpuWindowUtil(G.byNode.get(n), w), on = chosen.includes(n);
        return `<tr><td>${on ? `<span class="legend"><span><i data-c="${colOf.get(n)}"></i></span></span>` : ''}<button type="button" class="bs-pick" data-bs="node" data-v="${esc(n)}" ${fk('node', n)} aria-pressed="${on}" title="${on ? 'Aus Diagramm nehmen' : 'Im Diagramm zeigen'}">${esc(n)}</button><div class="small">${esc(Array.from(G.poolsOfNode.get(n) || []).sort().join(', '))}</div></td><td class="r">${gpuFmt(r.util)}</td><td class="r">${r.obs > 0 ? num(r.obs / 3600, 0) + ' Slot-h' : '–'}</td></tr>`; }).join('');
      const nodeBody = covText(w) + `<p class="bs-note">Bis zu ${MAX_NODES} Knoten gleichzeitig anzeigen. Die Auswahl enthält auch frühere Burst-Knoten.</p>` + (chosen.length ? legend(nodeSer.map(s => ({name: s.name, color: s.color, kind: 'line'}))) + '<div class="chart" id="bs-ch-gpunode"></div>' : noData('Kein Knoten ausgewählt.')) + timeTable(bk, nodeSer, gpuFmt) + `<details id="bs-node-list" class="more"${st.nodesOpen ? ' open' : ''}><summary>Knoten auswählen (${nodes.length})</summary><div class="tbl-wrap"><table class="bs-tbl"><thead><tr><th>Knoten · Pool</th><th class="r">Auslastung</th><th class="r">Beobachtet</th></tr></thead><tbody>${trs}</tbody></table></div></details>`;
      const nodeCard = C(stats, ['gpu'], {title: `GPU-Auslastung je Knoten (${chosen.length} von ${nodes.length})`, id: 'stats-gpu-node', sub, body: nodeBody});
      return poolCard + nodeCard;
    }
    const gpuFmt = u => (u == null ? '–' : pct(u, 0));
    /** Linien mit Lücken (null = nicht beobachtet) und fester Skala 0–100 %. */
    function gapLines(node, bk, series) {
      const cats = bk.buckets, n = cats.length; if (!n || !series.length) { node.innerHTML = noData(); return; }
      const W = node.clientWidth || 320, H = 170, padL = 34, padR = 8, padT = 8, padB = 20, iw = W - padL - padR, ih = H - padT - padB;
      const mx = Math.max(1, ...series.map(s => Math.max(0, ...s.values.filter(isNum))));
      const ymax = mx > 1 ? Math.ceil(mx * 10) / 10 : 1;
      const svg = el('svg', {viewBox: `0 0 ${W} ${H}`, height: H, role: 'img'}, node);
      const X = i => padL + (n === 1 ? iw / 2 : i / (n - 1) * iw), Y = v => padT + ih - v / ymax * ih;
      for (let k = 0; k <= 4; k++) { const v = ymax * k / 4, yy = Math.round(Y(v)) + .5; el('line', {x1: padL, x2: W - padR, y1: yy, y2: yy, class: k ? 'grid-l' : 'base-l'}, svg); const t = el('text', {x: padL - 6, y: yy + 3.5, 'text-anchor': 'end'}, svg); t.textContent = Math.round(v * 100) + ' %'; }
      const every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(iw / 52))));
      cats.forEach((c, i) => { if (i % every === 0 && i <= n - every) { const t = el('text', {x: X(i), y: H - 5, 'text-anchor': i === 0 ? 'start' : 'middle'}, svg); t.textContent = c.label; } });
      series.forEach(s => {
        let d = '', open = false; const singles = [];
        s.values.forEach((v, i) => {
          if (!isNum(v)) { open = false; return; }
          d += `${open ? 'L' : 'M'}${X(i).toFixed(1)},${Y(v).toFixed(1)}`;
          if (!open && !(isNum(s.values[i + 1]))) singles.push(i); open = true;
        });
        if (d) el('path', {d, fill: 'none', stroke: `var(${s.color})`, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round'}, svg);
        singles.forEach(i => el('circle', {cx: X(i), cy: Y(s.values[i]), r: 2.5, fill: `var(${s.color})`}, svg));
      });
      const xh = el('line', {y1: padT, y2: padT + ih, class: 'xh', visibility: 'hidden'}, svg);
      const hit = el('rect', {x: padL, y: padT, width: iw, height: ih, class: 'hit'}, svg);
      hit.addEventListener('pointermove', ev => {
        const r = svg.getBoundingClientRect(), px = (ev.clientX - r.left) * W / r.width;
        const i = Math.max(0, Math.min(n - 1, Math.round((px - padL) / iw * (n - 1))));
        xh.setAttribute('x1', X(i)); xh.setAttribute('x2', X(i)); xh.setAttribute('visibility', 'visible');
        showTip(`<b>${esc(cats[i].long)}${cats[i].partial ? ' (laufend)' : ''}</b>` + series.map(s => tipRow(s.color, s.name, isNum(s.values[i]) ? pct(s.values[i], 0) : 'nicht beobachtet')).join(''), ev);
      });
      hit.addEventListener('pointerleave', () => { hideTip(); xh.setAttribute('visibility', 'hidden'); });
    }

    /* ---- Quellen & Erfassung ---- */
    function sourcesCard(stats, P) {
      const now = nowMs(); const rows = [];
      const add = (k, cov) => {
        const b = stats[k], e = stats.errors && stats.errors[k];
        const age = b && b.as_of ? (now - Date.parse(b.as_of)) / 60000 : Infinity; const stale = age > maxAge[k];
        rows.push(`<tr><td><b>${esc(srcInfo[k].name)}</b><div class="small">${esc(srcInfo[k].type)}</div></td><td>${cov}${e ? `<div class="small bs-err">Fehler: ${esc(typeof e === 'string' ? e : (e.error || e.message || 'Fehler'))}</div>` : ''}</td><td class="r"><span class="age${stale ? ' stale' : ''}">${stale ? '⚠ veraltet · ' : ''}${b && b.as_of ? esc(ago(b.as_of, now)) : 'kein Stand'}</span></td></tr>`);
      };
      const c = (label, iso) => `${esc(label)} ${fin(dn(iso)) ? 'ab ' + dmy(dn(iso)) : '<span class="muted">Beginn unbekannt</span>'}`;
      const B = stats.billing, A = stats.analytics, Q = stats.requests, G = stats.gpu;
      add('billing', B ? [c('Konten, Einzahlungen, Umsatz', B.since), c('Kohorten', B.cohort_since)].join('<br>') + (B.fx_source ? `<div class="small">EUR-Umrechnung: ${esc(B.fx_source)}</div>` : '') : '<span class="muted">keine Daten</span>');
      add('analytics', A ? [c('DM-Besucher', A.dm_since), c('Benchmark-Heaven-Besucher', A.bh_since), c('Klicks', A.click_since), c('Ankünfte', A.arrival_since)].join('<br>') : '<span class="muted">keine Daten</span>');
      const T = stats.attribution;
      if (T || (stats.errors && stats.errors.attribution)) add('attribution', T ? [c('Konten nach Quelle', T.since), c('Quelle gespeichert', T.attribution_since), c('Modellzuordnung', T.model_since), T.touch_day_available ? c('Erstkontakt-Tag', T.touch_day_since) : '<span class="muted">Erstkontakt-Tag noch nicht gespeichert</span>'].join('<br>') : '<span class="muted">keine Daten</span>');
      if (A && (A.use_visitors || A.click_arrival)) add('analytics', [c('Sitzungen der Use-Seiten', A.use_visitors_since), c('Klicks mit Sitzung', A.click_session_since), c('Klicks mit Tageslabel', A.click_day_since), c('Ankünfte mit Use-Labels (dedupliziert)', A.use_arrival_since), c('Klick → Ankunft: deduplizierte Zählungen', A.click_arrival_since)].join('<br>'));
      add('requests', Q ? c('Anfragen', Q.since) : '<span class="muted">keine Daten</span>');
      add('gpu', G ? c('Auslastung', G.since) : '<span class="muted">keine Daten</span>');
      const all = ['billing', 'analytics', 'requests', 'gpu'].map(k => stats[k] && stats[k].as_of).filter(Boolean).sort((x, y) => Date.parse(x) - Date.parse(y))[0];
      return card({title: 'Quellen & Erfassung', sub: 'Jede Zahl oben stammt aus genau einer dieser Quellen. Vor „ab“ gibt es keine Werte (nicht als 0).', as_of: all, maxAge: Math.max.apply(null, Object.values(maxAge)), id: 'stats-sources',
        body: `<div class="tbl-wrap"><table class="bs-tbl"><thead><tr><th>Quelle</th><th>Erfassung</th><th class="r">Stand</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>`});
    }

    /* ---- Haupt-Render ---- */
    const renderFn = function render(stats) {
      stats = stats && typeof stats === 'object' ? stats : {};
      let P = cache.get(stats); if (!P) { P = prep(stats); cache.set(stats, P); }
      // Fokus über Neuzeichnen retten (app.js ersetzt das ganze DOM jede Minute)
      if (!st.focus && typeof document !== 'undefined' && document.activeElement && document.activeElement.dataset && document.activeElement.dataset.fk && document.activeElement.closest && document.activeElement.closest('.bs-root')) st.focus = document.activeElement.dataset.fk;
      if (typeof document !== 'undefined') {
        st.nodesOpen = document.querySelector('#bs-node-list')?.open || false;
      }
      const today = Math.floor(nowMs() / DAY);
      const ctx = key => contextFor(today, key);
      const safe = (f, name) => { try { return f(); } catch (e) { if (typeof console !== 'undefined') console.error(e); return `<p class="err-note">Bereich ${esc(name)} konnte nicht angezeigt werden (${esc(e.message)}).</p>`; } };
      const controls = key => {
        const range = ctx(key).range;
        return `<div class="bs-controls" role="group" aria-label="Zeitraum"><span class="bs-lbl">Zeitraum</span>${seg('range-' + key, 'Zeitraum', RANGES.map(x => ({k: x.k, label: x.label})), range.k)}<span class="bs-hint muted">Tage in UTC, Wochen bei Zeiträumen über 3 Monaten</span></div>`;
      };
      const money = safe(() => sectionMoney(stats, P, ctx('money')), 'Registrierungen & Geld');
      const reg = safe(() => sectionRegions(stats, P, ctx('regions')), 'EU vs. Global');
      const trf = safe(() => sectionTraffic(stats, P, ctx('traffic')), 'Traffic & Funnel');
      const gpu = safe(() => sectionGpu(stats, P, ctx('gpu')), 'GPU');
      const src = safe(() => sourcesCard(stats, P), 'Quellen');
      mount('bs-focus', () => { if (!st.focus || typeof document === 'undefined') return; const k = st.focus; st.focus = null; const t = Array.from(document.querySelectorAll('[data-fk]')).find(e => e.dataset.fk === k); if (t) t.focus({preventScroll: true}); });
      const sec = (id, h, key, body, cls = 'g2') => `<section class="sec" id="${id}"><header><h2>${h}</h2></header>${key ? controls(key) : ''}<div class="grid ${cls}">${body}</div></section>`;
      return `<div class="bs-root" id="statistik"><section class="sec"><header><h2>Statistik</h2><span class="sec-sum">Geschäftszahlen aus Abrechnung, Web-Analytics und Kapazitätsmessung</span></header></section>`
        + sec('stats-geld', 'Registrierungen &amp; Geld', 'money', money)
        + sec('stats-regionen', 'EU und Global', 'regions', reg)
        + sec('stats-traffic', 'Besucher &amp; Funnel', 'traffic', trf)
        + sec('stats-gpu-sec', 'GPU-Auslastung', 'gpu', gpu)
        + sec('stats-quellen', 'Quellen &amp; Erfassung', null, src, 'g1')
        + '<span id="bs-focus" class="sr"></span></div>';
    };
    function act(kind, v, target) {
      if (kind.startsWith('range-')) { const scope = kind.slice(6); if (!(scope in st.ranges) || !RANGES.some(r => r.k === v)) return; st.ranges[scope] = v; }
      else if (kind === 'model') st.model = target && target.tagName !== 'SELECT' && st.model === v ? '' : String(v || '');
      else if (kind === 'region') { if (v !== 'all' && !TIERS.includes(v)) return; st.region = v; }
      else if (kind === 'metric') { if (!METRICS[v]) return; st.metric = v; }
      else if (kind === 'node') { const set = new Set(st.nodes || st.defNodes || []); if (set.has(v)) set.delete(v); else if (set.size < MAX_NODES) set.add(v); st.nodes = set; }
      else return;
      st.focus = target && target.dataset ? target.dataset.fk || null : null;
      if (typeof api.refresh === 'function') api.refresh();
    }
    renderFn.act = act; renderFn.state = st;
    return renderFn;
  }

  /* ---------- Ereignisse (einmal, delegiert) ---------- */
  function createBusinessStats(api) {
    const render = create(api);
    if (typeof document !== 'undefined') {
      if (root.__bsStatsOff) root.__bsStatsOff(); // doppeltes Anlegen räumt den alten Listener ab
      const click = ev => { const t = ev.target && ev.target.closest ? ev.target.closest('[data-bs]') : null; if (t && t.tagName !== 'SELECT' && t.closest('.bs-root')) render.act(t.dataset.bs, t.dataset.v, t); };
      const change = ev => { const t = ev.target; if (t && t.matches && t.matches('select[data-bs]') && t.closest('.bs-root')) render.act(t.dataset.bs, t.value, t); };
      document.addEventListener('click', click); document.addEventListener('change', change);
      root.__bsStatsOff = () => { document.removeEventListener('click', click); document.removeEventListener('change', change); };
    }
    return render;
  }

  root.createBusinessStats = createBusinessStats;
  root.createBusinessStats._internals = {prep, windowFor, makeBuckets, revenueByModel, gpuSeries, funnelModel, sourceModel, colorRank, dn, mondayOf, monthsBack};
})(typeof window !== 'undefined' ? window : globalThis);
