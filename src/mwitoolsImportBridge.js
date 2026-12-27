/**
 * In-page MWITools / Sunrishe / bridge-userscript import controller.
 * Keeps all MWITools DOM anchors intact while providing a 1-click button
 * that uses `window.__MWI_SIM_BRIDGE__` when installed, or opens a helper
 * modal supporting clipboard/JSON import.
 */

import { saveCachedDungeonShopItems } from "./dungeonProfit.js";

function parseImportPayload(rawText) {
    const trimmed = String(rawText ?? "").trim();
    if (!trimmed) {
        throw new Error("导入内容为空。");
    }
    const parsed = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== "object") {
        throw new Error("导入数据不是有效的 JSON 对象。");
    }

    // Direct 5-slot group export object: { "1": "{...}", ... }
    if (["1", "2", "3", "4", "5"].some((slot) => parsed[slot] !== undefined)) {
        const exportObj = {};
        for (const slot of ["1", "2", "3", "4", "5"]) {
            if (parsed[slot] !== undefined && parsed[slot] !== null && parsed[slot] !== "") {
                exportObj[slot] = typeof parsed[slot] === "string"
                    ? parsed[slot]
                    : JSON.stringify(parsed[slot]);
            }
        }
        return { mode: "group", exportObj, meta: null };
    }

    // Bridge envelope format: { exportObj, playerIDs, importedPlayerPositions, zone, difficultyTier, isZoneDungeon, isParty }
    if (parsed.exportObj && typeof parsed.exportObj === "object") {
        return {
            mode: "group",
            exportObj: parsed.exportObj,
            meta: parsed,
        };
    }

    // Single player export object: { player: {...}, abilities: [...], ... }
    if (parsed.player && typeof parsed.player === "object") {
        return { mode: "solo", soloObj: parsed, meta: null };
    }

    throw new Error("无法识别的导入格式：需要单人配置 JSON、组队 1-5 槽 JSON 或插件导出对象。");
}

function applyImportedMeta(meta) {
    if (!meta || typeof meta !== "object") return;

    if (Array.isArray(meta.playerIDs)) {
        for (let i = 0; i < 5; i++) {
            const name = meta.playerIDs[i];
            if (typeof name === "string" && name.trim()) {
                const tab = document.getElementById(`player${i + 1}-tab`);
                if (tab) {
                    const cleanName = name.trim();
                    tab.dataset.playerName = cleanName;
                    tab.textContent = cleanName;
                }
            }
        }
    }

    if (meta.zone) {
        const dungeonToggle = document.getElementById("simDungeonToggle");
        if (dungeonToggle) {
            dungeonToggle.checked = Boolean(meta.isZoneDungeon);
            dungeonToggle.dispatchEvent(new Event("change"));
        }
        const selectEl = document.getElementById(meta.isZoneDungeon ? "selectDungeon" : "selectZone");
        if (selectEl) {
            selectEl.value = meta.zone;
            selectEl.dispatchEvent(new Event("change"));
        }
        if (meta.difficultyTier !== undefined && meta.difficultyTier !== null) {
            const diffSelect = document.getElementById("selectDifficulty");
            if (diffSelect) {
                diffSelect.value = String(meta.difficultyTier);
                diffSelect.dispatchEvent(new Event("change"));
            }
        }
    }

    if (Array.isArray(meta.importedPlayerPositions)) {
        for (let i = 0; i < 5; i++) {
            const checkbox = document.querySelector(`input#player${i + 1}.form-check-input.player-checkbox`);
            if (checkbox) {
                checkbox.checked = Boolean(meta.importedPlayerPositions[i]);
                checkbox.dispatchEvent(new Event("change"));
            }
        }
    }

    if (meta.simulationTime) {
        const simTimeInput = document.getElementById("inputSimulationTime");
        if (simTimeInput) simTimeInput.value = String(meta.simulationTime);
    }
}

