// Set up a project: pick a folder, say how to test it, split it into badges, choose agents, then create everything.
import { h, icon, replace, POST, toast, fail, plural, list, clone, badgeColor, BADGE_COLORS, TOOLS, toolLabel, badgeOf, globRe, matchAny, isProtected, folderBrowser, codeBlock } from "./lib.js";

const NAME_RE = /^[a-z0-9][a-z0-9_-]*$/;
const RESERVED = ["teacher", "glue", "all"];
const STEPS = ["Folder", "Commands", "Badges", "Desks", "Review"];
let V = null, W = null;

export function mount(root, app) {
  W = app.ui.setup ||= { step: 0, path: app.ui.setupStart || "", inspect: null, board: null, agents: [], desks: 3, exams: true, result: null, busy: false };
  if (app.ui.setupStart) { W.path = app.ui.setupStart; delete app.ui.setupStart; }
  V = { root };
  V.steps = h("ol", { class: "wiz-steps", "aria-label": "Steps" });
  V.body = h("div", { class: "wiz-body sheet" });
  root.append(h("div", { class: "page-head" }, h("h1", {}, "Set up a project"), h("div", { class: "page-summary" }, h("p", {}, "Turns any folder into a classroom: Git, the protocol files, board.json and the desks. Then you open each desk in any tool and say: connect."))), V.steps, V.body);
  render(app);
}
export function unmount() { V = null; }
export function update() {}

function render(app) {
  if (!V) return;
  replace(V.steps, STEPS.map((label, i) => h("li", { class: [i === W.step && "now", i < W.step && "done"], "aria-current": i === W.step ? "step" : null },
    h("span", { class: "wiz-n" }, i < W.step ? icon("check", { size: 13 }) : String(i + 1)), label)));
  const draw = W.result ? resultStep : [folderStep, commandsStep, badgesStep, agentsStep, reviewStep][W.step];
  replace(V.body, draw(app));
  V.body.querySelector("[data-autofocus]")?.focus();
}
const go = (app, step) => { W.step = step; render(app); window.scrollTo({ top: 0, behavior: "smooth" }); };
const nav = (app, { back = true, next = "Next", onNext, nextDisabled = false } = {}) => h("div", { class: "wiz-nav" },
  back && W.step > 0 ? h("button", { type: "button", class: "btn ghost", onclick: () => go(app, W.step - 1) }, "Back") : h("span"),
  next ? h("button", { type: "button", class: "btn primary", disabled: nextDisabled, onclick: onNext || (() => go(app, W.step + 1)) }, next) : null);

