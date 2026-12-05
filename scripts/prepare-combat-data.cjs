const fs = require('node:fs');
const path = require('node:path');
const { sha256, sourceIdentity } = require('../bench/lib/reference.cjs');
const { root } = require('./rust-tools.cjs');

function prepareData() {
    const identity = sourceIdentity();
    const definitions = {};
    for (const { file } of identity.files.data) {
        definitions[path.basename(file, '.json')] = JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
    }
    const bytes = JSON.stringify({ schemaVersion: 1, sourceSha256: identity.gameDataSha256, definitions });
    const output = path.join(root, '.wasm-build/data');
    fs.mkdirSync(output, { recursive: true });
    fs.writeFileSync(path.join(output, 'combat-data.json'), bytes);
    const overlay = JSON.parse(fs.readFileSync(path.join(root, 'src/combatsimulator/testdata/testServerCombatData.json'), 'utf8'));
    const talismans = JSON.parse(fs.readFileSync(path.join(root, 'src/combatsimulator/testdata/talismans.json'), 'utf8'));
    const testDefinitions = structuredClone(definitions);
    for (const [name, entries] of Object.entries(overlay.definitions)) Object.assign(testDefinitions[name] ||= {}, entries);
    Object.assign(testDefinitions.itemDetailMap, talismans.belts);
    testDefinitions.talismanModifierDetailMap = talismans.modifiers;
    const testFingerprint = sha256(JSON.stringify({ base: identity.gameDataSha256, definitions: testDefinitions }));
    const testBytes = JSON.stringify({ schemaVersion: 1, sourceSha256: testFingerprint, testServer: true, definitions: testDefinitions });
    fs.writeFileSync(path.join(output, 'test-combat-data.json'), testBytes);
    const testServer = { dataFingerprint: testFingerprint, dataAssetSha256: sha256(testBytes), definitionCount: Object.keys(testDefinitions).length };

    return { schemaVersion: 1, generatorVersion: 1, interfaceVersion: 1,
        rngVersion: 'mulberry32-js-number-v1', dataFingerprint: identity.gameDataSha256,
        dataAssetSha256: sha256(bytes), definitionCount: Object.keys(definitions).length,
        sourceFiles: identity.files.data, testServer };
}

if (require.main === module) console.log(JSON.stringify(prepareData(), null, 2));
module.exports = { prepareData };
