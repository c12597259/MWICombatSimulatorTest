import { computeProfitSummary } from "./profitDisplay.js";
import { calculateTimeToLevel } from "./experienceLevelCalculator.js";
import { JIGS_COMBAT_SKILLS } from "./jigsCostEngine.js";

const ONE_SECOND = 1e9;
const ONE_HOUR = 3600 * ONE_SECOND;

function computeDamageFromAttackMap(attackMap) {
    if (!attackMap || typeof attackMap !== "object") return 0;
    let totalDamage = 0;
    // SimResult.attacks[attackerHrid][targetHrid][abilityHrid][damageBucket] = count
    for (const abilitiesByTarget of Object.values(attackMap)) {
        if (!abilitiesByTarget || typeof abilitiesByTarget !== "object") continue;
        for (const bucketsByAbility of Object.values(abilitiesByTarget)) {
            if (!bucketsByAbility || typeof bucketsByAbility !== "object") continue;
            for (const [dmgStr, count] of Object.entries(bucketsByAbility)) {
                if (dmgStr === "miss") continue;
                const dmg = Number(dmgStr);
                const cnt = Number(count);
                if (Number.isFinite(dmg) && Number.isFinite(cnt)) {
                    totalDamage += dmg * cnt;
                }
            }
        }
    }
    return totalDamage;
}

function sumExperienceMap(expMap) {
    if (!expMap || typeof expMap !== "object") return 0;
    let total = 0;
    for (const val of Object.values(expMap)) {
        const num = Number(val);
        if (Number.isFinite(num)) total += num;
    }
    return total;
}

/**
 * Extracts normalized solo/team combat, profit, dungeon, and labyrinth metrics from a SimResult.
 */
export function extractJigsSimMetrics(simResult, {
    targetPlayerHrid = "player1",
    participatingHrids = [],
    priceSettings = { dropSetting: "bid", consumableSetting: "ask" },
} = {}) {
    const simulatedTime = Number(simResult?.simulatedTime) || 0;
    const seconds = simulatedTime > 0 ? simulatedTime / ONE_SECOND : 0;
    const hours = simulatedTime > 0 ? simulatedTime / ONE_HOUR : 0;

    const hrids = Array.isArray(participatingHrids) && participatingHrids.length > 0
        ? participatingHrids
        : Array.from(new Set([
            targetPlayerHrid,
            ...Object.keys(simResult?.attacks || {}),
            ...Object.keys(simResult?.experienceGained || {}),
            ...Object.keys(simResult?.deaths || {}),
        ]));

    const targetDamage = computeDamageFromAttackMap(simResult?.attacks?.[targetPlayerHrid]);
    let teamDamage = 0;
    let teamTotalExp = 0;
    let teamDeaths = 0;
    for (const hrid of hrids) {
        teamDamage += computeDamageFromAttackMap(simResult?.attacks?.[hrid]);
        teamTotalExp += sumExperienceMap(simResult?.experienceGained?.[hrid]);
        teamDeaths += Number(simResult?.deaths?.[hrid]) || 0;
    }

    const targetExpMap = simResult?.experienceGained?.[targetPlayerHrid] || {};
    const targetTotalExp = sumExperienceMap(targetExpMap);
    const targetSkillExpPerHour = {};
    for (const skill of JIGS_COMBAT_SKILLS) {
        targetSkillExpPerHour[skill] = hours > 0 ? (Number(targetExpMap[skill]) || 0) / hours : 0;
    }

    const targetDeaths = Number(simResult?.deaths?.[targetPlayerHrid]) || 0;
    const encounters = Number(simResult?.encounters) || 0;
    const profit = computeProfitSummary(simResult, targetPlayerHrid, priceSettings);

    const isDungeon = Boolean(simResult?.isDungeon);
    const dungeonsCompleted = Number(simResult?.dungeonsCompleted) || 0;
    const dungeonsFailed = Number(simResult?.dungeonsFailed) || 0;
    const lastDungeonFinishTime = Number(simResult?.lastDungeonFinishTime) || 0;
    const clearsPerHour = hours > 0 ? dungeonsCompleted / hours : 0;
    const avgClearMinutes = dungeonsCompleted > 0 && lastDungeonFinishTime > 0
        ? (lastDungeonFinishTime / ONE_SECOND / 60) / dungeonsCompleted
        : null;

    const isLabyrinth = Boolean(simResult?.isLabyrinth);
    const labyAttemptCount = Number(simResult?.labyAttemptCount) || 0;
    const successRate = labyAttemptCount > 0 ? (encounters / labyAttemptCount) * 100 : 0;

    return {
        simulatedTime,
        hours,
        seconds,
        targetDps: seconds > 0 ? targetDamage / seconds : 0,
        teamDps: seconds > 0 ? teamDamage / seconds : 0,
        eph: hours > 0 ? encounters / hours : 0,
        encounters,
        targetExpPerHour: hours > 0 ? targetTotalExp / hours : 0,
        teamExpPerHour: hours > 0 ? teamTotalExp / hours : 0,
        targetSkillExpPerHour,
        targetDph: hours > 0 ? targetDeaths / hours : 0,
        teamDph: hours > 0 ? teamDeaths / hours : 0,
        dailyAfterTaxProfit: Number(profit.dailyNoRngAfterTaxProfit) || 0,
        dailyRevenue: Number(profit.dailyNoRngAfterTaxRevenue) || 0,
        dailyExpenses: Number(profit.dailyExpenses) || 0,
        isDungeon,
        dungeonsCompleted,
        dungeonsFailed,
        clearsPerHour,
        avgClearMinutes,
        isLabyrinth,
        labyAttemptCount,
        successRate,
    };
}

