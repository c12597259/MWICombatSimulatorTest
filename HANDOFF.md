# MWI Combat Simulator (`shykai-wasm-sim`) — Agent Handoff Document

> Generated: 2026-12-27 (after commit `8d56342` on `feat/trigger-opt-fast`)

---

## 1. Project Identity, Environment & Git State

- **Workspace**: `d:\code\DSH\game\shykai-wasm-sim`
- **OS / Shell**: Windows, PowerShell 5.1 (do not use `&&`/`||` chaining or bash-only commands)
- **Runtime / Hardware**: Node `v22.23.5`, 6C/12T i5-12400F
- **Active Branch**: `feat/trigger-opt-fast`
- **Recent Commit History**:
  - `8d56342` — `feat: add JIGS 3-panel ROI sim, auto-sync party loadouts, worker selector & per-player buffs`
  - `e27593d` — `feat(trigger-opt): 12T lite native + adaptive grid + hybrid_v3 search`
  - `994c866` — `feat(c1-base): checkpoint MWITools bridge, build score, profit, multi-run, talisman & trigger optimizer UI`
  - `bbf6547` — `c1/main` upstream parity base (`Add player weapon icons to death rows and combat skill icons to XP per hour`)
- **Remotes**:
  - Only upstream `c1` (`https://github.com/c12597259/MWICombatSimulatorTest.git`) is configured. There is **no `origin` remote**. Never push to `c1`.
- **Untracked / Ignored Local Paths (NEVER stage or commit)**:
  - Ignored via `.gitignore`: `.bench/`, `.wasm-build/`, `rust/target/`, `release/`, `node_modules/`, `.aoci/`, `aoci.txt`, `aoci.*.txt`
  - Untracked local dirs/files (leave untouched): `.codegraph/`, `.workbuddy/`, `Test/`, `native/combat-native/target/`, `native/combat-native/target-v2/`, `native/rust/`, `启动本地模拟器.bat`
- **GitHub network**: outbound GitHub connections fail in this offline/restricted environment — rely on local git refs (`c1/main`), local builds, and local tests.

---

## 2. Hard Invariants (Must Never Break)

1. **`rust/` parity with `c1/main`**:
   - `git diff c1/main -- rust/` **must remain 100% empty**.
   - Same-seed parity (`seed = 2026`, `constellation_temple T0`, `240h` no scrolls: `avgMin = 44.8878`, `completed = 320`, `EPH = 66.85`; `24h` all scrolls: `avgMin = 41.4195`, `EPH = 72.625`; `dragon_planet T0` `240h`: `EPH = 105.179167`) is bit-exact across current WASM, `c1/main` input format, and 12T v2 native (`full` & `lite`).
2. **Manual / Import-Only Market Price Fetching**:
   - Never call `fetchPrices()` on page startup, during simulations, during JIGS runs, or when saving/loading saved loadouts.
   - Startup only calls `hydrateCachedPrices()`.
   - `fetchPrices()` coalesces concurrent calls via `inFlightFetch` and runs **only** on explicit `#buttonGetPrices` / `#jigsBtnRefreshPrices` click or import (`#buttonImportSet` / `mwitoolsImportBridge`).
   - Enforced by `tests/batchProfitAndPricePolicy.test.mjs` (checks exact `fetchPrices(` count in `src/main.js`).
3. **Manual Worker / Core Count Selector (`1..maxCores`, default `4`)**:
   - Persisted in `localStorage` under `mwi_sim_worker_count_v1` via `src/simulationWorkerPool.js`.
   - Synced bidirectionally across `#selectSimulationWorkers`, `#partyTriggerOptWorkers`, and `#jigsWorkerCount` using the `mwi-worker-count-changed` window event.
   - `scripts/native-bridge.cjs` defaults to `min(4, maxThreads)` and spawns `mwi-combat-native.exe` at `PRIORITY_BELOW_NORMAL`.
