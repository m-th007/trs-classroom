// The card drawer: one card with its actions, its changes (diff) and its history. Opened from the board, the map and the activity page.
import { h, icon, replace, clear, GET, POST, toast, fail, dialog, ago, stamp, clock, dur, list, plural, shortSha, badgeColor, copyButton, minsSince } from "./lib.js";
import { cardById, statusLine, STATUS_WORDS, folderAdvice, agentsWearing, sentence, eventTone } from "./model.js";
import { composeMail } from "./activity.js";

let D = null; // { id, el, parts, diffKey, diff, opener, liveTimer }

export function open(app, id) {
  const opener = document.activeElement;
  if (D) { D.id = String(id); D.diffKey = null; D.diff = null; D.sendBack = false; render(app, true); D.el.querySelector(".drawer-close")?.focus(); return; }
  const root = document.getElementById("drawer-root");
  const el = h("aside", { class: "drawer", role: "dialog", "aria-modal": "false", "aria-labelledby": "drawer-title", tabindex: "-1" });
  const scrim = h("div", { class: "drawer-scrim", onclick: () => close() });
  clear(root).append(scrim, el);
  D = { id: String(id), el, opener, diffKey: null, diff: null, sendBack: false };
  document.addEventListener("keydown", onKey);
  render(app, true);
  requestAnimationFrame(() => { el.classList.add("in"); el.querySelector(".drawer-close")?.focus(); });
  D.liveTimer = setInterval(() => { const c = cardById(app.S, D?.id); if (c?.status === "doing" && document.visibilityState === "visible") loadDiff(app, true); }, 15000);
}
export function close() {
  if (!D) return;
  const { el, opener, liveTimer } = D;
  clearInterval(liveTimer);
  D = null;
  document.removeEventListener("keydown", onKey);
  el.classList.remove("in");
  setTimeout(() => clear(document.getElementById("drawer-root")), 160);
  if (opener && document.contains(opener)) opener.focus({ preventScroll: true });
}
function onKey(e) { if (e.key === "Escape" && !document.querySelector("dialog[open]")) { e.preventDefault(); close(); } }
export const isOpen = () => !!D;

export function update(app, prev, opts = {}) {
  if (!D) return;
  if (!app.S?.ok) return close();
  const c = cardById(app.S, D.id), p = prev?.ok ? cardById(prev, D.id) : null;
  if (!opts.tick && JSON.stringify(c) === JSON.stringify(p) && app.S.log.length === prev?.log?.length && JSON.stringify(app.S.agents) === JSON.stringify(prev?.agents)) return;
  render(app, false);
}

function render(app, fresh) {
  const S = app.S, c = cardById(S, D.id);
  if (!c) { replace(D.el, head(app, null), h("div", { class: "drawer-body" }, h("p", { class: "empty" }, `Card ${D.id} is no longer on the board.`))); return; }
  const color = badgeColor(S.board, c.role);
  D.el.style.setProperty("--badge", color);
  const scrollTop = D.el.querySelector(".drawer-body")?.scrollTop || 0;
  const body = h("div", { class: "drawer-body" },
    h("div", { class: ["d-status", `st-${c.status}`] }, h("span", { class: "pill" }, c.noExam && c.status === "ready" ? "Waits for its exam" : c.red ? "Not to blame" : STATUS_WORDS[c.status] || c.status), statusLine(c, S) !== STATUS_WORDS[c.status] && !(c.noExam && c.status === "ready") ? h("span", { class: "d-line" }, statusLine(c, S)) : null),
    h("p", { class: "d-task" }, c.do || h("em", {}, "This card has no description yet.")),
    actions(app, c),
    c.status === "gold-wait" ? null : examView(app, c), // while the card waits for you, it is part of the decision above
    facts(app, c),
    D.diffSection ||= h("section", { class: "d-changes", "aria-labelledby": "d-changes-h" }),
    history(app, c));
  replace(D.el, head(app, c), body);
  body.scrollTop = scrollTop;
  const key = `${c.status}:${c.rev}:${c.sha || ""}:${c.landed || ""}:${c.holder || ""}`;
  if (fresh || key !== D.diffKey) { D.diffKey = key; loadDiff(app, false); }
}

function head(app, c) {
  return h("header", { class: "drawer-head" },
    h("div", { class: "drawer-title" },
      h("h2", { id: "drawer-title" }, c ? `Card ${c.id}` : "Card"),
      c ? h("span", { class: "chip", style: { "--chip": badgeColor(app.S.board, c.role) } }, h("span", { class: "chip-dot" }), c.role) : null,
      c?.gold ? h("span", { class: "gold-mark", title: "Gold card: it waits for your approval before it is glued" }, icon("star", { size: 16, fill: true }), "Gold") : null),
    h("button", { type: "button", class: "icon-btn drawer-close", "aria-label": "Close the card", onclick: close }, icon("x")));
}

