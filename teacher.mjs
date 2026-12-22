#!/usr/bin/env node
// Teacher's Desk — the control room for a TRS Classroom swarm.
// A local web app: zero dependencies, Node >= 18 and Git.
//
//   node teacher.mjs [project folder] [--port 4747] [--no-open]
//
// It reads and writes the same files as class.mjs (board.json in your project, .git/classroom/ for the live state),
// and runs class.mjs for every action, so the app and the command line always agree.

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { execFile, execFileSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const APP_VERSION = "1.9.1";
const TOOL_NAME = { "claude-code": "Claude Code", cursor: "Cursor", antigravity: "Antigravity", other: "another tool" };
const PKG = path.dirname(fileURLToPath(import.meta.url));
const UI_DIR = path.join(PKG, "teacher");
const CONF_DIR = path.join(os.homedir(), ".trs-classroom");
const CONF_FILE = path.join(CONF_DIR, "teachers-desk.json");
const TOKEN = crypto.randomBytes(18).toString("hex");
const WIN = process.platform === "win32";
const TEMPLATE_FILES = ["class.mjs", "skills/classroom/SKILL.md", "skills/classroom/LEAD.md", ".agents/rules/classroom.md", ".cursor/rules/classroom.mdc", "PROTOCOL.md"];
const IGNORE_DIRS = new Set([".git", "node_modules", "dist", "build", "out", "coverage", ".next", ".nuxt", ".venv", "venv", "__pycache__", "target", ".idea", ".vscode", ".cache", "vendor"]);

// ------------------------------------------------------------------ args
const argv = process.argv.slice(2), OPT = {}, POS = [];
for (let i = 0; i < argv.length; i++) {
  if (argv[i].startsWith("--")) { const k = argv[i].slice(2); OPT[k] = argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : true; }
  else POS.push(argv[i]);
}

// ------------------------------------------------------------------ helpers
const now = () => new Date().toISOString();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const uniq = (a) => [...new Set(a)];
const readText = (f) => { try { return fs.readFileSync(f, "utf8"); } catch { return null; } };
const readJSON = (f, d = null) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return d; } };
const mtime = (f) => { try { const s = fs.statSync(f); return `${s.mtimeMs}:${s.size}`; } catch { return "-"; } };
function tailText(file, bytes) { // the end of a file that may be large
  let fd;
  try {
    fd = fs.openSync(file, "r");
    const size = fs.fstatSync(fd).size, len = Math.min(size, bytes), buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, size - len);
    const text = buf.toString("utf8");
    return size > bytes ? text.slice(text.indexOf("\n") + 1) : text;
  } catch { return ""; } finally { if (fd !== undefined) try { fs.closeSync(fd); } catch {} }
}
function writeAtomic(file, text, mine = null) { // mine: throws when the lock this write relies on was lost
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const t = `${file}.${process.pid}.${crypto.randomBytes(3).toString("hex")}.tmp`;
  fs.writeFileSync(t, text);
  for (let i = 0; ; i++) { // Windows: the target may be held for a moment; retry, never a half-written copy
    try { mine?.(); fs.renameSync(t, file); return; }
    catch (e) { if (!["EBUSY", "EPERM", "EACCES", "EAGAIN"].includes(e.code) || i >= 12) { try { fs.rmSync(t, { force: true }); } catch {} throw e; } Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15 * (i + 1)); }
  }
}
function run(cmd, args, { cwd, timeout = 120000, env, input } = {}) {
  return new Promise((resolve) => {
    const child = execFile(cmd, args, { cwd, timeout, env: env || process.env, maxBuffer: 64 * 1024 * 1024, windowsHide: true, encoding: "utf8" }, (err, stdout, stderr) => {
      resolve({ code: err ? (typeof err.code === "number" ? err.code : 1) : 0, stdout: stdout || "", stderr: stderr || (err && !stdout ? String(err.message) : "") });
    });
    if (input != null) { child.stdin.end(input); }
  });
}
const git = (cwd, args, o = {}) => run("git", ["-c", "core.quotepath=false", ...args], { cwd, ...o }); // file names as they are, also in Arabic
async function gitOut(cwd, args) { const r = await git(cwd, args); if (r.code) throw new Error((r.stderr || r.stdout).trim()); return r.stdout; }
function pidAlive(pid) { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } }
function readVersion(file) { const m = /TRS Classroom v(\d+\.\d+(?:\.\d+)?)/.exec(readText(file)?.slice(0, 300) || ""); return m ? m[1] : null; }
function cmpVersion(a, b) {
  const pa = String(a || "0").split(".").map(Number), pb = String(b || "0").split(".").map(Number);
  for (let i = 0; i < 3; i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d) return d; }
  return 0;
}
const NUMBERED = /^desk-\d+$/; // numbered desks (v1.8): desk-3 sits in <project>-desk-3
const deskDir = (root, name) => path.join(path.dirname(root), `${path.basename(root)}-${NUMBERED.test(name) ? name : `desk-${name}`}`);
const cache = new Map();
async function cached(key, ttl, fn) {
  const c = cache.get(key);
  if (c && Date.now() - c.at < ttl) return c.value;
  const value = await fn(); cache.set(key, { at: Date.now(), value }); return value;
}
async function identityArgs(cwd) {
  const r = await git(cwd, ["config", "user.email"]);
  return r.stdout.trim() ? [] : ["-c", "user.name=teacher", "-c", "user.email=teacher@classroom.local"];
}
async function gitRetry(cwd, args) { // the glue may hold the index for a moment
  let r;
  for (let i = 0; i < 6; i++) { r = await git(cwd, args); if (!r.code || !/index\.lock|unable to create/i.test(r.stderr)) return r; await sleep(400); }
  return r;
}

// ------------------------------------------------------------------ settings (recent projects)
function loadConf() { return readJSON(CONF_FILE, { recent: [], last: null }); }
function saveConf(c) { try { writeAtomic(CONF_FILE, JSON.stringify(c, null, 2)); } catch {} }
let conf = loadConf();
function remember(root) {
  conf.recent = [root, ...conf.recent.filter((p) => path.resolve(p) !== path.resolve(root))].slice(0, 12);
  conf.last = root; saveConf(conf);
}

// ------------------------------------------------------------------ the open project
let P = null; // { root, common, dir }
async function resolveProject(input) {
  const abs = path.resolve(String(input || "").trim() || ".");
  if (!fs.existsSync(abs)) return { ok: false, reason: "missing", path: abs };
  const top = await git(abs, ["rev-parse", "--show-toplevel"]);
  if (top.code) return { ok: false, reason: "not-git", path: abs };
  const wl = await gitOut(top.stdout.trim(), ["worktree", "list", "--porcelain"]);
  const root = path.resolve(wl.split("\n")[0].slice("worktree ".length).trim());
  const hasBoard = fs.existsSync(path.join(root, "board.json")), hasClass = fs.existsSync(path.join(root, "class.mjs"));
  if (!hasBoard || !hasClass) return { ok: false, reason: "not-classroom", path: root, hasBoard, hasClass };
  const common = path.resolve(root, (await gitOut(root, ["rev-parse", "--git-common-dir"])).trim());
  return { ok: true, root, common, dir: path.join(common, "classroom") };
}
async function openProject(input) {
  const r = await resolveProject(input);
  if (!r.ok) return r;
  P = { root: r.root, common: r.common, dir: r.dir };
  cache.clear(); remember(r.root); kick();
  return { ok: true, root: r.root };
}

