#!/usr/bin/env python3
"""Copy repository web resources, replacing network-only HTML features for Android."""
import gzip, hashlib, json, pathlib, re, shutil, struct, sys
root = pathlib.Path(__file__).resolve().parent.parent
out = pathlib.Path(sys.argv[1]).resolve()
expected = "cab301268a13f1647cc52a4bcd6ef4d79d5d0c1d8611636be5e5baa594aea757"
out.mkdir(parents=True, exist_ok=True)
assert (root / "js/vendor/rd-classic.wasm").is_file(), "Run scripts/build-rust-engine.sh first"
for path in ("js", "data", "icons"):
    shutil.copytree(root / path, out / path, dirs_exist_ok=True)
shutil.copy2(root / "style.css", out)
shutil.copy2(root / "LICENSE", out / "LICENSE.txt")
# Serve raw data under the same asset paths; APK itself compresses them.
# Avoid requiring DecompressionStream on older Android WebView versions.
(out / "data/rd-tb-123.gz").write_bytes(gzip.decompress((root / "data/rd-tb-123.gz").read_bytes()))
# Lossless 1 byte per slot (instead of 3); every original WDL/DTM is
# representable because the rebuilt R19 shard has maximum DTM 94.
raw = gzip.decompress((root / "data/rd-tb-4.gz").read_bytes())
assert hashlib.sha256(raw).hexdigest() == expected
assert len(raw)==55234624 and raw[:8]==b"JSTBD201" and struct.unpack_from("<I",raw,44)[0]==3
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
assert len(compact)==18411520 and hashlib.sha256(compact).hexdigest()=="638a2aa3787322e67563c1b8a019ae0aca18b6139d866c5cc2f93b8afa792663"
(out / "data/rd-tb-4.pack").write_bytes(compact)
(out / "data/rd-tb-4.gz").unlink()
del raw,compact
# Split the 48 MB built-in game archive into bounded JSON assets. This is
# packaging-only; the original repository archive is unchanged.
manifest=json.loads((root / "data/manifest.json").read_text())
new_files=[]
library_count=0
for f in manifest["library"]:
    original=root / "data" / f
    games=json.loads(original.read_text())["games"]
    library_count+=len(games)
    for start in range(0,len(games),128):
        name=f"library-{len(new_files):04d}.json"
        (out/"data"/name).write_text(json.dumps({"games":games[start:start+128]},ensure_ascii=False,separators=(",",":")))
        new_files.append(name)
    (out/"data"/f).unlink()
    del games
assert manifest["libraryCount"]==library_count
manifest["library"]=new_files
(out/"data/manifest.json").write_text(json.dumps(manifest,ensure_ascii=False))
html = (root / "index.html").read_text()
html = re.sub(r'(?m)^.*<link[^>]*https://fonts\.[^>]*>\s*$', '', html)
html, n = re.subn(r'<script>\s*if \(\'serviceWorker\' in navigator\).*?</script>', '', html, flags=re.S)
assert n == 1
html = html.replace('href="#" onclick="return false"', 'href="#top"')
assert "fonts.googleapis.com" not in html and "serviceWorker.register" not in html
(out / "index.html").write_text(html)
