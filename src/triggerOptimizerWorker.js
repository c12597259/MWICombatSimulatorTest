// V4.1F 队伍 Trigger 优化专用评估 Worker：只走 c1 最新 Rust/WASM 引擎，绝不静默回退 JS 引擎。
// 失败必须返回 error，由优化器记录为失败而不是 0 分。
import { loadEngine } from "./combatWasmEngine.js";

const enginePromises = new Map();

self.onmessage = async function (event) {
    const data = event.data || {};
    if (data.type !== "evaluate") return;
    const { jobId, request, engineMode } = data;
    let simulation = null;
    try {
        if (engineMode === "js") {
            throw new Error("JS 引擎不用于 Trigger 优化评估");
        }
        const testServer = request?.players?.[0]?.extra?.testServer === true;
        if (!enginePromises.has(testServer)) {
            enginePromises.set(testServer, loadEngine(testServer));
        }
        const engine = await enginePromises.get(testServer);
        simulation = engine.create_simulation(JSON.stringify(request));
        let lastPost = 0;
        while (!simulation.done()) {
            const prog = JSON.parse(simulation.advance(10000));
            const now = performance.now();
            if (now - lastPost >= 120 || prog.progress >= 1) {
                lastPost = now;
                self.postMessage({
                    type: "progress",
                    jobId,
                    progress: prog.progress,
                });
            }
        }
        const output = JSON.parse(simulation.finish());
        self.postMessage({ type: "result", jobId, result: output.result });
    } catch (e) {
        self.postMessage({ type: "error", jobId, message: String(e?.message ?? e) });
    } finally {
        simulation?.free();
    }
};

self.postMessage({ type: "worker_ready" });
