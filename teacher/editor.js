// The Editor page: every part of board.json, checked as you type, saved (and committed) in one step.
import { h, icon, replace, clear, GET, POST, toast, fail, plural, list, clone, debounce, badgeColor, nextFreeColor, BADGE_COLORS, TOOLS, badgeOf, globRe, matchAny, isProtected, PROTECTED, confirmDialog } from "./lib.js";
import { STATUS_WORDS, cardById } from "./model.js";

const NAME_RE = /^[a-z0-9][a-z0-9_-]*$/;
const RESERVED = ["teacher", "glue", "all"];
const TABS = [["cards", "Cards"], ["badges", "Badges and files"], ["settings", "Settings"], ["agents", "Agents"], ["json", "Raw JSON"]];
let V = null, E = null;

// ------------------------------------------------------------------ lifecycle
export function mount(root, app, sub) {
  E = app.ui.editor ||= { draft: null, base: null, dirty: false, check: null, commit: true, files: null, badge: null, filter: { badge: "", q: "" }, disk: false };
  V = { root, app };
  if (!E.draft || (!E.dirty && E.base !== JSON.stringify(app.S.board))) loadFromDisk(app);
  V.notice = h("div", { class: "editor-notice" });
  V.problems = h("div", { class: "problems", "aria-live": "polite" });
  V.tabs = h("nav", { class: "tabs page-tabs", "aria-label": "Parts of the board" });
  V.panel = h("div", { class: "editor-panel" });
  watchGrow(V.panel);
  V.savebar = h("div", { class: "savebar", role: "region", "aria-label": "Save" });
  root.append(
    h("div", { class: "page-head" }, h("h1", {}, "Editor"), h("div", { class: "page-summary" }, h("p", {}, "Changes are checked as you type. Saving writes board.json in your project folder and commits it."))),
    V.notice, V.tabs, V.problems, V.panel, V.savebar);
  route(app, sub);
  check(app);
}
export function unmount() { watchGrow(null); V = null; }
export function route(app, sub) {
  if (!V) return;
  V.tab = TABS.some(([id]) => id === sub) ? sub : "cards";
  replace(V.tabs, TABS.map(([id, label]) => h("a", { class: "tab", href: `#/editor/${id}`, "aria-current": V.tab === id ? "page" : null }, label, tabMark(id))));
  renderPanel(app);
  renderProblems(app);
  renderSavebar(app);
  const focusCard = app.query.get("card");
  if (V.tab === "cards" && focusCard) setTimeout(() => focusCardRow(focusCard), 30);
}
function tabMark(id) {
  const errs = (E.check?.errors || []).filter((e) => tabOf(e.at) === id).length;
  return errs ? h("span", { class: "count hot", "aria-label": `, ${plural(errs, "problem")}` }, String(errs)) : null;
}
export function update(app, prev) {
  if (!V || !app.S?.ok) return;
  const disk = JSON.stringify(app.S.board);
  if (disk !== E.base) {
    if (!E.dirty) { loadFromDisk(app); renderPanel(app); check(app); }
    else E.disk = true;
  } else E.disk = false;
  renderNotice(app);
  if (V.tab === "cards") refreshStatuses(app);
  if (V.tab === "agents" && JSON.stringify(app.S.agents.map((a) => [a.name, a.desk.exists])) !== JSON.stringify(prev?.agents?.map((a) => [a.name, a.desk.exists]))) renderPanel(app);
}
function loadFromDisk(app) {
  E.draft = clone(app.S.board) || null;
  E.base = JSON.stringify(app.S.board);
  E.dirty = false; E.disk = false;
  if (E.draft) { E.draft.roles ||= {}; E.draft.cards ||= []; }
}
function changed(app, { panel = false } = {}) {
  E.dirty = JSON.stringify(E.draft) !== E.base;
  if (panel) renderPanel(app);
  renderSavebar(app);
  app.rerender?.(); // the nav shows a dot while there are unsaved changes
  checkSoon(app);
}

// ------------------------------------------------------------------ checking (the same rules as class.mjs validate)
const checkSoon = debounce((app) => check(app), 350);
async function check(app) {
  if (!E.draft) return;
  const snap = JSON.stringify(E.draft);
  try {
    const r = await POST("/api/board/check", { board: E.draft });
    if (JSON.stringify(E.draft) !== snap || !V) return;
    E.check = r;
  } catch (e) { E.check = { ok: false, errors: [{ at: "", msg: e.message }], warnings: [] }; }
  renderProblems(app); renderInline(); renderSavebar(app);
  replace(V.tabs, TABS.map(([id, label]) => h("a", { class: "tab", href: `#/editor/${id}`, "aria-current": V.tab === id ? "page" : null }, label, tabMark(id))));
}
function tabOf(at = "") {
  if (/^cards/.test(at)) return "cards";
  if (/^(roles|shared)/.test(at)) return "badges";
  if (/^agents/.test(at)) return "agents";
  if (/^(main|test|setup|start|exams|goal|timeout)/.test(at)) return "settings";
  return "json";
}
function renderProblems(app) {
  const c = E.check;
  if (!c || (!c.errors.length && !c.warnings.length)) { clear(V.problems); return; }
  const item = (p, kind) => h("li", { class: kind },
    h("button", { type: "button", class: "link", onclick: () => jumpTo(app, p.at) }, p.msg));
  replace(V.problems,
    c.errors.length ? h("div", { class: "note red" }, icon("alert", { size: 16 }), h("div", {}, h("p", {}, h("strong", {}, `${plural(c.errors.length, "problem")} to fix before saving`)), h("ul", {}, c.errors.map((p) => item(p, "err"))))) : null,
    c.warnings.length ? h("details", { class: "note ink warn-list" }, h("summary", {}, plural(c.warnings.length, "note"), " (the board still works)"), h("ul", {}, c.warnings.map((p) => item(p, "warn")))) : null);
}
function jumpTo(app, at) {
  const tab = tabOf(at);
  const go = () => {
    const m = /^roles\.(.+)$/.exec(at);
    if (m && V.tab === "badges" && E.badge !== m[1]) { E.badge = m[1]; renderPanel(app); }
    const el = findAt(at);
    if (el) { el.scrollIntoView({ block: "center", behavior: "smooth" }); (el.matches("input,select,textarea,button") ? el : el.querySelector("input,select,textarea,button"))?.focus({ preventScroll: true }); }
  };
  if (tab !== V.tab) { location.hash = `#/editor/${tab}`; setTimeout(go, 60); } else go();
}
function findAt(at) {
  if (!V) return null;
  let path = at;
  while (path) {
    const el = V.panel.querySelector(`[data-at="${CSS.escape(path)}"]`);
    if (el) return el;
    path = path.replace(/(\.[^.[\]]+|\[\d+\])$/, "");
    if (path === at) break;
  }
  return null;
}
function renderInline() {
  if (!V) return;
  V.panel.querySelectorAll(".inline-err").forEach((x) => x.remove());
  V.panel.querySelectorAll("[aria-invalid]").forEach((x) => x.removeAttribute("aria-invalid"));
  for (const p of E.check?.errors || []) {
    const el = findAt(p.at);
    if (!el) continue;
    const ctl = el.matches("input,select,textarea") ? el : null;
    if (ctl) ctl.setAttribute("aria-invalid", "true");
    const host = ctl ? ctl.closest(".field, .crow-main, .badge-editor") || ctl.parentElement : el;
    host.append(h("p", { class: "inline-err field-error" }, p.msg));
  }
}

