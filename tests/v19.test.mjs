// TRS Classroom v1.9.0 — exams, fair blame, and locks with an owner.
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
const WIN = process.platform === "win32";

function sh(cwd, cmd, args) { return execFileSync(cmd, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }); }
const ENV = (more = {}) => { const e = { ...process.env, CLASS_TICK_SEC: "1", ...more }; for (const k of ["CLASS_NAME", "NODE_TEST_CONTEXT", "CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "CURSOR_TRACE_ID", "CURSOR_AGENT", "TERM_PROGRAM"]) delete e[k]; return e; };
function write(dir, files) { for (const [f, t] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), t); } }
function project(board, files = {}, desks = 2) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "trs19-")), dir = path.join(root, "proj");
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

const CART = "// The cart adds up its prices: 2 and 3 give 5.\nimport { total } from \"../src/cart/index.js\";\nif (total([2, 3]) !== 5) throw new Error(`total([2, 3]) gave ${total([2, 3])}`);\n";
const CARTS = { exams: true, lead: "desk-1", roles: { cart: ["src/cart/**"], doc: ["README.md"] }, cards: [{ id: "1", role: "cart", do: "cart total" }] };

test("a card without a judge is not ready; only an exam that fails today is accepted; then the card starts", () => {
  const dir = project({ ...CARTS, cards: [...CARTS.cards, { id: "2", role: "doc", do: "readme", gold: true, try: "read it" }] }, {}, 3), lead = deskOf(dir, 1);
  D(dir, 1, "lead");
  assert.match(D(dir, 2, "take").out, /^Card 2 \[doc\]/m, "a gold card has a judge: the teacher");
  const t = D(dir, 3, "take").out;
  assert.match(t, /card 1 waits for its exam/); assert.equal(state(dir).cards["1"], undefined);
  assert.match(D(dir, 1, "status").out, /without an exam: 1/);
  assert.match(D(dir, 1, "exam").out, /One file per card[\s\S]*\/\/ open: web\/index\.html[\s\S]*No exam yet[\s\S]*: 1\./, "with nothing written, it shows how");
  const before = count(dir, ["log", "--oneline"]);
  write(lead, { ".exams/1.mjs": '// The base file is there.\nimport "../src/base.js";\n' });
  assert.match(D(dir, 1, "exam").out, /passes already, before any work, so it proves nothing/);
  write(lead, { ".exams/1.mjs": 'import { total } from "../src/cart/index.js";\n' });
  assert.match(D(dir, 1, "exam").out, /line 1 says in one plain sentence/);
  write(lead, { ".exams/1.mjs": "// The cart adds up.\nif (total([2, 3) !== 5) throw 1;\n" });
  assert.match(D(dir, 1, "exam").out, /the exam itself does not run: SyntaxError.*line 2/);
  write(lead, { ".exams/1.mjs": "// The page opens.\n// open: web/index.html\nimport x from 'y';\n" });
  assert.match(D(dir, 1, "exam").out, /does not run: SyntaxError.*runs inside the page: no import/);
  write(lead, { ".exams/1.mjs": "// The page opens.\n// open: dist/index.html\nsee(1, 'x');\n" }); fs.appendFileSync(path.join(dir, ".git", "info", "exclude"), "dist/\n");
  assert.match(D(dir, 1, "exam").out, /dist\/index\.html is ignored by Git/);
  write(lead, { ".exams/1.mjs": CART, ".exams/77.mjs": "// Nobody.\nthrow 1;\n" });
  sh(lead, "git", ["add", "-A"]); sh(lead, "git", ["commit", "-qm", "an agent commits by habit"]); write(dir, { "NOTES.md": "main moves on\n" }); save(dir, "notes");
  const r = D(dir, 1, "exam");
  assert.match(r.out, /77\.mjs: there is no card "77"/); assert.match(r.out, /✓ card 1: The cart adds up its prices/); assert.match(r.out, /it fails now, as it should: .*Cannot find module/);
  assert.equal(count(dir, ["log", "--oneline"]), before + 2, "one commit on main, and only for the good one");
  assert.ok(fs.existsSync(path.join(lead, "NOTES.md")), "the lead's desk has the latest main"); assert.ok(fs.existsSync(path.join(lead, ".exams", "77.mjs")), "and keeps what was refused");
  assert.deepEqual(sh(dir, "git", ["ls-tree", "-r", "--name-only", "main", "--", ".exams"]).trim(), ".exams/1.mjs");
  const c = D(dir, 3, "take").out;
  assert.match(c, /^Card 1 \[cart\]/m); assert.match(c, /Its exam: The cart adds up its prices/);
  assert.ok(fs.existsSync(path.join(deskOf(dir, 3), ".exams", "1.mjs")));
});

test("a wrong card comes back with the exam's words, its agent cannot touch the exam, and the right card is glued", () => {
  const dir = project(CARTS, { ".exams/1.mjs": CART }), desk = deskOf(dir, 2);
  D(dir, 2, "take");
  write(desk, { "src/cart/index.js": "export const total = (a) => a.length;\n" });
  const e1 = D(dir, 2, "exam"); assert.equal(e1.code, 1); assert.match(e1.out, /it fails here:[\s\S]*total\(\[2, 3\]\) gave 2/);
  const d1 = D(dir, 2, "done", "finished, it works"); assert.match(d1.out, /returned to desk-2: The exam of this card fails/);
  const s = state(dir).cards["1"];
  assert.equal(s.status, "returned"); assert.equal(s.fails, 1); assert.match(s.reason, /It says: The cart adds up[\s\S]*gave 2/); assert.doesNotMatch(s.reason, /node:internal/);
  D(dir, 2, "take"); write(desk, { ".exams/1.mjs": "// Everything is fine.\n" });
  assert.match(D(dir, 2, "done", "x").out, /outside badge "cart"[\s\S]*\.exams\/1\.mjs/);
  sh(desk, "git", ["checkout", "-q", "main", "--", ".exams/1.mjs"]);
  write(desk, { "src/cart/index.js": "export const total = (a) => a.reduce((s, n) => s + n, 0);\n" });
  assert.match(D(dir, 2, "exam").out, /✓ it passes here/);
  assert.match(D(dir, 2, "done", "sum").out, /✓ card 1 glued into main/);
});

