// TRS Classroom v1.8.0 — numbered desks, "connect", and the Start button.
// Run:  node --test tests/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { execFileSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(HERE, "..");

function sh(cwd, cmd, args) { return execFileSync(cmd, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }); }
function project(board, { teacherApp = false } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "trs18-")), dir = path.join(root, "proj");
  fs.mkdirSync(dir);
  sh(dir, "git", ["init", "-q", "-b", "main"]);
  sh(dir, "git", ["config", "user.name", "teacher"]); sh(dir, "git", ["config", "user.email", "t@x"]);
  fs.copyFileSync(path.join(SRC, "class.mjs"), path.join(dir, "class.mjs"));
  if (teacherApp) { fs.copyFileSync(path.join(SRC, "teacher.mjs"), path.join(dir, "teacher.mjs")); fs.cpSync(path.join(SRC, "teacher"), path.join(dir, "teacher"), { recursive: true }); }
  fs.writeFileSync(path.join(dir, "board.json"), JSON.stringify({ main: "main", test: "node -e \"process.exit(0)\"", ...board }, null, 2));
  fs.mkdirSync(path.join(dir, "src")); fs.writeFileSync(path.join(dir, "src", "base.js"), "export const base = 1;\n");
  sh(dir, "git", ["add", "-A"]); sh(dir, "git", ["commit", "-qm", "start"]);
  return dir;
}
const ENV = () => { const e = { ...process.env, CLASS_TICK_SEC: "1" }; for (const k of ["CLASS_NAME", "NODE_TEST_CONTEXT", "CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "CURSOR_TRACE_ID", "CURSOR_AGENT", "TERM_PROGRAM"]) delete e[k]; return e; };
function cls(cwd, args) {
  try { return { code: 0, out: execFileSync(process.execPath, [path.join(cwd, "class.mjs"), ...args], { cwd, encoding: "utf8", env: ENV(), stdio: ["ignore", "pipe", "pipe"] }) }; }
  catch (e) { return { code: e.status, out: `${e.stdout || ""}${e.stderr || ""}` }; }
}
function clsAsync(cwd, args) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [path.join(cwd, "class.mjs"), ...args], { cwd, env: ENV() });
    let out = ""; p.stdout.on("data", (d) => (out += d)); p.stderr.on("data", (d) => (out += d));
    p.on("close", (code) => resolve({ code, out }));
  });
}
const T = (dir, ...a) => cls(dir, a);
const deskOf = (dir, n) => path.join(path.dirname(dir), `${path.basename(dir)}-desk-${n}`); // desk-2 → <proj>-desk-2
const D = (dir, n, ...a) => cls(deskOf(dir, n), a);
const state = (dir) => JSON.parse(fs.readFileSync(path.join(dir, ".git", "classroom", "state.json"), "utf8"));
const reg = (dir, name) => JSON.parse(fs.readFileSync(path.join(dir, ".git", "classroom", "agents", `${name}.json`), "utf8"));
const CARDS = [{ id: "1", role: "a", do: "x" }, { id: "2", role: "b", do: "y" }];
const ROLES = { a: ["src/a/**"], b: ["src/b/**"] };

test("desk 3 makes desk-1 … desk-3 next to the project, and the class waits for start", () => {
  const dir = project({ roles: ROLES, cards: CARDS });
  const r = T(dir, "desk", "3");
  assert.equal(r.code, 0, r.out);
  for (const n of [1, 2, 3]) {
    const d = deskOf(dir, n);
    assert.ok(fs.existsSync(path.join(d, ".git")), `desk ${n} exists at ${d}`);
    assert.equal(fs.readFileSync(path.join(d, ".classname"), "utf8").trim(), `desk-${n}`);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(d, ".claude", "settings.local.json"), "utf8")).enabledMcpjsonServers, ["classroom"], "Claude Code will not ask about the classroom server");
    assert.equal(sh(d, "git", ["status", "--porcelain"]), "", "the per-desk files never show up in git");
  }
  assert.deepEqual(state(dir).desks, { "desk-1": 1, "desk-2": 2, "desk-3": 3 });
  assert.equal(state(dir).gate, true);
  assert.match(r.out, /connect/); assert.match(r.out, /start/i);
  const t = D(dir, 1, "take");
  assert.equal(t.code, 0); assert.match(t.out, /not started yet/); assert.equal(Object.keys(state(dir).cards).length, 0, "nobody gets a card before Start");
  assert.match(T(dir, "start").out, /started/);
  assert.match(D(dir, 1, "take").out, /^Card 1 \[a\]/m);
  assert.match(D(dir, 2, "take").out, /^Card 2 \[b\]/m);
  assert.match(T(dir, "start").out, /already started/);
  const more = T(dir, "desk", "4"); // adding a desk later keeps the others and never closes the gate again
  assert.equal(more.code, 0, more.out); assert.match(more.out, /made\s+desk-4/); assert.match(more.out, /ready\s+desk-1/);
  assert.equal(state(dir).desks["desk-4"], 4);
  assert.match(D(dir, 4, "take").out, /Nothing ready|No cards are left|sleeps|waits/);
});

