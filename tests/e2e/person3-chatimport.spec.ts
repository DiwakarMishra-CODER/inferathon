import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

/**
 * Person3 (B10) WhatsApp chat import on /inbox, via the REAL dev server and
 * the REAL POST /api/chatimport (no route interception).
 *
 * Fixtures (tests/fixtures/): both are the same synthetic Chashni Sweets
 * story - 12 messages each, participants Shubh Vivah Caterers, Lakshmi,
 * Doodhwala Dairy, Rakesh Gupta; 1 system line, 1 <Media omitted>, 2
 * multiline messages, smalltalk, a "mahine ke end tak" promise, a revised
 * promise, a partial-payment claim and a duplicate-UTR claim (UTR
 * 40000001001 = simulated UTR of seed order #1001, lib/demo/seed.ts upiRefs).
 *
 * No SIE_API_KEY exists in this environment, so the per-message inbox reads
 * cannot succeed live: depending on how the SIE SDK classifies the missing
 * key, processChatImport either surfaces per-message errors ("Messages that
 * could not be read") or saves QUESTION results. Either way: nothing is
 * kept/applied from an import, storage and dedupe are real, and indexing
 * stays 0. The assertions below accept both failure shapes and say so.
 *
 * The last step of the Android test is the key integration proof available
 * without SIE: after a real import, /search finds the imported text by
 * keyword fallback (verified on the integrated tree, 7 Dec).
 */

const ANDROID = path.resolve("tests/fixtures/chat-android.txt");
const IPHONE = path.resolve("tests/fixtures/chat-iphone.txt");

/** The <dd> value next to a preview/result <dt> label, e.g. "Messages stored" -> "12". */
function stat(page: Page, label: string) {
  return page.locator(`xpath=//dt[normalize-space()="${label}"]/following-sibling::dd[1]`);
}

async function gotoChatImport(page: Page): Promise<void> {
  const response = await page.goto("/inbox");
  expect(response?.status()).toBe(200);
  await expect(page.getByRole("heading", { name: "Import a WhatsApp chat", exact: true })).toBeVisible({ timeout: 60000 });
}

/** Mark the shop owner participant as self; contacts with exact names are pre-mapped by the UI. */
async function mapSelf(page: Page): Promise<void> {
  await page.getByLabel("Lakshmi", { exact: true }).selectOption({ label: "This is me / my shop" });
}

async function uploadAndPreview(page: Page, file: string): Promise<void> {
  await page.getByLabel(/WhatsApp export file/).setInputFiles(file);
  await expect(page.getByText(new RegExp(`Chosen: .*${path.basename(file)}`))).toBeVisible({ timeout: 20000 });
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  await expect(page.getByRole("heading", { name: "What is in this file" })).toBeVisible({ timeout: 30000 });
  await expect(stat(page, "Messages")).toHaveText("12");
  // Participants, first-seen order, flattened list under "People in this chat".
  for (const name of ["Shubh Vivah Caterers", "Lakshmi", "Doodhwala Dairy", "Rakesh Gupta"]) {
    // Scope to the participants list: the same names also appear as hidden
    // <option> elements in the contact-mapping selects below.
    await expect(page.locator("li", { hasText: new RegExp(`^${name}$`) })).toBeVisible();
  }
  await expect(stat(page, "System lines")).toContainText("1 ignored");
  await expect(stat(page, "Media or deleted messages")).toContainText("1 with no readable text");
}

