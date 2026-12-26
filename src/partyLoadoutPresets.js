import { normalizeAbilityLevels, normalizeLearnedAbilityLevels } from "./abilityLevels.js";
import {
    GUILD_COMBAT_SHRINE_DETAILS,
    hasExplicitGuildCombatShrineLevels,
    normalizeGuildCombatShrineLevels,
} from "./guildCombatShrines.js";
import { normalizeTalismans } from "./talismans.js";

export const SAVED_LOADOUTS_STORAGE_KEY = "mwi_saved_party_loadouts_v1";
export const LIVE_ROSTER_STORAGE_KEY = "mwi_party_live_roster_v1";

const COMBAT_LEVEL_FIELDS = [
    "staminaLevel",
    "intelligenceLevel",
    "attackLevel",
    "meleeLevel",
    "defenseLevel",
    "rangedLevel",
    "magicLevel",
];

function safeParseJson(value) {
    if (!value) return null;
    if (typeof value === "object") return value;
    try {
        return JSON.parse(value);
    } catch {
        return null;
    }
}

function stripRefined(itemHrid) {
    const str = String(itemHrid || "");
    return str.endsWith("_refined") ? str.slice(0, -8) : str;
}

function normalizeWeaponLocation(loc) {
    const str = String(loc || "");
    if (str === "/item_locations/main_hand" || str === "/item_locations/two_hand") {
        return "/item_locations/weapon";
    }
    return str;
}

export function isGenericPlayerName(name) {
    const trimmed = String(name ?? "").trim();
    if (!trimmed) return true;
    return /^(player|玩家)\s*\d+$/i.test(trimmed);
}

export function extractCharacterIdentity(playerData, tabName = "") {
    const data = safeParseJson(playerData) || {};
    const rawId = data.characterId
        ?? data.characterID
        ?? data.privateSnapshot?.characterId
        ?? data.productionSnapshot?.characterId
        ?? data.character?.id
        ?? "";
    const characterId = rawId !== null && rawId !== undefined ? String(rawId).trim() : "";

    const candidates = [
        tabName,
        data.characterName,
        data.characterMeta?.name,
        data.character?.name,
    ];
    let name = "";
    for (const c of candidates) {
        const clean = String(c ?? "").trim();
        if (clean && !isGenericPlayerName(clean)) {
            name = clean;
            break;
        }
    }
    return {
        characterId,
        name,
        normalizedName: name ? name.toLocaleLowerCase() : "",
    };
}

export function createEmptyRoster() {
    return { byId: {}, byName: {} };
}

export function upsertLiveRosterEntry(roster, playerData, tabName = "", updatedAt = Date.now()) {
    const data = safeParseJson(playerData);
    if (!data || typeof data !== "object" || !data.player) return roster;

    const nextRoster = roster && typeof roster === "object"
        ? {
            byId: { ...(roster.byId || {}) },
            byName: { ...(roster.byName || {}) },
        }
        : createEmptyRoster();

    const identity = extractCharacterIdentity(data, tabName);
    if (!identity.characterId && !identity.normalizedName) {
        return nextRoster;
    }

    const prevEntry = (identity.characterId && nextRoster.byId[identity.characterId])
        || (identity.normalizedName && nextRoster.byName[identity.normalizedName])
        || null;

    const prevAbilityLevels = prevEntry?.playerData
        ? normalizeAbilityLevels(prevEntry.playerData)
        : {};
    const liveAbilityLevels = normalizeAbilityLevels(data);
    const mergedAbilityLevels = { ...prevAbilityLevels, ...liveAbilityLevels };

    const prevLearned = prevEntry?.playerData
        ? normalizeLearnedAbilityLevels(prevEntry.playerData)
        : {};
    const liveLearned = normalizeLearnedAbilityLevels(data);
    const mergedLearned = { ...prevLearned, ...liveLearned };

    const mergedData = structuredClone(data);
    mergedData.abilityLevels = mergedAbilityLevels;
    mergedData.learnedAbilityLevels = mergedLearned;
    if (identity.characterId) mergedData.characterId = identity.characterId;
    if (identity.name && !mergedData.characterName) mergedData.characterName = identity.name;

    const entry = {
        characterId: identity.characterId,
        name: identity.name || prevEntry?.name || "",
        playerData: mergedData,
        updatedAt,
    };

    if (identity.characterId) nextRoster.byId[identity.characterId] = entry;
    if (identity.normalizedName) nextRoster.byName[identity.normalizedName] = entry;
    return nextRoster;
}

