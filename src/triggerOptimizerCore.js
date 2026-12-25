// V4.1F 队伍 HP Trigger 优化核心纯逻辑（不依赖 DOM / Worker，供页面与离线回归共用）。
import combatTriggerConditionDetailMap from "./combatsimulator/data/combatTriggerConditionDetailMap.json";
import combatTriggerDependencyDetailMap from "./combatsimulator/data/combatTriggerDependencyDetailMap.json";
import actionDetailMap from "./combatsimulator/data/actionDetailMap.json";
import combatMonsterDetailMap from "./combatsimulator/data/combatMonsterDetailMap.json";

export const CURRENT_HP_CONDITION = "/combat_trigger_conditions/current_hp";
export const ONE_SECOND_NS = 1e9;
export const ONE_HOUR_NS = 3600e9;

// 初版候选：1 + 500k，k = 0…42，最后一档 21001。
export const HP_GRID_VALUES = Object.freeze(Array.from({ length: 43 }, (_, k) => 1 + 500 * k));
export const HP_GRID_MIN = HP_GRID_VALUES[0];
export const HP_GRID_MAX = HP_GRID_VALUES[HP_GRID_VALUES.length - 1];

/**
 * 仅枚举规范化请求中「实际已装备、可用技能」上已有的 current_hp 数值条件。
 * 位置由 玩家 hrid / 技能槽 / 技能 hrid / 条件下标 / 依赖 / 比较符 决定；
 * 同一玩家重复装备同一技能时共享 triggerMap 存储键，合并为一个坐标并记录全部槽位；
 * 若重复槽位的触发列表不一致则拒绝该歧义技能并给出 issue。
 */
export function enumerateHpTriggerCoordinates(request) {
    const coordinates = [];
    const issues = [];
    const conditionDetail = combatTriggerConditionDetailMap[CURRENT_HP_CONDITION];
    const allowedComparators = conditionDetail?.allowedComparatorHrids ?? [
        "/combat_trigger_comparators/greater_than_equal",
        "/combat_trigger_comparators/less_than_equal",
    ];

    (request?.players ?? []).forEach((playerEntry, playerIndex) => {
        const input = playerEntry?.input;
        if (!input || !Array.isArray(input.abilities)) return;
        const playerHrid = input.hrid;

        // 按存储键（playerHrid + abilityHrid）聚合槽位
        const groups = new Map();
        input.abilities.forEach((ability, slot) => {
            if (!ability || !ability.hrid) return;
            const key = `${playerHrid}|${ability.hrid}`;
            const triggersJson = JSON.stringify(ability.triggers ?? []);
            if (!groups.has(key)) {
                groups.set(key, {
                    key,
                    playerIndex,
                    playerHrid,
                    abilityHrid: ability.hrid,
                    slots: [slot],
                    triggers: ability.triggers ?? [],
                    triggersJson,
                    conflict: false,
                });
            } else {
                const group = groups.get(key);
                group.slots.push(slot);
                if (group.triggersJson !== triggersJson) {
                    group.conflict = true;
                }
            }
        });

        for (const group of groups.values()) {
            if (group.conflict) {
                issues.push({
                    code: "duplicate-ability-ambiguous",
                    playerHrid: group.playerHrid,
                    abilityHrid: group.abilityHrid,
                    slots: group.slots.slice(),
                });
                continue;
            }
            group.triggers.forEach((trigger, triggerIndex) => {
                if (trigger?.conditionHrid !== CURRENT_HP_CONDITION) return;
                if (!allowedComparators.includes(trigger.comparatorHrid)) {
                    issues.push({
                        code: "unsupported-comparator",
                        playerHrid: group.playerHrid,
                        abilityHrid: group.abilityHrid,
                        slots: group.slots.slice(),
                        triggerIndex,
                        comparatorHrid: trigger.comparatorHrid,
                    });
                    return;
                }
                if (typeof trigger.value !== "number" || !Number.isFinite(trigger.value)) {
                    issues.push({
                        code: "non-numeric-value",
                        playerHrid: group.playerHrid,
                        abilityHrid: group.abilityHrid,
                        slots: group.slots.slice(),
                        triggerIndex,
                    });
                    return;
                }
                if (!combatTriggerDependencyDetailMap[trigger.dependencyHrid]) {
                    issues.push({
                        code: "unsupported-dependency",
                        playerHrid: group.playerHrid,
                        abilityHrid: group.abilityHrid,
                        slots: group.slots.slice(),
                        triggerIndex,
                        dependencyHrid: trigger.dependencyHrid,
                    });
                    return;
                }
                coordinates.push({
                    id: `${group.playerHrid}|${group.abilityHrid}|${triggerIndex}`,
                    playerIndex,
                    playerHrid,
                    abilityHrid: group.abilityHrid,
                    slots: group.slots.slice(),
                    triggerIndex,
                    dependencyHrid: trigger.dependencyHrid,
                    conditionHrid: trigger.conditionHrid,
                    comparatorHrid: trigger.comparatorHrid,
                    originalValue: trigger.value,
                });
            });
        }
    });

    return { coordinates, issues };
}

