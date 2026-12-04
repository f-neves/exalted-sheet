"""Turn the Exalted 2e charm PDFs into the JSON the sheet loads.

    python tools/build_charms.py <folder with the PDFs>

Writes public/charms/: an index, one compact file per set (what the picker
lists) and one text file per set (the prose, fetched only when a charm is
opened). Nothing here runs at build time or in the browser; the output is
committed, so the PDFs are only needed to regenerate it.
"""
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import charm_books
import charm_lists
from charm_common import clean, fields, slug, titlecase

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'public', 'charms')
DATA = os.path.join(ROOT, 'src', 'data')

SETS = [
    {'id': 'solar', 'name': 'Solar Charms', 'kind': 'native', 'splat': 'solar'},
    {'id': 'abyssal', 'name': 'Abyssal Charms', 'kind': 'native', 'splat': 'abyssal'},
    {'id': 'lunar', 'name': 'Lunar Charms and Knacks', 'kind': 'native', 'splat': 'lunar'},
    {'id': 'sidereal', 'name': 'Sidereal Charms', 'kind': 'native', 'splat': 'sidereal'},
    {'id': 'dragon-blooded', 'name': 'Dragon-Blooded Charms', 'kind': 'native',
     'splat': 'dragon-blooded'},
    {'id': 'infernal', 'name': 'Infernal Charms', 'kind': 'native', 'splat': 'infernal'},
    {'id': 'ma-terrestrial', 'name': 'Terrestrial Martial Arts', 'kind': 'martial-arts',
     'tier': 'terrestrial'},
    {'id': 'ma-celestial', 'name': 'Celestial Martial Arts', 'kind': 'martial-arts',
     'tier': 'celestial'},
    {'id': 'ma-sidereal', 'name': 'Sidereal Martial Arts', 'kind': 'martial-arts',
     'tier': 'sidereal'},
]

ABILITIES = json.load(open(os.path.join(DATA, 'abilities.json'), encoding='utf-8'))
ATTRIBUTES = json.load(open(os.path.join(DATA, 'attributes.json'), encoding='utf-8'))
BY_NAME = {a['name'].lower(): ('ability', a['id']) for a in ABILITIES}
BY_NAME.update({a['name'].lower(): ('attribute', a['id']) for a in ATTRIBUTES})

TRAIT_RE = re.compile(
    r'(\b(?:' + '|'.join(sorted((re.escape(n) for n in BY_NAME), key=len, reverse=True))
    + r'|Essence)|\(Ability\)|\(Attribute\)|\(Yozi\))\s*(\d+)', re.I)


def parse_mins(text):
    """"Melee 4, Essence 3" -> {'traits': {'melee': 4}, 'essence': 3}."""
    out = {'traits': {}}
    for m in TRAIT_RE.finditer(text or ''):
        word, n = m.group(1).lower(), int(m.group(2))
        if word == 'essence':
            out['essence'] = n
        elif word in ('(ability)', '(attribute)', '(yozi)'):
            out['any'] = n
        elif word in BY_NAME:
            out['traits'][BY_NAME[word][1]] = n
    if not out['traits']:
        out.pop('traits')
    return out


# Fivefold Shadow Hand Style prints two Charms, "(Element) Apprentice Gesture" and
# "(Element) Adept Gesture", that fold all five elements into one entry each. The sheet
# wants them as five separate Charms apiece, one per element, so a character can own only
# the versions they practise and the katas' "<Element> Adept Gesture" prerequisites resolve.
FIVEFOLD_ELEMENTS = ['Breeze', 'Mist', 'Smoke', 'Forgotten', 'Mountain']


