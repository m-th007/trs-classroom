// The Desks page: who sits where, whether each agent is connected, how to connect it, and adding agents.
import { h, icon, replace, GET, POST, toast, fail, ago, clock, dur, plural, list, badgeColor, badgeOf, TOOLS, toolLabel, clone, codeBlock, copyButton, dialog, confirmDialog } from "./lib.js";
import { quietMin, SLEEPY_MIN } from "./model.js";
import { composeMail } from "./activity.js";

const NAME_RE = /^[a-z0-9][a-z0-9_-]*$/;
const RESERVED = ["teacher", "glue", "all"];
const WORN = ["doing", "returned", "tray", "gold-wait", "folder-wait"]; // a card that still wears its badge: its agent cannot become the lead yet
let V = null;

export function mount(root, app) {
  app.ui.desks ||= { verify: {}, busy: {} };
  V = { root, sig: "" };
  V.summary = h("div", { class: "page-summary" });
  V.grid = h("div", { class: "desk-grid" });
  V.extra = h("div", {});
  V.add = h("section", { class: "add-agent", "aria-labelledby": "add-h" });
  V.a2a = h("section", { class: "a2a", "aria-labelledby": "a2a-h" });
  root.append(h("div", { class: "page-head" }, h("h1", {}, "Desks"), V.summary), V.grid, V.extra, V.add, V.a2a);
  renderAdd(app);
  update(app);
}
export function unmount() { V = null; }

export function update(app, prev, opts = {}) {
  if (!V || !app.S?.ok) return;
  const S = app.S;
  const sig = JSON.stringify([S.agents, S.start, S.board?.roles && Object.keys(S.board.roles), S.board?.badge_info, S.strangers, S.project.protocol, S.lead, S.a2a, app.ui.desks, opts.tick ? Date.now() : 0]);
  if (sig === V.sig) return;
  V.sig = sig;
  const on = S.agents.filter((a) => a.connection.state === "online" || a.connection.state === "waiting").length;
  replace(V.summary, h("p", {}, S.agents.length ? `${plural(S.agents.length, "desk")}, ${on} connected now${S.lead ? ` · ${S.lead.name} leads the class` : ""}` : "No desks yet."), startBar(app));
  renderA2A(app);
  replace(V.grid, S.agents.map((a) => deskTile(app, a)));
  replace(V.extra, S.strangers.length ? h("div", { class: "note ink" }, icon("plug", { size: 16 }),
    h("p", {}, `${plural(S.strangers.length, "connection")} came from a folder that does not say which agent it is (${list(S.strangers.map((x) => x.desk || "unknown folder"))}). Open that agent's tile and press Set up the desk, then reconnect it.`)) : null);
  refreshAddHints(app);
}

// ------------------------------------------------------------------ numbered desks and the Start button (v1.8)
const deskNo = (n) => (/^desk-(\d+)$/.exec(n) || [])[1] | 0;
function startBar(app) {
  const S = app.S, busy = app.ui.desks.busy, v18 = !S.project.protocol.outdated && cmpVer(S.project.protocol.project, "1.8.0") >= 0;
  if (!v18) return null;
  const numbered = S.agents.filter((a) => a.numbered), most = Math.max(0, ...numbered.map((a) => deskNo(a.name)));
  const make = async (count) => { busy.make = true; update(app); const r = await app.run(POST("/api/desks", { count })); if (r?.job) app.track(r.job); setTimeout(() => { delete busy.make; V && update(app); }, 1500); };
  const add = h("button", { type: "button", class: "btn ghost small", disabled: !!busy.make, onclick: () => make(most ? most + 1 : 3) }, icon("plus", { size: 14 }), busy.make ? "Making…" : most ? `Add a desk (desk-${most + 1})` : "Make 3 desks");
  if (!S.start?.gate || S.start.started) return h("div", { class: "row-actions" }, S.start?.started ? h("span", { class: "muted" }, `Started ${clock(S.start.started)}`) : null, add);
  const workers = S.agents.filter((a) => S.lead?.name !== a.name), on = workers.filter((a) => ["online", "waiting"].includes(a.connection.state)).length;
  const go = async () => { busy.start = true; update(app); await app.run(POST("/api/start", {}), { ok: (r) => r.output.split("\n")[0] }); delete busy.start; V && update(app); };
  return h("div", { class: "start-bar" },
    h("p", {}, h("strong", {}, "The class waits for you. "), `${on} of ${plural(workers.length, "desk")} connected. Open each desk folder in any tool and type `, h("code", {}, "connect"), " (", h("strong", { lang: "ar", dir: "rtl" }, "اتصل"), "), then press Start: everybody begins together."),
    h("button", { type: "button", class: "btn primary", disabled: !!busy.start, onclick: go }, icon("play", { size: 14 }), busy.start ? "Starting…" : on ? "Start" : "Start anyway"), add);
}
const cmpVer = (a, b) => { const pa = String(a || "0").split(".").map(Number), pb = String(b).split(".").map(Number); for (let i = 0; i < 3; i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d) return d; } return 0; };