// ------------------------------------------------------------------ reading the classroom
function readState(dir) {
  const s = readJSON(path.join(dir, "state.json")) || readJSON(path.join(dir, "state.good.json"), {}) || {}; // a damaged book: its copy (class.mjs puts it back)
  return { cards: s.cards || {}, desks: s.desks || {}, seen: s.seen || {}, tray: s.tray || [], gate: !!s.gate, started: s.started || null };
}
function readLog(dir) {
  const t = readText(path.join(dir, "log.jsonl"));
  if (!t) return [];
  const src = t.length > 5e6 ? t.slice(-5e6) : t;
  return src.split("\n").map((l) => { try { return l.trim() ? JSON.parse(l) : null; } catch { return null; } }).filter(Boolean);
}
function parseMail(file, folder) {
  const t = readText(file); if (t == null) return null;
  const [head, ...body] = t.split(/\r?\n\r?\n/);
  const h = {}; for (const l of head.split(/\r?\n/)) { const m = /^(\w+):\s*(.*)$/.exec(l); if (m) h[m[1].toLowerCase()] = m[2]; }
  return { file: path.basename(file), folder, from: h.from || "?", to: h.to || "?", card: h.card && h.card !== "-" ? h.card : null, time: h.time || null, text: body.join("\n\n").trim() };
}
function listMail(dir, who, { read = false, limit = 60 } = {}) {
  const d = path.join(dir, "mail", who, read ? "read" : "");
  let files = []; try { files = fs.readdirSync(d).filter((f) => f.endsWith(".md")).sort(); } catch {}
  return files.slice(-limit).map((f) => parseMail(path.join(d, f), read ? "read" : "inbox")).filter(Boolean);
}
const countMd = (d) => { try { return fs.readdirSync(d).filter((f) => f.endsWith(".md")).length; } catch { return 0; } };
function readNews(dir, limit = 80) { // the lead's news: stuck, refused, idle, gold, stage, all-done, request…
  const t = tailText(path.join(dir, "events.jsonl"), 256 * 1024);
  return t.split("\n").map((l) => { try { return l.trim() ? JSON.parse(l) : null; } catch { return null; } }).filter(Boolean).slice(-limit);
}
const A2A_DONE = ["TASK_STATE_COMPLETED", "TASK_STATE_FAILED", "TASK_STATE_CANCELED", "TASK_STATE_REJECTED"];
function readA2A(dir, cards) { // the classroom's A2A side, without the keys themselves
  const c = readJSON(path.join(dir, "a2a.json"), {}) || {};
  const running = !!(c.server?.pid && pidAlive(c.server.pid));
  const tasks = [];
  try {
    for (const f of fs.readdirSync(path.join(dir, "a2a", "tasks")).filter((x) => x.endsWith(".json"))) {
      const t = readJSON(path.join(dir, "a2a", "tasks", f)); if (!t) continue;
      const linked = cards.filter((k) => k.task?.includes(t.id) && !k.cancelled);
      let state = t.state;
      if (t.kind === "request" && !A2A_DONE.includes(state) && linked.length) state = linked.every((k) => k.status === "landed") ? "TASK_STATE_COMPLETED" : state === "TASK_STATE_INPUT_REQUIRED" ? state : "TASK_STATE_WORKING";
      const first = (t.history || [])[0];
      tasks.push({ id: t.id, kind: t.kind, from: t.from, to: t.to, state, statusText: t.statusText || "", createdAt: t.createdAt, updatedAt: t.updatedAt || t.createdAt,
        text: (first?.parts || []).map((p) => (typeof p.text === "string" ? p.text : p.data !== undefined ? JSON.stringify(p.data) : p.url || "")).join(" ").trim().slice(0, 600), cards: linked.map((k) => k.id) });
    }
  } catch {}
  tasks.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  let waiting = 0; try { waiting = fs.readdirSync(path.join(dir, "a2a", "outbox")).filter((x) => x.endsWith(".json")).length; } catch {}
  return { running, url: running ? c.server.url : null, port: c.server?.port || c.port || null, startedAt: running ? c.server.startedAt : null,
    keys: Object.keys(c.keys || {}), peers: Object.entries(c.peers || {}).map(([name, x]) => ({ name, url: x.url, hasKey: !!x.key })), tasks: tasks.slice(0, 60), waiting };
}
const samePath = (a, b) => (WIN ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase() : path.resolve(a) === path.resolve(b));
function mcpCfg(file, root, desk) {
  const j = readJSON(file);
  if (!j) return { present: fs.existsSync(file), ok: false };
  const s = j.mcpServers?.classroom;
  const args = Array.isArray(s?.args) ? s.args : [];
  const ok = !!s && args.length >= 4 && samePath(args[0], path.join(root, "class.mjs")) && args[1] === "mcp" && samePath(args[args.indexOf("--desk") + 1] || "", desk);
  return { present: true, ok, command: s?.command || null };
}
async function validateText(text) {
  const tmp = path.join(os.tmpdir(), `trs-board-${process.pid}-${crypto.randomBytes(3).toString("hex")}.json`);
  fs.writeFileSync(tmp, text);
  try {
    const r = await run(process.execPath, [path.join(PKG, "class.mjs"), "validate", "--file", tmp, "--json"], { cwd: os.tmpdir() });
    const lastLine = r.stdout.trim().split("\n").pop();
    return JSON.parse(lastLine);
  } catch (e) { return { ok: false, errors: [{ at: "", msg: `Could not check the board: ${e.message}` }], warnings: [] }; }
  finally { try { fs.unlinkSync(tmp); } catch {} }
}

function computeStats(board, state, log) {
  const per = {};
  for (const e of log) {
    if (!e.card) continue;
    const p = per[e.card] ||= { take: null, done: null, landed: null, returns: 0, goldWait: null, ok: null, dones: 0 };
    if (e.event === "TAKE" && !p.take) p.take = e.ts;
    if (e.event === "DONE") { p.done = e.ts; p.dones++; }
    if (e.event === "LANDED") p.landed = e.ts;
    if (e.event === "RETURNED") p.returns++;
    if (e.event === "GOLD_WAIT") p.goldWait = e.ts;
    if (e.event === "OK") p.ok = e.ts;
  }
  const mins = (a, b) => (a && b ? Math.max(0, (Date.parse(b) - Date.parse(a)) / 60000) : null);
  const cards = (board?.cards || []).map((c) => {
    const p = per[String(c.id)] || {};
    return { id: String(c.id), role: c.role, cancelled: !!c.cancelled, holder: state.cards[String(c.id)]?.holder || null, status: state.cards[String(c.id)]?.status || null,
      workMin: mins(p.take, p.done), glueMin: mins(p.done, p.landed), teacherMin: mins(p.goldWait, p.ok), cycleMin: mins(p.take, p.landed), returns: p.returns || 0, dones: p.dones || 0, take: p.take || null, landed: p.landed || null };
  });
  const agents = {}, blank = (name) => ({ name, taken: 0, handedIn: 0, landed: 0, returns: 0, workMins: [], lastActive: null, badges: [] });
  for (const n of Object.keys(board.agents || {})) if (n !== board.lead) agents[n] = blank(n); // an agent that took nothing still shows (with 0): it is free hands
  for (const e of log) {
    if (!["TAKE", "DONE"].includes(e.event) || !e.who) continue;
    const a = agents[e.who] ||= blank(e.who);
    if (e.event === "TAKE") { a.taken++; const r = cards.find((c) => c.id === String(e.card))?.role; if (r && !a.badges.includes(r)) a.badges.push(r); }
    if (e.event === "DONE") a.handedIn++;
    a.lastActive = e.ts;
  }
  for (const c of cards) {
    const a = c.holder && agents[c.holder];
    if (!a) continue;
    if (c.landed) a.landed++;
    a.returns += c.returns;
    if (c.workMin != null) a.workMins.push(c.workMin);
  }
  const landed = cards.filter((c) => c.landed);
  const first = cards.map((c) => c.take).filter(Boolean).sort()[0] || null;
  const last = landed.map((c) => c.landed).sort().pop() || null;
  const hours = first && last ? Math.max(1 / 60, (Date.parse(last) - Date.parse(first)) / 3600000) : null;
  const totalDones = cards.reduce((s, c) => s + c.dones, 0), totalReturns = cards.reduce((s, c) => s + c.returns, 0);
  const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  return {
    cards,
    agents: Object.values(agents).map((a) => ({ ...a, avgWorkMin: avg(a.workMins), workMins: undefined })),
    overall: { total: cards.filter((c) => !c.cancelled || c.landed).length, landed: landed.length, avgCycleMin: avg(landed.map((c) => c.cycleMin).filter((x) => x != null)), avgWorkMin: avg(cards.map((c) => c.workMin).filter((x) => x != null)),
      returnRate: totalDones ? totalReturns / totalDones : null, returns: totalReturns, perHour: hours ? landed.length / hours : null, since: first },
  };
}

// a card waits for its "after" list plus every live card of the nearest lower stage (same rule as class.mjs)
const isStage = (s) => Number.isInteger(s) && s >= 1;
function effectiveAfter(cards) {
  const staged = cards.filter((c) => c && typeof c === "object" && isStage(c.stage) && !c.cancelled);
  return (c) => {
    const own = (Array.isArray(c.after) ? c.after : []).map(String);
    if (!isStage(c.stage)) return uniq(own);
    const lower = staged.filter((x) => x.stage < c.stage).map((x) => x.stage);
    if (!lower.length) return uniq(own);
    const prev = Math.max(...lower);
    return uniq([...own, ...staged.filter((x) => x.stage === prev).map((x) => String(x.id))]).filter((a) => a !== String(c.id));
  };
}
const WORN = ["doing", "returned", "tray", "gold-wait", "folder-wait"];
// an exam (.exams/<card>.mjs) judges a card; it was written before the work (the same rules as class.mjs)
const examText = (root, id) => { const t = readText(path.join(root, ".exams", `${id}.mjs`)); return t === null ? null : t.replace(/\r\n/g, "\n"); };
const examSays = (t) => (/^\s*\/\/\s*(?!open:)(.+)/.exec(t.split("\n")[0]) || [])[1]?.trim() || "(the exam does not say)";
const cardKey = (c, exam) => JSON.stringify([c.do || "", c.role, c.agent || null, !!c.edit_tests, ...(exam === null ? [] : [crypto.createHash("sha1").update(exam).digest("hex")])]);
const shotFile = (dir, id) => path.join(dir, "shots", `${id}.png`);

