import { TALISMAN_DATA } from "./talismans.js";
import { getSavedWorkerCount } from "./simulationWorkerPool.js";
import talismanModifierDetailMap from "./combatsimulator/data/talismanModifierDetailMap.json";
import abilityDetailMap from "./combatsimulator/data/abilityDetailMap.json";
import itemDetailMap from "./combatsimulator/data/itemDetailMap.json";

const ONE_SECOND = 1e9;
const ONE_HOUR = 3600 * ONE_SECOND;

export const TALISMAN_TYPE_HRID = "/talisman_types/combat";
export const COMBAT_STAT_TARGET_HRID = "/talisman_modifier_targets/combat_stat";
export const SPECIAL_GROUP_HRID = "/talisman_modifier_groups/special";

export const EXCLUDED_EXPERIENCE_MODIFIER_HRIDS = new Set([
    "/talisman_modifiers/stamina_experience",
    "/talisman_modifiers/intelligence_experience",
    "/talisman_modifiers/attack_experience",
    "/talisman_modifiers/defense_experience",
    "/talisman_modifiers/melee_experience",
    "/talisman_modifiers/ranged_experience",
    "/talisman_modifiers/magic_experience",
]);

const GROUP_KEY_BY_HRID = {
    "/talisman_modifier_groups/offense": "offense",
    "/talisman_modifier_groups/special": "special",
    "/talisman_modifier_groups/defense": "defense",
    "/talisman_modifier_groups/utility": "utility",
};

const MODIFIER_SORT_RANK = new Map(
    Object.values(talismanModifierDetailMap)
        .sort((a, b) => a.sortIndex - b.sortIndex)
        .map((mod, idx) => [mod.hrid, idx])
);

/**
 * 返回所有可实际作用于战斗模拟的有效战斗符石词条（排除 noncombat_stat 与 7 个单技能经验词条）。
 */
export function getValidCombatModifiers() {
    return Object.values(talismanModifierDetailMap)
        .filter(
            (mod) =>
                mod.talismanTypeHrid === TALISMAN_TYPE_HRID &&
                mod.targetHrid === COMBAT_STAT_TARGET_HRID &&
                !EXCLUDED_EXPERIENCE_MODIFIER_HRIDS.has(mod.hrid)
        )
        .sort((a, b) => a.sortIndex - b.sortIndex)
        .map((mod) => ({
            ...mod,
            groupKey: GROUP_KEY_BY_HRID[mod.groupHrid] || "utility",
            isSpecial: mod.groupHrid === SPECIAL_GROUP_HRID,
        }));
}

export function isSpecialModifierHrid(hrid) {
    return talismanModifierDetailMap[hrid]?.groupHrid === SPECIAL_GROUP_HRID;
}

/**
 * 按当前武器流派（物理/远程/魔法、伤害类型、盾牌与已配技能）自动筛选推荐进攻+Special 词条。
 */
export function getRecommendedOffenseModifiers({
    combatStyleHrid = "",
    damageType = "",
    offHandItemHrid = "",
    abilities = [],
} = {}) {
    const validSet = new Set(getValidCombatModifiers().map((m) => m.hrid));
    const recommended = new Set([
        "/talisman_modifiers/auto_attack_damage",
        "/talisman_modifiers/ability_damage",
        "/talisman_modifiers/attack_speed",
        "/talisman_modifiers/cast_speed",
        "/talisman_modifiers/ability_haste",
        "/talisman_modifiers/critical_rate",
        "/talisman_modifiers/critical_damage",
    ]);

    for (const mod of getValidCombatModifiers()) {
        if (mod.isSpecial) {
            recommended.add(mod.hrid);
        }
    }

    if (
        combatStyleHrid === "/combat_styles/stab" ||
        combatStyleHrid === "/combat_styles/slash" ||
        combatStyleHrid === "/combat_styles/smash"
    ) {
        recommended.add("/talisman_modifiers/melee_accuracy");
        recommended.add("/talisman_modifiers/melee_damage");
    } else if (combatStyleHrid === "/combat_styles/ranged") {
        recommended.add("/talisman_modifiers/ranged_accuracy");
        recommended.add("/talisman_modifiers/ranged_damage");
    } else if (combatStyleHrid === "/combat_styles/magic") {
        recommended.add("/talisman_modifiers/magic_accuracy");
        recommended.add("/talisman_modifiers/magic_damage");
    } else {
        recommended.add("/talisman_modifiers/melee_accuracy");
        recommended.add("/talisman_modifiers/melee_damage");
        recommended.add("/talisman_modifiers/ranged_accuracy");
        recommended.add("/talisman_modifiers/ranged_damage");
        recommended.add("/talisman_modifiers/magic_accuracy");
        recommended.add("/talisman_modifiers/magic_damage");
    }

    let usesPhysical = damageType === "/damage_types/physical";
    let usesElemental =
        damageType === "/damage_types/fire" ||
        damageType === "/damage_types/nature" ||
        damageType === "/damage_types/water";

    for (const entry of abilities || []) {
        const abHrid = entry?.abilityHrid ?? entry?.hrid ?? "";
        const ab = abilityDetailMap[abHrid];
        for (const eff of ab?.abilityEffects || []) {
            if (eff.damageType === "/damage_types/physical") usesPhysical = true;
            if (
                eff.damageType === "/damage_types/fire" ||
                eff.damageType === "/damage_types/nature" ||
                eff.damageType === "/damage_types/water"
            ) {
                usesElemental = true;
            }
            if (eff.effectType === "/ability_effect_types/heal") {
                recommended.add("/talisman_modifiers/healing_amplify");
            }
        }
    }

    if (usesPhysical || !usesElemental) {
        recommended.add("/talisman_modifiers/physical_amplify");
        recommended.add("/talisman_modifiers/armor_penetration");
    }
    if (usesElemental || combatStyleHrid === "/combat_styles/magic") {
        recommended.add("/talisman_modifiers/elemental_amplify");
        recommended.add("/talisman_modifiers/elemental_penetration");
    }

    const offHandDetail = offHandItemHrid ? itemDetailMap[offHandItemHrid] : null;
    if (
        offHandDetail?.equipmentDetail?.combatStats?.defensiveDamage > 0 ||
        String(offHandItemHrid).includes("shield") ||
        String(offHandItemHrid).includes("buckler")
    ) {
        recommended.add("/talisman_modifiers/defensive_damage");
    }

    return [...recommended].filter((hrid) => validSet.has(hrid));
}