def gesture_variants(base, closing_marker, suffix):
    """One Charm row per element, from a combined "(Element) <suffix>" entry.

    Splits the printed text into the shared intro, each element's bullet and the
    shared closing paragraph, so every variant reads as a Charm of its own.
    """
    bullet = '•'
    segs = base['_text'].split(bullet)
    intro = segs[0].strip()
    bodies = {}
    order = []
    for seg in segs[1:]:
        label, _, body = seg.partition(':')
        label = re.sub(r'^The\s+', '', label.strip())      # "The Forgotten" -> "Forgotten"
        bodies[label] = body.strip()
        order.append(label)
    closing = ''
    last = bodies[order[-1]]
    cut = last.find(closing_marker)
    if cut != -1:
        closing = last[cut:].strip()
        bodies[order[-1]] = last[:cut].strip()

    rows = []
    for el in FIVEFOLD_ELEMENTS:
        row = {'id': f'{slug(el)}-{slug(suffix)}', 'n': f'{el} {suffix}', 't': base['t']}
        if 'min' in base:
            row['min'] = base['min']
        for key in ('cost', 'type', 'kw', 'dur'):
            if key in base:
                row[key] = base[key]
        if suffix == 'Adept Gesture':
            row['pre'] = f'{el} Apprentice Gesture'
        if 'src' in base:
            row['src'] = base['src']
        row['p'] = base['p']
        prose = f'{intro} {bullet} {el}: {bodies[el]}'
        if closing:
            prose += f' {closing}'
        row['_text'] = prose
        rows.append(row)
    return rows


def split_fivefold(charms):
    """Replace the two combined Fivefold Shadow Hand Gestures with their per-element forms."""
    out = []
    for row in charms:
        if row['id'] == 'element-apprentice-gesture':
            out += gesture_variants(row, 'A practitioner begins', 'Apprentice Gesture')
        elif row['id'] == 'element-adept-gesture':
            out += gesture_variants(row, 'A Fivefold Shadow Hand practitioner', 'Adept Gesture')
        elif row['id'] == 'fivefold-shadow-hand-form':
            # The Form opens on any one Adept Gesture, so its prerequisite is left as prose
            # rather than linked: preIds are an AND, which would demand all five.
            out.append({**row, 'pre': 'Any Adept Gesture'})
        else:
            out.append(row)
    return out


FORM_ID = 'fivefold-shadow-hand-form'
SHADOW_PALM_ID = 'shadow-palm-invocation'


def fivefold_prereqs(charms):
    """Alternative prerequisites for Fivefold Shadow Hand Style, honouring Share-(Element).

    A practitioner buys only her own element's Apprentice and Adept Gestures. The printed
    "Prerequisite Charms" line of each kata names the primary element's Adept Gesture, but
    the Share-(Element) keyword lets someone aspected to a different element learn the kata
    from a teacher of the primary element, once she has her own Adept Gesture, the Form and
    both katas of her own element. So a kata has several ways in, one per element it names,
    and owning everything in any one of them is enough.

    'preAlt' is that list of alternatives: a list of AND-lists, satisfied when any inner
    list is fully owned. Derived from the data (primary from preIds, shared from Share-X
    keywords, each element's two katas by their primary), so it tracks any edit upstream.
    """
    els = [el.lower() for el in FIVEFOLD_ELEMENTS]
    adept = {el: f'{el}-adept-gesture' for el in els}

    # Each element's two katas: the katas whose primary (printed) prerequisite is its Adept.
    katas_of = {el: [] for el in els}
    for row in charms:
        if row['id'].endswith('-kata') and row.get('preIds'):
            primary = row['preIds'][0].replace('-adept-gesture', '')
            if primary in katas_of:
                katas_of[primary].append(row['id'])

    def cross_path(el):
        """Own this element's Adept, the Form and both of this element's katas."""
        return [adept[el], FORM_ID, *sorted(katas_of[el])]

    for row in charms:
        cid = row['id']
        if cid == FORM_ID:
            row['preAlt'] = [[adept[el]] for el in els]          # any one Adept Gesture
        elif cid == SHADOW_PALM_ID:
            row['preAlt'] = [cross_path(el)[1:] for el in els]   # Form + both katas of an element
        elif cid.endswith('-kata') and row.get('preIds'):
            primary = row['preIds'][0].replace('-adept-gesture', '')
            shared = [m.group(1).lower() for m in re.finditer(r'Share-(\w+)', row.get('kw', ''))]
            alts = [[adept[primary]]]                            # same element: just the Adept
            alts += [cross_path(el) for el in shared if el in adept]
            row['preAlt'] = alts
    return charms


# The compiled Sidereal list only describes the three basic Excellencies in a paragraph
# ("they function for Sidereals much as they do for Solars") and never prints them as
# Charms, so the Sidereal set would have nothing to satisfy "Any (Ability) Excellency".
# They are copied from the Solar set, with the Sidereal rule put in front of the text.
BASIC_EXCELLENCIES = ['first-ability-excellencyessence-overwhelming',
                      'second-ability-excellencyessence-triumphant',
                      'third-ability-excellencyessence-resurgent']
