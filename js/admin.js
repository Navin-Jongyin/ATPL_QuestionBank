// Admin page: list, add, change and delete students in Firestore.
// Every change is allowed by firestore.rules only with the admin key.
import { db, sha256Hex, sealSecret, adminKeys } from "./firebase.js";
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
    batch.delete(doc(db, "qbank", accessKey, "results", id)); // CAAT results
  } else {
    batch.set(studentRef, { ...studentFields, op }, { merge: true });
    if (rosterFields) batch.set(rosterRef, rosterFields, { merge: true });
  }
  await batch.commit();
}

// Subject settings: settings/subjects { locked: { code: true }, examSizes: { code: 44 } },
// changed together with an op record, like student changes.
let locks = {};
let examSizes = {}; // number of Exam Mode questions; missing = the default

async function loadSubjectSettings() {
  const snap = await getDoc(doc(db, "settings", "subjects"));
  const data = snap.exists() ? snap.data() : {};
  locks = { ...data.locked };
  examSizes = { ...data.examSizes };
}

// Merges, so saving the locks leaves the exam sizes alone. The rules need
// "locked" to be there, so it is always sent.
async function saveSubjectSettings(fields) {
  const batch = writeBatch(db);
  const op = randomHex(8);
  batch.set(doc(db, "vault", key, "ops", op), { at: serverTimestamp() });
  batch.set(doc(db, "settings", "subjects"), { locked: locks, ...fields, op }, { merge: true });
  await batch.commit();
}

async function saveLocks(next) {
  await saveSubjectSettings({ locked: next });
  locks = next;
}

// Sets one subject's number; the others are kept as they are in Firestore.
async function saveExamSizes(code, size) {
  await loadSubjectSettings(); // do not send back locks or numbers another admin has changed since
  const next = { ...examSizes, [code]: size };
  await saveSubjectSettings({ examSizes: next });
  examSizes = next;
}

// One expandable row per subject: the summary shows the lock switch and the
// number of Exam Mode questions; opening it shows the form to change that number.
const openSubjects = new Set(); // keep opened subjects open after saving
const sizeDrafts = {}; // numbers typed but not saved yet, kept when the page redraws

function renderLocks() {
  const box = $("[data-subject-locks]");
  box.textContent = "";
  for (const { code, name } of window.ATPL_SUBJECTS) {
    const locked = Boolean(locks[code]);
    const size = examSizes[code] ?? window.ATPL_DEFAULT_EXAM_SIZE;
    const row = document.createElement("details");
    row.className = `student-item subject-lock${locked ? " is-locked" : ""}`;
    row.open = openSubjects.has(code);
    row.addEventListener("toggle", () => (row.open ? openSubjects.add(code) : openSubjects.delete(code)));
    row.innerHTML = `
      <summary>
        <span class="subject-lock-name"><strong></strong> <span></span></span>
        <span class="role-badge">${size} exam questions</span>
        <span class="subject-lock-state">${locked ? "Locked" : "Unlocked"}</span>
        <input type="checkbox" role="switch" class="subject-switch" data-lock="${code}"${locked ? "" : " checked"} aria-label="${name} unlocked">
      </summary>
      <form class="student-form student-body" data-exam-size="${code}">
        <label>Exam Mode questions
          <input name="size" type="number" min="1" max="500" step="1" required>
        </label>
        <button type="submit" class="admin-link">Save</button>
        <p class="admin-hint">The time limit follows the number: 72 seconds per question, so 50 questions is 60 minutes.
          If the question bank has fewer questions, all of them are used.</p>
      </form>`;
    row.querySelector("strong").textContent = code;
    row.querySelector(".subject-lock-name span").textContent = name;
    row.querySelector('input[name="size"]').value = sizeDrafts[code] ?? size;
    box.append(row);
  }
}

// CAAT results: qbank/<access key>/results/<ID> = { subjects: { code: "pass"|"fail" },
// plans: { code: { date } } }. Students report their own on results.html.
let results = {}; // { ID: { code: "pass" | "fail" } }
let plans = {}; // { ID: { code: { date } } }

