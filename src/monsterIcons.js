import spriteUrl from './assets/combat-monsters.svg?asset';
import iconNames from './assets/combat-monster-icons.json';

const availableIcons = new Set(iconNames);
const svgNamespace = 'http://www.w3.org/2000/svg';

export function createMonsterIcon(monsterHrid) {
    if (typeof monsterHrid !== 'string') return null;
    const iconName = monsterHrid.split('/').pop();
    if (!availableIcons.has(iconName)) return null;
    const svg = document.createElementNS(svgNamespace, 'svg');
    svg.setAttribute('viewBox', '0 0 100 100');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    const use = document.createElementNS(svgNamespace, 'use');
    use.setAttribute('href', `${spriteUrl}#${iconName}`);
    svg.append(use);
    return svg;
}
