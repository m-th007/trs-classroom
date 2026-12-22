// What the snapshot means: lanes, plain-English status lines, what needs the teacher, and event sentences.
import { minsSince, dur, list, plural, shortSha, badgeOf } from "./lib.js";

export const LANES = [
  { id: "todo", title: "Not started", statuses: ["ready", "sleeping", "cancelled"] },
  { id: "agents", title: "With agents", statuses: ["doing", "returned", "lead-wait"] },
  { id: "tray", title: "In the tray", statuses: ["tray"] },
  { id: "you", title: "Needs you", statuses: ["gold-wait", "folder-wait"] },
  { id: "glued", title: "Glued", statuses: ["landed"] },
];
export const laneOf = (c) => LANES.find((l) => l.statuses.includes(c.status))?.id || "todo";
export const SLEEPY_MIN = 60;

// the agents that may take cards of this badge (an agent with no badges list may take any card)
export const agentsWearing = (S, badge) => (S.agents || []).filter((a) => a.listed !== false && a.name !== S.lead?.name && (!a.badges || a.badges.includes(badge))); // the lead takes no cards
export function quietMin(a) {
  const times = [a.seen, a.connection?.lastToolAt].filter(Boolean).map((t) => Date.parse(t));
  return times.length ? (Date.now() - Math.max(...times)) / 60000 : null;
}
export const cardById = (S, id) => (S.cards || []).find((c) => c.id === String(id));

// one short line for the footer of a card on the board
export function statusLine(c, S, { short = false } = {}) {
  if (short && c.status === "doing") return c.returns ? "Fixing it" : "Working on it";
  if (short && c.status === "returned") return "Sent back";
  switch (c.status) {
    case "ready": {
      if (c.noExam) return short ? "Waits for its exam" : `Waits for its exam: ${S.lead ? `${S.lead.name}, the lead, writes it` : "you write it"}`;
      if (c.badgeWorn) return short ? `Waits for the ${c.role} badge` : `Ready, waits for the ${c.role} badge (${c.badgeWorn.holder} wears it for card ${c.badgeWorn.card})`;
      if (c.agent) return `Ready for ${c.agent}`;
      const wearers = agentsWearing(S, c.role);
      return S.board?.agents && Object.keys(S.board.agents).length && !wearers.length ? `Ready, but no agent may take ${c.role} cards` : "Ready for any agent";
    }
    case "sleeping": return `Waits for ${list(c.waitingFor.map((x) => `card ${x}`))}`;
    case "cancelled": return "Cancelled";
    case "doing": return c.returns ? `${c.holder} is fixing it` : `${c.holder} is working on it`;
    case "returned": return `Back with ${c.holder}`;
    case "lead-wait": return short ? "Parked for the lead" : "Its tests failed twice: parked for the lead to clarify or split";
    case "tray": {
      const first = (S.tray || []).find((x) => cardById(S, x)?.status === "tray");
      if (S.glue?.held && first === c.id) return "Being glued now";
      const pos = (S.tray || []).filter((x) => cardById(S, x)?.status === "tray").indexOf(c.id);
      return pos > 0 ? `Waits for the glue (${ordinal(pos + 1)} in line)` : "Waits for the glue";
    }
    case "gold-wait": return c.look && !short ? "Waits for your eyes: the machine could not decide" : "Waits for your approval";
    case "folder-wait": return computerInWay(c) ? "Waits: something on this computer is in the way" : c.red ? `Waits until ${S.project?.main || "main"} works again` : "Waits for your folder";
    case "landed": return `Glued as ${shortSha(c.landed)}`;
    default: return c.status;
  }
}
const ordinal = (n) => `${n}${["th", "st", "nd", "rd"][(n % 100 > 10 && n % 100 < 14) || n % 10 > 3 ? 0 : n % 10]}`;

export const STATUS_WORDS = {
  ready: "Ready", sleeping: "Waiting for other cards", cancelled: "Cancelled", doing: "With an agent", returned: "Sent back",
  "lead-wait": "Parked for the lead", tray: "In the tray", "gold-wait": "Waits for your approval", "folder-wait": "Waits for your folder", landed: "Glued into main",
};