// ------------------------------------------------------------------ 1. folder
function folderStep(app) {
  const input = h("input", { class: "input mono", value: W.path, placeholder: app.S?.win ? "C:\\Projects\\my-app" : "/home/me/my-app", spellcheck: false, "data-autofocus": true, "aria-label": "Project folder" });
  const inspect = async () => {
    const p = input.value.trim();
    if (!p) { input.focus(); return; }
    W.path = p; W.busy = true; render(app);
    try {
      W.inspect = await POST("/api/wizard/inspect", { path: p });
      W.board = clone(W.inspect.suggested) || { main: "main", test: "", roles: { core: ["src/**"] }, shared: ["docs/contracts/**"], cards: [] };
      W.board.roles ||= {}; W.board.badge_info ||= {};
      Object.keys(W.board.roles).forEach((r, i) => { W.board.badge_info[r] ||= {}; W.board.badge_info[r].color ||= BADGE_COLORS[i % BADGE_COLORS.length]; });
      W.agents = W.board.agents && Object.keys(W.board.agents).length ? Object.entries(W.board.agents).map(([name, a]) => ({ name, tool: a?.tool || "other", ...(Array.isArray(a?.badges) && a.badges.length ? { badges: a.badges } : {}) }))
        : [{ name: "claude", tool: "claude-code" }, { name: "agy", tool: "antigravity" }, { name: "cursor", tool: "cursor" }]; // agents are just names: each takes any ready card
    } catch (e) { fail(e); W.inspect = null; }
    W.busy = false; render(app);
  };
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); inspect(); } });
  const I = W.inspect;
  return h("div", { class: "wiz-step" },
    h("h2", {}, "Which folder is the project?"),
    h("p", { class: "hint" }, "Your own folder stays yours: agents never work in it. Each agent gets a desk folder next to it."),
    h("div", { class: "path-row" }, input,
      h("button", { type: "button", class: "btn ghost", onclick: () => folderBrowser({ title: "Choose the project folder", start: input.value.trim(), onChoose: (p) => { input.value = p; inspect(); } }) }, icon("folder", { size: 16 }), "Browse"),
      h("button", { type: "button", class: "btn primary", disabled: W.busy, onclick: inspect }, W.busy ? "Looking…" : "Look at this folder")),
    I ? inspectView(app, I) : null,
    nav(app, { back: false, nextDisabled: !I || !I.path || (I.exists && !I.isDir), onNext: () => go(app, 1) }));
}
function inspectView(app, I) {
  const facts = [];
  const fact = (ok, text) => facts.push(h("li", { class: ok === true ? "ok" : ok === false ? "no" : "info" }, icon(ok === true ? "check" : ok === false ? "alert" : "dot", { size: 14 }), h("span", {}, text)));
  if (!I.exists) fact(null, "This folder does not exist yet. It will be created.");
  else if (!I.isDir) fact(false, "This is a file, not a folder.");
  else {
    if (!I.isGit) fact(null, "It is not a Git project yet. It will be set up with Git and a first commit of all its files.");
    else if (!I.hasCommits) fact(null, "It is a Git project with no commits yet. The first commit will include all its files.");
    else fact(true, `It is a Git project on branch ${I.branch || "(detached)"}${I.dirty ? `, with ${plural(I.dirty, "uncommitted change")}` : ""}.`);
    if (I.root !== I.path) fact(null, `The project's top folder is ${I.root}; that is the one that will be used.`);
    if (I.hasBoard && I.hasClass) fact(true, `It is already a classroom (class.mjs v${I.protocol || "?"}). Finishing the steps updates its files and keeps its cards.`);
    if (I.detected.test) fact(true, `Tests: ${I.detected.test}`); else fact(null, "No test command found. You can add one in the next step.");
    if (I.detected.setup) fact(true, `Setup: ${I.detected.setup}`);
    fact(null, `${plural(I.files?.length || 0, "file")}${I.topDirs.length ? `; top folders: ${I.topDirs.slice(0, 10).join(", ")}` : ""}.`);
  }
  return h("div", { class: "inspect" }, h("ul", { class: "facts" }, facts),
    I.hasBoard && I.hasClass ? h("div", { class: "row-actions" }, h("button", { type: "button", class: "btn ghost small", onclick: () => app.openProject(I.root) }, "Open it without changes")) : null);
}

// ------------------------------------------------------------------ 2. commands
function commandsStep(app) {
  const b = W.board;
  const field = (key, label, help, placeholder) => h("label", { class: "field" }, h("span", { class: "field-label" }, label),
    h("input", { class: "input mono", value: b[key] || "", placeholder, spellcheck: false, oninput: (e) => { if (e.target.value.trim()) b[key] = e.target.value.trim(); else if (key !== "main") delete b[key]; } }),
    h("span", { class: "hint" }, help));
  const when = h("input", { class: "input mono", value: (b.setup_when || []).join(", "), placeholder: "package-lock.json", spellcheck: false,
    oninput: (e) => { const v = e.target.value.split(",").map((x) => x.trim()).filter(Boolean); if (v.length) b.setup_when = v; else delete b.setup_when; } });
  return h("div", { class: "wiz-step" },
    h("h2", {}, "How do you know the project still works?"),
    field("main", "Main branch", "The branch the glue updates.", "main"),
    field("test", "Test command", "Runs on every card merged with the latest main, before it is glued. Without it, the glue only checks for conflicts.", "npm test"),
    field("setup", "Setup command (optional)", "Installs what the tests need, in each desk.", "npm ci"),
    h("label", { class: "field" }, h("span", { class: "field-label" }, "Run setup again when these files change (comma separated)"), when),
    field("start", "How to start the app (optional)", "For exams that open the running app the way a person does. Write {port} where the port goes. A plain folder of pages needs nothing: it is served as it is.", "npx vite --port {port} --strictPort"),
    nav(app, { onNext: () => { b.main ||= "main"; go(app, 2); } }));
}