async function loadResults() {
  const entries = await Promise.all(
    students.map(async (s) => {
      const snap = await getDoc(doc(db, "qbank", accessKey, "results", s.id));
      return [s.id, snap.exists() ? snap.data() : {}];
    })
  );
  results = Object.fromEntries(entries.map(([id, d]) => [id, { ...d.subjects }]));
  plans = Object.fromEntries(entries.map(([id, d]) => [id, { ...d.plans }]));
}

async function saveResult(id, code, value) {
  const next = { ...(results[id] ?? {}) };
  if (value) next[code] = value;
  else delete next[code];
  const nextPlans = { ...(plans[id] ?? {}) };
  if (value !== "fail") delete nextPlans[code]; // a retake plan only belongs to a failed subject
  const batch = writeBatch(db);
  const op = randomHex(8);
  batch.set(doc(db, "vault", key, "ops", op), { at: serverTimestamp() });
  batch.set(doc(db, "qbank", accessKey, "results", id), { subjects: next, plans: nextPlans, op });
  await batch.commit();
  results[id] = next;
  plans[id] = nextPlans;
}

function renderResults() {
  const subjects = window.ATPL_CAAT_SUBJECTS;
  $("[data-results-section]").hidden = false;
  $("[data-results-head]").innerHTML =
    `<tr><th>Student</th>${subjects.map((s) => `<th title="${s.name}">${s.code}</th>`).join("")}<th>Passed</th></tr>`;
  const body = $("[data-results-body]");
  body.textContent = "";
  for (const s of students) {
    const mine = results[s.id] ?? {};
    const tr = body.insertRow();
    const who = tr.insertCell();
    who.textContent = s.name || s.id;
    who.title = s.id;
    for (const { code, name } of subjects) {
      const value = mine[code] ?? "";
      const select = document.createElement("select");
      select.className = value ? `is-${value}` : "";
      select.dataset.result = `${s.id}:${code}`;
      select.setAttribute("aria-label", `${s.name || s.id} ${name}`);
      for (const [v, label] of [["", "–"], ["pass", "Passed"], ["fail", "Failed"]]) select.add(new Option(label, v, false, v === value));
      const cell = tr.insertCell();
      cell.append(select);
      const plan = (plans[s.id] ?? {})[code];
      if (value === "fail" && plan?.date) {
        // Retake date reported by the student.
        const p = document.createElement("small");
        p.className = "retake-date";
        p.textContent = `retake ${plan.date}`;
        cell.append(p);
      }
    }
    tr.insertCell().textContent = `${subjects.filter((x) => mine[x.code] === "pass").length}/${subjects.length}`;
  }
}

$("[data-results-body]").addEventListener("change", (e) => {
  const select = e.target.closest("select[data-result]");
  if (!select) return;
  const [id, code] = select.dataset.result.split(":");
  const label = { pass: "Passed", fail: "Failed", "": "not taken" }[select.value];
  const who = students.find((s) => s.id === id)?.name || id;
  run(() => saveResult(id, code, select.value), `${who} ${code}: ${label}.`);
});

// Refresh: reload the student list and everyone's results from Firestore.
$("[data-results-refresh]").addEventListener("click", async (e) => {
  const button = e.currentTarget;
  button.disabled = true;
  message("Refreshing results…");
  try {
    await loadStudents();
    await loadResults();
    render();
    message(`Results refreshed at ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.`);
  } catch (err) {
    console.error(err);
    message(`Could not refresh: ${err.message}`, true);
  } finally {
    button.disabled = false;
  }
});

// Export PDF: build a plain printable table and open the print dialog, where
// "Save as PDF" (or "Print to PDF") makes the file.
function buildResultsPrint() {
  const subjects = window.ATPL_CAAT_SUBJECTS;
  const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const label = { pass: "Passed", fail: "Failed" };
  const rows = students
    .map((s) => {
      const mine = results[s.id] ?? {};
      const cells = subjects
        .map(({ code }) => {
          const v = mine[code] ?? "";
          const date = v === "fail" ? (plans[s.id] ?? {})[code]?.date : "";
          return `<td class="${v ? `is-${v}` : ""}">${v ? label[v] : "–"}${date ? `<small>retake ${esc(date)}</small>` : ""}</td>`;
        })
        .join("");
      const passed = subjects.filter((x) => mine[x.code] === "pass").length;
      return `<tr><td class="who"><strong>${esc(s.name || s.id)}</strong><small>${esc(s.id)}</small></td>${cells}<td class="total">${passed}/${subjects.length}</td></tr>`;
    })
    .join("");
  const now = new Date().toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
  $("[data-results-print]").innerHTML = `
    <h1>AP134 &middot; CAAT results</h1>
    <p class="print-meta">${students.length} students &middot; exported ${esc(now)}</p>
    <table>
      <thead><tr><th>Student</th>${subjects.map((s) => `<th>${esc(s.code)}<small>${esc(s.name)}</small></th>`).join("")}<th>Passed</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>`;
}