async function buildSnapshot() {
  if (!P) return { ok: false, project: null, recent: conf.recent.filter((p) => fs.existsSync(p)), app: APP_VERSION, win: WIN };
  const { root, dir } = P;
  const boardFile = path.join(root, "board.json");
  let board = null, boardError = null;
  try { board = JSON.parse(fs.readFileSync(boardFile, "utf8")); } catch (e) { boardError = e.message; }
  const check = boardError ? { ok: false, errors: [{ at: "", msg: `board.json cannot be read: ${boardError}` }], warnings: [] }
    : await cached(`check:${mtime(boardFile)}`, 600000, () => validateText(fs.readFileSync(boardFile, "utf8")));
  const state = readState(dir), log = readLog(dir);
  const main = (board && typeof board.main === "string" && board.main) || "main";
  const head = await cached("head", 1500, async () => {
    const r = await git(root, ["log", "-1", "--format=%H%x1f%s%x1f%cI", main]);
    if (r.code) return null;
    const [sha, subject, when] = r.stdout.trim().split("\x1f");
    return { sha, short: sha.slice(0, 7), subject, when };
  });
  const branch = await cached("branch", 1500, async () => (await git(root, ["symbolic-ref", "--short", "-q", "HEAD"])).stdout.trim() || null);
  const rootDirty = await cached("rootdirty", 2500, async () => {
    const r = await git(root, ["status", "--porcelain"]);
    return r.stdout.split("\n").filter((l) => l.length > 3).map((l) => ({ code: l.slice(0, 2), path: l.slice(3).split(" -> ").pop().replace(/^"|"$/g, "") }));
  });
  const projectVersion = readVersion(path.join(root, "class.mjs"));

  const rawCards = Array.isArray(board?.cards) ? board.cards.filter((c) => c && typeof c === "object") : [];
  const eff = effectiveAfter(rawCards);
  const roleOf = new Map(rawCards.map((c) => [String(c.id), c.role]));
  const wearer = {}; // badge -> the card that wears it now
  for (const [id, s] of Object.entries(state.cards)) if (WORN.includes(s.status) && roleOf.has(id)) wearer[roleOf.get(id)] ||= { card: id, holder: s.holder };
  const cards = rawCards.map((c, index) => {
    const id = String(c.id), s = state.cards[id];
    const after = eff(c), ownAfter = Array.isArray(c.after) ? c.after.map(String) : [];
    const waitingFor = after.filter((a) => state.cards[a]?.status !== "landed");
    const exam = /^[A-Za-z0-9._-]+$/.test(id) ? examText(root, id) : null;
    const parkedOver = s?.status === "lead-wait" && cardKey(c, exam) !== s.snap; // the lead changed it (or its exam): it starts again
    const status = c.cancelled ? "cancelled" : s && !parkedOver ? s.status : waitingFor.length ? "sleeping" : "ready";
    const badgeWorn = status === "ready" && wearer[c.role] ? wearer[c.role] : null;
    const noExam = board?.exams === true && exam === null && !c.gold && ["ready", "sleeping"].includes(status); // no judge yet: nobody can take it
    return { index, id, role: c.role, do: c.do || "", try: typeof c.try === "string" ? c.try : "", gold: !!c.gold, cancelled: !!c.cancelled, stage: isStage(c.stage) ? c.stage : null, agent: typeof c.agent === "string" ? c.agent : null, task: c.task === undefined ? null : [].concat(c.task).map(String), after, ownAfter, waitingFor, status, badgeWorn,
      holder: parkedOver ? null : s?.holder || null, reason: parkedOver ? null : s?.reason || null, fails: s?.fails || 0, editTests: !!c.edit_tests, wait: s?.wait || null, red: !!s?.red, look: s?.look || null, exam: exam === null ? null : examSays(exam), noExam, shot: exam === null ? null : mtime(shotFile(dir, id)).replace(/^-$/, "") || null, note: s?.note || null, sha: s?.sha || null, landed: s?.landed || null,
      taken: s?.taken || null, handedIn: s?.handedIn || null, landedAt: s?.landedAt || null, approved: !!s?.approved, rev: s?.rev || 0,
      returns: log.filter((e) => e.card === id && e.event === "RETURNED").length, trayPos: state.tray.indexOf(id) };
  });

  // agents: listed on the board, with a desk, or connected
  const regDir = path.join(dir, "agents"), regs = {}, strangers = [];
  try {
    for (const f of fs.readdirSync(regDir).filter((x) => x.endsWith(".json"))) {
      const r = readJSON(path.join(regDir, f)); if (!r) continue;
      if (r.name) regs[r.name] = r; else strangers.push(r);
    }
  } catch {}
  const declared = board && board.agents && typeof board.agents === "object" && !Array.isArray(board.agents) ? board.agents : null;
  const names = uniq([...Object.keys(declared || {}), ...Object.keys(state.desks), ...Object.keys(regs)]);
  const connection = (reg, name) => {
    if (!reg) return { state: "never" };
    let st = "offline";
    if (reg.via === "cli") { // an agent that works with the commands: alive while it calls them (take --wait calls every few seconds)
      const last = Math.max(Date.parse(reg.lastSeen || 0) || 0, Date.parse(state.seen[name] || 0) || 0);
      const working = Object.values(state.cards).some((c) => c.holder === name && c.status === "doing");
      if (Date.now() - last < 150000) st = reg.waiting ? "waiting" : "online";
      else if (working && Date.now() - last < 60 * 60000) st = "online"; // busy on its card: it calls again when it hands in
      return { state: st, via: "cli", tool: reg.tool || null, client: { name: `${TOOL_NAME[reg.tool] || "a tool"}, with the commands`, version: "" }, lastSeen: new Date(last).toISOString(),
        connectedAt: reg.connectedAt || null, waiting: !!reg.waiting, lastTool: null, lastToolAt: null, version: reg.version || null, desk: reg.desk || null };
    }
    const age = Date.now() - Date.parse(reg.lastSeen || 0);
    const gone = reg.disconnectedAt && Date.parse(reg.disconnectedAt) >= Date.parse(reg.lastSeen || 0) - 1000;
    if (!gone && reg.pid && pidAlive(reg.pid) && age < 150000) st = reg.waiting ? "waiting" : "online";
    return { state: st, via: "mcp", tool: reg.tool || null, client: reg.client || null, pid: reg.pid || null, lastSeen: reg.lastSeen || null, connectedAt: reg.connectedAt || null, disconnectedAt: reg.disconnectedAt || null,
      waiting: !!reg.waiting, waitingSince: reg.waitingSince || null, lastTool: reg.lastTool || null, lastToolAt: reg.lastToolAt || null, version: reg.version || null, desk: reg.desk || null };
  };
  const agents = await Promise.all(names.map(async (name) => {
    const dpath = deskDir(root, name), exists = fs.existsSync(path.join(dpath, ".git"));
    const limited = Array.isArray(declared?.[name]?.badges) && declared[name].badges.length ? declared[name].badges.map(String) : null; // null = any badge
    const held = cards.find((c) => c.holder === name && ["doing", "returned"].includes(c.status));
    const info = exists ? await cached(`desk:${name}`, 4000, async () => ({
      branch: (await git(dpath, ["rev-parse", "--abbrev-ref", "HEAD"])).stdout.trim() || null,
      dirtyFiles: (await git(dpath, ["status", "--porcelain"])).stdout.split("\n").filter(Boolean).map((l) => l.slice(3)),
    })) : { branch: null, dirtyFiles: [] };
    const classname = readText(path.join(dpath, ".classname"))?.trim() || null;
    const number = state.desks[name] || null;
    return {
      name, badge: held ? held.role : null, badges: limited, tool: declared?.[name]?.tool || null, listed: declared ? !!declared[name] : null,
      badgesOk: !limited || limited.every((b) => board?.roles && board.roles[b]), unknownBadges: limited ? limited.filter((b) => !(board?.roles && board.roles[b])) : [],
      desk: { path: dpath, exists, number, port: number ? 4000 + number : null, ...info, dirty: (info.dirtyFiles || []).length, dirtyFiles: (info.dirtyFiles || []).slice(0, 8), classname, classnameOk: classname === name,
        mcp: { claude: mcpCfg(path.join(dpath, ".mcp.json"), root, dpath), cursor: mcpCfg(path.join(dpath, ".cursor", "mcp.json"), root, dpath), antigravity: mcpCfg(path.join(dpath, ".agents", "mcp_config.json"), root, dpath) } },
      holding: cards.filter((c) => c.holder === name && ["doing", "returned"].includes(c.status)).map((c) => c.id),
      seen: state.seen[name] || null, connection: connection(regs[name], name), numbered: NUMBERED.test(name), unread: countMd(path.join(dir, "mail", name)),
    };
  }));

  const tick = path.join(dir, "glue.lock", "tick");
  let glue = { held: false };
  try { const s = fs.statSync(tick); const age = (Date.now() - s.mtimeMs) / 1000; glue = { held: true, ageSec: Math.round(age), stale: age > 120 }; } catch {}
  const glueLog = tailText(path.join(dir, "glue.log"), 64 * 1024).split("\n").slice(-120).join("\n");
  const inbox = listMail(dir, "teacher"), read = listMail(dir, "teacher", { read: true, limit: 40 });
  const sent = [];
  try {
    for (const who of fs.readdirSync(path.join(dir, "mail"))) {
      if (who === "teacher") continue;
      for (const m of [...listMail(dir, who, { limit: 200 }), ...listMail(dir, who, { read: true, limit: 200 })]) if (m.from === "teacher") sent.push(m);
    }
  } catch {}
  sent.sort((a, b) => String(a.time).localeCompare(String(b.time)));

  return {
    ok: true, app: APP_VERSION, win: WIN,
    project: { root, name: path.basename(root), main, branch, head, rootDirty, protocol: { project: projectVersion, app: APP_VERSION, outdated: cmpVersion(projectVersion, APP_VERSION) < 0 } },
    board, boardError, check, cards, agents, strangers: strangers.map((r) => connection(r, "")), start: { gate: !!state.gate, started: state.started || null }, tray: state.tray, glue, glueLog,
    mail: { inbox, read, sent: sent.slice(-60) }, log: log.slice(-500), stats: computeStats(board, state, log),
    lead: typeof board?.lead === "string" && board.lead ? { name: board.lead, round: Number.isInteger(board.lead_round) ? board.lead_round : 15, closed: board.closed === true, goal: typeof board.goal === "string" ? board.goal : "", started: readJSON(path.join(dir, "lead.json"), null)?.started || null } : null,
    news: readNews(dir), a2a: readA2A(dir, cards),
    recent: conf.recent.filter((p) => fs.existsSync(p)),
  };
}