// ------------------------------------------------------------------ the exam: what the machine checked, and the page it saw
function examView(app, c) {
  if (!c.exam && !(c.noExam && c.status === "sleeping")) return null; // a ready card without an exam says so in its actions
  if (c.noExam) return h("section", { class: "d-exam" }, h("h3", {}, "Exam"), h("p", { class: "hint" }, `None yet, so nobody can take this card. ${app.S.lead ? `${app.S.lead.name}, the lead, writes` : "You write"} .exams/${c.id}.mjs before the work starts: without the card it must fail, with the card it must pass.`));
  const failed = c.status === "returned" || c.status === "lead-wait" ? /^The exam of this card fails/.test(c.reason || "") : false;
  const [tone, mark, words] = c.status === "gold-wait" && /could not judge/.test(c.look || "") ? ["gold", "eye", "This computer could not run it, so you judge."]
    : c.status === "gold-wait" && c.look ? ["gold", "eye", "It passed, but it passes without this card too."]
    : c.status === "gold-wait" ? ["glue", "check", "The machine tried it on the result: it passed. Without this card it fails."]
    : c.status === "landed" ? ["glue", "check", "It passed, and it is tried again with every later card."]
    : failed ? ["red", "x", "It failed: the reason is above."]
    : c.status === "returned" && /^Your card breaks something/.test(c.reason || "") ? ["glue", "check", "This card's own exam passed. It broke the exam of another card: the reason is above."]
    : ["tray", "folder-wait"].includes(c.status) ? ["ink", "dot", "The glue tries it before the card reaches main."] : ["ink", "dot", "It fails now. The card is glued only when it passes."];
  const pic = h("div", { class: "exam-pic", hidden: true }), code = h("pre", { class: "exam-code", dir: "ltr" }, "Loading…");
  const key = `${c.id}:${c.shot || ""}:${c.exam}`;
  const show = (d) => {
    code.textContent = d.text || "The exam is no longer there.";
    if (!d.shot || !["gold-wait", "landed", "returned", "lead-wait"].includes(c.status)) return;
    const img = () => h("img", { src: d.shot, alt: `The page at the end of the exam of card ${c.id}`, loading: "lazy" });
    replace(pic, h("button", { type: "button", class: "exam-shot", title: "See it larger", onclick: () => dialog({ title: `Card ${c.id}: the page at the end of its exam`, wide: true, body: img() }) }, img()), h("p", { class: "hint" }, "The page at the end of the exam"));
    pic.hidden = false;
  };
  if (D.exam?.key === key) show(D.exam.data);
  else GET(`/api/exam?card=${encodeURIComponent(c.id)}`).then((data) => { if (!D || D.id !== c.id) return; D.exam = { key, data }; show(data); }).catch((e) => { code.textContent = e.message; });
  return h("section", { class: ["d-exam", `tone-${tone}`] },
    h("h3", {}, "Exam"),
    h("p", { class: "exam-says" }, icon(mark, { size: 18 }), h("span", { dir: "auto" }, c.exam)),
    h("p", { class: "hint" }, words), pic,
    h("details", { "data-key": "exam-code", open: !!D.examOpen, ontoggle: (e) => { if (D) D.examOpen = e.currentTarget.open; } }, h("summary", {}, "How the machine checks it"), code));
}
function sendBack(app, c) { // the button, and the row that asks what must change
  const reason = h("textarea", { class: "input", rows: 3, placeholder: "What must change? The agent reads this.", "aria-label": "What must change", "data-key": "send-back" });
  const row = h("div", { class: "send-back", hidden: !D.sendBack },
    reason,
    h("div", { class: "row-actions" },
      h("button", { type: "button", class: "btn ghost small", onclick: () => { D.sendBack = false; row.hidden = true; } }, "Cancel"),
      h("button", { type: "button", class: "btn danger small", onclick: async (e) => {
        const why = reason.value.trim(), btn = e.currentTarget;
        if (!why) { reason.focus(); toast("Write what must change first.", { kind: "error" }); return; }
        btn.disabled = true;
        const r = await app.run(POST("/api/no", { card: c.id, reason: why }), { ok: `Card ${c.id} went back to ${c.holder}.` });
        if (!r) btn.disabled = false; else D && (D.sendBack = false);
      } }, "Send back")));
  return { row, button: h("button", { type: "button", class: "btn ghost", onclick: () => { D.sendBack = true; row.hidden = false; reason.focus(); } }, icon("back", { size: 16 }), "Send back") };
}

