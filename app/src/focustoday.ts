/**
 * Today narrowed by the focus that runs: the mail and the chat threads the
 * focus has let through, the tasks being worked on, and no reading list.
 *
 * A mode says whether its focus starts narrowed (`today: narrow`); the band
 * and `focus-narrow` switch it for the focus that runs, which is remembered
 * until that focus ends. What got through is the core's to say.
 */
import { call, setStatus } from "./bridge";
import type { WaitingThread } from "./chat";
import { type SearchHit, sortOrder } from "./model";
import { readSetting, removeSetting, writeSetting } from "./splitters";
import { state } from "./state";
import type { TaskSummary } from "./tasklist";

/** What was switched for the focus that runs: `on` or `off`. */
const SAID = ".focusNarrowsToday";

/** Whether the focus that runs narrows Today. */
export function focusNarrows(): boolean {
  const status = state.focusMode;
  const session = status?.session;
  if (!status || !session) return false;
  const said = readSetting(SAID);
  if (said) return said === "on";
  return status.modes.find((m) => m.name === session.mode)?.narrows_today ?? false;
}

/** A focus that ended takes what was switched for it along. */
export function forgetNarrowing(): void {
  removeSetting(SAID);
}

const inToday = (): boolean => state.tasks.view === "today" && !state.search;

/** Today's mail as narrowed, held in memory; `null` while Today pages its inboxes. */
export function throughHits(): SearchHit[] | null {
  return inToday() ? state.focusThrough : null;
}

/** Whether Today is drawn narrowed now, for whoever asks if it has to be read again. */
export function narrowingApplied(): boolean {
  return applied;
}
let applied = false;

/** Read the mail the focus let through, for the inboxes Today shows; nothing when it does not narrow. */
export async function loadThroughMail(byDate: boolean): Promise<void> {
  applied = focusNarrows();
  if (!applied || !state.inboxFolders) {
    state.focusThrough = null;
    return;
  }
  const folders = state.inboxFolders.flatMap((f): [string, string][] => (f.folder_name ? [[f.account_name, f.folder_name]] : []));
  const sort = byDate ? sortOrder({ key: "date", dir: state.sort.dir }) : sortOrder();
  state.focusThrough = (await call<SearchHit[] | null>("focus_through_mail", { folders, sort }).catch(() => null)) ?? null;
}

/** Of a filter's hits in Today, those the focus let through. */
export function throughMail(hits: SearchHit[]): SearchHit[] {
  const through = throughHits();
  if (!through) return hits;
  const ids = new Set(through.map((hit) => hit.message.id));
  return hits.filter((hit) => ids.has(hit.message.id));
}

/** The threads the focus let through when last asked, by room and thread. */
let chatThrough: Set<string> | null = null;

/** Of Today's waiting threads, those the focus let through. */
export async function throughChat(rows: WaitingThread[]): Promise<WaitingThread[]> {
  chatThrough = null;
  if (!focusNarrows() || !inToday()) return rows;
  const through = await call<[string, string][] | null>("focus_through_chat").catch(() => null);
  chatThrough = through && new Set(through.map(([rid, thread]) => `${rid}\n${thread}`));
  return throughChatAsKnown(rows);
}

/** The same by what was last heard, for a list put back without asking again. */
export function throughChatAsKnown(rows: WaitingThread[]): WaitingThread[] {
  const keys = chatThrough;
  if (!keys || !focusNarrows()) return rows;
  return rows.filter((row) => keys.has(`${row.rid}\n${row.thread}`));
}

/**
 * Of Today's tasks, those being worked on, and one still being named. With
 * none being worked on the tasks stay, so that one can be picked.
 */
export function throughTasks(rows: TaskSummary[]): TaskSummary[] {
  if (!focusNarrows() || !rows.some((row) => row.is_working_on)) return rows;
  return rows.filter((row) => row.is_working_on || row.id === state.tasks.provisional);
}

/** Read Today again, if it is what the window shows; one reading after the other. */
export function rereadToday(): Promise<void> {
  rereading = rereading.then(reread, reread);
  return rereading;
}
let rereading: Promise<void> = Promise.resolve();

async function reread(): Promise<void> {
  if (state.tasks.view !== "today" || state.search) {
    applied = focusNarrows();
    return;
  }
  const [{ openTaskView }, { loadWaiting, todayChat }, { render }] = await Promise.all([
    import("./taskview"),
    import("./chat"),
    import("./list"),
  ]);
  await openTaskView("today");
  if (!todayChat()) return;
  await loadWaiting();
  render();
}

/** `focus-narrow [on|off]`: narrow Today to what the focus lets through, or show all of it again. */
export async function setFocusNarrows(on = !focusNarrows()): Promise<void> {
  if (!state.focusMode?.session) {
    setStatus("no focus is running");
    return;
  }
  writeSetting(SAID, on ? "on" : "off");
  (await import("./focusmode")).renderFocusBanner();
  await rereadToday();
  setStatus(on ? "Today narrowed to what the focus lets through" : "Today shows everything again");
}