// ------------------------------------------------------------------ live updates (Server-Sent Events)
const clients = new Set();
let lastSig = "", lastSent = "", lastBuild = 0, building = false, pending = false;
function signature() {
  if (!P) return "none";
  const d = P.dir, parts = [mtime(path.join(P.root, "board.json")), mtime(path.join(P.root, "class.mjs")), mtime(path.join(d, "state.json")), mtime(path.join(d, "log.jsonl")),
    mtime(path.join(d, "glue.lock", "tick")), mtime(path.join(d, "glue.log")), mtime(path.join(P.common, "HEAD")), mtime(path.join(P.common, "packed-refs")), mtime(path.join(P.root, ".git", "index")),
    mtime(path.join(d, "events.jsonl")), mtime(path.join(d, "lead.json")), mtime(path.join(d, "a2a.json"))];
  try { parts.push(fs.readdirSync(path.join(P.common, "refs", "heads")).map((f) => mtime(path.join(P.common, "refs", "heads", f))).join(",")); } catch {}
  for (const sub of ["mail/teacher", "agents", "a2a/tasks"]) {
    try { parts.push(fs.readdirSync(path.join(d, sub)).map((f) => f + mtime(path.join(d, sub, f))).join(",")); } catch { parts.push("-"); }
  }
  return parts.join("|");
}
function broadcast(event, data) {
  const payload = `event: ${event}\ndata: ${typeof data === "string" ? data : JSON.stringify(data)}\n\n`;
  for (const res of clients) {
    if (res.destroyed || res.writableEnded) { clients.delete(res); continue; }
    try { res.write(payload); } catch { clients.delete(res); }
  }
}
async function pushSnapshot() {
  if (building) { pending = true; return; }
  building = true;
  try {
    const snap = await buildSnapshot();
    lastBuild = Date.now();
    const s = JSON.stringify(snap);
    if (s !== lastSent) { lastSent = s; broadcast("snapshot", s); }
  } catch (e) { broadcast("problem", { message: String(e.message || e) }); }
  finally { building = false; if (pending) { pending = false; setTimeout(pushSnapshot, 50); } }
}
function kick() { lastSig = ""; cache.delete("head"); cache.delete("rootdirty"); cache.delete("branch"); setTimeout(pushSnapshot, 30); }
setInterval(() => {
  if (!clients.size) return;
  const sig = signature();
  if (sig !== lastSig || Date.now() - lastBuild > 5000) { if (sig !== lastSig) for (const k of [...cache.keys()]) if (k.startsWith("desk:") || k === "head" || k === "rootdirty") cache.delete(k); lastSig = sig; pushSnapshot(); }
}, 900).unref();
setInterval(() => broadcast("ping", { t: Date.now() }), 20000).unref();
let waking = false;
setInterval(() => { // the app looks after the glue too: one that died starts again, and a card that waited for your folder goes on when the way is free
  if (!P || waking) return;
  const st = readState(P.dir); if (!st.tray.some((x) => ["tray", "folder-wait"].includes(st.cards[x]?.status))) return;
  try { if (Date.now() - fs.statSync(path.join(P.dir, "glue.lock", "tick")).mtimeMs < 120000) return; } catch {} // someone glues
  if (cmpVersion(readVersion(path.join(P.root, "class.mjs")), "1.9.1") < 0) return;
  waking = true; runClass(["_wake"], { timeout: 60000 }).finally(() => { waking = false; });
}, 10000).unref();

// ------------------------------------------------------------------ actions
const jobs = new Map(); let jobN = 0;
function appendGlueLog(text) {
  if (!P) return;
  try {
    const f = path.join(P.dir, "glue.log");
    fs.mkdirSync(P.dir, { recursive: true });
    try { if (fs.statSync(f).size > 1e6) fs.writeFileSync(f, tailText(f, 200000)); } catch {}
    fs.appendFileSync(f, text);
  } catch {}
}
function classEnv() { const env = { ...process.env }; delete env.CLASS_NAME; return env; }
function runClass(args, { timeout = 600000 } = {}) {
  return run(process.execPath, [path.join(P.root, "class.mjs"), ...args], { cwd: P.root, timeout, env: classEnv() });
}
function startJob(label, args, { glueLog = true, onDone } = {}) {
  const job = { id: ++jobN, label, state: "running", started: now(), output: "" };
  jobs.set(job.id, job); broadcast("job", job);
  (async () => {
    if (glueLog) appendGlueLog(`\n[${now()}] teacher: ${label}\n`);
    const r = await runClass(args, { timeout: 3 * 3600 * 1000 });
    job.state = r.code === 0 ? "ok" : "error"; job.code = r.code; job.finished = now();
    job.output = `${r.stdout}${r.stderr ? (r.stdout ? "\n" : "") + r.stderr : ""}`.trim();
    if (glueLog && job.output) appendGlueLog(job.output + "\n");
    try { await onDone?.(job); } catch {}
    broadcast("job", job); kick();
  })();
  return job;
}
const needProject = () => { if (!P) throw httpError(409, "Open a project first."); };
const textArg = (t) => (cmpVersion(readVersion(path.join(P.root, "class.mjs")), "1.7.2") >= 0 ? ["--", t] : [t]); // user text after "--", so "--force" stays text (class.mjs 1.7.2+)
const NAME_OK = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const needName = (n) => { if (!NAME_OK.test(String(n))) throw httpError(400, `"${String(n).slice(0, 40)}" is not an agent name (lowercase letters, digits, - and _).`); return String(n); };
const needProtocol = (min = "1.4.0") => {
  const v = readVersion(path.join(P.root, "class.mjs"));
  if (cmpVersion(v, min) < 0) throw httpError(409, `This project's class.mjs is v${v || "?"}; this needs v${min}. Update the protocol files first (banner at the top).`);
};
function httpError(status, message, data) { return Object.assign(new Error(message), { status, data }); }

const LOCK_MS = Number(process.env.CLASS_LOCK_STALE_SEC || 30) * 1000;
async function withBoardLock(fn) { // the same lock as class.mjs (plan apply, plan add…): one writer of board.json at a time; a file with its owner's token inside
  const lock = path.join(P.dir, "board.lock"), token = `${process.pid}-${crypto.randomBytes(6).toString("hex")}`;
  const mine = () => { // Windows: a file may be held for a moment, so a failed read is tried again
    for (let i = 0; ; i++) try { return fs.readFileSync(lock, "utf8") === token; }
    catch (e) { if (!["EBUSY", "EPERM", "EACCES", "EAGAIN"].includes(e.code) || i >= 8) return false; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10 * (i + 1)); }
  };
  let until = Date.now() + 20000;
  fs.mkdirSync(P.dir, { recursive: true });
  for (;;) {
    let got = false; try { fs.writeFileSync(lock, token, { flag: "wx" }); got = true; } catch {}
    if (got) {
      try { return await fn(() => { if (!mine()) throw Object.assign(new Error("lock lost"), { lockLost: true }); }); }
      catch (e) { if (!e.lockLost) throw e; until = Date.now() + 20000; continue; } // the computer slept and someone took over: nothing was written, start again
      finally { if (mine()) try { fs.rmSync(lock, { recursive: true, force: true, maxRetries: 10, retryDelay: 20 }); } catch {} }
    }
    try { if (Date.now() - fs.statSync(lock).mtimeMs > LOCK_MS) { const brk = `${lock}.break`; try { fs.mkdirSync(brk); try { if (Date.now() - fs.statSync(lock).mtimeMs > LOCK_MS) fs.rmSync(lock, { recursive: true, force: true }); } finally { fs.rmSync(brk, { recursive: true, force: true }); } } catch {} continue; } } catch {}
    if (Date.now() > until) throw httpError(409, "The board is busy (the lead or a command is changing it). Try again in a moment.");
    await sleep(20 + Math.random() * 60);
  }
}
async function saveBoard(board, { commit = true, message } = {}) {
  needProject();
  const text = JSON.stringify(board, null, 2) + "\n";
  const v = await validateText(text);
  if (!v.ok) return { ok: false, ...v };
  await withBoardLock(async (mine) => writeAtomic(path.join(P.root, "board.json"), text, mine));
  let committed = false, commitError = null;
  if (commit) {
    const st = await git(P.root, ["status", "--porcelain", "--", "board.json"]);
    if (st.stdout.trim()) {
      await gitRetry(P.root, ["add", "--", "board.json"]);
      const r = await gitRetry(P.root, [...await identityArgs(P.root), "commit", "-q", "-m", message || "board: update from the Teacher's Desk", "--", "board.json"]);
      committed = r.code === 0; if (!committed) commitError = (r.stderr || r.stdout).trim();
    }
  }
  kick();
  return { ok: true, committed, commitError, warnings: v.warnings };
}

