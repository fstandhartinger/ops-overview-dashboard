'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../static/app.js'), 'utf8');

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

test('renders ECB FX, standing vs short rentals, REAX 1.5 image input, submitted rankings and chain emissions', async () => {
  const now = new Date().toISOString();
  const html = await render({
    as_of: now,
    status: {level: 'ok', headline: 'Alles läuft normal', reasons: [], sections: {}},
    sections: {
      traffic: {as_of: now, data: {now: {as_of: now, requests_24h: 100}}},
      money: {as_of: now, data: {
        revenue: {as_of: now, d30: 500, usage_value: {as_of: now, today: 10, d7: 70}},
        spend: {
          as_of: now,
          fx_usd_per_eur: 1.0704,
          fx_rate_date: '2026-12-18',
          burn_eur_per_h: 4.74,
          burn_all_in_eur_per_h: 9.96,
          today_eur: 172.84,
          standing: {
            nodes: 4, eur_per_h: 7.47, today_eur: 136.33,
            prod_eur_per_h: 4.74, validator_eur_per_h: 2.73,
            providers: [{provider: 'gpuserverhub', nodes: 2, eur_per_h: 2.83, today_eur: 51.62}],
          },
          short_rentals: {
            nodes: 2, eur_per_h: 2.49, today_eur: 36.51,
            providers: [{provider: 'shadeform', nodes: 2, eur_per_h: 2.49, today_eur: 23.8}],
            jobs: [{job: 'reax15-perf-opt-20261219', today_eur: 3.7}],
          },
          by_provider: [],
        },
      }},
      capacity: {as_of: now, data: {
        gateway: {ok: true, as_of: now},
        attesters: {up: 4, total: 4, as_of: now},
        lineup: {as_of: now, list: [
          {id: 'reax-1.5', name: 'REAX 1.5', modalities: ['text', 'image'], image_input: true, eu: true, global: false},
          {id: 's1-pro', name: 'Pro', modalities: ['text'], image_input: false, eu: true, global: true},
        ]},
        autoscalers: {as_of: now, list: [
          {name: 'EU Basis-Burst', provider: 'UpCloud', max_nodes: 2, active: 0, timer_active: true, as_of: now},
        ]},
        models: [], nodes: [],
      }},
      sn92: {as_of: now, data: {
        rankings: [
          {index: 'HF Decision Index', model: 'REAX 1.4', rank: 1, of: 384, score: 74.78, as_of: now, status: 'listed'},
          {index: 'HF Decision Index', model: 'REAX 1.5', rank: null, of: 384, score: null, as_of: now, status: 'submitted',
            detail: 'eingereicht (PR #637), noch nicht gelistet'},
          {index: 'Decision Bench', model: 'REAX 1.5', rank: null, of: 60, score: null, as_of: now, status: 'submitted',
            detail: 'eingereicht (PR #105, eigener Lauf 1.019/1.071), noch nicht gelistet'},
        ],
        subnet: {
          validator: {block: 9758224, version: '1.2.0', as_of: now},
          weights: {owner_uid: 3, owner_weight: 0.7479, anchor_uid: 4, anchor_weight: 0.0002, as_of: now},
          engine_tracks: {as_of: now, list: [{track: 'dm-all', champion_uid: 240, score: 2.08, status: 'paused', as_of: now}]},
          miner_tracks: {as_of: now, list: [{track: 'generalist', champion_uid: 78, score: 74.43, status: 'paused', window: '2026-12-10',
            entries_total: 323, miners_count: 112, done: 262, queue_len: 5, as_of: now}]},
          emissions: {ok: true, block: 9758326, active_emitters: 100, total_alpha_per_tempo: 266.4,
            total_alpha_per_day: 5313.3, total_tao_per_day: 74.21, price_tao_per_alpha: 0.013967,
            tao_in: 5038.4, miners_alpha_per_day: 972.5, as_of: now},
        },
      }},
      ops: {as_of: now, data: {disk: [], jobs: {running: 0, list: [], as_of: now}, urgent_7d: {forwarded: 0, absorbed: 0, daily: [], as_of: now}, quota: [], health: {as_of: now}}},
    },
  });
  assert.match(html, /EZB-Kurs 1 € = 1,0704 \$/);
  assert.doesNotMatch(html, /fix 1,20/);
  assert.match(html, /Stehende GPUs/);
  assert.match(html, /Kurzzeit- \/ Test-Mieten/);
  assert.match(html, /REAX 1\.5<\/td><td>reax-1\.5<\/td><td>Text \+ Bild<\/td>/);
  assert.match(html, /eingereicht · nicht gelistet/);
  assert.match(html, /PR #105, eigener Lauf 1\.019\/1\.071/);
  assert.match(html, /266,4 α\/Tempo/);
  assert.match(html, /Finney-Chain/);
  assert.doesNotMatch(html, /EU REAX-Burst/);
});