// ------------------------------------------------------------------ notice + save bar
function renderNotice(app) {
  if (!V) return;
  const S = app.S;
  if (!E.draft) {
    replace(V.notice, h("div", { class: "note red" }, icon("alert", { size: 16 }), h("div", {},
      h("p", {}, S.boardError ? `board.json cannot be read: ${S.boardError}` : "There is no board yet."),
      h("p", {}, "Fix the file by hand, or start a new board here. Saving replaces the file."),
      h("button", { type: "button", class: "btn primary small", onclick: () => { E.draft = { main: "main", test: "", roles: {}, shared: [], cards: [] }; E.base = "null"; changed(app, { panel: true }); renderNotice(app); } }, "Start a new board"))));
    return;
  }
  replace(V.notice, E.disk && E.dirty ? h("div", { class: "note gold" }, icon("alert", { size: 16 }), h("div", {},
    h("p", {}, "board.json changed on disk while you were editing (another window, or a file you edited by hand). Saving here replaces it."),
    h("div", { class: "row-actions" },
      h("button", { type: "button", class: "btn ghost small", onclick: () => { loadFromDisk(app); renderPanel(app); renderSavebar(app); renderNotice(app); check(app); app.rerender(); } }, "Load the version on disk"),
      h("button", { type: "button", class: "btn ghost small", onclick: () => { E.base = JSON.stringify(app.S.board); E.disk = false; changed(app); renderNotice(app); } }, "Keep my changes")))) : null);
}
function renderSavebar(app) {
  if (!V) return;
  const errs = E.check?.errors?.length || 0;
  V.savebar.classList.toggle("show", !!E.dirty);
  if (!E.dirty) { clear(V.savebar); return; }
  const commit = h("input", { type: "checkbox", checked: E.commit, onchange: (e) => (E.commit = e.target.checked) });
  replace(V.savebar,
    h("p", { class: "savebar-text" }, h("strong", {}, "Unsaved changes"), errs ? h("span", { class: "bad" }, ` ${plural(errs, "problem")} to fix first`) : null),
    h("label", { class: "toggle" }, commit, "Commit board.json to Git"),
    h("div", { class: "row-actions" },
      h("button", { type: "button", class: "btn ghost", onclick: async () => { if (await confirmDialog("Discard your changes?", "The editor goes back to the board.json on disk.", { ok: "Discard", danger: true })) { loadFromDisk(app); renderPanel(app); changed(app); check(app); } } }, "Discard changes"),
      h("button", { type: "button", class: "btn primary", disabled: errs > 0, onclick: (e) => save(app, e.currentTarget) }, "Save the board")));
}
async function save(app, btn) {
  btn.disabled = true;
  try {
    const r = await POST("/api/board/save", { board: E.draft, commit: E.commit, message: "board: update from the Teacher's Desk" });
    if (r.ok === false) { E.check = r; renderProblems(app); renderInline(); toast("The board was not saved: fix the problems first.", { kind: "error" }); return; }
    E.base = JSON.stringify(E.draft); E.dirty = false; E.disk = false;
    toast(r.committed ? "Saved and committed board.json." : r.commitError ? `Saved board.json, but the commit failed: ${r.commitError}` : "Saved board.json.", { kind: r.commitError ? "error" : "ok" });
    renderSavebar(app); renderNotice(app); app.rerender();
  } catch (e) { fail(e); }
  finally { btn.disabled = false; }
}

// ------------------------------------------------------------------ panels
function renderPanel(app) {
  if (!V) return;
  if (!E.draft) { clear(V.panel); renderNotice(app); return; }
  const draw = { cards: cardsPanel, badges: badgesPanel, settings: settingsPanel, agents: agentsPanel, json: jsonPanel }[V.tab];
  replace(V.panel, draw(app));
  renderInline();
}