async function cardDiff(id) {
  needProject();
  const board = readJSON(path.join(P.root, "board.json"), {});
  const main = board.main || "main";
  const st = readState(P.dir).cards[String(id)];
  let base, head, label, cwd = P.root, live = false;
  if (st?.status === "landed" && st.landed) { base = `${st.landed}^1`; head = st.landed; label = "glued into main"; }
  else if (st?.sha && st.status !== "doing") { base = (await gitOut(P.root, ["merge-base", main, st.sha])).trim(); head = st.sha; label = "handed in"; }
  else if (st?.holder) { cwd = deskDir(P.root, st.holder); live = true; label = "work in progress (live from the desk)"; }
  else return { files: [], label: "not started", empty: true };
  let numstat, patch, mbase = null, untracked = [];
  if (live) {
    if (!fs.existsSync(path.join(cwd, ".git"))) return { files: [], label: "the desk is missing", empty: true };
    const mb = mbase = (await git(cwd, ["merge-base", main, "HEAD"])).stdout.trim() || main;
    numstat = (await git(cwd, ["diff", "--numstat", mb])).stdout;
    patch = (await git(cwd, ["diff", "--no-color", "--no-ext-diff", mb])).stdout;
    untracked = (await git(cwd, ["ls-files", "--others", "--exclude-standard"])).stdout.split("\n").filter(Boolean);
  } else {
    numstat = (await git(cwd, ["diff", "--numstat", base, head])).stdout;
    patch = (await git(cwd, ["diff", "--no-color", "--no-ext-diff", base, head])).stdout;
  }
  const hid = []; // a .gitattributes can hide plain text ("Binary files differ"): what the teacher approves must be readable
  for (const f of (await git(cwd, ["diff", "--numstat", "--no-renames", base || mbase, ...(live ? [] : [head])])).stdout.split("\n").filter((l) => l.startsWith("-\t-\t")).map((l) => l.slice(4)))
    try { const b = live ? fs.readFileSync(path.join(cwd, f)) : execFileSync("git", ["cat-file", "blob", `${head}:${f}`], { cwd, stdio: ["ignore", "pipe", "ignore"], maxBuffer: 5e6, windowsHide: true, timeout: 20000 }); if (!b.subarray(0, 8000).includes(0)) hid.push(f); } catch {}
  if (hid.length) {
    const text = (await git(cwd, ["diff", "--no-color", "--no-ext-diff", "--text", base || mbase, ...(live ? [] : [head]), "--", ...hid])).stdout;
    patch = patch.split(/^(?=diff --git )/m).filter((c) => !(/^Binary files /m.test(c) && hid.some((f) => c.startsWith(`diff --git a/${f} b/${f}\n`)))).join("") + text;
  }
  const stats = {};
  for (const l of numstat.split("\n").filter(Boolean)) { const [a, d, ...p] = l.split("\t"); stats[p.join("\t").replace(/^.*=> /, "").replace(/[{}]/g, "")] = { add: a === "-" ? null : +a, del: d === "-" ? null : +d }; }
  const files = [];
  for (const chunk of patch.split(/^(?=diff --git )/m).filter((c) => c.startsWith("diff --git"))) {
    const m = /^diff --git a\/(.+?) b\/(.+?)$/m.exec(chunk);
    const p = m ? m[2] : "?";
    const binary = /^Binary files /m.test(chunk);
    const body = chunk.length > 400000 ? chunk.slice(0, 400000) + "\n… (cut: this file's diff is very long)" : chunk;
    files.push({ path: p, add: stats[p]?.add ?? null, del: stats[p]?.del ?? null, binary, patch: body, created: /^new file mode/m.test(chunk), deleted: /^deleted file mode/m.test(chunk) });
  }
  for (const u of untracked) if (!/(^|\/)\.classname$|^\.mcp\.json$|^\.cursor\/mcp\.json$/.test(u)) files.push({ path: u, add: null, del: null, binary: false, patch: "", created: true, untracked: true });
  return { label, live, base: base || null, head: head || null, files };
}

