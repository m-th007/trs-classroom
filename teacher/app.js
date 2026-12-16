// The Teacher's Desk shell: live connection, top bar, banners, pages and background jobs.
import { h, icon, replace, clear, GET, POST, toast, fail, dialog, folderBrowser, plural, list, TOKEN } from "./lib.js";
import { needsYou } from "./model.js";
import * as drawer from "./drawer.js";
import * as boardPage from "./board.js";
import * as desksPage from "./desks.js";
import * as editorPage from "./editor.js";
import * as mapPage from "./map.js";
import * as activityPage from "./activity.js";
import * as statsPage from "./stats.js";
import * as wizardPage from "./wizard.js";

const PAGES = [
  { id: "board", label: "Board", mod: boardPage },
  { id: "desks", label: "Desks", mod: desksPage },
  { id: "editor", label: "Editor", mod: editorPage },
  { id: "map", label: "Map", mod: mapPage },
  { id: "activity", label: "Activity", mod: activityPage },
  { id: "stats", label: "Stats", mod: statsPage },
];
const SETUP = { id: "setup", label: "Set up a project", mod: wizardPage };

export const app = {
  S: null, live: "connecting", jobs: new Map(), ui: {}, page: null, sub: "", query: new URLSearchParams(), mod: null,
  go(route) { if (location.hash === "#/" + route) mountPage(true); else location.hash = "#/" + route; },
  openCard(id) { drawer.open(app, id); },
  // run an action; jobs come back as {job} and are followed live
  async run(promise, { ok, quiet } = {}) {
    try {
      const r = await promise;
      if (r?.job) app.track(r.job);
      else if (ok && !quiet) toast(typeof ok === "function" ? ok(r) : ok, { kind: "ok" });
      return r;
    } catch (e) { fail(e); return null; }
  },
  track(job) { if (!app.jobs.has(job.id)) { app.jobs.set(job.id, job); renderJobs(); } },
  rerender() { renderShell(); app.mod?.update?.(app, app.S); },
  openProject, chooseProject: projectDialog,
};
window.__teacher = app; // handy in the browser console

// ------------------------------------------------------------------ live connection
let es = null;
function connect() {
  es?.close();
  es = new EventSource(`/api/events?token=${encodeURIComponent(TOKEN)}`);
  es.addEventListener("snapshot", (e) => { app.live = "live"; onSnapshot(JSON.parse(e.data)); });
  es.addEventListener("job", (e) => onJob(JSON.parse(e.data)));
  es.addEventListener("problem", (e) => { try { fail(new Error(JSON.parse(e.data).message)); } catch {} });
  es.addEventListener("open", () => { if (app.live !== "live") { app.live = "live"; renderLive(); renderBanners(); } });
  es.addEventListener("error", async () => {
    if (app.live === "restart") return;
    app.live = "lost"; renderLive(); renderBanners();
    try { await GET("/api/projects"); } catch (err) {
      if (err.status === 401) { app.live = "restart"; es.close(); renderLive(); renderBanners(); }
    }
  });
}

function onSnapshot(S) {
  const prev = app.S;
  app.S = S;
  renderShell();
  if (!app.mod) { mountPage(true); return; }
  if (!S.ok && app.page !== "setup") { if (app.mod !== welcome) mountPage(true); else welcome.update(app); return; }
  if (S.ok && app.mod === welcome) { mountPage(true); return; }
  if (prev?.ok && S.ok && prev.project.root !== S.project.root) { drawer.close(); app.ui = { setupStart: app.ui.setupStart, setup: app.ui.setup }; mountPage(true); return; }
  app.mod?.update?.(app, prev);
  drawer.update(app, prev);
}

