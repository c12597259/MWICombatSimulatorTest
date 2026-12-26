import itemDetailMap from "./combatsimulator/data/itemDetailMap.json";
import abilityDetailMap from "./combatsimulator/data/abilityDetailMap.json";
import { getAbilityExpPerBook } from "./buildScore.js";
import { getTotalExperienceForLevel } from "./experienceLevelCalculator.js";
import { GUILD_COMBAT_SHRINE_DETAILS, normalizeGuildCombatShrineLevels } from "./guildCombatShrines.js";
import {
    createPersistentSimulationWorkerPool,
    getMaxWorkerCount,
    getSavedWorkerCount,
    saveWorkerCount,
} from "./simulationWorkerPool.js";
import {
    DEFAULT_SIMULATION_SEED,
    mergeSimResults,
    normalizeRunCount,
    normalizeSeed,
    resolveRunSeeds,
} from "./multiRunSim.js";
import {
    getMarketStatus,
    onPricesUpdated,
    resolveItemPrice,
} from "./marketPrices.js";
import {
    formatSmart,
    getSelectedPriceSettings,
} from "./profitDisplay.js";
import {
    JIGS_COMBAT_SKILLS,
    JIGS_MAX_ENHANCEMENT_LEVEL,
    JIGS_MAX_SHRINE_LEVEL,
    applyJigsPatchToPlayer,
    calculateCandidateCost,
    generatePresetCandidates,
    getCandidateSignature,
    getCombatHouseRooms,
    getEquipmentItemsForSlot,
    getEquipmentMarketDots,
    getEquipmentSlotMap,
    getHouseRoomMaxLevel,
    getSingleEquipmentEstimatedBuyPrice,
    getSlotForWeaponItem,
    getWeaponItems,
    parseGoldInput,
    recomputePartyLevelGapDebuffs,
} from "./jigsCostEngine.js";
import {
    buildJigsCsv,
    computeColumnHighlights,
    computeJigsRowRoi,
    extractJigsSimMetrics,
} from "./jigsMetrics.js";

const ONE_HOUR = 3600 * 1e9;
const STORAGE_KEY = "mwi_jigs_state_v1";

// JIGS 33.012 combat equipment sheet: Weapon combines main_hand + two_hand.
const SHEET_EQUIP_SLOTS = Object.freeze([
    "weapon",
    "off_hand",
    "head",
    "body",
    "legs",
    "feet",
    "hands",
    "pouch",
    "back",
    "neck",
    "earrings",
    "ring",
    "charm",
]);

const SLOT_LABELS_ZH = {
    weapon: "武器",
    main_hand: "主手",
    two_hand: "双手",
    off_hand: "副手",
    head: "头部",
    body: "身体",
    legs: "腿部",
    feet: "脚部",
    hands: "手部",
    pouch: "袋子",
    back: "背部",
    neck: "项链",
    earrings: "耳环",
    ring: "戒指",
    charm: "护符",
};

const SLOT_LABELS_EN = {
    weapon: "Weapon",
    main_hand: "Main Hand",
    two_hand: "Two Hand",
    off_hand: "Off-hand",
    head: "Head",
    body: "Body",
    legs: "Legs",
    feet: "Feet",
    hands: "Hands",
    pouch: "Pouch",
    back: "Back",
    neck: "Neck",
    earrings: "Earrings",
    ring: "Ring",
    charm: "Charm",
};

const SKILL_LABELS_ZH = {
    stamina: "耐力",
    intelligence: "智力",
    attack: "攻击",
    melee: "近战",
    defense: "防御",
    ranged: "远程",
    magic: "魔法",
};

const SKILL_LABELS_EN = {
    stamina: "Stamina",
    intelligence: "Intelligence",
    attack: "Attack",
    melee: "Melee",
    defense: "Defense",
    ranged: "Ranged",
    magic: "Magic",
};

function t(key, fallback, options) {
    try {
        if (globalThis.i18next?.t) {
            const val = globalThis.i18next.t(`common:jigsOptimizer.${key}`, options);
            if (val && val !== `common:jigsOptimizer.${key}` && val !== `jigsOptimizer.${key}`) {
                return val;
            }
        }
    } catch {
        // ignore i18n lookup errors
    }
    if (typeof fallback === "string" && options) {
        return fallback.replace(/\{\{(\w+)\}\}/g, (_, k) => (options[k] !== undefined ? String(options[k]) : ""));
    }
    return fallback;
}

function isZh() {
    return String(globalThis.i18next?.language || "zh").toLowerCase().startsWith("zh");
}

function getSlotLabel(slot) {
    return (isZh() ? SLOT_LABELS_ZH : SLOT_LABELS_EN)[slot] || slot;
}

function getSkillLabel(skill) {
    try {
        if (globalThis.i18next?.t) {
            const key = `leaderboardCategoryNames.${skill}`;
            const val = globalThis.i18next.t(key);
            if (val && val !== key) return val;
        }
    } catch {
        // ignore
    }
    return (isZh() ? SKILL_LABELS_ZH : SKILL_LABELS_EN)[skill] || skill;
}

function getShrineLabel(shrineKey) {
    try {
        if (globalThis.i18next?.t) {
            const key = `common:guildCombatBuffs.${shrineKey}`;
            const val = globalThis.i18next.t(key);
            if (val && val !== key) return val;
        }
    } catch {
        // ignore
    }
    return shrineKey;
}

function formatGoldShort(value) {
    const num = Number(value);
    if (!Number.isFinite(num)) return "-";
    return formatSmart(num).text;
}

function formatSignedNumber(value, digits = 2, useSmart = false) {
    if (value === null || value === undefined || !Number.isFinite(value)) return "—";
    const sign = value > 0 ? "+" : "";
    if (useSmart) return `${sign}${formatSmart(value).text}`;
    return `${sign}${value.toFixed(digits)}`;
}

function formatSignedPct(value) {
    if (value === null || value === undefined || !Number.isFinite(value)) return "—";
    const sign = value > 0 ? "+" : "";
    return `${sign}${value.toFixed(2)}%`;
}

function formatDays(days) {
    if (days === null || days === undefined) return t("neverPayback", "Never");
    if (!Number.isFinite(days)) return t("neverPayback", "Never");
    if (days <= 0) return t("freeLabel", "Free");
    return `${days.toFixed(1)}${t("daysUnit", "d")}`;
}

function makeCandidateId(prefix = "jigs") {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function buildWorkerMessage(snapshot, targetPlayerHrid, changes, durationHours, seed) {
    const players = (snapshot.players || []).map((p) => (
        p.hrid === targetPlayerHrid
            ? applyJigsPatchToPlayer(p, changes)
            : structuredClone(p)
    ));
    recomputePartyLevelGapDebuffs(players);

    return {
        type: "start_simulation",
        workerId: Math.floor(Math.random() * 1e9).toString(),
        players,
        zone: snapshot.zone ? structuredClone(snapshot.zone) : null,
        labyrinth: snapshot.labyrinth ? structuredClone(snapshot.labyrinth) : null,
        simulationTimeLimit: Math.max(1, Number(durationHours) || 24) * ONE_HOUR,
        seed: Number(seed) >>> 0,
        extra: {
            ...(snapshot.extra || {}),
            enableHpMpVisualization: false,
        },
    };
}

function loadSavedSettings() {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return null;
        return JSON.parse(raw);
    } catch {
        return null;
    }
}

function saveSettings(state) {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({
            pricingMode: state.pricingMode,
            applySellTax: state.applySellTax,
            scope: state.scope,
            durationHours: state.durationHours,
            runCount: state.runCount,
            useFixedSeed: state.useFixedSeed,
            baseSeed: state.baseSeed,
            hiddenCols: [...state.hiddenCols],
            wrapText: state.wrapText,
            queue: state.queue.map((item) => ({
                id: item.id,
                label: item.label,
                changes: item.changes,
                manualCostOverride: item.manualCostOverride,
            })),
        }));
    } catch {
        // ignore storage quota errors
    }
}

