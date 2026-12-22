// Subject settings set by admins on the admin page, stored in Firestore at
// settings/subjects as { locked: { "022": true, ... }, examSizes: { "010": 44, ... } }.
// Missing = unlocked, and ATPL_DEFAULT_EXAM_SIZE questions in Exam Mode.
//   window.ATPL_SUBJECTS  the subjects that have questions (for the admin page)
//   window.ATPL_CAAT_SUBJECTS  all 13 subjects, for the CAAT exam results
//   window.ATPL_LOCKS     promise of { code: true } for locked subjects
//   window.ATPL_EXAM_SIZES  promise of { code: number of Exam Mode questions }
// On the home page it also marks locked subject cards and updates the stats.
(function () {
  window.ATPL_SUBJECTS = [
    { code: "010", name: "Air Law" },
    { code: "022", name: "Instrumentation" },
    { code: "040", name: "Human Performance" },
    { code: "081", name: "Principles of Flight" },
  ];

  // All 13 ATPL(A) subjects, for the CAAT exam results (results.html, admin page).
  window.ATPL_CAAT_SUBJECTS = [
    { code: "010", name: "Air Law" },
    { code: "021", name: "Aircraft General Knowledge" },
    { code: "022", name: "Instrumentation" },
    { code: "031", name: "Mass and Balance" },
    { code: "032", name: "Performance" },
    { code: "033", name: "Flight Planning & Monitoring" },
    { code: "040", name: "Human Performance" },
    { code: "050", name: "Meteorology" },
    { code: "061", name: "General Navigation" },
    { code: "062", name: "Radio Navigation" },
    { code: "070", name: "Operational Procedures" },
    { code: "081", name: "Principles of Flight" },
    { code: "090", name: "Communications" },
  ];

  window.ATPL_DEFAULT_EXAM_SIZE = 50;

  const URL_ = "https://firestore.googleapis.com/v1/projects/ap-134/databases/(default)/documents/settings/subjects"
    + "?key=AIzaSyBCgw7duktlE-KllCo0PSaxye_yN-NncNE";

  const settings = fetch(URL_, { cache: "no-store" })
    .then((res) => (res.status === 404 ? {} : res.json()))
    .then((doc) => doc?.fields ?? {})
    .catch((err) => {
      console.warn("Could not load subject settings:", err);
      return {};
    });
  const entriesOf = (field) => Object.entries(field?.mapValue?.fields ?? {});

  window.ATPL_LOCKS = settings.then((fields) =>
    Object.fromEntries(entriesOf(fields.locked).filter(([, v]) => v.booleanValue).map(([code]) => [code, true])));

  window.ATPL_EXAM_SIZES = settings.then((fields) =>
    Object.fromEntries(entriesOf(fields.examSizes).map(([code, v]) => [code, Number(v.integerValue)]).filter(([, n]) => n >= 1)));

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
