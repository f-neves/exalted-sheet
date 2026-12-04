/**
 * The published Charm lists.
 *
 * The data lives in public/charms/ rather than in src/data/, so none of it is in
 * the bundle: a set is fetched the first time the picker shows it, and a set's
 * prose only when a charm is opened. Everything under public/charms is generated
 * by tools/build_charms.py from the PDFs; nothing here is hand-edited.
 */
import ABILITIES from '../data/abilities.json';
import ATTRIBUTES from '../data/attributes.json';

const TRAIT_NAME: Record<string, string> = Object.fromEntries(
  [...ABILITIES, ...ATTRIBUTES].map((a: any) => [a.id, a.name]));

export interface CharmMin { traits?: Record<string, number>; essence?: number; any?: number }

export interface Charm {
  id: string;
  /** Name. */
  n: string;
  /** Tree id. */
  t: string;
  min?: CharmMin;
  cost?: string;
  type?: string;
  /** Keywords. */
  kw?: string;
  /** Duration. */
  dur?: string;
  /** Prerequisite charms, as printed. */
  pre?: string;
  /** Prerequisites resolved to charm ids in the same set. */
  preIds?: string[];
  /**
   * Alternative prerequisites: a list of AND-lists, satisfied when any one inner list is
   * fully owned. Used by Fivefold Shadow Hand Style, where Share-(Element) opens more than
   * one way into a kata. When present, it supersedes preIds for the "missing" check.
   */
  preAlt?: string[][];
  /** For a Charm written once for every Ability, the printed entry it was made from.
   *  Its rules text is filed under that id. */
  base?: string;
  /** Source book. */
  src?: string;
  /** Page in the source PDF. */
  p?: number;
}

export interface Tree {
  id: string;
  name: string;
  /** Subtitle, e.g. a Sidereal tree's college. */
  sub?: string;
  /** Caste, Aspect, Attribute or other heading the tree sits under. */
  group?: string;
  /** Ability or Attribute this tree is bought against, when there is one. */
  trait?: string;
  traitKind?: 'ability' | 'attribute';
}

export interface CharmSet {
  id: string;
  name: string;
  kind: 'native' | 'martial-arts';
  /** Which Exalt type these are native to. */
  splat?: string;
  /** Which tier of martial arts. */
  tier?: 'terrestrial' | 'celestial' | 'sidereal';
  trees: Tree[];
  charms: Charm[];
}

export interface SetInfo {
  id: string; name: string; kind: 'native' | 'martial-arts';
  splat?: string; tier?: string; count: number; trees: number;
}

const BASE = import.meta.env.BASE_URL;
const sets = new Map<string, Promise<CharmSet>>();
const texts = new Map<string, Promise<Record<string, string>>>();
let index: Promise<SetInfo[]> | null = null;

async function grab<T>(path: string): Promise<T> {
  const res = await fetch(`${BASE}charms/${path}`);
  if (!res.ok) throw new Error(`charms: ${path} -> ${res.status}`);
  return res.json();
}

export function loadIndex(): Promise<SetInfo[]> {
  index = index || grab<{ sets: SetInfo[] }>('index.json').then((d) => d.sets)
    .catch((e) => { index = null; throw e; });
  return index;
}

/**
 * One Charm per Ability (or Attribute) from each entry printed as "(Ability)".
 *
 * The books print an Excellency once, "First (Ability) Excellency", but a character
 * buys it for one Ability at a time and can own it for several. So every such entry
 * whose own tree belongs to no trait is written out once per trait tree of the set,
 * and each copy goes into that trait's tree: "First Resistance Excellency" sits under
 * Resistance, is favored when Resistance is, and can be owned alongside the Melee one.
 *
 * A copy's id is the printed id plus "--<trait>", which is what a sheet stores; its
 * rules text stays under the printed id (see proseId). Prerequisites follow the copy:
 * "(Ability) Essence Flow" means this Ability's, and "Any (Ability) Excellency" is met
 * by any of this Ability's basic Excellencies.
 */
const SLOT = /\((Ability|Attribute)\)/g;
const ORDINALS = ['first', 'second', 'third'];

