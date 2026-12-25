(async function () {
  const root = document.querySelector("[data-quiz]");
  if (!root) return;
  // Resolve sound files against this script's URL (only readable before the first await).
  const scriptSrc = document.currentScript?.src || location.href;
  const auth = await window.ATPL_AUTH_READY; // set up by js/auth.js from the saved login
  if (!auth) return;
  const userName = auth.user.name;
  const userId = auth.user.id;

  const SECONDS_PER_QUESTION = 72; // 50 questions in 60 minutes
  const PASS_MARK = 75;
  const ICONS = {
    menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
    back: '<path d="M19 12H5"/><path d="M11 18l-6-6 6-6"/>',
    prev: '<path d="M15 4l-8 8 8 8"/>',
    next: '<path d="M9 4l8 8-8 8"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
    book: '<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2V5z"/><path d="M4 19a2 2 0 0 1 2-2h13"/>',
    exam: '<path d="M9 3h6v3H9z"/><path d="M8 5H6a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1h-2"/><path d="M9 13l2 2 4-4"/>',
    soundOn: '<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/>',
    soundOff: '<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M17 9l5 6M22 9l-5 6"/>',
    mock: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 3v2h6V3M8 10h8M8 14h8M8 18h5"/>',
  };
  const icon = (name, size = 22) =>
    `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
  // Answer sounds: Yedke when right, Tumtum when wrong. Muting is remembered per browser.
  const SOUND_KEY = "atpl-sound-pref"; // new key so choices saved by the old always-on version are ignored
  const sounds = {
    right: new Audio(new URL("../sound/Yedke.mp3", scriptSrc).href),
    wrong: new Audio(new URL("../sound/Tumtum.mp3", scriptSrc).href),
  };
  Object.values(sounds).forEach((a) => (a.preload = "auto"));
  // Muted by default; while muted, a hint always suggests turning sound on.
  let muted = localStorage.getItem(SOUND_KEY) !== "0";
  let hintDismissed = false; // tapping the hint hides it until the page is opened again
  const playSound = (name) => {
    if (muted) return;
    Object.values(sounds).forEach((a) => { a.pause(); a.currentTime = 0; });
    sounds[name].play().catch(() => {});
  };
  const soundButton = () =>
    `<button type="button" class="icon-btn" data-action="toggle-sound" aria-pressed="${muted}" aria-label="${muted ? "Unmute sounds" : "Mute sounds"}" title="${muted ? "Unmute sounds" : "Mute sounds"}">${icon(muted ? "soundOff" : "soundOn")}</button>` +
    (muted && !hintDismissed
      ? `<button type="button" class="sound-hint" data-action="dismiss-sound-hint" aria-label="Dismiss: turn on sound for a better experience">${icon("soundOn", 16)}<span>Turn on sound for a better experience</span></button>`
      : "");
  const escapeHtml = (s) =>
    s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const formatTime = (totalSeconds, withHours = false) => {
    const s = Math.max(0, Math.floor(totalSeconds));
    const parts = withHours ? [s / 3600, (s % 3600) / 60, s % 60] : [s / 60, s % 60];
    return parts.map((v) => String(Math.floor(v)).padStart(2, "0")).join(":");
  };

  const code = root.dataset.code ?? "";
  const title = root.dataset.title ?? document.title;
  const status = root.querySelector("[data-quiz-status]");

  // Subjects locked by an admin (js/subjects.js): students cannot open them.
  const locks = (await window.ATPL_LOCKS) ?? {};
  if (locks[code] && auth.user.role !== "admin") {
    root.classList.add("subject-closed");
    root.innerHTML = `<h1>${escapeHtml(title)} is locked</h1>
      <p>This subject is not available right now. Please check again later.</p>
      <a class="btn btn-primary" href="../index.html">Back to subjects</a>`;
    return;
  }

  // Number of Exam Mode questions, set per subject by an admin.
  const EXAM_SIZE = ((await window.ATPL_EXAM_SIZES) ?? {})[code] ?? window.ATPL_DEFAULT_EXAM_SIZE;

  // Question banks live in Firestore at qbank/<access key>/banks/<id>
  // (scripts/upload_banks.mjs). The access key is unlocked at login.
  const loadBank = async (id) => {
    const access = localStorage.getItem("atpl-access-key");
    if (!access) throw new Error("no-access");
    const res = await fetch(
      "https://firestore.googleapis.com/v1/projects/ap-134/databases/(default)/documents/qbank/" +
        `${encodeURIComponent(access)}/banks/${encodeURIComponent(id)}?key=AIzaSyBCgw7duktlE-KllCo0PSaxye_yN-NncNE`,
      { cache: "no-store" }
    );
    if (res.status === 403) throw new Error("no-access");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return JSON.parse((await res.json()).fields.json.stringValue);
  };

  let raw;
  try {
    raw = await loadBank(root.dataset.bank);
  } catch (err) {
    if (status) {
      status.textContent =
        err.message === "no-access"
          ? "Your login cannot open the questions. Log out and log in again; if that does not help, ask an admin to reset your password."
          : `Could not load the question bank (${err.message}). Check your internet connection and reload the page.`;
    }
    return;
  }
  status?.remove();

  const asList = (data) => (Array.isArray(data) ? data : data?.questions ?? []);
  const mapBank = (list) =>
    list.map((q, i) => ({
      id: String(q.id ?? i + 1),
      text: q.question,
      options: q.options,
      multi: Array.isArray(q.answers),
      // Short answer: typed into a box, checked against the accepted answers.
      short: q.type === "short_answer",
      unit: q.unit ?? "",
      // Fill in the blanks: one list of dropdown choices per ___ in the question.
      blanks: Array.isArray(q.blanks) ? q.blanks.map((b) => [...b.options]) : null,
      // Single answer: option index (-1 if unknown). Multiple select: sorted array of indices.
      // Fill in the blanks: the correct choice index for each blank.
      correct: q.type === "short_answer"
        ? (q.accepted ?? []).map(String)
        : Array.isArray(q.blanks)
        ? q.blanks.map((b) => b.answer)
        : Array.isArray(q.answers) ? [...q.answers].sort((a, b) => a - b) : Number.isInteger(q.answer) ? q.answer : -1,
      explanation: (q.explanation ?? "").trim() === (q.explanation_quick ?? "").trim() ? "" : (q.explanation ?? ""),
      quick: q.explanation_quick ?? "",
      topic: q.topic || code,
      topicName: q.topicName || title,
      // Area within the topic (e.g. 040-01-03). Banks without areas use the topic itself.
      area: q.subtopic || q.topic || code,
      areaName: q.subtopicName || q.topicName || title,
      difficulty: q.difficulty ?? "",
      image: q.image ?? "", // embedded as a data: URL by scripts/upload_banks.mjs
    }));

  const bank = mapBank(asList(raw));
  let mockBank = [];
  if (root.dataset.mock) {
    try {
      mockBank = mapBank(asList(await loadBank(root.dataset.mock)));
    } catch (err) {
      console.warn("Could not load mock exam bank:", err);
    }
  }

  // Topics, each with its areas. Topic selection is stored per area.
  const topics = [];
  bank.forEach((item, i) => {
    let t = topics.find((x) => x.code === item.topic);
    if (!t) topics.push((t = { code: item.topic, name: item.topicName, items: [], areas: [] }));
    t.items.push(i);
    let a = t.areas.find((x) => x.code === item.area);
    if (!a) t.areas.push((a = { code: item.area, name: item.areaName, items: [] }));
    a.items.push(i);
  });
  topics.sort((a, b) => a.code.localeCompare(b.code));
  topics.forEach((t) => {
    t.areas.sort((a, b) => a.code.localeCompare(b.code));
    t.hasAreas = !(t.areas.length === 1 && t.areas[0].code === t.code);
  });
  const allAreas = topics.flatMap((t) => t.areas.map((a) => a.code));
  const expanded = new Set(); // topics whose areas are shown

  const storeKey = `atpl-qbank:${code || title}`;
  const store = (() => {
    try {
      return JSON.parse(localStorage.getItem(storeKey)) || {};
    } catch {
      return {};
    }
  })();
  store.history ??= {};
  const saveStore = () => {
    try {
      localStorage.setItem(storeKey, JSON.stringify(store));
    } catch {}
  };
  const inRange = (item, i) => Number.isInteger(i) && i >= 0 && i < item.options.length;
  const hasKey = (item) =>
    item.short
      ? item.correct.some((a) => a.trim() !== "")
      : item.blanks
      ? item.blanks.length > 0 && item.correct.length === item.blanks.length &&
        item.correct.every((c, k) => Number.isInteger(c) && c >= 0 && c < item.blanks[k].length)
      : item.multi ? item.correct.length > 0 && item.correct.every((i) => inRange(item, i)) : inRange(item, item.correct);
  // A typed answer: numbers are compared by value, so "4.060", "4,06" and "4.06 m/s"
  // all match 4.06; anything else is compared ignoring case and extra spaces.
  const toNumber = (text) => {
    const m = String(text).replace(/\s+/g, "").replace(/[\u2212\u2013]/g, "-").replace(",", ".").match(/^[-+]?\d*\.?\d+/);
    return m ? Number(m[0]) : NaN;
  };
  const normalise = (text) => String(text).trim().toLowerCase().replace(/\s+/g, " ");
  const shortMatches = (accepted, typed) => {
    const a = toNumber(accepted);
    if (!Number.isNaN(a) && String(accepted).trim().match(/^[-+\u2212]?\d/)) return toNumber(typed) === a;
    return normalise(typed) !== "" && normalise(typed) === normalise(accepted);
  };
  const shortAnswerText = (item) => `${item.correct[0]}${item.unit ? ` ${item.unit}` : ""}`;

  // Is option i one of the correct answers?
  const isKeyOption = (item, i) => (item.multi ? item.correct.includes(i) : i === item.correct);
  // Did the user pick option i? (choice is an index, or an array of indices for multiple select)
  const isPicked = (choice, i) => (Array.isArray(choice) ? choice.includes(i) : choice === i);
  // Multiple select is only right when exactly the correct options are picked;
  // fill in the blanks only when every blank is right.
  const isRight = (item, choice) =>
    choice !== undefined &&
    (item.short
      ? item.correct.some((a) => shortMatches(a, choice))
      : item.blanks
      ? item.correct.every((c, k) => choice[k] === c)
      : item.multi
      ? choice.length === item.correct.length && item.correct.every((i) => choice.includes(i))
      : choice === item.correct);
  const record = (item, choice) => {
    if (!hasKey(item)) return;
    store.history[item.id] = isRight(item, choice) ? 1 : 0;
  };

  // Saved selections may name a whole topic (from before areas): that means all its areas.
  const validAreas = new Set(allAreas);
  let selected = new Set(
    (store.selected ?? allAreas).flatMap((c) => topics.find((t) => t.code === c)?.areas.map((a) => a.code) ?? [c])
      .filter((c) => validAreas.has(c))
  );
  if (!selected.size) selected = new Set(allAreas);
  const prefs = Object.assign({ mode: "study", filter: "all" }, store.prefs);
  delete prefs.shuffle; // question order is always random now
  if (prefs.mode === "mock" && !mockBank.length) prefs.mode = "study";
  store.prefs = prefs;
  const matchesFilter = (item) =>
    prefs.filter === "unattempted" ? !(item.id in store.history)
    : prefs.filter === "mistakes" ? store.history[item.id] === 0
    : true;
  const sessionBank = (forMode = mode) => (forMode === "mock" ? mockBank : bank);
  const timedMode = (forMode = mode) => forMode === "exam" || forMode === "mock";
  const pool = (forMode = prefs.mode) => {
    if (forMode === "mock") return mockBank.map((_, i) => i);
    if (forMode === "exam") return bank.map((_, i) => i);
    return bank.map((_, i) => i).filter((i) => selected.has(bank[i].area) && matchesFilter(bank[i]));
  };
  const examSizeFor = (n) => Math.min(EXAM_SIZE, n);
  const examSecondsFor = (n) => Math.max(1, Math.round((SECONDS_PER_QUESTION * n) / 60)) * 60;

  // phase: "select" (subject dashboard) | "quiz" (answering or reviewing) | "result" (score)
  let mode = null;
  let phase = "select";
  let order = [];
  let current = 0;
  let answers = new Map();
  let submitted = false;
  let timeUp = false;
  let startedAt = 0;
  let endsAt = 0;
  let finishedAt = 0;
  let examSeconds = 0;
  let reviewFilter = null;
  let drafts = new Map(); // study mode: multiple select / blank picks not yet checked
  let retest = false; // this session only repeats the questions answered wrong last time

  const shuffle = (list) => {
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
  };

  const shuffleOptions = (item) => {
    if (item.short) return;
    if (item.blanks) {
      const keyed = hasKey(item);
      item.blanks = item.blanks.map((opts, k) => {
        const perm = shuffle(opts.map((_, i) => i));
        if (keyed) item.correct[k] = perm.indexOf(item.correct[k]);
        return perm.map((old) => opts[old]);
      });
      return;
    }
    const perm = shuffle(item.options.map((_, i) => i)); // perm[newIndex] = oldIndex
    const keyed = hasKey(item);
    item.options = perm.map((old) => item.options[old]);
    if (!keyed) return;
    const newIndex = (old) => perm.indexOf(old);
    item.correct = item.multi ? item.correct.map(newIndex).sort((a, b) => a - b) : newIndex(item.correct);
  };

  // `only`: question indexes to retest instead of a fresh session.
  function begin(newMode, only = null) {
    const list = only ? (newMode === "mock" ? only : shuffle([...only])) : newMode === "mock" ? pool(newMode) : shuffle(pool(newMode));
    if (!list.length) return;
    mode = newMode;
    retest = !!only;
    rankStatus = "";
    studyDoneAt = 0;
    sessionBank().forEach(shuffleOptions);
    order = mode === "exam" && !only ? list.slice(0, examSizeFor(list.length)) : list;
    current = 0;
    answers = new Map();
    drafts = new Map();
    submitted = false;
    timeUp = false;
    examSeconds = examSecondsFor(order.length);
    reviewFilter = null;
    startedAt = Date.now();
    endsAt = startedAt + examSeconds * 1000;
    phase = "quiz";
    go(0);
  }

  document.body.classList.add("exam-mode");
  const app = document.createElement("div");
  app.className = "exam";
  const accent = getComputedStyle(root).getPropertyValue("--accent").trim();
  if (accent) app.style.setProperty("--exam-accent", accent);
  app.innerHTML = `
    <header class="exam-top">
      <a class="icon-btn exam-back" href="../index.html" aria-label="Back to subjects">${icon("back")}</a>
      <div class="exam-title"><span>${escapeHtml(code)}</span>${escapeHtml(title)}</div>
      <div class="exam-top-actions">
        <span data-el="soundBtn">${soundButton()}</span>
        <button type="button" class="icon-btn" data-action="menu" aria-label="Open question list">${icon("menu")}</button>
      </div>
      <div class="exam-progress" aria-hidden="true"><span data-el="progress"></span></div>
    </header>

    <main class="exam-body">
      <section class="mode-view dash" data-el="modeView">
        <header class="dash-hero">
          <div class="dash-hero-text">
            <p class="dash-user">Logged in as <strong>${escapeHtml(userName)}</strong> &middot; <a href="#" data-action="logout">Log out</a></p>
            <span class="dash-badge">${icon("book", 14)} Subject ${escapeHtml(code)}</span>
            <h1>${escapeHtml(title)}</h1>
            <p class="dash-sub">${bank.length} questions across ${topics.length} topic${topics.length === 1 ? "" : "s"} &middot; Pass mark ${PASS_MARK}%${bank.some(hasKey) ? "" : " &middot; Answer key not in this file yet"}</p>
          </div>
          <div class="dash-stats" data-el="dashStats"></div>
        </header>

        <div class="dash-layout">
          <div class="dash-main">
            <section class="dash-panel">
              <div class="dash-head">
                <h2><span class="step">1</span>Practice mode</h2>
              </div>
              <div class="pick-grid">
                <button type="button" class="pick-card" data-pick-mode="study">
                  <span class="pick-icon">${icon("book", 22)}</span>
                  <span class="pick-body">
                    <strong>Study Mode</strong>
                    <small>No timer. The answer and explanation appear right after each selection.</small>
                  </span>
                </button>
                <button type="button" class="pick-card" data-pick-mode="exam">
                  <span class="pick-icon">${icon("clock", 22)}</span>
                  <span class="pick-body">
                    <strong>Exam Mode</strong>
                    <small>Timed, ${Math.min(EXAM_SIZE, bank.length)} random questions from the whole bank. Answers are revealed after you submit.</small>
                  </span>
                </button>
                ${
                  mockBank.length
                    ? `<button type="button" class="pick-card" data-pick-mode="mock">
                  <span class="pick-icon">${icon("mock", 22)}</span>
                  <span class="pick-body">
                    <strong>Mock Exam</strong>
                    <small>Timed paper of ${mockBank.length} questions in the original order. Answers are revealed after you submit.</small>
                  </span>
                </button>`
                    : ""
                }
              </div>
            </section>

            <section class="dash-panel lockable" data-el="topicsPanel">
              <p class="lock-note">Exam Mode uses ${Math.min(EXAM_SIZE, bank.length)} random questions from all topics.${mockBank.length ? " Mock Exam uses a fixed paper." : ""} Topic selection applies to Study Mode only.</p>
              <div class="dash-head">
                <h2><span class="step">2</span>Topics</h2>
                <div class="dash-tools">
                  <button type="button" data-action="topics-all">Select all</button>
                  <button type="button" data-action="topics-none">Deselect all</button>
                </div>
              </div>
              <div class="topic-grid" data-el="topicGrid"></div>
            </section>

            <section class="dash-panel search-panel">
              <div class="dash-head"><h2>Search questions</h2></div>
              <label class="search-box">
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>
                <input type="search" data-el="searchInput" placeholder="Search by keyword or question number" autocomplete="off" aria-label="Search questions">
              </label>
              <p class="search-meta" data-el="searchMeta"></p>
              <div class="search-results" data-el="searchResults"></div>
            </section>
          </div>

          <aside class="dash-side">
            <section class="dash-panel rank-panel">
              <div class="dash-head"><h2>Ranking</h2></div>
              <p class="rank-sub" data-el="rankSub"></p>
              <ol class="rank-list" data-el="rankList"></ol>
            </section>

            <section class="dash-panel lockable" data-el="optionsPanel">
              <p class="lock-note">Options apply to Study Mode only.</p>
              <div class="dash-head"><h2>Options</h2></div>
              <div class="opt-list">
                <button type="button" class="opt-row" data-filter="unattempted">
                  <span><strong>Unattempted only</strong><small data-el="optUnattempted"></small></span>
                  <span class="switch" aria-hidden="true"></span>
                </button>
                <button type="button" class="opt-row" data-filter="mistakes">
                  <span><strong>Mistakes only</strong><small data-el="optMistakes"></small></span>
                  <span class="switch" aria-hidden="true"></span>
                </button>
              </div>
            </section>

            <section class="dash-panel ready-card">
              <p class="ready-eyebrow">Ready to start</p>
              <p class="ready-count" data-el="readyCount"></p>
              <p class="ready-meta" data-el="readyMeta"></p>
              <button type="button" class="ready-btn" data-action="start" data-el="startBtn"></button>
            </section>

            <button type="button" class="dash-reset" data-action="reset-progress">Reset saved progress</button>
          </aside>
        </div>
      </section>

      <div class="exam-inner" data-el="inner">
        <div class="q-card">
          <div class="exam-meta">
            <span class="meta-pos" data-el="position"></span>
            <span class="meta-ref"><span data-el="qRef"></span><span class="chip-diff" data-el="diffChip"></span></span>
            <span class="meta-right">
              <span class="chip-mode" data-el="modeChip"></span>
              <span class="exam-clock" data-el="clockChip">${icon("clock", 16)}<span data-el="clock"></span></span>
            </span>
          </div>
          <div class="q-body">
            <span class="q-subject" data-el="topicLabel"></span>
            <p class="exam-question" data-el="question"></p>
            <img class="exam-figure" data-el="figure" alt="Figure for this question" hidden>
          </div>
        </div>
        <div class="exam-options" data-el="options"></div>
        <div class="exam-feedback" data-el="feedback" aria-live="polite"></div>
      </div>

      <section class="result-view" data-el="resultView"></section>
    </main>

    <footer class="exam-bottom">
      <div class="dock">
        <button type="button" class="icon-btn nav-btn" data-action="prev" aria-label="Previous question">${icon("prev")}</button>
        <button type="button" class="dock-action" data-el="dockAction"></button>
        <button type="button" class="icon-btn nav-btn nav-next" data-action="next" aria-label="Next question">${icon("next")}</button>
      </div>
    </footer>

    <div class="drawer-backdrop" data-action="close"></div>
    <aside class="drawer" aria-label="Question tracker">
      <div class="drawer-head">
        <div><small>${escapeHtml(code)}</small><strong>${escapeHtml(title)}</strong></div>
        <button type="button" class="icon-btn" data-action="close" aria-label="Close">${icon("close")}</button>
      </div>
      <div class="drawer-score" data-el="score"></div>
      <div class="drawer-legend" data-el="legend"></div>
      <div class="drawer-grid" data-el="grid"></div>
    </aside>

    <div class="modal-backdrop" data-el="modalBackdrop">
      <div class="modal" role="alertdialog" aria-modal="true" aria-labelledby="modal-title">
        <h2 id="modal-title" data-el="modalTitle"></h2>
        <p data-el="modalText"></p>
        <div class="modal-actions">
          <button type="button" class="modal-btn" data-el="modalCancel"></button>
          <button type="button" class="modal-btn modal-btn-primary" data-el="modalOk"></button>
        </div>
      </div>
    </div>`;
  document.body.appendChild(app);
  let searchTimer = 0;
  app.querySelector('[data-el="searchInput"]').addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(renderSearch, 120);
  });

  // The side tracker sits under the header; keep its offset in step with the header height.
  const syncTopHeight = () =>
    app.style.setProperty("--exam-top-h", `${app.querySelector(".exam-top").offsetHeight}px`);
  syncTopHeight();
  window.addEventListener("resize", syncTopHeight);
  const watermark = addWatermark();

  const el = Object.fromEntries(
    Array.from(app.querySelectorAll("[data-el]")).map((n) => [n.dataset.el, n])
  );
  const q = () => sessionBank()[order[current]];
  const examRunning = () => timedMode() && phase === "quiz" && !submitted;
  const isRevealed = (item) => (mode === "study" ? answers.has(item.id) : submitted);
  const correctCount = () =>
    [...answers].filter(([id, choice]) => isRight(sessionBank().find((b) => b.id === id), choice)).length;
  const secondsLeft = () => (endsAt - Date.now()) / 1000;

  // Repeating "Name / Personal use only" across the question and result screens, so
  // screenshots carry the name of the logged-in user. It sits above everything but
  // ignores clicks.
  function addWatermark() {
    const xml = (t) => t.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="340" height="220">
      <g transform="rotate(-30 170 110)" fill="#0f172a" font-family="Segoe UI, system-ui, -apple-system, Arial, sans-serif" text-anchor="middle">
        <text x="170" y="108" font-size="20" font-weight="700">${xml(userName)}</text>
        <text x="170" y="134" font-size="14">Personal use only</text>
      </g>
    </svg>`;
    const mark = document.createElement("div");
    mark.className = "watermark";
    mark.setAttribute("aria-hidden", "true");
    const encoded = encodeURIComponent(svg).replace(/[()']/g, (c) => `%${c.charCodeAt(0).toString(16)}`);
    mark.style.backgroundImage = `url("data:image/svg+xml,${encoded}")`;
    mark.hidden = true;
    document.body.appendChild(mark);
    return mark;
  }

  function confirmDialog({ title, message, confirm, cancel = "Cancel" }) {
    return new Promise((resolve) => {
      el.modalTitle.textContent = title;
      el.modalText.textContent = message;
      el.modalOk.textContent = confirm;
      el.modalCancel.textContent = cancel;
      app.classList.add("modal-open");
      const done = (value) => {
        app.classList.remove("modal-open");
        el.modalOk.onclick = el.modalCancel.onclick = el.modalBackdrop.onclick = null;
        confirmDialog.cancel = null;
        resolve(value);
      };
      el.modalOk.onclick = () => done(true);
      el.modalCancel.onclick = () => done(false);
      el.modalBackdrop.onclick = (e) => e.target === el.modalBackdrop && done(false);
      confirmDialog.cancel = () => done(false);
      el.modalOk.focus();
    });
  }

  // Current picks for the question on screen: saved answer, or the unchecked study draft.
  const currentPicks = (item) =>
    !isRevealed(item) && mode === "study" ? drafts.get(item.id) : answers.get(item.id);

  // Question text with a dropdown in place of each ___.
  function renderBlanks() {
    const item = q();
    const revealed = isRevealed(item);
    const keyed = hasKey(item);
    const picks = currentPicks(item) ?? [];
    const parts = item.text.split("___");
    el.question.innerHTML = parts
      .map((part, k) => {
        if (k === parts.length - 1) return escapeHtml(part);
        const choice = picks[k];
        const state = revealed && keyed ? (choice === item.correct[k] ? " is-correct" : " is-wrong") : "";
        const has = Number.isInteger(choice);
        const opts = item.blanks[k]
          .map(
            (text, i) =>
              `<button type="button" class="blank-opt${choice === i ? " is-selected" : ""}" role="option" aria-selected="${choice === i}" data-blank-pick="${k}:${i}">${escapeHtml(text)}</button>`
          )
          .join("");
        const fix =
          revealed && keyed && choice !== item.correct[k]
            ? `<span class="blank-fix">&#10003; ${escapeHtml(item.blanks[k][item.correct[k]])}</span>`
            : "";
        return `${escapeHtml(part)}<span class="blank-dd${state}" data-blank-dd="${k}">` +
          `<button type="button" class="blank-btn${has ? "" : " is-empty"}" data-blank-toggle="${k}" aria-haspopup="listbox" aria-expanded="false" aria-label="Blank ${k + 1}"${revealed ? " disabled" : ""}>` +
          `<span class="blank-label">${has ? escapeHtml(item.blanks[k][choice]) : '<span class="blank-line"></span>'}</span>` +
          (revealed ? "" : `<svg class="blank-caret" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>`) +
          `</button>` +
          (revealed ? "" : `<span class="blank-menu" role="listbox" aria-label="Choices for blank ${k + 1}">${opts}</span>`) +
          `</span>${fix}`;
      })
      .join("");
  }

  // The statement with the given picks (or, by default, the correct answers) filled in.
  const filledText = (item, picks = item.correct) =>
    item.text
      .split("___")
      .map((part, k, all) =>
        k === all.length - 1
          ? escapeHtml(part)
          : `${escapeHtml(part)}<strong class="blank-ans">${Number.isInteger(picks?.[k]) ? escapeHtml(item.blanks[k][picks[k]]) : "___"}</strong>`
      )
      .join("");

  function renderOptions() {
    const item = q();
    const chosen = answers.get(item.id);
    const revealed = isRevealed(item);
    const keyed = hasKey(item);
    // What is shown as ticked: the saved answer, or the unchecked study draft.
    const picks = (item.multi || item.blanks) && !revealed && mode === "study" ? drafts.get(item.id) ?? [] : chosen;
    el.options.classList.toggle("is-locked", revealed);
    el.options.classList.toggle("is-multi", item.multi);
    if (item.blanks) {
      const filled = (picks ?? []).filter(Number.isInteger).length;
      el.options.classList.remove("is-multi");
      el.options.innerHTML =
        `<p class="multi-hint">Choose the correct answer for each blank</p>` +
        (!revealed && mode === "study"
          ? `<button type="button" class="multi-check" data-action="check-answer"${filled === item.blanks.length ? "" : " disabled"}>Check answer</button>`
          : "");
    }
    if (item.short) {
      const typed = (mode === "study" && !revealed ? drafts.get(item.id) : chosen) ?? "";
      const state = revealed && keyed ? (isRight(item, chosen) ? " is-correct" : " is-wrong") : "";
      el.options.classList.remove("is-multi");
      el.options.innerHTML = `
        <p class="multi-hint">Type your answer</p>
        <div class="short-row">
          <input type="text" class="short-input${state}" data-short inputmode="decimal" autocomplete="off"
            aria-label="Your answer" placeholder="Your answer" value="${escapeHtml(typed)}"${revealed ? " disabled" : ""}>
          ${item.unit ? `<span class="short-unit">${escapeHtml(item.unit)}</span>` : ""}
        </div>
        ${!revealed && mode === "study"
          ? `<button type="button" class="multi-check" data-action="check-answer"${typed.trim() ? "" : " disabled"}>Check answer</button>`
          : ""}`;
    }
    const optionsHtml = item.blanks || item.short ? "" : item.options
      .map((text, i) => {
        const picked = isPicked(picks, i);
        const isCorrect = revealed && keyed && isKeyOption(item, i) && (picked || !item.multi);
        const isMissed = revealed && keyed && item.multi && isKeyOption(item, i) && !picked;
        const isWrong = revealed && keyed && picked && !isKeyOption(item, i);
        const isSelected = (!revealed || !keyed) && picked;
        const cls = [
          "exam-option",
          isCorrect ? "is-correct" : "",
          isMissed ? "is-missed" : "",
          isWrong ? "is-wrong" : "",
          isSelected ? "is-selected" : "",
        ].join(" ");
        const letter = String.fromCharCode(65 + i);
        const key = isCorrect || isMissed ? "&#10003;" : isWrong ? "&#10005;" : item.multi && picked ? "&#10003;" : letter;
        const role = item.multi ? ` role="checkbox" aria-checked="${picked}"` : "";
        return `<button type="button" class="${cls.trim()}" data-option="${i}"${role}${revealed ? " disabled" : ""}>
            <span class="opt-key">${key}</span><span class="opt-text">${escapeHtml(text)}</span>
          </button>`;
      })
      .join("");
    const hint = item.multi ? '<p class="multi-hint">Select all that apply</p>' : "";
    const check =
      item.multi && !revealed && mode === "study"
        ? `<button type="button" class="multi-check" data-action="check-answer"${picks.length ? "" : " disabled"}>Check answer</button>`
        : "";
    if (!item.blanks && !item.short) el.options.innerHTML = hint + optionsHtml + check;

    if (!revealed) {
      el.feedback.className = "exam-feedback";
      el.feedback.innerHTML = "";
      return;
    }

    if (!hasKey(item)) {
      const skipped = chosen === undefined;
      el.feedback.className = `exam-feedback show skipped`;
      el.feedback.innerHTML = `
        <div class="fb-head">
          <span class="fb-icon">${skipped ? "&ndash;" : "&#10003;"}</span>
          <div>
            <p class="fb-title">${skipped ? "Not answered" : "Answer recorded"}</p>
            <p class="fb-sub">${skipped ? "You skipped this question." : "This question has no answer key yet, so it cannot be marked."}</p>
          </div>
        </div>
        ${item.quick ? `<div class="fb-explain"><span class="fb-label">Key point</span><p class="fb-quick">${escapeHtml(item.quick)}</p></div>` : ""}
        ${item.explanation ? `<div class="fb-explain"><span class="fb-label">Explanation</span><p>${escapeHtml(item.explanation)}</p></div>` : ""}`;
      return;
    }

    const keyIndexes = item.blanks || item.short ? [] : item.multi ? item.correct : [item.correct];
    const good = isRight(item, chosen);
    const skipped = chosen === undefined;
    const head = good
      ? ["&#10003;", "Correct", "Nice work &mdash; here's why."]
      : skipped
        ? ["&ndash;", "Not answered", "You skipped this question."]
        : ["&#10005;", "Incorrect", "Don't worry &mdash; here's what you need to know."];
    el.feedback.className = `exam-feedback show ${good ? "good" : "bad"}${skipped ? " skipped" : ""}`;
    el.feedback.innerHTML = `
      <div class="fb-head">
        <span class="fb-icon">${head[0]}</span>
        <div>
          <p class="fb-title">${head[1]}</p>
          <p class="fb-sub">${head[2]}</p>
        </div>
      </div>
      ${good || !item.short ? "" : `<div class="fb-answer">
        <span class="fb-label">Correct answer</span>
        <span class="fb-value">${escapeHtml(shortAnswerText(item))}</span>
      </div>`}
      ${good || !item.blanks ? "" : `<div class="fb-answer">
        <span class="fb-label">Correct answer</span>
        <p class="fb-filled">${filledText(item)}</p>
      </div>`}
      ${good || item.blanks || item.short ? "" : `<div class="fb-answer">
        <span class="fb-label">${keyIndexes.length > 1 ? "Correct answers" : "Correct answer"}</span>
        ${keyIndexes
          .map((i) => `<span class="fb-value"><span class="fb-key">${String.fromCharCode(65 + i)}</span>${escapeHtml(item.options[i])}</span>`)
          .join("")}
      </div>`}
      ${item.quick ? `<div class="fb-explain"><span class="fb-label">Key point</span><p class="fb-quick">${escapeHtml(item.quick)}</p></div>` : ""}
      ${item.explanation ? `<div class="fb-explain"><span class="fb-label">Explanation</span><p>${escapeHtml(item.explanation)}</p></div>` : ""}`;
  }

  function renderDrawer() {
    const reviewing = mode === "study" || submitted;
    el.grid.innerHTML = order
      .map((idx, pos) => {
        const item = sessionBank()[idx];
        const chosen = answers.get(item.id);
        let state = "";
        if (reviewing) {
          state = chosen === undefined ? (submitted ? "skipped" : "") : !hasKey(item) ? "answered" : isRight(item, chosen) ? "correct" : "wrong";
        } else if (chosen !== undefined) {
          state = "answered";
        }
        return `<button type="button" class="${[pos === current ? "current" : "", state].join(" ").trim()}" data-goto="${pos}">${pos + 1}</button>`;
      })
      .join("");

    const n = order.length;
    const answered = answers.size;
    const correct = correctCount();
    if (mode === "study") {
      const pct = answered ? Math.round((correct / answered) * 100) : 0;
      el.score.innerHTML = `<small>Study Mode</small><strong>${correct}</strong> correct of <strong>${answered}</strong> answered &middot; ${pct}%<br><small>${n - answered} remaining</small>`;
      el.legend.innerHTML = '<span class="dot correct"></span>Correct <span class="dot wrong"></span>Wrong';
    } else if (!submitted) {
      el.score.innerHTML = `<small>${mode === "mock" ? "Mock Exam" : "Exam Mode"}</small><strong>${answered}</strong> of <strong>${n}</strong> answered<br><small>${n - answered} unanswered &middot; <span data-el="drawerClock">${formatTime(secondsLeft())}</span> left</small>`;
      el.legend.innerHTML = '<span class="dot answered"></span>Answered <span class="dot empty"></span>Unanswered';
    } else {
      const pct = Math.round((correct / n) * 100);
      el.score.innerHTML = `<small>${mode === "mock" ? "Mock result" : "Exam result"}</small><strong>${pct}%</strong> &middot; ${passed() ? "Passed" : "Not passed"}<br><small>${correct} of ${n} correct &middot; pass mark ${PASS_MARK}%</small>`;
      el.legend.innerHTML = '<span class="dot correct"></span>Correct <span class="dot wrong"></span>Wrong <span class="dot skipped"></span>Unanswered';
    }
  }

  const passed = () => (correctCount() / order.length) * 100 >= PASS_MARK;

  function reviewState(item) {
    const chosen = answers.get(item.id);
    if (chosen === undefined) return "skipped";
    if (!hasKey(item)) return "answered";
    return isRight(item, chosen) ? "correct" : "wrong";
  }

  const wrongIndexes = () => order.filter((idx) => reviewState(sessionBank()[idx]) === "wrong");
  const retestButton = () => {
    const n = wrongIndexes().length;
    return n
      ? `<button type="button" class="result-btn primary" data-action="retest-wrong">Retest wrong answers (${n})</button>`
      : "";
  };
  const retestNote = () =>
    retest ? '<p class="result-note">Retest of questions you answered wrong.</p>' : "";

  function renderReviewList() {
    const study = mode === "study";
    const items = order.map((idx, pos) => ({ item: sessionBank()[idx], pos, state: reviewState(sessionBank()[idx]) }));
    const count = (state) => items.filter((x) => x.state === state).length;
    const filters = [
      [study ? "answered" : "all", study ? "Attempted" : "All", study ? items.length - count("skipped") : items.length],
      ["wrong", "Wrong", count("wrong")],
      ["correct", "Correct", count("correct")],
      ["skipped", study ? "Not attempted" : "Unanswered", count("skipped")],
    ];
    if (!filters.some(([key]) => key === reviewFilter)) reviewFilter = filters[0][0];
    const shown = items.filter(({ state }) =>
      reviewFilter === "all" ? true : reviewFilter === "answered" ? state !== "skipped" : state === reviewFilter
    );
    const statusText = { correct: "Correct", wrong: "Wrong", skipped: study ? "Not attempted" : "Unanswered", answered: "Answered" };

    return `
      <section class="review" data-el="review">
        <div class="review-head">
          <h2>Answer review</h2>
          <div class="review-tabs">
            ${filters
              .map(
                ([key, label, n]) =>
                  `<button type="button" class="${key === reviewFilter ? "is-on" : ""}" data-review-filter="${key}">${label} <span>${n}</span></button>`
              )
              .join("")}
          </div>
        </div>
        ${shown.length ? "" : '<p class="review-empty">No questions in this list.</p>'}
        ${shown
          .map(({ item, pos, state }) => {
            const chosen = answers.get(item.id);
            return `
          <article class="rv-item rv-${state}">
            <div class="rv-head">
              <span class="rv-num">${pos + 1}</span>
              <span class="rv-topic">${escapeHtml(item.topic ? `${item.area} · ${item.areaName}` : title)}</span>
              <span class="rv-status">${statusText[state]}</span>
            </div>
            ${item.blanks
              ? `<p class="rv-q">${filledText(item, chosen)}</p>
                 ${isRight(item, chosen) ? "" : `<p class="rv-filled"><strong>Correct:</strong> ${filledText(item)}</p>`}`
              : `<p class="rv-q">${escapeHtml(item.text)}</p>`}
            ${item.short
              ? `<p class="rv-filled"><strong>Your answer:</strong> ${chosen === undefined ? "&ndash;" : escapeHtml(chosen + (item.unit ? ` ${item.unit}` : ""))}</p>
                 ${isRight(item, chosen) ? "" : `<p class="rv-filled"><strong>Correct:</strong> ${escapeHtml(shortAnswerText(item))}</p>`}`
              : ""}
            ${item.image ? `<img class="exam-figure" src="${escapeHtml(item.image)}" alt="Figure for this question" loading="lazy">` : ""}
            ${item.multi ? '<p class="multi-hint">Select all that apply</p>' : ""}
            <ul class="rv-opts">
              ${item.options
                .map((text, i) => {
                  const keyed = hasKey(item);
                  const picked = isPicked(chosen, i);
                  const isKey = keyed && isKeyOption(item, i);
                  const cls = isKey ? "is-correct" : picked ? (keyed ? "is-wrong" : "is-picked") : "";
                  const key = isKey ? "&#10003;" : picked && keyed ? "&#10005;" : String.fromCharCode(65 + i);
                  const tag = picked ? '<em>Your answer</em>' : isKey && item.multi ? '<em>Missed</em>' : "";
                  return `<li class="${cls}"><span class="rv-key">${key}</span><span>${escapeHtml(text)}</span>${tag}</li>`;
                })
                .join("")}
            </ul>
            ${item.quick ? `<p class="rv-quick"><strong>Key point:</strong> ${escapeHtml(item.quick)}</p>` : ""}
            ${item.explanation ? `<details class="rv-exp"><summary>Show explanation</summary><p>${escapeHtml(item.explanation)}</p></details>` : ""}
          </article>`;
          })
          .join("")}
      </section>`;
  }

  // Shown on the result card for a marked score of 90% or more.
  function highScoreImage(pct) {
    return pct >= 90
      ? '<img class="result-celebrate" src="../images/high-score.jpg" alt="Thumbs up: excellent score!" width="548" height="600">'
      : "";
  }

  function renderStudyResult() {
    const n = order.length;
    const answered = answers.size;
    const remaining = n - answered;
    const keyed = order.some((idx) => hasKey(sessionBank()[idx]));
    const correct = correctCount();
    const wrong = keyed ? n - correct : 0;
    const pct = keyed ? Math.round((correct / n) * 100) : Math.round((answered / n) * 100);
    const taken = (finishedAt - startedAt) / 1000;
    el.resultView.innerHTML = `
      <div class="result-card study">
        ${keyed ? highScoreImage(pct) : ""}
        ${retestNote()}
        ${rankStatus ? `<p class="result-note rank-result" data-el="rankResult">${rankStatus}</p>` : ""}
        ${remaining ? `<p class="result-note">Session ended early &mdash; ${remaining} question${remaining === 1 ? "" : "s"} not attempted.</p>` : ""}
        ${keyed ? "" : '<p class="result-note">This bank has no answer key yet, so answers cannot be marked correct or wrong.</p>'}
        <div class="result-ring" style="--p:${pct}"><span>${pct}%</span></div>
        <h1>Study summary</h1>
        <p class="result-sub">${keyed ? `You scored ${correct} out of ${n}.${remaining ? " Questions not attempted are counted as wrong." : ""}` : `You answered ${answered} of ${n} questions.`}</p>
        <div class="result-stats">
          ${keyed ? `<div><strong class="good">${correct}</strong><span>Correct</span></div>
          <div><strong class="bad">${wrong}</strong><span>Wrong</span></div>` : `<div><strong class="good">${answered}</strong><span>Answered</span></div>`}
          <div><strong>${remaining}</strong><span>Not attempted</span></div>
          <div><strong>${formatTime(taken, taken >= 3600)}</strong><span>Time spent</span></div>
        </div>
        <div class="result-actions">
          ${remaining ? '<button type="button" class="result-btn primary" data-action="continue">Continue studying</button>' : ""}
          ${remaining ? "" : retestButton()}
          ${answered ? `<button type="button" class="result-btn${remaining || wrongIndexes().length ? "" : " primary"}" data-action="review">Review answers</button>` : ""}
          ${remaining ? retestButton().replace(" primary", "") : ""}
          <button type="button" class="result-btn" data-action="restart">Restart</button>
          <button type="button" class="result-btn" data-action="change-mode">Back to dashboard</button>
        </div>
      </div>
      ${renderReviewList()}`;
  }

  function renderResult() {
    if (mode === "study") return renderStudyResult();
    const n = order.length;
    const keyed = order.some((idx) => hasKey(sessionBank()[idx]));
    const correct = correctCount();
    const unanswered = n - answers.size;
    const wrong = keyed ? n - correct : 0;
    const pct = keyed ? Math.round((correct / n) * 100) : Math.round(((n - unanswered) / n) * 100);
    const ok = keyed && passed();
    const taken = Math.min((finishedAt - startedAt) / 1000, examSeconds);
    el.resultView.innerHTML = `
      <div class="result-card ${keyed ? (ok ? "pass" : "fail") : "study"}">
        ${retestNote()}
        ${rankStatus ? `<p class="result-note rank-result" data-el="rankResult">${rankStatus}</p>` : ""}
        ${timeUp ? '<p class="result-note">Time is up &mdash; your exam was submitted automatically.</p>' : ""}
        ${keyed ? "" : '<p class="result-note">This bank has no answer key yet, so this session cannot be marked as a pass or fail.</p>'}
        ${keyed ? highScoreImage(pct) : ""}
        <div class="result-ring" style="--p:${pct}"><span>${pct}%</span></div>
        <h1>${keyed ? (ok ? "Passed" : "Not passed") : "Exam complete"}</h1>
        <p class="result-sub">${keyed ? `You scored ${correct} out of ${n}.${unanswered ? " Unanswered questions are counted as wrong." : ""} The pass mark is ${PASS_MARK}% (${Math.ceil((n * PASS_MARK) / 100)} correct).` : `You answered ${n - unanswered} of ${n} questions.`}</p>
        <div class="result-stats">
          ${keyed ? `<div><strong class="good">${correct}</strong><span>Correct</span></div>
          <div><strong class="bad">${wrong}</strong><span>Wrong</span></div>` : `<div><strong class="good">${n - unanswered}</strong><span>Answered</span></div>`}
          <div><strong>${unanswered}</strong><span>Unanswered</span></div>
          <div><strong>${formatTime(taken)}</strong><span>Time taken</span></div>
        </div>
        <div class="result-actions">
          ${retestButton()}
          <button type="button" class="result-btn${wrongIndexes().length ? "" : " primary"}" data-action="review">Review answers</button>
          <button type="button" class="result-btn" data-action="retake">${mode === "mock" ? "Retake mock" : "Retake exam"}</button>
          <button type="button" class="result-btn" data-action="change-mode">Back to dashboard</button>
        </div>
      </div>
      ${renderReviewList()}`;
  }

  // ---------- Ranking: fastest time used to score RANK_PASS% or more in Study Mode with every topic ----------
  // Minimum score (%) for a session to be ranked; some subjects ask for more than the default.
  const RANK_PASS = { "040": 100 }[code] ?? 95;
  // Stored at qbank/<access key>/rankings/<subject>/entries/<student ID>:
  //   name, seconds (time used), total (questions in the exam), at (ms timestamp), pct (score)
  // Each student keeps only their best (fastest) time. A session counts only when it
  // covers the whole bank (all topics) and every question is answered correctly.
  const RANK_LIMIT = 10;
  let ranking = null; // null while loading, "error", or the sorted list
  let rankStatus = ""; // message on the result card after a ranked session
  const rankTotal = () => bank.length;
  let studyDoneAt = 0; // when the last question of a study session was answered
  const rankEligible = () => mode === "study" && !retest && order.length === rankTotal();

  // Called after each study answer: when the whole bank is done at RANK_PASS% or more, rank the time.
  function checkStudyFinished() {
    if (mode !== "study" || studyDoneAt || answers.size < order.length) return;
    studyDoneAt = Date.now();
    const pct = (correctCount() / order.length) * 100;
    const qualifies = order.every((idx) => hasKey(sessionBank()[idx])) && pct >= RANK_PASS;
    if (rankEligible() && qualifies) submitRanking(Math.max(1, Math.round((studyDoneAt - startedAt) / 1000)), Math.floor(pct));
  }
  const rankUrl = (id = "") =>
    "https://firestore.googleapis.com/v1/projects/ap-134/databases/(default)/documents/qbank/" +
    `${encodeURIComponent(localStorage.getItem("atpl-access-key") ?? "")}/rankings/${encodeURIComponent(code)}/entries` +
    `${id ? `/${encodeURIComponent(id)}` : ""}?key=AIzaSyBCgw7duktlE-KllCo0PSaxye_yN-NncNE`;
  const intField = (f) => Number(f?.integerValue ?? 0);
  const rankPos = (id) => (Array.isArray(ranking) ? ranking.findIndex((r) => r.id === id) + 1 : 0);

  async function loadRanking() {
    try {
      const res = await fetch(`${rankUrl()}&pageSize=300`, { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const docs = (await res.json()).documents ?? [];
      ranking = docs
        .map((d) => ({
          id: decodeURIComponent(d.name.split("/").pop()),
          name: d.fields?.name?.stringValue ?? "?",
          seconds: intField(d.fields?.seconds),
          total: intField(d.fields?.total),
          at: intField(d.fields?.at),
          // Entries saved before the score was stored count as the old 95% minimum.
          pct: d.fields?.pct ? intField(d.fields.pct) : 95,
        }))
        // Only times for the current bank size that meet this subject's minimum score are compared.
        .filter((r) => r.total === rankTotal() && r.seconds > 0 && r.pct >= RANK_PASS)
        .sort((a, b) => a.seconds - b.seconds || a.at - b.at);
    } catch {
      ranking = "error";
    }
    renderRanking();
  }

  function renderRanking() {
    const fmt = (s) => formatTime(s, s >= 3600);
    el.rankSub.textContent = `Fastest time to score ${RANK_PASS}% or more in Study Mode with all topics selected (all ${rankTotal()} questions).`;
    if (ranking === null || ranking === "error") {
      el.rankList.innerHTML = `<li class="rank-empty">${ranking === null ? "Loading&hellip;" : "Ranking is not available right now."}</li>`;
      return;
    }
    if (!ranking.length) {
      el.rankList.innerHTML = `<li class="rank-empty">No one has scored ${RANK_PASS}% or more yet. Be the first!</li>`;
      return;
    }
    const row = (r, pos) => `
      <li class="rank-row${r.id === userId ? " is-me" : ""}${pos <= 3 ? ` top-${pos}` : ""}">
        <span class="rank-pos">${pos}</span>
        <span class="rank-name">${escapeHtml(r.name)}${r.id === userId ? " <small>(you)</small>" : ""}</span>
        <span class="rank-time">${fmt(r.seconds)}</span>
      </li>`;
    const mine = rankPos(userId);
    el.rankList.innerHTML =
      ranking.slice(0, RANK_LIMIT).map((r, i) => row(r, i + 1)).join("") +
      (mine > RANK_LIMIT ? `<li class="rank-gap" aria-hidden="true">&middot;&middot;&middot;</li>${row(ranking[mine - 1], mine)}` : "");
  }

  // After a ranked study session: save the time if it beats the student's best, then report the rank.
  async function submitRanking(seconds, pct) {
    const fmt = (s) => formatTime(s, s >= 3600);
    const showStatus = (text) => {
      rankStatus = text;
      const slot = app.querySelector('[data-el="rankResult"]');
      if (slot) slot.innerHTML = text;
      else if (phase === "result") render();
    };
    showStatus(`&#127942; ${pct}%! Saving your time to the ranking&hellip;`);
    if (ranking === null || ranking === "error") await loadRanking();
    const best = Array.isArray(ranking) ? ranking.find((r) => r.id === userId) : null;
    if (best && best.seconds <= seconds) {
      showStatus(`&#127942; ${pct}% in ${fmt(seconds)}. Your best time is still ${fmt(best.seconds)} (rank #${rankPos(userId)}).`);
      return;
    }
    try {
      const body = {
        fields: {
          name: { stringValue: userName },
          seconds: { integerValue: String(seconds) },
          total: { integerValue: String(rankTotal()) },
          at: { integerValue: String(Date.now()) },
          pct: { integerValue: String(pct) },
        },
      };
      const res = await fetch(rankUrl(userId), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      await loadRanking();
      const pos = rankPos(userId);
      showStatus(`&#127942; New best time: ${fmt(seconds)}${pos ? ` &mdash; you are #${pos} of ${ranking.length}` : ""}!`);
    } catch {
      showStatus(`&#127942; ${pct}% in ${fmt(seconds)}, but the time could not be saved to the ranking.`);
    }
  }

  // ---------- Question search (subject start page) ----------
  const SEARCH_LIMIT = 50;
  const searchPool = () => [
    ...bank.map((item) => ({ item, paper: "" })),
    ...mockBank.map((item) => ({ item, paper: "Mock paper" })),
  ];
  const searchText = (item) =>
    [item.text, ...(item.options ?? []), ...(item.blanks ?? []).flat(), item.short ? item.correct.join(" ") : ""]
      .join(" \n ")
      .toLowerCase();

  // Escape text and wrap each search word in <mark>.
  function highlight(text, words) {
    const lower = text.toLowerCase();
    const marks = new Array(text.length).fill(false);
    for (const w of words) {
      for (let i = lower.indexOf(w); i !== -1; i = lower.indexOf(w, i + 1)) marks.fill(true, i, i + w.length);
    }
    let out = "";
    let open = false;
    for (let i = 0; i < text.length; i++) {
      if (marks[i] !== open) {
        out += marks[i] ? "<mark>" : "</mark>";
        open = marks[i];
      }
      out += escapeHtml(text[i]);
    }
    return open ? out + "</mark>" : out;
  }

  function searchAnswerHtml(item, words) {
    if (item.blanks) return `<p class="rv-filled"><strong>Answer:</strong> ${filledText(item)}</p>`;
    if (item.short) return `<p class="rv-filled"><strong>Answer:</strong> ${escapeHtml(shortAnswerText(item))}</p>`;
    const keyed = hasKey(item);
    return `${item.multi ? '<p class="multi-hint">Select all that apply</p>' : ""}
      <ul class="rv-opts">${item.options
        .map((text, i) => {
          const isKey = keyed && isKeyOption(item, i);
          return `<li class="${isKey ? "is-correct" : ""}"><span class="rv-key">${isKey ? "&#10003;" : String.fromCharCode(65 + i)}</span><span>${highlight(text, words)}</span></li>`;
        })
        .join("")}</ul>
      ${keyed ? "" : '<p class="search-nokey">No answer key for this question yet.</p>'}`;
  }

  // Watermark while answering, reviewing, or while search results (with answers) are shown.
  const syncWatermark = () => {
    watermark.hidden = phase === "select" && !el.searchResults.innerHTML.trim();
  };

  function renderSearch() {
    const raw = el.searchInput.value.trim().toLowerCase();
    const words = raw.split(/\s+/).filter(Boolean);
    if (!words.length) {
      el.searchMeta.textContent = "";
      el.searchResults.innerHTML = "";
      syncWatermark();
      return;
    }
    const isNumber = /^#?\d+$/.test(raw);
    const hits = searchPool().filter(({ item }) =>
      isNumber ? item.id === raw.replace("#", "") || searchText(item).includes(raw) : words.every((w) => searchText(item).includes(w))
    );
    // Exact question-number matches first.
    if (isNumber) hits.sort((a, b) => (b.item.id === raw.replace("#", "")) - (a.item.id === raw.replace("#", "")));
    const shown = hits.slice(0, SEARCH_LIMIT);
    el.searchMeta.textContent = hits.length
      ? `${hits.length} question${hits.length === 1 ? "" : "s"} found${hits.length > SEARCH_LIMIT ? ` · showing the first ${SEARCH_LIMIT}` : ""}`
      : "No questions match your search.";
    el.searchResults.innerHTML = shown
      .map(
        ({ item, paper }) => `
        <details class="search-item">
          <summary>
            <span class="search-head">
              <span class="search-num">N° ${escapeHtml(item.id)}</span>
              <span class="search-topic">${escapeHtml([paper, item.topic ? `${item.area} · ${item.areaName}` : ""].filter(Boolean).join(" · "))}</span>
            </span>
            <span class="search-q">${item.blanks ? highlight(item.text.replaceAll("___", "_____"), words) : highlight(item.text, words)}</span>
          </summary>
          <div class="search-body">
            ${item.image ? `<img class="exam-figure" src="${escapeHtml(item.image)}" alt="Figure for this question" loading="lazy">` : ""}
            ${searchAnswerHtml(item, words)}
            ${item.quick ? `<p class="rv-quick"><strong>Key point:</strong> ${escapeHtml(item.quick)}</p>` : ""}
            ${item.explanation ? `<details class="rv-exp"><summary>Show explanation</summary><p>${escapeHtml(item.explanation)}</p></details>` : ""}
          </div>
        </details>`
      )
      .join("");
    syncWatermark();
  }

  function renderDashboard() {
    const history = store.history;
    const inTopics = bank.filter((b) => selected.has(b.area));
    const seen = bank.filter((b) => b.id in history);
    const right = seen.filter((b) => history[b.id] === 1).length;
    const mastery = Math.round((right / bank.length) * 100);
    const last = store.lastExam;

    el.dashStats.innerHTML = `
      <div><span>Bank total</span><strong>${bank.length}</strong><small>questions</small></div>
      <div><span>Mastered</span><strong class="accent">${mastery}%</strong><small>${right} correct</small></div>
      <div><span>Last exam</span><strong class="${last ? (last.passed ? "good" : "bad") : ""}">${last ? `${last.pct}%` : "&ndash;"}</strong><small>${last ? (last.passed ? "Passed" : "Not passed") : "No exam yet"}</small></div>`;

    // One row: a topic (data-topic) or one of its areas (data-area).
    const row = (kind, code, name, items, state, extra = "") => {
      const done = items.filter((i) => history[bank[i].id] === 1).length;
      const wrong = items.filter((i) => history[bank[i].id] === 0).length;
      const pct = Math.round((done / items.length) * 100);
      const on = state === "on";
      return `<button type="button" class="topic-card${kind === "area" ? " area-card" : ""}${on ? " is-on" : ""}${state === "partial" ? " is-partial" : ""}" data-${kind}="${escapeHtml(code)}" aria-pressed="${state === "partial" ? "mixed" : on}">
          <span class="topic-check" aria-hidden="true"></span>
          <span class="topic-code">${escapeHtml(code)}</span>
          <span class="topic-name">${escapeHtml(name)}</span>
          ${wrong ? `<span class="topic-wrong">${wrong} wrong</span>` : ""}
          <span class="topic-bar" title="${pct}% mastered"><span style="width:${pct}%"></span></span>
          <span class="topic-count">${extra || `${items.length} Qs`}</span>
        </button>`;
    };
    el.topicGrid.innerHTML = topics
      .map((t) => {
        const picked = t.areas.filter((a) => selected.has(a.code));
        const qs = picked.reduce((n, a) => n + a.items.length, 0);
        const state = picked.length === t.areas.length ? "on" : picked.length ? "partial" : "off";
        if (!t.hasAreas) return row("topic", t.code, t.name, t.items, state);
        const open = expanded.has(t.code);
        return `<div class="topic-group${open ? " is-open" : ""}">
            <div class="topic-row">
              ${row("topic", t.code, t.name, t.items, state, `${qs} / ${t.items.length}`)}
              <button type="button" class="topic-expand" data-expand="${escapeHtml(t.code)}" aria-expanded="${open}" aria-label="${open ? "Hide" : "Show"} areas of ${escapeHtml(t.code)}"></button>
            </div>
            ${open ? `<div class="area-list">${t.areas
              .map((a) => row("area", a.code, a.name, a.items, selected.has(a.code) ? "on" : "off"))
              .join("")}</div>` : ""}
          </div>`;
      })
      .join("");

    app.querySelectorAll("[data-pick-mode]").forEach((b) => {
      const on = b.dataset.pickMode === prefs.mode;
      b.classList.toggle("is-on", on);
      b.setAttribute("aria-pressed", on);
    });
    app.querySelectorAll("[data-filter]").forEach((b) => {
      const on = b.dataset.filter === prefs.filter;
      b.classList.toggle("is-on", on);
      b.setAttribute("aria-pressed", on);
    });
    const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
    el.optUnattempted.textContent = `${plural(inTopics.filter((b) => !(b.id in history)).length, "question")} in selected topics`;
    el.optMistakes.textContent = `${plural(inTopics.filter((b) => history[b.id] === 0).length, "question")} answered wrong`;

    const n = pool().length;
    const timed = timedMode(prefs.mode);
    const count = prefs.mode === "exam" ? examSizeFor(n) : n;
    el.topicsPanel.classList.toggle("is-locked", timed);
    el.optionsPanel.classList.toggle("is-locked", timed);
    el.topicsPanel.inert = el.optionsPanel.inert = timed;
    el.readyCount.innerHTML = `<strong>${count}</strong> question${count === 1 ? "" : "s"}`;
    el.readyMeta.textContent = !n
      ? "No questions match. Select a topic or change the options."
      : prefs.mode === "exam"
        ? `Random from all topics · ${examSecondsFor(count) / 60} min · pass mark ${PASS_MARK}%`
        : prefs.mode === "mock"
          ? `Fixed paper · ${examSecondsFor(count) / 60} min · pass mark ${PASS_MARK}%`
          : `${plural(topics.filter((t) => t.areas.some((a) => selected.has(a.code))).length, "topic")} · no time limit`;
    el.startBtn.textContent = prefs.mode === "exam" ? "Start exam" : prefs.mode === "mock" ? "Start mock exam" : "Start studying";
    el.startBtn.disabled = n === 0;
  }

  function updateClock() {
    if (mode === "study" && phase === "quiz") {
      // Study Mode counts time used up (stops once every question is answered).
      const used = ((studyDoneAt || Date.now()) - startedAt) / 1000;
      el.clock.textContent = formatTime(used, used >= 3600);
      el.clockChip.classList.remove("is-low");
      return;
    }
    if (!examRunning()) return;
    const left = secondsLeft();
    el.clock.textContent = formatTime(left);
    el.clockChip.classList.toggle("is-low", left <= 300);
    const drawerClock = app.querySelector('[data-el="drawerClock"]');
    if (drawerClock) drawerClock.textContent = formatTime(left);
  }

  function render() {
    app.dataset.phase = phase;
    syncWatermark();
    app.dataset.activeMode = mode ?? "";
    app.dataset.submitted = submitted;
    el.modeView.hidden = phase !== "select";
    el.inner.hidden = phase !== "quiz";
    el.resultView.hidden = phase !== "result";

    if (phase === "result") renderResult();
    if (phase === "select") {
      el.progress.style.width = "0";
      renderDashboard();
      return;
    }

    const n = order.length;
    el.progress.style.width = `${(answers.size / n) * 100}%`;
    renderDrawer();
    if (phase !== "quiz") return;

    el.position.textContent = `Q  ${current + 1} / ${n}`;
    el.qRef.textContent = `N° ${q().id} (1 mark)`;
    if (q().blanks) renderBlanks();
    else el.question.textContent = q().text;
    el.figure.hidden = !q().image;
    if (q().image) el.figure.src = q().image;
    else el.figure.removeAttribute("src");
    el.topicLabel.textContent = q().topic ? `${q().area} · ${q().areaName}` : `${code} · ${title}`;
    el.diffChip.textContent = q().difficulty;
    el.diffChip.dataset.level = q().difficulty.toLowerCase();
    el.diffChip.hidden = !q().difficulty;
    el.modeChip.textContent =
      retest ? (submitted ? "Retest review" : "Retest") : mode === "study" ? "Study Mode" : mode === "mock" ? (submitted ? "Mock review" : "Mock Exam") : submitted ? "Exam review" : "Exam Mode";
    el.clockChip.hidden = !(examRunning() || mode === "study");
    el.modeChip.hidden = examRunning(); // the clock takes the right-hand slot while timed
    updateClock();
    renderOptions();

    app.querySelector('[data-action="prev"]').disabled = current === 0;
    app.querySelector('[data-action="next"]').disabled = current === n - 1;
    if (mode === "study") {
      el.dockAction.dataset.action = "end-study";
      el.dockAction.textContent = answers.size === n ? "See results" : "End study";
    } else {
      el.dockAction.dataset.action = submitted ? "results" : "submit";
      el.dockAction.textContent = submitted ? "View results" : mode === "mock" ? "Submit mock" : "Submit exam";
    }
  }

  function go(pos) {
    current = Math.max(0, Math.min(pos, order.length - 1));
    render();
    app.querySelector(".exam-body").scrollTop = 0;
    el.inner.classList.remove("enter");
    void el.inner.offsetWidth;
    el.inner.classList.add("enter");
  }

  function finishExam(auto = false) {
    submitted = true;
    timeUp = auto;
    finishedAt = Date.now();
    if (mode !== "mock" && order.some((idx) => hasKey(sessionBank()[idx]))) {
      answers.forEach((choice, id) => record(sessionBank().find((b) => b.id === id), choice));
      saveStore();
    }
    // A retest is only part of a paper, so it does not replace the last exam score.
    if (mode !== "mock" && !retest && order.some((idx) => hasKey(sessionBank()[idx]))) {
      const correct = correctCount();
      store.lastExam = {
        pct: Math.round((correct / order.length) * 100),
        correct,
        total: order.length,
        passed: passed(),
        at: finishedAt,
      };
      saveStore();
    }
    phase = "result";
    setDrawer(false);
    render();
    app.querySelector(".exam-body").scrollTop = 0;
  }

  async function requestSubmit() {
    const unanswered = order.length - answers.size;
    if (unanswered > 0) {
      const ok = await confirmDialog({
        title: mode === "mock" ? "Submit mock exam?" : "Submit exam?",
        message: `You still have ${unanswered} unanswered question${unanswered === 1 ? "" : "s"}. Unanswered questions will be marked as incorrect. Are you sure you want to submit?`,
        confirm: mode === "mock" ? "Submit mock" : "Submit exam",
        cancel: "Keep answering",
      });
      if (!ok) return;
    }
    finishExam();
  }

  async function requestEndStudy() {
    const remaining = order.length - answers.size;
    if (remaining > 0) {
      const ok = await confirmDialog({
        title: "End study session?",
        message: `You have answered ${answers.size} of ${order.length} questions. End now and see your results? You can continue studying afterwards.`,
        confirm: "See results",
        cancel: "Keep studying",
      });
      if (!ok) return;
    }
    finishedAt = Date.now();
    phase = "result";
    render();
    app.querySelector(".exam-body").scrollTop = 0;
  }

  async function confirmLeaveExam() {
    if (!examRunning()) return true;
    return confirmDialog({
      title: mode === "mock" ? "Leave the mock exam?" : "Leave the exam?",
      message: "Your exam is still in progress. If you leave now, your answers will be lost.",
      confirm: mode === "mock" ? "Leave mock" : "Leave exam",
      cancel: "Stay",
    });
  }

  const showFeedback = () =>
    requestAnimationFrame(() => el.feedback.scrollIntoView({ behavior: "smooth", block: "end" }));

  const setDrawer = (open) => app.classList.toggle("drawer-open", open);

  app.addEventListener("click", async (e) => {
    if (e.target.closest(".modal-backdrop")) return;

    const blankToggle = e.target.closest("[data-blank-toggle]");
    if (blankToggle) {
      const dd = blankToggle.closest(".blank-dd");
      const wasOpen = dd.classList.contains("is-open");
      closeBlankMenus();
      if (!wasOpen) openBlankMenu(dd);
      return;
    }
    const blankPick = e.target.closest("[data-blank-pick]");
    if (blankPick) {
      const [k, i] = blankPick.dataset.blankPick.split(":").map(Number);
      setBlank(k, i);
      return;
    }

    const target = e.target.closest("[data-pick-mode], [data-filter], [data-review-filter], [data-option], [data-action], [data-goto], [data-topic], [data-area], [data-expand]");
    if (!target) return;

    if (target.closest(".lockable.is-locked")) return;

    if (target.dataset.reviewFilter) {
      reviewFilter = target.dataset.reviewFilter;
      app.querySelector('[data-el="review"]').outerHTML = renderReviewList();
      return;
    }

    if (target.dataset.expand !== undefined) {
      const topic = target.dataset.expand;
      expanded.has(topic) ? expanded.delete(topic) : expanded.add(topic);
      renderDashboard();
    } else if (target.dataset.topic !== undefined || target.dataset.area !== undefined) {
      // A topic turns all its areas on, or off when they are all on already.
      const codes = target.dataset.area !== undefined
        ? [target.dataset.area]
        : topics.find((t) => t.code === target.dataset.topic).areas.map((a) => a.code);
      const allOn = codes.every((c) => selected.has(c));
      codes.forEach((c) => (allOn ? selected.delete(c) : selected.add(c)));
      store.selected = [...selected];
      saveStore();
      renderDashboard();
    } else if (target.dataset.pickMode) {
      prefs.mode = target.dataset.pickMode;
      saveStore();
      renderDashboard();
    } else if (target.dataset.filter) {
      prefs.filter = prefs.filter === target.dataset.filter ? "all" : target.dataset.filter;
      saveStore();
      renderDashboard();
    } else if (target.dataset.option !== undefined) {
      const item = q();
      if (isRevealed(item)) return;
      const i = Number(target.dataset.option);
      if (item.multi) {
        const source = mode === "study" ? drafts.get(item.id) : answers.get(item.id);
        const next = new Set(source ?? []);
        next.has(i) ? next.delete(i) : next.add(i);
        const list = [...next].sort((a, b) => a - b);
        if (mode === "study") drafts.set(item.id, list);
        else if (list.length) answers.set(item.id, list);
        else answers.delete(item.id);
        render();
        return;
      }
      answers.set(item.id, i);
      if (mode === "study") {
        record(item, answers.get(item.id));
        saveStore();
      }
      render();
      if (mode === "study" && hasKey(item)) playSound(isRight(item, answers.get(item.id)) ? "right" : "wrong");
      checkStudyFinished();
      if (mode === "study" && !isRight(item, answers.get(item.id))) showFeedback();
    } else if (target.dataset.goto !== undefined) {
      if (phase !== "quiz") phase = "quiz";
      go(Number(target.dataset.goto));
      setDrawer(false);
    } else {
      switch (target.dataset.action) {
        case "logout": e.preventDefault(); window.ATPL_AUTH.logout(); break;
        case "check-answer": {
          const item = q();
          const picks = drafts.get(item.id) ?? (item.short ? "" : []);
          const complete = item.short
            ? String(picks).trim() !== ""
            : item.blanks
            ? item.blanks.every((_, k) => Number.isInteger(picks[k]))
            : picks.length > 0;
          if (!complete || isRevealed(item)) break;
          answers.set(item.id, item.short ? picks.trim() : picks);
          drafts.delete(item.id);
          record(item, answers.get(item.id));
          saveStore();
          render();
          if (hasKey(item)) playSound(isRight(item, answers.get(item.id)) ? "right" : "wrong");
          checkStudyFinished();
          if (!isRight(item, answers.get(item.id))) showFeedback();
          break;
        }
        case "prev": go(current - 1); break;
        case "next": go(current + 1); break;
        case "menu": setDrawer(true); break;
        case "dismiss-sound-hint":
          hintDismissed = true;
          app.querySelector('[data-el="soundBtn"]').innerHTML = soundButton();
          break;
        case "toggle-sound":
          muted = !muted;
          localStorage.setItem(SOUND_KEY, muted ? "1" : "0");
          if (muted) Object.values(sounds).forEach((a) => a.pause());
          app.querySelector('[data-el="soundBtn"]').innerHTML = soundButton();
          break;
        case "close": setDrawer(false); break;
        case "restart": setDrawer(false); begin("study"); break;
        case "retake": setDrawer(false); begin(mode === "mock" ? "mock" : "exam"); break;
        case "retest-wrong": setDrawer(false); begin(mode, wrongIndexes()); break;
        case "submit": setDrawer(false); requestSubmit(); break;
        case "end-study": setDrawer(false); requestEndStudy(); break;
        case "continue": {
          const next = order.findIndex((idx) => !answers.has(bank[idx].id));
          phase = "quiz";
          go(next === -1 ? current : next);
          break;
        }
        case "results":
          setDrawer(false);
          phase = "result";
          render();
          app.querySelector(".exam-body").scrollTop = 0;
          break;
        case "review":
          app.querySelector('[data-el="review"]')?.scrollIntoView({ behavior: "smooth", block: "start" });
          break;
        case "start": begin(prefs.mode); break;
        case "topics-all":
        case "topics-none":
          selected = new Set(target.dataset.action === "topics-all" ? allAreas : []);
          store.selected = [...selected];
          saveStore();
          renderDashboard();
          break;
        case "reset-progress":
          if (
            await confirmDialog({
              title: "Reset saved progress?",
              message: "This clears your answer history and last exam result for this subject.",
              confirm: "Reset",
            })
          ) {
            store.history = {};
            delete store.lastExam;
            saveStore();
            renderDashboard();
          }
          break;
        case "change-mode":
          setDrawer(false);
          if (await confirmLeaveExam()) {
            phase = "select";
            mode = null;
            render();
          }
          break;
      }
    }
  });

  app.addEventListener("input", (e) => {
    const box = e.target.closest("input[data-short]");
    if (!box || phase !== "quiz") return;
    const item = q();
    if (!item.short || isRevealed(item)) return;
    if (mode === "study") {
      drafts.set(item.id, box.value);
      const check = app.querySelector('[data-action="check-answer"]');
      if (check) check.disabled = !box.value.trim();
    } else {
      if (box.value.trim()) answers.set(item.id, box.value.trim());
      else answers.delete(item.id);
      el.progress.style.width = `${(answers.size / order.length) * 100}%`;
      renderDrawer();
    }
  });

  // Custom dropdowns for fill-in-the-blank questions.
  function closeBlankMenus() {
    app.querySelectorAll(".blank-dd.is-open").forEach((dd) => {
      dd.classList.remove("is-open", "drop-up", "align-right");
      dd.querySelector(".blank-btn").setAttribute("aria-expanded", "false");
    });
  }

  function openBlankMenu(dd) {
    const btn = dd.querySelector(".blank-btn");
    const menu = dd.querySelector(".blank-menu");
    if (!menu || btn.disabled) return;
    dd.classList.add("is-open");
    btn.setAttribute("aria-expanded", "true");
    // Keep the list on screen: open upwards or align right when there is no room.
    const r = menu.getBoundingClientRect();
    const b = btn.getBoundingClientRect();
    if (r.right > window.innerWidth - 8) dd.classList.add("align-right");
    if (r.bottom > window.innerHeight - 8 && b.top - r.height > 8) dd.classList.add("drop-up");
    (menu.querySelector(".is-selected") || menu.querySelector(".blank-opt"))?.focus();
  }

  function setBlank(k, i) {
    if (phase !== "quiz") return;
    const item = q();
    if (!item.blanks || isRevealed(item)) return;
    const picks = [...(currentPicks(item) ?? item.blanks.map(() => null))];
    picks[k] = i;
    if (mode === "study") drafts.set(item.id, picks);
    else answers.set(item.id, picks);
    render();
    el.question.querySelector(`[data-blank-toggle="${k}"]`)?.focus();
  }

  document.addEventListener("click", (e) => {
    if (!e.target.closest?.(".blank-dd")) closeBlankMenus();
  });

  app.addEventListener("keydown", (e) => {
    const dd = e.target.closest?.(".blank-dd");
    if (!dd) return;
    const opts = [...dd.querySelectorAll(".blank-opt")];
    const at = opts.indexOf(document.activeElement);
    if (e.target.matches(".blank-btn")) {
      if (["ArrowDown", "ArrowUp"].includes(e.key) && !dd.classList.contains("is-open")) {
        e.preventDefault();
        closeBlankMenus();
        openBlankMenu(dd);
      }
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const next = (at + (e.key === "ArrowDown" ? 1 : -1) + opts.length) % opts.length;
      opts[next].focus();
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      opts[e.key === "Home" ? 0 : opts.length - 1].focus();
    } else if (e.key === "Tab") {
      closeBlankMenus();
    }
    if (e.key === "Escape" && dd.classList.contains("is-open")) {
      e.stopPropagation();
      closeBlankMenus();
      dd.querySelector(".blank-btn").focus();
    }
  });

  document.addEventListener("keydown", (e) => {
    if (app.classList.contains("modal-open")) {
      if (e.key === "Escape") confirmDialog.cancel?.();
      return;
    }
    if (e.key === "Escape") setDrawer(false);
    if (phase !== "quiz") return;
    if (e.target.matches?.("input[data-short]") && e.key === "Enter") {
      app.querySelector('[data-action="check-answer"]:not(:disabled)')?.click();
      return;
    }
    if (e.target.closest?.("select, input, textarea, .blank-dd")) return; // keys belong to the dropdown or box
    if (e.key === "ArrowRight") go(current + 1);
    if (e.key === "ArrowLeft") go(current - 1);
    const n = Number(e.key);
    if (n >= 1 && n <= q().options.length) {
      app.querySelector(`[data-option="${n - 1}"]`)?.click();
    }
  });

  setInterval(() => {
    if (mode === "study" && phase === "quiz") return updateClock();
    if (!examRunning()) return;
    if (secondsLeft() <= 0) {
      if (app.classList.contains("modal-open")) confirmDialog.cancel?.();
      finishExam(true);
    } else {
      updateClock();
    }
  }, 1000);

  render();
  loadRanking();
})();
