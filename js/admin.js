// Admin page: list, add, change and delete students in Firestore.
// Every change is allowed by firestore.rules only with the admin key.
import { db, sha256Hex, sealSecret } from "./firebase.js";
import {
  collection, deleteField, doc, getDoc, getDocs, serverTimestamp, writeBatch,
} from "https://www.gstatic.com/firebasejs/13.5.0/firebase-firestore-lite.js";

const KEY_STORE = "atpl-admin-key";
const ROLES = ["user", "admin"];
const $ = (sel) => document.querySelector(sel);

let key = localStorage.getItem(KEY_STORE);
let students = [];

const randomHex = (bytes) => [...crypto.getRandomValues(new Uint8Array(bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");

// New password fields. Every student gets the access key (to read the question
// banks) and admins also the admin key, each sealed with the new password, so
// that logging in unlocks them.
let accessKey = null; // vault/<admin key>/meta/access, read when unlocking

async function passwordFields(password, role) {
  const salt = randomHex(16);
  const fields = { salt, passwordHash: await sha256Hex(salt + password) };
  fields.accessKeyBox = await sealSecret(accessKey, password);
  fields.adminKeyBox = role === "admin" ? await sealSecret(key, password) : deleteField();
  return fields;
}

async function loadAccessKey() {
  const snap = await getDoc(doc(db, "vault", key, "meta", "access"));
  if (!snap.exists()) throw new Error("The student access key is missing; run node scripts/upload_banks.mjs");
  accessKey = snap.data().key;
}

// One admin change: the op record the rules check, the student record, and the
// admin list entry, all written together.
async function commit(id, studentFields, rosterFields, { remove = false } = {}) {
  const batch = writeBatch(db);
  const op = remove ? `delete-${id}` : randomHex(8);
  batch.set(doc(db, "vault", key, "ops", op), { at: serverTimestamp() });
  const studentRef = doc(db, "students", id);
  const rosterRef = doc(db, "vault", key, "students", id);
  if (remove) {
    batch.delete(studentRef);
    batch.delete(rosterRef);
  } else {
    batch.set(studentRef, { ...studentFields, op }, { merge: true });
    if (rosterFields) batch.set(rosterRef, rosterFields, { merge: true });
  }
  await batch.commit();
}

// Subject locks: settings/subjects { locked: { code: true } }, changed together
// with an op record, like student changes.
let locks = {};

async function loadLocks() {
  const snap = await getDoc(doc(db, "settings", "subjects"));
  locks = { ...(snap.exists() ? snap.data().locked : {}) };
}

async function saveLocks(next) {
  const batch = writeBatch(db);
  const op = randomHex(8);
  batch.set(doc(db, "vault", key, "ops", op), { at: serverTimestamp() });
  batch.set(doc(db, "settings", "subjects"), { locked: next, op });
  await batch.commit();
  locks = next;
}

function renderLocks() {
  const box = $("[data-subject-locks]");
  box.textContent = "";
  for (const { code, name } of window.ATPL_SUBJECTS) {
    const locked = Boolean(locks[code]);
    const row = document.createElement("label");
    row.className = `subject-lock${locked ? " is-locked" : ""}`;
    row.innerHTML = `<span class="subject-lock-name"><strong></strong> <span></span></span>
      <span class="subject-lock-state">${locked ? "Locked" : "Unlocked"}</span>
      <input type="checkbox" role="switch" data-lock="${code}"${locked ? "" : " checked"} aria-label="${name} unlocked">`;
    row.querySelector("strong").textContent = code;
    row.querySelector("span span").textContent = name;
    box.append(row);
  }
}

async function loadStudents() {
  const snap = await getDocs(collection(db, "vault", key, "students"));
  students = snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => a.id.localeCompare(b.id));
}

function message(text, isError = false) {
  const box = $("[data-admin-msg]");
  box.textContent = text;
  box.className = `admin-msg${isError ? " is-error" : ""}`;
  box.hidden = !text;
}

function render() {
  $("[data-admin-locked]").hidden = Boolean(key);
  $("[data-admin-tools]").hidden = !key;
  if (!key) return;
  renderLocks();
  $("[data-count]").textContent = `${students.length} student${students.length === 1 ? "" : "s"}`;
  const body = $("[data-students]");
  body.textContent = "";
  for (const s of students) {
    const tr = body.insertRow();
    tr.insertCell().textContent = s.id;
    tr.insertCell().textContent = s.name;
    const roleCell = tr.insertCell();
    const select = document.createElement("select");
    select.dataset.role = s.id;
    for (const r of ROLES) select.add(new Option(r, r, false, r === (s.role || "user")));
    roleCell.append(select);
    const actions = tr.insertCell();
    actions.className = "admin-actions";
    actions.innerHTML = '<button type="button" data-act="password">Change password</button> <button type="button" data-act="delete" class="danger">Delete</button>';
    actions.dataset.id = s.id;
  }
}

async function run(task, success) {
  message("Saving…");
  try {
    await task();
    message(success);
  } catch (err) {
    console.error(err);
    message(err.code === "permission-denied" ? "Not allowed: the admin key is wrong or was changed." : `Failed: ${err.message}`, true);
  }
  render();
}

async function unlock(candidate) {
  key = candidate;
  try {
    await Promise.all([loadStudents(), loadLocks(), loadAccessKey()]);
    localStorage.setItem(KEY_STORE, key);
    message("");
  } catch (err) {
    key = null;
    localStorage.removeItem(KEY_STORE);
    message(err.code === "permission-denied" ? "Wrong admin key." : `Could not connect: ${err.message}`, true);
  }
  render();
}

$("[data-subject-locks]").addEventListener("change", (e) => {
  const input = e.target.closest("input[data-lock]");
  if (!input) return;
  const code = input.dataset.lock;
  const next = { ...locks, [code]: !input.checked };
  const name = window.ATPL_SUBJECTS.find((s) => s.code === code).name;
  run(() => saveLocks(next), `${code} ${name} is now ${next[code] ? "locked" : "unlocked"}.`);
});

$("[data-unlock]").addEventListener("submit", (e) => {
  e.preventDefault();
  const value = e.target.adminKey.value.trim();
  if (value) unlock(value);
});

$("[data-add]").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.target;
  const id = form.newId.value.trim().toUpperCase();
  const name = form.newName.value.trim();
  const password = form.newPassword.value.trim();
  const role = form.newRole.value;
  if (!/^[A-Z0-9]+$/.test(id)) return message("The ID may only contain letters and numbers.", true);
  if (!name || !password) return message("Enter a name and a password.", true);
  if (students.some((s) => s.id === id) || (await getDoc(doc(db, "students", id))).exists()) {
    return message(`${id} already exists.`, true);
  }
  await run(async () => {
    const fields = await passwordFields(password, role);
    if (role !== "admin") delete fields.adminKeyBox; // nothing to remove on a new record
    await commit(id, { name, role, ...fields }, { name, role });
    students.push({ id, name, role });
    students.sort((a, b) => a.id.localeCompare(b.id));
    form.reset();
  }, `${id} (${name}) was added.`);
});

