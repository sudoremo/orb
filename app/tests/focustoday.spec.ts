import { expect, Page, test } from "@playwright/test";

/** Today with its mail, tasks, chat and reading list on screen. */
async function openToday(page: Page, query = ""): Promise<void> {
  await page.clock.setFixedTime(new Date("2026-08-07T14:00:00"));
  await page.goto(`/harness.html?tasks=1&chat=1&reading=1${query}`);
  await page.waitForFunction(() => (window as any).__mock?.answered?.includes("sync_all"));
  await page.locator("#list").focus();
  for (const key of ["z", "w", "z", "r"]) await page.keyboard.press(key);
  await expect(reading(page)).toBeVisible();
  await expect(chat(page)).toHaveCount(3);
}

async function command(page: Page, line: string): Promise<void> {
  await page.keyboard.type(`:${line}`);
  await page.keyboard.press("Enter");
}

/** Narrow Today or show all of it, and wait until it is drawn. */
async function narrowToday(page: Page, on: boolean): Promise<void> {
  await command(page, `focus-narrow ${on ? "on" : "off"}`);
  await expect(page.locator("#status-msg, #status")).toContainText(on ? "Today narrowed" : "Today shows everything");
}

/** Start a focus, or end it with `off`, and wait for the band to say so. */
async function focus(page: Page, args: string): Promise<void> {
  await command(page, `focus-mode ${args}`);
  if (args === "off") await expect(page.locator("#focus-banner")).toBeHidden();
  else await expect(page.locator("#status-msg, #status")).toContainText(`Focus (${args.split(" ")[0]})`);
}

const mail = (page: Page) => page.locator("#list .mail-scroll .row");
const tasks = (page: Page) => page.locator("#list .tk-section .tk-row");
const chat = (page: Page) => page.locator("#list .ch-section .row");
const reading = (page: Page) => page.locator("#list .rd-section");
const narrow = (page: Page) => page.locator("#focus-banner .fb-narrow");

test.afterEach(async ({ page }) => {
  await page.evaluate(() => localStorage.clear());
});

test("zn narrows Today to what the focus lets through, and zn again shows all of it, the focus running on", async ({ page }) => {
  await openToday(page);
  const all = { mail: await mail(page).count(), tasks: await tasks(page).count() };
  expect(all.mail).toBeGreaterThan(1);

  // Without a focus there is nothing to narrow to.
  await page.keyboard.press("z");
  await page.keyboard.press("n");
  await expect(page.locator("#status-msg, #status")).toContainText("no focus is running");
  await expect(mail(page)).toHaveCount(all.mail);

  await focus(page, "batched 1h");
  await expect(narrow(page)).toHaveText("Narrow Today");
  await expect(narrow(page)).toHaveAttribute("aria-pressed", "false");
  await expect(mail(page)).toHaveCount(all.mail);

  await page.keyboard.press("z");
  await page.keyboard.press("n");
  await expect(narrow(page)).toHaveText("Today narrowed");
  await expect(narrow(page)).toHaveAttribute("aria-pressed", "true");
  // The one message and the one thread the focus let through, and no reading list.
  await expect(mail(page)).toHaveCount(1);
  await expect(mail(page)).toContainText("Message #1");
  await expect(chat(page)).toHaveCount(1);
  await expect(chat(page)).toContainText("Release 0.9");
  await expect(reading(page)).toBeHidden();
  // No task is being worked on: they stay, so that one can be picked.
  await expect(tasks(page)).toHaveCount(all.tasks);

  await narrow(page).click();
  await expect(narrow(page)).toHaveAttribute("aria-pressed", "false");
  await expect(mail(page)).toHaveCount(all.mail);
  await expect(chat(page)).toHaveCount(3);
  await expect(reading(page)).toBeVisible();
  await expect(page.locator("#focus-banner .fb-span")).toHaveText("batched until 15:00");
  const calls = await page.evaluate(() => ((window as any).__mock.calls as [string, any][]).map(([c]) => c));
  expect(calls.filter((c) => c === "focus_start")).toHaveLength(1);
  expect(calls).not.toContain("focus_stop");
});

test("narrowed, the tasks are those being worked on", async ({ page }) => {
  await openToday(page);
  const all = await tasks(page).count();
  await focus(page, "deep 1h");
  await narrowToday(page, true);
  await expect(mail(page)).toHaveCount(1);
  await expect(tasks(page)).toHaveCount(all);

  await tasks(page).filter({ hasText: "Call the plumber" }).click();
  await page.keyboard.press("w");
  await expect(tasks(page)).toHaveCount(1);
  await expect(tasks(page)).toContainText("Call the plumber");

  // Worked on no longer, every task is back to pick the next from.
  await page.keyboard.press("w");
  await expect(tasks(page)).toHaveCount(all);
  await expect(page.locator("#status-msg, #status")).toContainText("no longer working on");

  await narrowToday(page, false);
  await expect(mail(page)).not.toHaveCount(1);
});

test("a mode can start its focus narrowed; what it lets go of shows up, and its end shows everything", async ({ page }) => {
  await openToday(page, "&narrow=1");
  const all = await mail(page).count();
  await focus(page, "batched 1h");
  await expect(narrow(page)).toHaveAttribute("aria-pressed", "true");
  await expect(mail(page)).toHaveCount(1);

  // The interval comes round: the core says so, and Today shows what was announced.
  await page.evaluate(() => {
    (window as any).__mock.focusThrough = [0, 1];
    (window as any).__emit("focus-changed", null);
  });
  await expect(mail(page)).toHaveCount(2);

  // Switched off for this focus, it stays off when the focus is changed.
  await narrow(page).click();
  await expect(mail(page)).toHaveCount(all);
  await focus(page, "batched 2h");
  await expect(narrow(page)).toHaveAttribute("aria-pressed", "false");

  // The next focus starts as its mode says again.
  await focus(page, "off");
  await expect(mail(page)).toHaveCount(all);
  await expect(reading(page)).toBeVisible();
  await focus(page, "batched 1h");
  await expect(narrow(page)).toHaveAttribute("aria-pressed", "true");
  await expect(mail(page)).toHaveCount(2);
  await focus(page, "off");
  await expect(mail(page)).toHaveCount(all);
});

test("a filter typed in Today narrowed finds only among what got through", async ({ page }) => {
  await openToday(page);
  await focus(page, "deep 1h");
  await narrowToday(page, true);
  await expect(mail(page)).toHaveCount(1);
  await page.evaluate(() => ((window as any).__mock.focusThrough = [1, 2, 13]));
  await narrowToday(page, false);
  await narrowToday(page, true);
  await expect(mail(page)).toHaveCount(3);
  await page.keyboard.press("F");
  await page.keyboard.type("#1");
  // "Message #1" and "#13" got through; "#10" to "#19" did not, but for the one.
  await expect(mail(page)).toHaveCount(2);
});
