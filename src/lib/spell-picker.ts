/**
 * The spell picker: the Charm picker's twin, for sorcery and necromancy.
 *
 * One chip per circle this type can learn. Click a spell to put it on the sheet or
 * take it off. Like the Charm picker it never refuses: a spell from a circle the
 * character has not been initiated into is taken, with a note saying so.
 */
import { loadSet, loadText, setForKind, spellDetailHtml, type Spell, type SpellSet } from './spells';

export interface Circle { id: string; name: string; kind: string }

export interface SpellPickerOpts {
  circles: Circle[];
  /** Keys already on the sheet, as "setId:spellId". */
  owned: () => Set<string>;
  /** Circles the character has been initiated into. */
  initiated: () => Record<string, boolean>;
  onToggle: (set: SpellSet, spell: Spell, circle: Circle, add: boolean) => void;
}

const esc = (s: any) =>
  String(s ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

export async function openSpellPicker(opts: SpellPickerOpts) {
  const dlg = document.createElement('dialog');
  dlg.className = 'charm-picker spell-picker';
  dlg.innerHTML =
    `<header><h2>Spells</h2><button type="button" class="btn tiny" data-close>Done</button></header>`
    + `<nav class="cp-sets"></nav>`
    + `<div class="cp-tools">`
    + `<input type="search" class="cp-search" placeholder="Search this circle" />`
    + `<label class="cp-only"><input type="checkbox" class="cp-avail" /> only circles I know</label>`
    + `<span class="cp-count"></span>`
    + `</div>`
    + `<div class="cp-body"><p class="cp-note">Loading…</p></div>`;
  document.body.appendChild(dlg);
  dlg.showModal();

  const body = dlg.querySelector('.cp-body') as HTMLElement;
  const search = dlg.querySelector('.cp-search') as HTMLInputElement;
  const nav = dlg.querySelector('.cp-sets') as HTMLElement;
  const close = () => { dlg.close(); dlg.remove(); };
  dlg.querySelector('[data-close]')!.addEventListener('click', close);
  dlg.addEventListener('cancel', (ev) => { ev.preventDefault(); close(); });
  dlg.addEventListener('click', (ev) => { if (ev.target === dlg) close(); });

  if (!opts.circles.length) {
    body.innerHTML = '<p class="cp-note">This type learns no sorcery or necromancy.</p>';
    return;
  }

  let query = '';
  let onlyKnown = false;
  let circle: Circle = opts.circles.find((c) => opts.initiated()[c.id]) || opts.circles[0];
  let set: SpellSet | null = null;
  const open = new Set<string>();
  const text: Record<string, Record<string, string>> = {};

  // Counts per circle, filled in as the two lists arrive.
  const counts: Record<string, number> = {};
  const drawChips = () => {
    const known = opts.initiated();
    nav.innerHTML = opts.circles
      .filter((c) => !onlyKnown || known[c.id])
      .map((c) => `<button type="button" class="cp-chip${c.id === circle.id ? ' on' : ''}" data-circle="${esc(c.id)}"`
        + ` title="${known[c.id] ? 'Initiated' : 'Not initiated yet'}">`
        + `${esc(c.name)}<small>${counts[c.id] ?? ''}</small></button>`).join('')
      || '<p class="cp-note">No circle initiated yet.</p>';
  };
  for (const kind of new Set(opts.circles.map((c) => setForKind(c.kind)))) {
    loadSet(kind).then((s) => {
      for (const sp of s.spells) counts[sp.c] = (counts[sp.c] || 0) + 1;
      drawChips();
    }).catch(() => {});
  }
  drawChips();

  nav.addEventListener('click', (ev) => {
    const chip = (ev.target as HTMLElement).closest<HTMLElement>('[data-circle]');
    if (!chip) return;
    const next = opts.circles.find((c) => c.id === chip.dataset.circle);
    if (next) void show(next);
  });
  search.addEventListener('input', () => { query = search.value.trim().toLowerCase(); render(); });
  (dlg.querySelector('.cp-avail') as HTMLInputElement).addEventListener('change', (ev) => {
    onlyKnown = (ev.target as HTMLInputElement).checked;
    const known = opts.initiated();
    if (onlyKnown && !known[circle.id]) {
      const first = opts.circles.find((c) => known[c.id]);
      if (first) { void show(first); return; }
    }
    drawChips();
  });

  body.addEventListener('click', async (ev) => {
    const target = ev.target as HTMLElement;
    const more = target.closest<HTMLElement>('[data-more]');
    if (more) {
      const id = more.dataset.more!;
      if (open.has(id)) open.delete(id); else open.add(id);
      if (open.has(id) && set && !text[set.id]) {
        text[set.id] = await loadText(set.id).catch(() => ({}));
      }
      render();
      return;
    }
    const row = target.closest<HTMLElement>('[data-spell]');
    if (!row || !set) return;
    const spell = set.spells.find((s) => s.id === row.dataset.spell);
    if (!spell) return;
    opts.onToggle(set, spell, circle, !opts.owned().has(`${set.id}:${spell.id}`));
    render();
  });

  async function show(next: Circle) {
    circle = next;
    drawChips();
    body.innerHTML = '<p class="cp-note">Loading…</p>';
    try {
      set = await loadSet(setForKind(circle.kind));
    } catch {
      body.innerHTML = '<p class="cp-note">That list could not be loaded.</p>';
      return;
    }
    query = '';
    search.value = '';
    open.clear();
    render();
  }

  function render() {
    if (!set) return;
    const owned = opts.owned();
    const inCircle = set.spells.filter((s) => s.c === circle.id);
    const shown = inCircle.filter((s) => !query
      || (s.n + ' ' + (s.target || '')).toLowerCase().includes(query));
    (dlg.querySelector('.cp-count') as HTMLElement).textContent = `${shown.length} of ${inCircle.length}`;
    if (!shown.length) {
      body.innerHTML = '<p class="cp-note">Nothing matches.</p>';
      return;
    }
    const warn = opts.initiated()[circle.id] ? '' : `Not initiated into the ${circle.name} yet.`;
    // Said once for the circle, not on every row: it is the same for all of them.
    let html = `<h4 class="cp-tree">${esc(circle.name)}</h4>`
      + (warn ? `<div class="cp-warn">${esc(warn)}</div>` : '')
      + `<div class="cp-tablewrap"><table class="cp-table">`
      + `<thead><tr><th></th><th>Spell</th><th>Cost</th><th>Target</th><th></th></tr></thead><tbody>`;
    for (const s of shown) {
      const has = owned.has(`${set.id}:${s.id}`);
      const isOpen = open.has(s.id);
      html += `<tr class="cp-trow${has ? ' has' : ''}" data-spell="${esc(s.id)}"`
        + ` title="${has ? 'Remove from the sheet' : 'Add to the sheet'}">`
        + `<td class="cp-tcell-tick"><span class="cp-tick">${has ? '✓' : '+'}</span></td>`
        + `<td class="cp-tname">${esc(s.n)}</td>`
        + `<td>${esc(s.cost || '')}</td>`
        + `<td>${esc(s.target || '')}</td>`
        + `<td class="cp-tcell-more"><button type="button" class="cp-more" data-more="${esc(s.id)}"`
        + ` aria-expanded="${isOpen}" title="Show the rules">${isOpen ? '▾' : '▸'}</button></td>`
        + `</tr>`;
      if (isOpen) {
        html += `<tr class="cp-tdetail"><td colspan="5">`
          + spellDetailHtml(s, set, circle.name, text[set.id]?.[s.id]) + `</td></tr>`;
      }
    }
    body.innerHTML = html + `</tbody></table></div>`;
  }

  await show(circle);
}
