// Subject locks set by admins on the admin page, stored in Firestore at
// settings/subjects as { locked: { "022": true, ... } }. Missing = unlocked.
//   window.ATPL_SUBJECTS  the subjects that have questions (for the admin page)
//   window.ATPL_LOCKS     promise of { code: true } for locked subjects
// On the home page it also marks locked subject cards and updates the stats.
(function () {
  window.ATPL_SUBJECTS = [
    { code: "010", name: "Air Law" },
    { code: "022", name: "Instrumentation" },
    { code: "081", name: "Principles of Flight" },
  ];

  const URL_ = "https://firestore.googleapis.com/v1/projects/ap-134/databases/(default)/documents/settings/subjects"
    + "?key=AIzaSyBCgw7duktlE-KllCo0PSaxye_yN-NncNE";

  window.ATPL_LOCKS = fetch(URL_, { cache: "no-store" })
    .then((res) => (res.status === 404 ? {} : res.json()))
    .then((doc) => {
      const fields = doc?.fields?.locked?.mapValue?.fields ?? {};
      return Object.fromEntries(Object.entries(fields).filter(([, v]) => v.booleanValue).map(([code]) => [code, true]));
    })
    .catch((err) => {
      console.warn("Could not load subject locks:", err);
      return {};
    });

  async function markCards() {
    const cards = document.querySelectorAll(".subject-card[data-subject]");
    if (!cards.length) return;
    const [locks, auth] = await Promise.all([window.ATPL_LOCKS, window.ATPL_AUTH_READY]);
    const isAdmin = auth?.user.role === "admin";
    let unlocked = 0;
    let questions = 0;
    for (const card of cards) {
      if (!locks[card.dataset.subject]) {
        unlocked++;
        questions += Number(card.dataset.count) || 0;
        continue;
      }
      card.classList.add("is-locked", "admin-locked");
      card.querySelector(".card-badge").textContent = isAdmin ? "Locked · admin view" : "Locked";
      card.querySelector(".go")?.replaceWith(Object.assign(document.createElement("span"), { className: "lock", textContent: "Locked" }));
      if (!isAdmin) {
        card.removeAttribute("href"); // students cannot open it
        card.setAttribute("aria-disabled", "true");
      }
    }
    const set = (name, value) => {
      const el = document.querySelector(`[data-stat="${name}"]`);
      if (el) el.textContent = value;
    };
    set("unlocked", unlocked);
    set("questions", questions);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", markCards, { once: true });
  else markCards();
})();
