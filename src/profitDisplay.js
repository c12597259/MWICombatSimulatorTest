import { calcExpectedDropMap } from "./expectedDrops.js";
import {
    DUNGEON_PRICE_MODES,
    calculateDungeonProfitFromSimResult,
} from "./dungeonProfit.js";
import {
    getTaxFactor,
    resolveItemPrice,
    setManualPriceOverride,
} from "./marketPrices.js";
import { DEFAULT_SIM_SETTINGS, loadSimSettings, normalizeSimSettings } from "./simSettings.js";

const ONE_HOUR = 3600 * 1e9;
const KEY_SOURCE_LABELS = {
    materials: "制作钥匙",
    market: "购买钥匙",
};
const initialDungeonDefaults = loadSimSettings().dungeon || DEFAULT_SIM_SETTINGS.dungeon;
const dungeonPanelState = {
    expanded: Boolean(initialDungeonDefaults.expanded),
    priceMode: initialDungeonDefaults.priceMode,
    keySource: initialDungeonDefaults.keySource,
    applyMarketTax: Boolean(initialDungeonDefaults.applyMarketTax),
    useArtisanTea: Boolean(initialDungeonDefaults.useArtisanTea),
    excludeBackEquipmentValue: Boolean(initialDungeonDefaults.excludeBackEquipmentValue),
    excludeCowbellValue: Boolean(initialDungeonDefaults.excludeCowbellValue),
    pouchOverrides: new Map(), // playerKey -> { enabled: boolean, level: number }
};

export function applyDungeonDefaultSettings(dungeonSettings) {
    const normalized = normalizeSimSettings({ dungeon: dungeonSettings }).dungeon;
    dungeonPanelState.expanded = normalized.expanded;
    dungeonPanelState.priceMode = normalized.priceMode;
    dungeonPanelState.keySource = normalized.keySource;
    dungeonPanelState.applyMarketTax = normalized.applyMarketTax;
    dungeonPanelState.useArtisanTea = normalized.useArtisanTea;
    dungeonPanelState.excludeBackEquipmentValue = normalized.excludeBackEquipmentValue;
    dungeonPanelState.excludeCowbellValue = normalized.excludeCowbellValue;
    return { ...dungeonPanelState };
}

const XP_SKILL_ORDER = [
    ["stamina", "耐力"],
    ["intelligence", "智力"],
    ["attack", "攻击"],
    ["melee", "近战"],
    ["defense", "防御"],
    ["ranged", "远程"],
    ["magic", "魔法"],
];

export function computePlayerOverviewMetrics(simResult, playerToDisplay) {
    if (!simResult || !playerToDisplay) return null;
    const simulatedTime = Number(simResult.simulatedTime) || 0;
    const hoursSimulated = simulatedTime > 0 ? simulatedTime / ONE_HOUR : 0;
    const totalSeconds = simulatedTime > 0 ? simulatedTime / 1e9 : 0;
    let effHours = hoursSimulated;
    if (simResult.isDungeon && Number(simResult.lastDungeonFinishTime) > 0) {
        effHours = Number(simResult.lastDungeonFinishTime) / ONE_HOUR;
    } else if (!simResult.isDungeon && Number(simResult.lastEncounterFinishTime) > 0) {
        effHours = Number(simResult.lastEncounterFinishTime) / ONE_HOUR;
    }

    const isDungeon = Boolean(simResult.isDungeon);
    const completed = Number(simResult.dungeonsCompleted) || 0;
    const encounters = Number(simResult.encounters) || 0;
    const eph = effHours > 0 ? (isDungeon ? completed / effHours : encounters / effHours) : 0;
    const avgClearMinutes = isDungeon && completed > 0 && effHours > 0 ? (effHours * 60) / completed : 0;
    const wipes = isDungeon
        ? (Array.isArray(simResult.wipeEvents) ? simResult.wipeEvents.length : Number(simResult.dungeonsFailed) || 0)
        : 0;

    const xpMap = simResult.experienceGained?.[playerToDisplay] || {};
    const totalXp = Object.values(xpMap).reduce((acc, v) => acc + (Number(v) || 0), 0);
    const xpPerHour = hoursSimulated > 0 ? totalXp / hoursSimulated : 0;
    const xpBySkill = hoursSimulated > 0
        ? XP_SKILL_ORDER
            .map(([key, label]) => ({ key, label, perHour: (Number(xpMap[key]) || 0) / hoursSimulated }))
            .filter((entry) => entry.perHour > 0)
        : [];

    let totalDamage = 0;
    const playerAttacks = simResult.attacks?.[playerToDisplay];
    if (playerAttacks && typeof playerAttacks === "object") {
        for (const abilities of Object.values(playerAttacks)) {
            if (!abilities || typeof abilities !== "object") continue;
            for (const casts of Object.values(abilities)) {
                if (!casts || typeof casts !== "object") continue;
                for (const [dmgKey, count] of Object.entries(casts)) {
                    if (dmgKey === "miss") continue;
                    const dmg = Number(dmgKey);
                    const n = Number(count);
                    if (Number.isFinite(dmg) && Number.isFinite(n)) totalDamage += dmg * n;
                }
            }
        }
    }
    const dps = totalSeconds > 0 ? totalDamage / totalSeconds : 0;

    const deaths = Number(simResult.deaths?.[playerToDisplay]) || 0;
    const deathsPerHour = hoursSimulated > 0 ? deaths / hoursSimulated : 0;

    const ranOutOfMana = Boolean(simResult.playerRanOutOfMana?.[playerToDisplay]);
    let outOfManaRatio = 0;
    if (ranOutOfMana && simulatedTime > 0) {
        const stat = simResult.playerRanOutOfManaTime?.[playerToDisplay];
        if (stat && typeof stat === "object") {
            const totalOut =
                (Number(stat.totalTimeForOutOfMana) || 0) +
                (stat.isOutOfMana ? simulatedTime - (Number(stat.startTimeForOutOfMana) || 0) : 0);
            outOfManaRatio = Math.max(0, Math.min(100, (totalOut / simulatedTime) * 100));
        }
    }

    return {
        isDungeon,
        hoursSimulated,
        effHours,
        eph,
        completed,
        encounters,
        avgClearMinutes,
        wipes,
        xpPerHour,
        xpBySkill,
        dps,
        deaths,
        deathsPerHour,
        ranOutOfMana,
        outOfManaRatio,
    };
}

