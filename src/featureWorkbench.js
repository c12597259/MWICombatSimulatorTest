const STORAGE_PREFIX = "mwiFloatingWindow_v1_";

const WINDOWS = {
    talisman: {
        elId: "talismanOptimizerModal",
        buttonId: "buttonTalismanOptimizer",
        defaultWidth: (vw) => Math.min(820, Math.round(vw * 0.58)),
        defaultHeight: (vh) => Math.min(620, Math.round(vh * 0.74)),
        offsetX: 0,
        offsetY: 0,
    },
    trigger: {
        elId: "partyTriggerOptimizerModal",
        buttonId: "buttonPartyTriggerOptimizer",
        defaultWidth: (vw) => Math.min(880, Math.round(vw * 0.62)),
        defaultHeight: (vh) => Math.min(640, Math.round(vh * 0.76)),
        offsetX: 28,
        offsetY: 22,
    },
    jigs: {
        elId: "jigsOptimizerModal",
        buttonId: "buttonJigsOptimizer",
        defaultWidth: (vw) => Math.min(960, Math.round(vw * 0.66)),
        defaultHeight: (vh) => Math.min(640, Math.round(vh * 0.76)),
        offsetX: 52,
        offsetY: 16,
    },
};

const MIN_WIDTH = 400;
const MIN_HEIGHT = 280;

function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
}

function defaultRect(cfg) {
    const vw = window.innerWidth || 1440;
    const vh = window.innerHeight || 900;
    const width = clamp(cfg.defaultWidth(vw), MIN_WIDTH, Math.max(MIN_WIDTH, vw - 32));
    const height = clamp(cfg.defaultHeight(vh), MIN_HEIGHT, Math.max(MIN_HEIGHT, vh - 80));
    const left = clamp(Math.round((vw - width) / 2) + cfg.offsetX, 16, Math.max(16, vw - width - 16));
    const top = clamp(Math.round((vh - height) / 2) + cfg.offsetY, 56, Math.max(56, vh - height - 16));
    return { left, top, width, height };
}

function clampRectToViewport(rect, collapsed) {
    const vw = window.innerWidth || 1440;
    const vh = window.innerHeight || 900;
    const width = clamp(rect.width, MIN_WIDTH, Math.max(MIN_WIDTH, vw - 24));
    const height = clamp(rect.height, MIN_HEIGHT, Math.max(MIN_HEIGHT, vh - 68));
    const visibleWidth = collapsed ? Math.min(300, width) : width;
    const left = clamp(rect.left, 8, Math.max(8, vw - Math.min(visibleWidth, 160) - 8));
    const top = clamp(rect.top, 8, Math.max(8, vh - 48));
    return { left, top, width, height };
}

function loadRect(key, cfg) {
    try {
        const raw = localStorage.getItem(STORAGE_PREFIX + key);
        if (raw) {
            const parsed = JSON.parse(raw);
            if (
                Number.isFinite(parsed?.left) &&
                Number.isFinite(parsed?.top) &&
                Number.isFinite(parsed?.width) &&
                Number.isFinite(parsed?.height)
            ) {
                return clampRectToViewport(parsed, false);
            }
        }
    } catch { /* ignore */ }
    return defaultRect(cfg);
}

function saveRect(key, rect) {
    try {
        localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify({
            left: Math.round(rect.left),
            top: Math.round(rect.top),
            width: Math.round(rect.width),
            height: Math.round(rect.height),
        }));
    } catch { /* ignore */ }
}