function onJob(job) {
  const prev = app.jobs.get(job.id);
  app.jobs.set(job.id, job);
  renderJobs();
  if (job.state !== "running" && prev?.state === "running") {
    const { text, back } = summarizeJob(job);
    toast(text, { kind: job.state === "error" ? "error" : back ? "info" : "ok", detail: job.output || undefined });
  }
}
// turn class.mjs output into one or two plain sentences; the full output stays under "Show details"
function summarizeJob(job) {
  const only = /card (\S+)$/.exec(job.label)?.[1];
  const said = [], desks = [];
  let current = null, back = false;
  for (const raw of String(job.output || "").split("\n")) {
    const l = raw.trim(); let m;
    if ((m = /^glue: card (\S+) /.exec(l))) { current = m[1]; continue; }
    if ((m = /^desk \d+ for (\S+):/.exec(l))) { desks.push(m[1]); continue; }
    let id = current, line = null;
    if ((m = /^✓ card (\S+) glued/.exec(l))) { id = m[1]; line = `Card ${id} is glued into main.`; }
    else if ((m = /^↩ card (\S+) returned to ([^:]+):/.exec(l))) { id = m[1]; line = `Card ${id} went back to ${m[2]}.`; back = true; }
    else if ((m = /^⇢ card (\S+) failed its tests (\d+)× — parked for the lead/.exec(l))) { id = m[1]; line = `Card ${id} failed its tests ${m[2]} times: it is parked for the lead to clarify or split.`; back = true; }
    else if (l.startsWith("⭐") && id) line = `Card ${id} passed its tests and waits for your approval.`;
    else if (/^waits for your folder/.test(l) && id) line = `Card ${id} still waits for your folder.`;
    else if (/^waits: your project folder must be on branch/.test(l) && id) line = `Card ${id} waits: your folder is not on the main branch.`;
    else if (/^Nothing to glue right now/.test(l)) { id = null; line = "Nothing to glue right now."; }
    else if (/^class: /.test(l)) { id = null; line = l.replace(/^class: /, ""); }
    if (line && (!only || !id || id === only) && !said.includes(line)) said.push(line);
  }
  if (desks.length) said.push(`${desks.length === 1 ? "The desk" : "The desks"} for ${desks.join(", ")} ${desks.length === 1 ? "is" : "are"} ready.`);
  if (job.state === "error") return { text: `${job.label} failed.${said.length ? " " + said.join(" ") : ""}`, back };
  return { text: said.length ? said.slice(0, 3).join(" ") : `${job.label}: done.`, back };
}

// ------------------------------------------------------------------ top bar
const top = document.getElementById("topbar");
const banners = document.getElementById("banners");
const main = document.getElementById("main");
let liveEl, jobsEl, navEl, projEl, leaveEl;

function buildTop() {
  liveEl = h("span", { class: "live", role: "status" });
  jobsEl = h("div", { class: "jobs", "aria-live": "polite" });
  navEl = h("nav", { class: "nav", "aria-label": "Pages" });
  projEl = h("button", { type: "button", class: "project", onclick: projectDialog, "aria-haspopup": "dialog" });
  leaveEl = h("button", { type: "button", class: "btn ghost small leave-btn", onclick: () => leaveDialog(), "aria-haspopup": "dialog", title: "Leave this project, like signing out" }, icon("leave", { size: 15 }), "Leave");
  replace(top,
    h("a", { class: "brand", href: "#/board", "aria-label": "Teacher's Desk, go to the board" }, boardMark(), h("span", { class: "brand-name" }, "Teacher's Desk")),
    projEl, navEl, h("div", { class: "top-right" }, jobsEl, liveEl, leaveEl));
}
function boardMark() {
  return h("span", { class: "mark", "aria-hidden": "true" }, h("span", { class: "mark-card a" }), h("span", { class: "mark-card b" }), h("span", { class: "mark-ledge" }));
}
function renderShell() { renderProject(); renderNav(); renderLive(); renderBanners(); }
function renderProject() {
  const p = app.S?.project;
  replace(projEl, p ? [h("span", { class: "project-name" }, p.name), h("span", { class: "project-path" }, p.root)] : h("span", { class: "project-name" }, "Choose a project"));
  projEl.title = p ? "Switch project" : "Open a project";
  leaveEl.hidden = !p;
}
function renderNav() {
  const S = app.S;
  const counts = {
    board: S?.ok ? needsYou(S).length : 0,
    activity: S?.ok ? S.mail.inbox.length : 0,
  };
  const dirty = app.ui.editor?.dirty;
  if (S && !S.ok) { clear(navEl); return; } // nothing to show until a project is open
  alertTeacher(counts.board);
  replace(navEl, PAGES.map((p) => h("a", { href: `#/${p.id}`, class: "nav-link", "aria-current": app.page === p.id ? "page" : null },
    p.label,
    counts[p.id] ? h("span", { class: ["count", p.id === "board" && "hot"], "aria-label": p.id === "board" ? `, ${counts[p.id]} need you` : `, ${counts[p.id]} unread` }, String(counts[p.id])) : null,
    p.id === "editor" && dirty ? h("span", { class: "dirty-dot", title: "Unsaved changes", "aria-label": ", unsaved changes" }) : null)));
}
// the tab title carries the count of what needs the teacher, and a soft chime marks every new item
let needCount = null, baseTitle = document.title;
function alertTeacher(n) {
  document.title = `${n ? `(${n}) ` : ""}${baseTitle}`;
  if (needCount !== null && n > needCount) chime();
  needCount = n;
}
let audio = null; // browsers only allow sound after the teacher has clicked or typed on the page once
const unlockSound = () => { try { audio ||= new (window.AudioContext || window.webkitAudioContext)(); } catch {} };
window.addEventListener("pointerdown", unlockSound, { once: true, capture: true });
window.addEventListener("keydown", unlockSound, { once: true, capture: true });
function chime() {
  if (!audio) return;
  try {
    if (audio.state === "suspended") audio.resume().catch(() => {});
    const t = audio.currentTime;
    for (const [f, dt] of [[880, 0], [1320, 0.12]]) {
      const o = audio.createOscillator(), g = audio.createGain();
      o.type = "sine"; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t + dt); g.gain.exponentialRampToValueAtTime(0.12, t + dt + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + dt + 0.35);
      o.connect(g).connect(audio.destination); o.start(t + dt); o.stop(t + dt + 0.4);
    }
  } catch {}
}
function renderLive() {
  if (!liveEl) return;
  const t = { connecting: "Connecting", live: "Live", lost: "Reconnecting", restart: "Restarted" }[app.live];
  liveEl.className = `live ${app.live}`;
  replace(liveEl, h("span", { class: "live-dot", "aria-hidden": "true" }), t);
}
function renderJobs() {
  const running = [...app.jobs.values()].filter((j) => j.state === "running");
  replace(jobsEl, running.slice(-2).map((j) => h("span", { class: "job" }, h("span", { class: "spinner", "aria-hidden": "true" }), j.label)));
}

