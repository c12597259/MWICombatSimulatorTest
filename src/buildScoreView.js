import { calculatePlayerBuildScore, formatScoreValue } from "./buildScore.js";

const SLOTS = ["1", "2", "3", "4", "5"];

function extractRawName(tabEl) {
    if (!tabEl) return "";
    const nameSpan = tabEl.querySelector(".player-tab-name");
    if (nameSpan) {
        return (nameSpan.textContent || "").trim();
    }
    // Clone without score badge so MWITools textContent overwrites or manual edits read cleanly.
    const clone = tabEl.cloneNode(true);
    clone.querySelectorAll(".player-score-badge").forEach((el) => el.remove());
    return (clone.textContent || "").trim();
}

export function getCleanPlayerTabName(slotOrKey) {
    const slot = String(slotOrKey ?? "").replace(/^player/i, "");
    const tabEl = document.getElementById(`player${slot}-tab`);
    if (!tabEl) return `Player ${slot}`;
    return extractRawName(tabEl) || tabEl.dataset.playerName || `Player ${slot}`;
}

export function createBuildScoreView({
    getPlayerDataMap,
    getActiveSlot,
    getMarketLoaded = () => false,
    fairValueFn,
} = {}) {
    const scoresBySlot = {};
    const observers = [];
    let isUpdatingDom = false;

    const bannerEl = document.getElementById("buildScoreBanner");
    const bannerNameEl = document.getElementById("buildScorePlayerName");
    const bannerTotalEl = document.getElementById("buildScoreTotal");
    const bannerHouseEl = document.getElementById("buildScoreHouse");
    const bannerAbilityEl = document.getElementById("buildScoreAbility");
    const bannerEquipEl = document.getElementById("buildScoreEquipment");
    const bannerShrineEl = document.getElementById("buildScoreShrine");

    function renderTab(slot) {
        const tabEl = document.getElementById(`player${slot}-tab`);
        if (!tabEl) return;

        const name = extractRawName(tabEl) || tabEl.dataset.playerName || `Player ${slot}`;
        tabEl.dataset.playerName = name;

        const score = scoresBySlot[slot];
        const showBadge = Boolean(score?.hasData && getMarketLoaded());

        isUpdatingDom = true;
        try {
            const nameSpan = document.createElement("span");
            nameSpan.className = "player-tab-name";
            nameSpan.textContent = name;

            if (showBadge) {
                const badge = document.createElement("span");
                badge.className = "player-score-badge";
                badge.contentEditable = "false";
                badge.textContent = formatScoreValue(score.total);
                tabEl.replaceChildren(nameSpan, badge);
            } else {
                tabEl.replaceChildren(nameSpan);
            }
        } finally {
            isUpdatingDom = false;
        }
    }

    function renderBanner() {
        if (!bannerEl) return;
        const activeSlot = String(getActiveSlot?.() || "1");
        const score = scoresBySlot[activeSlot];
        const hasPrices = getMarketLoaded();
        if (!score?.hasData || !hasPrices) {
            bannerEl.classList.add("d-none");
            return;
        }
        bannerEl.classList.remove("d-none");
        if (bannerNameEl) bannerNameEl.textContent = getCleanPlayerTabName(activeSlot);
        if (bannerTotalEl) bannerTotalEl.textContent = formatScoreValue(score.total);
        if (bannerHouseEl) bannerHouseEl.textContent = formatScoreValue(score.house);
        if (bannerAbilityEl) bannerAbilityEl.textContent = formatScoreValue(score.ability);
        if (bannerEquipEl) bannerEquipEl.textContent = formatScoreValue(score.equipment);
        if (bannerShrineEl) bannerShrineEl.textContent = formatScoreValue(score.shrine);
    }

    function applyScoreData(slot, parsed) {
        if (parsed?.characterName && typeof parsed.characterName === "string") {
            const tabEl = document.getElementById(`player${slot}-tab`);
            if (tabEl) {
                const trimmed = parsed.characterName.trim();
                if (trimmed) tabEl.dataset.playerName = trimmed;
            }
        }
        scoresBySlot[slot] = calculatePlayerBuildScore(parsed, {
            ...(fairValueFn ? { fairValueFn } : {}),
        });
        renderTab(slot);
    }

    function recalculateSlot(slot) {
        const map = getPlayerDataMap?.() || {};
        const raw = map[slot];
        let parsed = null;
        if (typeof raw === "string" && raw.trim()) {
            try {
                parsed = JSON.parse(raw);
            } catch {
                parsed = null;
            }
        } else if (raw && typeof raw === "object") {
            parsed = raw;
        }
        applyScoreData(slot, parsed);
    }

    function refreshAll() {
        for (const slot of SLOTS) {
            recalculateSlot(slot);
        }
        renderBanner();
    }

    function attachObservers() {
        for (const slot of SLOTS) {
            const tabEl = document.getElementById(`player${slot}-tab`);
            if (!tabEl) continue;
            if (!tabEl.dataset.playerName) {
                tabEl.dataset.playerName = extractRawName(tabEl) || `Player ${slot}`;
            }

            // Protect badge against MWITools overwriting `a#playerN-tab.textContent`.
            const observer = new MutationObserver(() => {
                if (isUpdatingDom) return;
                // Do not fight the user while actively typing in contenteditable mode.
                if (document.activeElement === tabEl) return;
                const incomingName = extractRawName(tabEl);
                if (incomingName && incomingName !== tabEl.dataset.playerName) {
                    tabEl.dataset.playerName = incomingName;
                }
                const hasBadge = Boolean(tabEl.querySelector(".player-score-badge"));
                const shouldHaveBadge = Boolean(scoresBySlot[slot]?.hasData && getMarketLoaded());
                if (!tabEl.querySelector(".player-tab-name") || hasBadge !== shouldHaveBadge) {
                    renderTab(slot);
                    if (String(getActiveSlot?.()) === slot) {
                        renderBanner();
                    }
                }
            });
            observer.observe(tabEl, { childList: true, characterData: true, subtree: true });
            observers.push(observer);

            tabEl.addEventListener("blur", () => {
                const edited = extractRawName(tabEl);
                tabEl.dataset.playerName = edited || `Player ${slot}`;
                renderTab(slot);
                if (String(getActiveSlot?.()) === slot) {
                    renderBanner();
                }
            });
        }
    }

    attachObservers();

    return {
        refreshAll,
        refreshSlot: (slot) => {
            recalculateSlot(String(slot));
            renderBanner();
        },
        refreshSlotFromData: (slot, parsedData) => {
            applyScoreData(String(slot), parsedData);
            renderBanner();
        },
        renderBanner,
        getScore: (slot) => scoresBySlot[String(slot)] || null,
        destroy: () => observers.forEach((o) => o.disconnect()),
    };
}
