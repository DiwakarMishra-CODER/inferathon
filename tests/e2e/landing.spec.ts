import { expect, test, type Page } from "@playwright/test";

/**
 * The public landing page (components/landing/site). Checks what a visitor relies on: it renders, every link goes
 * somewhere real, the mobile menu works, the illustrated interactions respond, reduced motion still shows everything,
 * and nothing overflows sideways at the sizes the redesign promises.
 * The landing page reads no database and calls no AI, so these run without keys.
 */

async function settle(page: Page) {
  await page.goto("/", { waitUntil: "networkidle" });
  // Wait for hydration, then let entrances finish.
  await page.waitForTimeout(1500);
}

test.describe("landing page", () => {
  test("renders every section with one h1 and no console errors", async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    page.on("pageerror", (e) => errors.push(String(e)));
    const failed: string[] = [];
    page.on("response", (r) => r.status() >= 400 && failed.push(`${r.status()} ${r.url()}`));

    const response = await page.goto("/", { waitUntil: "networkidle" });
    expect(response?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("From promises");

    for (const id of ["problem", "how-it-works", "features", "trust", "outcomes", "start"]) {
      await expect(page.locator(`#${id}`)).toHaveCount(1);
    }
    await expect(page.getByRole("heading", { name: /remembering everything/i })).toBeVisible();
    await expect(page.getByRole("heading", { name: /intelligent actions/i })).toBeVisible();
    await expect(page.getByRole("heading", { name: /always in your control/i })).toBeVisible();
    await expect(page.getByRole("heading", { name: /better tomorrow/i })).toBeVisible();
    // Scroll through so lazy images load, then check none is broken.
    await page.evaluate(async () => {
      for (let y = 0; y < document.body.scrollHeight; y += 600) {
        window.scrollTo(0, y);
        await new Promise((r) => setTimeout(r, 80));
      }
    });
    await page.waitForTimeout(800);
    const broken = await page.evaluate(() => [...document.images].filter((i) => i.complete && i.naturalWidth === 0).map((i) => i.src));
    expect(broken).toEqual([]);
    expect(failed).toEqual([]);
    expect(errors).toEqual([]);
  });

  test("calls to action go to the working demo and real destinations", async ({ page }) => {
    await settle(page);
    const hrefs = await page.$$eval("a[href]", (as) => as.map((a) => a.getAttribute("href") ?? ""));
    expect(hrefs.every((h) => h !== "#" && h !== "")).toBe(true);
    // Every in-page anchor has a target.
    for (const h of hrefs.filter((h) => h.startsWith("#") && h.length > 1)) {
      await expect(page.locator(h)).toHaveCount(1);
    }
    await expect(page.getByRole("link", { name: /try tmrw now/i })).toHaveAttribute("href", "/demo");
    await expect(page.getByRole("link", { name: /experience tmrw/i })).toHaveAttribute("href", "/demo");
    const github = page.getByRole("link", { name: /github/i }).first();
    await expect(github).toHaveAttribute("href", /github\.com\/DiwakarMishra-CODER\/inferathon/);
    await expect(github).toHaveAttribute("rel", /noopener/);
    const sl = page.locator('a[href^="https://superlinked.com"]').first();
    await expect(sl).toHaveAttribute("target", "_blank");
  });

  test("the demo button opens the guided demo", async ({ page }) => {
    await settle(page);
    await page.getByRole("link", { name: /try tmrw now/i }).click();
    // First hit on /demo in `next dev` includes route compilation, which can
    // take well over the default 5s on a slow machine; production is instant.
    await expect(page).toHaveURL(/\/demo$/, { timeout: 30_000 });
  });

  test("anchor navigation lands on the section below the sticky bar", async ({ page, viewport }) => {
    test.skip((viewport?.width ?? 0) < 1180, "desktop nav links");
    await settle(page);
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Features" }).click();
    await expect(page).toHaveURL(/#features$/);
    await page.waitForTimeout(1200);
    const top = await page.locator("#features").evaluate((el) => el.getBoundingClientRect().top);
    expect(top).toBeGreaterThanOrEqual(-4);
    expect(top).toBeLessThan(260);
  });

  test("the superlinked section names the official logo and the split of jobs", async ({ page }) => {
    await settle(page);
    await expect(page.locator("#how-it-works").getByRole("img", { name: "Superlinked" }).first()).toBeVisible();
    await expect(page.locator("#how-it-works")).toContainText("worked out in code");
    await expect(page.locator("#how-it-works")).toContainText("no live model calls");
  });

  test("follow one promise: the toggle switches the outcome and replay works", async ({ page }) => {
    await settle(page);
    const story = page.getByRole("radiogroup", { name: /what happens on monday/i });
    await story.scrollIntoViewIfNeeded();
    await page.waitForTimeout(2500);
    await story.getByRole("radio", { name: "Payment arrives" }).click();
    await expect(page.getByText("Covered", { exact: true }).first()).toBeVisible();
    await expect(page.locator("#how-it-works")).toContainText("₹16,000 above");
    await story.getByRole("radio", { name: "Payment missed" }).click();
    await expect(page.locator("#how-it-works")).toContainText("₹7,000 below");
    await expect(page.locator("#how-it-works")).toContainText("cushion drops to ₹43,000");
    await page.getByRole("button", { name: /replay/i }).click();
    await page.waitForTimeout(4500);
    await expect(page.getByText("Waiting for your OK").first()).toBeVisible();
  });

  test("the language tabs switch with the keyboard", async ({ page }) => {
    await settle(page);
    const tabs = page.getByRole("tablist", { name: "Message language" });
    await tabs.scrollIntoViewIfNeeded();
    await tabs.getByRole("tab", { name: "English" }).click();
    await expect(page.getByRole("tabpanel")).toContainText("Milk bill is ₹62,000");
    await tabs.getByRole("tab", { name: "English" }).press("ArrowDown");
    await expect(page.getByRole("tabpanel")).toContainText("Doodh ka bill 62k");
  });

  test("the Bolo example never asks for the microphone", async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as { __mic: number }).__mic = 0;
      const md = navigator.mediaDevices;
      if (md) md.getUserMedia = () => ((window as unknown as { __mic: number }).__mic++, Promise.reject(new Error("blocked")));
    });
    await settle(page);
    await page.getByRole("button", { name: "Play example" }).click();
    await expect(page.locator("#bolo-heard")).toContainText("₹23,000", { timeout: 8000 });
    expect(await page.evaluate(() => (window as unknown as { __mic: number }).__mic)).toBe(0);
  });

  test("the Margin Guard illustration needs the owner's OK and says nothing moves", async ({ page }) => {
    await settle(page);
    const trust = page.locator("#trust");
    await trust.scrollIntoViewIfNeeded();
    await page.getByRole("button", { name: /Review: see the Margin Guard/i }).click();
    await expect(trust).toContainText("Needs your OK", { timeout: 8000 });
    await expect(trust).toContainText(/nothing is sent or moved/i);
    await trust.getByRole("button", { name: "Approve" }).click();
    await expect(trust).toContainText(/Simulated/);
    await trust.getByRole("button", { name: "Start again" }).click();
    await expect(trust.getByRole("button", { name: "Approve" })).toHaveCount(0);
  });

  test("the outcomes show measured numbers, not invented percentages", async ({ page }) => {
    await settle(page);
    const outcomes = page.locator("#outcomes");
    await expect(outcomes).toContainText("37 of 41");
    await expect(outcomes).not.toContainText(/\b(40|30|50)%/);
    await expect(page.locator("main")).not.toContainText(/lightning|AI-powered|seamless/i);
  });

  test("no horizontal scroll", async ({ page }) => {
    await settle(page);
    const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(over).toBeLessThanOrEqual(0);
  });
});