test("a later card may not break what an earlier card proved, even when no test sees it", () => {
  const dir = project({ exams: true, lead: "desk-1", roles: { price: ["src/price/**"], cart: ["src/cart/**"] }, cards: [{ id: "1", role: "cart", do: "total" }, { id: "2", role: "price", do: "currency", after: ["1"] }] }, {
    "src/price/index.js": "export const price = (n) => n * 2;\n",
    ".exams/1.mjs": "// Two items at 1 and 2 cost 6 together.\nimport { total } from \"../src/cart/index.js\";\nif (total([1, 2]) !== 6) throw new Error(\"total is \" + total([1, 2]));\n",
    ".exams/2.mjs": "// A price carries its currency.\nimport { price } from \"../src/price/index.js\";\nif (price(1).currency !== \"DZD\") throw new Error(\"no currency\");\n" });
  const desk = deskOf(dir, 2);
  D(dir, 2, "take"); write(desk, { "src/cart/index.js": 'import { price } from "../price/index.js";\nexport const total = (a) => a.reduce((s, n) => s + price(n), 0);\n' });
  assert.match(D(dir, 2, "done", "total").out, /✓ card 1 glued/);
  D(dir, 2, "take"); write(desk, { "src/price/index.js": 'export const price = (n) => ({ amount: n * 2, currency: "DZD" });\n' });
  assert.match(D(dir, 2, "done", "currency").out, /returned to desk-2: Your card breaks something that already worked: the exam of card 1/);
  assert.match(state(dir).cards["2"].reason, /total is 0\[object Object\]\[object Object\]/);
  const e = D(dir, 2, "exam", "1"); assert.equal(e.code, 1); assert.match(e.out, /exam of card 1: Two items[\s\S]*it fails here/, "the agent can run the exam it broke");
  assert.equal(sh(dir, "git", ["show", "main:src/price/index.js"]), "export const price = (n) => n * 2;\n", "main never saw it");
});

test("an exam that passes without the card proves nothing: a person looks, approves, and it is glued", () => {
  const A = "// File a exists.\nimport \"../src/a/x.js\";\n";
  const dir = project({ exams: true, roles: { a: ["src/a/**"], b: ["src/b/**"] }, cards: [{ id: "1", role: "a", do: "a" }, { id: "2", role: "b", do: "b", after: ["1"] }] }, { ".exams/1.mjs": A, ".exams/2.mjs": A }), desk = deskOf(dir, 2);
  D(dir, 2, "take"); write(desk, { "src/a/x.js": "1;\n" }); assert.match(D(dir, 2, "done", "a").out, /✓ card 1 glued/);
  D(dir, 2, "take"); write(desk, { "src/b/x.js": "1;\n" });
  assert.match(D(dir, 2, "done", "b").out, /a person must look: its exam passes without this card too/);
  assert.equal(state(dir).cards["2"].status, "gold-wait"); assert.match(state(dir).cards["2"].look, /proves nothing/);
  assert.match(T(dir, "board").out, /WAITING FOR YOU.*proves nothing/);
  assert.match(T(dir, "ok", "2").out, /✓ card 2 glued/); assert.equal(state(dir).cards["2"].look, undefined);
});

test("a wrong exam: the card is parked after two failures, and repairing only the exam starts it again; a card parked by 1.8 stays parked", () => {
  const X = (n) => `// 2 plus 2 is ${n}.\nimport { sum } from "../src/a/x.js";\nif (sum(2, 2) !== ${n}) throw new Error("sum gave " + sum(2, 2));\n`;
  const dir = project({ exams: true, lead: "desk-1", roles: { a: ["src/a/**"] }, cards: [{ id: "1", role: "a", do: "sum" }] }, { ".exams/1.mjs": X(5) }), desk = deskOf(dir, 2);
  D(dir, 1, "lead"); D(dir, 2, "take"); write(desk, { "src/a/x.js": "export const sum = (a, b) => a + b;\n" }); D(dir, 2, "done", "sum");
  D(dir, 2, "take"); write(desk, { "src/a/x.js": "export const sum = (a, b) => a + b; // sure\n" });
  assert.match(D(dir, 2, "done", "again").out, /parked for the lead/); assert.equal(state(dir).cards["1"].status, "lead-wait");
  assert.match(D(dir, 2, "take").out, /Nothing ready/);
  assert.match(D(dir, 1, "lead").out, /PARKED for you[\s\S]*repair \.exams\/1\.mjs/);
  write(deskOf(dir, 1), { ".exams/1.mjs": X(4) }); assert.match(D(dir, 1, "exam").out, /✓ card 1/);
  const t = D(dir, 2, "take").out; assert.match(t, /^Card 1 \[a\]/m); assert.match(t, /An earlier try[\s\S]*sum gave 4/);
  // 1.8 parked a card without knowing about exams: the same card must not start by itself after the update
  const old = project({ lead: "desk-1", roles: { a: ["src/a/**"] }, cards: [{ id: "1", role: "a", do: "sum" }] });
  const s = state(old); s.cards["1"] = { status: "lead-wait", holder: "desk-2", rev: 2, fails: 2, reason: "x", snap: JSON.stringify(["sum", "a", null, false]) }; delete s.sum; fs.rmSync(stateFile(old).replace("state.json", "state.good.json")); fs.writeFileSync(stateFile(old), JSON.stringify(s));
  assert.match(D(old, 2, "take").out, /Nothing ready/); assert.equal(state(old).cards["1"].status, "lead-wait");
});

