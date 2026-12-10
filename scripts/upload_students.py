"""Manage student logins in Firestore from the command line.

Each student is one record, students/<ID>, holding their name, a salted SHA-256
hash of their password (never the password itself) and a role ("user" or
"admin"). The admin page (admin.html) does the same things in the browser.

Admin changes are allowed by firestore.rules only with the admin key, which is
kept in data/admin_key.txt (git-ignored; never publish it).

One-time setup: create the admin key and the admin page's student list from the
existing student records (IDs separated by spaces):
    python3 scripts/upload_students.py --setup AS0044 AJ0045 ...

Upload or update everyone from data/ap134_data.json ([{"ID", "Name", "Password"}];
existing students keep their role, new ones get "user"):
    python3 scripts/upload_students.py

Change one student's password (typed in, never shown or saved):
    python3 scripts/upload_students.py --set-password AS0044

Needs curl; --setup also needs the Firebase CLI logged in to the project.
Run from the project root.
"""

import argparse
import getpass
import hashlib
import json
import os
import secrets
import subprocess
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "data" / "ap134_data.json"
KEY_FILE = ROOT / "data" / "admin_key.txt"
PROJECT = "ap-134"
API_KEY = "AIzaSyBCgw7duktlE-KllCo0PSaxye_yN-NncNE"  # public web key, same as js/firebase.js
DOCS = f"projects/{PROJECT}/databases/(default)/documents"
API = f"https://firestore.googleapis.com/v1/{DOCS}"
DEFAULT_ROLE = "user"

# Used once by --setup: lets config/admin be created (only if it does not exist)
# for 10 minutes, on top of the normal rules.
SETUP_RULES_EXTRA = """
    match /config/admin {
      allow create: if request.time < timestamp.value(%d);
    }
  }
}
"""


def curl(method, url, body=None):
    """Call the Firestore REST API; returns (status, parsed JSON or text)."""
    # curl, not urllib: some Python installs on macOS have no SSL certificates.
    result = subprocess.run(
        ["curl", "-sS", "-X", method, f"{url}{'&' if '?' in url else '?'}key={API_KEY}",
         "-H", "Content-Type: application/json", "--data-binary", "@-", "-w", "\n%{http_code}"],
        input=json.dumps(body) if body is not None else "", capture_output=True, text=True, timeout=60,
    )
    if result.returncode != 0:
        raise RuntimeError(result.stderr.strip()[:200])
    text, _, status = result.stdout.rpartition("\n")
    try:
        return status, json.loads(text)
    except ValueError:
        return status, text


def strings(**values):
    return {k: {"stringValue": v} for k, v in values.items()}


def get_student(sid):
    status, data = curl("GET", f"{API}/students/{sid}")
    if status == "404":
        return None
    if status != "200":
        raise RuntimeError(f"Could not read {sid}: HTTP {status} {str(data)[:200]}")
    return {k: v.get("stringValue") for k, v in data.get("fields", {}).items()}


def password_fields(password):
    salt = os.urandom(16).hex()
    return {"salt": salt, "passwordHash": hashlib.sha256((salt + password).encode()).hexdigest()}


def read_key():
    if not KEY_FILE.exists():
        sys.exit(f"{KEY_FILE.relative_to(ROOT)} not found. Run --setup first (once).")
    return KEY_FILE.read_text().strip()


def admin_write(key, sid, values, roster=None):
    """Change students/<sid> as admin: write only the given fields (others are
    kept), plus the op record the rules require, plus the admin list entry."""
    op = secrets.token_hex(8)
    writes = [
        {"update": {"name": f"{DOCS}/vault/{key}/ops/{op}", "fields": {}},
         "updateTransforms": [{"fieldPath": "at", "setToServerValue": "REQUEST_TIME"}]},
        {"update": {"name": f"{DOCS}/students/{sid}", "fields": strings(**values, op=op)},
         "updateMask": {"fieldPaths": [*values, "op"]}},
    ]
    if roster:
        writes.append({"update": {"name": f"{DOCS}/vault/{key}/students/{sid}", "fields": strings(**roster)},
                       "updateMask": {"fieldPaths": list(roster)}})
    status, data = curl("POST", f"{API}:commit", {"writes": writes})
    if status != "200":
        raise RuntimeError(f"HTTP {status}: {str(data)[:300]}")