async function mcpHandshake(command, args, { timeout = 20000 } = {}) {
  return new Promise((resolve) => {
    const res = { started: false, initOk: false, server: null, tools: [], whoami: null, whoamiError: null, stderr: "" };
    let child;
    try { child = spawn(command, args, { env: { ...classEnv(), CLASS_NO_BEAT: "1" }, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] }); }
    catch (e) { res.stderr = String(e.message); return resolve(res); }
    res.started = true;
    let buf = "", n = 0; const waiters = {};
    const send = (method, params) => { const id = ++n; child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n"); return new Promise((r) => (waiters[id] = r)); };
    const timer = setTimeout(() => { res.timedOut = true; try { child.kill(); } catch {} resolve(res); }, timeout);
    child.on("error", (e) => { res.stderr += String(e.message); clearTimeout(timer); resolve(res); });
    child.stderr.on("data", (d) => (res.stderr += d));
    child.stdout.on("data", (d) => {
      buf += d; let i;
      while ((i = buf.indexOf("\n")) >= 0) { const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (!line) continue; try { const m = JSON.parse(line); waiters[m.id]?.(m); } catch {} }
    });
    (async () => {
      const init = await send("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "teachers-desk-check", version: APP_VERSION } });
      res.initOk = !!init.result; res.server = init.result?.serverInfo || null;
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
      const tl = await send("tools/list", {}); res.tools = (tl.result?.tools || []).map((t) => t.name);
      const w = await send("tools/call", { name: "whoami", arguments: {} });
      const text = w.result?.content?.[0]?.text || w.error?.message || "";
      if (w.result?.isError || w.error) res.whoamiError = text; else res.whoami = text;
      clearTimeout(timer); try { child.stdin.end(); } catch {} setTimeout(() => { try { child.kill(); } catch {} }, 1500);
      resolve(res);
    })();
  });
}

async function verifyAgent(name) {
  needProject(); needProtocol();
  const items = [], add = (label, ok, detail = "") => items.push({ label, ok: !!ok, detail });
  const board = readJSON(path.join(P.root, "board.json"), {});
  const desk = deskDir(P.root, name);
  const limited = Array.isArray(board.agents?.[name]?.badges) && board.agents[name].badges.length ? board.agents[name].badges : null;
  if (limited) add("The badges it may take exist on the board", limited.every((b) => board.roles?.[b]), limited.join(", "));
  if (board.agents) add("The agent is on the board's list", board.agents[name], board.agents[name] ? `tool: ${board.agents[name].tool || "not set"}` : "add it on this page");
  add("The desk folder exists", fs.existsSync(path.join(desk, ".git")), desk);
  const cn = readText(path.join(desk, ".classname"))?.trim();
  add("The desk knows its owner", cn === name, cn ? `.classname says "${cn}"` : ".classname is missing — set up the desk again");
  for (const [label, rel] of [["Claude Code settings", ".mcp.json"], ["Cursor settings", path.join(".cursor", "mcp.json")], ["Antigravity settings", path.join(".agents", "mcp_config.json")]]) {
    const c = mcpCfg(path.join(desk, rel), P.root, desk);
    add(label, c.ok, c.present ? (c.ok ? `${rel.replace(/\\/g, "/")} points to this project and desk` : `${rel.replace(/\\/g, "/")} points somewhere else — set up the desk again`) : `${rel.replace(/\\/g, "/")} is missing — set up the desk again`);
  }
  const hs = await mcpHandshake(process.execPath, [path.join(P.root, "class.mjs"), "mcp", "--desk", desk]);
  add("The MCP server starts and answers", hs.initOk, hs.initOk ? `${hs.server?.title || "classroom"} v${hs.server?.version || "?"}` : (hs.timedOut ? "no answer within 20 seconds" : hs.stderr.trim().slice(0, 300) || "it did not start"));
  add("The classroom tools are offered", hs.tools.length >= 6, hs.tools.join(", ") || "none");
  add("The server recognises the agent", !!hs.whoami, (hs.whoami || hs.whoamiError || "").split("\n")[0].slice(0, 240));
  return { name, ok: items.every((i) => i.ok), items, at: now() };
}

function agentConfig(name) {
  needProject();
  const desk = deskDir(P.root, name), node = process.execPath, script = path.join(P.root, "class.mjs");
  const server = { command: node, args: [script, "mcp", "--desk", desk] };
  const q = (s) => (/\s/.test(s) ? `"${s}"` : s);
  return {
    desk, server,
    claude: { file: path.join(desk, ".mcp.json"), command: `${WIN ? "claude.cmd" : "claude"} mcp add classroom -- ${q(node)} ${q(script)} mcp --desk ${q(desk)}`, json: { mcpServers: { classroom: server } } },
    cursor: { file: path.join(desk, ".cursor", "mcp.json"), json: { mcpServers: { classroom: server } } },
    antigravity: { file: path.join(desk, ".agents", "mcp_config.json"), json: { mcpServers: { classroom: { ...server, timeoutSeconds: 1900 } } } },
    other: { command: `${q(node)} ${q(script)} mcp --desk ${q(desk)}`, json: { mcpServers: { classroom: server } } },
  };
}

async function listDirs(p) {
  if (!p) {
    if (WIN) {
      const drives = [];
      for (const L of "CDEFGHIJKLMNOPQRSTUVWXYZ") { const d = `${L}:\\`; try { fs.accessSync(d); drives.push({ name: `${L}:`, path: d, isGit: false }); } catch {} }
      return { path: "", parent: null, dirs: drives, home: os.homedir() };
    }
    p = os.homedir();
  }
  const abs = path.resolve(p);
  let entries = [];
  try { entries = fs.readdirSync(abs, { withFileTypes: true }); } catch (e) { throw httpError(400, `Cannot open ${abs}: ${e.code || e.message}`); }
  const kindOf = (dir) => { // a desk or the glue folder is a Git worktree: its .git is a file, not a folder
    let st = null; try { st = fs.statSync(path.join(dir, ".git")); } catch { return { isGit: false }; }
    if (st.isFile()) return { isGit: true, worktree: /-desk-[^\\/]+$/.test(dir) ? "desk" : /-glue$/.test(dir) ? "glue" : "worktree" };
    return { isGit: true, isClassroom: fs.existsSync(path.join(dir, "board.json")) && fs.existsSync(path.join(dir, "class.mjs")) };
  };
  const dirs = entries.filter((e) => e.isDirectory() && !e.name.startsWith(".") && !IGNORE_DIRS.has(e.name) && !e.name.startsWith("$"))
    .map((e) => ({ name: e.name, path: path.join(abs, e.name), ...kindOf(path.join(abs, e.name)) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const parent = path.dirname(abs) === abs ? (WIN ? "" : null) : path.dirname(abs);
  return { path: abs, parent, dirs, home: os.homedir() };
}

function sanitizeBadge(n) {
  let s = String(n).toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^[-_]+|[-_]+$/g, "").replace(/(?:-\d+)+$/, "");
  if (!s || !/^[a-z0-9]/.test(s)) s = "part-" + s;
  return ["teacher", "glue", "all"].includes(s) ? s + "s" : s;
}
async function inspectFolder(p) {
  const abs = path.resolve(String(p || "").trim());
  const out = { path: abs, exists: fs.existsSync(abs), isDir: false, isGit: false, hasCommits: false, branch: null, dirty: 0, hasBoard: false, hasClass: false, protocol: null, topDirs: [], topFiles: [], detected: {}, suggested: null, root: abs };
  if (!out.exists) return out;
  out.isDir = fs.statSync(abs).isDirectory(); if (!out.isDir) return out;
  const top = await git(abs, ["rev-parse", "--show-toplevel"]);
  if (!top.code) {
    out.isGit = true; out.root = path.resolve(top.stdout.trim());
    out.hasCommits = !(await git(out.root, ["rev-parse", "--verify", "-q", "HEAD"])).code;
    out.branch = (await git(out.root, ["symbolic-ref", "--short", "-q", "HEAD"])).stdout.trim() || null;
    out.dirty = (await git(out.root, ["status", "--porcelain"])).stdout.split("\n").filter(Boolean).length;
  }
  const root = out.root;
  out.hasBoard = fs.existsSync(path.join(root, "board.json")); out.hasClass = fs.existsSync(path.join(root, "class.mjs"));
  out.protocol = readVersion(path.join(root, "class.mjs"));
  const ents = fs.readdirSync(root, { withFileTypes: true });
  out.topDirs = ents.filter((e) => e.isDirectory() && !e.name.startsWith(".") && !IGNORE_DIRS.has(e.name)).map((e) => e.name).sort();
  out.topFiles = ents.filter((e) => e.isFile()).map((e) => e.name).sort();
  const has = (f) => fs.existsSync(path.join(root, f));
  const pkg = readJSON(path.join(root, "package.json"));
  const d = {};
  if (pkg?.scripts?.test && !/no test specified/.test(pkg.scripts.test)) d.test = "npm test";
  else if (has("pyproject.toml") || has("pytest.ini") || has("tests") && (has("requirements.txt") || has("setup.py"))) d.test = "python -m pytest -q";
  else if (has("Cargo.toml")) d.test = "cargo test";
  else if (has("go.mod")) d.test = "go test ./...";
  if (has("package-lock.json")) { d.setup = "npm ci"; d.setup_when = ["package-lock.json"]; }
  else if (has("pnpm-lock.yaml")) { d.setup = "pnpm install --frozen-lockfile"; d.setup_when = ["pnpm-lock.yaml"]; }
  else if (has("yarn.lock")) { d.setup = "yarn install --frozen-lockfile"; d.setup_when = ["yarn.lock"]; }
  else if (pkg) { d.setup = "npm install --no-package-lock"; d.setup_when = ["package.json"]; } // no lockfile yet: desks must stay clean
  else if (has("requirements.txt")) { d.setup = "pip install -r requirements.txt"; d.setup_when = ["requirements.txt"]; }
  const dev = String(pkg?.scripts?.dev || ""), start = String(pkg?.scripts?.start || ""); // how a page exam can open the running app; a plain folder of pages needs nothing
  if (/\bvite\b/.test(dev)) d.start = "npx vite --port {port} --strictPort";
  else if (/\bnext\b/.test(dev)) d.start = "npx next dev -p {port}";
  else if (/\bastro\b/.test(dev)) d.start = "npx astro dev --port {port}";
  else if (start && !/react-scripts/.test(start)) d.start = "npm start";
  else if (!pkg && has("index.php")) d.start = "php -S 127.0.0.1:{port}";
  out.detected = d;
  const sharedCandidates = ["docs", "doc", "contracts"];
  const badgeDirs = out.topDirs.filter((x) => !sharedCandidates.includes(x));
  const roles = {};
  for (const dname of badgeDirs.slice(0, 8)) { const b = sanitizeBadge(dname); if (!roles[b]) roles[b] = [`${dname}/**`]; else roles[b].push(`${dname}/**`); }
  if (!Object.keys(roles).length) roles.core = ["src/**"];
  const shared = ["docs/contracts/**"];
  for (const f of ["package.json", "package-lock.json", "pnpm-lock.yaml", "yarn.lock", "requirements.txt"]) if (has(f)) shared.push(f);
  const existing = out.hasBoard ? readJSON(path.join(root, "board.json")) : null;
  out.suggested = existing || { main: out.branch || "main", test: d.test || "", ...(d.setup ? { setup: d.setup, setup_when: d.setup_when } : {}), ...(d.start ? { start: d.start } : {}), roles, shared, agents: {}, cards: [] };
  out.files = out.hasCommits ? (await git(root, ["ls-files", "-z"])).stdout.split("\0").filter(Boolean).slice(0, 50000) : walkFiles(root, 20000);
  return out;
}
function walkFiles(root, limit) { // a folder that is not in Git yet: list its files the way git would (roughly)
  const out = [], stack = [""];
  while (stack.length && out.length < limit) {
    const rel = stack.pop();
    let ents = [];
    try { ents = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); } catch { continue; }
    for (const e of ents) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) { if (!IGNORE_DIRS.has(e.name) && !e.name.startsWith(".")) stack.push(r); }
      else if (e.isFile()) { out.push(r); if (out.length >= limit) break; }
    }
  }
  return out.sort();
}

function mergeAgentsMd(root) {
  const tpl = fs.readFileSync(path.join(PKG, "AGENTS.md"), "utf8");
  const f = path.join(root, "AGENTS.md"), cur = readText(f);
  if (cur == null) { fs.writeFileSync(f, tpl); return "created"; }
  if (cur === tpl) return "unchanged";
  if (cur.trimStart().startsWith("# This is a TRS Classroom project") && cur.length < 2500) { fs.writeFileSync(f, tpl); return "updated"; }
  if (cur.includes("TRS Classroom")) return "kept (yours)";
  fs.writeFileSync(f, cur.replace(/\s*$/, "\n\n") + tpl); return "appended";
}
function mergeClaudeMd(root) {
  const f = path.join(root, "CLAUDE.md"), cur = readText(f);
  if (cur == null) { fs.writeFileSync(f, "@AGENTS.md\n"); return "created"; }
  if (/^@AGENTS\.md\s*$/m.test(cur)) return "unchanged";
  fs.writeFileSync(f, "@AGENTS.md\n\n" + cur); return "updated";
}
function copyTemplates(root) {
  const changed = [];
  for (const rel of TEMPLATE_FILES) {
    const src = path.join(PKG, rel), dst = path.join(root, rel);
    const a = readText(src), b = readText(dst);
    if (a == null) continue;
    if (a !== b) { fs.mkdirSync(path.dirname(dst), { recursive: true }); fs.writeFileSync(dst, a); changed.push(rel); }
  }
  return changed;
}