export function canonicalSlotKey(slotHrids) {
    return [...slotHrids]
        .sort((a, b) => (MODIFIER_SORT_RANK.get(a) ?? 999) - (MODIFIER_SORT_RANK.get(b) ?? 999))
        .join(",");
}

export function canonicalLoadoutKey(slots) {
    return slots
        .filter((s) => Array.isArray(s) && s.length > 0)
        .map((s) => canonicalSlotKey(s))
        .sort()
        .join("|");
}

export function buildSlottedTalismansPayload(slots, grade = 6) {
    const g = Math.max(1, Math.min(TALISMAN_DATA.maxGrade ?? 6, Math.floor(Number(grade) || 6)));
    return (slots || [])
        .map((slotMods, idx) => ({
            talismanTypeHrid: TALISMAN_TYPE_HRID,
            slotIndex: idx + 1,
            modifiers: (slotMods || []).map((hrid) => ({ hrid, grade: g })),
        }))
        .filter((entry) => entry.modifiers.length > 0);
}

/**
 * 快速模式第一阶段：为每个候选词条生成"仅 1 号槽装 1 条"的边际增益测试任务。
 */
export function generateSingleModifierTests(modifierHrids, grade = 6) {
    const seen = new Set();
    const tests = [];
    for (const hrid of modifierHrids || []) {
        if (!hrid || seen.has(hrid) || !talismanModifierDetailMap[hrid]) continue;
        seen.add(hrid);
        const slots = [[hrid]];
        tests.push({
            id: `single:${hrid}`,
            kind: "single",
            modifierHrid: hrid,
            slots,
            slottedTalismans: buildSlottedTalismansPayload(slots, grade),
        });
    }
    return tests;
}

function generateSubsetsOfSize(arr, size, startIdx, cur, out) {
    if (cur.length === size) {
        out.push(cur.slice());
        return;
    }
    const needed = size - cur.length;
    for (let i = startIdx; i <= arr.length - needed; i++) {
        cur.push(arr[i]);
        generateSubsetsOfSize(arr, size, i + 1, cur, out);
        cur.pop();
    }
}

/**
 * 精确模式组合生成器：
 * - 单槽最多 4 条不重复词条
 * - special 词条全局最多出现 1 次（跨槽去重）
 * - 允许跨槽重复普通词条时，按多重集合去重并忽略槽位排列顺序；不允许时所有词条全局去重
 * - 受 maxCombinations 上限保护，防止组合爆炸卡死浏览器
 */
export function generateExactCombinations({
    modifierHrids = [],
    slotCount = 1,
    grade = 6,
    allowNormalRepeat = true,
    maxCombinations = 300,
    maxPerSlot = TALISMAN_DATA.maxModifierCount ?? 4,
} = {}) {
    const slotsLimit = Math.max(0, Math.min(TALISMAN_DATA.maxSlotCount ?? 3, Math.floor(Number(slotCount) || 0)));
    const cap = Math.max(1, Math.floor(Number(maxCombinations) || 300));
    const uniqueHrids = [...new Set(modifierHrids)].filter((h) => Boolean(talismanModifierDetailMap[h]));
    uniqueHrids.sort((a, b) => (MODIFIER_SORT_RANK.get(a) ?? 999) - (MODIFIER_SORT_RANK.get(b) ?? 999));

    if (slotsLimit === 0 || uniqueHrids.length === 0) {
        return { combinations: [], capped: false, totalCount: 0 };
    }

    const normalHrids = uniqueHrids.filter((h) => !isSpecialModifierHrid(h));
    const specialHrids = uniqueHrids.filter((h) => isSpecialModifierHrid(h));
    const combinations = [];
    let capped = false;

    if (allowNormalRepeat) {
        // 预先构建合法的单颗符石候选集（优先 4 条，若普通词条不足 4 个则也包含填充较少但含不同数量 special 的满配石）
        const stoneMap = new Map();
        const maxLines = Math.min(maxPerSlot, uniqueHrids.length);
        const minLines = Math.min(maxLines, normalHrids.length);

        for (let size = maxLines; size >= Math.max(1, minLines); size--) {
            const subsets = [];
            generateSubsetsOfSize(uniqueHrids, size, 0, [], subsets);
            for (const sub of subsets) {
                const specials = sub.filter((h) => isSpecialModifierHrid(h));
                // 仅保留：要么满 4 条，要么该石用尽了全部普通词条（否则未用满普通词条是严格劣于满配的）
                const normalsCount = sub.length - specials.length;
                if (sub.length === maxPerSlot || normalsCount === normalHrids.length) {
                    const key = canonicalSlotKey(sub);
                    if (!stoneMap.has(key)) {
                        stoneMap.set(key, { mods: sub, specials, key });
                    }
                }
            }
        }

        const singleStones = [...stoneMap.values()];
        const chosen = [];
        const usedSpecials = new Set();

        const dfs = (startStoneIdx, depth) => {
            if (capped) return;
            if (depth === slotsLimit) {
                // 最大化校验：不允许某颗未满 4 行的符石仍有未使用的 special 词条可填入
                const hasUnusedSpecialWithRoom = chosen.some(
                    (st) => st.mods.length < maxPerSlot && specialHrids.some((sp) => !usedSpecials.has(sp))
                );
                if (hasUnusedSpecialWithRoom) return;

                if (combinations.length >= cap) {
                    capped = true;
                    return;
                }
                const slots = chosen.map((st) => st.mods.slice());
                combinations.push({
                    slots,
                    key: canonicalLoadoutKey(slots),
                    slottedTalismans: buildSlottedTalismansPayload(slots, grade),
                });
                return;
            }

            for (let i = startStoneIdx; i < singleStones.length; i++) {
                const st = singleStones[i];
                let conflict = false;
                for (const sp of st.specials) {
                    if (usedSpecials.has(sp)) {
                        conflict = true;
                        break;
                    }
                }
                if (conflict) continue;

                for (const sp of st.specials) usedSpecials.add(sp);
                chosen.push(st);
                dfs(i, depth + 1);
                chosen.pop();
                for (const sp of st.specials) usedSpecials.delete(sp);
                if (capped) return;
            }
        };

        dfs(0, 0);
    } else {
        // 不允许跨槽重复任何词条：使用每个尚未分配集合中最小词条必入当前槽的规范序，消除槽位排列重复
        const usedGlobal = new Set();
        const chosen = [];

        const dfsDisjoint = (depth) => {
            if (capped) return;
            const remaining = uniqueHrids.filter((h) => !usedGlobal.has(h));
            if (depth === slotsLimit || remaining.length === 0) {
                if (chosen.length === 0) return;
                if (combinations.length >= cap) {
                    capped = true;
                    return;
                }
                const slots = chosen.map((st) => st.slice());
                combinations.push({
                    slots,
                    key: canonicalLoadoutKey(slots),
                    slottedTalismans: buildSlottedTalismansPayload(slots, grade),
                });
                return;
            }

            const firstMod = remaining[0];
            const rest = remaining.slice(1);
            const size = Math.min(maxPerSlot, remaining.length);
            const tails = [];
            generateSubsetsOfSize(rest, size - 1, 0, [], tails);

            for (const tail of tails) {
                const stone = [firstMod, ...tail];
                for (const h of stone) usedGlobal.add(h);
                chosen.push(stone);
                dfsDisjoint(depth + 1);
                chosen.pop();
                for (const h of stone) usedGlobal.delete(h);
                if (capped) return;
            }
        };

        dfsDisjoint(0);
    }

    return {
        combinations,
        capped,
        totalCount: combinations.length,
    };
}