// ---- settings
function settingsPanel(app) {
  const d = E.draft, S = app.S;
  const text = (key, label, help, { mono = false, placeholder = "" } = {}) => h("label", { class: "field" },
    h("span", { class: "field-label" }, label),
    h("input", { class: ["input", mono && "mono"], value: d[key] ?? "", placeholder, spellcheck: false, "data-at": key, "data-key": `set-${key}`,
      oninput: (e) => { const v = e.target.value; if (v === "" && key !== "main") delete d[key]; else d[key] = v; changed(app); } }),
    h("span", { class: "hint" }, help));
  return h("div", { class: "settings sheet" },
    h("label", { class: "field" },
      h("span", { class: "field-label" }, "Goal"),
      h("textarea", { class: "input", rows: 3, spellcheck: true, "data-at": "goal", "data-key": "set-goal", placeholder: "What this project should become. The lead plans the cards from it.",
        oninput: (e) => { const v = e.target.value; if (v.trim()) d.goal = v; else delete d.goal; changed(app); } }, d.goal || ""),
      h("span", { class: "hint" }, d.lead ? `${d.lead}, the lead, reads this when it plans.` : "Optional. A lead (Agents tab) plans the cards from it.")),
    text("main", "Main branch", `The branch the glue updates. Your project folder is on ${S.project.branch || "no branch"} right now.`, { mono: true, placeholder: "main" }),
    text("test", "Test command", "Runs on the merged result before every glue, in its own folder. If it fails, the card goes back to its agent with the output.", { mono: true, placeholder: "npm test" }),
    text("setup", "Setup command", "Installs what the tests need. Runs in each desk and in the glue folder, and again only when one of the files below changes.", { mono: true, placeholder: "npm ci" }),
    h("div", { class: "field", "data-at": "setup_when" },
      h("span", { class: "field-label" }, "Run setup again when these files change"),
      stringList(app, d.setup_when || [], (v) => { if (v.length) d.setup_when = v; else delete d.setup_when; }, { placeholder: "package-lock.json", addLabel: "Add a file", at: "setup_when" })),
    h("label", { class: "field" },
      h("span", { class: "field-label" }, "Time limit for the test and setup (minutes)"),
      h("input", { class: "input small mono", type: "number", min: "1", step: "1", value: d.timeout ?? "", placeholder: "auto", "data-at": "timeout", "data-key": "set-timeout", style: { width: "6em" },
        onchange: (e) => { const v = e.target.value.trim(); if (v === "") delete d.timeout; else d.timeout = Number(v); changed(app); } }),
      h("span", { class: "hint" }, "A run that takes longer is stopped (with what it started), so one hanging test cannot stop the whole class. Left empty: ten times what the tests took last time, and at least 3 minutes; 30 minutes for the setup.")),
    h("div", { class: "field", "data-at": "exams" },
      h("label", { class: "toggle" }, h("input", { type: "checkbox", checked: d.exams === true, "data-key": "set-exams", onchange: (e) => { if (e.target.checked) d.exams = true; else delete d.exams; changed(app); } }), "Every card needs a judge before anyone can take it"),
      h("span", { class: "hint" }, `The judge is an exam (.exams/<card>.mjs) that ${d.lead ? `${d.lead}, the lead,` : "you"} write${d.lead ? "s" : ""} before the work: without the card it fails, with the card it passes. Or it is you: a gold card.`),
      h("div", { class: "row-actions" }, h("button", { type: "button", class: "btn ghost small", onclick: async (e) => {
        const btn = e.currentTarget; btn.disabled = true;
        const r = await POST("/api/exam/check").catch((err) => ({ ok: false, output: err.message }));
        btn.disabled = false; toast(r.output, { kind: r.ok ? "ok" : "error", timeout: 12000 });
      } }, icon("eye", { size: 14 }), "Can this computer judge pages?"))),
    text("start", "How to start the app", "Only for exams that open the running app (// open: /). Write {port} where the port goes. A plain folder of pages needs nothing: it is served as it is.", { mono: true, placeholder: "npx vite --port {port} --strictPort" }),
    h("div", { class: "field", "data-at": "tests" },
      h("span", { class: "field-label" }, "Which files are tests (protected once they are on main)"),
      stringList(app, d.tests || [], (v) => { if (v.length) d.tests = v; else delete d.tests; }, { placeholder: "tests/**", addLabel: "Add a pattern", at: "tests" }),
      h("span", { class: "hint" }, d.tests?.length ? "Cards may add tests, but not change or delete these once they are on main." : "Empty: the usual test files (*.test.*, *.spec.*, tests/**, …). Cards may add tests, but not change or delete tests already on main.")));
}

// a list of strings with remove buttons and an add field
function stringList(app, values, set, { placeholder, addLabel, at, onChange, preview } = {}) {
  const box = h("div", { class: "strlist" });
  const draw = () => {
    const input = h("input", { class: "input mono", placeholder, spellcheck: false, "aria-label": addLabel, "data-key": `${at}-new` });
    const hint = h("span", { class: "hint live-count" });
    if (preview) input.addEventListener("input", () => { hint.textContent = input.value.trim() ? preview(input.value.trim()) : ""; });
    const add = () => { const v = input.value.trim(); if (!v) return; if (!values.includes(v)) values.push(v); set(values); changed(app); onChange?.(); draw(); document.querySelector(`[data-key="${CSS.escape(at + "-new")}"]`)?.focus(); };
    replace(box,
      values.length ? h("ul", { class: "strlist-items" }, values.map((v, i) => h("li", { "data-at": `${at}[${i}]` },
        h("input", { class: "input mono small", value: v, spellcheck: false, "aria-label": `${addLabel} ${i + 1}`, "data-key": `${at}-${i}`,
          onchange: (e) => { const nv = e.target.value.trim(); if (nv) values[i] = nv; else values.splice(i, 1); set(values); changed(app); onChange?.(); draw(); } }),
        preview ? h("span", { class: "hint" }, preview(v)) : null,
        h("button", { type: "button", class: "icon-btn small", "aria-label": `Remove ${v}`, onclick: () => { values.splice(i, 1); set(values); changed(app); onChange?.(); draw(); } }, icon("x", { size: 14 }))))) : null,
      h("div", { class: "strlist-add" }, input, h("button", { type: "button", class: "btn ghost small", onclick: add }, icon("plus", { size: 14 }), addLabel), hint));
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); add(); } });
  };
  draw();
  return box;
}