async function applyWizard({ path: target, board, createDesks = true, desks = 0 }) {
  const steps = [], step = (text, ok = true) => steps.push({ text, ok });
  const abs = path.resolve(String(target || "").trim());
  if (!abs || abs === path.parse(abs).root) throw httpError(400, "Choose a project folder (not a whole drive).");
  if (!fs.existsSync(abs)) { fs.mkdirSync(abs, { recursive: true }); step(`Created the folder ${abs}`); }
  let root = abs;
  const top = await git(abs, ["rev-parse", "--show-toplevel"]);
  if (top.code) {
    let r = await git(abs, ["init", "-q", "-b", board.main || "main"]);
    if (r.code) { r = await git(abs, ["init", "-q"]); await git(abs, ["symbolic-ref", "HEAD", `refs/heads/${board.main || "main"}`]); }
    if (r.code) throw httpError(500, `git init failed: ${r.stderr}`);
    step("Made the folder a Git repository");
  } else root = path.resolve(top.stdout.trim());
  const v = await validateText(JSON.stringify(board));
  if (!v.ok) throw httpError(400, "The board has problems.", v);
  const changed = copyTemplates(root);
  step(changed.length ? `Copied the protocol files: ${changed.join(", ")}` : "The protocol files were already up to date");
  step(`AGENTS.md: ${mergeAgentsMd(root)}`); step(`CLAUDE.md: ${mergeClaudeMd(root)}`);
  writeAtomic(path.join(root, "board.json"), JSON.stringify(board, null, 2) + "\n"); step("Wrote board.json");
  const ident = await identityArgs(root);
  const hasCommits = !(await git(root, ["rev-parse", "--verify", "-q", "HEAD"])).code;
  const ours = ["board.json", "AGENTS.md", "CLAUDE.md", ...TEMPLATE_FILES].filter((f) => fs.existsSync(path.join(root, f)));
  if (!hasCommits) {
    await git(root, ["add", "-A"]);
    const r = await git(root, [...ident, "commit", "-q", "-m", "Set up the TRS Classroom"]);
    step(r.code ? `First commit failed: ${(r.stderr || r.stdout).trim()}` : "Made the first commit with all project files", !r.code);
  } else {
    await git(root, ["add", "--", ...ours]);
    const r = await git(root, [...ident, "commit", "-q", "-m", "Set up the TRS Classroom", "--", ...ours]);
    step(r.code ? (/nothing to commit|no changes added/i.test(r.stdout + r.stderr) ? "Nothing new to commit" : `Commit failed: ${(r.stderr || r.stdout).trim()}`) : "Committed the protocol files and board.json (only those files)", !r.code || /nothing to commit/i.test(r.stdout + r.stderr));
    const dirty = (await git(root, ["status", "--porcelain"])).stdout.split("\n").filter(Boolean).length;
    if (dirty) step(`You have ${dirty} uncommitted change(s) in this project: agents will not see them until you commit them.`, false);
  }
  const branch = (await git(root, ["symbolic-ref", "--short", "-q", "HEAD"])).stdout.trim();
  if (branch && branch !== (board.main || "main")) step(`Your folder is on branch ${branch}, but the board says ${board.main || "main"}. The glue only updates ${board.main || "main"}.`, false);
  const opened = await openProject(root);
  if (!opened.ok) throw httpError(500, `The project could not be opened: ${opened.reason}`);
  if (board.exams) { const r = await runClass(["exam", "--check"], { timeout: 90000 }); step((r.stdout || r.stderr).trim().replace(/^class: /, "").split("\n")[0], r.code === 0); }
  let job = null;
  const names = Object.keys(board.agents || {}), count = Number(desks) || 0;
  if (createDesks && count >= 1 && count <= 50) { job = startJob(`Make ${count} desks`, ["desk", String(count)], { glueLog: false }); step(`Making ${count} desks: desk-1${count > 1 ? ` … desk-${count}` : ""}…`); }
  else if (createDesks && names.length) { job = startJob(`Set up desks for ${names.join(", ")}`, ["desk", names.join(",")], { glueLog: false }); step(`Setting up desks for ${names.join(", ")}…`); }
  return { ok: true, root, steps, job };
}

async function updateProtocol() {
  needProject();
  const root = P.root;
  const changed = copyTemplates(root), a = mergeAgentsMd(root), c = mergeClaudeMd(root);
  const paths = uniq([...changed, ...(a !== "unchanged" ? ["AGENTS.md"] : []), ...(c !== "unchanged" ? ["CLAUDE.md"] : [])]);
  let committed = false, commitError = null;
  if (paths.length) {
    await gitRetry(root, ["add", "--", ...paths]);
    const r = await gitRetry(root, [...await identityArgs(root), "commit", "-q", "-m", `Update the TRS Classroom protocol to v${APP_VERSION}`, "--", ...paths]);
    committed = !r.code; if (r.code) commitError = (r.stderr || r.stdout).trim();
  }
  const st = readState(P.dir), board = readJSON(path.join(root, "board.json"), {});
  const names = uniq([...Object.keys(st.desks), ...Object.keys(board.agents || {})]).filter((n) => fs.existsSync(path.join(deskDir(root, n), ".git")));
  let job = null;
  if (names.length) job = startJob(`Refresh the desk settings for ${names.join(", ")}`, ["desk", names.join(",")], { glueLog: false });
  kick();
  return { ok: true, changed: paths, committed, commitError, job };
}

// ------------------------------------------------------------------ routes
const routes = {
  "GET /api/snapshot": async () => buildSnapshot(),
  "GET /api/projects": async () => ({ current: P?.root || null, recent: conf.recent.filter((p) => fs.existsSync(p)) }),
  "POST /api/open": async (b) => { // a folder that is not a classroom is an answer, not an error
    const r = await openProject(b.path);
    if (!r.ok) r.message = r.reason === "missing" ? `There is no folder at ${r.path}.` : r.reason === "not-git" ? `${r.path} is not a Git project yet. Set it up to turn it into a classroom.` : `${r.path} is not a classroom yet (it has no ${!r.hasBoard ? "board.json" : "class.mjs"}). Set it up to turn it into one.`;
    return r;
  },
  "POST /api/close": async (b) => { // leave the project, like signing out; with finish, the desks go away first
    needProject();
    let output = "";
    if (b.finish) {
      needProtocol("1.5.1");
      const r = await runClass(["finish", ...(b.force ? ["--force"] : [])]);
      output = `${r.stdout}${r.stderr}`.trim().replace(/^class: /m, "");
      if (r.code) { kick(); throw httpError(400, output); }
    }
    const name = path.basename(P.root);
    P = null; conf.last = null; saveConf(conf); cache.clear(); kick();
    return { ok: true, name, output };
  },
  "POST /api/forget": async (b) => { conf.recent = conf.recent.filter((p) => path.resolve(p) !== path.resolve(String(b.path))); saveConf(conf); return { ok: true }; },
  "GET /api/files": async () => {
    needProject();
    const r = await git(P.root, ["ls-files", "-z"]);
    const files = r.stdout.split("\0").filter(Boolean);
    return { files: files.slice(0, 50000), truncated: files.length > 50000, win: WIN };
  },
  "GET /api/diff": async (_, url) => cardDiff(url.searchParams.get("card")),
  "GET /api/exam": async (_, url) => { // the exam's text, and the page as it was at the end of it
    needProject();
    const id = String(url.searchParams.get("card") || "");
    if (!/^[A-Za-z0-9._-]+$/.test(id)) throw httpError(400, "Which card?");
    let shot = null; try { shot = `data:image/png;base64,${fs.readFileSync(shotFile(P.dir, id)).toString("base64")}`; } catch {}
    return { text: examText(P.root, id), shot };
  },
  "POST /api/exam/check": async () => { // can this computer open a page and press a button in it?
    needProject(); needProtocol("1.9.0");
    const r = await runClass(["exam", "--check"], { timeout: 90000 });
    return { ok: r.code === 0, output: (r.stdout || r.stderr).trim().replace(/^class: /, "") };
  },
  "POST /api/ok": async (b) => { needProject(); return { job: startJob(`Approve card ${b.card}`, ["ok", String(b.card)]) }; },
  "POST /api/no": async (b) => {
    needProject();
    if (!String(b.reason || "").trim()) throw httpError(400, "Say what must change, so the agent knows what to fix.");
    const r = await runClass(["no", String(b.card), ...textArg(String(b.reason))]); kick();
    if (r.code) throw httpError(400, (r.stderr || r.stdout).trim().replace(/^class: /, ""));
    return { ok: true, output: r.stdout.trim() };
  },
  "POST /api/give": async (b) => {
    needProject();
    const r = await runClass(["give", String(b.card), String(b.to)]); kick();
    if (r.code) throw httpError(400, (r.stderr || r.stdout).trim().replace(/^class: /, ""));
    return { ok: true, output: r.stdout.trim() };
  },
  "POST /api/glue": async () => { needProject(); needProtocol(); return { job: startJob("Glue the tray", ["glue"]) }; },
  "POST /api/mail": async (b) => {
    needProject();
    const to = String(b.to || "").trim(), text = String(b.text || "").trim();
    if (!to || !text) throw httpError(400, "Choose who gets the message and write it.");
    const r = await runClass(["mail", to, ...textArg(text)]); kick();
    if (r.code) throw httpError(400, (r.stderr || r.stdout).trim().replace(/^class: /, ""));
    return { ok: true, output: r.stdout.trim() };
  },
  "POST /api/mail/read": async (b) => {
    needProject();
    const inbox = path.join(P.dir, "mail", "teacher"), read = path.join(inbox, "read");
    fs.mkdirSync(read, { recursive: true });
    const files = b.file ? [path.basename(String(b.file))] : fs.readdirSync(inbox).filter((f) => f.endsWith(".md"));
    for (const f of files) try { fs.renameSync(path.join(inbox, f), path.join(read, f)); } catch {}
    kick(); return { ok: true, moved: files.length };
  },
  "POST /api/board/check": async (b) => validateText(JSON.stringify(b.board ?? null)),
  "POST /api/board/save": async (b) => saveBoard(b.board, { commit: b.commit !== false, message: b.message }),
  "POST /api/desk": async (b) => {
    needProject(); needProtocol();
    const names = (Array.isArray(b.names) ? b.names : [b.name]).map(String).filter(Boolean);
    if (!names.length) throw httpError(400, "Which agent?");
    return { job: startJob(`Set up the desk for ${names.join(", ")}`, ["desk", names.join(",")], { glueLog: false }) };
  },
  "POST /api/desks": async (b) => { // numbered desks: desk-1 … desk-n (adding more keeps the ones you have)
    needProject(); needProtocol("1.8.0");
    const n = Number(b.count);
    if (!Number.isInteger(n) || n < 1 || n > 50) throw httpError(400, "How many desks? 1 to 50.");
    return { job: startJob(`Make ${n} desks`, ["desk", String(n)], { glueLog: false }) };
  },
  "POST /api/board/close": async () => { // all glued, but the lead left the board open: the agents keep waiting until it is closed
    needProject(); needProtocol("1.7.1");
    const r = await runClass(["plan", "close"]); kick();
    if (r.code) throw httpError(400, (r.stderr || r.stdout).replace(/^class: /, "").trim());
    return { ok: true, output: r.stdout.trim() };
  },
  "POST /api/start": async () => {
    needProject(); needProtocol("1.8.0");
    const r = await runClass(["start"]); kick();
    if (r.code) throw httpError(400, (r.stderr || r.stdout).replace(/^class: /, "").trim());
    return { ok: true, output: r.stdout.trim() };
  },
  "POST /api/verify": async (b) => verifyAgent(needName(b.name)),
  "GET /api/connect": async (_, url) => agentConfig(needName(url.searchParams.get("name"))),
  "GET /api/fs": async (_, url) => listDirs(url.searchParams.get("path") || ""),
  "POST /api/wizard/inspect": async (b) => inspectFolder(b.path),
  "POST /api/wizard/apply": async (b) => applyWizard(b),
  "POST /api/protocol/update": async () => updateProtocol(),
  "GET /api/jobs": async () => ({ jobs: [...jobs.values()].slice(-20) }),
  "POST /api/a2a/start": async (b) => { // the A2A server runs on its own, like the glue: closing this app does not stop it
    needProject(); needProtocol("1.6.0");
    const cur = readJSON(path.join(P.dir, "a2a.json"), {}) || {};
    if (cur.server?.pid && pidAlive(cur.server.pid)) return { ok: true, url: cur.server.url, already: true };
    fs.mkdirSync(P.dir, { recursive: true });
    const logFile = path.join(P.dir, "a2a.log"), fd = fs.openSync(logFile, "a");
    fs.appendFileSync(logFile, `\n[${now()}] started from the Teacher's Desk\n`);
    const child = spawn(process.execPath, [path.join(P.root, "class.mjs"), "a2a", "serve", ...(b.port ? ["--port", String(b.port)] : [])], { cwd: P.root, detached: true, stdio: ["ignore", fd, fd], env: classEnv(), windowsHide: true });
    child.unref(); fs.closeSync(fd);
    for (let i = 0; i < 60; i++) {
      await sleep(100);
      const c = readJSON(path.join(P.dir, "a2a.json"), {}) || {};
      if (c.server?.pid === child.pid && pidAlive(child.pid)) { kick(); return { ok: true, url: c.server.url }; }
      if (child.exitCode !== null) break;
    }
    throw httpError(500, `The A2A server did not start:\n${tailText(logFile, 2000).trim().split("\n").slice(-6).join("\n")}`);
  },
  "POST /api/a2a/stop": async () => { needProject(); const r = await runClass(["a2a", "stop"]); kick(); if (r.code) throw httpError(400, (r.stderr || r.stdout).trim()); return { ok: true, output: r.stdout.trim() }; },
  "POST /api/a2a/key": async (b) => {
    needProject(); needProtocol("1.6.0");
    const r = await runClass(["a2a", "key", String(b.name || ""), ...(b.remove ? ["--remove"] : [])]); kick();
    if (r.code) throw httpError(400, (r.stderr || r.stdout).replace(/^class: /, "").trim());
    const c = readJSON(path.join(P.dir, "a2a.json"), {}) || {};
    return { ok: true, key: b.remove ? null : c.keys?.[b.name] || null, url: c.server?.url || `http://127.0.0.1:${c.port || 41241}`, output: r.stdout.trim() };
  },
  "POST /api/a2a/peer": async (b) => {
    needProject(); needProtocol("1.6.0");
    const args = ["a2a", "peer", String(b.name || "")];
    if (b.remove) args.push("--remove"); else { args.push(String(b.url || "")); if (b.key) args.push("--key", String(b.key)); }
    const r = await runClass(args); kick();
    if (r.code) throw httpError(400, (r.stderr || r.stdout).replace(/^class: /, "").trim());
    return { ok: true, output: r.stdout.trim() };
  },
};

