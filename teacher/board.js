// The Board page: what needs you, then the chalkboard with every card in its lane, and the ledge with the glue stick.
import { h, icon, replace, POST, toast, ago, dur, plural, shortSha, badgeColor, copy, reducedMotion } from "./lib.js";
import { LANES, laneOf, statusLine, STATUS_WORDS, needsYou, folderAdvice, reasonSummary } from "./model.js";

let V = null; // this page's elements and memory

export function mount(root, app) {
  V = { root, needsSig: "", boardSig: "", showAllGlued: false };
  V.summary = h("div", { class: "page-summary" });
  V.needs = h("section", { class: "needs", "aria-labelledby": "needs-h" });
  V.lanes = h("div", { class: "lanes" });
  V.ledge = h("div", { class: "ledge" });
  root.append(
    h("div", { class: "page-head" }, h("h1", {}, "Board"), V.summary),
    V.needs,
    h("div", { class: "board-frame" }, h("div", { class: "slate", role: "region", "aria-label": "Chalkboard with every card" }, V.lanes), V.ledge));
  update(app, null);
}
export function unmount() { V = null; }

export function update(app, prev) {
  if (!V || !app.S?.ok) return;
  const S = app.S;
  renderSummary(S);
  const items = needsYou(S);
  const nsig = JSON.stringify(items);
  if (nsig !== V.needsSig) { V.needsSig = nsig; renderNeeds(app, items); }
  const bsig = JSON.stringify([S.cards, S.agents.map((a) => [a.name, a.listed, a.connection.state]), S.glue.held, S.tray, V.showAllGlued, S.board?.badge_info, Object.keys(S.board?.roles || {})]);
  if (bsig !== V.boardSig) { V.boardSig = bsig; renderLanes(app); flashLanded(S, prev); }
  renderLedge(app);
}

function renderSummary(S) {
  const total = S.cards.filter((c) => !c.cancelled).length, done = S.cards.filter((c) => c.status === "landed").length;
  const pct = total ? Math.round((done / total) * 100) : 0;
  replace(V.summary,
    h("p", {}, total ? `${done} of ${plural(total, "card")} glued into ${S.project.main}${S.lead ? ` · ${S.lead.name} leads${S.lead.closed ? ", the board is closed" : ""}` : ""}` : S.lead ? `The board has no cards yet: ${S.lead.name}, the lead, plans them once it is connected (Desks).` : "The board has no cards yet."),
    total ? h("div", { class: "meter", role: "img", "aria-label": `${pct} percent glued` }, h("span", { style: { width: `${pct}%` } })) : null,
    total && done === total && S.lead && !S.lead.closed ? h("span", { class: "row-actions" }, h("span", { class: "muted" }, "Every card is glued, but the board is open, so the agents keep waiting for more."),
      h("button", { type: "button", class: "btn primary small", onclick: async (e) => { e.currentTarget.disabled = true; const r = await POST("/api/board/close", {}).catch((err) => { toast(err.message, { kind: "error" }); return null; }); if (r) toast("The board is closed: the agents stop when nothing is left for them.", { kind: "ok" }); } }, icon("check", { size: 14 }), "Close the board")) : null,
    total && done === total && (!S.lead || S.lead.closed) ? h("button", { type: "button", class: "btn primary small finish-btn", onclick: () => window.__teacher?.leave?.() }, icon("check", { size: 14 }), "Project done: finish and leave") : null);
}

