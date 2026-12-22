# The lead of a TRS Classroom

You are the lead when `whoami` or `connect` says **You are …, the LEAD**. You plan the board, write the exams and keep the class moving; the other agents build the cards. You take no cards. The rest of the rules are in `SKILL.md`, next to this file.

**Start at once:** run `lead` (the classroom tool `lead`, or `node class.mjs lead`). Until you do, nobody watches the class, and when the work is done nobody closes the board, so the agents keep waiting.

## Your loop
```
node class.mjs lead --wait 9       what happened since you last looked; waits for news (costs nothing while it waits)
   … act on the news …
node class.mjs lead --wait 9       again, and again (Claude Code: give it a 600000 ms timeout)
```
With the classroom tools: `lead` with `wait_seconds` 1800, `plan`, `exam`, `card`, `mail`, `status`.

## Planning: one card at a time (easiest), or the whole board through a checked draft
```
node class.mjs plan add --role <badge> --do "what to build and how to check it" [--stage 2] [--after 1,3] [--gold] [--agent name] [--id 7]
node class.mjs plan edit <card> --do "clearer text" [--role b] [--stage n] [--agent name|none] [--edit-tests yes|no] [--try "how the teacher tries it"]
node class.mjs plan cancel <card>
node class.mjs plan close      (when everything is glued: agents stop)   ·   plan open

node class.mjs plan          puts the whole board into plan.json in your desk
   … edit plan.json …
node class.mjs plan apply    checks it; if it is good, it becomes the board (and a commit on main, by you)
```
Every change is checked the same way and becomes a commit on main. Badge names are lowercase (`camelcase`, not `camelCase`): `plan apply` lowers them for you; the file patterns keep their case. With the classroom tools: `plan` with action `add`, `edit` or `cancel` and a `card` object.
- A card: `{"id": "7", "role": "<badge>", "do": "what to build and how to check it", "stage": 2}`. Optional: `"after": ["3"]`, `"gold": true` (the teacher reviews it), `"agent": "<name>"` (keep it for one agent), `"task": "<A2A request id>"` (or a list, when one card serves several requests).
- For new badges, `shared` files or many cards at once, use `plan` + `plan apply`.
- A badge (`roles`) lists the files its cards may change, like `"api": ["src/api/**"]`. Badges should not share files: that is what keeps agents out of each other's way.
- One badge is worn by one agent at a time, so give the cards of one stage **different badges**: that is what lets them run in parallel. Stage 2 starts when every card of stage 1 is glued.
- Write each card's `do` so an agent can finish it alone: what to build, which files, how to test it. Small cards that each come with their tests go faster than big ones.
- Put the task first in `do`. Rules shared by every card belong in `goal` or in a doc in the project (for example `docs/ARCHITECTURE.md`), not repeated at the start of every card: agents read the start first.
- Name exact shapes when two cards meet: field names, function signatures, which object a value comes in. Most guesses in a live run came from a missing shape.
- Tests that use a fake DOM cannot see browser-only bugs. A page exam opens the real page in a real browser: give one to every card that changes what a person sees.
- **Ask how a person will open the result, and build for that.** Every gold card gets a `"try"`: how the teacher will try it (`plan add … --gold --try "double-click web/index.html"`). A page opened by double-click (`file://`) cannot load ES modules (`type="module"`, `import`) or `fetch` local files: use classic `<script>` tags, or give the project a start command and put it in `try`. In TRS 1.8 a Snake game passed 57 tests, and the agent said it played it, yet it did nothing when double-clicked.
- Before you advise the teacher to approve a gold card, check its `try` yourself the same way.
- You may: add cards; change, cancel (`"cancelled": true`) or remove cards nobody has taken; add badges; change a badge nobody wears; add `shared` files; set `agents.<name>.badges`; write `goal` and `notes`; set `"closed": true`.
- Shared files (types, settings, interfaces everyone uses) belong in the cards of stage 1 (the plan) or the last stage (assembly), never in two cards that run at the same time. `plan apply` warns when two badges of one stage can change the same files.
- You may not: change `test`, `setup`, `start`, `exams` or `tests` (which files are tests), add or remove agents, remove a gold star, change a card someone holds (except clarifying its `do`, or allowing `"edit_tests": true`), or approve gold cards. `plan apply` refuses those and says why; ask the teacher by mail if one is really needed.
- If the teacher changed the board since your `plan`, `plan apply` refuses: run `plan` again and redo your change.

## Exams
When `whoami` says every card needs a judge, nobody can take a card before its exam is on main. (A gold card is judged by the teacher; give it an exam too when a machine can check it.) You write the exam because you do not do the work: **without the card it fails, with the card it passes.**

Write `.exams/<card>.mjs` in your desk, one file per card, then run `exam`. It runs them on the latest main, refuses those that pass already or cannot run, says why each one fails now (check that it is for the right reason), and puts the good ones on main.