// ------------------------------------------------------------------ what you can do with the card now
function actions(app, c) {
  const S = app.S, box = h("section", { class: "d-actions", "aria-label": "Actions" });
  const editLink = h("a", { class: "btn ghost small", href: `#/editor/cards?card=${encodeURIComponent(c.id)}`, onclick: () => close() }, "Edit in the editor");
  if (c.status === "gold-wait") {
    const back = sendBack(app, c);
    box.append(...[
      c.look ? h("div", { class: "note gold" }, icon("eye", { size: 16 }), h("p", {}, h("strong", {}, "Why a person must look: "), `${c.look}.`)) : h("p", {}, "The tests pass on the latest main. Look at the result, then decide."),
      examView(app, c),
      h("div", { class: c.try ? "note glue" : "note gold" }, icon(c.try ? "eye" : "alert", { size: 16 }), h("p", {}, c.try
        ? [h("strong", {}, "Try it yourself first: "), c.try]
        : [h("strong", {}, "Try it the way a person will use it before you approve "), "(open the page, run the app…): passing tests do not show that.", c.gold ? " Next time give gold cards a \"How you try it\" line in the editor." : ""])),
      h("div", { class: "row-actions" },
        h("button", { type: "button", class: "btn primary", onclick: async (e) => { e.currentTarget.disabled = true; await app.run(POST("/api/ok", { card: c.id })); } }, icon("check", { size: 16 }), "Approve and glue"),
        back.button),
      back.row].filter(Boolean));
  } else if (c.status === "folder-wait") {
    const back = c.red ? sendBack(app, c) : null; // the card that was meant to repair main can go back to its agent
    box.append(...[h("p", {}, folderAdvice(c, S)), h("div", { class: "row-actions" }, glueButton(app), back?.button, editLink), back?.row].filter(Boolean));
  } else if (c.status === "tray") {
    box.append(h("p", {}, S.glue.held ? "The glue is working through the tray. It merges each card with the latest main and runs the tests." : "The card waits for the glue. If nothing happens, start it yourself."),
      h("div", { class: "row-actions" }, S.glue.held ? null : glueButton(app), editLink));
  } else if (c.status === "doing" || c.status === "returned") {
    const others = agentsWearing(S, c.role).filter((a) => a.name !== c.holder);
    const sel = h("select", { class: "input", "aria-label": "Give the card to" }, others.map((a) => h("option", { value: a.name }, `${a.name}${a.connection.state === "online" || a.connection.state === "waiting" ? " (connected)" : ""}`)));
    box.append(...[ // Element.append would print a null as the word "null"
      c.status === "returned" && c.reason ? whyBack(c.reason) : null,
      h("div", { class: "give" },
        others.length ? [h("label", { class: "field inline" }, h("span", { class: "field-label" }, "Give it to"), sel),
          h("button", { type: "button", class: "btn ghost", onclick: async (e) => {
            e.currentTarget.disabled = true;
            await app.run(POST("/api/give", { card: c.id, to: sel.value }), { ok: `Card ${c.id} moved to ${sel.value} with all of its work.` });
          } }, "Give the card")]
          : h("p", { class: "hint" }, `No other agent may take ${c.role} cards. Add an agent on the Desks page, or let one take ${c.role} cards in the editor (Agents).`)),
      h("div", { class: "row-actions" }, h("button", { type: "button", class: "btn ghost small", onclick: () => composeMail(app, c.holder, `About card ${c.id}: `) }, icon("mail", { size: 14 }), `Mail ${c.holder}`), editLink)].filter(Boolean));
  } else if (c.status === "lead-wait") {
    box.append(...[
      c.reason ? whyBack(c.reason) : null,
      h("p", {}, `Its tests failed ${c.fails || 2} times, so it is parked for ${S.board?.lead ? `the lead (${S.board.lead})` : "you"} instead of going back again. Change the card — clarify what it says, give it another badge or agent, repair its exam if the exam is what is wrong, or cancel it and add smaller cards. A changed card starts again for any free agent; the earlier work stays on a branch for it.`),
      h("div", { class: "row-actions" }, h("a", { class: "btn primary small", href: `#/editor/cards?card=${encodeURIComponent(c.id)}`, onclick: () => close() }, "Change it in the editor"),
        c.holder ? h("button", { type: "button", class: "btn ghost small", onclick: () => composeMail(app, c.holder, `About card ${c.id}: `) }, icon("mail", { size: 14 }), `Mail ${c.holder}`) : null)].filter(Boolean));
  } else if (c.status === "ready") {
    const wearers = c.agent ? agentsWearing(S, c.role).filter((a) => a.name === c.agent) : agentsWearing(S, c.role);
    box.append(h("p", {}, c.noExam ? `It has no judge yet, so nobody can take it. ${S.lead ? `${S.lead.name} is told to write its exam.` : `Write .exams/${c.id}.mjs in your project folder, then run  node class.mjs exam  there.`} Or make it gold in the editor: then you judge it yourself.` : c.badgeWorn ? `It waits for the ${c.role} badge: ${c.badgeWorn.holder} wears it for card ${c.badgeWorn.card}. One badge is worn by one agent at a time, so the two never change the same files.`
      : c.agent ? `It is kept for ${c.agent}: it goes to ${c.agent} when ${c.agent} calls take.` : wearers.length ? `The first free agent that calls take gets it: ${list(wearers.map((a) => a.name), "or")}.` : `No agent may take ${c.role} cards yet.`),
      h("div", { class: "row-actions" }, wearers.length ? null : h("a", { class: "btn primary small", href: "#/desks", onclick: () => close() }, "Add an agent"), editLink));
  } else if (c.status === "sleeping") {
    box.append(h("p", {}, "It starts by itself once these cards are glued: ", ...c.waitingFor.flatMap((x, i) => [i ? ", " : "", h("button", { type: "button", class: "link", onclick: () => app.openCard(x) }, `card ${x}`)])), h("div", { class: "row-actions" }, editLink));
  } else if (c.status === "cancelled") {
    box.append(h("p", {}, "Agents skip cancelled cards. To bring it back, untick Cancelled in the editor."), h("div", { class: "row-actions" }, editLink));
  } else if (c.status === "landed") {
    box.append(h("p", {}, `Glued into ${S.project.main} ${ago(c.landedAt)} as commit `, h("code", {}, shortSha(c.landed)), "."), h("div", { class: "row-actions" }, copyButton(c.landed || "", "Copy the commit id"), editLink));
  }
  return box;
}
function whyBack(reason) {
  const [first, ...rest] = String(reason).split("\n");
  const teacher = /^The teacher said no/.test(first);
  return h("div", { class: "red-note" }, h("strong", {}, teacher ? "You sent it back" : "Why it came back"),
    teacher ? h("p", {}, rest.join("\n").trim()) : [h("p", {}, first.replace(/:$/, "")), rest.join("\n").trim() ? h("pre", { class: "red-output" }, rest.join("\n").trim()) : null]);
}
function glueButton(app) {
  return h("button", { type: "button", class: "btn primary", onclick: async (e) => { e.currentTarget.disabled = true; await app.run(POST("/api/glue")); } }, icon("glue", { size: 16 }), "Glue now");
}

