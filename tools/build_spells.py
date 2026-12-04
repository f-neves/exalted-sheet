"""Build public/spells/ from the two compiled Exalted 2e spell lists.

    python tools/build_spells.py "/path/to/the/pdfs"

Both lists lay a spell out the same way: the name in bold capitals at body size, a bold
"Cost: ...; Target: ..." line (sometimes wrapped over two), then the prose in the regular
face. Each circle opens with a 20pt heading, "THE TERRESTRIAL CIRCLE OF EMERALD". The
sorcery list is one column; the necromancy list is two, which the column helpers shared
with the charm parser already handle.

Things set in other faces are not spells and are skipped as headings: the stat boxes of
summoned creatures and weapons (their titles use a third face, their fields are bold but
not capitals, so they stay in the spell's prose).
"""
import collections
import json
import os
import re
import sys

import fitz

from charm_common import clean, span_text, columns, place, join_lines, titlecase, slug

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'public', 'spells')

# set id, file, the face its names and stat lines are set in
LISTS = [
    ('sorcery', 'Sorcery', 'Exalted 2ed - Spells - Sorcery.pdf', 'CIDFont+F1'),
    ('necromancy', 'Necromancy', 'Exalted 2ed - Spells - Necromancy.pdf', 'LiberationSerif-Bold'),
]

# The circle headings name a gem; the sheet names the circle.
CIRCLES = {'EMERALD': 'terrestrial', 'SAPPHIRE': 'celestial', 'ADAMANT': 'solar',
           'IRON': 'shadowlands', 'ONYX': 'labyrinth', 'OBSIDIAN': 'void'}

FIELD = re.compile(r'\b(Cost|Target|Keywords|Duration|Type)\s*:\s*')


def read(pdf, bold_face):
    out = []
    for pno, p in enumerate(pdf):
        page = []
        for b in p.get_text('dict')['blocks']:
            for l in b.get('lines', []):
                spans = [s for s in l['spans'] if s['text'].strip()]
                if not spans:
                    continue
                page.append({
                    'page': pno + 1, 'x': round(l['bbox'][0]), 'y': l['bbox'][1],
                    'size': round(max(s['size'] for s in spans), 1),
                    'bold': all(s['font'] == bold_face for s in spans),
                    'lead': spans[0]['font'] == bold_face,
                    'text': span_text(spans),
                })
        body = collections.Counter(l['size'] for l in page).most_common(1)[0][0] if page else 10
        cols = columns(page, body)
        # A circle heading runs across both columns, so the page reads as bands: both
        # columns above the heading, then both columns below it.
        heads = [l['y'] for l in page if l['size'] > 15]
        for l in page:
            l['col'], l['indent'] = place(l, cols)
            l['band'] = sum(1 for hy in heads if hy <= l['y'])
        page.sort(key=lambda r: (r['band'], r['col'], r['y']))
        out += page
    return out


def is_name(line):
    t = line['text']
    if not line['bold'] or abs(line['size'] - 10) > 0.3 or FIELD.match(t):
        return False
    letters = [c for c in t if c.isalpha()]
    return bool(letters) and sum(c.isupper() for c in letters) / len(letters) > 0.85


def stat_fields(stat):
    hits = list(FIELD.finditer(stat))
    out = {}
    for i, m in enumerate(hits):
        end = hits[i + 1].start() if i + 1 < len(hits) else len(stat)
        out[m.group(1)] = clean(stat[m.end():end]).rstrip(';').strip()
    return out


def parse(lines):
    spells, cur, circle, state = [], None, None, None
    for l in lines:
        t = l['text']
        if l['size'] > 15:
            m = re.search(r'CIRCLE OF (\w+)', t.upper())
            if m and m.group(1) in CIRCLES:
                circle = CIRCLES[m.group(1)]
            cur, state = None, None
            continue
        if t.isdigit() or l['size'] > 11:
            continue                       # page numbers, sidebar titles
        if is_name(l):
            if cur is not None and state == 'name':
                cur['name'] += ' ' + t    # a name that wrapped
                continue
            cur = {'name': t, 'circle': circle, 'page': l['page'], 'stat': [], 'desc': []}
            spells.append(cur)
            state = 'name'
            continue
        if cur is None:
            continue
        if state in ('name', 'src', 'stat') and l['lead'] and FIELD.match(t):
            cur['stat'].append(t)
            state = 'stat'
            continue
        if state == 'stat' and re.search(r'(\bor|\band|,|\()$', cur['stat'][-1]):
            cur['stat'].append(t)         # a field value that wrapped ("...Terrestrial or")
            continue
        if state == 'name' and not l['lead'] and len(t) < 40 and not cur['stat']:
            cur['src'] = t.strip('() ')   # "(Modified)", "Own Creation": where it came from
            state = 'src'
            continue
        state = 'desc'
        cur['desc'].append(t)
    return spells


def build(directory):
    os.makedirs(OUT, exist_ok=True)
    index = []
    for sid, name, path, face in LISTS:
        raw = parse(read(fitz.open(os.path.join(directory, path)), face))
        rows, text, used, dropped = [], {}, {}, 0
        for s in raw:
            f = stat_fields(join_lines(s['stat']))
            prose = clean(join_lines(s['desc']))
            same = prose.startswith('This spell is identical')
            if 'Cost' not in f and not same:
                dropped += 1
                continue                   # a capitalised line that opens no spell
            title = titlecase(s['name'])
            cid = slug(title)
            used[cid] = used.get(cid, 0) + 1
            if used[cid] > 1:
                cid = f'{cid}-{used[cid]}'
            row = {'id': cid, 'n': title, 'c': s['circle']}
            if f.get('Cost'):
                row['cost'] = f['Cost']   # the necromantic Demon spells only point at sorcery's
            for key, field in (('target', 'Target'), ('kw', 'Keywords'), ('dur', 'Duration'),
                               ('type', 'Type')):
                if f.get(field):
                    row[key] = f[field]
            if s.get('src'):
                row['src'] = s['src']
            row['p'] = s['page']
            rows.append(row)
            if prose:
                text[cid] = prose

        with open(os.path.join(OUT, f'{sid}.json'), 'w', encoding='utf-8') as fh:
            json.dump({'id': sid, 'name': name, 'spells': rows}, fh, ensure_ascii=False,
                      separators=(',', ':'))
        with open(os.path.join(OUT, f'{sid}.text.json'), 'w', encoding='utf-8') as fh:
            json.dump(text, fh, ensure_ascii=False, separators=(',', ':'))
        per = collections.Counter(r['c'] for r in rows)
        index.append({'id': sid, 'name': name, 'count': len(rows), 'circles': dict(per)})
        print(f'{sid:11s} {len(rows):4d} spells {dict(per)}  ({dropped} non-spell entries skipped)')

    with open(os.path.join(OUT, 'index.json'), 'w', encoding='utf-8') as fh:
        json.dump({'version': 1, 'sets': index}, fh, ensure_ascii=False, indent=1)


if __name__ == '__main__':
    build(sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'ajustes'))