export function formatSmart(value) {
    const num = Number(value);
    if (!Number.isFinite(num)) return { text: "0", full: "0" };
    const full = num.toLocaleString("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    });
    const abs = Math.abs(num);
    if (abs >= 1e9) {
        return { text: `${(num / 1e9).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}B`, full };
    }
    if (abs >= 1e6) {
        return { text: `${(num / 1e6).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}M`, full };
    }
    if (abs >= 1e3) {
        return { text: `${(num / 1e3).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}K`, full };
    }
    return {
        text: num.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 }),
        full,
    };
}

export function computeProfitSummary(simResult, playerToDisplay, {
    dropSetting = "bid",
    consumableSetting = "ask",
    priceResolver = resolveItemPrice,
} = {}) {
    if (!simResult || !playerToDisplay) {
        return {
            hoursSimulated: 0,
            noRngRevenue: 0,
            noRngAfterTaxRevenue: 0,
            expenses: 0,
            noRngProfit: 0,
            noRngAfterTaxProfit: 0,
            dailyNoRngRevenue: 0,
            dailyNoRngAfterTaxRevenue: 0,
            dailyExpenses: 0,
            dailyNoRngProfit: 0,
            dailyNoRngAfterTaxProfit: 0,
            dropLines: [],
            expenseLines: [],
        };
    }

    const simulatedTime = Number(simResult.simulatedTime) || 0;
    const hoursSimulated = simulatedTime > 0 ? simulatedTime / ONE_HOUR : 0;
    const dayScale = hoursSimulated > 0 ? 24 / hoursSimulated : 0;

    const expectedDropMap = calcExpectedDropMap(simResult, playerToDisplay);
    let noRngRevenue = 0;
    let noRngAfterTaxRevenue = 0;
    const dropLines = [];

    for (const [itemHrid, amount] of expectedDropMap.entries()) {
        const count = Number(amount) || 0;
        if (count <= 0) continue;
        const { price, isVendor } = priceResolver(itemHrid, dropSetting);
        const taxFactor = getTaxFactor(itemHrid, simResult, isVendor);
        const lineTotal = price * count;
        const lineAfterTax = lineTotal * taxFactor;
        noRngRevenue += lineTotal;
        noRngAfterTaxRevenue += lineAfterTax;
        dropLines.push({
            itemHrid,
            amount: count,
            price,
            isVendor,
            taxFactor,
            total: lineTotal,
            totalAfterTax: lineAfterTax,
        });
    }
    dropLines.sort((a, b) => b.total - a.total);

    const consumablesRaw = simResult.consumablesUsed?.[playerToDisplay] ?? {};
    const expenseLines = [];
    let expenses = 0;
    for (const [itemHrid, amount] of Object.entries(consumablesRaw)) {
        const count = Number(amount) || 0;
        if (count <= 0) continue;
        const { price, isVendor } = priceResolver(itemHrid, consumableSetting);
        const lineTotal = price * count;
        expenses += lineTotal;
        expenseLines.push({
            itemHrid,
            amount: count,
            price,
            isVendor,
            total: lineTotal,
        });
    }
    expenseLines.sort((a, b) => b.total - a.total);

    const noRngProfit = noRngRevenue - expenses;
    const noRngAfterTaxProfit = noRngAfterTaxRevenue - expenses;

    return {
        hoursSimulated,
        noRngRevenue,
        noRngAfterTaxRevenue,
        expenses,
        noRngProfit,
        noRngAfterTaxProfit,
        dailyNoRngRevenue: noRngRevenue * dayScale,
        dailyNoRngAfterTaxRevenue: noRngAfterTaxRevenue * dayScale,
        dailyExpenses: expenses * dayScale,
        dailyNoRngProfit: noRngProfit * dayScale,
        dailyNoRngAfterTaxProfit: noRngAfterTaxProfit * dayScale,
        dropLines,
        expenseLines,
    };
}