const LAMP = {
  online: { cls: "on", text: "Connected" },
  waiting: { cls: "on", text: "Connected, waiting for a card" },
  offline: { cls: "off", text: "Not connected" },
  never: { cls: "never", text: "Never connected" },
};
function deskTile(app, a) {
  const S = app.S, color = a.badge ? badgeColor(S.board, a.badge) : "var(--ink-3, #8a8f98)", conn = a.connection, lamp = LAMP[conn.state] || LAMP.never;
  const busy = app.ui.desks.busy[a.name];
  const problems = [];
  if (!a.badgesOk) problems.push(h("li", { class: "bad" }, icon("x", { size: 14 }), `It may only take ${list(a.unknownBadges.map((b) => `"${b}"`))} cards, and that badge is not on the board.`));
  if (a.listed === false && !a.numbered) problems.push(h("li", { class: "bad" }, icon("x", { size: 14 }), "It is not on the board's list of agents, so class.mjs refuses it. ",
    h("button", { type: "button", class: "link", onclick: () => saveAgents(app, (ag) => { ag[a.name] = { tool: a.tool || null }; }, `Added ${a.name} to the list.`) }, "Add it to the list")));
  if (!a.desk.exists) problems.push(h("li", { class: "bad" }, icon("x", { size: 14 }), "It has no desk folder yet."));
  else {
    if (!a.desk.classnameOk) problems.push(h("li", { class: "bad" }, icon("x", { size: 14 }), a.desk.classname ? `The desk says it belongs to ${a.desk.classname}.` : "The desk does not say whose it is (.classname is missing)."));
    const m = a.desk.mcp;
    if (!m.claude.ok || !m.cursor.ok || !m.antigravity?.ok) problems.push(h("li", { class: "bad" }, icon("x", { size: 14 }), "Its MCP settings are missing or point elsewhere."));
  }
  const q = quietMin(a);
  const holding = a.holding.length
    ? h("span", {}, ...a.holding.flatMap((id, i) => [i ? ", " : "", h("button", { type: "button", class: "link", onclick: () => app.openCard(id) }, `card ${id}`)]),
      q != null && q > SLEEPY_MIN ? h("span", { class: "quiet" }, ` (quiet for ${dur(q)})`) : null)
    : null;
  const WAIT_WORD = { tray: "in the tray", "gold-wait": "waits for your approval", "folder-wait": "waits for your folder" };
  const later = S.cards.filter((c) => c.holder === a.name && WAIT_WORD[c.status]); // handed in, but its badge stays worn until it is glued
  const holdingAll = holding || later.length ? h("span", {}, holding, ...later.flatMap((c, i) => [holding || i ? "; " : "", h("button", { type: "button", class: "link", onclick: () => app.openCard(c.id) }, `card ${c.id}`), ` ${WAIT_WORD[c.status]}`])) : "Nothing";
  const lastTool = conn.lastTool ? `${conn.lastTool}, ${ago(conn.lastToolAt)}` : a.seen ? `seen ${ago(a.seen)}` : "nothing yet";
  const toolSel = h("select", { class: "input small", "aria-label": `Tool used by ${a.name}`, onchange: (e) => saveAgents(app, (ag) => { ag[a.name] = { ...(ag[a.name] || {}), tool: e.target.value || null }; }, `${a.name} now uses ${toolLabel(e.target.value)}.`) },
    h("option", { value: "", selected: !a.tool }, "Not set"),
    TOOLS.map((t) => h("option", { value: t.id, selected: a.tool === t.id }, t.label)));
  const vr = app.ui.desks.verify[a.name];
  const isLead = S.lead?.name === a.name;
  const lampText = isLead && conn.state === "waiting" ? "Connected, waiting for news" : lamp.text;
  return h("article", { class: ["desk", `conn-${conn.state}`, isLead && "is-lead"], style: { "--badge": color }, "aria-labelledby": `desk-${a.name}` },
    h("header", { class: "desk-head" },
      h("h2", { id: `desk-${a.name}`, class: "desk-name" }, a.name),
      isLead ? h("span", { class: "chip lead-chip", title: "Plans the board and watches the class; takes no cards" }, icon("compass", { size: 13 }), "Lead") : null,
      a.badge ? h("span", { class: "chip", style: { "--chip": color }, title: "The badge of the card it holds" }, h("span", { class: "chip-dot" }), a.badge) : null,
      h("span", { class: ["lamp", lamp.cls] }, h("span", { class: "lamp-dot", "aria-hidden": "true" }), lampText)),
    h("dl", { class: "desk-facts" },
      h("dt", {}, "Tool"), h("dd", {}, a.numbered && !a.listed ? (conn.tool ? toolLabel(conn.tool) : h("span", { class: "muted" }, "the tool you open here")) : toolSel),
      h("dt", {}, "Takes"), h("dd", {}, isLead ? "no cards: it plans the board and watches the class" : a.badges ? `cards of ${list(a.badges)}` : "any card"),
      h("dt", {}, "Holding"), h("dd", {}, holdingAll),
      h("dt", {}, "Last call"), h("dd", {}, lastTool),
      conn.state === "online" || conn.state === "waiting" ? [h("dt", {}, "Connected"), h("dd", {}, `${conn.client?.name || "a client"}${conn.client?.version ? " " + conn.client.version : ""}, since ${clock(conn.connectedAt)}`)] : null,
      conn.state === "offline" ? [h("dt", {}, "Last seen"), h("dd", {}, ago(conn.lastSeen))] : null,
      h("dt", {}, "Desk"), h("dd", { class: "desk-path" }, a.desk.exists ? [h("code", { title: a.desk.path }, h("span", { dir: "ltr" }, a.desk.path)), copyButton(a.desk.path, "Copy")] : h("span", { class: "muted" }, "Not set up yet")),
      a.desk.number && !isLead ? [h("dt", {}, "Port"), h("dd", {}, String(a.desk.port))] : null,
      a.unread ? [h("dt", {}, "Mail"), h("dd", {}, `${a.unread} unread`)] : null),
    problems.length ? h("ul", { class: "desk-problems" }, problems) : null,
    vr ? verifyView(vr) : null,
    h("footer", { class: "desk-actions" },
      !a.desk.exists || !a.desk.classnameOk || !a.desk.mcp.claude.ok || !a.desk.mcp.cursor.ok || !a.desk.mcp.antigravity?.ok ? h("button", { type: "button", class: "btn primary small", disabled: busy === "desk" || !a.badgesOk, onclick: () => setUpDesk(app, a.name) }, busy === "desk" ? "Setting up…" : a.desk.exists ? "Set up the desk again" : "Set up the desk") : null,
      h("button", { type: "button", class: "btn ghost small", onclick: () => connectDialog(app, a) }, icon("plug", { size: 14 }), "How to connect"),
      h("button", { type: "button", class: "btn ghost small", disabled: busy === "verify" || !a.desk.exists || S.project.protocol.outdated, title: S.project.protocol.outdated ? "Update the protocol files first" : null, onclick: () => verify(app, a.name) }, icon("check", { size: 14 }), busy === "verify" ? "Checking…" : "Check the connection"),
      h("button", { type: "button", class: "btn ghost small", onclick: () => composeMail(app, a.name) }, icon("mail", { size: 14 }), "Mail"),
      (a.listed || (a.numbered && a.listed === null)) && (isLead || !S.cards.some((c) => c.holder === a.name && WORN.includes(c.status))) ? h("button", { type: "button", class: "btn ghost small", onclick: () => toggleLead(app, a, isLead) }, icon("compass", { size: 14 }), isLead ? "Stop leading" : "Make it the lead") : null,
      a.listed && !a.numbered ? h("button", { type: "button", class: "btn ghost small danger-text", onclick: () => removeAgent(app, a) }, "Remove from the list") : null));
}
function verifyView(vr) {
  if (vr.error) return h("div", { class: "verify bad" }, h("p", {}, vr.error));
  const bad = vr.items.filter((i) => !i.ok).length;
  return h("details", { class: ["verify", vr.ok ? "good" : "bad"], open: !vr.ok },
    h("summary", { class: "verify-head" }, icon(vr.ok ? "check" : "alert", { size: 14 }), vr.ok ? `Everything checks out (${vr.items.length} checks).` : `${plural(bad, "check")} failed.`, h("span", { class: "muted" }, ` ${clock(vr.at)}`)),
    h("ul", {}, vr.items.map((i) => h("li", { class: i.ok ? "ok" : "no" }, icon(i.ok ? "check" : "x", { size: 14 }), h("span", {}, h("strong", {}, i.label), i.detail ? h("span", { class: "muted" }, ` ${i.detail}`) : null)))));
}

