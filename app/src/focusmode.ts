/**
 * Focus: a while in which Orb keeps to itself what it would announce. The
 * core holds the session and decides what gets through; this is the command
 * that starts and ends one, its picker, and the band that says one runs.
 */
import { call, setStatus } from "./bridge";
import { untilText } from "./chat";
import { bareSpan, muteEnds, spanLabel } from "./chatmute";
import { focusNarrows, forgetNarrowing, narrowingApplied, rereadToday, setFocusNarrows } from "./focustoday";
import { escape } from "./format";
import { svgIcon } from "./icons";
import { state, type FocusStatus } from "./state";

/** What the picker offers besides the named times, which depend on the hour. */
const DURATIONS: [string, string][] = [
  ["30m", "For 30 minutes"],
  ["1h", "For 1 hour"],
  ["2h", "For 2 hours"],
];

/**
 * When a focus asked for by `spec` ends, in ms: `null` for one the user
 * ends, `undefined` for a spec that says nothing. Everything a mute takes,
 * and `noon` and `workday`, the latter to `focus.workday_ends`.
 */
export function focusEnds(spec: string, workdayEnds: string | null, now = new Date()): number | null | undefined {
  const text = bareSpan(spec);
  if (text === "noon") return muteEnds("12:00", now);
  if (text === "workday") return workdayEnds ? muteEnds(workdayEnds, now) : undefined;
  return muteEnds(text, now);
}

/** How long the running focus lasts: `until 17:00`, `until you end it`. */
export function focusSpan(status: FocusStatus | null, now = new Date()): string {
  const session = status?.session;
  if (!session) return "";
  return session.ends_at == null ? "until you end it" : untilText(session.ends_at, now);
}

/** The windows of one message or task have no room for the band, and no list it would be about. */
const BANDLESS = ["message", "task"];

/**
 * The band under the title bar while a focus runs: the mode, until when and
 * what it holds back. A click changes the focus; End ends it.
 */
export function renderFocusBanner(): void {
  const banner = document.getElementById("focus-banner");
  if (!banner) return;
  const status = state.focusMode;
  const session = status?.session;
  const shown = !!session && !BANDLESS.includes(document.documentElement.dataset.window ?? "");
  document.getElementById("app")?.classList.toggle("focusing", shown);
  banner.hidden = !shown;
  if (!status || !session || !shown) {
    banner.innerHTML = "";
    return;
  }
  const detail = status.modes.find((m) => m.name === session.mode)?.detail ?? "";
  const html =
    `<button type="button" class="fb-main" data-focus-change title="Change or end the focus">` +
    `${svgIcon("focus")}<b>Focus</b><span class="fb-span">${escape(session.mode)} ${escape(focusSpan(status))}</span>` +
    (detail ? `<span class="fb-detail">${escape(detail)}</span>` : "") +
    `</button><button type="button" class="fb-narrow" data-focus-narrow aria-pressed="${focusNarrows()}"` +
    ` title="Today shows only what the focus lets through, the tasks being worked on, and no reading list">` +
    `${focusNarrows() ? "Today narrowed" : "Narrow Today"}</button>` +
    `<button type="button" class="fb-end" data-focus-end>End</button>`;
  if (banner.innerHTML !== html) banner.innerHTML = html;
}

// The keyboard stays where it is: the band is clicked in passing.
document.getElementById("focus-banner")?.addEventListener("mousedown", (e) => e.preventDefault());
document.getElementById("focus-banner")?.addEventListener("click", (e) => {
  const target = e.target as HTMLElement;
  if (target.closest("[data-focus-narrow]")) void setFocusNarrows().catch(() => {});
  else if (target.closest("[data-focus-end]")) void focusMode(["off"]).catch(() => {});
  else if (target.closest("[data-focus-change]")) void focusMode([]).catch(() => {});
});

// Switched in another window: this one shows the same.
window.addEventListener("storage", (e) => {
  if (e.key !== "orb.focusNarrowsToday") return;
  renderFocusBanner();
  void rereadToday().catch(() => {});
});