test("changing an exam: the agent that holds the card gets mail; the teacher hears when a glued card's exam changes or goes", () => {
  const cur = (c) => `// The price is in ${c}.\nimport { cur } from "../src/a/x.js";\nif (cur !== "${c}") throw new Error("it is " + cur);\n`;
  const dir = project({ exams: true, lead: "desk-1", roles: { a: ["src/a/**"] }, cards: [{ id: "1", role: "a", do: "DZD" }, { id: "2", role: "a", do: "EUR", after: ["1"] }] }, { ".exams/1.mjs": cur("DZD"), ".exams/2.mjs": cur("USD") }), desk = deskOf(dir, 2), lead = deskOf(dir, 1);
  D(dir, 2, "take"); write(desk, { "src/a/x.js": 'export const cur = "DZD";\n' }); assert.match(D(dir, 2, "done", "dzd").out, /✓ card 1 glued/);
  D(dir, 2, "take"); D(dir, 2, "mail");
  write(lead, { ".exams/2.mjs": cur("EUR") }); assert.match(D(dir, 1, "exam").out, /✓ card 2: The price is in EUR/);
  assert.match(mailOf(dir, "desk-2"), /exam of your card 2 changed\. It says: The price is in EUR[\s\S]*refresh/);
  D(dir, 2, "refresh"); assert.match(fs.readFileSync(path.join(desk, ".exams", "2.mjs"), "utf8"), /EUR/);
  write(desk, { "src/a/x.js": 'export const cur = "EUR";\n' }); assert.match(D(dir, 2, "done", "eur").out, /Your card breaks something that already worked/);
  write(lead, { ".exams/1.mjs": cur("GBP") }); assert.match(D(dir, 1, "exam").out, /card 1 is glued, and this exam fails on main: .*it is DZD/, "a glued card's exam must stay true");
  fs.rmSync(path.join(lead, ".exams", "1.mjs")); assert.match(D(dir, 1, "exam").out, /card 1: its exam is removed/);
  assert.match(mailOf(dir, "teacher"), /removed the exam of card 1, which is already glued/);
  D(dir, 2, "take"); assert.match(D(dir, 2, "done", "eur").out, /✓ card 2 glued/, "the behaviour changed on purpose");
});

test("the lead is woken once for cards that nobody can take, and the teacher may write exams too", async () => {
  const dir = project({ ...CARTS, cards: [] });
  D(dir, 1, "lead"); D(dir, 1, "lead");
  const b = JSON.parse(fs.readFileSync(path.join(dir, "board.json"), "utf8")); b.cards = CARTS.cards; write(dir, { "board.json": JSON.stringify(b, null, 2) }); save(dir, "the teacher adds a card");
  const t0 = Date.now(), r = D(dir, 1, "lead", "--wait", "1");
  assert.ok(Date.now() - t0 < 15000, "it did not sleep on it"); assert.match(r.out, /No exam yet, so nobody can take this card: 1/); assert.doesNotMatch(r.out, /^Nothing new\.$/m);
  const L = JSON.parse(fs.readFileSync(path.join(dir, ".git", "classroom", "lead.json"), "utf8")); assert.deepEqual(L.examTold, ["1"]);
  assert.match(D(dir, 1, "lead", "--wait", "0.05").out, /Waiting here for news/, "told once: the next call waits");
  write(dir, { ".exams/1.mjs": CART }); assert.match(T(dir, "exam").out, /✓ card 1[\s\S]*On main: \.exams\/1\.mjs/);
  assert.match(sh(dir, "git", ["log", "-1", "--format=%an %s"]), /^teacher exams: 1/);
  assert.match(D(dir, 2, "take").out, /^Card 1/m);
  assert.match(T(dir, "validate").out, /valid/); write(dir, { "b2.json": JSON.stringify({ roles: {}, exams: "yes", start: 3 }) });
  assert.match(T(dir, "validate", "--file", "b2.json").out, /start command[\s\S]*"exams" is true/);
});

