export const GUILD_COMBAT_SHRINE_DETAILS = Object.freeze([
    {
        key: "force",
        buffTypes: ["/buff_types/damage"],
        ratioPerLevel: 0.003,
    },
    {
        key: "tempo",
        buffTypes: ["/buff_types/attack_speed", "/buff_types/cast_speed"],
        ratioPerLevel: 0.004,
    },
    {
        key: "spirit",
        buffTypes: ["/buff_types/max_hitpoints", "/buff_types/max_manapoints"],
        ratioPerLevel: 0.01,
    },
    {
        key: "rarity",
        buffTypes: ["/buff_types/rare_find"],
        ratioPerLevel: 0.015,
    },
    {
        key: "scholar",
        buffTypes: ["/buff_types/wisdom"],
        ratioPerLevel: 0.005,
    },
]);

export const GUILD_COMBAT_SHRINE_DEFAULTS = Object.freeze(
    Object.fromEntries(GUILD_COMBAT_SHRINE_DETAILS.map(({ key }) => [key, 0])),
);

const SHRINE_KEYS = new Set(GUILD_COMBAT_SHRINE_DETAILS.map(({ key }) => key));
const KNOWN_BUFF_TYPES = new Set(
    GUILD_COMBAT_SHRINE_DETAILS.flatMap(({ buffTypes }) => buffTypes),
);

export function normalizeGuildCombatShrineLevel(level) {
    const numericLevel = Number(level);
    if (!Number.isFinite(numericLevel)) {
        return 0;
    }
    return Math.max(0, Math.min(20, Math.floor(numericLevel)));
}

function toShrineEntries(levels) {
    if (!levels || typeof levels !== "object") {
        return [];
    }
    if (Array.isArray(levels)) {
        return levels
            .filter(entry => entry && typeof entry === "object")
            .map((entry, index) => [
                entry.guildBuffHrid ?? entry.hrid ?? entry.shrineHrid ?? String(index),
                entry,
            ]);
    }
    return Object.entries(levels);
}

function findShrineKey(key, entry) {
    if (entry && typeof entry === "object" && entry.isCombat === false) {
        return undefined;
    }
    const rawValues = [key, entry?.guildBuffHrid, entry?.hrid, entry?.shrineHrid];
    const joined = rawValues.map(value => String(value ?? "")).join(" ").toLowerCase();
    if (joined.includes("skilling") || joined.includes("noncombat") || joined.includes("non_combat")) {
        return undefined;
    }
    const aliases = { power: 'force', rhythm: 'tempo', rare: 'rarity' };
    for (const value of rawValues) {
        const name = String(value ?? '').toLowerCase().split('/').pop();
        if (Object.hasOwn(aliases, name)) return aliases[name];
        const stripped = name.replace(/_combat$/, '').replace(/^combat_/, '');
        if (Object.hasOwn(aliases, stripped)) return aliases[stripped];
    }
    return GUILD_COMBAT_SHRINE_DETAILS.find(({ key: shrineKey }) => (
        joined === shrineKey
        || joined.includes(`/${shrineKey}_combat`)
        || joined.includes(`/combat_${shrineKey}`)
        || joined.includes(shrineKey)
    ))?.key;
}

function readShrineLevel(entry) {
    if (entry && typeof entry === "object") {
        return entry.activeLevel
            ?? entry.effectiveLevel
            ?? entry.currentLevel
            ?? entry.guildBuffLevel
            ?? entry.purchasedLevel
            ?? entry.level;
    }
    return entry;
}

export function hasExplicitGuildCombatShrineLevels(levels) {
    return toShrineEntries(levels).some(([key, entry]) => (
        (entry?.isCombat !== false && SHRINE_KEYS.has(key)) || Boolean(findShrineKey(key, entry))
    ));
}

export function normalizeGuildCombatShrineLevels(levels = {}) {
    const normalized = { ...GUILD_COMBAT_SHRINE_DEFAULTS };
    for (const [key, entry] of toShrineEntries(levels)) {
        const shrineKey = (entry?.isCombat !== false && SHRINE_KEYS.has(key))
            ? key
            : findShrineKey(key, entry);
        if (!shrineKey) {
            continue;
        }
        normalized[shrineKey] = normalizeGuildCombatShrineLevel(readShrineLevel(entry));
    }
    return normalized;
}

function resolveRawCharacterGuildBuffLevels(rawBuffs, buildingCaps) {
    if (!hasExplicitGuildCombatShrineLevels(rawBuffs)) {
        return null;
    }
    const levels = normalizeGuildCombatShrineLevels(rawBuffs);
    if (hasExplicitGuildCombatShrineLevels(buildingCaps)) {
        const caps = normalizeGuildCombatShrineLevels(buildingCaps);
        for (const { key } of GUILD_COMBAT_SHRINE_DETAILS) {
            levels[key] = Math.min(levels[key], caps[key]);
        }
    }
    return levels;
}

function inferLevelFromBuff(buff, detail) {
    if (!buff || !detail.buffTypes.includes(buff.typeHrid)) {
        return 0;
    }
    const boost = buff.typeHrid === "/buff_types/cast_speed"
        || buff.typeHrid === "/buff_types/rare_find"
        || buff.typeHrid === "/buff_types/wisdom"
        ? Number(buff.flatBoost)
        : Number(buff.ratioBoost);
    if (!Number.isFinite(boost) || boost <= 0) {
        return 0;
    }
    return normalizeGuildCombatShrineLevel(Math.round(boost / detail.ratioPerLevel));
}