$("[data-students]").addEventListener("change", (e) => {
  const select = e.target.closest("select[data-role]");
  if (!select) return;
  const s = students.find((x) => x.id === select.dataset.role);
  const role = select.value;
  if (role === "admin") {
    // An admin's password unlocks the admin key, so set a new one now.
    const password = (prompt(`Set a new password for ${s.id} (${s.name}) as admin.\nUse a strong one (12+ characters): it unlocks student management.`) ?? "").trim();
    if (!password) {
      select.value = s.role || "user";
      return;
    }
    run(async () => {
      await commit(s.id, { role, ...(await passwordFields(password, role)) }, { role });
      s.role = role;
    }, `${s.id} is now admin with the new password. They need to log out and in again.`);
    return;
  }
  run(async () => {
    await commit(s.id, { role, adminKeyBox: deleteField() }, { role });
    s.role = role;
  }, `${s.id} is now "${role}". They need to log out and in again to see the change.`);
});

$("[data-students]").addEventListener("click", (e) => {
  const button = e.target.closest("button[data-act]");
  if (!button) return;
  const s = students.find((x) => x.id === button.parentElement.dataset.id);
  if (button.dataset.act === "password") {
    const password = (prompt(`New password for ${s.id} (${s.name}):`) ?? "").trim();
    if (!password) return;
    run(async () => commit(s.id, await passwordFields(password, s.role)), `Password of ${s.id} was changed.`);
  } else if (confirm(`Delete ${s.id} (${s.name})? They will no longer be able to log in.`)) {
    run(async () => {
      await commit(s.id, null, null, { remove: true });
      students = students.filter((x) => x !== s);
    }, `${s.id} was deleted.`);
  }
});

if (key) unlock(key);
else render();
