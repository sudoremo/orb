import { expect, Page, test } from "@playwright/test";

async function open(page: Page, at: string, query = ""): Promise<void> {
  await page.clock.setFixedTime(new Date(at));
  await page.goto(`/harness.html?${query}`);
  await page.waitForFunction(() => (window as any).__mock?.answered?.includes("sync_all"));
  await page.locator("#list").focus();
}

function callsTo(page: Page, cmd: string): Promise<any[]> {
  return page.evaluate(
    (cmd) => ((window as any).__mock.calls as [string, any][]).filter(([c]) => c === cmd).map(([, a]) => a),
    cmd,
  );
}

const picker = (page: Page) => page.locator(".dp.picker");
const banner = (page: Page) => page.locator("#focus-banner");
const modes = (page: Page) => picker(page).locator(".dp-choices [role=radio]");
const mode = (page: Page) => picker(page).locator('.dp-choices [aria-checked="true"]');

test("zf asks in which mode and how long, offers the named times still ahead, and the band says until when", async ({ page }) => {
  await open(page, "2026-08-07T09:00:00", "workday=17:30");
  await expect(banner(page)).toBeHidden();
  await page.keyboard.press("z");
  await page.keyboard.press("f");
  await expect(picker(page).locator("li")).toHaveText([
    /For 30 minutes/,
    /For 1 hour/,
    /For 2 hours/,
    /Until noon/,
    /Until the end of the workday.*17:30/,
    /Until I end it/,
  ]);
  await expect(modes(page)).toHaveText(["deep", "batched"]);
  await expect(mode(page)).toHaveText("deep");
  await expect(picker(page).locator(".dp-choice-detail")).toHaveText(/^mail held/);
  await picker(page).locator("li", { hasText: "Until noon" }).click();

  await expect.poll(() => callsTo(page, "focus_start")).toEqual([
    { mode: "deep", ends: new Date("2026-08-07T12:00:00").getTime() },
  ]);
  await expect(banner(page).locator(".fb-span")).toHaveText("deep until 12:00");
  await expect(banner(page).locator(".fb-detail")).toHaveText(/^mail held/);
  await expect(page.locator("#status-msg, #status")).toContainText("Focus (deep) until 12:00");
});

test("a named time that has passed is not offered, nor the workday's end without one", async ({ page }) => {
  await open(page, "2026-08-07T14:00:00");
  await page.keyboard.press("z");
  await page.keyboard.press("f");
  await expect(picker(page).locator("li")).toHaveText([
    /For 30 minutes/,
    /For 1 hour/,
    /For 2 hours/,
    /Until I end it/,
  ]);
  await picker(page).locator("li", { hasText: "Until I end it" }).click();
  await expect.poll(() => callsTo(page, "focus_start")).toEqual([{ mode: "deep", ends: null }]);
  await expect(banner(page).locator(".fb-span")).toHaveText("deep until you end it");
});

test("Tab turns the mode in the picker, what is typed stays, and a typed span is taken", async ({ page }) => {
  await open(page, "2026-08-07T14:00:00");
  await page.keyboard.press("z");
  await page.keyboard.press("f");
  await expect(picker(page)).toBeVisible();
  await page.keyboard.type("16:");
  await page.keyboard.press("Tab");
  await expect(mode(page)).toHaveText("batched");
  await expect(picker(page).locator(".dp-choice-detail")).toHaveText(/^mail every 30m/);
  await page.keyboard.press("Tab");
  await expect(mode(page)).toHaveText("deep");
  await page.keyboard.press("Shift+Tab");
  await expect(mode(page)).toHaveText("batched");
  await page.keyboard.type("30");
  await expect(picker(page).locator("li")).toHaveText([/Until 16:30/]);
  await page.keyboard.press("Enter");
  await expect.poll(() => callsTo(page, "focus_start")).toEqual([
    { mode: "batched", ends: new Date("2026-08-07T16:30:00").getTime() },
  ]);
  await expect(banner(page).locator(".fb-span")).toHaveText("batched until 16:30");
});

test("a span typed as the field words it, with for or until, is taken", async ({ page }) => {
  await open(page, "2026-08-07T14:00:00");
  await page.keyboard.press("z");
  await page.keyboard.press("f");
  await expect(picker(page)).toBeVisible();
  await page.keyboard.type("until 16:30");
  await expect(picker(page).locator("li")).toHaveText([/^Until 16:30$/]);
  await page.keyboard.press("Enter");
  await expect.poll(() => callsTo(page, "focus_start")).toEqual([
    { mode: "deep", ends: new Date("2026-08-07T16:30:00").getTime() },
  ]);
});

test("a click on a mode chooses it, and the rows are picked under it", async ({ page }) => {
  await open(page, "2026-08-07T14:00:00");
  await page.keyboard.press("z");
  await page.keyboard.press("f");
  await modes(page).filter({ hasText: "batched" }).click();
  await expect(mode(page)).toHaveText("batched");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect.poll(() => callsTo(page, "focus_start")).toEqual([
    { mode: "batched", ends: new Date("2026-08-07T15:00:00").getTime() },
  ]);
});