$("[data-results-pdf]").addEventListener("click", () => {
  buildResultsPrint();
  document.body.classList.add("printing-results");
  const done = () => {
    document.body.classList.remove("printing-results");
    window.removeEventListener("afterprint", done);
  };
  window.addEventListener("afterprint", done);
  window.print();
});

// Sort by the number in the ID (AS0044, AJ0045, ... WT0067), then by the ID.
const idNumber = (id) => Number(id.match(/\d+/)?.[0] ?? Infinity);
const byNumber = (a, b) => idNumber(a.id) - idNumber(b.id) || a.id.localeCompare(b.id);

async function loadStudents() {
  const snap = await getDocs(collection(db, "vault", key, "students"));
  students = snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort(byNumber);
}

// Shown as a toast at the bottom right that says only "Success" or "Failed";
// the full text is in its tooltip and, for failures, the console. Success
// fades after a few seconds; Failed stays until clicked. Progress ("Saving…")
// is not shown.
let messageTimer = 0;
function message(text, isError = false) {
  const box = $("[data-admin-msg]");
  clearTimeout(messageTimer);
  const show = Boolean(text) && !text.endsWith("…");
  box.hidden = !show;
  if (!show) return;
  if (isError) console.warn(text);
  box.textContent = isError ? "Failed" : "Success";
  box.title = text;
  box.className = `admin-msg${isError ? " is-error" : ""}`;
  if (!isError) messageTimer = setTimeout(() => (box.hidden = true), 4000);
}
$("[data-admin-msg]").addEventListener("click", () => message(""));

function render() {
  $("[data-admin-locked]").hidden = Boolean(key);
  $("[data-admin-tools]").hidden = !key;
  if (!key) return;
  renderLocks();
  renderResults();
  $("[data-count]").textContent = `${students.length} student${students.length === 1 ? "" : "s"}`;
  const list = $("[data-students]");
  list.textContent = "";
  for (const s of students) list.append(studentItem(s));
}

// One expandable student: the summary shows ID, name and role; opening it shows
// the forms to change the role or password and the delete button.
const openIds = new Set(); // keep opened students open after saving