4. **Never kill or interfere with port `9000`** (user's `启动本地模拟器.bat` process). Always bind headless E2E servers to an ephemeral port (`0`).
5. **Never use `window.prompt` / `window.confirm` / `window.alert`** (breaks browser E2E dialog checks; use inline double-click confirmation or Bootstrap UI instead).

---

## 3. Module Architecture Map

### Core Simulation & Worker Pool
- `src/main.js` — Main UI controller, `playerDataMap`, `calcCombatLevel`, `buildCurrentSimulationSnapshot`, `applyPartyTriggerPatch`, `applyJigsPatchToSlot` / `undoJigsPatch`, `captureCurrentPartyLoadout` / `applyPartyLoadoutPreset`, batch simulation profit ranking (`#allZonesProfitRanking`), modal wiring.
- `src/rustSimulationInput.js` — Normalizes simulator snapshots into Rust WASM requests (per-player `extra.personalBuffs`, clears consumables/scrolls in labyrinth mode, handles `testServer`).
- `src/combatEngineInput.js` — Normalizes raw player exports (`equipment`, `abilities`, `houseRooms`, `shrines`, `food`, `drinks`, `levels`, `achievements`, `talismans`, `triggerMap`).
- `src/multiRunSim.js` — Deterministic multi-run seed resolution (`DEFAULT_SIMULATION_SEED = 2026`, `resolveRunSeeds`) and exact `SimResult` merging (`mergeSimResults`).
- `src/simulationWorkerPool.js` — `getMaxWorkerCount`, `getDefaultWorkerCount`, `getSavedWorkerCount`, `saveWorkerCount`, `runSimulationWorkerPool`, and `createPersistentSimulationWorkerPool` (reuses initialized `rust-worker.js` workers across batches).
- `src/multiWorker.js` — Multi-zone batch worker runner respecting saved worker count.

### Market Pricing, Build Score & Profit
- `src/marketPrices.js` — `MARKET_CACHE_KEY`, `hydrateCachedPrices`, `fetchPrices` (coalesced), `loadMarketDataObject`, `resolveItemPrice`, `getEnhancedFairValue`, `getManualPriceOverride`, `getMarketEntry`, `getTaxFactor` (5% tax waived on vendor/dungeon/labyrinth), `onPricesUpdated`.
- `src/buildScore.js` — MWITools v26+ combat build score (`calculatePlayerBuildScore`) plus exported reusable cost helpers: `estimateEnhancedEquipmentCost`, `getAbilityExpPerBook`, `estimateEquipmentValue`.
- `src/buildScoreView.js` — Player tab score badges and `#buildScoreBanner`; **note**: `extractRawName(tabEl)` takes priority over `tabEl.dataset.playerName` in both `getCleanPlayerTabName` and `renderTab`.
- `src/profitDisplay.js` — `computeProfitSummary`, `formatSmart`, `getSelectedPriceSettings`, `updateProfitDisplay`.

### Per-Player Personal Buffs / Scrolls
- `src/combatExtraBuffs.js` — `PERSONAL_BUFF_KEYS`, `normalizePersonalBuffs`, `resolvePlayerPersonalBuffs`, `getCombatExtraBuffs`. Rust (`attributes.rs`) already consumes per-player `extra.personalBuffs`.

### MWITools / Zero-Lag Bridge Userscript (v2.0)
- `userscripts/mwi-sim-bridge.user.js` — Read-only `MessageEvent.prototype.data` hook (no `JSON.parse` monkey-patching) with `WeakSet` dedupe and O(1) pre-filter for 7 rare message types (`init_character_data`, `party_updated`, `profile_shared`, `new_battle`, `guild_updated`, `guild_buffs_updated`, `talismans_updated`). Exports self + party teammates (`missingTeammates` notice), `characterId`, and full `abilityLevels` / `learnedAbilityLevels`.
- `src/mwitoolsImportBridge.js` — In-page bridge importer (`applyImportPayloadThroughDom`, `initMwitoolsImportBridge`), updates `tab.dataset.playerName` alongside `tab.textContent`.

### Talisman Optimizer
- `src/talismanOptimizer.js`, `src/talismans.js` — Single-modifier fast scan + exact combination search over persistent WASM worker pool.

### Party Trigger Optimizer (`hybrid_v3` + 12T Native)
- `src/partyTriggerPlaceholder.js` — Optimizer modal controller, apply/undo writeback, trigger changes report/export, bidirectional worker sync.
- `src/triggerOptimizerCore.js` — Adaptive monster-HP grid (`computeZoneHpProfile`, `buildAdaptiveGridValues`), `buildPartyFingerprint`, `calcFitnessV2`, `buildTriggerChangeRows`.
- `src/triggerSearchCore.js`, `src/triggerSearchV2.js` — `hybrid_v3` pooled tournament search with disjoint seed pools & safeguard verification.
- `src/triggerOptimizerSearchWorker.js` — Search worker delegating to WASM or native bridge.
- `scripts/native-bridge.cjs` — Manages `mwi-combat-native.exe` (`PRIORITY_BELOW_NORMAL`, dynamic `setThreads` / `open({ threads })` with stale-child `exit` race guard).
- `native/combat-native/src/model.rs` — Native engine with zero-DOM streaming `lite` serializer.

### Native JIGS 33.012 3-Panel Dark ROI Simulator
- `src/jigsCostEngine.js` — Pure patch application (`applyJigsPatchToPlayer` with `two_hand` ↔ `main_hand`/`off_hand` mutual exclusion), `recomputePartyLevelGapDebuffs`, `calculateCandidateCost` (`net` / `fair` / `gross` + optional 5% sell tax), `parseGoldInput` (`k/m/b`), `getWeaponItems` / `getSlotForWeaponItem`, O(20) `getEquipmentMarketDots`, `getSingleEquipmentEstimatedBuyPrice`, preset generators, dedupe signature.
- `src/jigsMetrics.js` — `extractJigsSimMetrics` (3-level `attacks`), `costPer001Pct`, `computeJigsRowRoi` (`TTP`, `Repay`, `DPS`, `Profit`, `Exp`, `EPH`, `DPH`, Dungeon `Clear Time`/`Success`/`Fail`/`GDPS`/`GEXP`/`GDPH`, Lab `Success Δ`), `computeColumnHighlights`, UTF-8 BOM `buildJigsCsv`.
- `src/jigsOptimizer.js` — Authentic JIGS 33.012 docked 3-panel dark UI (`#jigs-controls-panel`, `#jigs-queue-panel`, `#jigs-results-panel`, strictly scoped CSS inside `#jigsOptimizerModal` in `index.html`). Auto-resets form inputs after `加入队列` / `组合入队`, reuses Baseline when CRN key matches, supports `k/m/b` inline cost overrides with instant ROI recompute (0 extra worker calls), column visibility toggles, apply & undo.

### Named Party Loadout Presets with Live Character Auto-Sync
- `src/partyLoadoutPresets.js` — Stores presets (`mwi_saved_party_loadouts_v1`) and live roster (`mwi_party_live_roster_v1`). On imports and dropdown selection, matches characters by `characterId` first then non-generic display name (ignores `Player N` / `玩家N`). **Progression-only sync**: updates combat skill levels, ability levels (merges unequipped `abilityLevels` too), same-base-item equipment enhancement & `_refined` status, talisman belt enhancement/refined & modifier grades, house room levels, guild combat shrines, and unlocked achievements — **never** modifies equipped ability HRIDs, slot order, `triggerMap`, unrelated gear swaps, food/drinks, or `personalBuffs`.
- UI toolbar: `#partyLoadoutPresetBar` in `index.html`.

### Portable Windows Package
- `scripts/serve-portable.cjs` — Zero-dependency HTTP server + optional native bridge for portable builds (`127.0.0.1:9000..9020`).
- Latest packaged archive: `release/mwi-combat-sim-portable-20261226.zip` (37.27 MB, 282 entries, UTF-8 Chinese filenames, includes `runtime/node.exe`, `dist/`, `.wasm-build/`, `native/combat-native/target-v2/release/mwi-combat-native.exe`, `userscripts/`, clean source, `启动本地模拟器.bat`, `使用说明.txt`).

---

## 4. AOCI Index Maintenance Guide (IMPORTANT)

1. **Git Exclusion Already Configured**:
   - `.gitignore` excludes `.aoci/`, `aoci.txt`, and `aoci.*.txt`.
   - Confirm anytime with: `git check-ignore -v aoci.txt aoci.code.txt .aoci/state.json`.
2. **CRITICAL — Check `runtime_repository_root` First!**:
   - During the handoff session (2026-12-27), the connected `aoci` MCP server (`0.2.0-rc2`, `volumes-v1`) reported:
     ```json
     "runtime_repository_root": "D:\\code\\DSH\\lcx_qq_dsh"
     ```
     which is a **different repository**. No AOCI files exist yet in `d:\code\DSH\game\shykai-wasm-sim`.
   - **NEVER** call `aoci_maintain` or `aoci_update_entry` unless `aoci_overview(check_only=true)` confirms:
     `"runtime_repository_root": "D:\\code\\DSH\\game\\shykai-wasm-sim"`.
3. **Bootstrap / Onboarding Scope Recommendation** (once AOCI MCP is pointed at this repo):
   - Recommended Managed Scope: `src/`, `userscripts/`, `scripts/native-bridge.cjs`, `scripts/serve-portable.cjs`, `tests/`, `index.html` (or exclude large static JSON maps under `src/combatsimulator/data/` if noisy).
   - Exclude: `dist/`, `.wasm-build/`, `rust/`, `native/combat-native/target/`, `native/combat-native/target-v2/`, `native/rust/`, `release/`, `node_modules/`, `.codegraph/`, `.workbuddy/`, `Test/`.
   - Use the AOCI Guide flow to establish the initial index (`aoci_maintain` is only for incremental maintenance of an already-established index).
4. **Normal Maintenance Loop (once initialized & bound to this repo)**:
   - Session start: call `aoci_rules`, then `aoci_overview` (follow every `next_cursor` until completed, confirm delivery, submit attestation once).
   - After editing managed files reaches a final stable state (tests & build green): call `aoci_maintain` once.
   - Read each returned candidate's current source + header dictionary, then submit the complete batch via `aoci_update_entry` preserving `candidate_id`, `path`, `source_sha256`, and `code_batch_id`. Repeat if `remaining > 0` until `aligned=true`.

---

## 5. Build, Test, E2E & Repackage Runbook

```powershell
# 1. Production frontend build
npx webpack --mode production

# 2. Core regression + frontend + build-score/profit checks
npm test
npm run test:frontend
node scripts/verify-build-score-and-profit.mjs

# 3. Feature unit tests (incl. real Rust WASM CRN & per-player scroll checks)
node --test tests/partyLoadoutPresets.test.mjs tests/jigsOptimizer.test.mjs tests/batchProfitAndPricePolicy.test.mjs tests/perPlayerPersonalBuffs.test.mjs tests/bridgeAndWorkers.test.mjs tests/triggerAdaptiveGrid.test.mjs tests/triggerChangesReport.test.mjs

# 4. Hard invariant check (must be empty)
git diff c1/main -- rust/
```

- **Headless Edge E2E (no Playwright package needed)**:
  - Launch `C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe` with `--headless=new --disable-gpu --remote-debugging-port=0 --user-data-dir=<tempDir>` and drive it via Node 22 native `WebSocket` CDP against a Node `http.createServer` serving `dist/` on port `0`.
- **Portable Windows Package Refresh**:
  - Extract `release/mwi-combat-sim-portable-20261226.zip` into a temporary staging dir (preserves `runtime/node.exe`, `.wasm-build/`, `mwi-combat-native.exe`), overwrite updated `dist/`, `src/`, `locales/`, `tests/`, `scripts/`, `userscripts/`, `js/`, `index.html`, `package*.json`, `patchNote.json`, `webpack.config.js`, update `使用说明.txt`, re-zip with `[System.Text.Encoding]::UTF8`, verify Chinese entry names, delete staging dir.

---

## 6. Known Pitfalls & Already-Fixed Bugs

1. **`SimResult.attacks` is 3 levels deep**: `attacks[attackerHrid][targetHrid][abilityHrid][damageBucket] = count` (skip `"miss"`). Already fixed in `src/jigsMetrics.js`.
2. **`computeColumnHighlights` input shape**: rows may be `{ id, roi: {...} }` or flat row objects; always unwrap `const r = row.roi || row;`.
3. **`buildScoreView.js` synchronous tab name overwrite**: `getCleanPlayerTabName` and `renderTab` previously read stale `tabEl.dataset.playerName` before the `MutationObserver` microtask fired, wiping programmatic tab renames back to `Player 1`. Fixed by preferring `extractRawName(tabEl)` first and updating `dataset.playerName` on direct writes.
4. **`index.html` mixed line endings**: parts of `index.html` use CRLF (`\r\n`). If `edit_file` fails with target mismatch, inspect line endings and patch preserving `\r\n`.
5. **Userscript lag**: never monkey-patch global `JSON.parse` in `userscripts/mwi-sim-bridge.user.js`.
6. **`NativeBridge.setThreads` stale child `exit` race**: already guarded in `scripts/native-bridge.cjs` with `if (this.child !== child) return;`.
7. **PowerShell 5.1 quoting**: pass multi-line inline JS to Node via PowerShell here-strings (`@' ... '@ | node -`), not `-e '...'`.
8. **Node 22 ESM JSON imports**: `tests/*.test.mjs` use `registerHooks` to load `.json` without import attributes when importing webpack-oriented `src/*.js`.
9. **Userscript reminder for the user**: remind the user to reinstall/update `userscripts/mwi-sim-bridge.user.js` in Tampermonkey so imports carry `characterId` and full `abilityLevels` for saved-loadout auto-sync.
10. **Remaining optional polish**: if the user wants to push to their own GitHub repo, ask for the URL and add `origin` (do not push to `c1`).