// ------------------------------------------------------------------ 3. badges
function badgesStep(app) {
  const b = W.board, files = W.inspect?.files || [], win = !!app.S?.win;
  const count = (pats) => files.filter((p) => matchAny(p, pats, win) && !isProtected(p, win)).length;
  const rows = h("div", { class: "wiz-badges" });
  const draw = () => replace(rows, Object.keys(b.roles).map((r, i) => {
    const color = badgeColor(b, r);
    const name = h("input", { class: "input mono small", value: r, spellcheck: false, "aria-label": "Badge name", "data-key": `wb-${i}` });
    name.addEventListener("change", () => {
      const n = name.value.trim().toLowerCase();
      if (n === r) return;
      if (!NAME_RE.test(n) || /-\d+$/.test(n) || RESERVED.includes(n) || b.roles[n]) { toast("Use a new name with lowercase letters, digits, - and _, not ending in -<number>.", { kind: "error" }); name.value = r; return; }
      const roles = {}; for (const [k, v] of Object.entries(b.roles)) roles[k === r ? n : k] = v; b.roles = roles;
      if (b.badge_info?.[r]) { b.badge_info[n] = b.badge_info[r]; delete b.badge_info[r]; }
      for (const c of b.cards || []) if (c.role === r) c.role = n;
      W.agents.forEach((a) => { if (a.badges) a.badges = a.badges.map((x) => (x === r ? n : x)); });
      draw();
    });
    const pats = h("input", { class: "input mono small grow", value: b.roles[r].join(", "), spellcheck: false, "aria-label": `Files for ${r}` });
    const n = h("span", { class: "hint nowrap" }, plural(count(b.roles[r]), "file"));
    pats.addEventListener("input", () => { b.roles[r] = pats.value.split(",").map((x) => x.trim()).filter(Boolean); n.textContent = plural(count(b.roles[r]), "file"); });
    return h("div", { class: "wiz-badge", style: { "--chip": color } },
      h("button", { type: "button", class: "swatch-cycle", "aria-label": `Change the colour of ${r}`, onclick: () => { const k = (BADGE_COLORS.indexOf(color) + 1) % BADGE_COLORS.length; (b.badge_info[r] ||= {}).color = BADGE_COLORS[k]; draw(); } }),
      name, pats, n,
      h("button", { type: "button", class: "icon-btn small", "aria-label": `Remove ${r}`, onclick: () => { delete b.roles[r]; delete b.badge_info?.[r]; W.agents.forEach((a) => { if (a.badges) { a.badges = a.badges.filter((x) => x !== r); if (!a.badges.length) delete a.badges; } }); draw(); } }, icon("x", { size: 14 })));
  }));
  draw();
  const shared = h("input", { class: "input mono", value: (b.shared || []).join(", "), spellcheck: false, oninput: (e) => { const v = e.target.value.split(",").map((x) => x.trim()).filter(Boolean); if (v.length) b.shared = v; else delete b.shared; } });
  const add = () => {
    let n = "part", k = 1;
    while (b.roles[n]) n = `part${++k}`;
    b.roles[n] = [`${n}/**`];
    (b.badge_info ||= {})[n] = { color: BADGE_COLORS[(Object.keys(b.roles).length - 1) % BADGE_COLORS.length] };
    draw();
  };
  return h("div", { class: "wiz-step" },
    h("h2", {}, "Split the project into badges"),
    h("p", { class: "hint" }, "A badge is a set of files. While an agent works on a card, it may change only the files of that card's badge, and no other agent wears that badge at the same time. Split by feature, each in its own folder, so many cards can run at once. These come from your top folders; rename, merge or remove them. Patterns: src/** is every file under src."),
    rows,
    h("button", { type: "button", class: "btn ghost small", onclick: add }, icon("plus", { size: 14 }), "Add a badge"),
    h("label", { class: "field" }, h("span", { class: "field-label" }, "Shared files, which every badge may change (comma separated)"), shared,
      h("span", { class: "hint" }, "Keep it short: contracts between parts, and the package files.")),
    nav(app, { nextDisabled: false, onNext: () => { if (!Object.keys(b.roles).length) { toast("Add at least one badge.", { kind: "error" }); return; } go(app, 3); } }));
}

