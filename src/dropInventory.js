import spriteUrl from './assets/drop-items.svg?asset';
import iconNames from './assets/drop-item-icons.json';
import itemDetailMap from './combatsimulator/data/itemDetailMap.json';

const availableIcons = new Set(iconNames);
const svgNamespace = 'http://www.w3.org/2000/svg';
// Compact, distinct glyphs for runes missing from the bundled item sprite.
const runeGlyphs = {
    change_rune: ['#2582be', 'M14 20H36L30 14M36 30H14L20 36'],
    creation_rune: ['#198456', 'M25 13V37M13 25H37M17 17L33 33M17 33L33 17'],
    destruction_rune: ['#c44242', 'M16 15L34 35M34 15L16 35M25 14V19M25 31V36'],
    power_rune: ['#b7620f', 'M28 12L16 27H24L22 38L34 22H26Z'],
    chaos_rune: ['#7c43ab', 'M15 17H20L30 33H36L32 29M15 33H20L30 17H36L32 21'],
    balance_rune: ['#226f87', 'M25 14V35M20 35H30M14 19H36M17 19L12 28H22ZM33 19L28 28H38Z'],
    infinity_rune: ['#5148b4', 'M25 25C9 2 9 48 25 25S41 48 25 25Z'],
    purity_rune: ['#447b9d', 'M25 11L29 21L38 25L29 29L25 39L21 29L12 25L21 21Z'],
};

export function createDropIcon(itemHrid) {
    const iconName = itemHrid.split('/').pop();
    const rune = runeGlyphs[iconName];
    if (!availableIcons.has(iconName) && !rune) return null;
    const icon = document.createElementNS(svgNamespace, 'svg');
    icon.setAttribute('viewBox', '0 0 50 50');
    icon.setAttribute('aria-hidden', 'true');
    icon.setAttribute('focusable', 'false');
    if (rune) {
        const stone = document.createElementNS(svgNamespace, 'path');
        stone.setAttribute('d', 'M25 2L44 13V37L25 48L6 37V13Z');
        stone.setAttribute('fill', rune[0]);
        stone.setAttribute('stroke', '#233144');
        stone.setAttribute('stroke-width', '2');
        const glyph = document.createElementNS(svgNamespace, 'path');
        glyph.setAttribute('d', rune[1]);
        glyph.setAttribute('fill', 'none');
        glyph.setAttribute('stroke', 'white');
        glyph.setAttribute('stroke-linejoin', 'round');
        glyph.setAttribute('stroke-linecap', 'round');
        glyph.setAttribute('stroke-width', '2.8');
        icon.append(stone, glyph);
        return icon;
    }
    const use = document.createElementNS(svgNamespace, 'use');
    use.setAttribute('href', `${spriteUrl}#${iconName}`);
    icon.append(use);
    return icon;
}
const displayPreferenceKey = 'mwiDropDisplayMode';

// Collection category order in the game; items within each category use sortIndex.
const collectionCategories = ['currency', 'loot', 'scroll', 'labyrinth', 'dungeon_key', 'food', 'drink', 'ability_book', 'equipment', 'resource'];
const categoryOrder = new Map(collectionCategories.map((category, index) => [`/item_categories/${category}`, index]));

export function sortDropInventoryRows(rows) {
    return [...rows].sort((left, right) => {
        const leftItem = itemDetailMap[left.key];
        const rightItem = itemDetailMap[right.key];
        const leftCategory = categoryOrder.get(leftItem?.categoryHrid) ?? Infinity;
        const rightCategory = categoryOrder.get(rightItem?.categoryHrid) ?? Infinity;
        if (leftCategory !== rightCategory) return leftCategory - rightCategory;
        const leftIndex = Number.isFinite(leftItem?.sortIndex) ? leftItem.sortIndex : Infinity;
        const rightIndex = Number.isFinite(rightItem?.sortIndex) ? rightItem.sortIndex : Infinity;
        if (leftIndex !== rightIndex) return leftIndex - rightIndex;
        return String(left.key).localeCompare(String(right.key));
    });
}

function formatSmallDropQuantity(value) {
    const number = Number(value);
    const magnitude = Math.abs(number);
    if (magnitude > 0 && magnitude < 0.001) return number < 0 ? '>-0.001' : '<0.001';
    if (magnitude > 0 && magnitude < 0.1) return number.toFixed(3);
    return null;
}

export function formatDropIconQuantity(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return '0';
    const smallQuantity = formatSmallDropQuantity(number);
    if (smallQuantity !== null) return smallQuantity;
    const magnitude = Math.abs(number);
    if (magnitude > 1000000) return `${(number / 1000000).toFixed(2)}M`;
    if (magnitude > 100000) return `${(number / 1000).toFixed(0)}K`;
    return number.toLocaleString(undefined, {
        useGrouping: false,
        minimumFractionDigits: magnitude > 0.1 && magnitude < 100 ? 2 : 0,
        maximumFractionDigits: magnitude < 100 ? 2 : 0,
    });
}

