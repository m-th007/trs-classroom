// The Map page: which card waits for which, drawn in chalk, with the longest chain marked.
import { h, s, icon, replace, plural, list, badgeColor } from "./lib.js";
import { STATUS_WORDS } from "./model.js";

const W = 200, H = 96, GX = 76, GY = 18, PAD = 24;
let V = null;

export function mount(root, app) {
  V = { root, sig: "" };
  V.summary = h("div", { class: "page-summary" });
  V.legend = h("div", { class: "map-legend" });
  V.wrap = h("div", { class: "map-scroll", role: "region", "aria-label": "Map of the cards", tabindex: "0" });
  root.append(h("div", { class: "page-head" }, h("h1", {}, "Map"), V.summary), V.legend, h("div", { class: "board-frame" }, h("div", { class: "slate map-slate" }, V.wrap)));
  update(app);
}
export function unmount() { V = null; }

export function update(app) {
  if (!V || !app.S?.ok) return;
  const S = app.S;
  const sig = JSON.stringify([S.cards.map((c) => [c.id, c.role, c.after, c.status, c.holder, c.do, c.gold]), S.board?.badge_info, Object.keys(S.board?.roles || {})]);
  if (sig === V.sig) return;
  V.sig = sig;
  draw(app);
}

function layout(cards) {
  const byId = new Map(cards.map((c) => [c.id, c]));
  const depth = new Map(), visiting = new Set();
  const dep = (c) => {
    if (depth.has(c.id)) return depth.get(c.id);
    if (visiting.has(c.id)) return 0; // a circle: the editor reports it
    visiting.add(c.id);
    const d = c.after.filter((a) => byId.has(a)).reduce((m, a) => Math.max(m, dep(byId.get(a)) + 1), 0);
    visiting.delete(c.id); depth.set(c.id, d);
    return d;
  };
  cards.forEach(dep);
  const cols = [];
  for (const c of cards) (cols[depth.get(c.id)] ||= []).push(c);
  for (let i = 0; i < cols.length; i++) cols[i] ||= [];
  const row = new Map();
  const place = () => cols.forEach((col) => col.forEach((c, i) => row.set(c.id, i)));
  place();
  const kids = new Map(cards.map((c) => [c.id, []]));
  for (const c of cards) for (const a of c.after) if (kids.has(a)) kids.get(a).push(c.id);
  const bary = (ids, fallback) => (ids.length ? ids.reduce((sum, id) => sum + (row.get(id) ?? 0), 0) / ids.length : fallback);
  for (let pass = 0; pass < 3; pass++) { // fewer crossings: order each column by where its neighbours sit
    for (let i = 1; i < cols.length; i++) { cols[i].sort((x, y) => bary(x.after.filter((a) => byId.has(a)), row.get(x.id)) - bary(y.after.filter((a) => byId.has(a)), row.get(y.id)) || x.index - y.index); place(); }
    for (let i = cols.length - 2; i >= 0; i--) { cols[i].sort((x, y) => bary(kids.get(x.id), row.get(x.id)) - bary(kids.get(y.id), row.get(y.id)) || x.index - y.index); place(); }
  }
  const pos = new Map();
  cols.forEach((col, ci) => col.forEach((c, ri) => pos.set(c.id, { x: PAD + ci * (W + GX), y: PAD + ri * (H + GY) })));
  // the longest chain decides how long the whole board takes
  const maxD = Math.max(0, ...depth.values());
  let tail = cards.filter((c) => depth.get(c.id) === maxD).sort((a, b) => a.index - b.index)[0];
  const chain = [];
  while (tail) {
    chain.unshift(tail.id);
    const d = depth.get(tail.id);
    tail = d ? tail.after.map((a) => byId.get(a)).filter((x) => x && depth.get(x.id) === d - 1).sort((a, b) => a.index - b.index)[0] : null;
  }
  return { pos, kids, chain: chain.length > 1 ? chain : [], width: PAD * 2 + cols.length * W + Math.max(0, cols.length - 1) * GX, height: PAD * 2 + Math.max(1, ...cols.map((c) => c.length)) * (H + GY) - GY, steps: cols.length };
}

