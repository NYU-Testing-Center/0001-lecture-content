"""The outside libraries the lecture pages use, served from the site itself.

install(assets) puts the code editor (Monaco, with its vim and emacs keys) and Python
for the browser (Pyodide, with the packages the slides import) into <site>/assets/vendor/.
nb2pages.py calls it on every build. The first build downloads the files (about 200 MB) into
~/.cache/nb2pages; later builds copy them from there and need no internet connection.
Every file is pinned to one version and checked against its SHA-256.

A package that a student imports but no slide uses isn't copied. Pyodide's list of packages
(pyodide-lock.json) points to its public address instead, so it still works. To serve
another package from the site, add it to PACKAGES (if Pyodide has it) or WHEELS (if not).
"""
import hashlib
import io
import json
import os
import shutil
import subprocess
import sys
import tarfile
import urllib.request
import zipfile

CACHE = os.environ.get("NB2PAGES_CACHE") or os.path.expanduser("~/.cache/nb2pages")

# If a version changes, also change its folder name in runner.js / pages.js / nb2pages.py.
PYODIDE_DIR = "pyodide-0.27.2"
PYODIDE_URL = "https://cdn.jsdelivr.net/pyodide/v0.27.2/full/"
PYODIDE_CORE = {
    "pyodide.js": "ee1ce9d20fd7d5fc6df64f77751bf635e7a929665f2c33bfdaf84c175a525d52",
    "pyodide.asm.js": "c5bc43242dbdd922b03fd9f9ca22480d37451238686e84cb38499143f81ec75b",
    "pyodide.asm.wasm": "7936ef6019d80723adce4bd86666b84534d071362839f1cf9b2b80bed917c812",
    "python_stdlib.zip": "7a4edf94cc3d937ba29078adb857d1646d9ce064ad93e795645d124e212eb5a1",
}
PYODIDE_LOCK = ("pyodide-lock.json", "3a3cfb1c0bc02917a1792c1ecdf2b9b484ca406f5d03cb8af4083e97ec7d706a")

# Pyodide's own packages that the slides use. What they depend on is added automatically.
PACKAGES = ["numpy", "pandas", "matplotlib", "scipy", "statsmodels", "scikit-learn", "lxml", "sqlite3",
            "micropip", "tzdata", "pydoc_data", "packaging", "pytz"]

# Pure-Python packages that Pyodide doesn't include:
# name -> (version, imported as, depends on, URL, SHA-256)
PYPI = "https://files.pythonhosted.org/packages/"
WHEELS = {
    "seaborn": ("0.13.2", ["seaborn"], ["numpy", "pandas", "matplotlib"],
                PYPI + "83/11/00d3c3dfc25ad54e731d91449895a79e4bf2384dc3ac01809010ba88f6d5/seaborn-0.13.2-py3-none-any.whl",
                "636f8336facf092165e27924f223d3c62ca560b1f2bb5dff7ab7fad265361987"),
    "mongomock": ("4.3.0", ["mongomock"], ["packaging", "pytz", "sentinels"],
                  PYPI + "94/4d/8bea712978e3aff017a2ab50f262c620e9239cc36f348aae45e48d6a4786/mongomock-4.3.0-py2.py3-none-any.whl",
                  "5ef86bd12fc8806c6e7af32f21266c61b6c4ba96096f85129852d1c4fec1327e"),
    "sentinels": ("1.1.1", ["sentinels"], [],
                  PYPI + "49/65/dea992c6a97074f6d8ff9eab34741298cac2ce23e2b6c74fb7d08afdf85c/sentinels-1.1.1-py3-none-any.whl",
                  "835d3b28f3b47f5284afa4bf2db6e00f2dc5f80f9923d4b7e7aeeeccf6146a11"),
    "openpyxl": ("3.1.5", ["openpyxl"], ["et-xmlfile"],
                 PYPI + "c0/da/977ded879c29cbd04de313843e76868e6e13408a94ed6b987245dc7c8506/openpyxl-3.1.5-py2.py3-none-any.whl",
                 "5282c12b107bffeef825f4617dc029afaf41d0ea60823bbb665ef3079dc79de2"),
    "et-xmlfile": ("2.0.0", ["et_xmlfile"], [],
                   PYPI + "c1/8b/5fe2cc11fee489817272089c4203e679c63b570a5aaeb18d852ae3cbba6a/et_xmlfile-2.0.0-py3-none-any.whl",
                   "7a91720bc756843502c3b7504c77b8fe44217c85c537d85037f0f536151b2caa"),
}