function downloadTextFile(filename, content, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function createConstantCheckbox() {
    const wrap = document.createElement("div");
    wrap.className = "constant-checkbox-container";
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.className = "jigs-constant-checkbox";
    cb.title = t("constantTitle", "Mark as Constant: merged into every queued individual change");
    wrap.appendChild(cb);
    return { wrap, cb };
}

/**
 * Initializes the authentic 3-panel dark JIGS (Upgrade ROI Simulator) workspace modal.
 */
export function initJigsOptimizer({
    getSnapshot,
    applyPatchToSlot,
    undoLastPatch,
    getItemName = (hrid) => itemDetailMap[hrid]?.name || hrid,
    getAbilityName = (hrid) => abilityDetailMap[hrid]?.name || hrid,
    getHouseRoomName = (hrid) => hrid,
    fetchMarketPrices = null,
    showToast = null,
} = {}) {
    const modalEl = document.getElementById("jigsOptimizerModal");
    if (!modalEl) return null;

    // Topbar
    const elZoneBadge = document.getElementById("jigsZoneBadge");
    const elPartyBadge = document.getElementById("jigsPartyBadge");
    const elPriceBadge = document.getElementById("jigsPriceBadge");
    const btnRefreshPrices = document.getElementById("jigsBtnRefreshPrices");

    // Controls Panel
    const btnToggleAllSections = document.getElementById("jigsBtnToggleAllSections");
    const btnSyncSetup = document.getElementById("jigsBtnSyncSetup");
    const elModeLabel = document.getElementById("jigsModeLabel");
    const elSeedIndicator = document.getElementById("jigsSeedIndicator");
    const btnUpdateBaseline = document.getElementById("jigsBtnUpdateBaseline");
    const btnStart = document.getElementById("jigsBtnStart");
    const btnStop = document.getElementById("jigsBtnStop");
    const btnAddToQueue = document.getElementById("jigsBtnAddToQueue");
    const btnAddCombo = document.getElementById("jigsBtnAddCombo");
    const btnResetInputs = document.getElementById("jigsBtnResetInputs");
    const elStatusText = document.getElementById("jigsStatusText");
    const elProgressWrap = document.getElementById("jigsProgressWrap");
    const elProgressBar = document.getElementById("jigsProgressBar");

    const baseLblEls = [0, 1, 2, 3, 4].map((i) => document.getElementById(`jigsBaseLbl${i}`));
    const baseValEls = [0, 1, 2, 3, 4].map((i) => document.getElementById(`jigsBaseVal${i}`));

    // Inputs Container
    const selTargetPlayer = document.getElementById("jigsTargetPlayer");
    const inpDuration = document.getElementById("jigsDurationHours");
    const inpRunCount = document.getElementById("jigsRunCount");
    const cbFixedSeed = document.getElementById("jigsUseFixedSeed");
    const inpBaseSeed = document.getElementById("jigsBaseSeed");
    const selWorkers = document.getElementById("jigsWorkerCount");
    const selPricingMode = document.getElementById("jigsPricingMode");
    const selScope = document.getElementById("jigsMetricScope");
    const cbSellTax = document.getElementById("jigsSellTaxToggle");

    const elEquipList = document.getElementById("jigs-equipment-list");
    const elAbilitiesList = document.getElementById("jigs-abilities-list");
    const elSkillsList = document.getElementById("jigs-skills-list");
    const elHouseGrid = document.getElementById("jigs-house-grid");
    const elShrinesGrid = document.getElementById("jigs-shrines-grid");
    const elConsumablesList = document.getElementById("jigs-consumables-list");
    const elLabyNotice = document.getElementById("jigsLabyConsumableNotice");

    // Queue Panel
    const elQueuePanel = document.getElementById("jigs-queue-panel");
    const btnQueueToggle = document.getElementById("jigsBtnQueueToggle");
    const elQueueCount = document.getElementById("jigsQueueCount");
    const elQueueEstimate = document.getElementById("jigsQueueEstimate");
    const elQueueList = document.getElementById("jigsQueueList");
    const btnClearQueue = document.getElementById("jigsBtnClearQueue");
    const btnExportQueue = document.getElementById("jigsBtnExportQueue");
    const btnImportQueue = document.getElementById("jigsBtnImportQueue");
    const inpImportQueueFile = document.getElementById("jigsImportQueueFile");

    // Results Panel
    const btnWrap = document.getElementById("jigsBtnWrap");
    const btnUndoApply = document.getElementById("jigsBtnUndoApply");
    const btnExportCsv = document.getElementById("jigsBtnExportCsv");
    const btnClearResults = document.getElementById("jigsBtnClearResults");
    const elResultsTable = document.getElementById("jigsResultsTable");
    const elResultsHead = document.getElementById("jigsResultsHead");
    const elResultsBody = document.getElementById("jigsResultsBody");

    const saved = loadSavedSettings();
    const state = {
        pricingMode: saved?.pricingMode || "net",
        applySellTax: Boolean(saved?.applySellTax),
        scope: saved?.scope === "team" ? "team" : "target",
        durationHours: Math.max(1, Number(saved?.durationHours) || 24),
        runCount: normalizeRunCount(saved?.runCount || 1),
        useFixedSeed: saved?.useFixedSeed !== false,
        baseSeed: normalizeSeed(saved?.baseSeed ?? DEFAULT_SIMULATION_SEED),
        hiddenCols: new Set(Array.isArray(saved?.hiddenCols) ? saved.hiddenCols : []),
        wrapText: Boolean(saved?.wrapText),
        queue: Array.isArray(saved?.queue) ? saved.queue : [],
        running: false,
        pool: null,
        snapshot: null,
        runSnapshot: null,
        runTargetSlot: 1,
        runTargetHrid: "player1",
        runBaselineKey: "",
        baselineSimResult: null,
        baselineMetrics: null,
        completedEntries: [],
        sortKey: "costPer001Eph",
        sortDir: "asc",
        lastUndoAvailable: false,
    };

    // Refs to all live sheet rows for fast scraping, reset, and modified indicators.
    let equipRowRefs = new Map(); // slotKey ('weapon'|'off_hand'|...) -> ref
    let abilityRowRefs = [];
    let skillRowRefs = [];
    let houseRowRefs = [];
    let shrineRowRefs = [];
    let foodRowRefs = [];
    let drinkRowRefs = [];

    const toast = (msg, type = "info") => {
        if (typeof showToast === "function") showToast(msg, type);
    };

    const getCurrentSnapshot = () => (typeof getSnapshot === "function" ? getSnapshot({ includeActivePlayer: true }) : null);

    const getActiveMode = (snap = state.snapshot) => {
        if (snap?.labyrinth) return "lab";
        if (snap?.isDungeon) return "dungeon";
        return "normal";
    };

    const getSelectedTargetSlot = () => {
        const val = Number(selTargetPlayer?.value);
        if (Number.isInteger(val) && val >= 1 && val <= 5) return val;
        return Number(state.snapshot?.targetPlayerIndex) || 1;
    };

    const getBasePlayerData = (snap = state.snapshot, slot = getSelectedTargetSlot()) => {
        const hrid = `player${slot}`;
        return snap?.players?.find((p) => p.hrid === hrid) || snap?.players?.[0] || null;
    };

    const getParticipatingHrids = (snap = state.snapshot) => (snap?.players || []).map((p) => p.hrid).filter(Boolean);

    const getBaselineRunKey = (snap, targetSlot) => {
        const seeds = resolveRunSeeds({
            runs: state.runCount,
            useFixedSeed: state.useFixedSeed,
            baseSeed: state.baseSeed,
        });
        return JSON.stringify({
            targetSlot,
            zone: snap?.zone,
            labyrinth: snap?.labyrinth,
            durationHours: state.durationHours,
            seeds: state.useFixedSeed ? seeds : "random",
            playersLen: snap?.players?.length || 0,
        });
    };

    const updateModeUI = (snap = state.snapshot) => {
        const mode = getActiveMode(snap);
        modalEl.dataset.jigsMode = mode;
        if (elModeLabel) {
            elModeLabel.textContent = mode === "dungeon" ? "Dungeon" : (mode === "lab" ? "Lab" : "Normal");
        }
        if (elSeedIndicator) {
            elSeedIndicator.textContent = state.useFixedSeed ? `CRN: ${state.baseSeed}` : "Random";
        }
        if (mode === "dungeon") {
            const labels = ["Clear Time", "Success/Fail", "GDPS", "GEXP/h", "GDPH"];
            baseLblEls.forEach((el, i) => { if (el) el.textContent = labels[i]; });
            if (state.sortKey === "costPer001Eph") state.sortKey = "costPer001ClearTime";
        } else {
            const labels = ["DPS", "Profit/Day", "Exp/Hour", "EPH", "DPH"];
            baseLblEls.forEach((el, i) => { if (el) el.textContent = labels[i]; });
        }
        const isLaby = mode === "lab";
        if (elLabyNotice) elLabyNotice.classList.toggle("d-none", !isLaby);
        for (const ref of [...foodRowRefs, ...drinkRowRefs]) {
            ref.select.disabled = isLaby;
            ref.constCb.disabled = isLaby;
        }
    };

    const syncControlsToState = () => {
        if (selPricingMode) selPricingMode.value = state.pricingMode;
        if (cbSellTax) {
            cbSellTax.checked = state.applySellTax;
            cbSellTax.disabled = state.pricingMode !== "net";
        }
        if (selScope) selScope.value = state.scope;
        if (inpDuration) inpDuration.value = String(state.durationHours);
        if (inpRunCount) inpRunCount.value = String(state.runCount);
        if (cbFixedSeed) cbFixedSeed.checked = state.useFixedSeed;
        if (inpBaseSeed) {
            inpBaseSeed.value = String(state.baseSeed);
            inpBaseSeed.disabled = !state.useFixedSeed;
        }
        if (btnUndoApply) btnUndoApply.classList.toggle("d-none", !state.lastUndoAvailable);
        if (elResultsTable) {
            elResultsTable.classList.toggle("jigs-wrap-text", state.wrapText);
            modalEl.querySelectorAll(".jigs-col-toggle").forEach((cb) => {
                const col = cb.dataset.col;
                const hidden = state.hiddenCols.has(col);
                cb.checked = !hidden;
                elResultsTable.classList.toggle(`hide-${col}`, hidden);
            });
        }
        updateModeUI();
    };

    const readControlsIntoState = () => {
        if (selPricingMode) state.pricingMode = selPricingMode.value || "net";
        if (cbSellTax) state.applySellTax = Boolean(cbSellTax.checked);
        if (selScope) state.scope = selScope.value === "team" ? "team" : "target";
        if (inpDuration) state.durationHours = Math.max(1, Math.min(2400, Number(inpDuration.value) || 24));
        if (inpRunCount) state.runCount = Math.max(1, Math.min(50, normalizeRunCount(inpRunCount.value || 1)));
        if (cbFixedSeed) state.useFixedSeed = Boolean(cbFixedSeed.checked);
        if (inpBaseSeed) state.baseSeed = normalizeSeed(inpBaseSeed.value);
        syncControlsToState();
        saveSettings(state);
    };

    const populateWorkersSelect = () => {
        if (!selWorkers) return;
        const maxCores = getMaxWorkerCount(navigator.hardwareConcurrency);
        const current = getSavedWorkerCount(navigator.hardwareConcurrency);
        selWorkers.replaceChildren();
        for (let i = 1; i <= maxCores; i++) {
            const opt = document.createElement("option");
            opt.value = String(i);
            opt.textContent = String(i);
            selWorkers.appendChild(opt);
        }
        selWorkers.value = String(current);
    };

    window.addEventListener("mwi-worker-count-changed", (event) => {
        if (!selWorkers) return;
        const count = Number(event?.detail?.count);
        if (Number.isInteger(count) && count >= 1) {
            selWorkers.value = String(count);
            renderQueue();
        }
    });

    selWorkers?.addEventListener("change", () => {
        const savedCount = saveWorkerCount(selWorkers.value, navigator.hardwareConcurrency);
        selWorkers.value = String(savedCount);
        window.dispatchEvent(new CustomEvent("mwi-worker-count-changed", { detail: { count: savedCount } }));
        renderQueue();
    });

    const updatePriceBadge = () => {
        if (!elPriceBadge) return;
        const status = getMarketStatus();
        if (status.loaded) {
            elPriceBadge.className = "badge bg-success";
            elPriceBadge.textContent = t("priceLoaded", `已加载 ${status.itemCount} 项价格`, { count: status.itemCount });
        } else {
            elPriceBadge.className = "badge bg-warning text-dark";
            elPriceBadge.textContent = t("priceMissing", "未加载市场价格（可手动刷新或行内改价）");
        }
    };

    const updateContextBadges = () => {
        const snap = state.snapshot;
        if (elZoneBadge) elZoneBadge.textContent = snap?.zoneLabel || "-";
        if (elPartyBadge) {
            const count = snap?.players?.length || 0;
            elPartyBadge.textContent = isZh() ? `队伍 ${count} 人` : `Party: ${count}`;
        }
        updateModeUI(snap);
        updatePriceBadge();
    };

    const populateTargetPlayers = () => {
        if (!selTargetPlayer) return;
        const prev = selTargetPlayer.value;
        selTargetPlayer.replaceChildren();
        const players = state.snapshot?.players || [];
        const summaryMap = new Map((state.snapshot?.partySummary || []).map((p) => [p.hrid, p.name]));
        for (const p of players) {
            const slot = Number(String(p.hrid).replace("player", "")) || 1;
            const opt = document.createElement("option");
            opt.value = String(slot);
            opt.textContent = summaryMap.get(p.hrid) || `Player ${slot}`;
            selTargetPlayer.appendChild(opt);
        }
        if (prev && [...selTargetPlayer.options].some((o) => o.value === prev)) {
            selTargetPlayer.value = prev;
        } else if (state.snapshot?.targetPlayerIndex) {
            const activeStr = String(state.snapshot.targetPlayerIndex);
            if ([...selTargetPlayer.options].some((o) => o.value === activeStr)) {
                selTargetPlayer.value = activeStr;
            }
        }
    };

    const updateBaselineBox = () => {
        const m = state.baselineMetrics;
        if (!m) {
            baseValEls.forEach((el) => { if (el) el.value = "—"; });
            return;
        }
        const mode = getActiveMode(state.runSnapshot || state.snapshot);
        if (mode === "dungeon") {
            baseValEls[0].value = m.avgClearMinutes !== null ? `${m.avgClearMinutes.toFixed(2)}m` : "—";
            baseValEls[1].value = `${m.dungeonsCompleted}/${m.dungeonsFailed}`;
            baseValEls[2].value = m.teamDps < 10 ? m.teamDps.toFixed(2) : Math.round(m.teamDps).toLocaleString("en-US");
            baseValEls[3].value = formatGoldShort(m.teamExpPerHour);
            baseValEls[4].value = m.teamDph.toFixed(2);
        } else {
            const useTeam = state.scope === "team";
            const dps = useTeam ? m.teamDps : m.targetDps;
            const exp = useTeam ? m.teamExpPerHour : m.targetExpPerHour;
            const dph = useTeam ? m.teamDph : m.targetDph;
            baseValEls[0].value = Math.abs(dps) < 10 ? dps.toFixed(2) : Math.round(dps).toLocaleString("en-US");
            baseValEls[1].value = formatGoldShort(m.dailyAfterTaxProfit);
            baseValEls[2].value = formatGoldShort(exp);
            baseValEls[3].value = m.eph.toFixed(2);
            baseValEls[4].value = dph.toFixed(2);
        }
    };

    const updateEquipRowMarketDots = (ref) => {
        const itemHrid = ref.select.value;
        const curEnh = Math.max(0, Math.min(JIGS_MAX_ENHANCEMENT_LEVEL, Math.floor(Number(ref.enhInput.value) || 0)));
        const slot = ref.slotKey === "weapon" ? getSlotForWeaponItem(itemHrid) : ref.slotKey;
        const dots = getEquipmentMarketDots(itemHrid, `/item_locations/${slot}`);
        ref.dotsContainer.replaceChildren();
        if (!itemHrid) return;

        for (const dotInfo of dots) {
            const dot = document.createElement("span");
            dot.className = "market-dot";
            if (!dotInfo.onMarket) dot.classList.add("jigs-dot-est");
            if (dotInfo.level === curEnh) dot.classList.add("selected");
            dot.textContent = `+${dotInfo.level}`;
            dot.title = dotInfo.onMarket
                ? `+${dotInfo.level}: ${formatGoldShort(dotInfo.ask)}`
                : `+${dotInfo.level}: ~Est`;
            dot.addEventListener("click", () => {
                ref.enhInput.value = String(dotInfo.level);
                ref.enhInput.dispatchEvent(new Event("change", { bubbles: true }));
            });
            ref.dotsContainer.appendChild(dot);
        }
    };

    const updateEquipRowPriceField = (ref, { clearUserEdit = false } = {}) => {
        if (clearUserEdit) delete ref.priceInput.dataset.userEdited;
        if (ref.priceInput.dataset.userEdited === "1") return;
        const itemHrid = ref.select.value;
        const enh = Math.max(0, Math.min(JIGS_MAX_ENHANCEMENT_LEVEL, Math.floor(Number(ref.enhInput.value) || 0)));
        if (!itemHrid) {
            ref.priceInput.value = "";
            ref.priceInput.classList.remove("is-estimate");
            return;
        }
        const slot = ref.slotKey === "weapon" ? getSlotForWeaponItem(itemHrid) : ref.slotKey;
        const info = getSingleEquipmentEstimatedBuyPrice(itemHrid, enh, `/item_locations/${slot}`);
        if (info.price > 0) {
            ref.priceInput.value = formatGoldShort(info.price);
            ref.priceInput.classList.toggle("is-estimate", info.isEstimate);
        } else {
            ref.priceInput.value = "";
            ref.priceInput.classList.remove("is-estimate");
        }
    };

    const updateOffHandLockState = () => {
        const wRef = equipRowRefs.get("weapon");
        const oRef = equipRowRefs.get("off_hand");
        if (!wRef || !oRef) return;
        const isTwoHand = Boolean(wRef.select.value) && getSlotForWeaponItem(wRef.select.value) === "two_hand";
        oRef.select.disabled = isTwoHand;
        oRef.enhInput.disabled = isTwoHand;
        oRef.priceInput.disabled = isTwoHand;
        oRef.constCb.disabled = isTwoHand;
        oRef.row.style.opacity = isTwoHand ? "0.5" : "1";
        oRef.row.title = isTwoHand ? t("offHandDisabled", "Occupied by 2H weapon") : "";
    };

    const updateAbilityPriceDisplay = (ref) => {
        const abHrid = ref.select.value;
        const origAb = ref.select.dataset.originalValue || "";
        const curLv = Math.floor(Number(ref.lvlInput.value) || 0);
        const origLv = Math.floor(Number(ref.lvlInput.dataset.originalValue) || 0);
        if (!abHrid || curLv <= 0) {
            ref.priceDisplay.textContent = "";
            ref.priceDisplay.style.color = "#aaa";
            return;
        }
        const startLv = abHrid !== origAb ? 0 : origLv;
        if (curLv <= startLv) {
            ref.priceDisplay.textContent = abHrid !== origAb ? "Cost: Free" : "";
            ref.priceDisplay.style.color = "#7ef7a5";
            return;
        }
        const expPerBook = getAbilityExpPerBook(abHrid);
        const startExp = startLv > 0 ? getTotalExperienceForLevel(startLv) : 0;
        const endExp = getTotalExperienceForLevel(curLv);
        const books = abHrid !== origAb
            ? Math.ceil(endExp / expPerBook) + 1
            : Math.ceil(Math.max(0, endExp - startExp) / expPerBook);
        const bookHrid = abHrid.replace("/abilities/", "/items/");
        const unitPrice = Number(resolveItemPrice(bookHrid, "ask")?.price) || 0;
        if (unitPrice <= 0) {
            ref.priceDisplay.textContent = `${t("missingPriceLabel", "No Price")} (${books.toLocaleString()}${t("booksUnit", " books")})`;
            ref.priceDisplay.style.color = "#ff7b7b";
            return;
        }
        ref.priceDisplay.textContent = `Cost: ${formatGoldShort(books * unitPrice)} (${books.toLocaleString()}${t("booksUnit", " books")})`;
        ref.priceDisplay.style.color = "#5bc0de";
    };

    const updateModifiedIndicators = () => {
        let count = 0;
        for (const ref of equipRowRefs.values()) {
            const changed = ref.select.value !== ref.select.dataset.originalValue
                || ref.enhInput.value !== ref.enhInput.dataset.originalValue;
            ref.row.classList.toggle("jigs-modified", changed);
            if (changed) count += 1;
        }
        for (const ref of abilityRowRefs) {
            const changed = ref.select.value !== ref.select.dataset.originalValue
                || ref.lvlInput.value !== ref.lvlInput.dataset.originalValue;
            ref.row.classList.toggle("jigs-modified", changed);
            if (changed) count += 1;
        }
        for (const ref of [...skillRowRefs, ...houseRowRefs, ...shrineRowRefs]) {
            const changed = ref.input.value !== ref.input.dataset.originalValue;
            ref.row.classList.toggle("jigs-modified", changed);
            if (changed) count += 1;
        }
        for (const ref of [...foodRowRefs, ...drinkRowRefs]) {
            const changed = ref.select.value !== ref.select.dataset.originalValue;
            ref.row.classList.toggle("jigs-modified", changed);
            if (changed) count += 1;
        }
        const addLabel = t("addToQueue", "Add to Queue");
        const comboLabel = t("addCombo", "Add Combo");
        if (btnAddToQueue) btnAddToQueue.textContent = count > 0 ? `${addLabel} (${count})` : addLabel;
        if (btnAddCombo) btnAddCombo.textContent = count > 0 ? `${comboLabel} (${count})` : comboLabel;
    };

    const buildSheetUI = () => {
        const basePlayer = getBasePlayerData();
        if (!basePlayer) return;

        // 1. Equipment (13 rows, Weapon combines main_hand + two_hand)
        equipRowRefs = new Map();
        elEquipList?.replaceChildren();
        const equipMap = getEquipmentSlotMap(basePlayer);
        for (const slotKey of SHEET_EQUIP_SLOTS) {
            const row = document.createElement("div");
            row.className = "batch-input-row-equip";
            const label = document.createElement("label");
            label.textContent = slotKey === "weapon" ? t("weaponSlot", "Weapon") : getSlotLabel(slotKey);
            label.title = label.textContent;

            const select = document.createElement("select");
            const emptyOpt = document.createElement("option");
            emptyOpt.value = "";
            emptyOpt.textContent = t("unequip", "(Empty)");
            select.appendChild(emptyOpt);

            const items = slotKey === "weapon" ? getWeaponItems() : getEquipmentItemsForSlot(slotKey);
            for (const it of items) {
                const opt = document.createElement("option");
                opt.value = it.hrid;
                opt.textContent = getItemName(it.hrid);
                select.appendChild(opt);
            }

            const existing = slotKey === "weapon"
                ? (equipMap.main_hand || equipMap.two_hand || null)
                : (equipMap[slotKey] || null);
            const origItem = existing?.itemHrid || "";
            const origEnh = String(existing?.enhancementLevel ?? 0);
            select.value = origItem;
            select.dataset.originalValue = origItem;

            const enhInput = document.createElement("input");
            enhInput.type = "number";
            enhInput.min = "0";
            enhInput.max = String(JIGS_MAX_ENHANCEMENT_LEVEL);
            enhInput.value = origEnh;
            enhInput.dataset.originalValue = origEnh;

            const { wrap: cbWrap, cb: constCb } = createConstantCheckbox();

            const priceInfo = document.createElement("div");
            priceInfo.className = "price-info-container";
            const dotsContainer = document.createElement("div");
            dotsContainer.className = "market-indicators";
            const priceInput = document.createElement("input");
            priceInput.type = "text";
            priceInput.className = "jigs-price-override";
            priceInput.placeholder = t("autoPricePlaceholder", "Auto Price");
            priceInput.title = "Manual override (supports k/m/b)";
            priceInfo.append(dotsContainer, priceInput);

            row.append(label, select, enhInput, cbWrap, priceInfo);
            elEquipList?.appendChild(row);

            const ref = { slotKey, row, select, enhInput, constCb, dotsContainer, priceInput };
            equipRowRefs.set(slotKey, ref);

            select.addEventListener("change", () => {
                updateEquipRowMarketDots(ref);
                updateEquipRowPriceField(ref, { clearUserEdit: true });
                if (slotKey === "weapon") updateOffHandLockState();
                updateModifiedIndicators();
            });
            enhInput.addEventListener("change", () => {
                enhInput.value = String(Math.max(0, Math.min(JIGS_MAX_ENHANCEMENT_LEVEL, Math.floor(Number(enhInput.value) || 0))));
                updateEquipRowMarketDots(ref);
                updateEquipRowPriceField(ref, { clearUserEdit: true });
                updateModifiedIndicators();
            });
            priceInput.addEventListener("input", () => {
                const parsed = parseGoldInput(priceInput.value);
                if (parsed !== null) {
                    priceInput.dataset.userEdited = "1";
                    priceInput.classList.remove("is-estimate");
                } else if (priceInput.value.trim() === "") {
                    delete priceInput.dataset.userEdited;
                }
            });

            updateEquipRowMarketDots(ref);
            updateEquipRowPriceField(ref, { clearUserEdit: true });
        }
        updateOffHandLockState();

        // 2. Abilities (S0..S4)
        abilityRowRefs = [];
        elAbilitiesList?.replaceChildren();
        const allAbilities = Object.values(abilityDetailMap)
            .sort((a, b) => (Number(a.sortIndex) || 0) - (Number(b.sortIndex) || 0));
        for (let i = 0; i < 5; i++) {
            const cur = basePlayer?.abilities?.[i] || {};
            const origAb = String(cur.abilityHrid || "");
            const origLv = String(cur.level || (origAb ? 1 : 0));

            const row = document.createElement("div");
            row.className = "batch-input-row-ability";
            const label = document.createElement("label");
            label.textContent = i === 0 ? "S0 (Spec)" : `S${i}`;

            const select = document.createElement("select");
            const emptyOpt = document.createElement("option");
            emptyOpt.value = "";
            emptyOpt.textContent = t("unequip", "(Empty)");
            select.appendChild(emptyOpt);
            for (const ab of allAbilities) {
                const opt = document.createElement("option");
                opt.value = ab.hrid;
                opt.textContent = `${getAbilityName(ab.hrid)}${ab.isSpecialAbility ? " [S]" : ""}`;
                select.appendChild(opt);
            }
            select.value = origAb;
            select.dataset.originalValue = origAb;

            const lvlInput = document.createElement("input");
            lvlInput.type = "number";
            lvlInput.min = "0";
            lvlInput.max = "200";
            lvlInput.value = origLv;
            lvlInput.dataset.originalValue = origLv;

            const { wrap: cbWrap, cb: constCb } = createConstantCheckbox();
            const priceDisplay = document.createElement("div");
            priceDisplay.className = "ability-price-display";

            row.append(label, select, lvlInput, cbWrap, priceDisplay);
            elAbilitiesList?.appendChild(row);

            const ref = { slotIndex: i, row, select, lvlInput, constCb, priceDisplay };
            abilityRowRefs.push(ref);

            select.addEventListener("change", () => {
                if (select.value && Number(lvlInput.value) < 1) lvlInput.value = "1";
                updateAbilityPriceDisplay(ref);
                updateModifiedIndicators();
            });
            lvlInput.addEventListener("input", () => {
                updateAbilityPriceDisplay(ref);
                updateModifiedIndicators();
            });
            lvlInput.addEventListener("change", () => {
                lvlInput.value = String(Math.max(0, Math.min(200, Math.floor(Number(lvlInput.value) || 0))));
                updateAbilityPriceDisplay(ref);
                updateModifiedIndicators();
            });
        }

        // 3. Skills (7 combat skills)
        skillRowRefs = [];
        elSkillsList?.replaceChildren();
        for (const skill of JIGS_COMBAT_SKILLS) {
            const origLv = String(Math.max(1, Math.floor(Number(basePlayer?.player?.[`${skill}Level`]) || 1)));
            const row = document.createElement("div");
            row.className = "batch-input-row";
            const label = document.createElement("label");
            label.textContent = getSkillLabel(skill);
            const input = document.createElement("input");
            input.type = "number";
            input.min = "1";
            input.max = "200";
            input.value = origLv;
            input.dataset.originalValue = origLv;
            const { wrap: cbWrap, cb: constCb } = createConstantCheckbox();
            row.append(label, input, cbWrap);
            elSkillsList?.appendChild(row);
            skillRowRefs.push({ skill, row, input, constCb });
            input.addEventListener("input", updateModifiedIndicators);
            input.addEventListener("change", () => {
                input.value = String(Math.max(1, Math.min(200, Math.floor(Number(input.value) || 1))));
                updateModifiedIndicators();
            });
        }

        // 4. House Rooms (2-col grid)
        houseRowRefs = [];
        elHouseGrid?.replaceChildren();
        for (const room of getCombatHouseRooms()) {
            const origLv = String(Math.max(0, Math.min(room.maxLevel, Math.floor(Number(basePlayer?.houseRooms?.[room.hrid]) || 0))));
            const row = document.createElement("div");
            row.className = "house-grid-item";
            const label = document.createElement("label");
            label.textContent = getHouseRoomName(room.hrid);
            label.title = label.textContent;
            const input = document.createElement("input");
            input.type = "number";
            input.min = "0";
            input.max = String(room.maxLevel);
            input.value = origLv;
            input.dataset.originalValue = origLv;
            const { wrap: cbWrap, cb: constCb } = createConstantCheckbox();
            row.append(label, input, cbWrap);
            elHouseGrid?.appendChild(row);
            houseRowRefs.push({ roomHrid: room.hrid, maxLevel: room.maxLevel, row, input, constCb });
            input.addEventListener("input", updateModifiedIndicators);
            input.addEventListener("change", () => {
                input.value = String(Math.max(0, Math.min(room.maxLevel, Math.floor(Number(input.value) || 0))));
                updateModifiedIndicators();
            });
        }

        // 5. Guild Combat Shrines (2-col grid)
        shrineRowRefs = [];
        elShrinesGrid?.replaceChildren();
        const shrines = normalizeGuildCombatShrineLevels(basePlayer?.guildCombatBuffLevels);
        for (const { key } of GUILD_COMBAT_SHRINE_DETAILS) {
            const origLv = String(shrines[key] || 0);
            const row = document.createElement("div");
            row.className = "house-grid-item";
            const label = document.createElement("label");
            label.textContent = getShrineLabel(key);
            label.title = label.textContent;
            const input = document.createElement("input");
            input.type = "number";
            input.min = "0";
            input.max = String(JIGS_MAX_SHRINE_LEVEL);
            input.value = origLv;
            input.dataset.originalValue = origLv;
            const { wrap: cbWrap, cb: constCb } = createConstantCheckbox();
            row.append(label, input, cbWrap);
            elShrinesGrid?.appendChild(row);
            shrineRowRefs.push({ shrineKey: key, row, input, constCb });
            input.addEventListener("input", updateModifiedIndicators);
            input.addEventListener("change", () => {
                input.value = String(Math.max(0, Math.min(JIGS_MAX_SHRINE_LEVEL, Math.floor(Number(input.value) || 0))));
                updateModifiedIndicators();
            });
        }

        // 6. Food & Drink (3+3 rows)
        foodRowRefs = [];
        drinkRowRefs = [];
        elConsumablesList?.replaceChildren();
        const buildConsumableRows = (field, categoryHrid, labelPrefix, targetArr) => {
            const items = Object.values(itemDetailMap)
                .filter((it) => it?.categoryHrid === categoryHrid)
                .sort((a, b) => (Number(a.itemLevel) || 0) - (Number(b.itemLevel) || 0) || (Number(a.sortIndex) || 0) - (Number(b.sortIndex) || 0));
            const curList = basePlayer?.[field]?.["/action_types/combat"] || [];
            for (let i = 0; i < 3; i++) {
                const origItem = String(curList[i]?.itemHrid || "");
                const row = document.createElement("div");
                row.className = "batch-input-row";
                const label = document.createElement("label");
                label.textContent = `${labelPrefix} #${i + 1}`;
                const select = document.createElement("select");
                const emptyOpt = document.createElement("option");
                emptyOpt.value = "";
                emptyOpt.textContent = t("unequip", "(Empty)");
                select.appendChild(emptyOpt);
                for (const it of items) {
                    const opt = document.createElement("option");
                    opt.value = it.hrid;
                    opt.textContent = getItemName(it.hrid);
                    select.appendChild(opt);
                }
                select.value = origItem;
                select.dataset.originalValue = origItem;
                const { wrap: cbWrap, cb: constCb } = createConstantCheckbox();
                row.append(label, select, cbWrap);
                elConsumablesList?.appendChild(row);
                targetArr.push({ slotIndex: i, row, select, constCb });
                select.addEventListener("change", updateModifiedIndicators);
            }
        };
        buildConsumableRows("food", "/item_categories/food", t("food", "Food"), foodRowRefs);
        buildConsumableRows("drinks", "/item_categories/drink", t("drink", "Drink"), drinkRowRefs);

        updateModeUI();
        updateModifiedIndicators();
    };

    const describeChange = (c) => {
        if (!c) return "";
        switch (c.kind) {
            case "equipment":
                return c.itemHrid
                    ? `${getSlotLabel(c.slot)}: ${getItemName(c.itemHrid)} +${c.enhancementLevel}`
                    : `${getSlotLabel(c.slot)}: ${t("unequip", "Empty")}`;
            case "ability":
                return c.abilityHrid
                    ? `S${c.slotIndex}: ${getAbilityName(c.abilityHrid)} Lv${c.level}`
                    : `S${c.slotIndex}: ${t("unequip", "Empty")}`;
            case "house":
                return `${getHouseRoomName(c.roomHrid)} Lv${c.level}`;
            case "skill":
                return `${getSkillLabel(c.skill)} Lv${c.level}`;
            case "shrine":
                return `${getShrineLabel(c.shrineKey)} Lv${c.level}`;
            case "food":
                return `${t("food", "Food")} #${c.slotIndex + 1}: ${c.itemHrid ? getItemName(c.itemHrid) : t("unequip", "Empty")}`;
            case "drink":
                return `${t("drink", "Drink")} #${c.slotIndex + 1}: ${c.itemHrid ? getItemName(c.itemHrid) : t("unequip", "Empty")}`;
            default:
                return JSON.stringify(c);
        }
    };

    const collectModifiedUnits = () => {
        const units = [];
        const isLaby = getActiveMode() === "lab";

        for (const ref of equipRowRefs.values()) {
            if (ref.select.disabled) continue;
            const changed = ref.select.value !== ref.select.dataset.originalValue
                || ref.enhInput.value !== ref.enhInput.dataset.originalValue;
            if (!changed) continue;
            const itemHrid = ref.select.value;
            const enh = Math.max(0, Math.min(JIGS_MAX_ENHANCEMENT_LEVEL, Math.floor(Number(ref.enhInput.value) || 0)));
            const slot = ref.slotKey === "weapon"
                ? (itemHrid ? getSlotForWeaponItem(itemHrid) : getSlotForWeaponItem(ref.select.dataset.originalValue || ""))
                : ref.slotKey;
            const override = ref.priceInput.dataset.userEdited === "1" ? parseGoldInput(ref.priceInput.value) : null;
            const origItem = ref.select.dataset.originalValue;
            const origEnh = ref.enhInput.dataset.originalValue;
            const label = itemHrid
                ? `${getSlotLabel(ref.slotKey)}: ${origItem ? `${getItemName(origItem)} +${origEnh}` : "Empty"} → ${getItemName(itemHrid)} +${enh}`
                : `${getSlotLabel(ref.slotKey)}: ${t("unequip", "Empty")}`;
            units.push({
                label,
                isConstant: Boolean(ref.constCb.checked),
                manualOverride: override,
                change: { kind: "equipment", slot, itemHrid, enhancementLevel: enh },
            });
        }
        for (const ref of abilityRowRefs) {
            const changed = ref.select.value !== ref.select.dataset.originalValue
                || ref.lvlInput.value !== ref.lvlInput.dataset.originalValue;
            if (!changed) continue;
            const abilityHrid = ref.select.value;
            const level = abilityHrid ? Math.max(1, Math.min(200, Math.floor(Number(ref.lvlInput.value) || 1))) : 0;
            const origAb = ref.select.dataset.originalValue;
            const origLv = ref.lvlInput.dataset.originalValue;
            const label = abilityHrid
                ? `S${ref.slotIndex}: ${origAb ? `${getAbilityName(origAb)} Lv${origLv}` : "Empty"} → ${getAbilityName(abilityHrid)} Lv${level}`
                : `S${ref.slotIndex}: ${t("unequip", "Empty")}`;
            units.push({
                label,
                isConstant: Boolean(ref.constCb.checked),
                manualOverride: null,
                change: { kind: "ability", slotIndex: ref.slotIndex, abilityHrid, level },
            });
        }
        for (const ref of skillRowRefs) {
            if (ref.input.value === ref.input.dataset.originalValue) continue;
            const level = Math.max(1, Math.min(200, Math.floor(Number(ref.input.value) || 1)));
            units.push({
                label: `${getSkillLabel(ref.skill)}: ${ref.input.dataset.originalValue} → ${level}`,
                isConstant: Boolean(ref.constCb.checked),
                manualOverride: null,
                change: { kind: "skill", skill: ref.skill, level },
            });
        }
        for (const ref of houseRowRefs) {
            if (ref.input.value === ref.input.dataset.originalValue) continue;
            const level = Math.max(0, Math.min(ref.maxLevel, Math.floor(Number(ref.input.value) || 0)));
            units.push({
                label: `${getHouseRoomName(ref.roomHrid)}: ${ref.input.dataset.originalValue} → ${level}`,
                isConstant: Boolean(ref.constCb.checked),
                manualOverride: null,
                change: { kind: "house", roomHrid: ref.roomHrid, level },
            });
        }
        for (const ref of shrineRowRefs) {
            if (ref.input.value === ref.input.dataset.originalValue) continue;
            const level = Math.max(0, Math.min(JIGS_MAX_SHRINE_LEVEL, Math.floor(Number(ref.input.value) || 0)));
            units.push({
                label: `${getShrineLabel(ref.shrineKey)}: ${ref.input.dataset.originalValue} → ${level}`,
                isConstant: Boolean(ref.constCb.checked),
                manualOverride: null,
                change: { kind: "shrine", shrineKey: ref.shrineKey, level },
            });
        }
        if (!isLaby) {
            for (const ref of foodRowRefs) {
                if (ref.select.value === ref.select.dataset.originalValue) continue;
                units.push({
                    label: `${t("food", "Food")} #${ref.slotIndex + 1}: ${ref.select.value ? getItemName(ref.select.value) : t("unequip", "Empty")}`,
                    isConstant: Boolean(ref.constCb.checked),
                    manualOverride: null,
                    change: { kind: "food", slotIndex: ref.slotIndex, itemHrid: ref.select.value },
                });
            }
            for (const ref of drinkRowRefs) {
                if (ref.select.value === ref.select.dataset.originalValue) continue;
                units.push({
                    label: `${t("drink", "Drink")} #${ref.slotIndex + 1}: ${ref.select.value ? getItemName(ref.select.value) : t("unequip", "Empty")}`,
                    isConstant: Boolean(ref.constCb.checked),
                    manualOverride: null,
                    change: { kind: "drink", slotIndex: ref.slotIndex, itemHrid: ref.select.value },
                });
            }
        }
        return units;
    };

    const addCandidatesToQueue = (candidates) => {
        const existingSigs = new Set(state.queue.map((item) => getCandidateSignature(item.changes)));
        let added = 0;
        let skipped = 0;
        for (const cand of candidates) {
            if (!cand?.changes?.length) continue;
            const sig = getCandidateSignature(cand.changes);
            if (existingSigs.has(sig)) {
                skipped += 1;
                continue;
            }
            existingSigs.add(sig);
            state.queue.push({
                id: cand.id || makeCandidateId(),
                label: cand.label || cand.changes.map(describeChange).join(" & "),
                changes: cand.changes,
                manualCostOverride: cand.manualCostOverride ?? null,
            });
            added += 1;
        }
        saveSettings(state);
        renderQueue();
        if (skipped > 0) {
            toast(t("dedupNotice", `Skipped ${skipped} duplicate(s).`, { count: skipped }), "info");
        }
        return added;
    };

    const enqueueFromSheet = (forceCombo) => {
        const units = collectModifiedUnits();
        if (!units.length) {
            if (elStatusText) elStatusText.textContent = t("statusNoChanges", "No changes detected to add to queue.");
            return;
        }
        const sumOverride = (list) => {
            const nums = list.map((u) => u.manualOverride).filter((v) => v !== null && Number.isFinite(v));
            return nums.length > 0 && nums.length === list.filter((u) => u.change.kind === "equipment").length
                ? nums.reduce((a, b) => a + b, 0)
                : null;
        };

        if (forceCombo) {
            const added = addCandidatesToQueue([{
                id: makeCandidateId("combo"),
                label: units.map((u) => u.label).join(" & "),
                changes: units.map((u) => u.change),
                manualCostOverride: sumOverride(units),
            }]);
            resetSheetInputs({ silentStatus: true });
            if (elStatusText) {
                elStatusText.textContent = t("statusAddedAndReset", `已加入 ${added} 项至队列并恢复原配置。`, { count: added });
            }
            return;
        }

        const constants = units.filter((u) => u.isConstant);
        const individuals = units.filter((u) => !u.isConstant);
        let added = 0;
        if (individuals.length === 0 && constants.length > 0) {
            added = addCandidatesToQueue([{
                id: makeCandidateId("const"),
                label: constants.map((u) => u.label).join(" & "),
                changes: constants.map((u) => u.change),
                manualCostOverride: sumOverride(constants),
            }]);
        } else {
            added = addCandidatesToQueue(individuals.map((u) => {
                const group = [...constants, u];
                return {
                    id: makeCandidateId("chg"),
                    label: group.map((x) => x.label).join(" & "),
                    changes: group.map((x) => x.change),
                    manualCostOverride: sumOverride(group),
                };
            }));
        }
        resetSheetInputs({ silentStatus: true });
        if (elStatusText) {
            elStatusText.textContent = t("statusAddedAndReset", `已加入 ${added} 项至队列并恢复原配置。`, { count: added });
        }
    };

    const resetSheetInputs = ({ silentStatus = false } = {}) => {
        for (const ref of equipRowRefs.values()) {
            ref.select.value = ref.select.dataset.originalValue;
            ref.enhInput.value = ref.enhInput.dataset.originalValue;
            ref.constCb.checked = false;
            updateEquipRowMarketDots(ref);
            updateEquipRowPriceField(ref, { clearUserEdit: true });
        }
        updateOffHandLockState();
        for (const ref of abilityRowRefs) {
            ref.select.value = ref.select.dataset.originalValue;
            ref.lvlInput.value = ref.lvlInput.dataset.originalValue;
            ref.constCb.checked = false;
            updateAbilityPriceDisplay(ref);
        }
        for (const ref of [...skillRowRefs, ...houseRowRefs, ...shrineRowRefs]) {
            ref.input.value = ref.input.dataset.originalValue;
            ref.constCb.checked = false;
        }
        for (const ref of [...foodRowRefs, ...drinkRowRefs]) {
            ref.select.value = ref.select.dataset.originalValue;
            ref.constCb.checked = false;
        }
        updateModifiedIndicators();
        if (!silentStatus && elStatusText) elStatusText.textContent = t("statusReset", "Inputs reset to baseline values.");
    };

    const renderQueue = () => {
        if (elQueueCount) elQueueCount.textContent = String(state.queue.length);
        const workers = getSavedWorkerCount(navigator.hardwareConcurrency);
        if (elQueueEstimate) {
            elQueueEstimate.textContent = state.queue.length > 0
                ? t("queueEstimate", `${state.queue.length} items × ${state.runCount} runs × ${state.durationHours}h (${workers} workers)`, {
                    count: state.queue.length,
                    runs: state.runCount,
                    hours: state.durationHours,
                    workers,
                })
                : "";
        }
        if (!elQueueList) return;
        elQueueList.replaceChildren();
        if (state.queue.length === 0) {
            const li = document.createElement("li");
            li.style.listStyle = "none";
            li.style.marginLeft = "-18px";
            li.className = "text-secondary small";
            li.textContent = t("queueEmpty", "Queue is empty.");
            elQueueList.appendChild(li);
            return;
        }

        const basePlayer = getBasePlayerData();
        state.queue.forEach((item, idx) => {
            const costInfo = basePlayer
                ? calculateCandidateCost(basePlayer, item.changes, {
                    pricingMode: state.pricingMode,
                    applySellTax: state.applySellTax,
                })
                : { totalCost: 0, hasMissingPrice: false };
            const costText = item.manualCostOverride !== null && Number.isFinite(Number(item.manualCostOverride))
                ? formatGoldShort(item.manualCostOverride)
                : (costInfo.hasMissingPrice ? t("missingPriceLabel", "No Price") : formatGoldShort(costInfo.totalCost));

            const li = document.createElement("li");
            const labelSpan = document.createElement("span");
            labelSpan.className = "jigs-queue-item-label";
            labelSpan.textContent = item.label;
            const costSpan = document.createElement("span");
            costSpan.className = "jigs-queue-item-cost";
            costSpan.textContent = costText;
            const rm = document.createElement("button");
            rm.type = "button";
            rm.className = "jigs-remove-queue-item-button";
            rm.textContent = "×";
            rm.disabled = state.running;
            rm.addEventListener("click", () => {
                state.queue.splice(idx, 1);
                saveSettings(state);
                renderQueue();
            });
            li.append(labelSpan, costSpan, rm);
            elQueueList.appendChild(li);
        });
    };

    const formatRoiHtml = (roi) => {
        if (!roi || roi.status === "baseline") return `<span class="jigs-muted">—</span>`;
        if (roi.status === "free") return `<span class="jigs-free">${t("freeLabel", "Free")}</span>`;
        if (roi.status === "missing_price") return `<span class="text-warning">${t("missingPriceLabel", "No Price")}</span>`;
        if (roi.status === "net_gain") return `<span class="text-info">${t("netGainLabel", "Sell > Buy")}</span>`;
        if (roi.status === "ok" && Number.isFinite(roi.value)) return formatGoldShort(roi.value);
        return `<span class="jigs-muted">${t("naLabel", "N/A")}</span>`;
    };

    const signedCls = (val, invertGood = false) => {
        if (val === null || val === undefined || !Number.isFinite(val)) return "jigs-muted";
        if (Math.abs(val) < 1e-6) return "jigs-muted";
        const isGood = invertGood ? val < 0 : val > 0;
        return isGood ? "jigs-pos" : "jigs-neg";
    };

    const getComputedRows = () => {
        if (!state.baselineSimResult) return [];
        const basePlayer = getBasePlayerData(state.runSnapshot, state.runTargetSlot);
        const priceSettings = getSelectedPriceSettings();
        const participatingHrids = getParticipatingHrids(state.runSnapshot);

        const baselineMetrics = extractJigsSimMetrics(state.baselineSimResult, {
            targetPlayerHrid: state.runTargetHrid,
            participatingHrids,
            priceSettings,
        });
        state.baselineMetrics = baselineMetrics;

        const baseRow = {
            id: "__baseline__",
            label: t("baselineRow", "Baseline (Current)"),
            changes: [],
            roi: computeJigsRowRoi(baselineMetrics, baselineMetrics, null, {
                scope: state.scope,
                isBaseline: true,
            }),
        };

        const candRows = state.completedEntries.map((entry) => {
            const metrics = extractJigsSimMetrics(entry.simResult, {
                targetPlayerHrid: state.runTargetHrid,
                participatingHrids,
                priceSettings,
            });
            const costInfo = calculateCandidateCost(basePlayer, entry.changes, {
                pricingMode: state.pricingMode,
                applySellTax: state.applySellTax,
            });
            return {
                id: entry.id,
                label: entry.label,
                changes: entry.changes,
                costInfo,
                manualCostOverride: entry.manualCostOverride,
                roi: computeJigsRowRoi(metrics, baselineMetrics, costInfo, {
                    manualCostOverride: entry.manualCostOverride,
                    scope: state.scope,
                    basePlayerData: basePlayer,
                    changes: entry.changes,
                }),
            };
        });

        const sortKey = state.sortKey;
        const dir = state.sortDir === "desc" ? -1 : 1;
        const roiNum = (roi) => (roi?.status === "ok" && Number.isFinite(roi.value) ? roi.value : (roi?.status === "free" ? 0 : Infinity));
        const getSortVal = (row) => {
            const r = row.roi;
            switch (sortKey) {
                case "upgrade": return row.label || "";
                case "cost": return Number.isFinite(r.effectiveCost) ? r.effectiveCost : Infinity;
                case "timeToPurchase": return r.timeToPurchaseDays !== null && Number.isFinite(r.timeToPurchaseDays) ? r.timeToPurchaseDays : Infinity;
                case "repayTime": return r.paybackDays !== null && Number.isFinite(r.paybackDays) ? r.paybackDays : Infinity;
                case "dpsChange": return r.deltaDps ?? -Infinity;
                case "percentChange": return r.deltaDpsPct ?? -Infinity;
                case "costPer001Dps": return roiNum(r.costPer001Dps);
                case "profitChange": return r.deltaDailyProfit ?? -Infinity;
                case "percentProfitChange": return r.deltaProfitPct ?? -Infinity;
                case "costPer001Profit": return roiNum(r.costPer001Profit);
                case "expChange": return r.deltaExpPerHour ?? -Infinity;
                case "percentExpChange": return r.deltaExpPct ?? -Infinity;
                case "costPer001Exp": return roiNum(r.costPer001Exp);
                case "ephChange": return r.deltaEph ?? -Infinity;
                case "percentEphChange": return r.deltaEphPct ?? -Infinity;
                case "costPer001Eph": return roiNum(r.costPer001Eph);
                case "dphChange": return r.deltaDph ?? Infinity;
                case "percentDphChange": return r.deltaDphPct ?? Infinity;
                case "costPer001Dph": return roiNum(r.costPer001Dph);
                case "ctimeChange": return r.deltaClearMinutes ?? Infinity;
                case "percentCtimeChange": return r.deltaClearTimePct ?? Infinity;
                case "costPer001ClearTime": return roiNum(r.costPer001ClearTime);
                case "compChange": return r.deltaCompletions ?? -Infinity;
                case "failChange": return r.deltaFailures ?? Infinity;
                case "gdpsChange": return r.deltaGroupDps ?? -Infinity;
                case "percentGdpsChange": return r.deltaGroupDpsPct ?? -Infinity;
                case "costPer001GroupDps": return roiNum(r.costPer001GroupDps);
                case "gexpChange": return r.deltaGroupExp ?? -Infinity;
                case "percentGexpChange": return r.deltaGroupExpPct ?? -Infinity;
                case "costPer001GroupExp": return roiNum(r.costPer001GroupExp);
                case "gdphChange": return r.deltaGroupDph ?? Infinity;
                case "percentGdphChange": return r.deltaGroupDphPct ?? Infinity;
                case "labSuccessChange": return r.deltaLabySuccess ?? -Infinity;
                default: return 0;
            }
        };

        candRows.sort((a, b) => {
            const va = getSortVal(a);
            const vb = getSortVal(b);
            if (typeof va === "string" || typeof vb === "string") {
                return String(va).localeCompare(String(vb)) * dir;
            }
            if (va === vb) return 0;
            if (!Number.isFinite(va) && !Number.isFinite(vb)) return 0;
            if (!Number.isFinite(va)) return 1;
            if (!Number.isFinite(vb)) return -1;
            return (va - vb) * dir;
        });

        return [baseRow, ...candRows];
    };

    const TABLE_COLUMNS = [
        { key: "upgrade", cls: "upgrade-col", label: () => t("colScheme", "Upgrade") },
        { key: "cost", cls: "cost-col", label: () => t("colCost", "Upgrade Cost") },
        // Normal mode
        { key: "timeToPurchase", cls: "normal-mode-col ttp-col", label: () => t("colTtp", "TTP") },
        { key: "repayTime", cls: "normal-mode-col repay-col", label: () => t("colRepay", "Repay") },
        { key: "dpsChange", cls: "normal-mode-col dps-col", label: () => t("colDpsChange", "DPS Δ") },
        { key: "percentChange", cls: "normal-mode-col dps-col", label: () => t("colDpsPct", "% DPS") },
        { key: "costPer001Dps", cls: "normal-mode-col dps-col", label: () => t("colCostDps", "Gold/0.01% DPS") },
        { key: "profitChange", cls: "normal-mode-col profit-col", label: () => t("colProfitChange", "Profit Δ") },
        { key: "percentProfitChange", cls: "normal-mode-col profit-col", label: () => t("colProfitPct", "% Profit") },
        { key: "costPer001Profit", cls: "normal-mode-col profit-col", label: () => t("colCostProfit", "Gold/0.01% Profit") },
        { key: "expChange", cls: "normal-mode-col exp-col", label: () => t("colExpChange", "Exp/h Δ") },
        { key: "percentExpChange", cls: "normal-mode-col exp-col", label: () => t("colExpPct", "% Exp") },
        { key: "costPer001Exp", cls: "normal-mode-col exp-col", label: () => t("colCostExp", "Gold/0.01% Exp") },
        { key: "ephChange", cls: "normal-mode-col eph-col", label: () => t("colEphChange", "EPH Δ") },
        { key: "percentEphChange", cls: "normal-mode-col eph-col", label: () => t("colEphPct", "% EPH") },
        { key: "costPer001Eph", cls: "normal-mode-col eph-col", label: () => t("colCostEph", "Gold/0.01% EPH") },
        { key: "dphChange", cls: "normal-mode-col dph-col", label: () => t("colDphChange", "DPH Δ") },
        { key: "percentDphChange", cls: "normal-mode-col dph-col", label: () => t("colDphPct", "% DPH") },
        { key: "costPer001Dph", cls: "normal-mode-col dph-col", label: () => t("colCostDph", "Gold/-0.01% DPH") },
        // Dungeon mode
        { key: "ctimeChange", cls: "dungeon-mode-col ctime-col", label: () => t("colCtimeChange", "Time Δ") },
        { key: "percentCtimeChange", cls: "dungeon-mode-col ctime-col", label: () => t("colCtimePct", "% Time") },
        { key: "costPer001ClearTime", cls: "dungeon-mode-col ctime-col", label: () => t("colCostCtime", "Gold/-0.01% Time") },
        { key: "compChange", cls: "dungeon-mode-col comp-col", label: () => t("colCompChange", "Success Δ") },
        { key: "failChange", cls: "dungeon-mode-col fail-col", label: () => t("colFailChange", "Fail Δ") },
        { key: "gdpsChange", cls: "dungeon-mode-col gdps-col", label: () => t("colGdpsChange", "GDPS Δ") },
        { key: "percentGdpsChange", cls: "dungeon-mode-col gdps-col", label: () => t("colGdpsPct", "% GDPS") },
        { key: "costPer001GroupDps", cls: "dungeon-mode-col gdps-col", label: () => t("colCostGdps", "Gold/0.01% GDPS") },
        { key: "gexpChange", cls: "dungeon-mode-col gexp-col", label: () => t("colGexpChange", "GEXP Δ") },
        { key: "percentGexpChange", cls: "dungeon-mode-col gexp-col", label: () => t("colGexpPct", "% GEXP") },
        { key: "costPer001GroupExp", cls: "dungeon-mode-col gexp-col", label: () => t("colCostGexp", "Gold/0.01% GEXP") },
        { key: "gdphChange", cls: "dungeon-mode-col gdph-col", label: () => t("colGdphChange", "GDPH Δ") },
        { key: "percentGdphChange", cls: "dungeon-mode-col gdph-col", label: () => t("colGdphPct", "% GDPH") },
        // Lab mode
        { key: "dpsChange", cls: "lab-mode-col dps-col", label: () => t("colDpsChange", "DPS Δ") },
        { key: "percentChange", cls: "lab-mode-col dps-col", label: () => t("colDpsPct", "% DPS") },
        { key: "costPer001Dps", cls: "lab-mode-col dps-col", label: () => t("colCostDps", "Gold/0.01% DPS") },
        { key: "expChange", cls: "lab-mode-col exp-col", label: () => t("colExpChange", "Exp/h Δ") },
        { key: "percentExpChange", cls: "lab-mode-col exp-col", label: () => t("colExpPct", "% Exp") },
        { key: "costPer001Exp", cls: "lab-mode-col exp-col", label: () => t("colCostExp", "Gold/0.01% Exp") },
        { key: "ephChange", cls: "lab-mode-col eph-col", label: () => t("colEphChange", "EPH Δ") },
        { key: "percentEphChange", cls: "lab-mode-col eph-col", label: () => t("colEphPct", "% EPH") },
        { key: "costPer001Eph", cls: "lab-mode-col eph-col", label: () => t("colCostEph", "Gold/0.01% EPH") },
        { key: "dphChange", cls: "lab-mode-col dph-col", label: () => t("colDphChange", "DPH Δ") },
        { key: "percentDphChange", cls: "lab-mode-col dph-col", label: () => t("colDphPct", "% DPH") },
        { key: "labSuccessChange", cls: "lab-mode-col labSuccess-col", label: () => t("colLabSuccess", "Success Δ") },
        { key: null, cls: "action-col jigs-no-sort", label: () => t("colAction", "Action") },
    ];

    const renderResultsHeader = () => {
        if (!elResultsHead) return;
        const tr = document.createElement("tr");
        for (const col of TABLE_COLUMNS) {
            const th = document.createElement("th");
            th.className = col.cls;
            th.textContent = col.label();
            if (col.key) {
                th.dataset.sortKey = col.key;
                if (state.sortKey === col.key) {
                    th.classList.add(state.sortDir === "desc" ? "sorted-desc" : "sorted-asc");
                }
                th.addEventListener("click", () => {
                    if (state.sortKey === col.key) {
                        state.sortDir = state.sortDir === "asc" ? "desc" : "asc";
                    } else {
                        state.sortKey = col.key;
                        const descDefault = col.key.endsWith("Change") && col.key !== "dphChange" && col.key !== "ctimeChange" && col.key !== "failChange" && col.key !== "gdphChange";
                        state.sortDir = descDefault ? "desc" : "asc";
                    }
                    renderResults();
                });
            }
            tr.appendChild(th);
        }
        elResultsHead.replaceChildren(tr);
    };

    const renderResults = () => {
        updateBaselineBox();
        renderResultsHeader();
        if (!elResultsBody) return;
        const rows = getComputedRows();
        if (btnExportCsv) btnExportCsv.disabled = rows.length === 0;

        elResultsBody.replaceChildren();
        if (rows.length === 0) {
            const tr = document.createElement("tr");
            const td = document.createElement("td");
            td.colSpan = TABLE_COLUMNS.length;
            td.style.textAlign = "center";
            td.className = "text-secondary py-3";
            td.textContent = t("noResults", "No results yet.");
            tr.appendChild(td);
            elResultsBody.appendChild(tr);
            return;
        }

        const highlights = computeColumnHighlights(rows);
        const hlCls = (key, id) => {
            const h = highlights[key];
            if (!h) return "";
            if (h.bestIds.has(id)) return "best-upgrade";
            if (h.worstIds.has(id)) return "worst-upgrade";
            return "";
        };
        const addCell = (tr, cls, html, isHtml = true) => {
            const td = document.createElement("td");
            if (cls) td.className = cls;
            if (isHtml) td.innerHTML = html;
            else td.textContent = html;
            tr.appendChild(td);
            return td;
        };

        for (const row of rows) {
            const r = row.roi;
            const tr = document.createElement("tr");
            if (r.isBaseline) tr.className = "jigs-baseline-row";

            // Upgrade
            const tdName = document.createElement("td");
            tdName.className = "upgrade-col";
            const nameDiv = document.createElement("div");
            nameDiv.textContent = row.label;
            tdName.appendChild(nameDiv);
            if (!r.isBaseline) {
                const sub = [];
                if (r.totalBooks > 0) sub.push(`${r.totalBooks}${t("booksUnit", " books")}`);
                if (r.timeToLevelHours !== null && Number.isFinite(r.timeToLevelHours)) {
                    sub.push(t("ttlHint", `~${r.timeToLevelHours.toFixed(1)}h`, { hours: r.timeToLevelHours.toFixed(1) }));
                }
                if (sub.length) {
                    const subDiv = document.createElement("div");
                    subDiv.style.fontSize = "0.7rem";
                    subDiv.style.color = "#9ec5fe";
                    subDiv.textContent = sub.join(" · ");
                    tdName.appendChild(subDiv);
                }
            }
            tr.appendChild(tdName);

            // Cost (editable k/m/b shorthand!)
            const tdCost = document.createElement("td");
            tdCost.className = "cost-col";
            if (r.isBaseline) {
                tdCost.textContent = "—";
            } else {
                const input = document.createElement("input");
                input.type = "text";
                input.className = "jigs-result-cost-input";
                input.value = r.hasCostOverride
                    ? formatGoldShort(r.effectiveCost)
                    : (r.missingPrice ? "" : formatGoldShort(r.effectiveCost));
                input.placeholder = r.missingPrice ? t("missingPriceLabel", "No Price") : "";
                input.title = Number.isFinite(r.effectiveCost) ? r.effectiveCost.toLocaleString("en-US") : "";
                input.addEventListener("change", () => {
                    const entry = state.completedEntries.find((e) => e.id === row.id);
                    if (!entry) return;
                    const raw = input.value.trim();
                    if (!raw) {
                        entry.manualCostOverride = null;
                    } else {
                        const parsed = parseGoldInput(raw);
                        if (parsed !== null) entry.manualCostOverride = parsed;
                    }
                    const qItem = state.queue.find((q) => q.id === row.id);
                    if (qItem) qItem.manualCostOverride = entry.manualCostOverride;
                    saveSettings(state);
                    renderQueue();
                    renderResults();
                });
                tdCost.appendChild(input);
            }
            tr.appendChild(tdCost);

            // Normal mode cells
            addCell(tr, `normal-mode-col ttp-col ${hlCls("timeToPurchaseDays", row.id)}`, r.isBaseline ? "—" : formatDays(r.timeToPurchaseDays), false);
            addCell(tr, `normal-mode-col repay-col ${hlCls("paybackDays", row.id)}`, r.isBaseline ? "—" : formatDays(r.paybackDays), false);
            addCell(tr, `normal-mode-col dps-col ${r.isBaseline ? "" : signedCls(r.deltaDps)}`, r.isBaseline ? (Math.abs(r.dps) < 10 ? r.dps.toFixed(2) : Math.round(r.dps).toLocaleString("en-US")) : formatSignedNumber(r.deltaDps, Math.abs(r.deltaDps) < 10 ? 2 : 0), false);
            addCell(tr, `normal-mode-col dps-col ${r.isBaseline ? "" : signedCls(r.deltaDpsPct)}`, r.isBaseline ? "—" : formatSignedPct(r.deltaDpsPct), false);
            addCell(tr, `normal-mode-col dps-col ${hlCls("costPer001Dps", row.id)}`, formatRoiHtml(r.costPer001Dps));
            addCell(tr, `normal-mode-col profit-col ${r.isBaseline ? "" : signedCls(r.deltaDailyProfit)}`, r.isBaseline ? formatGoldShort(r.dailyAfterTaxProfit) : formatSignedNumber(r.deltaDailyProfit, 0, true), false);
            addCell(tr, `normal-mode-col profit-col ${r.isBaseline ? "" : signedCls(r.deltaProfitPct)}`, r.isBaseline ? "—" : formatSignedPct(r.deltaProfitPct), false);
            addCell(tr, `normal-mode-col profit-col ${hlCls("costPer001Profit", row.id)}`, formatRoiHtml(r.costPer001Profit));
            addCell(tr, `normal-mode-col exp-col ${r.isBaseline ? "" : signedCls(r.deltaExpPerHour)}`, r.isBaseline ? formatGoldShort(r.expPerHour) : formatSignedNumber(r.deltaExpPerHour, 0, true), false);
            addCell(tr, `normal-mode-col exp-col ${r.isBaseline ? "" : signedCls(r.deltaExpPct)}`, r.isBaseline ? "—" : formatSignedPct(r.deltaExpPct), false);
            addCell(tr, `normal-mode-col exp-col ${hlCls("costPer001Exp", row.id)}`, formatRoiHtml(r.costPer001Exp));
            addCell(tr, `normal-mode-col eph-col ${r.isBaseline ? "" : signedCls(r.deltaEph)}`, r.isBaseline ? r.eph.toFixed(2) : formatSignedNumber(r.deltaEph, 2), false);
            addCell(tr, `normal-mode-col eph-col ${r.isBaseline ? "" : signedCls(r.deltaEphPct)}`, r.isBaseline ? "—" : formatSignedPct(r.deltaEphPct), false);
            addCell(tr, `normal-mode-col eph-col ${hlCls("costPer001Eph", row.id)}`, formatRoiHtml(r.costPer001Eph));
            addCell(tr, `normal-mode-col dph-col ${r.isBaseline ? "" : signedCls(r.deltaDph, true)}`, r.isBaseline ? r.dph.toFixed(2) : formatSignedNumber(r.deltaDph, 2), false);
            addCell(tr, `normal-mode-col dph-col ${r.isBaseline ? "" : signedCls(r.deltaDphPct, true)}`, r.isBaseline ? "—" : formatSignedPct(r.deltaDphPct), false);
            addCell(tr, `normal-mode-col dph-col ${hlCls("costPer001Dph", row.id)}`, formatRoiHtml(r.costPer001Dph));

            // Dungeon mode cells
            addCell(tr, `dungeon-mode-col ctime-col ${r.isBaseline ? "" : signedCls(r.deltaClearMinutes, true)}`, r.isBaseline ? (r.avgClearMinutes !== null ? `${r.avgClearMinutes.toFixed(2)}m` : "—") : (r.deltaClearMinutes !== null ? `${formatSignedNumber(r.deltaClearMinutes, 2)}m` : "—"), false);
            addCell(tr, `dungeon-mode-col ctime-col ${r.isBaseline ? "" : signedCls(r.deltaClearTimePct, true)}`, r.isBaseline ? "—" : formatSignedPct(r.deltaClearTimePct), false);
            addCell(tr, `dungeon-mode-col ctime-col ${hlCls("costPer001ClearTime", row.id)}`, formatRoiHtml(r.costPer001ClearTime));
            addCell(tr, `dungeon-mode-col comp-col ${r.isBaseline ? "" : signedCls(r.deltaCompletions)}`, r.isBaseline ? String(r.dungeonsCompleted) : formatSignedNumber(r.deltaCompletions, 0), false);
            addCell(tr, `dungeon-mode-col fail-col ${r.isBaseline ? "" : signedCls(r.deltaFailures, true)}`, r.isBaseline ? String(r.dungeonsFailed) : formatSignedNumber(r.deltaFailures, 0), false);
            addCell(tr, `dungeon-mode-col gdps-col ${r.isBaseline ? "" : signedCls(r.deltaGroupDps)}`, r.isBaseline ? Math.round(r.groupDps).toLocaleString("en-US") : formatSignedNumber(r.deltaGroupDps, 0), false);
            addCell(tr, `dungeon-mode-col gdps-col ${r.isBaseline ? "" : signedCls(r.deltaGroupDpsPct)}`, r.isBaseline ? "—" : formatSignedPct(r.deltaGroupDpsPct), false);
            addCell(tr, `dungeon-mode-col gdps-col ${hlCls("costPer001GroupDps", row.id)}`, formatRoiHtml(r.costPer001GroupDps));
            addCell(tr, `dungeon-mode-col gexp-col ${r.isBaseline ? "" : signedCls(r.deltaGroupExp)}`, r.isBaseline ? formatGoldShort(r.groupExpPerHour) : formatSignedNumber(r.deltaGroupExp, 0, true), false);
            addCell(tr, `dungeon-mode-col gexp-col ${r.isBaseline ? "" : signedCls(r.deltaGroupExpPct)}`, r.isBaseline ? "—" : formatSignedPct(r.deltaGroupExpPct), false);
            addCell(tr, `dungeon-mode-col gexp-col ${hlCls("costPer001GroupExp", row.id)}`, formatRoiHtml(r.costPer001GroupExp));
            addCell(tr, `dungeon-mode-col gdph-col ${r.isBaseline ? "" : signedCls(r.deltaGroupDph, true)}`, r.isBaseline ? r.groupDph.toFixed(2) : formatSignedNumber(r.deltaGroupDph, 2), false);
            addCell(tr, `dungeon-mode-col gdph-col ${r.isBaseline ? "" : signedCls(r.deltaGroupDphPct, true)}`, r.isBaseline ? "—" : formatSignedPct(r.deltaGroupDphPct), false);

            // Lab mode cells
            addCell(tr, `lab-mode-col dps-col ${r.isBaseline ? "" : signedCls(r.deltaDps)}`, r.isBaseline ? (Math.abs(r.dps) < 10 ? r.dps.toFixed(2) : Math.round(r.dps).toLocaleString("en-US")) : formatSignedNumber(r.deltaDps, Math.abs(r.deltaDps) < 10 ? 2 : 0), false);
            addCell(tr, `lab-mode-col dps-col ${r.isBaseline ? "" : signedCls(r.deltaDpsPct)}`, r.isBaseline ? "—" : formatSignedPct(r.deltaDpsPct), false);
            addCell(tr, `lab-mode-col dps-col ${hlCls("costPer001Dps", row.id)}`, formatRoiHtml(r.costPer001Dps));
            addCell(tr, `lab-mode-col exp-col ${r.isBaseline ? "" : signedCls(r.deltaExpPerHour)}`, r.isBaseline ? formatGoldShort(r.expPerHour) : formatSignedNumber(r.deltaExpPerHour, 0, true), false);
            addCell(tr, `lab-mode-col exp-col ${r.isBaseline ? "" : signedCls(r.deltaExpPct)}`, r.isBaseline ? "—" : formatSignedPct(r.deltaExpPct), false);
            addCell(tr, `lab-mode-col exp-col ${hlCls("costPer001Exp", row.id)}`, formatRoiHtml(r.costPer001Exp));
            addCell(tr, `lab-mode-col eph-col ${r.isBaseline ? "" : signedCls(r.deltaEph)}`, r.isBaseline ? r.eph.toFixed(2) : formatSignedNumber(r.deltaEph, 2), false);
            addCell(tr, `lab-mode-col eph-col ${r.isBaseline ? "" : signedCls(r.deltaEphPct)}`, r.isBaseline ? "—" : formatSignedPct(r.deltaEphPct), false);
            addCell(tr, `lab-mode-col eph-col ${hlCls("costPer001Eph", row.id)}`, formatRoiHtml(r.costPer001Eph));
            addCell(tr, `lab-mode-col dph-col ${r.isBaseline ? "" : signedCls(r.deltaDph, true)}`, r.isBaseline ? r.dph.toFixed(2) : formatSignedNumber(r.deltaDph, 2), false);
            addCell(tr, `lab-mode-col dph-col ${r.isBaseline ? "" : signedCls(r.deltaDphPct, true)}`, r.isBaseline ? "—" : formatSignedPct(r.deltaDphPct), false);
            addCell(tr, `lab-mode-col labSuccess-col ${r.isBaseline ? "" : signedCls(r.deltaLabySuccess)}`, r.isBaseline ? `${r.successRate.toFixed(1)}%` : `${formatSignedNumber(r.deltaLabySuccess, 1)}%`, false);

            // Apply button
            const tdAct = document.createElement("td");
            tdAct.className = "action-col";
            tdAct.style.textAlign = "center";
            if (!r.isBaseline && typeof applyPatchToSlot === "function") {
                const btn = document.createElement("button");
                btn.type = "button";
                btn.className = "jigs-apply-btn";
                btn.textContent = t("applyBtn", "Apply");
                btn.disabled = state.running;
                btn.addEventListener("click", () => {
                    const ok = applyPatchToSlot(state.runTargetSlot, row.changes);
                    if (ok) {
                        state.lastUndoAvailable = true;
                        state.snapshot = getCurrentSnapshot();
                        syncControlsToState();
                        buildSheetUI();
                        toast(t("appliedNotice", `Applied "${row.label}" to Player ${state.runTargetSlot}.`, {
                            label: row.label,
                            player: `Player ${state.runTargetSlot}`,
                        }), "success");
                    }
                });
                tdAct.appendChild(btn);
            } else {
                tdAct.textContent = "—";
            }
            tr.appendChild(tdAct);

            elResultsBody.appendChild(tr);
        }
    };

    const setRunningUi = (running) => {
        state.running = running;
        if (btnStart) {
            btnStart.disabled = running;
            btnStart.classList.toggle("d-none", running);
        }
        if (btnStop) btnStop.classList.toggle("d-none", !running);
        if (btnUpdateBaseline) btnUpdateBaseline.disabled = running;
        if (btnSyncSetup) btnSyncSetup.disabled = running;
        if (btnAddToQueue) btnAddToQueue.disabled = running;
        if (btnAddCombo) btnAddCombo.disabled = running;
        if (btnResetInputs) btnResetInputs.disabled = running;
        if (btnClearQueue) btnClearQueue.disabled = running;
        if (elProgressWrap) elProgressWrap.classList.toggle("d-none", !running);
        modalEl.querySelectorAll("[data-jigs-preset]").forEach((btn) => { btn.disabled = running; });
        renderQueue();
    };

    const stopBatch = () => {
        if (state.pool) {
            state.pool.abort();
            state.pool = null;
        }
        if (state.running) {
            setRunningUi(false);
            if (elStatusText) elStatusText.textContent = t("statusStopped", "Stopped.");
            renderResults();
        }
    };

    const executeBaselineOnly = async (pool, snap, targetSlot, seeds) => {
        const targetHrid = `player${targetSlot}`;
        const tasks = seeds.map((seed) => ({
            workerMessage: buildWorkerMessage(snap, targetHrid, [], state.durationHours, seed),
        }));
        const results = await pool.runBatch(tasks);
        if (pool.isAborted()) return false;
        const merged = mergeSimResults(results, { seeds, runs: seeds.length, fixedSeed: state.useFixedSeed });
        state.runSnapshot = structuredClone(snap);
        state.runTargetSlot = targetSlot;
        state.runTargetHrid = targetHrid;
        state.runBaselineKey = getBaselineRunKey(snap, targetSlot);
        state.baselineSimResult = merged;
        state.baselineMetrics = extractJigsSimMetrics(merged, {
            targetPlayerHrid: targetHrid,
            participatingHrids: getParticipatingHrids(snap),
            priceSettings: getSelectedPriceSettings(),
        });
        return true;
    };

    const updateBaselineAction = async () => {
        if (state.running) return;
        readControlsIntoState();
        const snap = getCurrentSnapshot();
        if (!snap?.players?.length) return;
        state.snapshot = snap;
        updateContextBadges();

        const targetSlot = getSelectedTargetSlot();
        const seeds = resolveRunSeeds({
            runs: state.runCount,
            useFixedSeed: state.useFixedSeed,
            baseSeed: state.baseSeed,
        });
        const startTime = performance.now();
        const pool = createPersistentSimulationWorkerPool({
            poolSize: getSavedWorkerCount(navigator.hardwareConcurrency),
            createWorker: () => new Worker(new URL("rust-worker.js", window.location.href)),
            onTaskProgress: (done, total) => {
                if (elProgressBar) elProgressBar.style.width = `${total > 0 ? Math.round((done / total) * 100) : 0}%`;
                if (elStatusText) elStatusText.textContent = t("statusBaseline", `Simulating Baseline (${done}/${total})...`, { done, total });
            },
        });
        state.pool = pool;
        setRunningUi(true);
        if (elProgressBar) elProgressBar.style.width = "0%";
        try {
            const ok = await executeBaselineOnly(pool, snap, targetSlot, seeds);
            if (ok && !pool.isAborted()) {
                const elapsed = ((performance.now() - startTime) / 1000).toFixed(1);
                const seedText = seeds.length > 3 ? `${seeds[0]}..${seeds[seeds.length - 1]}` : seeds.join(",");
                if (elStatusText) elStatusText.textContent = t("statusBaselineDone", `Baseline updated (${elapsed}s)`, { elapsed, seeds: seedText });
                renderResults();
            }
        } catch (err) {
            if (!pool.isAborted() && elStatusText) {
                elStatusText.textContent = t("statusError", `Error: ${err?.message || err}`, { error: err?.message || String(err) });
            }
        } finally {
            pool.terminateAll();
            if (state.pool === pool) state.pool = null;
            setRunningUi(false);
        }
    };

    const runBatch = async () => {
        if (state.running) return;
        readControlsIntoState();
        const snap = getCurrentSnapshot();
        if (!snap?.players?.length) return;
        if (state.queue.length === 0) {
            toast(t("queueEmpty", "Queue is empty."), "warning");
            return;
        }

        state.snapshot = snap;
        updateContextBadges();
        const targetSlot = getSelectedTargetSlot();
        const targetHrid = `player${targetSlot}`;
        const runKey = getBaselineRunKey(snap, targetSlot);
        const reuseBaseline = Boolean(state.baselineSimResult && state.runBaselineKey === runKey && state.useFixedSeed);

        const seeds = resolveRunSeeds({
            runs: state.runCount,
            useFixedSeed: state.useFixedSeed,
            baseSeed: state.baseSeed,
        });
        if (!reuseBaseline) {
            state.baselineSimResult = null;
            state.baselineMetrics = null;
        }
        state.completedEntries = [];
        state.runSnapshot = structuredClone(snap);
        state.runTargetSlot = targetSlot;
        state.runTargetHrid = targetHrid;

        const startTime = performance.now();
        const totalWork = ((reuseBaseline ? 0 : 1) + state.queue.length) * seeds.length;
        let finishedWork = 0;

        const pool = createPersistentSimulationWorkerPool({
            poolSize: getSavedWorkerCount(navigator.hardwareConcurrency),
            createWorker: () => new Worker(new URL("rust-worker.js", window.location.href)),
            onTaskProgress: () => {
                // overall progress updated per candidate batch below
            },
        });
        state.pool = pool;
        setRunningUi(true);
        if (elProgressBar) elProgressBar.style.width = "0%";
        renderResults();

        const setProgress = (msg) => {
            if (elProgressBar) elProgressBar.style.width = `${totalWork > 0 ? Math.round((finishedWork / totalWork) * 100) : 0}%`;
            if (elStatusText) elStatusText.textContent = msg;
        };

        try {
            if (!reuseBaseline) {
                setProgress(t("statusBaseline", `Simulating Baseline (0/${seeds.length})...`, { done: 0, total: seeds.length }));
                const ok = await executeBaselineOnly(pool, snap, targetSlot, seeds);
                if (!ok || pool.isAborted()) return;
                finishedWork += seeds.length;
                renderResults();
            }

            for (let i = 0; i < state.queue.length; i++) {
                if (pool.isAborted()) break;
                const cand = state.queue[i];
                const elapsed = ((performance.now() - startTime) / 1000).toFixed(1);
                setProgress(t("statusRunning", `Simulating ${i + 1}/${state.queue.length}: ${cand.label} (${elapsed}s)...`, {
                    done: i + 1,
                    total: state.queue.length,
                    label: cand.label,
                    elapsed,
                }));
                const tasks = seeds.map((seed) => ({
                    workerMessage: buildWorkerMessage(state.runSnapshot, state.runTargetHrid, cand.changes, state.durationHours, seed),
                }));
                const results = await pool.runBatch(tasks);
                if (pool.isAborted()) break;
                finishedWork += seeds.length;
                const merged = mergeSimResults(results, { seeds, runs: seeds.length, fixedSeed: state.useFixedSeed });
                state.completedEntries.push({
                    id: cand.id,
                    label: cand.label,
                    changes: structuredClone(cand.changes),
                    simResult: merged,
                    manualCostOverride: cand.manualCostOverride ?? null,
                });
                renderResults();
            }

            if (!pool.isAborted()) {
                const elapsed = ((performance.now() - startTime) / 1000).toFixed(1);
                const seedText = seeds.length > 3 ? `${seeds[0]}..${seeds[seeds.length - 1]}` : seeds.join(",");
                setProgress(t("statusDone", `Done: ${state.completedEntries.length} candidates in ${elapsed}s`, {
                    count: state.completedEntries.length,
                    elapsed,
                    seeds: seedText,
                }));
            }
        } catch (err) {
            if (!pool.isAborted() && elStatusText) {
                elStatusText.textContent = t("statusError", `Error: ${err?.message || err}`, { error: err?.message || String(err) });
            }
        } finally {
            pool.terminateAll();
            if (state.pool === pool) state.pool = null;
            setRunningUi(false);
            renderResults();
        }
    };

    // Wire events
    btnToggleAllSections?.addEventListener("click", () => {
        const list = [...modalEl.querySelectorAll("#jigs-inputs-container details")];
        const anyOpen = list.some((d) => d.open);
        for (const d of list) d.open = !anyOpen;
    });

    btnQueueToggle?.addEventListener("click", () => {
        const collapsed = elQueuePanel?.classList.toggle("jigs-collapsed");
        btnQueueToggle.textContent = collapsed ? "+" : "-";
    });

    btnSyncSetup?.addEventListener("click", () => {
        state.snapshot = getCurrentSnapshot();
        updateContextBadges();
        populateTargetPlayers();
        buildSheetUI();
        renderQueue();
        if (elStatusText) elStatusText.textContent = t("statusSynced", "Synced from active simulator setup.");
    });

    selTargetPlayer?.addEventListener("change", () => {
        buildSheetUI();
        renderQueue();
    });

    btnAddToQueue?.addEventListener("click", () => enqueueFromSheet(false));
    btnAddCombo?.addEventListener("click", () => enqueueFromSheet(true));
    btnResetInputs?.addEventListener("click", resetSheetInputs);
    btnUpdateBaseline?.addEventListener("click", updateBaselineAction);
    btnStart?.addEventListener("click", runBatch);
    btnStop?.addEventListener("click", stopBatch);

    btnClearQueue?.addEventListener("click", () => {
        state.queue = [];
        saveSettings(state);
        renderQueue();
    });

    btnClearResults?.addEventListener("click", () => {
        state.baselineSimResult = null;
        state.baselineMetrics = null;
        state.completedEntries = [];
        state.runBaselineKey = "";
        renderResults();
    });

    btnWrap?.addEventListener("click", () => {
        state.wrapText = !state.wrapText;
        syncControlsToState();
        saveSettings(state);
    });

    modalEl.querySelectorAll(".jigs-col-toggle").forEach((cb) => {
        cb.addEventListener("change", () => {
            const col = cb.dataset.col;
            if (!col) return;
            if (cb.checked) state.hiddenCols.delete(col);
            else state.hiddenCols.add(col);
            elResultsTable?.classList.toggle(`hide-${col}`, !cb.checked);
            saveSettings(state);
        });
    });

    modalEl.querySelectorAll("[data-jigs-preset]").forEach((btn) => {
        btn.addEventListener("click", () => {
            const basePlayer = getBasePlayerData();
            if (!basePlayer) return;
            const cands = generatePresetCandidates(basePlayer, btn.dataset.jigsPreset, {
                getItemName,
                getAbilityName,
                getHouseRoomName,
                getSkillName: getSkillLabel,
                getShrineName: getShrineLabel,
                makeId: makeCandidateId,
            });
            addCandidatesToQueue(cands);
        });
    });

    btnExportQueue?.addEventListener("click", () => {
        downloadTextFile("jigs-queue.json", JSON.stringify({ version: 1, queue: state.queue }, null, 2), "application/json;charset=utf-8");
        toast(t("queueExported", "Queue JSON exported."), "success");
    });

    btnImportQueue?.addEventListener("click", () => inpImportQueueFile?.click());
    inpImportQueueFile?.addEventListener("change", async () => {
        const file = inpImportQueueFile.files?.[0];
        inpImportQueueFile.value = "";
        if (!file) return;
        try {
            const parsed = JSON.parse(await file.text());
            if (!Array.isArray(parsed?.queue)) throw new Error("Invalid queue");
            const added = addCandidatesToQueue(parsed.queue.map((item) => ({
                id: item.id || makeCandidateId("imp"),
                label: item.label || "",
                changes: Array.isArray(item.changes) ? item.changes : [],
                manualCostOverride: item.manualCostOverride ?? null,
            })));
            toast(t("queueImported", `Imported ${added} candidates.`, { count: added }), "success");
        } catch {
            toast(t("queueImportError", "Invalid queue JSON."), "danger");
        }
    });

    btnExportCsv?.addEventListener("click", () => {
        const rows = getComputedRows();
        if (!rows.length) return;
        const mode = getActiveMode(state.runSnapshot || state.snapshot);
        const csv = buildJigsCsv(rows, {
            isDungeon: mode === "dungeon",
            isLabyrinth: mode === "lab",
            scope: state.scope,
        });
        downloadTextFile(`jigs-results-${Date.now()}.csv`, csv, "text/csv;charset=utf-8");
    });

    btnUndoApply?.addEventListener("click", () => {
        if (typeof undoLastPatch !== "function") return;
        const slot = undoLastPatch();
        if (slot) {
            state.lastUndoAvailable = false;
            state.snapshot = getCurrentSnapshot();
            syncControlsToState();
            buildSheetUI();
            toast(t("undoneNotice", `Undid last apply (Player ${slot}).`, { player: `Player ${slot}` }), "info");
        }
    });

    btnRefreshPrices?.addEventListener("click", async () => {
        if (typeof fetchMarketPrices !== "function") return;
        btnRefreshPrices.disabled = true;
        try {
            await fetchMarketPrices();
        } finally {
            btnRefreshPrices.disabled = false;
            updatePriceBadge();
            for (const ref of equipRowRefs.values()) {
                updateEquipRowMarketDots(ref);
                updateEquipRowPriceField(ref);
            }
            for (const ref of abilityRowRefs) updateAbilityPriceDisplay(ref);
            renderQueue();
            renderResults();
        }
    });

    for (const el of [selPricingMode, cbSellTax, selScope, inpDuration, inpRunCount, cbFixedSeed, inpBaseSeed]) {
        el?.addEventListener("change", () => {
            readControlsIntoState();
            renderQueue();
            renderResults();
        });
    }

    onPricesUpdated(() => {
        updatePriceBadge();
        for (const ref of equipRowRefs.values()) {
            updateEquipRowMarketDots(ref);
            updateEquipRowPriceField(ref);
        }
        for (const ref of abilityRowRefs) updateAbilityPriceDisplay(ref);
        renderQueue();
        if (state.baselineSimResult) renderResults();
    });

    modalEl.addEventListener("show.bs.modal", () => {
        state.snapshot = getCurrentSnapshot();
        populateWorkersSelect();
        syncControlsToState();
        updateContextBadges();
        populateTargetPlayers();
        buildSheetUI();
        renderQueue();
        renderResults();
        if (!state.running && elStatusText && !state.baselineSimResult) {
            elStatusText.textContent = t("statusReady", "Ready.");
        }
    });

    modalEl.addEventListener("hidden.bs.modal", () => {
        if (state.running) stopBatch();
    });

    populateWorkersSelect();
    syncControlsToState();
    updatePriceBadge();

    return {
        getState: () => state,
        addCandidatesToQueue,
        renderResults,
        runBatch,
        stopBatch,
    };
}