// ---- cards
function cardsPanel(app) {
  const d = E.draft, roles = Object.keys(d.roles || {}), f = E.filter;
  const list_ = h("div", { class: "crows" });
  const count = h("span", { class: "muted" });
  const drawRows = () => {
    const q = f.q.trim().toLowerCase();
    const rows = d.cards.map((c, i) => [c, i]).filter(([c]) => (!f.badge || c.role === f.badge) && (!q || `${c.id} ${c.do || ""}`.toLowerCase().includes(q)));
    count.textContent = rows.length === d.cards.length ? plural(d.cards.length, "card") : `${rows.length} of ${plural(d.cards.length, "card")}`;
    replace(list_, rows.length ? rows.map(([c, i]) => cardRow(app, c, i, drawRows)) : h("p", { class: "empty" }, d.cards.length ? "No card matches." : "No cards yet. Add the first one: say what to do, and which badge does it."));
    renderInline();
  };
  const add = () => {
    const nums = d.cards.map((c) => Number(c.id)).filter(Number.isInteger);
    let id = String((nums.length ? Math.max(...nums) : 0) + 1);
    while (d.cards.some((c) => String(c.id) === id)) id = String(Number(id) + 1);
    const stages = d.cards.map((c) => c.stage).filter((x) => Number.isInteger(x) && x >= 1);
    d.cards.push({ id, role: f.badge || roles[0] || "", ...(stages.length ? { stage: Math.max(...stages) } : {}), do: "" });
    changed(app); f.q = ""; drawRows();
    setTimeout(() => focusCardRow(id), 20);
  };
  const bar = h("div", { class: "toolbar" },
    h("button", { type: "button", class: "btn primary", onclick: add, disabled: !roles.length, title: roles.length ? null : "Add a badge first" }, icon("plus", { size: 16 }), "Add a card"),
    h("label", { class: "field inline" }, h("span", { class: "field-label" }, "Badge"),
      h("select", { class: "input small", onchange: (e) => { f.badge = e.target.value; drawRows(); } }, h("option", { value: "" }, "All"), roles.map((r) => h("option", { value: r, selected: f.badge === r }, r)))),
    h("label", { class: "field inline grow" }, h("span", { class: "field-label" }, "Find"),
      h("input", { class: "input small", type: "search", value: f.q, placeholder: "Id or words", oninput: (e) => { f.q = e.target.value; drawRows(); } })),
    count);
  drawRows();
  return h("div", { class: "cards-editor" },
    roles.length ? null : h("div", { class: "note gold" }, icon("alert", { size: 16 }), h("p", {}, "Cards need a badge. ", h("a", { href: "#/editor/badges" }, "Add a badge first"), ".")),
    h("p", { class: "hint" }, "Any free agent takes the first ready card from the top. Cards of one stage run together, one agent per badge at a time; the next stage starts when every card of the stage before is glued. Most boards need three stages: plan, build, assemble."),
    bar, list_);
}
function cardRow(app, c, i, redraw) {
  const d = E.draft, roles = Object.keys(d.roles || {}), color = badgeColor(d, c.role);
  const live = cardById(app.S, c.id);
  const others = d.cards.filter((x) => String(x.id) !== String(c.id));
  const after = Array.isArray(c.after) ? c.after.map(String) : [];
  const lower = Number.isInteger(c.stage) ? d.cards.filter((x) => x !== c && !x.cancelled && Number.isInteger(x.stage) && x.stage < c.stage).map((x) => x.stage) : [];
  const prevStage = lower.length ? Math.max(...lower) : null;
  let oldId = String(c.id);
  const move = (dir) => {
    const j = i + dir; if (j < 0 || j >= d.cards.length) return;
    [d.cards[i], d.cards[j]] = [d.cards[j], d.cards[i]];
    changed(app); redraw();
    setTimeout(() => document.querySelector(`[data-key="mv-${dir < 0 ? "up" : "down"}-${CSS.escape(String(c.id))}"]`)?.focus(), 10);
  };
  const remove = async () => {
    const started = live && !["ready", "sleeping", "cancelled"].includes(live.status);
    const waiters = d.cards.filter((x) => (x.after || []).map(String).includes(String(c.id)));
    const msg = [started ? `Card ${c.id} is ${STATUS_WORDS[live.status].toLowerCase()}; removing it from the board hides it from agents, and its record stays in the classroom state.` : `Remove card ${c.id}?`,
      waiters.length ? `Cards ${list(waiters.map((x) => x.id))} wait for it; they will stop waiting.` : ""].filter(Boolean).join(" ");
    if (!(await confirmDialog(`Remove card ${c.id}?`, msg, { ok: "Remove the card", danger: true }))) return;
    d.cards.splice(d.cards.indexOf(c), 1);
    for (const w of waiters) { w.after = w.after.filter((a) => String(a) !== String(c.id)); if (!w.after.length) delete w.after; }
    changed(app); redraw();
  };
  const afterSel = h("select", { class: "input small after-select", "aria-label": `Card ${c.id} also waits for`, onchange: (e) => {
    if (!e.target.value) return;
    c.after = [...after, e.target.value]; changed(app); redraw();
    setTimeout(() => document.querySelector(`[data-key="after-${CSS.escape(String(c.id))}"]`)?.focus(), 10);
  }, "data-key": `after-${c.id}` }, h("option", { value: "" }, "Add a card it waits for…"), others.filter((x) => !after.includes(String(x.id))).map((x) => h("option", { value: String(x.id) }, `${x.id}: ${(x.do || "").slice(0, 60)}`)));
  return h("div", { class: ["crow", c.cancelled && "is-cancelled"], "data-at": `cards[${i}]`, "data-card": String(c.id), style: { "--badge": color } },
    h("div", { class: "crow-order" },
      h("button", { type: "button", class: "icon-btn small", "aria-label": `Move card ${c.id} up`, disabled: i === 0, "data-key": `mv-up-${c.id}`, onclick: () => move(-1) }, icon("up", { size: 14 })),
      h("span", { class: "crow-pos", "aria-hidden": "true" }, String(i + 1)),
      h("button", { type: "button", class: "icon-btn small", "aria-label": `Move card ${c.id} down`, disabled: i === d.cards.length - 1, "data-key": `mv-down-${c.id}`, onclick: () => move(1) }, icon("down", { size: 14 }))),
    h("div", { class: "crow-main" },
      h("div", { class: "crow-line" },
        h("label", { class: "field inline" }, h("span", { class: "field-label" }, "Id"),
          h("input", { class: "input small mono id-input", value: String(c.id), "data-at": `cards[${i}].id`, spellcheck: false, size: 6,
            onfocus: (e) => (oldId = e.target.value), oninput: (e) => { c.id = e.target.value.trim(); changed(app); },
            onchange: (e) => {
              const nid = e.target.value.trim();
              if (nid === oldId) return;
              // the cards that waited for the old id follow the rename, unless another card still has that id
              if (oldId && !d.cards.some((x) => x !== c && String(x.id) === oldId)) for (const x of d.cards) if (Array.isArray(x.after)) x.after = x.after.map((a) => (String(a) === oldId ? nid : a));
              oldId = nid; changed(app); redraw();
            } })),
        h("label", { class: "field inline" }, h("span", { class: "field-label" }, "Badge"),
          h("select", { class: "input small", "data-at": `cards[${i}].role`, onchange: (e) => { c.role = e.target.value; changed(app); redraw(); } },
            roles.includes(c.role) ? null : h("option", { value: c.role || "", selected: true }, c.role ? `${c.role} (missing)` : "Choose…"),
            roles.map((r) => h("option", { value: r, selected: c.role === r }, r)))),
        h("label", { class: "field inline", title: "Cards of one stage run together; the next stage starts when they are all glued. Leave it empty for no stage." },
          h("span", { class: "field-label" }, "Stage"),
          h("input", { class: "input small mono stage-input", type: "number", min: "1", step: "1", inputmode: "numeric", value: c.stage ?? "", "data-at": `cards[${i}].stage`, "data-key": `stage-${c.id}`, "aria-label": `Stage of card ${c.id}`, style: { width: "4.5em" },
            onchange: (e) => { const v = e.target.value.trim(); if (v === "") delete c.stage; else c.stage = Number(v); changed(app); redraw(); } })),
        Object.keys(d.agents || {}).length ? h("label", { class: "field inline", title: "Keep this card for one agent. Any: the first free agent takes it." },
          h("span", { class: "field-label" }, "Agent"),
          h("select", { class: "input small", "data-at": `cards[${i}].agent`, "aria-label": `Agent for card ${c.id}`, onchange: (e) => { if (e.target.value) c.agent = e.target.value; else delete c.agent; changed(app); } },
            h("option", { value: "", selected: !c.agent }, "Any"),
            c.agent && !(d.agents || {})[c.agent] ? h("option", { value: c.agent, selected: true }, `${c.agent} (missing)`) : null,
            Object.keys(d.agents).filter((n) => n !== d.lead).map((n) => h("option", { value: n, selected: c.agent === n }, n)))) : null,
        h("label", { class: "toggle star-toggle", title: "A gold card waits for your approval after its tests pass" },
          h("input", { type: "checkbox", checked: !!c.gold, onchange: (e) => { if (e.target.checked) c.gold = true; else delete c.gold; changed(app); } }), icon("star", { size: 14, fill: true }), "Gold"),
        h("label", { class: "toggle", title: "Let this card change or delete tests that are already on main (when the behaviour they test changes on purpose)" },
          h("input", { type: "checkbox", checked: !!c.edit_tests, onchange: (e) => { if (e.target.checked) c.edit_tests = true; else delete c.edit_tests; changed(app); } }), "May change tests"),
        c.gold ? h("label", { class: "field inline grow", title: "How you will try the result the way a person uses it, before you approve" },
          h("span", { class: "field-label" }, "How you try it"),
          h("input", { class: "input small", value: c.try || "", placeholder: "double-click web/index.html", "data-at": `cards[${i}].try`, "aria-label": `How you try card ${c.id}`,
            onchange: (e) => { const v = e.target.value.trim(); if (v) c.try = v; else delete c.try; changed(app); } })) : null,
        h("label", { class: "toggle" }, h("input", { type: "checkbox", checked: !!c.cancelled, onchange: (e) => { if (e.target.checked) c.cancelled = true; else delete c.cancelled; changed(app); redraw(); } }), "Cancelled"),
        h("span", { class: "crow-status", "data-status-for": String(c.id) }, statusChip(live)),
        h("button", { type: "button", class: "icon-btn small crow-del", "aria-label": `Remove card ${c.id}`, onclick: remove }, icon("trash", { size: 15 }))),
      h("div", { class: "field" },
        h("textarea", { class: "input autogrow", rows: 1, "data-at": `cards[${i}].do`, "data-key": `do-${c.id}`, "aria-label": `What card ${c.id} should do`, placeholder: "What to do: say what done looks like, and which files to touch.",
          oninput: (e) => { c.do = e.target.value; grow(e.target); changed(app); } }, c.do || "")),
      h("div", { class: "crow-after", "data-at": `cards[${i}].after` },
        h("span", { class: "field-label" }, "Waits for"),
        prevStage ? h("span", { class: "dep stage-dep", title: "Set by the stage number" }, `every card of stage ${prevStage}`) : null,
        after.length ? after.map((a) => h("span", { class: "dep" }, `card ${a}`, h("button", { type: "button", class: "dep-x", "aria-label": `Card ${c.id} stops waiting for card ${a}`, onclick: () => { c.after = after.filter((x) => x !== a); if (!c.after.length) delete c.after; changed(app); redraw(); } }, icon("x", { size: 12 })))) : prevStage ? null : h("span", { class: "muted" }, "nothing, it can start at once"),
        others.length ? afterSel : null)));
}
function statusChip(live) {
  if (!live) return h("span", { class: "status-chip new" }, "Not saved yet");
  return h("span", { class: ["status-chip", `st-${live.status}`] }, live.noExam ? "Waits for its exam" : STATUS_WORDS[live.status] || live.status, live.holder && live.status !== "landed" ? ` (${live.holder})` : "");
}
function refreshStatuses(app) {
  V.panel.querySelectorAll("[data-status-for]").forEach((el) => replace(el, statusChip(cardById(app.S, el.dataset.statusFor))));
}
function focusCardRow(id) {
  const row = V?.panel.querySelector(`.crow[data-card="${CSS.escape(String(id))}"]`);
  if (!row) return;
  row.scrollIntoView({ block: "center", behavior: "smooth" });
  row.classList.add("flash");
  setTimeout(() => row.classList.remove("flash"), 1600);
  row.querySelector("textarea")?.focus({ preventScroll: true });
}
function grow(t) { t.style.height = "auto"; t.style.height = `${Math.min(400, t.scrollHeight + 2)}px`; }
let growWatch = null; // sizes new autogrow boxes; watches only the editor's panel, and only while it is shown
function watchGrow(root) {
  growWatch?.disconnect();
  if (!root) return;
  growWatch = new MutationObserver(() => root.querySelectorAll("textarea.autogrow:not([data-grown])").forEach((t) => { t.dataset.grown = "1"; requestAnimationFrame(() => grow(t)); }));
  growWatch.observe(root, { childList: true, subtree: true });
}