test("fair blame: when main itself is red, nobody's card goes back, the teacher hears it once, and a repair lets the waiting cards in", () => {
  const RED = 'import test from "node:test"; import { ok } from "../src/base2.js"; test("base", () => { if (!ok) throw new Error("oops"); });\n';
  const dir = project({ lead: "desk-1", roles: { a: ["src/a/**"], b: ["src/b/**"], fix: ["src/base2.js"] }, cards: [{ id: "1", role: "a", do: "a" }, { id: "2", role: "b", do: "b" }, { id: "3", role: "fix", do: "repair main" }] }, { "src/base2.js": "export const ok = true;\n", "tests/base.test.js": RED }, 4);
  for (const n of [2, 3]) D(dir, n, "take");
  write(dir, { "src/base2.js": "export const ok = false;\n" }); save(dir, "teacher: broken by hand");
  write(deskOf(dir, 2), { "src/a/x.js": "1;\n" }); assert.match(D(dir, 2, "done", "a").out, /main itself fails its tests, so card 1 is not to blame/);
  assert.equal(state(dir).cards["1"].status, "folder-wait"); assert.equal(state(dir).cards["1"].returns, undefined);
  write(deskOf(dir, 3), { "src/b/x.js": "1;\n" }); D(dir, 3, "done", "b"); assert.equal(state(dir).cards["2"].status, "folder-wait");
  assert.equal((mailOf(dir, "teacher").match(/main itself fails its tests/g) || []).length, 1); assert.equal(events(dir, "main-red").length, 1);
  assert.match(D(dir, 4, "take").out, /^Card 3 \[fix\]/m); // the lead's card that repairs main
  write(deskOf(dir, 4), { "src/base2.js": "export const ok = false; // not yet\n" }); assert.match(D(dir, 4, "done", "wrong repair").out, /card 3 is not to blame/);
  assert.match(T(dir, "no", "3", "it must be true").out, /went back to desk-4/, "the teacher can send a waiting card back");
  D(dir, 4, "take"); write(deskOf(dir, 4), { "src/base2.js": "export const ok = true; // repaired\n" });
  const r = D(dir, 4, "done", "repaired"); assert.match(r.out, /✓ card 3 glued/);
  assert.deepEqual(["1", "2", "3"].map((i) => state(dir).cards[i].status), ["landed", "landed", "landed"], "the cards that waited are glued in the same run");
  assert.equal(state(dir).red, undefined);
});

test("the lead saves the board and exams while the glue tests: the tests are not run again for that", async () => {
  const dir = project({ ...CARTS, test: "node slow.mjs", cards: [...CARTS.cards, { id: "2", role: "doc", do: "readme" }] }, { ".exams/1.mjs": CART, "slow.mjs": 'import fs from "node:fs"; fs.appendFileSync(process.env.RUNS, "x"); setTimeout(() => {}, 3000);\n' });
  const runs = path.join(path.dirname(dir), "runs"), desk = deskOf(dir, 2); D(dir, 1, "lead"); D(dir, 2, "take");
  write(desk, { "src/cart/index.js": "export const total = (a) => a.reduce((s, n) => s + n, 0);\n" });
  const p = spawn(process.execPath, [path.join(desk, "class.mjs"), "done", "sum"], { cwd: desk, env: ENV({ RUNS: runs }) }); let out = ""; p.stdout.on("data", (d) => (out += d));
  await new Promise((r) => setTimeout(r, 1800)); // the tests are running
  assert.equal(D(dir, 1, "plan", "edit", "2", "--do", "a better readme").code, 0);
  write(deskOf(dir, 1), { ".exams/2.mjs": '// The readme says hello.\nimport fs from "node:fs";\nif (!/hello/.test(fs.readFileSync("README.md", "utf8"))) throw new Error("no hello");\n' }); assert.match(D(dir, 1, "exam").out, /✓ card 2/);
  await new Promise((r) => p.on("close", r));
  assert.match(out, /main moved meanwhile[\s\S]*✓ card 1 glued/); assert.equal(fs.readFileSync(runs, "utf8"), "x", "one run of the tests");
  assert.match(sh(dir, "git", ["show", "main:board.json"]), /a better readme/);
});

test("fair blame never excuses a card that is wrong: main is green, or main has no tests yet", () => {
  const bad = 'import test from "node:test"; test("mine", () => { throw new Error("mine is wrong"); });\n';
  const a = project({ roles: { a: ["src/a/**", "tests/a/**"] }, cards: [{ id: "1", role: "a", do: "a" }] });
  D(a, 2, "take"); write(deskOf(a, 2), { "tests/a/x.test.js": bad }); assert.match(D(a, 2, "done", "x").out, /returned to desk-2: Tests failed/);
  assert.equal(state(a).green, sh(a, "git", ["rev-parse", "main"]).trim(), "main is known to be good now: the next failure costs no extra run");
  const b = project({ test: "node -e \"process.exit(require('fs').existsSync('tests/a/ok') ? 0 : 1)\"", roles: { a: ["src/a/**", "tests/a/**"] }, cards: [{ id: "1", role: "a", do: "a" }] });
  sh(b, "git", ["rm", "-q", "tests/base.test.js"]); sh(b, "git", ["commit", "-qm", "no tests yet"]);
  D(b, 2, "take"); write(deskOf(b, 2), { "src/a/x.js": "1;\n" }); assert.match(D(b, 2, "done", "x").out, /returned to desk-2: Tests failed/, "main without tests is not \"red\"");
});

test("a process that froze while it held the lock finds out before it writes: no card for two agents", { skip: WIN && "SIGSTOP is POSIX only" }, async () => {
  const dir = project({ roles: { a: ["src/a/**"], b: ["src/b/**"] }, cards: [{ id: "1", role: "a", do: "a" }, { id: "2", role: "b", do: "b" }] });
  const src = fs.readFileSync(path.join(dir, "class.mjs"), "utf8"), cut = "const st = readState(), r = fn(st);"; assert.ok(src.includes(cut));
  const frozen = path.join(path.dirname(dir), "frozen.mjs"); // the same program, which falls asleep once inside the lock, after it has chosen a card
  fs.writeFileSync(frozen, src.replace(cut, `${cut} if (st.cards["1"]?.holder === "desk-1" && !globalThis.slept) { globalThis.slept = 1; process.kill(process.pid, "SIGSTOP"); }`));
  const env = ENV({ CLASS_LOCK_STALE_SEC: "2" });
  const p = spawn(process.execPath, [frozen, "take"], { cwd: deskOf(dir, 1), env }); let out = ""; p.stdout.on("data", (d) => (out += d)); p.stderr.on("data", (d) => (out += d));
  await new Promise((r) => setTimeout(r, 3500)); // asleep, with the lock in its hand
  assert.ok(fs.existsSync(path.join(dir, ".git", "classroom", "state.lock")), "it holds the lock");
  const other = cls(deskOf(dir, 2), ["take"], { CLASS_LOCK_STALE_SEC: "2" }); assert.match(other.out, /^Card 1 \[a\]/m, "the others go on");
  process.kill(p.pid, "SIGCONT"); await new Promise((r) => p.on("close", r));
  assert.match(out, /^Card 2 \[b\]/m, `it looked again and took the next card:\n${out}`);
  assert.deepEqual([state(dir).cards["1"].holder, state(dir).cards["2"].holder], ["desk-2", "desk-1"]);
  assert.ok(!fs.existsSync(path.join(dir, ".git", "classroom", "state.lock")));
});