test.describe("mobile menu", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("opens, links scroll, Escape closes and returns focus", async ({ page }) => {
    await settle(page);
    const open = page.getByRole("button", { name: "Open menu" });
    await open.click();
    await expect(page.getByRole("button", { name: "Close menu" })).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "Open menu" })).toBeFocused();
    await page.getByRole("button", { name: "Open menu" }).click();
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Features" }).click();
    await expect(page).toHaveURL(/#features$/);
    await expect(page.getByRole("button", { name: "Open menu" })).toBeVisible();
  });

  test("small screens: hero copy and the main button show first, tap targets are comfortable", async ({ page }) => {
    await settle(page);
    const cta = page.getByRole("link", { name: /try tmrw now/i });
    const box = await cta.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.y + box!.height).toBeLessThan(844 + 200);
    expect(box!.height).toBeGreaterThanOrEqual(44);
  });
});

test.describe("reduced motion", () => {
  test.use({ reducedMotion: "reduce" });

  test("everything is visible without animation", async ({ page }) => {
    await settle(page);
    const hidden = await page.evaluate(() => {
      const out: string[] = [];
      for (const el of document.querySelectorAll<HTMLElement>("[data-reveal], [data-intro]")) {
        const cs = getComputedStyle(el);
        if (cs.opacity === "0" || cs.visibility === "hidden") out.push(el.textContent?.slice(0, 30) ?? el.tagName);
      }
      return out;
    });
    expect(hidden).toEqual([]);
    await expect(page.getByRole("heading", { name: /everything you do/i })).toBeVisible();
    const animated = await page.evaluate(() => document.getAnimations().filter((a) => a.playState === "running" && a.effect && (a.effect as KeyframeEffect).getTiming().iterations === Infinity).length);
    expect(animated).toBe(0);
  });
});