// ---- badges and files
async function loadFiles(app, force) {
  if (E.files && !force) return;
  try { E.files = await GET("/api/files"); } catch (e) { E.files = { files: [], error: e.message }; }
  if (V?.tab === "badges") renderPanel(app);
}
function badgesPanel(app) {
  const d = E.draft;
  d.roles ||= {};
  const roles = Object.keys(d.roles);
  if (!E.badge || !d.roles[E.badge]) E.badge = roles[0] || null;
  if (!E.files) loadFiles(app);
  const files = E.files?.files || [], win = !!E.files?.win;
  const owners = (p) => roles.filter((r) => matchAny(p, d.roles[r] || [], win));
  const shared = d.shared || [];
  const countFor = (pats) => files.filter((p) => matchAny(p, pats, win) && !isProtected(p, win)).length;
  const preview = (pat) => {
    if (!E.files) return "";
    const n = files.filter((p) => globRe(pat, win).test(p)).length;
    const prot = files.filter((p) => globRe(pat, win).test(p) && isProtected(p, win)).length;
    return `${plural(n, "file")} today${prot ? `, ${prot} of them protected` : ""}`;
  };
  const newName = h("input", { class: "input small mono", placeholder: "backend", "aria-label": "New badge name", spellcheck: false });
  const addBadge = () => {
    const n = newName.value.trim().toLowerCase();
    const bad = !NAME_RE.test(n) ? "Use lowercase letters, digits, - and _." : /-\d+$/.test(n) ? "A badge cannot end with -<number>; that part is for agents (ui-2)." : RESERVED.includes(n) ? `"${n}" is reserved.` : d.roles[n] ? `${n} exists already.` : "";
    if (bad) { toast(bad, { kind: "error" }); newName.focus(); return; }
    d.roles[n] = [];
    d.badge_info ||= {}; d.badge_info[n] = { color: nextFreeColor(d) };
    E.badge = n; changed(app, { panel: true });
  };
  newName.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); addBadge(); } });
  const side = h("div", { class: "badge-list" },
    h("ul", {}, roles.map((r) => {
      const cards = d.cards.filter((c) => c.role === r).length, agents = Object.values(d.agents || {}).filter((a) => Array.isArray(a?.badges) && a.badges.includes(r)).length;
      return h("li", {}, h("button", { type: "button", class: "badge-pick", "aria-current": E.badge === r ? "true" : null, style: { "--chip": badgeColor(d, r) }, "data-at": `roles.${r}`, onclick: () => { E.badge = r; renderPanel(app); } },
        h("span", { class: "chip-dot" }), h("span", { class: "badge-pick-name" }, r),
        h("span", { class: "muted small" }, `${plural(cards, "card")}, ${plural(countFor(d.roles[r] || []), "file")}${agents ? `, ${plural(agents, "agent")} kept to it` : ""}`)));
    })),
    h("div", { class: "badge-add" }, newName, h("button", { type: "button", class: "btn ghost small", onclick: addBadge }, icon("plus", { size: 14 }), "Add a badge")));
  const main = E.badge ? badgeEditor(app, E.badge, { files, win, owners, preview }) : h("p", { class: "empty" }, "No badges yet. A badge is a set of files: while an agent works on a card, it may change only the files of that card's badge.");
  return h("div", { class: "badges-editor" },
    h("div", { class: "badges-cols" }, side, main),
    h("section", { class: "sheet shared", "data-at": "shared" },
      h("h2", { class: "sub-head" }, "Shared files"),
      h("p", { class: "hint" }, "Every badge may change these. Keep the list short: shared files are where agents can collide, and the glue sends the second card back if they do."),
      stringList(app, shared, (v) => { if (v.length) d.shared = v; else delete d.shared; }, { placeholder: "docs/contracts/**", addLabel: "Add a shared pattern", at: "shared", preview, onChange: () => renderCoverage(app) })),
    V.coverage = h("section", { class: "sheet coverage", "aria-label": "Coverage" }),
    (renderCoverage(app), null));
}
function badgeEditor(app, r, { files, win, owners, preview }) {
  const d = E.draft, info = (d.badge_info ||= {})[r] ||= {};
  const color = badgeColor(d, r);
  const pats = d.roles[r] || (d.roles[r] = []);
  const mine = files.filter((p) => matchAny(p, pats, win));
  const allowed = mine.filter((p) => !isProtected(p, win));
  const prot = mine.filter((p) => isProtected(p, win));
  const overlap = allowed.map((p) => [p, owners(p).filter((o) => o !== r)]).filter(([, o]) => o.length);
  const owned = Object.values(d.roles).flat();
  const topDirs = [...new Set(files.filter((p) => p.includes("/") && !isProtected(p, win)).map((p) => p.split("/")[0]))].filter((dname) => !owned.some((g) => g === "**" || g.startsWith(dname + "/")));
  const rename = h("input", { class: "input mono", value: r, spellcheck: false, "aria-label": "Badge name", "data-at": `roles.${r}` });
  rename.addEventListener("change", async () => {
    const n = rename.value.trim().toLowerCase();
    if (n === r) return;
    const bad = !NAME_RE.test(n) || /-\d+$/.test(n) || RESERVED.includes(n) ? "Use lowercase letters, digits, - and _, and don't end it with -<number>." : d.roles[n] ? `${n} exists already.` : "";
    if (bad) { toast(bad, { kind: "error" }); rename.value = r; return; }

    const roles2 = {};
    for (const [k, v] of Object.entries(d.roles)) roles2[k === r ? n : k] = v;
    d.roles = roles2;
    if (d.badge_info?.[r]) { d.badge_info[n] = d.badge_info[r]; delete d.badge_info[r]; }
    for (const c of d.cards) if (c.role === r) c.role = n;
    for (const a of Object.values(d.agents || {})) if (Array.isArray(a?.badges)) a.badges = a.badges.map((x) => (x === r ? n : x));
    E.badge = n; changed(app, { panel: true });
  });
  const del = async () => {
    const cards = d.cards.filter((c) => c.role === r), agents = Object.keys(d.agents || {}).filter((a) => Array.isArray(d.agents[a]?.badges) && d.agents[a].badges.includes(r));
    if (cards.length || agents.length) { toast(`Move or remove its ${[cards.length ? plural(cards.length, "card") : "", agents.length ? `${plural(agents.length, "agent")} kept to it` : ""].filter(Boolean).join(" and ")} first.`, { kind: "error" }); return; }
    if (!(await confirmDialog(`Remove the badge ${r}?`, "No card or agent uses it.", { ok: "Remove", danger: true }))) return;
    delete d.roles[r]; if (d.badge_info) delete d.badge_info[r];
    E.badge = null; changed(app, { panel: true });
  };
  const shown = 60;
  return h("div", { class: "badge-editor sheet", style: { "--chip": color } },
    h("div", { class: "badge-editor-head" },
      h("label", { class: "field" }, h("span", { class: "field-label" }, "Badge name"), rename),
      h("fieldset", { class: "swatches" }, h("legend", { class: "field-label" }, "Colour"),
        BADGE_COLORS.map((c, k) => h("label", { class: "swatch", style: { "--sw": c }, title: `Colour ${k + 1}` },
          h("input", { type: "radio", name: "badge-color", value: c, checked: color.toLowerCase() === c.toLowerCase(), onchange: () => { info.color = c; changed(app, { panel: true }); } }),
          h("span", { class: "sr" }, `Colour ${k + 1}`)))),
      h("button", { type: "button", class: "btn ghost small danger-text", onclick: del }, icon("trash", { size: 14 }), "Remove the badge")),
    h("label", { class: "field" }, h("span", { class: "field-label" }, "Notes for you"),
      h("input", { class: "input", value: info.description || "", placeholder: "What this badge is for", oninput: (e) => { if (e.target.value) info.description = e.target.value; else delete info.description; changed(app); } })),
    h("div", { class: "field", "data-at": `roles.${r}` },
      h("span", { class: "field-label" }, "Files it may change"),
      h("span", { class: "hint" }, "Patterns: src/** is every file under src, ui/*.js the .js files directly in ui, ? one character."),
      stringList(app, pats, (v) => { d.roles[r] = v; }, { placeholder: pats.includes(`${r}/**`) ? "folder/**" : `${r}/**`, addLabel: "Add a pattern", at: `roles.${r}`, preview, onChange: () => renderPanel(app) }),
      topDirs.length ? h("div", { class: "suggest" }, h("span", { class: "muted" }, "Folders nobody owns yet: "), topDirs.slice(0, 8).map((dn) => h("button", { type: "button", class: "chip pick", onclick: () => { pats.push(`${dn}/**`); changed(app, { panel: true }); } }, `${dn}/**`))) : null),
    E.files?.error ? h("p", { class: "field-error" }, `The file list could not be read: ${E.files.error}`) :
    !E.files ? h("p", { class: "hint" }, "Reading the project's files…") :
    h("div", { class: "match" },
      h("div", { class: "match-head" }, h("strong", {}, `${plural(allowed.length, "file")} ${r} may change today`), h("span", { class: "muted" }, " (plus the shared files)"),
        h("button", { type: "button", class: "btn ghost small", onclick: () => loadFiles(app, true) }, icon("refresh", { size: 14 }), "Read the files again")),
      allowed.length ? h("ul", { class: "file-list" }, allowed.slice(0, shown).map((p) => h("li", {}, h("code", {}, p))), allowed.length > shown ? h("li", { class: "muted" }, `and ${allowed.length - shown} more`) : null)
        : h("p", { class: "hint" }, "No file matches yet. New files that match the patterns count too, once an agent creates them."),
      overlap.length ? h("div", { class: "note gold" }, icon("alert", { size: 16 }), h("div", {}, h("p", {}, `${plural(overlap.length, "file")} also belong${overlap.length === 1 ? "s" : ""} to another badge. Two agents could change ${overlap.length === 1 ? "it" : "them"} at the same time; the glue catches it, but it costs a round trip.`),
        h("ul", { class: "file-list" }, overlap.slice(0, 20).map(([p, o]) => h("li", {}, h("code", {}, p), ` also ${list(o)}`))))) : null,
      prot.length ? h("p", { class: "hint" }, `${plural(prot.length, "file")} match but stay protected, so no agent may change ${prot.length === 1 ? "it" : "them"}: ${prot.slice(0, 6).join(", ")}${prot.length > 6 ? "…" : ""}`) : null));
}
function renderCoverage(app) {
  if (!V?.coverage) return;
  const d = E.draft, files = E.files?.files || [], win = !!E.files?.win;
  if (!E.files || E.files.error) { clear(V.coverage); return; }
  const allPats = [...Object.values(d.roles || {}).flat(), ...(d.shared || [])];
  const nobody = files.filter((p) => !isProtected(p, win) && !matchAny(p, allPats, win));
  const prot = files.filter((p) => isProtected(p, win));
  const roles = Object.keys(d.roles || {});
  const twice = files.filter((p) => !isProtected(p, win) && roles.filter((r) => matchAny(p, d.roles[r] || [], win)).length > 1);
  const block = (title, items, help) => h("details", { class: "cover" }, h("summary", {}, h("strong", {}, title), h("span", { class: "muted" }, ` ${help}`)),
    items.length ? h("ul", { class: "file-list" }, items.slice(0, 200).map((p) => h("li", {}, h("code", {}, p))), items.length > 200 ? h("li", { class: "muted" }, `and ${items.length - 200} more`) : null) : h("p", { class: "hint" }, "None."));
  replace(V.coverage,
    h("h2", { class: "sub-head" }, "Who may change what"),
    h("p", { class: "hint" }, `${plural(files.length, "file")} in Git today.`),
    block(`${plural(nobody.length, "file")} nobody may change`, nobody, "Only you can change these. That is fine for files that should stay put."),
    block(`${plural(twice.length, "file")} two badges both own`, twice, "Agents with those badges may collide on them."),
    block(`${plural(prot.length, "protected file")}`, prot, `The classroom's own files: ${PROTECTED.slice(0, 5).join(", ")} and the rest.`));
}

