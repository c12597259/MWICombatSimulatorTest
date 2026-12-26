"use strict";

const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { NativeBridge, ALLOWED_OPS, MAX_BODY_BYTES } = require("./native-bridge.cjs");

const ROOT = path.resolve(__dirname, "..");
const DIST_DIR = path.join(ROOT, "dist");
const NO_OPEN = process.argv.includes("--no-open");
const BASE_PORT = Number(process.env.PORT) || 9000;
const MAX_PORT = BASE_PORT + 20;

const MIME_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".mjs": "application/javascript; charset=utf-8",
    ".cjs": "application/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".wasm": "application/wasm",
    ".md": "text/markdown; charset=utf-8",
    ".txt": "text/plain; charset=utf-8",
    ".ico": "image/x-icon",
    ".woff2": "font/woff2",
};

function isLoopbackHostname(hostname) {
    const h = String(hostname || "").toLowerCase().replace(/^\[|\]$/g, "");
    return h === "127.0.0.1" || h === "localhost" || h === "::1";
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
    if (code === "native_unavailable" || code === "native_exited") return 503;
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

function openBrowser(url) {
    if (process.platform === "win32") {
        spawn("cmd", ["/c", "start", "", url], { detached: true, stdio: "ignore" }).unref();
    } else if (process.platform === "darwin") {
        spawn("open", [url], { detached: true, stdio: "ignore" }).unref();
    } else {
        spawn("xdg-open", [url], { detached: true, stdio: "ignore" }).unref();
    }
}

if (!fs.existsSync(path.join(DIST_DIR, "index.html"))) {
    console.error(`[错误] 缺少 dist/index.html，请确认压缩包已完整解压（当前目录: ${ROOT}）。`);
    process.exit(1);
}

const bridge = new NativeBridge({ root: ROOT });
let shuttingDown = false;
const cleanup = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    try {
        bridge.stop();
    } catch {
        // ignore cleanup error
    }
};
process.on("exit", cleanup);
process.on("SIGINT", () => {
    cleanup();
    process.exit(0);
});
process.on("SIGTERM", () => {
    cleanup();
    process.exit(0);
});

async function handleNative(req, res) {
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
    let aborted = false;
    res.on("close", () => {
        if (!res.writableEnded) {
            aborted = true;
            if (body.sessionId) bridge.cancelSession(body.sessionId);
        }
    });
    const fields = { ...body };
    delete fields.op;
    delete fields.requestId;
    const reply = await bridge.rpc(op, fields);
    if (aborted) return;
    if (reply.ok) {
        sendJson(res, 200, { ok: true, result: reply.result });
    } else {
        sendJson(res, statusForErrorCode(reply.error?.code), { ok: false, error: reply.error });
    }
}

function handleStatic(req, res, urlPath) {
    let decoded;
    try {
        decoded = decodeURIComponent(urlPath);
    } catch {
        res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Bad request");
        return;
    }
    const rel = decoded === "/" ? "index.html" : decoded.replace(/^\/+/, "");
    const resolved = path.resolve(DIST_DIR, rel);
    const relativeToDist = path.relative(DIST_DIR, resolved);
    if (relativeToDist.startsWith("..") || path.isAbsolute(relativeToDist)) {
        res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Forbidden");
        return;
    }
    fs.stat(resolved, (err, stat) => {
        if (err || !stat.isFile()) {
            res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
            res.end("Not found");
            return;
        }
        const ext = path.extname(resolved).toLowerCase();
        const headers = {
            "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
        };
        if (ext === ".html" || ext === ".json") {
            headers["Cache-Control"] = "no-cache";
        }
        res.writeHead(200, headers);
        if (req.method === "HEAD") {
            res.end();
            return;
        }
        const stream = fs.createReadStream(resolved);
        stream.on("error", () => {
            if (!res.headersSent) {
                res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
            }
            res.end();
        });
        stream.pipe(res);
    });
}

const server = http.createServer((req, res) => {
    let urlPath = "/";
    try {
        urlPath = new URL(req.url || "/", "http://127.0.0.1").pathname;
    } catch {
        urlPath = "/";
    }
    if (urlPath === "/api/v41f/native") {
        if (req.method !== "POST") {
            res.writeHead(405, { "Content-Type": "application/json; charset=utf-8" });
            res.end(JSON.stringify({ ok: false, error: { code: "method_not_allowed", message: "POST required" } }));
            return;
        }
        handleNative(req, res).catch((err) => {
            sendJson(res, 500, { ok: false, error: { code: "internal_error", message: String(err?.message || err) } });
        });
        return;
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
        res.writeHead(405, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Method not allowed");
        return;
    }
    handleStatic(req, res, urlPath);
});

function listenOnPort(port) {
    const onError = (err) => {
        if (err.code === "EADDRINUSE" && port < MAX_PORT) {
            console.log(`[提示] 端口 ${port} 已被占用，尝试端口 ${port + 1}...`);
            listenOnPort(port + 1);
            return;
        }
        console.error(`[错误] 无法监听端口 ${port}: ${err.message}`);
        cleanup();
        process.exit(1);
    };
    server.once("error", onError);
    server.listen(port, "127.0.0.1", () => {
        server.removeListener("error", onError);
        const url = `http://127.0.0.1:${port}/`;
        console.log("==========================================");
        console.log("  MWI 战斗模拟器 便携版已启动");
        console.log(`  访问地址: ${url}`);
        console.log(`  原生引擎默认线程数: ${bridge.threads} / 最多 ${bridge.maxThreads}（可在网页界面手动选择 1~${bridge.maxThreads}）`);
        console.log(`  Node 运行时: ${process.version}`);
        console.log("  提示: 关闭此窗口即可停止服务");
        console.log("==========================================");
        if (!NO_OPEN) {
            openBrowser(url);
        }
    });
}

listenOnPort(BASE_PORT);
