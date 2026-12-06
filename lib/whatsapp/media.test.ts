import { describe, expect, it } from "vitest";
import { audioFormat, downloadMedia, isReadableImage, MAX_MEDIA_BYTES, MediaError, type Fetch } from "./media";

const TOKEN = "test-access-token";

/** Meta's two answers: the media's details, then its bytes. Records what was asked, with which headers. */
function meta(details: Record<string, unknown>, file: { status?: number; bytes?: Uint8Array<ArrayBuffer>; headers?: Record<string, string> } = {}) {
  const calls: { url: string; auth: string | null }[] = [];
  const fetchImpl: Fetch = async (url, init) => {
    calls.push({ url, auth: new Headers(init?.headers).get("authorization") });
    if (url.startsWith("https://graph.facebook.com/")) return Response.json(details);
    return new Response(file.bytes ?? new Uint8Array([1, 2, 3]), { status: file.status ?? 200, headers: file.headers });
  };
  return { fetchImpl, calls };
}

describe("downloadMedia", () => {
  it("asks the Graph API for the file, then fetches it from Meta's host with the same token", async () => {
    const { fetchImpl, calls } = meta({ url: "https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=1", mime_type: "audio/ogg; codecs=opus", file_size: 3 });
    const file = await downloadMedia("media-voice", TOKEN, fetchImpl);
    expect(file).toEqual({ bytes: new Uint8Array([1, 2, 3]), mimeType: "audio/ogg; codecs=opus" });
    expect(calls).toEqual([
      { url: "https://graph.facebook.com/v26.0/media-voice", auth: `Bearer ${TOKEN}` },
      { url: "https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=1", auth: `Bearer ${TOKEN}` },
    ]);
  });

  it("never sends the token to a host that isn't Meta's", async () => {
    const { fetchImpl, calls } = meta({ url: "https://evil.example/steal", mime_type: "image/jpeg" });
    await expect(downloadMedia("m", TOKEN, fetchImpl)).rejects.toThrow(MediaError);
    expect(calls).toHaveLength(1);
    const http = meta({ url: "http://lookaside.fbsbx.com/x", mime_type: "image/jpeg" });
    await expect(downloadMedia("m", TOKEN, http.fetchImpl)).rejects.toThrow("tmrw can't use");
  });

  it("refuses a file over 4 MB, by its stated size or by what arrives", async () => {
    const big = meta({ url: "https://lookaside.fbsbx.com/x", file_size: MAX_MEDIA_BYTES + 1 });
    await expect(downloadMedia("m", TOKEN, big.fetchImpl)).rejects.toThrow("over 4 MB");
    expect(big.calls).toHaveLength(1);
    const sneaky = meta({ url: "https://lookaside.fbsbx.com/x" }, { bytes: new Uint8Array(MAX_MEDIA_BYTES + 1) });
    await expect(downloadMedia("m", TOKEN, sneaky.fetchImpl)).rejects.toThrow("over 4 MB");
  });

  it("says so when Meta refuses", async () => {
    const refused: Fetch = async () => new Response("{}", { status: 401 });
    await expect(downloadMedia("m", TOKEN, refused)).rejects.toThrow("HTTP 401");
    const gone = meta({ url: "https://lookaside.fbsbx.com/x" }, { status: 404 });
    await expect(downloadMedia("m", TOKEN, gone.fetchImpl)).rejects.toThrow("HTTP 404");
  });
});

describe("formats", () => {
  it("tells Whisper a WhatsApp voice note is Ogg", () => {
    expect(audioFormat("audio/ogg; codecs=opus")).toBe("ogg");
    expect(audioFormat("audio/mpeg")).toBe("mp3");
    expect(audioFormat("audio/amr")).toBeNull();
  });

  it("reads JPEG, PNG and WebP photos only", () => {
    expect(isReadableImage("image/jpeg")).toBe(true);
    expect(isReadableImage("image/webp")).toBe(true);
    expect(isReadableImage("image/svg+xml")).toBe(false);
  });
});
