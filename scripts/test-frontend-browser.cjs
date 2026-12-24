const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const root = path.resolve(__dirname, '..');
const playwright = require(process.env.MWI_PLAYWRIGHT_PATH || 'playwright');
const read = file => JSON.parse(fs.readFileSync(file));
const strip = value => {
    value = structuredClone(value);
    for (const wipe of value.wipeEvents || []) delete wipe.timestamp;
    return value;
};
const sorted = value => Array.isArray(value) ? value.map(sorted) : value && typeof value === 'object'
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, sorted(value[key])])) : value;
function requestFromInput(input) {
    return {
        type: 'start_simulation', seed: input.seed, simulationTimeLimit: input.timeLimit,
        extra: { ...input.players[0].extra, enableHpMpVisualization: input.visualization },
        zone: input.zone && { zoneHrid: input.zone.hrid, difficultyTier: input.zone.difficultyTier },
        labyrinth: input.labyrinth && { labyrinthHrid: input.labyrinth.hrid, roomLevel: input.labyrinth.roomLevel, crates: input.labyrinth.crates },
        players: input.players.map(({ input: player }) => ({
            hrid: player.hrid,
            ...Object.fromEntries(['stamina', 'intelligence', 'attack', 'melee', 'defense', 'ranged', 'magic'].map((name, index) => [name + 'Level', player.levels[index]])),
            equipment: Object.fromEntries(player.equipment.map(item => [item.slot, item])),
            food: player.food, drinks: player.drinks, abilities: player.abilities,
            houseRooms: Object.fromEntries(player.houseRooms), achievements: player.achievements,
            guildCombatBuffLevels: Object.fromEntries(['force', 'tempo', 'spirit', 'rarity', 'scholar'].map((name, index) => [name, player.shrines[index]])),
            guildCombatBuffs: player.guildBuffs, debuffOnLevelGap: player.debuffOnLevelGap,
        })),
    };
}
async function main() {
    const report = { date: new Date().toISOString(), checks: [], resources: [] };
    const dist = path.join(root, 'dist');
    const server = http.createServer((req, res) => {
        const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
        const relative = pathname.replace(/^\/MWICombatSimulatorTest\/dist\//, '').replace(/^\//, '') || 'index.html';
        const file = path.resolve(dist, relative);
        if (!file.startsWith(dist + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404).end(); return; }
        res.setHeader('Content-Type', ({ '.wasm': 'application/wasm', '.js': 'text/javascript', '.json': 'application/json', '.html': 'text/html', '.svg': 'image/svg+xml' })[path.extname(file)] || 'text/plain');
        res.end(fs.readFileSync(file));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const local = `http://127.0.0.1:${server.address().port}`;
    const base = process.env.MWI_FRONTEND_URL || local + '/MWICombatSimulatorTest/dist/';
    const browser = await playwright.chromium.launch({ channel: 'msedge', headless: true });
    report.browser = browser.version(); report.url = base;
    const context = await browser.newContext();
    try {
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', error => errors.push(String(error)));
        page.on('dialog', async dialog => {
            errors.push(`Unexpected ${dialog.type()}: ${dialog.message()}`);
            await dialog.dismiss();
        });
        page.on('response', response => { if (/\.(wasm|json)(\?|$)/.test(response.url()) && response.url().includes('/assets/')) report.resources.push({url:response.url(),status:response.status()}); });
        await page.addInitScript(() => {
            const NativeWorker = window.Worker;
            window.testWorkers = [];
            window.Worker = class extends NativeWorker {
                constructor(url, options) {
                    super(url, options); this.testUrl = String(url); this.testMessages = [];
                    this.addEventListener('message', ({ data }) => this.testMessages.push(data));
                    window.testWorkers.push(this);
                }
                postMessage(message) { this.lastRequest = structuredClone(message); return super.postMessage(message); }
            };
        });
        await page.goto(base, { waitUntil: 'networkidle', timeout: 60000 });
        await page.waitForFunction(() => window.testWorkers.length >= 2);
        const urls = await page.evaluate(() => window.testWorkers.slice(0, 2).map(worker => worker.testUrl));
        async function run(request, batch = false, keep = false) {
            return page.evaluate(({ url, request, keep }) => new Promise((resolve, reject) => {
                const worker = keep && window.testReusableWorker || new Worker(url);
                if (keep) window.testReusableWorker = worker;
                const messages = [], start = performance.now();
                const timer = setTimeout(() => { worker.terminate(); reject(Error('Frontend Worker timed out')); }, 120000);
                worker.onerror = e => { clearTimeout(timer); worker.terminate(); reject(Error(e.message)); };
                worker.onmessage = ({ data }) => {
                    if (data.type === 'simulation_progress') messages.push({progress:data.progress, samples:data.timeSeriesData?.timestamps.length || 0});
                    else {
                        clearTimeout(timer); if (!keep) worker.terminate();
                        resolve({message:data, progress:messages, ms:performance.now()-start});
                    }
                };
                worker.postMessage(request);
            }), {url:urls[batch ? 1 : 0],request,keep});
        }
        const references = process.env.MWI_SIMULATION_REFERENCE;
        let inputs;
        if (references) {
            const manifest = read(path.join(references, 'manifest.json'));
            inputs = manifest.cases.map(spec => read(path.join(references, spec.file)));
        } else {
            inputs = [{ name:'frontend-fixture', request:read(path.join(root,'tests/fixtures/combat/frontend-request.json')) }];
        }
        for (const item of inputs) {
            const value = await run(requestFromInput(item.request), false, true);
            assert.equal(value.message.type, 'simulation_result', JSON.stringify(value.message));
            assert.equal(value.message.execution.engine, 'rust-wasm-worker');
            assert.equal(value.message.execution.randomness.seed, item.request.seed);
            if (item.expected) assert.deepEqual(strip(value.message.simResult), strip(item.expected.result), item.name);
            assert.equal(value.progress[0].progress, 0);
            assert.equal(value.progress.at(-1).progress, 1);
            assert.ok(value.progress.every((p,i,a)=>i===0 || p.progress>=a[i-1].progress));
            if (item.request.visualization) assert.ok(value.progress.some(p=>p.samples>0));
            report.checks.push({name:item.name,ms:value.ms,exact:!!item.expected,engine:value.message.execution.engine});
            console.log('PASS', item.name);
        }
        if (process.env.MWI_FRONTEND_CASES) {
            for (const item of read(process.env.MWI_FRONTEND_CASES)) {
                const value = await run(item.workerRequest, false, true);
                assert.equal(value.message.type, 'simulation_result');
                assert.equal(value.message.execution.engine, 'rust-wasm-worker');
                const hash = createHash('sha256').update(JSON.stringify(sorted(strip(value.message.simResult)))).digest('hex');
                assert.equal(hash, item.expectedHash, item.name);
                report.checks.push({name:item.name,ms:value.ms,exact:true,engine:value.message.execution.engine});
                console.log('PASS', item.name);
            }
        }
        const sample = requestFromInput(inputs[0].request);
        sample.simulationTimeLimit = 0.05 * 3600e9;
        const bad = await run({...sample, zone:{zoneHrid:'/invalid',difficultyTier:0}}, false, true);
        assert.equal(bad.message.type, 'simulation_error');
        assert.equal((await run(sample,false,true)).message.execution.engine, 'rust-wasm-worker');
        report.checks.push({name:'invalid input followed by reuse'});
        const zones = [{zoneHrid:'/actions/combat/crab',difficultyTier:0}, {zoneHrid:'/actions/combat/aqua_planet',difficultyTier:1}, sample.zone];
        const batch = await run({...sample,type:'start_simulation_all_zones',zones},true);
        assert.equal(batch.message.type,'simulation_result_allZones');
        assert.equal(batch.message.simResults.length,zones.length);
        assert.equal(batch.message.execution.engine,'rust-wasm-worker');
        for(let i=0;i<zones.length;i++) {
            const replay = await run({...sample,zone:zones[i],seed:batch.message.execution.executions[i].randomness.seed});
            assert.deepEqual(strip(replay.message.simResult),strip(batch.message.simResults[i]));
        }
        const labyrinths=[{labyrinthHrid:'/monsters/cyclops',roomLevel:100,crates:[]},{labyrinthHrid:'/monsters/cyclops',roomLevel:150,crates:['/items/basic_food_crate']}];
        const lab = await run({...sample,type:'start_simulation_all_labyrinths',labyrinths},true);
        assert.equal(lab.message.type,'simulation_result_allLabyrinths');
        assert.equal(lab.message.simResults.length,2);
        assert.equal(lab.message.execution.engine,'rust-wasm-worker');
        report.checks.push({name:'zone and labyrinth batches, ordered output and recorded seeds'});

        // Private integrations are absent for visitors and can register after startup.
        assert.equal(await page.locator('#teamPresetComparisonBar').isVisible(), false);
        await page.evaluate(() => {
            window.privateBaselineRequests = 0;
            document.addEventListener('mwi-private-loadout-baseline-request', () => window.privateBaselineRequests++);
            document.getElementById('buttonCompareTeamPreset').click();
        });
        assert.equal(await page.evaluate(() => window.privateBaselineRequests), 0);
        assert.equal(await page.locator('#teamPresetComparisonModal').isVisible(), false);
        await page.evaluate(() => document.documentElement.dataset.mwiPrivateLoadoutBaselineBridge = '1');
        await page.waitForFunction(() => !document.getElementById('teamPresetComparisonBar').classList.contains('d-none'));
        assert.equal(await page.locator('#teamPresetComparisonBar').isVisible(), true);
        await page.evaluate(() => delete document.documentElement.dataset.mwiPrivateLoadoutBaselineBridge);
        await page.waitForFunction(() => document.getElementById('teamPresetComparisonBar').classList.contains('d-none'));
        report.checks.push({name:'private entry hidden for visitors, guarded clicks, late bridge registration and removal'});

        // Variant buttons must use the same state updates as selecting an item.
        const originalViewport = page.viewportSize();
        for (const width of [1920, 1440, 1024, 768, 390]) {
            await page.setViewportSize({width, height: 1000});
            for (let i = 0; i < 3; i++) {
                const boxes = await page.evaluate(i => {
                    const rect = id => { const r = document.getElementById(id).getBoundingClientRect(); return {top:r.top,left:r.left,right:r.right,width:r.width}; };
                    return [rect(`selectDrink_${i}`), rect(`buttonDrinkQuality_${i}_up`), rect(`buttonDrinkQuality_${i}_down`), rect(`buttonDrinkTrigger_${i}`)];
                }, i);
                assert.ok(boxes[0].width > 0, `drink select width at ${width}`);
                for (let j = 1; j < boxes.length; j++) {
                    assert.ok(Math.abs(boxes[j].top - boxes[0].top) < 2, `drink controls remain on one line at ${width}`);
                    assert.ok(boxes[j].left >= boxes[j-1].right, `drink controls do not overlap at ${width}`);
                }
                assert.ok(boxes[3].right <= width, `drink controls fit viewport ${width}`);
            }
        }
        await page.setViewportSize(originalViewport);
        await page.locator('#selectDrink_0').selectOption('/items/super_magic_coffee');
        await page.locator('#buttonDrinkQuality_0_up').click();
        assert.equal(await page.locator('#selectDrink_0').inputValue(), '/items/ultra_magic_coffee');
        assert.equal(await page.locator('#buttonDrinkQuality_0_up').isDisabled(), true);
        await page.locator('#buttonDrinkQuality_0_down').click();
        await page.locator('#buttonDrinkQuality_0_down').click();
        assert.equal(await page.locator('#selectDrink_0').inputValue(), '/items/magic_coffee');
        assert.equal(await page.locator('#buttonDrinkQuality_0_down').isDisabled(), true);
        await page.locator('#selectDrink_0').selectOption('/items/lucky_coffee');
        assert.equal(await page.locator('#buttonDrinkQuality_0_up').isDisabled(), true);
        assert.equal(await page.locator('#buttonDrinkQuality_0_down').isDisabled(), true);
        await page.locator('#selectDrink_0').selectOption('/items/super_magic_coffee');
        await page.locator('#buttonDrinkQuality_0_up').click();
        await page.locator('#selectEquipment_body').selectOption('/items/anchorbound_plate_body');
        await page.locator('#inputEquipmentEnhancementLevel_body').fill('10');
        await page.locator('#selectEquipment_body_refinement').click();
        assert.equal(await page.locator('#selectEquipment_body').inputValue(), '/items/anchorbound_plate_body_refined');
        assert.equal(await page.locator('#inputEquipmentEnhancementLevel_body').inputValue(), '10');
        assert.equal(await page.locator('#selectEquipment_body_refinement').getAttribute('aria-pressed'), 'true');
        await page.locator('#selectEquipment_body_refinement').click();
        assert.equal(await page.locator('#selectEquipment_body').inputValue(), '/items/anchorbound_plate_body');
        await page.locator('#selectEquipment_body').selectOption('');
        assert.equal(await page.locator('#selectEquipment_body_refinement').isVisible(), false);
        await page.locator('#selectEquipment_body').selectOption('/items/anchorbound_plate_body');
        await page.locator('#selectEquipment_body_refinement').click();
        await page.locator('#playerTab .nav-link').nth(1).click();
        assert.equal(await page.locator('#selectEquipment_body_refinement').isVisible(), false);
        await page.locator('#playerTab .nav-link').nth(0).click();
        assert.equal(await page.locator('#selectEquipment_body_refinement').getAttribute('aria-pressed'), 'true');
        assert.equal(await page.locator('#selectDrink_0').inputValue(), '/items/ultra_magic_coffee');
        report.checks.push({name:'drink quality limits, refinement toggle, enhancement retention and player switching'});

        // Exercise the real controls, renderer and history, not only Workers.
        await page.locator('#buttonSimulationSetup').click();
        await page.locator('#inputSimulationTime').fill('1');
        const message = page.locator('#pageMessage');
        await page.locator('#buttonStartSimulation').click();
        assert.match(await message.innerText(), /at least one player|至少选择一名玩家/);
        assert.ok(await page.locator('#startSimulationModal').isVisible());
        assert.equal(await message.evaluate(el => getComputedStyle(el).pointerEvents), 'none');
        assert.equal(await page.locator('#inputSimulationTime').inputValue(), '1');
        await page.locator('#player1').check();
        await page.locator('#buttonStartSimulation').click();
        assert.equal(await message.textContent(), '');
        assert.equal(await page.locator('#startSimulationModal').isVisible(), false);
        report.checks.push({name:'missing player message keeps setup editable and clears on retry'});
        const switchedPlayer = await page.evaluate(() => window.testWorkers[0].lastRequest.players[0]);
        assert.equal(switchedPlayer.drinks[0].hrid, '/items/ultra_magic_coffee');
        assert.equal(switchedPlayer.equipment['/equipment_types/body'].hrid, '/items/anchorbound_plate_body_refined');
        assert.equal(switchedPlayer.equipment['/equipment_types/body'].enhancementLevel, 10);
        await page.waitForFunction(()=>window.testWorkers[0].testMessages.some(m=>m.type==='simulation_result'),null,{timeout:120000});
        await page.waitForFunction(()=>!document.querySelector('#buttonStartSimulation').disabled);
        assert.equal(await page.evaluate(()=>window.testWorkers[0].testMessages.find(m=>m.type==='simulation_result').execution.engine),'rust-wasm-worker');
        assert.equal(await page.locator('#buttonExportSimulationRecord').count(), 0);
        await page.waitForFunction(() => Number(document.getElementById('simulationHistoryCount').textContent) > 0);
        const historyRecords = await page.evaluate(() => new Promise((resolve, reject) => {
            const request = indexedDB.open('mwiCombatSimulatorHistory');
            request.onerror = () => reject(request.error);
            request.onsuccess = () => {
                const db = request.result;
                const read = db.transaction('records').objectStore('records').getAll();
                read.onsuccess = () => { db.close(); resolve(read.result); };
                read.onerror = () => { db.close(); reject(read.error); };
            };
        }));
        assert.ok(historyRecords.length > 0);
        assert.ok(historyRecords[0].teamSnapshot);
        await page.waitForFunction(() => {
            const icon = document.querySelector('#simulationResultDrops .drop-inventory-tile svg');
            return icon && icon.getBBox().width > 0;
        });
        const dropTile = page.locator('#simulationResultDrops .drop-inventory-tile').first();
        assert.equal(await dropTile.getAttribute('data-item-hrid'), '/items/coin');
        await dropTile.click();
        assert.equal(await page.locator('#simulationResultDrops .drop-inventory-detail').textContent(), await dropTile.getAttribute('title'));
        report.checks.push({name:'page single run, rendered results and saved history; temporary export removed'});
        await page.locator('#buttonSimulationSetup').click();
        await page.locator('#inputSimulationTime').fill('2500');
        await page.locator('#buttonStartSimulation').click();
        await page.locator('#buttonStopSimulation').click();
        assert.equal(await page.locator('#buttonStartSimulation').isDisabled(),false);
        await page.locator('#buttonSimulationSetup').click();
        await page.locator('#inputSimulationTime').fill('1');
        await page.locator('#buttonStartSimulation').click();
        await page.waitForFunction(()=>!document.querySelector('#buttonStartSimulation').disabled,null,{timeout:120000});
        report.checks.push({name:'cancel and restart through page controls'});
        await page.locator('#buttonSimulationSetup').click();
        await page.locator('#simAllZoneToggle').check();
        await page.locator('#buttonStartSimulation').click();
        await page.waitForFunction(()=>!document.querySelector('#buttonStartSimulation').disabled,null,{timeout:120000});
        assert.ok(await page.locator('#buttonShowAllSimData').isVisible());
        report.checks.push({name:'page all maps and rendered batch'});
        await page.evaluate(() => caches.delete('mwi-combat-wasm-assets-v1'));
        await context.route('**/*.wasm',route=>route.abort());
        const fallback = await run(sample);
        assert.equal(fallback.message.type,'simulation_result');
        assert.equal(fallback.message.execution.engine,'javascript-worker');
        assert.equal(fallback.message.execution.randomness.exactReplay,false);
        report.checks.push({name:'WASM unavailable falls back to JS'});
        await context.unroute('**/*.wasm');
        if (!process.env.MWI_FRONTEND_URL) {
            const rootPage=await context.newPage();
            await rootPage.goto(local+'/',{waitUntil:'networkidle'});
            assert.ok(await rootPage.locator('#buttonSimulationSetup').isVisible());
            const hp = rootPage.locator('#combatStat_maxHitpoints');
            const diningRoom = rootPage.locator('[data-house-hrid="/house_rooms/dining_room"]');
            const spirit = rootPage.locator('#inputGuildCombatBuff_spirit');
            const setLevel = (field, level) => field.evaluate((input, value) => {
                input.value = value;
                input.dispatchEvent(new Event('input', { bubbles: true }));
            }, level);
            assert.equal(await hp.textContent(), '110');
            await setLevel(diningRoom, 8);
            assert.equal(await hp.textContent(), '190');
            await setLevel(spirit, 10);
            assert.equal(await hp.textContent(), '209');
            await setLevel(spirit, 0);
            assert.equal(await hp.textContent(), '190');
            report.checks.push({name:'opening HP updates for house and shrine edits'});
            await rootPage.close();
            report.checks.push({name:'root and GitHub Pages subpath load'});
        }
        const temple = await context.newPage();
        temple.on('pageerror', error => errors.push(String(error)));
        const templeUrl = new URL(base);
        templeUrl.searchParams.set('lng', 'zh');
        await temple.goto(templeUrl.href, {waitUntil:'networkidle', timeout:60000});
        const templeId = '/actions/combat/constellation_temple';
        const dungeonOption = temple.locator(`#selectDungeon option[value="${templeId}"]`);
        const weapon = temple.locator('#selectEquipment_weapon');
        const toggle = temple.locator('#testServerToggle');
        assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
        assert.equal(await dungeonOption.count(), 1);
        assert.equal(await dungeonOption.textContent(), '星座神殿');
        assert.equal(await temple.locator('#selectTalismanBelt option').count(), 5);
        for (const [type, name] of [['hands','gemini_gloves'],['off_hand','orions_shield'],['weapon','taurus_slasher']]) {
            const select = temple.locator('#selectEquipment_' + type);
            await select.selectOption('/items/' + name);
            await temple.locator('#selectEquipment_' + type + '_refinement').click();
            assert.equal(await select.inputValue(), '/items/' + name + '_refined');
        }
        assert.equal(await temple.locator('#combatStat_finisher').textContent(), '32%');
        await toggle.click();
        assert.equal(await dungeonOption.count(), 1);
        assert.equal(await weapon.inputValue(), '/items/taurus_slasher_refined');
        await toggle.click();
        assert.equal(await weapon.inputValue(), '/items/taurus_slasher_refined');
        report.checks.push({name:'live gear and refinement survive profile switching'});
        const party = read(path.join(root,'tests/fixtures/combat/synthetic-party.json'));
        for (const member of Object.values(party)) {
            for (const skill of ['stamina','intelligence','attack','melee','defense','ranged','magic']) member.player[skill+'Level'] = 400;
            // Keep the reward UI test independent of a random wipe in the five-spawn group.
            for (const item of member.player.equipment) item.enhancementLevel = 20;
            member.talismans = {belt:{hrid:'/items/large_talisman_belt', enhancementLevel:10}};
        }
        await temple.locator('#buttonImportExport').click();
        await temple.locator('#inputSetGroupCombatAll').fill(JSON.stringify(Object.fromEntries(
            Object.entries(party).map(([slot, member]) => [slot, JSON.stringify(member)]))));
        await temple.locator('#buttonImportSet').click();
        await temple.locator('#importExportModal [data-bs-dismiss="modal"]').last().click();
        assert.equal(await temple.locator('#selectTalismanBelt').inputValue(), '/items/orions_belt');
        await temple.locator('#buttonSimulationSetup').click();
        await temple.locator('#simDungeonToggle').check();
        await temple.locator('#selectDungeon').selectOption(templeId);
        await temple.locator('#templeDetails summary').click();
        assert.match(await temple.locator('#templeRecipes').innerText(), /巨龙钥匙碎片 × 1/);
        await temple.locator('#templeDetails summary').click();
        assert.equal(await temple.locator('.player-checkbox:checked').count(), 5);
        assert.equal(await temple.locator('#selectDifficulty option:enabled').count(), 3);
        await temple.locator('#selectDifficulty').selectOption('1');
        await temple.locator('#inputSimulationTime').fill('12');
        await temple.locator('#buttonStartSimulation').click();
        await temple.waitForFunction(() => document.querySelector('#simulationResultKills').innerText.includes('猎户座')
            || document.querySelector('#errorModal.show'), null, {timeout:30000});
        assert.equal(await temple.locator('#errorModal').isVisible(), false);
        await temple.locator('#simulationResultDrops [data-item-hrid="/items/constellation_chest"]').first().waitFor({state:'attached',timeout:5000});
        const templeDrops = temple.locator('#simulationResultDrops');
        const chestCount = Number(await templeDrops.locator('button[data-item-hrid="/items/constellation_chest"]').getAttribute('data-quantity'));
        const purity = templeDrops.locator('button[data-item-hrid="/items/purity_rune"]');
        assert.match(await purity.getAttribute('title'), /纯净符文/);
        assert.ok(Math.abs(Number(await purity.getAttribute('data-quantity')) - chestCount * .036) < 1e-8);
        await temple.waitForFunction(() => {
            const icon = document.querySelector('#simulationResultDrops button[data-item-hrid="/items/purity_rune"] svg use');
            return icon?.getAttribute('href').endsWith('#purity_rune') && icon.getBBox().width > 0;
        }, null, { timeout: 5000 });
        assert.equal(await purity.locator('.drop-inventory-fallback').count(), 0);
        assert.match(await purity.locator('.drop-inventory-quantity').textContent(), /\d/);
        for (const name of ['混沌符文', '平衡符文', '无限符文']) assert.ok((await templeDrops.innerText()).includes(name));
        assert.equal(await templeDrops.locator('button[data-item-hrid="/items/balance_rune"]').count(), 0);
        const balance = templeDrops.locator('.rune-estimate svg:has(use[href$="#balance_rune"])');
        assert.ok(await balance.isVisible());
        await templeDrops.locator('button[data-mode="text"]').click();
        assert.ok(await balance.isHidden());
        await templeDrops.locator('button[data-mode="icons"]').click();
        report.checks.push({name:'T1 completion rune and separate estimates for opening regular chests'});
        await temple.locator('#buttonSimulationPlan').click();
        await temple.locator('#selectSimulationPlanTarget').selectOption('/items/constellation_chest');
        await temple.locator('#buttonAddSimulationPlanTarget').click();
        assert.ok(await temple.locator('#simulationPlanStepRows select[data-plan-action="history-source"] option').count() > 1);
        await temple.close();
        report.checks.push({name:'legacy belt, five-player Temple, chest drops and live plans'});

        // Stub the clipboard so the test never touches the user's clipboard.
        await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', {
            configurable: true, value: { writeText: async text => JSON.parse(text) }
        }));
        await page.locator('#buttonImportExport').click();
        await page.locator('#buttonExportSet').click();
        assert.match(await message.innerText(), /Team loadout copied|队伍配装已复制/);
        await page.locator('#solo-tab').click();
        await page.locator('#buttonExportSet').click();
        assert.match(await message.innerText(), /Player loadout copied|个人配装已复制/);
        await message.waitFor({state:'hidden', timeout:6000});
        await page.evaluate(() => {
            navigator.clipboard.writeText = async () => { throw new Error('denied'); };
        });
        await page.locator('#buttonExportSet').click();
        assert.match(await message.innerText(), /Copy failed|复制失败/);
        assert.ok(await page.locator('#importExportModal').isVisible());
        report.checks.push({name:'loadout messages replace, expire, and handle clipboard rejection'});
        assert.deepEqual(errors,[],'No page runtime exceptions');
        report.bundleSha256=createHash('sha256').update(fs.readFileSync(path.join(dist,'bundle.js'))).digest('hex');
        report.wasmSha256=read(path.join(root,'.wasm-build/manifest.json')).artifacts['combat_wasm_bg.wasm'];
        fs.mkdirSync(path.join(root,'.bench'),{recursive:true});
        fs.writeFileSync(path.join(root,'.bench/frontend-browser-report.json'),JSON.stringify(report,null,2));
        console.log('PASS frontend',report.checks.length,'checks');
    } finally { await browser.close(); await new Promise(resolve=>server.close(resolve)); }
}
main().catch(error=>{ console.error(error);process.exitCode=1; });
