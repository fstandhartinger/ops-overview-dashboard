'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../static/app.js'), 'utf8');
const failure = {ok: false, error: 'Abfrage fehlgeschlagen', as_of: null};
const stamp = '2026-11-26T20:17:40Z';
const snapshot = {
  as_of: stamp,
  sections: {
    traffic: {as_of: stamp, data: {
      now: {requests_24h: 42}, daily_60d: failure, models_24h: failure, minutely_2h: failure,
      curve_24h_vs_last_week: failure, heatmap_28d: failure, customers_7d: {top: failure},
    }},
    money: {as_of: stamp, error: 'Buchungsquelle ausgefallen', data: {revenue: {
      daily_60d: failure, top_customers_30d: failure, signups: {daily_30d: failure},
      usage_value: {daily_30d: failure, ...failure},
    }, spend: {by_provider: failure}}},
    capacity: {as_of: stamp, data: {models: failure, nodes: [
      {name: 'demo-node', state: 'idle', models: failure},
    ]}},
    sn92: {as_of: stamp, data: {rankings: failure, subnet: {engine_tracks: {list: failure}}}},
    ops: {as_of: stamp, data: {quota: failure, disk: failure, jobs: {list: failure},
      health: {findings: failure}, urgent_7d: {daily: failure}}},
  },
};

async function render(data) {
  const output = {innerHTML: ''};
  const elements = {'#app': output, '#stand': {}, '#theme': {addEventListener() {}}};
  const errors = [];
  vm.runInNewContext(app, {
    fetch: async () => ({ok: true, json: async () => data}),
    console: {error: e => errors.push(String(e))}, localStorage: {getItem: () => null},
    document: {documentElement: {}, querySelector: s => elements[s], querySelectorAll: () => [],
      getElementById: () => null, addEventListener() {}},
    addEventListener() {}, setInterval() {},
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(errors, []);
  return output.innerHTML;
}

for (const legacy of [true, false]) {
  test(`failed source snapshot renders all sections (${legacy ? 'legacy' : 'typed'})`, async () => {
    const data = structuredClone(snapshot);
    if (!legacy) {
      const traffic = data.sections.traffic.data;
      traffic.source_errors = {daily_60d: failure, models_24h: failure};
      traffic.daily_60d = traffic.models_24h = [];
    }
    const html = await render(data);
    for (const section of ['lage', 'geld', 'kunden', 'kapazitaet', 'sn92', 'betrieb']) {
      assert.match(html, new RegExp(`id="${section}"`));
    }
    assert.match(html, /Quelle nicht verfügbar: Abfrage fehlgeschlagen/);
    assert.match(html, /42 Anfragen in 24 h/);
    assert.doesNotMatch(html, /Bereich konnte nicht angezeigt werden/);
  });
}