NPM = "https://registry.npmjs.org/"
MONACO_DIR = "monaco-0.52.2"
MONACO = (NPM + "monaco-editor/-/monaco-editor-0.52.2.tgz", "c280cdcf0b0c13d1a2bf01af958d4387ed06d7f6c918401d00c4adcae1bc72b6")
# The editor itself, and colors for the two languages on the slides (not the TypeScript, CSS, ... tools).
MONACO_KEEP = ("loader.js", "editor/", "base/", "basic-languages/python/", "basic-languages/sql/")
KEY_MODES = {
    "monaco-vim-0.4.2.js": (NPM + "monaco-vim/-/monaco-vim-0.4.2.tgz", "c4c9d1fa823a632b1e55361d1e9cdfc009e1db565d63eed4068075304fb6fdfa",
                            "package/dist/monaco-vim.js"),
    "monaco-emacs-0.3.0.js": (NPM + "monaco-emacs/-/monaco-emacs-0.3.0.tgz", "ea5054e8224fba66e68a35188d480d9ef70d42f798ffcc4dae936a79f67803ff",
                              "package/dist/monaco-emacs.js"),
}


def download(url):
    try:
        with urllib.request.urlopen(url, timeout=120) as r:
            return r.read()
    except OSError as first:  # e.g. a Python without its own certificates, as on some Macs: curl uses the system's
        r = subprocess.run(["curl", "-fsSL", "--retry", "3", url], capture_output=True) if shutil.which("curl") else None
        if r is None or r.returncode:
            sys.exit(f"nb2pages: could not download {url} ({first}).\n"
                     "The first build needs an internet connection; later ones use the copies in " + CACHE)
        return r.stdout


def fetch(url, sha256):
    """The path of a checked local copy of url, downloaded if it isn't in the cache yet."""
    path = os.path.join(CACHE, sha256[:12] + "-" + url.rsplit("/", 1)[1])
    if os.path.isfile(path):
        if sha256_of(path) == sha256:
            return path
    print("downloading", url.rsplit("/", 1)[1], flush=True)
    data = download(url)
    found = hashlib.sha256(data).hexdigest()
    if found != sha256:
        sys.exit(f"nb2pages: {url} isn't the expected file (SHA-256 {found}, expected {sha256})")
    os.makedirs(CACHE, exist_ok=True)
    with open(path + ".part", "wb") as fh:
        fh.write(data)
    os.replace(path + ".part", path)
    return path


def compressed(path):
    """A compressed copy of a package. Pyodide's packages are uncompressed zip files that count on its
    own server to compress them on the way, which most web servers don't do for this kind of file:
    a student's first use of pandas would download 24 MB instead of 6 MB."""
    small = path + ".deflated"
    if not os.path.isfile(small):
        with zipfile.ZipFile(path) as old, zipfile.ZipFile(small + ".part", "w", zipfile.ZIP_DEFLATED, compresslevel=9) as new:
            for item in old.infolist():
                info = zipfile.ZipInfo(item.filename, item.date_time)
                info.external_attr = item.external_attr
                info.compress_type = zipfile.ZIP_DEFLATED
                new.writestr(info, old.read(item))
        os.replace(small + ".part", small)
    return small


def sha256_of(path):
    with open(path, "rb") as fh:
        return hashlib.sha256(fh.read()).hexdigest()


def from_npm(url, sha256):
    """{path in the package: contents}"""
    with open(fetch(url, sha256), "rb") as fh, tarfile.open(fileobj=io.BytesIO(fh.read())) as t:
        return {m.name: t.extractfile(m).read() for m in t if m.isfile()}


