// No navigation is needed: each Worker selects its profile from the request.
// UI callbacks rebuild only data-dependent options and fresh combatants.
export function createCombatProfileSwitch({ isEnabled, setProfile, captureTeam, restoreTeam,
    refreshOptions, clearResults, stopSimulation, storage, preferences }) {
    return function switchProfile(enabled) {
        enabled = enabled === true;
        const previous = isEnabled();
        if (enabled === previous) return;
        stopSimulation();
        const before = captureTeam();
        const drafts = JSON.parse(storage.getItem('mwiCombatDataProfileDrafts') || '{}');
        const current = previous ? 'test' : 'production', next = enabled ? 'test' : 'production';
        drafts[current] = before;
        drafts[next] ??= structuredClone(before);
        try {
            setProfile(enabled);
            refreshOptions();
            restoreTeam(structuredClone(drafts[next]));
            clearResults();
            storage.setItem('mwiCombatDataProfileDrafts', JSON.stringify(drafts));
            preferences.setItem('mwiCombatSimulatorTestServer', String(enabled));
        } catch (error) {
            setProfile(previous);
            refreshOptions();
            restoreTeam(before);
            throw error;
        }
    };
}