function pctDelta(current, baseline) {
    if (!Number.isFinite(current) || !Number.isFinite(baseline) || baseline <= 0) return null;
    return ((current - baseline) / baseline) * 100;
}

/**
 * Computes cost per +0.01% gain while guarding against <= 0 gain, free upgrades,
 * negative net-gold downgrades, and missing prices.
 */
export function costPer001Pct(effectiveCost, gainPct, missingPrice = false) {
    if (gainPct === null || !Number.isFinite(gainPct) || gainPct <= 0) {
        return { status: "na", value: null };
    }
    if (missingPrice) {
        return { status: "missing_price", value: Infinity };
    }
    if (!Number.isFinite(effectiveCost)) {
        return { status: "missing_price", value: Infinity };
    }
    if (effectiveCost < 0) {
        return { status: "net_gain", value: null };
    }
    if (effectiveCost === 0) {
        return { status: "free", value: 0 };
    }
    return { status: "ok", value: (effectiveCost / gainPct) * 0.01 };
}

/**
 * Computes full ROI row data comparing a candidate's metrics against Baseline.
 */
export function computeJigsRowRoi(metrics, baselineMetrics, costInfo, {
    manualCostOverride = null,
    scope = "target",
    basePlayerData = null,
    changes = [],
    isBaseline = false,
} = {}) {
    const useTeam = scope === "team";
    const dps = useTeam ? metrics.teamDps : metrics.targetDps;
    const baseDps = baselineMetrics ? (useTeam ? baselineMetrics.teamDps : baselineMetrics.targetDps) : dps;
    const expPerHour = useTeam ? metrics.teamExpPerHour : metrics.targetExpPerHour;
    const baseExpPerHour = baselineMetrics ? (useTeam ? baselineMetrics.teamExpPerHour : baselineMetrics.targetExpPerHour) : expPerHour;
    const dph = useTeam ? metrics.teamDph : metrics.targetDph;
    const baseDph = baselineMetrics ? (useTeam ? baselineMetrics.teamDph : baselineMetrics.targetDph) : dph;

    const hasOverride = manualCostOverride !== null && manualCostOverride !== undefined && manualCostOverride !== "" && Number.isFinite(Number(manualCostOverride));
    const effectiveCost = isBaseline
        ? 0
        : (hasOverride ? Number(manualCostOverride) : (Number(costInfo?.totalCost) || 0));
    const missingPrice = isBaseline ? false : (!hasOverride && Boolean(costInfo?.hasMissingPrice));

    const deltaDps = isBaseline ? 0 : (dps - baseDps);
    const deltaDpsPct = isBaseline ? 0 : pctDelta(dps, baseDps);
    const deltaEph = isBaseline ? 0 : (metrics.eph - (baselineMetrics?.eph || 0));
    const deltaEphPct = isBaseline ? 0 : pctDelta(metrics.eph, baselineMetrics?.eph);
    const deltaExpPerHour = isBaseline ? 0 : (expPerHour - baseExpPerHour);
    const deltaExpPct = isBaseline ? 0 : pctDelta(expPerHour, baseExpPerHour);
    const deltaDph = isBaseline ? 0 : (dph - baseDph);
    const deltaDphPct = isBaseline ? 0 : pctDelta(dph, baseDph);
    const deltaDailyProfit = isBaseline ? 0 : (metrics.dailyAfterTaxProfit - (baselineMetrics?.dailyAfterTaxProfit || 0));
    const deltaProfitPct = isBaseline ? 0 : pctDelta(metrics.dailyAfterTaxProfit, baselineMetrics?.dailyAfterTaxProfit);

    // Group metrics (used in Dungeon mode, matching JIGS 33.012 GDPS/GEXP/GDPH columns).
    const groupDps = metrics.teamDps;
    const baseGroupDps = baselineMetrics ? baselineMetrics.teamDps : groupDps;
    const deltaGroupDps = isBaseline ? 0 : (groupDps - baseGroupDps);
    const deltaGroupDpsPct = isBaseline ? 0 : pctDelta(groupDps, baseGroupDps);

    const groupExpPerHour = metrics.teamExpPerHour;
    const baseGroupExpPerHour = baselineMetrics ? baselineMetrics.teamExpPerHour : groupExpPerHour;
    const deltaGroupExp = isBaseline ? 0 : (groupExpPerHour - baseGroupExpPerHour);
    const deltaGroupExpPct = isBaseline ? 0 : pctDelta(groupExpPerHour, baseGroupExpPerHour);

    const groupDph = metrics.teamDph;
    const baseGroupDph = baselineMetrics ? baselineMetrics.teamDph : groupDph;
    const deltaGroupDph = isBaseline ? 0 : (groupDph - baseGroupDph);
    const deltaGroupDphPct = isBaseline ? 0 : pctDelta(groupDph, baseGroupDph);

    let deltaClearMinutes = null;
    let deltaClearTimePct = null;
    let clearTimeGainPct = null;
    if (metrics.isDungeon && metrics.avgClearMinutes !== null && baselineMetrics?.avgClearMinutes > 0) {
        deltaClearMinutes = isBaseline ? 0 : (metrics.avgClearMinutes - baselineMetrics.avgClearMinutes);
        deltaClearTimePct = isBaseline ? 0 : pctDelta(metrics.avgClearMinutes, baselineMetrics.avgClearMinutes);
        clearTimeGainPct = deltaClearTimePct !== null ? -deltaClearTimePct : null;
    }
    const deltaCompletions = isBaseline ? 0 : (metrics.dungeonsCompleted - (baselineMetrics?.dungeonsCompleted || 0));
    const deltaFailures = isBaseline ? 0 : (metrics.dungeonsFailed - (baselineMetrics?.dungeonsFailed || 0));
    const deltaLabySuccess = isBaseline ? 0 : (metrics.successRate - (baselineMetrics?.successRate || 0));

    const emptyRoi = { status: "baseline", value: null };
    const roiDps = isBaseline ? emptyRoi : costPer001Pct(effectiveCost, deltaDpsPct, missingPrice);
    const roiProfit = isBaseline ? emptyRoi : costPer001Pct(effectiveCost, deltaProfitPct, missingPrice);
    const roiEph = isBaseline ? emptyRoi : costPer001Pct(effectiveCost, deltaEphPct, missingPrice);
    const roiExp = isBaseline ? emptyRoi : costPer001Pct(effectiveCost, deltaExpPct, missingPrice);
    // DPH improvement means fewer deaths per hour (negative % delta).
    const dphGainPct = deltaDphPct !== null && deltaDphPct < 0 ? Math.abs(deltaDphPct) : null;
    const roiDph = isBaseline ? emptyRoi : costPer001Pct(effectiveCost, dphGainPct, missingPrice);
    const roiClearTime = isBaseline ? emptyRoi : costPer001Pct(effectiveCost, clearTimeGainPct, missingPrice);
    const roiGroupDps = isBaseline ? emptyRoi : costPer001Pct(effectiveCost, deltaGroupDpsPct, missingPrice);
    const roiGroupExp = isBaseline ? emptyRoi : costPer001Pct(effectiveCost, deltaGroupExpPct, missingPrice);

    let paybackDays = null;
    if (!isBaseline && deltaDailyProfit > 0) {
        if (missingPrice) paybackDays = Infinity;
        else if (effectiveCost <= 0) paybackDays = 0;
        else paybackDays = effectiveCost / deltaDailyProfit;
    }

    let timeToPurchaseDays = null;
    if (!isBaseline) {
        const baseProfit = baselineMetrics?.dailyAfterTaxProfit || 0;
        if (baseProfit > 0) {
            if (missingPrice) timeToPurchaseDays = Infinity;
            else if (effectiveCost <= 0) timeToPurchaseDays = 0;
            else timeToPurchaseDays = effectiveCost / baseProfit;
        } else {
            timeToPurchaseDays = Infinity;
        }
    }

    let timeToLevelHours = null;
    if (!isBaseline && Array.isArray(changes) && changes.length === 1 && changes[0]?.kind === "skill" && baselineMetrics?.targetSkillExpPerHour) {
        const skill = changes[0].skill;
        const currentLevel = Math.max(1, Math.floor(Number(basePlayerData?.player?.[`${skill}Level`]) || 1));
        const targetLevel = Math.max(1, Math.floor(Number(changes[0].level) || 1));
        if (targetLevel > currentLevel) {
            const rate = Math.max(0, Number(baselineMetrics.targetSkillExpPerHour[skill]) || 0);
            try {
                timeToLevelHours = calculateTimeToLevel({
                    currentLevel,
                    currentExperience: undefined,
                    targetLevel,
                    experiencePerHour: rate,
                }).hours;
            } catch {
                timeToLevelHours = null;
            }
        }
    }

    return {
        isBaseline,
        dps,
        eph: metrics.eph,
        expPerHour,
        dph,
        groupDps,
        groupExpPerHour,
        groupDph,
        dailyAfterTaxProfit: metrics.dailyAfterTaxProfit,
        dailyRevenue: metrics.dailyRevenue,
        dailyExpenses: metrics.dailyExpenses,
        avgClearMinutes: metrics.avgClearMinutes,
        dungeonsCompleted: metrics.dungeonsCompleted,
        dungeonsFailed: metrics.dungeonsFailed,
        clearsPerHour: metrics.clearsPerHour,
        labyAttemptCount: metrics.labyAttemptCount,
        successRate: metrics.successRate,
        isDungeon: metrics.isDungeon,
        isLabyrinth: metrics.isLabyrinth,
        effectiveCost,
        hasCostOverride: hasOverride,
        missingPrice,
        deltaDps,
        deltaDpsPct,
        deltaEph,
        deltaEphPct,
        deltaExpPerHour,
        deltaExpPct,
        deltaDph,
        deltaDphPct,
        deltaDailyProfit,
        deltaProfitPct,
        deltaGroupDps,
        deltaGroupDpsPct,
        deltaGroupExp,
        deltaGroupExpPct,
        deltaGroupDph,
        deltaGroupDphPct,
        deltaClearMinutes,
        deltaClearTimePct,
        deltaCompletions,
        deltaFailures,
        deltaLabySuccess,
        costPer001Dps: roiDps,
        costPer001Profit: roiProfit,
        costPer001Eph: roiEph,
        costPer001Exp: roiExp,
        costPer001Dph: roiDph,
        costPer001ClearTime: roiClearTime,
        costPer001GroupDps: roiGroupDps,
        costPer001GroupExp: roiGroupExp,
        paybackDays,
        timeToPurchaseDays,
        timeToLevelHours,
        totalBooks: Number(costInfo?.totalBooks) || 0,
    };
}

