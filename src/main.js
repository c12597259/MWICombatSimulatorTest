import { resolveCombatZoneHrid } from './combatsimulator/combatRules.js';
import { getAbilityDescription } from "./abilityEffectsText.js";
import { createCombatProfileSwitch } from "./combatProfileSwitch.js";
import { getTalismanModifierLabel, createTalismanPanel } from "./talismanPanel.js";
import { normalizeTalismans, talismanBeltDetails } from "./talismans.js";
import { fetchPrices, hydrateCachedPrices, getMarketStatus, onPricesUpdated } from "./marketPrices.js";
import { applyDungeonDefaultSettings, computeProfitSummary, formatSmart, getSelectedPriceSettings, updateProfitDisplay } from "./profitDisplay.js";
import { createBuildScoreView, getCleanPlayerTabName } from "./buildScoreView.js";
import { initMwitoolsImportBridge } from "./mwitoolsImportBridge.js";
import { initSimSettings } from "./simSettingsController.js";
import { initTalismanOptimizer } from "./talismanOptimizer.js";
import { initPartyTriggerOptimizer } from "./partyTriggerPlaceholder.js";
import { initJigsOptimizer } from "./jigsOptimizer.js";
import { initFeatureWorkbench } from "./featureWorkbench.js";
import { applyJigsPatchToPlayer } from "./jigsCostEngine.js";
import { initPartyLoadoutPresets } from "./partyLoadoutPresets.js";
import { normalizeSimulationRequest } from "./rustSimulationInput.js";
import { buildPartyFingerprint } from "./triggerOptimizerCore.js";
import { mergeSimResults, resolveRunSeeds, normalizeRunCount } from "./multiRunSim.js";
import {
    getDefaultWorkerCount,
    getMaxWorkerCount,
    getSavedWorkerCount,
    getSimulationWorkerCount,
    saveWorkerCount,
} from "./simulationWorkerPool.js";
import { TEST_SERVER_STORAGE_KEY, isTestServerMode } from "./combatsimulator/combatRules.js";
import { calcExpectedDropMap, getChestRuneYields, getLabyrinthPurity } from "./expectedDrops.js";
import { getCombatDrinksForEditor, setCombatDataProfile } from "./combatsimulator/combatDataProfile.js";
// 测试服开关暂时隐藏，避免旧 localStorage 停留在测试服档案。
if (localStorage.getItem(TEST_SERVER_STORAGE_KEY) === "true") {
    localStorage.removeItem(TEST_SERVER_STORAGE_KEY);
}
setCombatDataProfile(false);

import { PERSONAL_BUFF_KEYS, getCombatExtraBuffs, normalizePersonalBuffs } from './combatExtraBuffs.js';
import labyrinthCrateDetailMap from './combatsimulator/data/labyrinthCrateDetailMap.json';
import { LABYRINTH_UPGRADES, normalizeLabyrinthUpgrades } from './labyrinthUpgrades.js';
import parsePlayerJson from "./parsePlayerJson.js";
import Equipment from "./combatsimulator/equipment.js";
import Player from "./combatsimulator/player.js";
import abilityDetailMap from "./combatsimulator/data/abilityDetailMap.json";
import itemDetailMap from "./combatsimulator/data/itemDetailMap.json";
import houseRoomDetailMap from "./combatsimulator/data/houseRoomDetailMap.json";
import Ability from "./combatsimulator/ability.js";
import Consumable from "./combatsimulator/consumable.js";
import HouseRoom from "./combatsimulator/houseRoom"
import combatTriggerDependencyDetailMap from "./combatsimulator/data/combatTriggerDependencyDetailMap.json";
import combatTriggerConditionDetailMap from "./combatsimulator/data/combatTriggerConditionDetailMap.json";
import combatTriggerComparatorDetailMap from "./combatsimulator/data/combatTriggerComparatorDetailMap.json";
import abilitySlotsLevelRequirementList from "./combatsimulator/data/abilitySlotsLevelRequirementList.json";
import actionDetailMap from "./combatsimulator/data/actionDetailMap.json";
import combatMonsterDetailMap from "./combatsimulator/data/combatMonsterDetailMap.json";
import damageTypeDetailMap from "./combatsimulator/data/damageTypeDetailMap.json";
import combatStyleDetailMap from "./combatsimulator/data/combatStyleDetailMap.json";
import achievementTierMap from "./combatsimulator/data/achievementTierDetailMap.json"
import achievementDetailMap from "./combatsimulator/data/achievementDetailMap.json"
import { KEY_FRAGMENT_HRIDS, calculateFragmentTimeCosts, applyPreparationToFragmentTimeCosts } from "./fragmentTimeCost.js";
import { buildICTimeExport, ictimeCharacterName } from './ictimeExport.js';
import { createProductionPreparationView } from "./productionPreparationView.js";
import { normalizePlanInventory, calculateConsumableShortfall, requestPlanInventories, INVENTORY_BRIDGE_ATTRIBUTE } from './planInventory.js';
import enhancementMultipliers from "./combatsimulator/data/enhancementLevelTotalBonusMultiplierTable.json";
import {
    MAX_SKILL_LEVEL,
    MIN_SKILL_LEVEL,
    calculateLevelAfterDuration,
    calculateSkillLevelsAfterDuration,
    calculateTimeToLevel,
    resolveSkillExperience,
} from "./experienceLevelCalculator.js";
import {
    GUILD_COMBAT_SHRINE_DETAILS,
    normalizeGuildCombatShrineLevel,
    normalizeGuildCombatShrineLevels,
    resolveImportedGuildCombatShrineLevels,
} from "./guildCombatShrines.js";
import { compareTeamPresetWithCurrent } from "./teamPresetComparison.js";
import {
    PRIVATE_LOADOUT_BASELINE_BRIDGE_ATTRIBUTE,
    PRIVATE_LOADOUT_BASELINE_REQUEST_EVENT,
    PRIVATE_LOADOUT_BASELINE_RESPONSE_EVENT,
    buildPrivateLoadoutReferences,
    resolvePrivateLoadoutBaseline,
} from "./privateLoadoutBaseline.js";
import {
    buildSimulationHistoryRecord,
    compareSimulationHistoryRecords,
    decodeSimulationHistorySnapshot,
    deleteSimulationHistoryRecords,
    encodeSimulationHistorySnapshot,
    getSimulationHistoryStorageSummary,
    loadSimulationHistoryRecords,
    partitionSimulationHistoryDropComparisons,
    saveSimulationHistoryRecord,
    scaleSimulationHistoryComparisonRows,
    SIMULATION_HISTORY_DROP_COMPARISON_HOURS,
    sortSimulationHistoryDropRows,
} from "./simulationHistory.js";
import {
    normalizePlayerFormation,
    orderSelectedPlayerSlots,
    remapPlayerSlotValues,
} from "./playerFormation.js";
import {
    SIMULATION_PLAN_DEFAULT_TARGET_QUANTITY,
    SIMULATION_PLAN_LEGACY_STORAGE_KEYS,
    SIMULATION_PLAN_SCHEMA_VERSION,
    SIMULATION_PLAN_SKILLS,
    SIMULATION_PLAN_STORAGE_KEY,
    SIMULATION_PLAN_TARGETS,
    TEST_SERVER_PLAN_TARGETS,
    calculateSimulationPlan,
    calculateSimulationPlanStep,
    compareSimulationPlanMapKeys,
    createSimulationPlanHistorySource,
    createSimulationPlanStep,
    dungeonHistoryChestRate,
    getDungeonChestExpectations,
    getDungeonTarget,
    getSimulationPlanMapDefinition,
    getSimulationPlanTargetDefinition,
    normalizeSimulationPlans,
    setSimulationPlanStepHistorySource,
    shouldHandleSimulationPlanControlEvent,
} from "./simulationPlan.js";
import {
    serializeSimulationPlanConsumableTransfer,
} from "./simulationPlanConsumableTransfer.js";
import {
    ALLOW_SOLO_ZONE_STORAGE_KEY,
    getSelectableCombatZones,
    isSingleMonsterCombatAction,
} from "./zoneSelection.js";

import patchNote from "../patchNote.json";
import { normalizeAbilityLevels, normalizeLearnedAbilityLevels } from './abilityLevels.js';
import { attachAbilityPicker, createAbilityIcon } from './abilityPicker.js';
import { inferAbilityWeaponProfile, isAbilityRecommended } from './abilityRecommendations.js';
import { createDropIcon, createDropInventory, updateDropInventoryLabels } from './dropInventory.js';
import { createMonsterIcon } from './monsterIcons.js';
import { createSkillIcon } from './skillIcons.js';
import { drinkQualityTarget, refinementTargets } from './itemQuickSwitch.js';

let equipmentRefinementTargets = refinementTargets(itemDetailMap);

function wrapQuickSwitchSelect(select) {
    const group = document.createElement('div');
    group.className = 'item-quick-switch';
    select.before(group);
    group.append(select);
    return group;
}

function quickSwitchButton(symbol, id, action) {
    const button = document.createElement('button');
    button.type = 'button';
    button.id = id;
    button.className = 'btn btn-outline-secondary item-quick-switch-button';
    button.textContent = symbol;
    button.addEventListener('click', action);
    return button;
}

function setQuickSwitchLabel(button, key, fallback) {
    const label = getLocalizedHistoryValue(`common:controls.${key}`, fallback);
    button.title = label;
    button.setAttribute('aria-label', label);
}

function updateRefinementButtons() {
    document.querySelectorAll('[data-refinement-select]').forEach(button => {
        const select = document.getElementById(button.dataset.refinementSelect);
        const target = equipmentRefinementTargets.get(select.value);
        button.hidden = !target;
        button.disabled = select.disabled || !target;
        button.classList.toggle('active', target?.refined === true);
        button.setAttribute('aria-pressed', String(target?.refined === true));
        setQuickSwitchLabel(button, target?.refined ? 'unrefineEquipment' : 'refineEquipment',
            target?.refined ? 'Switch to unrefined equipment' : 'Switch to refined equipment');
    });
}

const ONE_SECOND = 1e9;
const ONE_HOUR = 60 * 60 * ONE_SECOND;

const createRustWorker = () => new Worker(new URL("rust-worker.js", window.location.href));

let buttonStartSimulation = document.getElementById("buttonStartSimulation");
let buttonStopSimulation = document.getElementById("buttonStopSimulation");
let progressbar = document.getElementById("simulationProgressBar");
let simStartTime = 0;
let worker = createRustWorker();
let multiWorker = new Worker(new URL("multiWorker.js", import.meta.url));
let workerPool = [];


let player = new Player();
player.personalBuffs = [];
let talismanPanel = null;
let buildScoreView = null;
let isHydratingSimulationPlayers = false;
let activeMultiRunCancel = null;
const workerReadyPromises = new WeakMap();

function waitForWorkerReady(targetWorker) {
    if (!workerReadyPromises.has(targetWorker)) {
        const readyPromise = new Promise((resolve, reject) => {
            const onMessage = ({ data }) => {
                if (data?.type === "worker_ready") {
                    cleanup();
                    resolve();
                }
            };
            const onError = (err) => {
                cleanup();
                reject(err?.message ? new Error(err.message) : err);
            };
            const cleanup = () => {
                targetWorker.removeEventListener("message", onMessage);
                targetWorker.removeEventListener("error", onError);
            };
            targetWorker.addEventListener("message", onMessage);
            targetWorker.addEventListener("error", onError);
        });
        workerReadyPromises.set(targetWorker, readyPromise);
    }
    return workerReadyPromises.get(targetWorker);
}

waitForWorkerReady(worker).catch(() => {});

function postWhenWorkerReady(targetWorker, message, onError) {
    waitForWorkerReady(targetWorker)
        .then(() => {
            try {
                targetWorker.postMessage(message);
            } catch (err) {
                onError?.(err);
            }
        })
        .catch((err) => onError?.(err));
}
let selectedPlayers = [];
let food = [null, null, null];
let drinks = [null, null, null];
let abilities = [null, null, null, null];
let triggerMap = {};
let modalTriggers = [];
let currentSimResults = {};
let pendingSimulationHistoryContext = null;
let simulationHistoryRecords = [];
const selectedSimulationHistoryIds = new Set();
let skipSimulationHistoryDeleteConfirmation = false;
let simulationHistoryDeletionPending = false;
let simulationHistoryPlayerTabSequence = 0;
let experienceLevelCalculatorContext = null;
let lastSimulationExperienceSnapshot = {};
const experienceLevelManualSkills = new Set();
let simulationPlans = [];
let activeSimulationPlanId = "";
let simulationPlanPlayerTabSequence = 0;

const EXPERIENCE_LEVEL_SKILLS = Object.freeze([
    "stamina",
    "intelligence",
    "attack",
    "melee",
    "defense",
    "ranged",
    "magic",
]);

let currentPlayerTabId = '1';
const pendingImporterLoadoutNames = new Map();
let playerDataMap = {
    "1": "{\"player\":{\"attackLevel\":1,\"magicLevel\":1,\"meleeLevel\":1,\"rangedLevel\":1,\"defenseLevel\":1,\"staminaLevel\":1,\"intelligenceLevel\":1,\"equipment\":[]},\"food\":{\"/action_types/combat\":[{\"itemHrid\":\"\"},{\"itemHrid\":\"\"},{\"itemHrid\":\"\"}]},\"drinks\":{\"/action_types/combat\":[{\"itemHrid\":\"\"},{\"itemHrid\":\"\"},{\"itemHrid\":\"\"}]},\"abilities\":[{\"abilityHrid\":\"\",\"level\":\"1\"},{\"abilityHrid\":\"\",\"level\":\"1\"},{\"abilityHrid\":\"\",\"level\":\"1\"},{\"abilityHrid\":\"\",\"level\":\"1\"},{\"abilityHrid\":\"\",\"level\":\"1\"}],\"triggerMap\":{},\"zone\":\"/actions/combat/fly\",\"simulationTime\":\"100\",\"houseRooms\":{\"/house_rooms/dairy_barn\":0,\"/house_rooms/garden\":0,\"/house_rooms/log_shed\":0,\"/house_rooms/forge\":0,\"/house_rooms/workshop\":0,\"/house_rooms/sewing_parlor\":0,\"/house_rooms/kitchen\":0,\"/house_rooms/brewery\":0,\"/house_rooms/laboratory\":0,\"/house_rooms/dining_room\":0,\"/house_rooms/library\":0,\"/house_rooms/dojo\":0,\"/house_rooms/gym\":0,\"/house_rooms/armory\":0,\"/house_rooms/archery_range\":0,\"/house_rooms/mystical_study\":0,\"/house_rooms/observatory\":0},\"achievements\":{}}",
    "2": "{\"player\":{\"attackLevel\":1,\"magicLevel\":1,\"meleeLevel\":1,\"rangedLevel\":1,\"defenseLevel\":1,\"staminaLevel\":1,\"intelligenceLevel\":1,\"equipment\":[]},\"food\":{\"/action_types/combat\":[{\"itemHrid\":\"\"},{\"itemHrid\":\"\"},{\"itemHrid\":\"\"}]},\"drinks\":{\"/action_types/combat\":[{\"itemHrid\":\"\"},{\"itemHrid\":\"\"},{\"itemHrid\":\"\"}]},\"abilities\":[{\"abilityHrid\":\"\",\"level\":\"1\"},{\"abilityHrid\":\"\",\"level\":\"1\"},{\"abilityHrid\":\"\",\"level\":\"1\"},{\"abilityHrid\":\"\",\"level\":\"1\"},{\"abilityHrid\":\"\",\"level\":\"1\"}],\"triggerMap\":{},\"zone\":\"/actions/combat/fly\",\"simulationTime\":\"100\",\"houseRooms\":{\"/house_rooms/dairy_barn\":0,\"/house_rooms/garden\":0,\"/house_rooms/log_shed\":0,\"/house_rooms/forge\":0,\"/house_rooms/workshop\":0,\"/house_rooms/sewing_parlor\":0,\"/house_rooms/kitchen\":0,\"/house_rooms/brewery\":0,\"/house_rooms/laboratory\":0,\"/house_rooms/dining_room\":0,\"/house_rooms/library\":0,\"/house_rooms/dojo\":0,\"/house_rooms/gym\":0,\"/house_rooms/armory\":0,\"/house_rooms/archery_range\":0,\"/house_rooms/mystical_study\":0,\"/house_rooms/observatory\":0},\"achievements\":{}}",
    "3": "{\"player\":{\"attackLevel\":1,\"magicLevel\":1,\"meleeLevel\":1,\"rangedLevel\":1,\"defenseLevel\":1,\"staminaLevel\":1,\"intelligenceLevel\":1,\"equipment\":[]},\"food\":{\"/action_types/combat\":[{\"itemHrid\":\"\"},{\"itemHrid\":\"\"},{\"itemHrid\":\"\"}]},\"drinks\":{\"/action_types/combat\":[{\"itemHrid\":\"\"},{\"itemHrid\":\"\"},{\"itemHrid\":\"\"}]},\"abilities\":[{\"abilityHrid\":\"\",\"level\":\"1\"},{\"abilityHrid\":\"\",\"level\":\"1\"},{\"abilityHrid\":\"\",\"level\":\"1\"},{\"abilityHrid\":\"\",\"level\":\"1\"},{\"abilityHrid\":\"\",\"level\":\"1\"}],\"triggerMap\":{},\"zone\":\"/actions/combat/fly\",\"simulationTime\":\"100\",\"houseRooms\":{\"/house_rooms/dairy_barn\":0,\"/house_rooms/garden\":0,\"/house_rooms/log_shed\":0,\"/house_rooms/forge\":0,\"/house_rooms/workshop\":0,\"/house_rooms/sewing_parlor\":0,\"/house_rooms/kitchen\":0,\"/house_rooms/brewery\":0,\"/house_rooms/laboratory\":0,\"/house_rooms/dining_room\":0,\"/house_rooms/library\":0,\"/house_rooms/dojo\":0,\"/house_rooms/gym\":0,\"/house_rooms/armory\":0,\"/house_rooms/archery_range\":0,\"/house_rooms/mystical_study\":0,\"/house_rooms/observatory\":0},\"achievements\":{}}",
    "4": "{\"player\":{\"attackLevel\":1,\"magicLevel\":1,\"meleeLevel\":1,\"rangedLevel\":1,\"defenseLevel\":1,\"staminaLevel\":1,\"intelligenceLevel\":1,\"equipment\":[]},\"food\":{\"/action_types/combat\":[{\"itemHrid\":\"\"},{\"itemHrid\":\"\"},{\"itemHrid\":\"\"}]},\"drinks\":{\"/action_types/combat\":[{\"itemHrid\":\"\"},{\"itemHrid\":\"\"},{\"itemHrid\":\"\"}]},\"abilities\":[{\"abilityHrid\":\"\",\"level\":\"1\"},{\"abilityHrid\":\"\",\"level\":\"1\"},{\"abilityHrid\":\"\",\"level\":\"1\"},{\"abilityHrid\":\"\",\"level\":\"1\"},{\"abilityHrid\":\"\",\"level\":\"1\"}],\"triggerMap\":{},\"zone\":\"/actions/combat/fly\",\"simulationTime\":\"100\",\"houseRooms\":{\"/house_rooms/dairy_barn\":0,\"/house_rooms/garden\":0,\"/house_rooms/log_shed\":0,\"/house_rooms/forge\":0,\"/house_rooms/workshop\":0,\"/house_rooms/sewing_parlor\":0,\"/house_rooms/kitchen\":0,\"/house_rooms/brewery\":0,\"/house_rooms/laboratory\":0,\"/house_rooms/dining_room\":0,\"/house_rooms/library\":0,\"/house_rooms/dojo\":0,\"/house_rooms/gym\":0,\"/house_rooms/armory\":0,\"/house_rooms/archery_range\":0,\"/house_rooms/mystical_study\":0,\"/house_rooms/observatory\":0},\"achievements\":{}}",
    "5": "{\"player\":{\"attackLevel\":1,\"magicLevel\":1,\"meleeLevel\":1,\"rangedLevel\":1,\"defenseLevel\":1,\"staminaLevel\":1,\"intelligenceLevel\":1,\"equipment\":[]},\"food\":{\"/action_types/combat\":[{\"itemHrid\":\"\"},{\"itemHrid\":\"\"},{\"itemHrid\":\"\"}]},\"drinks\":{\"/action_types/combat\":[{\"itemHrid\":\"\"},{\"itemHrid\":\"\"},{\"itemHrid\":\"\"}]},\"abilities\":[{\"abilityHrid\":\"\",\"level\":\"1\"},{\"abilityHrid\":\"\",\"level\":\"1\"},{\"abilityHrid\":\"\",\"level\":\"1\"},{\"abilityHrid\":\"\",\"level\":\"1\"},{\"abilityHrid\":\"\",\"level\":\"1\"}],\"triggerMap\":{},\"zone\":\"/actions/combat/fly\",\"simulationTime\":\"100\",\"houseRooms\":{\"/house_rooms/dairy_barn\":0,\"/house_rooms/garden\":0,\"/house_rooms/log_shed\":0,\"/house_rooms/forge\":0,\"/house_rooms/workshop\":0,\"/house_rooms/sewing_parlor\":0,\"/house_rooms/kitchen\":0,\"/house_rooms/brewery\":0,\"/house_rooms/laboratory\":0,\"/house_rooms/dining_room\":0,\"/house_rooms/library\":0,\"/house_rooms/dojo\":0,\"/house_rooms/gym\":0,\"/house_rooms/armory\":0,\"/house_rooms/archery_range\":0,\"/house_rooms/mystical_study\":0,\"/house_rooms/observatory\":0},\"achievements\":{}}"
};

// #region Worker

function onWorkerMessage(event) {
    switch (event.data.type) {
        case "simulation_result":
            progressbar.style.width = "100%";
            progressbar.innerHTML = "100% (" + ((Date.now() - simStartTime) / 1000).toFixed(2) + "s)";
            //console.log("SIM RESULTS: ", event.data.simResult);
            showSimulationResult(event.data.simResult);
            void saveCompletedSimulationHistory(event.data.simResult);
            updateContent();
            buttonStartSimulation.disabled = false;
            buttonStopSimulation.style.display = 'none';
            document.getElementById('buttonShowAllSimData').style.display = 'none';
            break;
        case "simulation_progress":
            let progress = Math.floor(100 * event.data.progress);
            progressbar.style.width = progress + "%";
            progressbar.innerHTML = progress + "% (" + ((Date.now() - simStartTime) / 1000).toFixed(2) + "s)";
            // 实时更新图表
            if (event.data.timeSeriesData && document.getElementById('hpMpVisualizationToggle').checked) {
                updateChartsRealtime(event.data.timeSeriesData);
            }
            break;
        case "simulation_error":
            pendingSimulationHistoryContext = null;
            buttonStartSimulation.disabled = false;
            buttonStopSimulation.style.display = 'none';
            showErrorModal(event.data.error.toString());
            break;
    }
};

function onMultiWorkerMessage(event) {
    switch (event.data.type) {
        case "simulation_result_allZones":
        case "simulation_result_allLabyrinths":
            progressbar.style.width = "100%";
            progressbar.innerHTML = "100% (" + ((Date.now() - simStartTime) / 1000).toFixed(2) + "s)";
            showAllSimulationResults(event.data.simResults);
            updateContent();
            buttonStartSimulation.disabled = false;
            buttonStopSimulation.style.display = 'none';
            document.getElementById('buttonShowAllSimData').style.display = 'block';
            break;
        case "simulation_progress":
            let progress = Math.floor(100 * event.data.progress);
            progressbar.style.width = progress + "%";
            progressbar.innerHTML = progress + "% (" + ((Date.now() - simStartTime) / 1000).toFixed(2) + "s)";
            break;
        case "simulation_error":
            buttonStartSimulation.disabled = false;
            buttonStopSimulation.style.display = 'none';
            showErrorModal(event.data.error.toString());
            break;
    }
};

// #endregion

// #region Equipment

function initEquipmentSection() {
    ["head", "body", "legs", "feet", "hands", "main_hand", "two_hand", "off_hand", "pouch", "neck", "earrings", "ring", "back", "charm"].forEach((type) => {
        initEquipmentSelect(type);
        initEnhancementLevelInput(type);
    });
}

function initEquipmentSelect(equipmentType) {
    let selectId = "selectEquipment_";
    if (equipmentType == "main_hand" || equipmentType == "two_hand") {
        selectId += "weapon";
    } else {
        selectId += equipmentType;
    }
    let selectElement = document.getElementById(selectId);

    appendEquipmentOptions(selectElement, equipmentType);
    initEquipmentControls(selectElement, selectId, equipmentType);
}

function appendEquipmentOptions(selectElement, equipmentType) {
    let gameEquipment = Object.values(itemDetailMap)
        .filter((item) => item.categoryHrid == "/item_categories/equipment")
        .filter((item) => item.equipmentDetail.type == "/equipment_types/" + equipmentType)
        .sort((a, b) => a.sortIndex - b.sortIndex);

    for (const equipment of Object.values(gameEquipment)) {
        let opt = new Option(equipment.name, equipment.hrid);
        opt.setAttribute("data-i18n", "itemNames." + equipment.hrid);
        const { combatStats, combatEnhancementBonuses } = equipment.equipmentDetail;
        if (!Object.keys(combatStats).length && !Object.keys(combatEnhancementBonuses).length) {
            // Imports can still select this option and display the equipped item's name.
            opt.hidden = true;
            opt.disabled = true;
        }
        selectElement.add(opt);
    }
}

function initEquipmentControls(selectElement, selectId, equipmentType) {
    selectElement.addEventListener("change", (event) => {
        equipmentSelectHandler(event, equipmentType);
    });
    // Main-hand and two-hand items share one select.
    if (!document.getElementById(`${selectId}_refinement`)) {
        const group = wrapQuickSwitchSelect(selectElement);
        const button = quickSwitchButton('★', `${selectId}_refinement`, () => {
            const target = equipmentRefinementTargets.get(selectElement.value);
            if (!target || selectElement.disabled) return;
            selectElement.value = target.hrid;
            selectElement.dispatchEvent(new Event('change', { bubbles: true }));
        });
        button.dataset.refinementSelect = selectId;
        button.hidden = true;
        group.prepend(button);
    }
}

function initHouseRoomsModal() {
    let houseRoomsList = document.getElementById("houseRoomsList");
    let newChildren = [];
    let houseRooms = Object.values(houseRoomDetailMap).sort((a, b) => a.sortIndex - b.sortIndex);
    player.houseRooms = {};

    for (const room of Object.values(houseRooms)) {
        player.houseRooms[room.hrid] = 0;

        let column = createElement("div", "col-12 col-lg-6");
        let row = createElement("div", "row g-2 mb-1 align-items-center");

        let nameCol = createElement("div", "col-8", room.name);
        nameCol.setAttribute("data-i18n", "houseRoomNames." + room.hrid);
        row.appendChild(nameCol);

        let levelCol = createElement("div", "col-4");
        let levelInput = createHouseInput(room.hrid);

        levelInput.addEventListener("input", function (e) {
            let inputValue = e.target.value;
            const hrid = e.target.dataset.houseHrid;
            player.houseRooms[hrid] = Math.max(0, Math.trunc(Number(inputValue)) || 0);
            updateCombatStatsUI();
        });

        levelCol.appendChild(levelInput);
        row.appendChild(levelCol);

        column.appendChild(row);
        newChildren.push(column);
    }

    houseRoomsList.replaceChildren(...newChildren);
}

function setHouseRoomsAndAchievements({ houseRooms = {}, achievements = {} }) {
    player.houseRooms = {};
    for (const field of document.querySelectorAll('[data-house-hrid]')) {
        const hrid = field.dataset.houseHrid;
        const level = Number(houseRooms?.[hrid]) || 0;
        field.value = level || '';
        player.houseRooms[hrid] = level;
    }
    player.achievements = {};
    for (const field of document.querySelectorAll('[data-achievement-hrid]')) {
        const hrid = field.dataset.achievementHrid;
        field.checked = Boolean(achievements?.[hrid]);
        player.achievements[hrid] = field.checked;
    }
    refreshAchievementStatics();
}

function createHouseInput(hrid) {
    let levelInput = document.createElement("input");
    levelInput.className = "form-control form-control-sm";
    levelInput.type = "number";
    levelInput.placeholder = 0;
    levelInput.min = 0;
    levelInput.max = 8;
    levelInput.step = 1;
    levelInput.dataset.houseHrid = hrid;

    return levelInput;
}

function setGuildCombatBuffLevels(levels = {}) {
    player.guildCombatBuffLevels = normalizeGuildCombatShrineLevels(levels);
    for (const { key } of GUILD_COMBAT_SHRINE_DETAILS) {
        const input = document.querySelector(`[data-guild-combat-buff="${key}"]`);
        if (input) {
            input.value = player.guildCombatBuffLevels[key];
        }
    }
}

function updateGuildCombatBuffLevels() {
    player.guildCombatBuffLevels = normalizeGuildCombatShrineLevels(player.guildCombatBuffLevels);
    for (const { key } of GUILD_COMBAT_SHRINE_DETAILS) {
        const input = document.querySelector(`[data-guild-combat-buff="${key}"]`);
        if (!input) {
            continue;
        }
        const level = normalizeGuildCombatShrineLevel(input.value);
        input.value = level;
        player.guildCombatBuffLevels[key] = level;
    }
}

function initGuildCombatBuffLevels() {
    const list = document.getElementById("guildCombatBuffLevelsList");
    const rows = [];

    const header = createElement("div", "row mb-2 fw-semibold small text-secondary");
    header.innerHTML = `
        <div class="col-4" data-i18n="common:guildCombatBuffs.shrine">Shrine</div>
        <div class="col-5" data-i18n="common:guildCombatBuffs.effect">Effect</div>
        <div class="col-3" data-i18n="common:guildCombatBuffs.level">Level</div>`;
    rows.push(header);

    for (const { key } of GUILD_COMBAT_SHRINE_DETAILS) {
        const row = createElement("div", "row mb-2 align-items-center");

        const nameCol = createElement("div", "col-4");
        const name = createElement("label", "form-label mb-0", key);
        name.htmlFor = `inputGuildCombatBuff_${key}`;
        name.setAttribute("data-i18n", `common:guildCombatBuffs.${key}`);
        nameCol.appendChild(name);

        const effectCol = createElement("div", "col-5 small text-secondary", key);
        effectCol.setAttribute("data-i18n", `common:guildCombatBuffs.${key}Effect`);

        const levelCol = createElement("div", "col-3");
        const levelInput = createElement("input", "form-control");
        levelInput.type = "number";
        levelInput.id = `inputGuildCombatBuff_${key}`;
        levelInput.min = 0;
        levelInput.max = 20;
        levelInput.step = 1;
        levelInput.value = 0;
        levelInput.dataset.guildCombatBuff = key;
        levelInput.addEventListener("input", (event) => {
            player.guildCombatBuffLevels[key] = normalizeGuildCombatShrineLevel(event.target.value);
            updateUI();
        });
        levelInput.addEventListener("change", (event) => {
            event.target.value = normalizeGuildCombatShrineLevel(event.target.value);
        });
        levelCol.appendChild(levelInput);

        row.append(nameCol, effectCol, levelCol);
        rows.push(row);
    }

    list.replaceChildren(...rows);
    setGuildCombatBuffLevels();
}

function refreshAchievementStatics() {
    let tierMap = Object.values(achievementTierMap).sort((a, b) => a.sortIndex - b.sortIndex);
    for(const tier of Object.values(tierMap)) {
        const checks = document.querySelectorAll(`input[data-achievement-hrid][data-tier="${tier.sortIndex}"]`);
        const done = Array.from(checks).filter(cb => cb.checked).length;
        const total = checks.length;

        const stat = document.getElementById(`AchTier${tier.sortIndex}Statics`);
        stat.innerText = `(${done}/${total})`;
        if (done == total) {
            // set to green
            stat.classList.remove("text-secondary");
            stat.classList.add("text-success");
        } else {
            // set to secondary
            stat.classList.remove("text-success");
            stat.classList.add("text-secondary");
        }
    }
}

function initAchievementsModal(){
    let achievementsList = document.getElementById("achievementsList");
    let newChildren = [];
    player.achievements = {};

    let tierMap = Object.values(achievementTierMap).sort((a, b) => a.sortIndex - b.sortIndex);
    for(const tier of Object.values(tierMap)) {
        let detailMap = Object.values(achievementDetailMap).filter((detail) => detail.tierHrid == tier.hrid).sort((a, b) => a.sortIndex - b.sortIndex);
        let detailMapCount = detailMap.length;
        if (detailMapCount <= 0) continue;

        let card = createElement("div", "card");
        let cardHeader = createElement("div", "card-header d-flex align-items-center");

        let cardTitle = createElement("a", "btn", tier.name);
        cardTitle.setAttribute("data-bs-toggle","collapse");
        cardTitle.setAttribute("href", `#AchTier${tier.sortIndex}`);
        cardTitle.setAttribute("data-i18n", "achievementTierNames."+tier.hrid);
        cardHeader.appendChild(cardTitle);

        let bufDesc = createElement("div", "small text-secondary");
        let buffName = createElement("i", "");
        buffName.setAttribute("data-i18n", "buffTypeNames."+tier["buff"].typeHrid);
        bufDesc.appendChild(buffName);
        let buffValue = createElement("i", "");
        buffValue.innerText = ":+" + parseFloat(tier["buff"].ratioBoost==0?tier["buff"].flatBoost:tier["buff"].ratioBoost)*100 + "%";
        bufDesc.appendChild(buffValue);
        cardHeader.appendChild(bufDesc);

        let cardStatics = createElement("div", "ms-auto btn", `(0/${detailMapCount})`);
        cardStatics.id = `AchTier${tier.sortIndex}Statics`;
        cardStatics.dataset.checked = "true";
        cardStatics.addEventListener("click", function (e) {
            const checks = document.querySelectorAll(`input[data-achievement-hrid][data-tier="${tier.sortIndex}"]`);
            for (const check of checks) {
                check.checked = cardStatics.dataset.checked == "true";
                const hrid = check.dataset.achievementHrid;
                player.achievements[hrid] = check.checked;
            }
            cardStatics.dataset.checked = cardStatics.dataset.checked == "true" ? "false" : "true";
            refreshAchievementStatics();
            updateCombatStatsUI();
        });
        cardHeader.appendChild(cardStatics);

        card.appendChild(cardHeader);

        let cardMain = createElement("div", "collapse");
        cardMain.id = `AchTier${tier.sortIndex}`;
        let cardBody = createElement("div", "card-body");

        for (const detail of Object.values(detailMap)) {
            let row = createElement("div", "row mb-2");

            let formCheck = createElement("div", "form-check");
            let input = createElement("input", "form-check-input");
            input.setAttribute("type", "checkbox");
            input.setAttribute("data-tier", tier.sortIndex);
            input.id = `AchDetail${detail.sortIndex}`;
            input.dataset.achievementHrid = detail.hrid;
            input.addEventListener("change", function (e) {
                const hrid = e.target.dataset.achievementHrid;
                player.achievements[hrid] = e.target.checked;

                refreshAchievementStatics();
                updateCombatStatsUI();
            });
            formCheck.appendChild(input);

            let name = createElement("label", "form-check-label", detail.name);
            name.setAttribute("data-i18n", "achievementNames." + detail.hrid);
            name.setAttribute("for", `AchDetail${detail.sortIndex}`);
            formCheck.appendChild(name);
            row.appendChild(formCheck);
            cardBody.appendChild(row);
        }
        cardMain.appendChild(cardBody);
        card.appendChild(cardMain);

        newChildren.push(card);
    }

    achievementsList.replaceChildren(...newChildren);
}

function initEnhancementLevelInput(equipmentType) {
    let inputId = "inputEquipmentEnhancementLevel_";
    if (equipmentType == "main_hand" || equipmentType == "two_hand") {
        inputId += "weapon";
    } else {
        inputId += equipmentType;
    }

    let inputElement = document.getElementById(inputId);
    inputElement.value = 0;
    inputElement.addEventListener("change", enhancementLevelInputHandler);
}

function equipmentSelectHandler(event, type) {
    let equipmentType = "/equipment_types/" + type;

    if (!event.target.value) {
        updateEquipmentState();
        updateUI();
        return;
    }

    let gameItem = itemDetailMap[event.target.value];

    // Weapon select has two handlers because of mainhand and twohand weapons. Ignore the handler with the wrong type
    if (gameItem.equipmentDetail.type != equipmentType) {
        return;
    }

    if (type == "two_hand") {
        document.getElementById("selectEquipment_off_hand").value = "";
        document.getElementById("inputEquipmentEnhancementLevel_off_hand").value = 0;
    }
    if (type == "off_hand" && player.equipment["/equipment_types/two_hand"]) {
        document.getElementById("selectEquipment_weapon").value = "";
        document.getElementById("inputEquipmentEnhancementLevel_weapon").value = 0;
    }

    updateEquipmentState();
    updateUI();
}

function enhancementLevelInputHandler() {
    updateEquipmentState();
    updateUI();
}

function updateEquipmentState() {
    ["head", "body", "legs", "feet", "hands", "main_hand", "two_hand", "off_hand", "pouch", "neck", "earrings", "ring", "back", "charm"].forEach((type) => {
        let equipmentType = "/equipment_types/" + type;
        let selectType = type;
        if (type == "main_hand" || type == "two_hand") {
            selectType = "weapon";
        }

        let equipmentSelect = document.getElementById("selectEquipment_" + selectType);
        let equipmentHrid = equipmentSelect.value;

        if (!equipmentHrid) {
            player.equipment[equipmentType] = null;
            return;
        }

        let gameItem = itemDetailMap[equipmentHrid];

        // Clear old weapon if a weapon of a different type is equipped
        if (gameItem.equipmentDetail.type != equipmentType) {
            player.equipment[equipmentType] = null;
            return;
        }

        let enhancementLevel = Number(document.getElementById("inputEquipmentEnhancementLevel_" + selectType).value);
        player.equipment[equipmentType] = new Equipment(gameItem.hrid, enhancementLevel);
    });
}

// #endregion

// #region Combat Stats

const combatStatFields = [...document.querySelectorAll('[id^="combatStat_"]')].map(element => ({
    stat: element.id.slice('combatStat_'.length),
    row: element.closest('.row'),
}));
const showAllCombatStats = document.getElementById('showAllCombatStats');
showAllCombatStats.checked = localStorage.getItem('mwiShowAllCombatStats') === 'true';
showAllCombatStats.addEventListener('change', () => {
    localStorage.setItem('mwiShowAllCombatStats', String(showAllCombatStats.checked));
    updateCombatStatVisibility();
});

let openingCombatDetails;

function updateWeaponEffectHints() {
    for (const stat of ["parry", "mayhem", "pierce"]) {
        const row = document.getElementById("combatStat_" + stat).parentElement;
        row.title = i18next.t("testWeaponEffects." + stat);
    }
}

function updateCombatStatVisibility() {
    const details = openingCombatDetails;
    const stats = details.combatStats;
    const attackStyles = new Set([stats.combatStyleHrid]);
    let usesMagicHealing = false;
    let usesRetaliation = stats.retaliation > 0;
    let usesThorns = stats.physicalThorns > 0 || stats.elementalThorns > 0;
    for (const [slot, hrid] of abilities.entries()) {
        if (player.intelligenceLevel < abilitySlotsLevelRequirementList[slot + 1]) continue;
        for (const effect of abilityDetailMap[hrid]?.abilityEffects ?? []) {
            if (effect.effectType === '/ability_effect_types/damage') attackStyles.add(effect.combatStyleHrid);
            if (['/ability_effect_types/heal', '/ability_effect_types/revive'].includes(effect.effectType)) usesMagicHealing = true;
            for (const buff of effect.buffs ?? []) {
                if (buff.typeHrid === '/buff_types/retaliation') usesRetaliation = true;
                if (['/buff_types/physical_thorns', '/buff_types/elemental_thorns'].includes(buff.typeHrid)) usesThorns = true;
            }
        }
    }
    const bulwark = player.equipment?.['/equipment_types/two_hand']?.hrid.includes('bulwark');
    for (const { stat, row } of combatStatFields) {
        if (stat === "overallResistance") { row.classList.remove("d-none"); continue; }
        const value = stat === 'maxHitpoints' || stat === 'maxManapoints' ? details[stat] : (stats[stat] ?? details[stat]);
        let relevant = value !== 0 && (stat !== 'focusTraining' || Boolean(stats.focusTraining));
        const attack = /^(stab|slash|smash|ranged|magic)(AccuracyRating|MaxDamage)$/.exec(stat);
        if (attack) {
            relevant = attackStyles.has('/combat_styles/' + attack[1])
                || (stat === 'magicMaxDamage' && usesMagicHealing)
                || (stat === 'smashAccuracyRating' && usesRetaliation);
        } else if (stat === 'defensiveMaxDamage') {
            relevant = bulwark || usesThorns || usesRetaliation;
        }
        row.classList.toggle('d-none', !showAllCombatStats.checked && !relevant);
    }
}

function getSelectedCombatExtras() {
    return {
        testServer: isTestServerMode(),
        mooPass: document.getElementById('mooPassToggle').checked,
        comExp: document.getElementById('comExpToggle').checked ? Number(document.getElementById('comExpInput').value) : 0,
        comDrop: document.getElementById('comDropToggle').checked ? Number(document.getElementById('comDropInput').value) : 0,
        personalBuffs: [],
    };
}

function getSelectedLabyrinthCrates() {
    return Object.keys(LabyrinthSupplyItems).map(key => document.getElementById('select' + key)?.value).filter(Boolean);
}

function getOpeningCombatDetails() {
    // Model the instant before any skill or consumable triggers, on a fresh combatant for every edit.
    const preview = Player.createFromDTO({ ...player, food: [], drinks: [], abilities: [] });
    const labyrinth = document.getElementById('simLabyrinthToggle').checked;
    if (labyrinth) {
        preview.zoneBuffs = getSelectedLabyrinthCrates().flatMap(hrid => labyrinthCrateDetailMap[hrid] ?? []);
    } else if (!document.getElementById('simAllZoneToggle').checked && !document.getElementById('simAllSoloToggle').checked) {
        const selectId = document.getElementById('simDungeonToggle').checked ? 'selectDungeon' : 'selectZone';
        preview.zoneBuffs = actionDetailMap[document.getElementById(selectId).value]?.buffs ?? [];
    }
    preview.extraBuffs = getCombatExtraBuffs(player, getSelectedCombatExtras(), labyrinth);
    preview.generatePermanentBuffs();
    preview.clearBuffs();
    const details = preview.combatDetails;
    const weapon = preview.equipment['/equipment_types/main_hand'] ?? preview.equipment['/equipment_types/two_hand'];
    const baseInterval = weapon?.getCombatStat('attackInterval') ?? 3 * ONE_SECOND;
    // Attack-speed buffs shorten the interval directly. Show the combined speed relative to the weapon.
    return { ...details, combatStats: { ...details.combatStats, attackSpeed: baseInterval / details.combatStats.attackInterval - 1 } };
}

function updateCombatStatsUI() {
    openingCombatDetails = getOpeningCombatDetails();

    let combatStyleElement = document.getElementById("combatStat_combatStyleHrid");
    let combatStyle = openingCombatDetails.combatStats.combatStyleHrid;
    combatStyleElement.setAttribute("data-i18n", "combatStyleNames." + combatStyle);
    combatStyleElement.textContent = getLocalizedHistoryValue(combatStyleElement.dataset.i18n, combatStyleDetailMap[combatStyle].name);

    let damageTypeElement = document.getElementById("combatStat_damageType");
    let damageType = damageTypeDetailMap[openingCombatDetails.combatStats.damageType];
    damageTypeElement.setAttribute("data-i18n", "damageTypeNames." + damageType.hrid);
    damageTypeElement.textContent = getLocalizedHistoryValue(damageTypeElement.dataset.i18n, damageType.name);

    let attackIntervalElement = document.getElementById("combatStat_attackInterval");
    attackIntervalElement.innerHTML = (openingCombatDetails.combatStats.attackInterval / 1e9).toLocaleString() + "s";

    let primaryTrainingElement = document.getElementById("combatStat_primaryTraining");
    let primaryTraining = openingCombatDetails.combatStats.primaryTraining;
    primaryTrainingElement.setAttribute("data-i18n", "skillNames." + primaryTraining);
    primaryTrainingElement.textContent = getLocalizedHistoryValue(primaryTrainingElement.dataset.i18n, primaryTraining);

    let focusTrainingElement = document.getElementById("combatStat_focusTraining");
    let focusTraining = openingCombatDetails.combatStats.focusTraining;
    if (focusTraining) {
        focusTrainingElement.setAttribute("data-i18n", "skillNames." + focusTraining);
    } else {
        focusTrainingElement.setAttribute("data-i18n", "characterSelectPage.slots.empty");
    }
    focusTrainingElement.textContent = getLocalizedHistoryValue(focusTrainingElement.dataset.i18n, focusTraining || 'Empty');

    [
        "maxHitpoints",
        "maxManapoints",
        "stabAccuracyRating",
        "stabMaxDamage",
        "slashAccuracyRating",
        "slashMaxDamage",
        "smashAccuracyRating",
        "smashMaxDamage",
        "rangedAccuracyRating",
        "rangedMaxDamage",
        "magicAccuracyRating",
        "magicMaxDamage",
        "defensiveMaxDamage",
        "stabEvasionRating",
        "slashEvasionRating",
        "smashEvasionRating",
        "rangedEvasionRating",
        "magicEvasionRating",
        "totalArmor",
        "totalWaterResistance",
        "totalNatureResistance",
        "totalFireResistance",
        "overallResistance",
        "totalThreat"
    ].forEach((stat) => {
        let element = document.getElementById("combatStat_" + stat);
        element.innerHTML = Math.floor(openingCombatDetails[stat]);
    });

    [
        "abilityHaste",
        "tenacity"
    ].forEach((stat) => {
        let element = document.getElementById("combatStat_" + stat);
        element.innerHTML = Math.floor(openingCombatDetails.combatStats[stat]);
    });

    [
        "physicalAmplify",
        "waterAmplify",
        "natureAmplify",
        "fireAmplify",
        "healingAmplify",
        "lifeSteal",
        "hpRegenPer10",
        "mpRegenPer10",
        "physicalThorns",
        "elementalThorns",
        "criticalRate",
        "criticalDamage",
        "combatExperience",
        "combatDropRate",
        "combatDropQuantity",
        "combatRareFind",
        "taskDamage",
        "armorPenetration",
        "waterPenetration",
        "naturePenetration",
        "firePenetration",
        "manaLeech",
        "castSpeed",
        "parry",
        "mayhem",
        "pierce",
        "curse",
        "fury",
        "weaken",
        "ripple",
        "bloom",
        "blaze",
        "finisher",
        "attackSpeed",
        "autoAttackDamage",
        "abilityDamage",
        "drinkConcentration",
        "foodHaste",
        "staminaExperience",
        "intelligenceExperience",
        "attackExperience",
        "defenseExperience",
        "meleeExperience",
        "rangedExperience",
        "magicExperience"

    ].forEach((stat) => {
        let element = document.getElementById("combatStat_" + stat);
        let value = (100 * openingCombatDetails.combatStats[stat]).toLocaleString([], {
            minimumFractionDigits: 0,
            maximumFractionDigits: 4,
        });
        element.innerHTML = value + "%";
    });
    updateCombatStatVisibility();
}

// #endregion

// #region Level

function initLevelSection() {
    ["stamina", "intelligence", "attack", "melee", "defense", "ranged", "magic"].forEach((skill) => {
        let levelInput = document.getElementById("inputLevel_" + skill);
        levelInput.value = 1;
        levelInput.addEventListener("change", levelInputHandler);
    });
}

function levelInputHandler() {
    updateLevels();
    updateUI();
}

function updateLevels() {
    ["stamina", "intelligence", "attack", "melee", "defense", "ranged", "magic"].forEach((skill) => {
        let levelInput = document.getElementById("inputLevel_" + skill);
        player[skill + "Level"] = Number(levelInput.value);
    });
    updateCombatLevel();
}

function calcCombatLevel(staminaLevel, intelligenceLevel, defenseLevel, attackLevel, meleeLevel, rangedLevel, magicLevel) {
    return 0.1 * (staminaLevel + intelligenceLevel + attackLevel + defenseLevel + Math.max(meleeLevel, rangedLevel, magicLevel)) + 
        0.5 * Math.max(attackLevel, defenseLevel, meleeLevel, rangedLevel, magicLevel)
    ;
}


function updateCombatLevel() {
    let staminaLevel = player["staminaLevel"];
    let intelligenceLevel = player["intelligenceLevel"];
    let defenseLevel = player["defenseLevel"];
    let attackLevel = player["attackLevel"];
    let meleeLevel = player["meleeLevel"];
    let rangedLevel = player["rangedLevel"];
    let magicLevel = player["magicLevel"];

    let levelInput = document.getElementById("inputLevel_combat");
    levelInput.value = parseFloat(calcCombatLevel(staminaLevel, intelligenceLevel, defenseLevel, attackLevel, meleeLevel, rangedLevel, magicLevel).toFixed(1));
}

// #endregion

// #region Food

function initFoodSection() {
    for (let i = 0; i < 3; i++) {
        let element = document.getElementById("selectFood_" + i);

        let gameFoods = Object.values(itemDetailMap)
            .filter((item) => item.categoryHrid == "/item_categories/food")
            .sort((a, b) => a.sortIndex - b.sortIndex);

        for (const food of Object.values(gameFoods)) {
            let opt = new Option(food.name, food.hrid);
            opt.setAttribute("data-i18n", "itemNames." + food.hrid);
            element.add(opt);
        }

        element.addEventListener("change", foodSelectHandler);
    }
}

function foodSelectHandler() {
    updateFoodState();
    updateUI();
}

function updateFoodState() {
    for (let i = 0; i < 3; i++) {
        let foodSelect = document.getElementById("selectFood_" + i);
        food[i] = foodSelect.value;
        if (food[i] && !triggerMap[food[i]]) {
            let gameItem = itemDetailMap[food[i]];
            triggerMap[food[i]] = structuredClone(gameItem.consumableDetail.defaultCombatTriggers);
        }
    }
}

function updateFoodUI() {
    for (let i = 0; i < 3; i++) {
        let selectElement = document.getElementById("selectFood_" + i);
        let triggerButton = document.getElementById("buttonFoodTrigger_" + i);

        selectElement.disabled = i >= openingCombatDetails.combatStats.foodSlots;
        triggerButton.disabled = i >= openingCombatDetails.combatStats.foodSlots || !food[i];
    }
}

// #endregion

// #region Drinks

function initDrinksSection() {
    for (let i = 0; i < 3; i++) {
        let element = document.getElementById("selectDrink_" + i);

        const gameDrinks = getCombatDrinksForEditor();

        for (const drink of Object.values(gameDrinks)) {
            let opt = new Option(drink.name, drink.hrid);
            opt.disabled = !itemDetailMap[drink.hrid];
            opt.setAttribute("data-i18n", "itemNames." + drink.hrid);
            element.add(opt);
        }

        element.addEventListener("change", drinkSelectHandler);
        const group = wrapQuickSwitchSelect(element);
        group.classList.add('drink-quick-switch');
        for (const [direction, symbol, suffix] of [[1, '↑', 'up'], [-1, '↓', 'down']]) {
            group.append(quickSwitchButton(symbol, `buttonDrinkQuality_${i}_${suffix}`, () => {
                const target = drinkQualityTarget(element.value, direction, itemDetailMap);
                if (!target || element.disabled) return;
                element.value = target;
                element.dispatchEvent(new Event('change', { bubbles: true }));
            }));
        }
    }
}

function drinkSelectHandler() {
    updateDrinksState();
    updateDrinksUI();
}

function updateDrinksState() {
    for (let i = 0; i < 3; i++) {
        let drinkSelect = document.getElementById("selectDrink_" + i);
        drinks[i] = drinkSelect.value;
        if (drinks[i] && itemDetailMap[drinks[i]] && !triggerMap[drinks[i]]) {
            let gameItem = itemDetailMap[drinks[i]];
            triggerMap[drinks[i]] = structuredClone(gameItem.consumableDetail.defaultCombatTriggers);
        }
    }
}

function updateDrinksUI() {
    for (let i = 0; i < 3; i++) {
        let selectElement = document.getElementById("selectDrink_" + i);
        let triggerButton = document.getElementById("buttonDrinkTrigger_" + i);

        selectElement.disabled = i >= openingCombatDetails.combatStats.drinkSlots;
        triggerButton.disabled = i >= openingCombatDetails.combatStats.drinkSlots || !itemDetailMap[drinks[i]];
        for (const [direction, suffix, key, fallback] of [[1, 'up', 'upgradeDrink', 'Upgrade drink quality'],
            [-1, 'down', 'downgradeDrink', 'Downgrade drink quality']]) {
            const button = document.getElementById(`buttonDrinkQuality_${i}_${suffix}`);
            button.disabled = selectElement.disabled || !drinkQualityTarget(selectElement.value, direction, itemDetailMap);
            setQuickSwitchLabel(button, key, fallback);
        }
    }
}

// #endregion

// #region Abilities
let knownAbilityLevels = {};
let learnedAbilityLevels = {};
const abilityPickerRefreshers = [];
function captureAbilityLevels() {
    for (let i = 0; i < 5; i++) {
        const hrid = document.getElementById('selectAbility_' + i).value;
        const level = Number(document.getElementById('inputAbilityLevel_' + i).value);
        if (hrid && Number.isInteger(level) && level >= 1 && level <= 400) knownAbilityLevels[hrid] = level;
    }
    return { ...knownAbilityLevels };
}
function abilityPickerName(hrid) {
    return hrid ? getLocalizedHistoryValue('abilityNames.' + hrid, abilityDetailMap[hrid]?.name ?? hrid)
        : getLocalizedHistoryValue('characterSelectPage.slots.empty', 'Empty');
}


function initAbilitiesSection() {
    for (let i = 0; i < 5; i++) {
        let selectElement = document.getElementById("selectAbility_" + i);
        let inputElement = document.getElementById("inputAbilityLevel_" + i);

        inputElement.value = 1;

        let gameAbilities;
        if (i == 0) {
            gameAbilities = Object.values(abilityDetailMap).filter(x => x.isSpecialAbility).sort((a, b) => a.sortIndex - b.sortIndex);
        } else {
            gameAbilities = Object.values(abilityDetailMap).filter(x => !x.isSpecialAbility && x.hrid !== "/abilities/dragonbreath").sort((a, b) => a.sortIndex - b.sortIndex);
        }


        for (const ability of Object.values(gameAbilities)) {
            if (ability.hrid === "/abilities/promote") continue;
            let opt = new Option(ability.name, ability.hrid);
            opt.setAttribute("data-i18n", "abilityNames." + ability.hrid);
            selectElement.add(opt);
        }

        selectElement.addEventListener("change", abilitySelectHandler);
        inputElement.addEventListener('input', captureAbilityLevels);
        abilityPickerRefreshers.push(attachAbilityPicker(selectElement, {
            getName: abilityPickerName, getLevels: captureAbilityLevels,
            getLearnedLevels: () => learnedAbilityLevels,
            getRecommendation: () => {
                const weapon = itemDetailMap[document.getElementById('selectEquipment_weapon').value];
                const profile = inferAbilityWeaponProfile(weapon);
                return {
                    accepts: hrid => isAbilityRecommended(abilityDetailMap[hrid], profile),
                    description: profile
                        ? getLocalizedHistoryValue('common:abilityWeaponRoles.' + profile.role, profile.role)
                            + ' · ' + getSimulationHistoryItemName(weapon.hrid)
                        : getLocalizedHistoryValue('common:abilityRecommendationNoWeapon', 'No recognized weapon; showing all skills.'),
                };
            },
            getDescription: hrid => getAbilityDescription(abilityDetailMap[hrid], isTestServerMode(),
                (key, fallback) => getLocalizedHistoryValue("common:" + key, fallback)),
            getDetails: hrid => abilityDetailMap[hrid],
            effectLabel: (key, fallback) => getLocalizedHistoryValue("common:abilityEffectLabels." + key, fallback),
            labels: () => ({ choose: getLocalizedHistoryValue('common:chooseAbilityIcon', 'Choose ability'),
                close: getLocalizedHistoryValue('common:closeAbilityPicker', 'Close'),
                search: getLocalizedHistoryValue('common:searchAbility', 'Search abilities'),
                learned: getLocalizedHistoryValue('common:learnedAbilities', 'Learned abilities'),
                recommended: getLocalizedHistoryValue('common:recommendedAbilities', 'Smart recommendations'),
                recommendationHint: getLocalizedHistoryValue('common:abilityRecommendationHint', 'Filter by weapon style and element; keep healing, defense and team auras. This is not a damage ranking.'),
                noMatches: getLocalizedHistoryValue('common:noMatchingAbilities', 'No matching learned abilities. Import character skills first.'),
                mana: getLocalizedHistoryValue('common:abilityMana', 'Mana cost'),
                cooldown: getLocalizedHistoryValue('common:abilityCooldown', 'Base cooldown'),
                cast: getLocalizedHistoryValue('common:abilityCast', 'Base cast time'),
                effects: getLocalizedHistoryValue('common:abilityBaseEffects', 'Base effects at this ability level'),
            }),
        }));
    }

    document.getElementById('abilityOrderSwitch').addEventListener('change', function() {
            const gear = document.getElementById('gearLabel');
            const arrow = document.getElementById('arrowLabel');
            
            if (this.checked) {
                gear.classList.remove('text-primary', 'fw-bold');
                gear.classList.add('text-secondary');
                
                arrow.classList.remove('text-secondary');
                arrow.classList.add('text-primary', 'fw-bold');
            } else {
                gear.classList.remove('text-secondary');
                gear.classList.add('text-primary', 'fw-bold');
                
                arrow.classList.remove('text-primary', 'fw-bold');
                arrow.classList.add('text-secondary');
            }

            for (let i = 0; i < 5; i++) {
                let triggerButton = document.getElementById("buttonAbilityTrigger_" + i);
                triggerButton.parentElement.style.display = this.checked ? 'none' : 'block';
                let moveButton = document.getElementById("selectAbilityMoveUp_" + i);
                moveButton.parentElement.style.display = this.checked ? 'block' : 'none';
            }
        });

}

function abilitySelectHandler(event) {
    if (event?.target) {
        const slot = Number(event.target.id.split('_').pop());
        const input = document.getElementById('inputAbilityLevel_' + slot);
        const previous = abilities[slot];
        const oldLevel = Number(input.value);
        if (previous && Number.isInteger(oldLevel) && oldLevel >= 1 && oldLevel <= 400) knownAbilityLevels[previous] = oldLevel;
        input.value = String(knownAbilityLevels[event.target.value] ?? 1);
    }
    updateAbilityState();
    updateAbilityUI();
}

function updateAbilityState() {
    for (let i = 0; i < 5; i++) {
        let abilitySelect = document.getElementById("selectAbility_" + i);
        abilities[i] = abilitySelect.value;
        if (abilities[i] && !triggerMap[abilities[i]]) {
            let gameAbility = abilityDetailMap[abilities[i]];
            triggerMap[abilities[i]] = structuredClone(gameAbility.defaultCombatTriggers);
        }
    }
}

function updateAbilityUI() {
    for (let i = 0; i < 5; i++) {
        let selectElement = document.getElementById("selectAbility_" + i);
        let inputElement = document.getElementById("inputAbilityLevel_" + i);
        let triggerButton = document.getElementById("buttonAbilityTrigger_" + i);

        selectElement.disabled = player.intelligenceLevel < abilitySlotsLevelRequirementList[i + 1];
        inputElement.disabled = player.intelligenceLevel < abilitySlotsLevelRequirementList[i + 1];
        triggerButton.disabled = player.intelligenceLevel < abilitySlotsLevelRequirementList[i + 1] || !abilities[i];
        let moveUpButton = document.getElementById("selectAbilityMoveUp_" + i);
        moveUpButton.onclick = () => swapAbilityOrder(i, -1);
    }
    abilityPickerRefreshers.forEach(refresh => refresh());
    updateCombatStatVisibility();
}

function swapAbilityOrder(abilityIndex, step) {
    const swapIndex = abilityIndex + step;
    if (swapIndex < 0 || swapIndex > 4) {
        return;
    }

    let abilitySelect = document.getElementById("selectAbility_" + abilityIndex);
    let abilityLevelInput = document.getElementById("inputAbilityLevel_" + abilityIndex);

    const tempAbility = abilities[abilityIndex];
    abilities[abilityIndex] = abilities[swapIndex];
    abilities[swapIndex] = tempAbility;

    const tempLevel = abilityLevelInput.value;
    abilityLevelInput.value = document.getElementById("inputAbilityLevel_" + swapIndex).value;
    document.getElementById("inputAbilityLevel_" + swapIndex).value = tempLevel;

    abilitySelect.value = document.getElementById("selectAbility_" + (swapIndex)).value;
    document.getElementById("selectAbility_" + swapIndex).value = abilities[swapIndex];

    updateAbilityState();
    updateAbilityUI();
}

// #endregion

// #region Trigger

function initTriggerModal() {
    let modal = document.getElementById("triggerModal");
    modal.addEventListener("show.bs.modal", (event) => triggerModalShownHandler(event));

    let triggerSaveButton = document.getElementById("buttonTriggerModalSave");
    triggerSaveButton.addEventListener("click", (event) => triggerModalSaveHandler(event));

    let triggerAddButton = document.getElementById("buttonAddTrigger");
    triggerAddButton.addEventListener("click", (event) => triggerAddButtonHandler(event));

    let triggerDefaultButton = document.getElementById("buttonDefaultTrigger");
    triggerDefaultButton.addEventListener("click", (event) => triggerDefaultButtonHandler(event));

    for (let i = 0; i < 4; i++) {
        let triggerDependencySelect = document.getElementById("selectTriggerDependency_" + i);
        let triggerConditionSelect = document.getElementById("selectTriggerCondition_" + i);
        let triggerComparatorSelect = document.getElementById("selectTriggerComparator_" + i);
        let triggerValueInput = document.getElementById("inputTriggerValue_" + i);
        let triggerRemoveButton = document.getElementById("buttonRemoveTrigger_" + i);

        triggerDependencySelect.addEventListener("change", (event) => triggerDependencySelectHandler(event, i));
        triggerConditionSelect.addEventListener("change", (event) => triggerConditionSelectHandler(event, i));
        triggerComparatorSelect.addEventListener("change", (event) => triggerComparatorSelectHander(event, i));
        triggerValueInput.addEventListener("change", (event) => triggerValueInputHandler(event, i));
        triggerRemoveButton.addEventListener("click", (event) => triggerRemoveButtonHandler(event, i));
    }
}

function triggerModalShownHandler(event) {
    let triggerButton = event.relatedTarget;

    let triggerType = triggerButton.getAttribute("data-bs-triggertype");
    let triggerIndex = Number(triggerButton.getAttribute("data-bs-triggerindex"));

    let triggerTarget;
    switch (triggerType) {
        case "food":
            triggerTarget = food[triggerIndex];
            break;
        case "drink":
            triggerTarget = drinks[triggerIndex];
            break;
        case "ability":
            triggerTarget = abilities[triggerIndex];
            break;
    }

    let triggerTargetnput = document.getElementById("inputModalTriggerTarget");
    triggerTargetnput.value = triggerTarget;
    modalTriggers = triggerMap[triggerTarget];
    updateTriggerModal();
}

function triggerModalSaveHandler(event) {
    let triggerTargetnput = document.getElementById("inputModalTriggerTarget");
    let triggerTarget = triggerTargetnput.value;

    triggerMap[triggerTarget] = modalTriggers;
}

function triggerDependencySelectHandler(event, index) {
    modalTriggers[index].dependencyHrid = event.target.value;
    modalTriggers[index].conditionHrid = "";
    modalTriggers[index].comparatorHrid = "";
    modalTriggers[index].value = 0;

    updateTriggerModal();
}

function triggerConditionSelectHandler(event, index) {
    modalTriggers[index].conditionHrid = event.target.value;
    modalTriggers[index].comparatorHrid = "";
    modalTriggers[index].value = 0;

    updateTriggerModal();
}

function triggerComparatorSelectHander(event, index) {
    modalTriggers[index].comparatorHrid = event.target.value;

    updateTriggerModal();
}

function triggerValueInputHandler(event, index) {
    modalTriggers[index].value = Number(event.target.value);

    updateTriggerModal();
}

function triggerRemoveButtonHandler(event, index) {
    modalTriggers.splice(index, 1);

    updateTriggerModal();
}

function triggerAddButtonHandler(event) {
    if (modalTriggers.length == 4) {
        return;
    }

    modalTriggers.push({
        dependencyHrid: "",
        conditionHrid: "",
        comparatorHrid: "",
        value: 0,
    });

    updateTriggerModal();
}

function triggerDefaultButtonHandler(event) {
    let triggerTargetnput = document.getElementById("inputModalTriggerTarget");
    let triggerTarget = triggerTargetnput.value;

    if (triggerTarget.startsWith("/items/")) {
        modalTriggers = structuredClone(itemDetailMap[triggerTarget].consumableDetail.defaultCombatTriggers);
    } else {
        modalTriggers = structuredClone(abilityDetailMap[triggerTarget].defaultCombatTriggers);
    }

    updateTriggerModal();
}

function updateTriggerModal() {
    let triggerStartTextElement = document.getElementById("triggerStartText");
    if (modalTriggers.length == 0) {
        triggerStartTextElement.innerHTML = "Activate as soon as it's off cooldown";
    } else {
        triggerStartTextElement.innerHTML = "Activate when:";
    }

    let triggerAddButton = document.getElementById("buttonAddTrigger");
    triggerAddButton.disabled = modalTriggers.length == 4;

    let triggersValid = true;

    for (let i = 0; i < 4; i++) {
        let triggerElement = document.getElementById("modalTrigger_" + i);

        if (!modalTriggers[i]) {
            hideElement(triggerElement);
            continue;
        }

        showElement(triggerElement);

        let triggerDependencySelect = document.getElementById("selectTriggerDependency_" + i);
        let triggerConditionSelect = document.getElementById("selectTriggerCondition_" + i);
        let triggerComparatorSelect = document.getElementById("selectTriggerComparator_" + i);
        let triggerValueInput = document.getElementById("inputTriggerValue_" + i);

        showElement(triggerDependencySelect);
        fillTriggerDependencySelect(triggerDependencySelect);

        if (modalTriggers[i].dependencyHrid == "") {
            hideElement(triggerConditionSelect);
            hideElement(triggerComparatorSelect);
            hideElement(triggerValueInput);
            triggersValid = false;
            continue;
        }

        triggerDependencySelect.value = modalTriggers[i].dependencyHrid;
        showElement(triggerConditionSelect);
        fillTriggerConditionSelect(triggerConditionSelect, modalTriggers[i].dependencyHrid);

        if (modalTriggers[i].conditionHrid == "") {
            hideElement(triggerComparatorSelect);
            hideElement(triggerValueInput);
            triggersValid = false;
            continue;
        }

        triggerConditionSelect.value = modalTriggers[i].conditionHrid;
        showElement(triggerComparatorSelect);
        fillTriggerComparatorSelect(triggerComparatorSelect, modalTriggers[i].conditionHrid);

        if (modalTriggers[i].comparatorHrid == "") {
            hideElement(triggerValueInput);
            triggersValid = false;
            continue;
        }

        triggerComparatorSelect.value = modalTriggers[i].comparatorHrid;

        if (combatTriggerComparatorDetailMap[modalTriggers[i].comparatorHrid].allowValue) {
            showElement(triggerValueInput);
            triggerValueInput.value = modalTriggers[i].value;
        } else {
            hideElement(triggerValueInput);
        }
    }

    let triggerSaveButton = document.getElementById("buttonTriggerModalSave");
    triggerSaveButton.disabled = !triggersValid;

    updateContent();
}

function fillTriggerDependencySelect(element) {
    element.length = 0;
    element.add(new Option("", ""));

    for (const dependency of Object.values(combatTriggerDependencyDetailMap).sort(
        (a, b) => a.sortIndex - b.sortIndex
    )) {
        let opt = new Option(dependency.name, dependency.hrid);
        opt.setAttribute("data-i18n", "combatTriggerDependencyNames." + dependency.hrid);
        element.add(opt);
    }
}

function fillTriggerConditionSelect(element, dependencyHrid) {
    let dependency = combatTriggerDependencyDetailMap[dependencyHrid];

    let conditions;
    if (dependency.isSingleTarget) {
        conditions = Object.values(combatTriggerConditionDetailMap).filter((condition) => condition.isSingleTarget);
    } else {
        conditions = Object.values(combatTriggerConditionDetailMap).filter((condition) => condition.isMultiTarget);
    }

    element.length = 0;
    element.add(new Option("", ""));

    for (const condition of Object.values(conditions).sort((a, b) => a.sortIndex - b.sortIndex)) {
        let opt = new Option(condition.name, condition.hrid);
        opt.setAttribute("data-i18n", "combatTriggerConditionNames." + condition.hrid);
        element.add(opt);
    }
}

function fillTriggerComparatorSelect(element, conditionHrid) {
    let condition = combatTriggerConditionDetailMap[conditionHrid];

    let comparators = condition.allowedComparatorHrids.map((hrid) => combatTriggerComparatorDetailMap[hrid]);

    element.length = 0;
    element.add(new Option("", ""));

    for (const comparator of Object.values(comparators).sort((a, b) => a.sortIndex - b.sortIndex)) {
        let opt = new Option(comparator.name, comparator.hrid);
        opt.setAttribute("data-i18n", "combatTriggerComparatorNames." + comparator.hrid);
        element.add(opt);
    }
}

function hideElement(element) {
    element.classList.remove("d-flex");
    element.classList.add("d-none");
}

function showElement(element) {
    element.classList.remove("d-none");
    element.classList.add("d-flex");
}

// #endregion

// #region Zones

function captureCombatProfileTeam() {
    savePreviousPlayer(currentPlayerTabId);
    return {
        players: { ...playerDataMap },
        names: Object.fromEntries([1, 2, 3, 4, 5].map(slot => [slot, getCleanPlayerTabName(slot)])),
        selected: [...document.querySelectorAll(".player-checkbox:checked")].map(input => input.id),
        active: currentPlayerTabId,
    };
}

// Retain test-only equipment when visiting the live profile, without passing
// unavailable items into its editor or engine. Explicit replacements take priority.
const parkedTestEquipment = new Map();
function restoreCombatProfileTeam(draft) {
    for (const slot of [1, 2, 3, 4, 5]) {
        const saved = JSON.parse(draft.players[slot]);
        const gear = saved?.player?.equipment;
        if (!Array.isArray(gear)) throw new Error("Invalid team draft");
        if (!isTestServerMode()) {
            parkedTestEquipment.set(slot, gear.filter(item => !itemDetailMap[item.itemHrid]));
            saved.player.equipment = gear.filter(item => itemDetailMap[item.itemHrid]);
        } else {
            for (const item of parkedTestEquipment.get(slot) ?? []) {
                const conflict = gear.some(other => other.itemLocationHrid === item.itemLocationHrid
                    || (other.itemLocationHrid.endsWith('_hand') && item.itemLocationHrid.endsWith('_hand')
                        && [other, item].some(entry => entry.itemLocationHrid.endsWith('/two_hand'))));
                if (!conflict && itemDetailMap[item.itemHrid]) gear.push(item);
            }
        }
        draft.players[slot] = JSON.stringify(saved);
    }
    playerDataMap = structuredClone(draft.players);
    for (const slot of [1, 2, 3, 4, 5]) document.getElementById(`player${slot}-tab`).textContent = draft.names?.[slot] || `Player ${slot}`;
    currentPlayerTabId = /^[1-5]$/.test(String(draft.active)) ? String(draft.active) : "1";
    player = new Player();
    updateNextPlayer(currentPlayerTabId);
    updatePlayerCheckboxLabels();
    document.querySelectorAll(".player-checkbox").forEach(input => input.checked = draft.selected?.includes(input.id) === true);
    bootstrap.Tab.getOrCreateInstance(document.getElementById(`player${currentPlayerTabId}-tab`)).show();
    updateState(); updateUI();
    buildScoreView?.refreshAll();
}

function refreshCombatProfileOptions() {
    equipmentRefinementTargets = refinementTargets(itemDetailMap);
    for (const [slot, types] of Object.entries({ weapon: ['main_hand', 'two_hand'], off_hand: ['off_hand'], hands: ['hands'] })) {
        const select = document.getElementById('selectEquipment_' + slot);
        select.replaceChildren(select.options[0]);
        for (const type of types) appendEquipmentOptions(select, type);
    }
    for (let slot = 0; slot < 3; slot++) {
        const select = document.getElementById(`selectDrink_${slot}`), previous = select.value;
        const empty = new Option("Empty", ""); empty.dataset.i18n = "characterSelectPage.slots.empty";
        select.replaceChildren(empty);
        for (const item of getCombatDrinksForEditor()) {
            const option = new Option(item.name, item.hrid); option.dataset.i18n = "itemNames." + item.hrid;
            option.disabled = !itemDetailMap[item.hrid]; select.add(option);
        }
        select.value = [...select.options].some(option => option.value === previous) ? previous : "";
    }
    populateZoneSelect();
    populateZoneCheckboxes();
    const dungeon = document.getElementById("selectDungeon"), previous = dungeon.value;
    dungeon.replaceChildren();
    for (const action of Object.values(actionDetailMap).filter(action => action.category === "/action_categories/combat/dungeons").sort((a, b) => a.sortIndex - b.sortIndex)) {
        const option = new Option(action.name, action.hrid); option.dataset.i18n = "actionNames." + action.hrid; dungeon.add(option);
    }
    if ([...dungeon.options].some(option => option.value === previous)) dungeon.value = previous;
    updateTempleDetails();
}

function clearCombatProfileResults() {
    currentSimResults = {}; lastSimulationExperienceSnapshot = {};
    for (const suffix of ["Kills", "PlayerDeaths", "ExperienceGain", "ConsumablesUsed", "ManaUsed", "HealthRestored", "ManaRestored",
        "TotalDamageDone", "TotalDamageTaken", "Drops", "FragmentTimeCost"]) {
        document.getElementById("simulationResult" + suffix)?.replaceChildren();
    }
    document.getElementById("buttonExperienceLevelCalculator").disabled = true;
    document.getElementById("buttonShowAllSimData").style.display = "none";
    document.getElementById("fragmentTimeCostSection").classList.add("d-none");
    for (let index = 1; index <= 64; index++) {
        for (const kind of ["DamageDone", "DamageTaken"]) {
            document.getElementById(`simulationResult${kind}Enemy${index}`).replaceChildren();
            hideElement(document.getElementById(`simulationResult${kind}AccordionEnemy${index}`));
        }
    }
    for (const id of ["simulationBossTime", "simulationHpSpent"]) document.getElementById(id).replaceChildren();
    for (const id of ["simulationBossTimeHeading", "simulationHpSpentHeading", "combatChartsContainer"]) document.getElementById(id).classList.add("d-none");
    renderWipeEvents({ wipeEvents: [] });
    resetDamageDetails(); destroyChart("hpChart"); destroyChart("mpChart");
    progressbar.style.width = "0%"; progressbar.textContent = "";
}

function initTestServerToggle() {
    const toggle = document.getElementById("testServerToggle");
    updateTestServerButton();
    const switchProfile = createCombatProfileSwitch({
        isEnabled: isTestServerMode, setProfile: setCombatDataProfile,
        captureTeam: captureCombatProfileTeam, restoreTeam: restoreCombatProfileTeam,
        refreshOptions: refreshCombatProfileOptions, clearResults: clearCombatProfileResults,
        stopSimulation: () => { if (buttonStartSimulation.disabled) buttonStopSimulation.click(); },
        preferences: localStorage,
    });
    toggle.addEventListener("click", () => {
        try {
            switchProfile(!isTestServerMode());
            loadSimulationPlans();
            renderSimulationPlanTargetSelector();
            renderSimulationHistory();
        }
        catch (error) { showErrorModal(String(error)); }
        finally { updateTestServerButton(); }
    });
}

function updateTestServerButton() {
    updateWeaponEffectHints();
    const button = document.getElementById("testServerToggle"), enabled = isTestServerMode();
    button.setAttribute("aria-pressed", String(enabled));
    button.classList.toggle("btn-secondary", enabled);
    button.classList.toggle("btn-outline-secondary", !enabled);
}

function populateZoneCheckboxes() {
    for (const [boxId, className, allId, solo] of [["zoneCheckBox", "zone-checkbox", "checkAllZones", false], ["soloCheckBox", "solo-checkbox", "checkAllSolos", true]]) {
        const box = document.getElementById(boxId), all = document.getElementById(allId);
        const previous = new Set([...box.querySelectorAll("input." + className + ":checked")].map(input => input.id));
        box.querySelectorAll("input." + className).forEach(input => input.closest(".form-check").remove());
        const zones = Object.values(actionDetailMap).filter(action => action.type === "/action_types/combat"
            && action.category !== "/action_categories/combat/dungeons"
            && (solo ? action.combatZoneInfo?.fightInfo?.randomSpawnInfo?.maxSpawnCount === 1 : action.combatZoneInfo?.fightInfo?.randomSpawnInfo?.maxSpawnCount > 1)).sort((a, b) => a.sortIndex - b.sortIndex);
        for (const zone of zones) {
            const row = document.createElement("div"); row.className = "form-check";
            const input = document.createElement("input"); input.className = "form-check-input " + className;
            input.type = "checkbox"; input.id = zone.hrid; input.checked = all.checked || previous.has(zone.hrid);
            const label = document.createElement("label"); label.className = "form-check-label";
            label.htmlFor = zone.hrid; label.dataset.i18n = "actionNames." + zone.hrid; label.textContent = zone.name;
            row.append(input, label); box.append(row);
        }
    }
}

function populateZoneSelect(preferredZoneHrid = document.getElementById("selectZone")?.value) {
    preferredZoneHrid = resolveCombatZoneHrid(preferredZoneHrid);
    const zoneSelect = document.getElementById("selectZone");
    const allowSoloToggle = document.getElementById("allowSoloZoneToggle");
    const zones = getSelectableCombatZones(actionDetailMap, allowSoloToggle?.checked === true);

    zoneSelect.replaceChildren();
    for (const zone of zones) {
        const option = new Option(zone.name, zone.hrid);
        option.setAttribute("data-i18n", "actionNames." + zone.hrid);
        zoneSelect.add(option);
    }

    if (preferredZoneHrid && zones.some((zone) => zone.hrid === preferredZoneHrid)) {
        zoneSelect.value = preferredZoneHrid;
    }

    if (i18next.isInitialized) {
        zoneSelect.querySelectorAll("option[data-i18n]").forEach((option) => {
            option.textContent = i18next.t(option.getAttribute("data-i18n"));
        });
    }

    return zoneSelect.value;
}

function setSimulationZoneSelection(zoneHrid, { revealSolo = true } = {}) {
    zoneHrid = resolveCombatZoneHrid(zoneHrid);
    const zoneSelect = document.getElementById("selectZone");
    const allowSoloToggle = document.getElementById("allowSoloZoneToggle");
    const action = actionDetailMap[zoneHrid];

    if (revealSolo && isSingleMonsterCombatAction(action) && !allowSoloToggle.checked) {
        allowSoloToggle.checked = true;
        localStorage.setItem(ALLOW_SOLO_ZONE_STORAGE_KEY, "true");
        populateZoneSelect(zoneHrid);
    } else if (![...zoneSelect.options].some((option) => option.value === zoneHrid)) {
        populateZoneSelect(zoneHrid);
    }

    if ([...zoneSelect.options].some((option) => option.value === zoneHrid)) {
        zoneSelect.value = zoneHrid;
        return true;
    }
    return false;
}

function initZones() {
    const zoneSelect = document.getElementById("selectZone");
    const allowSoloToggle = document.getElementById("allowSoloZoneToggle");
    allowSoloToggle.checked = localStorage.getItem(ALLOW_SOLO_ZONE_STORAGE_KEY) === "true";
    populateZoneSelect();
    allowSoloToggle.addEventListener("change", () => {
        const preferredZoneHrid = zoneSelect.value;
        localStorage.setItem(ALLOW_SOLO_ZONE_STORAGE_KEY, String(allowSoloToggle.checked));
        populateZoneSelect(preferredZoneHrid);
    });


    let zoneCheckBox = document.getElementById("zoneCheckBox");
    let checkAllZonesToggle = document.getElementById('checkAllZones');

    let simAllZonesToggle = document.getElementById("simAllZoneToggle");
    simAllZonesToggle.addEventListener("change", (event) => {
        if (simAllZonesToggle.checked) {
            zoneCheckBox.classList.remove("d-none");
            zoneCheckBox.querySelectorAll(".zone-checkbox").forEach(checkbox => checkbox.checked = true);
            checkAllZonesToggle.checked = true;
        } else {
            zoneCheckBox.classList.add("d-none");
        }
    });

    const soloCheckBox = document.getElementById("soloCheckBox");
    const simAllSoloToggle = document.getElementById("simAllSoloToggle");
    simAllSoloToggle.addEventListener("change", () => {
        soloCheckBox.classList.toggle("d-none", !simAllSoloToggle.checked);
        if (simAllSoloToggle.checked) {
            soloCheckBox.querySelectorAll(".solo-checkbox").forEach(input => input.checked = true);
            document.getElementById("checkAllSolos").checked = true;
        }
    });
    populateZoneCheckboxes();
    for (const [box, className, allId] of [[zoneCheckBox, "zone-checkbox", "checkAllZones"], [soloCheckBox, "solo-checkbox", "checkAllSolos"]]) {
        const all = document.getElementById(allId);
        all.addEventListener("change", () => box.querySelectorAll("input." + className).forEach(input => input.checked = all.checked));
        box.addEventListener("change", event => {
            if (event.target.classList.contains(className)) all.checked = [...box.querySelectorAll("input." + className)].every(input => input.checked);
        });
    }
}

function initDungeons() {
    let dungeonSelect = document.getElementById("selectDungeon");

    let gameDungeons = Object.values(actionDetailMap)
        .filter((action) => action.type == "/action_types/combat" && action.category == "/action_categories/combat/dungeons")
        .sort((a, b) => a.sortIndex - b.sortIndex);

    for (const dungeon of Object.values(gameDungeons)) {
        let opt = new Option(dungeon.name, dungeon.hrid);
        opt.setAttribute("data-i18n", "actionNames." + dungeon.hrid);
        dungeonSelect.add(opt);
    }
    dungeonSelect.addEventListener('change', updateTempleDetails);
    document.getElementById('startSimulationModal').addEventListener('show.bs.modal', updateTempleDetails);
    i18next.on('languageChanged', updateTempleDetails);
}

function updateTempleDetails() {
    const details = document.getElementById('templeDetails');
    details.hidden = document.getElementById('selectDungeon').value !== '/actions/combat/constellation_temple';
    if (details.hidden) return;
    const recipes = document.getElementById('templeRecipes');
    recipes.replaceChildren();
    for (const recipe of ['crafting/constellation_entry_key', 'crafting/constellation_chest_key',
        'cheesesmithing/taurus_slasher', 'crafting/orions_shield', 'tailoring/gemini_gloves',
        'tailoring/orions_belt', 'crafting/expert_talisman_core']) {
        const action = actionDetailMap['/actions/' + recipe];
        if (!action) continue;
        const inputs = action.inputItems.map(item => getSimulationHistoryItemName(item.itemHrid) + ' × ' + item.count.toLocaleString());
        if (action.upgradeItemHrid) inputs.unshift(getSimulationHistoryItemName(action.upgradeItemHrid));
        const row = document.createElement('div');
        row.className = 'mt-1';
        const label = document.createElement('strong');
        label.textContent = getSimulationHistoryItemName(action.outputItems[0].itemHrid);
        row.append(label, ' · ', inputs.join(' + '));
        recipes.append(row);
    }
}

let LabyrinthSupplyItems =
{
    TeaCrates: ["/items/basic_tea_crate", "/items/advanced_tea_crate", "/items/expert_tea_crate"],
    CoffeeCrates: ["/items/basic_coffee_crate", "/items/advanced_coffee_crate", "/items/expert_coffee_crate"],
    FoodCrates: ["/items/basic_food_crate", "/items/advanced_food_crate", "/items/expert_food_crate"]
};

let isLabyRinthSim = false;

function initLabyrinth() {
    let labyrinthSelect = document.getElementById("selectLabyrinth");

    let gameLabyrinths = Object.values(combatMonsterDetailMap)
        .filter((monster) => monster.isLabyrinthMonster === true)
        .sort((a, b) => a.sortIndex - b.sortIndex);

    for (const labyrinth of Object.values(gameLabyrinths)) {
        let opt = new Option(labyrinth.name, labyrinth.hrid);
        opt.setAttribute("data-i18n", "monsterNames." + labyrinth.hrid);
        labyrinthSelect.add(opt);
    }

    Object.keys(LabyrinthSupplyItems).forEach((categoryKey, index) => {
        const items = LabyrinthSupplyItems[categoryKey];

        const categorySelect = document.getElementById('select'+categoryKey);
        if (!categorySelect) return;

        // Create radio buttons
        items.forEach((item, itemIndex) => {
            let opt = new Option(item, item);
            opt.setAttribute("data-i18n", "itemNames." + item);
            categorySelect.add(opt);
        });
    });


    const updateLabyrinthToggle = () => {
        let isLabyrinth = simLabyrinthToggle.checked;
        document.getElementById('personalBuffsSection').classList.toggle('d-none', isLabyrinth);
        document.getElementById('labyrinthUpgradesSection').classList.toggle('d-none', !isLabyrinth);
        if (isLabyrinth) {
            for (const id of ['simAllZoneToggle', 'simAllSoloToggle', 'simDungeonToggle']) {
                const toggle = document.getElementById(id);
                if (toggle.checked) { toggle.checked = false; toggle.dispatchEvent(new Event('change', { bubbles: true })); }
            }
        }
        if (isLabyRinthSim === isLabyrinth) return;

        const labyrinthSupplyItemsBox = document.getElementById('labyrinthSupplyItemsBox');
        if (!isLabyRinthSim) {
            labyrinthSupplyItemsBox.classList.remove("d-none");
        } else {
            labyrinthSupplyItemsBox.classList.add("d-none");
        }
        isLabyRinthSim = isLabyrinth;
    }
    const simLabyrinthToggle = document.getElementById('simLabyrinthToggle');
    simLabyrinthToggle.onchange = updateLabyrinthToggle;
    for (const id of ['simAllZoneToggle', 'simAllSoloToggle', 'simDungeonToggle']) {
        document.getElementById(id).addEventListener('change', (event) => {
            if (event.target.checked) { simLabyrinthToggle.checked = false; updateLabyrinthToggle(); }
        });
    }
    updateLabyrinthToggle();

}

// #endregion

function initLabyrinthUpgradeControls() {
    const box = document.getElementById('labyrinthUpgradesBox');
    for (const { key, field } of LABYRINTH_UPGRADES) {
        const row = document.createElement('div');
        row.className = 'row g-2 align-items-center mb-1';
        const label = document.createElement('label');
        label.className = 'col-7 col-form-label';
        label.htmlFor = field;
        label.dataset.i18n = 'common:labyrinthUpgrades.' + key;
        label.textContent = key.replaceAll('_', ' ');
        const col = document.createElement('div'); col.className = 'col-5';
        const input = document.createElement('input');
        Object.assign(input, { type: 'number', id: field, min: '0', step: '1', value: '0', className: 'form-control' });
        input.dataset.labyrinthUpgrade = field;
        input.addEventListener('change', () => { updateLabyrinthUpgradeState(); updateLabyrinthUpgradeUI(); });
        col.appendChild(input); row.append(label, col); box.appendChild(row);
    }
}
function updateLabyrinthUpgradeState() {
    player.labyrinthUpgrades = normalizeLabyrinthUpgrades(Object.fromEntries(LABYRINTH_UPGRADES.map(({ field }) =>
        [field, document.getElementById(field)?.value ?? 0])));
}
function updateLabyrinthUpgradeUI() {
    const levels = normalizeLabyrinthUpgrades(player.labyrinthUpgrades);
    for (const { field } of LABYRINTH_UPGRADES) {
        const input = document.getElementById(field);
        if (input) input.value = levels[field];
    }
}

// #region Simulation Result

function createDamageDoneAccordion(enemyIndex) {
    const accordionDiv = createElement('div', 'row d-none', '', `simulationResultDamageDoneAccordionEnemy${enemyIndex}`);

    const colDiv = createElement('div', 'col');
    const accordionMainDiv = createElement('div', 'accordion');
    const accordionItemDiv = createElement('div', 'accordion-item');

    const headerH2 = createElement('h2', 'accordion-header');
    const button = createElement('button', 'accordion-button collapsed',
        `<b>Damage Done (Enemy ${enemyIndex})</b>`,
        `buttonSimulationResultDamageDoneAccordionEnemy${enemyIndex}`
    );
    button.setAttribute('type', 'button');
    button.setAttribute('data-bs-toggle', 'collapse');
    button.setAttribute('data-bs-target', `#collapseDamageDone${enemyIndex}`);
    button.style.padding = '0.5em';

    const collapseDiv = createElement('div', 'accordion-collapse collapse', '', `collapseDamageDone${enemyIndex}`);
    const accordionBodyDiv = createElement('div', 'accordion-body');

    const headerRow = createElement('div', 'row');
    headerRow.innerHTML = `
        <div class="col-md-5"><b data-i18n="common:simulationResults.source">Source</b></div>
        <div class="col-md-3 text-end"><b data-i18n="common:simulationResults.hitChance">Hitchance</b></div>
        <div class="col-md-2 text-end"><b>DPS</b></div>
        <div class="col-md-2 text-end"><b>%</b></div>
    `;

    const resultDiv = createElement('div', '', '', `simulationResultDamageDoneEnemy${enemyIndex}`);

    accordionBodyDiv.appendChild(headerRow);
    accordionBodyDiv.appendChild(resultDiv);
    collapseDiv.appendChild(accordionBodyDiv);
    headerH2.appendChild(button);
    accordionItemDiv.appendChild(headerH2);
    accordionItemDiv.appendChild(collapseDiv);
    accordionMainDiv.appendChild(accordionItemDiv);
    colDiv.appendChild(accordionMainDiv);
    accordionDiv.appendChild(colDiv);

    return accordionDiv;
}
function createDamageTakenAccordion(enemyIndex) {
    const accordionDiv = createElement('div', 'row d-none', '', `simulationResultDamageTakenAccordionEnemy${enemyIndex}`);

    const colDiv = createElement('div', 'col');
    const accordionMainDiv = createElement('div', 'accordion');
    const accordionItemDiv = createElement('div', 'accordion-item');

    const headerH2 = createElement('h2', 'accordion-header');
    const button = createElement('button', 'accordion-button collapsed',
        `<b>Damage Taken (Enemy ${enemyIndex})</b>`,
        `buttonSimulationResultDamageTakenAccordionEnemy${enemyIndex}`
    );
    button.setAttribute('type', 'button');
    button.setAttribute('data-bs-toggle', 'collapse');
    button.setAttribute('data-bs-target', `#collapseDamageTaken${enemyIndex}`);
    button.style.padding = '0.5em';

    const collapseDiv = createElement('div', 'accordion-collapse collapse', '', `collapseDamageTaken${enemyIndex}`);
    const accordionBodyDiv = createElement('div', 'accordion-body');

    const headerRow = createElement('div', 'row');
    headerRow.innerHTML = `
        <div class="col-md-5"><b data-i18n="common:simulationResults.source">Source</b></div>
        <div class="col-md-3 text-end"><b data-i18n="common:simulationResults.hitChance">Hitchance</b></div>
        <div class="col-md-2 text-end"><b>DPS</b></div>
        <div class="col-md-2 text-end"><b>%</b></div>
    `;

    const resultDiv = createElement('div', '', '', `simulationResultDamageTakenEnemy${enemyIndex}`);

    accordionBodyDiv.appendChild(headerRow);
    accordionBodyDiv.appendChild(resultDiv);
    collapseDiv.appendChild(accordionBodyDiv);
    headerH2.appendChild(button);
    accordionItemDiv.appendChild(headerH2);
    accordionItemDiv.appendChild(collapseDiv);
    accordionMainDiv.appendChild(accordionItemDiv);
    colDiv.appendChild(accordionMainDiv);
    accordionDiv.appendChild(colDiv);

    return accordionDiv;
}


function initDamageDoneTaken() {
    const damageDoneDetails = document.getElementById("simulationResultDamageDoneDetails");
    const damageTakenDetails = document.getElementById("simulationResultDamageTakenDetails");
    for (let i = 1; i <= 64; i++) {
        damageDoneDetails.appendChild(createDamageDoneAccordion(i));
        damageTakenDetails.appendChild(createDamageTakenAccordion(i));
    }
}

function resetDamageDetails() {
    const entry = document.getElementById("simulationResultDamageDetailsEntry");
    const details = document.getElementById("simulationResultDamageDetails");
    const button = document.getElementById("buttonSimulationResultDamageDetails");
    entry.classList.add("d-none");
    details.classList.remove("show");
    button.classList.add("collapsed");
    button.setAttribute("aria-expanded", "false");

    for (let i = 1; i <= 64; i++) {
        for (const kind of ["DamageDone", "DamageTaken"]) {
            document.getElementById(`collapse${kind}${i}`)?.classList.remove("show");
            const nestedButton = document.getElementById(
                `buttonSimulationResult${kind}AccordionEnemy${i}`,
            );
            nestedButton?.classList.add("collapsed");
            nestedButton?.setAttribute("aria-expanded", "false");
        }
    }
}

function showDamageDetailsEntry() {
    document.getElementById("simulationResultDamageDetailsEntry").classList.remove("d-none");
}

function showSimulationResult(simResult) {
    currentSimResults = simResult;
    resetDamageDetails();
    let playerToDisplay = selectedPlayers.length > 0
        ? "player" + selectedPlayers[0]
        : "player1";
    if (selectedPlayers.includes(parseInt(currentPlayerTabId))) {
        playerToDisplay = "player" + currentPlayerTabId;
    }
    if (!simResult.dropRateMultiplier[playerToDisplay]) {
        return;
    }

    showKills(simResult, playerToDisplay);
    showDeaths(simResult, playerToDisplay);
    showExperienceGained(simResult, playerToDisplay);
    showConsumablesUsed(simResult, playerToDisplay);
    showHpSpent(simResult, playerToDisplay);
    showManaUsed(simResult, playerToDisplay);
    showHitpointsGained(simResult, playerToDisplay);
    showManapointsGained(simResult, playerToDisplay);
    showDamageDone(simResult, playerToDisplay);
    showDamageTaken(simResult, playerToDisplay);
    renderWipeEvents(simResult);
    updateProfitDisplay(simResult, playerToDisplay, {
        getItemName: getSimulationHistoryItemName,
        getPerDayLabel: () => i18next.t("common:perDay"),
        getPlayerGuzzlingPouchInfo,
    });
    
    // 显示战斗图表
    if (document.getElementById('hpMpVisualizationToggle').checked) {
        renderCombatCharts(simResult);
    }
}

let lastAllSimResults = null;

function renderAllZonesProfitRanking(displaySimResults) {
    const banner = document.getElementById("allZonesProfitRanking");
    if (!banner) return;
    const ranked = displaySimResults
        .filter((item) => item.ExpectedDailyProfit && Number.isFinite(Number(item.ExpectedDailyProfit.value)))
        .slice()
        .sort((a, b) => Number(b.ExpectedDailyProfit.value) - Number(a.ExpectedDailyProfit.value));
    if (ranked.length === 0) {
        banner.classList.add("d-none");
        banner.replaceChildren();
        return;
    }
    const perDay = i18next.t("common:perDay", { defaultValue: "/日" });
    const titleText = i18next.t("common:profitRankingTitle", {
        defaultValue: i18next.language?.startsWith("zh") ? "期望日利排行" : "Daily Profit Ranking",
    });
    const wrap = document.createElement("div");
    wrap.className = "d-flex flex-wrap align-items-center gap-2";
    const title = document.createElement("strong");
    title.textContent = `${titleText} Top ${Math.min(5, ranked.length)}：`;
    wrap.appendChild(title);
    ranked.slice(0, 5).forEach((item, idx) => {
        const badge = document.createElement("span");
        badge.className = idx === 0 ? "badge bg-success" : "badge bg-secondary";
        const zoneLabel = String(item.ZoneName || "").startsWith("/action")
            ? i18next.t("actionNames." + item.ZoneName, { defaultValue: item.ZoneName })
            : String(item.ZoneName || "");
        const tierLabel = item.DifficultyTier !== undefined && item.DifficultyTier !== null ? `T${item.DifficultyTier}` : "";
        const meta = [tierLabel, item.Player].filter(Boolean).join(" · ");
        badge.textContent = `#${idx + 1} ${zoneLabel}${meta ? ` (${meta})` : ""} ${item.ExpectedDailyProfit.text}${perDay}`;
        if (item.ExpectedDailyProfit.title) badge.title = item.ExpectedDailyProfit.title;
        wrap.appendChild(badge);
    });
    banner.replaceChildren(wrap);
    if (!getMarketStatus().loaded) {
        const warn = document.createElement("div");
        warn.className = "text-warning mt-1";
        warn.textContent = i18next.t("common:profitRankingNoMarket", {
            defaultValue: i18next.language?.startsWith("zh")
                ? "当前未加载市场价格，点击「获取价格」后刷新准确日利"
                : "Market prices not loaded yet; click Get Prices to refresh",
        });
        banner.appendChild(warn);
    }
    banner.classList.remove("d-none");
}

function showAllSimulationResults(simResults) {
    lastAllSimResults = simResults;
    let displaySimResults = manipulateSimResultsDataForDisplay(simResults);
    updateAllSimsModal(displaySimResults);

    let isLabyrinth = simResults?.[0]?.isLabyrinth ?? false;
    const banner = document.getElementById("allZonesProfitRanking");
    if (isLabyrinth) {
        if (banner) banner.classList.add("d-none");
        const table = document.getElementById('allZonesData');
        const rows = table.getElementsByTagName('tr');
        const col = 3;

        for (let row = 1; row < rows.length; row++) {
            const cell = rows[row].cells[col];
            const value = parseFloat(cell.textContent.replace(/,/g, ''));
            if (value >= 30) {
                cell.style.backgroundColor = 'green';
                cell.style.color = 'white';
            }
        }
    } else {
        currentSortColumn = 5;
        currentSortDirection = 'desc';
        sortTable('allZonesData', 5, 'desc');
        renderAllZonesProfitRanking(displaySimResults);

        const table = document.getElementById('allZonesData');
        const rows = table.getElementsByTagName('tr');
        const numCols = rows[0].cells.length;

        // 遍历每一列（含期望日利 col=5 及总经验/各项经验）
        for (let col = 5; col < numCols; col++) {
            let max = -Infinity;
            let maxCell = null;

            for (let row = 1; row < rows.length; row++) {
                const cell = rows[row].cells[col];
                const rawSort = cell.dataset.sortValue;
                const value = rawSort !== undefined && rawSort !== ""
                    ? Number(rawSort)
                    : parseFloat(cell.textContent.replace(/,/g, ''));
                if (Number.isFinite(value) && value > max) {
                    max = value;
                    maxCell = cell;
                }
            }

            if (maxCell && (col === 5 ? max > 0 : max != 0)) {
                maxCell.style.backgroundColor = 'green';
                maxCell.style.color = 'white';
            }
        }
    }
}

// #region 战斗图表功能

let combatCharts = {
    hpChart: null,
    mpChart: null
};

let lastUpdateTime = 0;
const UPDATE_INTERVAL = 1000; // 每秒更新一次图表

// 实时更新图表
function updateChartsRealtime(timeSeriesData) {
    // 节流：避免过于频繁的更新
    const now = Date.now();
    if (now - lastUpdateTime < UPDATE_INTERVAL) {
        return;
    }
    lastUpdateTime = now;
    
    if (!timeSeriesData || !timeSeriesData.timestamps || timeSeriesData.timestamps.length === 0) {
        return;
    }
    
    // 显示图表容器
    const container = document.getElementById('combatChartsContainer');
    if (container) {
        container.classList.remove('d-none');
    }
    
    // 如果图表不存在，先创建
    if (!combatCharts.hpChart || !combatCharts.mpChart) {
        initializeRealtimeCharts();
        // 等待下一次更新周期再更新数据
        return;
    }
    
    const timeLabels = timeSeriesData.timestamps.map(t => (t / ONE_SECOND).toFixed(1));
    const playerIds = Object.keys(timeSeriesData.players);
    
    // 生成颜色方案
    const colors = [
        { border: 'rgb(75, 192, 192)', bg: 'rgba(75, 192, 192, 0.2)' },
        { border: 'rgb(255, 99, 132)', bg: 'rgba(255, 99, 132, 0.2)' },
        { border: 'rgb(54, 162, 235)', bg: 'rgba(54, 162, 235, 0.2)' },
        { border: 'rgb(255, 206, 86)', bg: 'rgba(255, 206, 86, 0.2)' },
        { border: 'rgb(153, 102, 255)', bg: 'rgba(153, 102, 255, 0.2)' }
    ];
    
    // 重建datasets以确保完整更新
    const hpDatasets = playerIds.map((playerId, index) => {
        const playerData = timeSeriesData.players[playerId];
        return {
            label: playerId + ' HP',
            data: playerData.hp,
            borderColor: colors[index % colors.length].border,
            backgroundColor: colors[index % colors.length].bg,
            borderWidth: 2,
            pointRadius: 0,
            tension: 0.1
        };
    });
    
    const mpDatasets = playerIds.map((playerId, index) => {
        const playerData = timeSeriesData.players[playerId];
        return {
            label: playerId + ' MP',
            data: playerData.mp,
            borderColor: colors[index % colors.length].border,
            backgroundColor: colors[index % colors.length].bg,
            borderWidth: 2,
            pointRadius: 0,
            tension: 0.1
        };
    });
    
    // 更新HP图表
    combatCharts.hpChart.data.labels = timeLabels;
    combatCharts.hpChart.data.datasets = hpDatasets;
    combatCharts.hpChart.options.plugins.legend.display = true;
    combatCharts.hpChart.options.plugins.title.text = i18next.t('common:Experiment.hpOverTime');
    combatCharts.hpChart.update('none');
    
    // 更新MP图表
    combatCharts.mpChart.data.labels = timeLabels;
    combatCharts.mpChart.data.datasets = mpDatasets;
    combatCharts.mpChart.options.plugins.legend.display = true;
    combatCharts.mpChart.options.plugins.title.text = i18next.t('common:Experiment.mpOverTime');
    combatCharts.mpChart.update('none');
}

function renderCombatCharts(simResult) {
    // 显示图表容器
    const container = document.getElementById('combatChartsContainer');
    if (container) {
        container.classList.remove('d-none');
    }
    
    if (!simResult.timeSeriesData || !simResult.timeSeriesData.timestamps || simResult.timeSeriesData.timestamps.length === 0) {
        // 显示空状态
        showEmptyCharts();
        return;
    }
    
    const timeLabels = simResult.timeSeriesData.timestamps.map(t => (t / ONE_SECOND).toFixed(1));
    
    // 获取所有玩家
    const playerIds = Object.keys(simResult.timeSeriesData.players);
    
    // 生成颜色方案
    const colors = [
        { border: 'rgb(75, 192, 192)', bg: 'rgba(75, 192, 192, 0.2)' },
        { border: 'rgb(255, 99, 132)', bg: 'rgba(255, 99, 132, 0.2)' },
        { border: 'rgb(54, 162, 235)', bg: 'rgba(54, 162, 235, 0.2)' },
        { border: 'rgb(255, 206, 86)', bg: 'rgba(255, 206, 86, 0.2)' },
        { border: 'rgb(153, 102, 255)', bg: 'rgba(153, 102, 255, 0.2)' }
    ];
    
    // HP图表
    destroyChart('hpChart');
    const hpDatasets = playerIds.map((playerId, index) => {
        const playerData = simResult.timeSeriesData.players[playerId];
        return {
            label: playerId + ' HP',
            data: playerData.hp,
            borderColor: colors[index % colors.length].border,
            backgroundColor: colors[index % colors.length].bg,
            borderWidth: 2,
            pointRadius: 0,
            tension: 0.1
        };
    });
    
    combatCharts.hpChart = new Chart(document.getElementById('hpChart'), {
        type: 'line',
        data: {
            labels: timeLabels,
            datasets: hpDatasets
        },
        options: getChartOptions(i18next.t('common:Experiment.hpOverTime'), i18next.t('common:Experiment.timeInSeconds'), 'HP')
    });
    
    // MP图表
    destroyChart('mpChart');
    const mpDatasets = playerIds.map((playerId, index) => {
        const playerData = simResult.timeSeriesData.players[playerId];
        return {
            label: playerId + ' MP',
            data: playerData.mp,
            borderColor: colors[index % colors.length].border,
            backgroundColor: colors[index % colors.length].bg,
            borderWidth: 2,
            pointRadius: 0,
            tension: 0.1
        };
    });
    
    combatCharts.mpChart = new Chart(document.getElementById('mpChart'), {
        type: 'line',
        data: {
            labels: timeLabels,
            datasets: mpDatasets
        },
        options: getChartOptions(i18next.t('common:Experiment.mpOverTime'), i18next.t('common:Experiment.timeInSeconds'), 'MP')
    });
}

function destroyChart(chartName) {
    if (combatCharts[chartName]) {
        combatCharts[chartName].destroy();
        combatCharts[chartName] = null;
    }
}

function getChartOptions(title, xLabel, yLabel) {
    return {
        responsive: true,
        maintainAspectRatio: true,
        plugins: {
            legend: {
                display: true,
                position: 'top',
                labels: {
                    color: '#eee',
                    font: {
                        size: 11
                    }
                }
            },
            title: {
                display: true,
                text: title,
                color: '#eee',
                font: {
                    size: 14
                }
            }
        },
        scales: {
            x: {
                display: true,
                title: {
                    display: true,
                    text: xLabel,
                    color: '#eee'
                },
                ticks: {
                    color: '#ccc',
                    maxTicksLimit: 10
                },
                grid: {
                    color: 'rgba(255, 255, 255, 0.1)'
                }
            },
            y: {
                display: true,
                title: {
                    display: true,
                    text: yLabel,
                    color: '#eee'
                },
                ticks: {
                    color: '#ccc'
                },
                grid: {
                    color: 'rgba(255, 255, 255, 0.1)'
                }
            }
        },
        interaction: {
            intersect: false,
            mode: 'index'
        }
    };
}

// 初始化实时图表（用于模拟过程中更新）
function initializeRealtimeCharts() {
    // 销毁现有图表
    destroyChart('hpChart');
    destroyChart('mpChart');
    
    const hpCanvas = document.getElementById('hpChart');
    const mpCanvas = document.getElementById('mpChart');
    
    if (!hpCanvas || !mpCanvas) {
        console.warn('图表canvas元素未找到');
        return;
    }
    
    // 显示等待状态
    const emptyOptions = {
        responsive: true,
        maintainAspectRatio: true,
        plugins: {
            legend: { display: false },
            title: {
                display: true,
                text: i18next.t('common:Experiment.waitingForData'),
                color: '#888',
                font: { size: 14 }
            }
        },
        scales: {
            x: {
                display: true,
                ticks: { color: '#555' },
                grid: { color: 'rgba(255, 255, 255, 0.05)' }
            },
            y: {
                display: true,
                ticks: { color: '#555' },
                grid: { color: 'rgba(255, 255, 255, 0.05)' }
            }
        }
    };
    
    try {
        combatCharts.hpChart = new Chart(hpCanvas, {
            type: 'line',
            data: { labels: [], datasets: [] },
            options: emptyOptions
        });
        
        combatCharts.mpChart = new Chart(mpCanvas, {
            type: 'line',
            data: { labels: [], datasets: [] },
            options: emptyOptions
        });
    } catch (e) {
        console.error('创建图表时出错:', e);
    }
}

// 显示空图表状态
function showEmptyCharts() {
    initializeRealtimeCharts();
}

// 初始化HP/MP可视化开关事件
function initHpMpVisualization() {
    const toggle = document.getElementById('hpMpVisualizationToggle');
    const container = document.getElementById('combatChartsContainer');

    const enableHpMpVisualization = localStorage.getItem('enableHpMpVisualization');
    if (enableHpMpVisualization === 'true') {
        toggle.checked = true;
        container.classList.remove('d-none');
        showEmptyCharts();
    }
    
    if (toggle && container) {
        toggle.addEventListener('change', function() {
            if (this.checked) {
                container.classList.remove('d-none');
                showEmptyCharts();
            } else {
                container.classList.add('d-none');
                destroyChart('hpChart');
                destroyChart('mpChart');
            }
            localStorage.setItem('enableHpMpVisualization', this.checked);
        });
    }
}

// #endregion

function manipulateSimResultsDataForDisplay(simResults) {
    let displaySimResults = [];
    const { dropSetting, consumableSetting } = getSelectedPriceSettings();
    const perDayLabel = i18next.t("common:perDay", { defaultValue: "/日" });
    const profitTitleLabel = i18next.t("common:expectedDailyProfit", {
        defaultValue: i18next.language?.startsWith("zh") ? "期望日利" : "Expected Daily Profit",
    });
    for (let i = 0; i < simResults.length; i++) {
        for (let j = 0; j < selectedPlayers.length; j++) {
            let slot = selectedPlayers[j].toString();
            let playerToDisplay = "player" + slot;
            let playerLabel = getCleanPlayerTabName(slot) || playerToDisplay;
            let simResult = simResults[i];
            let hoursSimulated = simResult.simulatedTime / ONE_HOUR;
            let zoneName = simResult.zoneName;
            let difficultyTier = simResult.difficultyTier;
            if (simResult.isLabyrinth) {
                zoneName = simResult.labyrinthName;
                difficultyTier = simResult.roomLevel;
            }

            let encountersPerHour = (simResult.encounters / hoursSimulated).toFixed(1);
            let playerDeaths = simResult.deaths[playerToDisplay] ?? 0;
            let deathsPerHour = (playerDeaths / hoursSimulated).toFixed(2);

            let expectedDailyProfit = { text: "--", value: NaN, title: "" };
            if (!simResult.isLabyrinth && simResult.dropRateMultiplier?.[playerToDisplay]) {
                const summary = computeProfitSummary(simResult, playerToDisplay, {
                    dropSetting,
                    consumableSetting,
                });
                const profitFmt = formatSmart(summary.dailyNoRngAfterTaxProfit);
                const revFmt = formatSmart(summary.dailyNoRngAfterTaxRevenue);
                const expFmt = formatSmart(summary.dailyExpenses);
                expectedDailyProfit = {
                    text: profitFmt.text,
                    value: summary.dailyNoRngAfterTaxProfit,
                    title: `${profitTitleLabel}: ${profitFmt.full}${perDayLabel} | 税后收入: ${revFmt.full}${perDayLabel} | 消耗: ${expFmt.full}${perDayLabel}`,
                };
            }

            let totalExperience = 0;
            if (simResult.experienceGained[playerToDisplay]) {
                totalExperience = Object.values(simResult.experienceGained[playerToDisplay]).reduce((prev, cur) => prev + cur, 0);
            }
            let totalExperiencePerHour = (totalExperience / hoursSimulated).toFixed(0);

            let experiencePerHour = {};
            const skills = ["Stamina", "Intelligence", "Attack", "Melee", "Defense", "Ranged", "Magic"];
            skills.forEach((skill) => {
                const skillLower = skill.toLowerCase();
                let experience = simResult.experienceGained[playerToDisplay]?.[skillLower] ?? 0;
                let experiencePerHourValue = 0;
                if (experience != 0) {
                    experiencePerHourValue = (experience / hoursSimulated).toFixed(0);
                }
                experiencePerHour[skill] = experiencePerHourValue;
            });
            let displaySimRow = {
                "ZoneName": zoneName, "DifficultyTier": difficultyTier, "Player": playerLabel, "Encounters": encountersPerHour, "Deaths": deathsPerHour,
                "ExpectedDailyProfit": expectedDailyProfit,
                "TotalExperience": totalExperiencePerHour, "Stamina": experiencePerHour["Stamina"],
                "Intelligence": experiencePerHour["Intelligence"], "Attack": experiencePerHour["Attack"],
                "Magic": experiencePerHour["Magic"], "Ranged": experiencePerHour["Ranged"],
                "Melee": experiencePerHour["Melee"], "Defense": experiencePerHour["Defense"]
            };
            displaySimResults.push(displaySimRow);
        }
    }
    return displaySimResults;
}

// #region Simulation History

function interpolateSimulationHistoryFallback(fallback, values = {}) {
    return Object.entries(values).reduce(
        (text, [key, value]) => text.replaceAll(`{{${key}}}`, String(value)),
        fallback,
    );
}

function getSimulationHistoryText(key, fallback, values = {}) {
    const translationKey = `common:simulationHistory.${key}`;
    try {
        const translated = i18next.t(translationKey, values);
        if (translated && translated !== translationKey) {
            return translated;
        }
    } catch {
        // i18next may still be initializing during the first render.
    }
    return interpolateSimulationHistoryFallback(fallback, values);
}

function getLocalizedHistoryValue(translationKey, fallback) {
    try {
        const translated = i18next.t(translationKey);
        if (translated && translated !== translationKey) {
            return translated;
        }
    } catch {
        // Use the supplied fallback while translations are unavailable.
    }
    return fallback;
}

function formatSimulationHistoryNumber(value, maximumFractionDigits = 2) {
    const number = Number(value);
    if (!Number.isFinite(number)) {
        return "0";
    }
    return number.toLocaleString(undefined, {
        minimumFractionDigits: 0,
        maximumFractionDigits,
    });
}

function formatSimulationHistoryDate(value) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? String(value ?? "") : date.toLocaleString();
}

function formatSimulationHistorySize(bytes) {
    if (bytes < 1024) {
        return `${bytes} B`;
    }
    if (bytes < 1024 * 1024) {
        return `${(bytes / 1024).toFixed(1)} KB`;
    }
    return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

function getSimulationHistoryMapName(record) {
    const translationKey = record.mapType === "labyrinth"
        ? `monsterNames.${record.mapHrid}`
        : `actionNames.${record.mapHrid}`;
    const fallback = record.mapHrid?.split("/").pop()?.replaceAll("_", " ") || record.mapHrid;
    return (record.testServer ? "[TEST] " : "") + getLocalizedHistoryValue(translationKey, fallback);
}

function getSimulationHistoryDifficulty(record) {
    return record.mapType === "labyrinth"
        ? `Lv. ${formatSimulationHistoryNumber(record.difficulty, 0)}`
        : `T${formatSimulationHistoryNumber(record.difficulty, 0)}`;
}

function getCurrentSimulationHistoryMapKey() {
    if (document.getElementById("simLabyrinthToggle")?.checked) {
        const hrid = document.getElementById("selectLabyrinth")?.value;
        return hrid ? `${isTestServerMode() ? "test:" : ""}labyrinth:${hrid}` : "";
    }
    if (document.getElementById("simDungeonToggle")?.checked) {
        const hrid = document.getElementById("selectDungeon")?.value;
        return hrid ? `${isTestServerMode() ? "test:" : ""}dungeon:${hrid}` : "";
    }
    const hrid = document.getElementById("selectZone")?.value;
    return hrid ? `${isTestServerMode() ? "test:" : ""}zone:${hrid}` : "";
}

function captureSimulationHistoryContext(selectedPlayerNumbers) {
    const selectedPlayers = selectedPlayerNumbers.map(String);
    const snapshotPlayerDataMap = {};
    const snapshotPlayerNames = {};
    const players = selectedPlayers.map((playerNumber) => {
        const playerKey = `player${playerNumber}`;
        const tabName = getCleanPlayerTabName(playerKey);
        const serializedPlayerData = playerDataMap[playerNumber];
        const parsedPlayerData = JSON.parse(serializedPlayerData);
        if (!parsedPlayerData || typeof parsedPlayerData !== "object" || !parsedPlayerData.player) {
            throw new Error(`Invalid player snapshot in slot ${playerNumber}.`);
        }
        const name = tabName
            || parsedPlayerData.characterName
            || parsedPlayerData.characterMeta?.name
            || `Player ${playerNumber}`;
        snapshotPlayerDataMap[playerNumber] = serializedPlayerData;
        snapshotPlayerNames[playerNumber] = name;
        return {
            slot: String(playerNumber),
            playerKey,
            name,
            loadoutName: normalizeLoadoutMetadataText(
                parsedPlayerData.loadoutName || parsedPlayerData.loadoutMeta?.name,
            ),
        };
    });

    return {
        startedAt: new Date().toISOString(),
        players,
        snapshot: {
            selectedPlayers,
            playerDataMap: snapshotPlayerDataMap,
            playerNames: snapshotPlayerNames,
            simulationTime: document.getElementById("inputSimulationTime")?.value ?? "",
        },
    };
}

function setSimulationHistoryStatus(message = "", style = "muted") {
    const status = document.getElementById("simulationHistoryStatus");
    if (!status) {
        return;
    }
    status.textContent = message;
    status.className = `small mt-2 text-${style}`;
}

function updateSimulationHistoryCount() {
    const count = document.getElementById("simulationHistoryCount");
    if (count) {
        count.textContent = simulationHistoryRecords.length.toLocaleString();
    }
}

async function saveCompletedSimulationHistory(simResult) {
    const context = pendingSimulationHistoryContext;
    pendingSimulationHistoryContext = null;
    if (!context || !document.getElementById("saveSimulationResultsToggle").checked) {
        return;
    }

    const expectedDropsByPlayer = {};
    for (const playerContext of context.players) {
        if (!simResult.isDungeon && !simResult.dropRateMultiplier?.[playerContext.playerKey]) {
            continue;
        }
        expectedDropsByPlayer[playerContext.playerKey] = Object.fromEntries(
            calcExpectedDropMap(simResult, playerContext.playerKey),
        );
    }

    try {
        const teamSnapshot = await encodeSimulationHistorySnapshot(context.snapshot);
        const record = buildSimulationHistoryRecord({
            simResult,
            players: context.players,
            expectedDropsByPlayer,
            teamSnapshot,
            startedAt: context.startedAt,
        });
        await saveSimulationHistoryRecord(record);
        simulationHistoryRecords = await loadSimulationHistoryRecords();
        updateSimulationHistoryCount();
        if (document.getElementById("simulationHistoryModal")?.classList.contains("show")) {
            renderSimulationHistory({ preferredMapKey: record.mapKey });
        }
        const message = getSimulationHistoryText(
            "saved",
            "Simulation history saved: {{map}} {{difficulty}}",
            {
                map: getSimulationHistoryMapName(record),
                difficulty: getSimulationHistoryDifficulty(record),
            },
        );
        setSimulationHistoryStatus(message, "success");
        document.getElementById("buttonSimulationHistory")?.setAttribute("title", message);
    } catch (error) {
        console.warn("Unable to save simulation history.", error);
        setSimulationHistoryStatus(
            getSimulationHistoryText(
                "saveError",
                "The simulation completed, but its history could not be saved.",
            ),
            "danger",
        );
    }
}

function createSimulationHistoryCell(text, className = "") {
    const cell = document.createElement("td");
    cell.textContent = text;
    if (className) {
        cell.className = className;
    }
    return cell;
}

function getSimulationHistoryRecordOptionText(record) {
    return `${formatSimulationHistoryDate(record.createdAt)} · ${getSimulationHistoryDifficulty(record)} · ${getSimulationHistoryLoadoutSummary(record)}`;
}

function getSimulationHistoryLoadoutSummary(record) {
    const manualLabel = getSimulationHistoryText("manualLoadout", "Manual configuration");
    return (record.players ?? [])
        .map((playerEntry) => playerEntry.loadoutName || manualLabel)
        .join(" / ");
}

function fillSimulationHistoryRecordSelect(select, records, preferredValue, fallbackIndex) {
    select.replaceChildren();
    select.add(new Option(getSimulationHistoryText("selectRecord", "Select a record"), ""));
    records.forEach((record) => select.add(new Option(getSimulationHistoryRecordOptionText(record), record.id)));

    if (records.some((record) => record.id === preferredValue)) {
        select.value = preferredValue;
    } else if (records[fallbackIndex]) {
        select.value = records[fallbackIndex].id;
    }
    updateHistorySelectionTier(select);
}

function updateHistorySelectionTier(select) {
    const record = simulationHistoryRecords.find(entry => entry.id === select.value);
    select.labels[0].querySelector('[data-history-tier]').textContent =
        record ? ` (${getSimulationHistoryDifficulty(record)})` : '';
}

function renderSimulationHistoryRecordRows(records) {
    const dailyHeader = document.getElementById('historyDailyDrops');
    const chests = records[0]?.mapType === 'dungeon';
    const key = chests ? 'chestsPerDay' : 'keyFragmentsPerDay';
    dailyHeader.dataset.i18n = 'common:simulationHistory.' + key;
    dailyHeader.textContent = getSimulationHistoryText(key, chests ? 'Chests/day' : 'Key fragments/day');
    const rows = document.getElementById("simulationHistoryRecordRows");
    rows.replaceChildren();

    if (records.length === 0) {
        const row = document.createElement("tr");
        const cell = createSimulationHistoryCell(
            getSimulationHistoryText("emptyMap", "There are no records for this map."),
            "text-center text-muted py-4",
        );
        cell.colSpan = 10;
        row.appendChild(cell);
        rows.appendChild(row);
        return;
    }

    for (const record of records) {
        const row = document.createElement("tr");
        const selectionCell = document.createElement("td");
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.className = "form-check-input";
        checkbox.dataset.historySelection = record.id;
        checkbox.checked = selectedSimulationHistoryIds.has(record.id);
        checkbox.setAttribute("aria-label", getSimulationHistoryText("selectRecordForDeletion",
            "Select {{record}}", { record: getSimulationHistoryRecordOptionText(record) }));
        selectionCell.appendChild(checkbox);
        row.appendChild(selectionCell);
        row.appendChild(createSimulationHistoryCell(formatSimulationHistoryDate(record.createdAt)));
        row.appendChild(createSimulationHistoryCell(getSimulationHistoryDifficulty(record)));
        row.appendChild(createSimulationHistoryCell(getSimulationHistoryLoadoutSummary(record)));
        row.appendChild(createSimulationHistoryCell(record.playerNames.join(", ")));
        row.appendChild(createSimulationHistoryCell(
            getSimulationHistoryText("hours", "{{hours}} hours", {
                hours: formatSimulationHistoryNumber(record.simulationHours),
            }),
            "text-end",
        ));
        row.appendChild(createSimulationHistoryCell(
            formatSimulationHistoryNumber(record.encountersPerHour),
            "text-end",
        ));
        const players = record.players ?? [];
        const hasExperience = players.length && players.every(player => Number.isFinite(player.totalExperiencePerHour));
        const hasDrops = players.length && record.mapType !== "dungeon" && players.every(player => player.expectedDropsPerHour);
        const experience = hasExperience
            ? players.reduce((sum, player) => sum + player.totalExperiencePerHour, 0) / players.length
            : null;
        const fragments = hasDrops
            ? players.reduce((sum, player) => KEY_FRAGMENT_HRIDS.reduce(
                (total, hrid) => total + (player.expectedDropsPerHour[hrid] ?? 0), sum,
            ), 0) * SIMULATION_HISTORY_DROP_COMPARISON_HOURS / players.length
            : null;
        row.append(
            createSimulationHistoryCell(experience === null ? "—" : formatSimulationHistoryNumber(experience, 0), "text-end"),
            chests ? createHistoryDungeonChestCell(record)
                : createSimulationHistoryCell(fragments === null ? "—" : formatSimulationHistoryNumber(fragments), "text-end"),
        );

        const actionCell = document.createElement("td");
        actionCell.className = "text-nowrap";
        const importButton = document.createElement("button");
        importButton.type = "button";
        importButton.className = "btn btn-primary btn-sm me-2";
        importButton.dataset.historyAction = "import";
        importButton.dataset.recordId = record.id;
        importButton.textContent = getSimulationHistoryText("import", "Import");
        actionCell.appendChild(importButton);

        const detailButton = document.createElement("button");
        detailButton.type = "button";
        detailButton.className = "btn btn-outline-primary btn-sm me-2";
        detailButton.dataset.historyAction = "details";
        detailButton.dataset.recordId = record.id;
        detailButton.textContent = getSimulationHistoryText("details", "Details");
        actionCell.appendChild(detailButton);

        const deleteButton = document.createElement("button");
        deleteButton.type = "button";
        deleteButton.className = "btn btn-outline-danger btn-sm";
        deleteButton.dataset.historyAction = "delete";
        deleteButton.dataset.recordId = record.id;
        deleteButton.textContent = getSimulationHistoryText("delete", "Delete");
        actionCell.appendChild(deleteButton);
        row.appendChild(actionCell);
        rows.appendChild(row);
    }
}

function createHistoryDungeonChestCell(record) {
    const cell = createSimulationHistoryCell("—", "text-end");
    const dungeon = getDungeonTarget(record.mapKey);
    if (!dungeon || !record.players?.length) return cell;
    const players = record.players;
    const daily = players.reduce((sum, player) => sum + dungeonHistoryChestRate(record, player, dungeon), 0)
        * SIMULATION_HISTORY_DROP_COMPARISON_HOURS / players.length;
    const ratio = getDungeonChestExpectations(record.difficulty, players.length, 0, record.testServer || !!record.combatRulesVersion).refinementPerRegularChest;
    cell.replaceChildren();
    const estimate = players.some(p => !Number.isFinite(p.combatDropQuantity) && !Number.isFinite(p.expectedDropsPerHour?.[dungeon.itemHrid]));
    if (estimate) {
        cell.title = getSimulationHistoryText('estimatedChestQuantity', 'Older records use the level 20 community buff (+29.5% drop quantity) with no personal scroll.');
    }
    for (const [hrid, count] of [[dungeon.itemHrid, daily], [dungeon.refinementItemHrid, daily * ratio]]) {
        const name = getSimulationHistoryItemName(hrid);
        const label = document.createElement('span');
        label.className = 'd-inline-flex align-items-center gap-1 ms-1';
        label.title = name;
        const icon = createDropIcon(hrid);
        if (icon) {
            icon.setAttribute('width', '20');
            icon.setAttribute('height', '20');
            label.append(icon);
        }
        const accessibleName = document.createElement('span');
        accessibleName.className = icon ? 'visually-hidden' : '';
        accessibleName.textContent = name + ' ';
        label.append(accessibleName, formatSimulationHistoryNumber(count));
        cell.append(label);
    }
    return cell;
}

function updateSimulationHistorySelection() {
    const validIds = new Set(simulationHistoryRecords.map(record => record.id));
    for (const id of selectedSimulationHistoryIds) {
        if (!validIds.has(id)) selectedSimulationHistoryIds.delete(id);
    }
    const checkboxes = [...document.querySelectorAll('#simulationHistoryRecordRows input[data-history-selection]')];
    checkboxes.forEach(input => { input.checked = selectedSimulationHistoryIds.has(input.dataset.historySelection); });
    const selectedVisibleCount = checkboxes.filter(input => input.checked).length;
    const selectAll = document.getElementById('selectAllSimulationHistoryRecords');
    selectAll.checked = checkboxes.length > 0 && selectedVisibleCount === checkboxes.length;
    selectAll.indeterminate = selectedVisibleCount > 0 && selectedVisibleCount < checkboxes.length;
    selectAll.disabled = checkboxes.length === 0;
    selectAll.setAttribute('aria-label', getSimulationHistoryText('selectCurrentMap', 'Select all records on this map'));
    const selectedButton = document.getElementById('buttonDeleteSelectedSimulationHistory');
    selectedButton.textContent = getSimulationHistoryText('deleteSelected', 'Delete selected ({{count}})',
        { count: selectedSimulationHistoryIds.size });
    selectedButton.disabled = simulationHistoryDeletionPending || selectedSimulationHistoryIds.size === 0;
    document.getElementById('buttonClearSimulationHistorySelection').disabled = selectedSimulationHistoryIds.size === 0;
    document.getElementById('buttonDeleteSimulationHistoryMap').disabled = simulationHistoryDeletionPending || checkboxes.length === 0;
    document.getElementById('buttonClearSimulationHistory').disabled = simulationHistoryDeletionPending || simulationHistoryRecords.length === 0;
    document.querySelectorAll('#simulationHistoryRecordRows button[data-history-action="delete"]')
        .forEach(button => { button.disabled = simulationHistoryDeletionPending; });
    updateICTimeExportControls();
}

function getICTimeExportRecords() {
    return simulationHistoryRecords.filter(record => Boolean(record.testServer) === isTestServerMode()
        && (!selectedSimulationHistoryIds.size || selectedSimulationHistoryIds.has(record.id)));
}

function updateICTimeExportControls() {
    const records = getICTimeExportRecords();
    const select = document.getElementById('selectICTimeCharacter');
    const previous = select.value || getCleanPlayerTabName(currentPlayerTabId);
    const names = [...new Set(records.flatMap(record => (record.players ?? []).map(ictimeCharacterName)))].filter(Boolean).sort();
    select.replaceChildren(...names.map(name => new Option(name, name)));
    if (names.includes(previous)) select.value = previous;
    select.disabled = names.length === 0;
    const { data, missingBaseChests } = buildICTimeExport(records, select.value, itemDetailMap);
    document.getElementById('buttonExportICTime').disabled = data.entries.length === 0;
    document.getElementById('buttonCopyICTime').disabled = data.entries.length === 0;
    const scope = selectedSimulationHistoryIds.size
        ? getSimulationHistoryText('ictimeSelected', 'Selected records ({{count}})', { count: records.length })
        : getSimulationHistoryText('ictimeAll', 'All maps ({{count}} records)', { count: records.length });
    document.getElementById('ictimeExportSummary').textContent = getSimulationHistoryText('ictimeSummary',
        '{{scope}} · {{count}} entries. Best fragment yield and fastest average clear per dungeon tier, with matching consumables. T0 and T2 export separately (T1 if no T2). ICTime import replaces existing entries.',
        { scope, count: data.entries.length }) + (missingBaseChests.length ? ' ' + getSimulationHistoryText('ictimeMissingBase',
            'Some refinement chests lack T0 records; add their T0 times in ICTime.') : '');
}

async function exportICTimeHistory(copy) {
    const character = document.getElementById('selectICTimeCharacter').value;
    const { data } = buildICTimeExport(getICTimeExportRecords(), character, itemDetailMap);
    if (!data.entries.length) return;
    const json = JSON.stringify(data, null, 2);
    if (copy) {
        try {
            await navigator.clipboard.writeText(json);
            setSimulationHistoryStatus(getSimulationHistoryText('ictimeCopied', 'ICTime JSON copied.'), 'success');
        } catch {
            setSimulationHistoryStatus(getSimulationHistoryText('ictimeCopyFailed',
                'Could not copy. Download the JSON file and paste its contents into ICTime.'), 'warning');
        }
        return;
    }
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `ictime-${character.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')}-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function confirmSimulationHistoryDeletion(message) {
    if (skipSimulationHistoryDeleteConfirmation) return Promise.resolve(true);
    const dialog = document.getElementById('simulationHistoryDeleteDialog');
    const skip = document.getElementById('skipSimulationHistoryDeleteConfirmation');
    document.getElementById('simulationHistoryDeleteMessage').textContent = message;
    skip.checked = false;
    dialog.returnValue = 'cancel';
    return new Promise(resolve => {
        dialog.addEventListener('close', () => {
            const confirmed = dialog.returnValue === 'delete';
            if (confirmed && skip.checked) skipSimulationHistoryDeleteConfirmation = true;
            resolve(confirmed);
        }, { once: true });
        dialog.showModal();
    });
}

async function deleteSimulationHistorySelection(ids, message) {
    if (simulationHistoryDeletionPending || ids.length === 0) return;
    simulationHistoryDeletionPending = true;
    updateSimulationHistorySelection();
    const mapKey = document.getElementById('selectSimulationHistoryMap').value;
    try {
        if (!await confirmSimulationHistoryDeletion(message)) return;
        await deleteSimulationHistoryRecords(ids);
        ids.forEach(id => selectedSimulationHistoryIds.delete(id));
        await reloadSimulationHistory({ preferredMapKey: mapKey });
    } catch (error) {
        console.warn('Unable to delete simulation history.', error);
        setSimulationHistoryStatus(getSimulationHistoryText('loadError', 'Simulation history could not be updated.'), 'danger');
    } finally {
        simulationHistoryDeletionPending = false;
        updateSimulationHistorySelection();
    }
}

function renderSimulationHistory({ preferredMapKey = null, clearResults = true } = {}) {
    const mapSelect = document.getElementById("selectSimulationHistoryMap");
    const previousMapKey = mapSelect.value;
    const baselineSelect = document.getElementById("selectSimulationHistoryBaseline");
    const comparisonSelect = document.getElementById("selectSimulationHistoryComparison");
    const previousBaseline = baselineSelect.value;
    const previousComparison = comparisonSelect.value;

    const groups = new Map();
    for (const record of simulationHistoryRecords) {
        if (!groups.has(record.mapKey)) {
            groups.set(record.mapKey, []);
        }
        groups.get(record.mapKey).push(record);
    }

    const groupEntries = [...groups.entries()].sort((left, right) => {
        const planOrder = compareSimulationPlanMapKeys(left[0], right[0]);
        if (planOrder !== 0) {
            return planOrder;
        }
        return right[1][0].createdAt.localeCompare(left[1][0].createdAt);
    });
    mapSelect.replaceChildren();
    if (groupEntries.length === 0) {
        mapSelect.add(new Option(getSimulationHistoryText("selectMap", "Select a map"), ""));
    } else {
        for (const [mapKey, records] of groupEntries) {
            const mapCode = getSimulationPlanMapCode(mapKey);
            mapSelect.add(new Option(
                `${mapCode ? `${mapCode} · ` : ""}${getSimulationHistoryMapName(records[0])} (${records.length})`,
                mapKey,
            ));
        }
    }

    const requestedMapKey = preferredMapKey
        ?? previousMapKey
        ?? getCurrentSimulationHistoryMapKey();
    const selectedMapKey = groups.has(requestedMapKey)
        ? requestedMapKey
        : (groups.has(getCurrentSimulationHistoryMapKey())
            ? getCurrentSimulationHistoryMapKey()
            : (groupEntries[0]?.[0] ?? ""));
    mapSelect.value = selectedMapKey;

    const records = groups.get(selectedMapKey) ?? [];
    renderSimulationHistoryRecordRows(records);
    fillSimulationHistoryRecordSelect(baselineSelect, records, previousBaseline, records.length > 1 ? 1 : 0);
    fillSimulationHistoryRecordSelect(comparisonSelect, records, previousComparison, 0);

    const storage = getSimulationHistoryStorageSummary(simulationHistoryRecords);
    document.getElementById("simulationHistoryStorageSummary").textContent = getSimulationHistoryText(
        "recordCount",
        "{{count}} records, about {{size}}",
        {
            count: storage.count.toLocaleString(),
            size: formatSimulationHistorySize(storage.bytes),
        },
    );
    document.getElementById("buttonCompareSimulationHistory").disabled = records.length < 2;
    document.getElementById("buttonDeleteSimulationHistoryMap").disabled = records.length === 0;
    document.getElementById("buttonClearSimulationHistory").disabled = simulationHistoryRecords.length === 0;
    updateSimulationHistorySelection();
    updateSimulationHistoryCount();

    if (clearResults) {
        document.getElementById("simulationHistoryRecordDetails").replaceChildren();
        document.getElementById("simulationHistoryComparisonResults").replaceChildren();
        if (simulationHistoryRecords.length === 0) {
            setSimulationHistoryStatus(
                getSimulationHistoryText(
                    "empty",
                    "There is no simulation history yet. Complete a single-map simulation to save one automatically.",
                ),
                "muted",
            );
        } else {
            setSimulationHistoryStatus();
        }
    }
}

async function reloadSimulationHistory({ preferredMapKey = null, clearResults = true } = {}) {
    try {
        simulationHistoryRecords = await loadSimulationHistoryRecords();
        renderSimulationHistory({ preferredMapKey, clearResults });
    } catch (error) {
        console.warn("Unable to load simulation history.", error);
        simulationHistoryRecords = [];
        renderSimulationHistory({ preferredMapKey, clearResults });
        setSimulationHistoryStatus(
            getSimulationHistoryText("loadError", "Simulation history could not be read from this browser."),
            "danger",
        );
    }
}

function getSimulationHistoryMetricDefinitions() {
    return [
        { key: "dps", fallback: "DPS", digits: 2 },
        { key: "damageTakenPerSecond", fallback: "Damage Taken per Second", digits: 2, lowerIsBetter: true },
        { key: "deathsPerHour", fallback: "Deaths per Hour", digits: 2, lowerIsBetter: true },
        { key: "totalExperiencePerHour", fallback: "Total Experience per Hour", digits: 0 },
        { key: "hitpointsSpentPerHour", fallback: "HP Spent per Hour", digits: 2, lowerIsBetter: true },
        { key: "manaUsedPerHour", fallback: "Mana Used per Hour", digits: 2, lowerIsBetter: true },
        { key: "hitpointsRestoredPerSecond", fallback: "HP Restored per Second", digits: 2 },
        { key: "manapointsRestoredPerSecond", fallback: "MP Restored per Second", digits: 2 },
        { key: "ranOutOfManaPercent", fallback: "Out-of-Mana Time", digits: 2, suffix: "%", lowerIsBetter: true },
    ];
}

function createSimulationHistoryTable(headers = []) {
    const table = document.createElement("table");
    table.className = "table table-sm table-bordered align-middle";
    if (headers.length > 0) {
        const head = document.createElement("thead");
        head.className = "table-light";
        const row = document.createElement("tr");
        headers.forEach((header, index) => {
            const cell = document.createElement("th");
            cell.textContent = header;
            if (index > 0) {
                cell.className = "text-end history-value-column";
            }
            row.appendChild(cell);
        });
        head.appendChild(row);
        table.appendChild(head);
    }
    table.appendChild(document.createElement("tbody"));
    return table;
}

function appendSimulationHistoryValueRow(table, label, value) {
    const row = document.createElement("tr");
    const labelCell = document.createElement("td");
    labelCell.textContent = label;
    row.appendChild(labelCell);
    row.appendChild(createSimulationHistoryCell(value, "text-end history-value-column"));
    table.tBodies[0].appendChild(row);
}

function getSimulationHistorySkillName(skill) {
    return getLocalizedHistoryValue(
        `leaderboardCategoryNames.${skill}`,
        skill.charAt(0).toUpperCase() + skill.slice(1),
    );
}

function getSimulationHistoryItemName(itemHrid) {
    const fallback = itemHrid?.split("/").pop()?.replaceAll("_", " ") || itemHrid;
    return getLocalizedHistoryValue(`itemNames.${itemHrid}`, fallback);
}

function createSimulationHistoryRateSection(
    title,
    values,
    labelResolver,
    {
        maximumFractionDigits = 2,
        valueMultiplier = 1,
        rowSorter = null,
        valueFormatter = null,
        inventory = false,
    } = {},
) {
    const section = document.createElement("section");
    const heading = document.createElement("h6");
    heading.textContent = title;
    section.appendChild(heading);

    let entries = Object.entries(values ?? {}).map(([key, value]) => ({
        key,
        value: Number(value) * valueMultiplier,
    }));
    entries = typeof rowSorter === "function"
        ? rowSorter(entries)
        : entries.sort((left, right) => right.value - left.value);
    if (entries.length === 0) {
        const empty = document.createElement("p");
        empty.className = "small text-muted";
        empty.textContent = getSimulationHistoryText("noItems", "None");
        section.appendChild(empty);
        return section;
    }

    if (inventory) {
        section.append(createDropInventory(entries, { itemName: labelResolver, formatQuantity: valueFormatter, labels: getDropDisplayLabels() }));
        return section;
    }
    const table = createSimulationHistoryTable([
        getSimulationHistoryText("entry", "Metric / Item"),
        getSimulationHistoryText("value", "Value"),
    ]);
    for (const { key, value } of entries) {
        const row = document.createElement("tr");
        row.appendChild(createSimulationHistoryCell(labelResolver(key), "history-item-name"));
        row.appendChild(createSimulationHistoryCell(
            valueFormatter
                ? valueFormatter(value, key)
                : formatSimulationHistoryNumber(value, maximumFractionDigits),
            "text-end history-value-column",
        ));
        table.tBodies[0].appendChild(row);
    }
    section.appendChild(table);
    return section;
}

function getSimulationHistoryPlayerSlotLabel(slot) {
    return getLocalizedHistoryValue(
        "common:teamComparison.slot",
        "Slot {{slot}}",
    ).replaceAll("{{slot}}", slot);
}

function createSimulationHistoryPlayerTabs(entries, getTabLabel, createTabContent) {
    const tabGroupId = `simulation-history-player-tabs-${++simulationHistoryPlayerTabSequence}`;
    const wrapper = document.createElement("section");
    wrapper.className = "history-player-tabs mb-4";

    const tabList = document.createElement("ul");
    tabList.className = "nav nav-tabs history-player-tab-list";
    tabList.setAttribute("role", "tablist");
    tabList.setAttribute(
        "aria-label",
        getSimulationHistoryText("playerTabs", "Player records"),
    );

    const tabContent = document.createElement("div");
    tabContent.className = "tab-content history-player-tab-content";

    entries.forEach((entry, index) => {
        const isActive = index === 0;
        const tabId = `${tabGroupId}-tab-${index}`;
        const paneId = `${tabGroupId}-pane-${index}`;
        const tabItem = document.createElement("li");
        tabItem.className = "nav-item";
        tabItem.setAttribute("role", "presentation");

        const tabButton = document.createElement("button");
        tabButton.type = "button";
        tabButton.id = tabId;
        tabButton.className = `nav-link${isActive ? " active" : ""}`;
        tabButton.textContent = getTabLabel(entry, index);
        tabButton.setAttribute("data-bs-toggle", "tab");
        tabButton.setAttribute("data-bs-target", `#${paneId}`);
        tabButton.setAttribute("role", "tab");
        tabButton.setAttribute("aria-controls", paneId);
        tabButton.setAttribute("aria-selected", String(isActive));
        tabItem.appendChild(tabButton);
        tabList.appendChild(tabItem);

        const pane = document.createElement("div");
        pane.id = paneId;
        pane.className = `tab-pane fade${isActive ? " show active" : ""}`;
        pane.setAttribute("role", "tabpanel");
        pane.setAttribute("aria-labelledby", tabId);
        pane.setAttribute("tabindex", "0");
        const content = createTabContent(entry, index);
        if (content) {
            pane.appendChild(content);
        }
        tabContent.appendChild(pane);
    });

    wrapper.append(tabList, tabContent);
    return wrapper;
}

function createSimulationHistoryPlayerDetail(playerEntry, record) {
    const card = document.createElement("section");
    card.className = "card history-player-card mb-3";

    const header = document.createElement("div");
    header.className = "card-header fw-bold";
    const slotLabel = getSimulationHistoryPlayerSlotLabel(playerEntry.slot);
    const loadoutLabel = playerEntry.loadoutName
        || getSimulationHistoryText("manualLoadout", "Manual configuration");
    header.textContent = `${playerEntry.name} · ${loadoutLabel} · ${slotLabel}`;
    card.appendChild(header);

    const body = document.createElement("div");
    body.className = "card-body";
    const grid = document.createElement("div");
    grid.className = "row g-4";

    const primaryColumn = document.createElement("div");
    primaryColumn.className = "col-lg-6";
    const overviewHeading = document.createElement("h6");
    overviewHeading.textContent = getSimulationHistoryText("sections.overview", "Main Metrics");
    primaryColumn.appendChild(overviewHeading);
    const overviewTable = createSimulationHistoryTable();
    for (const metric of getSimulationHistoryMetricDefinitions()) {
        appendSimulationHistoryValueRow(
            overviewTable,
            getSimulationHistoryText(`metrics.${metric.key}`, metric.fallback),
            `${formatSimulationHistoryNumber(playerEntry[metric.key], metric.digits)}${metric.suffix ?? ""}`,
        );
    }
    primaryColumn.appendChild(overviewTable);

    const experienceSection = createSimulationHistoryRateSection(
        getSimulationHistoryText("sections.experience", "Experience per Hour"),
        playerEntry.experiencePerHour,
        getSimulationHistorySkillName,
    );
    experienceSection.className = "mt-4";
    primaryColumn.appendChild(experienceSection);

    const consumablesSection = createSimulationHistoryRateSection(
        getSimulationHistoryText("sections.consumables", "Consumables per Hour"),
        playerEntry.consumablesPerHour,
        getSimulationHistoryItemName,
    );
    consumablesSection.className = "mt-4";
    primaryColumn.appendChild(consumablesSection);
    grid.appendChild(primaryColumn);

    const dropsColumn = document.createElement("div");
    dropsColumn.className = "col-lg-6";
    dropsColumn.appendChild(createSimulationHistoryRateSection(
        getSimulationHistoryText("sections.drops24", "Expected Drops per 24 Hours"),
        playerEntry.expectedDropsPerHour,
        getSimulationHistoryItemName,
        {
            maximumFractionDigits: 6,
            valueMultiplier: SIMULATION_HISTORY_DROP_COMPARISON_HOURS,
            rowSorter: sortSimulationHistoryDropRows,
            valueFormatter: formatSimulationHistoryDropNumber,
            inventory: true,
        },
    ));
    if ((record.testServer || record.combatRulesVersion) && record.mapType === "dungeon") {
        const daily = Object.entries(playerEntry.expectedDropsPerHour ?? {})
            .map(([item, rate]) => [item, rate * SIMULATION_HISTORY_DROP_COMPARISON_HOURS]);
        appendRuneEstimate(dropsColumn, "opening", getChestRuneYields(daily, record.testServer));
    }
    grid.appendChild(dropsColumn);

    body.appendChild(grid);
    card.appendChild(body);
    return card;
}

function renderSimulationHistoryRecordDetails(record) {
    const container = document.getElementById("simulationHistoryRecordDetails");
    document.getElementById("simulationHistoryComparisonResults").replaceChildren();
    container.replaceChildren();

    const title = document.createElement("h5");
    title.textContent = `${getSimulationHistoryText("recordDetails", "Record Details")} · ${getSimulationHistoryMapName(record)} · ${getSimulationHistoryDifficulty(record)}`;
    container.appendChild(title);

    const subtitle = document.createElement("p");
    subtitle.className = "text-muted";
    subtitle.textContent = formatSimulationHistoryDate(record.createdAt);
    container.appendChild(subtitle);

    const overview = createSimulationHistoryTable();
    appendSimulationHistoryValueRow(
        overview,
        getSimulationHistoryText("loadouts", "Loadouts"),
        getSimulationHistoryLoadoutSummary(record),
    );
    appendSimulationHistoryValueRow(
        overview,
        getSimulationHistoryText("duration", "Duration"),
        getSimulationHistoryText("hours", "{{hours}} hours", {
            hours: formatSimulationHistoryNumber(record.simulationHours),
        }),
    );
    appendSimulationHistoryValueRow(
        overview,
        getSimulationHistoryText("encountersPerHour", "eph"),
        formatSimulationHistoryNumber(record.encountersPerHour),
    );
    if (record.successRate !== null) {
        appendSimulationHistoryValueRow(
            overview,
            getSimulationHistoryText("metrics.successRate", "Success Rate"),
            `${formatSimulationHistoryNumber(record.successRate)}%`,
        );
    }
    if (record.averageMinutes !== null) {
        appendSimulationHistoryValueRow(
            overview,
            getSimulationHistoryText("metrics.averageMinutes", "Average Completion Minutes"),
            formatSimulationHistoryNumber(record.averageMinutes),
        );
    }
    const overviewWrapper = document.createElement("div");
    overviewWrapper.className = "mb-4";
    overviewWrapper.appendChild(overview);
    container.appendChild(overviewWrapper);

    container.appendChild(createSimulationHistoryPlayerTabs(
        record.players,
        (playerEntry) => {
            const loadoutLabel = playerEntry.loadoutName
                || getSimulationHistoryText("manualLoadout", "Manual configuration");
            return `${playerEntry.name} · ${loadoutLabel} · ${getSimulationHistoryPlayerSlotLabel(playerEntry.slot)}`;
        },
        player => createSimulationHistoryPlayerDetail(player, record),
    ));
    container.scrollIntoView({ behavior: "smooth", block: "start" });
}

function formatSimulationHistoryComparisonDelta(
    metric,
    digits = 2,
    suffix = "",
    valueFormatter = null,
) {
    const formatValue = valueFormatter
        ?? ((value) => formatSimulationHistoryNumber(value, digits));
    const sign = metric.delta > 0 ? "+" : "";
    const percent = metric.percent === null
        ? ""
        : ` (${metric.percent > 0 ? "+" : ""}${formatSimulationHistoryNumber(metric.percent, 1)}%)`;
    return `${sign}${formatValue(metric.delta)}${suffix}${percent}`;
}

function formatSimulationHistoryDropNumber(value, itemHrid = "") {
    const number = Number(value);
    const absoluteValue = Math.abs(number);
    if (String(itemHrid).toLocaleLowerCase() === "/items/coin" && absoluteValue > 100000) {
        return `${formatSimulationHistoryNumber(number / 1e6, 2)}M`;
    }
    if (absoluteValue > 0.1 && absoluteValue < 100) {
        return Number.isFinite(number)
            ? number.toLocaleString(undefined, {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
            })
            : "0";
    }
    return formatSimulationHistoryNumber(number, absoluteValue <= 0.1 ? 6 : 0);
}

function appendSimulationHistoryComparisonRow(
    table,
    label,
    metric,
    digits = 2,
    suffix = "",
    lowerIsBetter = false,
    valueFormatter = null,
) {
    const formatValue = valueFormatter
        ?? ((value) => formatSimulationHistoryNumber(value, digits));
    const row = document.createElement("tr");
    row.appendChild(createSimulationHistoryCell(label, "history-item-name"));
    row.appendChild(createSimulationHistoryCell(
        `${formatValue(metric.baseline)}${suffix}`,
        "text-end history-value-column",
    ));
    row.appendChild(createSimulationHistoryCell(
        `${formatValue(metric.comparison)}${suffix}`,
        "text-end history-value-column",
    ));
    const improvementDelta = lowerIsBetter ? -metric.delta : metric.delta;
    const deltaClass = improvementDelta > 0
        ? "text-success"
        : (improvementDelta < 0 ? "text-danger" : "text-muted");
    row.appendChild(createSimulationHistoryCell(
        formatSimulationHistoryComparisonDelta(metric, digits, suffix, formatValue),
        `text-end history-value-column ${deltaClass}`,
    ));
    table.tBodies[0].appendChild(row);
}

function createSimulationHistoryComparisonTable(tiers) {
    return createSimulationHistoryTable([
        getSimulationHistoryText("entry", "Metric / Item"),
        `${getSimulationHistoryText("baselineShort", "Baseline A")} (${tiers.baseline})`,
        `${getSimulationHistoryText("comparisonShort", "Comparison B")} (${tiers.comparison})`,
        getSimulationHistoryText("delta", "Change B-A"),
    ]);
}

function createSimulationHistoryRateComparisonSection(
    tiers,
    title,
    rows,
    labelResolver,
    {
        maximumFractionDigits = 2,
        lowerIsBetter = false,
        valueMultiplier = 1,
        rowSorter = null,
        valueFormatter = null,
        inventory = false,
    } = {},
) {
    const section = document.createElement("section");
    const heading = document.createElement("h6");
    heading.textContent = title;
    section.appendChild(heading);
    let displayRows = valueMultiplier === 1
        ? [...rows]
        : scaleSimulationHistoryComparisonRows(rows, valueMultiplier);
    if (typeof rowSorter === "function") {
        displayRows = rowSorter(displayRows);
    }
    if (displayRows.length === 0) {
        const empty = document.createElement("p");
        empty.className = "small text-muted";
        empty.textContent = getSimulationHistoryText("noItems", "None");
        section.appendChild(empty);
        return section;
    }
    const table = createSimulationHistoryComparisonTable(tiers);
    displayRows.forEach((row) => {
        const rowValueFormatter = typeof valueFormatter === "function"
            ? (value) => valueFormatter(value, row.key, row)
            : null;
        appendSimulationHistoryComparisonRow(
            table,
            labelResolver(row.key),
            row,
            maximumFractionDigits,
            "",
            lowerIsBetter,
            rowValueFormatter,
        );
    });
    const tableWrapper = document.createElement("div");
    tableWrapper.className = "table-responsive";
    tableWrapper.appendChild(table);
    if (inventory) {
        const display = createDropInventory(displayRows.map(row => ({ key: row.key, value: row.comparison })), {
            itemName: labelResolver, formatQuantity: valueFormatter, labels: getDropDisplayLabels(),
        });
        display.querySelector('.drop-inventory-list').replaceChildren(tableWrapper);
        display.querySelector('.drop-inventory-grid').classList.add('history-drop-comparison-grid');
        for (const tile of display.querySelectorAll('.drop-inventory-tile')) {
            const row = displayRows.find(row => row.key === tile.dataset.itemHrid);
            const info = document.createElement('div'); info.className = 'history-drop-comparison-values';
            for (const [label, value] of [[`A (${tiers.baseline})`, valueFormatter(row.baseline, row.key)], [`B (${tiers.comparison})`, valueFormatter(row.comparison, row.key)], ['Δ', formatSimulationHistoryComparisonDelta(row, maximumFractionDigits, '', value => valueFormatter(value, row.key))]]) {
                const line = document.createElement('div'); line.textContent = `${label}: ${value}`; info.append(line);
            }
            tile.parentElement.append(info);
            tile.title += `\n${info.textContent}`;
        }
        section.append(display);
    } else section.appendChild(tableWrapper);
    return section;
}

function getSimulationHistoryComparisonPlayerName(playerComparison) {
    return playerComparison.comparison?.name
        ?? playerComparison.baseline?.name
        ?? "Player";
}

function getSimulationHistoryComparisonPlayerTabLabel(playerComparison) {
    const playerName = getSimulationHistoryComparisonPlayerName(playerComparison);
    const baselineSlot = playerComparison.baseline?.slot;
    const comparisonSlot = playerComparison.comparison?.slot;
    if (baselineSlot && comparisonSlot && String(baselineSlot) !== String(comparisonSlot)) {
        return `${playerName} · ${getSimulationHistoryPlayerSlotLabel(baselineSlot)} → ${getSimulationHistoryPlayerSlotLabel(comparisonSlot)}`;
    }
    return `${playerName} · ${getSimulationHistoryPlayerSlotLabel(comparisonSlot ?? baselineSlot ?? "?")}`;
}

function appendSimulationHistoryMissingPlayerBadge(header, playerComparison) {
    if (playerComparison.baseline && playerComparison.comparison) {
        return;
    }
    const badge = document.createElement("span");
    badge.className = "badge bg-secondary";
    badge.textContent = !playerComparison.baseline
        ? getSimulationHistoryText("missingBaseline", "Only in comparison")
        : getSimulationHistoryText("missingComparison", "Only in baseline");
    header.appendChild(badge);
}

function createSimulationHistoryPlayerComparison(playerComparison, tiers) {
    const playerName = getSimulationHistoryComparisonPlayerName(playerComparison);
    const card = document.createElement("section");
    card.className = "card history-player-card history-stats-card mb-3";

    const header = document.createElement("div");
    header.className = "card-header d-flex justify-content-between align-items-center";
    const name = document.createElement("strong");
    name.textContent = playerName;
    header.appendChild(name);
    appendSimulationHistoryMissingPlayerBadge(header, playerComparison);
    card.appendChild(header);

    const body = document.createElement("div");
    body.className = "card-body";
    const grid = document.createElement("div");
    grid.className = "row g-4";

    const overviewColumn = document.createElement("div");
    overviewColumn.className = "col-12";
    const overviewHeading = document.createElement("h6");
    overviewHeading.textContent = getSimulationHistoryText("sections.overview", "Main Metrics");
    overviewColumn.appendChild(overviewHeading);
    const overviewTable = createSimulationHistoryComparisonTable(tiers);
    for (const definition of getSimulationHistoryMetricDefinitions()) {
        appendSimulationHistoryComparisonRow(
            overviewTable,
            getSimulationHistoryText(`metrics.${definition.key}`, definition.fallback),
            playerComparison.metrics[definition.key],
            definition.digits,
            definition.suffix ?? "",
            definition.lowerIsBetter === true,
        );
    }
    const overviewTableWrapper = document.createElement("div");
    overviewTableWrapper.className = "table-responsive";
    overviewTableWrapper.appendChild(overviewTable);
    overviewColumn.appendChild(overviewTableWrapper);
    grid.appendChild(overviewColumn);

    const sections = [
        {
            className: "col-12",
            title: getSimulationHistoryText("sections.experience", "Experience per Hour"),
            rows: playerComparison.experience,
            resolver: getSimulationHistorySkillName,
        },
        {
            className: "col-12",
            title: getSimulationHistoryText("sections.consumables", "Consumables per Hour"),
            rows: playerComparison.consumables,
            resolver: getSimulationHistoryItemName,
            lowerIsBetter: true,
        },
    ];
    for (const sectionData of sections) {
        const column = document.createElement("div");
        column.className = sectionData.className;
        column.appendChild(createSimulationHistoryRateComparisonSection(
            tiers,
            sectionData.title,
            sectionData.rows,
            sectionData.resolver,
            {
                maximumFractionDigits: sectionData.maximumFractionDigits ?? 2,
                lowerIsBetter: sectionData.lowerIsBetter === true,
            },
        ));
        grid.appendChild(column);
    }

    body.appendChild(grid);
    card.appendChild(body);
    return card;
}

function createSimulationHistoryDropComparison(
    playerComparison,
    tiers,
    sharedPlayerNames = [],
    differenceOnly = false,
) {
    const card = document.createElement("section");
    card.className = "card history-player-card history-drops-card mb-3";

    const header = document.createElement("div");
    header.className = "card-header d-flex justify-content-between align-items-center gap-2";
    const name = document.createElement("strong");
    if (sharedPlayerNames.length > 0) {
        name.textContent = `${getSimulationHistoryText(
            "sharedDrops",
            "Identical drops for all players",
        )} · ${sharedPlayerNames.join("、")}`;
    } else {
        name.textContent = differenceOnly
            ? `${getSimulationHistoryComparisonPlayerName(playerComparison)} · ${getSimulationHistoryText(
                "differentDrops",
                "Drops that differ by player",
            )}`
            : getSimulationHistoryComparisonPlayerName(playerComparison);
        appendSimulationHistoryMissingPlayerBadge(header, playerComparison);
    }
    header.prepend(name);
    card.appendChild(header);

    const body = document.createElement("div");
    body.className = "card-body";
    body.appendChild(createSimulationHistoryRateComparisonSection(
        tiers,
        getSimulationHistoryText(
            "sections.drops24",
            "Expected Drops per 24 Hours",
        ),
        playerComparison.drops,
        getSimulationHistoryItemName,
        {
            maximumFractionDigits: 6,
            valueMultiplier: SIMULATION_HISTORY_DROP_COMPARISON_HOURS,
            rowSorter: sortSimulationHistoryDropRows,
            valueFormatter: formatSimulationHistoryDropNumber,
            inventory: true,
        },
    ));
    card.appendChild(body);
    return card;
}

function renderSimulationHistoryComparison(baseline, comparison) {
    const tiers = { baseline: getSimulationHistoryDifficulty(baseline), comparison: getSimulationHistoryDifficulty(comparison) };
    const result = compareSimulationHistoryRecords(baseline, comparison);
    const container = document.getElementById("simulationHistoryComparisonResults");
    document.getElementById("simulationHistoryRecordDetails").replaceChildren();
    container.replaceChildren();

    const title = document.createElement("h5");
    title.textContent = `${getSimulationHistoryText("comparisonResults", "Comparison Results")} · ${getSimulationHistoryMapName(comparison)}`;
    container.appendChild(title);

    const direction = document.createElement("p");
    direction.className = "text-muted";
    direction.textContent = `A: ${formatSimulationHistoryDate(baseline.createdAt)} ${getSimulationHistoryDifficulty(baseline)} → B: ${formatSimulationHistoryDate(comparison.createdAt)} ${getSimulationHistoryDifficulty(comparison)}`;
    container.appendChild(direction);

    const summaryTable = createSimulationHistoryComparisonTable(tiers);
    appendSimulationHistoryComparisonRow(
        summaryTable,
        getSimulationHistoryText("encountersPerHour", "eph"),
        result.summary.encountersPerHour,
    );
    if (baseline.successRate !== null || comparison.successRate !== null) {
        appendSimulationHistoryComparisonRow(
            summaryTable,
            getSimulationHistoryText("metrics.successRate", "Success Rate"),
            result.summary.successRate,
            2,
            "%",
        );
    }
    if (baseline.averageMinutes !== null || comparison.averageMinutes !== null) {
        appendSimulationHistoryComparisonRow(
            summaryTable,
            getSimulationHistoryText("metrics.averageMinutes", "Average Completion Minutes"),
            result.summary.averageMinutes,
            2,
            "",
            true,
        );
    }
    const summaryWrapper = document.createElement("div");
    summaryWrapper.className = "mb-4";
    summaryWrapper.appendChild(summaryTable);
    container.appendChild(summaryWrapper);

    const {
        sharedRows,
        differingRowsByPlayer,
    } = partitionSimulationHistoryDropComparisons(result.players);
    if (sharedRows.length > 0) {
        const sharedDrops = createSimulationHistoryDropComparison(
            { ...result.players[0], drops: sharedRows },
            tiers,
            result.players.map(getSimulationHistoryComparisonPlayerName),
        );
        sharedDrops.classList.add("history-shared-drops");
        container.appendChild(sharedDrops);
    }

    container.appendChild(createSimulationHistoryPlayerTabs(
        result.players,
        getSimulationHistoryComparisonPlayerTabLabel,
        (playerComparison, index) => {
            const comparisonLayout = document.createElement("div");
            comparisonLayout.className = "row g-4 align-items-start history-comparison-layout";
            const differingRows = differingRowsByPlayer[index] ?? [];
            const hasPlayerDrops = differingRows.length > 0;

            const statsColumn = document.createElement("div");
            statsColumn.className = hasPlayerDrops
                ? "col-12 col-xl-6 history-comparison-column"
                : "col-12 history-comparison-column";
            statsColumn.appendChild(createSimulationHistoryPlayerComparison(playerComparison, tiers));
            comparisonLayout.appendChild(statsColumn);

            if (hasPlayerDrops) {
                const dropsColumn = document.createElement("div");
                dropsColumn.className = "col-12 col-xl-6 history-comparison-column";
                dropsColumn.appendChild(createSimulationHistoryDropComparison(
                    { ...playerComparison, drops: differingRows },
                    tiers,
                    [],
                    sharedRows.length > 0,
                ));
                comparisonLayout.appendChild(dropsColumn);
            }
            return comparisonLayout;
        },
    ));

    container.scrollIntoView({ behavior: "smooth", block: "start" });
}

async function handleSimulationHistoryRecordAction(event) {
    const button = event.target.closest("button[data-history-action]");
    if (!button) {
        return;
    }
    const record = simulationHistoryRecords.find((entry) => entry.id === button.dataset.recordId);
    if (!record) {
        return;
    }

    if (button.dataset.historyAction === "details") {
        renderSimulationHistoryRecordDetails(record);
        return;
    }

    if (button.dataset.historyAction === "import") {
        if (!confirm(getSimulationHistoryText(
            "importConfirm",
            "Replace the current team with this history snapshot?",
        ))) {
            return;
        }
        button.disabled = true;
        try {
            await importSimulationHistoryTeam(record);
        } catch (error) {
            console.warn("Unable to import simulation history team snapshot.", error);
            setSimulationHistoryStatus(
                error.code === "DATA_PROFILE_MISMATCH" ? error.message : getSimulationHistoryText(
                    "importError",
                    "This history snapshot could not be imported.",
                ),
                "danger",
            );
            button.disabled = false;
        }
        return;
    }

    if (button.dataset.historyAction === "delete") {
        await deleteSimulationHistorySelection([record.id],
            getSimulationHistoryText("deleteRecordConfirm", "Delete this simulation history record?"));
    }
}

function restoreSimulationHistoryTarget(record) {
    const allToggleIds = [
        "simAllZoneToggle",
        "simAllSoloToggle",
    ];
    allToggleIds.forEach((id) => {
        const toggle = document.getElementById(id);
        if (toggle) {
            toggle.checked = false;
        }
    });

    const dungeonToggle = document.getElementById("simDungeonToggle");
    const labyrinthToggle = document.getElementById("simLabyrinthToggle");
    dungeonToggle.checked = record.mapType === "dungeon";
    labyrinthToggle.checked = record.mapType === "labyrinth";
    dungeonToggle.dispatchEvent(new Event("change", { bubbles: true }));
    labyrinthToggle.dispatchEvent(new Event("change", { bubbles: true }));

    if (record.mapType === "labyrinth") {
        document.getElementById("selectLabyrinth").value = record.mapHrid;
        document.getElementById("inputRoomLevel").value = record.difficulty;
    } else {
        if (record.mapType === "dungeon") {
            document.getElementById("selectDungeon").value = record.mapHrid;
        } else {
            setSimulationZoneSelection(record.mapHrid);
        }
        document.getElementById("selectDifficulty").value = record.difficulty;
    }
}

async function importSimulationHistoryTeam(record) {
    if ((record.testServer === true) !== isTestServerMode()) {
        const error = new Error(i18next.t("common:testServer.historyMismatch"));
        error.code = "DATA_PROFILE_MISMATCH";
        throw error;
    }

    const snapshot = await decodeSimulationHistorySnapshot(record.teamSnapshot);
    const selectedSlots = Array.isArray(snapshot?.selectedPlayers)
        ? [...new Set(snapshot.selectedPlayers.map(String))]
            .filter((slot) => /^[1-5]$/.test(slot))
        : [];
    if (selectedSlots.length === 0) {
        throw new Error("The history snapshot contains no players.");
    }

    const validatedPlayerData = {};
    for (const slot of selectedSlots) {
        const serialized = snapshot.playerDataMap?.[slot];
        const parsed = typeof serialized === "string" ? JSON.parse(serialized) : serialized;
        if (!parsed || typeof parsed !== "object" || !parsed.player) {
            throw new Error(`Invalid player snapshot in slot ${slot}.`);
        }
        validatedPlayerData[slot] = JSON.stringify(parsed);
    }

    savePreviousPlayer(currentPlayerTabId);
    for (const slot of selectedSlots) {
        playerDataMap[slot] = validatedPlayerData[slot];
        const importedData = JSON.parse(validatedPlayerData[slot]);
        const playerName = normalizeLoadoutMetadataText(
            snapshot.playerNames?.[slot]
            || importedData.characterName
            || importedData.characterMeta?.name,
        );
        document.getElementById(`player${slot}-tab`).textContent = playerName || `Player ${slot}`;
    }
    buildScoreView?.refreshAll();

    restoreFixedPlayerSlotOrder();
    const firstSlot = selectedSlots[0];
    currentPlayerTabId = firstSlot;
    updateNextPlayer(firstSlot);
    if (snapshot.simulationTime !== undefined && snapshot.simulationTime !== "") {
        document.getElementById("inputSimulationTime").value = snapshot.simulationTime;
    }
    restoreSimulationHistoryTarget(record);
    document.querySelectorAll(".player-checkbox").forEach((checkbox) => {
        checkbox.checked = selectedSlots.includes(checkbox.id.replace("player", ""));
    });
    updatePlayerCheckboxLabels();
    updateState();
    updateUI();

    const tabElement = document.getElementById(`player${firstSlot}-tab`);
    if (tabElement && typeof bootstrap !== "undefined" && bootstrap.Tab) {
        bootstrap.Tab.getOrCreateInstance(tabElement).show();
    }

    bootstrap.Modal.getOrCreateInstance(
        document.getElementById("simulationHistoryModal"),
    ).hide();
    const message = getSimulationHistoryText(
        "imported",
        "Imported the team snapshot from {{date}}.",
        { date: formatSimulationHistoryDate(record.createdAt) },
    );
    setSimulationHistoryStatus(message, "success");
    document.getElementById("buttonSimulationHistory")?.setAttribute("title", message);
}

async function deleteCurrentSimulationHistoryMap() {
    const mapKey = document.getElementById("selectSimulationHistoryMap").value;
    const ids = simulationHistoryRecords.filter(record => record.mapKey === mapKey).map(record => record.id);
    await deleteSimulationHistorySelection(ids, getSimulationHistoryText("deleteMapConfirm",
        "Delete all {{count}} records for the current map?", { count: ids.length }));
}

async function clearAllSimulationHistoryRecords() {
    await deleteSimulationHistorySelection(simulationHistoryRecords.map(record => record.id),
        getSimulationHistoryText("clearAllConfirm", "Clear all simulation history? This cannot be undone."));
}

function compareSelectedSimulationHistoryRecords() {
    const baselineId = document.getElementById("selectSimulationHistoryBaseline").value;
    const comparisonId = document.getElementById("selectSimulationHistoryComparison").value;
    if (!baselineId || !comparisonId) {
        setSimulationHistoryStatus(
            getSimulationHistoryText("selectTwo", "Select two records to compare."),
            "warning",
        );
        return;
    }
    if (baselineId === comparisonId) {
        setSimulationHistoryStatus(
            getSimulationHistoryText("sameRecord", "The baseline and comparison records must be different."),
            "warning",
        );
        return;
    }

    const baseline = simulationHistoryRecords.find((record) => record.id === baselineId);
    const comparison = simulationHistoryRecords.find((record) => record.id === comparisonId);
    if (!baseline || !comparison) {
        setSimulationHistoryStatus(
            getSimulationHistoryText("selectTwo", "Select two records to compare."),
            "warning",
        );
        return;
    }

    setSimulationHistoryStatus();
    renderSimulationHistoryComparison(baseline, comparison);
}

function initSimulationHistory() {
    const saveToggle = document.getElementById('saveSimulationResultsToggle');
    const storageKey = 'mwiCombatSimulatorSaveResults';
    try { saveToggle.checked = localStorage.getItem(storageKey) !== 'false'; } catch { /* Keep the default when storage is unavailable. */ }
    saveToggle.addEventListener('change', () => {
        try { localStorage.setItem(storageKey, String(saveToggle.checked)); } catch { /* The switch still works for this page. */ }
    });
    for (const id of ['selectSimulationHistoryBaseline', 'selectSimulationHistoryComparison']) {
        document.getElementById(id).addEventListener('change', event => updateHistorySelectionTier(event.target));
    }
    document.getElementById('selectICTimeCharacter').addEventListener('change', updateICTimeExportControls);
    document.getElementById('buttonExportICTime').addEventListener('click', () => void exportICTimeHistory(false));
    document.getElementById('buttonCopyICTime').addEventListener('click', () => void exportICTimeHistory(true));
    document.getElementById('simulationHistoryDeleteDialog').addEventListener('keydown', event => {
        // Let the native dialog cancel itself without also dismissing Bootstrap's history modal.
        if (event.key === 'Escape') event.stopPropagation();
    });
    document.getElementById("simulationHistoryModal").addEventListener("show.bs.modal", () => {
        skipSimulationHistoryDeleteConfirmation = false;
        selectedSimulationHistoryIds.clear();
        document.getElementById("selectSimulationHistoryBaseline").value = "";
        document.getElementById("selectSimulationHistoryComparison").value = "";
        void reloadSimulationHistory({ preferredMapKey: getCurrentSimulationHistoryMapKey() });
    });
    document.getElementById('simulationHistoryModal').addEventListener('hide.bs.modal', () => {
        const dialog = document.getElementById('simulationHistoryDeleteDialog');
        if (dialog.open) dialog.close('cancel');
        skipSimulationHistoryDeleteConfirmation = false;
    });
    document.getElementById('simulationHistoryRecordRows').addEventListener('change', event => {
        const id = event.target.dataset.historySelection;
        if (!id) return;
        if (event.target.checked) selectedSimulationHistoryIds.add(id);
        else selectedSimulationHistoryIds.delete(id);
        updateSimulationHistorySelection();
    });
    document.getElementById('selectAllSimulationHistoryRecords').addEventListener('change', event => {
        const mapKey = document.getElementById('selectSimulationHistoryMap').value;
        for (const record of simulationHistoryRecords.filter(entry => entry.mapKey === mapKey)) {
            if (event.target.checked) selectedSimulationHistoryIds.add(record.id);
            else selectedSimulationHistoryIds.delete(record.id);
        }
        updateSimulationHistorySelection();
    });
    document.getElementById('buttonClearSimulationHistorySelection').addEventListener('click', () => {
        selectedSimulationHistoryIds.clear();
        updateSimulationHistorySelection();
    });
    document.getElementById('buttonDeleteSelectedSimulationHistory').addEventListener('click', () => {
        const ids = [...selectedSimulationHistoryIds];
        void deleteSimulationHistorySelection(ids, getSimulationHistoryText('deleteSelectedConfirm',
            'Delete the {{count}} selected records (including selections on other maps)?', { count: ids.length }));
    });
    document.getElementById("selectSimulationHistoryMap").addEventListener("change", (event) => {
        renderSimulationHistory({ preferredMapKey: event.target.value });
    });
    document.getElementById("simulationHistoryRecordRows").addEventListener(
        "click",
        (event) => void handleSimulationHistoryRecordAction(event),
    );
    document.getElementById("buttonCompareSimulationHistory").addEventListener(
        "click",
        compareSelectedSimulationHistoryRecords,
    );
    document.getElementById("buttonDeleteSimulationHistoryMap").addEventListener(
        "click",
        () => void deleteCurrentSimulationHistoryMap(),
    );
    document.getElementById("buttonClearSimulationHistory").addEventListener(
        "click",
        () => void clearAllSimulationHistoryRecords(),
    );

    if (typeof i18next?.on === "function") {
        i18next.on("languageChanged", () => {
            renderSimulationHistory({
                preferredMapKey: document.getElementById("selectSimulationHistoryMap").value,
                clearResults: true,
            });
        });
    }
    void reloadSimulationHistory();
}

// #endregion

// #region Simulation Plans

function getSimulationPlanText(key, fallback, values = {}) {
    const translationKey = `common:simulationPlan.${key}`;
    try {
        const translated = i18next.t(translationKey, values);
        if (typeof translated === "string" && translated !== translationKey) {
            return translated;
        }
    } catch {
        // Use the supplied fallback while translations are initializing.
    }
    return interpolateSimulationHistoryFallback(fallback, values);
}

function createSimulationPlanId() {
    if (globalThis.crypto?.randomUUID) {
        return globalThis.crypto.randomUUID();
    }
    return `plan-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function getNextSimulationPlanName() {
    let number = simulationPlans.length + 1;
    const names = new Set(simulationPlans.map((plan) => plan.name));
    let name = getSimulationPlanText("defaultName", "计划 {{number}}", { number });
    while (names.has(name)) {
        number += 1;
        name = getSimulationPlanText("defaultName", "计划 {{number}}", { number });
    }
    return name;
}

function createEmptySimulationPlan(name = getNextSimulationPlanName()) {
    const now = new Date().toISOString();
    return {
        schemaVersion: SIMULATION_PLAN_SCHEMA_VERSION,
        id: createSimulationPlanId(),
        name,
        createdAt: now,
        updatedAt: now,
        steps: [],
    };
}

function getActiveSimulationPlan() {
    return simulationPlans.find((plan) => plan.id === activeSimulationPlanId) ?? null;
}

function ensureActiveSimulationPlan() {
    let plan = getActiveSimulationPlan();
    if (!plan) {
        plan = createEmptySimulationPlan();
        simulationPlans.push(plan);
        activeSimulationPlanId = plan.id;
    }
    return plan;
}

function setSimulationPlanStatus(message = "", style = "muted") {
    const status = document.getElementById("simulationPlanStatus");
    if (!status) {
        return;
    }
    status.textContent = message;
    status.className = `small mb-3 text-${style}`;
}

function updateSimulationPlanStepCount() {
    const count = document.getElementById("simulationPlanStepCount");
    if (count) {
        count.textContent = String(getActiveSimulationPlan()?.steps?.length ?? 0);
    }
}

function simulationPlanStorageKey() {
    return (isTestServerMode() ? "test:" : "") + SIMULATION_PLAN_STORAGE_KEY;
}

function persistSimulationPlans() {
    try {
        localStorage.setItem(simulationPlanStorageKey(), JSON.stringify({
            schemaVersion: SIMULATION_PLAN_SCHEMA_VERSION,
            activePlanId: activeSimulationPlanId,
            plans: simulationPlans,
        }));
        updateSimulationPlanStepCount();
        return true;
    } catch (error) {
        console.warn("Unable to save simulation plans.", error);
        setSimulationPlanStatus(
            getSimulationPlanText("saveError", "The plan could not be saved in this browser."),
            "danger",
        );
        return false;
    }
}

function loadSimulationPlans() {
    try {
        SIMULATION_PLAN_LEGACY_STORAGE_KEYS.forEach((key) => localStorage.removeItem(key));
        const storedValue = localStorage.getItem(simulationPlanStorageKey());
        const parsed = storedValue ? JSON.parse(storedValue) : null;
        simulationPlans = normalizeSimulationPlans(Array.isArray(parsed) ? parsed : parsed?.plans);
        activeSimulationPlanId = String(parsed?.activePlanId ?? "");
    } catch (error) {
        console.warn("Unable to load simulation plans.", error);
        simulationPlans = [];
        activeSimulationPlanId = "";
    }
    ensureActiveSimulationPlan();
    persistSimulationPlans();
}

function getSimulationPlanMapCode(mapKey) {
    const definition = getSimulationPlanMapDefinition(mapKey);
    if (!definition) {
        return "";
    }
    if (definition.code.startsWith("图")) {
        return getSimulationPlanText(
            "zoneCode",
            "Map {{number}}",
            { number: definition.code.slice(1) },
        );
    }
    return definition.code;
}

function getSimulationPlanMapLabel(recordOrStep) {
    const code = getSimulationPlanMapCode(recordOrStep.mapKey);
    return `${code} · ${getSimulationHistoryMapName(recordOrStep)}`;
}

function formatSimulationPlanDuration(hours) {
    if (!Number.isFinite(hours)) {
        return "—";
    }
    if (hours < 24) {
        return getSimulationPlanText(
            "hours",
            "{{hours}} hours",
            { hours: formatSimulationHistoryNumber(hours, 2) },
        );
    }
    const days = Math.floor(hours / 24);
    const remainder = Math.round((hours - days * 24) * 100) / 100;
    return getSimulationPlanText(
        "daysHours",
        "{{days}} days {{hours}} hours",
        {
            days: formatSimulationHistoryNumber(days, 0),
            hours: formatSimulationHistoryNumber(remainder, 2),
        },
    );
}

function formatSimulationPlanRate(source) {
    const rates = (source.historyRecord?.players ?? [])
        .map((player) => Number(player.itemRatePerHour))
        .filter((rate) => Number.isFinite(rate) && rate > 0);
    if (rates.length === 0) {
        return "—";
    }
    const minimum = Math.min(...rates);
    const maximum = Math.max(...rates);
    if (Math.abs(maximum - minimum) < 1e-8) {
        return getSimulationPlanText(
            "rateSingle",
            "{{rate}}/hour",
            { rate: formatSimulationHistoryNumber(minimum, 4) },
        );
    }
    return getSimulationPlanText(
        "rateRange",
        "{{min}}–{{max}}/hour",
        {
            min: formatSimulationHistoryNumber(minimum, 4),
            max: formatSimulationHistoryNumber(maximum, 4),
        },
    );
}

function extractSimulationPlanStartingLevels(snapshot, record) {
    const levelsBySlot = {};
    for (const playerEntry of record.players ?? []) {
        const slot = String(playerEntry.slot ?? "");
        try {
            const serialized = snapshot?.playerDataMap?.[slot];
            const playerState = typeof serialized === "string" ? JSON.parse(serialized) : serialized;
            levelsBySlot[slot] = Object.fromEntries(SIMULATION_PLAN_SKILLS.map((skill) => [
                skill,
                Number(playerState?.player?.[`${skill}Level`]) || 1,
            ]));
        } catch {
            levelsBySlot[slot] = Object.fromEntries(
                SIMULATION_PLAN_SKILLS.map((skill) => [skill, 1]),
            );
        }
    }
    return levelsBySlot;
}

function extractSimulationPlanStartingExperience(snapshot, record) {
    return Object.fromEntries((record.players || []).map(entry => {
        const slot = String(entry.slot);
        try {
            const raw = snapshot?.playerDataMap?.[slot];
            const state = typeof raw === "string" ? JSON.parse(raw) : raw;
            return [slot, Object.fromEntries(SIMULATION_PLAN_SKILLS.map(skill => [skill, resolveSkillExperience(state, skill)]))];
        } catch { return [slot, {}]; }
    }));
}

function extractSimulationPlanProductionSnapshots(snapshot, record) {
    return Object.fromEntries((record.players || []).map(entry => {
        try {
            const raw = snapshot?.playerDataMap?.[String(entry.slot)];
            const state = typeof raw === "string" ? JSON.parse(raw) : raw;
            const profile = state?.productionSnapshot;
            return [String(entry.slot), profile && String(profile.characterId) === String(state.characterId) ? profile : null];
        } catch { return [String(entry.slot), null]; }
    }));
}

function getSimulationPlanTargetLabel(definition) {
    return `${definition.code} · ${getSimulationHistoryItemName(definition.itemHrid)}`;
}

function renderSimulationPlanTargetSelector() {
    const targets = isTestServerMode() ? TEST_SERVER_PLAN_TARGETS : SIMULATION_PLAN_TARGETS;
    const select = document.getElementById("selectSimulationPlanTarget");
    if (!select) {
        return;
    }
    const previousValue = select.value;
    select.replaceChildren();
    const groups = [
        ["fragment", getSimulationPlanText("fragmentTargets", "Key Fragments")],
        ["key", getSimulationPlanText("keyTargets", "Complete Chest Keys")],
        ["dungeon", getSimulationPlanText("dungeonTargets", "Dungeon Chests")],
    ];
    for (const [type, label] of groups) {
        const group = document.createElement("optgroup");
        group.label = label;
        targets
            .filter((definition) => definition.type === type)
            .forEach((definition) => group.appendChild(new Option(
                getSimulationPlanTargetLabel(definition),
                definition.id,
            )));
        select.appendChild(group);
    }
    if (targets.some((definition) => definition.id === previousValue)) {
        select.value = previousValue;
    }
}

async function refreshSimulationPlanHistoryRecords() {
    try {
        simulationHistoryRecords = await loadSimulationHistoryRecords();
        return true;
    } catch (error) {
        console.warn("Unable to refresh simulation history for plans.", error);
        setSimulationPlanStatus(
            getSimulationPlanText(
                "historyLoadError",
                "Simulation history could not be loaded for record selection.",
            ),
            "danger",
        );
        return false;
    }
}

function getSimulationPlanRecordsForMap(mapKey) {
    const historyKey = (isTestServerMode() ? "test:" : "") + mapKey;
    return simulationHistoryRecords
        .filter((record) => record.mapKey === historyKey)
        .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
}

function renderSimulationPlanSelector(plan) {
    const select = document.getElementById("selectSimulationPlan");
    select.replaceChildren(...simulationPlans.map(
        (entry) => new Option(`${entry.name} (${entry.steps.length})`, entry.id),
    ));
    select.value = plan.id;
    document.getElementById("inputSimulationPlanName").value = plan.name;
    document.getElementById("buttonDeleteSimulationPlan").disabled = simulationPlans.length === 0;
}

function createSimulationPlanActionButton({
    action,
    stepId,
    label,
    className,
    disabled = false,
    title = "",
}) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = className;
    button.dataset.planAction = action;
    button.dataset.stepId = stepId;
    button.textContent = label;
    button.disabled = disabled;
    button.title = title;
    return button;
}

function createSimulationPlanHistorySourceControl(step, source, sourceResult) {
    const container = document.createElement("div");
    container.className = "simulation-plan-source border rounded p-2 mb-2";
    container.dataset.mapKey = source.mapKey;
    const mapDefinition = getSimulationPlanMapDefinition(source.mapKey);
    const heading = document.createElement("div");
    heading.className = "d-flex flex-wrap justify-content-between gap-2 mb-1";
    const mapName = document.createElement("strong");
    mapName.textContent = getSimulationPlanMapLabel(mapDefinition);
    const requirement = document.createElement("span");
    requirement.className = "small text-secondary";
    requirement.dataset.planRole = "required-source-quantity";
    heading.append(mapName, requirement);

    const select = document.createElement("select");
    select.className = "form-select form-select-sm";
    select.dataset.planAction = "history-source";
    select.dataset.stepId = step.id;
    select.dataset.mapKey = source.mapKey;
    select.add(new Option(
        getSimulationPlanText("selectHistoryRecord", "Select a history record"),
        "",
    ));
    const records = getSimulationPlanRecordsForMap(source.mapKey);
    records.forEach((record) => select.add(new Option(
        getSimulationHistoryRecordOptionText(record),
        record.id,
    )));

    const selectedRecordId = source.historyRecord?.recordId ?? "";
    if (selectedRecordId && !records.some((record) => record.id === selectedRecordId)) {
        const savedLabel = getSimulationPlanText(
            "savedHistoryRecord",
            "{{date}} · saved record",
            { date: formatSimulationHistoryDate(source.historyRecord.sourceCreatedAt) },
        );
        select.add(new Option(savedLabel, selectedRecordId));
    }
    select.value = selectedRecordId;

    const details = document.createElement("div");
    details.dataset.planRole = "source-calculation";
    container.append(heading, select, details);
    updateSimulationPlanHistorySourceControl(container, source, sourceResult);
    return container;
}

function updateSimulationPlanHistorySourceControl(container, source, sourceResult) {
    const requirement = container.querySelector('[data-plan-role="required-source-quantity"]');
    requirement.textContent = getSimulationPlanText(
        "requiredSourceQuantity",
        "Need {{quantity}} {{item}}",
        {
            quantity: formatSimulationHistoryNumber(sourceResult.requiredQuantity, 2),
            item: getSimulationHistoryItemName(source.itemHrid),
        },
    );

    const records = getSimulationPlanRecordsForMap(source.mapKey);
    const details = container.querySelector('[data-plan-role="source-calculation"]');
    details.className = "small mt-1";
    if (sourceResult.valid) {
        details.className += " text-secondary";
        details.textContent = getSimulationPlanText(
            "sourceCalculation",
            "{{rate}} · {{time}}",
            {
                rate: formatSimulationPlanRate(source),
                time: formatSimulationPlanDuration(sourceResult.durationHours),
            },
        );
        if (source.historyRecord?.estimatedDungeonQuantity) details.append(' · ',
            getSimulationHistoryText('estimatedChestQuantity', 'Older records use the level 20 community buff (+29.5% drop quantity) with no personal scroll.'));
        for (const player of sourceResult.players) {
            if (player.inventoryUsed === undefined) continue;
            const fmt = value => formatSimulationHistoryNumber(value, 2);
            const stock = player.inventoryAvailable === null ? '库存未知，按未抵扣估算'
                : `本步库存抵扣 ${fmt(player.inventoryUsed)}`;
            details.append(createElement('div', '', `${player.name}：${stock}`
                + (player.previousSurplusUsed > 0 ? `，前序富余 ${fmt(player.previousSurplusUsed)}` : '')
                + `，还需刷 ${fmt(player.missingQuantity)}`));
        }
    } else if (records.length === 0) {
        details.className += " text-warning";
        details.textContent = getSimulationPlanText(
            "noMatchingHistory",
            "There is no history record for this map yet.",
        );
    } else if (source.historyRecord) {
        details.className += " text-danger";
        details.textContent = getSimulationPlanText(
            "missingDropRate",
            "The selected record has no usable target drop rate.",
        );
    } else {
        details.className += " text-secondary";
        details.textContent = getSimulationPlanText(
            "historyRequired",
            "Choose the history record used for this map.",
        );
    }
}

function updateSimulationPlanStepRow(step, stepResult) {
    const row = [...document.querySelectorAll("#simulationPlanStepRows tr[data-step-id]")]
        .find((candidate) => candidate.dataset.stepId === step.id);
    if (!row) {
        return;
    }

    const sourceControls = [...row.querySelectorAll(".simulation-plan-source[data-map-key]")];
    step.sources.forEach((source, sourceIndex) => {
        const control = sourceControls.find((candidate) => candidate.dataset.mapKey === source.mapKey);
        const sourceResult = stepResult.sources[sourceIndex];
        if (control && sourceResult) {
            updateSimulationPlanHistorySourceControl(control, source, sourceResult);
        }
    });

    const durationCell = row.querySelector('[data-plan-role="estimated-time"]');
    if (durationCell) {
        durationCell.className = `text-end text-nowrap${stepResult.valid ? "" : " text-warning"}`;
        durationCell.textContent = formatSimulationPlanDuration(stepResult.durationHours);
    }
}

function renderSimulationPlanSteps(plan, calculation) {
    const rows = document.getElementById("simulationPlanStepRows");
    rows.replaceChildren();
    plan.steps.forEach((step, index) => {
        const stepResult = calculation.steps[index] ?? calculateSimulationPlanStep(step);
        const targetDefinition = getSimulationPlanTargetDefinition(step.targetId);
        const row = document.createElement("tr");
        row.dataset.stepId = step.id;
        row.appendChild(createSimulationHistoryCell(String(index + 1)));

        row.appendChild(createSimulationHistoryCell(
            getSimulationPlanTargetLabel(targetDefinition),
            "simulation-plan-target-name",
        ));

        const quantityCell = document.createElement("td");
        const quantityInput = document.createElement("input");
        quantityInput.type = "number";
        quantityInput.className = "form-control form-control-sm simulation-plan-quantity-input";
        quantityInput.min = "0";
        quantityInput.step = "1";
        quantityInput.value = String(step.targetQuantity);
        quantityInput.dataset.planAction = "quantity";
        quantityInput.dataset.stepId = step.id;
        quantityCell.appendChild(quantityInput);
        row.appendChild(quantityCell);

        const sourcesCell = document.createElement("td");
        sourcesCell.className = "simulation-plan-sources";
        step.sources.forEach((source, sourceIndex) => {
            const sourceResult = stepResult.sources[sourceIndex]
                ?? calculateSimulationPlanStep(step).sources[sourceIndex];
            sourcesCell.appendChild(createSimulationPlanHistorySourceControl(
                step,
                source,
                sourceResult,
            ));
        });
        row.appendChild(sourcesCell);

        const durationCell = createSimulationHistoryCell(
            formatSimulationPlanDuration(stepResult.durationHours),
            `text-end text-nowrap${stepResult.valid ? "" : " text-warning"}`,
        );
        durationCell.dataset.planRole = "estimated-time";
        row.appendChild(durationCell);

        const actionCell = document.createElement("td");
        actionCell.className = "text-nowrap";
        actionCell.append(
            createSimulationPlanActionButton({
                action: "up",
                stepId: step.id,
                label: "↑",
                className: "btn btn-outline-secondary btn-sm me-1",
                disabled: index === 0,
                title: getSimulationPlanText("moveUp", "Move Up"),
            }),
            createSimulationPlanActionButton({
                action: "down",
                stepId: step.id,
                label: "↓",
                className: "btn btn-outline-secondary btn-sm me-1",
                disabled: index === plan.steps.length - 1,
                title: getSimulationPlanText("moveDown", "Move Down"),
            }),
            createSimulationPlanActionButton({
                action: "remove",
                stepId: step.id,
                label: getSimulationPlanText("remove", "Remove"),
                className: "btn btn-outline-danger btn-sm",
            }),
        );
        row.appendChild(actionCell);
        rows.appendChild(row);
    });

    document.getElementById("simulationPlanEmpty").classList.toggle(
        "d-none",
        plan.steps.length > 0,
    );
}

function createSimulationPlanSimpleTable(entries, labelResolver) {
    if (entries.length === 0) {
        const empty = document.createElement("span");
        empty.className = "text-muted";
        empty.textContent = getSimulationPlanText("none", "None");
        return empty;
    }
    const table = createSimulationHistoryTable([
        getSimulationPlanText("item", "Item"),
        getSimulationPlanText("quantity", "Expected Amount"),
    ]);
    for (const [key, value] of entries) {
        const row = document.createElement("tr");
        row.appendChild(createSimulationHistoryCell(labelResolver(key)));
        row.appendChild(createSimulationHistoryCell(
            formatSimulationHistoryNumber(value, 2),
            "text-end",
        ));
        table.tBodies[0].appendChild(row);
    }
    const wrapper = document.createElement("div");
    wrapper.className = "table-responsive";
    wrapper.appendChild(table);
    return wrapper;
}

function createSimulationPlanExperienceTable(player) {
    const table = createSimulationHistoryTable([
        getSimulationPlanText("skill", "Skill"),
        getSimulationPlanText("startLevel", "Starting Level"),
        getSimulationPlanText("experienceGained", "Experience Gained"),
        getSimulationPlanText("finalLevel", "Final Level"),
        getSimulationPlanText("progress", "Level Progress"),
    ]);
    for (const skill of SIMULATION_PLAN_SKILLS) {
        const gained = Number(player.experienceGained?.[skill] ?? 0);
        if (gained <= 0) {
            continue;
        }
        const projection = player.skills[skill];
        const row = document.createElement("tr");
        row.appendChild(createSimulationHistoryCell(getSimulationHistorySkillName(skill)));
        row.appendChild(createSimulationHistoryCell(
            `Lv. ${player.startingLevels[skill]} · ${formatSimulationHistoryNumber(projection.startingProgress * 100, 2)}%`,
            "text-end",
        ));
        row.appendChild(createSimulationHistoryCell(
            formatSimulationHistoryNumber(gained, 0),
            "text-end",
        ));
        row.appendChild(createSimulationHistoryCell(`Lv. ${projection.level}`, "text-end"));
        row.appendChild(createSimulationHistoryCell(
            `${formatSimulationHistoryNumber(projection.levelProgress * 100, 2)}%`,
            "text-end",
        ));
        table.tBodies[0].appendChild(row);
    }
    if (table.tBodies[0].rows.length === 0) {
        const row = document.createElement("tr");
        const cell = createSimulationHistoryCell(
            getSimulationPlanText("none", "None"),
            "text-center text-muted",
        );
        cell.colSpan = 5;
        row.appendChild(cell);
        table.tBodies[0].appendChild(row);
    }
    const wrapper = document.createElement("div");
    wrapper.className = "table-responsive";
    wrapper.appendChild(table);
    return wrapper;
}

function getSimulationPlanTransferItemName(itemHrid, language) {
    const translationKey = `itemNames.${itemHrid}`;
    try {
        const translated = i18next.t(translationKey, { lng: language });
        if (typeof translated === "string" && translated !== translationKey) {
            return translated;
        }
    } catch {
        // Fall back to the game data name while translations are unavailable.
    }
    return itemDetailMap[itemHrid]?.name ?? getSimulationHistoryItemName(itemHrid);
}

async function writeSimulationPlanTextToClipboard(text) {
    if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return;
    }
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    const copied = document.execCommand("copy");
    textarea.remove();
    if (!copied) {
        throw new Error("Clipboard copy was rejected.");
    }
}

async function exportSimulationPlanPlayerConsumables(player, button, options) {
    const originalText = button.textContent;
    button.disabled = true;
    try {
        const serialized = serializeSimulationPlanConsumableTransfer(
            player,
            getSimulationPlanTransferItemName,
            options,
        );
        await writeSimulationPlanTextToClipboard(serialized);
        button.textContent = getSimulationPlanText("consumablesCopied", "Copied");
        button.classList.remove("btn-outline-primary");
        button.classList.add("btn-success");
        window.setTimeout(() => {
            if (!button.isConnected) {
                return;
            }
            button.textContent = originalText;
            button.classList.remove("btn-success");
            button.classList.add("btn-outline-primary");
            button.disabled = false;
        }, 1500);
    } catch (error) {
        console.warn("Unable to copy simulation plan consumables.", error);
        button.disabled = false;
        showMessage(getSimulationPlanText(
            "consumablesCopyFailed",
            "Consumables could not be copied. Check the browser clipboard permission.",
        ), "danger");
    }
}

// Latest inventory lives separately: never serialize it into combat history or plans.
const planInventories = new Map();
const attemptedInventoryCharacters = new Set();
let planInventoryLoading = false;
let planInventoryMessage = '';

async function refreshPlanInventories(players, force = false) {
    if (planInventoryLoading || !hasPrivateInventoryBridge()) return;
    const ids = [...new Set(players.map(p => String(p.productionSnapshot?.characterId || '')).filter(Boolean))];
    if (!ids.length) return;
    ids.forEach(id => attemptedInventoryCharacters.add(id));
    planInventoryLoading = true;
    try {
        const incoming = await requestPlanInventories(ids, { force });
        let count = 0;
        for (const id of ids) {
            const value = normalizePlanInventory(incoming[id], id);
            if (!value) continue;
            const previous = planInventories.get(id);
            if (!previous || Date.parse(value.capturedAt) >= Date.parse(previous.capturedAt)) planInventories.set(id, value);
            count++;
        }
        planInventoryMessage = `已读取 ${count}/${ids.length} 名角色的库存快照；库存时间见各角色。`;
    } catch (error) {
        planInventoryMessage = error.message === 'bridge-unavailable'
            ? '需要主电脑插件 1.9.0.3 才能读取库存。旧库存（如有）仍保留。'
            : '库存读取失败，请检查本地同步服务并重试。旧库存（如有）仍保留。';
    } finally {
        planInventoryLoading = false;
        if (document.getElementById('simulationPlanModal')?.classList.contains('show')) renderSimulationPlan();
    }
}

function createPlanConsumableInventoryTable(rows) {
    const wrapper = createElement('div', 'table-responsive');
    const table = createElement('table', 'table table-sm');
    const header = createElement('tr');
    for (const title of ['消耗品', '计划需要', '库存已有', '还需制作']) header.append(createElement('th', '', title));
    const head = createElement('thead'); head.append(header); table.append(head);
    const body = createElement('tbody');
    for (const row of rows) {
        const tr = createElement('tr'); tr.append(createElement('td', '', getSimulationHistoryItemName(row.itemHrid)));
        for (const qty of [row.required, row.available, row.missing]) tr.append(createElement('td', '', qty === null ? '—' : qty.toLocaleString()));
        body.append(tr);
    }
    table.append(body); wrapper.append(table); return wrapper;
}

function createPlanFragmentInventorySummary(player) {
    const section = createElement('section', 'mb-3');
    if (!player.fragmentRequirements?.length) return section;
    section.append(createElement('h6', '', '钥匙碎片：整个计划合并需求'));
    const wrapper = createElement('div', 'table-responsive');
    const table = createElement('table', 'table table-sm');
    const head = createElement('thead');
    const header = createElement('tr');
    for (const title of ['碎片', '计划总需求', '库存已有', '剩余需刷', '预计刷得', '刷图时间']) {
        header.append(createElement('th', '', title));
    }
    head.append(header); table.append(head);
    const body = createElement('tbody');
    for (const row of player.fragmentRequirements) {
        const tr = createElement('tr');
        tr.append(createElement('td', '', getSimulationHistoryItemName(row.itemHrid)));
        for (const value of [row.required, row.available, row.missing, row.gathered]) {
            tr.append(createElement('td', '', value === null ? '未知' : formatSimulationHistoryNumber(value, 2)));
        }
        tr.append(createElement('td', '', formatSimulationPlanDuration(row.hours)));
        body.append(tr);
    }
    table.append(body); wrapper.append(table); section.append(wrapper);
    const stockNote = getActiveSimulationPlan().deductFragmentInventory === false
        ? '已关闭碎片库存抵扣，按完整需求计算。'
        : '同一角色的共享碎片合并抵扣一次；各角色库存独立，按步骤顺序分配库存。';
    section.append(createElement('p', 'small text-secondary', stockNote
        + '前序刷图富余可供后续步骤使用。组队时间取缺口÷各自掉率的最大值，因此预计刷得可能超过个人缺口。未完成历史选择的目标不计入汇总。'));
    return section;
}

function createSimulationPlanPlayerSummary(player, index, groupId, onPreparation) {
    const pane = document.createElement("div");
    pane.className = `tab-pane fade${index === 0 ? " show active" : ""}`;
    pane.id = `${groupId}-pane-${index}`;
    pane.setAttribute("role", "tabpanel");

    const plan = getActiveSimulationPlan();
    plan.productionSettings ||= {};
    const preparationSettings = plan.productionSettings[player.identity] || {};
    const inventoryAvailable = hasPrivateInventoryBridge();
    const inventory = inventoryAvailable ? planInventories.get(String(player.productionSnapshot?.characterId || '')) || null : null;
    const shortfall = calculateConsumableShortfall(player.consumablesUsed, inventory);
    pane.append(createPlanFragmentInventorySummary(player));
    pane.appendChild(createProductionPreparationView({
        snapshot: player.productionSnapshot, consumables: player.consumablesUsed, combatHours: player.combatHours,
        settings: preparationSettings, inventory, inventoryAvailable,
        onResult: result => onPreparation?.(player.identity,
            !inventoryAvailable || inventory || preparationSettings.inventoryMode === 'none' ? result.totalMinutes : null),
        onChange: settings => {
            plan.productionSettings[player.identity] = settings;
            plan.updatedAt = new Date().toISOString();
            persistSimulationPlans();
        },
        data: { actionDetailMap, itemDetailMap, enhancementMultipliers },
        language: typeof i18next !== "undefined" ? i18next.language : "zh",
        itemName: getSimulationHistoryItemName,
    }));

    const experienceHeading = document.createElement("h6");
    experienceHeading.textContent = getSimulationPlanText(
        "experience",
        "Skill Experience and Final Levels",
    );
    pane.append(experienceHeading, createSimulationPlanExperienceTable(player));
    const experienceNote = document.createElement("p");
    experienceNote.className = "small text-secondary";
    const capturedDates = [...new Set(Object.values(player.startingSkillExperience || {})
        .filter(value => value.source === "captured").map(value => value.capturedAt).filter(Boolean))];
    experienceNote.textContent = getSimulationPlanText("experienceSnapshotHint",
        "Starts from this character's first selected record; later steps only add earned XP. Missing or mismatched XP starts at 0%.");
    if (capturedDates.length) experienceNote.textContent += ` (${capturedDates.map(date => new Date(date).toLocaleString()).join(", ")})`;
    pane.appendChild(experienceNote);

    const grid = document.createElement("div");
    grid.className = "row g-4 mt-1";
    const sections = [
        {
            title: getSimulationPlanText("consumables", "Consumables"),
            entries: Object.entries(player.consumablesUsed ?? {}).sort((a, b) => b[1] - a[1]),
            exportConsumables: true,
        },
        {
            title: getSimulationPlanText("drops", "Expected Items"),
            showChestYields: true,
            entries: Object.entries(player.expectedDrops ?? {}).sort((a, b) => b[1] - a[1]),
        },
        {
            title: getSimulationPlanText("requiredKeys", "Keys Required to Open Chests"),
            entries: Object.entries(player.requiredKeys ?? {}).sort((a, b) => b[1] - a[1]),
        },
    ];
    for (const section of sections) {
        const column = document.createElement("section");
        column.className = section.exportConsumables ? "col-lg-6" : "col-lg-3";
        const headingRow = document.createElement("div");
        headingRow.className = "d-flex align-items-center justify-content-between gap-2 mb-2";
        const heading = document.createElement("h6");
        heading.className = "mb-0";
        heading.textContent = section.title;
        headingRow.appendChild(heading);
        if (section.exportConsumables) {
            const exportButton = document.createElement("button");
            exportButton.type = "button";
            exportButton.className = "btn btn-outline-primary btn-sm flex-shrink-0";
            exportButton.textContent = '导出全部';
            exportButton.title = getSimulationPlanText(
                "exportConsumablesTitle",
                "Round quantities up and copy them for the MWI Toolkit importer.",
            );
            exportButton.disabled = section.entries.length === 0;
            exportButton.addEventListener("click", () => {
                void exportSimulationPlanPlayerConsumables(player, exportButton);
            });
            headingRow.appendChild(exportButton);
            const missingButton = createElement('button', 'btn btn-outline-primary btn-sm flex-shrink-0', '导出缺口');
            missingButton.type = 'button';
            missingButton.disabled = !inventory || !shortfall.some(row => row.missing > 0);
            missingButton.title = '复制补货清单；Toolkit 会自行扣库存，请使用「导出全部」导入 Toolkit。';
            missingButton.addEventListener('click', () => void exportSimulationPlanPlayerConsumables({ ...player,
                consumablesUsed: Object.fromEntries(shortfall.map(row => [row.itemHrid, row.missing])) }, missingButton, { shortfall: true }));
            if (inventoryAvailable) headingRow.append(missingButton);
        }
        column.append(
            headingRow,
            section.exportConsumables && inventoryAvailable ? createPlanConsumableInventoryTable(shortfall)
                : createSimulationPlanSimpleTable(section.entries, getSimulationHistoryItemName),
        );
        if (section.showChestYields) appendRuneEstimate(column, "opening", getChestRuneYields(section.entries, true));
        if (section.exportConsumables && inventoryAvailable) column.append(createElement('p', 'small text-secondary', inventory
            ? `库存采集于 ${new Date(inventory.capturedAt).toLocaleString()}。缺口仅扣成品，制作时间按上方模式抵扣材料；需求已向上取整。`
            : '库存未知，不能导出缺口；可以导出全部需求。'));
        if (section.exportConsumables && inventoryAvailable) column.append(createElement('p', 'small text-secondary',
            '导出全部：导入 Toolkit，由它扣库存。导出缺口：独立补货清单，不用于 Toolkit，避免重复扣减。'));
        grid.appendChild(column);
    }
    pane.appendChild(grid);
    return pane;
}

function renderSimulationPlanPlayerSummaries(players) {
    const container = document.getElementById("simulationPlanPlayerSummary");
    const previousIdentity = container.querySelector('[role="tab"].active')?.dataset.playerIdentity;
    const activeIndex = Math.max(0, players.findIndex(player => player.identity === previousIdentity));
    container.replaceChildren();
    if (players.length === 0) {
        return;
    }

    const heading = document.createElement("h6");
    heading.textContent = getSimulationPlanText("playerSummary", "Player Summary");
    const inventoryBar = createElement('div', 'd-flex flex-wrap align-items-center gap-2 mb-2');
    const refresh = createElement('button', 'btn btn-outline-primary btn-sm', planInventoryLoading ? '正在读取库存…' : '读取最新库存');
    refresh.type = 'button'; refresh.disabled = planInventoryLoading || !players.some(p => p.productionSnapshot?.characterId);
    refresh.addEventListener('click', () => { refresh.disabled = true; refresh.textContent = '正在读取库存…'; void refreshPlanInventories(players, true); });
    inventoryBar.append(refresh, createElement('span', 'small text-secondary', planInventoryMessage || '库存来自插件缓存，可手动从服务器刷新。仅用于本次估计，不会扣除游戏中的实际物品。'));
    const fragmentLabel = createElement('label', 'd-flex align-items-center gap-2 small');
    const fragmentToggle = createElement('input', 'form-check-input mt-0');
    fragmentToggle.type = 'checkbox';
    fragmentToggle.checked = getActiveSimulationPlan().deductFragmentInventory !== false;
    fragmentToggle.addEventListener('change', () => {
        const plan = getActiveSimulationPlan();
        plan.deductFragmentInventory = fragmentToggle.checked;
        plan.updatedAt = new Date().toISOString();
        persistSimulationPlans();
        renderSimulationPlan();
    });
    fragmentLabel.append(fragmentToggle, document.createTextNode('刷图目标抵扣已有钥匙碎片'));
    inventoryBar.append(fragmentLabel);
    const readiness = createElement('div', 'small mb-3');
    const preparationByPlayer = new Map();
    const updateReadiness = (identity, minutes) => {
        preparationByPlayer.set(identity, minutes);
        const complete = players.every(p => Number.isFinite(preparationByPlayer.get(p.identity)));
        readiness.textContent = complete
            ? `全队准备时间（各角色可同时制作，取最大值）：${formatSimulationPlanDuration(Math.max(0, ...preparationByPlayer.values()) / 60)}`
            : '全队准备时间：—（部分角色库存或制作条件尚不完整）';
    };
    readiness.textContent = '全队准备时间：—（部分角色库存或制作条件尚不完整）';
    const groupId = `simulation-plan-player-${++simulationPlanPlayerTabSequence}`;
    const tabs = document.createElement("ul");
    tabs.className = "nav nav-tabs simulation-plan-player-tabs";
    tabs.setAttribute("role", "tablist");
    const content = document.createElement("div");
    content.className = "tab-content border border-top-0 rounded-bottom p-3";

    players.forEach((player, index) => {
        const item = document.createElement("li");
        item.className = "nav-item";
        item.setAttribute("role", "presentation");
        const button = document.createElement("button");
        button.type = "button";
        button.className = `nav-link${index === activeIndex ? " active" : ""}`;
        button.dataset.playerIdentity = player.identity;
        button.dataset.bsToggle = "tab";
        button.dataset.bsTarget = `#${groupId}-pane-${index}`;
        button.setAttribute("role", "tab");
        button.setAttribute("aria-selected", index === activeIndex ? "true" : "false");
        button.textContent = player.name;
        item.appendChild(button);
        tabs.appendChild(item);
        const pane = createSimulationPlanPlayerSummary(player, index, groupId, updateReadiness);
        pane.classList.toggle('active', index === activeIndex);
        pane.classList.toggle('show', index === activeIndex);
        content.appendChild(pane);
    });

    container.append(heading);
    if (hasPrivateInventoryBridge()) container.append(inventoryBar);
    container.append(readiness, tabs, content);
    if (hasPrivateInventoryBridge() && !planInventoryLoading && players.some(p => p.productionSnapshot?.characterId
        && !attemptedInventoryCharacters.has(String(p.productionSnapshot.characterId)))) void refreshPlanInventories(players);
}

function renderSimulationPlanSummary(plan, calculation) {
    const summary = document.getElementById("simulationPlanSummary");
    summary.classList.toggle("d-none", plan.steps.length === 0);
    if (plan.steps.length === 0) {
        return;
    }

    document.getElementById("simulationPlanTotalTime").textContent =
        formatSimulationPlanDuration(calculation.totalHours)
        + (calculation.fragmentInventoryComplete ? '' : '（部分碎片库存未知，按未抵扣估算）');
    const invalidSteps = calculation.steps.filter((step) => !step.valid);
    const warning = document.getElementById("simulationPlanWarning");
    warning.classList.toggle("d-none", invalidSteps.length === 0);
    warning.textContent = invalidSteps.length > 0
        ? getSimulationPlanText(
            "invalidSteps",
            "Complete the history selections for these targets: {{steps}}",
            {
                steps: invalidSteps.map((step) => {
                    const label = getSimulationPlanTargetLabel(step.targetDefinition);
                    return step.invalidReason === "teamMismatch"
                        ? `${label} (${getSimulationPlanText("teamMismatch", "teams do not match")})`
                        : label;
                }).join("、"),
            },
        )
        : "";

    renderSimulationPlanPlayerSummaries(calculation.players);
}

function renderSimulationPlan() {
    const plan = ensureActiveSimulationPlan();
    const calculation = calculateSimulationPlan(plan, { inventories: hasPrivateInventoryBridge() ? planInventories : new Map() });
    renderSimulationPlanSelector(plan);
    renderSimulationPlanSteps(plan, calculation);
    renderSimulationPlanSummary(plan, calculation);
    updateSimulationPlanStepCount();
}

function addSimulationPlanTarget() {
    const targetId = document.getElementById("selectSimulationPlanTarget")?.value;
    const quantity = Number(document.getElementById("inputSimulationPlanTargetQuantity")?.value);
    const definition = getSimulationPlanTargetDefinition(targetId);
    if (!definition || !Number.isFinite(quantity) || quantity < 0) {
        setSimulationPlanStatus(
            getSimulationPlanText("invalidTarget", "Choose a target and enter a valid quantity."),
            "warning",
        );
        return;
    }
    const plan = ensureActiveSimulationPlan();
    plan.steps.push(createSimulationPlanStep(targetId, { targetQuantity: quantity }));
    plan.updatedAt = new Date().toISOString();
    persistSimulationPlans();
    renderSimulationPlan();
    setSimulationPlanStatus(
        getSimulationPlanText(
            "targetAdded",
            "Added {{target}}. Select its history record below.",
            { target: getSimulationPlanTargetLabel(definition) },
        ),
        "success",
    );
}

function createNewSimulationPlan() {
    const plan = createEmptySimulationPlan();
    simulationPlans.push(plan);
    activeSimulationPlanId = plan.id;
    persistSimulationPlans();
    renderSimulationPlan();
    setSimulationPlanStatus(
        getSimulationPlanText("created", "Created plan '{{name}}'.", { name: plan.name }),
        "success",
    );
}

function deleteActiveSimulationPlan() {
    const plan = getActiveSimulationPlan();
    if (!plan || !confirm(getSimulationPlanText(
        "deleteConfirm",
        "Delete the current plan '{{name}}'?",
        { name: plan.name },
    ))) {
        return;
    }
    const deletedName = plan.name;
    simulationPlans = simulationPlans.filter((entry) => entry.id !== plan.id);
    activeSimulationPlanId = simulationPlans[0]?.id ?? "";
    ensureActiveSimulationPlan();
    persistSimulationPlans();
    renderSimulationPlan();
    setSimulationPlanStatus(
        getSimulationPlanText("deleted", "Deleted plan '{{name}}'.", { name: deletedName }),
        "success",
    );
}

function renameActiveSimulationPlan() {
    const plan = getActiveSimulationPlan();
    const input = document.getElementById("inputSimulationPlanName");
    const name = input.value.trim();
    if (!plan) {
        return;
    }
    if (!name) {
        input.value = plan.name;
        setSimulationPlanStatus(
            getSimulationPlanText("nameRequired", "The plan name cannot be empty."),
            "warning",
        );
        return;
    }
    plan.name = name;
    plan.updatedAt = new Date().toISOString();
    persistSimulationPlans();
    renderSimulationPlanSelector(plan);
    setSimulationPlanStatus();
}

async function handleSimulationPlanStepAction(event) {
    const control = event.target.closest("[data-plan-action]");
    if (!control) {
        return;
    }
    const action = control.dataset.planAction;
    if (!shouldHandleSimulationPlanControlEvent(event.type, action)) {
        return;
    }
    const plan = getActiveSimulationPlan();
    const stepIndex = plan?.steps?.findIndex((step) => step.id === control.dataset.stepId) ?? -1;
    if (!plan || stepIndex < 0) {
        return;
    }

    if (action === "quantity") {
        const quantity = Number(control.value);
        if (!Number.isFinite(quantity) || quantity < 0) {
            return;
        }
        plan.steps[stepIndex].targetQuantity = quantity;
        plan.updatedAt = new Date().toISOString();
        persistSimulationPlans();
        const calculation = calculateSimulationPlan(plan, { inventories: planInventories });
        plan.steps.forEach((step, index) => updateSimulationPlanStepRow(step, calculation.steps[index]));
        renderSimulationPlanSummary(plan, calculation);
        return;
    } else if (action === "history-source") {
        const step = plan.steps[stepIndex];
        const mapKey = control.dataset.mapKey;
        if (!control.value) {
            setSimulationPlanStepHistorySource(step, mapKey, null);
        } else {
            const record = getSimulationPlanRecordsForMap(mapKey).find(entry => entry.id === control.value);
            if (!record) {
                setSimulationPlanStatus(
                    getSimulationPlanText(
                        "historyMissing",
                        "That history record is no longer available.",
                    ),
                    "danger",
                );
                renderSimulationPlan();
                return;
            }
            control.disabled = true;
            try {
                const snapshot = await decodeSimulationHistorySnapshot(record.teamSnapshot);
                setSimulationPlanStepHistorySource(
                    step,
                    mapKey,
                    createSimulationPlanHistorySource(record, {
                        startingLevelsBySlot: extractSimulationPlanStartingLevels(snapshot, record),
                        startingSkillExperienceBySlot: extractSimulationPlanStartingExperience(snapshot, record),
                        productionSnapshotsBySlot: extractSimulationPlanProductionSnapshots(snapshot, record),
                    }),
                );
            } catch (error) {
                console.warn("Unable to use the selected history record in a plan.", error);
                setSimulationPlanStatus(
                    getSimulationPlanText(
                        "historyReadError",
                        "The selected history record could not be read.",
                    ),
                    "danger",
                );
                renderSimulationPlan();
                return;
            } finally {
                control.disabled = false;
            }
        }
    } else if (action === "remove") {
        plan.steps.splice(stepIndex, 1);
    } else if (action === "up" && stepIndex > 0) {
        [plan.steps[stepIndex - 1], plan.steps[stepIndex]] = [
            plan.steps[stepIndex],
            plan.steps[stepIndex - 1],
        ];
    } else if (action === "down" && stepIndex < plan.steps.length - 1) {
        [plan.steps[stepIndex + 1], plan.steps[stepIndex]] = [
            plan.steps[stepIndex],
            plan.steps[stepIndex + 1],
        ];
    } else {
        return;
    }

    plan.updatedAt = new Date().toISOString();
    persistSimulationPlans();
    renderSimulationPlan();
    if (action === "history-source") {
        setSimulationPlanStatus();
    }
}

function initSimulationPlans() {
    loadSimulationPlans();
    renderSimulationPlanTargetSelector();
    document.getElementById("simulationPlanModal")?.addEventListener("show.bs.modal", async () => {
        setSimulationPlanStatus();
        renderSimulationPlanTargetSelector();
        renderSimulationPlan();
        if (await refreshSimulationPlanHistoryRecords()) {
            renderSimulationPlan();
        }
    });
    document.getElementById("selectSimulationPlan")?.addEventListener("change", (event) => {
        activeSimulationPlanId = event.target.value;
        persistSimulationPlans();
        setSimulationPlanStatus();
        renderSimulationPlan();
    });
    document.getElementById("inputSimulationPlanName")?.addEventListener(
        "change",
        renameActiveSimulationPlan,
    );
    document.getElementById("buttonCreateSimulationPlan")?.addEventListener(
        "click",
        createNewSimulationPlan,
    );
    document.getElementById("buttonDeleteSimulationPlan")?.addEventListener(
        "click",
        deleteActiveSimulationPlan,
    );
    document.getElementById("buttonAddSimulationPlanTarget")?.addEventListener(
        "click",
        addSimulationPlanTarget,
    );
    document.getElementById("simulationPlanStepRows")?.addEventListener(
        "click",
        (event) => void handleSimulationPlanStepAction(event),
    );
    document.getElementById("simulationPlanStepRows")?.addEventListener(
        "change",
        (event) => void handleSimulationPlanStepAction(event),
    );

    if (typeof i18next?.on === "function") {
        i18next.on("languageChanged", () => {
            renderSimulationPlanTargetSelector();
            if (document.getElementById("simulationPlanModal")?.classList.contains("show")) {
                renderSimulationPlan();
            }
        });
    }
}

// #endregion

function getPlayerGuzzlingPouchInfo(playerToDisplay) {
    const playerNumber = String(playerToDisplay || "").replace("player", "");
    const raw = lastSimulationExperienceSnapshot[playerNumber] || playerDataMap[playerNumber];
    if (raw) {
        try {
            const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
            const lists = [
                parsed?.player?.equipment,
                parsed?.characterItems,
                parsed?.productionProfile?.characterItems,
            ];
            let found = false;
            let maxLevel = 0;
            for (const list of lists) {
                if (!Array.isArray(list)) continue;
                for (const item of list) {
                    if (item?.itemHrid !== "/items/guzzling_pouch") continue;
                    const loc = item?.itemLocationHrid;
                    if (loc && loc !== "/item_locations/pouch") continue;
                    found = true;
                    const lv = Math.max(0, Math.min(20, Math.trunc(Number(item?.enhancementLevel) || 0)));
                    if (lv > maxLevel) maxLevel = lv;
                }
            }
            if (found) return { equipped: true, level: maxLevel };
            if (lists.some((l) => Array.isArray(l))) return { equipped: false, level: 0 };
        } catch {
            // Fall through to DOM fallback when snapshot cannot be parsed.
        }
    }
    if (playerNumber && String(playerNumber) === String(currentPlayerTabId)) {
        const sel = document.getElementById("selectEquipment_pouch");
        if (sel?.value === "/items/guzzling_pouch") {
            const lvInput = document.getElementById("inputEquipmentEnhancementLevel_pouch");
            const lv = Math.max(0, Math.min(20, Math.trunc(Number(lvInput?.value) || 0)));
            return { equipped: true, level: lv };
        }
    }
    return { equipped: false, level: 0 };
}

function getPlayerFragmentProductionData(playerToDisplay) {
    const playerNumber = playerToDisplay.replace("player", "");
    try {
        const importData = JSON.parse(lastSimulationExperienceSnapshot[playerNumber] || playerDataMap[playerNumber]);
        const productionProfile = importData.productionProfile ?? {};
        return {
            profile: {
                ...productionProfile,
                complete: productionProfile.complete === true,
                characterSkills: productionProfile.characterSkills ?? importData.characterSkills,
                characterSkillMap: productionProfile.characterSkillMap ?? importData.characterSkillMap,
                characterItems: productionProfile.characterItems ?? importData.characterItems,
                actionTypeDrinkSlotsMap: productionProfile.actionTypeDrinkSlotsMap
                    ?? importData.actionTypeDrinkSlotsMap,
                characterHouseRoomMap: productionProfile.characterHouseRoomMap
                    ?? importData.characterHouseRoomMap,
                buffs: productionProfile.buffs ?? importData.productionBuffs,
                effectiveBuffsCaptured: productionProfile.effectiveBuffsCaptured === true,
                effectiveActionTypeBuffs: productionProfile.effectiveActionTypeBuffs
                    ?? importData.effectiveActionTypeBuffs,
                effectiveActionHridBuffs: productionProfile.effectiveActionHridBuffs
                    ?? importData.effectiveActionHridBuffs,
            },
            houseRooms: importData.houseRooms ?? {},
            characterId: String(importData.characterId || ''),
            productionSnapshot: importData.productionSnapshot?.characterId === String(importData.characterId)
                ? importData.productionSnapshot : null,
        };
    } catch (error) {
        console.warn("Unable to read production data for fragment time cost.", error);
        return { profile: {}, houseRooms: {} };
    }
}

function setFragmentTimeCostTranslation(element, key, fallback) {
    const translationKey = `common:fragmentTimeCost.${key}`;
    element.setAttribute("data-i18n", translationKey);
    try {
        const translated = i18next.t(translationKey);
        element.textContent = translated === translationKey ? fallback : translated;
    } catch {
        element.textContent = fallback;
    }
}

function formatFragmentTimeCost(value) {
    if (value === null || !Number.isFinite(value)) return '—';
    return value.toLocaleString(undefined, {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    });
}

function createFragmentTimeMetric(minutesPerFragment, fragmentsPerDay) {
    const column = createElement("div", "col-6 text-end");
    const minutesLine = createElement("div");
    minutesLine.append(`${formatFragmentTimeCost(minutesPerFragment)} `);
    const minutesUnit = createElement("span", "small text-muted", "min/fragment");
    setFragmentTimeCostTranslation(minutesUnit, 'minutesPerFragment', 'min/fragment');
    minutesLine.appendChild(minutesUnit);

    const dailyLine = createElement("div", "small text-success fw-semibold");
    dailyLine.append(`${formatFragmentTimeCost(fragmentsPerDay)} `);
    const dailyUnit = createElement("span", "", "fragments/day");
    setFragmentTimeCostTranslation(dailyUnit, 'fragmentsPerDay', 'fragments/day');
    dailyLine.appendChild(dailyUnit);

    column.append(minutesLine, dailyLine);
    return column;
}

function showFragmentTimeCosts(simResult, playerToDisplay, expectedDropMap, simulatedHours) {
    const section = document.getElementById("fragmentTimeCostSection");
    const resultDiv = document.getElementById("simulationResultFragmentTimeCost");
    const modeBadge = document.getElementById("fragmentTimeCostMode");
    const note = document.getElementById("fragmentTimeCostNote");
    const craftMinutes = document.getElementById("fragmentTimeCostCraftMinutes");
    const productionData = getPlayerFragmentProductionData(playerToDisplay);
    const baseResult = calculateFragmentTimeCosts({
        expectedDropMap,
        simulatedHours,
        consumablesUsed: simResult.consumablesUsed?.[playerToDisplay] ?? {},
        productionProfile: productionData.profile,
        fallbackHouseRooms: productionData.houseRooms,
        actionDetailMap,
        itemDetailMap,
    });
    const detailsContainer = document.getElementById('fragmentTimeCostPreparation');
    detailsContainer.replaceChildren();
    if (baseResult.fragments.length === 0) {
        section.classList.add("d-none");
        resultDiv.replaceChildren();
        note.replaceChildren();
        return;
    }

    function renderCosts(result, preparation = null) {
        const modeConfig = {
            exact: { key: "modeExact", fallback: "exact", className: "bg-success" },
            personalized: { key: "modePersonalized", fallback: "personal profile", className: "bg-success" },
            estimated: { key: "modeEstimated", fallback: "default estimate", className: "bg-warning text-dark" },
            incomplete: { key: "modeIncomplete", fallback: "incomplete", className: "bg-warning text-dark" },
        }[result.mode];
        modeBadge.className = `badge ${modeConfig.className}`;
        setFragmentTimeCostTranslation(modeBadge, modeConfig.key, modeConfig.fallback);

        const rows = result.fragments.map((fragment) => {
            const wrapper = createElement("div", "py-1 border-bottom");
            const fragmentName = createElement(
                "div",
                "small",
                getSimulationHistoryItemName(fragment.itemHrid),
            );
            fragmentName.setAttribute("data-i18n", `itemNames.${fragment.itemHrid}`);
            const values = createElement("div", "row");
            values.append(
                createFragmentTimeMetric(
                    fragment.combatMinutesPerFragment,
                    fragment.combatFragmentsPerDay,
                ),
                createFragmentTimeMetric(
                    fragment.totalMinutesPerFragment,
                    fragment.totalFragmentsPerDay,
                ),
            );
            wrapper.append(fragmentName, values);
            return wrapper;
        });
        resultDiv.replaceChildren(...rows);
        craftMinutes.textContent = formatFragmentTimeCost(result.craftMinutesPerSimHour);

        note.hidden = preparation?.complete === true;
        if (preparation) {
            if (note.hidden) {
                note.replaceChildren();
            } else {
                const zh = typeof i18next === "undefined" || i18next.language.startsWith("zh");
                note.textContent = zh
                    ? `有 ${preparation.issues.length} 项制作条件待处理。展开下方「制作明细 / 设置」查看具体材料或专业，纯战斗速度不受影响。`
                    : `${preparation.issues.length} production issues need attention. Open Preparation details / settings below; combat-only rates are unaffected.`;
            }
            return;
        }

        const noteDefinitions = result.mode === "exact"
            ? [["noteExact", "No consumables were used, so both values are identical."]]
            : result.mode === "personalized"
                ? [["notePersonalized", "Calculated with the complete production profile imported for this character."]]
                : [[
                    "noteEstimated",
                    "A complete production profile has not been imported, so default production assumptions are in use.",
                ]];
        if (result.issues.some((issue) => issue.startsWith("missingAction:"))) {
            noteDefinitions.push([
                "noteEstimatedMissing",
                "Some materials have no calculable production source, so the value including crafting may be underestimated.",
            ]);
        }
        const noteChildren = [];
        noteDefinitions.forEach(([key, fallback], index) => {
            if (index > 0) {
                noteChildren.push(document.createElement("br"));
            }
            const span = document.createElement("span");
            setFragmentTimeCostTranslation(span, key, fallback);
            noteChildren.push(span);
        });
        note.replaceChildren(...noteChildren);
    }
    renderCosts(baseResult);
    if (productionData.productionSnapshot && simulatedHours > 0) {
        const storageKey = 'mwiFragmentProductionSettings_v1';
        let settings = {};
        try { settings = JSON.parse(localStorage.getItem(storageKey) || '{}')[productionData.characterId] || {}; }
        catch { /* Keep usable defaults when saved settings are malformed. */ }
        const zh = typeof i18next === 'undefined' || i18next.language.startsWith('zh');
        const details = createElement('details', 'mt-2');
        details.append(createElement('summary', '', zh ? '制作明细 / 设置' : 'Preparation details / settings'));
        details.append(createProductionPreparationView({
            snapshot: productionData.productionSnapshot, context: 'result', combatHours: 1, settings,
            consumables: Object.fromEntries(Object.entries(simResult.consumablesUsed?.[playerToDisplay] || {})
                .map(([item, amount]) => [item, amount / simulatedHours])),
            data: { actionDetailMap, itemDetailMap, enhancementMultipliers },
            language: zh ? 'zh' : 'en', itemName: getSimulationHistoryItemName,
            onResult: preparation => renderCosts(applyPreparationToFragmentTimeCosts(baseResult, preparation), preparation),
            onChange: updated => {
                try {
                    const saved = JSON.parse(localStorage.getItem(storageKey) || '{}');
                    saved[productionData.characterId] = updated;
                    localStorage.setItem(storageKey, JSON.stringify(saved));
                } catch (error) { console.warn('Unable to save fragment production settings.', error); }
            },
        }));
        detailsContainer.append(details);
    }
    section.classList.remove("d-none");
}

function updateAllSimsModal(data) {
    const tableBody = document.getElementById('allZonesData').getElementsByTagName('tbody')[0];
    tableBody.innerHTML = '';
    data.forEach(item => {
        const row = document.createElement('tr');

        Object.keys(item).forEach(key => {
            const cell = document.createElement('td');
            const val = item[key];
            if (val && typeof val === 'object' && 'text' in val) {
                cell.textContent = String(val.text ?? "");
                if (Number.isFinite(Number(val.value))) {
                    cell.dataset.sortValue = String(val.value);
                }
                if (val.title) {
                    cell.title = String(val.title);
                }
            } else {
                cell.textContent = val;
            }
            if (key === 'ZoneName') {
                if (cell.textContent.startsWith("/action")) {
                    cell.setAttribute("data-i18n", "actionNames." + item[key]);
                } else if (cell.textContent.startsWith("/monsters")) {
                    cell.setAttribute("data-i18n", "monsterNames." + item[key]);
                }
            }
            row.appendChild(cell);
        });

        tableBody.appendChild(row);
    });
}

let currentSortColumn = null;
let currentSortDirection = 'desc';

function readSortableNumericValue(cell) {
    if (!cell) return -Infinity;
    const rawSort = cell.dataset?.sortValue;
    if (rawSort !== undefined && rawSort !== "") {
        const n = Number(rawSort);
        return Number.isFinite(n) ? n : -Infinity;
    }
    const parsed = parseFloat(cell.textContent.trim().replace(/[\s,]/g, ''));
    return Number.isFinite(parsed) ? parsed : -Infinity;
}

function sortTable(tableId, columnIndex, direction) {
    const table = document.getElementById(tableId);
    const tbody = table.querySelector('tbody');
    const rows = Array.from(tbody.querySelectorAll('tr'));

    const sortedRows = rows.sort((rowA, rowB) => {
        const valueA = readSortableNumericValue(rowA.children[columnIndex]);
        const valueB = readSortableNumericValue(rowB.children[columnIndex]);
        return direction === 'asc' ? valueA - valueB : valueB - valueA;
    });

    sortedRows.forEach(row => tbody.appendChild(row));
    updateSortIndicators(tableId, columnIndex, direction);
}

function updateSortIndicators(tableId, columnIndex, direction) {
    const headers = document.querySelectorAll(`#${tableId} th`);
    headers.forEach((header, index) => {
        header.classList.remove('sort-asc', 'sort-desc');
        if (index === columnIndex) {
            header.classList.add(direction === 'asc' ? 'sort-asc' : 'sort-desc');
        }
    });
}

document.querySelectorAll('#allZonesData th').forEach((header, index) => {
    if (index === 0) return;
    if (index === 1) return;
    if (index === 2) return;

    header.addEventListener('click', () => {
        if (currentSortColumn === index) {
            currentSortDirection = currentSortDirection === 'asc' ? 'desc' : 'asc';
        } else {
            currentSortColumn = index;
            currentSortDirection = 'desc';
        }
        sortTable('allZonesData', currentSortColumn, currentSortDirection);
    });
});

document.getElementById('buttonExportResults').addEventListener('click', function () {
    var table = document.getElementById('allZonesData');
    var csv = [];
    var rows = table.querySelectorAll('tr');

    for (var i = 0; i < rows.length; i++) {
        var row = rows[i];
        var cols = row.querySelectorAll('th, td');
        var csvRow = [];

        cols.forEach(function (col) {
            csvRow.push('"' + col.innerText.replace(/"/g, '""') + '"');
        });

        csv.push(csvRow.join(','));
    }

    var csvFile = new Blob([csv.join('\n')], { type: 'text/csv' });
    var downloadLink = document.createElement('a');
    downloadLink.download = 'simData.csv';
    downloadLink.href = URL.createObjectURL(csvFile);
    downloadLink.style.display = 'none';
    document.body.appendChild(downloadLink);
    downloadLink.click();
    document.body.removeChild(downloadLink);
});

function runeLabel(key, className = "") {
    const label = document.createElement("span");
    label.className = className;
    label.dataset.i18n = key;
    label.textContent = i18next.t(key);
    return label;
}

function appendRuneEstimate(container, label, runes) {
    if (!runes.size) return;
    const section = createElement("div", "rune-estimate small mt-2");
    section.append(runeLabel("runeDrops." + label, "text-secondary"));
    for (const [item, amount] of runes) {
        const row = createElement("div", "d-flex justify-content-between gap-2");
        const name = createElement("span", "d-inline-flex align-items-center gap-1");
        const icon = createDropIcon(item);
        if (icon) {
            icon.setAttribute("width", "20");
            icon.setAttribute("height", "20");
            name.append(icon);
        }
        name.append(runeLabel("itemNames." + item));
        row.append(name, formatSimulationHistoryNumber(amount, 5));
        section.append(row);
    }
    container.append(section);
}

function createLabyrinthRuneEstimate() {
    const section = createElement("div", "small mt-2");
    const label = createElement("label", "d-flex align-items-center gap-2");
    const floor = createElement("input", "form-control form-control-sm w-auto");
    floor.type = "number";
    floor.min = "1";
    floor.value = "12";
    label.append(runeLabel("runeDrops.floor"), floor);
    const chance = document.createElement("strong");
    const total = document.createElement("strong");
    const update = () => {
        const reward = getLabyrinthPurity(floor.valueAsNumber);
        const valid = floor.value && floor.validity.valid;
        chance.textContent = valid ? Math.round(reward.chance * 100) + "%" : "—";
        total.textContent = valid ? reward.total.toFixed(2) : "—";
    };
    floor.addEventListener("input", update);
    // The simulation start button checks validity across the whole page.
    floor.addEventListener("blur", () => {
        if (!floor.value || !floor.validity.valid) {
            floor.value = "12";
            update();
        }
    });
    update();
    section.append(label, runeLabel("runeDrops.chance"), " ", chance, document.createElement("br"),
        runeLabel("runeDrops.total"), " ", total);
    return section;
}

function showKills(simResult, playerToDisplay) {
    let resultDiv = document.getElementById("simulationResultKills");
    let dropsResultDiv = document.getElementById("simulationResultDrops");
    let newChildren = [];
    let newDropChildren = [];

    let hoursSimulated = simResult.simulatedTime / ONE_HOUR;
    if (simResult.isDungeon && simResult.lastDungeonFinishTime > 0) {
        hoursSimulated = simResult.lastDungeonFinishTime / ONE_HOUR;
    } else if (simResult.lastEncounterFinishTime > 0) {
        hoursSimulated = simResult.lastEncounterFinishTime / ONE_HOUR;
    }

    let encountersPerHour = 0;
    let encountersRow = null;
    if (simResult.isDungeon) {
        let wavesCompletedRow = createRow(["col-md-6", "col-md-6 text-end"], ["Max Wave Reached", simResult.maxWaveReached]);
        wavesCompletedRow.firstElementChild.setAttribute("data-i18n", "common:simulationResults.maxWaveReached");
        newChildren.push(wavesCompletedRow);
        let completedDungeonsRow = createRow(["col-md-6", "col-md-6 text-end"], ["Completed Dungeons", simResult.dungeonsCompleted]);
        completedDungeonsRow.firstElementChild.setAttribute("data-i18n", "common:simulationResults.dungeonsCompleted");
        newChildren.push(completedDungeonsRow);
        if (simResult.dungeonsFailed > 0) {
            let failedDungeonsRow = createRow(["col-md-6", "col-md-6 text-end"], ["Failed Dungeons", simResult.dungeonsFailed]);
            failedDungeonsRow.firstElementChild.setAttribute("data-i18n", "common:simulationResults.dungeonsFailed");
            newChildren.push(failedDungeonsRow);
        }
        encountersPerHour = (simResult.dungeonsCompleted / hoursSimulated).toFixed(1);
        let averageTime = (hoursSimulated * 60 / simResult.dungeonsCompleted).toFixed(1);
        encountersRow = createRow(["col-md-6", "col-md-6 text-end"], ["Average Time", averageTime]);
        encountersRow.firstElementChild.setAttribute("data-i18n", "common:simulationResults.averageTime");
        if (simResult.minDungenonTime > 0) {
            let minimumTime = (simResult.minDungenonTime / ONE_SECOND / 60).toFixed(1);
            let minimumTimeRow = createRow(["col-md-6", "col-md-6 text-end"], ["Minimum Time", minimumTime]);
            minimumTimeRow.firstElementChild.setAttribute("data-i18n", "common:simulationResults.minimumTime");
            newChildren.push(minimumTimeRow);
        }
        if (simResult.maxDungenonTime > 0) {
            let maximumTime = (simResult.maxDungenonTime / ONE_SECOND / 60).toFixed(1);
            let maximumTimeRow = createRow(["col-md-6", "col-md-6 text-end"], ["Maximum Time", maximumTime]);
            maximumTimeRow.firstElementChild.setAttribute("data-i18n", "common:simulationResults.maximumTime");
            newChildren.push(maximumTimeRow);
        }
    } else {
        encountersPerHour = (simResult.encounters / hoursSimulated).toFixed(1); 
        encountersRow = createRow(["col-md-6", "col-md-6 text-end"], ["Encounters", encountersPerHour]);
        encountersRow.firstElementChild.setAttribute("data-i18n", "common:simulationResults.encounters");
    }

    if (simResult.labyAttemptCount > 0) {
        let labyAttemptCountRow = createRow(["col-md-6", "col-md-6 text-end"], ["Labyrinth Attempt Count", (simResult.labyAttemptCount / hoursSimulated).toFixed(1)]);
        labyAttemptCountRow.firstElementChild.setAttribute("data-i18n", "common:simulationResults.labyAttemptCount");
        newChildren.push(labyAttemptCountRow);

        let labySuccessRateRow = createRow(["col-md-6", "col-md-6 text-end"], ["Labyrinth Success Rate", (simResult.encounters / simResult.labyAttemptCount * 100).toFixed(1) + "%"]);
        labySuccessRateRow.firstElementChild.setAttribute("data-i18n", "common:simulationResults.labySuccessRate");
        newChildren.push(labySuccessRateRow);
    }

    if (simResult.maxEnrageStack > 0) {
        let enrageRow = createRow(["col-md-6", "col-md-6 text-end"], ["Max Enrage Stack", simResult.maxEnrageStack]);
        enrageRow.firstElementChild.setAttribute("data-i18n", "common:simulationResults.maxEnrageStack");
        newChildren.push(enrageRow);
    }

    if (simResult.debuffOnLevelGap[playerToDisplay] != 0) {
        let debuffOnLevelGapRow = createRow(["col-md-6", "col-md-6 text-end"], ["Debuff on Level Gap", (simResult.debuffOnLevelGap[playerToDisplay] * 100).toFixed(1) + "%"]);
        debuffOnLevelGapRow.firstElementChild.setAttribute("data-i18n", "common:simulationResults.debuffOnLevelGap");
        newChildren.push(debuffOnLevelGapRow);
    }

    newChildren.push(encountersRow);

    Object.keys(simResult.deaths)
        .filter(enemy => enemy !== "player1" && enemy !== "player2" && enemy !== "player3" && enemy !== "player4" && enemy !== "player5")
        .sort()
        .forEach(monster => {
            let killsPerHour = (simResult.deaths[monster] / hoursSimulated).toFixed(1);
            let monsterRow = createRow(
                ["col-8", "col-4 text-end"],
                ["", killsPerHour]
            );
            renderMonsterSource(monsterRow.firstElementChild, monster);
            newChildren.push(monsterRow);
        });

    const expectedDropMap = calcExpectedDropMap(simResult, playerToDisplay);

    const dropRows = [...expectedDropMap].map(([key, value]) => ({ key, value }));
    if (dropRows.length) newDropChildren.push(createDropInventory(dropRows, {
        itemName: getSimulationHistoryItemName,
        formatQuantity: formatSimulationHistoryDropNumber,
        labels: getDropDisplayLabels(),
    }));

    resultDiv.replaceChildren(...newChildren);
    dropsResultDiv.replaceChildren(...newDropChildren);
    if (simResult.isLabyrinth) {
        dropsResultDiv.append(createLabyrinthRuneEstimate());
    } else if (simResult.simulatedTime > 0) {
        // Use the same elapsed time as saved drop rates, including incomplete runs.
        const elapsedHours = simResult.simulatedTime / ONE_HOUR;
        const rates = dropRows.filter(row => row.key.endsWith("_rune"))
            .map(({ key, value }) => [key, value / elapsedHours]);
        appendRuneEstimate(dropsResultDiv, "hourly", new Map(rates));
        if (simResult.isDungeon) appendRuneEstimate(dropsResultDiv, "opening", getChestRuneYields(expectedDropMap, simResult.testServer));
    }
    showFragmentTimeCosts(simResult, playerToDisplay, expectedDropMap, hoursSimulated);
}

function getSimulationPlayerKeys(simResult, fallbackPlayerKey) {
    const participating = new Set(
        Object.keys(simResult?.dropRateMultiplier || {}).filter((key) => /^player[1-5]$/.test(key))
    );
    if (participating.size === 0) {
        return fallbackPlayerKey ? [fallbackPlayerKey] : [];
    }
    const ordered = [];
    for (const slot of selectedPlayers) {
        const key = `player${slot}`;
        if (participating.delete(key)) ordered.push(key);
    }
    for (const key of [...participating].sort()) {
        ordered.push(key);
    }
    return ordered;
}

function getSimulationPlayerDisplayName(playerKey) {
    const slot = String(playerKey).replace(/^player/, "");
    const tabName = getCleanPlayerTabName(playerKey);
    if (tabName) return tabName;
    try {
        const parsed = JSON.parse(playerDataMap[slot] || "null");
        const savedName = parsed?.characterName || parsed?.characterMeta?.name;
        if (typeof savedName === "string" && savedName.trim()) return savedName.trim();
    } catch {
        // Ignore malformed local snapshot and fall back to slot label.
    }
    return `Player ${slot}`;
}

function getSimulationPlayerWeaponHrid(playerKey) {
    const slot = String(playerKey).replace(/^player/, "");
    const rawSnapshot = lastSimulationExperienceSnapshot[slot] || playerDataMap[slot];
    if (!rawSnapshot) return null;
    try {
        const parsed = JSON.parse(rawSnapshot);
        const equipment = parsed?.player?.equipment;
        if (Array.isArray(equipment)) {
            const weapon = equipment.find((item) =>
                item?.itemHrid &&
                typeof item.itemLocationHrid === "string" &&
                (item.itemLocationHrid.endsWith("/main_hand") ||
                    item.itemLocationHrid.endsWith("/two_hand"))
            );
            return weapon?.itemHrid ?? null;
        }
    } catch {
        // Ignore malformed local snapshot.
    }
    return null;
}

function showDeaths(simResult, playerToDisplay) {
    let resultDiv = document.getElementById("simulationResultPlayerDeaths");
    let hoursSimulated = simResult.simulatedTime / ONE_HOUR;
    const playerKeys = getSimulationPlayerKeys(simResult, playerToDisplay);
    const rows = playerKeys.map((playerKey) => {
        const playerDeaths = simResult.deaths[playerKey] ?? 0;
        const deathsPerHour = hoursSimulated > 0 ? (playerDeaths / hoursSimulated).toFixed(2) : "0.00";
        const displayName = getSimulationPlayerDisplayName(playerKey);
        const weaponHrid = getSimulationPlayerWeaponHrid(playerKey);
        const deathRow = createRow(["col-8", "col-4 text-end"], ["", deathsPerHour]);
        const nameCell = deathRow.firstElementChild;
        nameCell.classList.add("recovery-source", "death-player-label");
        if (weaponHrid) {
            const icon = createDropIcon(weaponHrid);
            if (icon) {
                const weaponItem = itemDetailMap[weaponHrid];
                const weaponTranslation = weaponItem ? "itemNames." + weaponHrid : null;
                const translatedWeapon = weaponTranslation ? i18next.t(weaponTranslation) : null;
                const weaponName = translatedWeapon && translatedWeapon !== weaponTranslation
                    ? translatedWeapon
                    : (weaponItem?.name ?? weaponHrid);
                const titleEl = document.createElementNS("http://www.w3.org/2000/svg", "title");
                titleEl.textContent = weaponName;
                icon.append(titleEl);
                nameCell.append(icon);
            }
        }
        const nameLabel = document.createElement("span");
        nameLabel.className = "text-truncate";
        nameLabel.textContent = displayName;
        nameCell.append(nameLabel);
        nameCell.title = displayName;
        deathRow.lastElementChild.title = `${deathsPerHour}/h (${playerDeaths})`;
        return deathRow;
    });
    resultDiv.replaceChildren(...rows);
}

function interpolateExperienceLevelText(fallback, values = {}) {
    return Object.entries(values).reduce(
        (text, [key, value]) => text.replaceAll(`{{${key}}}`, String(value)),
        fallback,
    );
}

function getExperienceLevelText(key, fallback, values = {}) {
    const translationKey = `common:simulationResults.levelCalculator.${key}`;
    try {
        const translated = i18next.t(translationKey, values);
        if (typeof translated === "string" && translated !== translationKey) {
            return translated;
        }
    } catch {
        // Fall back to English while translations are still initializing.
    }
    return interpolateExperienceLevelText(fallback, values);
}

function getExperienceSkillName(skill) {
    const translationKey = `leaderboardCategoryNames.${skill}`;
    const fallback = skill.charAt(0).toUpperCase() + skill.slice(1);
    try {
        const translated = i18next.t(translationKey);
        if (typeof translated === "string" && translated !== translationKey) {
            return translated;
        }
    } catch {
        // Fall back to the readable skill key.
    }
    return fallback;
}

function formatExperienceLevelNumber(value, maximumFractionDigits = 0) {
    const number = Number(value);
    if (!Number.isFinite(number)) {
        return "—";
    }
    return new Intl.NumberFormat(i18next?.language || undefined, {
        maximumFractionDigits,
    }).format(number);
}

function formatExperienceLevelDuration(hours) {
    if (!Number.isFinite(hours)) {
        return getExperienceLevelText("noRate", "No experience gain");
    }
    if (hours <= 0) {
        return getExperienceLevelText("alreadyReached", "Already reached");
    }
    if (hours >= 24) {
        let days = Math.floor(hours / 24);
        let remainingHours = Math.round((hours - days * 24) * 10) / 10;
        if (remainingHours >= 24) {
            days += 1;
            remainingHours = 0;
        }
        return getExperienceLevelText(
            "durationDaysHours",
            "{{days}} days {{hours}} hours",
            {
                days: formatExperienceLevelNumber(days),
                hours: formatExperienceLevelNumber(remainingHours, 1),
            },
        );
    }

    const roundedMinutes = Math.max(1, Math.ceil(hours * 60));
    if (roundedMinutes < 60) {
        return getExperienceLevelText(
            "durationMinutes",
            "{{minutes}} minutes",
            { minutes: formatExperienceLevelNumber(roundedMinutes) },
        );
    }
    return getExperienceLevelText(
        "durationHoursMinutes",
        "{{hours}} hours {{minutes}} minutes",
        {
            hours: formatExperienceLevelNumber(Math.floor(roundedMinutes / 60)),
            minutes: formatExperienceLevelNumber(roundedMinutes % 60),
        },
    );
}

function clampExperienceLevel(value) {
    return Math.min(
        MAX_SKILL_LEVEL,
        Math.max(MIN_SKILL_LEVEL, Math.trunc(Number(value) || MIN_SKILL_LEVEL)),
    );
}

function getConfiguredExperienceSkillLevel(playerNumber, skill) {
    if (experienceLevelCalculatorContext?.playerState) {
        return clampExperienceLevel(experienceLevelCalculatorContext.manualLevels?.[skill]
            ?? experienceLevelCalculatorContext.playerState.player?.[`${skill}Level`]);
    }
    if (String(currentPlayerTabId) === String(playerNumber)) {
        const visibleInputValue = document.getElementById(`inputLevel_${skill}`)?.value;
        if (visibleInputValue !== undefined && visibleInputValue !== "") {
            return clampExperienceLevel(visibleInputValue);
        }
    }

    try {
        const playerState = JSON.parse(playerDataMap[String(playerNumber)] || "{}");
        return clampExperienceLevel(playerState?.player?.[`${skill}Level`]);
    } catch {
        return MIN_SKILL_LEVEL;
    }
}

function clearExperienceLevelCalculatorResults() {
    [
        "experienceLevelCalculatorRate",
        "experienceCurrentProgress",
        "experienceTargetRequired",
        "experienceTargetTime",
        "experienceDurationGained",
        "experienceDurationLevel",
        "experienceDurationProgress",
        "experienceDurationRemaining",
    ].forEach((id) => {
        const element = document.getElementById(id);
        if (element) {
            element.textContent = "—";
        }
    });
    document.getElementById("experienceAllSkillProjectionRows")?.replaceChildren();
    const afterDaysHeading = document.getElementById("experienceAllSkillsAfterDaysHeading");
    if (afterDaysHeading) {
        afterDaysHeading.textContent = getExperienceLevelText(
            "levelAfterDays",
            "Level after {{days}} days",
            { days: "—" },
        );
    }
}

function renderExperienceAllSkillProjections({
    context,
    selectedSkill,
    selectedCurrentLevel,
    days,
}) {
    const rows = document.getElementById("experienceAllSkillProjectionRows");
    const afterDaysHeading = document.getElementById("experienceAllSkillsAfterDaysHeading");
    if (!rows || !afterDaysHeading) {
        return;
    }

    afterDaysHeading.textContent = getExperienceLevelText(
        "levelAfterDays",
        "Level after {{days}} days",
        { days: formatExperienceLevelNumber(days, 2) },
    );
    const skills = EXPERIENCE_LEVEL_SKILLS.filter(
        (skill) => (context.rates?.[skill] ?? 0) > 0,
    );
    const currentLevels = Object.fromEntries(skills.map((skill) => [
        skill,
        skill === selectedSkill
            ? selectedCurrentLevel
            : getConfiguredExperienceSkillLevel(context.playerNumber, skill),
    ]));
    const projections = calculateSkillLevelsAfterDuration({
        skills,
        currentLevels,
        currentExperiences: Object.fromEntries(skills.map(skill => [skill,
            resolveSkillExperience(context.playerState, skill, currentLevels[skill], experienceLevelManualSkills.has(skill)).startingExperience,
        ])),
        experiencePerHourBySkill: context.rates,
        days,
    });

    rows.replaceChildren(...projections.map((projection) => {
        const row = document.createElement("tr");
        if (projection.skill === selectedSkill) {
            row.className = "table-active";
        }
        row.append(
            createSimulationHistoryCell(getExperienceSkillName(projection.skill)),
            createSimulationHistoryCell(`Lv. ${projection.currentLevel} · ${formatExperienceLevelNumber(projection.startingProgress * 100, 2)}%`, "text-end"),
            createSimulationHistoryCell(
                formatExperienceLevelNumber(projection.experiencePerHour),
                "text-end",
            ),
            createSimulationHistoryCell(`Lv. ${projection.level}`, "text-end fw-semibold"),
            createSimulationHistoryCell(
                `${formatExperienceLevelNumber(projection.levelProgress * 100, 2)}%`,
                "text-end",
            ),
        );
        return row;
    }));
}

function renderExperienceLevelCalculator() {
    const context = experienceLevelCalculatorContext;
    const skill = document.getElementById("selectExperienceLevelSkill")?.value;
    const rate = context?.rates?.[skill];
    const currentLevelValue = Number(document.getElementById("inputExperienceCurrentLevel")?.value);
    const targetLevelValue = Number(document.getElementById("inputExperienceTargetLevel")?.value);
    const daysValue = Number(document.getElementById("inputExperienceDays")?.value);

    if (
        !context
        || !skill
        || !Number.isFinite(rate)
        || rate <= 0
        || !Number.isFinite(currentLevelValue)
        || !Number.isFinite(targetLevelValue)
        || !Number.isFinite(daysValue)
        || daysValue < 0
    ) {
        clearExperienceLevelCalculatorResults();
        return;
    }

    const currentLevel = clampExperienceLevel(currentLevelValue);
    const targetLevel = clampExperienceLevel(targetLevelValue);
    const starting = resolveSkillExperience(context.playerState, skill, currentLevel, experienceLevelManualSkills.has(skill));
    const startInfo = document.getElementById("experienceCurrentProgress");
    startInfo.textContent = getExperienceLevelText(
        starting.source === "captured" ? "capturedStart" : "levelStart",
        starting.source === "captured" ? "Captured XP: {{experience}} · {{progress}}% · {{date}}" : "No matching captured XP / manual level: starts at 0%",
        { experience: formatExperienceLevelNumber(starting.startingExperience, 2), progress: formatExperienceLevelNumber(starting.startingProgress * 100, 2), date: starting.capturedAt ? new Date(starting.capturedAt).toLocaleString() : "—" },
    );
    const targetResult = calculateTimeToLevel({
        currentLevel,
        currentExperience: starting.startingExperience,
        targetLevel,
        experiencePerHour: rate,
    });
    const durationResult = calculateLevelAfterDuration({
        currentLevel,
        currentExperience: starting.startingExperience,
        days: daysValue,
        experiencePerHour: rate,
    });

    document.getElementById("experienceLevelCalculatorRate").textContent = formatExperienceLevelNumber(rate);
    document.getElementById("experienceTargetRequired").textContent = formatExperienceLevelNumber(
        targetResult.requiredExperience,
    );
    document.getElementById("experienceTargetTime").textContent = formatExperienceLevelDuration(
        targetResult.hours,
    );
    document.getElementById("experienceDurationGained").textContent = formatExperienceLevelNumber(
        durationResult.gainedExperience,
    );
    document.getElementById("experienceDurationLevel").textContent = `Lv. ${durationResult.level}`;
    document.getElementById("experienceDurationProgress").textContent = `${formatExperienceLevelNumber(
        durationResult.levelProgress * 100,
        2,
    )}%`;
    document.getElementById("experienceDurationRemaining").textContent = durationResult.atMaximumLevel
        ? getExperienceLevelText("maxLevel", "Highest level in the experience table reached")
        : formatExperienceLevelNumber(durationResult.experienceToNextLevel);
    renderExperienceAllSkillProjections({
        context,
        selectedSkill: skill,
        selectedCurrentLevel: currentLevel,
        days: daysValue,
    });
}

function selectExperienceLevelCalculatorSkill({ resetTarget = true } = {}) {
    const context = experienceLevelCalculatorContext;
    const skill = document.getElementById("selectExperienceLevelSkill")?.value;
    if (!context || !skill) {
        clearExperienceLevelCalculatorResults();
        return;
    }

    const currentLevel = getConfiguredExperienceSkillLevel(context.playerNumber, skill);
    const currentLevelInput = document.getElementById("inputExperienceCurrentLevel");
    currentLevelInput.value = String(currentLevel);
    if (resetTarget) {
        document.getElementById("inputExperienceTargetLevel").value = String(
            Math.min(MAX_SKILL_LEVEL, currentLevel + 1),
        );
    }
    renderExperienceLevelCalculator();
}

function populateExperienceLevelSkillSelect(preferredSkill) {
    const select = document.getElementById("selectExperienceLevelSkill");
    const skills = EXPERIENCE_LEVEL_SKILLS.filter(
        (skill) => (experienceLevelCalculatorContext?.rates?.[skill] ?? 0) > 0,
    );
    select.replaceChildren(...skills.map((skill) => {
        const option = new Option(getExperienceSkillName(skill), skill);
        option.setAttribute("data-i18n", `leaderboardCategoryNames.${skill}`);
        return option;
    }));
    if (preferredSkill && skills.includes(preferredSkill)) {
        select.value = preferredSkill;
    }
    return skills;
}

function openExperienceLevelCalculator() {
    experienceLevelManualSkills.clear();
    if (experienceLevelCalculatorContext) experienceLevelCalculatorContext.manualLevels = {};
    const emptyState = document.getElementById("experienceLevelCalculatorEmpty");
    const content = document.getElementById("experienceLevelCalculatorContent");
    const skills = populateExperienceLevelSkillSelect();
    const hasExperience = skills.length > 0;
    emptyState.classList.toggle("d-none", hasExperience);
    content.classList.toggle("d-none", !hasExperience);

    if (experienceLevelCalculatorContext) {
        document.getElementById("experienceLevelCalculatorPlayer").textContent =
            experienceLevelCalculatorContext.playerName;
    }
    if (hasExperience) {
        selectExperienceLevelCalculatorSkill();
    } else {
        clearExperienceLevelCalculatorResults();
    }

    bootstrap.Modal.getOrCreateInstance(
        document.getElementById("experienceLevelCalculatorModal"),
    ).show();
}

function initExperienceLevelCalculator() {
    document.getElementById("buttonExperienceLevelCalculator")?.addEventListener(
        "click",
        openExperienceLevelCalculator,
    );
    document.getElementById("selectExperienceLevelSkill")?.addEventListener(
        "change",
        () => selectExperienceLevelCalculatorSkill(),
    );
    [
        "inputExperienceCurrentLevel",
        "inputExperienceTargetLevel",
        "inputExperienceDays",
    ].forEach((id) => {
        document.getElementById(id)?.addEventListener("input", () => {
            if (id === "inputExperienceCurrentLevel" && experienceLevelCalculatorContext) {
                const skill = document.getElementById("selectExperienceLevelSkill").value;
                experienceLevelManualSkills.add(skill);
                experienceLevelCalculatorContext.manualLevels ||= {};
                experienceLevelCalculatorContext.manualLevels[skill] = clampExperienceLevel(document.getElementById(id).value);
            }
            renderExperienceLevelCalculator();
        });
    });

    if (typeof i18next !== "undefined" && typeof i18next.on === "function") {
        i18next.on("languageChanged", () => {
            const selectedSkill = document.getElementById("selectExperienceLevelSkill")?.value;
            if (experienceLevelCalculatorContext) {
                populateExperienceLevelSkillSelect(selectedSkill);
                renderExperienceLevelCalculator();
            }
        });
    }
}

function renderSkillSource(cell, skillKey, fallbackLabel = skillKey) {
    const icon = createSkillIcon(skillKey);
    cell.classList.add("recovery-source");
    if (icon) cell.append(icon);
    const label = document.createElement("span");
    const translation = "leaderboardCategoryNames." + skillKey;
    label.dataset.i18n = translation;
    const translated = i18next.t(translation);
    label.textContent = translated && translated !== translation ? translated : fallbackLabel;
    cell.append(label);
}

function showExperienceGained(simResult, playerToDisplay) {
    let resultDiv = document.getElementById("simulationResultExperienceGain");
    let newChildren = [];

    let hoursSimulated = simResult.simulatedTime / ONE_HOUR;

    let totalExperience = 0;
    if (simResult.experienceGained[playerToDisplay]) {
        totalExperience = Object.values(simResult.experienceGained[playerToDisplay]).reduce((prev, cur) => prev + cur, 0);
    }
    let totalExperiencePerHour = (totalExperience / hoursSimulated).toFixed(0);
    let totalRow = createRow(["col-6", "col-6 text-end"], ["Total", totalExperiencePerHour]);
    totalRow.firstElementChild.setAttribute("data-i18n", "common:total");
    newChildren.push(totalRow);

    const rates = {};
    ["Stamina", "Intelligence", "Attack", "Melee", "Defense", "Ranged", "Magic"].forEach((skill) => {
        const skillKey = skill.toLowerCase();
        let experience = simResult.experienceGained[playerToDisplay]?.[skillKey] ?? 0;
        if (experience == 0) {
            return;
        }
        const rawExperiencePerHour = experience / hoursSimulated;
        rates[skillKey] = rawExperiencePerHour;
        let experiencePerHour = rawExperiencePerHour.toFixed(0);
        let experienceRow = createRow(["col-6", "col-6 text-end"], ["", experiencePerHour]);
        renderSkillSource(experienceRow.firstElementChild, skillKey, skill);
        newChildren.push(experienceRow);
    });

    const playerNumber = playerToDisplay.replace("player", "");
    experienceLevelCalculatorContext = {
        playerNumber,
        playerState: JSON.parse(lastSimulationExperienceSnapshot[playerNumber] || playerDataMap[playerNumber] || "{}"),
        playerName: getCleanPlayerTabName(playerToDisplay) || `Player ${playerNumber}`,
        rates,
    };
    document.getElementById("buttonExperienceLevelCalculator").disabled =
        Object.keys(rates).length === 0;
    resultDiv.replaceChildren(...newChildren);
}

function showHpSpent(simResult, playerToDisplay) {
    let hpSpentHeadingDiv = document.getElementById("simulationHpSpentHeading");
    hpSpentHeadingDiv.classList.add("d-none");
    let hpSpentDiv = document.getElementById("simulationHpSpent");
    hpSpentDiv.classList.add("d-none");

    if (simResult.hitpointsSpent[playerToDisplay]) {
        let hoursSimulated = simResult.simulatedTime / ONE_HOUR;
        let hpSpentSources = [];
        for (const source of Object.keys(simResult.hitpointsSpent[playerToDisplay])) {
            let hpSpentPerHour = (simResult.hitpointsSpent[playerToDisplay][source] / hoursSimulated).toFixed(2);
            let hpSpentRow = createRow(["col-md-6", "col-md-6 text-end"], [abilityDetailMap[source].name, hpSpentPerHour]);
            hpSpentRow.firstElementChild.setAttribute("data-i18n", "abilityNames." + source);
            hpSpentSources.push(hpSpentRow);
        }
        hpSpentDiv.replaceChildren(...hpSpentSources);
        hpSpentHeadingDiv.classList.remove("d-none");
        hpSpentDiv.classList.remove("d-none");
    }
}

let consumablesPeriodHours = 1;

function formatConsumableUsage(perHour) {
    return (perHour * consumablesPeriodHours).toFixed(consumablesPeriodHours === 1 ? 1 : 0);
}

function toggleConsumablesPeriod() {
    const daily = consumablesPeriodHours === 1;
    consumablesPeriodHours = daily ? 24 : 1;
    const heading = document.getElementById("consumablesUsedHeading");
    const button = document.getElementById("buttonConsumablesPeriod");
    heading.dataset.i18n = daily ? "common:simulationResults.consumablesUsedPer24Hours" : "common:simulationResults.consumablesUsedPerHour";
    button.dataset.i18n = daily ? "common:simulationResults.showHourly" : "common:simulationResults.show24Hours";
    heading.textContent = i18next.t(heading.dataset.i18n);
    button.textContent = i18next.t(button.dataset.i18n);
    for (const cell of document.querySelectorAll("#simulationResultConsumablesUsed [data-per-hour]")) {
        cell.textContent = formatConsumableUsage(Number(cell.dataset.perHour));
    }
}

function showConsumablesUsed(simResult, playerToDisplay) {
    const hoursSimulated = simResult.simulatedTime / ONE_HOUR;
    const consumables = Object.entries(simResult.consumablesUsed[playerToDisplay] ?? {}).sort((a, b) => b[1] - a[1]);
    const rows = consumables.map(([consumable, amount]) => {
        const perHour = amount / hoursSimulated;
        const row = createRow(
            ["col-7", "col-5 text-end"],
            [itemDetailMap[consumable].name, formatConsumableUsage(perHour)]
        );
        row.firstElementChild.dataset.i18n = "itemNames." + consumable;
        row.lastElementChild.dataset.perHour = perHour;
        return row;
    });
    document.getElementById("simulationResultConsumablesUsed").replaceChildren(...rows);
}

function showManaUsed(simResult, playerToDisplay) {
    let resultDiv = document.getElementById("simulationResultManaUsed");
    let newChildren = [];

    let hoursSimulated = simResult.simulatedTime / ONE_HOUR;

    if (!simResult.manaUsed || !simResult.manaUsed[playerToDisplay]) {
        resultDiv.replaceChildren(...newChildren);
        return;
    }

    let playerManaUsed = simResult.manaUsed[playerToDisplay];

    for (let ability in playerManaUsed) {
        let manaUsed = playerManaUsed[ability];
        let manaPerHour = (manaUsed / hoursSimulated).toFixed(0);
        let castsPerHour = (manaPerHour / abilityDetailMap[ability].manaCost).toFixed(2);
        castsPerHour = " (" + castsPerHour + ")";

        let manaRow = createRow(
            ["col-md-6", "col-md-2", "col-md-4 text-end"],
            [ability.split("/")[2].replaceAll("_", " "), castsPerHour, manaPerHour]
        );
        manaRow.firstElementChild.setAttribute("data-i18n", "abilityNames." + ability);
        newChildren.push(manaRow);
    }

    resultDiv.replaceChildren(...newChildren);
}

const recoverySources = {
    hpRegen: ["combatStats.hpRegenPer10", "/skills/stamina"],
    mpRegen: ["combatStats.mpRegenPer10", "/skills/intelligence"],
    lifesteal: ["combatStats.lifeSteal", "/abilities/vampirism"],
    parry: ["testWeaponEffects.parryHeal", "/items/regal_sword"],
    bloom: ["combatStats.bloom", "/items/blooming_trident"],
    manaLeech: ["combatStats.manaLeech", "/items/soul_hunter_crossbow"],
    ripple: ["combatStats.ripple", "/items/rippling_trident"],
};

function renderRecoverySource(cell, source, resource) {
    const key = source === "regen" ? resource + "Regen" : source.replace(/^\/abilities\//, "");
    const [translation, iconHrid] = recoverySources[key] ?? [
        itemDetailMap[source] ? "itemNames." + source : abilityDetailMap[source] ? "abilityNames." + source : null,
        source,
    ];
    const icon = abilityDetailMap[iconHrid] ? createAbilityIcon(iconHrid) : createDropIcon(iconHrid);
    cell.classList.add("recovery-source");
    if (icon) cell.append(icon);
    const label = document.createElement("span");
    if (translation) label.dataset.i18n = translation;
    label.textContent = translation ? i18next.t(translation) : source;
    cell.append(label);
}

function createRecoveryRows(gained, secondsSimulated, resource) {
    if (!gained) return [];
    const entries = Object.entries(gained).sort((a, b) => b[1] - a[1]);
    const total = entries.reduce((sum, [, amount]) => sum + amount, 0);
    const columns = ["col-6", "col-3 text-end", "col-3 text-end"];
    const totalRow = createRow(columns, ["Total", (total / secondsSimulated).toFixed(2), "100%"]);
    totalRow.firstElementChild.dataset.i18n = "common:total";
    const rows = [totalRow];
    for (const [source, amount] of entries) {
        if (amount === 0) continue;
        const row = createRow(columns, ["", (amount / secondsSimulated).toFixed(2), (100 * amount / total).toFixed(0) + "%"]);
        renderRecoverySource(row.firstElementChild, source, resource);
        rows.push(row);
    }
    return rows;
}

function showHitpointsGained(simResult, playerToDisplay) {
    const rows = createRecoveryRows(simResult.hitpointsGained[playerToDisplay], simResult.simulatedTime / ONE_SECOND, "hp");
    document.getElementById("simulationResultHealthRestored").replaceChildren(...rows);
}

function showManapointsGained(simResult, playerToDisplay) {
    const resultDiv = document.getElementById("simulationResultManaRestored");
    const gained = simResult.manapointsGained[playerToDisplay];
    if (!gained) {
        resultDiv.replaceChildren();
        return;
    }
    const newChildren = createRecoveryRows(gained, simResult.simulatedTime / ONE_SECOND, "mp");

    let ranOutOfManaText = simResult.playerRanOutOfMana[playerToDisplay] ? "Yes" : "No";
    let ranOutOfManaRow = createRow(["col-6", "col-6 text-end"], ["Ran out of mana", ranOutOfManaText]);
    ranOutOfManaRow.firstElementChild.setAttribute("data-i18n", "common:simulationResults.ranOutOfMana");
    ranOutOfManaRow.lastElementChild.setAttribute("data-i18n", "common:simulationResults." + ranOutOfManaText);
    newChildren.push(ranOutOfManaRow);

    if (simResult.playerRanOutOfMana[playerToDisplay]) {
        let ranOutOfManaStat = simResult.playerRanOutOfManaTime[playerToDisplay]; // {isOutOfMana: false, startTimeForOutOfMana:0, totalTimeForOutOfMana:0};
        let totalTimeForOut = ranOutOfManaStat.totalTimeForOutOfMana + (ranOutOfManaStat.isOutOfMana ? (simResult.simulatedTime - ranOutOfManaStat.startTimeForOutOfMana) : 0);

        let ranOutOfManaStatRow = createRow(
            ["col-6", "col-6 text-end"],
            [
                "Run Out Ratio",
                (totalTimeForOut / simResult.simulatedTime * 100).toFixed(2) + "%"
            ]
        );
        ranOutOfManaStatRow.firstElementChild.setAttribute("data-i18n", "common:simulationResults.ranOutOfManaRatio");
        newChildren.push(ranOutOfManaStatRow);
    }

    resultDiv.replaceChildren(...newChildren);
}

function renderMonsterSource(cell, monsterHrid) {
    const icon = createMonsterIcon(monsterHrid);
    cell.classList.add("recovery-source");
    if (icon) cell.append(icon);
    const label = document.createElement("span");
    const monster = combatMonsterDetailMap[monsterHrid];
    const translation = monster ? "monsterNames." + monsterHrid : null;
    if (translation) label.dataset.i18n = translation;
    const translated = translation ? i18next.t(translation) : null;
    label.textContent = translated && translated !== translation ? translated : (monster?.name ?? monsterHrid);
    cell.append(label);
}

function renderDungeonBossWave(cell, waveName, monsterHrids) {
    cell.classList.add("recovery-source", "boss-wave-label");
    const waveLabel = document.createElement("span");
    waveLabel.textContent = waveName;
    cell.append(waveLabel);
    const uniqueMonsters = [...new Set(monsterHrids.filter(Boolean))];
    const titles = [];
    for (const monsterHrid of uniqueMonsters) {
        const monster = combatMonsterDetailMap[monsterHrid];
        const translation = monster ? "monsterNames." + monsterHrid : null;
        const translated = translation ? i18next.t(translation) : null;
        const displayName = translated && translated !== translation ? translated : (monster?.name ?? monsterHrid);
        titles.push(displayName);
        const icon = createMonsterIcon(monsterHrid);
        if (icon) {
            const titleEl = document.createElementNS("http://www.w3.org/2000/svg", "title");
            titleEl.textContent = displayName;
            icon.append(titleEl);
            cell.append(icon);
        }
    }
    if (titles.length > 0) {
        cell.title = `${waveName} ${titles.join(" / ")}`;
    }
}

function showBossTime(simResult) {
    const rows = [];
    for (const boss of simResult.bossSpawns) {
        const [name, ...bossMonsters] = simResult.isDungeon ? boss.split(",") : [boss];
        const entry = simResult.timeSpentAlive.find(entry => entry.name === name);
        if (!entry) continue;
        if (simResult.isDungeon) {
            if (!entry.count) continue;
            const averageSeconds = entry.timeSpentAlive / ONE_SECOND / entry.count;
            const row = createRow(["col-6", "col-2", "col-4 text-end"], ["", entry.count, averageSeconds.toFixed(1) + "s"]);
            renderDungeonBossWave(row.firstElementChild, name, bossMonsters);
            rows.push(row);
        } else {
            // Completed lives are accumulated at death. The last life may still be open.
            const elapsed = entry.timeSpentAlive + (entry.alive ? simResult.simulatedTime - entry.spawnedAt : 0);
            const hours = (elapsed / ONE_HOUR).toFixed(2);
            const percent = (100 * elapsed / simResult.simulatedTime).toFixed(2);
            const row = createRow(["col-6", "col-6 text-end"], ["", `${hours}h(${percent}%)`]);
            renderMonsterSource(row.firstElementChild, name);
            rows.push(row);
        }
    }
    const container = document.getElementById("simulationBossTime");
    container.replaceChildren(...rows);
    container.classList.toggle("d-none", !rows.length);
    document.getElementById("simulationBossTimeHeading").classList.toggle("d-none", !rows.length);
}

function showDamageDone(simResult, playerToDisplay) {
    let totalDamageDone = {};
    let enemyIndex = 1;

    let totalSecondsSimulated = simResult.simulatedTime / ONE_SECOND;

    for (let i = 1; i <= 64; i++) {
        let accordion = document.getElementById("simulationResultDamageDoneAccordionEnemy" + i);
        hideElement(accordion);
    }

    showBossTime(simResult);

    if (!simResult.attacks[playerToDisplay]) {
        return;
    }

    for (const [target, abilities] of Object.entries(simResult.attacks[playerToDisplay])) {
        let targetDamageDone = {};

        const i = simResult.timeSpentAlive.findIndex(e => e.name === target);
        let aliveSecondsSimulated = simResult.timeSpentAlive[i].timeSpentAlive / ONE_SECOND;

        for (const [ability, abilityCasts] of Object.entries(abilities)) {
            let casts = Object.values(abilityCasts).reduce((prev, cur) => prev + cur, 0);
            let misses = abilityCasts["miss"] ?? 0;
            let damage = Object.entries(abilityCasts)
                .filter((entry) => entry[0] != "miss")
                .reduce((prev, cur) => prev + Number(cur[0]) * cur[1], 0);

            targetDamageDone[ability] = {
                casts,
                misses,
                damage,
            };
            if (totalDamageDone[ability]) {
                totalDamageDone[ability].casts += casts;
                totalDamageDone[ability].misses += misses;
                totalDamageDone[ability].damage += damage;
            } else {
                totalDamageDone[ability] = {
                    casts,
                    misses,
                    damage,
                };
            }
        }

        let resultDiv = document.getElementById("simulationResultDamageDoneEnemy" + enemyIndex);
        createDamageTable(resultDiv, targetDamageDone, aliveSecondsSimulated);

        let resultAccordion = document.getElementById("simulationResultDamageDoneAccordionEnemy" + enemyIndex);
        showElement(resultAccordion);
        showDamageDetailsEntry();

        let resultAccordionButton = document.getElementById(
            "buttonSimulationResultDamageDoneAccordionEnemy" + enemyIndex
        );
        let targetName = combatMonsterDetailMap[target].name;
        resultAccordionButton.innerHTML = "<b><span data-i18n=\"common:simulationResults.damageDone\">Damage Done</span> (" + "<span data-i18n=\"monsterNames." + target + "\">" + targetName + "</span>" + ")</b>";

        enemyIndex++;
    }

    let totalResultDiv = document.getElementById("simulationResultTotalDamageDone");
    createDamageTable(totalResultDiv, totalDamageDone, totalSecondsSimulated);
}

function showDamageTaken(simResult, playerToDisplay) {
    let totalDamageTaken = {};
    let enemyIndex = 1;

    let totalSecondsSimulated = simResult.simulatedTime / ONE_SECOND;

    for (let i = 1; i <= 64; i++) {
        let accordion = document.getElementById("simulationResultDamageTakenAccordionEnemy" + i);
        hideElement(accordion);
    }

    for (const [source, targets] of Object.entries(simResult.attacks)) {
        const validSources = ["player1", "player2", "player3", "player4", "player5"];
        if (validSources.includes(source)) {
            continue;
        }
        const i = simResult.timeSpentAlive.findIndex(e => e.name === source);
        let aliveSecondsSimulated = simResult.timeSpentAlive[i].timeSpentAlive / ONE_SECOND;
        let sourceDamageTaken = {};
        if (targets[playerToDisplay] && Object.keys(targets[playerToDisplay]).length > 0) {
            for (const [ability, abilityCasts] of Object.entries(targets[playerToDisplay])) {
                let casts = Object.values(abilityCasts).reduce((prev, cur) => prev + cur, 0);
                let misses = abilityCasts["miss"] ?? 0;
                let damage = Object.entries(abilityCasts)
                    .filter((entry) => entry[0] != "miss")
                    .reduce((prev, cur) => prev + Number(cur[0]) * cur[1], 0);

                sourceDamageTaken[ability] = {
                    casts,
                    misses,
                    damage,
                };
                if (totalDamageTaken[ability]) {
                    totalDamageTaken[ability].casts += casts;
                    totalDamageTaken[ability].misses += misses;
                    totalDamageTaken[ability].damage += damage;
                } else {
                    totalDamageTaken[ability] = {
                        casts,
                        misses,
                        damage,
                    };
                }
            }
        }

        let resultDiv = document.getElementById("simulationResultDamageTakenEnemy" + enemyIndex);
        createDamageTable(resultDiv, sourceDamageTaken, aliveSecondsSimulated);

        let resultAccordion = document.getElementById("simulationResultDamageTakenAccordionEnemy" + enemyIndex);
        showElement(resultAccordion);
        showDamageDetailsEntry();

        let resultAccordionButton = document.getElementById(
            "buttonSimulationResultDamageTakenAccordionEnemy" + enemyIndex
        );
        let sourceName = combatMonsterDetailMap[source].name;
        resultAccordionButton.innerHTML = "<b><span data-i18n=\"common:simulationResults.damageTaken\">Damage Taken</span> (" + "<span data-i18n=\"monsterNames." + source + "\">" + sourceName + "</span>" + ")</b>";

        enemyIndex++;
    }

    let totalResultDiv = document.getElementById("simulationResultTotalDamageTaken");
    createDamageTable(totalResultDiv, totalDamageTaken, totalSecondsSimulated);
}

function createDamageTable(resultDiv, damageDone, secondsSimulated) {
    let newChildren = [];

    let sortedDamageDone = Object.entries(damageDone).sort((a, b) => b[1].damage - a[1].damage);

    let totalCasts = sortedDamageDone.reduce((prev, cur) => prev + cur[1].casts, 0);
    let totalMisses = sortedDamageDone.reduce((prev, cur) => prev + cur[1].misses, 0);
    let totalDamage = sortedDamageDone.reduce((prev, cur) => prev + cur[1].damage, 0);
    let totalHitChance = ((100 * (totalCasts - totalMisses)) / totalCasts).toFixed(1);
    let totalDamagePerSecond = (totalDamage / secondsSimulated).toFixed(2);

    let totalRow = createRow(
        ["col-md-5", "col-md-3 text-end", "col-md-2 text-end", "col-md-2 text-end"],
        ["Total", totalHitChance + "%", totalDamagePerSecond, "100%"]
    );
    totalRow.firstElementChild.setAttribute("data-i18n", "common:total");
    newChildren.push(totalRow);

    for (const [ability, damageInfo] of sortedDamageDone) {
        let abilityText;
        let abilityFullHrid;
        switch (ability) {
            case "autoAttack":
                abilityText = "Auto Attack";
                abilityFullHrid = "combatUnit.autoAttack";
                break;
            case "parry":
                abilityText = "Parry Attack";
                abilityFullHrid = "common:simulationResults.parryAttack";
                break;
            case "damageOverTime":
                abilityText = "Damage Over Time";
                abilityFullHrid = "common:simulationResults.damageOverTime";
                break;
            case "physicalThorns":
                abilityText = "Physical Thorns";
                abilityFullHrid = "combatStats.physicalThorns";
                break;
            case "elementalThorns":
                abilityText = "Elemental Thorns";
                abilityFullHrid = "combatStats.elementalThorns";
                break;
            case "retaliation":
                abilityText = "Retaliation";
                abilityFullHrid = "combatStats.retaliation";
                break;
            case 'blaze':
                abilityText = "Blaze";
                abilityFullHrid = "combatStats.blaze";
                break;
            default:
                abilityText = abilityDetailMap[ability].name;
                abilityFullHrid = "abilityNames." + ability;
                break;
        }

        let hitChance = ((100 * (damageInfo.casts - damageInfo.misses)) / damageInfo.casts).toFixed(1);
        let damagePerSecond = (damageInfo.damage / secondsSimulated).toFixed(2);
        let percentage = ((100 * damageInfo.damage) / totalDamage).toFixed(0);

        let row = createRow(
            ["col-md-5", "col-md-3 text-end", "col-md-2 text-end", "col-md-2 text-end"],
            [abilityText, hitChance + "%", damagePerSecond, percentage + "%"]
        );
        row.firstElementChild.setAttribute("data-i18n", abilityFullHrid);
        newChildren.push(row);
    }

    resultDiv.replaceChildren(...newChildren);
}

function createRow(columnClassNames, columnValues) {
    let row = createElement("div", "row");

    for (let i = 0; i < columnClassNames.length; i++) {
        let column = createElement("div", columnClassNames[i], columnValues[i]);
        row.appendChild(column);
    }

    return row;
}

function createElement(tagName, className, innerHTML = "", id = "") {
    let element = document.createElement(tagName);
    element.className = className;
    element.innerHTML = innerHTML;
    if (id) element.id = id;
    return element;
}

// #endregion

// #region Simulation Controls

function getPlayerSlotFromTab(tab) {
    const match = tab?.id?.match(/^player([1-5])-tab$/);
    return match?.[1] ?? null;
}

function getPlayerFormationOrder() {
    const visibleOrder = [...document.querySelectorAll("#playerTab .nav-link")]
        .map(getPlayerSlotFromTab)
        .filter(Boolean);
    return normalizePlayerFormation(visibleOrder);
}

function syncPlayerCheckboxOrder(formation) {
    const playerContainer = document.getElementById("playerCheckBox");
    if (!playerContainer) {
        return;
    }

    for (const slot of normalizePlayerFormation(formation)) {
        const checkboxRow = document.getElementById(`player${slot}`)?.closest(".form-check");
        if (checkboxRow) {
            playerContainer.appendChild(checkboxRow);
        }
    }
}

function restoreFixedPlayerSlotOrder() {
    const fixedSlotOrder = normalizePlayerFormation([]);
    const playerTab = document.getElementById("playerTab");
    if (!playerTab) {
        return fixedSlotOrder;
    }

    for (const slot of fixedSlotOrder) {
        const tabItem = document.getElementById(`player${slot}-tab`)?.closest(".nav-item");
        if (tabItem) {
            playerTab.appendChild(tabItem);
        }
    }

    playerTab.dataset.playerFormation = fixedSlotOrder.join(",");
    syncPlayerCheckboxOrder(fixedSlotOrder);
    updatePlayerCheckboxLabels();
    return fixedSlotOrder;
}

function normalizeRemappedPlayerLabel(label, destinationSlot) {
    const normalizedLabel = typeof label === "string" ? label.trim() : "";
    if (!normalizedLabel || /^Player\s+[1-5]$/i.test(normalizedLabel)) {
        return `Player ${destinationSlot}`;
    }
    return normalizedLabel;
}

function movePlayerLoadoutsToFixedSlots(sourceOrder) {
    const fixedSlotOrder = normalizePlayerFormation([]);
    const normalizedSourceOrder = normalizePlayerFormation(sourceOrder);
    const formationChanged = normalizedSourceOrder.some(
        (slot, index) => slot !== fixedSlotOrder[index],
    );
    if (!formationChanged) {
        restoreFixedPlayerSlotOrder();
        return;
    }

    savePreviousPlayer(currentPlayerTabId);
    const playerLabels = Object.fromEntries(fixedSlotOrder.map((slot) => [
        slot,
        getCleanPlayerTabName(slot) || "",
    ]));
    const remappedPlayerData = remapPlayerSlotValues(playerDataMap, normalizedSourceOrder);
    const remappedPlayerLabels = remapPlayerSlotValues(playerLabels, normalizedSourceOrder);

    for (const destinationSlot of fixedSlotOrder) {
        playerDataMap[destinationSlot] = remappedPlayerData[destinationSlot];
        const tab = document.getElementById(`player${destinationSlot}-tab`);
        if (tab) {
            tab.textContent = normalizeRemappedPlayerLabel(
                remappedPlayerLabels[destinationSlot],
                destinationSlot,
            );
        }
    }

    restoreFixedPlayerSlotOrder();
    updateNextPlayer(currentPlayerTabId);
    updateState();
    updateUI();
    buildScoreView?.refreshAll();
}

function initPlayerTabReordering() {
    const playerTab = document.getElementById("playerTab");
    if (!playerTab) {
        return;
    }

    restoreFixedPlayerSlotOrder();
    let draggedTabItem = null;

    const commitFormation = () => {
        movePlayerLoadoutsToFixedSlots(getPlayerFormationOrder());
    };
    const finishDragging = () => {
        if (!draggedTabItem) {
            return;
        }
        draggedTabItem.classList.remove("player-tab-dragging");
        draggedTabItem = null;
        commitFormation();
    };
    const moveDraggedTab = (clientX, clientY) => {
        if (!draggedTabItem) {
            return;
        }
        const targetTabItem = document.elementFromPoint(clientX, clientY)
            ?.closest("#playerTab .player-tab-item");
        if (!targetTabItem || targetTabItem === draggedTabItem) {
            return;
        }

        const bounds = targetTabItem.getBoundingClientRect();
        if (clientX < bounds.left + bounds.width / 2) {
            targetTabItem.before(draggedTabItem);
        } else {
            targetTabItem.after(draggedTabItem);
        }
    };

    document.addEventListener("mousemove", (event) => {
        if (!draggedTabItem) {
            return;
        }
        event.preventDefault();
        moveDraggedTab(event.clientX, event.clientY);
    });
    document.addEventListener("mouseup", finishDragging);
    document.addEventListener("touchmove", (event) => {
        if (!draggedTabItem || event.touches.length === 0) {
            return;
        }
        event.preventDefault();
        moveDraggedTab(event.touches[0].clientX, event.touches[0].clientY);
    }, { passive: false });
    document.addEventListener("touchend", finishDragging);
    document.addEventListener("touchcancel", finishDragging);

    for (const tabLink of playerTab.querySelectorAll(".nav-link")) {
        const tabItem = tabLink.closest(".nav-item");
        const slot = getPlayerSlotFromTab(tabLink);
        if (!tabItem || !slot) {
            continue;
        }

        tabItem.classList.add("player-tab-item");
        if (tabItem.querySelector(".player-tab-drag-handle")) {
            continue;
        }

        const dragHandle = document.createElement("button");
        dragHandle.type = "button";
        dragHandle.className = "player-tab-drag-handle";
        dragHandle.textContent = "↔";
        dragHandle.title = "Drag loadout to change formation / 拖动配装调整站位";
        dragHandle.setAttribute("aria-label", dragHandle.title);
        dragHandle.addEventListener("click", (event) => {
            event.preventDefault();
            event.stopPropagation();
        });
        dragHandle.addEventListener("mousedown", (event) => {
            if (event.button !== 0) {
                return;
            }
            event.preventDefault();
            event.stopPropagation();
            draggedTabItem = tabItem;
            tabItem.classList.add("player-tab-dragging");
            dragHandle.focus({ preventScroll: true });
        });
        dragHandle.addEventListener("touchstart", (event) => {
            if (event.touches.length === 0) {
                return;
            }
            event.preventDefault();
            event.stopPropagation();
            draggedTabItem = tabItem;
            tabItem.classList.add("player-tab-dragging");
            dragHandle.focus({ preventScroll: true });
        });
        dragHandle.addEventListener("keydown", (event) => {
            if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") {
                return;
            }

            const tabItems = [...playerTab.querySelectorAll(".player-tab-item")];
            const currentIndex = tabItems.indexOf(tabItem);
            const targetIndex = event.key === "ArrowLeft" ? currentIndex - 1 : currentIndex + 1;
            if (targetIndex < 0 || targetIndex >= tabItems.length) {
                return;
            }

            event.preventDefault();
            event.stopPropagation();
            if (event.key === "ArrowLeft") {
                tabItems[targetIndex].before(tabItem);
            } else {
                tabItems[targetIndex].after(tabItem);
            }
            commitFormation();
            dragHandle.focus();
        });
        tabItem.appendChild(dragHandle);
    }
}

document.addEventListener('DOMContentLoaded', function () {
    const simDungeonToggle = document.getElementById('simDungeonToggle');
    const playerContainer = document.getElementById('playerCheckBox');

    const player4Input = document.getElementById('player4');
    const player5Input = document.getElementById('player5');

    function addPlayers() {
        player4Input.parentElement.style.display = 'block';
        player5Input.parentElement.style.display = 'block';
    }

    function removePlayers() {
        player4Input.parentElement.style.display = 'none';
        player5Input.parentElement.style.display = 'none';
    }

    function updatePlayerNames() {
        updatePlayerCheckboxLabels();
    }

    function updatePlayersCheckbox(isCheck) {
        const boxes = playerContainer.querySelectorAll('.player-checkbox');
        boxes.forEach((checkBox) => { checkBox.checked = isCheck });
    }

    function updateDifficultySelect(isCheck) {
        const difficultySelect = document.getElementById('selectDifficulty');
        // disable last four option
        if (isCheck && Number(difficultySelect.value) >= 3) {
            difficultySelect.value = 0;
        }
        for (let i = 3; i < difficultySelect.options.length; i++) {
            difficultySelect.options[i].disabled = isCheck;
        }
    }

    simDungeonToggle.addEventListener('change', function () {
        if (simDungeonToggle.checked) {
            addPlayers();
            updatePlayersCheckbox(true);
            updateDifficultySelect(true);
        } else {
            removePlayers();
            updatePlayersCheckbox(false);
            updateDifficultySelect(false);
        }
        updatePlayerNames();
    });

    document.getElementById('buttonSimulationSetup').addEventListener('click', function () {
        updatePlayerNames();
    });
});

function onTabChange(event) {
    const nextPlayerTabId = event.target.getAttribute('href').substring(7);
    savePreviousPlayer(currentPlayerTabId);
    updateNextPlayer(nextPlayerTabId);
    currentPlayerTabId = nextPlayerTabId;
    updateState();
    updateUI();
    buildScoreView?.renderBanner();
    if (Object.keys(currentSimResults).length !== 0) {
        showSimulationResult(currentSimResults);
    }

    updateContent();
}

document.querySelectorAll('#playerTab .nav-link').forEach(tab => {
    tab.addEventListener('shown.bs.tab', onTabChange);
});

initPlayerTabReordering();

function initSimulationControls() {
    document.getElementById("buttonConsumablesPeriod").addEventListener("click", toggleConsumablesPeriod);
    let simulationTimeInput = document.getElementById("inputSimulationTime");
    simulationTimeInput.value = 24;

    const simulationRunsInput = document.getElementById("inputSimulationRuns");
    const totalDurationHint = document.getElementById("simulationTotalDurationHint");
    const fixedSeedToggle = document.getElementById("fixedSeedToggle");
    const simulationSeedInput = document.getElementById("inputSimulationSeed");
    const simulationWorkersSelect = document.getElementById("selectSimulationWorkers");
    const simulationWorkersRange = document.getElementById("simulationWorkersRange");

    const populateMainWorkerSelect = () => {
        if (!simulationWorkersSelect) return;
        const maxWorkers = getMaxWorkerCount(navigator.hardwareConcurrency);
        const defaultWorkers = getDefaultWorkerCount(maxWorkers);
        const current = getSavedWorkerCount(maxWorkers);
        const fallbackDefaultTag = i18next.language?.startsWith("zh") ? "默认" : "Default";
        const defaultTag = i18next.t("common:controls.defaultTag", {
            defaultValue: fallbackDefaultTag,
        }) || fallbackDefaultTag;
        simulationWorkersSelect.replaceChildren();
        for (let i = 1; i <= maxWorkers; i++) {
            const opt = document.createElement("option");
            opt.value = String(i);
            opt.textContent = i === defaultWorkers ? `${i} (${defaultTag})` : String(i);
            simulationWorkersSelect.appendChild(opt);
        }
        simulationWorkersSelect.value = String(current);
        if (simulationWorkersRange) simulationWorkersRange.textContent = `1~${maxWorkers}`;
    };
    populateMainWorkerSelect();
    simulationWorkersSelect?.addEventListener("change", () => {
        const count = saveWorkerCount(simulationWorkersSelect.value, navigator.hardwareConcurrency);
        simulationWorkersSelect.value = String(count);
        window.dispatchEvent(new CustomEvent("mwi-worker-count-changed", { detail: { count } }));
    });
    window.addEventListener("mwi-worker-count-changed", (ev) => {
        if (!simulationWorkersSelect) return;
        const next = ev?.detail?.count;
        if (next !== undefined && String(simulationWorkersSelect.value) !== String(next)) {
            simulationWorkersSelect.value = String(saveWorkerCount(next, navigator.hardwareConcurrency));
        }
    });

    const updateTotalDurationHint = () => {
        if (!totalDurationHint) return;
        const hours = Number(simulationTimeInput.value) || 0;
        const runs = normalizeRunCount(simulationRunsInput?.value);
        if (runs > 1 && hours > 0) {
            const total = Number((hours * runs).toFixed(2));
            totalDurationHint.textContent = i18next.language?.startsWith("zh")
                ? `合计 ${total} 小时（${runs} 次多核并行合并）`
                : `Total ${total} hours (${runs} runs merged in parallel)`;
            totalDurationHint.classList.remove("d-none");
        } else {
            totalDurationHint.classList.add("d-none");
        }
    };
    simulationTimeInput.addEventListener("input", updateTotalDurationHint);
    simulationTimeInput.addEventListener("change", updateTotalDurationHint);
    simulationRunsInput?.addEventListener("input", updateTotalDurationHint);
    simulationRunsInput?.addEventListener("change", updateTotalDurationHint);
    if (fixedSeedToggle && simulationSeedInput) {
        simulationSeedInput.disabled = !fixedSeedToggle.checked;
        fixedSeedToggle.addEventListener("change", () => {
            simulationSeedInput.disabled = !fixedSeedToggle.checked;
        });
    }
    updateTotalDurationHint();

    buttonStartSimulation.addEventListener("click", (event) => {
        let invalidElements = document.querySelectorAll(":invalid");
        if (invalidElements.length > 0) {
            invalidElements.forEach((element) => element.reportValidity());
            return;
        }
        savePreviousPlayer(currentPlayerTabId);

        const simDungeonToggle = document.getElementById("simDungeonToggle");
        const checkedPlayerSlots = [...document.querySelectorAll('.player-checkbox:checked')]
            .map((checkbox) => checkbox.id.replace('player', ''));
        selectedPlayers = orderSelectedPlayerSlots(
            [],
            checkedPlayerSlots,
        ).map(Number);

        if (selectedPlayers.length === 0) {
            showMessage(i18next.t("common:messages.selectPlayer"));
            return;
        }
        clearMessage();
        bootstrap.Modal.getInstance(document.getElementById("startSimulationModal"))?.hide();
        buttonStartSimulation.disabled = true;
        buttonStopSimulation.style.display = 'block';
        try {
            startSimulation(selectedPlayers);
        } catch (error) {
            pendingSimulationHistoryContext = null;
            buttonStartSimulation.disabled = false;
            buttonStopSimulation.style.display = 'none';
            showErrorModal(String(error));
        }
    });

    buttonStopSimulation.style.display = 'none';
    buttonStopSimulation.addEventListener("click", (event) => {
        pendingSimulationHistoryContext = null;
        if (activeMultiRunCancel) {
            activeMultiRunCancel();
            activeMultiRunCancel = null;
        }
        progressbar.style.width = "0%";
        progressbar.innerHTML = "0%";
        if (worker) {
            worker.terminate();
        }
        worker = createRustWorker();
        waitForWorkerReady(worker).catch(() => {});

        if (multiWorker) {
            multiWorker.terminate();
        }
        multiWorker = new Worker(new URL("multiWorker.js", import.meta.url));

        for (let worker of workerPool) {
            worker.worker.terminate();
        }

        buttonStartSimulation.disabled = false;
        buttonStopSimulation.style.display = 'none';
    });
}

function startSimulation(selectedPlayers) {
    pendingSimulationHistoryContext = null;
    lastSimulationExperienceSnapshot = { ...playerDataMap };
    let simLabyrinthToggle = document.getElementById("simLabyrinthToggle");

    let playersToSim = [];
    isHydratingSimulationPlayers = true;
    try {
        for (const selectedPlayer of selectedPlayers) {
            const j = Number(selectedPlayer);
            if (Number.isInteger(j) && j >= 1 && j <= 5) {
                updateNextPlayer(j);
                updateState();
                updateUI();
                player.hrid = "player" + j.toString();
                if (!simLabyrinthToggle.checked) {
                    for (let i = 0; i < 3; i++) {
                        if (food[i] && i < openingCombatDetails.combatStats.foodSlots) {
                            let consumable = new Consumable(food[i], triggerMap[food[i]]);
                            player.food[i] = consumable;
                        } else {
                            player.food[i] = null;
                        }

                        if (drinks[i] && itemDetailMap[drinks[i]] && i < openingCombatDetails.combatStats.drinkSlots) {
                            let consumable = new Consumable(drinks[i], triggerMap[drinks[i]]);
                            player.drinks[i] = consumable;
                        } else {
                            player.drinks[i] = null;
                        }
                    }
                }

                for (let i = 0; i < 5; i++) {
                    if (abilities[i] && player.intelligenceLevel >= abilitySlotsLevelRequirementList[i + 1]) {
                        let abilityLevelInput = document.getElementById("inputAbilityLevel_" + i);
                        let ability = new Ability(abilities[i], Number(abilityLevelInput.value), triggerMap[abilities[i]]);
                        player.abilities[i] = ability;
                    } else {
                        player.abilities[i] = null;
                    }
                }

                playersToSim.push(structuredClone(player));
            }
        }
        updateNextPlayer(currentPlayerTabId);
        updateState();
        updateUI();
    } finally {
        isHydratingSimulationPlayers = false;
    }

    let maxPlayerCombatLevel = 1;
    for (let player of playersToSim) {
        player.combatLevel = calcCombatLevel(player.staminaLevel, player.intelligenceLevel, player.defenseLevel, player.attackLevel, player.meleeLevel, player.rangedLevel, player.magicLevel);
        maxPlayerCombatLevel = Math.max(maxPlayerCombatLevel, player.combatLevel);
    }

    for (let player of playersToSim) {
        if ((maxPlayerCombatLevel / player.combatLevel) > 1.2) {
            const maxDebuffOnLevelGap = 0.9;
            let levelPercent = (maxPlayerCombatLevel / player.combatLevel) - 1.2;

            player.debuffOnLevelGap = -1 * Math.min(maxDebuffOnLevelGap, 3 * levelPercent);

            console.log("player " + player.hrid + " debuff on level gap: " + player.debuffOnLevelGap * 100 + "% for " + (maxPlayerCombatLevel / player.combatLevel));
        }
        else {
            player.debuffOnLevelGap = 0;
        }
    }

    const extra = getSelectedCombatExtras();
    extra.enableHpMpVisualization = document.getElementById("hpMpVisualizationToggle").checked;

    let simAllZonesToggle = document.getElementById("simAllZoneToggle");
    let simAllSoloToggle = document.getElementById("simAllSoloToggle");
    let simDungeonToggle = document.getElementById("simDungeonToggle");
    let zoneSelect = document.getElementById("selectZone");
    let dungeonSelect = document.getElementById("selectDungeon");
    let difficultySelect = document.getElementById("selectDifficulty");
    let labyrinthSelect = document.getElementById("selectLabyrinth");
    let roomLevelInput = document.getElementById("inputRoomLevel");
    let simulationTimeInput = document.getElementById("inputSimulationTime");
    let simulationTimeLimit = Number(simulationTimeInput.value) * ONE_HOUR;
    buttonStopSimulation.style.display = 'block';

    const crates = getSelectedLabyrinthCrates();

    if (!simAllZonesToggle.checked && !simAllSoloToggle.checked) {
        let simZone = null;
        let simLabyrinth = null;
        if (simLabyrinthToggle.checked) {
            let labyrinthHrid = labyrinthSelect.value;
            let roomLevel = Number(roomLevelInput.value);
            simLabyrinth = { labyrinthHrid: labyrinthHrid, roomLevel: roomLevel, crates: crates };
        } else {
            let zoneHrid = zoneSelect.value;
            let difficultyTier = Number(difficultySelect.value);
            if (simDungeonToggle.checked) {
                zoneHrid = dungeonSelect.value;
            }
            simZone = { zoneHrid: zoneHrid, difficultyTier: difficultyTier };
        }

        const runs = normalizeRunCount(document.getElementById("inputSimulationRuns")?.value);
        const useFixedSeed = document.getElementById("fixedSeedToggle")?.checked !== false;
        const baseSeedInput = document.getElementById("inputSimulationSeed")?.value;
        const seeds = resolveRunSeeds({ runs, useFixedSeed, baseSeed: baseSeedInput });

        pendingSimulationHistoryContext = captureSimulationHistoryContext(selectedPlayers);
        lastSimulationExperienceSnapshot = { ...pendingSimulationHistoryContext.snapshot.playerDataMap };
        simStartTime = Date.now();

        if (runs === 1) {
            let workerMessage = {
                type: "start_simulation",
                workerId: Math.floor(Math.random() * 1e9).toString(),
                players: playersToSim,
                zone: simZone,
                labyrinth: simLabyrinth,
                simulationTimeLimit: simulationTimeLimit,
                seed: seeds[0],
                extra: extra,
            };
            const handleSingleError = (err) => {
                pendingSimulationHistoryContext = null;
                buttonStartSimulation.disabled = false;
                buttonStopSimulation.style.display = "none";
                showErrorModal(String(err?.message || err));
            };
            const isNewWorker = !worker;
            if (!worker) {
                worker = createRustWorker();
            }
            worker.onmessage = onWorkerMessage;
            worker.onerror = (err) => handleSingleError(err?.message || "Simulation worker failed");
            if (isNewWorker || workerReadyPromises.has(worker)) {
                postWhenWorkerReady(worker, workerMessage, handleSingleError);
            } else {
                worker.postMessage(workerMessage);
            }
        } else {
            if (activeMultiRunCancel) {
                activeMultiRunCancel();
                activeMultiRunCancel = null;
            }
            const selectedWorkers = getSavedWorkerCount(navigator.hardwareConcurrency);
            const concurrency = Math.min(runs, getSimulationWorkerCount(navigator.hardwareConcurrency, navigator.deviceMemory, selectedWorkers));
            const poolWorkers = [];
            const taskProgress = new Array(runs).fill(0);
            const results = new Array(runs);
            let nextIndex = 0;
            let completed = 0;
            let cancelled = false;
            let settled = false;

            const cleanupPool = () => {
                while (poolWorkers.length > 0) {
                    const pw = poolWorkers.pop();
                    try { pw.terminate(); } catch { /* ignore */ }
                }
                activeMultiRunCancel = null;
            };

            const failPool = (error) => {
                if (settled || cancelled) return;
                settled = true;
                cleanupPool();
                pendingSimulationHistoryContext = null;
                buttonStartSimulation.disabled = false;
                buttonStopSimulation.style.display = "none";
                showErrorModal(String(error?.message || error));
            };

            const reportProgress = () => {
                const overall = taskProgress.reduce((sum, p) => sum + p, 0) / runs;
                const pct = Math.floor(100 * overall);
                const elapsed = ((Date.now() - simStartTime) / 1000).toFixed(2);
                progressbar.style.width = pct + "%";
                progressbar.innerHTML = `${pct}% (${completed}/${runs} · ${elapsed}s)`;
            };

            const assignTask = (pw) => {
                if (settled || cancelled || nextIndex >= runs) return;
                const idx = nextIndex++;
                const taskExtra = { ...extra, enableHpMpVisualization: idx === 0 && Boolean(extra.enableHpMpVisualization) };
                pw.onmessage = ({ data }) => {
                    if (settled || cancelled) return;
                    if (data.type === "simulation_progress") {
                        taskProgress[idx] = Math.max(taskProgress[idx], Math.min(1, Number(data.progress) || 0));
                        reportProgress();
                        if (idx === 0 && data.timeSeriesData && document.getElementById("hpMpVisualizationToggle").checked) {
                            updateChartsRealtime(data.timeSeriesData);
                        }
                    } else if (data.type === "simulation_result") {
                        results[idx] = data.simResult;
                        taskProgress[idx] = 1;
                        completed += 1;
                        reportProgress();
                        if (completed === runs) {
                            settled = true;
                            cleanupPool();
                            const merged = mergeSimResults(results, {
                                runs,
                                useFixedSeed,
                                baseSeed: useFixedSeed ? seeds[0] : null,
                                seeds,
                            });
                            const elapsed = ((Date.now() - simStartTime) / 1000).toFixed(2);
                            progressbar.style.width = "100%";
                            progressbar.innerHTML = `100% (${runs}/${runs} · ${elapsed}s)`;
                            showSimulationResult(merged);
                            void saveCompletedSimulationHistory(merged);
                            updateContent();
                            buttonStartSimulation.disabled = false;
                            buttonStopSimulation.style.display = "none";
                            document.getElementById("buttonShowAllSimData").style.display = "none";
                        } else {
                            assignTask(pw);
                        }
                    } else if (data.type === "simulation_error") {
                        failPool(data.error || "Simulation failed");
                    }
                };
                pw.onerror = (err) => failPool(err?.message || "Simulation worker failed");
                pw.onmessageerror = () => failPool("Could not read simulation worker response");
                try {
                    const msg = {
                        type: "start_simulation",
                        workerId: `${Date.now()}_${idx}`,
                        players: playersToSim,
                        zone: simZone,
                        labyrinth: simLabyrinth,
                        simulationTimeLimit: simulationTimeLimit,
                        seed: seeds[idx],
                        extra: taskExtra,
                    };
                    if (pw.__mwiReady) {
                        pw.postMessage(msg);
                    } else {
                        waitForWorkerReady(pw)
                            .then(() => {
                                pw.__mwiReady = true;
                                if (!settled && !cancelled) {
                                    pw.postMessage(msg);
                                }
                            })
                            .catch((err) => failPool(err));
                    }
                } catch (err) {
                    failPool(err);
                }
            };

            activeMultiRunCancel = () => {
                cancelled = true;
                settled = true;
                cleanupPool();
            };

            reportProgress();
            try {
                for (let w = 0; w < concurrency && !settled && !cancelled; w++) {
                    const pw = createRustWorker();
                    poolWorkers.push(pw);
                    assignTask(pw);
                }
            } catch (err) {
                failPool(err);
            }
        }
    } else if (simAllZonesToggle.checked || simAllSoloToggle.checked) {
        let targetHrids = {};

        if (simAllZonesToggle.checked) {
            Object.values(actionDetailMap)
                .filter(a =>
                    a.type === "/action_types/combat" &&
                    a.category !== "/action_categories/combat/dungeons" &&
                    a.combatZoneInfo.fightInfo.randomSpawnInfo.maxSpawnCount > 1 &&
                    document.getElementById(a.hrid)?.checked
                )
                .forEach(a => { targetHrids[a.hrid] = a; });
        }

        if (simAllSoloToggle.checked) {
            Object.values(actionDetailMap)
                .filter(a =>
                    a.type === "/action_types/combat" &&
                    a.category !== "/action_categories/combat/dungeons" &&
                    a.combatZoneInfo.fightInfo.randomSpawnInfo.maxSpawnCount === 1 &&
                    document.getElementById(a.hrid)?.checked
                )
                .forEach(a => { targetHrids[a.hrid] = a; });
        }

        let simHrids = Object.values(targetHrids)
            .sort((a, b) => a.sortIndex - b.sortIndex)
            .map(action => {
                let result = [];
                for (let difficultyTier = 0; difficultyTier <= action.maxDifficulty; difficultyTier++) {
                    result.push({ zoneHrid: action.hrid, difficultyTier: difficultyTier });
                }
                return result;
            })
            .flat();

        let workerMessage = {
            type: "start_simulation_all_zones",
            workerId: Math.floor(Math.random() * 1e9).toString(),
            players: playersToSim,
            zones: simHrids,
            simulationTimeLimit: simulationTimeLimit,
            extra: extra,
            workerCount: getSavedWorkerCount(navigator.hardwareConcurrency),
        };
        simStartTime = Date.now();
        if (!multiWorker) {
            multiWorker = new Worker(new URL("multiWorker.js", import.meta.url));
        }
        multiWorker.onmessage = onMultiWorkerMessage;
        multiWorker.postMessage(workerMessage);
    }
}

// read JSON file to simulate
document.getElementById("buttonUploadJSONSimulate").addEventListener("click", (event) => {
    let extra = {};
    extra.testServer = isTestServerMode();
    extra.mooPass = document.getElementById("mooPassToggle").checked;
    extra.comExp = 0;
    if (document.getElementById("comExpToggle").checked) {
        extra.comExp = Number(document.getElementById("comExpInput").value);
    }
    extra.comDrop = 0;
    if (document.getElementById("comDropToggle").checked) {
        extra.comDrop = Number(document.getElementById("comDropInput").value);
    }

    let fileInput = document.getElementById("inputUploadJSONSimulation");
    let file = fileInput.files[0];
    if (!file) {
        showMessage(i18next.t("common:messages.selectFile"));
        return;
    }

    let reader = new FileReader();
    reader.onload = function (event) {
        let fileContent = event.target.result;
        try {
            const jsonDataList = JSON.parse(fileContent);
            const simDataList = [];
            for (const key in jsonDataList) {
                if (jsonDataList[key].cases) {
                    const cases = getProductCases(jsonDataList[key], jsonDataList[key].cases);
                    simDataList.push(...cases);
                } else {
                    simDataList.push(jsonDataList[key]);
                }
            }
            if (!simDataList.length || simDataList.some(data => !data?.zone || !data.players)) {
                showMessage(i18next.t("common:messages.invalidFile"), "danger");
                return;
            }
            for (const key in simDataList) {
                const jsonData = simDataList[key];
                const playersToSim = Object.values(jsonData.players).map(
                    (player, index) => parsePlayerJson(player, `player${index + 1}`)
                );

                let maxPlayerCombatLevel = 1.0;
                for (let player of playersToSim) {
                    player.combatLevel = calcCombatLevel(player.staminaLevel, player.intelligenceLevel, player.defenseLevel, player.attackLevel, player.meleeLevel, player.rangedLevel, player.magicLevel);
                    maxPlayerCombatLevel = Math.max(maxPlayerCombatLevel, player.combatLevel);
                }

                for (let player of playersToSim) {
                    if ((maxPlayerCombatLevel / player.combatLevel) > 1.2) {
                        const maxDebuffOnLevelGap = 0.9;
                        let levelPercent = Math.floor(((maxPlayerCombatLevel / player.combatLevel) - 1.2) * 100) / 100;
                        player.debuffOnLevelGap = -1 * Math.min(maxDebuffOnLevelGap, 3 * levelPercent);
                        console.log("player " + player.hrid + " debuff on level gap: " + player.debuffOnLevelGap * 100 + "% for " + (maxPlayerCombatLevel / player.combatLevel));
                    }
                    else {
                        player.debuffOnLevelGap = 0;
                    }
                }

                const simulationTimeLimit = (jsonData.simulationTimeLimit || 24) * ONE_HOUR;
                const simName = jsonData.name || `Json ${key}`;
                const zoneHrid = jsonData.zone;
                if (zoneHrid === "all") {
                    let targetHrids = {};

                    if (simAllZonesToggle.checked) {
                        Object.values(actionDetailMap)
                            .filter(a =>
                                a.type === "/action_types/combat" &&
                                a.category !== "/action_categories/combat/dungeons" &&
                                a.combatZoneInfo.fightInfo.randomSpawnInfo.maxSpawnCount > 1
                            )
                            .forEach(a => { targetHrids[a.hrid] = a; });
                    }

                    let simHrids = Object.values(targetHrids)
                        .sort((a, b) => a.sortIndex - b.sortIndex)
                        .map(action => {
                            let result = [];
                            for (let difficultyTier = 0; difficultyTier <= action.maxDifficulty; difficultyTier++) {
                                result.push({ zoneHrid: action.hrid, difficultyTier: difficultyTier });
                            }
                            return result;
                        })
                        .flat();

                    let workerMessage = {
                        simulationName: simName,
                        type: "start_simulation_all_zones",
                        workerId: Math.floor(Math.random() * 1e9).toString(),
                        players: playersToSim,
                        zones: simHrids,
                        simulationTimeLimit: simulationTimeLimit,
                        extra : extra
                    };
                    const worker = createRustWorker();
                    worker.onmessage = mainWorkerOnMessage;
                    postWhenWorkerReady(worker, workerMessage, (err) => console.error(err));
                    workerPool.push({
                        workerId: workerMessage.workerId,
                        worker: worker,
                    });
                } else {
                    let difficultyTier = jsonData.difficultyTier || 0;
                    let workerMessage = {
                        simulationName: simName,
                        type: "start_simulation",
                        workerId: Math.floor(Math.random() * 1e9).toString(),
                        players: playersToSim,
                        zone: { zoneHrid: zoneHrid, difficultyTier: difficultyTier },
                        simulationTimeLimit: simulationTimeLimit,
                        extra : extra
                    };
                    const worker = createRustWorker();
                    worker.onmessage = mainWorkerOnMessage;
                    postWhenWorkerReady(worker, workerMessage, (err) => console.error(err));
                    workerPool.push({
                        workerId: workerMessage.workerId,
                        worker: worker,
                    });
                }
            }
            showMessage(i18next.t("common:messages.taskCreated"), "success");
        } catch (error) {
            console.warn("Unable to import simulation tasks.", error);
            showMessage(i18next.t("common:messages.invalidFile"), "danger");
        }
    }
    reader.readAsText(file);
});


// #endregion

// #region WipeEvents

function renderWipeEvents(simResult) {
    const selector = document.getElementById('wipeEventSelector');
    const logsContainer = document.getElementById('wipeLogsContainer');
    const waveBadge = document.getElementById('wipeWaveBadge');
    const timeInfo = document.getElementById('wipeTimeInfo');

    selector.innerHTML = '';
    logsContainer.innerHTML = '';

    if (!simResult.wipeEvents || simResult.wipeEvents.length === 0) {
        selector.innerHTML = `<option value="-1" data-i18n="common:noWipeEvents">No Wipe Events</option>`;
        logsContainer.innerHTML = `<div class="text-center py-4" data-i18n="common:noWipeEventsDetected">No Wipe Events Detected</div>`;
        waveBadge.textContent = '';
        timeInfo.textContent = '';
        return;
    }

    simResult.wipeEvents.forEach((event, index) => {
        const wave = event.wave || '?';
        // const time = (event.simulationTime / 1e9).toFixed(2);
        // const timestamp = new Date(event.timestamp).toLocaleTimeString();

        const option = document.createElement('option');
        option.value = index;
        option.textContent = `#${index + 1} - 波次: ${wave}`;
        selector.appendChild(option);
    });

    selector.value = 0;
    renderSelectedWipeEvent(0, simResult);

    selector.addEventListener('change', () => {
        renderSelectedWipeEvent(selector.value, simResult);
    });
}

// 渲染选中的团灭事件
function renderSelectedWipeEvent(index, simResult) {
    const logsContainer = document.getElementById('wipeLogsContainer');
    const waveBadge = document.getElementById('wipeWaveBadge');
    const timeInfo = document.getElementById('wipeTimeInfo');

    logsContainer.innerHTML = '';

    if (index < 0 || index >= simResult.wipeEvents.length) {
        logsContainer.innerHTML = `<div class="text-center py-4" data-i18n="common:noWipeEvents">No Wipe Events</div>`;
        waveBadge.textContent = '';
        timeInfo.textContent = '';
        return;
    }

    const wipeEvent = simResult.wipeEvents[index];
    const wave = wipeEvent.wave || '?';
    const time = (wipeEvent.simulationTime / 1e9).toFixed(2);
    const timestamp = new Date(wipeEvent.timestamp).toLocaleString();

    waveBadge.textContent = `波次: ${wave}`;
    timeInfo.textContent = `模拟时间: ${time}s | 记录时间: ${timestamp}`;

    const logsByTime = groupLogsByTime(wipeEvent.logs);

    const baseTime = logsByTime.length > 0 ? logsByTime[0].time : 0;

    logsByTime.forEach(group => {
        const timeGroupElement = document.createElement('div');
        timeGroupElement.className = 'log-time-group';

        const relativeTime = (group.time - baseTime) / 1e9;

        // 时间标题
        const timeHeader = document.createElement('div');
        timeHeader.className = 'log-time-header';
        timeHeader.textContent = `[${relativeTime.toFixed(2)}s] [Wave#${group.wave}]`;
        timeGroupElement.appendChild(timeHeader);

        // 事件列表
        const eventsList = document.createElement('div');
        eventsList.className = 'log-events';

        const damagedPlayers = new Set();

        group.logs.forEach(log => {
            const eventElement = document.createElement('div');
            eventElement.className = 'log-event';

            damagedPlayers.add(log.target);

            const sourceSpan = document.createElement('span');
            sourceSpan.className = 'log-source';
            if (log.ability === "damageOverTime") {
                sourceSpan.textContent = log.target;
            } else if(log.source == 'UNKNOWN_SOURCE') {
                sourceSpan.textContent = 'UNKNOWN';
            } else {
                sourceSpan.setAttribute('data-i18n', `monsterNames.${log.source}`);
                sourceSpan.textContent = log.source;
            }

            const castSpan = document.createElement('span');
            castSpan.className = 'log-cast';
            castSpan.setAttribute('data-i18n', `common:cast`);
            castSpan.textContent = ' cast ';

            const abilitySpan = document.createElement('span');
            abilitySpan.className = 'log-ability';
            if (log.ability === "autoAttack") {
                abilitySpan.setAttribute('data-i18n', 'combatUnit.autoAttack');
                abilitySpan.textContent = 'Auto Attack';
            } else if (log.ability === "physicalThorns") {
                abilitySpan.setAttribute('data-i18n', `combatStats.physicalThorns`);
                abilitySpan.textContent = 'Physical Thorns';
            } else if (log.ability === "elementalThorns") {
                abilitySpan.setAttribute('data-i18n', `combatStats.elementalThorns`);
                abilitySpan.textContent = 'Elemental Thorns';
            } else if (log.ability === "retaliation") {
                abilitySpan.setAttribute('data-i18n', `combatStats.retaliation`);
                abilitySpan.textContent = 'Retaliation';
            } else if (log.ability === "damageOverTime") {
                abilitySpan.setAttribute('data-i18n', `common:simulationResults.damageOverTime`);
                abilitySpan.textContent = 'Damage Over Time';
            } else {
                abilitySpan.setAttribute('data-i18n', `abilityNames.${log.ability}`);
                abilitySpan.textContent = log.ability;
            }

            const toSpan = document.createElement('span');
            toSpan.className = 'log-to';
            toSpan.setAttribute('data-i18n', `common:to`);
            toSpan.textContent = ' to ';

            const targetSpan = document.createElement('span');
            targetSpan.className = 'log-target';
            targetSpan.textContent = log.target;

            const dealDamageSpan = document.createElement('span');
            dealDamageSpan.className = 'log-deal-damage';
            dealDamageSpan.setAttribute('data-i18n', `common:dealDamage`);
            dealDamageSpan.textContent = ' deal damage ';

            const damageDoneSpan = document.createElement('span');
            damageDoneSpan.className = 'log-damage-done';
            damageDoneSpan.textContent = log.damage;
            if (log.isCrit) {
                damageDoneSpan.style.fontWeight = 'bold';
                damageDoneSpan.textContent += '!!!';
            }

            eventElement.appendChild(sourceSpan);
            eventElement.appendChild(castSpan);
            eventElement.appendChild(abilitySpan);
            eventElement.appendChild(toSpan);
            eventElement.appendChild(targetSpan);
            eventElement.appendChild(dealDamageSpan);
            eventElement.appendChild(damageDoneSpan);
            eventElement.appendChild(document.createTextNode(` , HP ${log.beforeHp} → ${log.afterHp}`));

            eventsList.appendChild(eventElement);
        });

        timeGroupElement.appendChild(eventsList);

        const lastLog = group.logs[group.logs.length - 1];
        const playersHpElement = document.createElement('div');

        const playerHpTitle = document.createElement('span');
        playerHpTitle.className = 'log-players-hp';
        playerHpTitle.setAttribute('data-i18n', `common:playersHp`);
        playerHpTitle.textContent = 'Players HP: ';
        playersHpElement.appendChild(playerHpTitle);

        lastLog.playersHp.forEach((player, idx) => {
            const playerElement = document.createElement('span');
            playerElement.className = 'log-player-hp';
            playerElement.textContent = `${player.hrid}: ${player.current}/${player.max}`;

            if (player.current <= 0) {
                playerElement.style.color = document.body.classList.contains('dark-mode') ? '#FF6347' : '#CC0000';
            } else if (damagedPlayers.has(player.hrid)) {
                playerElement.style.color = document.body.classList.contains('dark-mode') ? '#00BFFF' : '#007BFF';
            }

            if (idx > 0) {
                playersHpElement.appendChild(document.createTextNode(' | '));
            }
            playersHpElement.appendChild(playerElement);
        });
        const spacer = document.createElement('div');
        spacer.style.height = '15px';
        logsContainer.appendChild(spacer);
        timeGroupElement.appendChild(playersHpElement);
        logsContainer.appendChild(timeGroupElement);
    });

    // 更新汉化
    updateContent()
}

// 按时间分组日志
function groupLogsByTime(logs) {
    const groups = [];
    let currentGroup = null;

    logs.forEach(log => {
        if (!currentGroup || currentGroup.time !== log.time) {
            currentGroup = {
                time: log.time,
                wave: log.wave,
                logs: [log]
            };
            groups.push(currentGroup);
        } else {
            currentGroup.logs.push(log);
        }
    });

    groups.forEach(group => {
        let hpMap = {};
        if (group.logs.length > 0) {
            group.logs[0].playersHp.forEach(p => {
                hpMap[p.hrid] = { current: p.current, max: p.max };
            });
        }
        group.logs.forEach(log => {
            if (hpMap[log.target]) {
                hpMap[log.target].current = log.afterHp;
            }
        });
        group.logs.forEach(log => {
            log.playersHp = Object.entries(hpMap).map(([hrid, val]) => ({
                hrid,
                current: val.current,
                max: val.max
            }));
        });
    });

    return groups;
}

// #endregion


// #region Equipment Sets

function initEquipmentSetsModal() {
    let equipmentSetsModal = document.getElementById("equipmentSetsModal");
    equipmentSetsModal.addEventListener("show.bs.modal", equipmentSetsModalShownHandler);

    let equipmentSetNameInput = document.getElementById("inputEquipmentSetName");
    equipmentSetNameInput.addEventListener("input", (event) => equipmentSetNameChangedHandler(event));

    let createEquipmentSetButton = document.getElementById("buttonCreateNewEquipmentSet");
    createEquipmentSetButton.addEventListener("click", createNewEquipmentSetHandler);
}

function equipmentSetsModalShownHandler() {
    resetNewEquipmentSetControls();
    updateEquipmentSetList();
}

function resetNewEquipmentSetControls() {
    let equipmentSetNameInput = document.getElementById("inputEquipmentSetName");
    equipmentSetNameInput.value = "";

    let createEquipmentSetButton = document.getElementById("buttonCreateNewEquipmentSet");
    createEquipmentSetButton.disabled = true;
}

function updateEquipmentSetList() {
    let newChildren = [];
    let equipmentSets = loadEquipmentSets();

    for (const equipmentSetName of Object.keys(equipmentSets)) {
        let row = createElement("div", "row mb-2");

        let nameCol = createElement("div", "col align-self-center", equipmentSetName);
        row.appendChild(nameCol);

        let loadButtonCol = createElement("div", "col-md-auto");
        let loadButton = createElement("button", "btn btn-primary", "Load");
        loadButton.setAttribute("data-i18n", "common:controls.load");
        loadButton.setAttribute("type", "button");
        loadButton.addEventListener("click", (_) => loadEquipmentSetHandler(equipmentSetName));
        loadButtonCol.appendChild(loadButton);
        row.appendChild(loadButtonCol);

        let saveButtonCol = createElement("div", "col-md-auto");
        let saveButton = createElement("button", "btn btn-primary", "Save");
        saveButton.setAttribute("data-i18n", "common:controls.save");
        saveButton.setAttribute("type", "button");
        saveButton.addEventListener("click", (_) => updateEquipmentSetHandler(equipmentSetName));
        saveButtonCol.appendChild(saveButton);
        row.appendChild(saveButtonCol);

        let deleteButtonCol = createElement("div", "col-md-auto");
        let deleteButton = createElement("button", "btn btn-danger", "Delete");
        deleteButton.setAttribute("data-i18n", "common:controls.delete");
        deleteButton.setAttribute("type", "button");
        deleteButton.addEventListener("click", (_) => deleteEquipmentSetHandler(equipmentSetName));
        deleteButtonCol.appendChild(deleteButton);
        row.appendChild(deleteButtonCol);

        newChildren.push(row);
    }

    let equipmentSetList = document.getElementById("equipmentSetList");
    equipmentSetList.replaceChildren(...newChildren);

    updateContent();
}

function equipmentSetNameChangedHandler(event) {
    let invalid = false;

    if (event.target.value.length == 0) {
        invalid = true;
    }

    let equipmentSets = loadEquipmentSets();
    if (equipmentSets[event.target.value]) {
        invalid = true;
    }

    let createEquipmentSetButton = document.getElementById("buttonCreateNewEquipmentSet");
    createEquipmentSetButton.disabled = invalid;
}

function createNewEquipmentSetHandler() {
    let equipmentSetNameInput = document.getElementById("inputEquipmentSetName");
    let equipmentSetName = equipmentSetNameInput.value;

    let equipmentSet = getEquipmentSetFromUI();
    let equipmentSets = loadEquipmentSets();
    equipmentSets[equipmentSetName] = equipmentSet;
    saveEquipmentSets(equipmentSets);

    resetNewEquipmentSetControls();
    updateEquipmentSetList();
}

function loadEquipmentSetHandler(name) {
    let equipmentSets = loadEquipmentSets();
    loadEquipmentSetIntoUI(equipmentSets[name]);
}

function updateEquipmentSetHandler(name) {
    let equipmentSet = getEquipmentSetFromUI();
    let equipmentSets = loadEquipmentSets();
    equipmentSets[name] = equipmentSet;
    saveEquipmentSets(equipmentSets);
}

function deleteEquipmentSetHandler(name) {
    let equipmentSets = loadEquipmentSets();
    delete equipmentSets[name];
    saveEquipmentSets(equipmentSets);

    updateEquipmentSetList();
}

function loadEquipmentSets() {
    return JSON.parse(localStorage.getItem("equipmentSets")) ?? {};
}

function saveEquipmentSets(equipmentSets) {
    localStorage.setItem("equipmentSets", JSON.stringify(equipmentSets));
}

function getEquipmentSetFromUI() {
    let equipmentSet = {
        levels: {},
        equipment: {},
        food: {},
        drinks: {},
        abilities: {},
        triggerMap: {},
        houseRooms: {},
        achievements: {},
        guildCombatBuffLevels: {},
    };

    ["stamina", "intelligence", "attack", "melee", "defense", "ranged", "magic"].forEach((skill) => {
        let levelInput = document.getElementById("inputLevel_" + skill);
        equipmentSet.levels[skill] = Number(levelInput.value);
    });

    ["head", "body", "legs", "feet", "hands", "weapon", "off_hand", "pouch", "neck", "earrings", "ring", "back", "charm"].forEach((type) => {
        let equipmentSelect = document.getElementById("selectEquipment_" + type);
        let enhancementLevelInput = document.getElementById("inputEquipmentEnhancementLevel_" + type);

        equipmentSet.equipment[type] = {
            equipment: equipmentSelect.value,
            enhancementLevel: Number(enhancementLevelInput.value),
        };
    });

    for (let i = 0; i < 3; i++) {
        let foodSelect = document.getElementById("selectFood_" + i);
        equipmentSet.food[i] = foodSelect.value;
    }

    for (let i = 0; i < 3; i++) {
        let drinkSelect = document.getElementById("selectDrink_" + i);
        equipmentSet.drinks[i] = drinkSelect.value;
    }

    for (let i = 0; i < 5; i++) {
        let abilitySelect = document.getElementById("selectAbility_" + i);
        let abilityLevelInput = document.getElementById("inputAbilityLevel_" + i);
        equipmentSet.abilities[i] = {
            ability: abilitySelect.value,
            level: Number(abilityLevelInput.value),
        };
    }

    equipmentSet.triggerMap = triggerMap;

    equipmentSet.abilityLevels = captureAbilityLevels();
    equipmentSet.learnedAbilityLevels = { ...learnedAbilityLevels };
    equipmentSet.houseRooms = player.houseRooms;
    equipmentSet.achievements = player.achievements;
    equipmentSet.guildCombatBuffLevels = player.guildCombatBuffLevels;
    equipmentSet.labyrinth = normalizeLabyrinthUpgrades(player.labyrinthUpgrades);
    equipmentSet.personalBuffs = normalizePersonalBuffs(player.personalBuffs);
    equipmentSet.talismans = normalizeTalismans(talismanPanel?.getConfig() ?? player.talismans);

    return equipmentSet;
}

function fixTriggerMap(triggerMap) {
    let delKeys = []
    for (const key of Object.keys(triggerMap)) {
        let err = false;
        if (null == triggerMap[key]) {
            triggerMap[key] = [];
        }
        for (const trigger of triggerMap[key]) {
            if (!combatTriggerConditionDetailMap[trigger.conditionHrid]) {
                err = true;
                break;
            }
        }
        if (err) {
            delKeys.push(key);
        }
    }
    for (const key of delKeys) {
        delete triggerMap[key];
    }
}

function loadEquipmentSetIntoUI(equipmentSet) {
    player.talismans = normalizeTalismans(equipmentSet);
    talismanPanel?.setConfig(player.talismans);
    knownAbilityLevels = normalizeAbilityLevels(equipmentSet);
    learnedAbilityLevels = normalizeLearnedAbilityLevels(equipmentSet);
    ["stamina", "intelligence", "attack", "melee", "defense", "ranged", "magic"].forEach((skill) => {
        let levelInput = document.getElementById("inputLevel_" + skill);
        if (skill == "melee" && !equipmentSet.levels["meleeLevel"] && equipmentSet.levels["powerLevel"]) {
            equipmentSet.levels["meleeLevel"] = equipmentSet.levels["powerLevel"];
        }
        levelInput.value = equipmentSet.levels[skill] ?? 1;
    });

    ["head", "body", "legs", "feet", "hands", "weapon", "off_hand", "pouch", "neck", "earrings", "ring", "back", "charm"].forEach((type) => {
        let equipmentSelect = document.getElementById("selectEquipment_" + type);
        let enhancementLevelInput = document.getElementById("inputEquipmentEnhancementLevel_" + type);

        let currentEquipment = equipmentSet.equipment[type];
        if (currentEquipment !== undefined) {
            equipmentSelect.value = currentEquipment.equipment;
            enhancementLevelInput.value = currentEquipment.enhancementLevel;
        } else {
            equipmentSelect.value = "";
            enhancementLevelInput.value = 0;
        }
    });

    for (let i = 0; i < 3; i++) {
        let foodSelect = document.getElementById("selectFood_" + i);
        foodSelect.value = equipmentSet.food[i];
    }

    for (let i = 0; i < 3; i++) {
        let drinkSelect = document.getElementById("selectDrink_" + i);
        drinkSelect.value = equipmentSet.drinks[i].replace("power", "melee");
    }

    let hasSpecial = false;
    if (equipmentSet.abilities && Object.keys(equipmentSet.abilities).length == 5) {
        hasSpecial = true;
    }

    for (let i = 0; i < (hasSpecial ? 5 : 4); i++) {
        let abilitySlot = hasSpecial ? i : (i + 1);
        let abilitySelect = document.getElementById("selectAbility_" + abilitySlot);
        let abilityLevelInput = document.getElementById("inputAbilityLevel_" + abilitySlot);

        if (hasSpecial && i == 0 && (
            equipmentSet.abilities[i].ability == "/abilities/aqua_aura" ||
            equipmentSet.abilities[i].ability == "/abilities/flame_aura" ||
            equipmentSet.abilities[i].ability == "/abilities/sylvan_aura"
        )
        ) {
            equipmentSet.abilities[i].ability = "/abilities/mystic_aura";
        }

        if (equipmentSet.abilities[i].ability == "/abilities/arcane_reflection") {
            equipmentSet.abilities[i].ability = "/abilities/retribution";
        }

        abilitySelect.value = equipmentSet.abilities[i].ability;
        abilityLevelInput.value = equipmentSet.abilities[i].level;
    }

    triggerMap = equipmentSet.triggerMap;
    fixTriggerMap(triggerMap);

    setHouseRoomsAndAchievements(equipmentSet);
    setGuildCombatBuffLevels(resolveImportedGuildCombatShrineLevels(equipmentSet));
    player.labyrinthUpgrades = normalizeLabyrinthUpgrades(equipmentSet.labyrinth ?? equipmentSet.labyrinthUpgrades);
    updateLabyrinthUpgradeUI();
    player.personalBuffs = normalizePersonalBuffs(equipmentSet.personalBuffs);
    syncPersonalBuffsUiFromPlayer();

    updateState();
    updateUI();

    updateContent();
}

// #endregion

// #region Error Handling

let messageTimer;

function clearMessage() {
    clearTimeout(messageTimer);
    const message = document.getElementById("pageMessage");
    message.textContent = "";
    message.className = "";
}

function showMessage(text, type = "warning") {
    clearMessage();
    const message = document.getElementById("pageMessage");
    message.className = `alert alert-${type} shadow-sm py-2 px-3`;
    message.textContent = text;
    messageTimer = setTimeout(clearMessage, type === "success" ? 2500 : 4500);
}

function initErrorHandling() {
    window.addEventListener("error", (event) => {
        showErrorModal(event.message);
    });

    let copyErrorButton = document.getElementById("buttonCopyError");
    copyErrorButton.addEventListener("click", (event) => {
        let errorInput = document.getElementById("inputError");
        navigator.clipboard.writeText(errorInput.value);
    });
}

function initImportExportModal() {
    let exportSetButton = document.getElementById("buttonExportSet");
    exportSetButton.addEventListener("click", (event) => {
        savePreviousPlayer(currentPlayerTabId);
        const activeTab = document.querySelector('#importTab .nav-link.active');
        if (activeTab.id === 'group-combat-tab') {
            doGroupExport();
        } else if (activeTab.id === 'solo-tab') {
            doSoloExport();
        }
    });

    let importSetButton = document.getElementById("buttonImportSet");
    importSetButton.addEventListener("click", (event) => {
        const activeTab = document.querySelector('#importTab .nav-link.active');
        if (activeTab.id === 'group-combat-tab') {
            doGroupImport();
        } else if (activeTab.id === 'solo-tab') {
            doSoloImport();
        }
        updateState();
        updateUI();
        resetImportInputs();
        fetchPrices();
        setTimeout(() => {
            partyLoadoutPresetsController?.recordCurrentPartyAndSyncAll();
        }, 60);
    });
}

function resetImportInputs() {
    document.getElementById('inputSetGroupCombatAll').value = '';
    document.getElementById('inputSetGroupCombatplayer1').value = '';
    document.getElementById('inputSetGroupCombatplayer2').value = '';
    document.getElementById('inputSetGroupCombatplayer3').value = '';
    document.getElementById('inputSetGroupCombatplayer4').value = '';
    document.getElementById('inputSetGroupCombatplayer5').value = '';
    document.getElementById('inputSetSolo').value = '';
}

async function copyLoadout(data, successKey) {
    try {
        await navigator.clipboard.writeText(JSON.stringify(data));
        showMessage(i18next.t(successKey), "success");
    } catch (err) {
        console.warn("Unable to copy loadout.", err);
        showMessage(i18next.t("common:messages.copyFailed"), "danger");
    }
}

function doGroupExport() {
    return copyLoadout(playerDataMap, "common:messages.groupCopied");
}

function doSoloExport() {
    let zoneSelect = document.getElementById("selectZone");
    let simulationTimeInput = document.getElementById("inputSimulationTime");
    let equipmentArray = [];
    for (const item in player.equipment) {
        if (player.equipment[item] != null) {
            equipmentArray.push({
                "itemLocationHrid": player.equipment[item].gameItem.equipmentDetail.type.replaceAll("equipment_types", "item_locations"),
                "itemHrid": player.equipment[item].hrid,
                "enhancementLevel": player.equipment[item].enhancementLevel
            });
        }
    }
    let playerArray = {
        "attackLevel": player.attackLevel,
        "magicLevel": player.magicLevel,
        "meleeLevel": player.meleeLevel,
        "rangedLevel": player.rangedLevel,
        "defenseLevel": player.defenseLevel,
        "staminaLevel": player.staminaLevel,
        "intelligenceLevel": player.intelligenceLevel,
        "equipment": equipmentArray
    };
    let abilitiesArray = [];
    for (let i = 0; i < 5; i++) {
        let abilityLevelInput = document.getElementById("inputAbilityLevel_" + i);
        let abilityName = document.getElementById("selectAbility_" + i);
        abilitiesArray[i] = { "abilityHrid": abilityName.value, "level": abilityLevelInput.value };
    }
    let drinksArray = [];
    for (let i = 0; i < drinks?.length; i++) {
        drinksArray.push({ "itemHrid": drinks[i] });
    }
    let foodArray = [];
    for (let i = 0; i < food?.length; i++) {
        foodArray.push({ "itemHrid": food[i] });
    }
    let state = {
        player: playerArray,
        talismans: normalizeTalismans(player.talismans),
        food: { "/action_types/combat": foodArray },
        drinks: { "/action_types/combat": drinksArray },
        abilities: abilitiesArray,
        abilityLevels: captureAbilityLevels(),
        learnedAbilityLevels: { ...learnedAbilityLevels },
        triggerMap: triggerMap,
        zone: zoneSelect.value,
        simulationTime: simulationTimeInput.value,
        houseRooms: player.houseRooms,
        achievements: player.achievements,
        guildCombatBuffLevels: player.guildCombatBuffLevels,
        labyrinth: normalizeLabyrinthUpgrades(player.labyrinthUpgrades),
        personalBuffs: normalizePersonalBuffs(player.personalBuffs),
    };
    return copyLoadout(state, "common:messages.soloCopied");
}

function getPlayerTabName(playerId) {
    const playerName = getCleanPlayerTabName(playerId);
    return /^Player\s*\d+$/i.test(playerName) ? "" : playerName;
}

function normalizePlayerImportData(playerId, value) {
    const importData = JSON.parse(value);
    const pendingLoadout = pendingImporterLoadoutNames.get(String(playerId));
    pendingImporterLoadoutNames.delete(String(playerId));

    if (
        !importData.loadoutName &&
        pendingLoadout &&
        Date.now() - pendingLoadout.capturedAt < 10000
    ) {
        importData.loadoutName = pendingLoadout.name;
    }

    if (!importData.characterName) {
        const playerName = getPlayerTabName(playerId);
        if (playerName) {
            importData.characterName = playerName;
        }
    }

    if (typeof importData.characterName === "string" && importData.characterName.trim()) {
        const playerTab = document.getElementById(`player${playerId}-tab`);
        if (playerTab) {
            playerTab.textContent = importData.characterName.trim();
        }
    }

    return JSON.stringify(importData);
}

function setPlayerData(playerId, inputElementId) {
    const inputElement = document.getElementById(inputElementId);
    const value = inputElement ? inputElement.value.trim() : "";

    // Only set the value in the map if it's not null, undefined, or empty
    if (value) {
        playerDataMap[playerId] = normalizePlayerImportData(playerId, value);
        return true;
    }
    return false;
}

function doGroupImport() {
    let needUpdateCurrentTab = false;
    const value = document.getElementById("inputSetGroupCombatAll")?.value || "";
    if (!value.trim()) {
        for (let i of ['1', '2', '3', '4', '5']) {
            if (setPlayerData(i, "inputSetGroupCombatplayer" + i) && currentPlayerTabId == i) {
                needUpdateCurrentTab = true;
            }
        }
    } else {
        playerDataMap = JSON.parse(value);
        for (let i of ['1', '2', '3', '4', '5']) {
            if (typeof playerDataMap[i] === "string") {
                playerDataMap[i] = normalizePlayerImportData(i, playerDataMap[i]);
            }
        }
        needUpdateCurrentTab = true;
    }

    if (needUpdateCurrentTab) {
        updateNextPlayer(currentPlayerTabId);
    }
    updatePlayerCheckboxLabels();
    buildScoreView?.refreshAll();
}

function doSoloImport() {
    let importSet = document.getElementById("inputSetSolo").value;
    importSet = JSON.parse(importSet);
    player.talismans = normalizeTalismans(importSet);
    talismanPanel?.setConfig(player.talismans);
    knownAbilityLevels = normalizeAbilityLevels(importSet);
    learnedAbilityLevels = normalizeLearnedAbilityLevels(importSet);
    player.labyrinthUpgrades = normalizeLabyrinthUpgrades(importSet.labyrinth ?? importSet.labyrinthUpgrades);
    updateLabyrinthUpgradeUI();
    player.personalBuffs = normalizePersonalBuffs(importSet.personalBuffs);
    syncPersonalBuffsUiFromPlayer();
    player.guildCombatBuffs = Array.isArray(importSet.guildCombatBuffs)
        ? structuredClone(importSet.guildCombatBuffs)
        : [];
    setGuildCombatBuffLevels(resolveImportedGuildCombatShrineLevels(importSet));
    ["stamina", "intelligence", "attack", "melee", "defense", "ranged", "magic"].forEach((skill) => {
        let levelInput = document.getElementById("inputLevel_" + skill);
        if (skill == "melee" && !importSet.player["meleeLevel"] && importSet.player["powerLevel"]) {
            importSet.player["meleeLevel"] = importSet.player["powerLevel"];
        }
        levelInput.value = importSet.player[skill + "Level"];
    });

    ["head", "body", "legs", "feet", "hands", "off_hand", "pouch", "neck", "earrings", "ring", "back", "charm"].forEach((type) => {
        let equipmentSelect = document.getElementById("selectEquipment_" + type);
        let enhancementLevelInput = document.getElementById("inputEquipmentEnhancementLevel_" + type);
        let currentEquipment = importSet.player.equipment.find(item => item.itemLocationHrid === "/item_locations/" + type);
        if (currentEquipment !== undefined) {
            equipmentSelect.value = currentEquipment.itemHrid;
            enhancementLevelInput.value = currentEquipment.enhancementLevel;
        } else {
            equipmentSelect.value = "";
            enhancementLevelInput.value = 0;
        }
    });

    let weaponSelect = document.getElementById("selectEquipment_weapon");
    let weaponEnhancementLevelInput = document.getElementById("inputEquipmentEnhancementLevel_weapon");
    let mainhandWeapon = importSet.player.equipment.find(item => item.itemLocationHrid === "/item_locations/main_hand");
    let twohandWeapon = importSet.player.equipment.find(item => item.itemLocationHrid === "/item_locations/two_hand");
    if (mainhandWeapon !== undefined) {
        weaponSelect.value = mainhandWeapon.itemHrid;
        weaponEnhancementLevelInput.value = mainhandWeapon.enhancementLevel;
    } else if (twohandWeapon !== undefined) {
        weaponSelect.value = twohandWeapon.itemHrid;
        weaponEnhancementLevelInput.value = twohandWeapon.enhancementLevel;
    } else {
        weaponSelect.value = "";
        weaponEnhancementLevelInput.value = 0;
    }
    importSet.drinks = importSet.drinks["/action_types/combat"];
    importSet.food = importSet.food["/action_types/combat"];
    for (let i = 0; i < 3; i++) {
        let drinkSelect = document.getElementById("selectDrink_" + i);
        let foodSelect = document.getElementById("selectFood_" + i);
        if (importSet.drinks[i] != null) {
            drinkSelect.value = importSet.drinks[i].itemHrid.replace('power', 'melee');
        } else {
            drinkSelect.value = "";
        }
        if (importSet.food[i] != null) {
            foodSelect.value = importSet.food[i].itemHrid;
        } else {
            foodSelect.value = "";
        }
    }

    let hasSpecial = false;
    if (importSet.abilities && Object.keys(importSet.abilities).length == 5) {
        hasSpecial = true;
    }

    for (let i = 0; i < (hasSpecial ? 5 : 4); i++) {
        let abilitySlot = hasSpecial ? i : (i + 1);
        let abilitySelect = document.getElementById("selectAbility_" + abilitySlot);
        let abilityLevelInput = document.getElementById("inputAbilityLevel_" + abilitySlot);

        if (hasSpecial && i == 0 && (
            importSet.abilities[i].abilityHrid == "/abilities/aqua_aura" ||
            importSet.abilities[i].abilityHrid == "/abilities/flame_aura" ||
            importSet.abilities[i].abilityHrid == "/abilities/sylvan_aura"
        )
        ) {
            importSet.abilities[i].abilityHrid = "/abilities/mystic_aura";
        }

        if (importSet.abilities[i].abilityHrid == "/abilities/arcane_reflection") {
            importSet.abilities[i].abilityHrid = "/abilities/retribution";
        }

        if (importSet.abilities[i] != null) {
            abilitySelect.value = importSet.abilities[i].abilityHrid;
            abilityLevelInput.value = String(importSet.abilities[i].level);
        } else {
            abilitySelect.value = "";
            abilityLevelInput.value = "1";
        }
    }

    if (importSet.triggerMap) {
        triggerMap = importSet.triggerMap;
        fixTriggerMap(triggerMap);
    }

    setHouseRoomsAndAchievements(importSet);

    if ("zone" in importSet) {
        setSimulationZoneSelection(importSet["zone"]);
    }

    if ("simulationTime" in importSet) {
        let simulationDuration = document.getElementById("inputSimulationTime");
        simulationDuration.value = importSet["simulationTime"];
    }
    savePreviousPlayer(currentPlayerTabId);
    buildScoreView?.refreshAll();
}

function savePreviousPlayer(playerId) {
    // Keep the serialized slot in sync even when a control has not emitted its
    // change event yet (for example, when Save is clicked while an input is focused).
    updateState();
    let zoneSelect = document.getElementById("selectZone");
    let simulationTimeInput = document.getElementById("inputSimulationTime");
    let equipmentArray = [];
    for (const item in player.equipment) {
        if (player.equipment[item] != null) {
            equipmentArray.push({
                "itemLocationHrid": player.equipment[item].gameItem.equipmentDetail.type.replaceAll("equipment_types", "item_locations"),
                "itemHrid": player.equipment[item].hrid,
                "enhancementLevel": player.equipment[item].enhancementLevel
            });
        }
    }
    let playerArray = {
        "attackLevel": player.attackLevel,
        "magicLevel": player.magicLevel,
        "meleeLevel": player.meleeLevel,
        "rangedLevel": player.rangedLevel,
        "defenseLevel": player.defenseLevel,
        "staminaLevel": player.staminaLevel,
        "intelligenceLevel": player.intelligenceLevel,
        "equipment": equipmentArray
    };
    let abilitiesArray = [];
    for (let i = 0; i < 5; i++) {
        let abilityLevelInput = document.getElementById("inputAbilityLevel_" + i);
        let abilityName = document.getElementById("selectAbility_" + i);
        abilitiesArray[i] = { "abilityHrid": abilityName.value, "level": abilityLevelInput.value };
    }
    let drinksArray = [];
    for (let i = 0; i < drinks?.length; i++) {
        drinksArray.push({ "itemHrid": drinks[i] });
    }
    let foodArray = [];
    for (let i = 0; i < food?.length; i++) {
        foodArray.push({ "itemHrid": food[i] });
    }
    let importMetadata = {};
    try {
        const previousImportData = JSON.parse(playerDataMap[playerId]);
        const simulatorStateKeys = new Set([
            "player",
            "talismans",
            "belt",
            "talismanBelt",
            "slottedTalismans",
            "characterTalismans",
            "characterTalismanMap",
            "profileTalismans",
            "loginTalismans",
            "food",
            "drinks",
            "abilities", "abilityLevels", "learnedAbilityLevels",
            "triggerMap",
            "zone",
            "simulationTime",
            "houseRooms",
            "achievements",
            "guildCombatBuffLevels",
            "guildShrineLevels",
            "shrines",
            "guildShrine",
            "guildShrines",
            "guildBuffs",
            "guildBuffLevelMap",
            "guildBuffLevels",
            "guildBuffLevelDict",
            "guildBuffMap",
            "guildBuffDict",
            "characterGuildBuffMap",
            "characterGuildBuffDict",
            "characterGuildBuffs",
            "characterGuildBuffLevelMap",
            "characterGuildBuffLevelDict",
            "guildBuildingLevelMap",
            "guildBuildingLevelDict",
            "labyrinth", "labyrinthUpgrades",
            "personalBuffs",
        ]);
        for (const [key, value] of Object.entries(previousImportData)) {
            if (!simulatorStateKeys.has(key)) {
                importMetadata[key] = value;
            }
        }
    } catch (error) {
        console.warn("Unable to preserve player import metadata.", error);
    }

    let state = {
        ...importMetadata,
        player: playerArray,
        talismans: normalizeTalismans(player.talismans),
        food: { "/action_types/combat": foodArray },
        drinks: { "/action_types/combat": drinksArray },
        abilities: abilitiesArray,
        abilityLevels: captureAbilityLevels(),
        learnedAbilityLevels: { ...learnedAbilityLevels },
        triggerMap: triggerMap,
        zone: zoneSelect.value,
        simulationTime: simulationTimeInput.value,
        houseRooms: player.houseRooms,
        achievements: player.achievements,
        guildCombatBuffLevels: player.guildCombatBuffLevels,
        labyrinth: normalizeLabyrinthUpgrades(player.labyrinthUpgrades),
        personalBuffs: normalizePersonalBuffs(player.personalBuffs),
    };
    try {
        playerDataMap[playerId] = JSON.stringify(state);
    } catch (err) {
        console.warn("Unable to save player loadout.", err);
        showMessage(i18next.t("common:messages.saveFailed"), "danger");
    }
}

function updateNextPlayer(currentPlayerNumber) {
    let playerImportData = playerDataMap[currentPlayerNumber];
    let importSet = JSON.parse(playerImportData);
    player.talismans = normalizeTalismans(importSet);
    talismanPanel?.setConfig(player.talismans);
    knownAbilityLevels = normalizeAbilityLevels(importSet);
    learnedAbilityLevels = normalizeLearnedAbilityLevels(importSet);
    player.labyrinthUpgrades = normalizeLabyrinthUpgrades(importSet.labyrinth ?? importSet.labyrinthUpgrades);
    updateLabyrinthUpgradeUI();
    player.personalBuffs = normalizePersonalBuffs(importSet.personalBuffs);
    syncPersonalBuffsUiFromPlayer();
    player.guildCombatBuffs = Array.isArray(importSet.guildCombatBuffs)
        ? structuredClone(importSet.guildCombatBuffs)
        : [];
    setGuildCombatBuffLevels(resolveImportedGuildCombatShrineLevels(importSet));
    ["stamina", "intelligence", "attack", "melee", "defense", "ranged", "magic"].forEach((skill) => {
        let levelInput = document.getElementById("inputLevel_" + skill);
        if (skill == "melee" && !importSet.player["meleeLevel"] && importSet.player["powerLevel"]) {
            importSet.player["meleeLevel"] = importSet.player["powerLevel"];
        }
        levelInput.value = importSet.player[skill + "Level"];
    });

    ["head", "body", "legs", "feet", "hands", "off_hand", "pouch", "neck", "earrings", "ring", "back", "charm"].forEach((type) => {

        let equipmentSelect = document.getElementById("selectEquipment_" + type);
        let enhancementLevelInput = document.getElementById("inputEquipmentEnhancementLevel_" + type);
        let currentEquipment = importSet.player.equipment.find(item => item.itemLocationHrid === "/item_locations/" + type);
        if (currentEquipment !== undefined) {
            equipmentSelect.value = currentEquipment.itemHrid;
            enhancementLevelInput.value = currentEquipment.enhancementLevel;
        } else {
            equipmentSelect.value = "";
            enhancementLevelInput.value = 0;
        }
    });

    let weaponSelect = document.getElementById("selectEquipment_weapon");
    let weaponEnhancementLevelInput = document.getElementById("inputEquipmentEnhancementLevel_weapon");
    let mainhandWeapon = importSet.player.equipment.find(item => item.itemLocationHrid === "/item_locations/main_hand");
    let twohandWeapon = importSet.player.equipment.find(item => item.itemLocationHrid === "/item_locations/two_hand");
    if (mainhandWeapon !== undefined) {
        weaponSelect.value = mainhandWeapon.itemHrid;
        weaponEnhancementLevelInput.value = mainhandWeapon.enhancementLevel;
    } else if (twohandWeapon !== undefined) {
        weaponSelect.value = twohandWeapon.itemHrid;
        weaponEnhancementLevelInput.value = twohandWeapon.enhancementLevel;
    } else {
        weaponSelect.value = "";
        weaponEnhancementLevelInput.value = 0;
    }
    importSet.drinks = importSet.drinks["/action_types/combat"];
    importSet.food = importSet.food["/action_types/combat"];
    for (let i = 0; i < 3; i++) {
        let drinkSelect = document.getElementById("selectDrink_" + i);
        let foodSelect = document.getElementById("selectFood_" + i);
        if (importSet.drinks[i] != null) {
            drinkSelect.value = importSet.drinks[i].itemHrid.replace('power', 'melee');
        } else {
            drinkSelect.value = "";
        }
        if (importSet.food[i] != null) {
            foodSelect.value = importSet.food[i].itemHrid;
        } else {
            foodSelect.value = "";
        }
    }

    let hasSpecial = false;
    if (importSet.abilities && Object.keys(importSet.abilities).length == 5) {
        hasSpecial = true;
    }

    for (let i = 0; i < (hasSpecial ? 5 : 4); i++) {
        let abilitySlot = hasSpecial ? i : (i + 1);
        let abilitySelect = document.getElementById("selectAbility_" + abilitySlot);
        let abilityLevelInput = document.getElementById("inputAbilityLevel_" + abilitySlot);

        if (hasSpecial && i == 0 && (
            importSet.abilities[i].abilityHrid == "/abilities/aqua_aura" ||
            importSet.abilities[i].abilityHrid == "/abilities/flame_aura" ||
            importSet.abilities[i].abilityHrid == "/abilities/sylvan_aura"
        )
        ) {
            importSet.abilities[i].abilityHrid = "/abilities/mystic_aura";
        }

        if (importSet.abilities[i].abilityHrid == "/abilities/arcane_reflection") {
            importSet.abilities[i].abilityHrid = "/abilities/retribution";
        }

        if (importSet.abilities[i] != null) {
            abilitySelect.value = importSet.abilities[i].abilityHrid;
            abilityLevelInput.value = String(importSet.abilities[i].level);
        } else {
            abilitySelect.value = "";
            abilityLevelInput.value = "1";
        }
    }

    if (importSet.triggerMap) {
        triggerMap = importSet.triggerMap;
        fixTriggerMap(triggerMap);
    }

    setHouseRoomsAndAchievements(importSet);
}

// #region Loadout Comparison

function interpolateTextFallback(fallback, values = {}) {
    return Object.entries(values).reduce(
        (result, [key, value]) => result.replaceAll(`{{${key}}}`, String(value)),
        fallback,
    );
}

function normalizeLoadoutMetadataText(value) {
    return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

function updatePlayerCheckboxLabels() {
    for (let playerNumber = 1; playerNumber <= 5; playerNumber++) {
        const playerName = getCleanPlayerTabName(playerNumber) || `Player ${playerNumber}`;
        document.querySelectorAll(`label[for="player${playerNumber}"]`).forEach((label) => {
            label.textContent = playerName;
        });
    }
    refreshPersonalBuffsSummary();
}

const TEAM_COMPARISON_SECTION_ORDER = [
    "team",
    "levels",
    "equipment",
    "talismans",
    "abilities",
    "food",
    "drinks",
    "triggers",
    "houseRooms",
    "achievements",
];

const TEAM_COMPARISON_LEVEL_LABELS = {
    staminaLevel: ["skillNames./skills/stamina", "Stamina"],
    intelligenceLevel: ["skillNames./skills/intelligence", "Intelligence"],
    attackLevel: ["skillNames./skills/attack", "Attack"],
    meleeLevel: ["skillNames./skills/melee", "Melee"],
    defenseLevel: ["skillNames./skills/defense", "Defense"],
    rangedLevel: ["skillNames./skills/ranged", "Ranged"],
    magicLevel: ["skillNames./skills/magic", "Magic"],
};

const TEAM_COMPARISON_EQUIPMENT_LABELS = {
    head: ["characterItemsUtil.head", "Head"],
    neck: ["characterItemsUtil.neck", "Neck"],
    earrings: ["characterItemsUtil.earrings", "Earrings"],
    body: ["characterItemsUtil.body", "Body"],
    legs: ["characterItemsUtil.legs", "Legs"],
    feet: ["characterItemsUtil.feet", "Feet"],
    hands: ["characterItemsUtil.hands", "Hands"],
    ring: ["characterItemsUtil.ring", "Ring"],
    weapon: ["characterItemsUtil.mainHand", "Weapon"],
    off_hand: ["characterItemsUtil.offHand", "Offhand"],
    pouch: ["characterItemsUtil.pouch", "Pouch"],
    back: ["characterItemsUtil.back", "Back"],
    charm: ["characterItemsUtil.charm", "Charm"],
};

function getTeamComparisonText(key, fallback, values = {}) {
    try {
        if (typeof i18next !== "undefined" && i18next.isInitialized) {
            const translationKey = `common:teamComparison.${key}`;
            const translated = i18next.t(translationKey, values);
            if (typeof translated === "string" && translated !== translationKey) {
                return translated;
            }
        }
    } catch (error) {
        console.warn("Unable to translate team comparison text.", error);
    }
    return interpolateTextFallback(fallback, values);
}

function getLocalizedGameText(key, fallback) {
    try {
        if (typeof i18next !== "undefined" && i18next.isInitialized) {
            const translated = i18next.t(key);
            if (typeof translated === "string" && translated !== key) {
                return translated;
            }
        }
    } catch (error) {
        console.warn("Unable to translate game data text.", error);
    }
    return fallback;
}

function humanizeHrid(hrid) {
    const text = String(hrid || "").split("/").filter(Boolean).pop() || "";
    return text
        .replaceAll("_", " ")
        .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function setTeamPresetComparisonStatus(message = "", style = "muted") {
    const status = document.getElementById("teamPresetComparisonStatus");
    if (!status) {
        return;
    }
    status.textContent = message;
    status.classList.remove("text-muted", "text-success", "text-danger", "text-warning");
    status.classList.add(`text-${style}`);
}

function getCurrentComparisonPlayerSlots() {
    const checkedPlayerSlots = [...document.querySelectorAll(".player-checkbox:checked")]
        .filter((checkbox) => checkbox.closest(".form-check")?.style.display !== "none")
        .map((checkbox) => checkbox.id.replace("player", ""));
    return checkedPlayerSlots;
}

function getCurrentComparisonPlayerNames() {
    return Object.fromEntries(normalizePlayerFormation([]).map((slot) => [
        slot,
        getCleanPlayerTabName(slot) || "",
    ]));
}

function captureCurrentLoadoutComparison() {
    const currentSlots = getCurrentComparisonPlayerSlots();
    const currentPlayerNames = getCurrentComparisonPlayerNames();
    const playerDataMapForComparison = {};
    const comparableSlots = [];
    const skippedSlots = [];

    for (const slot of currentSlots) {
        let playerData;
        try {
            playerData = JSON.parse(playerDataMap[slot]);
        } catch (error) {
            error.slot = slot;
            throw error;
        }
        const loadoutName = normalizeLoadoutMetadataText(
            playerData.loadoutName || playerData.loadoutMeta?.name,
        );
        if (!loadoutName) {
            skippedSlots.push({
                slot,
                characterName: normalizeLoadoutMetadataText(
                    playerData.characterName
                    || playerData.characterMeta?.name
                    || currentPlayerNames[slot],
                ),
            });
            continue;
        }
        comparableSlots.push(slot);
        playerDataMapForComparison[slot] = playerDataMap[slot];
    }

    const baselineRequest = {
        selectedPlayers: comparableSlots,
        playerDataMap: playerDataMapForComparison,
        playerNames: currentPlayerNames,
    };
    return {
        baselineRequest,
        currentSlots,
        currentPlayerNames,
        skippedSlots,
        references: buildPrivateLoadoutReferences(baselineRequest),
    };
}

function createPrivateLoadoutBaselineRequestId() {
    if (globalThis.crypto?.randomUUID) {
        return globalThis.crypto.randomUUID();
    }
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function requestPrivateLoadoutBaselines(references, timeoutMs = 20000) {
    if (document.documentElement.dataset[PRIVATE_LOADOUT_BASELINE_BRIDGE_ATTRIBUTE] !== "1") {
        return Promise.resolve({ errorCode: "bridge-unavailable", results: [] });
    }

    const requestId = createPrivateLoadoutBaselineRequestId();
    return new Promise((resolve) => {
        let timeoutId;
        const cleanup = () => {
            clearTimeout(timeoutId);
            document.removeEventListener(PRIVATE_LOADOUT_BASELINE_RESPONSE_EVENT, handleResponse);
        };
        const handleResponse = (event) => {
            let response;
            try {
                response = typeof event.detail === "string" ? JSON.parse(event.detail) : null;
            } catch {
                return;
            }
            if (response?.requestId !== requestId) {
                return;
            }
            cleanup();
            resolve(response);
        };

        document.addEventListener(PRIVATE_LOADOUT_BASELINE_RESPONSE_EVENT, handleResponse);
        timeoutId = setTimeout(() => {
            cleanup();
            resolve({ requestId, errorCode: "timeout", results: [] });
        }, timeoutMs);

        document.dispatchEvent(new CustomEvent(PRIVATE_LOADOUT_BASELINE_REQUEST_EVENT, {
            detail: JSON.stringify({ requestId, references }),
        }));
    });
}

function getPrivateLoadoutFallbackReason(reason) {
    const reasons = {
        "bridge-unavailable": "未检测到新版私有同步脚本",
        "server-error": "服务器数据读取失败",
        timeout: "等待服务器配装超时",
        "missing-reference": "预设快照中缺少角色名或配装名",
        "missing-character": "服务器中找不到该角色",
        "ambiguous-character": "服务器中有多个同名角色，无法确定",
        "missing-loadout": "该角色在服务器中没有这个配装",
        "ambiguous-loadout": "该角色有多个同名配装，无法确定",
        "invalid-server-data": "服务器上的配装数据不完整",
        "invalid-response": "私有同步脚本返回了无效配装",
    };
    const fallback = reasons[reason] || "未能匹配服务器配装";
    return getTeamComparisonText(`fallbackReasons.${reason}`, fallback);
}

function getPrivateLoadoutReferenceLabel(reference) {
    const character = reference.characterName || reference.characterId
        || getTeamComparisonText("unknownCharacter", "Unknown character");
    const loadout = reference.loadoutName || reference.loadoutId
        || getTeamComparisonText("unknownLoadout", "Unknown loadout");
    return `${character}-${loadout}`;
}

function appendPrivateLoadoutResolutionSummary(summary, resolution) {
    const notice = document.createElement("div");
    notice.className = resolution.matchedSlots.length > 0 && resolution.fallbackSlots.length === 0
        ? "alert alert-info py-2 mt-2 mb-0"
        : "alert alert-warning py-2 mt-2 mb-0";

    const message = document.createElement("div");
    if (resolution.matchedSlots.length > 0 && resolution.fallbackSlots.length === 0) {
        message.textContent = getTeamComparisonText(
            "serverMatched",
            "Matched {{count}} latest game loadouts from the private server.",
            { count: resolution.matchedSlots.length },
        );
    } else if (resolution.usesServerData) {
        message.textContent = getTeamComparisonText(
            "serverPartiallyMatched",
            "Matched {{matched}} server loadouts; {{fallback}} named loadouts could not be matched and were skipped.",
            {
                matched: resolution.matchedSlots.length,
                fallback: resolution.fallbackSlots.length,
            },
        );
    } else {
        message.textContent = getTeamComparisonText(
            "serverNotMatched",
            "No named loadouts could be matched on the private server.",
        );
    }
    notice.appendChild(message);

    if (resolution.fallbackSlots.length > 0) {
        const list = document.createElement("ul");
        list.className = "mb-0 mt-1 ps-4 small";
        for (const fallback of resolution.fallbackSlots) {
            const item = document.createElement("li");
            const slot = getTeamComparisonText("slot", "Slot {{slot}}", { slot: fallback.slot });
            item.textContent = `${slot} · ${getPrivateLoadoutReferenceLabel(fallback.reference)}: ${getPrivateLoadoutFallbackReason(fallback.reason)}`;
            list.appendChild(item);
        }
        notice.appendChild(list);
    }
    if (resolution.skippedSlots?.length > 0) {
        const skipped = document.createElement("div");
        skipped.className = "small mt-1";
        skipped.textContent = getTeamComparisonText(
            "manualSkipped",
            "Skipped {{count}} manually configured players without a recorded loadout name.",
            { count: resolution.skippedSlots.length },
        );
        notice.appendChild(skipped);
    }
    summary.appendChild(notice);
}

function resolveItemName(itemHrid) {
    if (!itemHrid) {
        return getTeamComparisonText("none", "None");
    }
    return getLocalizedGameText(
        `itemNames.${itemHrid}`,
        itemDetailMap[itemHrid]?.name || humanizeHrid(itemHrid),
    );
}

function resolveAbilityName(abilityHrid) {
    if (!abilityHrid) {
        return getTeamComparisonText("none", "None");
    }
    return getLocalizedGameText(
        `abilityNames.${abilityHrid}`,
        abilityDetailMap[abilityHrid]?.name || humanizeHrid(abilityHrid),
    );
}

function resolveHouseRoomName(roomHrid) {
    return getLocalizedGameText(
        `houseRoomNames.${roomHrid}`,
        houseRoomDetailMap[roomHrid]?.name || humanizeHrid(roomHrid),
    );
}

function resolveAchievementName(achievementHrid) {
    return getLocalizedGameText(
        `achievementNames.${achievementHrid}`,
        achievementDetailMap[achievementHrid]?.name || humanizeHrid(achievementHrid),
    );
}

function resolveEquipmentLocationName(locationHrid) {
    const location = String(locationHrid || "").split("/").filter(Boolean).pop() || "";
    const [translationKey, fallback] = TEAM_COMPARISON_EQUIPMENT_LABELS[location]
        || ["", humanizeHrid(location)];
    return translationKey ? getLocalizedGameText(translationKey, fallback) : fallback;
}

function formatEquipmentComparisonValue(value) {
    if (!value?.itemHrid) {
        return getTeamComparisonText("none", "None");
    }
    return `${resolveItemName(value.itemHrid)} +${Number(value.enhancementLevel) || 0}`;
}

function formatAbilityComparisonValue(value) {
    if (!value?.abilityHrid) {
        return getTeamComparisonText("none", "None");
    }
    return `${resolveAbilityName(value.abilityHrid)} Lv${Number(value.level) || 1}`;
}

function formatCharacterIdentity(identity) {
    if (identity?.name) {
        return identity.name;
    }
    if (identity?.id) {
        return `#${identity.id}`;
    }
    return getTeamComparisonText("none", "None");
}

function formatTeamComparisonValue(change, side) {
    const value = change[side];
    switch (change.kind) {
        case "membership":
            return getTeamComparisonText(value ? "present" : "absent", value ? "Selected" : "Not selected");
        case "character":
            return formatCharacterIdentity(value);
        case "level":
        case "houseRoom":
            return String(value);
        case "equipment":
            return formatEquipmentComparisonValue(value);
        case "ability":
            return formatAbilityComparisonValue(value);
        case "talisman":
            return value.length ? value.map(entry => `${getTalismanModifierLabel(entry.hrid)} Lv${entry.grade}`).join(" / ") : getTeamComparisonText("none", "None");
        case "consumable":
            return resolveItemName(value);
        case "triggers":
            return getTeamComparisonText(
                "triggerCount",
                "{{count}} trigger groups",
                { count: side === "before" ? change.beforeCount : change.afterCount },
            );
        case "achievement":
            return getTeamComparisonText(value ? "completed" : "notCompleted", value ? "Completed" : "Not completed");
        default:
            return String(value ?? "");
    }
}

function formatNumericDifference(before, after) {
    const difference = Number(after) - Number(before);
    return difference > 0 ? `+${difference}` : String(difference);
}

function formatTeamComparisonDifference(change) {
    switch (change.kind) {
        case "membership":
            return getTeamComparisonText(change.after ? "added" : "removed", change.after ? "Added" : "Removed");
        case "level":
        case "houseRoom":
            return formatNumericDifference(change.before, change.after);
        case "equipment":
            if (!change.before) return getTeamComparisonText("added", "Added");
            if (!change.after) return getTeamComparisonText("removed", "Removed");
            if (change.before.itemHrid === change.after.itemHrid) {
                return formatNumericDifference(change.before.enhancementLevel, change.after.enhancementLevel);
            }
            return getTeamComparisonText("replaced", "Replaced");
        case "ability":
            if (!change.before?.abilityHrid) return getTeamComparisonText("added", "Added");
            if (!change.after?.abilityHrid) return getTeamComparisonText("removed", "Removed");
            if (change.before.abilityHrid === change.after.abilityHrid) {
                return formatNumericDifference(change.before.level, change.after.level);
            }
            return getTeamComparisonText("adjusted", "Adjusted");
        case "consumable":
            if (!change.before) return getTeamComparisonText("added", "Added");
            if (!change.after) return getTeamComparisonText("removed", "Removed");
            return getTeamComparisonText("replaced", "Replaced");
        case "triggers":
            return getTeamComparisonText(
                "differenceCount",
                "{{count}} adjustments",
                { count: change.differenceCount },
            );
        case "achievement":
            return getTeamComparisonText(
                change.after ? "completedChange" : "cancelledChange",
                change.after ? "Completed" : "Removed",
            );
        case "character":
            return getTeamComparisonText("replaced", "Replaced");
        default:
            return getTeamComparisonText("adjusted", "Adjusted");
    }
}

function resolveTeamComparisonItemLabel(change) {
    switch (change.kind) {
        case "membership":
            return getTeamComparisonText("membership", "Party Status");
        case "character":
            return getTeamComparisonText("character", "Character");
        case "level": {
            const [translationKey, fallback] = TEAM_COMPARISON_LEVEL_LABELS[change.field]
                || ["", change.field];
            return translationKey ? getLocalizedGameText(translationKey, fallback) : fallback;
        }
        case "talisman":
            return getTeamComparisonText("talismanSlot", "Talisman {{slot}}", { slot: change.index + 1 });
        case "equipment":
            return change.locationHrid === "/item_locations/belt" ? getTeamComparisonText("talismanBelt", "Talisman Belt") : resolveEquipmentLocationName(change.locationHrid);
        case "ability":
            return getTeamComparisonText(
                "abilitySlot",
                "Ability Slot {{slot}}",
                { slot: change.index + 1 },
            );
        case "consumable":
            return getTeamComparisonText(
                "consumableSlot",
                "Slot {{slot}}",
                { slot: change.index + 1 },
            );
        case "triggers":
            return getTeamComparisonText("sections.triggers", "Triggers");
        case "houseRoom":
            return resolveHouseRoomName(change.hrid);
        case "achievement":
            return resolveAchievementName(change.hrid);
        default:
            return change.kind;
    }
}

function getTeamComparisonBaselineSlot(playerComparison) {
    return playerComparison.baselineSlot
        || (playerComparison.baselineData ? playerComparison.slot : null);
}

function getTeamComparisonCurrentSlot(playerComparison) {
    return playerComparison.currentSlot
        || (playerComparison.currentData ? playerComparison.slot : null);
}

function formatTeamComparisonPlayerSlot(playerComparison) {
    const baselineSlot = getTeamComparisonBaselineSlot(playerComparison);
    const currentSlot = getTeamComparisonCurrentSlot(playerComparison);
    const formatSlot = (slot) => getTeamComparisonText(
        "slot",
        "Slot {{slot}}",
        { slot },
    );
    if (baselineSlot && currentSlot && baselineSlot !== currentSlot) {
        return `${formatSlot(baselineSlot)} → ${formatSlot(currentSlot)}`;
    }
    return formatSlot(currentSlot || baselineSlot || playerComparison.slot);
}

function getTeamComparisonCharacterName(playerComparison, preset, side) {
    const isBaseline = side === "baseline";
    const playerData = isBaseline ? playerComparison.baselineData : playerComparison.currentData;
    const comparisonSlot = isBaseline
        ? getTeamComparisonBaselineSlot(playerComparison)
        : getTeamComparisonCurrentSlot(playerComparison);
    const serializedName = playerData?.characterName || playerData?.characterMeta?.name;
    if (typeof serializedName === "string" && serializedName.trim()) {
        return serializedName.trim();
    }
    if (isBaseline && preset.playerNames?.[comparisonSlot]) {
        return preset.playerNames[comparisonSlot];
    }
    if (!isBaseline && comparisonSlot) {
        const tabName = getCleanPlayerTabName(comparisonSlot);
        if (tabName) {
            return tabName;
        }
    }
    return `Player ${comparisonSlot || playerComparison.slot}`;
}

function appendTeamComparisonTableCell(row, tagName, text, className = "") {
    const cell = document.createElement(tagName);
    cell.textContent = text;
    if (className) {
        cell.className = className;
    }
    row.appendChild(cell);
    return cell;
}

function renderCurrentLoadoutComparison(baseline, comparison, resolution) {
    const summary = document.getElementById("teamPresetComparisonSummary");
    const results = document.getElementById("teamPresetComparisonResults");
    summary.replaceChildren();
    results.replaceChildren();

    const direction = document.createElement("div");
    direction.className = "fw-semibold";
    direction.textContent = getTeamComparisonText(
        "serverDirection",
        "Latest game loadouts matched by character and loadout name → current simulator team",
    );
    summary.appendChild(direction);

    const totals = document.createElement("div");
    totals.className = "text-muted small mt-1";
    totals.textContent = getTeamComparisonText(
        "summary",
        "{{players}} players, {{changes}} differences found.",
        { players: comparison.players.length, changes: comparison.totalChanges },
    );
    summary.appendChild(totals);
    appendPrivateLoadoutResolutionSummary(summary, resolution);

    if (comparison.players.length === 0) {
        const unavailable = document.createElement("div");
        unavailable.className = "alert alert-warning mb-0";
        unavailable.textContent = getTeamComparisonText(
            "noComparablePlayers",
            "No players could be compared. Check that the current players have recorded loadout names and exist on the private server.",
        );
        results.appendChild(unavailable);
        return;
    }

    if (comparison.totalChanges === 0) {
        const noChanges = document.createElement("div");
        noChanges.className = "alert alert-success mb-0";
        noChanges.textContent = getTeamComparisonText(
            "noChangesFromServer",
            "The current team exactly matches the game loadouts found on the private server.",
        );
        results.appendChild(noChanges);
        return;
    }

    for (const playerComparison of comparison.players) {
        const card = document.createElement("div");
        card.className = "card team-comparison-player-card mb-3";
        const cardHeader = document.createElement("div");
        cardHeader.className = "card-header d-flex flex-wrap justify-content-between align-items-center gap-2";
        const playerTitle = document.createElement("strong");
        const slotLabel = formatTeamComparisonPlayerSlot(playerComparison);
        const baselineSlot = getTeamComparisonBaselineSlot(playerComparison);
        const baselineName = getTeamComparisonCharacterName(playerComparison, baseline, "baseline");
        const currentName = getTeamComparisonCharacterName(playerComparison, baseline, "current");
        const playerName = baselineName === currentName
            ? currentName
            : `${baselineName} → ${currentName}`;
        const baselineLoadoutName = playerComparison.baselineData?.loadoutName
            || resolution.matchedSlots.find((match) => match.slot === baselineSlot)?.loadoutName
            || "";
        playerTitle.textContent = baselineLoadoutName
            ? `${slotLabel} · ${playerName} · ${baselineLoadoutName}`
            : `${slotLabel} · ${playerName}`;
        cardHeader.appendChild(playerTitle);

        const badge = document.createElement("span");
        badge.className = playerComparison.changes.length > 0
            ? "badge text-bg-warning"
            : "badge text-bg-success";
        badge.textContent = playerComparison.changes.length > 0
            ? getTeamComparisonText(
                "changeCount",
                "{{count}} changes",
                { count: playerComparison.changes.length },
            )
            : getTeamComparisonText("playerNoChanges", "No changes for this player.");
        cardHeader.appendChild(badge);
        card.appendChild(cardHeader);

        const cardBody = document.createElement("div");
        cardBody.className = "card-body p-0";
        if (playerComparison.changes.length === 0) {
            const unchanged = document.createElement("div");
            unchanged.className = "p-3 text-success";
            unchanged.textContent = getTeamComparisonText(
                "playerNoChanges",
                "No changes for this player.",
            );
            cardBody.appendChild(unchanged);
        } else {
            const tableWrapper = document.createElement("div");
            tableWrapper.className = "table-responsive";
            const table = document.createElement("table");
            table.className = "table table-sm table-striped table-bordered align-middle";
            const tableHead = document.createElement("thead");
            const headingRow = document.createElement("tr");
            appendTeamComparisonTableCell(
                headingRow,
                "th",
                getTeamComparisonText("columns.item", "Item"),
            );
            appendTeamComparisonTableCell(
                headingRow,
                "th",
                getTeamComparisonText("columns.gameLoadout", "Game loadout"),
            );
            appendTeamComparisonTableCell(
                headingRow,
                "th",
                getTeamComparisonText("columns.current", "Current"),
            );
            appendTeamComparisonTableCell(
                headingRow,
                "th",
                getTeamComparisonText("columns.change", "Change"),
            );
            tableHead.appendChild(headingRow);
            table.appendChild(tableHead);

            const tableBody = document.createElement("tbody");
            for (const section of TEAM_COMPARISON_SECTION_ORDER) {
                const sectionChanges = playerComparison.changes.filter((change) => change.section === section);
                if (sectionChanges.length === 0) {
                    continue;
                }
                const sectionRow = document.createElement("tr");
                const sectionCell = appendTeamComparisonTableCell(
                    sectionRow,
                    "th",
                    getTeamComparisonText(`sections.${section}`, humanizeHrid(section)),
                    "table-secondary",
                );
                sectionCell.colSpan = 4;
                tableBody.appendChild(sectionRow);

                for (const change of sectionChanges) {
                    const row = document.createElement("tr");
                    appendTeamComparisonTableCell(row, "th", resolveTeamComparisonItemLabel(change));
                    appendTeamComparisonTableCell(
                        row,
                        "td",
                        formatTeamComparisonValue(change, "before"),
                        "team-comparison-value",
                    );
                    appendTeamComparisonTableCell(
                        row,
                        "td",
                        formatTeamComparisonValue(change, "after"),
                        "team-comparison-value",
                    );
                    appendTeamComparisonTableCell(
                        row,
                        "td",
                        formatTeamComparisonDifference(change),
                        "text-nowrap fw-semibold",
                    );
                    tableBody.appendChild(row);
                }
            }
            table.appendChild(tableBody);
            tableWrapper.appendChild(table);
            cardBody.appendChild(tableWrapper);
        }
        card.appendChild(cardBody);
        results.appendChild(card);
    }
}

async function compareCurrentTeamToExistingLoadouts() {
    if (document.documentElement.dataset[PRIVATE_LOADOUT_BASELINE_BRIDGE_ATTRIBUTE] !== '1') return;
    const compareButton = document.getElementById("buttonCompareTeamPreset");
    if (compareButton?.dataset.loading === "true") {
        return;
    }
    if (compareButton) {
        compareButton.dataset.loading = "true";
        compareButton.disabled = true;
    }
    setTeamPresetComparisonStatus(
        getTeamComparisonText(
            "loadingServer",
            "Finding the latest game loadouts on the private server...",
        ),
    );

    savePreviousPlayer(currentPlayerTabId);
    try {
        const current = captureCurrentLoadoutComparison();
        const response = current.references.length > 0
            ? await requestPrivateLoadoutBaselines(current.references)
            : { errorCode: "missing-reference", results: [] };
        const resolution = resolvePrivateLoadoutBaseline(
            current.baselineRequest,
            response,
            response?.errorCode || "bridge-unavailable",
        );
        resolution.skippedSlots = current.skippedSlots;
        const matchedSlots = resolution.matchedSlots.map((match) => match.slot);
        const matchedBaseline = {
            ...resolution.baselinePreset,
            selectedPlayers: matchedSlots,
        };
        const comparison = compareTeamPresetWithCurrent(
            matchedBaseline,
            playerDataMap,
            matchedSlots,
            current.currentPlayerNames,
        );
        renderCurrentLoadoutComparison(matchedBaseline, comparison, resolution);
        setTeamPresetComparisonStatus(
            resolution.matchedSlots.length > 0 && resolution.fallbackSlots.length === 0
                ? getTeamComparisonText(
                    "serverMatchedShort",
                    "Using the latest game loadouts matched from the private server.",
                )
                : (resolution.matchedSlots.length > 0
                    ? getTeamComparisonText(
                        "usingFallbackShort",
                        "Some named loadouts could not be matched and were skipped; see the comparison details.",
                    )
                    : getTeamComparisonText(
                        "usingSnapshotShort",
                        "No current player could be matched to a named server loadout.",
                    )),
            resolution.matchedSlots.length > 0 && resolution.fallbackSlots.length === 0
                ? "success"
                : "warning",
        );
        bootstrap.Modal.getOrCreateInstance(
            document.getElementById("teamPresetComparisonModal"),
        ).show();
    } catch (error) {
        console.error("Unable to compare the current team with existing loadouts.", error);
        setTeamPresetComparisonStatus(
            getTeamComparisonText(
                "invalidData",
                "Player data in slot {{slot}} is invalid and cannot be compared.",
                { slot: error.slot || "?" },
            ),
            "danger",
        );
    } finally {
        if (compareButton) {
            compareButton.dataset.loading = "false";
            compareButton.disabled = false;
        }
    }
}

function retireLegacyLoadoutControls() {
    const legacySelect = document.getElementById("selectLoadout");
    if (!legacySelect || legacySelect.closest("#teamPresetComparisonBar")) {
        return false;
    }
    const legacyRow = legacySelect.closest(".row");
    if (legacyRow) {
        legacyRow.remove();
    } else {
        legacySelect.remove();
    }
    return true;
}

function initLegacyLoadoutControlRetirement() {
    if (retireLegacyLoadoutControls()) {
        return;
    }
    const observer = new MutationObserver(() => {
        if (retireLegacyLoadoutControls()) {
            observer.disconnect();
        }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    setTimeout(() => observer.disconnect(), 15000);
}

function initImporterLoadoutNameCapture() {
    document.addEventListener("click", (event) => {
        if (!(event.target instanceof Element)) {
            return;
        }

        const loadoutButton = event.target.closest("#mwi-load-row .mwi-item-btn");
        if (!loadoutButton) {
            return;
        }

        const slotButtons = [...document.querySelectorAll("#mwi-slot-row .mwi-slot-btn")];
        const selectedSlotButton = slotButtons.find((button) => button.classList.contains("selected"));
        if (!selectedSlotButton) {
            return;
        }

        const slotFromLabel = selectedSlotButton.textContent?.trim();
        const playerNumber = /^[1-5]$/.test(slotFromLabel)
            ? slotFromLabel
            : String(slotButtons.indexOf(selectedSlotButton) + 1);
        const loadoutName = normalizeLoadoutMetadataText(loadoutButton.textContent);
        if (!loadoutName || !/^[1-5]$/.test(playerNumber)) {
            return;
        }

        pendingImporterLoadoutNames.set(playerNumber, {
            name: loadoutName,
            capturedAt: Date.now(),
        });
    }, true);
}

function initCurrentLoadoutComparison() {
    initPrivateFeatureVisibility();
    initImporterLoadoutNameCapture();
    initLegacyLoadoutControlRetirement();
    try {
        localStorage.removeItem("mwiCombatSimulatorTeamPresets_v1");
    } catch (error) {
        console.warn("Unable to clear legacy team presets.", error);
    }

    document.getElementById("buttonCompareTeamPreset")?.addEventListener(
        "click",
        compareCurrentTeamToExistingLoadouts,
    );
}

function hasPrivateInventoryBridge() {
    return document.documentElement.dataset[INVENTORY_BRIDGE_ATTRIBUTE] === '1';
}

function initPrivateFeatureVisibility() {
    let previousInventory = hasPrivateInventoryBridge();
    const update = () => {
        const loadouts = document.documentElement.dataset[PRIVATE_LOADOUT_BASELINE_BRIDGE_ATTRIBUTE] === '1';
        document.getElementById('teamPresetComparisonBar')?.classList.toggle('d-none', !loadouts);
        if (!loadouts) {
            const modal = document.getElementById('teamPresetComparisonModal');
            if (modal?.classList.contains('show')) bootstrap.Modal.getInstance(modal)?.hide();
        }
        const inventory = hasPrivateInventoryBridge();
        if (previousInventory !== inventory) {
            previousInventory = inventory;
            if (document.getElementById('simulationPlanModal')?.classList.contains('show')) renderSimulationPlan();
        }
    };
    update();
    // Userscripts may register after the page has initialized, or remove a bridge later.
    new MutationObserver(update).observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['data-mwi-private-loadout-baseline-bridge', 'data-mwi-private-inventory-bridge'],
    });
}

// #endregion

function showErrorModal(error) {
    let zoneSelect = document.getElementById("selectZone");
    let simulationTimeInput = document.getElementById("inputSimulationTime");

    let state = {
        error: error,
        player: player,
        food: food,
        drinks: drinks,
        abilities: abilities,
        triggerMap: triggerMap,
        modalTriggers: modalTriggers,
        zone: zoneSelect.value,
        simulationTime: simulationTimeInput.value,
    };

    for (let i = 0; i < 5; i++) {
        let abilityLevelInput = document.getElementById("inputAbilityLevel_" + i);
        state["abilityLevel" + i] = abilityLevelInput.value;
    }

    let errorInput = document.getElementById("inputError");
    errorInput.value = JSON.stringify(state);

    let errorModal = new bootstrap.Modal(document.getElementById("errorModal"));
    errorModal.show();
}

// #endregion

function initPatchNotes() {
    const patchNotesRows = document.getElementById("patchNotes");
    for (const pn in patchNote) {
        const patchNoteContainer = document.createElement("div");
        patchNotesRows.setAttribute('class', 'col-12 mb-4');

        const patchNoteElement = document.createElement("h6");
        patchNoteElement.innerHTML = pn;
        const patchNoteList = document.createElement("ul");
        for (const note of patchNote[pn]) {
            const noteElement = document.createElement("li");
            noteElement.innerHTML = note;
            patchNoteList.appendChild(noteElement);
        }
        patchNoteContainer.appendChild(patchNoteElement);
        patchNoteContainer.appendChild(patchNoteList);

        patchNotesRows.appendChild(patchNoteContainer);
    }
}

function initExtraBuffSection() {
    // mooPass
    let mooPassToggle = document.getElementById("mooPassToggle");
    let mooPass = localStorage.getItem('mooPass');
    if (mooPass) {
        mooPassToggle.checked = mooPass === 'true';
    }
    mooPassToggle.onchange = () => {
        localStorage.setItem('mooPass', mooPassToggle.checked);
    }
    
    // comExp
    let comExpToggle = document.getElementById("comExpToggle");
    let comExpInput = document.getElementById("comExpInput");
    let comExp = localStorage.getItem('comExp');
    if (comExp) {
        let comExpNumber = Number(comExp);
        if (comExpNumber > 0) {
            comExpToggle.checked = true;
            comExpInput.value = comExpNumber;
        } else {
            comExpToggle.checked = false;
            comExpInput.disabled = true;
        }
    }
    const updateComExp = () => {
        if (comExpToggle.checked) {
            let comExp = Number(comExpInput.value);
            localStorage.setItem('comExp', comExp); 
            comExpInput.disabled = false;
        } else {
            localStorage.setItem('comExp', 0);
            comExpInput.disabled = true;
        }
    }
    comExpToggle.onchange = updateComExp;
    comExpInput.onchange = updateComExp;

    // comDrop
    let comDropToggle = document.getElementById("comDropToggle");
    let comDropInput = document.getElementById("comDropInput");
    let comDrop = localStorage.getItem('comDrop');
    if (comDrop) {
        let comDropNumber = Number(comDrop);
        if (comDropNumber > 0) {
            comDropToggle.checked = true;
            comDropInput.value = comDropNumber;
        } else {
            comDropToggle.checked = false;
            comDropInput.disabled = true;
        }
    }
    const updateComDrop = () => {
        if (comDropToggle.checked) {
            let comDrop = Number(comDropInput.value);
            localStorage.setItem('comDrop', comDrop); 
            comDropInput.disabled = false;
        } else {
            localStorage.setItem('comDrop', 0);
            comDropInput.disabled = true;
        }
    }
    comDropToggle.onchange = updateComDrop;
    comDropInput.onchange = updateComDrop;

    // personalBuffs (per-player independent scrolls)
    const personalBuffsTable = document.getElementById('personalBuffsBox');
    const personalBuffsToggle = document.getElementById("personalBuffsToggle");
    const applyAllPersonalBuffsBtn = document.getElementById("buttonApplyPersonalBuffsAll");
    for (const buff of PERSONAL_BUFF_KEYS) {
        const buffDiv = document.createElement('div');
        buffDiv.className = 'form-check form-switch mb-1';
        const buffInput = document.createElement('input');
        buffInput.className = 'form-check-input';
        buffInput.type = 'checkbox';
        buffInput.id = buff.split('/').pop() + 'Toggle';
        buffInput.value = buff;
        buffInput.addEventListener('change', () => {
            updatePersonalBuffsState();
            savePreviousPlayer(currentPlayerTabId);
            updateCombatStatsUI();
            refreshPersonalBuffsSummary();
        });
        buffDiv.appendChild(buffInput);
        const buffLabel = document.createElement('label');
        buffLabel.className = 'form-check-label';
        buffLabel.setAttribute('for', buffInput.id);
        buffLabel.innerHTML = buff;
        buffLabel.setAttribute("data-i18n", "itemNames." + buff);
        buffDiv.appendChild(buffLabel);

        personalBuffsTable.appendChild(buffDiv);
    }

    personalBuffsToggle.onchange = () => {
        personalBuffsTable.classList.toggle('d-none', !personalBuffsToggle.checked);
        updatePersonalBuffsState();
        savePreviousPlayer(currentPlayerTabId);
        updateCombatStatsUI();
        refreshPersonalBuffsSummary();
    };
    applyAllPersonalBuffsBtn?.addEventListener('click', applyCurrentPersonalBuffsToAll);
    syncPersonalBuffsUiFromPlayer();
    
}

function updatePersonalBuffsState() {
    const toggle = document.getElementById("personalBuffsToggle");
    if (!toggle || !toggle.checked) {
        player.personalBuffs = [];
        return;
    }
    const checked = Array.from(document.querySelectorAll('#personalBuffsBox input:checked'), (input) => input.value);
    player.personalBuffs = normalizePersonalBuffs(checked);
}

function syncPersonalBuffsUiFromPlayer() {
    const toggle = document.getElementById("personalBuffsToggle");
    const box = document.getElementById("personalBuffsBox");
    const list = normalizePersonalBuffs(player.personalBuffs);
    const selected = new Set(list);
    if (box) {
        box.querySelectorAll('input[type="checkbox"]').forEach((input) => {
            input.checked = selected.has(input.value);
        });
        box.classList.toggle('d-none', list.length === 0);
    }
    if (toggle) {
        toggle.checked = list.length > 0;
    }
    if (!isHydratingSimulationPlayers) {
        refreshPersonalBuffsSummary();
    }
}

function refreshPersonalBuffsSummary() {
    const currentBadge = document.getElementById("personalBuffsCurrentPlayer");
    const summaryEl = document.getElementById("personalBuffsPartySummary");
    const activeSlot = String(currentPlayerTabId || "1");
    if (currentBadge) {
        currentBadge.textContent = getCleanPlayerTabName(activeSlot) || `Player ${activeSlot}`;
    }
    if (!summaryEl) return;
    const parts = [];
    let totalEnabled = 0;
    for (const slot of ["1", "2", "3", "4", "5"]) {
        const checkbox = document.querySelector(`input#player${slot}.player-checkbox`);
        const isCurrent = slot === activeSlot;
        let slotBuffs = [];
        let hasData = isCurrent;
        if (isCurrent) {
            slotBuffs = normalizePersonalBuffs(player.personalBuffs);
        } else {
            try {
                const parsed = JSON.parse(playerDataMap[slot] || "null");
                if (parsed && typeof parsed === "object") {
                    hasData = Boolean(checkbox?.checked) || Boolean(parsed.player?.equipment?.length) || normalizePersonalBuffs(parsed.personalBuffs).length > 0;
                    slotBuffs = normalizePersonalBuffs(parsed.personalBuffs);
                }
            } catch {
                slotBuffs = [];
            }
        }
        if (!hasData && !checkbox?.checked) continue;
        totalEnabled += slotBuffs.length;
        const name = getCleanPlayerTabName(slot) || `Player ${slot}`;
        parts.push(`${name}(${slotBuffs.length})`);
    }
    const prefix = i18next.t("common:personalBuffsSummaryPrefix", {
        defaultValue: i18next.language?.startsWith("zh") ? "卷轴状态：" : "Scrolls: ",
    });
    const noneText = i18next.t("common:personalBuffsNone", {
        defaultValue: i18next.language?.startsWith("zh") ? "当前全队未启用卷轴" : "No scrolls enabled",
    });
    summaryEl.textContent = totalEnabled > 0 ? `${prefix}${parts.join(" · ")}` : noneText;
}

function applyCurrentPersonalBuffsToAll() {
    updatePersonalBuffsState();
    const buffs = normalizePersonalBuffs(player.personalBuffs);
    for (const slot of ["1", "2", "3", "4", "5"]) {
        try {
            const parsed = JSON.parse(playerDataMap[slot] || "null");
            if (parsed && typeof parsed === "object") {
                parsed.personalBuffs = buffs.slice();
                playerDataMap[slot] = JSON.stringify(parsed);
            }
        } catch {
            // ignore invalid slot
        }
    }
    refreshPersonalBuffsSummary();
    showMessage(
        i18next.t("common:personalBuffsAppliedAll", {
            defaultValue: i18next.language?.startsWith("zh") ? "已将当前卷轴同步到全部队员" : "Applied current scrolls to all players",
        }),
        "success"
    );
}


function updateState() {
    if (talismanPanel) player.talismans = talismanPanel.getConfig();
    updateLabyrinthUpgradeState();
    updatePersonalBuffsState();
    updateEquipmentState();
    updateLevels();
    updateFoodState();
    updateDrinksState();
    updateAbilityState();
    updateGuildCombatBuffLevels();
}

function buildCurrentEditablePlayerData() {
    const equipmentArray = [];
    for (const slot in player.equipment) {
        const item = player.equipment[slot];
        if (item?.gameItem?.equipmentDetail?.type) {
            equipmentArray.push({
                itemLocationHrid: item.gameItem.equipmentDetail.type.replaceAll("equipment_types", "item_locations"),
                itemHrid: item.hrid,
                enhancementLevel: item.enhancementLevel,
            });
        }
    }
    const abilitiesArray = [];
    for (let i = 0; i < 5; i++) {
        const abilityHrid = document.getElementById("selectAbility_" + i)?.value || "";
        const level = document.getElementById("inputAbilityLevel_" + i)?.value || "1";
        abilitiesArray.push({ abilityHrid, level });
    }
    return {
        player: {
            attackLevel: player.attackLevel,
            magicLevel: player.magicLevel,
            meleeLevel: player.meleeLevel,
            rangedLevel: player.rangedLevel,
            defenseLevel: player.defenseLevel,
            staminaLevel: player.staminaLevel,
            intelligenceLevel: player.intelligenceLevel,
            equipment: equipmentArray,
        },
        abilities: abilitiesArray,
        houseRooms: player.houseRooms,
        guildCombatBuffLevels: player.guildCombatBuffLevels,
    };
}

function updateUI() {
    updateRefinementButtons();
    updateLabyrinthUpgradeUI();
    updateCombatStatsUI();
    updateFoodUI();
    updateDrinksUI();
    updateAbilityUI();

    updateContent();
    if (!isHydratingSimulationPlayers && buildScoreView) {
        buildScoreView.refreshSlotFromData(currentPlayerTabId, buildCurrentEditablePlayerData());
    }
}

const body = document.body;

if (localStorage.getItem('darkModeEnabled') === 'true') {
    body.classList.add('dark-mode');
}

function getDropDisplayLabels() {
    return { icons: getLocalizedHistoryValue('common:dropIcons', 'Icons'), text: getLocalizedHistoryValue('common:dropText', 'Text') };
}

function updateContent() {
    updateWeaponEffectHints();
    talismanPanel?.updateLanguage();
    for (const id of ['simulationResultDrops', 'simulationHistoryRecordDetails', 'simulationHistoryComparisonResults']) {
        updateDropInventoryLabels(document.getElementById(id), getSimulationHistoryItemName, getDropDisplayLabels());
    }
    abilityPickerRefreshers.forEach(refresh => refresh());
    document.querySelectorAll('[data-i18n]').forEach(function (element) {
        const key = element.getAttribute('data-i18n');
        if (key) {
            element.textContent = i18next.t(key);
        }
    });

    document.querySelectorAll('[data-i18n-placeholder]').forEach(function (element) {
        const key = element.getAttribute('data-i18n-placeholder');
        if (key) {
            element.placeholder = i18next.t(key);
        }
    });

    document.querySelectorAll('option[data-i18n]').forEach(function (element) {
        const key = element.getAttribute('data-i18n');
        if (key) {
            element.textContent = i18next.t(key);
        }
    });
}

talismanPanel = createTalismanPanel(document.getElementById("talismanPanel"), {
    onChange: config => { player.talismans = config; updateState(); updateUI(); },
    getLanguage: () => String(i18next.language || "zh"),
});
i18next.on("languageChanged", () => talismanPanel.updateLanguage());
initEquipmentSection();
initHouseRoomsModal();
initGuildCombatBuffLevels();
initAchievementsModal();
initLevelSection();
initFoodSection();
initDrinksSection();
initAbilitiesSection();
initTestServerToggle();
initZones();
initDungeons();
initLabyrinthUpgradeControls();
initLabyrinth();
initTriggerModal();
initSimulationControls();
initExperienceLevelCalculator();
initSimulationPlans();
initSimulationHistory();
initEquipmentSetsModal();
initErrorHandling();
initImportExportModal();
document.addEventListener("DOMContentLoaded", initCurrentLoadoutComparison);
initDamageDoneTaken();
initPatchNotes();
initExtraBuffSection();
function buildCurrentSimulationSnapshot({ includeActivePlayer = false } = {}) {
    savePreviousPlayer(currentPlayerTabId);
    const checkedIndices = [...document.querySelectorAll(".player-checkbox:checked")]
        .map((cb) => Number(cb.id.replace("player", "")))
        .filter((n) => Number.isInteger(n) && n >= 1 && n <= 5);
    const activeNum = Number(currentPlayerTabId) || 1;
    const baseIndices = checkedIndices.length > 0 ? checkedIndices.slice() : [activeNum];
    const participating = orderSelectedPlayerSlots([], baseIndices.map(String)).map(Number);
    if (includeActivePlayer && Number.isInteger(activeNum) && activeNum >= 1 && activeNum <= 5 && !participating.includes(activeNum)) {
        participating.push(activeNum);
        participating.sort((a, b) => a - b);
    }

    const playersList = [];
    for (const slot of participating) {
        let parsed = null;
        try {
            parsed = JSON.parse(playerDataMap[String(slot)] || "null");
        } catch {
            parsed = null;
        }
        if (!parsed || typeof parsed !== "object") continue;
        parsed.hrid = `player${slot}`;
        parsed.personalBuffs = normalizePersonalBuffs(parsed.personalBuffs);
        if (parsed.player) {
            parsed.combatLevel = calcCombatLevel(
                Number(parsed.player.staminaLevel) || 1,
                Number(parsed.player.intelligenceLevel) || 1,
                Number(parsed.player.defenseLevel) || 1,
                Number(parsed.player.attackLevel) || 1,
                Number(parsed.player.meleeLevel) || 1,
                Number(parsed.player.rangedLevel) || 1,
                Number(parsed.player.magicLevel) || 1,
            );
        } else {
            parsed.combatLevel = 1;
        }
        playersList.push(parsed);
    }

    let maxPlayerCombatLevel = 1;
    for (const p of playersList) {
        maxPlayerCombatLevel = Math.max(maxPlayerCombatLevel, Number(p.combatLevel) || 1);
    }
    for (const p of playersList) {
        if ((maxPlayerCombatLevel / Math.max(1, p.combatLevel || 1)) > 1.2) {
            const levelPercent = (maxPlayerCombatLevel / Math.max(1, p.combatLevel || 1)) - 1.2;
            p.debuffOnLevelGap = -1 * Math.min(0.9, 3 * levelPercent);
        } else {
            p.debuffOnLevelGap = 0;
        }
    }

    const simLabyrinthToggle = document.getElementById("simLabyrinthToggle");
    const simAllLabyrinthsToggle = document.getElementById("simAllLabyrinthsToggle");
    const simAllZoneToggle = document.getElementById("simAllZoneToggle");
    const simAllSoloToggle = document.getElementById("simAllSoloToggle");
    const simDungeonToggle = document.getElementById("simDungeonToggle");
    const zoneSelect = document.getElementById("selectZone");
    const dungeonSelect = document.getElementById("selectDungeon");
    const difficultySelect = document.getElementById("selectDifficulty");
    const labyrinthSelect = document.getElementById("selectLabyrinth");
    const roomLevelInput = document.getElementById("inputRoomLevel");
    const simulationTimeInput = document.getElementById("inputSimulationTime");

    let simZone = null;
    let simLabyrinth = null;
    let zoneLabel = "-";
    const isLabyrinth = Boolean(simLabyrinthToggle?.checked || simAllLabyrinthsToggle?.checked);
    if (isLabyrinth) {
        const labyrinthHrid = labyrinthSelect?.value || "";
        const roomLevel = Number(roomLevelInput?.value || 0);
        simLabyrinth = { labyrinthHrid, roomLevel, crates: getSelectedLabyrinthCrates() };
        zoneLabel = `${labyrinthSelect?.selectedOptions?.[0]?.textContent || labyrinthHrid} Lv${roomLevel}`;
    } else {
        const zoneHrid = simDungeonToggle?.checked ? (dungeonSelect?.value || "") : (zoneSelect?.value || "");
        const difficultyTier = Number(difficultySelect?.value || 0);
        simZone = { zoneHrid, difficultyTier };
        const sel = simDungeonToggle?.checked ? dungeonSelect : zoneSelect;
        zoneLabel = `${sel?.selectedOptions?.[0]?.textContent || zoneHrid} T${difficultyTier}`;
    }

    const partySummary = [1, 2, 3, 4, 5].map((idx) => {
        const cbEl = document.getElementById(`player${idx}`);
        let parsed = {};
        try {
            parsed = JSON.parse(playerDataMap[String(idx)] || "{}");
        } catch {
            parsed = {};
        }
        return {
            index: idx,
            hrid: "player" + idx,
            name: getCleanPlayerTabName(idx) || `Player ${idx}`,
            selected: Boolean(cbEl?.checked),
            abilities: parsed.abilities || [],
            food: parsed.food?.["/action_types/combat"] || [],
            drinks: parsed.drinks?.["/action_types/combat"] || [],
            triggerMap: parsed.triggerMap || {},
        };
    });

    const extra = { ...getSelectedCombatExtras(), testServer: isTestServerMode() };
    const talismanConfig = normalizeTalismans(player.talismans);
    const beltInfo = talismanBeltDetails(talismanConfig);
    const weaponItem = player.equipment?.["/equipment_types/main_hand"] || player.equipment?.["/equipment_types/two_hand"] || player.equipment?.["/equipment_types/weapon"] || null;
    const weaponDetail = weaponItem?.gameItem?.equipmentDetail || itemDetailMap[weaponItem?.hrid]?.equipmentDetail || null;
    const offHandItem = player.equipment?.["/equipment_types/off_hand"] || null;
    const targetPlayer = playersList.find((p) => p.hrid === `player${currentPlayerTabId}`);

    return {
        engineMode: "wasm",
        players: playersList,
        zone: simZone,
        labyrinth: simLabyrinth,
        extra,
        checkedIndices: checkedIndices.slice(),
        selectedIndices: participating.slice(),
        fallbackToCurrentPlayer: checkedIndices.length === 0,
        isDungeon: Boolean(simDungeonToggle?.checked),
        allZones: Boolean(simAllZoneToggle?.checked || simAllSoloToggle?.checked || simAllLabyrinthsToggle?.checked),
        simulationTimeLimit: (Number(simulationTimeInput?.value) || 24) * ONE_HOUR,
        targetPlayerIndex: activeNum,
        targetPlayerHrid: `player${activeNum}`,
        targetPlayerName: getCleanPlayerTabName(activeNum),
        zoneLabel,
        belt: talismanConfig.belt,
        talismanSlots: beltInfo.slots,
        talismanPower: beltInfo.power,
        weaponCombatStyleHrid: weaponDetail?.combatStats?.combatStyleHrids?.[0] || "",
        weaponDamageType: weaponDetail?.combatStats?.damageType || "",
        offHandItemHrid: offHandItem?.hrid || "",
        targetAbilities: targetPlayer?.abilities || [],
        partySummary,
    };
}

const partyTriggerUndoRecords = new Map();

function cloneJsonForPartyTrigger(value) {
    return JSON.parse(JSON.stringify(value));
}

function refreshPartyTriggerUiFromState() {
    updateNextPlayer(currentPlayerTabId);
    updateState();
    updateUI();
    buildScoreView?.refreshAll();
}

function listAbilitySlots(playerEntry, abilityHrid) {
    const slots = [];
    playerEntry.input.abilities.forEach((ability, slot) => {
        if (ability && ability.hrid === abilityHrid) slots.push(slot);
    });
    return slots;
}

function buildExpectedTriggerRequest(requestBefore, changes) {
    const expected = structuredClone(requestBefore);
    for (const change of changes) {
        const playerEntry = expected.players.find((p) => p.input.hrid === change.playerHrid);
        if (!playerEntry) throw new Error("Missing player");
        let slots = Array.isArray(change.slots) ? change.slots : [];
        if (slots.length === 0) slots = listAbilitySlots(playerEntry, change.abilityHrid);
        if (slots.length === 0) throw new Error("Missing ability");
        for (const slot of slots) {
            const trigger = playerEntry.input.abilities[slot].triggers[change.triggerIndex];
            if (!trigger) throw new Error("Missing trigger");
            const sameMeta =
                trigger.conditionHrid === change.conditionHrid &&
                trigger.dependencyHrid === change.dependencyHrid &&
                trigger.comparatorHrid === change.comparatorHrid;
            if (!sameMeta) throw new Error("Trigger position changed");
            trigger.value = change.newValue;
        }
    }
    return expected;
}

function parsePatchPlayerIndex(playerHrid) {
    const match = /^player([1-5])$/.exec(String(playerHrid || ""));
    if (!match) throw new Error("Invalid player hrid");
    return match[1];
}

function getOrLoadPatchState(stateByIdx, backups, idx) {
    if (!playerDataMap[idx]) throw new Error("No saved state for player " + idx);
    if (!stateByIdx.has(idx)) {
        backups.set(idx, playerDataMap[idx]);
        stateByIdx.set(idx, JSON.parse(playerDataMap[idx]));
    }
    const state = stateByIdx.get(idx);
    if (!state.triggerMap || typeof state.triggerMap !== "object") state.triggerMap = {};
    return state;
}

function getTriggerListForEdit(state, abilityHrid) {
    if (Array.isArray(state.triggerMap[abilityHrid])) {
        return cloneJsonForPartyTrigger(state.triggerMap[abilityHrid]);
    }
    const defaults = abilityDetailMap[abilityHrid] && abilityDetailMap[abilityHrid].defaultCombatTriggers;
    if (!Array.isArray(defaults)) throw new Error("Missing default triggers");
    return cloneJsonForPartyTrigger(defaults);
}

function planPartyTriggerPatch(patch) {
    const stateByIdx = new Map();
    const backups = new Map();
    const beforeByKey = new Map();
    const keyOrder = [];
    for (const change of patch.changes) {
        const idx = parsePatchPlayerIndex(change.playerHrid);
        const state = getOrLoadPatchState(stateByIdx, backups, idx);
        const key = idx + "|" + change.abilityHrid;
        if (!beforeByKey.has(key)) {
            const original = state.triggerMap[change.abilityHrid];
            const hadKey = Array.isArray(original);
            beforeByKey.set(key, {
                idx,
                abilityHrid: change.abilityHrid,
                hadKey,
                previousListJson: hadKey ? JSON.stringify(original) : null,
            });
            keyOrder.push(key);
        }
        const list = getTriggerListForEdit(state, change.abilityHrid);
        const trigger = list[change.triggerIndex];
        if (!trigger) throw new Error("Missing trigger in stored list");
        const sameMeta =
            trigger.conditionHrid === change.conditionHrid &&
            trigger.dependencyHrid === change.dependencyHrid &&
            trigger.comparatorHrid === change.comparatorHrid;
        if (!sameMeta) throw new Error("Stored trigger position changed");
        if (Number(trigger.value) !== Number(change.expectedOldValue)) {
            throw new Error("Stored trigger old value changed");
        }
        trigger.value = change.newValue;
        state.triggerMap[change.abilityHrid] = list;
    }
    const undoChanges = keyOrder.map((key) => {
        const before = beforeByKey.get(key);
        const state = stateByIdx.get(before.idx);
        return {
            playerHrid: "player" + before.idx,
            abilityHrid: before.abilityHrid,
            previousHadKey: before.hadKey,
            previousListJson: before.previousListJson,
            appliedListJson: JSON.stringify(state.triggerMap[before.abilityHrid]),
        };
    });
    return { stateByIdx, backups, undoChanges };
}

function verifyWriteback(requestBefore, changes) {
    const afterSnap = buildCurrentSimulationSnapshot();
    const requestAfter = normalizeSimulationRequest(cloneJsonForPartyTrigger(afterSnap), 0);
    const expected = buildExpectedTriggerRequest(requestBefore, changes);
    if (JSON.stringify(expected) !== JSON.stringify(requestAfter)) {
        throw new Error("Writeback verification failed");
    }
}

function rollbackPartyTriggerPatch(plan) {
    for (const [idx, raw] of plan.backups) playerDataMap[idx] = raw;
    refreshPartyTriggerUiFromState();
}

function applyPartyTriggerPatch(patch) {
    if (!patch || !Array.isArray(patch.changes) || patch.changes.length === 0) {
        throw new Error("No changes");
    }
    savePreviousPlayer(currentPlayerTabId);
    const snapshotBefore = buildCurrentSimulationSnapshot();
    if (!snapshotBefore || !snapshotBefore.players || snapshotBefore.players.length === 0) {
        throw new Error("Party is empty");
    }
    const requestBefore = normalizeSimulationRequest(cloneJsonForPartyTrigger(snapshotBefore), 0);
    const fingerprintTargets =
        Array.isArray(patch.fingerprintScope) && patch.fingerprintScope.length > 0
            ? patch.fingerprintScope
            : patch.changes;
    if (
        patch.expectedFingerprint &&
        buildPartyFingerprint(requestBefore, fingerprintTargets) !== patch.expectedFingerprint
    ) {
        throw new Error("party/map/trigger fingerprint changed");
    }
    const plan = planPartyTriggerPatch(patch);
    try {
        for (const [idx, state] of plan.stateByIdx) playerDataMap[idx] = JSON.stringify(state);
        refreshPartyTriggerUiFromState();
        verifyWriteback(requestBefore, patch.changes);
    } catch (e) {
        rollbackPartyTriggerPatch(plan);
        throw e;
    }
    const token = "pt-" + Date.now() + "-" + Math.random().toString(36).slice(2);
    partyTriggerUndoRecords.set(token, { changes: plan.undoChanges });
    return { ok: true, token };
}

function undoPartyTriggerPatch(token) {
    const record = partyTriggerUndoRecords.get(token);
    if (!record) throw new Error("No undo record");
    savePreviousPlayer(currentPlayerTabId);
    const stateByIdx = new Map();
    const backups = new Map();
    try {
        for (const item of record.changes) {
            const idx = parsePatchPlayerIndex(item.playerHrid);
            const state = getOrLoadPatchState(stateByIdx, backups, idx);
            const current = state.triggerMap[item.abilityHrid];
            if (!Array.isArray(current) || JSON.stringify(current) !== item.appliedListJson) {
                throw new Error("Manual edits detected; undo refused");
            }
        }
        for (const item of record.changes) {
            const idx = parsePatchPlayerIndex(item.playerHrid);
            const state = stateByIdx.get(idx);
            if (item.previousHadKey) {
                state.triggerMap[item.abilityHrid] = JSON.parse(item.previousListJson);
            } else {
                delete state.triggerMap[item.abilityHrid];
            }
        }
        for (const [idx, state] of stateByIdx) playerDataMap[idx] = JSON.stringify(state);
        refreshPartyTriggerUiFromState();
    } catch (e) {
        if (backups.size > 0) {
            for (const [idx, raw] of backups) playerDataMap[idx] = raw;
            refreshPartyTriggerUiFromState();
        }
        throw e;
    }
    partyTriggerUndoRecords.delete(token);
    return { ok: true };
}

initHpMpVisualization();

buildScoreView = createBuildScoreView({
    getPlayerDataMap: () => playerDataMap,
    getActiveSlot: () => currentPlayerTabId,
    getMarketLoaded: () => getMarketStatus().loaded,
});

const refreshProfitAndScores = () => {
    buildScoreView?.refreshAll();
    if (currentSimResults && Object.keys(currentSimResults).length !== 0) {
        const playerToDisplay = selectedPlayers.includes(parseInt(currentPlayerTabId))
            ? "player" + currentPlayerTabId
            : (selectedPlayers.length > 0 ? "player" + selectedPlayers[0] : "player1");
        if (currentSimResults.dropRateMultiplier?.[playerToDisplay]) {
            updateProfitDisplay(currentSimResults, playerToDisplay, {
                getItemName: getSimulationHistoryItemName,
                getPerDayLabel: () => i18next.t("common:perDay"),
                getPlayerGuzzlingPouchInfo,
            });
        }
    }
    if (Array.isArray(lastAllSimResults) && lastAllSimResults.length > 0) {
        showAllSimulationResults(lastAllSimResults);
        updateContent();
    }
};

onPricesUpdated(refreshProfitAndScores);
document.getElementById("buttonGetPrices")?.addEventListener("click", () => {
    fetchPrices();
});
for (const id of ["selectPrices_drops", "selectPrices_consumables"]) {
    document.getElementById(id)?.addEventListener("change", refreshProfitAndScores);
}
hydrateCachedPrices();

let partyLoadoutPresetsController = null;

function captureCurrentPartyLoadout() {
    savePreviousPlayer(currentPlayerTabId);
    const snapshotMap = {};
    const playerNames = {};
    const selectedPlayers = [];
    for (const slot of ["1", "2", "3", "4", "5"]) {
        if (playerDataMap[slot]) {
            snapshotMap[slot] = playerDataMap[slot];
        }
        playerNames[slot] = getCleanPlayerTabName(Number(slot)) || `Player ${slot}`;
        const cb = document.getElementById(`player${slot}`);
        if (cb?.checked) selectedPlayers.push(slot);
    }
    const simDungeon = Boolean(document.getElementById("simDungeonToggle")?.checked);
    const simLaby = Boolean(document.getElementById("simLabyrinthToggle")?.checked);
    const target = {
        mapType: simLaby ? "labyrinth" : (simDungeon ? "dungeon" : "zone"),
        zoneHrid: document.getElementById("selectZone")?.value || "",
        dungeonHrid: document.getElementById("selectDungeon")?.value || "",
        difficultyTier: document.getElementById("selectDifficulty")?.value || "0",
        labyrinthHrid: document.getElementById("selectLabyrinth")?.value || "",
        roomLevel: document.getElementById("inputRoomLevel")?.value || "",
        simulationTime: document.getElementById("inputSimulationTime")?.value || "24",
    };
    return {
        playerDataMap: snapshotMap,
        playerNames,
        selectedPlayers: selectedPlayers.length > 0 ? selectedPlayers : [String(currentPlayerTabId || "1")],
        target,
    };
}

function applyPartyLoadoutPreset(preset) {
    if (!preset?.playerDataMap) return;
    savePreviousPlayer(currentPlayerTabId);
    const slots = ["1", "2", "3", "4", "5"].filter((slot) => Boolean(preset.playerDataMap[slot]));
    if (slots.length === 0) return;

    for (const slot of slots) {
        playerDataMap[slot] = typeof preset.playerDataMap[slot] === "string"
            ? preset.playerDataMap[slot]
            : JSON.stringify(preset.playerDataMap[slot]);
        const tabEl = document.getElementById(`player${slot}-tab`);
        if (tabEl) {
            const name = preset.playerNames?.[slot];
            const cleanName = name && String(name).trim() ? String(name).trim() : `Player ${slot}`;
            tabEl.dataset.playerName = cleanName;
            tabEl.textContent = cleanName;
        }
    }

    const selected = Array.isArray(preset.selectedPlayers) && preset.selectedPlayers.length > 0
        ? preset.selectedPlayers.map(String)
        : [slots[0]];
    document.querySelectorAll(".player-checkbox").forEach((cb) => {
        cb.checked = selected.includes(cb.id.replace("player", ""));
    });
    updatePlayerCheckboxLabels();

    const firstSlot = slots.includes(selected[0]) ? selected[0] : slots[0];
    currentPlayerTabId = firstSlot;
    updateNextPlayer(firstSlot);

    if (preset.target) {
        const tgt = preset.target;
        const dungeonToggle = document.getElementById("simDungeonToggle");
        const labyToggle = document.getElementById("simLabyrinthToggle");
        if (dungeonToggle && labyToggle) {
            dungeonToggle.checked = tgt.mapType === "dungeon";
            labyToggle.checked = tgt.mapType === "labyrinth";
            dungeonToggle.dispatchEvent(new Event("change", { bubbles: true }));
            labyToggle.dispatchEvent(new Event("change", { bubbles: true }));
        }
        if (tgt.mapType === "labyrinth") {
            const selL = document.getElementById("selectLabyrinth");
            const inpR = document.getElementById("inputRoomLevel");
            if (selL && tgt.labyrinthHrid) selL.value = tgt.labyrinthHrid;
            if (inpR && tgt.roomLevel !== "") inpR.value = String(tgt.roomLevel);
        } else if (tgt.mapType === "dungeon") {
            const selD = document.getElementById("selectDungeon");
            const selDiff = document.getElementById("selectDifficulty");
            if (selD && tgt.dungeonHrid) selD.value = tgt.dungeonHrid;
            if (selDiff && tgt.difficultyTier !== undefined) selDiff.value = String(tgt.difficultyTier);
        } else {
            if (tgt.zoneHrid) setSimulationZoneSelection(tgt.zoneHrid);
            const selDiff = document.getElementById("selectDifficulty");
            if (selDiff && tgt.difficultyTier !== undefined) selDiff.value = String(tgt.difficultyTier);
        }
        const simTime = document.getElementById("inputSimulationTime");
        if (simTime && tgt.simulationTime !== undefined && tgt.simulationTime !== "") {
            simTime.value = String(tgt.simulationTime);
        }
    }

    updateState();
    updateUI();
    buildScoreView?.refreshAll();

    const tabElement = document.getElementById(`player${firstSlot}-tab`);
    if (tabElement && typeof bootstrap !== "undefined" && bootstrap.Tab) {
        bootstrap.Tab.getOrCreateInstance(tabElement).show();
    }
}

partyLoadoutPresetsController = initPartyLoadoutPresets({
    captureCurrentLoadout: captureCurrentPartyLoadout,
    applyLoadoutPreset: applyPartyLoadoutPreset,
    showToast: (msg, type) => showMessage(msg, type),
});

initMwitoolsImportBridge({
    onAfterImport: () => {
        buildScoreView?.refreshAll();
        partyLoadoutPresetsController?.recordCurrentPartyAndSyncAll();
    },
    showToast: (msg, type) => showMessage(msg, type),
});

initSimSettings({
    onSettingsChanged: (settings) => {
        applyDungeonDefaultSettings(settings.dungeon);
        refreshProfitAndScores();
    },
    showToast: (msg, type) => showMessage(msg, type),
});

initTalismanOptimizer({
    getSnapshot: buildCurrentSimulationSnapshot,
    applyTalismans: (newSlots) => {
        const currentBelt = normalizeTalismans(player.talismans).belt;
        player.talismans = normalizeTalismans({ belt: currentBelt, slots: newSlots });
        talismanPanel?.setConfig(player.talismans);
        updateState();
        updateUI();
        savePreviousPlayer(currentPlayerTabId);
        buildScoreView?.refreshSlot(currentPlayerTabId);
    },
    getTalismanModifierName: (modOrHrid) => {
        const hrid = typeof modOrHrid === "string" ? modOrHrid : modOrHrid?.hrid;
        return hrid ? getTalismanModifierLabel(hrid, String(i18next.language || "zh")) : "";
    },
    getItemName: getSimulationHistoryItemName,
});

let lastJigsUndoRecord = null;

function applyJigsPatchToSlot(slotIndex, changes) {
    const slotKey = String(slotIndex);
    savePreviousPlayer(currentPlayerTabId);
    const prevRaw = playerDataMap[slotKey];
    if (!prevRaw) return false;
    let parsed = null;
    try {
        parsed = JSON.parse(prevRaw);
    } catch {
        return false;
    }
    const nextState = applyJigsPatchToPlayer(parsed, changes);
    // Keep combatLevel out of stored raw payload? No, main.js ignores unknown keys and recomputes it cleanly.
    lastJigsUndoRecord = { slotKey, prevRaw };
    playerDataMap[slotKey] = JSON.stringify(nextState);
    refreshPartyTriggerUiFromState();
    return true;
}

function undoJigsPatch() {
    if (!lastJigsUndoRecord) return null;
    const { slotKey, prevRaw } = lastJigsUndoRecord;
    lastJigsUndoRecord = null;
    playerDataMap[slotKey] = prevRaw;
    refreshPartyTriggerUiFromState();
    return Number(slotKey) || 1;
}

initPartyTriggerOptimizer({
    getSnapshot: buildCurrentSimulationSnapshot,
    applyTriggerPatch: applyPartyTriggerPatch,
    undoTriggerPatch: undoPartyTriggerPatch,
});

initJigsOptimizer({
    getSnapshot: buildCurrentSimulationSnapshot,
    applyPatchToSlot: applyJigsPatchToSlot,
    undoLastPatch: undoJigsPatch,
    getItemName: getSimulationHistoryItemName,
    getAbilityName: (hrid) => getLocalizedHistoryValue(`abilityNames.${hrid}`, abilityDetailMap[hrid]?.name || hrid),
    getHouseRoomName: (hrid) => getLocalizedHistoryValue(`houseRoomNames.${hrid}`, houseRoomDetailMap[hrid]?.name || hrid),
    fetchMarketPrices: fetchPrices,
    showToast: (msg, type) => showMessage(msg, type),
});

for (const id of ['selectZone', 'selectDungeon', 'allowSoloZoneToggle', 'simDungeonToggle', 'simLabyrinthToggle',
    'simAllZoneToggle', 'simAllSoloToggle', 'labyrinthSupplyItemsBox', 'labyrinthUpgradesBox',
    'personalBuffsToggle', 'personalBuffsBox', 'mooPassToggle', 'comExpToggle', 'comExpInput', 'comDropToggle', 'comDropInput']) {
    document.getElementById(id).addEventListener('change', updateCombatStatsUI);
}

initFeatureWorkbench();

updateState();
updateUI();
buildScoreView?.refreshAll();
