import { expect, test } from "@playwright/test";


test("home renders", async ({ page }) => {
  const response = await page.goto("/");
  expect(response?.status()).toBe(200);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 60000 });
});

test("today renders a forecast", async ({ page }) => {
  const response = await page.goto("/today");
  expect(response?.status()).toBe(200);
  await expect(page.getByText("Available Cash Today")).toBeVisible({ timeout: 60000 });
});

test("search messages renders, and shows results from the search route when SIE is set up (B11)", async ({ page }) => {
  await page.route("**/api/search", (route) =>
    route.fulfill({
      json: {
        query: "ghee rate",
        ambiguous: false,
        models: { embedding: "Qwen/Qwen3-Embedding-0.6B", reranker: "Qwen/Qwen3-Reranker-0.6B" },
        hits: [{ id: "e1", text: "Ghee ka rate agle mahine se ₹20 kilo badhega", score: 0.91, strength: "Strong", from: "Ghee Shakkar Traders" }],
      },
    }),
  );
  const response = await page.goto("/search");
  expect(response?.status()).toBe(200);
  await expect(page.getByRole("heading", { name: "What did they say about it?" })).toBeVisible({ timeout: 60000 });
  const box = page.getByLabel("Your question");
  if (!(await box.isVisible())) {
    await expect(page.getByText("Search isn't set up yet")).toBeVisible();
    return;
  }
  await box.fill("ghee rate");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(page.getByText("Ghee ka rate agle mahine se ₹20 kilo badhega")).toBeVisible();
  await expect(page.getByText("Strong match")).toBeVisible();
  await expect(page.getByText("Ghee Shakkar Traders")).toBeVisible();
});

test("a WhatsApp share is staged in the inbox for the owner to review", async ({ page }) => {
  await page.goto("/inbox");
  await page.evaluate(() => {
    const form = document.createElement("form");
    form.method = "POST";
    form.action = "/share";
    form.enctype = "multipart/form-data";
    for (const [name, value] of [
      ["title", "Doodhwala Dairy"],
      ["text", "Kal tak bhej dena"],
    ]) {
      const input = document.createElement("input");
      input.name = name;
      input.value = value;
      form.append(input);
    }
    const input = document.createElement("input");
    input.type = "file";
    input.name = "files";
    const files = new DataTransfer();
    files.items.add(new File(["voice"], "voice.opus", { type: "audio/ogg" }));
    input.files = files.files;
    form.append(input);
    document.body.append(form);
    form.requestSubmit();
  });

  await expect(page).toHaveURL(/\/inbox$/, { timeout: 10000 });
  await expect(page.getByRole("status").filter({ hasText: "Shared from WhatsApp" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Message" })).toHaveValue("Doodhwala Dairy\nKal tak bhej dena");
  await expect(page.getByLabel("Sender's name")).toBeVisible();
  await expect(page.getByText("voice.opus")).toBeVisible();
  await expect(page.getByRole("button", { name: "Read it" })).toBeVisible();
});

for (const path of ["/dues", "/approvals", "/ask", "/dashboard", "/settings", "/demo", "/store"] as const) {
  test(`${path} renders`, async ({ page }) => {
    const response = await page.goto(path);
    expect(response?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 60000 });
  });
}

test("each visitor gets their own store id", async ({ browser }) => {
  test.setTimeout(60000);
  const a = await browser.newContext();
  const b = await browser.newContext();
  const pa = await a.newPage();
  const pb = await b.newPage();
  await pa.goto("/", { waitUntil: "domcontentloaded" });
  await pb.goto("/", { waitUntil: "domcontentloaded" });
  const idA = (await a.cookies()).find((c) => c.name === "ns_store")?.value;
  const idB = (await b.cookies()).find((c) => c.name === "ns_store")?.value;
  expect(idA).toMatch(/^st_[a-z0-9]{12}$/);
  expect(idB).toMatch(/^st_[a-z0-9]{12}$/);
  expect(idA).not.toBe(idB);
  await a.close();
  await b.close();
});