/**
 * 快速模式第二阶段：根据单词条边际榜自动拼装若干满槽候选组合（纯普通 Top、Top 混搭、逐个与组合搭配 Special）。
 */
export function generateFastModeCandidates({
    rankedSingleResults = [],
    slotCount = 1,
    grade = 6,
    maxPerSlot = TALISMAN_DATA.maxModifierCount ?? 4,
} = {}) {
    const slotsLimit = Math.max(0, Math.min(TALISMAN_DATA.maxSlotCount ?? 3, Math.floor(Number(slotCount) || 0)));
    if (slotsLimit === 0 || rankedSingleResults.length === 0) return [];

    const rankedNormals = rankedSingleResults.filter((r) => !isSpecialModifierHrid(r.modifierHrid)).map((r) => r.modifierHrid);
    const rankedSpecials = rankedSingleResults.filter((r) => isSpecialModifierHrid(r.modifierHrid)).map((r) => r.modifierHrid);

    const candidateLoadouts = [];
    const seenKeys = new Set();

    const addLoadout = (rawSlots, label = "") => {
        const cleanSlots = [];
        const usedSpecials = new Set();
        for (let s = 0; s < slotsLimit; s++) {
            const uniq = [];
            const seenSlot = new Set();
            for (const h of rawSlots[s] || []) {
                if (!h || seenSlot.has(h)) continue;
                if (isSpecialModifierHrid(h)) {
                    if (usedSpecials.has(h)) continue;
                    usedSpecials.add(h);
                }
                seenSlot.add(h);
                uniq.push(h);
                if (uniq.length === maxPerSlot) break;
            }
            if (uniq.length > 0) cleanSlots.push(uniq);
        }
        if (cleanSlots.length === 0) return;
        const key = canonicalLoadoutKey(cleanSlots);
        if (seenKeys.has(key)) return;
        seenKeys.add(key);
        candidateLoadouts.push({
            slots: cleanSlots,
            key,
            label,
            slottedTalismans: buildSlottedTalismansPayload(cleanSlots, grade),
        });
    };

    const fillSlotWithNormals = (seedMods, extraNormals) => {
        const res = [...seedMods];
        const set = new Set(res);
        for (const n of extraNormals) {
            if (res.length >= maxPerSlot) break;
            if (!set.has(n)) {
                set.add(n);
                res.push(n);
            }
        }
        return res;
    };

    const top4Normals = rankedNormals.slice(0, maxPerSlot);
    if (top4Normals.length > 0) {
        // 1) Top-4 普通词条拉满全部槽位
        addLoadout(Array.from({ length: slotsLimit }, () => top4Normals.slice()));

        // 2) 若普通词条有更多备选，生成 Top 4/Top 8 混合方案
        if (rankedNormals.length > 4) {
            const topAlt = [rankedNormals[0], rankedNormals[1], rankedNormals[2], rankedNormals[4]].filter(Boolean);
            addLoadout(Array.from({ length: slotsLimit }, () => topAlt.slice()));
            if (slotsLimit >= 2) {
                addLoadout(
                    Array.from({ length: slotsLimit }, (_, i) => (i === 0 ? top4Normals.slice() : topAlt.slice()))
                );
            }
            if (rankedNormals.length >= 6) {
                const topAlt2 = [rankedNormals[0], rankedNormals[1], rankedNormals[4], rankedNormals[5]].filter(Boolean);
                addLoadout(
                    Array.from({ length: slotsLimit }, (_, i) => (i % 2 === 0 ? top4Normals.slice() : topAlt2.slice()))
                );
            }
            if (rankedNormals.length >= 8 && slotsLimit >= 2) {
                const secondTier = rankedNormals.slice(4, 8);
                addLoadout(
                    Array.from({ length: slotsLimit }, (_, i) =>
                        i === 0 ? top4Normals.slice() : fillSlotWithNormals(secondTier, rankedNormals)
                    )
                );
            }
        }

        // 3) 单词条替换 4 号位变体（用 Top3 作为基石，第 4 行分别试第 4~8 名普通词条）
        if (rankedNormals.length > 4) {
            const core3 = rankedNormals.slice(0, maxPerSlot - 1);
            for (let k = maxPerSlot; k < Math.min(8, rankedNormals.length); k++) {
                const variant = [...core3, rankedNormals[k]];
                addLoadout(Array.from({ length: slotsLimit }, () => variant.slice()));
            }
        }
    }

    // 4) 分别将单个 top Special 词条搭配 Top 普通词条拉满
    for (const sp of rankedSpecials.slice(0, 6)) {
        const slot0 = fillSlotWithNormals([sp], rankedNormals);
        const restSlot = top4Normals.length > 0 ? top4Normals.slice() : [];
        const raw = [slot0];
        for (let s = 1; s < slotsLimit; s++) {
            if (restSlot.length > 0) raw.push(restSlot.slice());
        }
        addLoadout(raw);
    }

    // 5) 多 Special 协同组合（每个 Special 跨槽去重，逐个塞入前几个槽，剩余行用 Top 普通填满）
    for (let k = 2; k <= Math.min(rankedSpecials.length, slotsLimit * 2); k++) {
        const chosenSpecials = rankedSpecials.slice(0, k);
        const raw = Array.from({ length: slotsLimit }, () => []);
        chosenSpecials.forEach((sp, idx) => {
            raw[idx % slotsLimit].push(sp);
        });
        for (let s = 0; s < slotsLimit; s++) {
            raw[s] = fillSlotWithNormals(raw[s], rankedNormals);
        }
        addLoadout(raw);
    }

    // 6) 全局非退化多槽混合：把排名靠前的 Top-K Special 与第 1 顺位普通词条组合（即使普通词条很少）
    if (rankedSpecials.length > 0 && top4Normals.length === 0) {
        const raw = Array.from({ length: slotsLimit }, () => []);
        rankedSpecials.slice(0, slotsLimit * maxPerSlot).forEach((sp, idx) => {
            const slotIdx = Math.floor(idx / maxPerSlot);
            if (slotIdx < slotsLimit) raw[slotIdx].push(sp);
        });
        addLoadout(raw);
    }

    return candidateLoadouts;
}

