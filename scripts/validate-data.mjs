/**
 * Build gate over src/data. Catches the mistakes that are easy to make when hand-editing
 * the splat files: a typo'd Ability id in a caste list, a missing XP entry, a pool
 * coefficient keyed on something the engine doesn't understand.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { z } from 'zod';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => JSON.parse(readFileSync(join(ROOT, p), 'utf8'));

const stepSpec = z.object({
  mult: z.number(),
  base: z.number(),
  tiers: z.array(z.object({ from: z.number().int().min(1), mult: z.number(), base: z.number() })).optional(),
});
const costSpec = z.object({
  _doc: z.string().optional(),
  normal: z.number(),
  favored: z.number().optional(),
});
const ratedSpec = z.object({
  _doc: z.string().optional(),
  firstDot: z.number().optional(),
  favoredFirstDot: z.number().optional(),
  normal: stepSpec,
  favored: stepSpec.optional(),
});

const traitSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  name: z.string().min(1),
});

const attributeSchema = traitSchema.extend({
  group: z.enum(['physical', 'social', 'mental']),
});

const abilitySchema = traitSchema.extend({
  group: z.string(),
  attr: z.string(),
  sub: z.string().optional(),
});

const POOL_KEYS = ['essence', 'willpower', 'virtuesSum', 'highestVirtue',
                   'twoHighestVirtues', 'lowestVirtue', 'breeding', 'flat'];
const poolSchema = z.record(z.enum(POOL_KEYS), z.number());

const splatSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  name: z.string().min(1),
  order: z.number().int(),
  verified: z.boolean(),
  casteLabel: z.string().min(1),
  casteKind: z.enum(['ability', 'attribute', 'none']),
  favoredAbilities: z.object({ picks: z.number().int().min(0), always: z.array(z.string()) }),
  favoredAttributes: z.object({ picks: z.number().int().min(0), always: z.array(z.string()) }),
  craftTypes: z.array(z.string().min(1)),
  accent: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  accentSoft: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  castes: z.array(z.object({
    id: z.string().regex(/^[a-z0-9-]+$/),
    name: z.string().min(1),
    traits: z.array(z.string()),
    accent: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
    yozi: z.string().optional(),
  })),
  abilityGroups: z.array(z.object({
    id: z.string().regex(/^[a-z0-9-]+$/),
    name: z.string().min(1),
    abilities: z.array(z.string()),
  })).optional(),
  maxRating: z.record(z.string(), z.number().int().min(1)).optional(),
  floors: z.object({
    attribute: z.number().int().min(0),
    ability: z.number().int().min(0),
    virtue: z.number().int().min(0),
    willpower: z.number().int().min(0),
    essence: z.number().int().min(0),
    background: z.number().int().min(0),
  }),
  xp: z.object({
    attribute: z.object({ normal: stepSpec, favored: stepSpec.optional() }),
    ability: z.object({
      firstDot: z.number(), favoredFirstDot: z.number().optional(),
      normal: stepSpec, favored: stepSpec.optional(),
    }),
    virtue: z.object({ normal: stepSpec, favored: stepSpec.optional() }),
    willpower: z.object({ normal: stepSpec, favored: stepSpec.optional() }),
    essence: z.object({ normal: stepSpec, favored: stepSpec.optional() }),
    background: ratedSpec,
    backgroundMystic: ratedSpec,
    college: ratedSpec,
    specialty: costSpec,
    charm: costSpec,
    charmSiderealMA: costSpec,
    charmOther: costSpec,
    thaumaturgyDegree: costSpec,
    thaumaturgyProcedure: costSpec,
    mutation: costSpec,
    meritFlaw: costSpec,
    knack: costSpec.optional(),
    combo: costSpec,
    spell: z.record(z.string(), costSpec),
  }),
  creation: z.object({
    _doc: z.string().optional(),
    minVirtueDotsBought: z.number().int().min(0),
    willpowerCapFromVirtues: z.boolean(),
    favoredNeedOneDot: z.boolean(),
  }),
  astrology: z.object({
    enabled: z.boolean(),
    label: z.string().min(1),
    colleges: z.array(z.string().min(1)),
  }).optional(),
  sorcery: z.object({
    favoredAbility: z.string(),
    circles: z.array(z.object({
      id: z.string(), name: z.string(), kind: z.enum(['sorcery', 'necromancy']),
    })),
  }),
  pools: z.object({ personal: poolSchema, peripheral: poolSchema }),
  soak: z.object({ bashing: z.number(), lethal: z.number(), aggravated: z.number() }),
  dvRound: z.enum(['up', 'down']).optional(),
  limit: z.object({
    enabled: z.boolean(), label: z.string(), boxes: z.number().int().min(1), breakLabel: z.string(),
  }),
  anima: z.array(z.object({ range: z.string(), text: z.string() })),
}).passthrough();

const errors = [];
const warnings = [];

const attributes = z.array(attributeSchema).parse(read('src/data/attributes.json'));
const abilities = z.array(abilitySchema).parse(read('src/data/abilities.json'));
const virtues = z.array(traitSchema.extend({ flaw: z.string() })).parse(read('src/data/virtues.json'));
const backgrounds = z.array(traitSchema.extend({
  mystic: z.boolean(),
  splats: z.array(z.string()).optional(),
  note: z.string().optional(),
})).parse(read('src/data/backgrounds.json'));
const rules = read('src/data/rules.json');

// The table lists these by name; a typo here would silently price them as mundane.
const MUST_BE_MYSTIC = ['Allies', 'Artifact', 'Breeding', 'Cult', 'Familiar', "Heart's Blood",
  'Manse', 'Mentor', 'Past Life', 'Salary', 'Solar Bond', 'Taboo', 'Unwoven Coadjutor',
  'Whispers', 'Arsenal', 'Command', 'Liege', 'Panoply', 'Wealth'];
for (const name of MUST_BE_MYSTIC) {
  const hit = backgrounds.find((b) => b.name === name);
  if (!hit) errors.push(`backgrounds.json: "${name}" is missing`);
  else if (!hit.mystic) errors.push(`backgrounds.json: "${name}" should be mystic`);
}
for (const gone of ['Influence', 'Savant']) {
  if (backgrounds.some((b) => b.name === gone)) errors.push(`backgrounds.json: "${gone}" should not be listed`);
}
if (!Array.isArray(rules.mutationLevels) || rules.mutationLevels.join() !== '1,2,4,6') {
  errors.push('rules.json: mutationLevels should be [1, 2, 4, 6]');
}

if (abilities.length !== 25) errors.push(`abilities.json: expected 25 abilities, found ${abilities.length}`);
if (attributes.length !== 9) errors.push(`attributes.json: expected 9 attributes, found ${attributes.length}`);
if (virtues.length !== 4) errors.push(`virtues.json: expected 4 virtues, found ${virtues.length}`);

const attrIds = new Set(attributes.map((a) => a.id));
const abilIds = new Set(abilities.map((a) => a.id));
for (const a of abilities) {
  if (!attrIds.has(a.attr)) errors.push(`abilities.json: "${a.id}" points at unknown attribute "${a.attr}"`);
}
for (const a of rules.attackAbilities) {
  if (!abilIds.has(a.id)) errors.push(`rules.json: attackAbilities "${a.id}" is not an ability`);
}

const splatDir = join(ROOT, 'src/data/splats');
const files = readdirSync(splatDir).filter((f) => f.endsWith('.json'));
if (files.length !== 7) errors.push(`splats: expected 7 files, found ${files.length}`);

for (const f of files) {
  const label = `splats/${f}`;
  let splat;
  try {
    splat = splatSchema.parse(read(`src/data/splats/${f}`));
  } catch (e) {
    errors.push(`${label}: ${e.errors ? e.errors.map((x) => `${x.path.join('.')} ${x.message}`).join('; ') : e.message}`);
    continue;
  }
  if (splat.id !== f.replace(/\.json$/, '')) errors.push(`${label}: id "${splat.id}" does not match the filename`);

  if (splat.casteKind === 'none') {
    if (splat.castes.length) errors.push(`${label}: casteKind is "none" but castes is not empty`);
    if (!splat.abilityGroups) errors.push(`${label}: casteKind is "none", so abilityGroups is required`);
  } else if (!splat.castes.length) {
    errors.push(`${label}: casteKind is "${splat.casteKind}" but no castes are defined`);
  }

  const valid = splat.casteKind === 'attribute' ? attrIds : abilIds;
  const seen = new Set();
  for (const caste of splat.castes) {
    for (const t of caste.traits) {
      if (!valid.has(t)) errors.push(`${label}: caste "${caste.id}" lists unknown ${splat.casteKind} "${t}"`);
      if (seen.has(t)) warnings.push(`${label}: "${t}" appears in more than one caste`);
      seen.add(t);
    }
    if (caste.traits.length === 0) warnings.push(`${label}: caste "${caste.id}" has no caste ${splat.casteKind}s`);
  }

  for (const id of splat.favoredAbilities.always) {
    if (!abilIds.has(id)) errors.push(`${label}: favoredAbilities.always names unknown ability "${id}"`);
  }
  for (const id of splat.favoredAttributes.always) {
    if (!attrIds.has(id)) errors.push(`${label}: favoredAttributes.always names unknown attribute "${id}"`);
  }

  // The Abilities block must lay out all 25 abilities exactly once, whether the layout is
  // explicit or inherited from the caste list.
  const groups = splat.abilityGroups
    || (splat.casteKind === 'ability' ? splat.castes.map((c) => ({ id: c.id, name: c.name, abilities: c.traits })) : null);
  if (!groups) {
    errors.push(`${label}: no ability layout — add abilityGroups`);
  } else {
    const laid = groups.flatMap((g) => g.abilities);
    for (const id of laid) {
      if (!abilIds.has(id)) errors.push(`${label}: abilityGroups names unknown ability "${id}"`);
    }
    const dupes = laid.filter((id, i) => laid.indexOf(id) !== i);
    if (dupes.length) errors.push(`${label}: abilities laid out more than once: ${[...new Set(dupes)].join(', ')}`);
    const missing = [...abilIds].filter((id) => !laid.includes(id));
    if (missing.length) errors.push(`${label}: abilities missing from the layout: ${missing.join(', ')}`);
  }

  for (const c of splat.sorcery.circles) {
    if (splat.xp.spell[c.id] === undefined) errors.push(`${label}: circle "${c.id}" has no xp.spell entry`);
  }
  for (const id of Object.keys(splat.xp.spell)) {
    if (!splat.sorcery.circles.some((c) => c.id === id)) {
      warnings.push(`${label}: xp.spell has "${id}" but no such sorcery circle`);
    }
  }
  if (!splat.verified) warnings.push(`${label}: marked verified:false — numbers still need checking against your table`);
}

/* ---------------------------------------------------------------- charms */
/*
 * public/charms is generated by tools/build_charms.py, so the checks here are
 * about the seams: that the index and the files agree, that every charm points at
 * a tree that exists, that every tree points at a trait the sheet knows, and that
 * ids are unique, because an id is what a saved sheet stores.
 */
