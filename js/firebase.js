// Firebase setup for the login page. Student records live in Firestore at
// students/<ID> (name, salt, passwordHash); see scripts/upload_students.py.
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
const db = getFirestore(app);

async function sha256Hex(text) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Returns { id, name } if the ID and password match a student, otherwise null.
export async function checkLogin(id, password) {
  const snap = await getDoc(doc(db, "students", id));
  if (!snap.exists()) return null;
  const { name, salt, passwordHash } = snap.data();
  if ((await sha256Hex(salt + password)) !== passwordHash) return null;
  return { id, name };
}
