# usage: commons.py <items.json: [[key, query], ...]> <sheet.jpg> [per=5]
# Finds photos on Wikimedia Commons (HTML search, file namespace), saves 300px thumbnails to cand/,
# writes cand.json {key: [filename, ...]} and a contact sheet labelled key:index.
import sys, json, re, time, hashlib, urllib.parse, urllib.request, urllib.error, os, io
from PIL import Image, ImageDraw
UA = {'User-Agent': 'catalog-image-fetcher/1.0'}
items = json.load(open(sys.argv[1])); out = sys.argv[2]; per = int(sys.argv[3]) if len(sys.argv) > 3 else 5
os.makedirs('cand', exist_ok=True)
db = json.load(open('cand.json')) if os.path.exists('cand.json') else {}
def get(url):
    import subprocess
    for i in range(3):
        r = subprocess.run(['curl', '-s', '--max-time', '40', '-w', '\n%{http_code}', url], capture_output=True)
        body, _, code = r.stdout.rpartition(b'\n')
        print(code.decode(), url[-70:], flush=True)
        if code == b'200': return body
        if code not in (b'429', b'500', b'502', b'503', b'000'): raise RuntimeError(code)
        time.sleep(4 * (i + 1))
    raise RuntimeError('gave up ' + url)
def thumb(name, w=330):
    n = name.replace(' ', '_'); h = hashlib.md5(n.encode()).hexdigest(); q = urllib.parse.quote(n)
    return f'https://upload.wikimedia.org/wikipedia/commons/thumb/{h[0]}/{h[:2]}/{q}/{w}px-{q}'
tiles = []
for key, query in items:
    html = get('https://commons.wikimedia.org/w/index.php?' + urllib.parse.urlencode({'search': query + ' filetype:bitmap', 'title': 'Special:Search', 'fulltext': '1', 'ns6': '1', 'limit': '20'})).decode()
    names = []
    for m in re.findall(r'href="/wiki/(File:[^"#?]+)"', html):
        n = urllib.parse.unquote(m)[5:].replace('_', ' ')
        if re.search(r'\.(jpe?g|png)$', n, re.I) and n not in names: names.append(n)
    got = []
    for n in names:
        if len(got) >= per: break
        try:
            im = Image.open(io.BytesIO(get(thumb(n)))).convert('RGB'); im.thumbnail((240, 240))
            got.append(n); tiles.append((f'{key}:{len(got) - 1}', im))
        except Exception: pass
        time.sleep(1.5)
    db[key] = got; time.sleep(1)
json.dump(db, open('cand.json', 'w'), ensure_ascii=False, indent=1)
T, cols = 240, per
rows = len(items)
sheet = Image.new('RGB', (cols * (T + 8) + 8, rows * (T + 24) + 8), '#dfe3df'); d = ImageDraw.Draw(sheet)
r = {k: i for i, (k, _) in enumerate(items)}; seen = {}
for label, im in tiles:
    k, i = label.rsplit(':', 1); y = 8 + r[k] * (T + 24); x = 8 + int(i) * (T + 8)
    sheet.paste(im, (x + (T - im.width) // 2, y + (T - im.height) // 2)); d.text((x, y + T + 4), label, fill='#000')
sheet.save(out, quality=80); print('ok', {k: len(v) for k, v in db.items() if k in r})