// ---- agents
function agentsPanel(app) {
  const d = E.draft, S = app.S;
  const agents = d.agents || {};
  const names = Object.keys(agents);
  const noDesk = names.filter((n) => !S.agents.find((a) => a.name === n)?.desk.exists);
  const free = ["claude", "cursor", "agy"].map((b) => { if (!agents[b]) return b; for (let k = 2; k < 50; k++) if (!agents[`${b}-${k}`]) return `${b}-${k}`; return null; }).filter(Boolean);
  const nameIn = h("input", { class: "input small mono", placeholder: free[0] || "name", spellcheck: false, "aria-label": "New agent name" });
  const toolIn = h("select", { class: "input small", "aria-label": "Tool" }, TOOLS.map((t) => h("option", { value: t.id }, t.label)));
  const add = () => {
    const n = nameIn.value.trim().toLowerCase();
    const bad = !NAME_RE.test(n) || RESERVED.includes(n) ? "Use lowercase letters, digits, - and _." : agents[n] ? `${n} is on the list already.` : "";
    if (bad) { toast(bad, { kind: "error" }); nameIn.focus(); return; }
    if (!names.length) for (const a of S.agents) if (a.badgesOk && NAME_RE.test(a.name) && !agents[a.name]) agents[a.name] = { tool: a.tool || null };
    agents[n] = { tool: toolIn.value }; d.agents = agents; changed(app, { panel: true });
  };
  return h("div", { class: "agents-editor sheet", "data-at": "agents" },
    h("p", { class: "hint" }, names.length ? "Only these names may work in this classroom. Each takes any ready card, unless you keep it to some badges here (for example the agent with a browser to the screen badges). The Desks page shows whether each one is connected." : "The board has no list of agents, so any name may work and take any card. Add the first agent to start a list."),
    names.length ? h("table", { class: "table" },
      h("thead", {}, h("tr", {}, h("th", { scope: "col" }, "Agent"), h("th", { scope: "col" }, "Takes"), h("th", { scope: "col" }, "Tool"), h("th", { scope: "col" }, h("span", { class: "sr" }, "Remove")))),
      h("tbody", {}, names.map((n) => h("tr", { "data-at": `agents.${n}` },
        h("td", {}, h("code", {}, n)),
        h("td", {}, n === d.lead ? h("span", { class: "muted" }, "no cards: it leads") : h("input", { class: "input small mono", value: Array.isArray(agents[n]?.badges) ? agents[n].badges.join(", ") : "", placeholder: "any card", spellcheck: false, "aria-label": `Badges ${n} may take (empty: any)`, "data-at": `agents.${n}.badges`,
          onchange: (e) => { const v = e.target.value.split(",").map((x) => x.trim()).filter(Boolean); agents[n] = { ...(agents[n] || {}) }; if (v.length) agents[n].badges = v; else delete agents[n].badges; changed(app); } })),
        h("td", {}, h("select", { class: "input small", "aria-label": `Tool for ${n}`, onchange: (e) => { agents[n] = { ...(agents[n] || {}), tool: e.target.value || null }; changed(app); } },
          h("option", { value: "", selected: !agents[n]?.tool }, "Not set"), TOOLS.map((t) => h("option", { value: t.id, selected: agents[n]?.tool === t.id }, t.label)))),
        h("td", {}, h("button", { type: "button", class: "icon-btn small", "aria-label": `Remove ${n}`, onclick: () => { delete agents[n]; if (!Object.keys(agents).length) delete d.agents; if (d.lead === n) { delete d.lead; delete d.lead_round; delete d.closed; } changed(app, { panel: true }); } }, icon("trash", { size: 15 }))))))) : null,
    h("div", { class: "strlist-add" }, nameIn, toolIn, h("button", { type: "button", class: "btn ghost small", onclick: add }, icon("plus", { size: 14 }), "Add an agent")),
    names.length ? leadEditor(app, d, names) : null,
    noDesk.length && !E.dirty ? h("div", { class: "note ink" }, icon("folder", { size: 16 }), h("p", {}, `${list(noDesk)} ${noDesk.length === 1 ? "has" : "have"} no desk yet. `,
      h("button", { type: "button", class: "btn primary small", onclick: () => app.run(POST("/api/desk", { names: noDesk })) }, "Set up the desks"))) : noDesk.length ? h("p", { class: "hint" }, `After saving, set up desks for ${list(noDesk)} here or on the Desks page.`) : null);
}

