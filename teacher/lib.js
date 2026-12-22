// Shared helpers for the Teacher's Desk UI: DOM building, the API, time formats, path patterns, toasts and dialogs.

export const TOKEN = document.querySelector('meta[name="token"]')?.content || "";

// ------------------------------------------------------------------ DOM
const PROPS = new Set(["value", "checked", "disabled", "selected", "indeterminate", "open", "multiple", "readOnly", "required", "spellcheck"]);
function setProps(el, props) {
  if (!props) return;
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === "class") el.setAttribute("class", Array.isArray(v) ? v.filter(Boolean).join(" ") : v);
    else if (k === "style" && typeof v === "object") { for (const [sk, sv] of Object.entries(v)) if (sv != null) sk.startsWith("--") ? el.style.setProperty(sk, sv) : (el.style[sk] = sv); }
    else if (k === "dataset") Object.assign(el.dataset, v);
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (PROPS.has(k)) el[k] = v;
    else if (k === "ref" && typeof v === "function") v(el);
    else el.setAttribute(k, v === true ? "" : String(v));
  }
}
function append(el, kids) {
  for (const k of kids.flat(Infinity)) {
    if (k == null || k === false || k === true) continue;
    el.append(k instanceof Node ? k : document.createTextNode(String(k)));
  }
}
export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  if (props && (props instanceof Node || Array.isArray(props) || typeof props !== "object")) { kids.unshift(props); props = null; }
  setProps(el, props); append(el, kids);
  return el;
}
const NS = "http://www.w3.org/2000/svg";
export function s(tag, props, ...kids) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === "class") el.setAttribute("class", Array.isArray(v) ? v.filter(Boolean).join(" ") : v);
    else el.setAttribute(k, String(v));
  }
  append(el, kids);
  return el;
}
export const clear = (el) => { while (el.firstChild) el.firstChild.remove(); return el; };
export function replace(el, ...kids) { // swap the contents and keep keyboard focus on the same control when it is re-created
  const active = document.activeElement, key = active && el.contains(active) ? active.dataset.key : null;
  const pos = key && "selectionStart" in active ? [active.selectionStart, active.selectionEnd] : null;
  clear(el); append(el, kids);
  if (key) { const again = el.querySelector(`[data-key="${CSS.escape(key)}"]`); if (again) { again.focus({ preventScroll: true }); if (pos) try { again.setSelectionRange(...pos); } catch {} } }
  return el;
}

// ------------------------------------------------------------------ icons (drawn, never fonts)
const ICONS = {
  star: "M12 2.8l2.75 5.95 6.5.73-4.85 4.42 1.33 6.4L12 17.06l-5.73 3.24 1.33-6.4L2.75 9.48l6.5-.73z",
  check: "M4.5 12.5l5 5L19.5 7",
  play: "M8 5.5v13l10.5-6.5z",
  x: "M6 6l12 12M18 6L6 18",
  folder: "M3 6.5h6l2 2h10v10.5H3z",
  mail: "M3 6h18v12H3zM3.5 6.5l8.5 7 8.5-7",
  moon: "M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z",
  copy: "M8 8h11v12H8zM5 16V4h11",
  plug: "M9 3v5M15 3v5M6.5 8h11v3.5a5.5 5.5 0 0 1-11 0zM12 17v4",
  back: "M9 14L4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11",
  glue: "M8 9h8v12H8zM9.5 9V5.5h5V9M11 3h2",
  alert: "M12 3.5l9.5 16.5h-19zM12 10v4.5M12 17.2v.3",
  user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.5 20.5c1.2-4 4.2-6 7.5-6s6.3 2 7.5 6",
  refresh: "M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 4.5v4.2h-4.2",
  plus: "M12 5v14M5 12h14",
  up: "M12 19V5M6 11l6-6 6 6",
  down: "M12 5v14M6 13l6 6 6-6",
  trash: "M5 7h14M10 7V4.5h4V7M7 7l1 13h8l1-13",
  eye: "M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  gear: "M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4zM19.4 13.5l1.6 1.2-1.8 3.1-1.9-.7a7.6 7.6 0 0 1-1.7 1l-.3 2h-3.6l-.3-2a7.6 7.6 0 0 1-1.7-1l-1.9.7-1.8-3.1 1.6-1.2a7.6 7.6 0 0 1 0-2l-1.6-1.2 1.8-3.1 1.9.7a7.6 7.6 0 0 1 1.7-1l.3-2h3.6l.3 2a7.6 7.6 0 0 1 1.7 1l1.9-.7 1.8 3.1-1.6 1.2a7.6 7.6 0 0 1 0 2z",
  branch: "M7 4v16M7 8a10 10 0 0 0 10 4M17 6.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z",
  terminal: "M3.5 5h17v14h-17zM7 9.5l3 2.5-3 2.5M12.5 15h4.5",
  dot: "M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z",
  leave: "M14 4.5H5.5v15H14M10 12h10.5M17 8.5l3.5 3.5-3.5 3.5",
  compass: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM15.5 8.5l-2.2 4.8-4.8 2.2 2.2-4.8z",
  globe: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3c2.5 2.6 3.7 5.6 3.7 9s-1.2 6.4-3.7 9c-2.5-2.6-3.7-5.6-3.7-9S9.5 5.6 12 3z",
};
export function icon(name, { size = 16, title, fill = false, cls } = {}) {
  const el = s("svg", { viewBox: "0 0 24 24", width: size, height: size, class: ["ic", cls], "aria-hidden": title ? null : "true", role: title ? "img" : null, focusable: "false" },
    title ? s("title", {}, title) : null,
    s("path", { d: ICONS[name] || ICONS.dot, fill: fill ? "currentColor" : "none", stroke: "currentColor", "stroke-width": fill ? 1.2 : 1.8, "stroke-linecap": "round", "stroke-linejoin": "round" }));
  return el;
}

