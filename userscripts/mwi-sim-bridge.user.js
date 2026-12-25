// ==UserScript==
// @name         MWI Combat Simulator Bridge (c1 Enhanced)
// @name:zh-CN   MWI 战斗模拟器桥接脚本 (c1 增强版)
// @namespace    https://github.com/c12597259/MWICombatSimulatorTest
// @version      1.0.0
// @description  Read-only bridge that captures current MWI character/party/shrine data (including MWITools cache) and exposes it to the simulator's built-in import button.
// @description:zh-CN 只读捕获游戏当前角色/队伍/战斗神龛数据（并兼容 MWITools 缓存），供本战斗模拟器“插件导入当前数据”按钮一键导入。
// @match        https://www.milkywayidle.com/*
// @match        https://test.milkywayidle.com/*
// @match        https://www.milkywayidlecn.com/*
// @match        https://milkywayidlecn.com/*
// @match        http://localhost:9000/*
// @match        http://127.0.0.1:9000/*
// @run-at       document-start
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        unsafeWindow
// ==/UserScript==

(function () {
    "use strict";

    const KEYS = {
        CHAR: "mwi_sim_bridge_char_v1",
        PROFILES: "mwi_sim_bridge_profiles_v1",
        SHRINES: "mwi_sim_bridge_shrines_v1",
        BATTLE: "mwi_sim_bridge_battle_v1",
    };

    const host = location.hostname;
    const isGameHost = host.includes("milkywayidle");

    function readJson(key, fallback) {
        try {
            const raw = GM_getValue(key, null);
            if (!raw) return fallback;
            return typeof raw === "string" ? JSON.parse(raw) : raw;
        } catch {
            return fallback;
        }
    }

    function writeJson(key, value) {
        try {
            GM_setValue(key, JSON.stringify(value));
        } catch {
            // ignore storage errors
        }
    }

    function extractCombatShrines(obj) {
        const out = {};
        const visit = (node, depth) => {
            if (!node || typeof node !== "object" || depth > 5) return;
            if (Array.isArray(node)) {
                for (const entry of node) {
                    if (entry && typeof entry === "object" && typeof entry.hrid === "string") {
                        if (/\/guild_buffs\/.+_combat$/.test(entry.hrid)) {
                            const lv = Number(entry.level ?? entry.activeLevel ?? entry.currentLevel ?? 0);
                            if (Number.isFinite(lv)) out[entry.hrid] = lv;
                        }
                    } else {
                        visit(entry, depth + 1);
                    }
                }
                return;
            }
            for (const [k, v] of Object.entries(node)) {
                if (/^\/guild_buffs\/.+_combat$/.test(k)) {
                    const lv = Number(v);
                    if (Number.isFinite(lv)) out[k] = lv;
                } else if (v && typeof v === "object") {
                    visit(v, depth + 1);
                }
            }
        };
        visit(obj, 0);
        return out;
    }

    if (isGameHost) {
        const origParse = JSON.parse;
        JSON.parse = function (...args) {
            const result = origParse.apply(this, args);
            try {
                if (result && typeof result === "object") {
                    if (result.type === "init_character_data" && result.character) {
                        writeJson(KEYS.CHAR, result);
                    } else if (result.type === "profile_shared" && result.profile?.character?.id) {
                        const profiles = readJson(KEYS.PROFILES, {});
                        profiles[String(result.profile.character.id)] = result.profile;
                        writeJson(KEYS.PROFILES, profiles);
                    } else if (result.type === "new_battle" && result.actionHrid) {
                        writeJson(KEYS.BATTLE, {
                            zone: result.actionHrid,
                            difficultyTier: Number(result.difficultyTier ?? 0),
                            isZoneDungeon: Boolean(result.isDungeon || result.battle?.dungeonInfo),
                            players: Array.isArray(result.players) ? result.players.map((p) => p.name).filter(Boolean) : [],
                            updatedAt: Date.now(),
                        });
                    }
                    const shrines = extractCombatShrines(result);
                    if (Object.keys(shrines).length > 0) {
                        const prev = readJson(KEYS.SHRINES, {});
                        writeJson(KEYS.SHRINES, { ...prev, ...shrines });
                    }
                }
            } catch {
                // strictly read-only, never disrupt game
            }
            return result;
        };
        return;
    }

    // Simulator side: build group export from either our captured state or existing MWITools keys.
    function buildPayload() {
        const charData = readJson("init_character_data", null) || readJson(KEYS.CHAR, null);
        const shrines = readJson(KEYS.SHRINES, {});
        const mwitoolsShrines = readJson("MWITools_simulator_guild_buffs_v1", null);
        const battle = readJson(KEYS.BATTLE, null);

        if (!charData?.character) {
            return null;
        }

        const character = charData.character;
        const skillMap = {};
        for (const s of charData.characterSkills || []) {
            if (s.skillHrid?.startsWith("/skills/")) {
                skillMap[`${s.skillHrid.slice(8)}Level`] = s.level;
            }
        }
        const equipment = (charData.characterItems || [])
            .filter((item) => item.itemLocationHrid && item.itemLocationHrid !== "/item_locations/inventory")
            .map((item) => ({
                itemLocationHrid: item.itemLocationHrid,
                itemHrid: item.itemHrid,
                enhancementLevel: item.enhancementLevel ?? 0,
            }));
        const houseRooms = {};
        for (const [hrid, room] of Object.entries(charData.characterHouseRoomMap || {})) {
            houseRooms[hrid] = room?.level ?? 0;
        }
        const abilities = (charData.characterAbilities || [])
            .filter((a) => (a.slotNumber ?? 0) > 0)
            .sort((a, b) => a.slotNumber - b.slotNumber)
            .map((a) => ({ abilityHrid: a.abilityHrid, level: a.level }));
        const combatBuffs = mwitoolsShrines?.guildBuffs || shrines || {};

        const slot1 = {
            characterName: character.name || "Player 1",
            player: { ...skillMap, equipment },
            abilities,
            houseRooms,
            food: charData.actionTypeFoodSlotsMap || { "/action_types/combat": [] },
            drinks: charData.actionTypeDrinkSlotsMap || { "/action_types/combat": [] },
            triggerMap: charData.combatTriggerMap || {},
            talismans: charData.characterTalismans || [],
            guildBuffs: combatBuffs,
            zone: battle?.zone || "/actions/combat/smelly_planet",
            simulationTime: 24,
        };

        return {
            exportObj: { 1: JSON.stringify(slot1) },
            playerIDs: [character.name || "Player 1", "Player 2", "Player 3", "Player 4", "Player 5"],
            importedPlayerPositions: [true, false, false, false, false],
            zone: battle?.zone || "",
            difficultyTier: battle?.difficultyTier ?? 0,
            isZoneDungeon: Boolean(battle?.isZoneDungeon),
            isParty: false,
            simulationTime: 24,
        };
    }

    const target = typeof unsafeWindow !== "undefined" ? unsafeWindow : window;
    target.__MWI_SIM_BRIDGE__ = {
        version: "1.0.0",
        getPayload: () => buildPayload(),
    };
    window.dispatchEvent(new CustomEvent("mwi-sim-bridge-ready"));
})();