SIDEREAL_EXCELLENCY_RULE = (
    'Sidereals: the three basic Excellencies function for Sidereals much as they do for '
    'Solars. Essence Overwhelming and Essence Triumphant add dice or bonus successes '
    '(respectively). A Sidereal, however, cannot add more dice or bonus successes than her '
    'permanent Essence score. If a Sidereal character suffers a dice-pool penalty, however, '
    'she may still spend motes with Essence Overwhelming to bring her dice pool back up to '
    'zero dice before spending an additional number equal to her Essence to add extra dice. '
    'The Third Excellency, Essence Resurgent, works for Sidereals exactly as it does for '
    'Solars, except it costs only three motes to activate.')


# The Abyssal list does the same, in one sentence, for five of the Solar entries.
ABYSSAL_BORROWED = BASIC_EXCELLENCIES + ['infinite-ability-mastery', 'ability-essence-flow']
ABYSSAL_EXCELLENCY_RULE = (
    'Abyssals: the three basic Excellencies, Infinite (Ability) Mastery and (Ability) Essence '
    'Flow function exactly for Abyssals as they do for Solars and are Mirrors to each other.')


def borrowed_excellencies(solar_rows, ids, tree_id, rule, src):
    """Solar Excellency entries, as another set's own rows, with that set's rule in front."""
    by_id = {r['id']: r for r in solar_rows}
    out = []
    for cid in ids:
        row = {k: v for k, v in by_id[cid].items() if k not in ('preIds', 'preAlt')}
        row['t'] = tree_id
        row['src'] = src
        row['p'] = 1
        row['_text'] = rule + ' ' + row.get('_text', '')
        out.append(row)
    return out


def sidereal_excellencies(solar_rows, tree_id):
    """The three basic Excellencies, as the Sidereal set's own rows."""
    out = borrowed_excellencies(solar_rows, BASIC_EXCELLENCIES, tree_id, SIDEREAL_EXCELLENCY_RULE,
                                'Corebook; Sidereal Charm list (Modified)')
    for row in out:
        if row['id'].startswith('third-'):
            row['cost'] = '3m'
    return out


def tree_of(set_id, charm):
    """Display name, grouping and linked trait for the tree a charm belongs to."""
    group = titlecase(charm['group']) if charm['group'] else None
    raw = charm['tree']
    section = charm['section'] or ''

    if set_id == 'infernal':
        name, sub, trait = group or 'General Charms', None, None
        group = None
    elif set_id.startswith('ma-'):
        name, sub, trait = titlecase(raw or 'Other'), None, ('ability', 'martial-arts')
        group = None
    elif set_id == 'sidereal':
        if not raw:
            name, sub, trait, group = group or 'General Charms', None, None, None
        else:
            head, _, tail = raw.partition(':')      # "RESISTANCE: THE MAST"
            name, sub = titlecase(head), titlecase(tail) or None
            trait = BY_NAME.get(name.lower())
    elif set_id == 'lunar':
        if 'KNACK' in section:
            name, sub, trait, group = titlecase(raw or 'Knacks'), None, None, 'Shifting Knacks'
        else:
            # Charms sit under an Attribute, split into themed groups below it.
            name = re.sub(r'\s+Charms$', '', titlecase(raw)) if raw else (group or 'General Charms')
            sub, trait = None, BY_NAME.get((group or '').lower())
    else:
        name = titlecase(raw) if raw else (group or 'General Charms')
        sub, trait = None, BY_NAME.get(name.lower())

    name = name or 'General Charms'
    return name, sub, (None if group == name else group), trait