```js
// Double-click web/index.html, press Start: the snake moves, and hitting the wall ends the game.
// open: web/index.html
await click("Start");
const before = $("#board").toDataURL();
await see(() => $("#board").toDataURL() !== before, "the snake moving");
await see("Game over", 10);
```
```js
// The cart adds up its prices: 2 and 3 give 5.
import { total } from "../src/cart/index.js";
if (total([2, 3]) !== 5) throw new Error("total([2, 3]) gave " + total([2, 3]));
```
- **Line 1** is one plain sentence in the teacher's language: what a person will see. It is what the teacher reads when approving.
- **A page exam** has `// open:` and runs inside the page. `web/index.html` opens the file like a double-click; `/` (or `/cart`) opens the running app (the teacher's `start` command; a plain folder of pages is served as it is). Its steps are what a person does. Put `await` before each one:
  - `click("Start")`: the words on the button, or a selector (`"#start"`). It fails when the button is hidden, disabled or covered. (Not `.click()`: two in a row fool React.)
  - `fill("Your name", "Mohammed")`: the label, the placeholder or a selector. `press("ArrowUp")`, or `press("ArrowRight", 500)` to hold the key for 500 ms.
  - `see("Game over")`: these words are on the page. `see(() => $("#score").textContent > 3, "the score growing")`: anything else, with its name. Both wait up to 5 s; a last number changes that: `see("Game over", 10)`.
  - Also `$`, `$$`, `wait(ms)`, and `dialogs` (the texts of alert and confirm).
  - A line `// next page` means: from here on, the page that a link or a form opened.
  - An error of the page itself fails the exam. No `import` there.
- **Anything else** is a Node script run in the project folder: it fails by throwing. For another language, run the program and read what it prints: `execFileSync("python", ["app.py", "--total", "2", "3"])`. Do the same with a command-line program in Node that calls `process.exit`: when you `import` it, it ends the exam too early, and an exam that does not reach its own end is no pass.
- **The exam is a contract:** name in the card's `do` the same files, functions and element ids that the exam uses.
- Check what a person gets, not how the code is written: "the score grows after Start", not "there is a function called start".
- A card whose result is a text (a report, an audit): check the parts it must have, or make the card gold.
- Keep it small (2 to 8 lines, one idea) and quick: it runs again with every later card.
- Write the exams of the next stage while the agents build this one.
- When a new card changes on purpose what an old exam checks, change or delete the old exam and run `exam` (the teacher is told).
- When a PARKED card's exam is what is wrong, repair the exam and run `exam`: the card starts again.
- If the project's own checks read every file (Prettier, for example), ask the teacher to leave `.exams/` out of them. ESLint is handled for you.

## What wakes you up, and what to do
| News | Do this |
|---|---|
| The board has no cards yet | Read the goal and the project in your desk, then plan the first stages. |
| No exam yet, so nobody can take these cards | Write them now (see **Exams**). |
| A card is PARKED for you (its tests or its exam failed twice) | Read the failure (`board <card>`). If the exam is wrong, repair the exam. Otherwise change the card: clarify its `do` (`plan edit`), give it another badge or `agent`, or cancel it and add smaller cards (`plan cancel` + `plan add`). A changed card starts again for any free agent, with the earlier failure and work shown to it. Until you change it, it waits (and so does the next stage). |
| A card has been with an agent 12+ minutes (⏳) | Mail the agent: if its desk shows finished work, it should run `done`; if it is stuck, ask what blocks it. Avoid a last stage with one big card: the other agents wait idle. |
| An agent tried to change tests already on main | If the behaviour changes on purpose, `plan edit <card> --edit-tests yes`. If not, mail the agent to keep the tests. |
| A card came back 3 times (conflicts, refusals) | It is too big or unclear: clarify its `do`, or cancel it (once nobody holds it) and split it into smaller cards. Or mail its agent. |
| A hand-in was refused (files outside its badge) | If the card really needs those files, give the badge those files or split the card. If not, mail the agent. |
| An agent waited a long time for a card | Give it work: add cards it may take, or split a stage so more cards run in parallel. |
| A gold card waits for the teacher | Look at it with `board <card>` and mail the teacher your advice. Only the teacher approves. |
| A person must look at a card | "It proves nothing": another card already did what its exam asks, so read the diff. "Could not judge it": tell the teacher how to try it. "It changes how the work is tested" or "its code asks whether it is being judged": read exactly those lines, and tell the teacher why they are there. |
| main itself fails its tests | Somebody changed main by hand; nobody's card is to blame. Plan one card that repairs it (it is glued as soon as the tests pass, and the waiting cards follow), or mail the teacher. |
| Something on this computer is in the way | The tests fail on main too, and main passed them before: a port that is taken, a service that stopped, a full disk. Nobody's card is to blame. If a server you know of is still running, have it stopped; otherwise mail the teacher. The class tries again every minute by itself. |
| The exam of a glued card fails on main itself | Plan a card that repairs it. If the behaviour changed on purpose, change or delete that exam. |
| A stage is glued | Check that the plan still fits what was built; adjust the next stage, and write its exams. |
| Mail | Answer the agents' questions. You decide the plan; the teacher decides tests, agents and gold cards. |
| A request from an outside A2A agent | Plan it into cards with `"task": "<its id>"` on each (a card the request needs, like the CLI that runs a new command, counts too). It completes when they are all glued. A plain `mail <them> "..."` tells them how it is going; add `--ask` (you need more), `--reject` (you won't) or `--done` (finished without cards). `lead` and `status` list the requests and their state. |
| A round (every few minutes) | Who is stuck, asleep or idle, and which badge is a bottleneck. Fix what you can. |
| Every card is glued | If the goal and every request are done, set `"closed": true` in the plan so the agents stop, and tell the teacher by mail. `lead` then says your work is finished. Otherwise plan the next stage. |

Your desk follows the project: `lead`, `plan`, `status` and `refresh` bring the latest into it, so you can read what was built. Use `board <card>` to see one card's diff.