export function applyImportPayloadThroughDom(rawText, { onAfterImport } = {}) {
    const payload = parseImportPayload(rawText);

    const getPriceBtn = document.getElementById("buttonGetPrices");
    if (getPriceBtn) {
        getPriceBtn.click();
    }

    if (payload.mode === "group") {
        const groupTab = document.getElementById("group-combat-tab");
        if (groupTab) groupTab.click();
        const input = document.getElementById("inputSetGroupCombatAll");
        if (!input) throw new Error("未找到组队输入框 #inputSetGroupCombatAll");
        input.value = JSON.stringify(payload.exportObj);
        document.getElementById("buttonImportSet")?.click();
        applyImportedMeta(payload.meta);
    } else {
        const soloTab = document.getElementById("solo-tab");
        if (soloTab) soloTab.click();
        const input = document.getElementById("inputSetSolo");
        if (!input) throw new Error("未找到单人输入框 #inputSetSolo");
        input.value = JSON.stringify(payload.soloObj);
        document.getElementById("buttonImportSet")?.click();
    }

    if (typeof onAfterImport === "function") {
        onAfterImport(payload);
    }
    return payload;
}

export function initMwitoolsImportBridge({ onAfterImport, showToast } = {}) {
    const btnMain = document.getElementById("buttonMwitoolsImport");
    const statusEl = document.getElementById("mwitoolsBridgeStatus");
    const textareaEl = document.getElementById("mwitoolsBridgeTextarea");
    const btnClipboard = document.getElementById("buttonMwitoolsPasteClipboard");
    const btnApplyJson = document.getElementById("buttonMwitoolsApplyJson");
    const btnBridgePull = document.getElementById("buttonMwitoolsBridgePull");
    const modalEl = document.getElementById("mwitoolsImportModal");

    const BRIDGE_EVENTS = {
        READY: "mwi-sim-bridge-ready",
        REQUEST: "mwi-sim-bridge-request",
        RESPONSE: "mwi-sim-bridge-response",
    };
    let bridgeRequestSeq = 0;

    const hasGlobalBridge = () =>
        Boolean(window.__MWI_SIM_BRIDGE__ && typeof window.__MWI_SIM_BRIDGE__.getPayload === "function");
    const hasDomBridgeMarker = () =>
        Boolean(document.documentElement?.getAttribute?.("data-mwi-sim-bridge-version"));
    const hasAnyBridge = () => hasGlobalBridge() || hasDomBridgeMarker();

    const requestBridgePayloadViaEvent = (timeoutMs = 1500) =>
        new Promise((resolve, reject) => {
            const requestId = `mwi-bridge-${Date.now()}-${++bridgeRequestSeq}`;
            let settled = false;
            let timerId = null;

            const cleanup = () => {
                if (timerId !== null) clearTimeout(timerId);
                document.removeEventListener(BRIDGE_EVENTS.RESPONSE, onResponse);
            };

            const onResponse = (event) => {
                let parsed;
                try {
                    parsed = typeof event?.detail === "string" ? JSON.parse(event.detail) : event?.detail;
                } catch {
                    return;
                }
                if (!parsed || String(parsed.requestId || "") !== requestId) return;
                settled = true;
                cleanup();
                if (parsed.error) {
                    reject(new Error(String(parsed.error)));
                } else {
                    resolve({ responded: true, raw: parsed.payload ?? null });
                }
            };

            document.addEventListener(BRIDGE_EVENTS.RESPONSE, onResponse);
            timerId = setTimeout(() => {
                if (settled) return;
                settled = true;
                cleanup();
                resolve({ responded: false, raw: null });
            }, timeoutMs);

            document.dispatchEvent(
                new CustomEvent(BRIDGE_EVENTS.REQUEST, {
                    detail: JSON.stringify({ requestId }),
                })
            );
        });

    const updateStatus = () => {
        const hasBridge = hasAnyBridge();
        if (statusEl) {
            statusEl.textContent = hasBridge
                ? "已检测到桥接脚本，可一键读取游戏实时数据。"
                : "未检测到桥接脚本：可粘贴 MWITools 导出的 JSON，或安装配套桥接油猴脚本。";
            statusEl.className = hasBridge ? "alert alert-success py-2 small" : "alert alert-secondary py-2 small";
        }
        if (btnBridgePull) {
            btnBridgePull.classList.toggle("d-none", !hasBridge);
        }
    };

    const readBridgePayload = async ({ allowEventProbe = false } = {}) => {
        if (hasGlobalBridge()) {
            try {
                const raw = await window.__MWI_SIM_BRIDGE__.getPayload();
                return { responded: true, raw: raw ?? null };
            } catch {
                // Fall back to document CustomEvent channel when unsafeWindow access is blocked.
            }
        }
        if (hasDomBridgeMarker() || allowEventProbe) {
            return requestBridgePayloadViaEvent(allowEventProbe && !hasDomBridgeMarker() ? 400 : 1500);
        }
        return { responded: false, raw: null };
    };

    const pullFromBridge = async ({ allowEventProbe = false } = {}) => {
        const { responded, raw } = await readBridgePayload({ allowEventProbe });
        if (!responded) {
            return false;
        }
        if (!raw) {
            showToast?.("桥接脚本暂未捕获到游戏数据，请先在游戏页面刷新。", "warning");
            return true;
        }
        const text = typeof raw === "string" ? raw : JSON.stringify(raw);
        const earlyMeta = typeof raw === "object" ? raw : null;
        if (earlyMeta?.shopItemDetailMap && typeof earlyMeta.shopItemDetailMap === "object") {
            saveCachedDungeonShopItems(earlyMeta.shopItemDetailMap);
        }
        const payload = applyImportPayloadThroughDom(text, { onAfterImport });
        const meta = payload?.meta || earlyMeta;
        if (meta !== earlyMeta && meta?.shopItemDetailMap && typeof meta.shopItemDetailMap === "object") {
            saveCachedDungeonShopItems(meta.shopItemDetailMap);
        }
        const importedCount = Array.isArray(meta?.importedPlayerPositions)
            ? meta.importedPlayerPositions.filter(Boolean).length
            : 1;
        const missing = Array.isArray(meta?.missingTeammates) ? meta.missingTeammates : [];
        if (missing.length > 0) {
            const names = missing.map((m) => m.name || `槽位${m.slot}`).join("、");
            showToast?.(
                `已导入 ${importedCount} 名队员；仍有 ${missing.length} 名队友未捕获资料（${names}），请先在游戏内点击查看他们的个人资料后再点导入。`,
                "warning"
            );
        } else {
            showToast?.(`已通过桥接脚本导入当前数据（共 ${importedCount} 名队员）。`, "success");
        }
        return true;
    };

    window.addEventListener(BRIDGE_EVENTS.READY, updateStatus);
    document.addEventListener(BRIDGE_EVENTS.READY, updateStatus);
    modalEl?.addEventListener("show.bs.modal", updateStatus);

    btnMain?.addEventListener("click", async () => {
        try {
            const handled = await pullFromBridge({ allowEventProbe: true });
            if (handled) return;
        } catch (err) {
            showToast?.(`插件导入失败: ${err?.message || err}`, "danger");
        }
        updateStatus();
        if (modalEl && globalThis.bootstrap?.Modal) {
            globalThis.bootstrap.Modal.getOrCreateInstance(modalEl).show();
        }
    });

    btnBridgePull?.addEventListener("click", async () => {
        try {
            const ok = await pullFromBridge({ allowEventProbe: true });
            if (ok && modalEl && globalThis.bootstrap?.Modal) {
                globalThis.bootstrap.Modal.getInstance(modalEl)?.hide();
            }
        } catch (err) {
            showToast?.(`桥接导入失败: ${err?.message || err}`, "danger");
        }
    });

    btnClipboard?.addEventListener("click", async () => {
        try {
            const text = await navigator.clipboard.readText();
            if (textareaEl) textareaEl.value = text;
            applyImportPayloadThroughDom(text, { onAfterImport });
            showToast?.("已从剪贴板导入数据。", "success");
            if (modalEl && globalThis.bootstrap?.Modal) {
                globalThis.bootstrap.Modal.getInstance(modalEl)?.hide();
            }
        } catch (err) {
            showToast?.(`剪贴板导入失败: ${err?.message || err}`, "danger");
        }
    });

    btnApplyJson?.addEventListener("click", () => {
        try {
            const text = textareaEl?.value || "";
            applyImportPayloadThroughDom(text, { onAfterImport });
            showToast?.("已导入 JSON 数据。", "success");
            if (modalEl && globalThis.bootstrap?.Modal) {
                globalThis.bootstrap.Modal.getInstance(modalEl)?.hide();
            }
        } catch (err) {
            showToast?.(`导入失败: ${err?.message || err}`, "danger");
        }
    });

    updateStatus();
}