// ------------------------------------------------------------------ banners
function renderBanners() {
  const S = app.S, out = [];
  if (app.live === "restart") out.push(banner("red", "alert", "The app was restarted, so this page lost its connection.", h("button", { type: "button", class: "btn primary small", onclick: () => location.reload() }, "Reload the page")));
  else if (app.live === "lost") out.push(banner("ink", "plug", "The app stopped answering. Is the window running teacher.mjs still open? Trying again…"));
  if (S?.ok) {
    const pv = S.project.protocol;
    if (pv.outdated) out.push(banner("gold", "refresh", `This project runs class.mjs v${pv.project || "?"}; this app ships v${pv.app}, which adds stages and lets any agent take any card (one badge, one agent at a time).`,
      h("button", { type: "button", class: "btn primary small", onclick: updateProtocol }, "Update the protocol files")));
    const bad = S.boardError || !S.check?.ok;
    if (bad && app.page !== "board" && app.page !== "editor") out.push(banner("red", "alert", S.boardError ? "board.json cannot be read, so every agent is stopped." : `board.json has ${plural(S.check.errors.length, "problem")}; agents are refused until it is fixed.`,
      h("a", { class: "btn ghost small", href: "#/editor" }, "Open the editor")));
  }
  replace(banners, out);
}
function banner(tone, ic, text, ...actions) {
  return h("div", { class: ["banner", tone], role: tone === "red" ? "alert" : "status" }, icon(ic, { size: 18 }), h("p", {}, text), actions.length ? h("div", { class: "banner-actions" }, actions) : null);
}
async function updateProtocol() {
  const r = await app.run(POST("/api/protocol/update"));
  if (r) toast(r.changed.length ? `Updated ${r.changed.join(", ")}${r.committed ? " and committed them" : ""}.${r.commitError ? " The commit failed: " + r.commitError : ""}` : "The protocol files were already up to date.", { kind: r.commitError ? "error" : "ok" });
}