def build(directory):
    os.makedirs(OUT, exist_ok=True)
    index, report, built = [], [], {}

    for meta in SETS:
        sid = meta['id']
        if sid == 'ma-sidereal':
            raw = charm_books.parse(directory, 'ma-sidereal')
        else:
            raw = charm_lists.parse(directory, sid)
            if sid == 'sidereal':
                # The compiled Sidereal list is missing one whole tree.
                extra = charm_books.parse(directory, 'sidereal-sword')
                raw += [c for c in extra if (c['tree'] or '').startswith('MARTIAL ARTS')]

        trees, charms, used, dropped = {}, [], {}, 0
        for c in raw:
            f = fields(c['statText'])
            if 'Mins' not in f and 'Prerequisite Charms' not in f:
                dropped += 1
                continue                       # a sidebar, not a charm

            name, sub, group, trait = tree_of(sid, c)
            tid = slug((group + ' ' + name) if group and sid == 'lunar' else name)
            if tid not in trees:
                trees[tid] = {'id': tid, 'name': name, **({'sub': sub} if sub else {}),
                              **({'group': group} if group else {}),
                              **({'trait': trait[1], 'traitKind': trait[0]} if trait else {})}

            title = titlecase(c['name'])
            cid = slug(title)
            used[cid] = used.get(cid, 0) + 1
            if used[cid] > 1:
                cid = f'{cid}-{used[cid]}'

            mins = parse_mins(f.get('Mins', '') or f.get('Prerequisite Charms', ''))
            row = {'id': cid, 'n': title, 't': tid}
            if mins:
                row['min'] = mins
            for key, field in (('cost', 'Cost'), ('type', 'Type'), ('kw', 'Keywords'),
                               ('dur', 'Duration'), ('pre', 'Prerequisite Charms')):
                v = clean(f.get(field, ''))
                if v and v.lower() not in ('none', '—', '-'):
                    row[key] = v
            if c['source']:
                row['src'] = clean(c['source'])
            row['p'] = c['page']
            row['_text'] = c['text']
            charms.append(row)

        if sid == 'ma-terrestrial':
            charms = split_fivefold(charms)
        if sid == 'sidereal':
            exc = 'excellencies-and-related-charms'
            at = next(i for i, r in enumerate(charms) if r['t'] == exc)
            charms[at:at] = sidereal_excellencies(built['solar'], exc)
        if sid == 'abyssal':
            exc = 'excellencies-and-related-charms'
            at = next(i for i, r in enumerate(charms) if r['t'] == exc)
            charms[at:at] = borrowed_excellencies(built['solar'], ABYSSAL_BORROWED, exc,
                                                  ABYSSAL_EXCELLENCY_RULE,
                                                  'Corebook; Abyssal Charm list')

        # Link prerequisites to charms in the same set, for the "missing prerequisite" note.
        by_name = {}
        for row in charms:
            by_name.setdefault(row['n'].lower(), row['id'])
        for row in charms:
            pre = row.get('pre')
            if not pre:
                continue
            low = pre.lower()
            hits = [cid for nm, cid in by_name.items()
                    if len(nm) > 6 and nm in low and cid != row['id']]
            if hits:
                row['preIds'] = sorted(set(hits))

        if sid == 'ma-terrestrial':
            charms = fivefold_prereqs(charms)

        built[sid] = [dict(row) for row in charms]
        text = {row['id']: row.pop('_text') for row in charms}
        payload = {k: v for k, v in meta.items()}
        payload['trees'] = list(trees.values())
        payload['charms'] = charms

        with open(os.path.join(OUT, f'{sid}.json'), 'w', encoding='utf-8') as fh:
            json.dump(payload, fh, ensure_ascii=False, separators=(',', ':'))
        with open(os.path.join(OUT, f'{sid}.text.json'), 'w', encoding='utf-8') as fh:
            json.dump({k: v for k, v in text.items() if v}, fh, ensure_ascii=False,
                      separators=(',', ':'))

        index.append({**meta, 'count': len(charms), 'trees': len(trees)})
        size = os.path.getsize(os.path.join(OUT, f'{sid}.json')) // 1024
        tsize = os.path.getsize(os.path.join(OUT, f'{sid}.text.json')) // 1024
        report.append(f'{sid:16s} {len(charms):4d} charms  {len(trees):3d} trees  '
                      f'{size:4d} KB + {tsize:4d} KB text  ({dropped} non-charm entries skipped)')

    with open(os.path.join(OUT, 'index.json'), 'w', encoding='utf-8') as fh:
        json.dump({'version': 1, 'sets': index}, fh, ensure_ascii=False, indent=1)

    print('\n'.join(report))
    print(f'TOTAL {sum(s["count"] for s in index)} charms in {len(index)} sets -> {OUT}')


if __name__ == '__main__':
    build(sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'ajustes'))