/**
 * 与 main.js 的 showDamageDone / showExperienceGained / showKills / showDeaths 保持完全一致的指标提取。
 */
export function extractSimMetrics(simResult, targetPlayerHrid) {
    const simulatedTime = Number(simResult?.simulatedTime ?? 0);
    const hours = simulatedTime > 0 ? simulatedTime / ONE_HOUR : 0;
    const seconds = simulatedTime > 0 ? simulatedTime / ONE_SECOND : 0;

    const expBySkill = simResult?.experienceGained?.[targetPlayerHrid] ?? {};
    const totalExp = Object.values(expBySkill).reduce((sum, val) => sum + Number(val || 0), 0);
    const eph = hours > 0 ? totalExp / hours : 0;

    let totalDamage = 0;
    const targetAttacks = simResult?.attacks?.[targetPlayerHrid] ?? {};
    for (const abilitiesMap of Object.values(targetAttacks)) {
        for (const dmgCounts of Object.values(abilitiesMap || {})) {
            for (const [dmgStr, count] of Object.entries(dmgCounts || {})) {
                if (dmgStr === "miss") continue;
                totalDamage += Number(dmgStr) * Number(count);
            }
        }
    }
    const dps = seconds > 0 ? totalDamage / seconds : 0;

    const kills = simResult?.isDungeon ? Number(simResult?.dungeonsCompleted ?? 0) : Number(simResult?.encounters ?? 0);
    const kph = hours > 0 ? kills / hours : 0;
    const deaths = Number(simResult?.deaths?.[targetPlayerHrid] ?? 0);
    const deathsPerHour = hours > 0 ? deaths / hours : 0;

    return { dps, eph, kph, deathsPerHour, simulatedTime };
}

function formatNumber(n, digits = 0) {
    if (!Number.isFinite(n)) return "-";
    return n.toLocaleString(undefined, {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
    });
}

function formatDeltaHtml(val, base) {
    if (!Number.isFinite(val) || !Number.isFinite(base) || base <= 0) {
        return "";
    }
    const pct = ((val - base) / base) * 100;
    const sign = pct > 0 ? "+" : "";
    const cls = pct > 0.05 ? "text-success" : pct < -0.05 ? "text-danger" : "text-muted";
    return `<span class="small ms-1 ${cls}">(${sign}${pct.toFixed(2)}%)</span>`;
}

function cloneSnapshotWithTalismans(snapshot, targetPlayerHrid, slottedTalismans, durationHours, seed) {
    const players = (snapshot.players || []).map((p) => {
        const clone = structuredClone(p);
        if (clone.hrid === targetPlayerHrid) {
            const belt = snapshot.belt ? structuredClone(snapshot.belt) : (clone.talismans?.belt || { hrid: "", enhancementLevel: 0 });
            clone.talismans = {
                belt,
                slots: (slottedTalismans || []).map((entry, idx) => ({
                    slotIndex: Number(entry?.slotIndex) || (idx + 1),
                    talismanTypeHrid: TALISMAN_TYPE_HRID,
                    modifiers: Array.isArray(entry?.modifiers) ? structuredClone(entry.modifiers) : [],
                })),
            };
            delete clone.slottedTalismans;
            delete clone.characterTalismans;
        }
        return clone;
    });

    const extra = {
        ...(snapshot.extra || {}),
        enableHpMpVisualization: false,
    };

    return {
        type: "start_simulation",
        workerId: Math.floor(Math.random() * 1e9).toString(),
        players,
        zone: snapshot.zone ? structuredClone(snapshot.zone) : null,
        labyrinth: snapshot.labyrinth ? structuredClone(snapshot.labyrinth) : null,
        simulationTimeLimit: Math.max(1, Number(durationHours) || 12) * ONE_HOUR,
        seed: Number(seed) >>> 0,
        extra,
    };
}

/**
 * 复用固定 Worker 池并发执行一批模拟请求，避免重复拉取与初始化 WASM。
 */
