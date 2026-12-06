import { describe, expect, it } from "vitest";
import manifest from "@/app/manifest";
import { POST } from "./route";

function request(form: FormData): Request {
  return new Request("http://localhost/share", { method: "POST", body: form });
}

describe("WhatsApp share target", () => {
  it("advertises a POST share target for message text, photos and voice notes", () => {
    expect(manifest().share_target).toEqual({
      action: "/share",
      method: "POST",
      enctype: "multipart/form-data",
      params: {
        title: "title",
        text: "text",
        url: "url",
        files: { name: "files", accept: ["image/*", "audio/*"] },
      },
    });
  });

  it("stages shared text and a link for the inbox without processing it", async () => {
    const form = new FormData();
    form.set("title", "Doodhwala Dairy");
    form.set("text", "Kal tak bhej dena");
    form.set("url", "https://example.test/message");

    const response = await POST(request(form));
    const html = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(html).toContain("sessionStorage.setItem");
    expect(html).toContain('"text":"Doodhwala Dairy\\nKal tak bhej dena\\nhttps://example.test/message"');
    expect(html).toContain('location.replace("/inbox")');
  });

  it("stages a WhatsApp audio file with its original name and a supported media type", async () => {
    const form = new FormData();
    form.append("files", new File(["voice"], "note.opus", { type: "application/octet-stream" }));

    const response = await POST(request(form));
    const html = await response.text();

    expect(response.status).toBe(200);
    expect(html).toContain('"audio":{"name":"note.opus","dataUrl":"data:audio/ogg;base64,dm9pY2U="}');
  });

  it("stages a shared photo with its original media type", async () => {
    const form = new FormData();
    form.append("files", new File(["photo"], "bill.jpg", { type: "image/jpeg" }));

    const response = await POST(request(form));
    const html = await response.text();

    expect(response.status).toBe(200);
    expect(html).toContain('"image":{"name":"bill.jpg","dataUrl":"data:image/jpeg;base64,cGhvdG8="}');
  });

  it("does not embed shared text as executable HTML", async () => {
    const form = new FormData();
    form.set("text", "</script><script>window.pwned=true</script>");

    const response = await POST(request(form));
    const html = await response.text();

    expect(response.status).toBe(200);
    expect(html).not.toContain("</script><script>window.pwned=true");
    expect(html).toContain("\\u003c/script\\u003e");
  });

  it("rejects unsupported, multiple and oversized files", async () => {
    const unsupported = new FormData();
    unsupported.append("files", new File(["pdf"], "bill.pdf", { type: "application/pdf" }));
    expect((await POST(request(unsupported))).status).toBe(400);

    const multiple = new FormData();
    multiple.append("files", new File(["a"], "one.jpg", { type: "image/jpeg" }));
    multiple.append("files", new File(["b"], "two.jpg", { type: "image/jpeg" }));
    expect((await POST(request(multiple))).status).toBe(400);

    const oversized = new FormData();
    oversized.append("files", new File([new Uint8Array(4 * 1024 * 1024 + 1)], "large.jpg", { type: "image/jpeg" }));
    expect((await POST(request(oversized))).status).toBe(400);
  });
});