export function findLiveMatch(identity, roster) {
    if (!identity || !roster) return null;
    if (identity.characterId && roster.byId?.[identity.characterId]) {
        return roster.byId[identity.characterId];
    }
    if (identity.normalizedName && roster.byName?.[identity.normalizedName]) {
        return roster.byName[identity.normalizedName];
    }
    return null;
}

function createEmptyChangeSummary() {
    return {
        skills: 0,
        abilities: 0,
        equipment: 0,
        refined: 0,
        talismans: 0,
        houseRooms: 0,
        shrines: 0,
        achievements: 0,
    };
}

function totalChanges(summary) {
    return summary.skills
        + summary.abilities
        + summary.equipment
        + summary.refined
        + summary.talismans
        + summary.houseRooms
        + summary.shrines
        + summary.achievements;
}

/**
 * Updates ONLY progression levels & refined status on `presetPlayerData` from `livePlayerData`.
 * Never alters which abilities are equipped, ability slot order, triggerMap, food, drinks,
 * personalBuffs, unrelated gear swaps, or which talisman modifiers are slotted.
 */
export function syncPlayerProgression(presetPlayerData, livePlayerData) {
    const preset = structuredClone(safeParseJson(presetPlayerData) || {});
    const live = safeParseJson(livePlayerData) || {};
    const summary = createEmptyChangeSummary();

    if (!preset.player || !live.player) {
        return { updated: preset, changed: false, summary };
    }

    // 1. Combat skill levels
    for (const field of COMBAT_LEVEL_FIELDS) {
        const rawLive = field === "meleeLevel"
            ? (live.player[field] ?? live.player.powerLevel)
            : live.player[field];
        const liveLv = Number(rawLive);
        if (!Number.isFinite(liveLv) || liveLv < 1) continue;
        const curLv = Number(field === "meleeLevel"
            ? (preset.player[field] ?? preset.player.powerLevel ?? 1)
            : (preset.player[field] ?? 1));
        if (curLv !== liveLv) {
            preset.player[field] = liveLv;
            summary.skills += 1;
        }
    }

    // 2. Ability levels (ONLY levels; never changes equipped abilityHrid or slot order or triggers)
    const liveAbilityLevels = normalizeAbilityLevels(live);
    const liveLearnedLevels = normalizeLearnedAbilityLevels(live);
    if (Array.isArray(preset.abilities)) {
        for (const entry of preset.abilities) {
            const hrid = String(entry?.abilityHrid || "");
            if (!hrid) continue;
            const liveLv = liveAbilityLevels[hrid];
            if (!Number.isInteger(liveLv) || liveLv < 1) continue;
            if (Number(entry.level) !== liveLv) {
                entry.level = typeof entry.level === "string" ? String(liveLv) : liveLv;
                summary.abilities += 1;
            }
        }
    }
    if (Object.keys(liveAbilityLevels).length > 0) {
        const prevMap = preset.abilityLevels && typeof preset.abilityLevels === "object"
            ? { ...preset.abilityLevels }
            : {};
        preset.abilityLevels = { ...prevMap, ...liveAbilityLevels };
    }
    if (Object.keys(liveLearnedLevels).length > 0) {
        const prevLearned = preset.learnedAbilityLevels && typeof preset.learnedAbilityLevels === "object"
            ? { ...preset.learnedAbilityLevels }
            : {};
        preset.learnedAbilityLevels = { ...prevLearned, ...liveLearnedLevels };
    }

    // 3. Equipment enhancement levels & refined status (matches by base itemHrid)
    if (Array.isArray(preset.player.equipment) && Array.isArray(live.player.equipment)) {
        const liveEquip = live.player.equipment.filter((item) => item?.itemHrid);
        for (const pItem of preset.player.equipment) {
            if (!pItem?.itemHrid) continue;
            const baseHrid = stripRefined(pItem.itemHrid);
            const pLoc = String(pItem.itemLocationHrid || "");
            const pWeaponLoc = normalizeWeaponLocation(pLoc);

            const match = liveEquip.find((l) => stripRefined(l.itemHrid) === baseHrid && String(l.itemLocationHrid || "") === pLoc)
                || liveEquip.find((l) => stripRefined(l.itemHrid) === baseHrid && normalizeWeaponLocation(l.itemLocationHrid) === pWeaponLoc)
                || liveEquip.find((l) => stripRefined(l.itemHrid) === baseHrid);
            if (!match) continue;

            if (pItem.itemHrid !== match.itemHrid) {
                pItem.itemHrid = match.itemHrid;
                summary.refined += 1;
            }
            const liveEnh = Math.max(0, Math.floor(Number(match.enhancementLevel) || 0));
            const curEnh = Math.max(0, Math.floor(Number(pItem.enhancementLevel) || 0));
            if (curEnh !== liveEnh) {
                pItem.enhancementLevel = liveEnh;
                summary.equipment += 1;
            }
        }
    }

    // 4. Talismans: belt enhancement/refined & modifier grades (never changes which modifiers are slotted)
    const presetTal = normalizeTalismans(preset);
    const liveTal = normalizeTalismans(live);
    let talChanged = false;
    if (presetTal.belt?.hrid && liveTal.belt?.hrid && stripRefined(presetTal.belt.hrid) === stripRefined(liveTal.belt.hrid)) {
        if (presetTal.belt.hrid !== liveTal.belt.hrid) {
            presetTal.belt.hrid = liveTal.belt.hrid;
            summary.refined += 1;
            talChanged = true;
        }
        if (Number(presetTal.belt.enhancementLevel || 0) !== Number(liveTal.belt.enhancementLevel || 0)) {
            presetTal.belt.enhancementLevel = Number(liveTal.belt.enhancementLevel || 0);
            summary.talismans += 1;
            talChanged = true;
        }
    }
    const slotGradeMap = new Map(); // `${slotIndex}:${hrid}` -> maxGrade
    const globalGradeMap = new Map(); // hrid -> maxGrade
    (liveTal.slots || []).forEach((slot, sIdx) => {
        for (const mod of slot?.modifiers || []) {
            if (!mod?.hrid || !(mod.grade > 0)) continue;
            const sk = `${sIdx}:${mod.hrid}`;
            slotGradeMap.set(sk, Math.max(slotGradeMap.get(sk) || 0, mod.grade));
            globalGradeMap.set(mod.hrid, Math.max(globalGradeMap.get(mod.hrid) || 0, mod.grade));
        }
    });
    (presetTal.slots || []).forEach((slot, sIdx) => {
        for (const mod of slot?.modifiers || []) {
            if (!mod?.hrid) continue;
            const liveGrade = slotGradeMap.get(`${sIdx}:${mod.hrid}`) || globalGradeMap.get(mod.hrid) || 0;
            if (liveGrade > 0 && liveGrade !== mod.grade) {
                mod.grade = liveGrade;
                summary.talismans += 1;
                talChanged = true;
            }
        }
        if (Array.isArray(slot?.editorRows)) {
            for (const row of slot.editorRows) {
                if (!row?.hrid) continue;
                const liveGrade = slotGradeMap.get(`${sIdx}:${row.hrid}`) || globalGradeMap.get(row.hrid) || 0;
                if (liveGrade > 0 && liveGrade !== row.grade) {
                    row.grade = liveGrade;
                    talChanged = true;
                }
            }
        }
    });
    if (talChanged) {
        preset.talismans = presetTal;
    }

    // 5. House rooms
    if (live.houseRooms && typeof live.houseRooms === "object") {
        const nextRooms = preset.houseRooms && typeof preset.houseRooms === "object"
            ? { ...preset.houseRooms }
            : {};
        for (const [roomHrid, rawLv] of Object.entries(live.houseRooms)) {
            const liveLv = Math.max(0, Math.floor(Number(rawLv) || 0));
            if (liveLv <= 0) continue;
            const curLv = Math.max(0, Math.floor(Number(nextRooms[roomHrid]) || 0));
            if (curLv !== liveLv) {
                nextRooms[roomHrid] = liveLv;
                summary.houseRooms += 1;
            }
        }
        preset.houseRooms = nextRooms;
    }

    // 6. Guild combat shrines
    if (hasExplicitGuildCombatShrineLevels(live.guildCombatBuffLevels)) {
        const liveShrines = normalizeGuildCombatShrineLevels(live.guildCombatBuffLevels);
        const hasAnyPositive = GUILD_COMBAT_SHRINE_DETAILS.some(({ key }) => liveShrines[key] > 0);
        if (hasAnyPositive) {
            const curShrines = normalizeGuildCombatShrineLevels(preset.guildCombatBuffLevels);
            let shrineChanged = false;
            for (const { key } of GUILD_COMBAT_SHRINE_DETAILS) {
                if (curShrines[key] !== liveShrines[key]) {
                    curShrines[key] = liveShrines[key];
                    summary.shrines += 1;
                    shrineChanged = true;
                }
            }
            if (shrineChanged) preset.guildCombatBuffLevels = curShrines;
        }
    }

    // 7. Achievements (additive unlock merge)
    if (live.achievements && typeof live.achievements === "object") {
        const presetAch = preset.achievements && typeof preset.achievements === "object"
            ? { ...preset.achievements }
            : {};
        const liveAch = live.achievements.achievements && typeof live.achievements.achievements === "object"
            ? live.achievements.achievements
            : live.achievements;
        const targetContainer = presetAch.achievements && typeof presetAch.achievements === "object"
            ? { ...presetAch.achievements }
            : null;
        for (const [key, val] of Object.entries(liveAch)) {
            if (!val) continue;
            if (targetContainer) {
                if (!targetContainer[key]) {
                    targetContainer[key] = true;
                    summary.achievements += 1;
                }
            } else if (!presetAch[key]) {
                presetAch[key] = true;
                summary.achievements += 1;
            }
        }
        if (summary.achievements > 0) {
            preset.achievements = targetContainer ? { ...presetAch, achievements: targetContainer } : presetAch;
        }
    }

    // Preserve characterId for future ID-based matching if missing
    if (!preset.characterId && live.characterId) {
        preset.characterId = String(live.characterId);
    }

    return {
        updated: preset,
        changed: totalChanges(summary) > 0,
        summary,
    };
}