function createWorkerPoolRunner({ poolSize, onTaskProgress }) {
    const workers = [];
    const readyMap = new WeakMap();
    let aborted = false;

    const ensureReady = (w) => {
        if (!readyMap.has(w)) {
            readyMap.set(
                w,
                new Promise((resolve, reject) => {
                    const onMsg = ({ data }) => {
                        if (data?.type === "worker_ready") {
                            w.removeEventListener("message", onMsg);
                            w.removeEventListener("error", onErr);
                            resolve();
                        }
                    };
                    const onErr = (err) => {
                        w.removeEventListener("message", onMsg);
                        w.removeEventListener("error", onErr);
                        reject(err?.error || new Error(err?.message || "Worker error"));
                    };
                    w.addEventListener("message", onMsg);
                    w.addEventListener("error", onErr);
                })
            );
        }
        return readyMap.get(w);
    };

    const terminateAll = () => {
        aborted = true;
        while (workers.length > 0) {
            const w = workers.pop();
            try {
                w.terminate();
            } catch {
                // ignore
            }
        }
    };

    const runBatch = async (tasks) => {
        if (aborted || tasks.length === 0) return [];
        const actualCount = Math.max(1, Math.min(poolSize, tasks.length));
        while (workers.length < actualCount) {
            const nw = new Worker(new URL("rust-worker.js", window.location.href));
            ensureReady(nw).catch(() => {});
            workers.push(nw);
        }

        let nextIdx = 0;
        let doneCount = 0;
        const results = new Array(tasks.length);

        const runWorkerLoop = (w) =>
            new Promise((resolve, reject) => {
                const dispatchNext = () => {
                    if (aborted) {
                        resolve();
                        return;
                    }
                    if (nextIdx >= tasks.length) {
                        resolve();
                        return;
                    }
                    const taskIdx = nextIdx++;
                    const task = tasks[taskIdx];

                    w.onmessage = (event) => {
                        if (aborted) return;
                        if (event.data?.type === "simulation_result") {
                            results[taskIdx] = event.data.simResult;
                            doneCount += 1;
                            if (typeof onTaskProgress === "function") {
                                onTaskProgress(doneCount, tasks.length, taskIdx, event.data.simResult);
                            }
                            dispatchNext();
                        } else if (event.data?.type === "simulation_error") {
                            reject(new Error(String(event.data.error || "Simulation error")));
                        }
                    };

                    w.onerror = (err) => {
                        reject(err?.error || new Error(err?.message || "Worker error"));
                    };

                    ensureReady(w)
                        .then(() => {
                            if (!aborted) {
                                w.postMessage(task.workerMessage);
                            }
                        })
                        .catch(reject);
                };
                dispatchNext();
            });

        await Promise.all(workers.slice(0, actualCount).map(runWorkerLoop));
        return results;
    };

    return {
        runBatch,
        terminateAll,
        isAborted: () => aborted,
    };
}

/**
 * 初始化「符石组合自动测算」弹窗 UI 与交互。
 */
