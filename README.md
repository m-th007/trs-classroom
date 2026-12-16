# TRS Classroom

**Many AI agents, one Git project, no collisions.**
عدة وكلاء ذكاء اصطناعي، مشروع Git واحد، بلا تصادم.

Claude Code, Cursor and Antigravity (or any agent that can run a command or use MCP) work on the same project at the same time. Each agent works at its own desk (a Git worktree). A single glue step merges a finished card into `main` only when the tests pass on the merged result. So `main` is never broken, and two agents never edit the same files at once.

- **Zero dependencies:** Node ≥ 18 and Git ≥ 2.20. One file, `class.mjs`, plus an optional local web app, `teacher.mjs`.
- **Zero tokens while waiting:** an agent with nothing to do waits inside one command.
- **Deterministic rules, not a prompt:** badges (file permissions per card), stages, one wearer per badge, glue with tests, gold cards for the human.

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
- **For the agents:** [`skills/classroom/SKILL.md`](skills/classroom/SKILL.md)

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
  "lead": "boss",
  "goal": "What the project should become",
  "roles": { "core": ["src/core/**"], "ui": ["src/ui/**"] },
  "agents": { "boss": {}, "claude": {}, "cursor": {} },
  "cards": []
}
```

With a `lead`, that agent plans the cards itself (`plan add / edit / cancel`) and watches the class. Without one, you write the cards.

## What's new in 1.7.2

Fixes from two code reviews, each one checked in the code and covered by a test (32 scenario tests in total):
- **The class state is never wiped.** Before, any failed read gave an empty state that was then written over the real one. Writes retry on Windows and never fall back to a copy.
- **Locks:** a stale lock can no longer be broken while it is being taken again. Board writes from the CLI, MCP and the Teacher's Desk share one lock, so no change is lost.
- **Timeouts:** every git call has one. Test and setup commands have the board's `"timeout"` (minutes, 30 by default), and the whole process tree is stopped when it runs out.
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

The rules stop mistakes, not a determined agent: an agent runs as the same OS user and could reach your folder. Real isolation needs a separate user or a container. Everything is in Git history, so it can be seen and undone.