function draw(app) {
  const S = app.S, cards = S.cards;
  const roles = Object.keys(S.board?.roles || {});
  replace(V.legend, roles.map((r) => h("span", { class: "chip", style: { "--chip": badgeColor(S.board, r) } }, h("span", { class: "chip-dot" }), r)),
    h("span", { class: "legend-line" }, h("span", { class: "key-line" }), "waits for"),
    h("span", { class: "legend-line" }, h("span", { class: "key-line strong" }), "the longest chain"));
  if (!cards.length) { replace(V.summary, h("p", {}, "No cards yet.")); replace(V.wrap, h("p", { class: "lane-empty pad" }, "Add cards in the editor; the map shows which ones wait for others.")); return; }
  const L = layout(cards);
  const inChain = new Set(L.chain), chainEdges = new Set(L.chain.slice(1).map((id, i) => `${L.chain[i]}>${id}`));
  replace(V.summary, h("p", {}, `${plural(cards.length, "card")} in ${plural(L.steps, "step")}.`,
    L.chain.length ? ` The longest chain is ${plural(L.chain.length, "card")} (${list(L.chain)}); it decides how soon the board can be done.` : " No card waits for another, so all of them can run at once."));
  const svg = s("svg", { class: "map-lines", width: L.width, height: L.height, viewBox: `0 0 ${L.width} ${L.height}`, "aria-hidden": "true" },
    s("defs", {}, s("marker", { id: "arrow", viewBox: "0 0 10 10", refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: "auto-start-reverse" }, s("path", { d: "M1 1L9 5L1 9", fill: "none", stroke: "currentColor", "stroke-width": 1.6, "stroke-linecap": "round", "stroke-linejoin": "round" }))));
  for (const c of cards) for (const a of c.after) {
    const p = L.pos.get(a), q = L.pos.get(c.id);
    if (!p || !q) continue;
    const x1 = p.x + W, y1 = p.y + H / 2, x2 = q.x - 3, y2 = q.y + H / 2, mx = (x1 + x2) / 2;
    svg.append(s("path", { class: ["edge", chainEdges.has(`${a}>${c.id}`) && "chain"], "data-from": a, "data-to": c.id, d: `M${x1} ${y1}C${mx} ${y1} ${mx} ${y2} ${x2} ${y2}`, "marker-end": "url(#arrow)" }));
  }
  const nodes = cards.map((c) => {
    const p = L.pos.get(c.id), color = badgeColor(S.board, c.role);
    return h("button", { type: "button", class: ["mnode", `st-${c.status}`, inChain.has(c.id) && "in-chain"], style: { left: `${p.x}px`, top: `${p.y}px`, width: `${W}px`, height: `${H}px`, "--badge": color }, "data-id": c.id,
      onclick: () => app.openCard(c.id), onmouseenter: () => focusOn(L, cards, c.id), onmouseleave: () => focusOn(L, cards, null), onfocus: () => focusOn(L, cards, c.id), onblur: () => focusOn(L, cards, null) },
      h("span", { class: "mnode-top" }, h("span", { class: "mnode-id" }, h("span", { class: "sr" }, "Card "), c.id), h("span", { class: "mnode-badge" }, c.role), c.gold ? icon("star", { size: 13, fill: true, cls: "star" }) : null,
        c.status === "landed" ? h("span", { class: "mnode-done", title: "Glued" }, icon("check", { size: 13 })) : null),
      h("span", { class: "mnode-do" }, c.do || "No description"),
      h("span", { class: "mnode-st" }, STATUS_WORDS[c.status] || c.status, c.holder && ["doing", "returned"].includes(c.status) ? ` (${c.holder})` : ""));
  });
  replace(V.wrap, h("div", { class: "map-canvas", style: { width: `${L.width}px`, height: `${L.height}px` } }, svg, nodes));
}

function focusOn(L, cards, id) {
  const canvas = V?.wrap.querySelector(".map-canvas");
  if (!canvas) return;
  if (!id) { canvas.classList.remove("focusing"); canvas.querySelectorAll(".hi").forEach((x) => x.classList.remove("hi")); return; }
  const byId = new Map(cards.map((c) => [c.id, c]));
  const up = new Set(), down = new Set();
  const climb = (x) => { for (const a of byId.get(x)?.after || []) if (!up.has(a)) { up.add(a); climb(a); } };
  const fall = (x) => { for (const k of L.kids.get(x) || []) if (!down.has(k)) { down.add(k); fall(k); } };
  climb(id); fall(id);
  const near = new Set([id, ...up, ...down]);
  canvas.classList.add("focusing");
  canvas.querySelectorAll(".mnode").forEach((n) => n.classList.toggle("hi", near.has(n.dataset.id)));
  canvas.querySelectorAll(".edge").forEach((e) => e.classList.toggle("hi", near.has(e.dataset.from) && near.has(e.dataset.to)));
}
