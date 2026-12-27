const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const MAX_BODY_BYTES = 2 * 1024 * 1024;
const CALL_TIMEOUT_MS = 15 * 60 * 1000;
const ALLOWED_OPS = new Set(["info", "open", "evaluateBatch", "cancel", "close"]);

function readManifestHashes(root) {
    const manifestPath = path.join(root, ".wasm-build", "manifest.json");
    if (!fs.existsSync(manifestPath)) {
        throw new Error("Missing .wasm-build/manifest.json; run npm run build first");
    }
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    const live = manifest?.dataFingerprint;
    const test = manifest?.testServer?.dataFingerprint;
    if (!live || !test) throw new Error("Cannot read data fingerprints from .wasm-build/manifest.json");
    return { live, test };
}

class NativeBridge {
    constructor(options = {}) {
        this.root = options.root || path.resolve(__dirname, "..");
        const detectedThreads = typeof os.availableParallelism === "function" ? os.availableParallelism() : (os.cpus()?.length || 4);
        const maxThreads = Math.min(16, Math.max(1, detectedThreads));
        const defaultThreads = Math.min(4, maxThreads);
        const requestedRaw = options.threads ?? process.env.MWI_NATIVE_THREADS;
        const requestedThreads = requestedRaw !== undefined && requestedRaw !== "" ? Number(requestedRaw) : defaultThreads;
        this.detectedThreads = detectedThreads;
        this.maxThreads = maxThreads;
        this.defaultThreads = defaultThreads;
        this.threads = Math.min(16, Math.max(1, Number.isFinite(requestedThreads) ? Math.floor(requestedThreads) : defaultThreads));
        this.child = null;
        this.pending = new Map();
        this.pendingMeta = new Map();
        this.cancellingSessions = new Map();
        this.closingSessions = new Map();
        this.closedSessions = new Set();
        this.buffer = "";
        this.nextId = 0;
        this.exited = false;
    }

    binaryPath() {
        const exeName = process.platform === "win32" ? "mwi-combat-native.exe" : "mwi-combat-native";
        if (process.env.MWI_NATIVE_EXE) return path.resolve(process.env.MWI_NATIVE_EXE);
        const v2 = path.join(this.root, "native", "combat-native", "target-v2", "release", exeName);
        if (fs.existsSync(v2)) return v2;
        return path.join(this.root, "native", "combat-native", "target", "release", exeName);
    }