/**
 * 校验条件允许的阈值边界（current_hp 仅接受非负整数，候选网格 1..21001）。
 * 网格外的原值不在此校验内：它作为基线原样保留，不会被吸附。
 */
export function isValidThresholdValue(value) {
    return typeof value === "number" && Number.isFinite(value) && Number.isInteger(value) && value >= 0;
}

export function isValidGridValue(value) {
    return Number.isInteger(value) && value >= HP_GRID_MIN && value <= HP_GRID_MAX;
}

/**
 * 对请求深拷贝并按字段定位写入坐标值；返回新请求，不修改输入。
 * 写入前校验目标位置仍是指定的条件/依赖/比较符，避免错位。
 */
export function applyCoordinateValues(request, coordinates, valuesById) {
    const out = structuredClone(request);
    for (const coord of coordinates) {
        const value = valuesById[coord.id];
        if (value === undefined) continue;
        if (!Number.isFinite(value)) throw new Error(`Invalid threshold value for ${coord.id}`);
        for (const slot of coord.slots) {
            const ability = out.players?.[coord.playerIndex]?.input?.abilities?.[slot];
            const trigger = ability?.triggers?.[coord.triggerIndex];
            if (
                !trigger ||
                trigger.conditionHrid !== coord.conditionHrid ||
                trigger.dependencyHrid !== coord.dependencyHrid ||
                trigger.comparatorHrid !== coord.comparatorHrid
            ) {
                throw new Error(`Trigger coordinate mismatch: ${coord.id}@slot${slot}`);
            }
            trigger.value = value;
        }
    }
    return out;
}

/**
 * 初版候选集合（阶段 2）：仅对选中的坐标各自枚举网格值，其余坐标保持基线原值。
 * 与基线原值相同的网格值不去重为候选；调用方可只传选中坐标（搜索只传选中坐标）。
 */
export function buildSingleCoordinateCandidates(selectedCoordinates, gridValues = HP_GRID_VALUES) {
    const candidates = [];
    const seen = new Set();
    for (const coord of selectedCoordinates) {
        for (const value of gridValues) {
            if (!isValidGridValue(value)) continue;
            if (value === coord.originalValue) continue;
            const id = `c:${coord.id}:${value}`;
            if (seen.has(id)) continue;
            seen.add(id);
            candidates.push({
                id,
                coordinateId: coord.id,
                value,
                valuesById: { [coord.id]: value },
            });
        }
    }
    return candidates;
}

/**
 * 应用前/搜索后的队伍与旧值指纹：队伍顺序与技能槽、地图、服务器、涉及技能的完整触发列表。
 * changes: [{playerHrid, abilityHrid}]
 */
export function buildPartyFingerprint(request, changes = []) {
    const base = {
        players: (request?.players ?? []).map((p) => ({
            hrid: p.input.hrid,
            abilities: (p.input.abilities ?? []).map((a) => (a ? { hrid: a.hrid, level: a.level } : null)),
        })),
        zone: request?.zone ?? null,
        labyrinth: request?.labyrinth ?? null,
        testServer: request?.players?.[0]?.extra?.testServer ?? null,
    };
    const triggerKeys = {};
    const keys = Array.from(new Set(changes.map((c) => `${c.playerHrid}|${c.abilityHrid}`))).sort();
    for (const key of keys) {
        const [playerHrid, abilityHrid] = key.split("|");
        const player = (request?.players ?? []).find((p) => p.input.hrid === playerHrid);
        const ability = player?.input?.abilities?.find((a) => a && a.hrid === abilityHrid);
        triggerKeys[key] = ability ? JSON.stringify(ability.triggers ?? []) : null;
    }
    return JSON.stringify({ base, triggerKeys });
}

