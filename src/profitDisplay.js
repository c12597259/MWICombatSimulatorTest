import { calcExpectedDropMap } from "./expectedDrops.js";
import {
    getTaxFactor,
    resolveItemPrice,
    setManualPriceOverride,
} from "./marketPrices.js";

const ONE_HOUR = 3600 * 1e9;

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

export function updateProfitDisplay(simResult, playerToDisplay, {
    getItemName,
    getPerDayLabel = () => "/日",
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

    return summary;
}
