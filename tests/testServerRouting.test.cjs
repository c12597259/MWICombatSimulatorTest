const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('the test profile explicitly routes to JS while production keeps using WASM', async () => {
    let engineLoads = 0;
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
        manifest: { artifacts: {}, rngVersion: 'seeded', dataFingerprint: 'production' },
        loadEngine: async () => { engineLoads++; return { create_simulation: () => ({
            done: () => true, finish: () => '{"result":{"test":"production"}}', free() {},
        }) }; },
    });
    await self.onmessage({ data: { type: 'start_simulation', extra: { testServer: true } } });
    assert.equal(engineLoads, 0);
    assert.equal(workers.length, 1);
    assert.equal(workers[0].request.extra.testServer, true);
    workers[0].onmessage({ data: { type: 'simulation_result', simResult: { testServer: true } } });
    assert.equal(messages.at(-1).execution.engine, 'javascript-test-server-worker');
    assert.equal(messages.at(-1).execution.fallbackReason, undefined);
    await self.onmessage({ data: { type: 'start_simulation', seed: 1, extra: { testServer: false } } });
    assert.equal(engineLoads, 1);
    assert.equal(messages.at(-1).execution.engine, 'rust-wasm-worker');
    assert.equal(workers.length, 1);
});