/**
 * Identifies best (lowest finite > 0) and worst (highest finite > 0) values per ROI column.
 * Excludes baseline, free (0), N/A, net-gain, and missing-price entries.
 */
export function computeColumnHighlights(rows, metricKeys = [
    "costPer001Dps",
    "costPer001Profit",
    "costPer001Eph",
    "costPer001Exp",
    "costPer001Dph",
    "costPer001ClearTime",
    "costPer001GroupDps",
    "costPer001GroupExp",
    "paybackDays",
    "timeToPurchaseDays",
]) {
    const highlights = {};
    for (const key of metricKeys) {
        const candidates = [];
        for (const row of rows || []) {
            if (!row) continue;
            const r = row.roi || row;
            if (r.isBaseline) continue;
            const isScalar = key === "paybackDays" || key === "timeToPurchaseDays";
            const raw = isScalar ? r[key] : r[key]?.value;
            const status = isScalar ? (Number.isFinite(raw) && raw > 0 ? "ok" : "na") : r[key]?.status;
            if (status === "ok" && Number.isFinite(raw) && raw > 0) {
                candidates.push({ id: row.id, value: raw });
            }
        }
        if (candidates.length >= 2) {
            const minVal = Math.min(...candidates.map((c) => c.value));
            const maxVal = Math.max(...candidates.map((c) => c.value));
            if (maxVal > minVal) {
                highlights[key] = {
                    bestIds: new Set(candidates.filter((c) => c.value === minVal).map((c) => c.id)),
                    worstIds: new Set(candidates.filter((c) => c.value === maxVal).map((c) => c.id)),
                };
            }
        }
    }
    return highlights;
}