export function initTalismanOptimizer({
    getSnapshot,
    applyTalismans,
    getTalismanModifierName,
    getItemName,
} = {}) {
    const modalEl = document.getElementById("talismanOptimizerModal");
    if (!modalEl) return;

    const targetPlayerEl = document.getElementById("talismanOptTargetPlayer");
    const currentZoneEl = document.getElementById("talismanOptCurrentZone");
    const beltNameEl = document.getElementById("talismanOptBeltName");
    const slotsPowerEl = document.getElementById("talismanOptSlotsPower");
    const noBeltAlert = document.getElementById("talismanOptNoBeltAlert");
    const noticeAlert = document.getElementById("talismanOptNoticeAlert");

    const sortMetricSelect = document.getElementById("talismanOptSortMetric");
    const gradeSelect = document.getElementById("talismanOptGrade");
    const durationInput = document.getElementById("talismanOptDurationHours");
    const seedInput = document.getElementById("talismanOptSeed");

    const modeFastRadio = document.getElementById("talismanOptModeFast");
    const modeExactRadio = document.getElementById("talismanOptModeExact");
    const exactOptionsRow = document.getElementById("talismanOptExactOptions");
    const allowNormalRepeatCheck = document.getElementById("talismanOptAllowNormalRepeat");
    const maxCombosInput = document.getElementById("talismanOptMaxCombos");
    const estimatedCombosEl = document.getElementById("talismanOptEstimatedCombos");

    const modifierPoolEl = document.getElementById("talismanOptModifierPool");
    const btnRecommend = document.getElementById("talismanOptBtnRecommend");
    const btnSelectOffense = document.getElementById("talismanOptBtnSelectOffense");
    const btnClear = document.getElementById("talismanOptBtnClear");

    const btnStart = document.getElementById("talismanOptBtnStart");
    const btnStop = document.getElementById("talismanOptBtnStop");
    const progressBar = document.getElementById("talismanOptProgressBar");
    const statusText = document.getElementById("talismanOptStatusText");

    const marginalBox = document.getElementById("talismanOptMarginalBox");
    const marginalList = document.getElementById("talismanOptMarginalList");
    const resultsBody = document.getElementById("talismanOptResultsBody");

    const validModifiers = getValidCombatModifiers();
    let currentSnapshot = null;
    let activePoolRunner = null;
    let isRunning = false;
    let lastRankedEntries = [];
    let lastBaselineEntry = null;
    let lastSingleResults = [];
    let hasInitializedPool = false;

    const getModLabel = (hrid) => {
        const mod = talismanModifierDetailMap[hrid];
        if (!mod) return hrid;
        return typeof getTalismanModifierName === "function" ? getTalismanModifierName(mod) : mod.name;
    };

    const showNotice = (msg, variant = "success") => {
        noticeAlert.className = `alert alert-${variant} py-2 mb-3`;
        noticeAlert.textContent = msg;
        noticeAlert.classList.remove("d-none");
    };

    const hideNotice = () => {
        noticeAlert.classList.add("d-none");
    };

    const getCheckedModifierHrids = () =>
        Array.from(modifierPoolEl.querySelectorAll("input.talisman-opt-mod-cb:checked")).map((cb) => cb.value);

    const setCheckedModifierHrids = (hridSet) => {
        modifierPoolEl.querySelectorAll("input.talisman-opt-mod-cb").forEach((cb) => {
            cb.checked = hridSet.has(cb.value);
        });
        updateEstimatedCombos();
    };

    const renderModifierPool = () => {
        const groups = [
            { key: "offense", labelKey: "common:talismanOptimizer.groupOffense", fallback: "Offense" },
            { key: "special", labelKey: "common:talismanOptimizer.groupSpecial", fallback: "Special" },
            { key: "defense", labelKey: "common:talismanOptimizer.groupDefense", fallback: "Defense" },
            { key: "utility", labelKey: "common:talismanOptimizer.groupUtility", fallback: "Utility" },
        ];

        const cols = groups.map((g) => {
            const col = document.createElement("div");
            col.className = g.key === "offense" ? "col-md-6" : g.key === "defense" ? "col-md-4" : "col-md-2";

            const card = document.createElement("div");
            card.className = "border rounded p-2 h-100";

            const header = document.createElement("div");
            header.className = "small fw-bold mb-1";
            header.setAttribute("data-i18n", g.labelKey);
            header.textContent = globalThis.i18next?.t?.(g.labelKey) || g.fallback;
            card.appendChild(header);

            const modsInGroup = validModifiers.filter((m) => m.groupKey === g.key);
            modsInGroup.forEach((mod) => {
                const wrap = document.createElement("div");
                wrap.className = "form-check form-check-sm mb-0";

                const cb = document.createElement("input");
                cb.type = "checkbox";
                cb.className = "form-check-input talisman-opt-mod-cb";
                cb.id = `talismanOptMod_${mod.hrid.replaceAll("/", "_")}`;
                cb.value = mod.hrid;
                cb.dataset.groupKey = g.key;
                cb.addEventListener("change", updateEstimatedCombos);

                const lbl = document.createElement("label");
                lbl.className = "form-check-label small";
                lbl.htmlFor = cb.id;
                lbl.textContent = getModLabel(mod.hrid);
                lbl.dataset.modifierHrid = mod.hrid;

                wrap.append(cb, lbl);
                card.appendChild(wrap);
            });

            col.appendChild(card);
            return col;
        });

        modifierPoolEl.replaceChildren(...cols);
    };

    const refreshPoolLabels = () => {
        modifierPoolEl.querySelectorAll("label[data-modifier-hrid]").forEach((lbl) => {
            lbl.textContent = getModLabel(lbl.dataset.modifierHrid);
        });
    };

    const updateEstimatedCombos = () => {
        const isExact = modeExactRadio.checked;
        exactOptionsRow.classList.toggle("d-none", !isExact);

        const slotCount = currentSnapshot?.talismanSlots ?? 0;
        if (!isExact || slotCount <= 0) {
            updateStartButtonDisabledState();
            return;
        }

        const checked = getCheckedModifierHrids();
        const cap = Math.max(1, Math.floor(Number(maxCombosInput.value) || 300));
        const res = generateExactCombinations({
            modifierHrids: checked,
            slotCount,
            grade: Number(gradeSelect.value) || 6,
            allowNormalRepeat: allowNormalRepeatCheck.checked,
            maxCombinations: cap,
        });

        estimatedCombosEl.textContent = res.capped ? `> ${cap}` : String(res.totalCount);
        estimatedCombosEl.className = res.capped ? "ms-1 text-danger" : "ms-1";
        updateStartButtonDisabledState(res.capped);
    };

    const updateStartButtonDisabledState = (overCap = false) => {
        if (isRunning) {
            btnStart.disabled = true;
            return;
        }
        const slotCount = currentSnapshot?.talismanSlots ?? 0;
        btnStart.disabled = slotCount <= 0 || overCap;
    };

    const syncSnapshot = () => {
        currentSnapshot = typeof getSnapshot === "function" ? getSnapshot({ includeActivePlayer: true }) : null;
        if (!currentSnapshot) return;

        targetPlayerEl.textContent = currentSnapshot.targetPlayerName || currentSnapshot.targetPlayerHrid;
        currentZoneEl.textContent = currentSnapshot.zoneLabel || "-";

        const belt = currentSnapshot.belt;
        if (belt?.hrid) {
            const beltTitle =
                (typeof getItemName === "function" ? getItemName(belt.hrid) : null) ||
                itemDetailMap[belt.hrid]?.name ||
                belt.hrid;
            beltNameEl.textContent =
                belt.enhancementLevel > 0 ? `${beltTitle} +${belt.enhancementLevel}` : beltTitle;
        } else {
            beltNameEl.textContent =
                globalThis.i18next?.t?.("common:talismanOptimizer.noBelt") || "未装备腰带";
        }

        const slots = Number(currentSnapshot.talismanSlots || 0);
        const powerPct = ((Number(currentSnapshot.talismanPower || 0)) * 100).toFixed(1).replace(/\.0$/, "");
        slotsPowerEl.textContent = `${slots} / +${powerPct}%`;

        noBeltAlert.classList.toggle("d-none", slots > 0);
        if (!hasInitializedPool) {
            const rec = getRecommendedOffenseModifiers({
                combatStyleHrid: currentSnapshot.weaponCombatStyleHrid,
                damageType: currentSnapshot.weaponDamageType,
                offHandItemHrid: currentSnapshot.offHandItemHrid,
                abilities: currentSnapshot.targetAbilities,
            });
            setCheckedModifierHrids(new Set(rec));
            hasInitializedPool = true;
        } else {
            updateEstimatedCombos();
        }
    };

    const formatLoadoutSlotsHtml = (slottedTalismans, badgeLabel = "") => {
        const badgeHtml = badgeLabel ? `<span class="badge bg-info text-dark me-2">${badgeLabel}</span>` : "";
        if (!slottedTalismans || slottedTalismans.length === 0) {
            const emptyText = globalThis.i18next?.t?.("characterSelectPage.slots.empty") || "Empty";
            return `${badgeHtml}<span class="text-muted">${emptyText}</span>`;
        }
        const lines = slottedTalismans
            .slice()
            .sort((a, b) => (a.slotIndex ?? 0) - (b.slotIndex ?? 0))
            .map((slot) => {
                const modsText = (slot.modifiers || [])
                    .map((m) => `${getModLabel(m.hrid)} G${m.grade}`)
                    .join(" · ");
                return `<div><span class="badge bg-secondary me-1">S${slot.slotIndex}</span>${modsText}</div>`;
            });
        return badgeHtml + lines.join("");
    };

    const renderMarginalSummary = () => {
        if (!lastSingleResults || lastSingleResults.length === 0) {
            marginalBox.classList.add("d-none");
            return;
        }
        const metric = sortMetricSelect.value || "dps";
        const sorted = [...lastSingleResults].sort((a, b) => b.metrics[metric] - a.metrics[metric]);
        const emptyVal = lastSingleResults[0]?.emptyBaselineMetrics?.[metric] ?? 0;

        marginalList.replaceChildren(
            ...sorted.slice(0, 12).map((item, idx) => {
                const span = document.createElement("span");
                span.className = "badge border text-bg-light";
                const val = item.metrics[metric];
                const deltaPct = emptyVal > 0 ? ((val - emptyVal) / emptyVal) * 100 : 0;
                const sign = deltaPct > 0 ? "+" : "";
                span.textContent = `#${idx + 1} ${getModLabel(item.modifierHrid)} (${sign}${deltaPct.toFixed(2)}%)`;
                return span;
            })
        );
        marginalBox.classList.remove("d-none");
    };

    const renderResultsTable = () => {
        if (!lastBaselineEntry) return;
        const metric = sortMetricSelect.value || "dps";
        const baseMetrics = lastBaselineEntry.metrics;
        const sorted = [...lastRankedEntries].sort((a, b) => b.metrics[metric] - a.metrics[metric]).slice(0, 50);

        const rows = [];

        const makeRow = (entry, rankLabel, isBaseline = false) => {
            const tr = document.createElement("tr");
            if (isBaseline) tr.className = "optimizer-baseline-row fw-semibold";

            const tdRank = document.createElement("td");
            tdRank.className = "text-center";
            tdRank.textContent = rankLabel;

            const tdCombo = document.createElement("td");
            tdCombo.className = "small";
            tdCombo.innerHTML = formatLoadoutSlotsHtml(entry.slottedTalismans, entry.badgeLabel || "");

            const tdDps = document.createElement("td");
            tdDps.className = "text-end";
            tdDps.innerHTML =
                formatNumber(entry.metrics.dps, 1) +
                (isBaseline ? "" : formatDeltaHtml(entry.metrics.dps, baseMetrics.dps));

            const tdEph = document.createElement("td");
            tdEph.className = "text-end";
            tdEph.innerHTML =
                formatNumber(entry.metrics.eph, 0) +
                (isBaseline ? "" : formatDeltaHtml(entry.metrics.eph, baseMetrics.eph));

            const tdKph = document.createElement("td");
            tdKph.className = "text-end";
            tdKph.textContent = formatNumber(entry.metrics.kph, 1);

            const tdDeaths = document.createElement("td");
            tdDeaths.className = "text-end";
            tdDeaths.textContent = formatNumber(entry.metrics.deathsPerHour, 2);

            const tdAction = document.createElement("td");
            tdAction.className = "text-center";
            if (!isBaseline && typeof applyTalismans === "function") {
                const btn = document.createElement("button");
                btn.type = "button";
                btn.className = "btn btn-sm btn-outline-primary";
                btn.textContent =
                    globalThis.i18next?.t?.("common:talismanOptimizer.applyBtn") || "应用到角色";
                btn.addEventListener("click", () => {
                    applyTalismans(entry.slottedTalismans);
                    showNotice(
                        globalThis.i18next?.t?.("common:talismanOptimizer.appliedNotice") ||
                            "已将所选符石组合应用到当前角色并刷新面板。",
                        "success"
                    );
                });
                tdAction.appendChild(btn);
            } else {
                tdAction.textContent = "-";
            }

            tr.append(tdRank, tdCombo, tdDps, tdEph, tdKph, tdDeaths, tdAction);
            return tr;
        };

        rows.push(makeRow(lastBaselineEntry, "-", true));
        sorted.forEach((entry, idx) => {
            rows.push(makeRow(entry, String(idx + 1), false));
        });

        resultsBody.replaceChildren(...rows);
        renderMarginalSummary();
    };

    const setRunningUi = (running) => {
        isRunning = running;
        btnStop.classList.toggle("d-none", !running);
        updateStartButtonDisabledState();
    };

    const startOptimization = async () => {
        hideNotice();
        syncSnapshot();
        if (!currentSnapshot || currentSnapshot.talismanSlots <= 0) {
            return;
        }

        const checkedHrids = getCheckedModifierHrids();
        if (checkedHrids.length === 0) {
            showNotice(
                globalThis.i18next?.t?.("common:talismanOptimizer.noCandidateWarning") ||
                    "请至少勾选 1 个候选战斗词条。",
                "warning"
            );
            return;
        }

        const grade = Number(gradeSelect.value) || 6;
        const durationHours = Math.max(1, Math.min(200, Number(durationInput.value) || 12));
        const seed = Number(seedInput.value ?? 20261206) >>> 0;
        const metric = sortMetricSelect.value || "dps";
        const isExact = modeExactRadio.checked;
        const maxCombos = Math.max(1, Math.floor(Number(maxCombosInput.value) || 300));

        let exactCombos = null;
        if (isExact) {
            const gen = generateExactCombinations({
                modifierHrids: checkedHrids,
                slotCount: currentSnapshot.talismanSlots,
                grade,
                allowNormalRepeat: allowNormalRepeatCheck.checked,
                maxCombinations: maxCombos,
            });
            if (gen.capped) {
                showNotice(
                    globalThis.i18next?.t?.("common:talismanOptimizer.overLimitWarning") ||
                        "预计组合数超过上限，请减少勾选词条或调大上限。",
                    "warning"
                );
                return;
            }
            exactCombos = gen.combinations;
        }

        const targetPlayer = (currentSnapshot.players || []).find((p) => p.hrid === currentSnapshot.targetPlayerHrid);
        const currentTalismans = structuredClone(
            targetPlayer?.slottedTalismans
            || (targetPlayer?.talismans?.slots || []).filter((s) => Array.isArray(s?.modifiers) && s.modifiers.length > 0)
            || []
        );
        const currentKey = canonicalLoadoutKey(currentTalismans.map((s) => (s.modifiers || []).map((m) => m.hrid)));

        const startTimeMs = performance.now();
        let totalDone = 0;
        let estimatedTotal = isExact ? 1 + exactCombos.length : 2 + checkedHrids.length + 14;

        const updateProgress = (done, total) => {
            const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
            const elapsedSec = ((performance.now() - startTimeMs) / 1000).toFixed(1);
            progressBar.style.width = `${pct}%`;
            progressBar.textContent = `${done} / ${total}`;
            statusText.textContent = `${elapsedSec}s`;
        };

        setRunningUi(true);
        lastRankedEntries = [];
        lastBaselineEntry = null;
        lastSingleResults = [];
        marginalBox.classList.add("d-none");
        updateProgress(0, estimatedTotal);

        const poolSize = getSavedWorkerCount(navigator.hardwareConcurrency);
        activePoolRunner = createWorkerPoolRunner({
            poolSize,
            onTaskProgress: () => {
                totalDone += 1;
                updateProgress(totalDone, Math.max(totalDone, estimatedTotal));
            },
        });

        try {
            const currentBaselineMsg = cloneSnapshotWithTalismans(
                currentSnapshot,
                currentSnapshot.targetPlayerHrid,
                currentTalismans,
                durationHours,
                seed
            );

            if (isExact) {
                const tasks = [
                    { slottedTalismans: currentTalismans, workerMessage: currentBaselineMsg, isCurrent: true },
                    ...exactCombos.map((c) => ({
                        slottedTalismans: c.slottedTalismans,
                        key: c.key,
                        workerMessage: cloneSnapshotWithTalismans(
                            currentSnapshot,
                            currentSnapshot.targetPlayerHrid,
                            c.slottedTalismans,
                            durationHours,
                            seed
                        ),
                    })),
                ];
                estimatedTotal = tasks.length;
                const simResults = await activePoolRunner.runBatch(tasks);
                if (activePoolRunner.isAborted()) return;

                const baselineMetrics = extractSimMetrics(simResults[0], currentSnapshot.targetPlayerHrid);
                lastBaselineEntry = {
                    slottedTalismans: currentTalismans,
                    metrics: baselineMetrics,
                    badgeLabel:
                        globalThis.i18next?.t?.("common:talismanOptimizer.baselineLabel") || "当前配置基线",
                };

                lastRankedEntries = tasks.slice(1).map((t, i) => ({
                    slottedTalismans: t.slottedTalismans,
                    metrics: extractSimMetrics(simResults[i + 1], currentSnapshot.targetPlayerHrid),
                    badgeLabel: t.key === currentKey ? "Current" : "",
                }));
            } else {
                // 快速模式阶段 1：当前基线 + 无符石基线 + 单词条边际测试
                const singleTests = generateSingleModifierTests(checkedHrids, grade);
                const stage1Tasks = [
                    { slottedTalismans: currentTalismans, workerMessage: currentBaselineMsg, kind: "current" },
                    {
                        slottedTalismans: [],
                        workerMessage: cloneSnapshotWithTalismans(
                            currentSnapshot,
                            currentSnapshot.targetPlayerHrid,
                            [],
                            durationHours,
                            seed
                        ),
                        kind: "empty",
                    },
                    ...singleTests.map((t) => ({
                        ...t,
                        workerMessage: cloneSnapshotWithTalismans(
                            currentSnapshot,
                            currentSnapshot.targetPlayerHrid,
                            t.slottedTalismans,
                            durationHours,
                            seed
                        ),
                    })),
                ];

                const stage1Results = await activePoolRunner.runBatch(stage1Tasks);
                if (activePoolRunner.isAborted()) return;

                const baselineMetrics = extractSimMetrics(stage1Results[0], currentSnapshot.targetPlayerHrid);
                const emptyMetrics = extractSimMetrics(stage1Results[1], currentSnapshot.targetPlayerHrid);
                lastBaselineEntry = {
                    slottedTalismans: currentTalismans,
                    metrics: baselineMetrics,
                    badgeLabel:
                        globalThis.i18next?.t?.("common:talismanOptimizer.baselineLabel") || "当前配置基线",
                };

                lastSingleResults = singleTests.map((t, idx) => ({
                    modifierHrid: t.modifierHrid,
                    slottedTalismans: t.slottedTalismans,
                    metrics: extractSimMetrics(stage1Results[idx + 2], currentSnapshot.targetPlayerHrid),
                    emptyBaselineMetrics: emptyMetrics,
                }));

                const rankedSingles = [...lastSingleResults].sort((a, b) => b.metrics[metric] - a.metrics[metric]);
                const comboCandidates = generateFastModeCandidates({
                    rankedSingleResults: rankedSingles,
                    slotCount: currentSnapshot.talismanSlots,
                    grade,
                });

                estimatedTotal = stage1Tasks.length + comboCandidates.length;
                updateProgress(totalDone, estimatedTotal);

                const stage2Tasks = comboCandidates.map((c) => ({
                    slottedTalismans: c.slottedTalismans,
                    key: c.key,
                    workerMessage: cloneSnapshotWithTalismans(
                        currentSnapshot,
                        currentSnapshot.targetPlayerHrid,
                        c.slottedTalismans,
                        durationHours,
                        seed
                    ),
                }));

                const stage2Results = await activePoolRunner.runBatch(stage2Tasks);
                if (activePoolRunner.isAborted()) return;

                lastRankedEntries = [
                    {
                        slottedTalismans: [],
                        metrics: emptyMetrics,
                        badgeLabel:
                            globalThis.i18next?.t?.("common:talismanOptimizer.emptyBaselineLabel") ||
                            "无符石基线",
                    },
                    ...stage2Tasks.map((t, i) => ({
                        slottedTalismans: t.slottedTalismans,
                        metrics: extractSimMetrics(stage2Results[i], currentSnapshot.targetPlayerHrid),
                        badgeLabel: "",
                    })),
                ];
            }

            updateProgress(estimatedTotal, estimatedTotal);
            renderResultsTable();
        } catch (err) {
            if (!activePoolRunner?.isAborted()) {
                showNotice(String(err?.message || err), "danger");
            }
        } finally {
            activePoolRunner?.terminateAll();
            activePoolRunner = null;
            setRunningUi(false);
        }
    };

    renderModifierPool();

    modalEl.addEventListener("show.bs.modal", () => {
        hideNotice();
        refreshPoolLabels();
        syncSnapshot();
    });

    [modeFastRadio, modeExactRadio, allowNormalRepeatCheck, maxCombosInput, gradeSelect].forEach((el) => {
        el.addEventListener("change", updateEstimatedCombos);
        el.addEventListener("input", updateEstimatedCombos);
    });

    sortMetricSelect.addEventListener("change", () => {
        if (lastBaselineEntry) {
            renderResultsTable();
        }
    });

    btnRecommend.addEventListener("click", () => {
        syncSnapshot();
        const rec = getRecommendedOffenseModifiers({
            combatStyleHrid: currentSnapshot?.weaponCombatStyleHrid,
            damageType: currentSnapshot?.weaponDamageType,
            offHandItemHrid: currentSnapshot?.offHandItemHrid,
            abilities: currentSnapshot?.targetAbilities,
        });
        setCheckedModifierHrids(new Set(rec));
    });

    btnSelectOffense.addEventListener("click", () => {
        const allOffenseSpecial = validModifiers
            .filter((m) => m.groupKey === "offense" || m.groupKey === "special")
            .map((m) => m.hrid);
        setCheckedModifierHrids(new Set(allOffenseSpecial));
    });

    btnClear.addEventListener("click", () => {
        setCheckedModifierHrids(new Set());
    });

    btnStart.addEventListener("click", startOptimization);
    btnStop.addEventListener("click", () => {
        activePoolRunner?.terminateAll();
        activePoolRunner = null;
        setRunningUi(false);
    });

    if (globalThis.i18next?.on) {
        globalThis.i18next.on("languageChanged", () => {
            refreshPoolLabels();
            if (lastBaselineEntry) renderResultsTable();
        });
    }
}