let endTimer: number | undefined;
/** Ask again where focus stands, redraw, and look again when it ends. */
export async function refreshFocus(): Promise<void> {
  state.focusMode = (await call<FocusStatus | null>("focus_status").catch(() => null)) ?? null;
  if (!state.focusMode?.session) forgetNarrowing();
  renderFocusBanner();
  // Narrowed, Today shows what the focus has let through by now.
  if (focusNarrows() || narrowingApplied()) await rereadToday();
  window.clearTimeout(endTimer);
  const ends = state.focusMode?.session?.ends_at;
  if (ends == null) return;
  // A timer holds at most about 24.8 days; a longer focus is looked at again then.
  endTimer = window.setTimeout(() => void refreshFocus(), Math.min(Math.max(ends - Date.now(), 0) + 500, 2 ** 31 - 1));
}

/** Whether today's `clock` (`17:30`) is still ahead. */
function ahead(clock: string, now: Date): boolean {
  const [h, m] = clock.split(":").map(Number);
  return now.getHours() * 60 + now.getMinutes() < h! * 60 + m!;
}

/** The row that changes the mode of the focus that runs and leaves its end alone. */
const KEEP = "keep-end";

/**
 * Ask in which mode and how long, opening on `mode`. The answer's span is a
 * span, `off`, or `KEEP`.
 */
async function pick(status: FocusStatus, mode: string): Promise<{ mode: string; span: string } | null> {
  const { openChoicePicker } = await import("./picker");
  const now = new Date();
  const workday = status.workday_ends;
  const session = status.session;
  const end = session ? [{ value: "off", label: "End focus", detail: `${session.mode} ${focusSpan(status, now)}` }] : [];
  const picked = await openChoicePicker({
    title: "Focus",
    placeholder: "for 45m, 3h, until 16:30",
    choices: {
      options: status.modes.map((m) => ({ value: m.name, detail: m.detail })),
      selected: mode,
      items: (choice) => {
        // Under the mode that runs, Enter ends the focus; under another, it changes to it.
        const change = !!session && choice !== session.mode;
        return [
          ...(change ? [{ value: KEEP, label: `Change to ${choice}`, detail: focusSpan(status, now) }] : end),
          ...DURATIONS.map(([value, label]) => ({ value, label })),
          ...(ahead("12:00", now) ? [{ value: "noon", label: "Until noon" }] : []),
          ...(workday && ahead(workday, now) ? [{ value: "workday", label: "Until the end of the workday", detail: workday }] : []),
          { value: "forever", label: "Until I end it" },
          ...(change ? end : []),
        ];
      },
    },
    typed: (text) =>
      focusEnds(text, workday) === undefined ? `“${text}”: say 90m, 4h or 17:00` : spanLabel(text),
  });
  return picked && { mode: picked.choice, span: picked.value };
}

/**
 * `focus-mode [mode] [span]`: start a focus, or change the one that runs;
 * without a span, ask for both. `focus-mode off` ends it.
 */
export async function focusMode(args: string[]): Promise<void> {
  const status = await call<FocusStatus>("focus_status");
  if (args[0] === "off") return endFocus(status);
  const named = status.modes.some((m) => m.name === args[0]);
  // A focus that runs keeps its mode when only its end is changed.
  let mode = named ? args[0]! : (status.session?.mode ?? status.default_mode);
  let spec = (named ? args.slice(1) : args).join(" ");
  let ends: number | null | undefined;
  if (spec) {
    ends = focusEnds(spec, status.workday_ends);
  } else {
    const picked = await pick(status, mode);
    if (!picked) return;
    if (picked.span === "off") return endFocus(status);
    mode = picked.mode;
    spec = picked.span;
    ends = spec === KEEP ? (status.session?.ends_at ?? null) : focusEnds(spec, status.workday_ends);
  }
  if (ends === undefined) {
    setStatus(
      bareSpan(spec) === "workday"
        ? "focus.workday_ends is not set in config.yml"
        : `cannot tell how long “${spec}” is: say 1h, 90m, 17:00, noon, workday or forever`,
    );
    return;
  }
  // A focus that begins starts as its mode says, whatever was switched for the last.
  if (!status.session) forgetNarrowing();
  await call("focus_start", { mode, ends });
  await refreshFocus();
  setStatus(`Focus (${mode}) ${focusSpan(state.focusMode)}`);
}

async function endFocus(status: FocusStatus): Promise<void> {
  if (!status.session) {
    setStatus("no focus is running");
    return;
  }
  await call("focus_stop");
  await refreshFocus();
  setStatus("Focus ended");
}
