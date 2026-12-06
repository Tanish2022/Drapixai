"""Check or create the empty local group used by the staging credential bind mount."""

import argparse
from pathlib import Path
import subprocess
import sys


NAME = "drapixai-staging-s3"
GID = "65532"


def lookup_group(key):
    result = subprocess.run(["/usr/bin/getent", "group", key], capture_output=True, text=True)
    if result.returncode == 2:
        return []
    result.check_returncode()
    return result.stdout.splitlines()


def group_exists(groups, users, by_name, by_gid):
    local = [line for line in groups if line.split(":")[0] == NAME or line.split(":")[2] == GID]
    if any(line.split(":")[3] == GID for line in users):
        raise ValueError("A local user already uses GID 65532 as its primary group.")
    if not local and not by_name and not by_gid:
        return False
    if len(local) != 1 or by_name != local or by_gid != local:
        raise ValueError("The required group name or ID conflicts with another group entry.")
    name, _, gid, members = local[0].split(":")
    if (name, gid, members) != (NAME, GID, ""):
        raise ValueError("The required local group must have the exact name, ID and an empty member list.")
    return True


def check():
    return group_exists(Path("/etc/group").read_text().splitlines(), Path("/etc/passwd").read_text().splitlines(),
                        lookup_group(NAME), lookup_group(GID))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--create", action="store_true", help="create the group if both its name and ID are unused")
    args = parser.parse_args()
    try:
        if not check() and args.create:
            subprocess.run(["/usr/sbin/groupadd", "--gid", GID, NAME], check=True)
        if not check():
            raise ValueError("The group is missing. Run with sudo and --create during host setup.")
    except (IndexError, OSError, ValueError, subprocess.SubprocessError) as error:
        sys.exit(str(error))
    print(f"Verified empty local group {NAME} with GID {GID}.")
