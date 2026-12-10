"""Upload the student list (data/ap134_data.json) to Firestore for the login page.

Each student becomes one record, students/<ID>, holding their name and a salted
SHA-256 hash of their password (never the password itself). Running it again
updates existing students; remove students in the Firebase console.

How it works, since the website's rules (firestore.rules) do not allow writes:
  1. deploy temporary rules that allow writing student records for 10 minutes,
  2. upload the records,
  3. deploy firestore.rules again, which locks the database.
Step 3 runs even if the upload fails.

Needs the Firebase CLI, logged in with access to the project.
Run from the project root:  python3 scripts/upload_students.py
"""

import hashlib
import json
import os
import subprocess
import sys
import tempfile
import time
import urllib.parse
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "data" / "ap134_data.json"
PROJECT = "ap-134"
API_KEY = "AIzaSyBCgw7duktlE-KllCo0PSaxye_yN-NncNE"  # public web key, same as js/firebase.js
BASE = f"https://firestore.googleapis.com/v1/projects/{PROJECT}/databases/(default)/documents/students"

SETUP_RULES = """rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    // TEMPORARY rules from scripts/upload_students.py; replaced by firestore.rules.
    match /students/{id} {
      allow get: if true;
      allow create, update: if request.time < timestamp.value(%d)
        && request.resource.data.keys().hasOnly(['name', 'salt', 'passwordHash']);
    }
  }
}
"""


def deploy_rules(folder):
    subprocess.run(
        ["firebase", "deploy", "--only", "firestore:rules", "--project", PROJECT, "--non-interactive"],
        cwd=folder,
        check=True,
    )


def upload(student):
    sid = student["ID"].strip().upper()
    salt = os.urandom(16).hex()
    password_hash = hashlib.sha256((salt + str(student["Password"]).strip()).encode()).hexdigest()
    body = {
        "fields": {
            "name": {"stringValue": student["Name"].strip()},
            "salt": {"stringValue": salt},
            "passwordHash": {"stringValue": password_hash},
        }
    }
    url = f"{BASE}/{urllib.parse.quote(sid)}?key={API_KEY}"
    # curl, not urllib: some Python installs on macOS have no SSL certificates.
    result = subprocess.run(
        ["curl", "-sS", "-X", "PATCH", url, "-H", "Content-Type: application/json",
         "--data-binary", "@-", "-w", "\n%{http_code}"],
        input=json.dumps(body), capture_output=True, text=True, timeout=60,
    )
    *response, status = result.stdout.rsplit("\n", 1) or [""]
    if result.returncode != 0 or status != "200":
        raise RuntimeError(f"HTTP {status}: {(response[0] if response else result.stderr)[:200]}")
    return sid


def main():
    students = json.loads(SRC.read_text(encoding="utf-8"))
    ids = [s["ID"].strip().upper() for s in students]
    if len(set(ids)) != len(ids):
        sys.exit("Duplicate IDs in the student list; fix them first.")

    with tempfile.TemporaryDirectory() as tmp:
        until_ms = int((time.time() + 10 * 60) * 1000)
        (Path(tmp) / "setup.rules").write_text(SETUP_RULES % until_ms)
        (Path(tmp) / "firebase.json").write_text(json.dumps({"firestore": {"rules": "setup.rules"}}))
        print("1/3 Opening the database for 10 minutes ...")
        deploy_rules(tmp)

    failed = []
    try:
        time.sleep(20)  # give the new rules time to take effect
        print(f"2/3 Uploading {len(students)} students ...")
        for s in students:
            try:
                print("   ", upload(s))
            except Exception as err:  # keep going; the database is locked again below
                failed.append(s["ID"])
                print("    FAILED", s["ID"], err)
    finally:
        print("3/3 Locking the database (firestore.rules) ...")
        deploy_rules(ROOT)

    if failed:
        sys.exit(f"{len(failed)} failed: {', '.join(failed)}. Run the script again.")
    print(f"Done: {len(students)} students uploaded.")


if __name__ == "__main__":
    main()