/**
 * 验证两次请求仅在给定坐标的 value 上不同（用于离线回归断言序列化请求变化范围）。
 */
export function diffRequestValues(beforeRequest, afterRequest, coordinates) {
    const diffs = [];
    const expected = new Map();
    for (const coord of coordinates) {
        for (const slot of coord.slots) {
            expected.set(`${coord.playerIndex}|${slot}|${coord.triggerIndex}`, coord);
        }
    }
    const maxPlayers = Math.max(beforeRequest.players?.length ?? 0, afterRequest.players?.length ?? 0);
    for (let p = 0; p < maxPlayers; p++) {
        const beforeAb = beforeRequest.players?.[p]?.input?.abilities ?? [];
        const afterAb = afterRequest.players?.[p]?.input?.abilities ?? [];
        const maxSlots = Math.max(beforeAb.length, afterAb.length);
        for (let s = 0; s < maxSlots; s++) {
            const beforeTriggers = beforeAb[s]?.triggers ?? [];
            const afterTriggers = afterAb[s]?.triggers ?? [];
            const maxTrig = Math.max(beforeTriggers.length, afterTriggers.length);
            for (let t = 0; t < maxTrig; t++) {
                const a = beforeTriggers[t];
                const b = afterTriggers[t];
                const metaSame =
                    Boolean(a && b) &&
                    a.conditionHrid === b.conditionHrid &&
                    a.dependencyHrid === b.dependencyHrid &&
                    a.comparatorHrid === b.comparatorHrid &&
                    beforeAb[s]?.hrid === afterAb[s]?.hrid &&
                    beforeAb[s]?.level === afterAb[s]?.level;
                if (!metaSame || a?.value !== b?.value) {
                    diffs.push({
                        playerIndex: p,
                        slot: s,
                        triggerIndex: t,
                        before: a ? { ...a } : null,
                        after: b ? { ...b } : null,
                        expectedCoordinate: expected.get(`${p}|${s}|${t}`)?.id ?? null,
                    });
                }
            }
        }
    }
    return diffs;
}

function sumNumericLeaves(value) {
    if (typeof value === "number") return Number.isFinite(value) ? value : 0;
    if (value && typeof value === "object") {
        return Object.values(value).reduce((acc, v) => acc + sumNumericLeaves(v), 0);
    }
    return 0;
}

/**
 * 轻量统计口径（阶段 2 仅 WASM Full 结果）：
 * - 星球 EPH = encounters / 实际小时
 * - 地牢平均完成分钟 = 60 * 实际小时 / 成功次数；零通关为 null（未通关）
 * - 团队 DPS = 玩家归属攻击数值桶 × 次数（排除 miss）/ 实际秒数
 * - 死亡/h = 总死亡 / 实际小时
 * - 经验/h = experienceGained 数值叶子和 / 实际小时
 */
export function computeMetrics(result, playerHrids = []) {
    const simNs = Number(result?.simulatedTime) || 0;
    const hours = simNs / ONE_HOUR_NS;
    const seconds = simNs / ONE_SECOND_NS;
    const encounters = Number(result?.encounters) || 0;
    const completed = Number(result?.dungeonsCompleted) || 0;
    const failed = Number(result?.dungeonsFailed) || 0;
    const isDungeon = Boolean(result?.isDungeon);
    const eph = hours > 0 ? encounters / hours : 0;
    const avgCompletionMinutes = completed > 0 && hours > 0 ? (60 * hours) / completed : null;

    const rosters =
        playerHrids.length > 0
            ? playerHrids
            : Object.keys(result?.attacks ?? {}).filter((k) => /^player\d+$/.test(k));
    let damage = 0;
    for (const hrid of rosters) {
        const targets = result?.attacks?.[hrid] ?? {};
        for (const abilities of Object.values(targets)) {
            for (const casts of Object.values(abilities ?? {})) {
                for (const [bucket, count] of Object.entries(casts ?? {})) {
                    if (bucket === "miss") continue;
                    const numeric = Number(bucket);
                    if (!Number.isFinite(numeric)) continue;
                    damage += numeric * (Number(count) || 0);
                }
            }
        }
    }
    const dps = seconds > 0 ? damage / seconds : 0;

    const deathsTotal = Object.values(result?.deaths ?? {}).reduce(
        (acc, n) => acc + (Number(n) || 0),
        0
    );
    const deathsPerHour = hours > 0 ? deathsTotal / hours : 0;
    const expTotal = sumNumericLeaves(result?.experienceGained ?? {});
    const expPerHour = hours > 0 ? expTotal / hours : 0;
    const wipeCount = Array.isArray(result?.wipeEvents) ? result.wipeEvents.length : 0;

    return {
        isDungeon,
        hours,
        encounters,
        eph,
        completed,
        failed,
        avgCompletionMinutes,
        dps,
        deathsTotal,
        deathsPerHour,
        expPerHour,
        wipeCount,
    };
}