test("desk 2 --now does not wait; a class with named desks never waits", () => {
  const a = project({ roles: ROLES, cards: CARDS });
  T(a, "desk", "2", "--now");
  assert.ok(!state(a).gate || state(a).started);
  assert.match(D(a, 1, "take").out, /^Card 1/m);
  const b = project({ roles: ROLES, agents: { claude: {}, cursor: {} }, cards: CARDS });
  T(b, "desk", "claude,cursor");
  assert.equal(state(b).gate, undefined);
  assert.match(cls(deskOf(b, "claude"), ["take"]).out, /^Card 1/m);
});

test("connect: the agent learns who it is, shows as connected, and its tool is remembered", () => {
  const dir = project({ roles: ROLES, agents: { claude: {} }, cards: CARDS }); // a board that lists agents by name still welcomes numbered desks
  T(dir, "desk", "2");
  const c = D(dir, 2, "connect", "--tool", "cursor");
  assert.equal(c.code, 0, c.out);
  assert.match(c.out, /Connected: you are desk-2 \(Cursor\), at desk 2/);
  assert.match(c.out, /PORT=4002/);
  assert.match(c.out, /take --wait 9/); assert.match(c.out, /not started yet/);
  const r = reg(dir, "desk-2");
  assert.equal(r.via, "cli"); assert.equal(r.tool, "cursor"); assert.ok(Date.now() - Date.parse(r.lastSeen) < 60000);
  assert.match(fs.readFileSync(path.join(dir, ".git", "classroom", "log.jsonl"), "utf8"), /"event":"CONNECT".*"tool":"cursor"/);
  assert.match(D(dir, 1, "connect", "--tool", "claude").out, /\(Claude Code\)[\s\S]*next session/);
  assert.match(D(dir, 1, "connect", "--tool", "agy").out, /\(Antigravity\)[\s\S]*mcp_config/);
  const outside = cls(dir, ["connect", "--as", "desk-1"]);
  assert.notEqual(outside.code, 0); assert.match(outside.out, /inside your desk folder/);
  // an MCP server already serving this desk: connect says to use the tools
  fs.writeFileSync(path.join(dir, ".git", "classroom", "agents", "desk-1.json"), JSON.stringify({ name: "desk-1", via: "mcp", pid: 1, lastSeen: new Date().toISOString(), client: { name: "claude-code" } }));
  assert.match(D(dir, 1, "connect", "--tool", "claude-code").out, /tools \(MCP\) are connected in this session/);
  assert.equal(reg(dir, "desk-1").via, "mcp", "the live MCP record is kept");
});

test("take --wait waits through the gate and gets a card as soon as the teacher starts", async () => {
  const dir = project({ roles: ROLES, cards: CARDS });
  T(dir, "desk", "1");
  const t0 = Date.now(), p = clsAsync(deskOf(dir, 1), ["take", "--wait", "1"]);
  await new Promise((r) => setTimeout(r, 2500));
  assert.equal(Object.keys(state(dir).cards).length, 0);
  assert.equal(reg(dir, "desk-1").waiting, true, "a waiting agent shows as connected and waiting");
  T(dir, "start");
  const r = await p;
  assert.match(r.out, /not started yet[\s\S]*Card 1/);
  assert.ok(Date.now() - t0 < 20000, "it did not wait for the whole minute");
  assert.equal(reg(dir, "desk-1").waiting, false);
});

