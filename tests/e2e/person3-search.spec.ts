import { expect, test } from "@playwright/test";

/**
 * Person3 (B11) owner-facing message search, /search + GET /api/search.
 *
 * Two kinds of verification, kept apart on purpose:
 * - REAL: page render, empty-query guidance, reversed-date guidance and the
 *   no-results state go through the real dev server and the real API
 *   (keyword fallback, no SIE key in this environment).
 * - MOCKED API (like bolo.spec.ts / supplier-ask.spec.ts intercept their
 *   routes): one test fulfils /api/search with a recorded hit shape to prove
 *   the result card renders sender + day + mode banner. No live SIE involved.
 * The search-after-import integration (real import, then real search finds
 * the imported text by keyword) lives in person3-chatimport.spec.ts.
 */

test("search page renders and an empty query explains what to do", async ({ page }) => {
  const response = await page.goto("/search");
  expect(response?.status()).toBe(200);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Find it by what it meant");
  await expect(page.getByLabel("Words to look for")).toBeVisible();

  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(page.getByText("Write a few words to look for, then tap Search.")).toBeVisible({ timeout: 20000 });
});

test("a reversed date range is explained before any search runs", async ({ page }) => {
  await page.goto("/search");
  await expect(page.getByLabel("Words to look for")).toBeVisible({ timeout: 60000 });

  await page.getByLabel("Words to look for").fill("mysore pak");
  await page.getByLabel("From", { exact: true }).fill("2026-12-10");
  await page.getByLabel("To", { exact: true }).fill("2026-12-01");
  await page.getByRole("button", { name: "Search", exact: true }).click();

  await expect(page.getByText("The from date is after the to date.")).toBeVisible({ timeout: 20000 });
});

test("REAL API: a term nothing has said gives the no-results state", async ({ page }) => {
  await page.goto("/search");
  await expect(page.getByLabel("Words to look for")).toBeVisible({ timeout: 60000 });

  await page.getByLabel("Words to look for").fill("zzzqqqnomatch");
  await page.getByRole("button", { name: "Search", exact: true }).click();

  await expect(page.getByText("No messages matched. Try other words.")).toBeVisible({ timeout: 30000 });
});

test("MOCKED API: a hit card shows the message, its sender and its day", async ({ page }) => {
  await page.route("**/api/search?*", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        hits: [
          {
            id: "hit-1",
            text: "Ghee ka rate kal se badhega, 18 tareek se naya rate lagega",
            sender: "Ghee Shakkar Traders",
            counterpartyId: "payee-ghee",
            counterpartyKind: "supplier",
            occurredOn: "2026-11-20",
            sourceKind: "chat-import",
            sourceId: "imp-1",
            orderId: null,
          },
        ],
        mode: "keyword",
        sieConfigured: false,
      }),
    });
  });

  await page.goto("/search");
  await expect(page.getByLabel("Words to look for")).toBeVisible({ timeout: 60000 });
  await page.getByLabel("Words to look for").fill("ghee rate");
  await page.getByRole("button", { name: "Search", exact: true }).click();

  // Keyword-fallback banner (no SIE key), the message itself, sender + day, and the inbox link for imports.
  await expect(page.getByText("Semantic search is not set up yet. Showing exact-words matches.")).toBeVisible({ timeout: 20000 });
  await expect(page.getByText(/Ghee ka rate kal se badhega/)).toBeVisible();
  await expect(page.getByText(/Ghee Shakkar Traders\s*-\s*.*Nov/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Open the inbox" })).toBeVisible();
});
