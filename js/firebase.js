// Firebase setup for the login page. Student records live in Firestore at
// students/<ID> (name, salt, passwordHash, role); see scripts/upload_students.py.
import { initializeApp } from "https://www.gstatic.com/firebasejs/13.5.0/firebase-app.js";
import { getFirestore, doc, getDoc } from "https://www.gstatic.com/firebasejs/13.5.0/firebase-firestore-lite.js";

// These values identify the project; they are not secret. What the website may
// read or write is set by firestore.rules.
const firebaseConfig = {
  apiKey: "AIzaSyBCgw7duktlE-KllCo0PSaxye_yN-NncNE",
  authDomain: "ap-134.firebaseapp.com",
  projectId: "ap-134",
  storageBucket: "ap-134.firebasestorage.app",
  messagingSenderId: "66245317895",
  appId: "1:66245317895:web:dd776f46f6d0156d64e1a2",
  measurementId: "G-KBL70BX5XW",
};

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app);

export async function sha256Hex(text) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Secrets sealed with a student's own password are kept in their record:
//   accessKeyBox  the student access key, needed to read the question banks
//   adminKeyBox   the admin key (admins only), needed for the admin page
// Logging in unlocks them with the password the student typed.
const b64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const unb64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

async function boxKey(password, salt) {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: 310000 },
    base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]
  );
}

export async function sealSecret(secret, password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await boxKey(password, salt), new TextEncoder().encode(secret));
  return { salt: b64(salt), iv: b64(iv), data: b64(data) };
}

async function openSecret(box, password) {
  try {
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: unb64(box.iv) }, await boxKey(password, unb64(box.salt)), unb64(box.data)
    );
    return new TextDecoder().decode(plain);
  } catch {
    return null;
  }
}

// For accounts with role "admin": the admin key (config/admin) and the student
// access key (vault/<admin key>/meta/access), read from the database.
export async function adminKeys() {
  const admin = await getDoc(doc(db, "config", "admin"));
  const adminKey = admin.exists() ? admin.data().key : null;
  if (!adminKey) return { adminKey: null, accessKey: null };
  const access = await getDoc(doc(db, "vault", adminKey, "meta", "access"));
  return { adminKey, accessKey: access.exists() ? access.data().key : null };
}

// Returns { id, name, role, accessKey, adminKey } if the ID and password match
// a student, otherwise null. A key is null if the record has no box for it.
export async function checkLogin(id, password) {
  const snap = await getDoc(doc(db, "students", id));
  if (!snap.exists()) return null;
  const { name, salt, passwordHash, role, adminKeyBox, accessKeyBox } = snap.data();
  if ((await sha256Hex(salt + password)) !== passwordHash) return null;
  if (role === "admin") return { id, name, role, ...(await adminKeys()) }; // no key needed: the role decides
  const accessKey = accessKeyBox ? await openSecret(accessKeyBox, password) : null;
  return { id, name, role: role || "user", accessKey, adminKey: null };
}
