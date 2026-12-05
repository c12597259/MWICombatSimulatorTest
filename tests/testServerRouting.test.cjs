const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('both profiles use their own cached WASM definitions without launching a JS worker', async () => {
    const engineLoads = [];
    const workers = [], messages = [];
    class Worker {
        constructor(url) { this.url = String(url); workers.push(this); }
        postMessage(request) { this.request = request; }
    }
    const self = { postMessage: message => messages.push(message) };
    const source = fs.readFileSync(path.join(__dirname, '../src/rustWorker.js'), 'utf8')
        .replace(/^import .*;\r?\n/gm, '')
        .replaceAll('import.meta.url', '"file:///rustWorker.js"');
    vm.runInNewContext(source, { self, Worker, URL, performance, setTimeout,
        normalizeSimulationRequest: () => ({ visualization: false }),
        manifest: { artifacts: {}, rngVersion: 'seeded', dataFingerprint: 'production', testServer: { dataFingerprint: 'test' } },
        crypto: { getRandomValues: values => { values[0] = 1; return values; } },
        loadEngine: async profile => { engineLoads.push(profile); return { create_simulation: () => ({
            done: () => true, finish: () => '{"result":{"test":"production"}}', free() {},
        }) }; },
    });
    await self.onmessage({ data: { type: 'start_simulation', extra: { testServer: true } } });
    assert.deepEqual(engineLoads, [true]);
    assert.equal(workers.length, 0);
    assert.equal(messages.at(-1).execution.engine, 'rust-wasm-worker');
    assert.equal(messages.at(-1).execution.dataProfile, 'test');
    assert.equal(messages.at(-1).execution.dataFingerprint, 'test');
    assert.equal(messages.at(-1).execution.fallbackReason, undefined);
    await self.onmessage({ data: { type: 'start_simulation', seed: 1, extra: { testServer: false } } });
    assert.deepEqual(engineLoads, [true, false]);
    assert.equal(messages.at(-1).execution.dataFingerprint, 'production');
    await self.onmessage({ data: { type: 'start_simulation', seed: 2, extra: { testServer: true } } });
    assert.deepEqual(engineLoads, [true, false]);
    assert.equal(workers.length, 0);
});