const index = read('public/charms/index.json');
let charmCount = 0;

for (const info of index.sets) {
  const label = `charms/${info.id}`;
  const set = read(`public/charms/${info.id}.json`);
  const text = read(`public/charms/${info.id}.text.json`);
  charmCount += set.charms.length;

  if (set.charms.length !== info.count) {
    errors.push(`${label}: index says ${info.count} charms, the file has ${set.charms.length}`);
  }
  if (set.trees.length !== info.trees) {
    errors.push(`${label}: index says ${info.trees} trees, the file has ${set.trees.length}`);
  }
  if (info.kind === 'native' && !files.includes(`${info.splat}.json`)) {
    errors.push(`${label}: native to "${info.splat}", which is not an exalt type`);
  }
  if (info.kind === 'martial-arts' && !['terrestrial', 'celestial', 'sidereal'].includes(info.tier)) {
    errors.push(`${label}: martial arts with no tier`);
  }

  const treeIds = new Set(set.trees.map((t) => t.id));
  if (treeIds.size !== set.trees.length) errors.push(`${label}: two trees share an id`);
  for (const t of set.trees) {
    if (!t.trait) continue;
    const known = t.traitKind === 'attribute' ? attrIds : abilIds;
    if (!known.has(t.trait)) errors.push(`${label}: tree "${t.id}" names unknown ${t.traitKind} "${t.trait}"`);
  }

  const ids = new Set();
  for (const c of set.charms) {
    if (ids.has(c.id)) errors.push(`${label}: duplicate charm id "${c.id}"`);
    ids.add(c.id);
    if (!c.n) errors.push(`${label}: charm "${c.id}" has no name`);
    if (!treeIds.has(c.t)) errors.push(`${label}: charm "${c.id}" sits in unknown tree "${c.t}"`);
    for (const trait of Object.keys(c.min?.traits || {})) {
      if (!abilIds.has(trait) && !attrIds.has(trait)) {
        errors.push(`${label}: charm "${c.id}" needs unknown trait "${trait}"`);
      }
    }
    for (const pre of c.preIds || []) {
      if (!set.charms.some((x) => x.id === pre)) {
        errors.push(`${label}: charm "${c.id}" points at missing prerequisite "${pre}"`);
      }
    }
  }

  for (const id of Object.keys(text)) {
    if (!ids.has(id)) errors.push(`${label}: rules text for "${id}", which is not a charm here`);
  }
  const silent = set.charms.filter((c) => !text[c.id]).length;
  if (silent > set.charms.length / 10) {
    warnings.push(`${label}: ${silent} of ${set.charms.length} charms have no rules text`);
  }
}