async function verify(app, name) {
  app.ui.desks.busy[name] = "verify"; update(app);
  try { app.ui.desks.verify[name] = await POST("/api/verify", { name }); }
  catch (e) { app.ui.desks.verify[name] = { error: e.message }; }
  delete app.ui.desks.busy[name]; update(app);
}
async function setUpDesk(app, name) {
  app.ui.desks.busy[name] = "desk"; update(app);
  const r = await app.run(POST("/api/desk", { name }));
  setTimeout(() => { if (app.ui.desks) { delete app.ui.desks.busy[name]; V && update(app); } }, r ? 2500 : 0);
}

// ------------------------------------------------------------------ the board's list of agents
async function saveAgents(app, change, message) {
  const S = app.S, board = clone(S.board);
  const hadList = board.agents && Object.keys(board.agents).length;
  const agents = hadList ? board.agents : {};
  const seeded = [];
  if (!hadList) for (const a of S.agents) if (a.badgesOk && NAME_RE.test(a.name)) { agents[a.name] = { tool: a.tool || null }; seeded.push(a.name); }
  change(agents);
  for (const k of Object.keys(agents)) if (agents[k] === undefined) delete agents[k];
  if (board.lead && !agents[board.lead]) { delete board.lead; delete board.lead_round; delete board.closed; } // a removed lead stops leading
  if (Object.keys(agents).length) board.agents = agents; else delete board.agents;
  const r = await app.run(POST("/api/board/save", { board, commit: true, message: "board: update the list of agents" }));
  if (!r) return false;
  if (r.ok === false) { toast(r.errors.map((e) => e.msg).join(" "), { kind: "error" }); return false; }
  toast(message + (!hadList && seeded.length ? ` The board now lists its agents by name (${list(Object.keys(agents))}); class.mjs refuses names that are not on it.` : ""), { kind: "ok", timeout: 7000 });
  return true;
}
async function toggleLead(app, a, isLead) {
  const S = app.S, board = clone(S.board);
  if (isLead) {
    if (!await confirmDialog(`${a.name} stops leading?`, "You plan the board again. Agents with nothing to do stop waiting for new cards once nothing is left for them.", { ok: "Stop leading" })) return;
    delete board.lead; delete board.lead_round; delete board.closed;
  } else {
    const was = S.lead?.name;
    if (!await confirmDialog(`Make ${a.name} the lead?`, `${a.name} will plan the board and watch the class: it adds and reshapes cards, answers the agents, and turns requests from outside A2A agents into cards. It takes no cards itself. It cannot change the test command, the agents list or gold stars, and only you approve gold cards.${was ? ` ${was} stops leading.` : ""} Then open ${a.name} on its desk and give it the first message from How to connect.`, { ok: "Make it the lead" })) return;
    board.lead = a.name;
    for (const c of board.cards || []) if (c.agent === a.name) delete c.agent; // the lead takes no cards
  }
  const r = await app.run(POST("/api/board/save", { board, commit: true, message: isLead ? `board: ${a.name} stops leading` : `board: ${a.name} leads the class` }));
  if (r && r.ok === false) toast(r.errors.map((e) => e.msg).join(" "), { kind: "error" });
  else if (r) toast(isLead ? `${a.name} no longer leads.` : `${a.name} is the lead now.`, { kind: "ok" });
}
async function removeAgent(app, a) {
  const ok = await confirmDialog(`Remove ${a.name} from the list?`,
    `${a.name} will be refused the next time it calls the classroom.${a.holding.length ? ` It holds card ${list(a.holding)}: give the card to another agent first, or it waits for ${a.name}.` : ""} Its desk folder stays on your disk.`, { ok: "Remove", danger: true });
  if (ok) saveAgents(app, (ag) => { delete ag[a.name]; }, `Removed ${a.name} from the list.`);
}