const computerInWay = (c) => c.red && /something on this computer/.test(c.wait || ""); // main passed the same tests before
// a folder-wait reason in plain words, with what to do about it
export function folderAdvice(c, S) {
  const w = c.wait || "";
  if (computerInWay(c)) return `${w[0].toUpperCase()}${w.slice(1)}. No card is to blame. Look for a port that is taken, a service that stopped, or a full disk. The class tries again every minute by itself.`;
  if (c.red) return `${S.project?.main || "main"} itself fails its tests, with or without this card, so the card is not to blame. Something was changed on it by hand. ${S.lead ? `Fix it and commit, or let ${S.lead.name} plan a card for it` : "Fix it and commit"}; then the class goes on by itself.`;
  if (/not on branch/.test(w)) return `Your project folder is not on branch ${S.project?.main}. Switch it back, and the class goes on by itself.`;
  const m = /^you have unsaved changes in: (.*?)(?:; and these files|$)/.exec(w), u = /are in the way \(Git does not know them\): (.*)$/.exec(w);
  if (m || u) return `${[m && `You have unsaved changes in ${m[1]}: commit them or undo them.`, u && `Your folder has files with the same names, and Git does not know them: ${u[1]}. Move or delete them.`].filter(Boolean).join(" ")} Then the class goes on by itself.`;
  if (/index\.lock/.test(w)) return "Another Git program is using your project folder. When it ends, the class goes on by itself.";
  if (/blocks the update/.test(w)) return "Something in your project folder blocks the update, often an untracked file with the same name. Move it away, then press Glue now.";
  if (/kept moving/.test(w)) return "Main kept changing while the glue worked. Press Glue now to try again.";
  return w ? `${w[0].toUpperCase()}${w.slice(1)}.` : "Check your project folder, then press Glue now.";
}

// everything that waits for the teacher, most urgent first
export function needsYou(S) {
  if (!S?.ok) return [];
  const items = [];
  if (S.boardError || (S.check && !S.check.ok)) items.push({ kind: "board", key: "board", icon: "alert", tone: "red",
    text: S.boardError ? "board.json cannot be read, so every agent is stopped." : `board.json has ${plural(S.check.errors.length, "problem")}, so agents are refused until you fix ${S.check.errors.length === 1 ? "it" : "them"}.`, action: "editor" });
  if (S.project?.branch && S.project.branch !== S.project.main) items.push({ kind: "branch", key: "branch", icon: "branch", tone: "gold",
    text: `Your project folder is on branch ${S.project.branch}. The glue only updates ${S.project.main}, so switch your folder back to ${S.project.main}.` });
  for (const c of S.cards.filter((x) => x.status === "gold-wait" && x.look)) items.push({ kind: "gold", key: `look:${c.id}`, card: c.id, icon: "eye", tone: "gold",
    text: `Card ${c.id} passed its tests, but a person must look at it: ${c.look}.${c.try ? ` Try it: ${c.try}` : ""}`, sub: c.do });
  for (const c of S.cards.filter((x) => x.status === "gold-wait" && !x.look)) items.push({ kind: "gold", key: `gold:${c.id}`, card: c.id, icon: "star", tone: "gold",
    text: `Card ${c.id} passed its tests and waits for your approval.${c.try ? ` Try it first: ${c.try}` : " Try it the way a person will use it before you approve: passing tests do not show that."}`, sub: c.do });
  for (const c of S.cards.filter((x) => x.status === "folder-wait")) items.push({ kind: "folder", key: `folder:${c.id}`, card: c.id, icon: "folder", tone: "gold",
    text: computerInWay(c) ? `Card ${c.id} waits: something on this computer is in the way.` : c.red ? `Card ${c.id} waits: ${S.project?.main || "main"} itself fails its tests.` : `Card ${c.id} is ready to glue, but waits for your folder.`, sub: folderAdvice(c, S) });
  const boss = S.lead && S.agents.find((a) => a.name === S.lead.name), away = !S.lead || !boss || ["never", "offline"].includes(boss.connection.state);
  const bare = away ? S.cards.filter((x) => x.noExam && x.status === "ready") : []; // a connected lead writes the exams by itself
  if (bare.length) items.push({ kind: "exam", key: "exam", card: bare[0].id, icon: "check", tone: "ink", text: `${bare.length > 1 ? "Cards" : "Card"} ${list(bare.map((c) => c.id))} ${bare.length > 1 ? "wait" : "waits"} for an exam, so nobody can take ${bare.length > 1 ? "them" : "it"}${S.lead ? `, and ${S.lead.name}, the lead who writes it, is not connected` : ""}.`,
    sub: S.lead ? `Open ${S.lead.name} in its tool and say connect. Or make the card gold: then you judge it yourself.` : `Write .exams/${bare[0].id}.mjs in your project folder, then run  node class.mjs exam  there. Or make the card gold: then you judge it yourself.` });
  const setupMail = S.mail.inbox.filter((m) => /Run this in your project folder/.test(m.text));
  for (const m of setupMail) items.push({ kind: "setup", key: `setup:${m.file}`, icon: "terminal", tone: "ink", text: m.text.replace(/\s+/g, " "), file: m.file });
  const otherMail = S.mail.inbox.length - setupMail.length;
  if (otherMail > 0) items.push({ kind: "mail", key: "mail", icon: "mail", tone: "ink", text: `You have ${plural(otherMail, "unread message")}.` });
  for (const a of S.agents) {
    const q = quietMin(a);
    if (a.holding.length && q != null && q > SLEEPY_MIN && a.connection.state !== "waiting")
      items.push({ kind: "sleepy", key: `sleepy:${a.name}`, card: a.holding[0], agent: a.name, icon: "moon", tone: "ink",
        text: `${a.name} has been quiet for ${dur(q)} while holding card ${list(a.holding)}.`, sub: "If it stopped, give the card to another agent; its work goes along." });
  }
  if (S.glue?.stale) items.push({ kind: "stale", key: "stale", icon: "glue", tone: "ink", text: `The glue stick has been silent for ${dur(S.glue.ageSec / 60)}. The class takes it back by itself within a minute.` });
  return items;
}