def package_files():
    """The list of packages for the site's copy of Pyodide, and the files to copy: {file name: local path}."""
    with open(fetch(PYODIDE_URL + PYODIDE_LOCK[0], PYODIDE_LOCK[1]), encoding="utf-8") as fh:
        lock = json.load(fh)
    packages = lock["packages"]
    key = {}  # any spelling of a package's name -> its key in the list
    for k, p in packages.items():
        key[k] = key[p["name"].lower().replace("_", "-")] = k
    files, seen = {}, set()
    todo = PACKAGES + [d for w in WHEELS.values() for d in w[2] if d not in WHEELS]
    while todo:
        name = todo.pop()
        k = key.get(name) or key[name.lower().replace("_", "-")]
        if k in seen:
            continue
        seen.add(k)
        p = packages[k]
        files[p["file_name"]] = compressed(fetch(PYODIDE_URL + p["file_name"], p["sha256"]))
        p["sha256"] = sha256_of(files[p["file_name"]])  # Pyodide checks what it downloads against this
        todo += p["depends"]
    for k, p in packages.items():
        if k not in seen:
            p["file_name"] = PYODIDE_URL + p["file_name"]
    for name, (version, imports, depends, url, sha256) in WHEELS.items():
        file_name = url.rsplit("/", 1)[1]
        files[file_name] = fetch(url, sha256)
        packages[name] = {"name": name, "version": version, "file_name": file_name, "sha256": sha256, "imports": imports,
                          "depends": depends, "install_dir": "site", "package_type": "package", "unvendored_tests": False}
    return lock, files


def use_mongomock():
    """Let this Python run the MongoDB slides the way the browser does, with the same mongomock."""
    import types
    for name in ("mongomock", "sentinels"):
        _, _, _, url, sha256 = WHEELS[name]
        sys.path.append(fetch(url, sha256))
    import mongomock
    sys.modules["pymongo"] = types.ModuleType("pymongo")
    sys.modules["pymongo"].MongoClient = mongomock.MongoClient
    sys.modules["pymongo"].ASCENDING, sys.modules["pymongo"].DESCENDING = 1, -1


def install(assets):
    vendor = os.path.join(assets, "vendor")
    keep = set()

    def target(rel):
        path = os.path.join(vendor, *rel.split("/"))
        os.makedirs(os.path.dirname(path), exist_ok=True)
        keep.add(os.path.normpath(path))
        return path

    def write(rel, data):
        path = target(rel)
        if os.path.isfile(path) and os.path.getsize(path) == len(data):
            with open(path, "rb") as fh:
                if fh.read() == data:
                    return  # unchanged: keep its date, so an upload can skip it
        with open(path, "wb") as fh:
            fh.write(data)

    def copy(rel, source):
        with open(source, "rb") as fh:
            write(rel, fh.read())

    for name, sha256 in PYODIDE_CORE.items():
        copy(f"{PYODIDE_DIR}/{name}", fetch(PYODIDE_URL + name, sha256))
    lock, files = package_files()
    for name, path in files.items():
        copy(f"{PYODIDE_DIR}/{name}", path)
    write(f"{PYODIDE_DIR}/{PYODIDE_LOCK[0]}", json.dumps(lock, separators=(",", ":"), sort_keys=True).encode())

    monaco = from_npm(*MONACO)
    for name, data in monaco.items():
        rel = name.removeprefix("package/min/vs/")
        if rel != name and rel.startswith(MONACO_KEEP):
            write(f"{MONACO_DIR}/vs/{rel}", data)
    write(f"{MONACO_DIR}/LICENSE", monaco["package/LICENSE"])
    for name, (url, sha256, member) in KEY_MODES.items():
        package = from_npm(url, sha256)
        write(name, package[member])
        write(name.replace(".js", ".LICENSE.txt"), package["package/LICENSE"])

    # Files from versions that are no longer used
    for folder, _, names in os.walk(vendor, topdown=False):
        for n in names:
            if os.path.normpath(os.path.join(folder, n)) not in keep:
                os.remove(os.path.join(folder, n))
        if not os.listdir(folder):
            os.rmdir(folder)