// ------------------------------------------------------------------ adding an agent
function renderAdd(app) {
  const name = h("input", { class: "input mono", id: "add-name", autocomplete: "off", spellcheck: false, placeholder: "claude", "aria-describedby": "add-help add-err" });
  const tool = h("select", { class: "input", id: "add-tool" }, TOOLS.map((t) => h("option", { value: t.id }, t.label)));
  const err = h("p", { class: "field-error", id: "add-err", role: "alert" });
  V.suggest = h("div", { class: "suggest" });
  V.addName = name;
  const submit = h("button", { class: "btn primary", type: "submit" }, "Add the agent and set up its desk");
  replace(V.add,
    h("h2", { id: "add-h" }, "Add an agent"),
    h("p", { id: "add-help", class: "hint" }, "Any name works. Every agent takes any ready card and wears that card's badge while it works; one badge is worn by one agent at a time. To keep an agent to some badges, set them in the editor (Agents)."),
    h("form", { class: "add-form", onsubmit: async (e) => {
      e.preventDefault();
      const n = name.value.trim().toLowerCase(), S = app.S;
      const problem = !n ? "Write a name." : !NAME_RE.test(n) ? "Use lowercase letters, digits, - and _." : RESERVED.includes(n) ? `"${n}" is reserved.` : S.agents.some((a) => a.name === n && a.listed !== false) ? `${n} is already here.` : "";
      err.textContent = problem;
      if (problem) { name.focus(); return; }
      submit.disabled = true;
      const ok = await saveAgents(app, (ag) => { ag[n] = { tool: tool.value }; }, `Added ${n}.`);
      if (ok) { name.value = ""; await setUpDesk(app, n); }
      submit.disabled = false;
    } },
      h("label", { class: "field" }, h("span", { class: "field-label" }, "Name"), name),
      h("label", { class: "field" }, h("span", { class: "field-label" }, "Tool"), tool),
      submit),
    V.suggest, err);
}
function refreshAddHints(app) {
  const S = app.S, taken = new Set(S.agents.map((a) => a.name));
  const free = (b) => { if (!taken.has(b)) return b; for (let i = 2; i < 50; i++) if (!taken.has(`${b}-${i}`)) return `${b}-${i}`; return null; };
  const ideas = ["claude", "cursor", "agy"].map(free).filter(Boolean);
  V.addName.placeholder = ideas[0] || "name";
  replace(V.suggest, ideas.length ? [h("span", { class: "muted" }, "Free names: "), ideas.map((n) => h("button", { type: "button", class: "chip pick", onclick: () => { V.addName.value = n; V.addName.focus(); const t = { claude: "claude-code", cursor: "cursor", agy: "antigravity" }[n.replace(/-\d+$/, "")]; if (t) document.getElementById("add-tool").value = t; } }, h("span", { class: "chip-dot" }), n))] : null);
}