test("finish clears the gate: the next term waits for Start again", () => {
  const dir = project({ roles: ROLES, cards: [{ id: "1", role: "a", do: "x" }] });
  T(dir, "desk", "1"); T(dir, "start");
  D(dir, 1, "take"); fs.mkdirSync(path.join(deskOf(dir, 1), "src", "a"), { recursive: true }); fs.writeFileSync(path.join(deskOf(dir, 1), "src", "a", "x.js"), "1\n");
  const d = D(dir, 1, "done", "x"); assert.equal(d.code, 0, d.out);
  for (let i = 0; i < 40 && state(dir).cards["1"]?.status !== "landed"; i++) execFileSync(process.execPath, ["-e", "setTimeout(()=>{},250)"]);
  assert.equal(state(dir).cards["1"].status, "landed");
  const f = T(dir, "finish"); assert.equal(f.code, 0, f.out);
  assert.equal(state(dir).gate, undefined); assert.equal(state(dir).started, undefined);
});

// ---------------------------------------------------------------- the Teacher's Desk
function req(port, method, p, { token, body } = {}) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const r = http.request({ host: "127.0.0.1", port, method, path: p, headers: { ...(token ? { "x-token": token } : {}), ...(data ? { "content-type": "application/json", "content-length": Buffer.byteLength(data) } : {}) } }, (res) => {
      let t = ""; res.on("data", (d) => (t += d)); res.on("end", () => resolve({ status: res.statusCode, text: t }));
    });
    r.on("error", reject); if (data) r.write(data); r.end();
  });
}
test("Teacher's Desk: the gate, a connected command-line agent, Start, and Add a desk", async () => {
  const dir = project({ roles: ROLES, cards: CARDS }, { teacherApp: true });
  T(dir, "desk", "2");
  D(dir, 1, "connect", "--tool", "cursor");
  const port = 48600 + Math.floor(Math.random() * 1000);
  const app = spawn(process.execPath, [path.join(dir, "teacher.mjs"), dir, "--port", String(port), "--no-open"], { cwd: dir, env: ENV(), stdio: ["ignore", "pipe", "pipe"] });
  try {
    let page = null;
    for (let i = 0; i < 200 && !page; i++) { await new Promise((r) => setTimeout(r, 150)); try { const g = await req(port, "GET", "/"); if (g.status === 200) page = g.text; } catch {} }
    assert.ok(page, "the app started");
    const token = /[0-9a-f]{36}/.exec(page)[0];
    let S = JSON.parse((await req(port, "GET", "/api/snapshot", { token })).text);
    assert.deepEqual(S.start, { gate: true, started: null });
    const d1 = S.agents.find((a) => a.name === "desk-1"), d2 = S.agents.find((a) => a.name === "desk-2");
    assert.equal(d1.numbered, true);
    assert.equal(d1.connection.state, "online"); assert.equal(d1.connection.via, "cli"); assert.equal(d1.connection.tool, "cursor");
    assert.equal(d1.desk.path, deskOf(dir, 1)); assert.equal(d1.desk.exists, true);
    assert.equal(d2.connection.state, "never");
    const st = await req(port, "POST", "/api/start", { token, body: {} });
    assert.equal(st.status, 200, st.text); assert.match(JSON.parse(st.text).output, /started/);
    assert.ok(state(dir).started);
    const add = await req(port, "POST", "/api/desks", { token, body: { count: 3 } });
    assert.equal(add.status, 200, add.text);
    for (let i = 0; i < 60 && !fs.existsSync(path.join(deskOf(dir, 3), ".classname")); i++) await new Promise((r) => setTimeout(r, 200));
    assert.ok(fs.existsSync(path.join(deskOf(dir, 3), ".classname")), "desk-3 was made");
    assert.equal((await req(port, "POST", "/api/desks", { token, body: { count: 0 } })).status, 400);
  } finally { app.kill(); }
});

// ---------------------------------------------------------------- 1.8.1
test("1.8.1: a gold card without \"try\" warns; plan edit --try sets it; the lead's gold news quotes it", () => {
  const dir = project({ roles: ROLES, lead: "desk-1", cards: [{ id: "1", role: "a", do: "x", gold: true }] });
  const v = T(dir, "validate");
  assert.match(v.out, /no "try"/);
  T(dir, "desk", "2", "--now");
  assert.match(D(dir, 1, "whoami").out, /START NOW: run\s+lead/);
  D(dir, 1, "lead"); // the lead starts
  const e = D(dir, 1, "plan", "edit", "1", "--try", "double-click web/index.html");
  assert.equal(e.code, 0, e.out);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, "board.json"), "utf8")).cards[0].try, "double-click web/index.html");
  assert.doesNotMatch(T(dir, "validate").out, /no "try"/);
  D(dir, 2, "take"); fs.mkdirSync(path.join(deskOf(dir, 2), "src", "a"), { recursive: true }); fs.writeFileSync(path.join(deskOf(dir, 2), "src", "a", "x.js"), "1\n");
  assert.equal(D(dir, 2, "done", "x").code, 0);
  for (let i = 0; i < 40 && state(dir).cards["1"]?.status !== "gold-wait"; i++) execFileSync(process.execPath, ["-e", "setTimeout(()=>{},250)"]);
  assert.equal(state(dir).cards["1"].status, "gold-wait");
  assert.match(D(dir, 1, "lead").out, /try it like this: double-click web\/index\.html/);
  assert.notEqual(cls(dir, ["validate", "--file", path.join(dir, "nope.json")]).code, undefined);
});

