import { expect, test } from "@playwright/test";

/**
 * HTML mail that supports a dark appearance of its own is still drawn on
 * paper. Run by `harness.spec.ts` in Chromium and by `webkit.spec.ts` in
 * WebKit, which the app runs on; each decides in its own way which appearance
 * a frame is told the reader prefers.
 */
export function mailSchemeTests(): void {
  for (const darkmail of ["on", "off"]) {
    test(`mail with a dark appearance of its own is drawn in its light one, dark mail ${darkmail}`, async ({ page }) => {
      await page.goto(`/harness.html?theme=dark&view=html&schemes=1&darkmail=${darkmail}`);
      await page.locator("#reader iframe").waitFor();
      const frame = page.frameLocator("#reader iframe");
      const style = (id: string, property: "color" | "marginLeft") =>
        frame.locator(id).evaluate((element, property) => getComputedStyle(element)[property], property);
      // Black on paper: left as it is, or inverted with the frame. White
      // text would vanish on the one and turn black on dark in the other.
      await expect.poll(() => style("#text", "color")).toBe("rgb(0, 0, 0)");
      expect(await style("#link", "color")).toBe("rgb(9, 105, 218)");
      expect(await style("#text", "marginLeft")).toBe("7px");
    });
  }
}