// ------------------------------------------------------------------ projects
async function openProject(path) {
  let r;
  try { r = await POST("/api/open", { path }); } catch (e) { fail(e); return false; }
  if (r.ok) {
    toast(`Opened ${r.root}.`, { kind: "ok", timeout: 2500 });
    if (app.page === "setup") app.go("board");
    return true;
  }
  if (r.reason === "not-classroom" || r.reason === "not-git") {
    dialog({ title: "This folder is not a classroom yet", body: h("p", {}, r.message),
      actions: [{ label: "Cancel", onClick: (c) => c() }, { label: "Set it up", kind: "primary", onClick: (c) => { c(); app.ui.setupStart = r.path; app.go("setup"); } }] });
  } else toast(r.message, { kind: "error" });
  return false;
}
function projectDialog() {
  const S = app.S, current = S?.project?.root;
  const recent = (S?.recent || []).filter((p) => p !== current);
  let dlg;
  const body = h("div", { class: "projects" },
    current ? h("div", { class: "proj-row current" }, h("div", {}, h("strong", {}, S.project.name), h("span", { class: "mono small" }, current)), h("span", { class: "tag glue" }, "Open now")) : null,
    recent.length ? h("h3", { class: "sub-head" }, "Recent projects") : null,
    recent.map((p) => h("div", { class: "proj-row" },
      h("div", {}, h("strong", {}, p.split(/[\\/]/).filter(Boolean).pop()), h("span", { class: "mono small" }, p)),
      h("div", { class: "row-actions" },
        h("button", { type: "button", class: "btn ghost small", onclick: async () => { await POST("/api/forget", { path: p }).catch(fail); dlg.close(); projectDialog(); } }, "Forget"),
        h("button", { type: "button", class: "btn primary small", onclick: async () => { dlg.close(); await openProject(p); } }, "Open")))),
    !current && !recent.length ? h("p", { class: "hint" }, "No projects yet. Open a folder that already has board.json and class.mjs, or set up a new one.") : null);
  dlg = dialog({ title: "Projects", body, actions: [
    { label: "Set up a project", onClick: (c) => { c(); app.go("setup"); } },
    { label: "Open a folder", kind: "primary", onClick: (c) => { c(); folderBrowser({ title: "Open a classroom project", choose: "Open this folder", start: current ? current.replace(/[\\/][^\\/]+$/, "") : "", onChoose: openProject }); } },
  ] });
}

// leave the project like signing out; at the end of a project, also remove the desks next to it
const HELD = ["doing", "returned", "tray", "gold-wait", "folder-wait", "lead-wait"]; // finish refuses while any of these exists
function leaveDialog() {
  const S = app.S;
  if (!S?.ok) return;
  const cards = (S.cards || []).filter((c) => !c.cancelled), glued = cards.filter((c) => c.status === "landed").length;
  const held = cards.filter((c) => HELD.includes(c.status));
  const desks = (S.agents || []).filter((a) => a.desk?.exists);
  const dirty = desks.filter((a) => a.desk.dirty > 0 && !held.some((c) => c.holder === a.name));
  const can = desks.length > 0 && !held.length; // a held card would lose its work: finish it first
  const box = h("input", { type: "checkbox", id: "leave-finish", checked: can && !dirty.length, disabled: !can });
  const body = h("div", { class: "leave" },
    h("p", {}, "Your project stays in its folder with all its work and history. It stays in Recent projects, so you can open it again any time."),
    h("p", { class: "leave-count" }, !cards.length ? "The board has no cards." : glued === cards.length ? `All ${plural(cards.length, "card")} are glued into main.` : `${glued} of ${plural(cards.length, "card")} are glued into main.`),
    desks.length ? h("label", { class: "check-row", for: "leave-finish" }, box,
      h("span", {}, h("strong", {}, "Finish the classroom: "), `also remove the ${plural(desks.length, "desk")} and the glue folder next to your project. Their work is already in main; desks come back by themselves if you add cards later.`)) : null,
    desks.length && held.length ? h("p", { class: "hint warn" }, icon("alert", { size: 14 }), ` ${held.length === 1 ? "Card" : "Cards"} ${list(held.map((c) => c.id))} ${held.length === 1 ? "is" : "are"} still with an agent, in the tray or waiting for you: finish ${held.length === 1 ? "it" : "them"} first, so the desks stay for now. You can still leave.`) : null,
    can && dirty.length ? h("div", { class: "hint warn leave-dirty" }, icon("alert", { size: 14 }),
      h("div", {}, h("p", {}, "These files in the desks were never handed in. If you finish, they are lost:"),
        h("ul", {}, dirty.map((a) => h("li", {}, h("strong", {}, `${a.name}: `), h("span", { class: "mono" }, a.desk.dirtyFiles.join(", ") + (a.desk.dirty > a.desk.dirtyFiles.length ? ", …" : ""))))))) : null,
    desks.length ? h("p", { class: "hint" }, "Close the agents first (Claude Code, Cursor, Antigravity, and any terminal or server open in a desk): Windows cannot delete a folder a program still has open.") : null);
  dialog({ title: `Leave ${S.project.name}?`, body, actions: [
    { label: "Cancel", onClick: (c) => c() },
    { label: "Leave", kind: "primary", onClick: async (c) => {
      const finish = !!box.checked;
      const r = await app.run(POST("/api/close", { finish, force: finish && dirty.length > 0 }));
      if (!r) return; // the reason is in the toast; the dialog stays so you can try again
      c();
      toast(finish ? `Finished and left ${r.name}.` : `Left ${r.name}. Open it again from Recent projects.`, { kind: "ok", detail: r.output || undefined });
      location.hash = "#/board";
    } }] });
}
app.leave = leaveDialog;

