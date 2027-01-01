"""Read a private Simple Snip master as data, without extracting or running its code."""
import base64
import io
import json
import sys
from xml.etree import ElementTree
from zipfile import ZipFile


def member(archive, name, limit):
    matches = [entry for entry in archive.infolist() if entry.filename == name]
    if len(matches) != 1 or not 0 < matches[0].file_size <= limit:
        raise ValueError(f"Expected one valid {name} in this release")
    return archive.read(matches[0])


version = sys.argv[1]
with ZipFile(io.BytesIO(sys.stdin.buffer.read())) as master:
    project = member(master, "SimpleSnip/src/SimpleSnip/SimpleSnip.csproj", 65536)
    if ElementTree.fromstring(project).findtext(".//Version") != version + ".0":
        raise ValueError("The source version does not match the archive name")
    changes = member(master, "SimpleSnip/Changes.txt", 4096).decode().strip()
    base = f"SimpleSnip/website/SimpleSnip_{version}_"
    setup = member(master, base + "x64.msi", 25 * 1024 * 1024)
    portable = member(master, base + "Portable.zip", 25 * 1024 * 1024)

# A source ZIP is also a valid ZIP. Only the two public portable files belong here.
with ZipFile(io.BytesIO(portable)) as archive:
    if sorted(archive.namelist()) != ["README.txt", "SimpleSnip.exe"]:
        raise ValueError("Unexpected portable ZIP contents")
    readme = member(archive, "README.txt", 256 * 1024).decode()
    exe = member(archive, "SimpleSnip.exe", 25 * 1024 * 1024)
    # A Windows version resource can normalize the numeric minor component.
    numeric = ".".join(str(int(part)) for part in version.split("."))
    valid_versions = [(v + ".0.0\0").encode("utf-16-le") for v in {numeric, version}]
    if (not readme.startswith("Simple Snip " + version + "\n") or not exe.startswith(b"MZ")
            or not any(value in exe for value in valid_versions)):
        raise ValueError("The portable app does not match this version")

# The packaging step checks the actual MSI properties and extracts its EXE.
# Also reject a stale installer swapped into the ZIP after that check.
if (b"Simple Snip" not in setup or b"F9743BF5-0650-580A-A247-18107251559A" not in setup
        or (version + ".0.0").encode() not in setup):
    raise ValueError("The installer does not match this version or upgrade family")

print(json.dumps({
    "changes": changes,
    "x64.msi": base64.b64encode(setup).decode(),
    "Portable.zip": base64.b64encode(portable).decode(),
}))
