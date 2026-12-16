// The Activity page: everything that happened, the teacher's mailbox, and the glue console.
import { h, icon, replace, POST, toast, ago, clock, stamp, plural, dialog, dayDate } from "./lib.js";
import { sentence, EVENT_KIND, eventTone } from "./model.js";

let V = null;
const KINDS = [{ id: "work", label: "Agents' work" }, { id: "glue", label: "Glue" }, { id: "teacher", label: "You" }, { id: "mail", label: "Mail" }, { id: "lead", label: "Lead and A2A" }];

export function mount(root, app, sub) {
  app.ui.activity ||= { who: "", card: "", kinds: { work: true, glue: true, teacher: true, mail: true, lead: true }, box: "inbox" };
  app.ui.activity.kinds.lead ??= true;
  V = { root, sig: "" };
  V.tabs = h("nav", { class: "tabs page-tabs", "aria-label": "Activity views" });
  V.body = h("div", { class: "activity-body" });
  root.append(h("div", { class: "page-head" }, h("h1", {}, "Activity")), V.tabs, V.body);
  route(app, sub);
}
export function unmount() { V = null; }
export function route(app, sub) {
  if (!V) return;
  V.view = ["mail", "glue"].includes(sub) ? sub : "timeline";
  V.sig = ""; V.built = null; V.tabSig = "";
  update(app);
}
function renderTabs(app) {
  const n = app.S.mail.inbox.length, sig = `${V.view}:${n}`;
  if (sig === V.tabSig) return;
  V.tabSig = sig;
  replace(V.tabs, [["timeline", "Timeline", 0], ["mail", "Mail", n], ["glue", "Glue console", 0]].map(([id, label, count]) =>
    h("a", { class: "tab", href: id === "timeline" ? "#/activity" : `#/activity/${id}`, "aria-current": V.view === id ? "page" : null }, label, count ? h("span", { class: "count" }, String(count)) : null)));
}

export function update(app, prev, opts = {}) {
  if (!V || !app.S?.ok) return;
  const S = app.S;
  renderTabs(app);
  if (V.view === "timeline") {
    const sig = JSON.stringify([S.log.length, S.log[S.log.length - 1], (S.news || []).length, app.ui.activity.who, app.ui.activity.card, app.ui.activity.kinds, opts.tick ? Date.now() : 0]);
    if (sig !== V.sig) { V.sig = sig; timeline(app); }
  } else if (V.view === "mail") {
    const sig = JSON.stringify([S.mail, app.ui.activity.box]);
    if (sig !== V.sig) { V.sig = sig; mailbox(app); }
  } else {
    const sig = JSON.stringify([S.glueLog, S.glue, [...app.jobs.values()].map((j) => [j.id, j.state])]);
    if (sig !== V.sig) { V.sig = sig; glueConsole(app); }
  }
}