// ------------------------------------------------------------------ the page with no project
const welcome = {
  mount(root) {
    this.root = root;
    this.update(app);
  },
  update(a) {
    const recent = a.S?.recent || [];
    replace(this.root, h("section", { class: "welcome" },
      h("div", { class: "welcome-board", "aria-hidden": "true" }, h("span", { class: "w-card a" }), h("span", { class: "w-card b" }), h("span", { class: "w-card c" })),
      h("h1", {}, "Open a classroom"),
      h("p", { class: "lead" }, "A classroom is a Git project with board.json and class.mjs. Your agents work on their own desks; you approve, return and glue from here."),
      recent.length ? h("ul", { class: "welcome-recent" }, recent.map((p) => h("li", {}, h("button", { type: "button", class: "proj-pick", onclick: () => openProject(p) }, h("strong", {}, p.split(/[\\/]/).filter(Boolean).pop()), h("span", { class: "mono small" }, p))))) : null,
      h("div", { class: "welcome-actions" },
        h("button", { type: "button", class: "btn primary", onclick: () => folderBrowser({ title: "Open a classroom project", choose: "Open this folder", onChoose: openProject }) }, "Open a folder"),
        h("a", { class: "btn ghost", href: "#/setup" }, "Set up a project"))));
  },
};

// ------------------------------------------------------------------ pages
function parseHash() {
  const raw = location.hash.replace(/^#\/?/, "");
  const [pathPart, q = ""] = raw.split("?");
  const [page = "board", sub = ""] = pathPart.split("/");
  return { page: page || "board", sub, query: new URLSearchParams(q) };
}
function mountPage(force = false) {
  const { page, sub, query } = parseHash();
  const def = page === "setup" ? SETUP : PAGES.find((p) => p.id === page) || PAGES[0];
  const wantWelcome = def !== SETUP && app.S && !app.S.ok;
  const mod = wantWelcome ? welcome : def.mod;
  const same = mod === app.mod && app.page === def.id && !force;
  app.page = def.id; app.query = query;
  if (same && app.sub === sub) { mod.update?.(app, app.S); return; }
  if (same && mod.route) { app.sub = sub; mod.route(app, sub); renderNav(); return; }
  app.mod?.unmount?.(app);
  app.sub = sub;
  clear(main);
  const root = h("div", { class: `page page-${wantWelcome ? "welcome" : def.id}` });
  main.append(root);
  baseTitle = `${wantWelcome ? "Open a classroom" : def.label} — Teacher's Desk`;
  document.title = `${needCount ? `(${needCount}) ` : ""}${baseTitle}`;
  if (app.S) { app.mod = mod; mod.mount(root, app, sub); }
  else { app.mod = null; root.append(h("p", { class: "boot" }, "Connecting…")); }
  renderNav(); renderBanners();
}
window.addEventListener("hashchange", () => mountPage());
window.addEventListener("beforeunload", (e) => { if (app.ui.editor?.dirty) { e.preventDefault(); e.returnValue = ""; } });
setInterval(() => { if (app.S && app.live === "live") { app.mod?.update?.(app, app.S, { tick: true }); drawer.update(app, app.S, { tick: true }); } }, 30000);

buildTop();
renderShell();
mountPage(true); // shows "Connecting…" until the first snapshot mounts the real page
connect();
