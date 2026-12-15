// The Stats page: how fast cards move, where they wait, and how each agent is doing.
import { h, icon, replace, plural, dur, ago, clock, stamp, badgeColor, minsSince } from "./lib.js";
import { PHASES, cardPhases } from "./model.js";

let V = null;

export function mount(root, app) {
  app.ui.stats ||= { table: false };
  V = { root, sig: "" };
  V.kpis = h("div", { class: "kpis" });
  V.chart = h("section", { class: "sheet chart-sheet", "aria-labelledby": "tl-h" });
  V.agents = h("section", { class: "sheet", "aria-labelledby": "ag-h" });
  V.tip = h("div", { class: "tip", role: "tooltip", hidden: true });
  root.append(h("div", { class: "page-head" }, h("h1", {}, "Stats"), h("div", { class: "page-summary" }, h("p", {}, "Measured from the classroom's log. Times include nights and pauses."))), V.kpis, V.chart, V.agents, V.tip);
  update(app);
}
export function unmount() { V?.tip.remove(); V = null; }

export function update(app, prev, opts = {}) {
  if (!V || !app.S?.ok) return;
  const S = app.S;
  const sig = JSON.stringify([S.stats, S.log.length, app.ui.stats, opts.tick ? Date.now() : 0]);
  if (sig === V.sig) return;
  V.sig = sig;
  kpis(S); timeline(app); agentsTable(S);
}

// ------------------------------------------------------------------ headline numbers
function kpis(S) {
  const o = S.stats.overall;
  const tile = (label, value, sub) => h("div", { class: "kpi" }, h("p", { class: "kpi-label" }, label), h("p", { class: "kpi-value" }, value), sub ? h("p", { class: "kpi-sub" }, sub) : null);
  const dones = S.stats.cards.reduce((n, c) => n + c.dones, 0);
  replace(V.kpis,
    tile("Glued", `${o.landed} of ${o.total}`, o.total ? `${Math.round((o.landed / o.total) * 100)}% of the board` : "no cards yet"),
    tile("Time per card", dur(o.avgCycleMin), "from take to glued, on average"),
    tile("Working time", dur(o.avgWorkMin), "from take to hand in, on average"),
    tile("Sent back", o.returnRate == null ? "–" : `${Math.round(o.returnRate * 100)}%`, dones ? `${plural(o.returns, "return")} for ${plural(dones, "hand-in")}` : "nothing handed in yet"),
    tile("Pace", o.perHour == null ? "–" : `${o.perHour < 10 ? o.perHour.toFixed(1) : Math.round(o.perHour)} an hour`, o.since ? `cards glued since ${stamp(o.since)}` : "starts with the first card"));
}