export function getSelectedPriceSettings() {
    return {
        dropSetting: getSelectedPriceMode("selectPrices_drops", "bid"),
        consumableSetting: getSelectedPriceMode("selectPrices_consumables", "ask"),
    };
}

function getSelectedPriceMode(selectId, fallback) {
    const el = typeof document !== "undefined" ? document.getElementById(selectId) : null;
    return el?.value === "ask" || el?.value === "bid" ? el.value : fallback;
}

function formatMetricWithDaily(value, hoursSimulated, perDayLabel) {
    const info = formatSmart(value);
    let text = info.text;
    if (hoursSimulated > 0 && Math.abs(hoursSimulated - 24) > 1e-6) {
        const dailyInfo = formatSmart((value * 24) / hoursSimulated);
        text += ` (${dailyInfo.text}${perDayLabel})`;
    }
    return { text, title: info.full };
}

function renderEditableTable(tableId, lines, getItemName, onEdit) {
    const table = typeof document !== "undefined" ? document.getElementById(tableId) : null;
    const tbody = table?.querySelector("tbody");
    if (!tbody) return;
    tbody.replaceChildren();

    for (const line of lines) {
        const tr = document.createElement("tr");
        tr.dataset.itemHrid = line.itemHrid;
        tr.dataset.taxFactor = String(line.taxFactor ?? 1);

        const tdName = document.createElement("td");
        tdName.textContent = getItemName ? getItemName(line.itemHrid) : line.itemHrid;

        const tdPrice = document.createElement("td");
        const input = document.createElement("input");
        input.type = "number";
        input.className = "form-control form-control-sm text-end";
        input.min = "0";
        input.step = "any";
        input.value = String(Number(line.price.toFixed(2)));
        input.style.minWidth = "110px";
        input.addEventListener("change", () => {
            const next = Number(input.value);
            if (Number.isFinite(next) && next >= 0) {
                onEdit(line.itemHrid, next);
            }
        });
        tdPrice.appendChild(input);

        const tdAmt = document.createElement("td");
        tdAmt.className = "text-end";
        tdAmt.textContent = line.amount.toLocaleString("en-US", {
            minimumFractionDigits: 0,
            maximumFractionDigits: 2,
        });

        const tdTotal = document.createElement("td");
        tdTotal.className = "text-end";
        tdTotal.textContent = formatSmart(line.total).text;
        tdTotal.title = formatSmart(line.total).full;

        tr.append(tdName, tdPrice, tdAmt, tdTotal);
        tbody.appendChild(tr);
    }
}

export function computeDungeonProfitView(simResult, playerToDisplay, {
    getPlayerGuzzlingPouchInfo,
    priceMode = dungeonPanelState.priceMode,
    keySource = dungeonPanelState.keySource,
    applyMarketTax = dungeonPanelState.applyMarketTax,
    useArtisanTea = dungeonPanelState.useArtisanTea,
    excludeBackEquipmentValue = dungeonPanelState.excludeBackEquipmentValue,
    excludeCowbellValue = dungeonPanelState.excludeCowbellValue,
    useGuzzlingPouch,
    guzzlingLevel,
    marketData,
} = {}) {
    if (!simResult || !simResult.isDungeon || !playerToDisplay) return null;
    const detected = typeof getPlayerGuzzlingPouchInfo === "function"
        ? (getPlayerGuzzlingPouchInfo(playerToDisplay) || { equipped: false, level: 0 })
        : { equipped: false, level: 0 };
    const override = dungeonPanelState.pouchOverrides.get(playerToDisplay);
    const resolvedUsePouch = useGuzzlingPouch !== undefined
        ? Boolean(useGuzzlingPouch)
        : (override ? Boolean(override.enabled) : Boolean(detected.equipped));
    const resolvedLevel = Math.max(
        0,
        Math.min(
            20,
            Math.trunc(
                Number(guzzlingLevel !== undefined ? guzzlingLevel : (override ? override.level : detected.level)) || 0
            )
        )
    );
    const calc = calculateDungeonProfitFromSimResult(simResult, playerToDisplay, {
        applyMarketTax,
        useArtisanTea,
        useGuzzlingPouch: resolvedUsePouch,
        guzzlingLevel: resolvedLevel,
        excludeBackEquipmentValue,
        excludeCowbellValue,
        keySource: keySource === "market" ? "market" : "materials",
        buySide: priceMode === "bid_bid" || priceMode === "bid_ask" ? "bid" : "ask",
        sellSide: priceMode === "ask_ask" || priceMode === "bid_ask" ? "ask" : "bid",
        ...(marketData ? { marketData } : {}),
    });
    if (!calc) return null;
    return {
        calc,
        detectedPouch: detected,
        useGuzzlingPouch: resolvedUsePouch,
        guzzlingLevel: resolvedLevel,
        pouchIsOverridden: Boolean(override),
    };
}

