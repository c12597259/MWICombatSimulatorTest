export const WORKER_COUNT_STORAGE_KEY = "mwi_sim_worker_count_v1";

export function getMaxWorkerCount(hardwareConcurrency) {
    const cores = Number(hardwareConcurrency);
    return Number.isFinite(cores) && cores >= 1 ? Math.min(32, Math.floor(cores)) : 4;
}

export function getDefaultWorkerCount(hardwareConcurrency) {
    return Math.min(4, getMaxWorkerCount(hardwareConcurrency));
}

// Foreground-friendly recommendation reserving a core and capping on low-memory devices.
export function getRecommendedWorkerCount(hardwareConcurrency, deviceMemory) {
    const max = getMaxWorkerCount(hardwareConcurrency);
    const reserveOne = max >= 2 ? max - 1 : 1;
    const mem = Number(deviceMemory);
    const memCap = mem > 0 && mem <= 4 ? 2 : mem > 0 && mem <= 8 ? 3 : 4;
    return Math.max(1, Math.min(reserveOne, memCap));
}

export function normalizeWorkerCount(value, maxWorkers) {
    const max = Math.max(1, Math.min(32, Math.floor(Number(maxWorkers) || 4)));
    const fallback = Math.min(4, max);
    const num = Number(value);
    if (!Number.isFinite(num)) return fallback;
    return Math.max(1, Math.min(max, Math.floor(num)));
}

export function getSavedWorkerCount(hardwareConcurrency, storage = globalThis.localStorage) {
    const max = getMaxWorkerCount(hardwareConcurrency);
    try {
        const raw = storage?.getItem?.(WORKER_COUNT_STORAGE_KEY);
        if (raw === null || raw === undefined || raw === "") {
            return getDefaultWorkerCount(max);
        }
        return normalizeWorkerCount(raw, max);
    } catch {
        return getDefaultWorkerCount(max);
    }
}

export function saveWorkerCount(count, hardwareConcurrency, storage = globalThis.localStorage) {
    const max = getMaxWorkerCount(hardwareConcurrency);
    const normalized = normalizeWorkerCount(count, max);
    try {
        storage?.setItem?.(WORKER_COUNT_STORAGE_KEY, String(normalized));
    } catch {
        // ignore storage errors
    }
    return normalized;
}

export function getSimulationWorkerCount(hardwareConcurrency, deviceMemory, requestedWorkers) {
    if (requestedWorkers !== undefined && requestedWorkers !== null && requestedWorkers !== "") {
        return normalizeWorkerCount(requestedWorkers, getMaxWorkerCount(hardwareConcurrency));
    }
    const cores = Number(hardwareConcurrency);
    const available = Number.isFinite(cores) ? Math.max(1, Math.floor(cores) - 1) : 1;
    const limit = Number(deviceMemory) > 0 && Number(deviceMemory) <= 4 ? 2 : 8;
    return Math.min(available, limit);
}

// Reuse workers within a batch; always release them on success or failure.
export function runSimulationWorkerPool(tasks, { createWorker, concurrency, onProgress = () => {}, onResult = () => {} }) {
    if (!tasks.length) return Promise.resolve([]);
    return new Promise((resolve, reject) => {
        const workers = [];
        const results = new Array(tasks.length);
        const progress = new Array(tasks.length).fill(0);
        let next = 0;
        let completed = 0;
        let settled = false;
        const finish = error => {
            if (settled) return;
            settled = true;
            for (const worker of workers) worker.terminate();
            if (error) reject(error);
            else resolve(results);
        };
        const report = () => onProgress(progress.reduce((sum, value) => sum + value, 0) / tasks.length);
        const assign = worker => {
            if (settled || next >= tasks.length) return;
            const index = next++;
            worker.onmessage = ({ data }) => {
                if (settled) return;
                if (data.type === "simulation_error") {
                    finish(data.error || new Error("Simulation failed"));
                } else if (data.type === "simulation_progress") {
                    progress[index] = Math.max(progress[index], Math.min(1, Number(data.progress) || 0));
                    report();
                } else if (data.type === "simulation_result") {
                    results[index] = data.simResult;
                    onResult(index, data);
                    progress[index] = 1;
                    report();
                    if (++completed === tasks.length) finish();
                    else assign(worker);
                }
            };
            try { worker.postMessage(tasks[index]); } catch (error) { finish(error); }
        };
        const count = Math.min(tasks.length, Math.max(1, Math.floor(Number(concurrency)) || 1));
        try {
            for (let i = 0; i < count && !settled; i++) {
                const worker = createWorker();
                workers.push(worker);
                worker.onerror = event => finish(new Error(event.message || "Simulation worker failed"));
                worker.onmessageerror = () => finish(new Error("Could not read simulation worker response"));
                assign(worker);
            }
        } catch (error) { finish(error); }
    });
}