export function compareMetrics(beforeMetrics, afterMetrics) {
    if (!beforeMetrics || !afterMetrics) return null;
    const delta = (a, b) => (a === null || b === null || a === undefined || b === undefined ? null : b - a);
    return {
        eph: delta(beforeMetrics.eph, afterMetrics.eph),
        dps: delta(beforeMetrics.dps, afterMetrics.dps),
        deathsPerHour: delta(beforeMetrics.deathsPerHour, afterMetrics.deathsPerHour),
        expPerHour: delta(beforeMetrics.expPerHour, afterMetrics.expPerHour),
        avgCompletionMinutes: delta(beforeMetrics.avgCompletionMinutes, afterMetrics.avgCompletionMinutes),
        completed: delta(beforeMetrics.completed, afterMetrics.completed),
        encounters: delta(beforeMetrics.encounters, afterMetrics.encounters),
    };
}

export function dependencyTargetLabel(dependencyHrid, t = (k, fallback) => fallback) {
    switch (dependencyHrid) {
        case "/combat_trigger_dependencies/self":
            return t("common:partyTriggerOptimizer.targetSelf", "自身");
        case "/combat_trigger_dependencies/targeted_enemy":
        case "/combat_trigger_dependencies/all_enemies":
            return t("common:partyTriggerOptimizer.targetEnemy", "敌人");
        case "/combat_trigger_dependencies/all_allies":
            return t("common:partyTriggerOptimizer.targetAlly", "队友");
        default:
            return dependencyHrid;
    }
}

export function buildTriggerChangeRows(selectedCoords = [], valuesById = {}) {
    const coords = Array.isArray(selectedCoords) ? selectedCoords : [];
    const map = valuesById && typeof valuesById === "object" ? valuesById : {};
    let changedCount = 0;
    const rows = coords.map((coord, index) => {
        const originalValue = Number(coord.originalValue);
        const hasNew = map[coord.id] !== undefined && map[coord.id] !== null && map[coord.id] !== "";
        const newValue = hasNew ? Number(map[coord.id]) : originalValue;
        const delta = newValue - originalValue;
        const changed = Number.isFinite(delta) && delta !== 0;
        if (changed) changedCount++;
        return {
            index: index + 1,
            coord,
            id: coord.id,
            playerHrid: coord.playerHrid,
            playerName: coord.playerName || coord.playerHrid,
            abilityHrid: coord.abilityHrid,
            slots: Array.isArray(coord.slots) ? coord.slots.slice() : [],
            triggerIndex: coord.triggerIndex,
            dependencyHrid: coord.dependencyHrid,
            conditionHrid: coord.conditionHrid,
            comparatorHrid: coord.comparatorHrid,
            originalValue,
            newValue,
            delta,
            changed,
        };
    });
    return {
        rows,
        totalCount: rows.length,
        changedCount,
        unchangedCount: rows.length - changedCount,
    };
}

function fmtReportMetric(value, digits = 2, fallback = "--") {
    if (value === null || value === undefined || !Number.isFinite(Number(value))) return fallback;
    return Number(value).toFixed(digits);
}

function fmtReportDelta(before, after, digits = 2) {
    if (
        before === null ||
        before === undefined ||
        after === null ||
        after === undefined ||
        !Number.isFinite(Number(before)) ||
        !Number.isFinite(Number(after))
    ) {
        return "--";
    }
    const diff = Number(after) - Number(before);
    return `${diff > 0 ? "+" : ""}${diff.toFixed(digits)}`;
}

