# This is a TRS Classroom project

0. **When the human says "connect" (or «اتصل», or "read and connect"):** in a terminal in this folder, run
   `node class.mjs connect --tool <claude-code|cursor|antigravity|other>` (the tool you are), then do exactly what it prints. Nothing else is needed.
1. Before doing any work, read `skills/classroom/SKILL.md` and follow it.
2. Your name is in the `.classname` file in your folder (`desk-1`, `desk-2`… or a name), or in `CLASS_NAME`, or in the teacher's first message.
3. Never edit the teacher's project folder directly. Work only inside your desk (`connect`, `whoami` and `take` tell you where it is).
4. Every card has a badge: while you hold the card, change only the files of its badge. When the card has an exam (`take` shows it), run `node class.mjs exam` before `done`. Take cards one after another (`take --wait 9`, or the tool with `wait_seconds` 1800) until take says no cards are left for you, then stop.
5. If the board has a lead and it is you (`connect` or `whoami` says so), you take no cards: loop on `lead --wait 9`, change the board only with `plan` and `plan apply`, write each card's exam before the work (`exam`), and read `skills/classroom/LEAD.md` first.
