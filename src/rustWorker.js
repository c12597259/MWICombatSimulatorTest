import { loadEngine, manifest } from './combatWasmEngine.js';
import { normalizeSimulationRequest } from './rustSimulationInput.js';

const enginePromises = new Map();
let fallback, busy = false;

function runFallback(request, reason) {
    // Only loading failures fall back; simulation errors must stay visible.
    fallback ||= new Worker(new URL('./worker.js', import.meta.url));
    fallback.onmessage = ({ data }) => {
        if (data.type === 'simulation_result' || data.type === 'simulation_error') busy = false;
        self.postMessage({ ...data, execution: {
            engine: 'javascript-worker', fallbackReason: reason,
            randomness: { algorithm: 'Math.random', seed: null, exactReplay: false },
        } });
    };
    fallback.onerror = event => {
        busy = false;
        self.postMessage({ type: 'simulation_error', error: event.message || 'Simulation worker failed' });
    };
    fallback.postMessage(request);
}

self.onmessage = async ({ data: request }) => {
    if (request.type !== 'start_simulation') return;
    if (busy) {
        self.postMessage({ type: 'simulation_error', error: 'Simulation worker already has a task' });
        return;
    }
    busy = true;
    const testServer = request.extra?.testServer === true;
    let engine;
    try {
        if (!enginePromises.has(testServer)) enginePromises.set(testServer, loadEngine(testServer));
        engine = await enginePromises.get(testServer);
    } catch (error) {
        try { runFallback(request, String(error)); }
        catch (fallbackError) {
            busy = false;
            self.postMessage({ type: 'simulation_error', error: String(fallbackError) });
        }
        return;
    }
    let simulation;
    try {
        const seed = request.seed ?? crypto.getRandomValues(new Uint32Array(1))[0];
        const input = normalizeSimulationRequest(request, seed);
        simulation = engine.create_simulation(JSON.stringify(input));
        const progressMessage = progress => ({
            type: 'simulation_progress', progress,
            zone: request.zone?.zoneHrid, difficultyTier: request.zone?.difficultyTier,
            labyrinth: request.labyrinth?.labyrinthHrid, roomLevel: request.labyrinth?.roomLevel,
        });
        self.postMessage(progressMessage(0));
        let lastReport = performance.now();
        let lastTimeSeriesReport = lastReport;
        const TIME_SERIES_INTERVAL_MS = 500;
        while (!simulation.done()) {
            const progress = JSON.parse(simulation.advance(10000));
            const nowMs = performance.now();
            // Yield/report by elapsed time; throttle heavy time_series payloads to reduce main-thread stutter.
            if (nowMs - lastReport >= 100) {
                const message = progressMessage(progress.progress);
                if (input.visualization && nowMs - lastTimeSeriesReport >= TIME_SERIES_INTERVAL_MS) {
                    message.timeSeriesData = JSON.parse(simulation.time_series());
                    lastTimeSeriesReport = nowMs;
                }
                self.postMessage(message);
                await new Promise(resolve => setTimeout(resolve, 0));
                lastReport = performance.now();
            }
        }
        const output = JSON.parse(simulation.finish());
        const message = progressMessage(1);
        if (input.visualization) message.timeSeriesData = output.result.timeSeriesData;
        self.postMessage(message);
        self.postMessage({ type: 'simulation_result', simResult: output.result, execution: {
            engine: 'rust-wasm-worker', wasmSha256: manifest.artifacts['combat_wasm_bg.wasm'],
            dataFingerprint: testServer ? manifest.testServer.dataFingerprint : manifest.dataFingerprint,
            ...(testServer ? { dataProfile: 'test' } : {}),
            randomness: { algorithm: manifest.rngVersion, seed, exactReplay: true },
        } });
    } catch (error) {
        self.postMessage({ type: 'simulation_error', error: String(error?.message || error) });
    } finally {
        simulation?.free();
        busy = false;
    }
};

self.postMessage({ type: 'worker_ready' });