    ensureStarted() {
        if (this.child && !this.exited) return;
        const exe = this.binaryPath();
        if (!fs.existsSync(exe)) {
            const error = new Error("Native service binary not found; run npm run build:native");
            error.code = "native_unavailable";
            throw error;
        }
        const hashes = readManifestHashes(this.root);
        const dataDir = path.join(this.root, ".wasm-build", "data");
        this.exited = false;
        this.buffer = "";
        const child = spawn(
            exe,
            [
                "--test-data", path.join(dataDir, "test-combat-data.json"),
                "--test-sha", hashes.test,
                "--live-data", path.join(dataDir, "combat-data.json"),
                "--live-sha", hashes.live,
                "--threads", String(this.threads),
            ],
            { cwd: this.root, stdio: ["pipe", "pipe", "pipe"] }
        );
        this.child = child;
        try {
            if (child.pid) {
                os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL);
            }
        } catch (error) {
            process.stderr.write(`[native] unable to lower priority: ${error?.message || error}\n`);
        }
        child.stderr.on("data", (chunk) => {
            process.stderr.write(`[native] ${chunk}`);
        });
        child.stdout.on("data", (chunk) => {
            if (this.child === child) this.onStdout(chunk);
        });
        child.on("error", (error) => {
            process.stderr.write(`[native] spawn error: ${error.message}\n`);
            if (this.child !== child) return;
            this.failAll("native_unavailable", "Native service failed to start");
        });
        child.on("exit", (code, signal) => {
            process.stderr.write(`[native] exited code=${code} signal=${signal}\n`);
            if (this.child !== child) return;
            this.exited = true;
            this.child = null;
            this.failAll("native_exited", "Native service exited");
        });
    }

    onStdout(chunk) {
        this.buffer += chunk.toString();
        let idx;
        while ((idx = this.buffer.indexOf("\n")) >= 0) {
            const line = this.buffer.slice(0, idx).trim();
            this.buffer = this.buffer.slice(idx + 1);
            if (!line) continue;
            let msg;
            try {
                msg = JSON.parse(line);
            } catch {
                process.stderr.write("[native] invalid JSON line from service\n");
                continue;
            }
            const meta = this.pendingMeta.get(msg.requestId);
            this.pendingMeta.delete(msg.requestId);
            if (meta?.timedOut && meta.op === "open" && msg?.ok && msg.result?.sessionId) {
                process.stderr.write(`[native] reclaiming timed-out open session=${msg.result.sessionId}\n`);
                this.closeSession(msg.result.sessionId);
            }
            const waiter = this.pending.get(msg.requestId);
            if (!waiter) continue;
            this.pending.delete(msg.requestId);
            clearTimeout(waiter.timer);
            waiter.resolve(msg);
        }
    }

    failAll(code, message) {
        for (const [id, waiter] of this.pending) {
            clearTimeout(waiter.timer);
            waiter.resolve({ requestId: id, ok: false, error: { code, message } });
        }
        this.pending.clear();
        this.pendingMeta.clear();
    }

    setThreads(nextThreads) {
        const num = Number(nextThreads);
        if (!Number.isFinite(num)) return this.threads;
        const clamped = Math.min(16, Math.max(1, Math.floor(num)));
        if (clamped !== this.threads) {
            this.stop();
            this.threads = clamped;
        }
        return this.threads;
    }

    rpc(op, fields = {}, { timeoutMs = CALL_TIMEOUT_MS } = {}) {
        const reqFields = { ...fields };
        if (op === "open" && reqFields.threads !== undefined && reqFields.threads !== null && reqFields.threads !== "") {
            this.setThreads(reqFields.threads);
        }
        if (op === "open") {
            delete reqFields.threads;
        }
        let child;
        try {
            this.ensureStarted();
            child = this.child;
        } catch (error) {
            return Promise.resolve({ requestId: null, ok: false, error: { code: error.code || "native_unavailable", message: error.message } });
        }
        this.nextId += 1;
        const requestId = `n${this.nextId}`;
        const payload = JSON.stringify({ ...reqFields, op, requestId }) + "\n";
        const effectiveTimeoutMs = Number.isFinite(Number(timeoutMs)) && Number(timeoutMs) > 0 ? Number(timeoutMs) : CALL_TIMEOUT_MS;
        const meta = { op, sessionId: reqFields.sessionId || null, timedOut: false };
        this.pendingMeta.set(requestId, meta);
        return new Promise((resolve) => {
            const timer = setTimeout(() => {
                if (!this.pending.has(requestId)) return;
                this.pending.delete(requestId);
                meta.timedOut = true;
                if (op !== "open" && op !== "close" && reqFields.sessionId) {
                    this.cancelSession(reqFields.sessionId);
                }
                resolve({ requestId, ok: false, error: { code: "timeout", message: "Native request timed out" } });
            }, effectiveTimeoutMs);
            this.pending.set(requestId, { resolve, timer });
            child.stdin.write(payload, (error) => {
                if (error) {
                    this.pendingMeta.delete(requestId);
                    if (this.pending.has(requestId)) {
                        this.pending.delete(requestId);
                        clearTimeout(timer);
                        resolve({ requestId, ok: false, error: { code: "native_exited", message: "Native stdin closed" } });
                    }
                }
            });
        }).then((msg) => {
            if (msg?.ok && msg.result && typeof msg.result === "object") {
                if (op === "info") {
                    msg.result.maxThreads = this.maxThreads;
                    msg.result.defaultThreads = this.defaultThreads;
                } else if (op === "open") {
                    msg.result.threads = this.threads;
                }
            }
            return msg;
        });
    }

    cancelSession(sessionId) {
        if (!sessionId || this.closedSessions.has(sessionId) || this.closingSessions.has(sessionId)) {
            return Promise.resolve(null);
        }
        if (this.cancellingSessions.has(sessionId)) {
            return this.cancellingSessions.get(sessionId);
        }
        const promise = this.rpc("cancel", { sessionId }, { timeoutMs: 5000 })
            .then((res) => {
                if (!res?.ok && res?.error?.code !== "unknown_session") {
                    process.stderr.write(`[native] cancelSession failed session=${sessionId} code=${res?.error?.code} message=${res?.error?.message}\n`);
                }
                return res;
            })
            .catch((error) => {
                process.stderr.write(`[native] cancelSession error session=${sessionId}: ${error?.message || error}\n`);
                return null;
            })
            .finally(() => {
                this.cancellingSessions.delete(sessionId);
            });
        this.cancellingSessions.set(sessionId, promise);
        return promise;
    }

    closeSession(sessionId, { timeoutMs = 5000 } = {}) {
        if (!sessionId || this.closedSessions.has(sessionId)) {
            return Promise.resolve({ ok: true, alreadyClosed: true });
        }
        if (this.closingSessions.has(sessionId)) {
            return this.closingSessions.get(sessionId);
        }
        const promise = this.rpc("close", { sessionId }, { timeoutMs })
            .then((res) => {
                if (res?.ok || res?.error?.code === "unknown_session") {
                    this.closedSessions.add(sessionId);
                    if (this.closedSessions.size > 1000) {
                        const oldest = this.closedSessions.values().next().value;
                        this.closedSessions.delete(oldest);
                    }
                } else {
                    process.stderr.write(`[native] closeSession failed session=${sessionId} code=${res?.error?.code} message=${res?.error?.message}\n`);
                }
                return res;
            })
            .catch((error) => {
                process.stderr.write(`[native] closeSession error session=${sessionId}: ${error?.message || error}\n`);
                return null;
            })
            .finally(() => {
                this.closingSessions.delete(sessionId);
            });
        this.closingSessions.set(sessionId, promise);
        return promise;
    }

    stop() {
        const child = this.child;
        this.child = null;
        this.exited = true;
        this.failAll("native_exited", "Native service stopped");
        if (child) {
            try {
                child.stdin.end();
                child.kill();
            } catch {
                // ignore
            }
        }
    }
}