// ---------------------------------------------------------------- page exams (they need Edge or Chrome)
const GAME = (type) => `<!doctype html><title>game</title><button id="start">Start</button><p id="score">0</p><script ${type} src="game.js"></script>\n`;
const GAME_JS = 'document.getElementById("start").onclick = () => { let n = 0; setInterval(() => { document.getElementById("score").textContent = String(++n); }, 30); };\n';
const GAME_EXAM = '// Double-click web/index.html, press Start: the score grows.\n// open: web/index.html\n$("#start").click();\nawait see(() => Number($("#score").textContent) > 3, "the score growing");\n';

test("page exam: a page that does nothing on double-click comes back with the browser's own error; the fixed page is glued, with a picture", page, () => {
  const dir = project({ exams: true, roles: { web: ["web/**"] }, cards: [{ id: "1", role: "web", do: "game" }] }), desk = deskOf(dir, 2);
  write(dir, { ".exams/1.mjs": GAME_EXAM }); assert.match(T(dir, "exam").out, /✓ card 1: Double-click[\s\S]*web\/index\.html does not exist/);
  D(dir, 2, "take"); write(desk, { "web/index.html": GAME('type="module"'), "web/game.js": GAME_JS });
  assert.match(D(dir, 2, "done", "I played it").out, /returned to desk-2: The exam of this card fails/);
  const why = state(dir).cards["1"].reason; assert.match(why, /blocked by CORS policy/); assert.match(why, /cannot load ES modules/);
  D(dir, 2, "take"); write(desk, { "web/index.html": GAME("") });
  assert.match(D(dir, 2, "exam").out, /✓ it passes here/); assert.ok(fs.existsSync(path.join(desk, ".tmp", "exam-1.png")));
  assert.match(D(dir, 2, "done", "classic script").out, /✓ card 1 glued/);
  const png = fs.readFileSync(path.join(dir, ".git", "classroom", "shots", "1.png")); assert.equal(png.subarray(1, 4).toString(), "PNG");
  assert.match(T(dir, "board", "1").out, /the page at the end of its exam: .*1\.png/);
});

