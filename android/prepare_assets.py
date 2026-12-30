#!/usr/bin/env python3
"""Copy repository web resources, replacing network-only HTML features for Android."""
import gzip, hashlib, json, pathlib, re, shutil, struct, sys, os
root = pathlib.Path(__file__).resolve().parent.parent
out = pathlib.Path(sys.argv[1]).resolve()
expected = "dcd0f1a5c32bffffe66e1a4d8a1244645e9348b1453addd52a53c5ed898315f5"
out.mkdir(parents=True, exist_ok=True)
for path in ("js", "data", "icons"):
    shutil.copytree(root / path, out / path, dirs_exist_ok=True)
shutil.copy2(root / "style.css", out)
shutil.copy2(root / "LICENSE", out / "LICENSE.txt")
# Serve raw data under the same asset paths; APK itself compresses them.
# Avoid requiring DecompressionStream on older Android WebView versions.
(out / "data/rd-tb-123.gz").write_bytes(gzip.decompress((root / "data/rd-tb-123.gz").read_bytes()))
# Lossless 1 byte per slot (instead of 3); every original WDL/DTM is
# representable because the upstream rules-revision-2 shard has maximum DTM 86.
raw = gzip.decompress((root / "data/rd-tb-4.gz").read_bytes())
assert hashlib.sha256(raw).hexdigest() == expected
assert len(raw)==55234624 and raw[:8]==b"JSTBD201" and struct.unpack_from("<I",raw,44)[0]==2
def pack4(code,dtm):
    if code==0:
        assert dtm==0
        return 0
    if code==3:
        assert dtm==0
        return 1
    if code==2:
        assert dtm<126
        return 2+dtm
    if code==4:
        assert dtm<128
        return 128+dtm
    raise ValueError((code,dtm))
compact=bytes(pack4(code,dtm) for code,dtm in struct.iter_unpack("<BH",memoryview(raw)[64:]))
assert len(compact)==18411520 and hashlib.sha256(compact).hexdigest()=="58555bffd424236383d7dfebbb7f643f3ae06e61bdd47f11594c7d181367e924"
(out / "data/rd-tb-4.pack").write_bytes(compact)
(out / "data/rd-tb-4.gz").unlink()
del raw,compact
# Browser downloads compressed book; old Android WebView serves verified raw bytes.
book_manifest=json.loads((root / 'data/rd-book.json').read_text())
book_gz=(root / 'data/rd-book.gz').read_bytes()
assert hashlib.sha256(book_gz).hexdigest()==book_manifest['gzipSHA256']
book_raw=gzip.decompress(book_gz)
assert len(book_raw)==book_manifest['bytes'] and hashlib.sha256(book_raw).hexdigest()==book_manifest['sha256']
(out / 'data/rd-book.gz').write_bytes(book_raw)
del book_raw,book_gz
# R39: only the source RDG2 is packaged; the worker builds the index on demand.
old=out/"data"/"games.json"
if old.exists(): old.unlink()
m=json.loads((out/"data"/"rdg-library"/"manifest.json").read_text())
assert m["version"]==3 and m["base"]=="library.rdg"
source=out/"data"/"rdg-source"/m["base"]
assert source.stat().st_size==m["bytes"] and hashlib.sha256(source.read_bytes()).hexdigest()==m["sha256"]
assert not list((out/"data"/"rdg-library").glob("*.bin"))
html = (root / "index.html").read_text()
html = re.sub(r'(?m)^.*<link[^>]*https://fonts\.[^>]*>\s*$', '', html)
html, n = re.subn(r'<script>\s*if \(\'serviceWorker\' in navigator\).*?</script>', '', html, flags=re.S)
assert n == 1
html = html.replace('href="#" onclick="return false"', 'href="#top"')
assert "fonts.googleapis.com" not in html and "serviceWorker.register" not in html
(out / "index.html").write_text(html)