export function syncPresetAgainstRoster(preset, roster) {
    if (!preset || !preset.playerDataMap || !roster) {
        return { preset, changed: false, playerReports: [] };
    }
    const nextPreset = structuredClone(preset);
    let changed = false;
    const playerReports = [];

    for (const slot of ["1", "2", "3", "4", "5"]) {
        const raw = nextPreset.playerDataMap?.[slot];
        if (!raw) continue;
        const parsed = safeParseJson(raw);
        if (!parsed?.player) continue;
        const tabName = nextPreset.playerNames?.[slot] || "";
        const identity = extractCharacterIdentity(parsed, tabName);
        const match = findLiveMatch(identity, roster);
        if (!match) continue;

        const res = syncPlayerProgression(parsed, match.playerData);
        if (res.changed) {
            nextPreset.playerDataMap[slot] = JSON.stringify(res.updated);
            changed = true;
            playerReports.push({
                slot,
                name: identity.name || match.name || `Player ${slot}`,
                summary: res.summary,
            });
        }
    }

    if (changed) nextPreset.updatedAt = Date.now();
    return { preset: nextPreset, changed, playerReports };
}

export function syncAllPresetsAgainstRoster(presets, roster) {
    const nextPresets = [];
    let updatedCount = 0;
    const reports = [];
    for (const preset of presets || []) {
        const res = syncPresetAgainstRoster(preset, roster);
        nextPresets.push(res.preset);
        if (res.changed) {
            updatedCount += 1;
            reports.push({ id: res.preset.id, name: res.preset.name, playerReports: res.playerReports });
        }
    }
    return { presets: nextPresets, updatedCount, reports };
}