def deploy_rules(folder):
    subprocess.run(["firebase", "deploy", "--only", "firestore:rules", "--project", PROJECT, "--non-interactive"],
                   cwd=folder, check=True)


def setup(ids):
    if KEY_FILE.exists():
        sys.exit(f"{KEY_FILE.relative_to(ROOT)} already exists; setup has been done.")
    key = secrets.token_urlsafe(24)
    rules = (ROOT / "firestore.rules").read_text()
    head, _, _ = rules.rpartition("  }\n}")  # drop the final closing braces
    with tempfile.TemporaryDirectory() as tmp:
        (Path(tmp) / "setup.rules").write_text(head + SETUP_RULES_EXTRA % int((time.time() + 600) * 1000))
        (Path(tmp) / "firebase.json").write_text(json.dumps({"firestore": {"rules": "setup.rules"}}))
        print("1/4 Allowing the admin key to be created (10 minutes) ...")
        deploy_rules(tmp)
    try:
        print("2/4 Creating the admin key ...")
        for attempt in range(12):  # new rules can take a minute to arrive
            time.sleep(10)
            status, data = curl("POST", f"{API}/config?documentId=admin", {"fields": strings(key=key)})
            if status == "200":
                break
            if status == "409":
                sys.exit("config/admin already exists in Firestore; delete it in the console to start over.")
        else:
            sys.exit(f"Could not create the admin key: HTTP {status} {str(data)[:200]}")
        KEY_FILE.write_text(key + "\n")
        print(f"    saved to {KEY_FILE.relative_to(ROOT)}")
    finally:
        print("3/4 Locking (firestore.rules) ...")
        deploy_rules(ROOT)

    print("4/4 Filling the admin page's student list ...")
    for sid in (i.strip().upper() for i in ids):
        student = get_student(sid)
        if not student:
            print("    SKIPPED", sid, "(not found)")
            continue
        fields = strings(name=student["name"], role=student.get("role") or DEFAULT_ROLE)
        for attempt in range(12):
            status, data = curl("PATCH", f"{API}/vault/{key}/students/{sid}", {"fields": fields})
            if status == "200":
                print("   ", sid)
                break
            time.sleep(10)  # the vault rule may still be on its way
        else:
            print("    FAILED", sid, status, str(data)[:200])
    print("Done. Open the admin page and enter the key from data/admin_key.txt.")


def upload_all():
    key = read_key()
    if not SRC.exists():
        sys.exit(f"{SRC.relative_to(ROOT)} not found. To change one password use --set-password <ID>.")
    students = json.loads(SRC.read_text(encoding="utf-8"))
    failed = []
    for s in students:
        sid, name = s["ID"].strip().upper(), s["Name"].strip()
        try:
            existing = get_student(sid)
            role = (existing or {}).get("role") or DEFAULT_ROLE  # never change an existing role
            values = {"name": name, **password_fields(str(s["Password"]).strip())}
            if not existing:
                values["role"] = role
            admin_write(key, sid, values, roster={"name": name, "role": role})
            print("   ", sid, "" if existing else "(new)")
        except Exception as err:
            failed.append(sid)
            print("    FAILED", sid, err)
    if failed:
        sys.exit(f"{len(failed)} failed: {', '.join(failed)}")
    print(f"Done: {len(students)} students uploaded.")


def set_password(sid):
    key = read_key()
    sid = sid.strip().upper()
    student = get_student(sid)
    if not student:
        sys.exit(f"No student {sid} in Firestore.")
    password = getpass.getpass(f"New password for {sid} ({student['name']}): ").strip()
    if not password:
        sys.exit("No password entered; nothing changed.")
    if getpass.getpass("Type it again: ").strip() != password:
        sys.exit("The two passwords differ; nothing changed.")
    admin_write(key, sid, password_fields(password))
    print(f"Done: {sid} ({student['name']}) can log in with the new password.")


def main():
    parser = argparse.ArgumentParser(description="Manage student logins in Firestore.")
    parser.add_argument("--setup", metavar="ID", nargs="+", help="one-time: create the admin key and student list")
    parser.add_argument("--set-password", metavar="ID", help="change one student's password")
    args = parser.parse_args()
    if args.setup:
        setup(args.setup)
    elif args.set_password:
        set_password(args.set_password)
    else:
        upload_all()


if __name__ == "__main__":
    main()