export function inferGuildCombatShrineLevels(guildCombatBuffs = []) {
    const inferred = { ...GUILD_COMBAT_SHRINE_DEFAULTS };
    if (!Array.isArray(guildCombatBuffs)) {
        return inferred;
    }

    for (const detail of GUILD_COMBAT_SHRINE_DETAILS) {
        inferred[detail.key] = guildCombatBuffs.reduce(
            (highestLevel, buff) => Math.max(highestLevel, inferLevelFromBuff(buff, detail)),
            0,
        );
    }
    return inferred;
}

export function resolveGuildCombatShrineLevels(levels, guildCombatBuffs = []) {
    return hasExplicitGuildCombatShrineLevels(levels)
        ? normalizeGuildCombatShrineLevels(levels)
        : inferGuildCombatShrineLevels(guildCombatBuffs);
}

// Importers use several guild shrine layouts across simulators (ours, Metz,
// Szerra/MWITools, azhu949, aiwwb, MWIPrivateSync, legacy guildShrine).
// Our saved levels take precedence, including explicit zeroes after manual edits.
export function resolveImportedGuildCombatShrineLevels(data = {}) {
    const source = data && typeof data === "object" ? data : {};
    const player = source.player && typeof source.player === "object" ? source.player : null;
    const directCandidates = [
        source.guildCombatBuffLevels,
        source.guildShrineLevels,
        source.shrines,
        source.guildBuffs,
        source.guildBuffLevelMap,
        source.guildBuffLevels,
        source.guildBuffLevelDict,
        source.guildBuffMap,
        source.guildBuffDict,
        source.guildShrines,
        source.guildShrine,
        player?.guildCombatBuffLevels,
        player?.guildShrineLevels,
        player?.shrines,
        player?.guildBuffs,
        player?.guildBuffLevelMap,
        player?.guildBuffLevels,
        player?.guildBuffLevelDict,
        player?.guildBuffMap,
        player?.guildBuffDict,
        player?.guildShrines,
        player?.guildShrine,
    ];
    for (const candidate of directCandidates) {
        if (hasExplicitGuildCombatShrineLevels(candidate)) {
            return normalizeGuildCombatShrineLevels(candidate);
        }
    }

    const buildingCaps = source.guildBuildingLevelMap
        ?? source.guildBuildingLevelDict
        ?? player?.guildBuildingLevelMap
        ?? player?.guildBuildingLevelDict;
    const rawCharacterCandidates = [
        source.characterGuildBuffMap,
        source.characterGuildBuffDict,
        source.characterGuildBuffs,
        source.characterGuildBuffLevelMap,
        source.characterGuildBuffLevelDict,
        player?.characterGuildBuffMap,
        player?.characterGuildBuffDict,
        player?.characterGuildBuffs,
        player?.characterGuildBuffLevelMap,
        player?.characterGuildBuffLevelDict,
    ];
    for (const candidate of rawCharacterCandidates) {
        const resolved = resolveRawCharacterGuildBuffLevels(candidate, buildingCaps);
        if (resolved) {
            return resolved;
        }
    }

    return inferGuildCombatShrineLevels(source.guildCombatBuffs ?? player?.guildCombatBuffs);
}

// Inactive slots may still contain the original importer's shrine fields.
// Preserve the team format (one JSON string per slot) without switching tabs.
export function teamWithShrineLevels(players) {
    const team = { ...players };
    for (const slot of ["1", "2", "3", "4", "5"]) {
        const raw = team[slot];
        if (!raw) continue;
        const data = typeof raw === "string" ? JSON.parse(raw) : raw;
        if (!data?.player) continue;
        team[slot] = JSON.stringify({ ...data, guildCombatBuffLevels: resolveImportedGuildCombatShrineLevels(data) });
    }
    return team;
}

export function isKnownGuildCombatShrineBuffType(typeHrid) {
    return KNOWN_BUFF_TYPES.has(typeHrid);
}

export function getGuildCombatShrineBoosts(typeHrid, levels = {}) {
    if (!KNOWN_BUFF_TYPES.has(typeHrid)) return [];
    return getNormalizedGuildCombatShrineBoosts(typeHrid, normalizeGuildCombatShrineLevels(levels));
}

// Internal hot path: the caller normalizes once for an entire stat recalculation.
export function getNormalizedGuildCombatShrineBoosts(typeHrid, normalized) {
    const boosts = [];

    if (typeHrid === "/buff_types/damage" && normalized.force > 0) {
        boosts.push({ ratioBoost: 0.003 * normalized.force, flatBoost: 0 });
    }
    if (typeHrid === "/buff_types/attack_speed" && normalized.tempo > 0) {
        boosts.push({ ratioBoost: 0.004 * normalized.tempo, flatBoost: 0 });
    }
    if (typeHrid === "/buff_types/cast_speed" && normalized.tempo > 0) {
        boosts.push({ ratioBoost: 0, flatBoost: 0.004 * normalized.tempo });
    }
    if (typeHrid === "/buff_types/max_hitpoints" && normalized.spirit > 0) {
        boosts.push({ ratioBoost: 0.01 * normalized.spirit, flatBoost: 0 });
    }
    if (typeHrid === "/buff_types/max_manapoints" && normalized.spirit > 0) {
        boosts.push({ ratioBoost: 0.01 * normalized.spirit, flatBoost: 0 });
    }
    if (typeHrid === "/buff_types/rare_find" && normalized.rarity > 0) {
        boosts.push({ ratioBoost: 0, flatBoost: 0.015 * normalized.rarity });
    }
    if (typeHrid === "/buff_types/wisdom" && normalized.scholar > 0) {
        boosts.push({ ratioBoost: 0, flatBoost: 0.005 * normalized.scholar });
    }

    return boosts;
}