// ------------------------------------------------------------------ http server
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".json": "application/json" };
function sendJSON(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on("data", (c) => { size += c.length; if (size > 8e6) { reject(httpError(413, "Too much data.")); req.destroy(); } else chunks.push(c); });
    req.on("end", () => { if (!chunks.length) return resolve({}); try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8"))); } catch { reject(httpError(400, "The request is not valid JSON.")); } });
    req.on("error", reject);
  });
}
let PORT = Number(OPT.port) || 4747;
const server = http.createServer(async (req, res) => {
  try {
    const host = String(req.headers.host || "");
    if (!new RegExp(`^(127\\.0\\.0\\.1|localhost|\\[::1\\]):${PORT}$`).test(host)) { res.writeHead(403); return res.end("Forbidden"); } // no DNS rebinding
    const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
    if (url.pathname.startsWith("/api/")) {
      const token = req.headers["x-token"] || url.searchParams.get("token");
      const tb = Buffer.from(String(token || "")), kb = Buffer.from(TOKEN);
      if (tb.length !== kb.length || !crypto.timingSafeEqual(tb, kb)) return sendJSON(res, 401, { error: "Reload the page: the app was restarted." });
      if (url.pathname === "/api/events") {
        res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", connection: "keep-alive", "x-accel-buffering": "no" });
        res.write("retry: 2000\n\n");
        clients.add(res); req.on("close", () => clients.delete(res));
        const snap = await buildSnapshot(); const s = JSON.stringify(snap); lastSent = s; lastBuild = Date.now();
        if (res.destroyed || res.writableEnded) { clients.delete(res); return; } // the page closed while the snapshot was built
        try {
          res.write(`event: snapshot\ndata: ${s}\n\n`);
          for (const j of [...jobs.values()].filter((j) => j.state === "running")) res.write(`event: job\ndata: ${JSON.stringify(j)}\n\n`);
        } catch { clients.delete(res); }
        return;
      }
      const handler = routes[`${req.method} ${url.pathname}`];
      if (!handler) return sendJSON(res, 404, { error: `No such action: ${req.method} ${url.pathname}` });
      if (req.method === "POST" && !/^application\/json/.test(String(req.headers["content-type"] || ""))) return sendJSON(res, 415, { error: "Send JSON." });
      const body = req.method === "POST" ? await readBody(req) : {};
      const result = await handler(body, url);
      return sendJSON(res, 200, result ?? { ok: true });
    }
    let rel;
    try { rel = decodeURIComponent(url.pathname); } catch { res.writeHead(400, { "content-type": "text/plain; charset=utf-8" }); return res.end("Bad address."); }
    if (rel === "/" || rel === "/index.html") {
      const html = fs.readFileSync(path.join(UI_DIR, "index.html"), "utf8").replace("%%TOKEN%%", TOKEN).replaceAll("%%VERSION%%", APP_VERSION);
      res.writeHead(200, { "content-type": TYPES[".html"], "cache-control": "no-store", "x-frame-options": "DENY", "content-security-policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; script-src 'self'" });
      return res.end(html);
    }
    const file = path.resolve(UI_DIR, "." + rel);
    if (!file.startsWith(UI_DIR + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); return res.end("Not found"); }
    res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream", "cache-control": "no-store" });
    fs.createReadStream(file).pipe(res);
  } catch (e) {
    const status = e.status || 500;
    if (status === 500) process.stderr.write(`[teacher] ${e.stack || e}\n`);
    if (!res.headersSent) sendJSON(res, status, { error: e.message || String(e), ...(e.data ? { data: e.data } : {}) });
  }
});
server.requestTimeout = 0;

function openBrowser(url) {
  try {
    const cmd = WIN ? "cmd" : process.platform === "darwin" ? "open" : "xdg-open";
    const args = WIN ? ["/c", "start", "", url] : [url];
    spawn(cmd, args, { detached: true, stdio: "ignore", windowsHide: true }).unref();
  } catch {}
}

async function main() {
  const start = POS[0] || conf.last;
  if (start) {
    const r = await openProject(start);
    if (!r.ok && POS[0]) process.stdout.write(`(${POS[0]} is not a classroom yet — you can set it up in the app.)\n`);
  }
  let bound = false;
  for (let attempt = 0; attempt < 20; attempt++) {
    const ok = await new Promise((resolve) => {
      server.once("error", (e) => { if (e.code === "EADDRINUSE") resolve(false); else { process.stderr.write(String(e) + "\n"); process.exit(1); } });
      server.listen(PORT, "127.0.0.1", () => resolve(true));
    });
    if (ok) { bound = true; break; }
    PORT++;
  }
  if (!bound) { process.stderr.write(`\nThe Teacher's Desk could not start: ports ${PORT - 20}–${PORT - 1} are all in use. Close another copy of it, or start it with --port <number>.\n\n`); process.exit(1); }
  const url = `http://127.0.0.1:${PORT}/`;
  process.stdout.write(`\nTeacher's Desk v${APP_VERSION} is running: ${url}\n${P ? `Project: ${P.root}\n` : "No project open yet — choose one in the app.\n"}Keep this window open while you work. Press Ctrl+C to stop.\n\n`);
  if (!OPT["no-open"]) openBrowser(url);
}
process.on("SIGINT", () => { for (const c of clients) try { c.end(); } catch {} process.exit(0); });
main();