export function formatTriggerChangesReport({
    exportedAt = new Date().toISOString(),
    zoneLabel = "--",
    candidateLabel = "--",
    recommended = false,
    unverified = false,
    engineText = "--",
    baselineMetrics = null,
    candidateMetrics = null,
    isDungeon = false,
    rows = [],
    resolvePlayerName = (coord) => coord.playerName || coord.playerHrid,
    resolveAbilityName = (hrid) => hrid,
    resolveTargetName = (hrid) => dependencyTargetLabel(hrid),
    resolveConditionName = (hrid) => hrid,
    resolveComparatorName = (hrid) => hrid,
} = {}) {
    const safeRows = Array.isArray(rows) ? rows : [];
    const changedCount = safeRows.filter((r) => r.changed).length;
    const unchangedCount = safeRows.length - changedCount;
    const statusTag = recommended ? "（推荐采纳）" : unverified ? "（未过保底复核）" : "";
    const lines = [
        "MWI 队伍 Trigger 优化变化明细",
        `导出时间：${exportedAt}`,
        `地图/地牢：${zoneLabel || "--"}`,
        `所选方案：${candidateLabel || "--"}${statusTag}`,
        `引擎：${engineText || "--"}`,
    ];

    if (baselineMetrics && candidateMetrics) {
        if (isDungeon) {
            lines.push(
                `指标对比：均时 ${fmtReportMetric(baselineMetrics.avgCompletionMinutes)} -> ${fmtReportMetric(candidateMetrics.avgCompletionMinutes)} 分 (${fmtReportDelta(baselineMetrics.avgCompletionMinutes, candidateMetrics.avgCompletionMinutes)}) | 通关 ${fmtReportMetric(baselineMetrics.completed, 0)} -> ${fmtReportMetric(candidateMetrics.completed, 0)} | 团灭 ${fmtReportMetric(baselineMetrics.wipeCount, 0)} -> ${fmtReportMetric(candidateMetrics.wipeCount, 0)} | DPS ${fmtReportMetric(baselineMetrics.dps)} -> ${fmtReportMetric(candidateMetrics.dps)} (${fmtReportDelta(baselineMetrics.dps, candidateMetrics.dps)}) | 死亡/h ${fmtReportMetric(baselineMetrics.deathsPerHour)} -> ${fmtReportMetric(candidateMetrics.deathsPerHour)}`
            );
        } else {
            lines.push(
                `指标对比：EPH ${fmtReportMetric(baselineMetrics.eph)} -> ${fmtReportMetric(candidateMetrics.eph)} (${fmtReportDelta(baselineMetrics.eph, candidateMetrics.eph)}) | DPS ${fmtReportMetric(baselineMetrics.dps)} -> ${fmtReportMetric(candidateMetrics.dps)} (${fmtReportDelta(baselineMetrics.dps, candidateMetrics.dps)}) | 死亡/h ${fmtReportMetric(baselineMetrics.deathsPerHour)} -> ${fmtReportMetric(candidateMetrics.deathsPerHour)}`
            );
        }
    } else if (baselineMetrics && !candidateMetrics) {
        lines.push("指标对比：该方案未完成独立复核/保底对照，以下仅列出阈值变化明细。");
    }

    lines.push(`勾选技能总数：${safeRows.length} 项（变化 ${changedCount} 项，未变化 ${unchangedCount} 项）`);
    lines.push("");

    safeRows.forEach((row, idx) => {
        const coord = row.coord || row;
        const player = resolvePlayerName(coord);
        const slotText = Array.isArray(row.slots) && row.slots.length > 0 ? `槽${row.slots.map((s) => s + 1).join("/")}` : "槽-";
        const ability = resolveAbilityName(row.abilityHrid);
        const target = resolveTargetName(row.dependencyHrid);
        const cond = resolveConditionName(row.conditionHrid);
        const cmp = resolveComparatorName(row.comparatorHrid);
        const tag = row.changed ? "[变化]" : "[未变化]";
        const deltaText = row.changed ? `${row.delta > 0 ? "+" : ""}${row.delta}` : "未变化";
        lines.push(
            `${idx + 1}. ${tag} ${player} (${row.playerHrid}) | ${slotText} ${ability} | ${target} ${cond} ${cmp} | ${row.originalValue} -> ${row.newValue} (${deltaText})`
        );
    });

    return lines.join("\n") + "\n";
}