test("page exam: what it can do and what it catches", page, () => {
  const E = {
    ok: '// Type, choose, send: the thanks page opens.\n// open: web/form.html\nfill("#name", "Mohammed"); see($("#hi").textContent === "hi Mohammed", "the greeting");\n$("#send").click();\n// next page\nsee($("#t").textContent === "thanks", "thanks");\n',
    keys: '// The arrows work in an old game too.\n// open: web/form.html\npress("ArrowLeft"); see($("#hi").textContent === "37 ArrowLeft", $("#hi").textContent);\n$("#ask").click(); see(dialogs.includes("sure?"), "the question");\n',
    late: '// See waits, even without await.\n// open: web/form.html\nsetTimeout(() => { $("#hi").textContent = "soon"; }, 300);\nsee(() => $("#hi").textContent === "soon", "soon");\n',
    words: '// Like a person: read the words, click them, type under a label, press Enter.\n// open: web/person.html\nawait click("Start now"); await see("Ready, 1 click");\nclick("Start now"); click("start now"); await see("Ready, 3 clicks", 3);\nawait press("ArrowRight"); await see(() => Number($("#x").textContent) > 0, "the hero moving while the key is held");\nawait click("Cart"); await see("the cart");\nfill("Your name", "Mohammed"); await see("Mohammed"); press("Enter");\n// next page\nsee("thanks");\n',
    covered: '// Nobody can press a covered button.\n// open: web/person.html\nawait click("Buy");\n',
    hidden: '// Nobody can press a hidden button.\n// open: web/person.html\nawait click("#ghost");\n',
    never: '// See without await still fails.\n// open: web/form.html\nsee(() => $("#nothing").textContent, "a thing that never comes", 1);\n',
    line: '// The line of the exam is shown.\n// open: web/form.html\nconst a = 1;\n$("#zz").click();\n',
    breaks: '// The page breaks by itself.\n// open: web/breaks.html\nawait wait(100);\n',
    away: '// Leaves the page.\n// open: web/form.html\n$("#send").click(); await wait(1500);\n',
    served: '// A plain folder of pages is served.\n// open: /web/module.html\nawait see(() => $("#m").textContent === "module works", "the module");\nsee((await fetch("/nothing")).status === 404, "404");\n',
  };
  const dir = project({ roles: { web: ["web/**"] }, cards: Object.keys(E).map((id) => ({ id, role: "web", do: id })) }, {
    "web/form.html": '<!doctype html><link rel="stylesheet" href="http://fonts.invalid/x.css"><p id="hi">hi</p><form action="thanks.html"><input id="name"><button id="send">send</button></form><button id="ask" onclick="confirm(\'sure?\')">ask</button><script>const p = document.querySelector("#hi"); document.querySelector("#name").addEventListener("input", (e) => { p.textContent = "hi " + e.target.value; }); addEventListener("keydown", (e) => { p.textContent = e.keyCode + " " + e.code; });</script>',
    "web/person.html": '<!doctype html><button id="s">Start now</button><p id="r"></p><p id="x">0</p><form action="thanks.html"><label>Your name <input id="who"></label></form><button id="ghost" style="display:none">Ghost</button><nav style="display:none"><button>Cart</button></nav><button onclick="r.textContent=\'the cart\'">Cart</button><div style="position:relative;width:200px;height:60px"><button>Buy</button><div class="overlay" style="position:absolute;inset:0"></div></div><script>let n = 0, x = 0, down = {}; const $ = (q) => document.querySelector(q); $("#s").addEventListener("pointerdown", () => { const now = n + 1; queueMicrotask(() => queueMicrotask(() => { n = now; $("#r").textContent = "Ready, " + n + (n > 1 ? " clicks" : " click"); })); }); addEventListener("keydown", (e) => { down[e.code] = true; }); addEventListener("keyup", (e) => { down[e.code] = false; }); (function frame() { if (down.ArrowRight) $("#x").textContent = String(++x); requestAnimationFrame(frame); })();</script>',
    "web/thanks.html": '<!doctype html><p id="t">thanks</p>', "web/breaks.html": '<!doctype html><img src="missing.png"><script>setTimeout(() => { null.x; }, 20);</script>',
    "web/module.html": '<!doctype html><p id="m"></p><script type="module" src="m.js"></script>', "web/m.js": 'document.querySelector("#m").textContent = "module works";\nexport {};\n',
    ...Object.fromEntries(Object.entries(E).map(([k, v]) => [`.exams/${k}.mjs`, v])) }, 0);
  const run = (id) => T(dir, "exam", id);
  for (const id of ["ok", "keys", "words", "late", "served"]) assert.match(run(id).out, /✓ it passes here/, `${id}: ${run(id).out}`);
  assert.match(run("covered").out, /Buy, to click it \(<div class="overlay"> covers it\)/); assert.match(run("hidden").out, /not visible/);
  assert.match(run("never").out, /not seen in 1 s: a thing that never comes/);
  assert.match(run("line").out, /reading 'click'.*line 4: \$\("#zz"\)\.click\(\);/);
  const b = run("breaks").out; assert.match(b, /missing\.png/); assert.match(b, /reading 'x'/);
  assert.match(run("away").out, /went to another address[\s\S]*next page/);
  const env = (id, e) => cls(dir, ["exam", id], e);
  assert.match(T(dir, "exam", "--check").out, /Page exams work on this computer: .* pressed a button/);
  const none = cls(dir, ["exam", "--check"], { CLASS_BROWSER: path.join(os.tmpdir(), "no-such-browser") }); assert.equal(none.code, 1); assert.match(none.out, /cannot judge pages: there is no Edge or Chrome/);
  write(dir, { ".exams/late.mjs": "// Never ends.\n// open: web/form.html\nfor (;;) {}\n" }); assert.match(env("late", { CLASS_EXAM_SEC: "3" }).out, /did not finish in 3 s: an endless loop/);
});

const SERVER = 'import http from "node:http";\nlet n = 0;\nhttp.createServer((q, r) => { if (q.url === "/add") n++; r.setHeader("content-type", "text/html"); r.end(q.url === "/" ? `<p id="n">${n}</p>${"X"}` : String(n)); }).listen(process.argv[2], process.argv[3] || "127.0.0.1");\n';
test("page exam on the running app: started on a free port, fresh when a glued exam needs it, stopped afterwards", page, () => {
  const dir = project({ exams: true, start: "node app/server.mjs {port} localhost", roles: { app: ["app/**"], more: ["more/**"] }, cards: [{ id: "1", role: "app", do: "server" }, { id: "2", role: "app", do: "add", after: ["1"] }] }, {
    ".exams/1.mjs": '// The counter starts at 0.\n// open: /\nsee($("#n").textContent === "0", "0, but it is " + $("#n").textContent);\n',
    ".exams/2.mjs": '// Adding one shows Y on the page and changes the counter.\n// open: /\nsee(document.body.textContent.includes("Y"), "Y"); await fetch("/add");\n' }), desk = deskOf(dir, 2);
  D(dir, 2, "take"); write(desk, { "app/server.mjs": SERVER });
  assert.match(D(dir, 2, "done", "server").out, /✓ card 1 glued/);
  D(dir, 2, "take"); write(desk, { "app/server.mjs": SERVER.replace('"X"', '"Y"') }); // exam 2 changes the server's memory; exam 1 must still be judged fairly
  assert.match(D(dir, 2, "done", "add").out, /✓ card 2 glued/);
  if (!WIN) assert.equal(execFileSync("sh", ["-c", `ps ax | grep "[a]pp/server.mjs" | grep -c "${path.basename(path.dirname(dir))}" || true`], { encoding: "utf8" }).trim(), "0", "no server is left running");
  // killed in the middle of an exam: the app does not live on without it
  if (!WIN) {
    write(dir, { ".exams/1.mjs": "// Slow.\n// open: /\nawait wait(20000);\n" });
    const alive = () => Number(execFileSync("sh", ["-c", 'ps ax -o command | grep "[a]pp/server.mjs" | grep -vc _app || true'], { encoding: "utf8" }).trim());
    execFileSync(process.execPath, ["-e", `const p = require("child_process").spawn(process.execPath, ["class.mjs", "exam", "1"], { stdio: "ignore" }); setTimeout(() => { p.kill("SIGKILL"); }, 4000);`], { cwd: dir, env: ENV() });
    execFileSync("sleep", ["1.5"]); assert.equal(alive(), 0, "the app stopped with the process that asked for it");
  }
  // an app that breaks: the server's own words come back
  const bad = project({ exams: true, start: "node app/server.mjs {port}", roles: { app: ["app/**"] }, cards: [{ id: "1", role: "app", do: "server" }] }, { ".exams/1.mjs": '// The page opens.\n// open: /\nsee($("#n"), "n");\n' });
  D(bad, 2, "take"); write(deskOf(bad, 2), { "app/server.mjs": 'throw new Error("no database");\n' });
  D(bad, 2, "done", "x"); assert.match(state(bad).cards["1"].reason, /The app did not start[\s\S]*no database/);
});

