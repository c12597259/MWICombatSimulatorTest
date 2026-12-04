// No navigation is needed: each Worker selects its profile from the request.
// UI callbacks rebuild only data-dependent options and fresh combatants.
export function createCombatProfileSwitch({ isEnabled, setProfile, captureTeam, restoreTeam,
    refreshOptions, clearResults, stopSimulation, preferences }) {
    return function switchProfile(enabled) {
        enabled = enabled === true;
        const previous = isEnabled();
        if (enabled === previous) return;
        stopSimulation();
        const before = captureTeam();
        try {
            setProfile(enabled);
            refreshOptions();
            restoreTeam(structuredClone(before));
            clearResults();
            preferences.setItem('mwiCombatSimulatorTestServer', String(enabled));
        } catch (error) {
            setProfile(previous);
            refreshOptions();
            restoreTeam(before);
            throw error;
        }
    };
}
