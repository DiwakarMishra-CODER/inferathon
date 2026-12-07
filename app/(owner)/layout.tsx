import { after } from "next/server";
import { AppShell } from "@/components/app/AppShell";
import { agentsHaveRun, runAgents } from "./agents";
import { getCurrentUser } from "@/lib/auth";
import { ensureStore, getVisitorStoreId } from "@/lib/demo";
import { getStoreSettings } from "@/lib/store";
import { today } from "@/lib/shared/clock";

/** Every owner page: makes sure this visitor's store exists, reads real settings, then draws the shell. */
export default async function OwnerLayout({ children }: { children: React.ReactNode }) {
  const storeId = await getVisitorStoreId();
  const user = await getCurrentUser();
  let storeName = "Chashni Sweets";
  let isDemo = true;
  // The visitor's own demo day: "Next day" on /demo moves it, so the banner and sidebar must follow it.
  let day = today();

  try {
    const copy = await ensureStore(storeId);
    const settings = await getStoreSettings(storeId);
    storeName = settings.name;
    isDemo = settings.isDemo ?? (settings.name === "Chashni Sweets");
    day = await today(storeId);

    // Once the page is sent, let the reminder helper and the risk check do their round, so Approvals is ready.
    if (copy !== null && !agentsHaveRun(storeId)) after(() => runAgents(storeId));
  } catch (error) {
    // The pages still render from the module stubs; /demo and /api/health show the database problem.
    console.error(`[demo] could not prepare store ${storeId}:`, error instanceof Error ? error.message : error);
  }

  return (
    <AppShell
      today={day}
      storeName={storeName}
      isDemo={isDemo}
      user={user ? { email: user.email, name: user.name } : null}
    >
      {children}
    </AppShell>
  );
}
