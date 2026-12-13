import talismanText from './combatsimulator/testdata/talismanText.json';
import { TALISMAN_DATA, normalizeTalismans, talismanBeltDetails, formatTalismanValue } from './talismans.js';

const chinese = {
    ability_damage: '技能伤害', ability_haste: '技能急速', armor: '护甲', armor_penetration: '护甲穿透',
    attack_experience: '攻击经验', attack_speed: '攻击速度', auto_attack_damage: '普攻伤害', cast_speed: '施法速度',
    combat_drop_rate: '战斗掉落率', combat_experience: '战斗经验', combat_rare_find: '稀有发现',
    critical_damage: '暴击伤害', critical_rate: '暴击率', damage_taken: '承伤降低', defense_experience: '防御经验',
    defensive_damage: '防御伤害', elemental_amplify: '元素增幅', elemental_penetration: '元素穿透',
    elemental_resistance: '元素抗性', healing_amplify: '治疗增幅', hp_regen: '生命恢复',
    intelligence_experience: '智力经验', magic_accuracy: '魔法精准度', magic_damage: '魔法伤害',
    magic_evasion: '魔法闪避', magic_experience: '魔法经验', max_hitpoints: '最大生命', max_manapoints: '最大法力',
    melee_accuracy: '近战精准度', melee_damage: '近战伤害', melee_evasion: '近战闪避', melee_experience: '近战经验',
    mp_regen: '法力恢复', physical_amplify: '物理增幅', ranged_accuracy: '远程精准度',
    ranged_damage: '远程伤害', ranged_evasion: '远程闪避', ranged_experience: '远程经验',
    stamina_experience: '耐力经验', tenacity: '韧性', thorns: '荆棘', threat: '威胁',
};
export function getTalismanModifierLabel(hrid, language = document.documentElement.lang || 'zh') {
    const key = hrid.split('/').pop();
    const locale = language.startsWith('zh') ? 'zh' : 'en';
    const detail = TALISMAN_DATA.modifiers[hrid];
    const name = talismanText.modifiers[key]?.[locale].name
        ?? (locale === 'zh' ? chinese[key] || detail?.name || key : detail?.name || key);
    return detail?.groupHrid === '/talisman_modifier_groups/special' ? `✦ ${name}` : name;
}

export function getTalismanModifierDescription(hrid, grade, power = 0, language = document.documentElement.lang || 'zh') {
    const key = hrid.split('/').pop();
    const locale = language.startsWith('zh') ? 'zh' : 'en';
    const template = talismanText.modifiers[key]?.[locale].description;
    if (!template) return '';
    const value = formatTalismanValue(hrid, grade, power).replace(/^\+/, '');
    return template.replaceAll('{{value}}', value).replaceAll('{{maxHitpoints}}', '10,000');
}