test("when the machine cannot judge, a person looks and nobody is blamed", () => {
  const EX = '// The app opens.\n// open: /\nsee($("#n"), "n");\n', board = { exams: true, roles: { app: ["app/**"] }, cards: [{ id: "1", role: "app", do: "server" }] };
  const none = { CLASS_BROWSER: path.join(os.tmpdir(), "no-such-browser") };
  const a = project(board, { ".exams/1.mjs": EX, "app/x.html": "x" });
  D(a, 2, "take"); write(deskOf(a, 2), { "app/y.html": "<p id=n>" });
  assert.match(cls(deskOf(a, 2), ["exam"], none).out, /cannot judge it: there is no Edge or Chrome/);
  assert.match(cls(deskOf(a, 2), ["done", "x"], none).out, /a person must look: the machine could not judge it: there is no Edge or Chrome/);
  assert.equal(state(a).cards["1"].status, "gold-wait"); assert.equal(state(a).cards["1"].fails, undefined);
  assert.match(cls(a, ["ok", "1"], none).out, /✓ card 1 glued/);
  const b = project(board, { ".exams/1.mjs": EX, "package.json": '{"type":"module","scripts":{"dev":"vite"}}' }); // an app that needs a server, and the board does not say how
  D(b, 2, "take"); write(deskOf(b, 2), { "app/y.html": "y" }); assert.match(D(b, 2, "done", "x").out, /a person must look: .*the board does not say how to start the app/);
  const c = project({ ...board, start: "no-such-command-here {port}" }, { ".exams/1.mjs": EX });
  D(c, 2, "take"); write(deskOf(c, 2), { "app/y.html": "y" }); assert.match(D(c, 2, "done", "x").out, /a person must look: .*does not run on this computer/);
  // a card whose exam never reached main is not glued silently
  const d = project({ ...board, exams: false }); D(d, 2, "take"); write(deskOf(d, 2), { "app/y.html": "y" });
  const bd = JSON.parse(fs.readFileSync(path.join(d, "board.json"), "utf8")); bd.exams = true; write(d, { "board.json": JSON.stringify(bd) }); save(d, "exams on");
  assert.match(D(d, 2, "done", "x").out, /a person must look: it has no exam on main/);
});

