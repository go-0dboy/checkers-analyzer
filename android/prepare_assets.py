#!/usr/bin/env python3
"""Copy repository web resources, replacing network-only HTML features for Android."""
import gzip, hashlib, pathlib, re, shutil, sys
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
with gzip.open(root / "data/rd-tb-4.gz", "rb") as f, (out / "data/rd-tb-4.gz").open("wb") as dest:
    shutil.copyfileobj(f, dest)
with (out / "data/rd-tb-4.gz").open("rb") as f:
    assert hashlib.file_digest(f, "sha256").hexdigest() == expected, "Wrong 4-piece release database"
html = (root / "index.html").read_text()
html = re.sub(r'(?m)^.*<link[^>]*https://fonts\.[^>]*>\s*$', '', html)
html, n = re.subn(r'<script>\s*if \(\'serviceWorker\' in navigator\).*?</script>', '', html, flags=re.S)
assert n == 1
html = html.replace('href="#" onclick="return false"', 'href="#top"')
assert "fonts.googleapis.com" not in html and "serviceWorker.register" not in html
(out / "index.html").write_text(html)