export function createTalismanPanel(container, { onChange, isEnabled, getLanguage }) {
    let config = normalizeTalismans(), language;
    const text = (zh, en) => getLanguage().startsWith('zh') ? zh : en;
    const element = (tag, className = '', value) => {
        const result = document.createElement(tag); result.className = className;
        if (value !== undefined) result.textContent = value;
        return result;
    };
    function render() {
        language = getLanguage();
        const enabled = isEnabled(), belt = talismanBeltDetails(config);
        const existingSlots = [...container.querySelectorAll('details')];
        const openSlots = new Set(existingSlots.filter(details => details.open).map(details => Number(details.dataset.slotIndex)));
        container.replaceChildren();
        const title = element('div', 'fw-bold mb-1', text('战斗符石', 'Combat Talismans'));
        container.append(title, element('div', 'small text-secondary mb-2', enabled
            ? text('按测试服数值生效；配置随队伍保存。', 'Test server values; saved with the team.')
            : text('可自由配置；仅在测试服模式参与计算。', 'Always editable; applied only in test server mode.')));
        const fieldset = element('fieldset');
        const beltRow = element('div', 'd-flex gap-1 mb-1');
        const beltSelect = element('select', 'form-select form-select-sm');
        beltSelect.id = 'selectTalismanBelt'; beltSelect.setAttribute('aria-label', text('符石腰带', 'Talisman belt'));
        beltSelect.add(new Option(text('无腰带', 'No belt'), ''));
        for (const item of Object.values(TALISMAN_DATA.belts).sort((a, b) => a.sortIndex - b.sortIndex)) {
            const key = 'itemNames.' + item.hrid;
            const option = new Option(i18next.t(key, { defaultValue: item.name }), item.hrid);
            option.dataset.i18n = key;
            beltSelect.add(option);
        }
        beltSelect.value = config.belt.hrid;
        const enhancement = element('input', 'form-control form-control-sm');
        Object.assign(enhancement, { id: 'inputTalismanBeltEnhancement', type: 'number', min: 0, max: 20, value: config.belt.enhancementLevel });
        enhancement.style.width = '4.3rem'; enhancement.setAttribute('aria-label', text('符石腰带强化', 'Belt enhancement'));
        beltSelect.addEventListener('change', () => { config.belt.hrid = beltSelect.value; changed(); });
        enhancement.addEventListener('change', () => { config.belt.enhancementLevel = Number(enhancement.value); changed(); });
        beltRow.append(beltSelect, enhancement); fieldset.append(beltRow);
        fieldset.append(element('div', 'small text-secondary mb-2', text(`${belt.slots} 个槽位 · 强度 +${Number((belt.power * 100).toFixed(2))}%`, `${belt.slots} slots · Power +${Number((belt.power * 100).toFixed(2))}%`)));
        for (const stone of config.slots) {
            const details = element('details', 'border rounded p-1 mb-1'); details.dataset.slotIndex = stone.slotIndex;
            details.open = existingSlots.length ? openSlots.has(stone.slotIndex) : stone.slotIndex === 1 || stone.modifiers.length > 0;
            const locked = stone.slotIndex > belt.slots;
            details.append(element('summary', 'small fw-semibold', text(`符石 ${stone.slotIndex}${locked ? ' · 未解锁' : ''}`, `Talisman ${stone.slotIndex}${locked ? ' · Locked' : ''}`)));
            const controls = element('fieldset');
            const editorRows = stone.editorRows ?? Array.from({ length: TALISMAN_DATA.maxModifierCount }, (_, index) => ({
                hrid: stone.modifiers[index]?.hrid ?? '', grade: stone.modifiers[index]?.grade ?? 1,
            }));
            for (let index = 0; index < TALISMAN_DATA.maxModifierCount; index++) {
                const modifier = editorRows[index];
                const row = element('div', 'mt-1');
                const inputs = element('div', 'd-flex flex-wrap gap-1');
                const selection = element('div', 'position-relative flex-grow-1');
                Object.assign(selection.style, { minWidth: '0', flexBasis: '11rem' });
                const select = element('select', 'form-select');
                Object.assign(select.style, { minWidth: '0', paddingRight: '5.5rem', textOverflow: 'ellipsis' });
                select.id = `selectTalismanModifier_${stone.slotIndex}_${index}`;
                select.setAttribute('aria-label', text(`符石 ${stone.slotIndex} 词条 ${index + 1}`, `Talisman ${stone.slotIndex} modifier ${index + 1}`));
                select.add(new Option(text('空词条', 'Empty'), ''));
                for (const detail of Object.values(TALISMAN_DATA.modifiers).sort((a, b) => a.sortIndex - b.sortIndex)) {
                    const option = new Option(getTalismanModifierLabel(detail.hrid, language), detail.hrid);
                    option.disabled = editorRows.some((entry, position) => position !== index && entry.hrid === detail.hrid);
                    select.add(option);
                }
                select.value = modifier?.hrid ?? '';
                const grade = element('input', 'form-control'); grade.style.width = '4rem';
                grade.id = `selectTalismanGrade_${stone.slotIndex}_${index}`;
                grade.setAttribute('aria-label', text(`符石 ${stone.slotIndex} 词条 ${index + 1} 品级`, `Talisman ${stone.slotIndex} modifier ${index + 1} grade`));
                Object.assign(grade, { type: 'number', min: 1, max: 6, step: 1, required: true, value: modifier.grade });
                const setModifier = () => {
                    stone.editorRows = editorRows.map((entry, position) => position === index
                        ? { hrid: select.value, grade: Number(grade.value) } : { ...entry });
                    changed();
                };
                select.addEventListener('change', setModifier);
                grade.addEventListener('change', () => {
                    const keepFocus = document.activeElement === grade;
                    setModifier();
                    if (keepFocus) container.querySelector(`#${grade.id}`)?.focus();
                });
                const value = element('span', 'position-absolute top-50 translate-middle-y text-end pe-none',
                    formatTalismanValue(modifier.hrid, modifier.grade, belt.power));
                value.classList.add('talisman-modifier-value');
                Object.assign(value.style, { right: '2.2rem', fontVariantNumeric: 'tabular-nums' });
                grade.style.flexShrink = '0';
                selection.append(select, value); inputs.append(selection, grade); row.append(inputs);
                const description = getTalismanModifierDescription(modifier.hrid, modifier.grade, belt.power, language);
                if (description) row.append(element('div', 'small mt-1 talisman-modifier-description', description));
                controls.append(row);
            }
            details.append(controls); fieldset.append(details);
        }
        container.append(fieldset);
    }
    function changed() { config = normalizeTalismans(config); render(); onChange(structuredClone(config)); }
    render();
    return {
        getConfig: () => structuredClone(config),
        setConfig(raw) { config = normalizeTalismans(raw); render(); },
        refresh() { render(); },
        updateLanguage() { if (language !== getLanguage()) render(); },
    };
}