// ------------------------------------------------------------------ 4. desks
function agentsStep(app) {
  const named = W.agents.length && W.inspect?.hasBoard && W.board?.agents && Object.keys(W.board.agents).length; // an older classroom with named agents keeps them
  const count = h("input", { class: "input small", type: "number", min: 1, max: 20, value: W.desks, "aria-label": "How many desks", "data-autofocus": true,
    oninput: (e) => { const n = Math.round(Number(e.target.value)); if (n >= 1 && n <= 20) { W.desks = n; drawLead(); } } });
  const leadBox = h("fieldset", { class: "lead-box" });
  const drawLead = () => {
    replace(leadBox, h("legend", {}, icon("compass", { size: 15 }), " A lead (optional)"),
      h("label", { class: "check" }, h("input", { type: "checkbox", checked: !!W.lead, onchange: (e) => { W.lead = e.target.checked ? "desk-1" : ""; drawLead(); } }), " desk-1 is the lead: it plans the cards and watches the others"),
      h("p", { class: "hint" }, W.lead ? `The agent you open at desk-1 plans the cards from the goal below and keeps the class moving; it takes no cards itself, so ${W.desks > 1 ? `desk-2${W.desks > 2 ? ` … desk-${W.desks}` : ""} do the cards` : "add at least one more desk for the cards"}. You still approve gold cards.` : "Without a lead, you write the cards yourself in the editor."),
      W.lead ? h("label", { class: "field" }, h("span", { class: "field-label" }, "Goal"),
        h("textarea", { class: "input", rows: 3, placeholder: "What should this project become? For example: a small CLI that converts CSV to JSON, with tests.", oninput: (e) => { W.goal = e.target.value; } }, W.goal || "")) : null,
      W.lead ? h("label", { class: "check" }, h("input", { type: "checkbox", checked: examsOn(), onchange: (e) => { W.exams = e.target.checked; if (W.inspect?.hasBoard) W.examsSaid = true; } }), " Every card needs a judge: the lead writes an exam before the work (without the card it fails, with it, it passes), or you judge it yourself (a gold card)") : null);
  };
  drawLead();
  return h("div", { class: "wiz-step" },
    h("h2", {}, "How many desks?"),
    h("p", { class: "hint" }, "A desk is a folder next to your project where one agent works. Desks have no owner: you open any desk in any tool (Claude Code, Cursor, Antigravity…) and say connect. Three is a good start; more help when a stage has many cards with different badges."),
    named ? h("div", { class: "note ink" }, icon("dot", { size: 16 }), h("p", {}, `This classroom already lists its agents by name (${list(W.agents.map((a) => a.name))}); their desks stay. Numbered desks are added next to them.`)) : null,
    h("label", { class: "field" }, h("span", { class: "field-label" }, "Desks"), count),
    leadBox,
    nav(app, { onNext: () => { if (W.lead && W.desks < 2) { toast("With a lead, make at least 2 desks: the lead takes no cards.", { kind: "error" }); return; } go(app, 4); } }));
}