function calcMonsterMaxHp(monsterHrid, tier = 0) {
    const def = combatMonsterDetailMap[monsterHrid];
    if (!def?.combatDetails) return 0;
    const baseSta = Number(def.combatDetails.staminaLevel) || 0;
    const safeTier = Math.max(0, Number(tier) || 0);
    const staminaMult = 1 + 0.5 * safeTier;
    const levelBonus = 20 * safeTier;
    const scaledSta = staminaMult * (baseSta + levelBonus);
    const stats = def.combatDetails.combatStats || {};
    const flatHp = Number(stats.maxHitpoints) || 0;
    const ratioHp = Number(stats.maxHitpointsRatio) || 0;
    return Math.max(1, Math.floor((10 * (10 + scaledSta) + flatHp) * (1 + ratioHp)));
}

function estimateMaxRandomWaveHp(spawns, maxSpawnCount, maxTotalStrength, zoneTier) {
    if (!Array.isArray(spawns) || spawns.length === 0 || maxSpawnCount <= 0) return 0;
    const items = spawns
        .map((s) => ({
            hp: calcMonsterMaxHp(s.combatMonsterHrid, (Number(s.difficultyTier) || 0) + zoneTier),
            str: Math.max(0, Number(s.strength) || 0),
        }))
        .filter((x) => x.hp > 0);
    if (items.length === 0) return 0;
    const maxSingle = Math.max(...items.map((x) => x.hp));
    if (!Number.isFinite(maxTotalStrength) || maxTotalStrength <= 0) {
        return maxSingle * maxSpawnCount;
    }
    // Bound max HP sum respecting maxSpawnCount and maxTotalStrength via greedy + single-monster DP check
    const sortedByDensity = [...items].sort((a, b) => (b.hp / Math.max(1, b.str)) - (a.hp / Math.max(1, a.str)));
    let best = maxSingle;
    // Try packing highest HP/strength ratio items up to maxSpawnCount
    const tryPack = (ordered) => {
        let sum = 0;
        let usedStr = 0;
        let cnt = 0;
        for (const it of ordered) {
            while (cnt < maxSpawnCount && usedStr + it.str <= maxTotalStrength) {
                sum += it.hp;
                usedStr += it.str;
                cnt++;
            }
        }
        return sum;
    };
    best = Math.max(best, tryPack(sortedByDensity));
    best = Math.max(best, tryPack([...items].sort((a, b) => b.hp - a.hp)));
    // Also check homogeneous waves
    for (const it of items) {
        const cap = it.str > 0 ? Math.min(maxSpawnCount, Math.floor(maxTotalStrength / it.str)) : maxSpawnCount;
        best = Math.max(best, cap * it.hp);
    }
    return best;
}