// ------------------------------------------------------------------ facts
function facts(app, c) {
  const rows = [];
  const add = (k, v) => v != null && v !== "" && rows.push(h("dt", {}, k), h("dd", {}, v));
  add("Badge", c.role);
  add("Stage", c.stage);
  add("Kept for", c.agent);
  for (const id of c.task || []) { const t = (app.S.a2a?.tasks || []).find((x) => x.id === id); add("Asked for by", t ? `${t.from} over A2A (request ${id}): “${t.text.length > 140 ? t.text.slice(0, 139) + "…" : t.text}”` : `an outside agent over A2A (request ${id})`); }
  add("Agent", c.holder);
  if (c.after.length) add("Waits for", h("span", {}, ...c.after.flatMap((x, i) => [i ? ", " : "", h("button", { type: "button", class: "link", onclick: () => app.openCard(x) }, `card ${x}`)])));
  add("Taken", c.taken ? `${stamp(c.taken)} (${ago(c.taken)})` : null);
  add("Handed in", c.handedIn ? `${stamp(c.handedIn)} (${ago(c.handedIn)})` : null);
  add("Glued", c.landedAt ? `${stamp(c.landedAt)} (${ago(c.landedAt)})` : null);
  add("Agent's note", c.note ? h("q", {}, c.note) : null);
  add("Sent back", c.returns ? plural(c.returns, "time") : null);
  if (c.status === "doing" && c.taken) add("Working for", dur(minsSince(c.taken)));
  return h("section", { class: "d-facts" }, h("dl", {}, rows));
}

