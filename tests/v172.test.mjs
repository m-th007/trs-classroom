// TRS Classroom v1.7.2 — tests for the fixes from the code review (state safety, locks, globs, inputs, timeouts, the Teacher's Desk).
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
const VERIFY = `import fs from "node:fs";
const bad = (fs.existsSync("src") ? fs.readdirSync("src") : []).find((f) => fs.statSync("src/" + f).isFile() && fs.readFileSync("src/" + f, "utf8").includes("BROKEN"));
if (bad) { console.log("AssertionError: src/" + bad + " is broken"); process.exit(1); }
console.log("all passing");
`;

function sh(cwd, cmd, args) { return execFileSync(cmd, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }); }
function project(board, { teacherApp = false } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "trs172-")), dir = path.join(root, "proj");
  fs.mkdirSync(dir);
  sh(dir, "git", ["init", "-q", "-b", "main"]);
  sh(dir, "git", ["config", "user.name", "teacher"]); sh(dir, "git", ["config", "user.email", "t@x"]);
  fs.copyFileSync(path.join(SRC, "class.mjs"), path.join(dir, "class.mjs"));
  if (teacherApp) { fs.copyFileSync(path.join(SRC, "teacher.mjs"), path.join(dir, "teacher.mjs")); fs.cpSync(path.join(SRC, "teacher"), path.join(dir, "teacher"), { recursive: true }); }
  fs.writeFileSync(path.join(dir, "verify.mjs"), VERIFY);
  fs.writeFileSync(path.join(dir, "board.json"), JSON.stringify({ main: "main", test: "node verify.mjs", ...board }, null, 2));
  fs.mkdirSync(path.join(dir, "src")); fs.writeFileSync(path.join(dir, "src", "base.js"), "export const base = 1;\n");
  sh(dir, "git", ["add", "-A"]); sh(dir, "git", ["commit", "-qm", "start"]);
  return dir;
}
const ENV = () => { const e = { ...process.env, CLASS_TICK_SEC: "1" }; delete e.CLASS_NAME; delete e.NODE_TEST_CONTEXT; return e; };
function cls(cwd, args, name = null) {
  const env = ENV(); if (name) env.CLASS_NAME = name;
  try { return { code: 0, out: execFileSync(process.execPath, [path.join(cwd, "class.mjs"), ...args], { cwd, encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"] }) }; }
  catch (e) { return { code: e.status, out: `${e.stdout || ""}${e.stderr || ""}` }; }
}
function clsAsync(cwd, args, name = null) { // many at once, like agents racing
  return new Promise((resolve) => {
    const env = ENV(); if (name) env.CLASS_NAME = name;
    const p = spawn(process.execPath, [path.join(cwd, "class.mjs"), ...args], { cwd, env });
    let out = ""; p.stdout.on("data", (d) => (out += d)); p.stderr.on("data", (d) => (out += d));
    p.on("close", (code) => resolve({ code, out }));
  });
}
const T = (dir, ...a) => cls(dir, a);
const desk = (dir, name) => path.join(path.dirname(dir), `${path.basename(dir)}-desk-${name}`);
const A = (dir, name, ...a) => cls(fs.existsSync(desk(dir, name)) ? desk(dir, name) : dir, a, name);
const write = (d, rel, text) => { fs.mkdirSync(path.dirname(path.join(d, rel)), { recursive: true }); fs.writeFileSync(path.join(d, rel), text); };
const statePath = (dir) => path.join(dir, ".git", "classroom", "state.json");
const state = (dir) => JSON.parse(fs.readFileSync(statePath(dir), "utf8"));
const board = (dir) => JSON.parse(fs.readFileSync(path.join(dir, "board.json"), "utf8"));
const alivePid = (pid) => { // a killed process may linger as a zombie until it is reaped: that counts as stopped
  try { process.kill(pid, 0); } catch { return false; }
  try { return !/\) Z /.test(fs.readFileSync(`/proc/${pid}/stat`, "utf8")); } catch { return true; }
};

// ---------------------------------------------------------------- state safety
test("a damaged state file stops the command and is never overwritten with an empty state", () => {
  const dir = project({ roles: { core: ["src/**"] }, agents: { a: {} }, cards: [{ id: "1", role: "core", do: "x" }] });
  A(dir, "a", "take");
  const before = fs.readFileSync(statePath(dir), "utf8");
  assert.match(before, /"doing"/);
  const copy = statePath(dir).replace("state.json", "state.good.json"), good = fs.readFileSync(copy, "utf8");
  fs.writeFileSync(statePath(dir), before.slice(0, 40)); fs.writeFileSync(copy, "{"); // half a file, and since 1.9.1 its copy is damaged too
  const r = A(dir, "a", "status");
  assert.notEqual(r.code, 0); assert.match(r.out, /cannot be read/);
  assert.equal(fs.readFileSync(statePath(dir), "utf8"), before.slice(0, 40), "the file is left as it was, not replaced by an empty class");
  fs.writeFileSync(statePath(dir), before); fs.writeFileSync(copy, good);
  assert.match(A(dir, "a", "status").out, /doing|working|Card 1/i);
});

// ---------------------------------------------------------------- concurrency
test("many agents taking at the same moment: every card goes to exactly one agent", async () => {
  const roles = { a: ["src/a/**"], b: ["src/b/**"], c: ["src/c/**"] }, agents = {};
  for (let i = 1; i <= 8; i++) agents[`w${i}`] = {};
  const dir = project({ roles, agents, cards: [{ id: "1", role: "a", do: "x" }, { id: "2", role: "b", do: "y" }, { id: "3", role: "c", do: "z" }] });
  T(dir, "desk", Object.keys(agents).join(","));
  const res = await Promise.all(Object.keys(agents).map((n) => clsAsync(desk(dir, n), ["take"], n)));
  assert.ok(res.every((r) => r.code === 0), res.map((r) => r.out).join("\n---\n"));
  const st = state(dir), holders = Object.values(st.cards).filter((c) => c.status === "doing").map((c) => c.holder);
  assert.equal(holders.length, 3, "three cards, three holders");
  assert.equal(new Set(holders).size, 3, "no agent holds two cards, no card has two holders");
  assert.equal(res.filter((r) => /^Card \d/m.test(r.out)).length, 3, "exactly three agents were told they have a card");
});

test("a stale lock left by a crash is broken, and racing breakers still give each card to one agent", async () => {
  const roles = { a: ["src/a/**"], b: ["src/b/**"] }, agents = { w1: {}, w2: {}, w3: {}, w4: {}, w5: {}, w6: {} };
  const dir = project({ roles, agents, cards: [{ id: "1", role: "a", do: "x" }, { id: "2", role: "b", do: "y" }] });
  T(dir, "desk", Object.keys(agents).join(","));
  const lock = path.join(dir, ".git", "classroom", "state.lock");
  fs.mkdirSync(lock); const old = new Date(Date.now() - 120000); fs.utimesSync(lock, old, old); // a crashed holder, 2 minutes ago
  const res = await Promise.all(Object.keys(agents).map((n) => clsAsync(desk(dir, n), ["take"], n)));
  assert.ok(res.every((r) => r.code === 0), res.map((r) => r.out).join("\n---\n"));
  const holders = Object.values(state(dir).cards).filter((c) => c.status === "doing").map((c) => c.holder);
  assert.equal(holders.length, 2); assert.equal(new Set(holders).size, 2);
  assert.ok(!fs.existsSync(lock) && !fs.existsSync(`${lock}.break`), "no lock is left behind");
});

test("board changes made at the same moment are never lost: each one lands, or says the board was busy", async () => {
  const dir = project({ roles: { core: ["src/**"] }, cards: [] });
  const res = await Promise.all([1, 2, 3, 4, 5, 6].map((i) => clsAsync(dir, ["plan", "add", "--role", "core", "--id", `c${i}`, "--do", `card ${i}`])));
  const okIds = res.map((r, i) => (r.code === 0 ? `c${i + 1}` : null)).filter(Boolean);
  for (const r of res.filter((x) => x.code !== 0)) assert.match(r.out, /busy|changed while|run the command again/i, r.out);
  const onBoard = board(dir).cards.map((c) => c.id).sort();
  assert.deepEqual(onBoard, okIds.sort(), "the board holds exactly the changes that reported success");
  assert.ok(okIds.length >= 1);
});

// ---------------------------------------------------------------- globs
test("globRe: **/ matches whole folder names only (src/contest is not a test folder)", () => {
  const dir = project({ roles: { core: ["src/**"], api: ["**/api/**"] }, agents: { a: {} }, cards: [
    { id: "1", stage: 1, role: "core", do: "x" }, { id: "2", stage: 2, role: "core", do: "y" }, { id: "3", stage: 2, role: "api", do: "z" }] });
  A(dir, "a", "take"); write(desk(dir, "a"), "src/contest/app.js", "1\n"); write(desk(dir, "a"), "src/test/real.js", "1\n");
  assert.match(A(dir, "a", "done", "x").out, /glued/);
  A(dir, "a", "take"); // card 2: changing src/contest/app.js is not changing a test
  write(desk(dir, "a"), "src/contest/app.js", "2\n");
  let r = A(dir, "a", "done", "y"); assert.equal(r.code, 0, r.out); assert.match(r.out, /glued/);
  A(dir, "a", "take"); // card 3, badge **/api/**: src/myapi/x.js is NOT inside an api folder
  write(desk(dir, "a"), "src/myapi/x.js", "1\n");
  r = A(dir, "a", "done", "z"); assert.notEqual(r.code, 0); assert.match(r.out, /outside badge "api"/);
  fs.rmSync(path.join(desk(dir, "a"), "src/myapi"), { recursive: true });
  write(desk(dir, "a"), "src/api/x.js", "1\n");
  r = A(dir, "a", "done", "z"); assert.equal(r.code, 0, r.out);
});

test("the glue re-checks protected tests itself (a card that lost edit_tests before it was glued)", () => {
  const dir = project({ roles: { core: ["src/**", "tests/**"] }, agents: { a: {} }, cards: [
    { id: "1", stage: 1, role: "core", do: "x" }, { id: "2", stage: 2, role: "core", do: "y", edit_tests: true }] });
  A(dir, "a", "take"); write(desk(dir, "a"), "tests/t.test.js", "old\n");
  assert.match(A(dir, "a", "done", "x").out, /glued/);
  A(dir, "a", "take"); write(desk(dir, "a"), "tests/t.test.js", "new\n");
  const stick = path.join(dir, ".git", "classroom", "glue.lock");
  fs.mkdirSync(stick); // someone holds the glue stick: the card waits in the tray
  assert.match(A(dir, "a", "done", "y").out, /tray|in turn/i);
  const b = board(dir); delete b.cards[1].edit_tests; fs.writeFileSync(path.join(dir, "board.json"), JSON.stringify(b, null, 2)); // the teacher takes the permission back
  sh(dir, "git", ["commit", "-qam", "no more edit_tests"]);
  fs.rmSync(stick, { recursive: true });
  T(dir, "glue");
  const s = state(dir).cards["2"];
  assert.equal(s.status, "returned"); assert.match(s.reason, /Tests that are already on main were changed/);
});

// ---------------------------------------------------------------- inputs
test("mail can only go to a mailbox name (no path tricks)", () => {
  const dir = project({ roles: { core: ["src/**"] }, agents: { a: {} }, cards: [] });
  T(dir, "desk", "a");
  for (const bad of ["../../evil", "..", "a/b", "a\\b", "x..y/../z"]) {
    const r = A(dir, "a", "mail", bad, "hello"); assert.notEqual(r.code, 0, bad); assert.match(r.out, /not a mailbox/);
  }
  assert.ok(!fs.existsSync(path.join(dir, ".git", "evil")) && !fs.existsSync(path.join(dir, "evil")));
  assert.equal(A(dir, "a", "mail", "teacher", "hello").code, 0);
});

test('"--" ends the options: text that starts with -- stays text', () => {
  const dir = project({ roles: { core: ["src/**"] }, agents: { a: {} }, cards: [{ id: "1", role: "core", do: "x", gold: true }] });
  A(dir, "a", "take"); write(desk(dir, "a"), "src/core.js", "1\n");
  assert.match(A(dir, "a", "done", "x").out, /teacher/);
  const r = T(dir, "no", "1", "--", "--force is not allowed here, use a flag"); assert.equal(r.code, 0, r.out);
  assert.match(state(dir).cards["1"].reason, /--force is not allowed here, use a flag/);
  A(dir, "a", "mail", "teacher", "--", "--hello");
  const box = path.join(dir, ".git", "classroom", "mail", "teacher");
  assert.ok(fs.readdirSync(box).some((f) => fs.readFileSync(path.join(box, f), "utf8").includes("--hello")));
});

// ---------------------------------------------------------------- timeouts
test("a test that hangs is stopped at the board's time limit, with what it started, and the card comes back", async () => {
  const dir = project({ timeout: 0.05, roles: { core: ["src/**"] }, agents: { a: {} }, cards: [{ id: "1", role: "core", do: "x" }] });
  const b = board(dir); b.test = "node hang.mjs"; fs.writeFileSync(path.join(dir, "board.json"), JSON.stringify(b, null, 2));
  fs.writeFileSync(path.join(dir, "hang.mjs"), `import { spawn } from "node:child_process"; import fs from "node:fs";
const c = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" }); fs.writeFileSync("child.pid", String(c.pid));
setInterval(() => {}, 1000);\n`);
  sh(dir, "git", ["add", "-A"]); sh(dir, "git", ["commit", "-qm", "hanging test"]);
  A(dir, "a", "take"); write(desk(dir, "a"), "src/core.js", "1\n");
  const t0 = Date.now(), r = A(dir, "a", "done", "x");
  assert.ok(Date.now() - t0 < 60000, "the glue did not wait forever");
  const s = state(dir).cards["1"];
  assert.equal(s.status, "returned", r.out); assert.match(s.reason, /Stopped after 3 s/);
  const pidFile = path.join(path.dirname(dir), `${path.basename(dir)}-glue`, "child.pid");
  const pid = Number(fs.readFileSync(pidFile, "utf8"));
  for (let i = 0; i < 50 && alivePid(pid); i++) await new Promise((r2) => setTimeout(r2, 100));
  assert.equal(alivePid(pid), false, "the process the test started was stopped too (the whole tree)");
});

test('validate: "timeout" must be a number of minutes above 0', () => {
  const dir = project({ roles: {}, cards: [] });
  fs.writeFileSync(path.join(dir, "x.json"), JSON.stringify({ test: "npm test", timeout: "soon", roles: {}, cards: [] }));
  const e = JSON.parse(T(dir, "validate", "--file", "x.json", "--json").out).errors.map((x) => x.msg).join("\n");
  assert.match(e, /"timeout" is the minutes/);
});

// ---------------------------------------------------------------- finish
test("finish refuses desks with work that was never handed in, unless --force", () => {
  const dir = project({ roles: { core: ["src/**"] }, agents: { a: {} }, cards: [] });
  T(dir, "desk", "a"); write(desk(dir, "a"), "src/lost.js", "1\n");
  let r = T(dir, "finish"); assert.notEqual(r.code, 0); assert.match(r.out, /never handed in/);
  assert.ok(fs.existsSync(desk(dir, "a")));
  r = T(dir, "finish", "--force"); assert.equal(r.code, 0, r.out); assert.ok(!fs.existsSync(desk(dir, "a")));
});

// ---------------------------------------------------------------- the Teacher's Desk server
function req(port, method, p, { token, body } = {}) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const r = http.request({ host: "127.0.0.1", port, method, path: p, headers: { ...(token ? { "x-token": token } : {}), ...(data ? { "content-type": "application/json", "content-length": Buffer.byteLength(data) } : {}) } }, (res) => {
      let t = ""; res.on("data", (d) => (t += d)); res.on("end", () => resolve({ status: res.statusCode, text: t }));
    });
    r.on("error", reject); if (data) r.write(data); r.end();
  });
}
test("Teacher's Desk: a reason that starts with -- reaches the agent; bad names and bad addresses get 400", async () => {
  const dir = project({ roles: { core: ["src/**"] }, agents: { a: {} }, cards: [{ id: "1", role: "core", do: "x", gold: true }] }, { teacherApp: true });
  A(dir, "a", "take"); write(desk(dir, "a"), "src/core.js", "1\n"); A(dir, "a", "done", "x");
  const port = 47000 + Math.floor(Math.random() * 1500);
  const app = spawn(process.execPath, [path.join(dir, "teacher.mjs"), dir, "--port", String(port), "--no-open"], { cwd: dir, env: ENV(), stdio: ["ignore", "pipe", "pipe"] });
  try {
    let page = null;
    for (let i = 0; i < 80 && !page; i++) { await new Promise((r) => setTimeout(r, 150)); try { const g = await req(port, "GET", "/"); if (g.status === 200) page = g.text; } catch {} }
    assert.ok(page, "the app started");
    const token = /[0-9a-f]{36}/.exec(page)[0];
    assert.equal((await req(port, "GET", "/api/jobs", { token: token.slice(0, -1) + (token.endsWith("0") ? "1" : "0") })).status, 401, "a wrong token is refused");
    const no = await req(port, "POST", "/api/no", { token, body: { card: "1", reason: "--force push is not the fix: rename the file" } });
    assert.equal(no.status, 200, no.text);
    assert.match(state(dir).cards["1"].reason, /--force push is not the fix/);
    const v = await req(port, "POST", "/api/verify", { token, body: { name: "../../x" } });
    assert.equal(v.status, 400); assert.match(v.text, /not an agent name/);
    assert.equal((await req(port, "GET", "/api/connect?name=..%2F..%2Fx", { token })).status, 400);
    assert.equal((await req(port, "GET", "/%E0%A4%A")).status, 400, "a broken address is a 400, not a crash");
  } finally { app.kill(); }
});