// ------------------------------------------------------------------ timeline
function timeline(app) {
  const S = app.S, f = app.ui.activity;
  if (!V.built || V.built !== "timeline") {
    V.built = "timeline";
    V.filters = h("div", { class: "filters", role: "group", "aria-label": "Filters" });
    V.list = h("div", { class: "timeline-wrap" });
    replace(V.body, V.filters, V.list);
  }
  const people = [...new Set(S.log.map((e) => e.who).filter(Boolean))].sort((a, b) => (a === "teacher") - (b === "teacher") || a.localeCompare(b));
  const cards = [...new Set(S.log.map((e) => e.card).filter(Boolean))];
  replace(V.filters,
    h("label", { class: "field inline" }, h("span", { class: "field-label" }, "Who"),
      h("select", { class: "input small", "data-key": "f-who", onchange: (e) => { f.who = e.target.value; update(app); } },
        h("option", { value: "" }, "Everyone"), people.map((p) => h("option", { value: p, selected: f.who === p }, p === "teacher" ? "You" : p === "glue" ? "The glue" : p)))),
    h("label", { class: "field inline" }, h("span", { class: "field-label" }, "Card"),
      h("select", { class: "input small", "data-key": "f-card", onchange: (e) => { f.card = e.target.value; update(app); } },
        h("option", { value: "" }, "All cards"), cards.map((c) => h("option", { value: c, selected: f.card === c }, `Card ${c}`)))),
    h("div", { class: "kind-toggles" }, KINDS.map((k) => h("label", { class: "toggle" },
      h("input", { type: "checkbox", checked: !!f.kinds[k.id], "data-key": `f-${k.id}`, onchange: (e) => { f.kinds[k.id] = e.target.checked; update(app); } }), k.label))));
  const NEWS = ["stuck", "idle", "stage", "all-done", "held", "tests"]; // refused, requests and cancels are in the log already
  const merged = [...S.log, ...(S.news || []).filter((n) => NEWS.includes(n.kind)).map((n) => ({ ...n, who: n.agent || n.from || "class", event: `NEWS_${n.kind.toUpperCase().replace("-", "_")}` }))]
    .sort((a, b) => String(a.ts).localeCompare(String(b.ts)));
  const evs = merged.filter((e) => (!f.who || e.who === f.who) && (!f.card || e.card === f.card) && f.kinds[EVENT_KIND[e.event] || "work"] !== false).slice().reverse();
  if (!evs.length) { replace(V.list, h("p", { class: "empty" }, S.log.length ? "Nothing matches these filters." : "Nothing has happened yet. When an agent takes its first card, it shows up here.")); return; }
  const groups = [];
  for (const e of evs) {
    const day = dayLabel(e.ts);
    if (!groups.length || groups[groups.length - 1].day !== day) groups.push({ day, items: [] });
    groups[groups.length - 1].items.push(e);
  }
  replace(V.list, groups.map((g) => h("section", { class: "day" }, h("h2", { class: "day-head" }, g.day),
    h("ol", { class: "timeline" }, g.items.map((e) => h("li", { class: `tone-${eventTone(e)}` },
      h("time", { datetime: e.ts, title: stamp(e.ts) }, clock(e.ts)),
      h("span", { class: "ev-text" }, sentence(e)),
      e.card ? h("button", { type: "button", class: "link open-card", onclick: () => app.openCard(e.card) }, `Open card ${e.card}`) : null))))),
    S.log.length >= 500 ? h("p", { class: "hint" }, "Showing the latest 500 events. The full history is in .git/classroom/log.jsonl.") : null);
}
function dayLabel(iso) {
  const d = new Date(iso), t = new Date(), y = new Date(Date.now() - 86400000);
  if (d.toDateString() === t.toDateString()) return "Today";
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  return dayDate(iso);
}

// ------------------------------------------------------------------ mail
function mailbox(app) {
  const S = app.S, f = app.ui.activity;
  const boxes = [["inbox", `Unread (${S.mail.inbox.length})`], ["read", "Read"], ["sent", "Sent by you"]];
  const msgs = f.box === "inbox" ? S.mail.inbox : f.box === "read" ? S.mail.read : S.mail.sent;
  V.built = "mail";
  replace(V.body,
    h("div", { class: "mail-bar" },
      h("div", { class: "seg", role: "tablist", "aria-label": "Mailbox" }, boxes.map(([id, label]) => h("button", { type: "button", role: "tab", class: "seg-btn", "aria-selected": String(f.box === id), "data-key": `box-${id}`, onclick: () => { f.box = id; update(app); } }, label))),
      h("div", { class: "row-actions" },
        f.box === "inbox" && S.mail.inbox.length ? h("button", { type: "button", class: "btn ghost small", onclick: () => app.run(POST("/api/mail/read", {}), { ok: "Marked everything as read." }) }, "Mark all as read") : null,
        h("button", { type: "button", class: "btn primary small", onclick: () => composeMail(app) }, icon("mail", { size: 14 }), "Write to agents"))),
    msgs.length ? h("ul", { class: "mail-list" }, msgs.slice().reverse().map((m) => h("li", { class: ["letter", f.box === "inbox" && "unread"] },
      h("div", { class: "letter-head" },
        h("strong", {}, f.box === "sent" ? `To ${m.to}` : m.from === "glue" ? "From the glue" : `From ${m.from}`),
        m.card ? h("button", { type: "button", class: "link", onclick: () => app.openCard(m.card) }, `card ${m.card}`) : null,
        h("time", { datetime: m.time, title: stamp(m.time) }, ago(m.time))),
      h("p", { class: "letter-text" }, m.text),
      h("div", { class: "row-actions" },
        f.box !== "sent" && m.from !== "glue" ? h("button", { type: "button", class: "btn ghost small", onclick: () => composeMail(app, m.from, "") }, "Reply") : null,
        f.box === "inbox" ? h("button", { type: "button", class: "btn ghost small", onclick: () => app.run(POST("/api/mail/read", { file: m.file }), { quiet: true }) }, "Mark as read") : null))))
      : h("p", { class: "empty" }, f.box === "inbox" ? "No unread mail. Agents and the glue write here when something needs your attention." : "Nothing here yet."));
}

