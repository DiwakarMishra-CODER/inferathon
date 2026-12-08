import { expect, test } from "@playwright/test";

/**
 * Supplier-ask (B5) REAL backend verification: /recovery -> /approvals.
 *
 * No route is intercepted or fulfilled. The draft is created by the real
 * POST /api/recovery/supplier-ask (proposeSupplierExtension -> Margin Guard),
 * shown by SupplierAsk.tsx on /recovery, then approved on the real /approvals
 * page (DecisionsViews + the decideEscalation server action). The draft text
 * asserted below is read back from the real route response (waitForResponse
 * only observes it; it never fulfils or alters the request).
 *
 * Provider boundary, honestly: drafting may call live SIE/Gemini models when
 * keys are present in the SERVER environment, and falls back to a checked
 * template when AI is off, fails, or writes text the checks reject
 * (lib/ai/supplier.ts draftSupplierExtension). Either way the route, the
 * Guard, persistence and both pages are real. Approval then executes through
 * checkOutgoing (AGENTS section 3.9): only a "Safe" verdict from SIE's guard
 * model sends anything.
 *
 * So the approval outcome branches on the TEST process environment, exactly
 * as specified for this spec: with SIE_API_KEY or SIE_BASE_URL set here, the
 * simulated-outbox EXECUTED outcome is expected; without either, the
 * fail-closed EXECUTION_FAILED outcome ("Approved, but it didn't go
 * through") is asserted — never skipped. The branch taken is recorded in
 * test.info().annotations.
 *
 * Note on the Approvals draft assertion: B5 promises the owner approves the
 * exact drafted text in Approvals. DecisionsViews currently renders the
 * proposal's target, type, amount and headline reason but not draftText
 * (only the unused InboxList does), so that one step is expected to fail
 * until DecisionsViews shows the text — see the QA-WAVE report. It is kept
 * as an assertion on purpose rather than weakened to match the gap.
 */

interface SupplierAskResponseBody {
  receipt?: {
    proposal?: {
      type?: unknown;
      draftText?: unknown;
      target?: { label?: unknown };
    };
  };
}