function csvCell(value) {
    if (value === null || value === undefined) return "";
    const str = String(value);
    if (str.includes(",") || str.includes('"') || str.includes("\n") || str.includes("\r")) {
        return `"${str.replaceAll('"', '""')}"`;
    }
    return str;
}

function formatRoiCsvValue(roi) {
    if (!roi) return "";
    if (roi.status === "ok" && Number.isFinite(roi.value)) return roi.value.toFixed(2);
    if (roi.status === "free") return "Free";
    if (roi.status === "missing_price") return "MissingPrice";
    if (roi.status === "net_gain") return "NetGain";
    if (roi.status === "baseline") return "Baseline";
    return "N/A";
}

/**
 * Exports JIGS rows to a UTF-8 BOM CSV string matching the active simulation mode.
 */
export function buildJigsCsv(rows, { isDungeon = false, isLabyrinth = false, scope = "target" } = {}) {
    const scopeLabel = scope === "team" ? "Team" : "Player";
    const headers = [
        "Label",
        "IsBaseline",
        "EstimatedCost",
        "CostOverridden",
        "MissingPrice",
        "Books",
        "TimeToPurchaseDays",
        "RepayDays",
        `${scopeLabel}DPS`,
        "DPSChange",
        "DeltaDPS%",
        "CostPer0.01%DPS",
        "DailyAfterTaxProfit",
        "ProfitChange",
        "DeltaProfit%",
        "CostPer0.01%Profit",
        `${scopeLabel}ExpPerHour`,
        "ExpChange",
        "DeltaExp%",
        "CostPer0.01%Exp",
        "EPH",
        "EPHChange",
        "DeltaEPH%",
        "CostPer0.01%EPH",
        `${scopeLabel}DPH`,
        "DPHChange",
        "DeltaDPH%",
        "CostPer0.01%DPH",
    ];
    if (isDungeon) {
        headers.push(
            "AvgClearMin", "ClearTimeChange", "DeltaClearTime%", "CostPer0.01%ClearTime",
            "DungeonsCompleted", "SuccessChange", "DungeonsFailed", "FailChange",
            "GroupDPS", "GDPSChange", "DeltaGDPS%", "CostPer0.01%GDPS",
            "GroupExpPerHour", "GEXPChange", "DeltaGEXP%", "CostPer0.01%GEXP",
            "GroupDPH", "GDPHChange", "DeltaGDPH%"
        );
    }
    if (isLabyrinth) {
        headers.push("LabyAttempts", "LabySuccessRate%", "SuccessDelta");
    }

    const num = (v, d = 2) => (v !== null && v !== undefined && Number.isFinite(v) ? v.toFixed(d) : "");
    const lines = [headers.map(csvCell).join(",")];
    for (const row of rows || []) {
        const r = row.roi || row;
        const cells = [
            row.label || "",
            r.isBaseline ? "true" : "false",
            num(r.effectiveCost, 2),
            r.hasCostOverride ? "true" : "false",
            r.missingPrice ? "true" : "false",
            r.totalBooks || 0,
            r.timeToPurchaseDays === Infinity ? "Infinity" : (r.timeToPurchaseDays === null ? "" : num(r.timeToPurchaseDays, 2)),
            r.paybackDays === Infinity ? "Infinity" : (r.paybackDays === null ? "Never" : num(r.paybackDays, 2)),
            num(r.dps, 2),
            num(r.deltaDps, 2),
            num(r.deltaDpsPct, 4),
            formatRoiCsvValue(r.costPer001Dps),
            num(r.dailyAfterTaxProfit, 2),
            num(r.deltaDailyProfit, 2),
            num(r.deltaProfitPct, 4),
            formatRoiCsvValue(r.costPer001Profit),
            num(r.expPerHour, 2),
            num(r.deltaExpPerHour, 2),
            num(r.deltaExpPct, 4),
            formatRoiCsvValue(r.costPer001Exp),
            num(r.eph, 4),
            num(r.deltaEph, 4),
            num(r.deltaEphPct, 4),
            formatRoiCsvValue(r.costPer001Eph),
            num(r.dph, 4),
            num(r.deltaDph, 4),
            num(r.deltaDphPct, 4),
            formatRoiCsvValue(r.costPer001Dph),
        ];
        if (isDungeon) {
            cells.push(
                num(r.avgClearMinutes, 3),
                num(r.deltaClearMinutes, 3),
                num(r.deltaClearTimePct, 4),
                formatRoiCsvValue(r.costPer001ClearTime),
                r.dungeonsCompleted ?? 0,
                r.deltaCompletions ?? 0,
                r.dungeonsFailed ?? 0,
                r.deltaFailures ?? 0,
                num(r.groupDps, 2),
                num(r.deltaGroupDps, 2),
                num(r.deltaGroupDpsPct, 4),
                formatRoiCsvValue(r.costPer001GroupDps),
                num(r.groupExpPerHour, 2),
                num(r.deltaGroupExp, 2),
                num(r.deltaGroupExpPct, 4),
                formatRoiCsvValue(r.costPer001GroupExp),
                num(r.groupDph, 4),
                num(r.deltaGroupDph, 4),
                num(r.deltaGroupDphPct, 4),
            );
        }
        if (isLabyrinth) {
            cells.push(
                r.labyAttemptCount ?? 0,
                num(r.successRate, 2),
                num(r.deltaLabySuccess, 2),
            );
        }
        lines.push(cells.map(csvCell).join(","));
    }

    return "\uFEFF" + lines.join("\r\n");
}