// ------------------------------------------------------------------ needs you
function renderNeeds(app, items) {
  if (!items.length) {
    V.needs.className = "needs calm";
    replace(V.needs, h("h2", { id: "needs-h", class: "sr" }, "Needs you"), h("p", { class: "calm-line" }, icon("check", { size: 16 }), "Nothing needs you right now. Cards glue themselves when their tests pass."));
    return;
  }
  V.needs.className = "needs";
  replace(V.needs,
    h("h2", { id: "needs-h" }, "Needs you", h("span", { class: "count hot" }, String(items.length))),
    h("ul", { class: "need-list" }, items.map((it) => h("li", { class: ["need", `tone-${it.tone}`], "data-key": it.key },
      h("span", { class: "need-icon" }, icon(it.icon, { size: 18, fill: it.icon === "star" })),
      h("div", { class: "need-text" }, h("p", {}, it.text), it.sub ? h("p", { class: "need-sub" }, it.sub) : null),
      h("div", { class: "need-actions" }, needActions(app, it))))));
}
function needActions(app, it) {
  const b = (label, onclick, kind = "ghost") => h("button", { type: "button", class: ["btn", kind, "small"], onclick }, label);
  const busy = (fn) => async (e) => { e.currentTarget.disabled = true; await fn(); };
  switch (it.kind) {
    case "board": return h("a", { class: "btn primary small", href: "#/editor" }, "Open the editor");
    case "branch": return b("Copy the command", () => copy(`git switch ${app.S.project.main}`));
    case "gold": return [b("Look at the changes", () => app.openCard(it.card)), b("Approve and glue", busy(() => app.run(POST("/api/ok", { card: it.card }))), "primary")];
    case "folder": return [b("Open the card", () => app.openCard(it.card)), b("Glue now", busy(() => app.run(POST("/api/glue"))), "primary")];
    case "setup": {
      const cmd = /Run this in your project folder:\s*(.+)$/.exec(it.text)?.[1]?.trim();
      return [cmd ? b("Copy the command", () => copy(cmd)) : null, b("Done, mark as read", busy(() => app.run(POST("/api/mail/read", { file: it.file }), { quiet: true })))];
    }
    case "mail": return h("a", { class: "btn ghost small", href: "#/activity/mail" }, "Read your mail");
    case "exam": return app.S.lead ? h("a", { class: "btn ghost small", href: "#/desks" }, "Go to the desks") : b("Open the card", () => app.openCard(it.card));
    case "sleepy": return b("Give the card", () => app.openCard(it.card));
    case "stale": return b("Glue now", busy(() => app.run(POST("/api/glue"))), "primary");
    default: return null;
  }
}

