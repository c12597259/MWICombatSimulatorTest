import {
    BRIDGE_RAW_UPDATE_URL,
    BRIDGE_RECOMMENDED_VERSION,
    REPO_ISSUES_URL,
    buildIssueUrl,
    compareVersions,
    loadSimSettings,
    resetSimSettings,
    saveSimSettings,
} from "./simSettings.js";

function detectBridgeVersion() {
    try {
        const globalVer = window.__MWI_SIM_BRIDGE__?.version;
        if (globalVer) return String(globalVer);
    } catch {
        // ignore cross-realm read error
    }
    try {
        const domVer = document.documentElement?.getAttribute?.("data-mwi-sim-bridge-version");
        if (domVer) return String(domVer);
    } catch {
        // ignore
    }
    return "";
}

export function initSimSettings({ onSettingsChanged, showToast } = {}) {
    const modalEl = document.getElementById("simSettingsModal");
    if (!modalEl) return null;

    const chkTax = document.getElementById("settingDungeonApplyTax");
    const chkTea = document.getElementById("settingDungeonArtisanTea");
    const chkNoBack = document.getElementById("settingDungeonExcludeBack");
    const chkNoCowbell = document.getElementById("settingDungeonExcludeCowbell");
    const chkExpanded = document.getElementById("settingDungeonExpanded");
    const selPriceMode = document.getElementById("settingDungeonPriceMode");
    const selKeySource = document.getElementById("settingDungeonKeySource");
    const btnSave = document.getElementById("buttonSimSettingsSave");
    const btnReset = document.getElementById("buttonSimSettingsReset");
    const btnOpenImport = document.getElementById("buttonSettingsOpenImportModal");
    const bridgeStatusEl = document.getElementById("settingsBridgeStatus");
    const linkUpdateRaw = document.getElementById("linkSettingsUpdateBridgeRaw");
    const linkBug = document.getElementById("linkSettingsBugIssue");
    const linkFeature = document.getElementById("linkSettingsFeatureIssue");
    const linkIssues = document.getElementById("linkSettingsViewIssues");

    if (linkUpdateRaw) linkUpdateRaw.href = BRIDGE_RAW_UPDATE_URL;
    if (linkIssues) linkIssues.href = REPO_ISSUES_URL;

    const writeForm = (settings) => {
        const d = settings.dungeon;
        if (chkTax) chkTax.checked = Boolean(d.applyMarketTax);
        if (chkTea) chkTea.checked = Boolean(d.useArtisanTea);
        if (chkNoBack) chkNoBack.checked = Boolean(d.excludeBackEquipmentValue);
        if (chkNoCowbell) chkNoCowbell.checked = Boolean(d.excludeCowbellValue);
        if (chkExpanded) chkExpanded.checked = Boolean(d.expanded);
        if (selPriceMode) selPriceMode.value = d.priceMode;
        if (selKeySource) selKeySource.value = d.keySource;
    };

    const readForm = () => ({
        dungeon: {
            applyMarketTax: Boolean(chkTax?.checked),
            useArtisanTea: Boolean(chkTea?.checked),
            excludeBackEquipmentValue: Boolean(chkNoBack?.checked),
            excludeCowbellValue: Boolean(chkNoCowbell?.checked),
            expanded: Boolean(chkExpanded?.checked),
            priceMode: selPriceMode?.value || "all",
            keySource: selKeySource?.value || "all",
        },
    });

    const refreshBridgeAndIssueLinks = () => {
        const version = detectBridgeVersion();
        if (bridgeStatusEl) {
            if (!version) {
                bridgeStatusEl.className = "alert alert-secondary py-2 px-3 small mb-2";
                bridgeStatusEl.textContent = `未检测到桥接脚本（推荐最新版本 v${BRIDGE_RECOMMENDED_VERSION}）。点击下方按钮即可安装。`;
            } else if (compareVersions(version, BRIDGE_RECOMMENDED_VERSION) < 0) {
                bridgeStatusEl.className = "alert alert-warning py-2 px-3 small mb-2";
                bridgeStatusEl.textContent = `当前检测到桥接脚本 v${version}，低于推荐版本 v${BRIDGE_RECOMMENDED_VERSION}，建议点击下方按钮更新。`;
            } else {
                bridgeStatusEl.className = "alert alert-success py-2 px-3 small mb-2";
                bridgeStatusEl.textContent = `已检测到桥接脚本 v${version}（已为当前推荐版本）。更新后请刷新游戏页并重新点导入。`;
            }
        }
        const pageUrl = typeof location !== "undefined" ? location.href : "";
        if (linkBug) linkBug.href = buildIssueUrl({ kind: "bug", bridgeVersion: version, pageUrl });
        if (linkFeature) linkFeature.href = buildIssueUrl({ kind: "enhancement", bridgeVersion: version, pageUrl });
    };

    writeForm(loadSimSettings());
    refreshBridgeAndIssueLinks();

    window.addEventListener("mwi-sim-bridge-ready", refreshBridgeAndIssueLinks);
    document.addEventListener("mwi-sim-bridge-ready", refreshBridgeAndIssueLinks);
    modalEl.addEventListener("show.bs.modal", () => {
        writeForm(loadSimSettings());
        refreshBridgeAndIssueLinks();
    });

    btnSave?.addEventListener("click", () => {
        const saved = saveSimSettings(readForm());
        onSettingsChanged?.(saved);
        showToast?.("已保存默认设置并应用到地牢收益面板。", "success");
    });

    btnReset?.addEventListener("click", () => {
        const defaults = resetSimSettings();
        writeForm(defaults);
        onSettingsChanged?.(defaults);
        showToast?.("已恢复默认设置（工匠茶 / 去披风 / 去牛铃 / 扣税默认开启）。", "info");
    });

    btnOpenImport?.addEventListener("click", () => {
        const Modal = globalThis.bootstrap?.Modal;
        const importModalEl = document.getElementById("mwitoolsImportModal");
        if (!Modal || !importModalEl) return;
        const settingsModal = Modal.getInstance(modalEl);
        const openImport = () => Modal.getOrCreateInstance(importModalEl).show();
        if (!settingsModal) return openImport();
        // Wait for Bootstrap to release its backdrop and focus trap.
        if (!modalEl.classList.contains("show")) return;
        modalEl.addEventListener("hidden.bs.modal", openImport, { once: true });
        settingsModal.hide();
    });

    return {
        getSettings: () => loadSimSettings(),
        refreshBridgeStatus: refreshBridgeAndIssueLinks,
    };
}