// ------------------------------------------------------------------ changes
async function loadDiff(app, quiet) {
  if (!D) return;
  const id = D.id, sec = D.diffSection;
  if (!sec) return;
  if (!quiet) replace(sec, h("h3", { id: "d-changes-h" }, "Changes"), h("p", { class: "hint" }, "Loading the changes…"));
  try {
    const data = await GET(`/api/diff?card=${encodeURIComponent(id)}`);
    if (!D || D.id !== id) return;
    const sig = JSON.stringify(data.files.map((f) => [f.path, f.add, f.del, f.patch.length]));
    if (quiet && sig === D.diffSig) return;
    D.diffSig = sig;
    renderDiff(sec, data, app);
  } catch (e) { if (D && D.id === id) replace(sec, h("h3", { id: "d-changes-h" }, "Changes"), h("p", { class: "hint" }, e.message)); }
}
function renderDiff(sec, data, app) {
  const open = new Set([...sec.querySelectorAll("details[open]")].map((d) => d.dataset.path));
  const totalAdd = data.files.reduce((s, f) => s + (f.add || 0), 0), totalDel = data.files.reduce((s, f) => s + (f.del || 0), 0);
  const label = { "glued into main": "What it added to main", "handed in": "What the agent handed in", "work in progress (live from the desk)": "Work in progress, read live from the agent's desk" }[data.label] || data.label;
  replace(sec,
    h("div", { class: "d-changes-head" },
      h("h3", { id: "d-changes-h" }, "Changes"),
      data.live ? h("button", { type: "button", class: "btn ghost small", onclick: () => loadDiff(app, false) }, icon("refresh", { size: 14 }), "Refresh") : null),
    h("p", { class: "hint" }, label, data.files.length ? `: ${plural(data.files.length, "file")}, ` : ".", data.files.length ? [h("span", { class: "plus" }, `+${totalAdd}`), " ", h("span", { class: "minus" }, `−${totalDel}`)] : null),
    data.files.length ? h("div", { class: "files" }, data.files.map((f) => fileView(f, open.has(f.path) || data.files.length === 1))) : data.empty ? null : h("p", { class: "empty" }, "No changes yet."));
}
function fileView(f, isOpen) {
  const d = h("details", { class: "file", "data-path": f.path, open: isOpen },
    h("summary", {},
      h("span", { class: "file-path" }, f.path),
      f.created ? h("span", { class: "tag glue" }, f.untracked ? "New, not saved yet" : "New") : null,
      f.deleted ? h("span", { class: "tag red" }, "Deleted") : null,
      f.binary ? h("span", { class: "tag" }, "Binary") : null,
      h("span", { class: "file-count" }, f.add != null ? h("span", { class: "plus" }, `+${f.add}`) : null, " ", f.del != null ? h("span", { class: "minus" }, `−${f.del}`) : null)));
  let drawn = false;
  const draw = () => { if (drawn || !d.open) return; drawn = true; d.append(patchView(f.patch)); };
  d.addEventListener("toggle", draw);
  if (isOpen) queueMicrotask(draw);
  return d;
}
const MAX_LINES = 1500;
function patchView(patch) {
  if (!patch) return h("p", { class: "hint pad" }, "The file is new in the desk and not saved in Git yet, so there is no line-by-line view.");
  const lines = patch.split("\n");
  const start = lines.findIndex((l) => l.startsWith("@@"));
  const body = lines.slice(start < 0 ? 0 : start);
  const pre = h("pre", { class: "patch" });
  const drawLines = (from, to) => {
    const frag = document.createDocumentFragment();
    for (const l of body.slice(from, to)) {
      const cls = l.startsWith("@@") ? "hunk" : l.startsWith("+") ? "add" : l.startsWith("-") ? "del" : l.startsWith("\\") ? "meta" : "ctx";
      frag.append(h("span", { class: `ln ${cls}` }, l || " "));
    }
    pre.append(frag);
  };
  drawLines(0, MAX_LINES);
  const wrap = h("div", { class: "patch-wrap" }, pre);
  if (body.length > MAX_LINES) {
    const more = h("button", { type: "button", class: "btn ghost small", onclick: () => { drawLines(MAX_LINES, body.length); more.remove(); } }, `Show the other ${body.length - MAX_LINES} lines`);
    wrap.append(more);
  }
  return wrap;
}

// ------------------------------------------------------------------ history
function history(app, c) {
  const evs = app.S.log.filter((e) => e.card === c.id);
  return h("section", { class: "d-history", "aria-labelledby": "d-history-h" },
    h("h3", { id: "d-history-h" }, "History"),
    evs.length ? h("ol", { class: "timeline compact" }, evs.slice().reverse().map((e) => h("li", { class: `tone-${eventTone(e)}` },
      h("time", { datetime: e.ts, title: stamp(e.ts) }, clock(e.ts)), h("span", {}, sentence(e)))))
      : h("p", { class: "empty" }, "Nothing has happened to this card yet."));
}