function mcp(cwd, deskDir, clientName) { // a tiny MCP client
  const p = spawn(process.execPath, [path.join(cwd, "class.mjs"), "mcp", "--desk", deskDir], { cwd: deskDir, env: { ...ENV(), CLASS_AGY_WAIT_SEC: "2" } });
  let buf = "", id = 0; const waiting = new Map();
  p.stdout.on("data", (d) => { buf += d; let i; while ((i = buf.indexOf("\n")) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); try { const m = JSON.parse(line); if (waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); } } catch {} } });
  const call = (method, params) => new Promise((r) => { const n = ++id; waiting.set(n, r); p.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: n, method, params }) + "\n"); });
  return { call, close: () => p.kill(), init: () => call("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: clientName, version: "1" } }) };
}
test("1.8.1: Antigravity waits in short calls and is told to call again; others keep long waits", async () => {
  const dir = project({ roles: ROLES, cards: CARDS });
  T(dir, "desk", "1"); // gated: take waits
  const agy = mcp(dir, deskOf(dir, 1), "antigravity-client");
  try {
    const init = await agy.init();
    assert.match(init.result.instructions, /call it again at once/);
    const t0 = Date.now();
    const r = await agy.call("tools/call", { name: "take", arguments: { wait_seconds: 1800 } });
    assert.ok(Date.now() - t0 < 15000, "Antigravity's wait was cut short on purpose");
    assert.match(r.result.content[0].text, /Nothing arrived in 2 seconds\. Call take again now/);
  } finally { agy.close(); }
});

test("1.8.1: Teacher's Desk closes a board the lead left open", async () => {
  const dir = project({ roles: ROLES, lead: "desk-1", cards: [{ id: "1", role: "a", do: "x" }] }, { teacherApp: true });
  const port = 49700 + Math.floor(Math.random() * 200);
  const app = spawn(process.execPath, [path.join(dir, "teacher.mjs"), dir, "--port", String(port), "--no-open"], { cwd: dir, env: ENV(), stdio: ["ignore", "pipe", "pipe"] });
  try {
    let page = null;
    for (let i = 0; i < 200 && !page; i++) { await new Promise((r) => setTimeout(r, 150)); try { const g = await req(port, "GET", "/"); if (g.status === 200) page = g.text; } catch {} }
    const token = /[0-9a-f]{36}/.exec(page)[0];
    const r = await req(port, "POST", "/api/board/close", { token, body: {} });
    assert.equal(r.status, 200, r.text);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, "board.json"), "utf8")).closed, true);
  } finally { app.kill(); }
});

test("1.8.2: an MCP server whose project was deleted stops instead of creating the folders again", async () => {
  const dir = project({ roles: ROLES, cards: CARDS });
  T(dir, "desk", "1");
  const p = spawn(process.execPath, [path.join(dir, "class.mjs"), "mcp", "--desk", deskOf(dir, 1)], { cwd: deskOf(dir, 1), env: { ...ENV(), CLASS_BEAT_SEC: "1" } });
  const exited = new Promise((r) => p.on("exit", (code) => r(code)));
  p.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "antigravity-client", version: "1" } } }) + "\n");
  await new Promise((r) => setTimeout(r, 1500));
  assert.ok(fs.existsSync(path.join(dir, ".git", "classroom", "agents", "desk-1.json")));
  fs.rmSync(path.dirname(dir), { recursive: true, force: true }); // the teacher deletes everything
  const code = await Promise.race([exited, new Promise((r) => setTimeout(() => r("still running"), 8000))]);
  if (code === "still running") p.kill();
  assert.equal(code, 0, "the server stopped by itself");
  assert.ok(!fs.existsSync(dir), "the project folder did not come back");
});
