# usage: lic.py "File name.jpg" ... -> licence short name and author from the Commons file page
import sys, re, subprocess, urllib.parse, html
for n in sys.argv[1:]:
    u = 'https://commons.wikimedia.org/wiki/File:' + urllib.parse.quote(n.replace(' ', '_'))
    t = subprocess.run(['curl', '-s', '--max-time', '40', u], capture_output=True).stdout.decode('utf-8', 'replace').replace('&#95;', '_')
    lic = sorted(set(re.findall(r'<span class="licensetpl_short"[^>]*>(.*?)</span>', t)))
    aut = re.search(r'id="fileinfotpl_aut".*?<td[^>]*>(.*?)</td>', t, re.S)
    a = re.sub(r'<[^>]+>', '', html.unescape(aut.group(1))).strip()[:80] if aut else '?'
    print(n, '|', lic or ['?'], '|', a)