// ------------------------------------------------------------------ the chalkboard
const EMPTY = { todo: "No cards wait to start.", agents: "No agent holds a card.", tray: "The tray is empty.", you: "Nothing waits for you.", glued: "Nothing glued yet." };
const GLUED_SHOWN = 8;
function renderLanes(app) {
  const S = app.S;
  replace(V.lanes, LANES.map((l) => {
    let cards = S.cards.filter((c) => laneOf(c) === l.id);
    if (l.id === "glued") cards.sort((a, b) => String(b.landedAt || "").localeCompare(String(a.landedAt || "")));
    if (l.id === "todo") cards.sort((a, b) => (a.status === "cancelled") - (b.status === "cancelled") || (a.status === "sleeping") - (b.status === "sleeping") || a.index - b.index);
    const hidden = l.id === "glued" && !V.showAllGlued ? Math.max(0, cards.length - GLUED_SHOWN) : 0;
    const shown = hidden ? cards.slice(0, GLUED_SHOWN) : cards;
    return h("section", { class: ["lane", `lane-${l.id}`], "aria-labelledby": `lane-${l.id}` },
      h("h2", { class: "lane-head", id: `lane-${l.id}` }, h("span", {}, l.title), h("span", { class: "lane-count", "aria-label": `, ${plural(cards.length, "card")}` }, String(cards.length))),
      h("div", { class: "lane-body" },
        shown.length ? shown.map((c) => cardEl(app, c)) : h("p", { class: "lane-empty" }, EMPTY[l.id]),
        hidden ? h("button", { type: "button", class: "lane-more", onclick: () => { V.showAllGlued = true; V.boardSig = ""; update(app, null); } }, `Show ${hidden} more`) : null,
        l.id === "glued" && V.showAllGlued && cards.length > GLUED_SHOWN ? h("button", { type: "button", class: "lane-more", onclick: () => { V.showAllGlued = false; V.boardSig = ""; update(app, null); } }, "Show fewer") : null));
  }));
}
function cardEl(app, c) {
  const S = app.S, color = badgeColor(S.board, c.role);
  return h("button", { type: "button", class: ["icard", `st-${c.status}`, c.gold && "is-gold"], style: { "--badge": color }, "data-card": c.id, "data-key": `card-${c.id}`, onclick: () => app.openCard(c.id) },
    h("span", { class: "icard-top" },
      h("span", { class: "icard-id" }, h("span", { class: "sr" }, "Card "), c.id),
      h("span", { class: "chip small", style: { "--chip": color } }, h("span", { class: "chip-dot" }), c.role),
      c.stage ? h("span", { class: "icard-stage", title: `Stage ${c.stage}` }, `S${c.stage}`) : null,
      c.task ? h("span", { class: "icard-a2a", title: `Asked for by an outside agent (A2A request ${c.task.join(", ")})` }, icon("globe", { size: 13 }), h("span", { class: "sr" }, ", asked for over A2A")) : null,
      c.gold ? h("span", { class: "icard-star", title: "Gold card: it needs your approval" }, icon("star", { size: 16, fill: true }), h("span", { class: "sr" }, ", gold card")) : null),
    h("span", { class: "icard-do" }, c.do || "No description yet"),
    c.status === "returned" && c.reason ? h("span", { class: "icard-note red" }, reasonSummary(c.reason)) : null,
    c.status === "folder-wait" ? h("span", { class: "icard-note gold" }, folderAdvice(c, S)) : null,
    h("span", { class: "icard-foot" },
      c.holder && c.status !== "landed" ? h("span", { class: "who" }, icon("user", { size: 13 }), c.holder) : null,
      h("span", { class: "st" }, c.status === "landed" ? icon("check", { size: 13 }) : null, statusLine(c, S, { short: true })),
      h("span", { class: "sr" }, `. ${STATUS_WORDS[c.status] || ""}`)));
}
function flashLanded(S, prev) {
  if (!prev?.ok || reducedMotion()) return;
  for (const c of S.cards) {
    const was = prev.cards.find((p) => p.id === c.id);
    if (c.status === "landed" && was && was.status !== "landed") {
      const el = V.lanes.querySelector(`[data-card="${CSS.escape(c.id)}"]`);
      if (el) { el.classList.add("landed-now"); setTimeout(() => el.classList.remove("landed-now"), 1700); }
    }
  }
}

// ------------------------------------------------------------------ the ledge under the board
function renderLedge(app) {
  const S = app.S, g = S.glue;
  const waiting = S.cards.filter((c) => c.status === "tray" || c.status === "folder-wait").length;
  const stick = !g.held ? "The glue stick is free" : g.stale ? `The glue stick went silent ${dur(g.ageSec / 60)} ago` : `The glue stick is in use (ticked ${g.ageSec} s ago)`;
  replace(V.ledge,
    h("span", { class: ["ledge-item", g.held && !g.stale && "busy"] }, h("span", { class: "glue-stick", "aria-hidden": "true" }), stick),
    h("span", { class: "ledge-item" }, `${plural(S.cards.filter((c) => c.status === "tray").length, "card")} in the tray`),
    S.project.head ? h("span", { class: "ledge-item main-head", title: S.project.head.subject }, icon("branch", { size: 14 }), `${S.project.main} is at `, h("code", {}, S.project.head.short), ` ${ago(S.project.head.when)}`) : null,
    waiting && !g.held ? h("button", { type: "button", class: "btn chalk small", onclick: async (e) => { e.currentTarget.disabled = true; await app.run(POST("/api/glue")); } }, "Glue now") : null);
}