// ------------------------------------------------------------------ how to connect each tool
async function connectDialog(app, a) {
  let cfg;
  try { cfg = await GET(`/api/connect?name=${encodeURIComponent(a.name)}`); } catch (e) { return fail(e); }
  const win = app.S.win;
  const first = app.S.lead?.name === a.name
    ? `You are ${a.name}, the LEAD of a TRS Classroom: you plan the board and watch the class, and take no cards. Call the classroom tool whoami, then lead with wait_seconds 1800, again and again. Plan with the plan tool. Follow the rules in AGENTS.md.`
    : `You are ${a.name} in a TRS Classroom. Call the classroom tool whoami, then take, and follow the rules in AGENTS.md.`;
  const json = (o) => JSON.stringify(o, null, 2);
  const step = (n, ...kids) => h("li", { class: "step" }, h("span", { class: "step-n", "aria-hidden": "true" }, String(n)), h("div", {}, ...kids));
  const panes = {
    "claude-code": () => h("ol", { class: "steps" },
      step(1, h("p", {}, "Open a terminal in the desk folder."), codeBlock(`cd "${cfg.desk}"`)),
      step(2, h("p", {}, "Start Claude Code."), codeBlock(win ? "claude.cmd" : "claude"),
        h("p", { class: "hint" }, "The desk already has .mcp.json, so Claude Code offers the classroom server. Approve it when asked; /mcp shows whether it is connected.")),
      step(3, h("p", {}, "Paste a first message."), codeBlock(first, { cls: "wrap" })),
      step(4, h("p", {}, "If the server does not appear, add it with one command from inside the desk folder:"), codeBlock(cfg.claude.command))),
    cursor: () => h("ol", { class: "steps" },
      step(1, h("p", {}, "In Cursor, choose File, Open Folder, and open the desk folder."), codeBlock(cfg.desk)),
      step(2, h("p", {}, "Cursor reads .cursor/mcp.json from the desk. In Cursor Settings, MCP, make sure classroom is turned on.")),
      step(3, h("p", {}, "In Agent mode, paste a first message."), codeBlock(first, { cls: "wrap" })),
      step(4, h("p", {}, "If classroom is missing, put this in the desk's .cursor/mcp.json:"), codeBlock(json(cfg.cursor.json)))),
    antigravity: () => h("ol", { class: "steps" },
      step(1, h("p", {}, "In Antigravity, open the desk folder."), codeBlock(cfg.desk)),
      step(2, h("p", {}, "The desk already has .agents/mcp_config.json, Antigravity's settings for this folder, with a long timeout for waiting. In the agent panel's menu (MCP Servers), make sure classroom is on. If it is missing, put this in that file:"), codeBlock(json(cfg.antigravity.json))),
      step(3, h("p", {}, "Paste a first message in the agent chat."), codeBlock(first, { cls: "wrap" }))),
    other: () => h("ol", { class: "steps" },
      step(1, h("p", {}, "Any tool that runs a local (stdio) MCP server works. Give it this command:"), codeBlock(cfg.other.command)),
      step(2, h("p", {}, "Or as JSON:"), codeBlock(json(cfg.other.json))),
      step(3, h("p", {}, app.S.lead?.name === a.name ? "Tools without MCP can run the same commands in a terminal, inside the desk: node class.mjs lead --wait 9, plan, plan apply and mail. The rules are in AGENTS.md." : "Tools without MCP can run the same commands in a terminal, inside the desk: node class.mjs take, done, refresh and mail. The rules are in AGENTS.md."))),
  };
  let current = a.tool && panes[a.tool] ? a.tool : "claude-code";
  const pane = h("div", { class: "connect-pane", role: "tabpanel" });
  const tabs = h("div", { class: "tabs", role: "tablist", "aria-label": "Tool" });
  const draw = () => {
    replace(tabs, TOOLS.map((t) => h("button", { type: "button", role: "tab", class: "tab", "aria-selected": String(t.id === current), onclick: () => { current = t.id; draw(); } }, t.label)));
    replace(pane, panes[current]());
  };
  draw();
  dialog({ title: `Connect ${a.name}`, wide: true, body: h("div", {},
    !a.desk.exists ? h("div", { class: "note red" }, icon("alert", { size: 16 }), h("p", {}, "This agent has no desk yet. Close this and press Set up the desk first.")) : null,
    h("div", { class: "note glue" }, icon("plug", { size: 16 }), h("div", {},
      h("p", {}, h("strong", {}, "The simple way: "), "open this folder in any tool (Claude Code, Cursor, Antigravity…) and type ", h("code", {}, "connect"), " (or ", h("strong", { lang: "ar", dir: "rtl" }, "اتصل"), "). The agent reads the rules, sets itself up and shows as connected here."),
      h("div", { class: "path-row" }, h("code", { dir: "ltr" }, a.desk.path), copyButton(a.desk.path, "Copy")))),
    h("details", {}, h("summary", {}, "Details for each tool (the classroom tools over MCP: optional)"),
      h("p", { class: "hint" }, "Open the tool on the agent's desk folder, never on your project folder."), tabs, pane)),
    actions: [{ label: "Close", kind: "primary", onClick: (c) => c() }] });
}