function studentItem(s) {
  const role = s.role || "user";
  const item = document.createElement("details");
  item.className = "student-item";
  item.dataset.id = s.id;
  item.open = openIds.has(s.id);
  item.addEventListener("toggle", () => (item.open ? openIds.add(s.id) : openIds.delete(s.id)));
  item.innerHTML = `
    <summary>
      <span class="student-id"></span>
      <span class="student-name"></span>
      <span class="role-badge role-${role}">${role}</span>
    </summary>
    <div class="student-body">
      <form class="student-form" data-form="role">
        <label>Role
          <select name="role">${ROLES.map((r) => `<option value="${r}"${r === role ? " selected" : ""}>${r}</option>`).join("")}</select>
        </label>
        <label class="admin-only-field" hidden>New password for admin (12+ characters)
          <input name="adminPassword" type="text" autocomplete="off">
        </label>
        <button type="submit" class="admin-link">Save role</button>
      </form>
      <form class="student-form" data-form="password">
        <label>New password
          <input name="password" type="text" autocomplete="off" required>
        </label>
        <button type="submit" class="admin-link">Save password</button>
      </form>
      <div class="student-danger">
        <button type="button" class="admin-link danger" data-act="delete">Delete student</button>
      </div>
    </div>`;
  item.querySelector(".student-id").textContent = s.id;
  item.querySelector(".student-name").textContent = s.name;
  return item;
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
    await Promise.all([loadStudents(), loadSubjectSettings(), loadAccessKey()]);
    await loadResults();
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

// A click on the switch changes the lock without opening or closing the row.
$("[data-subject-locks]").addEventListener("click", (e) => {
  const input = e.target.closest("input[data-lock]");
  if (!input) return;
  const row = input.closest("details");
  const wasOpen = row.open;
  setTimeout(() => (row.open = wasOpen));
});

$("[data-subject-locks]").addEventListener("input", (e) => {
  const form = e.target.closest("form[data-exam-size]");
  if (form) sizeDrafts[form.dataset.examSize] = e.target.value;
});

$("[data-subject-locks]").addEventListener("submit", (e) => {
  e.preventDefault();
  const code = e.target.dataset.examSize;
  const size = e.target.elements.size.valueAsNumber;
  const name = window.ATPL_SUBJECTS.find((s) => s.code === code).name;
  run(async () => {
    await saveExamSizes(code, size);
    delete sizeDrafts[code];
  }, `${code} ${name}: Exam Mode now has ${size} questions.`);
});

$("[data-add]").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.target;
  const { newId, newName, newPassword, newRole } = form.elements;
  const id = newId.value.trim().toUpperCase();
  const name = newName.value.trim();
  const password = newPassword.value.trim();
  const role = newRole.value;
  if (!/^[A-Z0-9]+$/.test(id)) return message("The ID may only contain letters and numbers.", true);
  if (!name || !password) return message("Enter a name and a password.", true);
  if (role === "admin" && password.length < 12) return message("Use an admin password of at least 12 characters.", true);
  if (students.some((s) => s.id === id) || (await getDoc(doc(db, "students", id))).exists()) {
    return message(`${id} already exists.`, true);
  }
  await run(async () => {
    const fields = await passwordFields(password, role);
    if (role !== "admin") delete fields.adminKeyBox; // nothing to remove on a new record
    await commit(id, { name, role, ...fields }, { name, role });
    students.push({ id, name, role });
    results[id] = {};
    students.sort(byNumber);
    form.reset();
  }, `${id} (${name}) was added.`);
});

const studentOf = (el) => students.find((x) => x.id === el.closest(".student-item").dataset.id);

// Choosing "admin" shows the password field it needs.
$("[data-students]").addEventListener("change", (e) => {
  const select = e.target.closest('select[name="role"]');
  if (!select) return;
  const field = select.form.querySelector(".admin-only-field");
  const needsPassword = select.value === "admin" && studentOf(select).role !== "admin";
  field.hidden = !needsPassword;
  field.querySelector("input").required = needsPassword;
});

$("[data-students]").addEventListener("submit", (e) => {
  e.preventDefault();
  const form = e.target;
  const s = studentOf(form);
  if (form.dataset.form === "password") {
    const password = form.elements.password.value.trim();
    if (!password) return;
    run(async () => commit(s.id, await passwordFields(password, s.role)), `Password of ${s.id} was changed.`);
    return;
  }
  // Role
  const role = form.elements.role.value;
  if (role === (s.role || "user")) return message(`${s.id} is already "${role}".`);
  if (role === "admin") {
    // An admin's password unlocks the admin key, so set a new one now.
    const password = form.elements.adminPassword.value.trim();
    if (password.length < 12) return message("Use an admin password of at least 12 characters.", true);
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
  const button = e.target.closest('button[data-act="delete"]');
  if (!button) return;
  const s = studentOf(button);
  if (!confirm(`Delete ${s.id} (${s.name})? They will no longer be able to log in.`)) return;
  run(async () => {
    await commit(s.id, null, null, { remove: true });
    students = students.filter((x) => x !== s);
    openIds.delete(s.id);
  }, `${s.id} was deleted.`);
});

// Admins get the keys from the database by their role; no key to type.
(async () => {
  if (!key) {
    try {
      const keys = await adminKeys();
      if (keys.accessKey) localStorage.setItem("atpl-access-key", keys.accessKey);
      key = keys.adminKey;
    } catch (err) {
      console.error(err);
    }
  }
  if (key) unlock(key);
  else render();
})();