function fmtDungeonQty(value) {
    const num = Number(value);
    if (!Number.isFinite(num)) return "-";
    return Number(num.toFixed(2)).toString();
}

function renderSimulationOverview(simResult, playerToDisplay, summary, dungeonView, perDayLabel = "/日") {
    const container = typeof document !== "undefined" ? document.getElementById("simulationResultOverview") : null;
    if (!container) return null;
    const metrics = computePlayerOverviewMetrics(simResult, playerToDisplay);
    if (!metrics) {
        container.classList.add("d-none");
        container.replaceChildren();
        return null;
    }

    container.classList.remove("d-none");
    container.replaceChildren();

    const hero = document.createElement("div");
    hero.className = "sim-overview-hero";

    // Row 1: Big bold daily profit hero box(es)
    const profitGrid = document.createElement("div");
    profitGrid.className = "sim-profit-grid";

    const buildProfitBox = (label, value, subText, { isDungeon = false, title = "", altText = "" } = {}) => {
        const box = document.createElement("div");
        box.className = "sim-profit-box";
        const lbl = document.createElement("div");
        lbl.className = "sim-profit-label";
        lbl.textContent = label;
        const big = document.createElement("div");
        big.className = `sim-profit-big${isDungeon ? " is-dungeon" : ""} ${value >= 0 ? "text-success" : "text-danger"}`;
        const info = formatSmart(value);
        big.textContent = `${value > 0 ? "+" : ""}${info.text}`;
        if (title || info.full) big.title = title || info.full;
        const sub = document.createElement("div");
        sub.className = "sim-profit-sub";
        sub.textContent = subText;
        box.append(lbl, big, sub);
        if (altText) {
            const alt = document.createElement("div");
            alt.className = "sim-profit-alt";
            alt.innerHTML = altText;
            box.appendChild(alt);
        }
        return box;
    };

    const buildKpiCard = (label, valueText, { cls = "", title = "" } = {}) => {
        const card = document.createElement("div");
        card.className = "sim-kpi-card";
        const lbl = document.createElement("div");
        lbl.className = "sim-kpi-label";
        lbl.textContent = label;
        const val = document.createElement("div");
        val.className = `sim-kpi-value ${cls}`.trim();
        val.textContent = valueText;
        if (title) val.title = title;
        card.append(lbl, val);
        return card;
    };

    if (metrics.isDungeon && dungeonView?.calc) {
        const calc = dungeonView.calc;
        const cons = calc.matrix.materials.ask_bid;
        const opt = calc.matrix.materials.bid_ask;
        profitGrid.appendChild(
            buildProfitBox(
                `制作钥匙 · 左买右卖 日利`,
                cons.dailyProfit,
                `每车 ${formatSmart(cons.profitPerRun).text} · 总成本 ${formatSmart(cons.totalCost).text}${perDayLabel}`,
                { isDungeon: true }
            )
        );
        profitGrid.appendChild(
            buildProfitBox(
                `制作钥匙 · 右买左卖 日利`,
                opt.dailyProfit,
                `每车 ${formatSmart(opt.profitPerRun).text} · 总成本 ${formatSmart(opt.totalCost).text}${perDayLabel}`,
                { isDungeon: true }
            )
        );
        profitGrid.classList.add("has-two");
    } else if (!metrics.isDungeon) {
        const profitVal = Number(summary?.dailyNoRngAfterTaxProfit) || 0;
        const preTaxVal = Number(summary?.dailyNoRngProfit) || 0;
        const expVal = Number(summary?.dailyExpenses) || 0;
        profitGrid.appendChild(
            buildProfitBox(
                `税后日利`,
                profitVal,
                `税前 ${formatSmart(preTaxVal).text} · 吃喝 ${formatSmart(expVal).text}${perDayLabel} · 已模拟 ${metrics.hoursSimulated.toFixed(1)}h`
            )
        );
    }
    if (metrics.isDungeon) {
        // Dungeon-only stats sit next to the profit hero.
        const side = document.createElement("div");
        side.className = "sim-dungeon-side";
        side.appendChild(buildKpiCard("平均完成时间", metrics.avgClearMinutes > 0 ? `${metrics.avgClearMinutes.toFixed(1)} 分/车` : "-"));
        side.appendChild(buildKpiCard("团灭次数", `${metrics.wipes} 次`, { cls: metrics.wipes > 0 ? "text-danger" : "text-success" }));
        profitGrid.appendChild(side);
        if (profitGrid.children.length > 1) profitGrid.classList.add("has-side");
    }
    hero.appendChild(profitGrid);

    // Row 2: Player-first KPI grid (always 5 cards)
    const kpiGrid = document.createElement("div");
    kpiGrid.className = "sim-kpi-grid";
    const addKpi = (label, valueText, opts = {}) => {
        kpiGrid.appendChild(buildKpiCard(label, valueText, opts));
    };

    if (metrics.isDungeon) {
        addKpi("EPH（轮/时）", `${metrics.eph.toFixed(2)}`, { title: `约 ${(metrics.eph * 24).toFixed(1)} 轮/日` });
    } else {
        addKpi("EPH", `${metrics.eph.toFixed(1)} /h`);
    }
    {
        // Experience per skill (e.g. defense charm → 防御 + 魔法 shown separately)
        const card = buildKpiCard("经验 / 时", "");
        const valEl = card.querySelector(".sim-kpi-value");
        valEl.title = `合计 ${formatSmart(metrics.xpPerHour).full || formatSmart(metrics.xpPerHour).text}`;
        if (!metrics.xpBySkill.length) {
            valEl.textContent = "-";
        } else {
            for (const { label, perHour } of metrics.xpBySkill) {
                const line = document.createElement("div");
                line.className = "sim-kpi-xp-line";
                const name = document.createElement("span");
                name.className = "sim-kpi-xp-name";
                name.textContent = label;
                const num = document.createElement("span");
                num.textContent = formatSmart(perHour).text;
                line.append(name, num);
                valEl.appendChild(line);
            }
        }
        kpiGrid.appendChild(card);
    }
    addKpi("DPS", formatSmart(metrics.dps).text, { title: formatSmart(metrics.dps).full });
    addKpi(
        "平均每小时死亡",
        metrics.deathsPerHour.toFixed(2),
        { cls: metrics.deaths > 0 ? "text-danger" : "text-success", title: `共死亡 ${metrics.deaths} 次` }
    );
    addKpi(
        "是否缺蓝",
        metrics.ranOutOfMana
            ? (metrics.outOfManaRatio > 0 ? `缺蓝 ${metrics.outOfManaRatio.toFixed(1)}%` : "缺蓝")
            : "不缺蓝",
        { cls: metrics.ranOutOfMana ? "text-warning" : "text-success" }
    );

    hero.appendChild(kpiGrid);
    container.appendChild(hero);
    return metrics;
}

