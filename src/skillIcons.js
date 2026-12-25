import spriteUrl from './assets/skills.svg?asset';

const availableSkills = new Set([
    'stamina',
    'intelligence',
    'attack',
    'melee',
    'defense',
    'ranged',
    'magic',
]);
const svgNamespace = 'http://www.w3.org/2000/svg';

export function createSkillIcon(skillKey) {
    if (typeof skillKey !== 'string') return null;
    const iconName = skillKey.split('/').pop().toLowerCase();
    if (!availableSkills.has(iconName)) return null;
    const svg = document.createElementNS(svgNamespace, 'svg');
    svg.setAttribute('viewBox', '0 0 40 40');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    const use = document.createElementNS(svgNamespace, 'use');
    use.setAttribute('href', `${spriteUrl}#${iconName}`);
    svg.append(use);
    return svg;
}