export function expandPerTrait(set: CharmSet): CharmSet {
  const traitTrees = new Map<string, Tree>();
  for (const t of set.trees) {
    if (t.trait && t.traitKind && !traitTrees.has(t.trait)) traitTrees.set(t.trait, t);
  }
  const plainTree = new Set(set.trees.filter((t) => !t.trait).map((t) => t.id));
  const kindOf = (c: Charm) => (c.n.match(/\((Ability|Attribute)\)/)?.[1] || '').toLowerCase();
  const templates = set.charms.filter((c) => plainTree.has(c.t) && kindOf(c)
    && [...traitTrees.values()].some((t) => t.traitKind === kindOf(c)));
  if (!templates.length) return set;

  const isTemplate = new Set(templates.map((c) => c.id));
  const basics = templates.filter((c) => !c.pre && ORDINALS.some((o) => c.n.toLowerCase().startsWith(o + ' ')));
  const basicByOrdinal = (o: string) => basics.find((c) => c.n.toLowerCase().startsWith(o + ' '));

  const copies: Charm[] = [];
  for (const tree of traitTrees.values()) {
    const trait = tree.trait!;
    const name = TRAIT_NAME[trait] || tree.name;
    const idOf = (id: string) => (isTemplate.has(id) ? `${id}--${trait}` : id);
    for (const c of templates) {
      if (kindOf(c) !== tree.traitKind) continue;
      const copy: Charm = {
        ...c, id: `${c.id}--${trait}`, n: c.n.replace(SLOT, name), t: tree.id, base: c.id,
      };
      if (c.pre) copy.pre = c.pre.replace(SLOT, name);
      if (c.min?.any) {
        const { any, ...rest } = c.min;
        copy.min = { ...rest, traits: { ...(rest.traits || {}), [trait]: any } };
      }
      delete copy.preIds;
      delete copy.preAlt;
      const low = (c.pre || '').toLowerCase();
      if (c.preIds?.length) {
        copy.preIds = c.preIds.map(idOf);
      } else if (basics.length && /\bany\b/.test(low) && low.includes('excellency')) {
        copy.preAlt = basics.map((b) => [idOf(b.id)]);
      } else if (low.includes('excellency')) {
        // "Second (Ability) Excellency", "First ... or Third (Ability) Excellency": the
        // Dragon-Blooded print their Excellencies under other names, so match by ordinal.
        const named = ORDINALS.filter((o) => new RegExp(`\\b${o}\\b`).test(low))
          .map(basicByOrdinal).filter(Boolean).map((b) => idOf(b!.id));
        if (named.length > 1 && /\bor\b/.test(low)) copy.preAlt = named.map((id) => [id]);
        else if (named.length) copy.preIds = named;
      }
      copies.push(copy);
    }
  }
  // Charms elsewhere that ask for "Any Melee Excellency" (plus, maybe, other Charms)
  // now have something to point at: any one of Melee's basic Excellencies.
  const made = new Set(copies.map((c) => c.id));
  const traitByName = new Map(Object.entries(TRAIT_NAME).map(([id, n]) => [n.toLowerCase(), id]));
  const rest = set.charms.filter((c) => !isTemplate.has(c.id)).map((c) => {
    const m = c.preAlt ? null : (c.pre || '').match(/\bany ([a-z][a-z ]*?) excellency\b/i);
    const trait = m && traitByName.get(m[1].toLowerCase());
    const own = trait ? basics.map((b) => `${b.id}--${trait}`).filter((id) => made.has(id)) : [];
    return own.length ? { ...c, preAlt: own.map((id) => [id, ...(c.preIds || [])]) } : c;
  });
  return { ...set, charms: [...copies, ...rest] };
}

/** Where a Charm's rules text is filed: copies made by expandPerTrait share their
 *  printed entry's text. Works on a bare id too, for rows saved on a sheet. */
export const proseId = (c: Charm | string) =>
  typeof c === 'string' ? c.split('--')[0] : (c.base || c.id);

export function loadSet(id: string): Promise<CharmSet> {
  if (!sets.has(id)) {
    sets.set(id, grab<CharmSet>(`${id}.json`)
      .then(expandPerTrait)
      .then((set) => { ready.set(id, set); return set; })
      .catch((e) => { sets.delete(id); throw e; }));
  }
  return sets.get(id)!;
}

export function loadText(id: string): Promise<Record<string, string>> {
  if (!texts.has(id)) {
    texts.set(id, grab<Record<string, string>>(`${id}.text.json`)
      .catch((e) => { texts.delete(id); throw e; }));
  }
  return texts.get(id)!;
}

/** A set already fetched, for synchronous lookups during a render. */
const ready = new Map<string, CharmSet>();
export function cached(id: string): CharmSet | null { return ready.get(id) || null; }
export const warm = loadSet;

/**
 * The sets on offer, native one first.
 *
 * Every type may buy from every set: the Storyteller polices what a character can
 * actually learn, and the price is what changes here, not the availability.
 */