// Persistent worker pool: initializes each worker once across multiple batches.
export function createPersistentSimulationWorkerPool({
    poolSize = 1,
    createWorker,
    onTaskProgress,
} = {}) {
    const workers = [];
    const readyMap = new WeakMap();
    const maxWorkers = Math.max(1, Math.floor(Number(poolSize) || 1));
    let aborted = false;

    const ensureReady = (worker) => {
        if (!readyMap.has(worker)) {
            readyMap.set(
                worker,
                new Promise((resolve, reject) => {
                    const onMsg = ({ data }) => {
                        if (data?.type === "worker_ready") {
                            worker.removeEventListener("message", onMsg);
                            worker.removeEventListener("error", onErr);
                            resolve();
                        }
                    };
                    const onErr = (err) => {
                        worker.removeEventListener("message", onMsg);
                        worker.removeEventListener("error", onErr);
                        reject(err?.error || new Error(err?.message || "Worker error"));
                    };
                    worker.addEventListener("message", onMsg);
                    worker.addEventListener("error", onErr);
                })
            );
        }
        return readyMap.get(worker);
    };

    const terminateAll = () => {
        aborted = true;
        while (workers.length > 0) {
            const worker = workers.pop();
            try {
                worker.terminate();
            } catch {
                // ignore termination errors
            }
        }
    };

    const runBatch = async (tasks) => {
        if (aborted || !Array.isArray(tasks) || tasks.length === 0) return [];
        const actualCount = Math.max(1, Math.min(maxWorkers, tasks.length));
        while (workers.length < actualCount) {
            const worker = createWorker();
            ensureReady(worker).catch(() => {});
            workers.push(worker);
        }

        let nextIdx = 0;
        let doneCount = 0;
        let settled = false;
        const results = new Array(tasks.length);

        return new Promise((resolve, reject) => {
            const fail = (err) => {
                if (settled) return;
                settled = true;
                terminateAll();
                reject(err instanceof Error ? err : new Error(String(err || "Simulation error")));
            };

            const finishOne = () => {
                if (settled || aborted) return;
                if (doneCount === tasks.length) {
                    settled = true;
                    resolve(results);
                }
            };

            const runWorkerLoop = (worker) => {
                const dispatchNext = () => {
                    if (settled || aborted) return;
                    if (nextIdx >= tasks.length) return;
                    const taskIdx = nextIdx++;
                    const task = tasks[taskIdx];
                    const message = task?.workerMessage ?? task;

                    worker.onmessage = (event) => {
                        if (settled || aborted) return;
                        if (event.data?.type === "simulation_result") {
                            results[taskIdx] = event.data.simResult;
                            doneCount += 1;
                            if (typeof onTaskProgress === "function") {
                                onTaskProgress(doneCount, tasks.length, taskIdx, event.data.simResult);
                            }
                            if (doneCount === tasks.length) {
                                finishOne();
                            } else {
                                dispatchNext();
                            }
                        } else if (event.data?.type === "simulation_error") {
                            fail(event.data.error || "Simulation error");
                        }
                    };

                    worker.onerror = (err) => {
                        fail(err?.error || new Error(err?.message || "Worker error"));
                    };

                    worker.onmessageerror = () => {
                        fail(new Error("Could not read simulation worker response"));
                    };

                    ensureReady(worker)
                        .then(() => {
                            if (!settled && !aborted) {
                                worker.postMessage(message);
                            }
                        })
                        .catch(fail);
                };
                dispatchNext();
            };

            for (const worker of workers.slice(0, actualCount)) {
                runWorkerLoop(worker);
            }
        });
    };

    return {
        runBatch,
        abort: terminateAll,
        terminateAll,
        isAborted: () => aborted,
    };
}
