"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getCurrentUser, requireAuthenticatedUser } from "@/lib/auth";
import { createRealMerchantStore, getVisitorStoreId, resetStoreWith } from "@/lib/demo";
import { getDb } from "@/lib/shared/db";

const wholeRupees = (label: string, max: number) =>
  z
    .string()
    .trim()
    .transform((v) => v.replace(/[₹$,\s]|^rs\.?/gi, ""))
    .pipe(z.string().regex(/^\d+$/, `${label} needs to be a whole number of rupees, like 50000.`))
    .transform(Number)
    .pipe(z.number().max(max, `${label} can be at most ₹${max.toLocaleString("en-IN")}.`));

const onboardingSchema = z.object({
  name: z.string().trim().min(2, "Enter your store or business name.").max(50, "Keep name under 50 characters."),
  whatYouSell: z.string().trim().min(3, "Briefly describe what you sell or do.").max(200, "Keep under 200 characters."),
  openingBalanceRupees: wholeRupees("Starting cash balance", 1_00_00_00_000),
  minimumReserveRupees: wholeRupees("Minimum cash reserve", 1_00_00_000),
  timezone: z.string().trim().default("Asia/Kolkata"),
});

export interface OnboardingState {
  status: "idle" | "success" | "error";
  message: string;
  errors?: Partial<Record<"name" | "whatYouSell" | "openingBalanceRupees" | "minimumReserveRupees" | "timezone", string>>;
}

export async function submitMerchantOnboarding(
  _prev: OnboardingState,
  formData: FormData
): Promise<OnboardingState> {
  const user = await requireAuthenticatedUser();
  const storeId = user.stores[0]?.storeId ?? (await getVisitorStoreId());
  const raw = {
    name: formData.get("name")?.toString() ?? "",
    whatYouSell: formData.get("whatYouSell")?.toString() ?? "",
    openingBalanceRupees: formData.get("openingBalanceRupees")?.toString() ?? "",
    minimumReserveRupees: formData.get("minimumReserveRupees")?.toString() ?? "",
    timezone: formData.get("timezone")?.toString() ?? "Asia/Kolkata",
  };

  const parsed = onboardingSchema.safeParse(raw);
  if (!parsed.success) {
    const errors: OnboardingState["errors"] = {};
    for (const issue of parsed.error.issues) {
      const key = issue.path[0] as keyof NonNullable<OnboardingState["errors"]>;
      errors[key] = issue.message;
    }
    return { status: "error", message: "Please check the highlighted fields.", errors };
  }

  const { name, whatYouSell, openingBalanceRupees, minimumReserveRupees, timezone } = parsed.data;

  try {
    const db = getDb();
    const existing = await db.store.findUnique({ where: { id: storeId }, select: { id: true } });
    if (existing) {
      await db.store.update({
        where: { id: storeId },
        data: {
          name,
          whatYouSell,
          openingBalanceCents: openingBalanceRupees * 100,
          minimumBalanceCents: minimumReserveRupees * 100,
          tightMarginCents: Math.round(minimumReserveRupees * 50),
          timezone,
          openingBalanceSource: "USER",
          openingBalanceUpdatedAt: new Date(),
          isDemo: false,
        },
      });
      // The submitter owns this store now: without a membership row the
      // visitor-cookie path would keep serving it as a forgeable demo copy.
      await db.userStore.upsert({
        where: { userId_storeId: { userId: user.id, storeId } },
        create: { userId: user.id, storeId, role: "OWNER" },
        update: { role: "OWNER" },
      });
    } else {
      await createRealMerchantStore(storeId, {
        name,
        whatYouSell,
        openingBalanceCents: openingBalanceRupees * 100,
        minimumBalanceCents: minimumReserveRupees * 100,
        tightMarginCents: Math.round(minimumReserveRupees * 50),
        timezone,
      });
    }

    const paths = ["/today", "/dashboard", "/dues", "/approvals", "/settings", "/onboarding"];
    for (const p of paths) revalidatePath(p);

    return {
      status: "success",
      message: `Set up. ${name} keeps at least ₹${minimumReserveRupees.toLocaleString("en-IN")} in the account.`,
    };
  } catch (err) {
    console.error("[onboarding] failed to initialize merchant store:", err);
    return {
      status: "error",
      message: "Could not save merchant configuration. Please try again.",
    };
  }
}

export async function resetToDemoSimulation(): Promise<{ ok: boolean; message: string }> {
  const user = await getCurrentUser();
  if (user) {
    return {
      ok: false,
      message: "Signed-in merchant accounts cannot be overwritten with demo simulation data.",
    };
  }
  const storeId = await getVisitorStoreId();
  try {
    await resetStoreWith(getDb(), storeId);
    const paths = ["/today", "/dashboard", "/dues", "/approvals", "/settings", "/onboarding", "/demo"];
    for (const p of paths) revalidatePath(p);
    return { ok: true, message: "Restored the Chashni Sweets demo shop." };
  } catch (err) {
    console.error("[onboarding] failed to restore demo:", err);
    return { ok: false, message: "Could not reset to demo store." };
  }
}
