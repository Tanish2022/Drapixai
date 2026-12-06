"""Report Debian 13 package revisions eligible for testing the official replacement."""

import json
import re
import sys
from http.client import HTTPException
from html.parser import HTMLParser
from urllib.request import Request, urlopen


CVE = "CVE-2026-124709"
TRACKER = f"https://security-tracker.debian.org/tracker/{CVE}"


class TableRows(HTMLParser):
    """Collect visible cell text and keep each table separate."""

    def __init__(self):
        super().__init__()
        self.tables = []
        self.cell = None

    def handle_starttag(self, tag, attrs):
        if tag == "table":
            self.tables.append([])
        elif tag == "tr" and self.tables:
            self.tables[-1].append([])
        elif tag in ("td", "th"):
            if not self.tables or not self.tables[-1] or self.cell is not None:
                raise ValueError("Unrecognized advisory table structure")
            self.cell = []

    def handle_data(self, data):
        if self.cell is not None:
            self.cell.append(data)

    def handle_endtag(self, tag):
        if tag in ("td", "th") and self.cell is not None:
            self.tables[-1][-1].append(" ".join("".join(self.cell).split()))
            self.cell = None


def review(html):
    parser = TableRows()
    parser.feed(html)
    parser.close()
    if not any(["Name", CVE] in table for table in parser.tables):
        raise ValueError("The response does not identify the expected advisory")
    header = ["Source Package", "Release", "Version", "Status"]
    inventories = [table[1:] for table in parser.tables if table and table[0] == header]
    if len(inventories) != 1:
        raise ValueError("The Debian package table could not be identified")

    package = ""
    entries = []
    for row in inventories[0]:
        if len(row) != 4:
            raise ValueError("Unrecognized package row")
        name, suite, version, status = row
        if name:
            package = name.split()[0]
        if package == "openssl" and suite in ("trixie", "trixie (security)"):
            if not re.fullmatch(r"[0-9][0-9A-Za-z:.+~\-]*", version):
                raise ValueError("Unrecognized Debian package version")
            entries.append({"suite": suite, "version": version, "status": status})
    if not entries:
        raise ValueError("The tracker did not report an OpenSSL revision for Trixie")
    for version in {entry["version"] for entry in entries}:
        statuses = {entry["status"] for entry in entries if entry["version"] == version}
        if len(statuses) > 1:
            raise ValueError("Conflicting tracker statuses for the same Trixie revision")
    return entries


def main():
    request = Request(TRACKER, headers={"User-Agent": "DrapixAI-release-check", "Cache-Control": "no-cache"})
    try:
        with urlopen(request, timeout=20) as response:
            if response.geturl() != TRACKER:
                raise ValueError("Unexpected redirect from the advisory page")
            page = response.read(262145)
        if len(page) > 262144:
            raise ValueError("Unexpected advisory page size")
        entries = review(page.decode("utf-8"))
    except (OSError, HTTPException, ValueError) as exc:
        print(f"Unable to confirm the Debian fix: {exc}", file=sys.stderr)
        return 2
    fixed = sorted({row["version"] for row in entries if row["status"] == "fixed"})
    print(json.dumps({"advisory": TRACKER, "revisions": entries, "fixedRevisionsToTest": fixed}, indent=2))
    return 0 if fixed else 1


if __name__ == "__main__":
    sys.exit(main())
