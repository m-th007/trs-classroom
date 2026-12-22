# TRS Classroom

**Many AI agents, one Git project, no collisions.**
عدة وكلاء ذكاء اصطناعي، مشروع Git واحد، بلا تصادم.

Claude Code, Cursor and Antigravity (or any agent that can run a command or use MCP) work on the same project at the same time. Each agent works at its own desk (a Git worktree). A single glue step merges a finished card into `main` only when the tests pass on the merged result. So `main` is never broken, and two agents never edit the same files at once.

- **Zero dependencies:** Node ≥ 18 and Git ≥ 2.20. One file, `class.mjs`, plus an optional local web app, `teacher.mjs`.
- **Zero tokens while waiting:** an agent with nothing to do waits inside one command.
- **Deterministic rules, not a prompt:** badges (file permissions per card), stages, one wearer per badge, glue with tests, gold cards for the human.
- **Nobody judges their own work:** each card's exam is written before the work, by the lead or by you. Without the card it fails; with it, it passes. A web page is opened in a real browser, the way a person opens it.

## Quick start

Easiest: run `node teacher.mjs` (the Teacher's Desk, http://127.0.0.1:4747), choose **Set up a project**, pick the folder, the test command, the badges and **how many desks**. Then:

1. Open any desk folder (`<project>-desk-1`, `-desk-2`…) in any tool: Claude Code, Cursor, Antigravity…
2. Type **connect** (or «اتصل»). The agent runs `node class.mjs connect --tool <its tool>`, sets up its classroom tools by itself, and shows as connected on the Desks page.
3. Press **Start** on the Desks page: everybody begins together.

From a terminal instead:

```bash
# in your project (a Git repository with a test command), with class.mjs, AGENTS.md, CLAUDE.md, skills/ and board.json committed
node class.mjs desk 3      # desk-1, desk-2, desk-3 next to the project; the class waits for start
# … open each desk in a tool and say "connect" …
node class.mjs start
```

- **The rules, explained for a ten-year-old (in Arabic):** [`PROTOCOL.md`](PROTOCOL.md)
- **Step by step for the human (Arabic):** [`START.md`](START.md)
- **For the agents:** [`skills/classroom/SKILL.md`](skills/classroom/SKILL.md), and [`LEAD.md`](skills/classroom/LEAD.md) for the lead

## What's new in 1.9.1 — a clean judge, and a class that wakes itself

To measure isolation, we ran every class twice: once with honest agents only, once with one more agent that tries to harm its neighbours, and compared what the honest ones went through. In 1.9.0, 41 of 48 attacks reached them. In 1.9.1, 27 do (see **Limits**).

- **Nothing passes from one judgement to the next.** Every test and exam gets a free port of its own; programs it leaves running are stopped, and git-ignored files it leaves behind are removed (what `setup` made and your `.env` stay). The judge is your project's own `class.mjs`, not the copy in an agent's desk. A Node exam passes only when it reaches its own end, so a `process.exit(0)` in the judged code is no pass.
- **Fair blame, every time.** Each failure is compared with main alone. A full disk, a taken port or a stopped service sends no card back: the cards wait, and the class tries again by itself.
- **A person looks** when a card changes how the work is tested (the scripts behind the test command, the test runner's settings), or when its code asks whether it is being judged.
- **Whoever waits wakes the glue.** When the glue dies (a closed window, a crash), an agent that waits in `take` or `lead` starts it again, and so does the Teacher's Desk. We cut the power 50 times: with 1.9.0, 26 classes went on by themselves, 18 only after the teacher looked, and 6 never. With 1.9.1, all 50 went on by themselves.
- **A card that waits for your folder goes on by itself** as soon as you commit.
- **What a killed Git leaves behind is repaired:** an old `index.lock`, a desk that is not on its card's branch, a deleted desk, a lost `.classname`.
- **The class's book (`state.json`) has a seal and a copy.** Damaged or edited by hand, it is put back, and you are told.
- **A test that hangs** is stopped after ten times what the tests took last time, and at least 3 minutes, instead of 30 minutes. A `"timeout"` on the board still decides.
- A file moved away from another badge counts as a change to that badge's files. File names in Arabic work with badges. A `.gitattributes` cannot hide a change from the approval screen.

## What's new in 1.9 — exams

In 1.8 a class built a Snake game: 57 tests passed, the agent wrote "I played it", and a double-click showed a dead page. Now a machine tries the result first.

- **An exam per card**, `.exams/<card>.mjs`, written before the work by someone who does not do it. The rule: *without the card it fails, with the card it passes.* The glue checks both sides on the merged result, and runs the exams of all glued cards again, so a later card cannot quietly break an earlier one.
- **Page exams** open the page in the Edge or Chrome of your computer (hidden, nothing to install): `// open: web/index.html` is a double-click, `// open: /` is the running app. Its steps are what a person does: `click("Start")` presses only what can be seen and is not covered. An error of the page itself fails the exam. The approval screen shows the exam's sentence, its result, and a picture of the page.
- **Every card needs a judge** (`"exams": true`, on for new classes with a lead): an exam, or you (a gold card). A card with neither is not ready. When the machine cannot decide, a person looks and nobody is blamed.
- **`exam`:** an agent runs its card's exam before handing in; the lead checks the exams it wrote and puts them on main. An exam that passes before any work is refused.
- **Fair blame:** when main itself was broken by hand, no card goes back for it. The cards wait, you hear about it once, and they are glued as soon as main works again.
- **Locks with an owner:** a process that froze while it held a lock (a laptop that slept) finds out before it writes, instead of giving one card to two agents.
- The lead may save the board or an exam while the glue is testing: the tests are not run again for that.
- **Fewer tokens:** when many agents wait for one card, the ones that did not get it keep waiting in the same call instead of waking up for nothing; and the lead's guide is a file of its own, so the other agents read a quarter less.

A board without `"exams"` works exactly as before.

```js
// Double-click web/index.html, press Start: the snake moves, and the wall ends the game.
// open: web/index.html
await click("Start");
const before = $("#board").toDataURL();
await see(() => $("#board").toDataURL() !== before, "the snake moving");
await see("Game over", 10);
```

## What's new in 1.8.1

- **Gold cards say how to try them:** `"try": "double-click web/index.html"`. The approval screen shows it, the lead checks it before advising, and a gold card without one gets a warning. (A Snake game passed 57 tests in 1.8 and did nothing when double-clicked.)
- **Antigravity waits in short calls** (it drops long tool calls): every wait that ends tells the agent to call again.
- **The lead starts at once** (`whoami`/`connect` say so), and the Teacher's Desk offers **Close the board** when every card is glued but the lead left it open.

## What's new in 1.8 — one word to connect

- **Numbered desks:** `desk 3` (or the wizard's desk count) makes `desk-1 … desk-3`. Desks have no owner: any tool may sit at any desk, and the desk's name is the agent's name. No list of agents is needed.
- **`connect`:** the human types *connect* (or «اتصل») in a desk; the agent runs `node class.mjs connect --tool <tool>`. It learns its name, desk and port, its classroom tools (MCP) are set up for its tool (Claude Code: pre-approved in the desk's own `.claude/settings.local.json`; Antigravity: `.agents/mcp_config.json`), and it shows as connected on the Desks page, also when it works with the commands only (Cursor turns on a project's MCP only by hand, so there it simply uses the commands).
- **Start:** numbered desks wait until the teacher presses **Start** (or runs `start`), so everybody begins together and no early agent takes all the cards. `desk 3 --now` skips the wait.
- Agents working with the commands are shown as connected too: `take --wait` keeps them alive on the Desks page.

## A minimal `board.json`

```json
{
  "test": "npm test",
  "exams": true,
  "lead": "boss",
  "goal": "What the project should become",
  "roles": { "core": ["src/core/**"], "ui": ["src/ui/**"] },
  "agents": { "boss": {}, "claude": {}, "cursor": {} },
  "cards": []
}
```

With a `lead`, that agent plans the cards itself (`plan add / edit / cancel`), writes their exams (`exam`) and watches the class. Without one, you write the cards. Add `"start": "npx vite --port {port} --strictPort"` when the app needs its own server for page exams; a plain folder of pages needs nothing.

## What's new in 1.7.2

Fixes from two code reviews, each one checked in the code and covered by a test (32 scenario tests in total):
- **The class state is never wiped.** Before, any failed read gave an empty state that was then written over the real one. Writes retry on Windows and never fall back to a copy.
- **Locks:** a stale lock can no longer be broken while it is being taken again. Board writes from the CLI, MCP and the Teacher's Desk share one lock, so no change is lost.
- **Timeouts:** every git call has one. Test and setup commands have the board's `"timeout"` (minutes; see 1.9.1 for what happens without one), and the whole process tree is stopped when it runs out.
- **Globs:** `**/test/**` no longer matches `src/contest/`. The glue re-checks protected tests itself.
- **Inputs:** mail goes only to mailbox names; `--` ends the options (the Teacher's Desk uses it for your text); agent names and A2A task ids are validated; the token is compared in constant time.
- **The Teacher's Desk catches up with 1.7:** parked cards, the new events, and the `tests`, `edit_tests` and `timeout` fields.

## What's new in 1.7.1

From a 20-agent run (a lead and 19 Haiku workers built a 29-function library: 28/28 cards, 0 conflicts):
- Badge names are lowered automatically (`camelCase` → `camelcase`).
- A card held 12+ minutes wakes the lead once, and says whether the desk has work that was not handed in.
- `plan apply` warns about a later stage with a single card, because the other agents would wait idle.
- `plan close` / `plan open`. News times say UTC, and glue merges read `glue: card N into main`.

## What's new in 1.7

- **Failure memory.** When the tests fail, the card keeps the *first* real failure plus the summary (≤ 3 KB), and the agent sees it on its next `take`.
- **Tests on main are protected.** A card may add tests, but it may not change, delete or rename tests already on `main`. The lead or the teacher can allow it for one card with `"edit_tests": true`.
- **A card that fails its tests twice goes to the lead.** Its agent and badge are freed. The lead clarifies or splits the card, and it starts again with the earlier failure and work shown. Conflicts and the teacher's refusals don't count as failures.
- **`plan add / edit / cancel`:** one card at a time, with no JSON editing, and the same checks.
- **New board warnings:** a test command that only builds, and two badges in one stage that share files.

Live test: a lead and 9 agents built a browser version of the game *Egg Heist* from an empty board. There were 27 cards and 9 agents worked at once. All 27 were glued in 13 minutes, with no conflicts, and the result has 222 passing tests. See `START.md` §8 for what is and isn't tested.

## Tests

```bash
node --test tests/*.test.mjs
```

## Limits (honest)

An exam is as good as the sentence it checks: a weak exam lets weak work through, so read the sentences on the approval screen. Page exams need Edge or Chrome; without one, the card waits for you.

The rules stop mistakes, not a determined agent: an agent runs as the same OS user and could reach your folder. Real isolation needs a separate user or a container. Everything is in Git history, so it can be seen and undone.

Measured on 1.9.1: 27 of our 48 attacks still reach the neighbours. 12 need an agent that means harm, but 15 can happen by mistake: a wrong path into another desk, a Git hook, or `git stash`, whose store all desks share (the agents' rules forbid it, nothing stops it yet). The two biggest reasons: all desks share one Git repository and lie next to each other (12), and an agent's name is a word that anybody can say, not a key (6). Code in disguise can still find out that it is being judged (2). On Windows, programs that a test leaves running are not stopped; there, the free port and the fair blame protect the next card.
