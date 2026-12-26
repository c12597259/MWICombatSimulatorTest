import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

registerHooks({
    load(url, context, nextLoad) {
        if (url.endsWith(".json") && !context.importAttributes?.type) {
            return {
                format: "json",
                shortCircuit: true,
                source: fs.readFileSync(fileURLToPath(url), "utf8"),
            };
        }
        return nextLoad(url, context);
    },
});

const {
    PERSONAL_BUFF_KEYS,
    normalizePersonalBuffs,
    resolvePlayerPersonalBuffs,
    getCombatExtraBuffs,
} = await import("../src/combatExtraBuffs.js");
const { normalizeSimulationRequest } = await import("../src/rustSimulationInput.js");

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("normalizePersonalBuffs & resolvePlayerPersonalBuffs isolate per-player scrolls with legacy fallback", () => {
    assert.equal(PERSONAL_BUFF_KEYS.length, 7);
    assert.deepEqual(
        normalizePersonalBuffs([
            "/items/seal_of_damage",
            "/items/invalid_scroll",
            "/items/seal_of_damage",
            "/items/seal_of_attack_speed",
        ]),
        ["/items/seal_of_attack_speed", "/items/seal_of_damage"]
    );

    // Explicit empty array on player overrides legacy global extra.personalBuffs
    assert.deepEqual(
        resolvePlayerPersonalBuffs(
            { personalBuffs: [] },
            { personalBuffs: ["/items/seal_of_damage"] }
        ),
        []
    );
    // Omitted personalBuffs falls back to legacy extra.personalBuffs
    assert.deepEqual(
        resolvePlayerPersonalBuffs(
            {},
            { personalBuffs: ["/items/seal_of_wisdom"] }
        ),
        ["/items/seal_of_wisdom"]
    );

    const buffsP1 = getCombatExtraBuffs(
        { personalBuffs: ["/items/seal_of_attack_speed", "/items/seal_of_damage"] },
        { personalBuffs: ["/items/seal_of_rare_find"] },
        false
    );
    assert.deepEqual(
        buffsP1.map((b) => b.uniqueHrid),
        ["/buff_uniques/personal_attack_speed", "/buff_uniques/personal_damage"]
    );
    const buffsP2 = getCombatExtraBuffs({ personalBuffs: [] }, { personalBuffs: ["/items/seal_of_rare_find"] }, false);
    assert.equal(buffsP2.length, 0);

    // normalizeSimulationRequest emits independent extra.personalBuffs per player
    const basePlayer = {
        hrid: "player1",
        player: {
            staminaLevel: 100,
            intelligenceLevel: 100,
            attackLevel: 100,
            meleeLevel: 100,
            defenseLevel: 100,
            rangedLevel: 100,
            magicLevel: 100,
            equipment: [],
        },
        abilities: [],
        food: { "/action_types/combat": [] },
        drinks: { "/action_types/combat": [] },
        houseRooms: {},
        achievements: {},
    };
    const req = normalizeSimulationRequest(
        {
            players: [
                { ...basePlayer, hrid: "player1", personalBuffs: ["/items/seal_of_damage"] },
                { ...basePlayer, hrid: "player2", personalBuffs: [] },
                { ...basePlayer, hrid: "player3", personalBuffs: ["/items/seal_of_wisdom", "/items/seal_of_rare_find"] },
            ],
            zone: { zoneHrid: "/actions/combat/smelly_planet", difficultyTier: 0 },
            labyrinth: null,
            simulationTimeLimit: 24 * 3600e9,
            extra: { testServer: false, personalBuffs: [] },
        },
        2026
    );
    assert.deepEqual(req.players[0].extra.personalBuffs, ["/items/seal_of_damage"]);
    assert.deepEqual(req.players[1].extra.personalBuffs, []);
    assert.deepEqual(req.players[2].extra.personalBuffs, ["/items/seal_of_wisdom", "/items/seal_of_rare_find"]);

    const labReq = normalizeSimulationRequest(
        {
            players: [{ ...basePlayer, hrid: "player1", personalBuffs: ["/items/seal_of_damage"] }],
            zone: null,
            labyrinth: { labyrinthHrid: "/monsters/crab", roomLevel: 100, crates: [] },
            simulationTimeLimit: 3600e9,
            extra: { testServer: false, personalBuffs: ["/items/seal_of_damage"] },
        },
        2026
    );
    assert.deepEqual(labReq.players[0].extra.personalBuffs, []);
});

test("real Rust WASM applies personal scrolls independently per player (symmetric A/B check)", async () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, ".wasm-build/manifest.json"), "utf8"));
    const glue = await import(pathToFileURL(path.join(ROOT, ".wasm-build/pkg/combat_wasm.js")).href);
    await glue.default({ module_or_path: fs.readFileSync(path.join(ROOT, ".wasm-build/pkg/combat_wasm_bg.wasm")) });
    const engine = new glue.PrototypeEngine(
        fs.readFileSync(path.join(ROOT, ".wasm-build/data/combat-data.json"), "utf8"),
        manifest.dataFingerprint
    );

    const raw = JSON.parse(fs.readFileSync("C:\\Users\\shiyue\\Desktop\\水水自 盾.txt", "utf8"));
    const template = JSON.parse(raw["1"]);
    const scrolls = ["/items/seal_of_attack_speed", "/items/seal_of_damage"];

    const playerTotalDamage = (result, hrid) => {
        let damage = 0;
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
        return damage;
    };

    const runCase = (p1Buffs, p2Buffs) => {
        const p1 = structuredClone(template);
        const p2 = structuredClone(template);
        p1.hrid = "player1";
        p2.hrid = "player2";
        p1.personalBuffs = p1Buffs;
        p2.personalBuffs = p2Buffs;
        const input = normalizeSimulationRequest(
            {
                players: [p1, p2],
                zone: { zoneHrid: "/actions/combat/infernal_abyss", difficultyTier: 0 },
                labyrinth: null,
                simulationTimeLimit: 24 * 3600e9,
                extra: { testServer: false, personalBuffs: [] },
            },
            2026
        );
        const sim = engine.create_simulation(JSON.stringify(input));
        try {
            while (!sim.done()) sim.advance(10000);
            const res = JSON.parse(sim.finish()).result;
            return {
                d1: playerTotalDamage(res, "player1"),
                d2: playerTotalDamage(res, "player2"),
            };
        } finally {
            sim.free();
        }
    };

    const caseA = runCase(scrolls, []);
    const caseB = runCase([], scrolls);
    console.log(`Case A (P1 scrolls, P2 none): d1=${caseA.d1.toFixed(0)}, d2=${caseA.d2.toFixed(0)}, gap=${(caseA.d1 - caseA.d2).toFixed(0)}`);
    console.log(`Case B (P1 none, P2 scrolls): d1=${caseB.d1.toFixed(0)}, d2=${caseB.d2.toFixed(0)}, gap=${(caseB.d1 - caseB.d2).toFixed(0)}`);
    // Compare same-slot with vs without scrolls to factor out slot-1 tank/first-mover bias
    assert.ok(caseA.d1 > caseB.d1 * 1.03, `Expected P1 with scrolls (${caseA.d1}) > P1 without (${caseB.d1})`);
    assert.ok(caseB.d2 > caseA.d2 * 1.03, `Expected P2 with scrolls (${caseB.d2}) > P2 without (${caseA.d2})`);
    assert.ok(
        caseA.d1 - caseA.d2 > (caseB.d1 - caseB.d2) * 1.5,
        `Expected strong symmetric DiD shift, got gapA=${caseA.d1 - caseA.d2}, gapB=${caseB.d1 - caseB.d2}`
    );
});
