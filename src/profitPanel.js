import { estimateProfit, loadMarket, profitItems } from './combatProfit.js';

const money = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });
const quantity = new Intl.NumberFormat(undefined, { maximumFractionDigits: 6 });

function element(tag, text, classes = '') {
    const node = document.createElement(tag);
    node.textContent = text;
    node.className = classes;
    return node;
}

function button(text, action) {
    const node = element('button', text);
    node.type = 'button';
    node.addEventListener('click', action);
    return node;
}

export function createProfitPanel(root, { getDefinition, itemName, translate: t }) {
    let side = 'ask';
    let current;
    function clear() {
        current = null;
        root.replaceChildren();
    }

    async function request(data, refresh = false) {
        data.loading = true;
        data.failed = false;
        render();
        try {
            data.snapshot = await loadMarket(refresh);
        } catch {
            data.failed = true;
        } finally {
            data.loading = false;
            if (current === data) render();
        }
    }

    function show(result, player, drops, hours) {
        if (!(hours > 0)) return clear();
        current = { items: profitItems(result, player, drops, getDefinition), hours, dungeon: result.isDungeon };
        void request(current);
    }

    function render() {
        if (!current) return;
        const { snapshot, items, hours, loading, failed, dungeon } = current;
        const expanded = root.querySelector('details')?.open;
        const heading = element('div', '', 'd-flex align-items-center justify-content-between flex-wrap gap-1 mb-1');
        const modes = element('div', '', 'drop-inventory-modes mt-0');
        for (const mode of ['ask', 'bid']) {
            const toggle = button(t(mode), () => {
                side = mode;
                render();
                root.querySelector('[aria-pressed="true"]').focus({ preventScroll: true });
            });
            toggle.title = t(mode + 'Hint');
            toggle.setAttribute('aria-pressed', String(mode === side));
            modes.append(toggle);
        }
        heading.append(element('b', t('title')), modes);
        root.replaceChildren(heading);
        const status = element('div', '', 'd-flex align-items-center flex-wrap gap-2 profit-note');
        if (snapshot) {
            const { rows, income, supplies, keys, profit } = estimateProfit(items, snapshot.marketData, side);
            const line = (key, amount, style = '') => {
                const row = element('div', '', 'd-flex justify-content-between gap-2 ' + style);
                row.append(element('span', t(key)), element('span', money.format(amount)));
                root.append(row);
            };
            line('income', income);
            line('supplies', supplies);
            if (items.keys.size) line('keys', keys);
            line('profit', profit, 'profit-total');
            line('daily', profit * 24 / hours, 'fw-bold');
            const missing = rows.filter(row => row.amount === null);
            if (missing.length) root.append(element('div', t('missing') + ' · ' + missing.map(r => itemName(r.id)).join(', '), 'profit-note'));
            const details = element('details', '', 'small mt-1');
            details.open = !!expanded;
            details.append(element('summary', t('details')), element('p', t(side + 'Hint') + ' · ' + t('rules'), 'profit-note mb-1'));
            if (dungeon) details.append(element('p', t('dungeon'), 'profit-note mb-1'));
            for (const group of ['income', 'supplies', 'keys']) {
                const entries = rows.filter(row => row.group === group);
                if (!entries.length) continue;
                const grid = element('div', '', 'profit-detail mt-2');
                grid.append(element('b', t(group)), element('b', t('unit')), element('b', t('subtotal')));
                for (const { id, count, price, amount } of entries.sort((a, b) => b.amount - a.amount)) {
                    grid.append(element('span', itemName(id) + ' × ' + quantity.format(count)),
                        element('span', price === null ? '—' : quantity.format(price)),
                        element('span', amount === null ? '—' : money.format(amount)));
                }
                details.append(grid);
            }
            root.append(details);
            status.append(element('span', new Date(snapshot.timestamp * 1000).toLocaleString()));
        }
        if (loading || failed) status.append(element('span', t(loading ? 'loading' : 'failed')));
        if (!loading) {
            const refresh = button(t('refresh'), () => request(current, true));
            refresh.className = 'border-0 bg-transparent p-0 text-decoration-underline';
            refresh.style.color = 'inherit';
            status.append(refresh);
        }
        root.append(status);
    }

    return { clear, show, render };
}