// ------------------------------------------------------------------ 5. review
const examsOn = () => (W.inspect?.hasBoard && !W.examsSaid ? W.board?.exams === true : W.exams); // a classroom that exists keeps its rule
function finalBoard() {
  const b = clone(W.board); // numbered desks need no list of agents: any tool may sit at any desk
  if (W.lead) { b.lead = W.lead; if (b.agents && Object.keys(b.agents).length) b.agents[W.lead] ||= {}; for (const c of b.cards || []) if (c.agent === W.lead) delete c.agent; } else delete b.lead;
  if (W.lead && W.goal?.trim()) b.goal = W.goal.trim();
  if (W.lead) { if (examsOn()) b.exams = true; else delete b.exams; }
  b.cards ||= [];
  return b;
}
function reviewStep(app) {
  const b = finalBoard(), I = W.inspect;
  const checkBox = h("div", { class: "wiz-check" }, h("p", { class: "hint" }, "Checking the board…"));
  POST("/api/board/check", { board: b }).then((r) => {
    replace(checkBox, r.errors.length ? h("div", { class: "note red" }, icon("alert", { size: 16 }), h("div", {}, h("p", {}, h("strong", {}, "Fix these first:")), h("ul", {}, r.errors.map((e) => h("li", {}, e.msg)))))
      : h("div", { class: "note glue" }, icon("check", { size: 16 }), h("p", {}, "The board is valid.", r.warnings.length ? ` ${plural(r.warnings.length, "note")}: ${r.warnings.map((w) => w.msg).join(" ")}` : "")));
    const btn = V?.body.querySelector("[data-create]"); if (btn) btn.disabled = r.errors.length > 0;
  }).catch(fail);
  const steps = [
    !I.exists ? `Create the folder ${I.path}` : null,
    !I.isGit ? "Run git init" : null,
    "Copy class.mjs, the agents' rules (AGENTS.md, CLAUDE.md, skills/, .agents/, .cursor/) and PROTOCOL.md",
    "Write board.json",
    !I.hasCommits ? "Make the first commit with every file in the folder" : "Commit only the classroom files; your other changes stay as they are",
    `Make ${plural(W.desks, "desk")} next to the project: desk-1${W.desks > 1 ? ` … desk-${W.desks}` : ""}${W.lead ? " (desk-1 leads)" : ""}`,
  ].filter(Boolean);
  return h("div", { class: "wiz-step" },
    h("h2", {}, "Ready to set it up"),
    h("ol", { class: "plain-steps" }, steps.map((s) => h("li", {}, s))),
    checkBox,
    h("details", { class: "raw-preview" }, h("summary", {}, "See board.json"), codeBlock(JSON.stringify(b, null, 2))),
    h("p", { class: "hint" }, b.cards.length ? `The board keeps its ${plural(b.cards.length, "card")}.` : b.lead ? `The board has no cards yet: ${b.lead}, the lead, plans them from the goal once you connect it.` : "The board has no cards yet: add them in the editor once the classroom is ready."),
    h("div", { class: "wiz-nav" },
      h("button", { type: "button", class: "btn ghost", onclick: () => go(app, 3) }, "Back"),
      h("button", { type: "button", class: "btn primary", "data-create": true, disabled: true, onclick: async (e) => {
        e.currentTarget.disabled = true; e.currentTarget.textContent = "Setting up…";
        try { W.result = await POST("/api/wizard/apply", { path: I.root || I.path, board: b, createDesks: true, desks: W.desks }); if (W.result.job) app.track(W.result.job); }
        catch (err) { fail(err); e.currentTarget.disabled = false; e.currentTarget.textContent = "Set up the classroom"; return; }
        render(app);
      } }, "Set up the classroom")));
}

function resultStep(app) {
  const r = W.result;
  const lead = W.lead || "";
  return h("div", { class: "wiz-step" },
    h("h2", {}, "The classroom is ready"),
    h("ul", { class: "facts" }, r.steps.map((s) => h("li", { class: s.ok ? "ok" : "no" }, icon(s.ok ? "check" : "alert", { size: 14 }), h("span", {}, s.text)))),
    r.job ? h("p", { class: "hint" }, "The desks are being made in the background; the Desks page shows them.") : null,
    h("div", { class: "note glue" }, icon("plug", { size: 16 }), h("div", {},
      h("p", {}, h("strong", {}, "Next: "), "open each desk folder in any tool and type ", h("code", {}, "connect"), " (or ", h("strong", { lang: "ar", dir: "rtl" }, "اتصل"), "). The agent sets itself up and shows as connected on the Desks page."),
      h("p", {}, "When they are connected, press ", h("strong", {}, "Start"), " on the Desks page: everybody begins together."))),
    lead ? h("div", { class: "note ink" }, icon("compass", { size: 16 }), h("p", {}, W.goal?.trim()
      ? `${lead} leads: connect it first on the Desks page. It plans the cards from your goal, then the other agents take them.`
      : `${lead} leads, but the board has no goal yet: write one in the editor (Settings), then connect ${lead} on the Desks page.`)) : null,
    h("div", { class: "wiz-nav" },
      h("button", { type: "button", class: "btn ghost", onclick: () => { app.ui.setup = null; app.go("setup"); } }, "Set up another project"),
      h("div", { class: "row-actions" }, lead
        ? [h("a", { class: "btn ghost", href: W.goal?.trim() ? "#/editor/cards" : "#/editor/settings" }, W.goal?.trim() ? "Add cards yourself" : "Write the goal"),
           h("a", { class: "btn primary", href: "#/desks" }, `Connect ${lead}, the lead`)]
        : [h("a", { class: "btn ghost", href: "#/desks" }, "Connect the agents"),
           h("a", { class: "btn primary", href: "#/editor/cards" }, "Add the first cards")])));
}