export function computeZoneHpProfile(request) {
    const zoneHrid = request?.zone?.hrid || request?.zone?.zoneHrid || "";
    const zoneTier = Math.max(0, Number(request?.zone?.difficultyTier) || 0);
    const zoneInfo = actionDetailMap[zoneHrid]?.combatZoneInfo || null;
    const singleLandmarks = new Set();
    const waveLandmarks = new Set();
    let minMobHp = Infinity;
    let maxSingleHp = 0;
    let maxWaveSumHp = 0;

    if (zoneInfo) {
        if (zoneInfo.isDungeon && zoneInfo.dungeonInfo) {
            const dInfo = zoneInfo.dungeonInfo;
            const fixedMap = dInfo.fixedSpawnsMap || {};
            for (const waveSpawns of Object.values(fixedMap)) {
                if (!Array.isArray(waveSpawns) || waveSpawns.length === 0) continue;
                let waveSum = 0;
                for (const s of waveSpawns) {
                    const hp = calcMonsterMaxHp(s.combatMonsterHrid, (Number(s.difficultyTier) || 0) + zoneTier);
                    if (hp <= 0) continue;
                    minMobHp = Math.min(minMobHp, hp);
                    maxSingleHp = Math.max(maxSingleHp, hp);
                    singleLandmarks.add(hp);
                    waveSum += hp;
                }
                if (waveSum > 0) {
                    maxWaveSumHp = Math.max(maxWaveSumHp, waveSum);
                    waveLandmarks.add(waveSum);
                }
            }
            const randMap = dInfo.randomSpawnInfoMap || {};
            const randPools = Object.keys(randMap).length > 0 ? Object.values(randMap) : (dInfo.randomSpawnInfo?.spawns ? [dInfo.randomSpawnInfo] : []);
            for (const pool of randPools) {
                const spawns = pool?.spawns || [];
                const maxCount = Number(pool?.maxSpawnCount) || 1;
                const maxStr = Number(pool?.maxTotalStrength) || 0;
                for (const s of spawns) {
                    const hp = calcMonsterMaxHp(s.combatMonsterHrid, (Number(s.difficultyTier) || 0) + zoneTier);
                    if (hp <= 0) continue;
                    minMobHp = Math.min(minMobHp, hp);
                    maxSingleHp = Math.max(maxSingleHp, hp);
                    singleLandmarks.add(hp);
                }
                const estWave = estimateMaxRandomWaveHp(spawns, maxCount, maxStr, zoneTier);
                if (estWave > 0) {
                    maxWaveSumHp = Math.max(maxWaveSumHp, estWave);
                    waveLandmarks.add(estWave);
                }
            }
        } else if (zoneInfo.fightInfo) {
            const fInfo = zoneInfo.fightInfo;
            const rInfo = fInfo.randomSpawnInfo || {};
            const spawns = rInfo.spawns || [];
            const maxCount = Number(rInfo.maxSpawnCount) || 1;
            const maxStr = Number(rInfo.maxTotalStrength) || 0;
            for (const s of spawns) {
                const hp = calcMonsterMaxHp(s.combatMonsterHrid, (Number(s.difficultyTier) || 0) + zoneTier);
                if (hp <= 0) continue;
                minMobHp = Math.min(minMobHp, hp);
                maxSingleHp = Math.max(maxSingleHp, hp);
                singleLandmarks.add(hp);
                waveLandmarks.add(hp);
                if (maxCount >= 2) waveLandmarks.add(hp * 2);
                if (maxCount >= 3) waveLandmarks.add(hp * Math.min(3, maxCount));
            }
            const estWave = estimateMaxRandomWaveHp(spawns, maxCount, maxStr, zoneTier);
            if (estWave > 0) {
                maxWaveSumHp = Math.max(maxWaveSumHp, estWave);
                waveLandmarks.add(estWave);
            }
            for (const s of fInfo.bossSpawns || []) {
                const hp = calcMonsterMaxHp(s.combatMonsterHrid, (Number(s.difficultyTier) || 0) + zoneTier);
                if (hp <= 0) continue;
                maxSingleHp = Math.max(maxSingleHp, hp);
                maxWaveSumHp = Math.max(maxWaveSumHp, hp);
                singleLandmarks.add(hp);
                waveLandmarks.add(hp);
            }
        }
    }

    const playerMaxHpByHrid = {};
    let maxPlayerHp = 0;
    for (const p of request?.players || []) {
        const input = p?.input || p;
        const hrid = input?.hrid;
        const sta = Array.isArray(input?.levels) ? Number(input.levels[0]) || 1 : Number(input?.staminaLevel) || 1;
        // Generous 2.5x headroom for gear, house rooms, shrines, food/drinks, and buffs
        const estHp = Math.max(500, Math.floor(10 * (10 + sta) * 2.5));
        if (hrid) playerMaxHpByHrid[hrid] = estHp;
        maxPlayerHp = Math.max(maxPlayerHp, estHp);
    }

    return {
        zoneHrid,
        zoneTier,
        isDungeon: Boolean(zoneInfo?.isDungeon),
        minMobHp: Number.isFinite(minMobHp) ? minMobHp : 0,
        maxSingleHp,
        maxWaveSumHp,
        singleLandmarks: Array.from(singleLandmarks).sort((a, b) => a - b),
        waveLandmarks: Array.from(waveLandmarks).sort((a, b) => a - b),
        playerMaxHpByHrid,
        maxPlayerHp,
    };
}