function isLoopbackHostname(hostname) {
    return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]" || hostname === "::1";
}

function isLocalRequest(req) {
    const host = req.headers?.host;
    if (!host) return false;
    try {
        if (!isLoopbackHostname(new URL("http://" + host).hostname)) return false;
    } catch {
        return false;
    }
    const origin = req.headers?.origin;
    if (origin) {
        try {
            const parsed = new URL(origin);
            if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
            if (!isLoopbackHostname(parsed.hostname)) return false;
        } catch {
            return false;
        }
    }
    const address = req.socket?.remoteAddress;
    if (address && !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(address)) return false;
    return true;
}

function sendJson(res, status, payload) {
    if (res.writableEnded) return;
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.end(JSON.stringify(payload));
}

function statusForErrorCode(code) {
    if (code === "invalid_request" || code === "invalid_target" || code === "unknown_op") return 400;
    if (code === "request_too_large") return 413;
    if (code === "unknown_session") return 404;
    if (code === "busy") return 429;
    if (code === "native_unavailable") return 503;
    if (code === "native_exited") return 503;
    if (code === "timeout") return 504;
    return 500;
}

function collectBody(req) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        let size = 0;
        let tooLarge = false;
        req.on("data", (chunk) => {
            if (tooLarge) return;
            size += chunk.length;
            if (size > MAX_BODY_BYTES) {
                tooLarge = true;
                reject(Object.assign(new Error("Request body too large"), { code: "request_too_large" }));
                return;
            }
            chunks.push(chunk);
        });
        req.on("end", () => {
            if (!tooLarge) resolve(Buffer.concat(chunks).toString("utf8"));
        });
        req.on("error", (error) => reject(error));
    });
}

