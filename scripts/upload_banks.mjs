// Upload the question banks to Firestore, where the quiz reads them.
//
//   node scripts/upload_banks.mjs          upload all banks below
//   node scripts/upload_banks.mjs 022      upload only bank 022
//
// Run it after changing a bank file (for 022: python3 scripts/convert_022.py
// first). Banks are stored at qbank/<access key>/banks/<id>; firestore.rules
// lets students with the access key read them and only admins change them.
// The first run creates the access key (kept at vault/<admin key>/meta/access).
// Images referenced by a question ("image": path) are embedded, so the image
// files do not need to be published.
//
// Needs Node 18+ and data/admin_key.txt (see scripts/upload_students.py --setup).

import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { dirname, extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const BANKS = {
  "010": "data/010_air_law_question_bank.json",
  "022": "data/022_instrumentation_question_bank.json",
  "040": "data/040_human_performance_question_bank_with_explanations.json",
  "081": "data/081_principle_of_flight_question_bank.json",
};

const API_KEY = "AIzaSyBCgw7duktlE-KllCo0PSaxye_yN-NncNE";
const DOCS = "projects/ap-134/databases/(default)/documents";
const API = `https://firestore.googleapis.com/v1/${DOCS}`;
const MIME = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".gif": "image/gif", ".webp": "image/webp" };
const MAX_BYTES = 1_000_000; // Firestore limit is 1 MiB per record

const adminKey = readFileSync(resolve(ROOT, "data/admin_key.txt"), "utf8").trim();

async function call(method, url, body) {
  const res = await fetch(`${url}${url.includes("?") ? "&" : "?"}key=${API_KEY}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, data: await res.json().catch(() => null) };
}

export async function getAccessKey({ create = false } = {}) {
  const url = `${API}/vault/${adminKey}/meta/access`;
  const { status, data } = await call("GET", url);
  if (status === 200) return data.fields.key.stringValue;
  if (status !== 404 || !create) throw new Error(`Could not read the access key: HTTP ${status}`);
  const key = randomBytes(24).toString("base64url");
  const made = await call("PATCH", url, { fields: { key: { stringValue: key } } });
  if (made.status !== 200) throw new Error(`Could not create the access key: HTTP ${made.status}`);
  console.log("Created the student access key.");
  return key;
}

function readBank(file) {
  const path = resolve(ROOT, file);
  const data = JSON.parse(readFileSync(path, "utf8"));
  const list = Array.isArray(data) ? data : data.questions ?? [];
  for (const q of list) {
    if (typeof q.image === "string" && !q.image.startsWith("data:")) {
      const img = resolve(dirname(path), q.image);
      q.image = `data:${MIME[extname(img).toLowerCase()] ?? "image/jpeg"};base64,${readFileSync(img).toString("base64")}`;
    }
  }
  return JSON.stringify(data);
}

async function upload(accessKey, id, file) {
  const json = readBank(file);
  if (Buffer.byteLength(json) > MAX_BYTES) throw new Error(`${id} is too large for one record (${Buffer.byteLength(json)} bytes)`);
  const op = randomBytes(8).toString("hex");
  const { status, data } = await call("POST", `${API}:commit`, {
    writes: [
      { update: { name: `${DOCS}/vault/${adminKey}/ops/${op}`, fields: {} },
        updateTransforms: [{ fieldPath: "at", setToServerValue: "REQUEST_TIME" }] },
      { update: { name: `${DOCS}/qbank/${accessKey}/banks/${id}`,
        fields: { json: { stringValue: json }, op: { stringValue: op } } } },
    ],
  });
  if (status !== 200) throw new Error(`${id}: HTTP ${status} ${JSON.stringify(data).slice(0, 200)}`);
  console.log(`  ${id}: ${(Buffer.byteLength(json) / 1024).toFixed(0)} KB`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const wanted = process.argv.slice(2);
  const ids = wanted.length ? wanted : Object.keys(BANKS);
  for (const id of ids) if (!BANKS[id]) throw new Error(`Unknown bank ${id}; known: ${Object.keys(BANKS).join(", ")}`);
  const accessKey = await getAccessKey({ create: true });
  console.log("Uploading question banks:");
  for (const id of ids) await upload(accessKey, id, BANKS[id]);
  console.log("Done.");
}