// a sentence for one line of log.jsonl
export function sentence(e) {
  const who = e.who === "teacher" ? "You" : e.who === "glue" ? "The glue" : e.who;
  const card = e.card ? `card ${e.card}` : "";
  switch (e.event) {
    case "TAKE": return `${who} took ${card}`;
    case "DONE": return `${who} handed in ${card}${Array.isArray(e.files) ? ` (${plural(e.files.length, "file")})` : ""}`;
    case "RETURNED": { const r = String(e.reason || "").replace(/^The teacher said no:?$/, "").replace(/:\s*$/, ""); return `${who} sent ${card} back${r ? `: ${r}` : ""}`; }
    case "GOLD_WAIT": return `${card[0].toUpperCase()}${card.slice(1)} passed its tests and waits for ${e.look ? `your eyes: ${e.look}` : "your approval"}`;
    case "EXAM": return `${who} ${[e.cards?.length && `wrote the exam of ${list(e.cards.map((x) => `card ${x}`))}`, e.removed?.length && `removed the exam of ${list(e.removed.map((x) => `card ${x}`))}`].filter(Boolean).join(" and ")}`;
    case "MAIN_RED": return `${card[0].toUpperCase()}${card.slice(1)} waits: ${e.here ? "something on this computer is in the way of the tests" : "main itself fails its tests"}, so the card is not to blame`;
    case "WOKEN": return `The glue had stopped, and ${e.by === "teacher" ? "this app" : e.by} started it again`;
    case "GIT_LOCK_REMOVED": return "A lock file that a stopped Git left behind was removed";
    case "BOOK": return `The class's book was put back from its copy: ${e.why}`;
    case "DESK_BACK": return `The desk of ${card} was put back on its branch`;
    case "EXAM_RED": return `The exam of ${card}, which is glued, fails on main itself`;
    case "FOLDER_WAIT": return `${card[0].toUpperCase()}${card.slice(1)} waits for your folder${Array.isArray(e.files) ? ` (${e.files.join(", ")})` : ""}`;
    case "LANDED": return `${card[0].toUpperCase()}${card.slice(1)} was glued into main as ${shortSha(e.commit)}`;
    case "OK": return `You approved ${card}`;
    case "GIVE": return `You gave ${card} from ${e.from} to ${e.to}`;
    case "DESK": return `You set up the desk for ${e.name}`;
    case "CONNECT": return `${who} connected${e.tool ? ` from ${{ "claude-code": "Claude Code", cursor: "Cursor", antigravity: "Antigravity" }[e.tool] || "another tool"}` : ""}${e.via === "mcp" ? " (classroom tools)" : ""}`;
    case "START": return "You started the class";
    case "MAIL": return `${who} sent mail to ${Array.isArray(e.to) && e.to.length ? list(e.to) : "nobody"}`;
    case "STICK_TAKEN_FROM_SILENT_HOLDER": return "The glue stick was taken back from a holder that went silent";
    case "REFUSED": return `${who} tried to hand in ${card} with files outside its badge${Array.isArray(e.files) ? ` (${e.files.slice(0, 4).join(", ")})` : ""}`;
    case "REFUSED_TESTS": return `${who} tried to hand in ${card} with changed or deleted tests that were already on main${Array.isArray(e.files) ? ` (${e.files.slice(0, 4).join(", ")})` : ""}`;
    case "TO_LEAD": return `${card[0].toUpperCase()}${card.slice(1)} failed its tests ${e.fails || 2} times and was parked for the lead`;
    case "FINISH": return `${who} finished the project: the desks were removed`;
    case "LEAD_START": return `${who} started leading the class`;
    case "PLAN": { const parts = [e.added?.length && `added ${plural(e.added.length, "card")}`, e.changed?.length && `changed ${list(e.changed.map((x) => `card ${x}`))}`, e.cancelled?.length && `cancelled ${list(e.cancelled.map((x) => `card ${x}`))}`, e.removed?.length && `removed ${list(e.removed.map((x) => `card ${x}`))}`, e.badgesAdded?.length && `added badge ${list(e.badgesAdded)}`, e.badgesChanged?.length && `changed badge ${list(e.badgesChanged)}`, e.agents?.length && `changed what ${list(e.agents)} may take`, e.closed].filter(Boolean); return `${who} changed the board${parts.length ? ": " + parts.join(", ") : ""}`; }
    case "A2A_START": return `You turned A2A on${e.url ? ` at ${e.url}` : ""}`;
    case "A2A_STOP": return "You turned A2A off";
    case "A2A_KEY": return `You let ${e.name} call the class over A2A`;
    case "A2A_KEY_REMOVED": return `${e.name} may no longer call the class over A2A`;
    case "A2A_PEER": return `Your agents may now mail ${e.name} over A2A`;
    case "A2A_PEER_REMOVED": return `Your agents may no longer mail ${e.name}`;
    case "A2A_IN": return `${who} (outside, A2A) ${e.followUp ? "wrote again to" : e.kind === "request" ? "asked for work from" : "wrote to"} ${e.to === "teacher" ? "you" : e.to}${e.text ? `: “${e.text}”` : ""}`;
    case "A2A_REPLY": return `${who} answered ${e.to} (outside, A2A)${e.mode && e.mode !== "answer" ? `: ${{ ask: "asked it something back", reject: "declined", done: "closed the request" }[e.mode]}` : ""}`;
    case "A2A_OUT": return `${who} mailed ${e.to} (outside, A2A)`;
    case "A2A_CANCEL": return `${who} (outside, A2A) canceled its task`;
    case "A2A_DONE": return `A request from ${e.to} is done: its cards are glued`;
    case "NEWS_STUCK": return e.parked ? `Card ${e.card} failed its tests ${e.returns} times (${e.agent}): parked for the lead` : `Card ${e.card} came back to ${e.agent} ${e.returns} times: it may be too big or unclear`;
    case "NEWS_HELD": return `Card ${e.card} has been with ${e.agent} for ${plural(e.minutes, "minute")}${e.changes ? ", with work not handed in" : ""}`;
    case "NEWS_TESTS": return `${e.agent} tried to change tests already on main with card ${e.card}`;
    case "NEWS_REFUSED": return `${e.agent}'s hand-in of card ${e.card} was refused (files outside badge ${e.role})`;
    case "NEWS_IDLE": return `${e.agent} waited ${plural(e.minutes, "minute")} for a card: ${e.why}`;
    case "NEWS_STAGE": return `Stage ${e.stage} is glued${e.next ? `; stage ${e.next} starts` : ""}`;
    case "NEWS_ALL_DONE": return `Every card on the board is glued (${e.cards})`;
    case "NEWS_REQUEST": return `${e.from} (outside, A2A) ${e.followUp ? "answered on" : "asked for"} request ${e.task}: ${e.text}`;
    case "NEWS_CANCELED": return `${e.from} (outside, A2A) canceled request ${e.task}`;
    default: return `${who}: ${String(e.event || "").toLowerCase().replace(/_/g, " ")}${card ? " " + card : ""}`;
  }
}
export const EVENT_KIND = {
  EXAM: "lead", MAIN_RED: "glue", EXAM_RED: "glue", WOKEN: "glue", GIT_LOCK_REMOVED: "glue", BOOK: "glue", DESK_BACK: "work",
  TAKE: "work", DONE: "work", RETURNED: "glue", GOLD_WAIT: "glue", FOLDER_WAIT: "glue", LANDED: "glue", STICK_TAKEN_FROM_SILENT_HOLDER: "glue",
  OK: "teacher", GIVE: "teacher", DESK: "teacher", START: "teacher", CONNECT: "work", MAIL: "mail", REFUSED: "work", REFUSED_TESTS: "work", TO_LEAD: "glue", FINISH: "teacher",
  LEAD_START: "lead", PLAN: "lead", A2A_START: "lead", A2A_STOP: "lead", A2A_KEY: "lead", A2A_KEY_REMOVED: "lead", A2A_PEER: "lead", A2A_PEER_REMOVED: "lead",
  A2A_IN: "lead", A2A_REPLY: "lead", A2A_OUT: "lead", A2A_CANCEL: "lead", A2A_DONE: "lead",
  NEWS_STUCK: "lead", NEWS_HELD: "lead", NEWS_TESTS: "lead", NEWS_REFUSED: "lead", NEWS_IDLE: "lead", NEWS_STAGE: "lead", NEWS_ALL_DONE: "lead", NEWS_REQUEST: "lead", NEWS_CANCELED: "lead",
};
export const eventTone = (e) => ({ BOOK: "gold", MAIN_RED: "red", EXAM_RED: "red", REFUSED_TESTS: "red", TO_LEAD: "red", NEWS_HELD: "gold", NEWS_TESTS: "red", RETURNED: "red", GOLD_WAIT: "gold", FOLDER_WAIT: "gold", LANDED: "glue", REFUSED: "red", NEWS_STUCK: "red", NEWS_REFUSED: "red", NEWS_IDLE: "gold", NEWS_REQUEST: "gold", NEWS_STAGE: "glue", NEWS_ALL_DONE: "glue" }[e.event] || "ink");

