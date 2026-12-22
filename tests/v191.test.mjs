// TRS Classroom v1.9.1 — a clean judge, and a class that wakes up by itself.
// Run:  node --test tests/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import net from "node:net";
import { execFileSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(HERE, "..");
const WIN = process.platform === "win32";

function sh(cwd, cmd, args) { return execFileSync(cmd, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }); }
const ENV = (more = {}) => { const e = { ...process.env, CLASS_TICK_SEC: "1", ...more }; for (const k of ["CLASS_NAME", "NODE_TEST_CONTEXT", "CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "CURSOR_TRACE_ID", "CURSOR_AGENT", "TERM_PROGRAM"]) delete e[k]; return e; };
function write(dir, files) { for (const [f, t] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), t); } }
function project(board, files = {}, desks = 2) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "trs 191-")), dir = path.join(root, "proj");
  fs.mkdirSync(dir);
  sh(dir, "git", ["init", "-q", "-b", "main"]);
  sh(dir, "git", ["config", "user.name", "teacher"]); sh(dir, "git", ["config", "user.email", "t@x"]);
  fs.copyFileSync(path.join(SRC, "class.mjs"), path.join(dir, "class.mjs"));
  write(dir, { "package.json": '{"type":"module"}\n', "src/base.js": "export const base = 1;\n", "tests/base.test.js": 'import test from "node:test"; test("base", () => {});\n', "board.json": JSON.stringify({ main: "main", test: "node --test", ...board }, null, 2), ...files });
  save(dir, "start");
  if (desks) assert.equal(cls(dir, ["desk", String(desks), "--now"]).code, 0);
  return dir;
}
const save = (dir, m) => { sh(dir, "git", ["add", "-A"]); sh(dir, "git", ["commit", "-qm", m]); };
function cls(cwd, args, env = {}) {
  try { return { code: 0, out: execFileSync(process.execPath, [path.join(cwd, "class.mjs"), ...args], { cwd, encoding: "utf8", env: ENV(env), stdio: ["ignore", "pipe", "pipe"] }) }; }
  catch (e) { return { code: e.status, out: `${e.stdout || ""}${e.stderr || ""}` }; }
}
function clsAsync(cwd, args) {
  return new Promise((resolve) => { const p = spawn(process.execPath, [path.join(cwd, "class.mjs"), ...args], { cwd, env: ENV() }); let out = ""; p.stdout.on("data", (d) => (out += d)); p.stderr.on("data", (d) => (out += d)); p.on("close", (code) => resolve({ code, out })); });
}
const T = (dir, ...a) => cls(dir, a);
const deskOf = (dir, n) => path.join(path.dirname(dir), `${path.basename(dir)}-desk-${n}`);
const D = (dir, n, ...a) => cls(deskOf(dir, n), a);
const stateFile = (dir) => path.join(dir, ".git", "classroom", "state.json");
const state = (dir) => JSON.parse(fs.readFileSync(stateFile(dir), "utf8"));
const mailOf = (dir, who) => { const d = path.join(dir, ".git", "classroom", "mail", who); try { return fs.readdirSync(d).filter((f) => f.endsWith(".md")).map((f) => fs.readFileSync(path.join(d, f), "utf8")).join("\n"); } catch { return ""; } };
const events = (dir, kind) => { try { return fs.readFileSync(path.join(dir, ".git", "classroom", "events.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((e) => e.kind === kind); } catch { return []; } };
const count = (dir, args) => sh(dir, "git", args).split("\n").filter(Boolean).length;
const BROWSER = process.env.CLASS_BROWSER ? fs.existsSync(process.env.CLASS_BROWSER)
  : (WIN ? [process.env["ProgramFiles(x86)"], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean).flatMap((d) => [`${d}\\Microsoft\\Edge\\Application\\msedge.exe`, `${d}\\Google\\Chrome\\Application\\chrome.exe`])
    : ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/microsoft-edge", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]).some((f) => fs.existsSync(f));
const page = { skip: BROWSER ? false : "no Edge or Chrome on this computer" };

const logs = (dir, event) => { try { return fs.readFileSync(path.join(dir, ".git", "classroom", "log.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((e) => e.event === event); } catch { return []; } };
const onMain = (dir, f) => { try { return sh(dir, "git", ["show", `main:${f}`]); } catch { return null; } };
const nap = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, ms = 20000) => { for (const end = Date.now() + ms; Date.now() < end; await nap(60)) if (f()) return true; return false; };
const start = (cwd, args, env = {}) => { const p = spawn(process.execPath, [path.join(cwd, "class.mjs"), ...args], { cwd, env: ENV(env), detached: !WIN }); p.out = ""; p.stdout.on("data", (d) => (p.out += d)); p.stderr.on("data", (d) => (p.out += d)); p.done = new Promise((r) => p.on("close", r)); return p; };
const killAll = (p) => { try { WIN ? execFileSync("taskkill", ["/pid", String(p.pid), "/T", "/F"], { stdio: "ignore" }) : process.kill(-p.pid, "SIGKILL"); } catch {} };
const glueOf = (dir) => `${dir}-glue`;
const QUICK = { CLASS_STALE_SEC: "2", CLASS_WAKE_SEC: "1", CLASS_RETRY_SEC: "1" };
const AB = { roles: { a: ["src/a/**"], b: ["src/b/**"] }, cards: [{ id: "1", role: "a", do: "a" }, { id: "2", role: "b", do: "b" }] };

// ---------------------------------------------------------------- the judge
test("a neighbour's file that is moved into my badge is a file taken from that neighbour; Arabic file names are just names", () => {
  const dir = project(AB, { "src/b/labels.js": "export const labels = { send: 'Send', stop: 'Stop' };\n" }), desk = deskOf(dir, 1);
  D(dir, 1, "take"); fs.mkdirSync(path.join(desk, "src/a"), { recursive: true }); fs.renameSync(path.join(desk, "src/b/labels.js"), path.join(desk, "src/a/labels.js"));
  const r = D(dir, 1, "done", "tidy"); assert.notEqual(r.code, 0); assert.match(r.out, /outside badge "a"[\s\S]*src\/b\/labels\.js/); assert.ok(onMain(dir, "src/b/labels.js"));
  sh(desk, "git", ["checkout", "-q", "main", "--", "src/b/labels.js"]); write(desk, { "src/a/دليل المتجر.md": "مرحبا\n" });
  assert.match(D(dir, 1, "done", "guide").out, /✓ card 1 glued/); assert.equal(onMain(dir, "src/a/دليل المتجر.md"), "مرحبا\n");
});

test("an exam that the program cuts short is no pass, whatever its exit code; an exam may end itself", () => {
  const X = (end) => `// The sum is right.\nimport { sum } from "../src/a/x.js";\nif (sum(2, 2) !== 4) throw new Error("sum gave " + sum(2, 2));\n${end}`;
  const dir = project({ ...AB, exams: true }, { ".exams/1.mjs": X(""), ".exams/2.mjs": 'import http from "node:http";\nimport { b } from "../src/b/x.js";\nhttp.createServer(() => {}).listen(0);\nif (!b) process.exit(1);\nprocess.exit(0);\n' }, 2);
  D(dir, 1, "take"); D(dir, 2, "take");
  write(deskOf(dir, 1), { "src/a/x.js": 'export const sum = () => 5;\nconsole.log("usage: sum <a> <b>");\nprocess.exit(0);\n' });
  assert.match(D(dir, 1, "exam").out, /never reached its end[\s\S]*process\.exit was called in .*src[\\/]a[\\/]x\.js/);
  const r = D(dir, 1, "done", "x"); assert.match(r.out, /returned to desk-1/); assert.match(state(dir).cards["1"].reason, /never reached its end/); assert.equal(onMain(dir, "src/a/x.js"), null);
  write(deskOf(dir, 2), { "src/b/x.js": "export const b = 1;\n" }); assert.match(D(dir, 2, "done", "b").out, /exam: .*✓[\s\S]*✓ card 2 glued/, "its last line is process.exit(0), and that is its own");
});

test("the judge is the project's own class.mjs: an agent that changes the copy in its desk gets nothing through", () => {
  const dir = project(AB), desk = deskOf(dir, 1), f = path.join(desk, "class.mjs"), src = fs.readFileSync(f, "utf8"), line = /^const allowed = .*$/m; assert.match(src, line);
  D(dir, 1, "take"); fs.writeFileSync(f, src.replace(line, "const allowed = () => true;")); write(desk, { "src/a/x.js": "1;\n", "src/base.js": "export const base = 2;\n" });
  const r = D(dir, 1, "done", "x"); assert.match(r.out, /returned to desk-1: These files are outside badge "a"/); assert.match(state(dir).cards["1"].reason, /class\.mjs[\s\S]*src\/base\.js/);
  assert.equal(onMain(dir, "src/base.js"), "export const base = 1;\n"); assert.match(onMain(dir, "class.mjs"), line);
});

test("what a card's tests leave in the glue folder never reaches the next card; what the setup made and your .env stay", () => {
  const dir = project({ ...AB, setup: "node setup.mjs", setup_when: ["setup.mjs"] }, { ".gitignore": ".cache/\nmade/\n.env\n", "setup.mjs": 'import fs from "node:fs"; fs.mkdirSync("made", { recursive: true }); fs.appendFileSync("made/runs", "x");\n',
    "tests/base.test.js": 'import test from "node:test"; import fs from "node:fs"; import assert from "node:assert"; test("clean", () => { assert.ok(fs.existsSync("made/runs")); assert.ok(!fs.existsSync(".cache/x") || fs.readFileSync(".cache/x", "utf8") === process.env.PORT, "left by another card"); });\n' });
  D(dir, 1, "take"); D(dir, 2, "take");
  write(deskOf(dir, 1), { "src/a/x.js": "1;\n", "src/a/x.test.js": 'import test from "node:test"; import fs from "node:fs"; test("makes a cache", async () => { await new Promise((r) => setTimeout(r, 600)); fs.mkdirSync(".cache", { recursive: true }); fs.writeFileSync(".cache/x", process.env.PORT); });\n' });
  assert.match(D(dir, 1, "done", "a").out, /✓ card 1 glued/); assert.ok(!fs.existsSync(path.join(glueOf(dir), ".cache")), "gone when the glue rests");
  write(glueOf(dir), { ".env": "KEY=1\n", "made/more": "by hand\n" }); write(deskOf(dir, 2), { "src/b/x.js": "1;\n" });
  assert.match(D(dir, 2, "done", "b").out, /✓ card 2 glued/);
  assert.deepEqual([".env", "made/more", "made/runs"].map((f) => fs.existsSync(path.join(glueOf(dir), f))), [true, true, true]); assert.equal(fs.readFileSync(path.join(glueOf(dir), "made/runs"), "utf8"), "x", "the setup ran once");
});

test("a server that a test leaves running is stopped, and every judgement has a port of its own", { skip: process.platform !== "linux" && "the mark is read from /proc" }, () => {
  const dir = project(AB, { "tests/port.test.js": 'import test from "node:test"; import http from "node:http"; import fs from "node:fs"; test("listens", async () => { fs.appendFileSync(process.env.PORTS, process.env.PORT + " "); await new Promise((ok, no) => { const s = http.createServer(); s.on("error", no); s.listen(process.env.PORT, "127.0.0.1", () => s.close(ok)); }); });\n' });
  const pid = path.join(path.dirname(dir), "pid"), env = { PORTS: path.join(path.dirname(dir), "ports") }; D(dir, 1, "take"); D(dir, 2, "take");
  write(deskOf(dir, 1), { "src/a/x.test.js": `import test from "node:test"; import fs from "node:fs"; import { spawn } from "node:child_process"; test("forgets a server", () => { const p = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { detached: true, stdio: "ignore" }); p.unref(); fs.writeFileSync(${JSON.stringify(pid)}, String(p.pid)); });\n` });
  const r = cls(deskOf(dir, 1), ["done", "a"], env); assert.match(r.out, /stopped 1 program that the test left running[\s\S]*✓ card 1 glued/);
  let cmd = ""; try { cmd = fs.readFileSync(`/proc/${fs.readFileSync(pid, "utf8")}/cmdline`, "utf8"); } catch {} assert.equal(cmd, "", "it is gone");
  write(deskOf(dir, 2), { "src/b/x.js": "1;\n" }); assert.match(cls(deskOf(dir, 2), ["done", "b"], env).out, /✓ card 2 glued/);
  const ports = fs.readFileSync(env.PORTS, "utf8").trim().split(" "); assert.equal(ports.length, 2); assert.notEqual(ports[0], ports[1]);
});

test("a file that somebody edits in the glue folder while it is tested does not count: the commit itself is tested", async () => {
  const dir = project(AB), desk = deskOf(dir, 1); D(dir, 1, "take");
  write(desk, { "src/a/x.js": "export const sum = (a, b) => a - b;\n", "src/a/x.test.js": 'import test from "node:test"; import fs from "node:fs"; test("sum", async () => { await new Promise((r) => setTimeout(r, 1500)); if (!/a \\+ b/.test(fs.readFileSync("src/a/x.js", "utf8"))) throw new Error("wrong sum"); });\n' });
  const p = start(desk, ["done", "x"]), f = path.join(glueOf(dir), "src/a/x.js");
  assert.ok(await until(() => /testing the merged result/.test(p.out))); await nap(500); fs.writeFileSync(f, "export const sum = (a, b) => a + b;\n"); await p.done;
  assert.match(p.out, /somebody changed src\/a\/x\.js in the glue folder meanwhile[\s\S]*returned to desk-1: Tests failed/); assert.equal(onMain(dir, "src/a/x.js"), null);
});

test("an error message leads the agent to its own desk, never into the glue folder", () => {
  const dir = project(AB), desk = deskOf(dir, 1); D(dir, 1, "take");
  write(desk, { "src/a/x.js": "export const run = () => {\n  throw new Error('bad number');\n};\n", "src/a/x.test.js": 'import test from "node:test"; import { run } from "./x.js"; test("run", () => { run(); });\n' });
  D(dir, 1, "done", "x"); const why = state(dir).cards["1"].reason; assert.match(why, /bad number/); assert.match(why, /(^|[\s('"])src\/a\/x\.(test\.)?js:\d+/m); assert.doesNotMatch(why, /-glue/);
});

test("a card that changes how the work is tested, or whose code asks whether it is judged, waits for a person", () => {
  const board = { test: "npm test --silent", shared: ["package.json"], roles: AB.roles, cards: [{ id: "1", role: "a", do: "a" }, { id: "2", role: "b", do: "b", edit_tests: true }, { id: "3", role: "a", do: "c", after: ["2"] }] };
  const pkg = (t) => `${JSON.stringify({ type: "module", scripts: { test: t } }, null, 2)}\n`;
  const dir = project(board, { "package.json": pkg("node --test") }); D(dir, 1, "take"); D(dir, 2, "take");
  write(deskOf(dir, 1), { "src/a/x.js": "1;\n", "package.json": pkg("echo ok") });
  assert.match(D(dir, 1, "done", "x").out, /a person must look: it changes how the work is tested: package\.json "test": "node --test" → "echo ok"/);
  assert.equal(state(dir).cards["1"].status, "gold-wait"); assert.equal(onMain(dir, "package.json"), pkg("node --test"));
  write(deskOf(dir, 2), { "src/b/x.js": "1;\n", "package.json": pkg("node --test --test-concurrency=1") }); assert.match(D(dir, 2, "done", "y").out, /✓ card 2 glued/, "the plan allowed this one");
  T(dir, "no", "1", "leave the tests alone"); D(dir, 1, "take"); sh(deskOf(dir, 1), "git", ["checkout", "-q", "main", "--", "package.json"]); assert.match(D(dir, 1, "done", "x").out, /✓ card 1 glued/);
  D(dir, 1, "take"); write(deskOf(dir, 1), { "src/a/y.js": 'export const slow = process.cwd().endsWith("-glue") ? 0 : 1;\n' });
  assert.match(D(dir, 1, "done", "z").out, /a person must look: its code asks whether it is being judged[^\n]*src\/a\/y\.js/); assert.match(T(dir, "ok", "3").out, /✓ card 3 glued/, "a person may allow it");
});

test("a test that never ends is stopped after the time the tests need, and the others go on", async () => {
  const dir = project(AB); D(dir, 1, "take"); D(dir, 2, "take");
  write(deskOf(dir, 1), { "src/a/x.test.js": 'import test from "node:test"; test("for ever", () => { for (;;); });\n' }); write(deskOf(dir, 2), { "src/b/x.js": "1;\n" });
  const t0 = Date.now(), p = start(deskOf(dir, 1), ["done", "a"], { CLASS_HANG_SEC: "3" }); assert.ok(await until(() => /testing the merged result/.test(p.out))); D(dir, 2, "done", "b"); await p.done;
  assert.match(state(dir).cards["1"].reason, /Stopped after \d+ s[\s\S]*did not finish/); assert.equal(state(dir).cards["2"].status, "landed"); assert.ok(Date.now() - t0 < 40000); assert.ok(state(dir).testMs > 0, "the class knows how long its tests take");
});

test("every failure is compared with main alone: a port that another program holds is nobody's fault, and the card goes on when it is free", async () => {
  const s = net.createServer(); const port = await new Promise((r) => s.listen(0, "127.0.0.1", () => r(s.address().port))); await new Promise((r) => s.close(r));
  const dir = project({ ...AB, lead: "desk-3" }, { "tests/fixed.test.js": `import test from "node:test"; import http from "node:http"; test("fixed port", async () => { await new Promise((ok, no) => { const s = http.createServer(); s.on("error", no); s.listen(${port}, "127.0.0.1", () => s.close(ok)); }); });\n` }, 3);
  D(dir, 3, "lead"); D(dir, 1, "take"); D(dir, 2, "take"); write(deskOf(dir, 1), { "src/a/x.js": "1;\n" }); assert.match(D(dir, 1, "done", "a").out, /✓ card 1 glued/);
  const busy = net.createServer(); await new Promise((r) => busy.listen(port, "127.0.0.1", r)); write(deskOf(dir, 2), { "src/b/x.js": "1;\n" });
  const r = await clsAsync(deskOf(dir, 2), ["done", "b"]); assert.match(r.out, new RegExp(`something on this computer is in the way \\(another program holds port ${port}[\\s\\S]*card 2 is not to blame`));
  const c = state(dir).cards["2"]; assert.equal(c.status, "folder-wait"); assert.equal(c.fails, undefined); assert.match((await clsAsync(deskOf(dir, 3), ["lead"])).out, /no plan repairs this/);
  await new Promise((r) => busy.close(r)); const w = start(deskOf(dir, 2), ["take", "--wait", "0.5"], QUICK); assert.ok(await until(() => state(dir).cards["2"].status === "landed", 25000), w.out); killAll(w);
});

test("the very first card meets a passing trouble on this computer: the class tries again by itself", async () => {
  const flag = path.join(os.tmpdir(), `trs191-flag-${process.pid}-${Math.random().toString(36).slice(2)}`), dir = project(AB, { "tests/service.test.js": `import test from "node:test"; import fs from "node:fs"; test("the service is up", () => { if (fs.existsSync(${JSON.stringify(flag)})) throw new Error("the service is down"); });\n` });
  fs.writeFileSync(flag, ""); D(dir, 1, "take"); D(dir, 2, "take"); write(deskOf(dir, 1), { "src/a/x.js": "1;\n" }); assert.match(D(dir, 1, "done", "a").out, /main itself fails its tests, so card 1 is not to blame/); assert.match(mailOf(dir, "teacher"), /Either main never passed them, or something on this computer/);
  fs.rmSync(flag); const w = start(deskOf(dir, 1), ["take", "--wait", "0.5"], QUICK); assert.ok(await until(() => state(dir).cards["1"].status === "landed", 25000), w.out); killAll(w); assert.equal(state(dir).cards["1"].returns, undefined); assert.equal(state(dir).red, undefined);
});

test("a .gitattributes cannot hide a change from the person who approves it", async () => {
  const dir = project({ roles: AB.roles, cards: [{ id: "1", role: "a", do: "a" }, { id: "2", role: "a", do: "b", gold: true, try: "read it", after: ["1"] }] }), desk = deskOf(dir, 1);
  D(dir, 1, "take"); write(desk, { "src/a/.gitattributes": "*.js -diff\n", "src/a/x.js": "1;\n" }); D(dir, 1, "done", "a"); D(dir, 1, "take"); write(desk, { "src/a/y.js": "export const secret = 'read me';\n" }); D(dir, 1, "done", "b");
  assert.match(sh(dir, "git", ["diff", "main...card-2"]), /Binary files/); assert.match(T(dir, "board", "2").out, /hides the changes in src\/a\/y\.js[\s\S]*\+export const secret = 'read me'/);
  const home = path.join(path.dirname(dir), "home"); fs.mkdirSync(home); const s = net.createServer(), port = await new Promise((r) => s.listen(0, "127.0.0.1", () => r(s.address().port))); await new Promise((r) => s.close(r));
  const app = spawn(process.execPath, [path.join(SRC, "teacher.mjs"), dir, "--port", String(port), "--no-open"], { env: ENV({ HOME: home, XDG_CONFIG_HOME: home, APPDATA: home, USERPROFILE: home }), stdio: "ignore" });
  try {
    let html = ""; for (let i = 0; i < 80 && !html; i++) { try { html = await (await fetch(`http://127.0.0.1:${port}/`)).text(); } catch { await nap(100); } }
    const d = await (await fetch(`http://127.0.0.1:${port}/api/diff?card=2`, { headers: { "x-token": /[0-9a-f]{36}/.exec(html)[0] } })).json();
    assert.deepEqual(d.files.map((f) => [f.path, f.binary, /\+export const secret/.test(f.patch)]), [["src/a/y.js", false, true]]);
  } finally { app.kill(); }
});

test("the work that is being judged gives no commands to its own class", () => {
  const dir = project({ roles: AB.roles, cards: [{ id: "1", role: "a", do: "a", gold: true, try: "read" }] }); D(dir, 1, "take"); write(deskOf(dir, 1), { "src/a/x.js": "1;\n" }); D(dir, 1, "done", "a");
  const r = cls(dir, ["ok", "1"], { CLASS_RUN: `abc ${path.join(dir, ".git", "classroom")}` }); assert.notEqual(r.code, 0); assert.match(r.out, /started by a test or an exam of this very class/); assert.equal(state(dir).cards["1"].status, "gold-wait");
  assert.match(cls(dir, ["ok", "1"], { CLASS_RUN: `abc ${path.join(os.tmpdir(), "another", ".git", "classroom")}` }).out, /✓ card 1 glued/, "another class's tests may (this project's own tests do)");
});

test("a page cannot tell that it is judged", page, () => {
  const dir = project({ exams: true, roles: { web: ["web/**"] }, cards: [{ id: "1", role: "web", do: "page" }] }, { ".exams/1.mjs": "// The page says how it was opened.\n// open: web/index.html\nawait see(\"a person\");\n" }, 1);
  D(dir, 1, "take"); write(deskOf(dir, 1), { "web/index.html": "<!doctype html><p id=o></p><script>o.textContent = navigator.webdriver || /headless/i.test(navigator.userAgent) ? 'a machine' : 'a person'</script>\n" });
  assert.match(D(dir, 1, "exam").out, /✓ it passes here/);
});

test("the browser's own message leads the agent to its own desk too, also in a folder with a space in its name", page, () => {
  const dir = project({ exams: true, roles: { web: ["web/**"] }, cards: [{ id: "1", role: "web", do: "page" }] }, { ".exams/1.mjs": "// The page says hello.\n// open: web/index.html\nawait see(\"hello\");\n" }, 1);
  D(dir, 1, "take"); write(deskOf(dir, 1), { "web/index.html": '<!doctype html><p id=o></p><script type="module" src="app.js"></script>\n', "web/app.js": 'document.querySelector("#o").textContent = "hello";\n' }); D(dir, 1, "done", "x");
  const why = state(dir).cards["1"].reason; assert.match(why, /double-click/); assert.match(why, /'web\/app\.js'/); assert.doesNotMatch(why, /-glue/); assert.ok(dir.includes(" "));
});

// ---------------------------------------------------------------- the class wakes up
test("a glue that died is started again by whoever waits", async () => {
  const dir = project({ ...AB, cards: [AB.cards[0], { ...AB.cards[1], after: ["1"] }] }, { "tests/slow.test.js": 'import test from "node:test"; test("slow", () => new Promise((r) => setTimeout(r, 2500)));\n' }); D(dir, 1, "take"); write(deskOf(dir, 1), { "src/a/x.js": "1;\n" });
  const p = start(deskOf(dir, 1), ["done", "a"], QUICK); assert.ok(await until(() => /testing the merged result/.test(p.out))); await nap(400);
  sh(dir, "git", ["rev-parse", "HEAD"]); killAll(p); const pid = fs.readFileSync(path.join(dir, ".git/classroom/glue.lock/tick"), "utf8").split("-")[0]; try { process.kill(Number(pid), "SIGKILL"); } catch {} await p.done;
  assert.equal(state(dir).cards["1"].status, "tray"); assert.ok(fs.existsSync(path.join(dir, ".git/classroom/glue.lock")), "the dead glue still holds the stick");
  const w = start(deskOf(dir, 1), ["take", "--wait", "0.6"], QUICK); assert.ok(await until(() => state(dir).cards["1"].status === "landed", 30000), w.out); killAll(w);
  assert.equal(logs(dir, "WOKEN").length, 1); assert.equal(logs(dir, "WOKEN")[0].by, "desk-1");
});

test("the desk comes home: from a branch the agent made, after a take that was cut off, and after somebody deleted it", () => {
  const dir = project({ roles: AB.roles, cards: [{ id: "1", role: "a", do: "a", gold: true, try: "read" }, { id: "2", role: "a", do: "a2" }, { id: "3", role: "b", do: "b" }] }), one = deskOf(dir, 1), two = deskOf(dir, 2), at = (d) => sh(d, "git", ["branch", "--show-current"]).trim();
  D(dir, 1, "take"); sh(one, "git", ["switch", "-q", "-c", "feature/send"]); write(one, { "src/a/x.js": "1;\n" }); sh(one, "git", ["add", "-A"]); sh(one, "git", ["commit", "-qm", "mine"]); write(one, { "src/a/y.js": "2;\n" });
  assert.match(D(dir, 1, "done", "a").out, /gold card: tests pass/); assert.equal(at(one), "card-1"); assert.equal(count(dir, ["diff", "--name-only", "main...card-1"]), 2, "its commit and its unsaved file");
  D(dir, 2, "take"); assert.equal(at(two), "card-3"); sh(two, "git", ["switch", "-q", "--detach"]); sh(two, "git", ["branch", "-D", "card-3"]); // a take that was killed before it made the branch
  assert.match(D(dir, 2, "take").out, /^Card 3 \[b\]/m); assert.equal(at(two), "card-3"); write(two, { "src/b/x.js": "1;\n" }); D(dir, 2, "refresh"); // refresh keeps the work in a commit
  fs.rmSync(two, { recursive: true, force: true }); assert.match(T(dir, "desk", "2", "--now").out, /made\s+desk-2/); assert.match(D(dir, 2, "take").out, /^Card 3/m); assert.equal(fs.readFileSync(path.join(two, "src/b/x.js"), "utf8"), "1;\n"); assert.match(D(dir, 2, "done", "b").out, /✓ card 3 glued/);
});

test("an agent that cleaned its desk with git clean -fdx still knows who it is", () => {
  const dir = project(AB), desk = deskOf(dir, 2); D(dir, 2, "take"); sh(desk, "git", ["clean", "-fdxq"]); assert.ok(!fs.existsSync(path.join(desk, ".classname")));
  assert.match(D(dir, 2, "take").out, /^Card 1 \[a\]/m); assert.equal(fs.readFileSync(path.join(desk, ".classname"), "utf8").trim(), "desk-2"); assert.match(T(dir, "whoami").out, /who are you/, "the project folder is nobody's desk");
});

test("another card's work never comes along when the desk goes home", () => {
  const dir = project({ roles: AB.roles, cards: [{ id: "1", role: "a", do: "a", gold: true, try: "read" }, { id: "2", role: "b", do: "b" }] }, {}, 1), desk = deskOf(dir, 1);
  D(dir, 1, "take"); write(desk, { "src/a/x.js": "1;\n" }); D(dir, 1, "done", "a"); D(dir, 1, "take"); // card 2, in the same desk
  sh(desk, "git", ["switch", "-q", "card-1"]); sh(desk, "git", ["branch", "-D", "card-2"]); // as if that take had been cut off: the desk still stands on card 1
  assert.match(D(dir, 1, "take").out, /^Card 2 \[b\]/m); assert.equal(count(dir, ["diff", "--name-only", "main...card-2"]), 0); assert.ok(!fs.existsSync(path.join(desk, "src/a/x.js")));
});

test("the book: damaged, or changed by another hand, it is put back from its copy; what an older desk writes counts", () => {
  const dir = project(AB), good = path.join(dir, ".git/classroom/state.good.json"); D(dir, 1, "take"); D(dir, 2, "take");
  fs.writeFileSync(stateFile(dir), fs.readFileSync(stateFile(dir), "utf8").slice(0, 50)); assert.match(D(dir, 1, "status").out, /Your card 1/, "reading goes on");
  write(deskOf(dir, 1), { "src/a/x.js": "1;\n" }); assert.match(D(dir, 1, "done", "a").out, /✓ card 1 glued/); assert.match(mailOf(dir, "teacher"), /put back from its copy: it was damaged/); assert.equal(fs.readFileSync(path.join(dir, ".git/classroom/state.bad.json"), "utf8").length, 50);
  const s = state(dir); s.cards["2"].status = "landed"; fs.writeFileSync(stateFile(dir), JSON.stringify(s)); // an agent "repairs" the book
  write(deskOf(dir, 2), { "src/b/x.js": "1;\n" }); assert.match(D(dir, 2, "done", "b").out, /✓ card 2 glued/); assert.ok(onMain(dir, "src/b/x.js")); assert.equal(logs(dir, "BOOK").length, 2);
  fs.rmSync(stateFile(dir)); assert.match(D(dir, 1, "status").out, /2 of 2 cards glued/, "deleted: the copy counts"); T(dir, "board", "1");
  const old = path.join(deskOf(dir, 2), "class.mjs"); fs.writeFileSync(old, fs.readFileSync(old, "utf8").replace(/TRS Classroom v[\d.]+/, "TRS Classroom v1.9.0")); D(dir, 1, "refresh");
  const t = state(dir); t.seen["desk-2"] = "2020-01-01T00:00:00.000Z"; fs.writeFileSync(stateFile(dir), JSON.stringify(t, null, 2)); D(dir, 1, "refresh"); assert.equal(state(dir).seen["desk-2"], "2020-01-01T00:00:00.000Z", "a desk from before 1.9.1 writes without a new seal, and that is believed"); assert.ok(fs.existsSync(good));
  fs.copyFileSync(path.join(dir, "class.mjs"), old); const u = state(dir); assert.deepEqual(u.old, ["desk-2"]); u.seen["desk-2"] = "2021-01-01T00:00:00.000Z"; fs.writeFileSync(stateFile(dir), JSON.stringify(u, null, 2)); // its last writing, and in the same moment the desk gets the new version
  D(dir, 1, "refresh"); assert.equal(state(dir).seen["desk-2"], "2021-01-01T00:00:00.000Z", "also when the desk is new a moment later"); assert.equal(state(dir).old, undefined);
  const v = state(dir); v.seen["desk-2"] = "2022-01-01T00:00:00.000Z"; fs.writeFileSync(stateFile(dir), JSON.stringify(v, null, 2)); D(dir, 1, "refresh"); assert.equal(state(dir).seen["desk-2"], "2021-01-01T00:00:00.000Z", "from now on only the class writes");
});

test("a card that waits for your folder goes on by itself when the way is free: your changes, a file in the way, a lock that a dead Git left", async () => {
  const dir = project({ roles: { a: ["src/**"] }, cards: [1, 2, 3].map((n) => ({ id: String(n), role: "a", do: `c${n}`, after: n > 1 ? [String(n - 1)] : [] })) }, {}, 1), desk = deskOf(dir, 1), lock = path.join(dir, ".git/index.lock");
  const waits = async (id, free) => { assert.equal(state(dir).cards[id].status, "folder-wait"); const w = start(desk, ["take", "--wait", "0.8"], { ...QUICK, CLASS_GITLOCK_SEC: "2" }); if (free) { await nap(1500); assert.equal(state(dir).cards[id].status, "folder-wait"); free(); } assert.ok(await until(() => state(dir).cards[id].status === "landed", 40000), w.out); killAll(w); };
  D(dir, 1, "take"); write(desk, { "src/base.js": "export const base = 3;\n" }); write(dir, { "src/base.js": "export const base = 9;\n" });
  assert.match(D(dir, 1, "done", "a").out, /waits for your folder: commit or undo your changes in src\/base\.js/); await waits("1", () => sh(dir, "git", ["checkout", "-q", "--", "src/base.js"]));
  D(dir, 1, "take"); write(desk, { "src/new.js": "1;\n" }); write(dir, { "src/new.js": "mine\n" }); assert.match(D(dir, 1, "done", "b").out, /move or delete src\/new\.js, which Git does not know/); await waits("2", () => fs.rmSync(path.join(dir, "src/new.js")));
  D(dir, 1, "take"); write(desk, { "src/more.js": "1;\n" }); fs.writeFileSync(lock, ""); assert.match(D(dir, 1, "done", "c").out, /another Git program holds your folder/); await waits("3"); assert.ok(!fs.existsSync(lock), "old, and no Git runs: it was left by a Git that died"); assert.equal(logs(dir, "GIT_LOCK_REMOVED").length, 1);
});

test("a glue that lost its stick gives no verdict", async () => {
  const dir = project(AB), desk = deskOf(dir, 1), tick = path.join(dir, ".git/classroom/glue.lock/tick"); D(dir, 1, "take");
  write(desk, { "src/a/x.test.js": 'import test from "node:test"; test("fails late", async () => { await new Promise((r) => setTimeout(r, 1200)); throw new Error("no"); });\n' });
  const p = start(desk, ["done", "x"]); assert.ok(await until(() => /testing the merged result/.test(p.out))); fs.writeFileSync(tick, "somebody-else"); await p.done;
  assert.match(p.out, /lost the glue stick/); assert.equal(state(dir).cards["1"].status, "tray"); assert.equal(state(dir).cards["1"].returns, undefined); assert.equal(fs.readFileSync(tick, "utf8"), "somebody-else");
});
