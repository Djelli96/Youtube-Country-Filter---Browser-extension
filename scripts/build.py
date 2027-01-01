"""Builds dist/youtube-country-filter-chromium(.zip) and dist/youtube-country-filter-firefox(.zip) from extension/."""
import json
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC, DIST = ROOT / 'extension', ROOT / 'dist'

chromium = json.loads((SRC / 'manifest.json').read_text('utf-8'))
firefox = {k: v for k, v in chromium.items() if k != 'minimum_chrome_version'}
firefox['browser_specific_settings'] = {
    'gecko': {
        'id': '{69b3792d-bc31-4c2b-b8b2-ab31dc3af07c}',
        'strict_min_version': '140.0',
        'data_collection_permissions': {'required': ['none']},
    },
    'gecko_android': {'strict_min_version': '142.0'},
}

for name, manifest in (('youtube-country-filter-chromium', chromium), ('youtube-country-filter-firefox', firefox)):
    folder = DIST / name
    folder.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(DIST / f'{name}.zip', 'w', zipfile.ZIP_DEFLATED) as z:
        for f in sorted(p for p in SRC.rglob('*') if p.is_file()):
            rel = f.relative_to(SRC)
            data = (json.dumps(manifest, indent=2, ensure_ascii=False).encode() if str(rel) == 'manifest.json'
                    else f.read_bytes())
            (folder / rel).parent.mkdir(parents=True, exist_ok=True)
            (folder / rel).write_bytes(data)
            z.writestr(rel.as_posix(), data)
    print('built', DIST / f'{name}.zip')