function renderDungeonProfitPanel(simResult, playerToDisplay, options = {}) {
    const container = typeof document !== "undefined" ? document.getElementById("dungeonProfitSummary") : null;
    if (!container) return null;
    const view = computeDungeonProfitView(simResult, playerToDisplay, options);
    if (!view) {
        container.classList.add("d-none");
        container.replaceChildren();
        return null;
    }

    const { calc, detectedPouch, useGuzzlingPouch, guzzlingLevel, pouchIsOverridden } = view;
    const rerender = () => {
        const nextView = renderDungeonProfitPanel(simResult, playerToDisplay, options);
        if (options.onStateChange) options.onStateChange(nextView);
    };
    container.classList.remove("d-none");
    container.replaceChildren();

    const card = document.createElement("div");
    card.className = "profit-summary-card";

    // Compact live context bar + expand/collapse button
    const header = document.createElement("div");
    header.className = "d-flex flex-wrap align-items-center justify-content-between gap-2 mb-2";
    const badges = document.createElement("div");
    badges.className = "d-flex flex-wrap gap-1 small align-items-center";
    const addBadge = (text, cls = "bg-secondary") => {
        const span = document.createElement("span");
        span.className = `badge ${cls}`;
        span.textContent = text;
        badges.appendChild(span);
    };
    addBadge(`${calc.partySize}人`, "bg-secondary");
    addBadge(`掉落 +${(calc.combatDropQuantity * 100).toFixed(1)}%`, "bg-secondary");
    addBadge(
        `吃喝/日 左买${formatSmart(calc.dailyConsumablesCostBySide.ask).text} · 右买${formatSmart(calc.dailyConsumablesCostBySide.bid).text}`,
        "bg-info text-dark"
    );
    const pouchLabel = detectedPouch.equipped ? `暴饮 +${detectedPouch.level}` : "无暴饮";
    addBadge(
        pouchIsOverridden ? `${pouchLabel}→手动${useGuzzlingPouch ? `+${guzzlingLevel}` : "关"}` : `${pouchLabel}(自动)`,
        "bg-dark border"
    );
    header.appendChild(badges);

    const expandBtn = document.createElement("button");
    expandBtn.type = "button";
    expandBtn.className = "btn btn-outline-primary btn-sm py-0 px-2";
    expandBtn.textContent = dungeonPanelState.expanded
        ? "收起其他定价与设置 ▴"
        : "展开全部 4 种定价 / 购买钥匙 / 设置 ▾";
    expandBtn.addEventListener("click", () => {
        dungeonPanelState.expanded = !dungeonPanelState.expanded;
        rerender();
    });
    header.appendChild(expandBtn);
    card.appendChild(header);

    // Controls (shown only when expanded)
    if (dungeonPanelState.expanded) {
        const controls = document.createElement("div");
        controls.className = "d-flex flex-wrap align-items-center gap-2 mb-2 small";

        const modeGroup = document.createElement("div");
        modeGroup.className = "btn-group btn-group-sm";
        const modeOptions = [
            { id: "all", label: "全部4种" },
            ...DUNGEON_PRICE_MODES.map((m) => ({ id: m.id, label: m.label })),
        ];
        for (const opt of modeOptions) {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = dungeonPanelState.priceMode === opt.id ? "btn btn-primary" : "btn btn-outline-secondary";
            btn.textContent = opt.label;
            btn.addEventListener("click", () => {
                dungeonPanelState.priceMode = opt.id;
                rerender();
            });
            modeGroup.appendChild(btn);
        }
        controls.appendChild(modeGroup);

        const srcSelect = document.createElement("select");
        srcSelect.className = "form-select form-select-sm w-auto";
        for (const [val, text] of [["all", "制作+购买钥匙"], ["materials", "仅制作钥匙"], ["market", "仅购买钥匙"]]) {
            const opt = document.createElement("option");
            opt.value = val;
            opt.textContent = text;
            if (dungeonPanelState.keySource === val) opt.selected = true;
            srcSelect.appendChild(opt);
        }
        srcSelect.addEventListener("change", () => {
            dungeonPanelState.keySource = srcSelect.value;
            rerender();
        });
        controls.appendChild(srcSelect);

        const makeCheck = (labelText, checked, onChange) => {
            const lbl = document.createElement("label");
            lbl.className = "form-check-label d-inline-flex align-items-center gap-1";
            const inp = document.createElement("input");
            inp.type = "checkbox";
            inp.className = "form-check-input m-0";
            inp.checked = Boolean(checked);
            inp.addEventListener("change", () => onChange(inp.checked));
            const txt = document.createElement("span");
            txt.textContent = labelText;
            lbl.append(inp, txt);
            return lbl;
        };
        controls.appendChild(makeCheck("扣税(4%/18%)", dungeonPanelState.applyMarketTax, (v) => {
            dungeonPanelState.applyMarketTax = v;
            rerender();
        }));
        controls.appendChild(makeCheck("工匠茶", dungeonPanelState.useArtisanTea, (v) => {
            dungeonPanelState.useArtisanTea = v;
            rerender();
        }));
        controls.appendChild(makeCheck("暴饮之囊", useGuzzlingPouch, (v) => {
            dungeonPanelState.pouchOverrides.set(playerToDisplay, { enabled: v, level: guzzlingLevel });
            rerender();
        }));

        const lvInput = document.createElement("input");
        lvInput.type = "number";
        lvInput.min = "0";
        lvInput.max = "20";
        lvInput.step = "1";
        lvInput.value = String(guzzlingLevel);
        lvInput.className = "form-control form-control-sm text-end";
        lvInput.style.width = "58px";
        lvInput.title = "暴饮之囊强化等级（默认自动读取当前角色装备）";
        lvInput.addEventListener("change", () => {
            const next = Math.max(0, Math.min(20, Math.trunc(Number(lvInput.value) || 0)));
            dungeonPanelState.pouchOverrides.set(playerToDisplay, { enabled: useGuzzlingPouch, level: next });
            rerender();
        });
        controls.appendChild(lvInput);

        if (pouchIsOverridden) {
            const resetBtn = document.createElement("button");
            resetBtn.type = "button";
            resetBtn.className = "btn btn-link btn-sm p-0 text-decoration-none";
            resetBtn.textContent = "还原自动";
            resetBtn.addEventListener("click", () => {
                dungeonPanelState.pouchOverrides.delete(playerToDisplay);
                rerender();
            });
            controls.appendChild(resetBtn);
        }

        controls.appendChild(makeCheck("去披风", dungeonPanelState.excludeBackEquipmentValue, (v) => {
            dungeonPanelState.excludeBackEquipmentValue = v;
            rerender();
        }));
        controls.appendChild(makeCheck("去牛铃", dungeonPanelState.excludeCowbellValue, (v) => {
            dungeonPanelState.excludeCowbellValue = v;
            rerender();
        }));
        card.appendChild(controls);
    }

    // Columns: compact default = 制作钥匙 左买右卖 & 右买左卖
    let cols;
    let sources;
    let modes;
    if (!dungeonPanelState.expanded) {
        sources = ["materials"];
        modes = DUNGEON_PRICE_MODES.filter((m) => m.id === "ask_bid" || m.id === "bid_ask");
        cols = modes.map((mode) => ({ src: "materials", mode }));
    } else {
        sources = dungeonPanelState.keySource === "all" ? ["materials", "market"] : [dungeonPanelState.keySource];
        modes = dungeonPanelState.priceMode === "all"
            ? DUNGEON_PRICE_MODES
            : DUNGEON_PRICE_MODES.filter((m) => m.id === dungeonPanelState.priceMode);
        cols = [];
        for (const src of sources) {
            for (const mode of modes) cols.push({ src, mode });
        }
    }

    const wrap = document.createElement("div");
    wrap.className = "table-responsive";
    const table = document.createElement("table");
    table.className = "table table-sm table-bordered mb-0 small align-middle text-nowrap";
    const thead = document.createElement("thead");
    const trTop = document.createElement("tr");
    const thName = document.createElement("th");
    thName.rowSpan = 2;
    thName.textContent = "项目";
    const thQty = document.createElement("th");
    thQty.rowSpan = 2;
    thQty.className = "text-center";
    thQty.textContent = "数量";
    trTop.append(thName, thQty);
    for (const src of sources) {
        const th = document.createElement("th");
        th.colSpan = modes.length;
        th.className = "text-center";
        th.textContent = KEY_SOURCE_LABELS[src];
        trTop.appendChild(th);
    }
    const trSub = document.createElement("tr");
    for (const col of cols) {
        const th = document.createElement("th");
        th.className = "text-end";
        th.textContent = col.mode.label;
        trSub.appendChild(th);
    }
    thead.append(trTop, trSub);

    const tbody = document.createElement("tbody");
    const addSection = (titleText, labelFn) => {
        const tr = document.createElement("tr");
        tr.className = "table-secondary";
        const td = document.createElement("td");
        td.colSpan = 2;
        td.className = "fw-bold";
        td.textContent = titleText;
        tr.appendChild(td);
        for (const col of cols) {
            const c = document.createElement("td");
            c.className = "text-end text-muted";
            c.textContent = labelFn(col.mode);
            tr.appendChild(c);
        }
        tbody.appendChild(tr);
    };
    const addRow = (label, qtyText, valFn, { cls = "text-danger", bold = false } = {}) => {
        const tr = document.createElement("tr");
        if (bold) tr.className = "fw-bold";
        const tdLabel = document.createElement("td");
        tdLabel.textContent = label;
        const tdQty = document.createElement("td");
        tdQty.className = "text-center";
        tdQty.textContent = qtyText;
        tr.append(tdLabel, tdQty);
        for (const col of cols) {
            const entry = calc.matrix[col.src][col.mode.id];
            const val = valFn(entry);
            const info = formatSmart(val);
            const td = document.createElement("td");
            td.className = `text-end ${typeof cls === "function" ? cls(val) : cls}`;
            td.textContent = info.text;
            td.title = info.full;
            tr.appendChild(td);
        }
        tbody.appendChild(tr);
    };

    const totalOpenQty = calc.openingKeys.reduce((acc, k) => acc + k.quantity, 0);
    const totalDirectQty = calc.directRewards.reduce((acc, d) => acc + d.quantity, 0);
    const gainCls = (v) => (v >= 0 ? "text-success" : "text-danger");

    if (!dungeonPanelState.expanded) {
        addRow("每日总成本", "-", (e) => e.totalCost, { cls: "text-danger" });
        addRow("每日普通宝箱产出", fmtDungeonQty(calc.normalQuantity), (e) => e.grossNormalRevenue, { cls: "text-success" });
        addRow("每日精炼宝箱产出", fmtDungeonQty(calc.refinementQuantity), (e) => e.grossRefinementRevenue, { cls: "text-success" });
        addRow("每车期望收益", "-", (e) => e.profitPerRun, { cls: gainCls, bold: true });
        addRow("每日期望收益", "-", (e) => e.dailyProfit, { cls: gainCls, bold: true });
    } else {
        addSection("材料成本", (m) => m.buyLabel);
        addRow("门票单位成本", "-", (e) => e.ticketUnitCost);
        addRow("开箱钥匙单位成本", "-", (e) => e.openingKeyUnitCost);
        addRow("每日门票成本", fmtDungeonQty(calc.ticketQuantity), (e) => e.ticketCost);
        addRow("每日宝箱钥匙成本", fmtDungeonQty(totalOpenQty), (e) => e.openingCost);
        addRow("每日吃喝成本（当前角色）", "-", (e) => e.dailyConsumablesCost);
        addRow("每日总成本", "-", (e) => e.totalCost, { cls: "", bold: true });

        addSection("预期产出（产出为税前报价，收益按勾选扣税）", (m) => m.sellLabel);
        addRow("单个普通宝箱收益", "-", (e) => e.normalChestUnitProfit, { cls: gainCls });
        addRow("每日普通宝箱产出", fmtDungeonQty(calc.normalQuantity), (e) => e.grossNormalRevenue, { cls: "text-success" });
        addRow("单个精炼宝箱收益", "-", (e) => e.refinementChestUnitProfit, { cls: gainCls });
        addRow("每日精炼宝箱产出", fmtDungeonQty(calc.refinementQuantity), (e) => e.grossRefinementRevenue, { cls: "text-success" });
        addRow("每日通关掉落产出", fmtDungeonQty(totalDirectQty), (e) => e.grossDirectRevenue, { cls: "text-success" });
        addRow("每车期望收益", "-", (e) => e.profitPerRun, { cls: gainCls, bold: true });
        addRow("每日期望收益", "-", (e) => e.dailyProfit, { cls: gainCls, bold: true });
    }

    table.append(thead, tbody);
    wrap.appendChild(table);
    card.appendChild(wrap);

    if (dungeonPanelState.expanded && Array.isArray(calc.tokenValuations) && calc.tokenValuations.length > 0) {
        const getName = options.getItemName || ((h) => h);
        const tokenBar = document.createElement("div");
        tokenBar.className = "form-text mt-1 mb-0";
        const sourceLabel =
            calc.tokenShopSource === "live_cache"
                ? "实时游戏商店"
                : calc.tokenShopSource === "explicit"
                ? "指定商店表"
                : "内置旧表（建议更新桥接脚本并刷新游戏同步最新商店）";
        const parts = calc.tokenValuations.map((tv) => {
            const name = getName(tv.tokenHrid);
            const qty = fmtDungeonQty(tv.quantity);
            const askTxt = tv.pretaxAsk
                ? `左卖${formatSmart(tv.pretaxAsk.unitValue).text}(兑${getName(tv.pretaxAsk.itemHrid)})`
                : "左卖-";
            const bidTxt = tv.pretaxBid
                ? `右卖${formatSmart(tv.pretaxBid.unitValue).text}(兑${getName(tv.pretaxBid.itemHrid)})`
                : "右卖-";
            return `${name} ×${qty}/日：${askTxt} · ${bidTxt}`;
        });
        tokenBar.textContent = `代币估值（最高性价比，${sourceLabel}）：${parts.join("；")}`;
        card.appendChild(tokenBar);
    }

    if (calc.missingPrices.length > 0) {
        const warn = document.createElement("div");
        warn.className = "form-text text-warning mt-1 mb-0";
        const getName = options.getItemName || ((h) => h);
        const names = calc.missingPrices.slice(0, 8).map(getName).join("、");
        const suffix = calc.missingPrices.length > 8 ? ` 等 ${calc.missingPrices.length} 项` : "";
        warn.textContent = `缺失市场价（暂按 0 估值）：${names}${suffix}，可点击「获取价格」后自动刷新。`;
        card.appendChild(warn);
    }

    container.appendChild(card);
    return view;
}

