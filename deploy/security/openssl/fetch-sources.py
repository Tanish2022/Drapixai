"""Fetch the hash-pinned inputs for the private Debian OpenSSL package."""
import argparse
import hashlib
import shutil
import tempfile
import urllib.request
from pathlib import Path


def digest(path: Path) -> str:
    with path.open("rb") as stream:
        checksum = hashlib.sha256()
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            checksum.update(chunk)
        return checksum.hexdigest()


def fetch_inputs(directory: Path) -> None:
    directory.mkdir(parents=True, exist_ok=True)
    pins = Path(__file__).with_name("inputs.sha256").read_text(encoding="ascii")
    for line in pins.splitlines():
        expected, filename = line.split()
        dest = directory / filename
        if dest.is_file():
            if digest(dest) != expected:
                raise ValueError(f"Existing {filename} failed checksum verification")
            continue
        if filename == "upstream.patch":
            url = "https://github.com/openssl/openssl/commit/f3acb0a3328046741479482c51cec815839e1b05.patch"
        else:
            url = f"https://deb.debian.org/debian/pool/main/o/openssl/{filename}"
        # Publish each download only after verifying the complete file.
        with tempfile.TemporaryDirectory(dir=directory) as scratch:
            partial = Path(scratch) / filename
            with urllib.request.urlopen(url, timeout=60) as response, partial.open("xb") as stream:
                if not response.geturl().startswith("https://"):
                    raise ValueError(f"Insecure transport for {filename}")
                shutil.copyfileobj(response, stream)
            if digest(partial) != expected:
                raise ValueError(f"Downloaded {filename} failed checksum verification")
            partial.replace(dest)
    print("Verified all five private backport inputs")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    fetch_inputs(parser.parse_args().directory)
