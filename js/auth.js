// Login guard. Load this synchronously in <head> (no defer/async) on every
// page except login.html, so the page is hidden and redirected before it renders.
// The login page (checked against Firestore) saves the session read here.
// Other scripts can wait for the user with:  const auth = await window.ATPL_AUTH_READY;
(function () {
  const KEY = "atpl-session";
  const MAX_AGE_MS = 12 * 60 * 60 * 1000; // 12 hours
  const loginUrl = new URL("../login.html", document.currentScript.src);

  function readSession() {
    try {
      const s = JSON.parse(localStorage.getItem(KEY));
      if (s && s.id && s.name && Date.now() - s.at < MAX_AGE_MS) return s;
    } catch {}
    localStorage.removeItem(KEY);
    localStorage.removeItem("atpl-admin-key");
    localStorage.removeItem("atpl-access-key");
    return null;
  }

  const user = readSession();

  if (!user) {
    document.documentElement.style.visibility = "hidden";
    window.ATPL_AUTH_READY = Promise.resolve(null);
    loginUrl.searchParams.set("next", location.pathname + location.search + location.hash);
    location.replace(loginUrl.href);
    return;
  }

  user.role ??= "user"; // sessions saved before roles existed

  // Pages can require a role: <html data-require-role="admin">. Other users go home.
  // (This only hides the page; it is not security. Keep secrets off such pages.)
  const needed = document.documentElement.dataset.requireRole;
  if (needed && user.role !== needed) {
    document.documentElement.style.visibility = "hidden";
    window.ATPL_AUTH_READY = Promise.resolve(null);
    location.replace(new URL("../index.html", document.currentScript.src).href);
    return;
  }

  function logout() {
    localStorage.removeItem(KEY);
    localStorage.removeItem("atpl-admin-key"); // admin page access ends with the login
    localStorage.removeItem("atpl-access-key"); // and so does access to the questions
    location.replace(loginUrl.href);
  }

  window.ATPL_AUTH = { user, logout }; // user: { id, name, role }
  window.ATPL_AUTH_READY = Promise.resolve(window.ATPL_AUTH);

  // Logging out in another tab logs this tab out too.
  window.addEventListener("storage", (e) => {
    if (e.key === KEY && !readSession()) location.replace(loginUrl.href);
  });

  const adminBase = document.currentScript.src;
  document.addEventListener("DOMContentLoaded", () => {
    const slot = document.querySelector(".nav-right");
    if (!slot) return;
    const chip = document.createElement("div");
    chip.className = "user-chip";
    chip.innerHTML =
      '<span class="user-name"></span><button type="button" class="logout-btn">Log out</button>' +
      (needed === "admin"
        ? `<a class="admin-btn" href="${new URL("../index.html", adminBase).href}">Exit admin</a>` // on the admin page
        : user.role === "admin" ? `<a class="admin-btn" href="${new URL("../admin.html", adminBase).href}">Admin</a>` : "");
    chip.querySelector(".user-name").textContent = user.name;
    chip.querySelector(".logout-btn").addEventListener("click", logout);
    slot.prepend(chip);
  });
})();