export function initFeatureWorkbench() {
    if (document.body.dataset.floatingWindowsInit === "1") return window.__featureWorkbench || null;
    document.body.dataset.floatingWindowsInit = "1";

    let zCounter = 1020;
    const stateMap = new Map();

    const isZh = () => {
        const lang = typeof i18next !== "undefined" ? String(i18next.language || "zh") : "zh";
        return lang.startsWith("zh");
    };

    function bringToFront(state) {
        zCounter += 1;
        state.zIndex = zCounter;
        state.el.style.zIndex = String(state.zIndex);
        for (const other of stateMap.values()) {
            other.el.classList.toggle("is-focused", other === state && other.open);
        }
    }

    function applyRect(state) {
        const clamped = clampRectToViewport(state.rect, state.collapsed);
        state.rect = clamped;
        state.el.style.left = `${clamped.left}px`;
        state.el.style.top = `${clamped.top}px`;
        if (state.collapsed) {
            state.el.style.width = "";
            state.el.style.height = "";
        } else {
            state.el.style.width = `${clamped.width}px`;
            state.el.style.height = `${clamped.height}px`;
        }
    }

    function updateControlTitles(state) {
        const zh = isZh();
        if (state.btnCollapse) {
            state.btnCollapse.textContent = state.collapsed ? "+" : "−";
            state.btnCollapse.title = state.collapsed
                ? (zh ? "展开子窗口" : "Expand window")
                : (zh ? "折叠为标题栏" : "Collapse to title bar");
        }
        if (state.btnReset) {
            state.btnReset.title = zh ? "重置窗口位置与大小" : "Reset window position & size";
        }
        if (state.btnClose) {
            state.btnClose.title = zh ? "关闭子窗口" : "Close window";
        }
    }

    function syncButton(state) {
        if (!state.button) return;
        state.button.classList.toggle("is-workbench-active", state.open);
        state.button.setAttribute("aria-expanded", String(state.open));
    }

    function openWindow(key) {
        const state = stateMap.get(key);
        if (!state) return;
        const wasOpen = state.open;
        state.open = true;
        state.collapsed = false;
        state.el.hidden = false;
        state.el.classList.add("is-open");
        state.el.classList.remove("is-collapsed");
        state.el.setAttribute("aria-hidden", "false");
        applyRect(state);
        bringToFront(state);
        updateControlTitles(state);
        syncButton(state);
        if (!wasOpen) {
            state.el.dispatchEvent(new CustomEvent("show.bs.modal", { bubbles: true }));
            state.el.dispatchEvent(new CustomEvent("shown.bs.modal", { bubbles: true }));
        }
    }

    function closeWindow(key) {
        const state = stateMap.get(key);
        if (!state || !state.open) return;
        state.el.dispatchEvent(new CustomEvent("hide.bs.modal", { bubbles: true }));
        state.open = false;
        state.collapsed = false;
        state.el.hidden = true;
        state.el.classList.remove("is-open", "is-collapsed", "is-focused");
        state.el.setAttribute("aria-hidden", "true");
        syncButton(state);
        state.el.dispatchEvent(new CustomEvent("hidden.bs.modal", { bubbles: true }));
    }

    function toggleCollapse(key) {
        const state = stateMap.get(key);
        if (!state || !state.open) return;
        state.collapsed = !state.collapsed;
        state.el.classList.toggle("is-collapsed", state.collapsed);
        applyRect(state);
        updateControlTitles(state);
        bringToFront(state);
    }

    function resetWindow(key) {
        const state = stateMap.get(key);
        if (!state) return;
        state.collapsed = false;
        state.el.classList.remove("is-collapsed");
        state.rect = defaultRect(state.cfg);
        saveRect(key, state.rect);
        applyRect(state);
        updateControlTitles(state);
        bringToFront(state);
    }

    function toggleWindow(key) {
        const state = stateMap.get(key);
        if (!state) return;
        if (!state.open) {
            openWindow(key);
            return;
        }
        if (state.collapsed) {
            toggleCollapse(key);
            return;
        }
        // If another floating window is in front, bring this one to front first; otherwise close it.
        const isTopMost = [...stateMap.values()].every((other) => !other.open || other.zIndex <= state.zIndex);
        if (!isTopMost) {
            bringToFront(state);
        } else {
            closeWindow(key);
        }
    }

    function bindDrag(state) {
        const handle = state.el.querySelector(".fw-titlebar");
        if (!handle) return;
        handle.addEventListener("pointerdown", (event) => {
            if (event.button !== 0) return;
            if (event.target?.closest?.("button, input, select, a")) return;
            event.preventDefault();
            bringToFront(state);
            const startX = event.clientX;
            const startY = event.clientY;
            const startLeft = state.rect.left;
            const startTop = state.rect.top;
            document.body.classList.add("fw-interacting");

            const onMove = (e) => {
                state.rect = clampRectToViewport({
                    ...state.rect,
                    left: startLeft + (e.clientX - startX),
                    top: startTop + (e.clientY - startY),
                }, state.collapsed);
                applyRect(state);
            };
            const onUp = () => {
                document.body.classList.remove("fw-interacting");
                saveRect(state.key, state.rect);
                window.removeEventListener("pointermove", onMove);
                window.removeEventListener("pointerup", onUp);
                window.removeEventListener("pointercancel", onUp);
            };
            window.addEventListener("pointermove", onMove);
            window.addEventListener("pointerup", onUp);
            window.addEventListener("pointercancel", onUp);
        });
    }

    function bindResize(state) {
        const handles = state.el.querySelectorAll("[data-fw-resize]");
        for (const handle of handles) {
            handle.addEventListener("pointerdown", (event) => {
                if (event.button !== 0 || state.collapsed) return;
                event.preventDefault();
                event.stopPropagation();
                bringToFront(state);
                const dir = handle.dataset.fwResize;
                const startX = event.clientX;
                const startY = event.clientY;
                const startRect = { ...state.rect };
                document.body.classList.add("fw-interacting");

                const onMove = (e) => {
                    const dx = e.clientX - startX;
                    const dy = e.clientY - startY;
                    const next = { ...startRect };
                    const vw = window.innerWidth || 1440;
                    const vh = window.innerHeight || 900;
                    if (dir.includes("e")) {
                        next.width = clamp(startRect.width + dx, MIN_WIDTH, Math.max(MIN_WIDTH, vw - startRect.left - 8));
                    }
                    if (dir.includes("s")) {
                        next.height = clamp(startRect.height + dy, MIN_HEIGHT, Math.max(MIN_HEIGHT, vh - startRect.top - 8));
                    }
                    state.rect = next;
                    applyRect(state);
                };
                const onUp = () => {
                    document.body.classList.remove("fw-interacting");
                    saveRect(state.key, state.rect);
                    window.removeEventListener("pointermove", onMove);
                    window.removeEventListener("pointerup", onUp);
                    window.removeEventListener("pointercancel", onUp);
                };
                window.addEventListener("pointermove", onMove);
                window.addEventListener("pointerup", onUp);
                window.addEventListener("pointercancel", onUp);
            });
        }
    }

    for (const [key, cfg] of Object.entries(WINDOWS)) {
        const el = document.getElementById(cfg.elId);
        if (!el) continue;
        const button = document.getElementById(cfg.buttonId);
        const state = {
            key,
            cfg,
            el,
            button,
            open: false,
            collapsed: false,
            zIndex: zCounter,
            rect: loadRect(key, cfg),
            btnCollapse: el.querySelector("[data-fw-action='collapse']"),
            btnReset: el.querySelector("[data-fw-action='reset']"),
            btnClose: el.querySelector("[data-fw-action='close']"),
        };
        stateMap.set(key, state);

        el.hidden = true;
        el.setAttribute("aria-hidden", "true");

        el.addEventListener("pointerdown", () => {
            if (state.open) bringToFront(state);
        });

        button?.addEventListener("click", (event) => {
            event.preventDefault();
            toggleWindow(key);
        });

        state.btnCollapse?.addEventListener("click", (event) => {
            event.stopPropagation();
            toggleCollapse(key);
        });
        state.btnReset?.addEventListener("click", (event) => {
            event.stopPropagation();
            resetWindow(key);
        });
        state.btnClose?.addEventListener("click", (event) => {
            event.stopPropagation();
            closeWindow(key);
        });

        el.addEventListener("click", (event) => {
            const dismiss = event.target?.closest?.('[data-bs-dismiss="modal"]');
            if (dismiss) {
                event.preventDefault();
                closeWindow(key);
            }
        });

        bindDrag(state);
        bindResize(state);
        updateControlTitles(state);
        syncButton(state);
    }

    window.addEventListener("resize", () => {
        for (const state of stateMap.values()) {
            if (state.open) applyRect(state);
        }
    });

    document.addEventListener("keydown", (event) => {
        if (event.key !== "Escape") return;
        if (document.querySelector(".modal.show")) return;
        let topState = null;
        for (const state of stateMap.values()) {
            if (state.open && (!topState || state.zIndex > topState.zIndex)) {
                topState = state;
            }
        }
        if (topState) closeWindow(topState.key);
    });

    if (typeof i18next !== "undefined" && typeof i18next.on === "function") {
        i18next.on("languageChanged", () => {
            for (const state of stateMap.values()) updateControlTitles(state);
        });
    }

    const api = {
        open: openWindow,
        close: closeWindow,
        toggle: toggleWindow,
        collapse: toggleCollapse,
        reset: resetWindow,
    };
    if (typeof window !== "undefined") window.__featureWorkbench = api;
    return api;
}