/* ---------------------------------------------------------------- spells */
/*
 * public/spells is generated by tools/build_spells.py. Every spell must sit in a
 * circle some exalt type can learn, with a list of the matching kind, and ids must be
 * unique because a saved sheet stores them.
 */
const circleKind = new Map();
for (const f of files) {
  for (const c of read(`src/data/splats/${f}`).sorcery?.circles || []) circleKind.set(c.id, c.kind);
}
const spellIndex = read('public/spells/index.json');
let spellCount = 0;
for (const info of spellIndex.sets) {
  const label = `spells/${info.id}`;
  const set = read(`public/spells/${info.id}.json`);
  const text = read(`public/spells/${info.id}.text.json`);
  spellCount += set.spells.length;
  if (set.spells.length !== info.count) {
    errors.push(`${label}: index says ${info.count} spells, the file has ${set.spells.length}`);
  }
  const ids = new Set();
  for (const s of set.spells) {
    if (ids.has(s.id)) errors.push(`${label}: duplicate spell id "${s.id}"`);
    ids.add(s.id);
    if (!s.n) errors.push(`${label}: spell "${s.id}" has no name`);
    if (circleKind.get(s.c) !== info.id) {
      errors.push(`${label}: spell "${s.id}" sits in circle "${s.c}", which no ${info.id} type has`);
    }
  }
  for (const id of Object.keys(text)) {
    if (!ids.has(id)) errors.push(`${label}: rules text for "${id}", which is not a spell here`);
  }
  const silent = set.spells.filter((s) => !text[s.id]).length;
  if (silent) warnings.push(`${label}: ${silent} of ${set.spells.length} spells have no rules text`);
}

for (const w of warnings) console.warn(`  warn  ${w}`);
if (errors.length) {
  for (const e of errors) console.error(`  ERROR ${e}`);
  console.error(`\ndata validation failed: ${errors.length} error(s)`);
  process.exit(1);
}
console.log(`data ok — ${files.length} splats, ${abilities.length} abilities, ${attributes.length} attributes`
  + `, ${charmCount} charms in ${index.sets.length} sets, ${spellCount} spells${warnings.length ? `, ${warnings.length} warning(s)` : ''}`);