test("supplier-ask drafts a Guard-checked message asking for more time, then approval executes or fails closed by SIE env", async ({ page }) => {
  // /recovery's server-side planner took ~105s to render on first hit in the
  // local dev+DB environment (observed 2026-12-06), and drafting may call live
  // models when keyed. The default 120s test timeout is too small; 300s like
  // the other live-bound specs (person3-chatimport.spec.ts).
  test.setTimeout(300_000);

  const sieConfigured = Boolean((process.env.SIE_API_KEY ?? "").trim() || (process.env.SIE_BASE_URL ?? "").trim());

  let draftText = "";
  let payeeLabel = "";
  let supplierAskSettled = false;
  const supplierAskResponse = page
    .waitForResponse(
      (response) => response.url().includes("/api/recovery/supplier-ask") && response.request().method() === "POST",
      { timeout: 180_000 },
    )
    .then(async (response) => {
      expect(response.status()).toBe(200);
      const body = (await response.json()) as SupplierAskResponseBody;
      expect(body.receipt?.proposal?.type).toBe("ASK_SUPPLIER");
      expect(typeof body.receipt?.proposal?.draftText).toBe("string");
      draftText = body.receipt!.proposal!.draftText as string;
      expect(draftText.trim()).not.toBe("");
      expect(typeof body.receipt?.proposal?.target?.label).toBe("string");
      payeeLabel = body.receipt!.proposal!.target!.label as string;
      supplierAskSettled = true;
    });

  await page.goto("/recovery", { waitUntil: "domcontentloaded", timeout: 180000 });
  await expect(page.getByRole("heading", { name: "Recovery plan" })).toBeVisible({ timeout: 60000 });

  // The milk supplier-ask control must be there on the seeded demo data:
  // SupplierAsk's root box ("{payee} - ₹... - ask to pay on {day} instead")
  // for Doodhwala Dairy, with its language select (default Hinglish, left as
  // the component defaults it) and draft button. Hard fail if absent — this
  // spec never skips.
  const milkAsk = page.locator("div.rounded-xl.bg-slate-50", { hasText: "Doodhwala Dairy" }).first();
  await expect(milkAsk).toBeVisible({ timeout: 60000 });
  const draftButton = milkAsk.getByRole("button", { name: "Draft a message asking for more time" });
  await expect(draftButton).toBeVisible({ timeout: 60000 });

  // /recovery renders server-side first; a click that lands before React
  // hydrates the SupplierAsk button is inert (observed in this environment:
  // SSR took ~105s, and the first click produced no request and no error).
  // Click again until the real route answers; once a draft is set the
  // component disables its own button, and the settled flag stops the loop
  // before any duplicate click can matter.
  for (let attempt = 0; attempt < 20 && !supplierAskSettled; attempt++) {
    // While a draft is in flight the button reads "Drafting" and is disabled,
    // so only click when the draft button is actually there to click.
    const canClick =
      (await draftButton.isVisible().catch(() => false)) && (await draftButton.isEnabled().catch(() => false));
    if (canClick) await draftButton.click({ timeout: 10000 }).catch(() => undefined);
    await page.waitForTimeout(500);
  }
  await supplierAskResponse;

  // Real success UI from SupplierAsk.tsx: the exact drafted text, and the
  // simulated/waiting note. No error alert in the ask box.
  await expect(milkAsk.getByText(draftText)).toBeVisible({ timeout: 20000 });
  await expect(milkAsk.getByText(/nothing is sent until you approve it/)).toBeVisible();
  await expect(milkAsk.getByText(/no payment date has moved/)).toBeVisible();
  await expect(milkAsk.getByRole("alert")).toHaveCount(0);

  // The Guard always escalates ASK_SUPPLIER (rule 8), so the proposal waits
  // in Approvals. Find its card by type + payee, expect the exact draft text
  // the owner is being asked to approve, then approve that card only.
  await page.goto("/approvals");
  await expect(page.getByRole("heading", { name: "Decisions & Approvals" })).toBeVisible({ timeout: 60000 });
  const askCard = page
    .locator("div.rounded-2xl.bg-white", { hasText: "ASK SUPPLIER" })
    .filter({ hasText: payeeLabel })
    .first();
  await expect(askCard).toBeVisible({ timeout: 60000 });
  await expect(askCard.getByText("Asking a supplier always needs your OK.")).toBeVisible();
  await expect(askCard.getByText(draftText)).toBeVisible();
  await askCard.getByRole("button", { name: "Approve", exact: true }).click();

  test.info().annotations.push({
    type: "supplier-ask-outcome-branch",
    description: sieConfigured
      ? "SIE configured in test process env (SIE_API_KEY/SIE_BASE_URL): expecting EXECUTED simulated-outbox outcome"
      : "SIE not configured in test process env: expecting fail-closed EXECUTION_FAILED outcome (AGENTS section 3.9)",
  });

  // The decided card leaves Pending on revalidation, so the transient outcome
  // banner is not durable enough to assert. Assert recorded state instead:
  // the card is gone from Pending, and the outcome is visible where it is kept.
  await expect(askCard).toBeHidden({ timeout: 120000 });

  if (sieConfigured) {
    // Executed: the exact approved text sits in the simulated outbox
    // ("Sent reminders" tab), labelled Simulated, byte-identical to the draft.
    await page.getByRole("button", { name: /Sent reminders/ }).click();
    await expect(page.getByText(draftText)).toBeVisible({ timeout: 60000 });
    await expect(page.getByText("Simulated", { exact: true }).first()).toBeVisible();
  } else {
    // No SIE in the server env either (the dev server inherits this process
    // env), so checkOutgoing fails closed: nothing reaches the outbox, and
    // the decided item is recorded in History instead of Pending.
    await page.getByRole("button", { name: /^History/ }).click();
    await expect(page.getByText(payeeLabel).first()).toBeVisible({ timeout: 60000 });
    await page.getByRole("button", { name: /Sent reminders/ }).click();
    await expect(page.getByText(draftText)).toBeHidden({ timeout: 60000 });
  }
});