test("Android import: preview, process, duplicate re-import, then search finds the imported text", async ({ page }) => {
  // 7 SIE-bound reads have no key here; allow for slow SDK classification.
  test.setTimeout(300_000);
  await gotoChatImport(page);
  await uploadAndPreview(page, ANDROID);

  // 21/11 and 28/11 headers make DMY certain: no ambiguity prompt, Day first shown.
  await expect(stat(page, "Date format")).toContainText("Day first (DD/MM)");
  await expect(page.getByText("Which date order is this file?")).toBeHidden();

  await mapSelf(page);
  await page.getByRole("button", { name: "Process business messages" }).click();

  await expect(page.getByRole("heading", { name: "Import finished" })).toBeVisible({ timeout: 240000 });
  await expect(stat(page, "Messages stored")).toHaveText("12");
  await expect(stat(page, "Duplicates skipped")).toHaveText("0 already stored");
  await expect(stat(page, "Your own messages")).toHaveText("2 skipped");
  await expect(stat(page, "System lines")).toHaveText("1 skipped");
  // Without SIE nothing can be indexed for semantic search.
  await expect(stat(page, "Indexed for search")).toHaveText("0");
  // Truthful no-SIE outcome: either per-message read errors surfaced, or read
  // attempts counted with proposals waiting. Never a crash, never applied.
  const processed = Number((await stat(page, "Business messages read").innerText()).trim());
  const errorsVisible = await page.getByText("Messages that could not be read").isVisible().catch(() => false);
  const proposalsVisible = await page.getByText("Proposals waiting for you").isVisible().catch(() => false);
  expect(processed > 0 || errorsVisible || proposalsVisible).toBe(true);

  // Re-import the identical file: everything is a duplicate, nothing new is read or proposed.
  await uploadAndPreview(page, ANDROID);
  await mapSelf(page);
  await page.getByRole("button", { name: "Process business messages" }).click();
  await expect(page.getByRole("heading", { name: "Import finished" })).toBeVisible({ timeout: 240000 });
  await expect(stat(page, "Messages stored")).toHaveText("0");
  await expect(stat(page, "Duplicates skipped")).toHaveText("12 already stored");
  await expect(stat(page, "Business messages read")).toHaveText("0");
  await expect(page.getByText("Proposals waiting for you")).toBeHidden();

  // Key integration proof without SIE: keyword search over the imported evidence.
  await page.goto("/search");
  await expect(page.getByLabel("Words to look for")).toBeVisible({ timeout: 60000 });
  await page.getByLabel("Words to look for").fill("mysore pak");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(page.getByText(/40 kg mysore pak/)).toBeVisible({ timeout: 30000 });
  await expect(page.getByText(/Shubh Vivah Caterers\s*-\s*.*Nov/).first()).toBeVisible();
});

test("iPhone import: ambiguous dates must be confirmed Day-first before processing", async ({ page }) => {
  test.setTimeout(300_000);
  await gotoChatImport(page);
  await uploadAndPreview(page, IPHONE);

  // Every fixture date fits both DMY and MDY (all components <= 12).
  await expect(page.getByText("Which date order is this file? Choose one to look again.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Process business messages" })).toBeDisabled();

  // click(), not check(): choosing re-reads the file at once, and the question (with this radio) goes away once
  // the order is known, so there may be no radio left to confirm as checked. The lines below check the outcome.
  await page.locator("#chatimport-dmy").click();
  // Re-preview with Day-first: ambiguity resolved, processing unlocked. DMY
  // range for 01/11/26 .. 11/11/26 headers.
  await expect.poll(async () => stat(page, "Dates in the file").innerText(), { timeout: 30000 }).toMatch(/Nov/);
  await expect(page.getByText("Which date order is this file?")).toBeHidden();
  await expect(page.getByRole("button", { name: "Process business messages" })).toBeEnabled();

  await mapSelf(page);
  await page.getByRole("button", { name: "Process business messages" }).click();
  await expect(page.getByRole("heading", { name: "Import finished" })).toBeVisible({ timeout: 240000 });
  await expect(stat(page, "Messages stored")).toHaveText("12");
  await expect(stat(page, "Duplicates skipped")).toHaveText("0 already stored");
  await expect(stat(page, "Your own messages")).toHaveText("2 skipped");
  await expect(stat(page, "System lines")).toHaveText("1 skipped");
  await expect(stat(page, "Indexed for search")).toHaveText("0");
});
