import abilityDetailMap from "./combatsimulator/data/abilityDetailMap.json";
import itemDetailMap from "./combatsimulator/data/itemDetailMap.json";
import combatTriggerConditionDetailMap from "./combatsimulator/data/combatTriggerConditionDetailMap.json";
import combatTriggerComparatorDetailMap from "./combatsimulator/data/combatTriggerComparatorDetailMap.json";
import { normalizeSimulationRequest } from "./rustSimulationInput.js";
import {
    ONE_HOUR_NS,
    HP_GRID_MAX,
    HP_GRID_MIN,
    HP_GRID_VALUES,
    enumerateHpTriggerCoordinates,
    buildSingleCoordinateCandidates,
    applyCoordinateValues,
    buildPartyFingerprint,
    computeMetrics,
    compareMetrics,
    dependencyTargetLabel,
    buildTriggerChangeRows,
    formatTriggerChangesReport,
} from "./triggerOptimizerCore.js";
import { buildParamSpecs } from "./triggerSearchCore.js";
import {
    getDefaultWorkerCount,
    getMaxWorkerCount,
    getSavedWorkerCount,
    normalizeWorkerCount,
    saveWorkerCount,
} from "./simulationWorkerPool.js";

function localizeName(i18nPrefix, hrid, fallback) {
    const key = i18nPrefix + hrid;
    if (globalThis.i18next?.exists?.(key)) {
        return globalThis.i18next.t(key);
    }
    return fallback || hrid;
}

function partyT(key, fallback, params) {
    const fullKey = "common:partyTriggerOptimizer." + key;
    if (globalThis.i18next?.exists?.(fullKey)) {
        try {
            return globalThis.i18next.t(fullKey, params);
        } catch {
            return globalThis.i18next.t(fullKey);
        }
    }
    let out = fallback ?? key;
    if (params) {
        for (const [k, v] of Object.entries(params)) {
            out = out.replaceAll(`{{${k}}}`, String(v));
        }
    }
    return out;
}

function fmtNumber(value, digits = 2) {
    if (value === null || value === undefined || !Number.isFinite(Number(value))) return "--";
    return Number(value).toFixed(digits);
}

function fmtDelta(value, digits = 2) {
    if (value === null || value === undefined || !Number.isFinite(Number(value))) return "--";
    const n = Number(value);
    const sign = n > 0 ? "+" : "";
    return sign + n.toFixed(digits);
}

function makeEl(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
}

function parsePlayerNumber(hrid) {
    const m = /^player([1-5])$/.exec(String(hrid || ""));
    return m ? Number(m[1]) : null;
}

/**
 * Initialize the Party Trigger Optimizer modal module.
 * Keeps the existing DOM ids, export name and window.MWIPartyTriggerOptimizer API.
 */