export function formatSyncSummary(playerReports, isZh = true) {
    if (!Array.isArray(playerReports) || playerReports.length === 0) return "";
    return playerReports.map(({ name, summary }) => {
        const parts = [];
        if (summary.skills) parts.push(isZh ? `属性${summary.skills}` : `skills:${summary.skills}`);
        if (summary.abilities) parts.push(isZh ? `技能等级${summary.abilities}` : `abilities:${summary.abilities}`);
        if (summary.equipment) parts.push(isZh ? `强化${summary.equipment}` : `enh:${summary.equipment}`);
        if (summary.refined) parts.push(isZh ? `精炼${summary.refined}` : `refined:${summary.refined}`);
        if (summary.talismans) parts.push(isZh ? `符石${summary.talismans}` : `talismans:${summary.talismans}`);
        if (summary.houseRooms) parts.push(isZh ? `房屋${summary.houseRooms}` : `house:${summary.houseRooms}`);
        if (summary.shrines) parts.push(isZh ? `神龛${summary.shrines}` : `shrines:${summary.shrines}`);
        if (summary.achievements) parts.push(isZh ? `成就${summary.achievements}` : `ach:${summary.achievements}`);
        return `${name}(${parts.join("/")})`;
    }).join("、");
}

function readStorageJson(key, fallback) {
    try {
        const raw = localStorage.getItem(key);
        if (!raw) return fallback;
        const parsed = JSON.parse(raw);
        return parsed ?? fallback;
    } catch {
        return fallback;
    }
}