// the lead: one agent that plans the board and watches the class, and takes no cards
function leadEditor(app, d, names) {
  const sel = h("select", { class: "input small", id: "lead-sel", "data-at": "lead", onchange: (e) => {
    if (e.target.value) { d.lead = e.target.value; for (const c of d.cards || []) if (c.agent === d.lead) delete c.agent; }
    else { delete d.lead; delete d.lead_round; delete d.closed; }
    changed(app, { panel: true });
  } }, h("option", { value: "", selected: !d.lead }, "No lead: you plan the board"), names.map((n) => { const busy = n !== d.lead && (app.S.cards || []).some((c) => c.holder === n && ["doing", "returned", "tray", "gold-wait", "folder-wait"].includes(c.status)); return h("option", { value: n, selected: d.lead === n, disabled: busy }, busy ? `${n} (has a card in progress)` : n); }));
  const round = h("input", { class: "input small", type: "number", min: 0, max: 240, step: 1, id: "lead-round", value: Number.isInteger(d.lead_round) ? d.lead_round : 15, "data-at": "lead_round", "aria-describedby": "lead-round-help",
    onchange: (e) => { const n = Math.round(Number(e.target.value)); if (Number.isFinite(n) && n >= 0 && n <= 240) { if (n === 15) delete d.lead_round; else d.lead_round = n; changed(app); } } });
  return h("fieldset", { class: "lead-box" },
    h("legend", {}, icon("compass", { size: 15 }), " The lead"),
    h("div", { class: "lead-row" },
      h("label", { for: "lead-sel" }, "Lead"), sel,
      d.lead ? [h("label", { for: "lead-round" }, "Round every"), round, h("span", { id: "lead-round-help" }, "minutes")] : null),
    h("p", { class: "hint" }, d.lead
      ? `${d.lead} plans the board and watches the class: it adds and reshapes cards, answers the agents, and turns requests from outside A2A agents into cards. It takes no cards. It cannot change the test command, the agents list or gold stars, and only you approve gold cards. It wakes up when something happens, and also for a round every few minutes (0: no rounds).`
      : "With a lead, one agent plans the cards from the goal and keeps the class moving; you approve its gold cards. Without one, you plan the board here."),
    d.lead ? h("label", { class: "check-row" }, h("input", { type: "checkbox", checked: d.closed === true, "data-at": "closed", onchange: (e) => { if (e.target.checked) d.closed = true; else delete d.closed; changed(app); } }),
      h("span", {}, "The board is closed: no more cards will come, so agents with nothing to do may stop. (The lead sets this when the goal is reached.)")) : null);
}

// ---- raw JSON
function jsonPanel(app) {
  const ta = h("textarea", { class: "input mono raw", spellcheck: false, rows: 28, "aria-label": "board.json as text" }, JSON.stringify(E.draft, null, 2));
  const msg = h("p", { class: "hint", role: "status" }, "Edit the text, then apply it to the editor. Nothing is saved until you press Save the board.");
  return h("div", { class: "json-editor sheet" }, msg, ta,
    h("div", { class: "row-actions" },
      h("button", { type: "button", class: "btn ghost", onclick: () => { ta.value = JSON.stringify(E.draft, null, 2); msg.textContent = "Back to the editor's version."; msg.className = "hint"; } }, "Undo my text edits"),
      h("button", { type: "button", class: "btn primary", onclick: () => {
        try { const b = JSON.parse(ta.value); if (!b || typeof b !== "object" || Array.isArray(b)) throw new Error("The board must be a JSON object { … }."); E.draft = b; b.roles ||= {}; b.cards ||= []; changed(app); msg.textContent = "Applied. The checks run on it now."; msg.className = "hint good"; }
        catch (e) { msg.textContent = `This is not valid JSON: ${e.message}`; msg.className = "field-error"; }
      } }, "Apply to the editor")));
}