// ------------------------------------------------------------------ the timeline of every card
function niceStep(spanMin) {
  const steps = [1, 2, 5, 10, 15, 30, 60, 120, 180, 360, 720, 1440, 2880, 10080];
  return steps.find((s) => spanMin / s <= 7) || steps[steps.length - 1];
}
function timeline(app) {
  const S = app.S, rows = cardPhases(S).sort((a, b) => a.first.localeCompare(b.first));
  const head = h("div", { class: "chart-head" },
    h("h2", { id: "tl-h", class: "sub-head" }, "Where each card spent its time"),
    rows.length ? h("button", { type: "button", class: "btn ghost small", "aria-pressed": String(app.ui.stats.table), onclick: () => { app.ui.stats.table = !app.ui.stats.table; V.sig = ""; update(app); } }, app.ui.stats.table ? "Show the chart" : "Show as a table") : null);
  if (!rows.length) { replace(V.chart, head, h("p", { class: "empty" }, "No card has been taken yet, so there is nothing to measure.")); return; }
  const legend = h("ul", { class: "legend", "aria-label": "Phases" }, PHASES.map((p) => h("li", {}, h("span", { class: `swatch-key ph-${p.id}` }), p.label)));
  if (app.ui.stats.table) { replace(V.chart, head, phaseTable(rows)); return; }
  const t0 = Math.min(...rows.map((r) => Date.parse(r.first))), t1 = Math.max(...rows.map((r) => Date.parse(r.last)), t0 + 60000);
  const spanMin = (t1 - t0) / 60000, step = niceStep(spanMin);
  const x = (iso) => ((Date.parse(iso) - t0) / (t1 - t0)) * 100;
  const first = Math.ceil(t0 / (step * 60000)) * step * 60000;
  const ticks = [];
  for (let t = first; t <= t1; t += step * 60000) ticks.push(t);
  const multiDay = new Date(t0).toDateString() !== new Date(t1).toDateString();
  const tickLabel = (t) => new Date(t).toLocaleString("en-GB", multiDay && step >= 360 ? { weekday: "short", hour: "2-digit", minute: "2-digit" } : { hour: "2-digit", minute: "2-digit" });
  const axis = h("div", { class: "tl-axis", "aria-hidden": "true" }, ticks.map((t) => h("span", { class: "tick", style: { left: `${((t - t0) / (t1 - t0)) * 100}%` } }, tickLabel(t))));
  const grid = h("div", { class: "tl-grid", "aria-hidden": "true" }, ticks.map((t) => h("span", { style: { left: `${((t - t0) / (t1 - t0)) * 100}%` } })));
  const body = h("div", { class: "tl-rows" }, rows.map((r) => {
    const c = r.card, color = badgeColor(S.board, c.role);
    return h("div", { class: "tl-row" },
      h("button", { type: "button", class: "tl-label", onclick: () => app.openCard(c.id), title: c.do },
        h("span", { class: "chip-dot", style: { "--chip": color } }), h("strong", {}, c.id), h("span", { class: "tl-task" }, c.do || c.role)),
      h("div", { class: "tl-track" }, r.segs.map((sg) => {
        const left = x(sg.start), width = Math.max(0.35, x(sg.end) - left);
        const mins = (Date.parse(sg.end) - Date.parse(sg.start)) / 60000;
        const label = PHASES.find((p) => p.id === sg.phase).label;
        const extra = sg.phase === "you" ? (sg.note === "folder" ? "waiting for your folder" : "waiting for your approval") : sg.phase === "back" && sg.note ? String(sg.note).split("\n")[0].slice(0, 120) : sg.phase === "work" && sg.note ? `by ${sg.note}` : "";
        const tipText = { value: dur(mins), label, card: `Card ${c.id}`, when: `${clock(sg.start)} to ${sg.live ? "now" : clock(sg.end)}`, extra };
        return h("span", { class: ["tl-seg", `ph-${sg.phase}`, sg.live && "live"], style: { left: `${left}%`, width: `${width}%` }, tabindex: "0", role: "img",
          "aria-label": `Card ${c.id}: ${label}, ${dur(mins)}, ${tipText.when}${extra ? ", " + extra : ""}`,
          onmouseenter: (e) => showTip(e, tipText), onmousemove: (e) => moveTip(e), onmouseleave: hideTip, onfocus: (e) => showTip(e, tipText, true), onblur: hideTip });
      })));
  }));
  replace(V.chart, head, legend, h("div", { class: "tl" }, h("div", { class: "tl-head" }, h("span", { class: "tl-corner" }, "Card"), axis), h("div", { class: "tl-body" }, grid, body)));
}
function phaseTable(rows) {
  const sum = (r, ph) => r.segs.filter((s) => s.phase === ph).reduce((n, s) => n + (Date.parse(s.end) - Date.parse(s.start)) / 60000, 0);
  return h("div", { class: "table-wrap" }, h("table", { class: "table num" },
    h("thead", {}, h("tr", {}, h("th", { scope: "col" }, "Card"), PHASES.map((p) => h("th", { scope: "col" }, p.label)), h("th", { scope: "col" }, "Sent back"), h("th", { scope: "col", class: "txt" }, "Status"))),
    h("tbody", {}, rows.map((r) => h("tr", {}, h("th", { scope: "row" }, r.card.id), PHASES.map((p) => h("td", {}, sum(r, p.id) ? dur(sum(r, p.id)) : "–")), h("td", {}, String(r.returns)), h("td", { class: "txt" }, r.card.status === "landed" ? "Glued" : "In progress"))))));
}
function showTip(e, t, fromFocus) {
  replace(V.tip, h("strong", { class: "tip-value" }, t.value), h("span", { class: "tip-label" }, t.label), h("span", { class: "tip-meta" }, `${t.card}, ${t.when}`), t.extra ? h("span", { class: "tip-meta" }, t.extra) : null);
  V.tip.hidden = false;
  if (fromFocus) { const r = e.currentTarget.getBoundingClientRect(); place(r.left + r.width / 2, r.top); } else moveTip(e);
}
function moveTip(e) { place(e.clientX, e.clientY); }
function place(cx, cy) {
  const tw = V.tip.offsetWidth, th = V.tip.offsetHeight;
  V.tip.style.left = `${Math.min(window.innerWidth - tw - 8, Math.max(8, cx - tw / 2))}px`;
  V.tip.style.top = `${cy - th - 12 < 8 ? cy + 18 : cy - th - 12}px`;
}
function hideTip() { if (V) V.tip.hidden = true; }

// ------------------------------------------------------------------ agents
function agentsTable(S) {
  const rows = S.stats.agents.slice().sort((a, b) => b.landed - a.landed || a.name.localeCompare(b.name));
  replace(V.agents,
    h("h2", { id: "ag-h", class: "sub-head" }, "Agents"),
    rows.length ? h("div", { class: "table-wrap" }, h("table", { class: "table num" },
      h("thead", {}, h("tr", {}, ["Agent", "Badges worn", "Taken", "Handed in", "Glued", "Sent back", "Working time per card", "Last active"].map((t) => h("th", { scope: "col", class: ["Agent", "Badges worn", "Last active"].includes(t) ? "txt" : null }, t)))),
      h("tbody", {}, rows.map((a) => h("tr", {},
        h("th", { scope: "row" }, a.name),
        h("td", { class: "txt" }, (a.badges || []).length ? a.badges.map((r) => h("span", { class: "chip small", style: { "--chip": badgeColor(S.board, r) } }, h("span", { class: "chip-dot" }), r)) : h("span", { class: "muted" }, "—")),
        h("td", {}, String(a.taken)), h("td", {}, String(a.handedIn)), h("td", {}, String(a.landed)), h("td", {}, String(a.returns)),
        h("td", {}, dur(a.avgWorkMin)), h("td", { class: "txt" }, ago(a.lastActive)))))))
      : h("p", { class: "empty" }, "No agent has worked yet."));
}