function writeStorageJson(key, value) {
    try {
        localStorage.setItem(key, JSON.stringify(value));
    } catch {
        // ignore storage errors
    }
}

function t(key, fallback, options) {
    try {
        if (globalThis.i18next?.t) {
            const val = globalThis.i18next.t(`common:partyLoadouts.${key}`, options);
            if (val && val !== `common:partyLoadouts.${key}` && val !== `partyLoadouts.${key}`) {
                return val;
            }
        }
    } catch {
        // ignore
    }
    if (typeof fallback === "string" && options) {
        return fallback.replace(/\{\{(\w+)\}\}/g, (_, k) => (options[k] !== undefined ? String(options[k]) : ""));
    }
    return fallback;
}

function isZh() {
    return String(globalThis.i18next?.language || "zh").toLowerCase().startsWith("zh");
}

/**
 * Initializes the main-page Saved Party Loadouts bar with automatic live progression sync.
 */
export function initPartyLoadoutPresets({
    captureCurrentLoadout,
    applyLoadoutPreset,
    showToast = null,
} = {}) {
    const selEl = document.getElementById("selectSavedPartyLoadout");
    const inpName = document.getElementById("inputSavedPartyLoadoutName");
    const btnSave = document.getElementById("buttonSavePartyLoadout");
    const btnDelete = document.getElementById("buttonDeletePartyLoadout");
    if (!selEl || !btnSave) return null;

    let presets = readStorageJson(SAVED_LOADOUTS_STORAGE_KEY, []);
    if (!Array.isArray(presets)) presets = [];
    let roster = readStorageJson(LIVE_ROSTER_STORAGE_KEY, createEmptyRoster());
    if (!roster || typeof roster !== "object") roster = createEmptyRoster();

    let deleteArmedId = "";
    let deleteArmTimer = null;

    const persist = () => {
        writeStorageJson(SAVED_LOADOUTS_STORAGE_KEY, presets);
        writeStorageJson(LIVE_ROSTER_STORAGE_KEY, roster);
    };

    const disarmDelete = () => {
        deleteArmedId = "";
        if (deleteArmTimer) {
            clearTimeout(deleteArmTimer);
            deleteArmTimer = null;
        }
        if (btnDelete) btnDelete.textContent = t("delete", "删除");
    };

    const renderSelect = (selectedId = selEl.value) => {
        selEl.replaceChildren();
        const placeholder = document.createElement("option");
        placeholder.value = "";
        placeholder.textContent = t("selectPlaceholder", "-- 选择已保存配装 --");
        selEl.appendChild(placeholder);
        for (const p of presets) {
            const opt = document.createElement("option");
            opt.value = p.id;
            const count = Array.isArray(p.selectedPlayers) ? p.selectedPlayers.length : 0;
            opt.textContent = count > 0 ? `${p.name} (${count})` : p.name;
            selEl.appendChild(opt);
        }
        if (selectedId && presets.some((p) => p.id === selectedId)) {
            selEl.value = selectedId;
        } else {
            selEl.value = "";
        }
        if (btnDelete) btnDelete.disabled = !selEl.value;
    };

    const mergeIntoRosterFromCapture = (captured) => {
        if (!captured?.playerDataMap) return;
        for (const slot of ["1", "2", "3", "4", "5"]) {
            const raw = captured.playerDataMap[slot];
            if (!raw) continue;
            roster = upsertLiveRosterEntry(roster, raw, captured.playerNames?.[slot] || "");
        }
    };

    const mergeIntoRosterFromBridge = async () => {
        try {
            const bridge = globalThis.window?.__MWI_SIM_BRIDGE__;
            if (!bridge || typeof bridge.getPayload !== "function") return;
            const raw = await bridge.getPayload();
            const parsed = safeParseJson(raw);
            const exportObj = parsed?.exportObj;
            if (!exportObj || typeof exportObj !== "object") return;
            const names = Array.isArray(parsed.playerIDs) ? parsed.playerIDs : [];
            for (const slot of ["1", "2", "3", "4", "5"]) {
                const entry = exportObj[slot];
                if (!entry) continue;
                roster = upsertLiveRosterEntry(roster, entry, names[Number(slot) - 1] || "");
            }
        } catch {
            // ignore bridge read failures
        }
    };

    const recordCurrentPartyAndSyncAll = async ({ silent = false } = {}) => {
        const captured = typeof captureCurrentLoadout === "function" ? captureCurrentLoadout() : null;
        mergeIntoRosterFromCapture(captured);
        await mergeIntoRosterFromBridge();

        const { presets: nextPresets, updatedCount } = syncAllPresetsAgainstRoster(presets, roster);
        presets = nextPresets;
        persist();
        renderSelect(selEl.value);
        if (!silent && updatedCount > 0) {
            showToast?.(t("syncedAfterImport", `已自动同步 ${updatedCount} 套已存配装的等级/精炼/符石/房子/神龛。`, { count: updatedCount }), "info");
        }
        return { updatedCount };
    };

    btnSave.addEventListener("click", () => {
        disarmDelete();
        const name = String(inpName?.value || "").trim();
        if (!name) {
            showToast?.(t("emptyName", "请先输入配装名称。"), "warning");
            inpName?.focus();
            return;
        }
        const captured = typeof captureCurrentLoadout === "function" ? captureCurrentLoadout() : null;
        if (!captured?.playerDataMap) return;

        mergeIntoRosterFromCapture(captured);
        const existingIdx = presets.findIndex((p) => p.name === name);
        const id = existingIdx >= 0 ? presets[existingIdx].id : `loadout_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const record = {
            id,
            name,
            updatedAt: Date.now(),
            selectedPlayers: captured.selectedPlayers || [],
            playerNames: captured.playerNames || {},
            playerDataMap: captured.playerDataMap,
            target: captured.target || null,
        };
        if (existingIdx >= 0) {
            presets[existingIdx] = record;
            showToast?.(t("updatedNotice", `已更新配装「${name}」。`, { name }), "success");
        } else {
            presets.push(record);
            showToast?.(t("savedNotice", `已保存配装「${name}」（共 ${record.selectedPlayers.length} 人）。`, {
                name,
                count: record.selectedPlayers.length,
            }), "success");
        }
        persist();
        renderSelect(id);
    });

    selEl.addEventListener("change", async () => {
        disarmDelete();
        const id = selEl.value;
        if (btnDelete) btnDelete.disabled = !id;
        if (!id) return;
        const idx = presets.findIndex((p) => p.id === id);
        if (idx < 0) return;

        const currentCaptured = typeof captureCurrentLoadout === "function" ? captureCurrentLoadout() : null;
        mergeIntoRosterFromCapture(currentCaptured);
        await mergeIntoRosterFromBridge();

        const syncRes = syncPresetAgainstRoster(presets[idx], roster);
        presets[idx] = syncRes.preset;
        persist();
        renderSelect(id);

        if (inpName) inpName.value = syncRes.preset.name;
        if (typeof applyLoadoutPreset === "function") {
            applyLoadoutPreset(syncRes.preset);
        }

        if (syncRes.changed) {
            const details = formatSyncSummary(syncRes.playerReports, isZh());
            showToast?.(t("loadedWithSync", `已载入「${syncRes.preset.name}」，并自动更新：${details}`, {
                name: syncRes.preset.name,
                details,
            }), "success");
        } else {
            showToast?.(t("loadedNotice", `已载入配装「${syncRes.preset.name}」。`, { name: syncRes.preset.name }), "info");
        }
    });

    btnDelete?.addEventListener("click", () => {
        const id = selEl.value;
        if (!id) return;
        const idx = presets.findIndex((p) => p.id === id);
        if (idx < 0) return;
        if (deleteArmedId !== id) {
            deleteArmedId = id;
            btnDelete.textContent = t("deleteConfirmInline", "再点一次确认删除");
            deleteArmTimer = setTimeout(disarmDelete, 4000);
            return;
        }
        const removed = presets[idx];
        presets.splice(idx, 1);
        disarmDelete();
        persist();
        if (inpName) inpName.value = "";
        renderSelect("");
        showToast?.(t("deletedNotice", `已删除配装「${removed.name}」。`, { name: removed.name }), "info");
    });

    renderSelect("");

    return {
        recordCurrentPartyAndSyncAll,
        getPresets: () => presets,
        getRoster: () => roster,
    };
}
