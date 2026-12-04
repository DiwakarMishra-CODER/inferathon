import "dotenv/config";
import { getDb } from "@/lib/shared/db";

async function main() {
  const db = getDb();
  const count = await db.store.count();
  if (count === 0) {
    console.log("Database empty: seeding demo shop (Chashni Sweets)...");
    const { resetAllStores } = await import("@/lib/demo");
    await resetAllStores();
  } else {
    console.log(`Database has ${count} store(s); skipping seed.`);
  }
  await db.$disconnect();
}

main().catch(async (error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});