function attachNativeRoute(app, options = {}) {
    const bridge = options.bridge || getDefaultBridge(options);
    app.post("/api/v41f/native", async (req, res) => {
        if (!isLocalRequest(req)) {
            sendJson(res, 403, { ok: false, error: { code: "forbidden", message: "Local requests only" } });
            return;
        }
        let body;
        try {
            const text = await collectBody(req);
            body = JSON.parse(text);
        } catch (error) {
            const code = error.code === "request_too_large" ? "request_too_large" : "invalid_request";
            sendJson(res, statusForErrorCode(code), { ok: false, error: { code, message: error.message } });
            return;
        }
        const op = body?.op;
        if (typeof op !== "string" || !ALLOWED_OPS.has(op)) {
            sendJson(res, 400, { ok: false, error: { code: "unknown_op", message: "Unsupported op" } });
            return;
        }
        let disconnected = false;
        let delivered = false;
        const closeOrphanSession = (orphanId) => {
            if (!orphanId) return;
            if (typeof bridge.closeSession === "function") {
                Promise.resolve(bridge.closeSession(orphanId)).catch((err) => {
                    process.stderr.write(`[native] orphan close error session=${orphanId}: ${err?.message || err}\n`);
                });
            } else {
                Promise.resolve(bridge.rpc("close", { sessionId: orphanId })).catch(() => {});
            }
        };
        const onDisconnect = () => {
            if (disconnected || delivered || res.writableFinished) return;
            disconnected = true;
            if (op !== "open" && op !== "close" && body.sessionId) {
                bridge.cancelSession(body.sessionId);
            }
        };
        res.on("close", onDisconnect);
        res.on("finish", () => {
            if (!disconnected && res.writableFinished) delivered = true;
        });
        if (res.destroyed || res.writableEnded || req.aborted) {
            onDisconnect();
            return;
        }
        const fields = { ...body };
        delete fields.op;
        delete fields.requestId;
        const reply = await bridge.rpc(op, fields);
        if (op === "open" && reply?.ok && reply.result?.sessionId) {
            const orphanId = reply.result.sessionId;
            if (disconnected || res.destroyed || res.writableEnded) {
                closeOrphanSession(orphanId);
                return;
            }
            let openReclaimed = false;
            const reclaimOnce = () => {
                if (openReclaimed || delivered || res.writableFinished) return;
                openReclaimed = true;
                disconnected = true;
                closeOrphanSession(orphanId);
            };
            res.once("close", reclaimOnce);
            sendJson(res, 200, { ok: true, result: reply.result });
            return;
        }
        if (disconnected || res.destroyed || res.writableEnded) return;
        if (reply.ok) {
            sendJson(res, 200, { ok: true, result: reply.result });
        } else {
            sendJson(res, statusForErrorCode(reply.error?.code), { ok: false, error: reply.error });
        }
    });
    return bridge;
}

let defaultBridge = null;
let cleanupInstalled = false;

function getDefaultBridge(options = {}) {
    if (!defaultBridge) {
        defaultBridge = new NativeBridge(options);
        if (!cleanupInstalled) {
            cleanupInstalled = true;
            process.on("exit", () => {
                if (defaultBridge) defaultBridge.stop();
            });
            for (const signal of ["SIGINT", "SIGTERM"]) {
                process.on(signal, () => {
                    if (defaultBridge) defaultBridge.stop();
                    process.exit(0);
                });
            }
        }
    }
    return defaultBridge;
}

module.exports = {
    NativeBridge,
    attachNativeRoute,
    getDefaultBridge,
    MAX_BODY_BYTES,
    ALLOWED_OPS,
};