export function createDropInventory(rows, { itemName, formatQuantity, labels = { icons: '图标', text: '纯文字' } }) {
    const root = document.createElement('div');
    root.className = 'drop-inventory';
    const controls = document.createElement('div');
    controls.className = 'drop-inventory-modes';
    const grid = document.createElement('div');
    grid.className = 'drop-inventory-grid';
    grid.setAttribute('role', 'list');
    const list = document.createElement('div');
    list.className = 'drop-inventory-list';
    list.setAttribute('role', 'list');
    const detail = document.createElement('div');
    detail.className = 'drop-inventory-detail small mt-2';
    detail.setAttribute('aria-live', 'polite');
    detail.hidden = true;
    const setMode = mode => {
        root.dataset.mode = mode;
        grid.hidden = mode !== 'icons';
        list.hidden = mode !== 'text';
        detail.hidden = true;
        controls.querySelectorAll('button').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.mode === mode)));
    };
    for (const mode of ['icons', 'text']) {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.mode = mode;
        button.textContent = labels[mode];
        button.addEventListener('click', () => {
            setMode(mode);
            try { localStorage.setItem(displayPreferenceKey, mode); } catch { /* Storage may be unavailable. */ }
        });
        controls.append(button);
    }
    for (const { key, value } of sortDropInventoryRows(rows)) {
        const name = itemName(key);
        const fullQuantity = Number(value).toLocaleString(undefined, { maximumSignificantDigits: 16 });
        const description = `${name} × ${fullQuantity}`;
        const entry = document.createElement('div');
        entry.setAttribute('role', 'listitem');
        const tile = document.createElement('button');
        tile.type = 'button';
        tile.className = 'drop-inventory-tile';
        tile.dataset.itemHrid = key;
        tile.dataset.quantity = String(value);
        tile.title = description;
        tile.setAttribute('aria-label', description);
        const icon = createDropIcon(key);
        if (icon) {
            tile.append(icon);
        } else {
            const label = document.createElement('span');
            label.className = 'drop-inventory-fallback';
            label.textContent = name;
            tile.append(label);
        }
        const quantity = document.createElement('span');
        quantity.className = 'drop-inventory-quantity';
        quantity.setAttribute('aria-hidden', 'true');
        quantity.textContent = formatDropIconQuantity(value);
        tile.append(quantity);
        const showDetail = () => { detail.textContent = tile.title; detail.dataset.itemHrid = key; detail.hidden = false; };
        tile.addEventListener('click', showDetail);
        tile.addEventListener('focus', showDetail);
        entry.append(tile);
        grid.append(entry);
        const textRow = document.createElement('div');
        textRow.className = 'drop-inventory-text-row';
        textRow.setAttribute('role', 'listitem');
        textRow.dataset.itemHrid = key;
        const textName = document.createElement('span');
        textName.className = 'drop-inventory-text-name';
        textName.textContent = name;
        const textQuantity = document.createElement('span');
        textQuantity.textContent = formatSmallDropQuantity(value) ?? formatQuantity(value, key);
        textRow.append(textName, textQuantity);
        list.append(textRow);
    }
    let mode = 'icons';
    try { if (localStorage.getItem(displayPreferenceKey) === 'text') mode = 'text'; } catch { /* Use icons by default. */ }
    setMode(mode);
    root.append(controls, grid, list, detail);
    return root;
}

export function updateDropInventoryLabels(root, itemName, labels) {
    if (labels) root.querySelectorAll('.drop-inventory-modes button').forEach(button => {
        button.textContent = labels[button.dataset.mode];
    });
    root.querySelectorAll('.drop-inventory-text-row').forEach(row => {
        row.querySelector('.drop-inventory-text-name').textContent = itemName(row.dataset.itemHrid);
    });
    root.querySelectorAll('.drop-inventory-tile').forEach(tile => {
        const name = itemName(tile.dataset.itemHrid);
        const amount = Number(tile.dataset.quantity).toLocaleString(undefined, { maximumSignificantDigits: 16 });
        tile.title = `${name} × ${amount}`;
        tile.setAttribute('aria-label', tile.title);
        const fallback = tile.querySelector('.drop-inventory-fallback');
        if (fallback) fallback.textContent = name;
        const detail = tile.closest('.drop-inventory').querySelector('.drop-inventory-detail');
        if (detail.dataset.itemHrid === tile.dataset.itemHrid) detail.textContent = tile.title;
    });
}