// phases of each card through time, from the log (for the timeline on the Stats page)
export const PHASES = [
  { id: "work", label: "Working" },
  { id: "tray", label: "In the tray" },
  { id: "you", label: "Waiting for you" },
  { id: "back", label: "Back with the agent" },
  { id: "lead", label: "Parked for the lead" },
];
export function cardPhases(S) {
  const byCard = new Map();
  for (const e of S.log || []) {
    if (!e.card) continue;
    if (!byCard.has(e.card)) byCard.set(e.card, []);
    byCard.get(e.card).push(e);
  }
  const nowIso = new Date().toISOString();
  const out = [];
  for (const c of S.cards || []) {
    const evs = (byCard.get(c.id) || []).slice().sort((a, b) => a.ts.localeCompare(b.ts));
    const segs = []; let open = null; let returns = 0;
    const start = (phase, ts, note) => {
      if (open && open.phase === phase) return;
      if (open) { open.end = ts; if (Date.parse(open.end) > Date.parse(open.start)) segs.push(open); }
      open = { phase, start: ts, note };
    };
    for (const e of evs) {
      if (e.event === "TAKE") start("work", e.ts, e.who);
      else if (e.event === "DONE") start("tray", e.ts);
      else if (e.event === "GOLD_WAIT") start("you", e.ts, "approval");
      else if (e.event === "FOLDER_WAIT") start("you", e.ts, "folder");
      else if (e.event === "MAIN_RED") start("you", e.ts, "main fails its tests");
      else if (e.event === "OK") start("tray", e.ts);
      else if (e.event === "RETURNED") { returns++; start("back", e.ts, e.reason); }
      else if (e.event === "GIVE") start("back", e.ts, `given to ${e.to}`);
      else if (e.event === "TO_LEAD") start("lead", e.ts, "its tests failed twice");
      else if (e.event === "LANDED") { if (open) { open.end = e.ts; segs.push(open); } open = null; }
    }
    if (open) { open.end = nowIso; open.live = true; segs.push(open); }
    if (segs.length) out.push({ card: c, segs, returns, first: segs[0].start, last: segs[segs.length - 1].end });
  }
  return out;
}
export const agentBadge = badgeOf;

// the useful part of why a card came back: the first line, plus the first failing line of the output
export function reasonSummary(reason) {
  const lines = String(reason || "").split("\n").map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return "";
  const head = lines[0].replace(/:$/, "");
  if (/^The teacher said no/.test(head)) return lines.slice(1).join(" ") || head;
  const saw = lines.indexOf("What happened:"); // an exam: what it saw says more than the rest
  if (saw > 0 && lines[saw + 1]) return `${/^Your card breaks/.test(head) ? `It breaks the exam of card ${/exam of card (\S+)/.exec(head)?.[1] || "?"}` : "Its exam fails"}: ${lines.slice(saw + 1).find((l) => /^\w*Error\b.*:|^not seen/.test(l)) || lines.slice(saw + 1).find((l) => /exist|did not|blocked|status of/.test(l)) || lines[saw + 1]}`;
  const bad = lines.slice(1).find((l) => /fail|error|expected|assert|✕|✗|not ok|cannot|exception/i.test(l));
  return bad ? `${head}: ${bad}` : lines.length > 1 ? `${head}: ${lines[1]}` : head;
}