// ------------------------------------------------------------------ talking to teacher.mjs
export async function api(method, url, body) {
  let r;
  try {
    r = await fetch(url, { method, headers: { "x-token": TOKEN, ...(body !== undefined ? { "content-type": "application/json" } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
  } catch {
    throw Object.assign(new Error("The app is not answering. Is the teacher.mjs window still open?"), { status: 0 });
  }
  let data = {};
  try { data = await r.json(); } catch {}
  if (!r.ok) throw Object.assign(new Error(data.error || `The app answered ${r.status}.`), { status: r.status, data: data.data || null });
  return data;
}
export const GET = (url) => api("GET", url);
export const POST = (url, body = {}) => api("POST", url, body);

// ------------------------------------------------------------------ words and numbers
export const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
export function list(items, last = "and") {
  const a = items.filter(Boolean).map(String);
  if (a.length < 2) return a.join("");
  return `${a.slice(0, -1).join(", ")} ${last} ${a[a.length - 1]}`;
}
export function dur(min) {
  if (min == null || !Number.isFinite(min)) return "–";
  if (min < 1) return `${Math.max(1, Math.round(min * 60))} s`;
  if (min < 60) return `${Math.round(min)} min`;
  const hTot = min / 60;
  if (hTot < 24) { const hh = Math.floor(hTot), mm = Math.round(min - hh * 60); return mm ? `${hh} h ${mm} min` : `${hh} h`; }
  const d = Math.floor(hTot / 24), hh = Math.round(hTot - d * 24);
  return hh ? `${d} d ${hh} h` : `${d} d`;
}
export const minsSince = (iso) => (iso ? (Date.now() - Date.parse(iso)) / 60000 : null);
export function ago(iso) {
  if (!iso) return "never";
  const sec = (Date.now() - Date.parse(iso)) / 1000;
  if (!Number.isFinite(sec)) return "–";
  if (sec < 10) return "just now";
  if (sec < 60) return `${Math.round(sec)} s ago`;
  if (sec < 3600) return `${Math.round(sec / 60)} min ago`;
  if (sec < 86400) return `${dur(sec / 60).replace(/ \d+ min$/, "")} ago`;
  return `${new Date(iso).toLocaleDateString(LOCALE, { day: "numeric", month: "short" })}, ${clock(iso)}`;
}
const LOCALE = "en-GB"; // English words with a 24-hour clock: 18:05, 1 Dec
export const clock = (iso) => (iso ? new Date(iso).toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" }) : "–");
export const stamp = (iso) => (iso ? new Date(iso).toLocaleString(LOCALE, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "–");
export const dayDate = (iso, opts = { weekday: "long", day: "numeric", month: "long" }) => new Date(iso).toLocaleDateString(LOCALE, opts);
export const shortSha = (sha) => (sha ? String(sha).slice(0, 7) : "");
export const badgeOf = (name) => String(name || "").replace(/-\d+$/, "");

// ------------------------------------------------------------------ path patterns (the same rules as class.mjs)
export const PROTECTED = ["board.json", "class.mjs", "teacher.mjs", "teacher/**", "AGENTS.md", "CLAUDE.md", "PROTOCOL.md", "START.md", "skills/classroom/**", ".exams/**", ".gitignore", ".classname", ".mcp.json", ".claude/**", ".agents/**", ".cursor/**"];
const reCache = new Map();
export function globRe(g, win = false) {
  const key = (win ? "i:" : "s:") + g;
  if (reCache.has(key)) return reCache.get(key);
  let src = "";
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === "*" && g[i + 1] === "*") {
      i++;
      if (g[i + 1] === "/") { src += "(?:.*/)?"; i++; } // "**/" = any folders, or none (whole folder names only)
      else src += ".*";
    }
    else if (c === "*") src += "[^/]*";
    else if (c === "?") src += "[^/]";
    else src += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  const re = new RegExp(`^${src}$`, win ? "i" : "");
  reCache.set(key, re);
  return re;
}
export const matchAny = (p, globs, win) => globs.some((g) => g && globRe(g, win).test(p));
export const isProtected = (p, win) => matchAny(p, PROTECTED, win);

// ------------------------------------------------------------------ badge colours (checked for colour-blind safety on paper)
export const BADGE_COLORS = ["#2F6FD0", "#E2702A", "#0E9C8A", "#7350D8", "#D9558F", "#A4561F", "#1A8FC4", "#7D8B1F"];
export function badgeColor(board, badge) {
  const c = board?.badge_info?.[badge]?.color;
  if (c && /^#[0-9a-f]{6}$/i.test(c)) return c;
  const keys = Object.keys(board?.roles || {});
  const i = keys.indexOf(badge);
  return BADGE_COLORS[(i < 0 ? 0 : i) % BADGE_COLORS.length];
}
export function nextFreeColor(board) {
  const used = new Set(Object.keys(board?.roles || {}).map((b) => badgeColor(board, b)));
  return BADGE_COLORS.find((c) => !used.has(c)) || BADGE_COLORS[Object.keys(board?.roles || {}).length % BADGE_COLORS.length];
}
export const TOOLS = [
  { id: "claude-code", label: "Claude Code" },
  { id: "cursor", label: "Cursor" },
  { id: "antigravity", label: "Antigravity" },
  { id: "other", label: "Another tool" },
];
export const toolLabel = (id) => TOOLS.find((t) => t.id === id)?.label || "Tool not set";

// ------------------------------------------------------------------ small utilities
export const clone = (o) => (o === undefined ? undefined : JSON.parse(JSON.stringify(o)));
export const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
export function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }
export const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
export async function copy(text) {
  try { await navigator.clipboard.writeText(text); }
  catch {
    const t = h("textarea", { style: { position: "fixed", opacity: "0" } }, text);
    document.body.append(t); t.select(); try { document.execCommand("copy"); } catch {} t.remove();
  }
  toast("Copied.", { kind: "info", timeout: 1800 });
}
export function copyButton(text, label = "Copy") {
  return h("button", { type: "button", class: "btn ghost small", onclick: () => copy(typeof text === "function" ? text() : text) }, icon("copy", { size: 14 }), label);
}
export function codeBlock(text, { copyable = true, cls } = {}) {
  return h("div", { class: ["code", cls] }, h("pre", {}, h("code", {}, text)), copyable ? copyButton(text) : null);
}

// ------------------------------------------------------------------ toasts
let toastRoot = null;
export function toast(message, { kind = "ok", detail, timeout } = {}) {
  toastRoot ||= document.getElementById("toasts");
  if (!toastRoot) return;
  const el = h("div", { class: ["toast", kind], role: kind === "error" ? "alert" : "status" },
    h("div", { class: "toast-msg" }, message),
    detail ? h("details", {}, h("summary", {}, "Show details"), h("pre", {}, detail)) : null,
    h("button", { type: "button", class: "toast-x", "aria-label": "Close", onclick: () => close() }, icon("x", { size: 14 })));
  let timer = null;
  const close = () => { clearTimeout(timer); el.classList.add("out"); setTimeout(() => el.remove(), 180); };
  const arm = () => { clearTimeout(timer); timer = setTimeout(close, timeout ?? (kind === "error" ? 14000 : detail ? 10000 : 5000)); };
  el.addEventListener("mouseenter", () => clearTimeout(timer));
  el.addEventListener("mouseleave", arm);
  el.addEventListener("focusin", () => clearTimeout(timer));
  toastRoot.append(el); arm();
  while (toastRoot.children.length > 5) toastRoot.firstElementChild.remove();
  return close;
}
export const fail = (e) => toast(e?.message || String(e), { kind: "error" });

// ------------------------------------------------------------------ dialogs (native <dialog>: focus stays inside, Esc closes)
export function dialog({ title, body, actions = [], wide = false, onClose } = {}) {
  const d = h("dialog", { class: ["dlg", wide && "wide"], "aria-labelledby": "dlg-title" });
  const close = (v) => { if (d.open) d.close(v ?? ""); };
  d.append(
    h("header", { class: "dlg-head" }, h("h2", { id: "dlg-title" }, title), h("button", { type: "button", class: "icon-btn", "aria-label": "Close", onclick: () => close() }, icon("x"))),
    h("div", { class: "dlg-body" }, body),
    actions.length ? h("footer", { class: "dlg-foot" }, actions.map((a) => h("button", { type: "button", class: ["btn", a.kind || "ghost"], disabled: a.disabled, onclick: () => a.onClick ? a.onClick(close) : close(a.value) }, a.label))) : null,
  );
  d.addEventListener("close", () => { onClose?.(d.returnValue); d.remove(); });
  d.addEventListener("click", (e) => { if (e.target === d) close(); });
  document.body.append(d);
  d.showModal();
  return { el: d, close };
}
export function confirmDialog(title, text, { ok = "Continue", danger = false } = {}) {
  return new Promise((resolve) => {
    let answer = false;
    dialog({
      title, body: h("p", {}, text),
      actions: [{ label: "Cancel", onClick: (c) => c() }, { label: ok, kind: danger ? "danger" : "primary", onClick: (c) => { answer = true; c(); } }],
      onClose: () => resolve(answer),
    });
  });
}
export function promptDialog(title, label, { value = "", ok = "Save", multiline = false, hint } = {}) {
  return new Promise((resolve) => {
    let answer = null;
    const input = multiline ? h("textarea", { rows: 4, class: "input" }, value) : h("input", { class: "input", value });
    dialog({
      title, body: h("label", { class: "field" }, h("span", { class: "field-label" }, label), input, hint ? h("span", { class: "hint" }, hint) : null),
      actions: [{ label: "Cancel", onClick: (c) => c() }, { label: ok, kind: "primary", onClick: (c) => { answer = input.value; c(); } }],
      onClose: () => resolve(answer),
    });
    setTimeout(() => input.focus(), 30);
  });
}

// ------------------------------------------------------------------ folder browser (opening and setting up projects)
export function folderBrowser({ start = "", title = "Choose a folder", choose = "Choose this folder", onChoose }) {
  let cur = null;
  const listEl = h("ul", { class: "fs-list", role: "listbox", "aria-label": "Folders" });
  const crumbs = h("div", { class: "fs-crumbs" });
  const pathInput = h("input", { class: "input mono", placeholder: "Type or paste a folder path", "aria-label": "Folder path", spellcheck: false });
  const status = h("p", { class: "hint" });
  let seq = 0;
  async function go(p) {
    const mine = ++seq, typed = pathInput.value;
    status.textContent = "Loading…";
    try {
      const res = await GET(`/api/fs?path=${encodeURIComponent(p || "")}`);
      if (mine !== seq) return; // a newer listing was asked for meanwhile
      cur = res;
      if (pathInput.value === typed) pathInput.value = cur.path; // never overwrite what the person typed meanwhile
      status.textContent = cur.dirs.length ? "" : "No folders inside.";
      replace(crumbs,
        cur.parent !== null && cur.parent !== undefined ? h("button", { type: "button", class: "btn ghost small", onclick: () => go(cur.parent) }, icon("up", { size: 14 }), "Up one level") : null,
        h("button", { type: "button", class: "btn ghost small", onclick: () => go(cur.home) }, "Home folder"));
      replace(listEl, cur.dirs.map((d) => h("li", {},
        h("button", { type: "button", class: "fs-item", ondblclick: () => go(d.path), onclick: () => go(d.path) },
          icon("folder", { size: 16 }), h("span", { class: "fs-name" }, d.name),
          d.isClassroom ? h("span", { class: "tag glue" }, "Classroom") : d.worktree === "desk" ? h("span", { class: "tag" }, "Agent desk") : d.worktree === "glue" ? h("span", { class: "tag" }, "Glue folder") : d.isGit ? h("span", { class: "tag" }, "Git") : null))));
    } catch (e) { status.textContent = e.message; }
  }
  const box = h("div", { class: "fs" },
    h("form", { class: "fs-path", onsubmit: (e) => { e.preventDefault(); go(pathInput.value.trim()); } }, pathInput, h("button", { class: "btn ghost", type: "submit" }, "Go")),
    crumbs, status, listEl);
  const dlg = dialog({
    title, body: box, wide: true,
    actions: [{ label: "Cancel", onClick: (c) => c() }, { label: choose, kind: "primary", onClick: (c) => { const p = pathInput.value.trim(); if (!p) return; c(); onChoose(p); } }],
  });
  go(start);
  return dlg;
}
