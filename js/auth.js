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

  function logout() {
    localStorage.removeItem(KEY);
    location.replace(loginUrl.href);
  }

  window.ATPL_AUTH = { user, logout };
  window.ATPL_AUTH_READY = Promise.resolve(window.ATPL_AUTH);

  // Logging out in another tab logs this tab out too.
  window.addEventListener("storage", (e) => {
    if (e.key === KEY && !readSession()) location.replace(loginUrl.href);
  });

  document.addEventListener("DOMContentLoaded", () => {
    const slot = document.querySelector(".nav-right");
    if (!slot) return;
    const chip = document.createElement("div");
    chip.className = "user-chip";
    chip.innerHTML = '<span class="user-name"></span><button type="button" class="logout-btn">Log out</button>';
    chip.querySelector(".user-name").textContent = user.name;
    chip.querySelector(".logout-btn").addEventListener("click", logout);
    slot.prepend(chip);
  });
})();