test("the band lies under the title strip across the window, and the panes begin below it", async ({ page }) => {
  await open(page, "2026-08-07T14:00:00");
  const top = async (selector: string) => (await page.locator(selector).boundingBox())!.y;
  const before = await top("#list");
  await page.keyboard.type(":focus-mode 1h");
  await page.keyboard.press("Enter");
  await expect(banner(page)).toBeVisible();
  const band = (await banner(page).boundingBox())!;
  const toolbar = (await page.locator("#toolbar").boundingBox())!;
  expect(band.x).toBe(0);
  expect(band.width).toBe(page.viewportSize()!.width);
  expect(band.y).toBeCloseTo(toolbar.y + toolbar.height, 0);
  expect(await top("#list")).toBeCloseTo(band.y + band.height, 0);
  expect(await top("#folders")).toBeCloseTo(band.y + band.height, 0);
  expect(band.height).toBeGreaterThan(20);

  await banner(page).getByRole("button", { name: "End" }).click();
  await expect(banner(page)).toBeHidden();
  expect(await top("#list")).toBe(before);
});

test("the command takes a mode and a span; the band opens the picker, which changes the mode or ends the focus", async ({ page }) => {
  await open(page, "2026-08-07T14:00:00");
  await page.keyboard.type(":focus-mode batched 1h");
  await page.keyboard.press("Enter");
  await expect.poll(() => callsTo(page, "focus_start")).toEqual([
    { mode: "batched", ends: new Date("2026-08-07T15:00:00").getTime() },
  ]);
  await expect(banner(page).locator(".fb-span")).toHaveText("batched until 15:00");

  await banner(page).locator(".fb-main").click();
  // A focus that runs keeps its mode, and ending it comes first.
  await expect(mode(page)).toHaveText("batched");
  await expect(picker(page).locator("li").first()).toHaveText(/End focus.*batched until 15:00/);
  // Under another mode, changing to it comes first and keeps the end.
  await page.keyboard.press("Tab");
  await expect(picker(page).locator("li").first()).toHaveText(/Change to deep.*until 15:00/);
  await expect(picker(page).locator("li").last()).toHaveText(/End focus/);
  await page.keyboard.press("Enter");
  await expect.poll(() => callsTo(page, "focus_start")).toHaveLength(2);
  expect((await callsTo(page, "focus_start"))[1]).toEqual({ mode: "deep", ends: new Date("2026-08-07T15:00:00").getTime() });
  await expect(banner(page).locator(".fb-span")).toHaveText("deep until 15:00");

  await page.keyboard.press("z");
  await page.keyboard.press("f");
  await picker(page).locator("li", { hasText: "End focus" }).click();
  await expect.poll(() => callsTo(page, "focus_stop")).toHaveLength(1);
  await expect(banner(page)).toBeHidden();
  await expect(page.locator("#status-msg, #status")).toContainText("Focus ended");
});

test("a span that says nothing starts no focus, and off without one says so", async ({ page }) => {
  await open(page, "2026-08-07T14:00:00");
  await page.keyboard.type(":focus-mode whenever");
  await page.keyboard.press("Enter");
  await expect(page.locator("#status-msg, #status")).toContainText("cannot tell how long “whenever” is");
  await page.keyboard.type(":focus-mode workday");
  await page.keyboard.press("Enter");
  await expect(page.locator("#status-msg, #status")).toContainText("focus.workday_ends is not set");
  await page.keyboard.type(":focus-mode off");
  await page.keyboard.press("Enter");
  await expect(page.locator("#status-msg, #status")).toContainText("no focus is running");
  expect(await callsTo(page, "focus_start")).toHaveLength(0);
  expect(await callsTo(page, "focus_stop")).toHaveLength(0);
});

test("the band follows a focus that another window started or that ended by the clock", async ({ page }) => {
  await open(page, "2026-08-07T14:00:00");
  await page.evaluate(async () => {
    await (window as any).__TAURI_INTERNALS__.invoke("focus_start", { mode: "deep", ends: null });
    (window as any).__emit("focus-changed", null);
  });
  await expect(banner(page).locator(".fb-span")).toHaveText("deep until you end it");
  await page.evaluate(async () => {
    await (window as any).__TAURI_INTERNALS__.invoke("focus_stop", {});
    (window as any).__emit("focus-changed", null);
  });
  await expect(banner(page)).toBeHidden();
});

test("a span is read as a mute's, and noon and workday as times of the day", async ({ page }) => {
  await open(page, "2026-08-07T14:00:00");
  const ends = await page.evaluate(async () => {
    const { focusEnds } = await import("/src/focusmode.ts");
    const now = new Date("2026-08-07T14:00:00");
    const at = (spec: string, workday: string | null = "17:30") => {
      const ends = focusEnds(spec, workday, now);
      return typeof ends === "number" ? new Date(ends).toString().slice(0, 21) : ends;
    };
    return [at("90m"), at("workday"), at("noon"), at("forever"), at("workday", null), at("soon"), at("until 16:30"), at("For 2h"), at("until noon")];
  });
  expect(ends).toEqual([
    "Fri Aug 07 2026 15:30",
    "Fri Aug 07 2026 17:30",
    // Past noon, the next one.
    "Sat Aug 08 2026 12:00",
    null,
    undefined,
    undefined,
    // As the picker's field words them.
    "Fri Aug 07 2026 16:30",
    "Fri Aug 07 2026 16:00",
    "Sat Aug 08 2026 12:00",
  ]);
});
