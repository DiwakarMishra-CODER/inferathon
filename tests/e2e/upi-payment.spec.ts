import { expect, test } from "@playwright/test";

/**
 * A customer pays by (simulated) UPI on the shop page: the order gets a payment link, the pay page stands in for the
 * customer's UPI app, and pressing Pay sends the signed callback that marks the order paid, with a 12-digit UTR and
 * no fee. Needs a database (the demo shop is created on the first visit).
 */
test("a customer pays an order by UPI", async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto("/store");
  await expect(page.getByRole("heading", { level: 1, name: "Chashni Sweets" })).toBeVisible();
  await page.getByRole("button", { name: "Pay by UPI" }).first().click();

  await page.waitForURL(/\/store\/pay\/SIM-UPI-/);
  await expect(page.getByText("Simulated UPI payment.")).toBeVisible({ timeout: 60000 });
  await expect(page.getByText("chashni.sweets@sim")).toBeVisible();

  // A failed try takes nothing and leaves the link open.
  await page.getByRole("button", { name: "Try a payment that fails" }).click();
  await expect(page.getByText("The last try didn't go through. Nothing was taken.")).toBeVisible();

  await page.getByRole("button", { name: /^Pay ₹/ }).click();
  await page.waitForURL(/\/store\/paid\?order=/);
  await expect(page.getByRole("heading", { name: "Paid. Dhanyavaad." })).toBeVisible();
  await expect(page.getByText("₹0.00")).toBeVisible();
  await expect(page.getByText(/UTR \d{12}/)).toBeVisible();
});

test("a customer can pay part of an order", async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto("/store");
  await expect(page.getByRole("heading", { level: 1, name: "Chashni Sweets" })).toBeVisible();
  await page.getByRole("button", { name: "Pay by UPI" }).first().click();

  await page.waitForURL(/\/store\/pay\/SIM-UPI-/);
  await page.getByLabel("Amount received, in rupees").fill("1");
  await page.getByRole("button", { name: "Record a part payment" }).click();
  await page.waitForURL(/\/store\/paid\?order=/);
  await expect(page.getByRole("heading", { name: "Part payment received." })).toBeVisible();
  await expect(page.getByText("Still owed")).toBeVisible();
  await expect(page.getByText("₹1.00").first()).toBeVisible();
});
