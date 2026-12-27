export const SIM_SETTINGS_STORAGE_KEY = "mwi_sim_user_settings_v1";
export const BRIDGE_RECOMMENDED_VERSION = "2.1.2";
export const BRIDGE_RAW_UPDATE_URL =
    "https://raw.githubusercontent.com/prprmoka/MWISimLab/feat/trigger-opt-fast/userscripts/mwi-sim-bridge.user.js";
export const REPO_ISSUES_URL = "https://github.com/prprmoka/MWISimLab/issues";
export const REPO_NEW_ISSUE_URL = "https://github.com/prprmoka/MWISimLab/issues/new";

const VALID_PRICE_MODES = new Set(["all", "ask_bid", "ask_ask", "bid_bid", "bid_ask"]);
const VALID_KEY_SOURCES = new Set(["all", "materials", "market"]);

export const DEFAULT_SIM_SETTINGS = Object.freeze({
    dungeon: Object.freeze({
        applyMarketTax: true,
        useArtisanTea: true,
        excludeBackEquipmentValue: true,
        excludeCowbellValue: true,
        expanded: false,
        priceMode: "all",
        keySource: "all",
    }),
});

export function normalizeSimSettings(raw) {
    const d = raw && typeof raw === "object" && raw.dungeon && typeof raw.dungeon === "object" ? raw.dungeon : {};
    const def = DEFAULT_SIM_SETTINGS.dungeon;
    return {
        dungeon: {
            applyMarketTax: typeof d.applyMarketTax === "boolean" ? d.applyMarketTax : def.applyMarketTax,
            useArtisanTea: typeof d.useArtisanTea === "boolean" ? d.useArtisanTea : def.useArtisanTea,
            excludeBackEquipmentValue:
                typeof d.excludeBackEquipmentValue === "boolean"
                    ? d.excludeBackEquipmentValue
                    : def.excludeBackEquipmentValue,
            excludeCowbellValue:
                typeof d.excludeCowbellValue === "boolean" ? d.excludeCowbellValue : def.excludeCowbellValue,
            expanded: typeof d.expanded === "boolean" ? d.expanded : def.expanded,
            priceMode: VALID_PRICE_MODES.has(d.priceMode) ? d.priceMode : def.priceMode,
            keySource: VALID_KEY_SOURCES.has(d.keySource) ? d.keySource : def.keySource,
        },
    };
}

export function loadSimSettings(storage = typeof localStorage !== "undefined" ? localStorage : null) {
    if (!storage || typeof storage.getItem !== "function") {
        return normalizeSimSettings(DEFAULT_SIM_SETTINGS);
    }
    try {
        const raw = storage.getItem(SIM_SETTINGS_STORAGE_KEY);
        if (!raw) return normalizeSimSettings(DEFAULT_SIM_SETTINGS);
        return normalizeSimSettings(JSON.parse(raw));
    } catch {
        return normalizeSimSettings(DEFAULT_SIM_SETTINGS);
    }
}

export function saveSimSettings(settings, storage = typeof localStorage !== "undefined" ? localStorage : null) {
    const normalized = normalizeSimSettings(settings);
    if (storage && typeof storage.setItem === "function") {
        try {
            storage.setItem(SIM_SETTINGS_STORAGE_KEY, JSON.stringify(normalized));
        } catch {
            // ignore storage quota errors
        }
    }
    return normalized;
}

export function resetSimSettings(storage = typeof localStorage !== "undefined" ? localStorage : null) {
    if (storage && typeof storage.removeItem === "function") {
        try {
            storage.removeItem(SIM_SETTINGS_STORAGE_KEY);
        } catch {
            // ignore
        }
    }
    return normalizeSimSettings(DEFAULT_SIM_SETTINGS);
}

export function compareVersions(a, b) {
    const pa = String(a || "").split(".").map((n) => Math.max(0, Math.trunc(Number(n) || 0)));
    const pb = String(b || "").split(".").map((n) => Math.max(0, Math.trunc(Number(n) || 0)));
    const len = Math.max(pa.length, pb.length);
    for (let i = 0; i < len; i++) {
        const va = pa[i] || 0;
        const vb = pb[i] || 0;
        if (va !== vb) return va > vb ? 1 : -1;
    }
    return 0;
}

export function buildIssueUrl({ kind = "bug", bridgeVersion = "", pageUrl = "" } = {}) {
    const isBug = kind === "bug";
    const params = new URLSearchParams();
    params.set("labels", isBug ? "bug" : "enhancement");
    params.set("template", isBug ? "bug_report.md" : "feature_request.md");
    params.set("title", isBug ? "[Bug] " : "[建议] ");
    const envLines = [
        `页面地址: ${pageUrl || "N/A"}`,
        `桥接脚本版本: ${bridgeVersion || "未检测到"}`,
    ];
    params.set(
        "body",
        isBug
            ? `### 问题描述\n\n### 复现步骤\n1. \n2. \n\n### 预期结果 / 实际结果\n\n### 环境信息\n${envLines.join("\n")}\n`
            : `### 需求或建议\n\n### 使用场景\n\n### 环境信息\n${envLines.join("\n")}\n`
    );
    return `${REPO_NEW_ISSUE_URL}?${params.toString()}`;
}