// ---------------------------------------------------------------- MCP, and the Teacher's Desk
function mcp(desk) {
  const p = spawn(process.execPath, [path.join(desk, "class.mjs"), "mcp", "--desk", desk], { cwd: desk, env: ENV(), stdio: ["pipe", "pipe", "ignore"] });
  let buf = "", n = 0; const wait = new Map();
  p.stdout.on("data", (d) => { buf += d; for (let i; (i = buf.indexOf("\n")) >= 0; buf = buf.slice(i + 1)) { const m = JSON.parse(buf.slice(0, i)); wait.get(m.id)?.(m.result || m.error); } });
  const call = (method, params) => new Promise((r) => { wait.set(++n, r); p.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: n, method, params }) + "\n"); });
  return { call, tool: async (name, args = {}) => { const r = await call("tools/call", { name, arguments: args }); return { text: r.content?.[0]?.text || "", error: r.isError }; }, close: () => p.stdin.end() };
}
test("MCP: agents and the lead have the exam tool", async () => {
  const dir = project(CARTS), w = mcp(deskOf(dir, 2)), l = mcp(deskOf(dir, 1));
  try {
    for (const c of [w, l]) { await c.call("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "t" } }); assert.ok((await c.call("tools/list", {})).tools.some((t) => t.name === "exam")); }
    write(deskOf(dir, 1), { ".exams/1.mjs": CART });
    assert.match((await l.tool("exam")).text, /✓ card 1[\s\S]*On main/);
    assert.match((await w.tool("take")).text, /Its exam: The cart adds up/);
    const bad = await w.tool("exam"); assert.equal(bad.error, true); assert.match(bad.text, /it fails here[\s\S]*Cannot find module/);
    write(deskOf(dir, 2), { "src/cart/index.js": "export const total = (a) => a.reduce((s, n) => s + n, 0);\n" });
    assert.match((await w.tool("exam", { card: "1" })).text, /✓ it passes here/);
    assert.match((await w.tool("done", { note: "sum", wait_seconds: 60 })).text, /✓ Card 1 is glued into main/);
  } finally { w.close(); l.close(); }
});

test("three agents wait for one card: one gets it, and the others keep waiting in the same call instead of waking up for nothing", async () => {
  const dir = project({ roles: { a: ["src/a/**"], b: ["src/b/**"], c: ["src/c/**"] }, cards: [{ id: "1", role: "a", do: "a" }, { id: "2", role: "b", do: "b", after: ["1"] }, { id: "9", role: "c", do: "c", after: ["2"] }] }, {}, 0);
  T(dir, "desk", "4"); // the class waits for start
  const cs = [1, 2, 3].map((n) => mcp(deskOf(dir, n)));
  try {
    for (const c of cs) await c.call("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "t" } });
    const back = [], calls = cs.map((c, i) => c.tool("take", { wait_seconds: 12 }).then((r) => { back.push([i, r.text]); return r; }));
    const byCommand = clsAsync(deskOf(dir, 4), ["take", "--wait", "0.2"]).then((r) => { back.push([3, r.out]); return r; });
    await new Promise((r) => setTimeout(r, 1500)); T(dir, "start"); await new Promise((r) => setTimeout(r, 5500));
    assert.equal(back.length, 1, `only the one with the card came back: ${JSON.stringify(back)}`); assert.match(back[0][1], /^Card 1 \[a\]/m);
    await Promise.all([...calls, byCommand]);
    assert.equal(back.filter(([, t]) => /^Card \d \[/m.test(t)).length, 1); assert.equal(back.filter(([i, t]) => i < 3 && /Nothing arrived in 12 seconds/.test(t)).length + (back.some(([i, t]) => i === 3 && /Nothing ready/.test(t)) ? 1 : 0), 3);
  } finally { for (const c of cs) c.close(); }
});

function req(port, method, p, { token, body } = {}) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const r = http.request({ host: "127.0.0.1", port, method, path: p, headers: { ...(token ? { "x-token": token } : {}), ...(data ? { "content-type": "application/json", "content-length": Buffer.byteLength(data) } : {}) } }, (res) => {
      let t = ""; res.on("data", (d) => (t += d)); res.on("end", () => resolve({ status: res.statusCode, text: t }));
    });
    r.on("error", reject); if (data) r.write(data); r.end();
  });
}
test("Teacher's Desk: which card waits for an exam, what the exam says, its picture, why a person must look, and a parked card that starts again", async () => {
  const X = (n) => `// The answer is ${n}.\nif (${n} !== 42) throw new Error("no");\nimport "../src/a/x.js";\n`;
  const dir = project({ exams: true, lead: "desk-1", roles: { a: ["src/a/**"], b: ["src/b/**"], c: ["src/c/**"] }, cards: [{ id: "1", role: "a", do: "a" }, { id: "2", role: "b", do: "b" }, { id: "3", role: "c", do: "c" }] }, { ".exams/1.mjs": X(42), ".exams/3.mjs": X(42) });
  fs.copyFileSync(path.join(SRC, "teacher.mjs"), path.join(dir, "teacher.mjs")); fs.cpSync(path.join(SRC, "teacher"), path.join(dir, "teacher"), { recursive: true });
  const s = state(dir), key = (...x) => JSON.stringify(x);
  s.cards["1"] = { status: "gold-wait", holder: "desk-2", rev: 1, look: "the machine could not judge it: no browser" };
  s.cards["3"] = { status: "lead-wait", holder: "desk-2", rev: 2, fails: 2, reason: "x", snap: key("c", "c", null, false, "another exam") }; fs.writeFileSync(stateFile(dir), JSON.stringify(s));
  write(dir, { ".git/classroom/shots/1.png": "\x89PNG" });
  const port = 47600 + Math.floor(Math.random() * 900), home = fs.mkdtempSync(path.join(os.tmpdir(), "trs19h-"));
  const app = spawn(process.execPath, [path.join(dir, "teacher.mjs"), dir, "--port", String(port), "--no-open"], { cwd: dir, env: ENV({ HOME: home, USERPROFILE: home }), stdio: "ignore" });
  try {
    let html = null; for (let i = 0; i < 200 && !html; i++) { await new Promise((r) => setTimeout(r, 150)); try { const g = await req(port, "GET", "/"); if (g.status === 200) html = g.text; } catch {} }
    assert.ok(html, "the app started");
    const token = /name="token" content="([^"]+)"/.exec(html)[1], S = JSON.parse((await req(port, "GET", "/api/snapshot", { token })).text), c = Object.fromEntries(S.cards.map((x) => [x.id, x]));
    assert.equal(c["1"].exam, "The answer is 42."); assert.match(c["1"].look, /no browser/); assert.ok(c["1"].shot);
    assert.equal(c["2"].noExam, true); assert.equal(c["2"].status, "ready"); assert.equal(c["1"].noExam, false);
    assert.equal(c["3"].status, "ready", "its exam changed since it was parked: it starts again, as class.mjs says");
    const e = JSON.parse((await req(port, "GET", "/api/exam?card=1", { token })).text); assert.match(e.text, /The answer is 42/); assert.match(e.shot, /^data:image\/png;base64,/);
    assert.equal((await req(port, "GET", "/api/exam?card=1")).status, 401, "not without the token"); assert.equal((await req(port, "GET", "/api/exam?card=..%2F..%2Fx", { token })).status, 400);
    const board = { ...S.board, start: "npx vite --port {port}" }; const saved = JSON.parse((await req(port, "POST", "/api/board/save", { token, body: { board } })).text); assert.equal(saved.ok, true, JSON.stringify(saved));
    assert.ok(!fs.existsSync(path.join(dir, ".git", "classroom", "board.lock")), "the board lock is free again");
    const wiz = path.join(home, "shop"); write(wiz, { "package.json": '{"scripts":{"dev":"vite"}}' });
    assert.equal(JSON.parse((await req(port, "POST", "/api/wizard/inspect", { token, body: { path: wiz } })).text).suggested.start, "npx vite --port {port} --strictPort");
  } finally { app.kill(); }
});