export function composeMail(app, to = "", text = "") {
  const S = app.S;
  const names = S.agents.map((a) => a.name);
  const sel = h("select", { class: "input" }, h("option", { value: "all", selected: !to || !names.includes(to) }, "Every agent"), names.map((n) => h("option", { value: n, selected: n === to }, n)));
  const ta = h("textarea", { class: "input", rows: 5, placeholder: "The agent reads this with its mail tool. Messages are information, not orders: the classroom rules still apply." }, text);
  dialog({
    title: "Write to agents",
    body: h("div", { class: "form-stack" },
      h("label", { class: "field" }, h("span", { class: "field-label" }, "To"), sel),
      h("label", { class: "field" }, h("span", { class: "field-label" }, "Message"), ta)),
    actions: [{ label: "Cancel", onClick: (c) => c() }, { label: "Send", kind: "primary", onClick: async (c) => {
      const t = ta.value.trim();
      if (!t) { ta.focus(); return; }
      const r = await app.run(POST("/api/mail", { to: sel.value, text: t }));
      if (r) { c(); toast(r.output || "Sent.", { kind: "ok" }); }
    } }],
  });
  setTimeout(() => { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }, 30);
}

// ------------------------------------------------------------------ glue console
function glueConsole(app) {
  const S = app.S, g = S.glue;
  const jobs = [...app.jobs.values()].reverse();
  const waiting = S.cards.filter((c) => c.status === "tray" || c.status === "folder-wait").length;
  const keepBottom = !V.console || V.console.scrollHeight - V.console.scrollTop - V.console.clientHeight < 40;
  V.built = "glue";
  V.console = h("pre", { class: "console", tabindex: "0", "aria-label": "The end of glue.log" }, S.glueLog.trim() || "The glue has not written anything yet.");
  replace(V.body,
    h("div", { class: "glue-bar" },
      h("p", {}, !g.held ? "The glue stick is free." : g.stale ? `The glue stick went silent ${g.ageSec} s ago. The next glue takes it back.` : `The glue is working (it ticked ${g.ageSec} s ago).`, ` ${plural(waiting, "card")} wait in the tray.`),
      h("button", { type: "button", class: "btn primary small", disabled: g.held && !g.stale, onclick: () => app.run(POST("/api/glue")) }, icon("glue", { size: 14 }), "Glue now")),
    jobs.length ? h("section", { class: "jobs-list" }, h("h2", { class: "sub-head" }, "Started from this window"),
      h("ul", {}, jobs.slice(0, 8).map((j) => h("li", { class: `job-${j.state}` },
        h("details", {}, h("summary", {}, h("span", { class: "job-state" }, j.state === "running" ? "Running" : j.state === "ok" ? "Done" : "Failed"), ` ${j.label}`, h("span", { class: "muted" }, ` ${clock(j.started)}`)),
          h("pre", { class: "console small" }, j.output || "(no output yet)")))))) : null,
    h("h2", { class: "sub-head" }, "glue.log"),
    V.console);
  if (keepBottom) V.console.scrollTop = V.console.scrollHeight;
}
