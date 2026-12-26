"""Rebuild link-only provenance registers. No requests or source page execution."""
from html import unescape
from pathlib import Path
from urllib.parse import urldefrag, urlparse
from argparse import ArgumentParser
import json
import re

parser = ArgumentParser()
parser.add_argument('atlas', type=Path)
parser.add_argument('--out', type=Path, default=Path(__file__).resolve().parents[1]/'docs'/'architecture')
args = parser.parse_args()
page = args.atlas.read_text(encoding='utf-8')
pattern = r'<div class="entry" data-type="([^"]+)"><div class="id">([PR]\d\d)</div><div><a href="([^"]+)"[^>]*>([^<]+)</a><small>(.*?)</small>'
records = {}
for kind, key, href, title, detail in re.findall(pattern, page):
    url = unescape(href)
    if urlparse(url).scheme not in ('http', 'https') or key in records:
        raise ValueError('Duplicate ID or invalid link ' + key)
    records[key] = dict(id=key, role=kind, label=unescape(title), url=url,
                        document=urldefrag(url).url, detail=unescape(detail),
                        rights='METADATA_ONLY', review='UNVERIFIED')
for prefix, count in [('P',78),('R',31)]:
    keys = [f'{prefix}{i:02}' for i in range(1,count+1)]
    if {k for k in records if k.startswith(prefix)} != set(keys):
        raise ValueError(f'Incomplete {prefix} register')
args.out.mkdir(exist_ok=True,parents=True)
for prefix, name in [('P','plan-sources'),('R','engineering-register')]:
    path = args.out/(name+'.json')
    prior = json.loads(path.read_text('utf-8')) if path.exists() else {}
    rows = [records[k] for k in sorted(records) if k.startswith(prefix)]
    payload = dict(version=1, source='ARGON4 Research Atlas 2026-12-26',
                   disabled=prior.get('disabled',[]), records=rows)
    text = json.dumps(payload,ensure_ascii=False,indent=2)+'\n'
    if not path.exists() or path.read_text('utf-8') != text:
        path.write_text(text,encoding='utf-8',newline='\n')
    print(name,len(rows),len(set(r['document'] for r in rows)),'documents')
