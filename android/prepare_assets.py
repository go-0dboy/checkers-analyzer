#!/usr/bin/env python3
"""Copy repository web resources, replacing network-only HTML features for Android."""
import hashlib, pathlib, re, shutil, sys
root = pathlib.Path(__file__).resolve().parent.parent
out = pathlib.Path(sys.argv[1]).resolve()
dense4 = pathlib.Path(sys.argv[2]).resolve()
expected = "dcd0f1a5c32bffffe66e1a4d8a1244645e9348b1453addd52a53c5ed898315f5"
with dense4.open("rb") as f:
    assert hashlib.file_digest(f, "sha256").hexdigest() == expected, "Wrong 4-piece release database"
out.mkdir(parents=True, exist_ok=True)
for path in ("js", "data", "icons"):
    shutil.copytree(root / path, out / path, dirs_exist_ok=True)
shutil.copy2(root / "style.css", out)
shutil.copy2(root / "LICENSE", out / "LICENSE.txt")
shutil.copy2(dense4, out / "data/01-endgames-4.jstb2")
html = (root / "index.html").read_text()
html = re.sub(r'(?m)^.*<link[^>]*https://fonts\.[^>]*>\s*$', '', html)
html, n = re.subn(r'<script>\s*if \(\'serviceWorker\' in navigator\).*?</script>', '', html, flags=re.S)
assert n == 1
html = html.replace('href="#" onclick="return false"', 'href="#top"')
html = html.replace('<div class="set-hint" id="tb-status">', '<button type="button" class="set-opt" id="tb-bundled4">Подключить встроенную базу 4 фигур</button>\n          <div class="set-hint" id="tb-status">')
assert "fonts.googleapis.com" not in html and "serviceWorker.register" not in html
(out / "index.html").write_text(html)