export function updateProfitDisplay(simResult, playerToDisplay, {
    getItemName,
    getPerDayLabel = () => "/日",
    getPlayerGuzzlingPouchInfo,
} = {}) {
    if (typeof document === "undefined") return null;

    const dropSetting = getSelectedPriceMode("selectPrices_drops", "bid");
    const consumableSetting = getSelectedPriceMode("selectPrices_consumables", "ask");
    const summary = computeProfitSummary(simResult, playerToDisplay, {
        dropSetting,
        consumableSetting,
    });

    if (typeof window !== "undefined") {
        window.noRngRevenue = summary.noRngRevenue;
        window.noRngRevenueAfterTax = summary.noRngAfterTaxRevenue;
        window.expenses = summary.expenses;
        window.noRngProfit = summary.noRngProfit;
        window.noRngAfterTaxProfit = summary.noRngAfterTaxProfit;
    }

    const perDayLabel = getPerDayLabel();
    const mappings = [
        ["noRngRevenuePreview", summary.noRngRevenue],
        ["noRngRevenueSpan", summary.noRngRevenue],
        ["expensesPreview", summary.expenses],
        ["expensesSpan", summary.expenses],
        ["noRngProfitPreview", summary.noRngProfit],
        ["noRngProfitSpan", summary.noRngProfit],
        ["noRngAfterTaxProfitPreview", summary.noRngAfterTaxProfit],
        ["noRngAfterTaxProfitSpan", summary.noRngAfterTaxProfit],
    ];

    for (const [id, value] of mappings) {
        const el = document.getElementById(id);
        if (!el) continue;
        const formatted = formatMetricWithDaily(value, summary.hoursSimulated, perDayLabel);
        el.textContent = formatted.text;
        el.title = formatted.title;
    }

    const dailyTargets = [
        ["dailyNoRngRevenuePreview", summary.dailyNoRngRevenue],
        ["dailyExpensesPreview", summary.dailyExpenses],
        ["dailyNoRngProfitPreview", summary.dailyNoRngProfit],
        ["dailyNoRngAfterTaxProfitPreview", summary.dailyNoRngAfterTaxProfit],
    ];
    for (const [id, val] of dailyTargets) {
        const el = document.getElementById(id);
        if (!el) continue;
        const info = formatSmart(val);
        el.textContent = info.text;
        el.title = info.full;
    }

    const handlePriceEdit = (itemHrid, nextPrice) => {
        setManualPriceOverride(itemHrid, nextPrice);
    };
    renderEditableTable("noRngRevenueTable", summary.dropLines, getItemName, handlePriceEdit);
    renderEditableTable("expensesTable", summary.expenseLines, getItemName, handlePriceEdit);

    const dungeonView = renderDungeonProfitPanel(simResult, playerToDisplay, {
        getItemName,
        getPlayerGuzzlingPouchInfo,
        onStateChange: (nextView) => renderSimulationOverview(simResult, playerToDisplay, summary, nextView, perDayLabel),
    });
    renderSimulationOverview(simResult, playerToDisplay, summary, dungeonView, perDayLabel);

    return summary;
}