export function initPartyTriggerOptimizer({ getSnapshot, applyTriggerPatch, undoTriggerPatch } = {}) {
    const modalEl = document.getElementById("partyTriggerOptimizerModal");
    if (!modalEl) return;
    if (modalEl.dataset.partyTriggerOptimizerInit === "1") return;
    modalEl.dataset.partyTriggerOptimizerInit = "1";

    const membersListEl = document.getElementById("partyTriggerOptMembersList");
    const rulesBodyEl = document.getElementById("partyTriggerOptRulesBody");
    const noticeEl = document.getElementById("partyTriggerOptNotice");
    const issuesEl = document.getElementById("partyTriggerOptIssues");
    const exportBoxEl = document.getElementById("partyTriggerOptExportBox");
    const exportTextareaEl = document.getElementById("partyTriggerOptExportTextarea");
    const exportBtn = document.getElementById("partyTriggerOptBtnExportSnapshot");
    const durationEl = document.getElementById("partyTriggerOptDurationHours");
    const budgetEl = document.getElementById("partyTriggerOptBudgetMinutes");
    const seedEl = document.getElementById("partyTriggerOptSeed");
    const workersEl = document.getElementById("partyTriggerOptWorkers");
    const dualRoundEl = document.getElementById("partyTriggerOptDualRound");

    let knownMaxThreads = Math.min(16, getMaxWorkerCount(navigator.hardwareConcurrency));
    const populateWorkerSelect = (maxOverride) => {
        if (!workersEl) return;
        const max = Math.max(1, Math.min(16, Math.floor(Number(maxOverride) || knownMaxThreads)));
        knownMaxThreads = max;
        const defaultCount = getDefaultWorkerCount(max);
        const current = normalizeWorkerCount(getSavedWorkerCount(navigator.hardwareConcurrency), max);
        const defaultTag = globalThis.i18next?.exists?.("common:controls.defaultTag")
            ? globalThis.i18next.t("common:controls.defaultTag")
            : "默认";
        workersEl.replaceChildren();
        for (let i = 1; i <= max; i++) {
            const opt = document.createElement("option");
            opt.value = String(i);
            opt.textContent = i === defaultCount ? `${i} (${defaultTag})` : String(i);
            workersEl.appendChild(opt);
        }
        workersEl.value = String(current);
    };
    populateWorkerSelect();
    workersEl?.addEventListener("change", () => {
        const count = saveWorkerCount(workersEl.value, knownMaxThreads);
        workersEl.value = String(count);
        window.dispatchEvent(new CustomEvent("mwi-worker-count-changed", { detail: { count } }));
    });
    window.addEventListener("mwi-worker-count-changed", (ev) => {
        if (!workersEl) return;
        const next = ev?.detail?.count;
        if (next !== undefined && String(workersEl.value) !== String(next)) {
            workersEl.value = String(normalizeWorkerCount(next, knownMaxThreads));
        }
    });
    const engineInfoEl = document.getElementById("partyTriggerOptEngineInfo");
    const rosterLineEl = document.getElementById("partyTriggerOptRosterLine");
    const phaseEl = document.getElementById("partyTriggerOptPhase");
    const remainingEl = document.getElementById("partyTriggerOptRemaining");
    const actualEngineEl = document.getElementById("partyTriggerOptActualEngine");
    const validCandidatesEl = document.getElementById("partyTriggerOptValidCandidates");
    const totalCandidatesEl = document.getElementById("partyTriggerOptTotalCandidates");
    const simHoursEl = document.getElementById("partyTriggerOptSimHours");
    const progressBarEl = document.getElementById("partyTriggerOptProgressBar");
    const compareEl = document.getElementById("partyTriggerOptCompare");
    const resultsBodyEl = document.getElementById("partyTriggerOptResultsBody");
    const startBtn = document.getElementById("partyTriggerOptBtnStart");
    const cancelBtn = document.getElementById("partyTriggerOptBtnCancel");
    const LAST_RUN_STORAGE_KEY = "mwi_party_trigger_optimizer_last_run_v1";
    const MAX_SAVED_LEGACY_CANDIDATES = 20;
    const MAX_SAVED_FAILED = 20;
    const MAX_STORAGE_BYTES = 250000;

    const applyBtn = document.getElementById("partyTriggerOptBtnApply");
    const exportChangesBtn = document.getElementById("partyTriggerOptBtnExportChanges");
    const undoBtn = document.getElementById("partyTriggerOptBtnUndo");
    const clearSavedBtn = document.getElementById("partyTriggerOptBtnClearSaved");
    const footerStatusEl = document.getElementById("partyTriggerOptFooterStatus");
    const changesBoxEl = document.getElementById("partyTriggerOptChangesBox");
    const changesSummaryEl = document.getElementById("partyTriggerOptChangesSummary");
    const changesBodyEl = document.getElementById("partyTriggerOptChangesBody");

    let latestSnapshot = null;
    let viewModel = null;
    const selectedIds = new Set();
    let run = null;
    let searchRun = null;
    let lastRun = null;
    let lastUndoToken = null;
    let optimizerWorker = null;
    let searchWorker = null;
    let jobSeq = 0;
    let searchJobSeq = 0;
    const isBusy = () => Boolean(run || searchRun);

    const showNotice = (msg, variant = "success", { scroll = false } = {}) => {
        if (!noticeEl) return;
        noticeEl.className = `alert alert-${variant} py-2 mb-3 small`;
        noticeEl.textContent = msg;
        noticeEl.classList.remove("d-none");
        if (scroll && typeof noticeEl.scrollIntoView === "function") {
            try {
                noticeEl.scrollIntoView({ behavior: "smooth", block: "nearest" });
            } catch {
                // ignore
            }
        }
    };

    const hideNotice = () => noticeEl?.classList.add("d-none");

    const setFooterStatus = (msg, variant = "muted") => {
        if (!footerStatusEl) return;
        if (!msg) {
            footerStatusEl.textContent = "";
            footerStatusEl.className = "small d-none";
            return;
        }
        const tone = variant === "danger" ? "text-danger fw-semibold" : variant === "success" ? "text-success fw-semibold" : "text-muted";
        footerStatusEl.className = `small ${tone}`;
        footerStatusEl.textContent = msg;
    };

    const showIssues = (lines) => {
        if (!issuesEl) return;
        if (!lines || lines.length === 0) {
            issuesEl.classList.add("d-none");
            issuesEl.textContent = "";
            return;
        }
        issuesEl.className = "alert alert-warning py-2 mb-3 small";
        issuesEl.textContent = lines.join(" ");
    };

    const setPhase = (text) => {
        if (phaseEl) phaseEl.textContent = text;
    };

    const engineLabel = (mode) => {
        if (mode === "js") return partyT("engineJs", "JS fallback");
        if (mode === "wasm-legacy") return partyT("engineLegacy", "WASM (legacy c1259)");
        return partyT("engineWasm", "WASM (same-source build)");
    };

    const serverLabel = (testServer) =>
        testServer ? partyT("serverTest", "Test server") : partyT("serverLive", "Live server");

    const getActualEngineText = (snapshot) => {
        const mode = snapshot?.engineMode ?? "wasm";
        const testServer = snapshot?.extra?.testServer !== undefined ? Boolean(snapshot.extra.testServer) : false;
        return `${engineLabel(mode)} / ${serverLabel(testServer)}`;
    };

    const getPartyName = (snapshot, hrid) => {
        const idx = parsePlayerNumber(hrid);
        const member = (snapshot?.partySummary || []).find((m) => Number(m.index) === idx);
        return member?.name || hrid;
    };

    const renderEngineInfo = (snapshot) => {
        if (engineInfoEl) engineInfoEl.textContent = getActualEngineText(snapshot);
        if (actualEngineEl) actualEngineEl.textContent = getActualEngineText(snapshot);
    };

    const renderRoster = (snapshot, blocks) => {
        if (!rosterLineEl) return;
        rosterLineEl.replaceChildren();
        if (!snapshot) {
            rosterLineEl.textContent = partyT("blockEmpty", "Party is empty");
            return;
        }
        const hrids = (snapshot.players || []).map((p) => p.hrid);
        const names = hrids.map((h) => `${getPartyName(snapshot, h)} (${h})`);
        const line = makeEl("span", "fw-semibold", partyT("rosterActual", "Actual combatants: {{list}}", { list: names.join(", ") || "-" }));
        rosterLineEl.appendChild(line);
        if (snapshot.fallbackToCurrentPlayer) {
            rosterLineEl.appendChild(makeEl("span", "text-warning ms-2", partyT("rosterFallback", "No player checked; using current player {{hrid}}.", { hrid: snapshot.targetPlayerHrid })));
        }
        if (blocks && blocks.length > 0) {
            rosterLineEl.appendChild(makeEl("span", "text-danger ms-2", blocks.join(" ")));
        }
    };

    const renderMembers = (snapshot) => {
        if (!membersListEl) return;
        const members = snapshot?.partySummary || [];
        const selectedLabel = partyT("selectedBadge", "Selected");
        const unselectedLabel = partyT("unselectedBadge", "Unselected");
        const noAbilitiesLabel = partyT("noAbilities", "No abilities");
        const cols = members.map((m) => {
            const col = makeEl("div", "col-md-6");
            const card = makeEl("div", "border rounded p-2 h-100 small");
            const top = makeEl("div", "d-flex justify-content-between align-items-center mb-1");
            top.append(makeEl("strong", "", m.name || m.hrid));
            const badge = makeEl("span", m.selected ? "badge bg-success" : "badge bg-secondary", m.selected ? selectedLabel : unselectedLabel);
            top.appendChild(badge);
            const abNames = (m.abilities || [])
                .filter((a) => a && a.abilityHrid)
                .map((a) => localizeName("abilityNames.", a.abilityHrid, abilityDetailMap[a.abilityHrid]?.name));
            const abLine = makeEl("div", "text-muted text-truncate", abNames.length > 0 ? abNames.join(" / ") : noAbilitiesLabel);
            abLine.title = abLine.textContent;
            const triggerCount = Object.values(m.triggerMap || {}).reduce(
                (acc, list) => acc + (Array.isArray(list) ? list.length : 0),
                0
            );
            const foodCount = (m.food || []).filter((f) => f?.itemHrid).length;
            const drinkCount = (m.drinks || []).filter((d) => d?.itemHrid).length;
            const consLine = makeEl("div", "text-muted", `Food: ${foodCount} | Drink: ${drinkCount} | Triggers: ${triggerCount}`);
            card.append(top, abLine, consLine);
            col.appendChild(card);
            return col;
        });
        membersListEl.replaceChildren(...cols);
    };

    const validateSnapshot = (snapshot) => {
        const blocks = [];
        if (!snapshot || !Array.isArray(snapshot.players) || snapshot.players.length === 0) {
            blocks.push(partyT("blockEmpty", "Party is empty"));
            return blocks;
        }
        if (snapshot.labyrinth) blocks.push(partyT("blockLabyrinth", "Labyrinth sim is not supported"));
        if (snapshot.allZones) blocks.push(partyT("blockAllZones", "All-zones batch sim is not supported"));
        const count = snapshot.players.length;
        if (snapshot.isDungeon) {
            if (count > 5) blocks.push(partyT("blockDungeonOver5", "Dungeon allows at most 5 combatants", { count }));
        } else if (count > 3) {
            blocks.push(partyT("blockPlanetOver3", "Planet allows at most 3 combatants", { count }));
        }
        if (snapshot.engineMode === "js") blocks.push(partyT("jsUnsupported", "JS mode is not supported"));
        if (!snapshot.labyrinth && (!snapshot.zone || !snapshot.zone.zoneHrid)) {
            blocks.push(partyT("blockNoZone", "Select a single planet or dungeon zone"));
        }
        return blocks;
    };

    const buildViewModel = (snapshot) => {
        const blocks = validateSnapshot(snapshot);
        let request = null;
        let coordinates = [];
        let issues = [];
        if (blocks.length === 0) {
            try {
                const seedVal = Number(seedEl?.value);
                const seed = Number.isInteger(seedVal) && seedVal >= 0 && seedVal <= 0xffffffff ? seedVal : 7;
                request = normalizeSimulationRequest(structuredClone(snapshot), seed);
                const enumerated = enumerateHpTriggerCoordinates(request);
                coordinates = enumerated.coordinates;
                issues = enumerated.issues;
            } catch (e) {
                blocks.push(String(e?.message ?? e));
            }
        }
        return { snapshot, blocks, request, coordinates, issues };
    };

    const selectedCoordinates = () =>
        (viewModel?.coordinates || []).filter((c) => selectedIds.has(c.id));

    const updateCandidateSummary = (model) => {
        const validCandidates = model?.blocks?.length
            ? 0
            : buildSingleCoordinateCandidates(selectedCoordinates(), HP_GRID_VALUES).length;
        const total = validCandidates > 0 ? validCandidates + 1 : 0;
        if (validCandidatesEl) validCandidatesEl.textContent = String(validCandidates);
        if (totalCandidatesEl) totalCandidatesEl.textContent = String(total);
    };

    const renderIssues = (model) => {
        const lines = (model?.issues || []).map((issue) => {
            const player = getPartyName(model.snapshot, issue.playerHrid);
            const ability = localizeName("abilityNames.", issue.abilityHrid, abilityDetailMap[issue.abilityHrid]?.name);
            const prefix = partyT("issuePrefix", "Note: ");
            if (issue.code === "duplicate-ability-ambiguous") {
                return prefix + partyT("issueAmbiguous", "conflicting slot triggers; skipped", { player, ability });
            }
            if (issue.code === "unsupported-comparator") {
                return prefix + partyT("issueComparator", "unsupported comparator; skipped", { player, ability });
            }
            return `${prefix}${issue.code}`;
        });
        showIssues(lines);
    };

    const renderRules = (model) => {
        if (!rulesBodyEl) return;
        const rows = [];
        if (!model || model.blocks.length > 0) {
            const tr = makeEl("tr");
            const td = makeEl("td", "text-center text-danger py-2 small", model?.blocks?.join(" ") || partyT("blockEmpty", "Party is empty"));
            td.colSpan = 9;
            tr.appendChild(td);
            rows.push(tr);
            rulesBodyEl.replaceChildren(...rows);
            return;
        }
        if (model.coordinates.length === 0) {
            const tr = makeEl("tr");
            const td = makeEl("td", "text-center text-muted py-2 small", partyT("noticeNoVars", "No adjustable current_hp trigger conditions"));
            td.colSpan = 9;
            tr.appendChild(td);
            rows.push(tr);
            rulesBodyEl.replaceChildren(...rows);
            return;
        }
        const specs = buildParamSpecs(model.coordinates, model.request || null);
        for (let coordIdx = 0; coordIdx < model.coordinates.length; coordIdx++) {
            const coord = model.coordinates[coordIdx];
            const spec = specs[coordIdx];
            const tr = makeEl("tr");
            const tdCheck = makeEl("td", "text-center");
            const checkbox = document.createElement("input");
            checkbox.type = "checkbox";
            checkbox.className = "form-check-input";
            checkbox.dataset.coordinateId = coord.id;
            checkbox.checked = selectedIds.has(coord.id);
            checkbox.disabled = isBusy();
            checkbox.addEventListener("change", () => {
                if (isBusy()) {
                    checkbox.checked = !checkbox.checked;
                    return;
                }
                if (checkbox.checked) selectedIds.add(coord.id);
                else selectedIds.delete(coord.id);
                updateCandidateSummary(viewModel);
                updateButtons();
            });
            tdCheck.appendChild(checkbox);
            tr.appendChild(tdCheck);

            const playerName = `${getPartyName(model.snapshot, coord.playerHrid)} (${coord.playerHrid})`;
            tr.appendChild(makeEl("td", "", playerName));

            const slotsText = coord.slots.map((s) => s + 1).join("/");
            const abName = localizeName("abilityNames.", coord.abilityHrid, abilityDetailMap[coord.abilityHrid]?.name);
            const tdAbility = makeEl("td", "", `${slotsText} · ${abName}`);
            if (coord.slots.length > 1) {
                tdAbility.appendChild(makeEl("span", "badge bg-info text-dark ms-1", partyT("mergedSlotsNote", "Shared across slots")));
            }
            tr.appendChild(tdAbility);

            tr.appendChild(makeEl("td", "", dependencyTargetLabel(coord.dependencyHrid, (k, d) => partyT(k.split(".").pop(), d))));
            tr.appendChild(makeEl("td", "", localizeName("combatTriggerConditionNames.", coord.conditionHrid, combatTriggerConditionDetailMap[coord.conditionHrid]?.name)));
            tr.appendChild(makeEl("td", "", localizeName("combatTriggerComparatorNames.", coord.comparatorHrid, combatTriggerComparatorDetailMap[coord.comparatorHrid]?.name)));

            const tdOriginal = makeEl("td", "text-end fw-semibold", String(coord.originalValue));
            tr.appendChild(tdOriginal);
            tr.appendChild(
                makeEl(
                    "td",
                    "small",
                    spec?.values?.length
                        ? partyT("labelAdaptiveGrid", "Adaptive ({{count}} pts)", { count: spec.values.length })
                        : partyT("labelGrid", "1+500k (last 21001)")
                )
            );
            tr.appendChild(
                makeEl(
                    "td",
                    "small",
                    spec ? `${spec.min}–${spec.max}` : partyT("labelBounds", "0..21001")
                )
            );
            rows.push(tr);
        }
        rulesBodyEl.replaceChildren(...rows);
    };

    const renderEmptyResults = (text) => {
        if (!resultsBodyEl) return;
        const tr = makeEl("tr");
        const td = makeEl("td", "text-center text-muted py-3 small", text ?? partyT("tablePlaceholder", "Select conditions and click Start Evaluation."));
        td.colSpan = 7;
        tr.appendChild(td);
        resultsBodyEl.replaceChildren(tr);
    };

    const resetRunDisplays = () => {
        setPhase(partyT("phaseIdle", "Idle"));
        if (remainingEl) remainingEl.textContent = "--";
        if (simHoursEl) simHoursEl.textContent = "0.00";
        if (progressBarEl) progressBarEl.style.width = "0%";
        renderEmptyResults();
        if (compareEl) {
            compareEl.className = "small text-muted";
            compareEl.textContent = "--";
        }
        changesBoxEl?.classList.add("d-none");
        if (changesSummaryEl) changesSummaryEl.textContent = "";
        if (changesBodyEl) changesBodyEl.replaceChildren();
    };

    const isLastRunFingerprintCompatible = (lr, model) => {
        if (!lr || !lr.fingerprint || !Array.isArray(lr.selectedCoords) || lr.selectedCoords.length === 0) return false;
        if (!model?.request || (model.blocks && model.blocks.length > 0)) return false;
        try {
            const currentFp = buildPartyFingerprint(
                model.request,
                lr.selectedCoords.map((c) => ({ playerHrid: c.playerHrid, abilityHrid: c.abilityHrid }))
            );
            return currentFp === lr.fingerprint;
        } catch {
            return false;
        }
    };

    const candidateHasChanges = (candidate, selectedCoords) => {
        if (!candidate || !candidate.valuesById || !Array.isArray(selectedCoords) || selectedCoords.length === 0) {
            return false;
        }
        return buildTriggerChangeRows(selectedCoords, candidate.valuesById).changedCount > 0;
    };

    const resolveDefaultSelectedCandidateId = (lr) => {
        if (!lr || !Array.isArray(lr.candidates) || lr.candidates.length === 0) return null;
        if (lr.bestId && lr.bestId !== "v0" && lr.candidates.some((c) => c.id === lr.bestId)) {
            return lr.bestId;
        }
        const firstChanged = lr.candidates.find((c) => candidateHasChanges(c, lr.selectedCoords));
        return firstChanged ? firstChanged.id : null;
    };

    const getSelectedCandidate = (lr) => {
        if (!lr || !Array.isArray(lr.candidates) || lr.candidates.length === 0) return null;
        if (lr.selectedCandidateId) {
            const picked = lr.candidates.find((c) => c.id === lr.selectedCandidateId);
            if (picked) return picked;
        }
        const fallbackId = resolveDefaultSelectedCandidateId(lr);
        return fallbackId ? lr.candidates.find((c) => c.id === fallbackId) || null : null;
    };

    const resolveCoordPlayerName = (coord) => {
        if (coord?.playerName) return coord.playerName;
        if (latestSnapshot) return getPartyName(latestSnapshot, coord?.playerHrid);
        return coord?.playerHrid || "";
    };

    const buildChangesReportForState = (stateObj) => {
        if (!stateObj || !Array.isArray(stateObj.selectedCoords) || stateObj.selectedCoords.length === 0) return null;
        const selectedCand = getSelectedCandidate(stateObj);
        const { rows, totalCount, changedCount, unchangedCount } = buildTriggerChangeRows(
            stateObj.selectedCoords,
            selectedCand?.valuesById || {}
        );
        const recommended = Boolean(selectedCand && selectedCand.id === stateObj.bestId && stateObj.bestId !== "v0");
        const unverified = Boolean(selectedCand && selectedCand.unverified);
        const candidateLabel = selectedCand ? selectedCand.label : partyT("rowBaseline", "Baseline v0");
        const text = formatTriggerChangesReport({
            exportedAt: new Date().toISOString(),
            zoneLabel: stateObj.zoneLabel || latestSnapshot?.zoneLabel || "--",
            candidateLabel,
            recommended,
            unverified,
            engineText: stateObj.engineText || actualEngineEl?.textContent || "--",
            baselineMetrics: stateObj.baseline?.metrics || null,
            candidateMetrics: selectedCand?.metrics || null,
            isDungeon: Boolean(stateObj.isDungeon),
            rows,
            resolvePlayerName: resolveCoordPlayerName,
            resolveAbilityName: (hrid) => localizeName("abilityNames.", hrid, abilityDetailMap[hrid]?.name),
            resolveTargetName: (hrid) => dependencyTargetLabel(hrid, (k, d) => partyT(k.split(".").pop(), d)),
            resolveConditionName: (hrid) =>
                localizeName("combatTriggerConditionNames.", hrid, combatTriggerConditionDetailMap[hrid]?.name),
            resolveComparatorName: (hrid) =>
                localizeName("combatTriggerComparatorNames.", hrid, combatTriggerComparatorDetailMap[hrid]?.name),
        });
        return { text, totalCount, changedCount, unchangedCount, candidateLabel };
    };

    const renderChangesTable = (stateObj) => {
        if (!changesBoxEl || !changesBodyEl) return;
        const coords = stateObj?.selectedCoords;
        if (!stateObj || !Array.isArray(coords) || coords.length === 0) {
            changesBoxEl.classList.add("d-none");
            if (changesSummaryEl) changesSummaryEl.textContent = "";
            changesBodyEl.replaceChildren();
            return;
        }
        const selectedCand = getSelectedCandidate(stateObj);
        const { rows, totalCount, changedCount, unchangedCount } = buildTriggerChangeRows(
            coords,
            selectedCand?.valuesById || {}
        );
        const label = selectedCand ? selectedCand.label : partyT("rowBaseline", "Baseline v0");
        if (changesSummaryEl) {
            changesSummaryEl.textContent = partyT(
                "changesSummary",
                "Candidate: {{label}} | {{total}} selected, {{changed}} changed, {{unchanged}} unchanged",
                { label, total: totalCount, changed: changedCount, unchanged: unchangedCount }
            );
        }
        const trList = rows.map((row) => {
            const tr = makeEl("tr", row.changed ? "table-warning" : "");
            tr.appendChild(makeEl("td", "text-center small text-muted", String(row.index)));
            const playerDisplay = `${resolveCoordPlayerName(row.coord)} (${row.playerHrid})`;
            tr.appendChild(makeEl("td", "small", playerDisplay));
            const slotsText = row.slots.length > 0 ? row.slots.map((s) => s + 1).join("/") : "-";
            const abName = localizeName("abilityNames.", row.abilityHrid, abilityDetailMap[row.abilityHrid]?.name);
            tr.appendChild(makeEl("td", "small", `${slotsText} · ${abName}`));
            const targetText = dependencyTargetLabel(row.dependencyHrid, (k, d) => partyT(k.split(".").pop(), d));
            const condText = localizeName("combatTriggerConditionNames.", row.conditionHrid, combatTriggerConditionDetailMap[row.conditionHrid]?.name);
            const cmpText = localizeName("combatTriggerComparatorNames.", row.comparatorHrid, combatTriggerComparatorDetailMap[row.comparatorHrid]?.name);
            tr.appendChild(makeEl("td", "small", `${targetText} ${condText} ${cmpText}`));
            tr.appendChild(makeEl("td", "text-end small", String(row.originalValue)));
            tr.appendChild(makeEl("td", row.changed ? "text-end small fw-semibold text-primary" : "text-end small text-muted", String(row.newValue)));
            const tdDelta = makeEl("td", "text-center small");
            if (row.changed) {
                const sign = row.delta > 0 ? "+" : "";
                tdDelta.appendChild(makeEl("span", "badge bg-primary", `${sign}${row.delta}`));
            } else {
                tdDelta.appendChild(makeEl("span", "badge bg-secondary", partyT("statusUnchanged", "Unchanged")));
            }
            tr.appendChild(tdDelta);
            return tr;
        });
        changesBodyEl.replaceChildren(...trList);
        changesBoxEl.classList.remove("d-none");
    };

    const selectCandidateRow = (candidateId) => {
        if (isBusy() || !lastRun || !Array.isArray(lastRun.candidates)) return;
        const found = lastRun.candidates.find((c) => c.id === candidateId);
        if (!found) return;
        lastRun.selectedCandidateId = found.id;
        saveLastRunToStorage(lastRun);
        renderResults(lastRun);
        renderCompare(lastRun);
        renderChangesTable(lastRun);
        updateButtons();
    };

    const compactLegacyCandidates = (lr) => {
        const list = Array.isArray(lr.candidates) ? lr.candidates.filter((e) => e && e.metrics) : [];
        const sorted = [...list].sort((a, b) => {
            if (isBetterMetrics(a.metrics, b.metrics, lr.isDungeon)) return -1;
            if (isBetterMetrics(b.metrics, a.metrics, lr.isDungeon)) return 1;
            return 0;
        });
        const top = sorted.slice(0, MAX_SAVED_LEGACY_CANDIDATES);
        for (const keepId of [lr.bestId, lr.selectedCandidateId]) {
            if (keepId && keepId !== "v0" && !top.some((c) => c.id === keepId)) {
                const found = list.find((c) => c.id === keepId);
                if (found) top.unshift(found);
            }
        }
        return top;
    };

    const compactSearchResult = (sr, dropReviewCandidates = false) => {
        if (!sr || typeof sr !== "object") return null;
        const copy = {
            coreVersion: sr.coreVersion,
            mode: sr.mode,
            strategyLabel: sr.strategyLabel,
            optimizerSeed: sr.optimizerSeed,
            config: sr.config,
            baseline: sr.baseline,
            challenger: sr.challenger,
            searchBest: sr.searchBest || null,
            recommendation: sr.recommendation,
            safeguard: sr.safeguard,
            review: sr.review
                ? dropReviewCandidates
                    ? { ...sr.review, candidates: [] }
                    : sr.review
                : null,
            search: sr.search
                ? {
                      revision: sr.search.revision,
                      rounds: Array.isArray(sr.search.rounds) ? sr.search.rounds : [],
                      completedGenerations: sr.search.completedGenerations,
                      skippedGenerations: sr.search.skippedGenerations,
                      requestedTasks: sr.search.requestedTasks,
                      evaluations: sr.search.evaluations,
                      validEvaluations: sr.search.validEvaluations,
                      failedEvaluations: sr.search.failedEvaluations,
                      simHours: sr.search.simHours,
                      cacheHits: sr.search.cacheHits,
                      duplicateTasks: sr.search.duplicateTasks,
                      duplicateHours: sr.search.duplicateHours,
                      uniqueEvaluatedVectors: sr.search.uniqueEvaluatedVectors,
                      retries: sr.search.retries,
                      archiveUniqueCount: sr.search.archiveUniqueCount,
                      limitedStages: Array.isArray(sr.search.limitedStages) ? sr.search.limitedStages : [],
                      truncatedByBudget: sr.search.truncatedByBudget,
                      budgetStopReason: sr.search.budgetStopReason,
                      actualThreads: sr.search.actualThreads,
                      actualElapsedMs: sr.search.actualElapsedMs,
                      stageMs: sr.search.stageMs,
                  }
                : null,
            budget: sr.budget,
        };
        return copy;
    };

    const saveLastRunToStorage = (lr, meta = {}) => {
        if (!lr || !lr.baseline) return;
        try {
            if (!globalThis.localStorage) return;
            const savedAt = meta.savedAt || lr.savedAt || new Date().toISOString();
            const zoneLabel = meta.zoneLabel || lr.zoneLabel || latestSnapshot?.zoneLabel || "--";
            const engineText = meta.engineText || lr.engineText || actualEngineEl?.textContent || "--";
            const makePayload = (dropReviewCandidates) => ({
                version: 1,
                savedAt,
                zoneLabel,
                engineText,
                lastRun: {
                    kind: lr.kind || (lr.searchResult ? "search" : "legacy"),
                    baseline: lr.baseline,
                    candidates: lr.kind === "search" || lr.searchResult ? (lr.candidates || []).slice(0, 5) : compactLegacyCandidates(lr),
                    failed: Array.isArray(lr.failed) ? lr.failed.slice(0, MAX_SAVED_FAILED) : [],
                    bestId: lr.bestId || "v0",
                    selectedCandidateId: lr.selectedCandidateId || null,
                    fingerprint: lr.fingerprint || null,
                    selectedCoords: Array.isArray(lr.selectedCoords) ? lr.selectedCoords : [],
                    isDungeon: Boolean(lr.isDungeon),
                    applied: Boolean(lr.applied),
                    searchResult: lr.searchResult ? compactSearchResult(lr.searchResult, dropReviewCandidates) : null,
                    engine: lr.engine || null,
                },
            });
            let serialized = JSON.stringify(makePayload(false));
            if (serialized.length > MAX_STORAGE_BYTES && lr.searchResult) {
                serialized = JSON.stringify(makePayload(true));
            }
            if (serialized.length <= MAX_STORAGE_BYTES * 2) {
                globalThis.localStorage.setItem(LAST_RUN_STORAGE_KEY, serialized);
            }
        } catch {
            // ignore quota/serialization errors
        }
    };

    const loadLastRunFromStorage = () => {
        try {
            if (!globalThis.localStorage) return null;
            const raw = globalThis.localStorage.getItem(LAST_RUN_STORAGE_KEY);
            if (!raw) return null;
            const parsed = JSON.parse(raw);
            if (!parsed || parsed.version !== 1 || !parsed.lastRun || !parsed.lastRun.baseline) return null;
            return parsed;
        } catch {
            return null;
        }
    };

    const clearLastRunStorage = () => {
        try {
            globalThis.localStorage?.removeItem(LAST_RUN_STORAGE_KEY);
        } catch {
            // ignore
        }
    };

    const formatSavedTime = (iso) => {
        if (!iso) return "--";
        try {
            const d = new Date(iso);
            if (Number.isNaN(d.getTime())) return String(iso);
            return d.toLocaleString();
        } catch {
            return String(iso);
        }
    };

    const updateButtons = () => {
        const running = isBusy();
        const modelReady = Boolean(viewModel) && viewModel.blocks.length === 0 && selectedCoordinates().length > 0;
        const fpMatch = isLastRunFingerprintCompatible(lastRun, viewModel);
        if (startBtn) startBtn.disabled = running || !modelReady;
        if (cancelBtn) cancelBtn.classList.toggle("d-none", !running);
        const selectedCand = getSelectedCandidate(lastRun);
        const hasChanges = Boolean(selectedCand && candidateHasChanges(selectedCand, lastRun?.selectedCoords));
        const canApply = !running && Boolean(lastRun) && Boolean(lastRun.baseline) && !lastRun.applied && hasChanges && fpMatch;
        if (applyBtn) {
            applyBtn.classList.toggle("d-none", !canApply);
            applyBtn.disabled = !canApply;
        }
        const canExportChanges = !running && Boolean(lastRun) && Array.isArray(lastRun.selectedCoords) && lastRun.selectedCoords.length > 0;
        if (exportChangesBtn) {
            exportChangesBtn.classList.toggle("d-none", !canExportChanges);
            exportChangesBtn.disabled = !canExportChanges;
        }
        const canUndo = !running && Boolean(lastUndoToken);
        if (undoBtn) {
            undoBtn.classList.toggle("d-none", !canUndo);
            undoBtn.disabled = !canUndo;
        }
        if (clearSavedBtn) {
            clearSavedBtn.classList.toggle("d-none", running || !lastRun);
            clearSavedBtn.disabled = running;
        }
        if (durationEl) durationEl.disabled = running;
        if (budgetEl) budgetEl.disabled = running;
        if (seedEl) seedEl.disabled = running;
        if (workersEl) workersEl.disabled = running;
        if (dualRoundEl) dualRoundEl.disabled = running;
        rulesBodyEl?.querySelectorAll("input[type=checkbox]").forEach((cb) => {
            cb.disabled = running;
        });
    };

    const refreshVariablesView = () => {
        if (isBusy()) return;
        latestSnapshot = typeof getSnapshot === "function" ? getSnapshot() : null;
        viewModel = buildViewModel(latestSnapshot);
        const ids = new Set(viewModel.coordinates.map((c) => c.id));
        for (const id of Array.from(selectedIds)) {
            if (!ids.has(id)) selectedIds.delete(id);
        }
        renderMembers(latestSnapshot);
        renderEngineInfo(latestSnapshot);
        renderRoster(latestSnapshot, viewModel.blocks);
        renderRules(viewModel);
        renderIssues(viewModel);
        if (!lastRun) updateCandidateSummary(viewModel);
        updateButtons();
    };

    const syncModalState = () => {
        hideNotice();
        exportBoxEl?.classList.add("d-none");
        let restoredNow = false;
        if (!isBusy() && !lastRun) {
            const saved = loadLastRunFromStorage();
            if (saved) {
                lastRun = {
                    ...saved.lastRun,
                    savedAt: saved.savedAt,
                    zoneLabel: saved.zoneLabel,
                    engineText: saved.engineText,
                    restoredFromStorage: true,
                };
                restoredNow = true;
            } else {
                resetRunDisplays();
            }
        }
        refreshVariablesView();
        if (!isBusy() && lastRun) {
            if (!lastRun.selectedCandidateId) {
                lastRun.selectedCandidateId = resolveDefaultSelectedCandidateId(lastRun);
            }
            renderResults(lastRun);
            renderCompare(lastRun);
            renderChangesTable(lastRun);
            if (actualEngineEl && lastRun.engineText) actualEngineEl.textContent = lastRun.engineText;
            if (restoredNow || (lastRun.restoredFromStorage && !lastRun.applied)) {
                const timeText = formatSavedTime(lastRun.savedAt);
                const zoneText = lastRun.zoneLabel || "--";
                const fpOk = isLastRunFingerprintCompatible(lastRun, viewModel);
                if (fpOk) {
                    showNotice(
                        partyT("noticeRestored", "Restored last optimization result ({{time}}, {{zone}}).", {
                            time: timeText,
                            zone: zoneText,
                        }),
                        "info"
                    );
                } else {
                    showNotice(
                        partyT(
                            "noticeRestoredMismatch",
                            "Restored last optimization result ({{time}}, {{zone}}). Current party/map/triggers differ from snapshot (read-only until matching setup is loaded).",
                            { time: timeText, zone: zoneText }
                        ),
                        "warning"
                    );
                }
            }
        }
    };

    const isBetterMetrics = (a, b, isDungeon) => {
        if (!a || !b) return false;
        const eps = 1e-9;
        if (isDungeon) {
            if (a.completed !== b.completed) return a.completed > b.completed;
            if (a.completed > 0 && a.avgCompletionMinutes !== null && b.avgCompletionMinutes !== null) {
                if (Math.abs(a.avgCompletionMinutes - b.avgCompletionMinutes) > eps) {
                    return a.avgCompletionMinutes < b.avgCompletionMinutes;
                }
            }
            if (Math.abs(a.deathsPerHour - b.deathsPerHour) > eps) return a.deathsPerHour < b.deathsPerHour;
            if (Math.abs(a.encounters - b.encounters) > eps) return a.encounters > b.encounters;
            return a.dps > b.dps + eps;
        }
        if (Math.abs(a.eph - b.eph) > eps) return a.eph > b.eph;
        if (Math.abs(a.expPerHour - b.expPerHour) > eps) return a.expPerHour > b.expPerHour;
        if (Math.abs(a.dps - b.dps) > eps) return a.dps > b.dps;
        return Math.abs(a.deathsPerHour - b.deathsPerHour) > eps && a.deathsPerHour < b.deathsPerHour;
    };

    const updateBest = (r) => {
        let best = null;
        for (const entry of r.candidates) {
            if (!entry.metrics) continue;
            if (!best || isBetterMetrics(entry.metrics, best.metrics, r.isDungeon)) best = entry;
        }
        if (best && r.baseline && isBetterMetrics(best.metrics, r.baseline.metrics, r.isDungeon)) {
            r.bestId = best.id;
        } else {
            r.bestId = "v0";
        }
    };

    const formatStatusCell = (tr, text, badgeClass) => {
        const td = makeEl("td", "text-center");
        td.appendChild(makeEl("span", `badge ${badgeClass}`, text));
        tr.appendChild(td);
    };

    const buildResultRow = (entry, rankText, stateObj) => {
        const tr = makeEl("tr");
        const isSelectable = !isBusy() && lastRun === stateObj && entry.kind === "candidate" && Boolean(entry.valuesById);
        const selectedCand = lastRun === stateObj ? getSelectedCandidate(stateObj) : null;
        const isSelected = Boolean(selectedCand && entry.id === selectedCand.id);
        if (isSelected) tr.classList.add("table-primary");
        if (isSelectable) {
            tr.style.cursor = "pointer";
            tr.addEventListener("click", () => selectCandidateRow(entry.id));
        }
        tr.appendChild(makeEl("td", "text-center", rankText));
        const tdSummary = makeEl("td", "small", entry.label || "");
        if (entry.kind === "candidate") {
            tdSummary.appendChild(makeEl("span", "badge bg-secondary ms-1", partyT("rowCandidate", "Candidate")));
        }
        if (entry.unverified) {
            tdSummary.appendChild(makeEl("span", "badge bg-warning text-dark ms-1", partyT("statusUnverified", "Unverified")));
        }
        if (entry.id === stateObj.bestId) {
            tdSummary.appendChild(makeEl("span", "badge bg-success ms-1", partyT("statusBest", "Best")));
        }
        if (isSelected) {
            tdSummary.appendChild(makeEl("span", "badge bg-primary ms-1", partyT("statusSelected", "Selected")));
        }
        if (entry.error) tdSummary.appendChild(makeEl("div", "text-danger", entry.error));
        tr.appendChild(tdSummary);
        const m = entry.metrics;
        if (!m) {
            tr.appendChild(makeEl("td", "text-end", "--"));
            tr.appendChild(makeEl("td", "text-end", "--"));
            tr.appendChild(makeEl("td", "text-end", "--"));
            tr.appendChild(makeEl("td", "text-end", "--"));
            formatStatusCell(
                tr,
                entry.error
                    ? partyT("statusFailed", "Failed")
                    : entry.unverified
                    ? partyT("statusUnverified", "Unverified")
                    : partyT("statusSkipped", "Skipped"),
                entry.error ? "bg-danger" : entry.unverified ? "bg-warning text-dark" : "bg-secondary"
            );
            return tr;
        }
        tr.appendChild(makeEl("td", "text-end", fmtNumber(m.dps, 2)));
        tr.appendChild(makeEl("td", "text-end", fmtNumber(m.eph, 2)));
        const avgText = m.completed > 0 ? fmtNumber(m.avgCompletionMinutes, 2) : partyT("notCleared", "Not cleared");
        tr.appendChild(makeEl("td", "text-end", avgText));
        tr.appendChild(makeEl("td", "text-end", fmtNumber(m.deathsPerHour, 2)));
        formatStatusCell(tr, entry.kind === "baseline" ? partyT("statusBaseline", "Baseline v0") : partyT("statusOk", "Done"), "bg-info text-dark");
        return tr;
    };

    const renderResults = (stateObj) => {
        if (!resultsBodyEl || !stateObj) return;
        const rows = [];
        const baseline = stateObj.baseline;
        let rank = 0;
        const withMetrics = [...(stateObj.candidates || [])].filter((e) => e.metrics).sort((a, b) => {
            if (isBetterMetrics(a.metrics, b.metrics, stateObj.isDungeon)) return -1;
            if (isBetterMetrics(b.metrics, a.metrics, stateObj.isDungeon)) return 1;
            return 0;
        });
        const withoutMetrics = [...(stateObj.candidates || [])].filter((e) => !e.metrics);
        if (baseline) rows.push(buildResultRow(baseline, "-", stateObj));
        for (const entry of withMetrics) {
            rank++;
            rows.push(buildResultRow(entry, String(rank), stateObj));
        }
        for (const entry of withoutMetrics) {
            rows.push(buildResultRow(entry, "-", stateObj));
        }
        for (const failed of stateObj.failed || []) {
            rows.push(buildResultRow(failed, "-", stateObj));
        }
        if (rows.length === 0) {
            renderEmptyResults();
            return;
        }
        resultsBodyEl.replaceChildren(...rows);
    };

    const summaryToMetrics = (summary, mode) => {
        if (!summary) return null;
        return {
            isDungeon: mode === "dungeon",
            hours: summary.hours,
            encounters: summary.encounters,
            eph: summary.eph,
            completed: summary.completed,
            failed: summary.failed,
            avgCompletionMinutes: summary.avgCompletionMinutes,
            dps: summary.dps,
            deathsTotal: summary.deaths,
            deathsPerHour: summary.deathsPerHour,
            expPerHour: summary.expPerHour,
            wipeCount: summary.wipes,
        };
    };

    function renderSearchCompare(stateObj) {
        if (!compareEl) return;
        const res = stateObj.searchResult;
        const rec = res.recommendation || {};
        const base = res.baseline?.summary || null;
        const recSum = rec.summary || base;
        compareEl.replaceChildren();
        compareEl.className = "small";
        const recLabel = rec.isOriginal
            ? partyT("rowBaseline", "Baseline v0")
            : partyT("searchChallenger", "Optimizer challenger");
        compareEl.appendChild(
            makeEl(
                "div",
                "fw-semibold mb-1",
                `${partyT("compareBefore", "Baseline")} -> ${partyT("compareAfter", "Best")}: ${recLabel}`
            )
        );
        if (base && recSum) {
            const table = makeEl("table", "table table-sm table-borderless mb-1 align-middle");
            const tbody = makeEl("tbody");
            const addRow = (label, beforeVal, afterVal, digits = 2, nullText = "--") => {
                const tr = makeEl("tr");
                tr.appendChild(makeEl("td", "text-muted", label));
                const fmt = (v) => (v === null || v === undefined ? nullText : fmtNumber(v, digits));
                tr.appendChild(makeEl("td", "text-end", fmt(beforeVal)));
                const delta =
                    beforeVal !== null && beforeVal !== undefined && afterVal !== null && afterVal !== undefined
                        ? fmtDelta(afterVal - beforeVal, digits)
                        : "--";
                tr.appendChild(makeEl("td", "text-end", `${partyT("compareDelta", "Delta")} ${delta}`));
                tr.appendChild(makeEl("td", "text-end fw-semibold", fmt(afterVal)));
                tbody.appendChild(tr);
            };
            const notCleared = partyT("notCleared", "Not cleared");
            if (res.mode === "dungeon") {
                addRow(
                    partyT("colDungeonAvg", "Dungeon Avg"),
                    base.avgCompletionMinutes,
                    recSum.avgCompletionMinutes,
                    2,
                    notCleared
                );
                addRow(partyT("searchClears", "Clears"), base.completed, recSum.completed, 0);
                addRow(partyT("searchWipes", "Wipes"), base.wipes, recSum.wipes, 0);
                addRow(partyT("searchWipesPer100h", "Wipes/100h"), base.wipesPer100Hours, recSum.wipesPer100Hours, 2);
            }
            addRow("EPH", base.eph, recSum.eph, 2);
            addRow("DPS", base.dps, recSum.dps, 2);
            addRow(partyT("colDeathsPerHour", "Deaths/h"), base.deathsPerHour, recSum.deathsPerHour, 2);
            addRow(partyT("searchExpPerHour", "Exp/h"), base.expPerHour, recSum.expPerHour, 2);
            table.appendChild(tbody);
            compareEl.appendChild(table);
        }
        const details = makeEl("div", "small text-muted");
        const addLine = (label, text) => {
            const line = makeEl("div", "mb-1");
            line.appendChild(makeEl("span", "fw-semibold", `${label}: `));
            line.appendChild(document.createTextNode(String(text)));
            details.appendChild(line);
        };
        addLine(partyT("searchStrategy", "Strategy"), `${res.strategyLabel} (${res.mode})`);
        addLine(
            partyT("searchStats", "Search"),
            `rounds=${res.search.rounds.length}, gens=${res.search.completedGenerations}, skipped=${res.search.skippedGenerations}, evals=${res.search.evaluations}, simh=${fmtNumber(
                res.search.simHours,
                2
            )}, cacheHits=${res.search.cacheHits}${res.search.budgetStopReason ? `, stop=${res.search.budgetStopReason}` : ""}`
        );
        addLine(
            partyT("searchRecommendation", "Recommendation"),
            `${rec.isOriginal ? partyT("rowBaseline", "Baseline v0") : partyT("searchChallenger", "Optimizer challenger")} — ${
                rec.reason || "--"
            }`
        );
        if (rec.isOriginal && rec.probableGain && rec.probableGain.meanDiff > 0) {
            const pg = rec.probableGain;
            addLine(
                partyT("searchProbableGain", "Probable gain (below 95% LCB)"),
                `+${fmtNumber(pg.meanDiff, 4)} (SE ${fmtNumber(pg.se, 4)}, 95% CI [${fmtNumber(pg.ci95Low, 4)}, ${fmtNumber(pg.ci95High, 4)}], LCB95 ${fmtNumber(pg.lcb, 4)} <= 0)`
            );
        }
        if (res.review) {
            addLine(
                partyT("searchReview", "Review"),
                `${res.review.seeds.length} seeds x ${res.review.hours}h, ${res.review.candidates.length} candidates${
                    res.challenger ? `, challenger review=${fmtNumber(res.challenger.reviewScore, 4)}` : ""
                }`
            );
        }
        if (res.safeguard) {
            const sg = res.safeguard;
            addLine(
                partyT("searchSafeguard", "Safeguard"),
                `${sg.seeds.length} seeds x ${sg.hours}h, meanDiff=${fmtNumber(sg.stats?.meanDiff ?? null, 4)}, LCB95=${fmtNumber(
                    sg.lcb,
                    4
                )}, t=${sg.stats?.tCritical ?? "--"}`
            );
            addLine(
                partyT("searchSafeguardDetail", "Per-seed diff"),
                `v0=[${(sg.v0Scores || []).map((v) => fmtNumber(v, 3)).join(", ")}], challenger=[${(sg.challengerScores || [])
                    .map((v) => fmtNumber(v, 3))
                    .join(", ")}]`
            );
        }
        if (res.mode === "dungeon") {
            addLine(
                partyT("searchDungeonNotes", "Dungeon notes"),
                `${partyT("searchApproxOnly", "approximate safeguard; wipes reported separately")}; clears challenger/v0=${
                    res.safeguard?.challengerClears ?? "--"
                }/${res.safeguard?.v0Clears ?? "--"}; wipes=${res.safeguard?.challengerWipes ?? "--"}/${
                    res.safeguard?.v0Wipes ?? "--"
                }${rec.insufficientClears ? `; ${partyT("searchInsufficientClears", "low clears, samples insufficient")}` : ""}`
            );
        }
        const changed = [];
        stateObj.selectedCoords.forEach((c, i) => {
            const nv = rec.vector ? rec.vector[i] : undefined;
            if (nv !== undefined && nv !== c.originalValue) {
                changed.push(`${c.playerHrid}/${String(c.abilityHrid).split("/").pop()}: ${c.originalValue}->${nv}`);
            }
        });
        addLine(partyT("searchChanges", "Applied changes"), changed.length ? changed.join(", ") : "--");
        addLine(
            partyT("searchBudget", "Wall clock"),
            `${fmtNumber(res.budget.actualElapsedMs / 1000, 1)}s / ${fmtNumber(res.budget.totalMs / 1000, 1)}s (search ${fmtNumber(
                res.budget.searchElapsedMs / 1000,
                1
            )}s, review ${fmtNumber(res.budget.reviewElapsedMs / 1000, 1)}s, safeguard ${fmtNumber(
                res.budget.safeguardElapsedMs / 1000,
                1
            )}s)`
        );
        compareEl.appendChild(details);
    }

    const renderCompare = (stateObj) => {
        if (!compareEl || !stateObj) return;
        if (stateObj.searchResult) {
            renderSearchCompare(stateObj);
            return;
        }
        const baseline = stateObj.baseline;
        const selectedCand = getSelectedCandidate(stateObj);
        const best = selectedCand || (stateObj.candidates || []).find((c) => c.id === stateObj.bestId);
        compareEl.replaceChildren();
        if (!baseline || !baseline.metrics) {
            compareEl.className = "small text-muted";
            compareEl.textContent = "--";
            return;
        }
        if (!best) {
            compareEl.className = "small text-muted";
            compareEl.textContent = stateObj.bestId === "v0" ? partyT("bestIsBaseline", "Baseline remains best; no candidate to apply.") : "--";
            return;
        }
        compareEl.className = "small";
        const delta = compareMetrics(baseline.metrics, best.metrics);
        const table = makeEl("table", "table table-sm table-borderless mb-0 align-middle");
        const tbody = makeEl("tbody");
        const addRow = (label, beforeText, afterText, deltaText) => {
            const tr = makeEl("tr");
            tr.appendChild(makeEl("td", "text-muted", label));
            tr.appendChild(makeEl("td", "text-end", beforeText));
            tr.appendChild(makeEl("td", "text-end", `${partyT("compareDelta", "Delta")} ${deltaText}`));
            const tdAfter = makeEl("td", "text-end fw-semibold", afterText);
            tr.appendChild(tdAfter);
            tbody.appendChild(tr);
        };
        addRow("DPS", fmtNumber(baseline.metrics.dps, 2), fmtNumber(best.metrics.dps, 2), fmtDelta(delta.dps, 2));
        addRow("EPH", fmtNumber(baseline.metrics.eph, 2), fmtNumber(best.metrics.eph, 2), fmtDelta(delta.eph, 2));
        addRow(partyT("colDungeonAvg", "Dungeon Avg"), fmtNumber(baseline.metrics.avgCompletionMinutes, 2), fmtNumber(best.metrics.avgCompletionMinutes, 2), fmtDelta(delta.avgCompletionMinutes, 2));
        addRow(partyT("colDeathsPerHour", "Deaths/h"), fmtNumber(baseline.metrics.deathsPerHour, 2), fmtNumber(best.metrics.deathsPerHour, 2), fmtDelta(delta.deathsPerHour, 2));
        const caption = makeEl("div", "text-muted mb-1", `${partyT("compareBefore", "Baseline")} -> ${partyT("compareAfter", "Best")}: ${best.label}`);
        compareEl.append(caption, table);
        table.appendChild(tbody);
    };

    const updateRemaining = (r) => {
        if (!remainingEl || !r) return;
        const ms = Math.max(0, r.deadline - performance.now());
        remainingEl.textContent = `${(ms / 1000).toFixed(1)}s`;
    };

    const updateRunStatus = (r) => {
        if (!r) return;
        updateRemaining(r);
        const total = r.tasks.length;
        const done = r.completed;
        if (progressBarEl) {
            const pct = total > 0 ? Math.min(100, (done / total) * 100) : 0;
            progressBarEl.style.width = `${pct.toFixed(1)}%`;
        }
        if (validCandidatesEl) validCandidatesEl.textContent = String(Math.max(0, total - 1));
        if (totalCandidatesEl) totalCandidatesEl.textContent = String(total);
        if (simHoursEl && !r.pending) simHoursEl.textContent = fmtNumber(r.completedHours, 2);
    };

    function terminateOptimizerWorker() {
        if (optimizerWorker) {
            try {
                optimizerWorker.terminate();
            } catch {
                // ignore
            }
            optimizerWorker = null;
        }
    }

    function onOptimizerWorkerMessage(ev) {
        const data = ev.data || {};
        const r = run;
        if (!r || !r.pending || data.jobId !== r.pending.jobId) return;
        if (data.type === "progress") {
            const p = Number(data.progress) || 0;
            r.pending.lastProgress = p;
            if (simHoursEl) simHoursEl.textContent = fmtNumber(r.completedHours + p * r.hours, 2);
            return;
        }
        if (data.type === "result" || data.type === "error") {
            const resolve = r.pending.resolve;
            r.pending = null;
            resolve(data);
        }
    }

    function getOptimizerWorker() {
        if (!optimizerWorker) {
            optimizerWorker = new Worker(new URL("trigger-optimizer-worker.js", window.location.href));
            optimizerWorker.onmessage = onOptimizerWorkerMessage;
            optimizerWorker.onerror = (ev) => {
                const msg = String(ev?.message || "optimizer worker error");
                const r = run;
                if (r && r.pending) {
                    const resolve = r.pending.resolve;
                    r.pending = null;
                    resolve({ type: "error", message: msg });
                }
                terminateOptimizerWorker();
            };
        }
        return optimizerWorker;
    }

    function evaluateOne(r, request, task) {
        return new Promise((resolve) => {
            const jobId = "job-" + (++jobSeq);
            r.pending = { jobId, resolve, task, lastProgress: 0 };
            getOptimizerWorker().postMessage({
                type: "evaluate",
                jobId,
                request,
                engineMode: r.engineMode,
            });
        });
    }

    function stopRun(reason) {
        const r = run;
        if (!r) return;
        if (!r.stopped) r.stopped = reason;
        const pending = r.pending;
        if (pending) {
            r.pending = null;
            terminateOptimizerWorker();
            pending.resolve({ type: "cancelled" });
        } else {
            terminateOptimizerWorker();
        }
    }

    function finishRun(r) {
        clearTimeout(r.budgetTimer);
        clearInterval(r.uiTimer);
        if (r.pending) {
            const resolve = r.pending.resolve;
            r.pending = null;
            resolve({ type: "cancelled" });
        }
        if (run === r) run = null;
        if (r.stopped || r.fatalError) terminateOptimizerWorker();
        lastRun = r.baseline
            ? {
                  kind: "legacy",
                  baseline: r.baseline,
                  candidates: r.candidates,
                  failed: r.failed,
                  bestId: r.bestId,
                  selectedCandidateId: null,
                  fingerprint: r.fingerprint,
                  selectedCoords: r.selectedCoords,
                  isDungeon: r.isDungeon,
                  applied: false,
                  savedAt: new Date().toISOString(),
                  zoneLabel: latestSnapshot?.zoneLabel || "--",
                  engineText: actualEngineEl?.textContent || "--",
              }
            : null;
        if (lastRun) {
            lastRun.selectedCandidateId = resolveDefaultSelectedCandidateId(lastRun);
            saveLastRunToStorage(lastRun);
        }
        const total = r.tasks.length;
        if (progressBarEl) progressBarEl.style.width = `${total ? Math.min(100, (r.completed / total) * 100).toFixed(1) : 0}%`;
        if (simHoursEl) simHoursEl.textContent = fmtNumber(r.completedHours, 2);
        if (remainingEl) remainingEl.textContent = "0.0s";
        if (validCandidatesEl) validCandidatesEl.textContent = String(Math.max(0, total - 1));
        if (totalCandidatesEl) totalCandidatesEl.textContent = String(total);
        if (r.fatalError) {
            setPhase(partyT("phaseFailed", "Failed"));
            showNotice(partyT("noticeFailed", "Evaluation failed: {{reason}}", { reason: r.fatalError }), "danger");
        } else if (r.stopped === "budget") {
            setPhase(partyT("phaseBudget", "Budget Exhausted"));
            showNotice(partyT("noticeBudget", "Time budget exhausted; no new tasks started."), "warning");
        } else if (r.stopped === "cancelled") {
            setPhase(partyT("phaseCancelled", "Cancelled"));
            showNotice(partyT("noticeCancelled", "Cancelled; nothing written."), "warning");
        } else {
            setPhase(partyT("phaseDone", "Done"));
            showNotice(partyT("noticeFinished", "Evaluation finished: {{done}} / {{total}}.", { done: r.completed, total }), "success");
        }
        renderResults(lastRun || r);
        renderCompare(lastRun || r);
        renderChangesTable(lastRun || r);
        updateButtons();
    }

    async function evaluateLoop(r) {
        let fatal = null;
        try {
            for (let i = 0; i < r.tasks.length; i++) {
                if (r.stopped) break;
                if (performance.now() >= r.deadline) {
                    r.stopped = "budget";
                    break;
                }
                const task = r.tasks[i];
                setPhase(partyT("phaseEvaluating", "Evaluating: {{label}}", { label: task.label }));
                const request = applyCoordinateValues(r.reqBase, r.selectedCoords, task.valuesById);
                const response = await evaluateOne(r, request, task);
                if (r.stopped) break;
                if (!response || response.type === "error" || response.type === "cancelled") {
                    const errMsg = String(response?.message || (response?.type === "cancelled" ? "cancelled" : "no response"));
                    if (task.kind === "baseline") {
                        fatal = errMsg;
                        break;
                    }
                    r.completed++;
                    r.failed.push({ id: task.id, kind: task.kind, label: task.label, error: errMsg });
                    updateRunStatus(r);
                    renderResults(r);
                    continue;
                }
                const metrics = computeMetrics(response.result, r.playerHrids);
                const entry = {
                    id: task.id,
                    kind: task.kind,
                    label: task.label,
                    valuesById: task.valuesById,
                    coordinateId: task.coordinateId,
                    value: task.value,
                    metrics,
                };
                r.completed++;
                r.completedHours += r.hours;
                if (task.kind === "baseline") r.baseline = entry;
                else r.candidates.push(entry);
                updateBest(r);
                updateRunStatus(r);
                renderResults(r);
                renderCompare(r);
            }
        } catch (e) {
            fatal = String(e?.message ?? e);
        } finally {
            if (fatal) r.fatalError = fatal;
            finishRun(r);
        }
    }

    function readRunParams() {
        const hours = Number(durationEl?.value);
        if (!Number.isFinite(hours) || hours <= 0 || hours > 200) throw new Error("invalid duration hours (1-200)");
        const minutes = Number(budgetEl?.value);
        if (!Number.isFinite(minutes) || minutes <= 0 || minutes > 120) throw new Error("invalid budget minutes (0.5-120)");
        const seed = Number(seedEl?.value);
        if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new Error("invalid seed (0-4294967295)");
        const workers = normalizeWorkerCount(workersEl?.value ?? getSavedWorkerCount(navigator.hardwareConcurrency), knownMaxThreads);
        return { hours, minutes, seed, workers };
    }

    function startLegacyRun(fallbackReason = null) {
        if (isBusy()) return;
        hideNotice();
        setFooterStatus("");
        latestSnapshot = typeof getSnapshot === "function" ? getSnapshot() : null;
        viewModel = buildViewModel(latestSnapshot);
        renderMembers(latestSnapshot);
        renderEngineInfo(latestSnapshot);
        renderRoster(latestSnapshot, viewModel.blocks);
        renderRules(viewModel);
        renderIssues(viewModel);
        updateCandidateSummary(viewModel);
        if (viewModel.blocks.length > 0) {
            updateButtons();
            showNotice(viewModel.blocks[0], "danger");
            return;
        }
        const selected = selectedCoordinates();
        if (selected.length === 0) {
            updateButtons();
            showNotice(partyT("needSelection", "Select at least one adjustable condition."), "warning");
            return;
        }
        let params;
        try {
            params = readRunParams();
        } catch (e) {
            showNotice(String(e.message), "danger");
            return;
        }
        const reqBase = viewModel.request;
        reqBase.timeLimit = params.hours * ONE_HOUR_NS;
        const candidates = buildSingleCoordinateCandidates(selected, HP_GRID_VALUES);
        if (candidates.length === 0) {
            showNotice(partyT("needSelection", "Select at least one adjustable condition."), "warning");
            return;
        }
        const fingerprint = buildPartyFingerprint(
            reqBase,
            selected.map((c) => ({ playerHrid: c.playerHrid, abilityHrid: c.abilityHrid }))
        );
        const tasks = [{ id: "v0", kind: "baseline", label: partyT("rowBaseline", "Baseline v0"), valuesById: {} }];
        for (const c of candidates) {
            const coord = selected.find((x) => x.id === c.coordinateId);
            const playerName = getPartyName(latestSnapshot, coord.playerHrid);
            const abName = localizeName("abilityNames.", coord.abilityHrid, abilityDetailMap[coord.abilityHrid]?.name);
            const cmp = combatTriggerComparatorDetailMap[coord.comparatorHrid]?.name || coord.comparatorHrid;
            tasks.push({
                id: c.id,
                kind: "candidate",
                coordinateId: c.coordinateId,
                value: c.value,
                valuesById: c.valuesById,
                label: `${playerName} ${abName} ${cmp} ${coord.originalValue}->${c.value}`,
            });
        }
        const budgetMs = params.minutes * 60000;
        const selectedWithNames = selected.map((c) => ({
            ...c,
            playerName: getPartyName(latestSnapshot, c.playerHrid),
        }));
        const r = {
            tasks,
            completed: 0,
            completedHours: 0,
            baseline: null,
            candidates: [],
            failed: [],
            bestId: "v0",
            selectedCoords: selectedWithNames,
            reqBase,
            fingerprint,
            hours: params.hours,
            seed: params.seed,
            engineMode: latestSnapshot.engineMode ?? "wasm",
            playerHrids: (latestSnapshot.players || []).map((p) => p.hrid),
            isDungeon: Boolean(latestSnapshot.isDungeon),
            deadline: performance.now() + budgetMs,
            stopped: null,
            fatalError: null,
            pending: null,
            budgetTimer: null,
            uiTimer: null,
        };
        run = r;
        lastRun = null;
        changesBoxEl?.classList.add("d-none");
        renderEmptyResults(partyT("evaluatingPlaceholder", "Evaluating..."));
        if (compareEl) {
            compareEl.className = "small text-muted";
            compareEl.textContent = "--";
        }
        setPhase(partyT("phasePreparing", "Preparing"));
        updateRunStatus(r);
        updateButtons();
        r.budgetTimer = setTimeout(() => {
            if (run === r && !r.stopped) stopRun("budget");
        }, budgetMs);
        r.uiTimer = setInterval(() => {
            if (run === r) updateRemaining(r);
        }, 250);
        evaluateLoop(r);
        if (fallbackReason) {
            showNotice(
                partyT(
                    "searchFallbackNotice",
                    "Native optimizer unavailable ({{reason}}); using WASM single-coordinate evaluation.",
                    { reason: fallbackReason }
                ),
                "warning"
            );
        }
    }

    function terminateSearchWorker(state) {
        const worker = state?.worker || searchWorker;
        if (worker) {
            try {
                worker.terminate();
            } catch {
                // ignore
            }
        }
        if (searchWorker === worker) searchWorker = null;
        if (state) state.worker = null;
    }

    function clearSearchTimers(state) {
        if (!state) return;
        if (state.uiTimer) clearInterval(state.uiTimer);
        if (state.hardTimer) clearTimeout(state.hardTimer);
        if (state.forceTimer) clearTimeout(state.forceTimer);
        state.uiTimer = null;
        state.hardTimer = null;
        state.forceTimer = null;
    }

    function updateSearchProgress(state, p) {
        if (!p) return;
        state.progress = p;
        const phaseBase = {
            init: partyT("phaseInit", "Initial population"),
            search: partyT("phaseSearch", "Search"),
            review: partyT("phaseReview", "Candidate review"),
            safeguard: partyT("phaseSafeguard", "Independent safeguard panel"),
            done: partyT("phaseDone", "Done"),
        };
        let phaseText = phaseBase[p.phase] || String(p.phase || "");
        if (p.phase === "search" && Number.isFinite(p.currentGen)) {
            const roundText = p.round ? ` [round ${Number(p.round) + 1}]` : "";
            phaseText += `${roundText} gen ${p.currentGen}${p.phaseLabel ? ` (${p.phaseLabel})` : ""}`;
        }
        setPhase(phaseText);
        if (remainingEl) remainingEl.textContent = `${Math.max(0, Number(p.remainingMs) || 0) / 1000}s`;
        if (validCandidatesEl) validCandidatesEl.textContent = String(p.completedGenerations ?? 0);
        if (totalCandidatesEl) totalCandidatesEl.textContent = String(p.popSize ?? "--");
        if (simHoursEl) simHoursEl.textContent = fmtNumber(p.simHours, 2);
        if (progressBarEl) {
            const total = Math.max(1, Number(p.budgetMs) || 1);
            const pct = Math.min(100, Math.max(0, (1 - (Number(p.remainingMs) || 0) / total) * 100));
            progressBarEl.style.width = `${pct.toFixed(1)}%`;
        }
    }

    function finishSearchCleanup(state) {
        clearSearchTimers(state);
        terminateSearchWorker(state);
    }

    function finishSearchStopped(state, reason, detail) {
        if (searchRun !== state) return;
        finishSearchCleanup(state);
        searchRun = null;
        if (remainingEl) remainingEl.textContent = "0.0s";
        if (reason === "budget") {
            setPhase(partyT("phaseBudget", "Budget Exhausted"));
            showNotice(partyT("noticeBudget", "Time budget exhausted; no new tasks started."), "warning");
        } else {
            setPhase(partyT("phaseCancelled", "Cancelled"));
            showNotice(partyT("noticeCancelled", "Cancelled; nothing written."), "warning");
        }
        updateButtons();
    }

    function failSearchRun(state, message) {
        if (searchRun !== state) return;
        finishSearchCleanup(state);
        searchRun = null;
        lastRun = null;
        if (remainingEl) remainingEl.textContent = "0.0s";
        setPhase(partyT("phaseFailed", "Failed"));
        showNotice(partyT("noticeFailed", "Evaluation failed: {{reason}}", { reason: message }), "danger");
        renderEmptyResults();
        updateButtons();
    }

    function finishSearchDone(state, result, engine) {
        if (searchRun !== state) return;
        finishSearchCleanup(state);
        searchRun = null;
        const rec = result.recommendation || {};
        const recVector = Array.isArray(rec.vector) ? rec.vector : [];
        const selected = state.selectedCoords || [];
        const valuesById = {};
        selected.forEach((coord, idx) => {
            if (recVector[idx] !== undefined) valuesById[coord.id] = recVector[idx];
        });
        const challengerVector = result.challenger?.vector || recVector;
        const challengerValuesById = {};
        selected.forEach((coord, idx) => {
            if (challengerVector[idx] !== undefined) challengerValuesById[coord.id] = challengerVector[idx];
        });
        const recAdopted = !rec.isOriginal;
        const baselineSummary = result.baseline?.summary || null;
        const challengerSummary = result.safeguard?.challengerSummary || (recAdopted ? rec.summary || baselineSummary : null);
        const searchCandidates = [];
        if (Array.isArray(result.challenger?.vector) && result.challenger.vector.length > 0) {
            searchCandidates.push({
                id: "search-challenger",
                kind: "candidate",
                label: recAdopted
                    ? `Stage 42 (${result.mode})`
                    : `Stage 42 (${result.mode}) - ${partyT("statusUnverified", "Unverified")}`,
                metrics: summaryToMetrics(challengerSummary, result.mode),
                valuesById: challengerValuesById,
                unverified: !recAdopted,
            });
        } else if (Array.isArray(result.searchBest?.vector) && result.searchBest.vector.length > 0) {
            const bestValuesById = {};
            let anyDiff = false;
            selected.forEach((coord, idx) => {
                const nv = result.searchBest.vector[idx];
                if (nv !== undefined) {
                    bestValuesById[coord.id] = nv;
                    if (Number(nv) !== Number(coord.originalValue)) anyDiff = true;
                }
            });
            if (anyDiff) {
                searchCandidates.push({
                    id: "search-best",
                    kind: "candidate",
                    label: partyT("statusSearchBest", "Search Best (Unverified)"),
                    metrics: null,
                    valuesById: bestValuesById,
                    unverified: true,
                });
            }
        }
        lastRun = {
            kind: "search",
            baseline: {
                id: "v0",
                kind: "baseline",
                label: partyT("rowBaseline", "Baseline v0"),
                metrics: summaryToMetrics(baselineSummary, result.mode),
            },
            candidates: searchCandidates,
            failed: [],
            bestId: recAdopted && searchCandidates.some((c) => c.id === "search-challenger") ? "search-challenger" : "v0",
            selectedCandidateId: null,
            fingerprint: state.fingerprint,
            selectedCoords: selected,
            isDungeon: state.isDungeon,
            applied: false,
            searchResult: result,
            engine,
            savedAt: new Date().toISOString(),
            zoneLabel: state.snapshot?.zoneLabel || latestSnapshot?.zoneLabel || "--",
            engineText: actualEngineEl?.textContent || "--",
        };
        lastRun.selectedCandidateId = resolveDefaultSelectedCandidateId(lastRun);
        saveLastRunToStorage(lastRun);
        if (progressBarEl) progressBarEl.style.width = "100%";
        if (remainingEl) remainingEl.textContent = "0.0s";
        if (simHoursEl) simHoursEl.textContent = fmtNumber(result.search?.simHours || 0, 2);
        if (validCandidatesEl) validCandidatesEl.textContent = String(result.search?.archiveUniqueCount ?? "--");
        if (totalCandidatesEl) totalCandidatesEl.textContent = String(result.search?.evaluations ?? "--");
        setPhase(partyT("phaseDone", "Done"));
        if (recAdopted) {
            showNotice(
                partyT(
                    "searchAdoptedNotice",
                    "Search finished: challenger adopted (paired lower bound {{lcb}}, gain {{gain}}).",
                    {
                        lcb: fmtNumber(rec.lcb, 4),
                        gain: fmtNumber(rec.meanDiff, 4),
                    }
                ),
                "success"
            );
        } else {
            showNotice(
                partyT("searchKeptV0Notice", "Search finished: baseline v0 kept ({{reason}}).", {
                    reason: rec.reason || "--",
                }),
                "warning"
            );
        }
        renderResults(lastRun);
        renderCompare(lastRun);
        renderChangesTable(lastRun);
        updateButtons();
    }

    function stopSearchRun(reason) {
        const state = searchRun;
        if (!state) return;
        if (state.stopped) return;
        state.stopped = reason;
        try {
            state.worker?.postMessage({ type: "cancel", jobId: state.jobId });
        } catch {
            // ignore
        }
        state.forceTimer = setTimeout(() => finishSearchStopped(state, reason), 3000);
    }

    function onSearchWorkerMessage(state, ev) {
        if (searchRun !== state) return;
        const data = ev.data || {};
        if (data.jobId !== state.jobId) return;
        if (data.type === "info") {
            state.serviceInfo = data.info;
            if (Number(data.info?.maxThreads) >= 1) {
                populateWorkerSelect(data.info.maxThreads);
            }
            return;
        }
        if (data.type === "opened") {
            state.server = data.server;
            if (actualEngineEl) {
                const version = state.serviceInfo?.version ? ` v${state.serviceInfo.version}` : "";
                actualEngineEl.textContent = `${partyT("engineNative", "Native service")}${version} / ${serverLabel(
                    data.server === "test"
                )}`;
            }
            return;
        }
        if (data.type === "log") {
            if (state.logs.length < 2000) state.logs.push(String(data.line));
            return;
        }
        if (data.type === "progress") {
            updateSearchProgress(state, data.progress);
            return;
        }
        if (data.type === "unavailable") {
            if (state.stopped || data.code === "budget_exhausted") {
                finishSearchStopped(state, state.stopped || "budget", data.message);
                return;
            }
            const reason = data.message || data.code || "native service unavailable";
            finishSearchCleanup(state);
            searchRun = null;
            startLegacyRun(reason);
            return;
        }
        if (data.type === "done") {
            if (state.stopped) {
                finishSearchStopped(state, state.stopped);
                return;
            }
            finishSearchDone(state, data.result, data.engine);
            return;
        }
        if (data.type === "cancelled") {
            const stopReason = state.stopped || (data.code === "budget_exhausted" ? "budget" : "cancelled");
            finishSearchStopped(state, stopReason, data.reason);
            return;
        }
        if (data.type === "error") {
            failSearchRun(state, String(data.message || data.code || "search error"));
        }
    }

    function startSearchRun() {
        if (isBusy()) return;
        hideNotice();
        setFooterStatus("");
        latestSnapshot = typeof getSnapshot === "function" ? getSnapshot() : null;
        viewModel = buildViewModel(latestSnapshot);
        renderMembers(latestSnapshot);
        renderEngineInfo(latestSnapshot);
        renderRoster(latestSnapshot, viewModel.blocks);
        renderRules(viewModel);
        renderIssues(viewModel);
        updateCandidateSummary(viewModel);
        if (viewModel.blocks.length > 0) {
            updateButtons();
            showNotice(viewModel.blocks[0], "danger");
            return;
        }
        const selected = selectedCoordinates();
        if (selected.length === 0) {
            updateButtons();
            showNotice(partyT("needSelection", "Select at least one adjustable condition."), "warning");
            return;
        }
        let params;
        try {
            params = readRunParams();
        } catch (e) {
            showNotice(String(e.message), "danger");
            return;
        }
        const reqBase = viewModel.request;
        reqBase.timeLimit = params.hours * ONE_HOUR_NS;
        const fingerprint = buildPartyFingerprint(
            reqBase,
            selected.map((c) => ({ playerHrid: c.playerHrid, abilityHrid: c.abilityHrid }))
        );
        const budgetMs = params.minutes * 60000;
        const mode = latestSnapshot.isDungeon ? "dungeon" : "planet";
        const jobId = "search-" + ++searchJobSeq;
        const worker = new Worker(new URL("trigger-search-worker.js", window.location.href));
        searchWorker = worker;
        const selectedWithNames = selected.map((c) => ({
            ...c,
            playerName: getPartyName(latestSnapshot, c.playerHrid),
        }));
        const startedEpochMs = Date.now();
        const deadlineEpochMs = startedEpochMs + budgetMs;
        const cleanupReserveMs = Math.min(2000, Math.max(0, Math.floor(budgetMs * 0.05)));
        const state = {
            jobId,
            worker,
            mode,
            budgetMs,
            startedEpochMs,
            deadlineEpochMs,
            startedAt: performance.now(),
            deadline: performance.now() + budgetMs,
            selectedCoords: selectedWithNames,
            reqBase,
            fingerprint,
            snapshot: latestSnapshot,
            isDungeon: Boolean(latestSnapshot.isDungeon),
            stopped: null,
            progress: null,
            logs: [],
            serviceInfo: null,
            server: null,
            uiTimer: null,
            hardTimer: null,
            forceTimer: null,
        };
        searchRun = state;
        lastRun = null;
        changesBoxEl?.classList.add("d-none");
        renderEmptyResults(partyT("evaluatingPlaceholder", "Evaluating..."));
        if (compareEl) {
            compareEl.className = "small text-muted";
            compareEl.textContent = "--";
        }
        setPhase(partyT("phasePreparing", "Preparing"));
        if (progressBarEl) progressBarEl.style.width = "0%";
        if (remainingEl) remainingEl.textContent = `${(budgetMs / 1000).toFixed(1)}s`;
        if (validCandidatesEl) validCandidatesEl.textContent = "0";
        if (totalCandidatesEl) totalCandidatesEl.textContent = "32";
        updateButtons();
        state.uiTimer = setInterval(() => {
            if (searchRun === state && remainingEl) {
                remainingEl.textContent = `${Math.max(0, state.deadline - performance.now()) / 1000}s`;
            }
        }, 250);
        state.hardTimer = setTimeout(() => {
            if (searchRun === state) stopSearchRun("budget");
        }, budgetMs + 20000);
        worker.onmessage = (ev) => onSearchWorkerMessage(state, ev);
        worker.onerror = (ev) => failSearchRun(state, String(ev?.message || "search worker error"));
        const displayReplayMs = Math.min(budgetMs * 0.1, Math.max(500, params.hours * 250));
        worker.postMessage({
            type: "start",
            jobId,
            request: reqBase,
            coordinates: selected.map((c) => ({
                id: c.id,
                playerHrid: c.playerHrid,
                abilityHrid: c.abilityHrid,
                slots: c.slots.slice(),
                triggerIndex: c.triggerIndex,
                dependencyHrid: c.dependencyHrid,
                conditionHrid: c.conditionHrid,
                comparatorHrid: c.comparatorHrid,
                originalValue: c.originalValue,
            })),
            optimizerSeed: params.seed,
            budgetMs,
            startedEpochMs,
            deadlineEpochMs,
            cleanupReserveMs,
            mode,
            threads: params.workers,
            config: { dualRound: Boolean(dualRoundEl?.checked) },
            displayReplayMs,
        });
    }

    function applyCandidate() {
        const lr = lastRun;
        if (!lr || !lr.baseline || lr.applied) return;
        const best = getSelectedCandidate(lr);
        if (!best) return;
        if (typeof applyTriggerPatch !== "function") {
            const reason = "applyTriggerPatch unavailable";
            showNotice(partyT("noticeApplyRefused", "Apply refused: {{reason}}", { reason }), "danger", { scroll: true });
            setFooterStatus(partyT("footerApplyFailed", "Apply failed: {{reason}}", { reason }), "danger");
            return;
        }
        const changes = [];
        for (const coord of lr.selectedCoords) {
            const newValue = best.valuesById?.[coord.id];
            if (newValue === undefined) continue;
            if (Number(newValue) === Number(coord.originalValue)) continue;
            changes.push({
                playerHrid: coord.playerHrid,
                abilityHrid: coord.abilityHrid,
                slots: coord.slots.slice(),
                triggerIndex: coord.triggerIndex,
                conditionHrid: coord.conditionHrid,
                dependencyHrid: coord.dependencyHrid,
                comparatorHrid: coord.comparatorHrid,
                expectedOldValue: coord.originalValue,
                newValue,
            });
        }
        if (changes.length === 0) {
            showNotice(partyT("bestIsBaseline", "Baseline remains best (no improvement found)."), "warning", { scroll: true });
            return;
        }
        const fingerprintScope = lr.selectedCoords.map((c) => ({
            playerHrid: c.playerHrid,
            abilityHrid: c.abilityHrid,
        }));
        try {
            const res = applyTriggerPatch({
                changes,
                expectedFingerprint: lr.fingerprint,
                fingerprintScope,
            });
            if (!res || !res.ok) throw new Error(res?.error || "apply failed");
            lr.applied = true;
            lastUndoToken = res.token;
            saveLastRunToStorage(lr);
            showNotice(
                partyT("noticeAppliedCount", "Applied {{count}} trigger changes to saved state and current page.", {
                    count: changes.length,
                }),
                "success",
                { scroll: true }
            );
            setFooterStatus(partyT("footerApplied", "Applied {{count}} changes", { count: changes.length }), "success");
        } catch (e) {
            const reason = String(e?.message ?? e);
            showNotice(partyT("noticeApplyRefused", "Apply refused: {{reason}}", { reason }), "danger", { scroll: true });
            setFooterStatus(partyT("footerApplyFailed", "Apply failed: {{reason}}", { reason }), "danger");
        }
        refreshVariablesView();
    }

    function undoApply() {
        if (!lastUndoToken || typeof undoTriggerPatch !== "function") return;
        try {
            const res = undoTriggerPatch(lastUndoToken);
            if (!res || !res.ok) throw new Error(res?.error || "undo failed");
            lastUndoToken = null;
            lastRun = null;
            clearLastRunStorage();
            setFooterStatus("");
            resetRunDisplays();
            showNotice(partyT("noticeUndo", "Reverted this change."), "success", { scroll: true });
        } catch (e) {
            const reason = String(e?.message ?? e);
            showNotice(partyT("noticeUndoRefused", "Undo refused: {{reason}}", { reason }), "danger", { scroll: true });
            setFooterStatus(reason, "danger");
        }
        refreshVariablesView();
    }

    function formatDownloadTimestamp(date = new Date()) {
        const pad = (n) => String(n).padStart(2, "0");
        return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
    }

    function exportChangesFile() {
        const report = buildChangesReportForState(lastRun);
        if (!report) return;
        const filename = `mwi-trigger-changes-${formatDownloadTimestamp()}.txt`;
        try {
            const blob = new Blob([report.text], { type: "text/plain;charset=utf-8" });
            const url = URL.createObjectURL(blob);
            const a = document.createElement("a");
            a.href = url;
            a.download = filename;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
            showNotice(
                partyT("noticeExportedChanges", "Exported trigger changes file ({{total}} selected, {{changed}} changed).", {
                    total: report.totalCount,
                    changed: report.changedCount,
                }),
                "success",
                { scroll: true }
            );
            setFooterStatus(
                partyT("footerExportedChanges", "Exported changes ({{changed}}/{{total}} changed)", {
                    total: report.totalCount,
                    changed: report.changedCount,
                }),
                "success"
            );
        } catch (e) {
            const reason = String(e?.message ?? e);
            showNotice(reason, "danger", { scroll: true });
            setFooterStatus(reason, "danger");
        }
    }

    function clearSavedRun() {
        if (isBusy()) return;
        lastRun = null;
        clearLastRunStorage();
        hideNotice();
        setFooterStatus("");
        resetRunDisplays();
        refreshVariablesView();
    }

    async function exportSnapshot() {
        const snap = typeof getSnapshot === "function" ? getSnapshot() : {};
        const triggerMapByPlayer = {};
        for (const m of snap?.partySummary || []) {
            triggerMapByPlayer[m.hrid] = m.triggerMap || {};
        }
        const exportPayload = {
            version: 1,
            exportedAt: new Date().toISOString(),
            players: snap.players || [],
            triggerMapByPlayer,
            zone: snap.zone || null,
            labyrinth: snap.labyrinth || null,
            extra: snap.extra || {},
        };
        const jsonText = JSON.stringify(exportPayload, null, 2);
        try {
            if (navigator.clipboard?.writeText) {
                await navigator.clipboard.writeText(jsonText);
                showNotice(partyT("exportedNotice", "Copied snapshot JSON to clipboard."), "success");
                return;
            }
        } catch {
            // fall through to textarea
        }
        if (exportTextareaEl) exportTextareaEl.value = jsonText;
        exportBoxEl?.classList.remove("d-none");
        showNotice(partyT("exportFallbackNotice", "Clipboard blocked; snapshot JSON shown below."), "info");
    }

    const openModal = () => {
        if (globalThis.window?.__featureWorkbench) {
            globalThis.window.__featureWorkbench.open("trigger");
            return;
        }
        if (globalThis.bootstrap?.Modal) {
            globalThis.bootstrap.Modal.getOrCreateInstance(modalEl).show();
        }
    };

    modalEl.addEventListener("show.bs.modal", syncModalState);
    startBtn?.addEventListener("click", startSearchRun);
    cancelBtn?.addEventListener("click", () => {
        if (searchRun) stopSearchRun("cancelled");
        else if (run) stopRun("cancelled");
    });
    applyBtn?.addEventListener("click", applyCandidate);
    exportChangesBtn?.addEventListener("click", exportChangesFile);
    undoBtn?.addEventListener("click", undoApply);
    clearSavedBtn?.addEventListener("click", clearSavedRun);
    exportBtn?.addEventListener("click", exportSnapshot);

    window.MWIPartyTriggerOptimizer = {
        version: 1,
        getSnapshot: () => (typeof getSnapshot === "function" ? getSnapshot() : null),
        openModal,
        getVariables: () => (viewModel?.coordinates || []).slice(),
        isRunning: () => isBusy(),
        getLastSearchResult: () => lastRun?.searchResult || null,
        getChangesReportText: () => buildChangesReportForState(lastRun)?.text || "",
    };

    syncModalState();
}