export function setsFor(splatId: string, all: SetInfo[]): SetInfo[] {
  const TIER: Record<string, number> = { terrestrial: 0, celestial: 1, sidereal: 2 };
  const rank = (s: SetInfo) => (s.splat === splatId ? 0 : s.kind === 'martial-arts' ? 1 : 2);
  return [...all].sort((a, b) =>
    rank(a) - rank(b)
    || (TIER[a.tier || ''] ?? 0) - (TIER[b.tier || ''] ?? 0)
    || a.name.localeCompare(b.name));
}

/**
 * Which XP price a set carries for this character.
 *
 * Sidereal Martial Arts have a price of their own; a type's own Charms and the
 * ordinary martial arts are Charms; anything else is an out-of-type Charm.
 */
export function categoryFor(set: { kind: string; splat?: string; tier?: string },
                            splatId: string): string {
  if (set.tier === 'sidereal') return 'sidereal-ma';
  if (set.kind === 'martial-arts') return 'native';
  return set.splat === splatId ? 'native' : 'other';
}

export interface Problem { kind: 'trait' | 'essence' | 'prereq'; text: string }

/**
 * What this character is short of for a charm. Never blocks a purchase: the sheet
 * says what is missing and leaves the decision to the table.
 */
export function problemsFor(
  charm: Charm,
  set: CharmSet,
  sheet: { abils: Record<string, any>; attrs: Record<string, any>; essence: { v: number };
           crafts?: any[]; owned: Set<string> },
  traitName: (id: string) => string,
): Problem[] {
  const out: Problem[] = [];
  const rating = (id: string) => {
    if (id === 'craft') {
      return (sheet.crafts || []).reduce((m: number, c: any) => Math.max(m, c?.v || 0), 0);
    }
    return sheet.abils[id]?.v ?? sheet.attrs[id]?.v ?? 0;
  };

  for (const [id, need] of Object.entries(charm.min?.traits || {})) {
    const has = rating(id);
    if (has < need) out.push({ kind: 'trait', text: `${traitName(id)} ${need} (you have ${has})` });
  }
  const ess = charm.min?.essence || 0;
  if (ess && (sheet.essence?.v || 0) < ess) {
    out.push({ kind: 'essence', text: `Essence ${ess} (you have ${sheet.essence?.v || 0})` });
  }
  const nameOf = (id: string) => set.charms.find((c) => c.id === id)?.n || id;
  const held = (id: string) => sheet.owned.has(`${set.id}:${id}`);

  if (charm.preAlt?.length) {
    // Satisfied when any one path is fully owned; otherwise name the gaps in the best path.
    // The character's element is the one whose Adept Gesture she owns, so a path anchored on
    // an owned Adept Gesture wins (it is her way in): that keeps the hint on her own element
    // instead of steering her toward a foreign one. Then fewest missing, then most owned.
    const anchored = (ids: string[]) => ids.some((id) => id.endsWith('-adept-gesture') && held(id));
    const paths = charm.preAlt.map((ids) => ({
      missing: ids.filter((id) => !held(id)), size: ids.length, anchor: anchored(ids),
    }));
    const best = paths.sort((a, b) =>
      (Number(b.anchor) - Number(a.anchor))
      || (a.missing.length - b.missing.length)
      || (b.size - b.missing.length) - (a.size - a.missing.length))[0];
    const owned = paths.some((p) => !p.missing.length);
    if (!owned && paths.every((p) => p.size === 1) && paths.length > 1) {
      // "Any Excellency": any one of them will do, so name them all.
      const names = charm.preAlt.map((ids) => nameOf(ids[0]));
      out.push({ kind: 'prereq', text: `one of ${names.join(' / ')} first` });
    } else if (best && best.missing.length) {
      out.push({ kind: 'prereq', text: `${best.missing.map(nameOf).join(', ')} first` });
    }
  } else {
    const missing = (charm.preIds || []).filter((id) => !held(id));
    if (missing.length) {
      out.push({ kind: 'prereq', text: `${missing.map(nameOf).join(', ')} first` });
    }
  }
  return out;
}

/** "Melee 3, Essence 2" from the parsed minimums, for a compact row. */
export function minsLabel(charm: Charm, traitName: (id: string) => string): string {
  const parts = Object.entries(charm.min?.traits || {}).map(([id, n]) => `${traitName(id)} ${n}`);
  if (charm.min?.any) parts.push(`(Ability) ${charm.min.any}`);
  if (charm.min?.essence) parts.push(`Essence ${charm.min.essence}`);
  return parts.join(', ');
}
