import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/demo", () => ({ getVisitorStoreId: vi.fn() }));
vi.mock("@/lib/inbox", () => ({
  decideShortPayment: vi.fn(),
  discardChange: vi.fn(),
  keepChange: vi.fn(),
}));

const { POST } = await import("./route");

describe("POST /api/inbox/changes/[id]", () => {
  it("explains the choices for regular proposals and short payments", async () => {
    const request = new NextRequest("http://localhost/api/inbox/changes/change-1", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ decision: "APPROVE" }),
    });

    const response = await POST(request, { params: Promise.resolve({ id: "change-1" }) });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      ok: false,
      message: "Use Keep or Discard for a regular proposal. For a short payment, choose Accept deduction, Ask for the rest, or Discard.",
    });
  });
});