export function buildAdaptiveGridValues(coord, hpProfile, { maxPoints = 44 } = {}) {
    const dep = coord?.dependencyHrid || "";
    const orig = Number.isFinite(Number(coord?.originalValue)) ? Math.max(0, Math.round(Number(coord.originalValue))) : null;
    if (!hpProfile || (hpProfile.maxWaveSumHp <= 0 && hpProfile.maxSingleHp <= 0 && hpProfile.maxPlayerHp <= 0)) {
        const set = new Set(HP_GRID_VALUES);
        if (orig !== null) set.add(orig);
        return Array.from(set).sort((a, b) => a - b);
    }

    let maxHp = 0;
    let landmarks = [];
    if (dep === "/combat_trigger_dependencies/all_enemies") {
        maxHp = hpProfile.maxWaveSumHp;
        landmarks = hpProfile.waveLandmarks || [];
    } else if (dep === "/combat_trigger_dependencies/targeted_enemy") {
        maxHp = hpProfile.maxSingleHp;
        landmarks = hpProfile.singleLandmarks || [];
    } else if (dep === "/combat_trigger_dependencies/self") {
        maxHp = hpProfile.playerMaxHpByHrid?.[coord?.playerHrid] || hpProfile.maxPlayerHp;
    } else if (dep === "/combat_trigger_dependencies/all_allies") {
        maxHp = hpProfile.maxPlayerHp;
    } else {
        maxHp = hpProfile.maxWaveSumHp || hpProfile.maxSingleHp || 21000;
        landmarks = hpProfile.waveLandmarks || [];
    }

    if (!(maxHp > 0)) {
        const set = new Set(HP_GRID_VALUES);
        if (orig !== null) set.add(orig);
        return Array.from(set).sort((a, b) => a - b);
    }

    const sentinel = maxHp + 1;
    const pinned = new Set([1, sentinel]);
    if (orig !== null) pinned.add(orig);
    const pts = new Set(pinned);

    if (maxHp <= 3500) {
        // Low-HP planet: dense linear coverage with zero dead-zone waste above maxHp+1
        const step = Math.max(10, Math.round(maxHp / 24 / 10) * 10 || 10);
        for (let v = 1 + step; v < maxHp; v += step) pts.add(v);
        for (const lm of landmarks) {
            if (lm > 1 && lm <= maxHp) pts.add(lm);
        }
    } else {
        // Finisher / CD-preservation regime (always dense near low HP)
        const finisherPresets = [
            251, 501, 751, 1001, 1501, 2001, 2501, 3001, 3501, 4001,
            5001, 6001, 7501, 9001, 11001, 13501, 16501, 21001,
        ];
        for (const v of finisherPresets) {
            if (v > 1 && v < maxHp) pts.add(v);
        }

        // Exact monster/wave/boss landmarks (plus just-below threshold for >= gating)
        for (const lm of landmarks) {
            if (lm > 1 && lm <= maxHp) {
                pts.add(lm);
                pinned.add(lm);
                const below = Math.max(2, lm - (lm >= 20000 ? 1000 : lm >= 5000 ? 500 : 100));
                if (below > 1 && below < lm) pts.add(below);
            }
        }

        // Log-spaced bridge across high HP range so large spans (e.g. 21k..290k) stay smooth
        if (maxHp > 21001) {
            const bridgeCount = Math.min(10, Math.max(5, Math.ceil(Math.log2(maxHp / 21001) * 3)));
            for (let i = 1; i < bridgeCount; i++) {
                const raw = 21001 * Math.pow(maxHp / 21001, i / bridgeCount);
                const rounded = Math.round(raw / 500) * 500 + 1;
                if (rounded > 21001 && rounded < maxHp) pts.add(rounded);
            }
        }
    }

    let sorted = Array.from(pts).filter((v) => Number.isInteger(v) && v >= 0 && v <= Math.max(sentinel, orig ?? 0)).sort((a, b) => a - b);
    if (sorted.length > maxPoints) {
        // Compact non-pinned values evenly while strictly preserving 1, originalValue, landmarks, and sentinel
        const keep = new Set(pinned);
        const flex = sorted.filter((v) => !keep.has(v));
        const budget = Math.max(0, maxPoints - keep.size);
        if (budget > 0 && flex.length > budget) {
            for (let i = 0; i < budget; i++) {
                const idx = Math.round((i * (flex.length - 1)) / Math.max(1, budget - 1));
                keep.add(flex[idx]);
            }
        }
        sorted = Array.from(keep).filter((v) => Number.isInteger(v) && v >= 0).sort((a, b) => a - b);
    }
    return sorted;
}