// ------------------------------------------------------------------ outside agents (A2A)
const STATE = { TASK_STATE_SUBMITTED: "received", TASK_STATE_WORKING: "working", TASK_STATE_INPUT_REQUIRED: "asked back", TASK_STATE_COMPLETED: "done", TASK_STATE_CANCELED: "canceled", TASK_STATE_REJECTED: "declined", TASK_STATE_FAILED: "failed" };
function renderA2A(app) {
  if (!V?.a2a) return;
  const A = app.S.a2a || { running: false, keys: [], peers: [], tasks: [] }, busy = app.ui.desks.busy.a2a;
  const keyName = h("input", { class: "input small mono", placeholder: "gemini", spellcheck: false, "aria-label": "Name of the outside agent that may call in" });
  const peerName = h("input", { class: "input small mono", placeholder: "reviewer", spellcheck: false, "aria-label": "Name your agents will use for it" });
  const peerUrl = h("input", { class: "input small mono", placeholder: "http://127.0.0.1:9999", spellcheck: false, "aria-label": "Its URL (where its agent card is)" });
  const peerKey = h("input", { class: "input small mono", placeholder: "key (if it asks for one)", spellcheck: false, "aria-label": "Its key, if it needs one" });
  const start = async () => { app.ui.desks.busy.a2a = true; renderA2A(app); await app.run(POST("/api/a2a/start", {}), { ok: (r) => `A2A is on at ${r.url}` }); delete app.ui.desks.busy.a2a; renderA2A(app); };
  const stop = async () => { app.ui.desks.busy.a2a = true; renderA2A(app); await app.run(POST("/api/a2a/stop", {}), { ok: "A2A is off." }); delete app.ui.desks.busy.a2a; renderA2A(app); };
  const showKey = async (name) => {
    let r; try { r = await POST("/api/a2a/key", { name }); } catch (e) { return fail(e); }
    const url = A.url || r.url;
    dialog({ title: `Let ${name} call your class`, wide: true, body: h("div", {},
      h("p", {}, `Give ${name} these. Work requests go to the class; a question for one agent goes to that agent.`),
      h("p", { class: "field-label" }, "The class (requests for work)"), codeBlock(`${url}/`),
      h("p", { class: "field-label" }, "One agent"), codeBlock(`${url}/agents/<name>/`),
      h("p", { class: "field-label" }, "Its key, sent as a header"), codeBlock(`Authorization: Bearer ${r.key}`),
      h("p", { class: "hint" }, `A2A clients find the rest in the agent card: ${url}/.well-known/agent-card.json. ${A.running ? "" : "Turn A2A on first: the server is off."}`)),
      actions: [{ label: "Close", kind: "primary", onClick: (c) => c() }] });
  };
  const addKey = async () => { const n = keyName.value.trim().toLowerCase(); if (!NAME_RE.test(n)) return toast("Use lowercase letters, digits, - and _.", { kind: "error" }); await showKey(n); };
  const removeKey = async (n) => { if (await confirmDialog(`Stop ${n} from calling in?`, `Its key stops working at once. Tasks it already sent stay.`, { ok: "Remove", danger: true })) app.run(POST("/api/a2a/key", { name: n, remove: true }), { ok: `${n} can no longer call in.` }); };
  const addPeer = async () => {
    const n = peerName.value.trim().toLowerCase(), u = peerUrl.value.trim();
    if (!NAME_RE.test(n)) return toast("Give it a name: lowercase letters, digits, - and _.", { kind: "error" });
    if (!/^https?:\/\//i.test(u)) return toast("The URL starts with http:// or https://", { kind: "error" });
    const r = await app.run(POST("/api/a2a/peer", { name: n, url: u, key: peerKey.value.trim() || undefined }));
    if (r?.output) toast(r.output.split("\n").slice(-1)[0], { kind: "ok", timeout: 7000 });
  };
  const removePeer = async (n) => { if (await confirmDialog(`Forget ${n}?`, "Your agents can no longer mail it.", { ok: "Forget", danger: true })) app.run(POST("/api/a2a/peer", { name: n, remove: true }), { ok: `Your agents can no longer mail ${n}.` }); };
  replace(V.a2a,
    h("header", { class: "a2a-head" },
      h("h2", { id: "a2a-h" }, icon("globe", { size: 18 }), " Outside agents (A2A)"),
      h("span", { class: ["lamp", A.running ? "on" : "off"] }, h("span", { class: "lamp-dot", "aria-hidden": "true" }), A.running ? `On at ${A.url}` : "Off"),
      A.running ? h("button", { type: "button", class: "btn ghost small", disabled: busy, onclick: stop }, "Turn off") : h("button", { type: "button", class: "btn primary small", disabled: busy || app.S.project.protocol.outdated, onclick: start }, busy ? "Starting…" : "Turn on")),
    h("p", { class: "hint" }, "Your class speaks A2A, the open protocol agents use to talk to each other. Outside agents (Gemini CLI, ADK agents, another classroom) can ask for work: ",
      app.S.lead ? `${app.S.lead.name}, the lead, turns it into cards` : "you turn it into cards", ", and the request is done when the cards are glued. They can also write to one agent, and your agents can mail outside agents: answers come back to their mail. It listens on this computer only, and every caller needs a key."),
    h("div", { class: "a2a-cols" },
      h("div", {},
        h("h3", {}, "May call in"),
        A.keys.length ? h("ul", { class: "a2a-list" }, A.keys.map((n) => h("li", {}, h("code", {}, n),
          h("button", { type: "button", class: "btn ghost small", onclick: () => showKey(n) }, "Key and addresses"),
          h("button", { type: "button", class: "icon-btn small", "aria-label": `Remove ${n}`, onclick: () => removeKey(n) }, icon("trash", { size: 14 }))))) : h("p", { class: "muted" }, "Nobody yet."),
        h("div", { class: "strlist-add" }, keyName, h("button", { type: "button", class: "btn ghost small", onclick: addKey }, icon("plus", { size: 14 }), "Let it in"))),
      h("div", {},
        h("h3", {}, "Your agents may mail"),
        A.peers.length ? h("ul", { class: "a2a-list" }, A.peers.map((p) => h("li", {}, h("code", {}, p.name), h("span", { class: "muted mono", dir: "ltr" }, p.url),
          h("button", { type: "button", class: "icon-btn small", "aria-label": `Forget ${p.name}`, onclick: () => removePeer(p.name) }, icon("trash", { size: 14 }))))) : h("p", { class: "muted" }, "Nobody yet."),
        h("div", { class: "strlist-add wrap" }, peerName, peerUrl, peerKey, h("button", { type: "button", class: "btn ghost small", onclick: addPeer }, icon("plus", { size: 14 }), "Add")))),
    A.tasks.length ? h("div", { class: "a2a-tasks" },
      h("h3", {}, "From outside"),
      h("table", { class: "table" },
        h("thead", {}, h("tr", {}, ["What", "From", "To", "State", "Cards"].map((t) => h("th", { scope: "col" }, t)))),
        h("tbody", {}, A.tasks.map((t) => h("tr", {},
          h("td", {}, h("span", { class: "a2a-kind" }, t.kind === "request" ? "Request" : "Message"), " ", h("span", { title: t.text }, t.text.length > 90 ? t.text.slice(0, 89) + "…" : t.text)),
          h("td", {}, h("code", {}, t.from)), h("td", {}, h("code", {}, t.to)),
          h("td", {}, h("span", { class: ["a2a-state", `s-${(STATE[t.state] || "x").replace(" ", "-")}`] }, STATE[t.state] || t.state)),
          h("td", {}, t.cards.length ? t.cards.flatMap((id, i) => [i ? ", " : "", h("button", { type: "button", class: "link", onclick: () => app.openCard(id) }, id)]) : h("span", { class: "muted" }, "—"))))))) : null);
}
