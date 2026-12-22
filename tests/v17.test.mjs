// TRS Classroom v1.7 — scenario tests for what v1.7 adds (and the core loop it must not break).
// Run:  node --test tests/*.test.mjs
// Each test builds a real Git project in a temp folder and drives agents through the CLI, as real agents do.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLASS = path.join(HERE, "..", "class.mjs");

// the project's test: fails when a src file says BROKEN, with the real error early and a lot of noise after it
const VERIFY = `import fs from "node:fs";
const files = fs.existsSync("src") ? fs.readdirSync("src") : [];
let bad = null;
for (const f of files) if (fs.readFileSync("src/" + f, "utf8").includes("BROKEN")) bad = f;
console.log("running checks");
if (bad) console.log("AssertionError: src/" + bad + " is broken (the real cause)");
for (let i = 0; i < 80; i++) console.log("noise line " + i);
console.log(bad ? "1 failing" : "all passing");
process.exit(bad ? 1 : 0);
`;

function sh(cwd, cmd, args) { return execFileSync(cmd, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }); }
function project(board) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "trs17-")), dir = path.join(root, "proj");
  fs.mkdirSync(dir);
  sh(dir, "git", ["init", "-q", "-b", "main"]);
  sh(dir, "git", ["config", "user.name", "teacher"]); sh(dir, "git", ["config", "user.email", "t@x"]);
  fs.copyFileSync(CLASS, path.join(dir, "class.mjs"));
  fs.writeFileSync(path.join(dir, "verify.mjs"), VERIFY);
  fs.writeFileSync(path.join(dir, "board.json"), JSON.stringify({ main: "main", test: "node verify.mjs", ...board }, null, 2));
  fs.mkdirSync(path.join(dir, "src")); fs.writeFileSync(path.join(dir, "src", "base.js"), "export const base = 1;\n");
  sh(dir, "git", ["add", "-A"]); sh(dir, "git", ["commit", "-qm", "start"]);
  return dir;
}
function cls(cwd, args, name = null) {
  const env = { ...process.env, CLASS_TICK_SEC: "1" };
  delete env.CLASS_NAME; delete env.NODE_TEST_CONTEXT; if (name) env.CLASS_NAME = name;
  try { return { code: 0, out: execFileSync(process.execPath, [path.join(cwd, "class.mjs"), ...args], { cwd, encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"] }) }; }
  catch (e) { return { code: e.status, out: `${e.stdout || ""}${e.stderr || ""}` }; }
}
// the teacher's class.mjs is always the one in the project; agents run it from their desks too
const T = (dir, ...a) => cls(dir, a);
const desk = (dir, name) => path.join(path.dirname(dir), `${path.basename(dir)}-desk-${name}`);
const A = (dir, name, ...a) => cls(fs.existsSync(desk(dir, name)) ? desk(dir, name) : dir, a, name);
const write = (d, rel, text) => { fs.mkdirSync(path.dirname(path.join(d, rel)), { recursive: true }); fs.writeFileSync(path.join(d, rel), text); };
const state = (dir) => JSON.parse(fs.readFileSync(path.join(dir, ".git", "classroom", "state.json"), "utf8"));
const events = (dir) => { try { return fs.readFileSync(path.join(dir, ".git", "classroom", "events.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
const board = (dir) => JSON.parse(fs.readFileSync(path.join(dir, "board.json"), "utf8"));
const ROLES = { core: ["src/core*.js", "tests/core/**"], ui: ["src/ui*.js", "tests/ui/**"], docs: ["docs/**"] };

// ---------------------------------------------------------------- 1. failure memory
test("a failed test keeps the FIRST error, not only the last lines", () => {
  const dir = project({ roles: ROLES, agents: { a: {} }, cards: [{ id: "1", role: "core", do: "core" }] });
  A(dir, "a", "take");
  write(desk(dir, "a"), "src/core.js", "BROKEN\n");
  const r = A(dir, "a", "done", "try");
  assert.match(r.out, /returned/);
  const s = state(dir).cards["1"];
  assert.equal(s.status, "returned");
  assert.match(s.reason, /AssertionError: src\/core\.js is broken \(the real cause\)/, "the first error is kept");
  assert.match(s.reason, /1 failing/, "the summary at the end is kept");
  assert.ok(s.reason.length < 3300, "at most about 3 KB");
  const t = A(dir, "a", "take");
  assert.match(t.out, /the real cause/, "take shows it to the agent");
});

test("node:test output: the failing test is found, not a passing test whose name says 'failed' (seen live)", () => {
  const dir = project({ test: "node --test", roles: ROLES, agents: { a: {} }, cards: [{ id: "1", role: "core", do: "core" }] });
  A(dir, "a", "take");
  const d = desk(dir, "a");
  write(d, "tests/core/a.test.js", `import { test } from "node:test";\nfor (let i = 0; i < 40; i++) test("loaders that failed become null " + i, () => {});\n`);
  write(d, "tests/core/z.test.js", `import { test } from "node:test";\nimport assert from "node:assert/strict";\ntest("speed matches the original", () => { assert.equal(1, 2, "the run speed must match the Kotlin source"); });\nfor (let i = 0; i < 40; i++) test("more passing " + i, () => {});\n`);
  write(d, "src/core.js", "1\n");
  A(dir, "a", "done", "x");
  const r = state(dir).cards["1"].reason;
  assert.match(r, /not ok \d+ - speed matches the original/, r);
  assert.match(r, /the run speed must match the Kotlin source/);
  assert.doesNotMatch(r.split("…")[0], /^ok \d+ - loaders that failed/m, "a passing test is not shown as the first failure");
});

// ---------------------------------------------------------------- 2. tests already on main are protected
test("a card may add tests, but not change, delete or rename tests already on main", () => {
  const dir = project({ roles: ROLES, agents: { a: {}, b: {} }, cards: [
    { id: "1", stage: 1, role: "core", do: "core + its test" },
    { id: "2", stage: 2, role: "core", do: "more core" },
  ] });
  A(dir, "a", "take"); write(desk(dir, "a"), "src/core.js", "export const c = 1;\n"); write(desk(dir, "a"), "tests/core/core.test.js", "// test\nassert(c === 1)\n");
  assert.match(A(dir, "a", "done", "core").out, /glued/);
  A(dir, "b", "take");
  const d = desk(dir, "b");
  write(d, "tests/core/core.test.js", "// weakened\n");
  let r = A(dir, "b", "done", "x");
  assert.notEqual(r.code, 0); assert.match(r.out, /tests\/core\/core\.test\.js\s+\(changed\)/);
  assert.equal(state(dir).cards["2"].status, "doing", "nothing was handed in");
  assert.ok(events(dir).some((e) => e.kind === "tests" && e.card === "2"), "news for the lead");
  sh(d, "git", ["checkout", "main", "--", "tests/core/core.test.js"]);
  fs.rmSync(path.join(d, "tests/core/core.test.js"));
  r = A(dir, "b", "done", "x"); assert.notEqual(r.code, 0); assert.match(r.out, /\(deleted\)/);
  sh(d, "git", ["checkout", "main", "--", "tests/core/core.test.js"]);
  sh(d, "git", ["mv", "tests/core/core.test.js", "tests/core/old.test.js"]);
  r = A(dir, "b", "done", "x"); assert.notEqual(r.code, 0); assert.match(r.out, /renamed to tests\/core\/old\.test\.js/);
  sh(d, "git", ["mv", "tests/core/old.test.js", "tests/core/core.test.js"]);
  // a NEW test file is fine, and so is the code
  write(d, "tests/core/more.test.js", "// new\n"); write(d, "src/core2.js", "export const d = 2;\n");
  r = A(dir, "b", "done", "more"); assert.equal(r.code, 0, r.out); assert.match(r.out, /glued/);
});

test('"edit_tests": true lets one card change tests on main; the lead may allow it on a card in hand', () => {
  const dir = project({ lead: "boss", roles: ROLES, agents: { boss: {}, a: {} }, cards: [
    { id: "1", stage: 1, role: "core", do: "core + test" }, { id: "2", stage: 2, role: "core", do: "change the behaviour" },
  ] });
  A(dir, "a", "take"); write(desk(dir, "a"), "tests/core/t.test.js", "old\n"); write(desk(dir, "a"), "src/core.js", "1\n");
  assert.match(A(dir, "a", "done", "x").out, /glued/);
  A(dir, "a", "take"); write(desk(dir, "a"), "tests/core/t.test.js", "new behaviour\n");
  assert.notEqual(A(dir, "a", "done", "x").code, 0);
  A(dir, "boss", "lead");
  let r = A(dir, "boss", "plan", "edit", "2", "--edit-tests", "yes");
  assert.equal(r.code, 0, r.out); assert.equal(board(dir).cards[1].edit_tests, true);
  r = A(dir, "boss", "plan", "edit", "2", "--role", "ui");
  assert.notEqual(r.code, 0, "a card in hand keeps its badge"); assert.match(r.out, /in hand/);
  r = A(dir, "a", "done", "x"); assert.equal(r.code, 0, r.out); assert.match(r.out, /glued/);
  assert.match(fs.readFileSync(path.join(dir, "tests/core/t.test.js"), "utf8"), /new behaviour/);
});

test('the board\'s "tests" list replaces the default test patterns, and only the teacher sets it', () => {
  const dir = project({ lead: "boss", tests: ["checks/**"], roles: { core: ["src/**", "checks/**", "tests/**"] }, agents: { boss: {}, a: {} }, cards: [
    { id: "1", stage: 1, role: "core", do: "x" }, { id: "2", stage: 2, role: "core", do: "y" } ] });
  A(dir, "a", "take"); write(desk(dir, "a"), "checks/c.js", "1\n"); write(desk(dir, "a"), "tests/t.test.js", "1\n");
  assert.match(A(dir, "a", "done", "x").out, /glued/);
  A(dir, "a", "take"); write(desk(dir, "a"), "tests/t.test.js", "2\n"); // not a protected file on this board
  assert.equal(A(dir, "a", "done", "x").code, 0);
  A(dir, "boss", "lead"); A(dir, "boss", "plan");
  const pj = path.join(desk(dir, "boss"), "plan.json"), b = JSON.parse(fs.readFileSync(pj, "utf8")); b.tests = [];
  fs.writeFileSync(pj, JSON.stringify(b));
  const r = A(dir, "boss", "plan", "apply"); assert.notEqual(r.code, 0); assert.match(r.out, /"tests" belongs to the teacher/);
});

// ---------------------------------------------------------------- 3. twice-failed cards go to the lead
test("with a lead, a card whose tests fail twice is parked; changing it starts it again with its history", () => {
  const dir = project({ lead: "boss", roles: ROLES, agents: { boss: {}, a: {}, b: {} }, cards: [
    { id: "1", role: "core", do: "core" }, { id: "2", role: "ui", do: "the screen" } ] });
  A(dir, "boss", "lead");
  A(dir, "a", "take");
  write(desk(dir, "a"), "src/core.js", "BROKEN 1\n");
  assert.match(A(dir, "a", "done", "try 1").out, /returned/);
  assert.equal(state(dir).cards["1"].status, "returned");
  A(dir, "a", "take"); write(desk(dir, "a"), "src/core.js", "BROKEN 2\n");
  const r = A(dir, "a", "done", "try 2");
  assert.match(r.out, /parked for the lead/);
  const s = state(dir).cards["1"];
  assert.equal(s.status, "lead-wait"); assert.equal(s.fails, 2);
  assert.ok(events(dir).some((e) => e.kind === "stuck" && e.parked && e.card === "1"));
  // the agent is free: it takes the next card
  const t = A(dir, "a", "take"); assert.match(t.out, /Card 2 \[ui\]/, t.out);
  assert.match(A(dir, "boss", "lead").out, /PARKED for you/);
  assert.match(A(dir, "boss", "status").out, /parked for the lead/);
  // the lead clarifies card 1: it starts again for whoever is free, with the earlier try's history
  const e = A(dir, "boss", "plan", "edit", "1", "--do", "core: write src/core.js WITHOUT the word that breaks the check");
  assert.equal(e.code, 0, e.out);
  const t2 = A(dir, "b", "take");
  assert.match(t2.out, /Card 1 \[core\]/, t2.out);
  assert.match(t2.out, /earlier try of this card \(by a\) failed its tests 2×/);
  assert.match(t2.out, /card-1-try1/);
  assert.match(t2.out, /the real cause/);
  assert.ok(sh(dir, "git", ["branch", "--list", "card-1-try1"]).includes("card-1-try1"), "the earlier work is kept");
  assert.ok(!fs.existsSync(path.join(desk(dir, "b"), "src/core.js")), "a fresh start from main");
  write(desk(dir, "b"), "src/core.js", "export const ok = true;\n");
  assert.match(A(dir, "b", "done", "fixed").out, /glued/);
  assert.equal(state(dir).cards["1"].status, "landed");
});

test("parking keeps one wearer per badge: a restarted card waits while its badge is worn", () => {
  const dir = project({ lead: "boss", roles: ROLES, agents: { boss: {}, a: {}, b: {} }, cards: [
    { id: "1", role: "core", do: "core" }, { id: "2", role: "core", do: "other" } ] });
  A(dir, "boss", "lead");
  A(dir, "a", "take");
  for (let i = 0; i < 2; i++) { write(desk(dir, "a"), "src/core.js", `BROKEN ${i}\n`); A(dir, "a", "done", "x"); if (i === 0) A(dir, "a", "take"); }
  assert.equal(state(dir).cards["1"].status, "lead-wait");
  assert.match(A(dir, "a", "take").out, /Card 2 \[core\]/);
  A(dir, "boss", "plan", "edit", "1", "--do", "core, clearer");
  const t = A(dir, "b", "take");
  assert.doesNotMatch(t.out, /Card 1 \[core\]/, "badge core is worn by a for card 2");
  assert.match(t.out, /waits for badge "core"/);
});

test("conflicts and teacher refusals do not count as failed tests; without a lead nothing is parked", () => {
  const dir = project({ roles: ROLES, agents: { a: {} }, cards: [{ id: "1", role: "core", do: "core" }] });
  A(dir, "a", "take");
  for (let i = 0; i < 3; i++) { write(desk(dir, "a"), "src/core.js", `BROKEN ${i}\n`); A(dir, "a", "done", "x"); A(dir, "a", "take"); }
  const s = state(dir).cards["1"];
  assert.equal(s.status, "doing", "no lead: it keeps coming back to its agent"); assert.equal(s.fails, 3);
  assert.ok(events(dir).some((e) => e.kind === "stuck" && !e.parked), "the old stuck news after 3 returns");
});

test("the lead may cancel a parked card; finish does not wait for it then", () => {
  const dir = project({ lead: "boss", roles: ROLES, agents: { boss: {}, a: {} }, cards: [{ id: "1", role: "core", do: "core" }] });
  A(dir, "boss", "lead");
  A(dir, "a", "take");
  for (let i = 0; i < 2; i++) { write(desk(dir, "a"), "src/core.js", `BROKEN ${i}\n`); A(dir, "a", "done", "x"); if (!i) A(dir, "a", "take"); }
  assert.match(T(dir, "finish").out, /parked for the lead/);
  assert.equal(A(dir, "boss", "plan", "cancel", "1").code, 0);
  assert.equal(board(dir).cards[0].cancelled, true);
  const f = T(dir, "finish"); assert.equal(f.code, 0, f.out);
});

test("with a lead, merge conflicts never park a card (they are not failed tests)", () => {
  const dir = project({ lead: "boss", shared: ["shared/**"], roles: ROLES, agents: { boss: {}, a: {}, b: {} }, cards: [
    { id: "1", role: "core", do: "core" }, { id: "2", role: "ui", do: "ui" } ] });
  A(dir, "boss", "lead");
  A(dir, "a", "take"); A(dir, "b", "take");
  write(desk(dir, "a"), "shared/list.md", "core\n"); write(desk(dir, "b"), "shared/list.md", "ui\n");
  assert.match(A(dir, "a", "done", "a").out, /glued/);
  for (let i = 0; i < 2; i++) {
    const r = A(dir, "b", "done", "b"); assert.match(r.out, /conflicts with the latest main/i, r.out);
    A(dir, "b", "take"); write(desk(dir, "b"), "src/ui.js", `ui ${i}\n`); // the agent tries again without fixing it
  }
  const s = state(dir).cards["2"];
  assert.equal(s.status, "doing"); assert.equal(s.fails, undefined, "a conflict is not a failed test");
  A(dir, "b", "refresh");
  write(desk(dir, "b"), "shared/list.md", "core\nui\n");
  assert.match(A(dir, "b", "done", "merged").out, /glued/);
});

// ---------------------------------------------------------------- 4. plan add / edit / cancel
test("plan add / edit / cancel: one card at a time, checked like plan apply", () => {
  const dir = project({ lead: "boss", roles: ROLES, agents: { boss: {}, a: {} }, cards: [{ id: "1", role: "core", do: "core" }] });
  A(dir, "boss", "lead");
  let r = A(dir, "boss", "plan", "add", "--role", "ui", "--do", "the screen", "--stage", "2");
  assert.equal(r.code, 0, r.out); assert.match(r.out, /added card 2/);
  r = A(dir, "boss", "plan", "add", "--role", "nope", "--do", "x"); assert.notEqual(r.code, 0); assert.match(r.out, /badge "nope" does not exist/);
  r = A(dir, "boss", "plan", "add", "--role", "docs"); assert.notEqual(r.code, 0); assert.match(r.out, /--do/);
  r = A(dir, "boss", "plan", "add", "--id", "1", "--role", "docs", "--do", "x"); assert.notEqual(r.code, 0); assert.match(r.out, /already on the board/);
  r = A(dir, "boss", "plan", "edit", "2", "--do", "the screen, with tests", "--gold", "yes", "--after", "1");
  assert.equal(r.code, 0, r.out);
  const c2 = board(dir).cards.find((c) => c.id === "2");
  assert.deepEqual([c2.do, c2.gold, c2.after], ["the screen, with tests", true, ["1"]]);
  r = A(dir, "boss", "plan", "edit", "2", "--gold", "no"); assert.notEqual(r.code, 0); assert.match(r.out, /only the teacher removes a gold star/);
  r = A(dir, "boss", "plan", "cancel", "2"); assert.equal(r.code, 0, r.out); assert.equal(board(dir).cards.find((c) => c.id === "2").cancelled, true);
  r = A(dir, "a", "plan", "add", "--role", "ui", "--do", "x"); assert.notEqual(r.code, 0); assert.match(r.out, /Only the lead/);
  assert.match(sh(dir, "git", ["log", "--format=%s", "-3"]), /plan: cancelled card 2 \(by boss\)/, "each change is a commit on main");
  // a stale plan.json draft is refused after a one-card change
  A(dir, "boss", "plan"); A(dir, "boss", "plan", "add", "--role", "docs", "--do", "readme");
  r = A(dir, "boss", "plan", "apply"); assert.notEqual(r.code, 0); assert.match(r.out, /board changed since you ran\s+plan/);
});

test("the teacher may use plan add/edit/cancel too, and keeps every right", () => {
  const dir = project({ roles: ROLES, agents: { a: {} }, cards: [{ id: "1", role: "core", do: "core", gold: true }] });
  const r = T(dir, "plan", "edit", "1", "--gold", "no"); assert.equal(r.code, 0, r.out);
  assert.equal(board(dir).cards[0].gold, undefined);
});

// ---------------------------------------------------------------- 5. board checks
test("validate warns when the test command only builds, and when two badges of a stage share files", () => {
  const dir = project({ roles: ROLES, cards: [] });
  const v = (b) => { fs.writeFileSync(path.join(dir, "x.json"), JSON.stringify(b)); return T(dir, "validate", "--file", "x.json", "--json"); };
  const warn = (b) => JSON.parse(v(b).out).warnings.map((w) => w.msg).join("\n");
  assert.match(warn({ test: "npm ci && npm run build", roles: {}, cards: [] }), /looks like a build or install only/);
  assert.match(warn({ test: "./gradlew assembleDebug", roles: {}, cards: [] }), /looks like a build/);
  assert.doesNotMatch(warn({ test: "npm test", roles: {}, cards: [] }), /looks like a build/);
  assert.doesNotMatch(warn({ test: "npm run build && npm test", roles: {}, cards: [] }), /looks like a build/);
  assert.doesNotMatch(warn({ test: "node verify.mjs", roles: {}, cards: [] }), /looks like a build/);
  const cards = (r1, r2) => [{ id: "1", stage: 2, role: r1, do: "x" }, { id: "2", stage: 2, role: r2, do: "y" }];
  assert.match(warn({ test: "npm test", roles: { a: ["src/**"], b: ["src/ui/**"] }, cards: cards("a", "b") }), /badges "a" and "b" can both change src\/\*\* \/ src\/ui\/\*\*/);
  assert.doesNotMatch(warn({ test: "npm test", roles: { a: ["core/**"], b: ["ui/**"] }, cards: cards("a", "b") }), /can both change/);
  assert.doesNotMatch(warn({ test: "npm test", roles: { a: ["src/*.js"], b: ["src/*.css"] }, cards: cards("a", "b") }), /can both change/);
  assert.match(warn({ test: "npm test", roles: { a: ["src/app.js"], b: ["src/*.js"] }, cards: cards("a", "b") }), /can both change/);
  assert.doesNotMatch(warn({ test: "npm test", roles: { a: ["src/**"], b: ["src/ui/**"] }, cards: [{ id: "1", stage: 1, role: "a", do: "x" }, { id: "2", stage: 2, role: "b", do: "y" }] }), /can both change/, "different stages never run together");
  const err = JSON.parse(v({ roles: { a: ["x/**"] }, cards: [{ id: "1", role: "a", do: "x", edit_tests: "yes" }] }).out).errors.map((e) => e.msg).join("\n");
  assert.match(err, /"edit_tests" is true/);
});

// ---------------------------------------------------------------- 6. the core loop still works
test("core loop: stages, a gold card, the teacher's ok, glue on the merged result", () => {
  const dir = project({ roles: ROLES, agents: { a: {}, b: {} }, cards: [
    { id: "1", stage: 1, role: "docs", do: "contract", gold: true },
    { id: "2", stage: 2, role: "core", do: "core" }, { id: "3", stage: 2, role: "ui", do: "ui" } ] });
  A(dir, "a", "take"); write(desk(dir, "a"), "docs/contract.md", "# contract\n");
  assert.match(A(dir, "a", "done", "contract").out, /waits for the teacher/);
  assert.match(A(dir, "b", "take").out, /Nothing ready/);
  assert.equal(A(dir, "a", "ok", "1").code, 1, "an agent cannot approve");
  assert.match(T(dir, "ok", "1").out, /glued/);
  assert.match(A(dir, "a", "take").out, /Card 2/); assert.match(A(dir, "b", "take").out, /Card 3/);
  write(desk(dir, "a"), "src/core.js", "1\n"); write(desk(dir, "b"), "src/ui.js", "2\n");
  write(desk(dir, "b"), "src/core.js", "not mine\n");
  const r = A(dir, "b", "done", "ui"); assert.notEqual(r.code, 0); assert.match(r.out, /outside badge "ui"/);
  fs.rmSync(path.join(desk(dir, "b"), "src/core.js"));
  assert.match(A(dir, "a", "done", "core").out, /glued/); assert.match(A(dir, "b", "done", "ui").out, /glued/);
  assert.match(A(dir, "a", "take").out, /No cards are left/);
  assert.equal(T(dir, "finish").code, 0);
});

// ---------------------------------------------------------------- 7. MCP: the lead's plan tool takes one card
test("MCP: the plan tool adds and edits one card", async () => {
  const dir = project({ lead: "boss", roles: ROLES, agents: { boss: {}, a: {} }, cards: [] });
  A(dir, "boss", "lead");
  const p = spawn(process.execPath, [path.join(dir, "class.mjs"), "mcp", "--desk", desk(dir, "boss")], { cwd: dir, stdio: ["pipe", "pipe", "pipe"] });
  let buf = ""; const waiting = new Map();
  p.stdout.on("data", (d) => { buf += d; let i; while ((i = buf.indexOf("\n")) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); waiting.get(m.id)?.(m); } });
  let n = 0; const call = (method, params) => new Promise((res) => { const id = ++n; waiting.set(id, res); p.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n"); });
  await call("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "t" } });
  const tools = await call("tools/list", {});
  const plan = tools.result.tools.find((t) => t.name === "plan");
  assert.ok(plan.inputSchema.properties.action.enum.includes("add"));
  let r = await call("tools/call", { name: "plan", arguments: { action: "add", card: { role: "core", do: "core engine", stage: 1 } } });
  assert.equal(r.result.isError, false, r.result.content[0].text);
  r = await call("tools/call", { name: "plan", arguments: { action: "edit", card: { id: "1", do: "core engine with tests", edit_tests: true } } });
  assert.equal(r.result.isError, false, r.result.content[0].text);
  p.stdin.end();
  const c = board(dir).cards[0];
  assert.deepEqual([c.id, c.role, c.do, c.stage, c.edit_tests], ["1", "core", "core engine with tests", 1, true]);
});

// ---------------------------------------------------------------- 1.7.1: fixes from the 20-agent run
test("1.7.1: camelCase badge names are lowered by plan apply (file patterns keep their case)", () => {
  const dir = project({ lead: "boss", roles: {}, agents: { boss: {}, a: {} }, cards: [] });
  A(dir, "boss", "lead"); A(dir, "boss", "plan");
  const pj = path.join(desk(dir, "boss"), "plan.json"), b = JSON.parse(fs.readFileSync(pj, "utf8"));
  b.roles = { camelCase: ["src/camelCase.js", "tests/camelCase.test.js"] };
  b.cards = [{ id: "1", role: "camelCase", do: "camelCase(str)" }];
  fs.writeFileSync(pj, JSON.stringify(b));
  const r = A(dir, "boss", "plan", "apply"); assert.equal(r.code, 0, r.out); assert.match(r.out, /camelCase → camelcase/);
  const nb = board(dir);
  assert.deepEqual(nb.roles.camelcase, ["src/camelCase.js", "tests/camelCase.test.js"]); assert.equal(nb.cards[0].role, "camelcase");
  const r2 = A(dir, "boss", "plan", "add", "--role", "camelCase", "--do", "more"); assert.equal(r2.code, 0, r2.out); assert.equal(board(dir).cards[1].role, "camelcase");
});

test("1.7.1: plan close / plan open", () => {
  const dir = project({ lead: "boss", roles: ROLES, agents: { boss: {}, a: {} }, cards: [{ id: "1", role: "core", do: "x" }] });
  A(dir, "boss", "lead");
  assert.equal(A(dir, "boss", "plan", "close").code, 0); assert.equal(board(dir).closed, true);
  assert.equal(A(dir, "boss", "plan", "open").code, 0); assert.equal(board(dir).closed, undefined);
  assert.notEqual(A(dir, "a", "plan", "close").code, 0, "only the lead or the teacher");
});

test("1.7.1: a later stage with one card warns when many agents would wait; stage 1 alone does not", () => {
  const dir = project({ roles: ROLES, cards: [] });
  fs.writeFileSync(path.join(dir, "x.json"), JSON.stringify({ test: "npm test", roles: { a: ["a/**"], b: ["b/**"], c: ["c/**"] }, agents: { w1: {}, w2: {}, w3: {}, w4: {}, w5: {} }, cards: [
    { id: "1", stage: 1, role: "a", do: "x" }, { id: "2", stage: 2, role: "b", do: "y" }, { id: "3", stage: 2, role: "c", do: "z" }, { id: "4", stage: 3, role: "a", do: "w" } ] }));
  const w = JSON.parse(T(dir, "validate", "--file", "x.json", "--json").out).warnings.map((x) => x.msg).join("\n");
  assert.match(w, /Stage 3 has one card \(4\): 4 agents will wait/);
  assert.doesNotMatch(w, /Stage 1 has one card/);
});

test("1.7.1: a card held 12+ minutes wakes the lead once, saying the desk has unhanded changes", () => {
  const dir = project({ lead: "boss", roles: ROLES, agents: { boss: {}, a: {} }, cards: [{ id: "1", role: "core", do: "x" }] });
  A(dir, "boss", "lead"); A(dir, "a", "take"); write(desk(dir, "a"), "src/core.js", "done but not handed in\n");
  const sp = path.join(dir, ".git", "classroom", "state.json"), st = state(dir);
  st.cards["1"].taken = new Date(Date.now() - 13 * 60000).toISOString(); delete st.sum; fs.rmSync(sp.replace("state.json", "state.good.json")); fs.writeFileSync(sp, JSON.stringify(st)); // (a book without a seal and without a copy is believed: that is how it was before 1.9.1)
  const r = A(dir, "boss", "lead", "--wait", "0.05");
  assert.match(r.out, /card 1 has been with a for 13 min, and its desk has changes that were not handed in/, r.out);
  assert.match(r.out, /UTC/, "news times say their zone");
  assert.equal(events(dir).filter((e) => e.kind === "held").length, 1);
  A(dir, "boss", "lead", "--wait", "0.05");
  assert.equal(events(dir).filter((e) => e.kind === "held").length, 1, "only once per card");
});

test("1.7.1: a glued card appears once in the history (the merge says glue)", () => {
  const dir = project({ roles: ROLES, agents: { a: {} }, cards: [{ id: "1", role: "core", do: "core" }] });
  A(dir, "a", "take"); write(desk(dir, "a"), "src/core.js", "1\n"); A(dir, "a", "done", "the core");
  const log = sh(dir, "git", ["log", "--format=%s"]).trim().split("\n"); // commits made in the same second have no fixed order
  assert.equal(log[0], "glue: card 1 into main (by a)");
  assert.equal(log.filter((l) => l === "card 1: the core").length, 1);
  assert.equal(log.filter((l) => /card 1/.test(l)).length, 2, "one card commit and one glue merge, with different subjects");
});
