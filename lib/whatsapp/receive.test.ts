import { describe, expect, it } from "vitest";
import type { InboxResult } from "@/types";
import { InboxBusyError, type InboxInput } from "@/lib/inbox";
import { SieStopped } from "@/lib/sie";
import { MediaError } from "./media";
import { receive, type ReceiveDeps } from "./receive";
import type { Arrival } from "./webhook";

const PHONE = "919800000001";
const STORE = "st_whatsapp_test";
const INBOX = "https://tmrw.example/inbox";

const base = { from: PHONE, phoneNumberId: "106540352242922" };
const text = (body: string, id = "wamid.T1"): Arrival => ({ ...base, id, type: "text", kind: "TEXT", text: body, media: null });
const voice: Arrival = { ...base, id: "wamid.V1", type: "audio", kind: "VOICE", text: null, media: { id: "media-voice", mimeType: "audio/ogg; codecs=opus" } };
const photo: Arrival = { ...base, id: "wamid.P1", type: "image", kind: "PHOTO", text: "Dec bill", media: { id: "media-photo", mimeType: "image/jpeg" } };

const reading = {
  changeId: `${STORE}_chg_1`,
  status: "CHECKS_PASSED",
  original: "doodh ka bill 62k",
  questions: [],
  proposal: { title: "Doodhwala Dairy: ₹62,000 on Thu 10 Dec" },
  impact: { date: "2026-12-10", beforeState: "short", beforeShortCents: 700_000, afterState: "short", afterShortCents: 900_000 },
} as unknown as InboxResult;

/** In-memory stand-ins for the database, Meta and the agent, recording what each was asked. */
function stand(options: { linked?: boolean; code?: string; ready?: boolean; read?: (storeId: string, input: InboxInput) => Promise<InboxResult>; download?: ReceiveDeps["download"] } = {}) {
  const links = new Map<string, { storeId: string; playsAs: string }>();
  if (options.linked !== false) links.set(`key:${PHONE}`, { storeId: STORE, playsAs: "Doodhwala Dairy" });
  const rows = new Map<string, Record<string, unknown>>();
  const reads: { storeId: string; input: InboxInput }[] = [];
  const downloads: string[] = [];
  const replies: string[] = [];
  const seen: string[] = [];
  const codesTried: string[] = [];
  const deps: ReceiveDeps = {
    phoneKey: (from) => `key:${from}`,
    useCode: async (code, key) => {
      codesTried.push(code);
      if (code !== options.code) return null;
      const link = { storeId: STORE, playsAs: "Doodhwala Dairy" };
      links.set(key, link);
      return link;
    },
    findLink: async (key) => links.get(key) ?? null,
    start: async (row) => {
      if (rows.has(row.id)) return false;
      rows.set(row.id, { ...row, status: "READING" });
      return true;
    },
    finish: async (id, update) => void rows.set(id, { ...rows.get(id), ...update }),
    download:
      options.download ??
      (async (mediaId) => {
        downloads.push(mediaId);
        return { bytes: new Uint8Array([7, 7, 7]), mimeType: "application/octet-stream" };
      }),
    ready: () => options.ready ?? true,
    read:
      options.read ??
      (async (storeId, input) => {
        reads.push({ storeId, input });
        return reading;
      }),
    seen: async (a) => void seen.push(a.id),
    reply: async (_a, body) => void replies.push(body),
    inboxUrl: INBOX,
  };
  return { deps, links, rows, reads, downloads, replies, seen, codesTried };
}

describe("receive: linking", () => {
  it("links a phone with its code, says so, and doesn't read the code as a message", async () => {
    const s = stand({ linked: false, code: "K7Q2MP" });
    expect(await receive(text("tmrw k7q2mp"), s.deps)).toBe("linked");
    expect(s.links.get(`key:${PHONE}`)).toEqual({ storeId: STORE, playsAs: "Doodhwala Dairy" });
    expect(s.replies).toEqual(["Linked. What you send to this number now goes to your copy of tmrw, read as Doodhwala Dairy. Send a text, a voice note or a bill photo."]);
    expect(s.rows.size).toBe(0);
    expect(s.reads).toHaveLength(0);
  });

  it("links even when the phone's keyboard changed the message", async () => {
    const s = stand({ linked: false, code: "K7Q2MP" });
    expect(await receive(text("Tomorrow K7Q2MP 🙏"), s.deps)).toBe("linked");
    const bare = stand({ linked: false, code: "K7Q2MP" });
    expect(await receive(text("k7q2mp"), bare.deps)).toBe("linked");
  });

  it("answers a wrong code only when the message clearly meant one", async () => {
    const s = stand({ linked: false, code: "K7Q2MP" });
    expect(await receive(text("tmrw ABCDEF"), s.deps)).toBe("unknown-code");
    expect(s.replies).toEqual([`That code didn't work: it may be old or mistyped. Get a new one on tmrw's Inbox page: ${INBOX}`]);
    // A stranger's six-letter word is tried as a code, then ignored without a word.
    const stranger = stand({ linked: false, code: "K7Q2MP" });
    expect(await receive(text("THANKS"), stranger.deps)).toBe("not-linked");
    expect(stranger.codesTried).toEqual(["THANKS"]);
    expect(stranger.replies).toEqual([]);
  });

  it("ignores a phone that isn't linked: nothing saved, no model called, no reply", async () => {
    const s = stand({ linked: false });
    expect(await receive(text("doodh ka bill 62k ho gaya"), s.deps)).toBe("not-linked");
    expect(await receive(photo, s.deps)).toBe("not-linked");
    expect(s.rows.size).toBe(0);
    expect(s.reads).toHaveLength(0);
    expect(s.replies).toEqual([]);
    expect(s.seen).toEqual([]);
  });

  it("reads a linked phone's short message, never taking it for a code", async () => {
    const s = stand({ code: "THANKS" });
    expect(await receive(text("THANKS"), s.deps)).toBe("read");
    expect(s.codesTried).toEqual([]);
  });
});

describe("receive: reading", () => {
  it("reads a linked phone's text as the contact it plays, saves it, shows blue ticks and replies", async () => {
    const s = stand();
    expect(await receive(text("  Lakshmi ji doodh ka bill 62k ho gaya hai  "), s.deps)).toBe("read");
    expect(s.reads).toEqual([{ storeId: STORE, input: { sender: "Doodhwala Dairy", text: "Lakshmi ji doodh ka bill 62k ho gaya hai" } }]);
    expect(s.rows.get("wamid.T1")).toMatchObject({ storeId: STORE, kind: "TEXT", playsAs: "Doodhwala Dairy", status: "READ", result: reading, changeId: `${STORE}_chg_1` });
    expect(s.seen).toEqual(["wamid.T1"]);
    expect(s.replies).toEqual([
      ["tmrw read it. Doodhwala Dairy: ₹62,000 on Thu 10 Dec.", "Thu 10 Dec: ₹7,000 short now, ₹9,000 short with this.", `Keep or discard it on tmrw. Nothing changes until you do: ${INBOX}`].join("\n"),
    ]);
  });

  it("reads a message Meta sends twice only once, and replies once", async () => {
    const s = stand();
    await receive(text("doodh ka bill 62k"), s.deps);
    expect(await receive(text("doodh ka bill 62k"), s.deps)).toBe("duplicate");
    expect(s.reads).toHaveLength(1);
    expect(s.replies).toHaveLength(1);
  });

  it("downloads a voice note and hands it to Whisper as Ogg, by WhatsApp's own type", async () => {
    const s = stand();
    expect(await receive(voice, s.deps)).toBe("read");
    expect(s.downloads).toEqual(["media-voice"]);
    expect(s.reads[0]!.input).toEqual({ sender: "Doodhwala Dairy", text: undefined, audio: { data: new Uint8Array([7, 7, 7]), format: "ogg" } });
  });

  it("reads a photo with its caption", async () => {
    const s = stand();
    expect(await receive(photo, s.deps)).toBe("read");
    expect(s.reads[0]!.input).toEqual({ sender: "Doodhwala Dairy", text: "Dec bill", image: new Uint8Array([7, 7, 7]) });
  });

  it("cuts a very long text to what the inbox reads", async () => {
    const s = stand();
    await receive(text("a".repeat(5_000)), s.deps);
    expect((s.reads[0]!.input.text ?? "").length).toBe(1_500);
  });

  it("saves a sticker or a PDF as skipped, and says what to send instead", async () => {
    const s = stand();
    expect(await receive({ ...base, id: "wamid.D1", type: "document", kind: "OTHER", text: null, media: null }, s.deps)).toBe("skipped");
    expect(s.rows.get("wamid.D1")).toMatchObject({ status: "SKIPPED", note: "A document: send a bill as a photo, and tmrw reads it." });
    expect(s.replies).toEqual(["A document: send a bill as a photo, and tmrw reads it."]);
    expect(s.reads).toHaveLength(0);
  });

  it("says why when it can't read: no SIE key, a busy inbox, SIE down, a bad file", async () => {
    const off = stand({ ready: false });
    expect(await receive(text("doodh ka bill 62k"), off.deps)).toBe("failed");
    expect(off.rows.get("wamid.T1")).toMatchObject({ status: "FAILED", note: "The reading models aren't set up on this copy of tmrw (no SIE key)." });
    expect(off.replies).toEqual(["tmrw couldn't read that. The reading models aren't set up on this copy of tmrw (no SIE key)."]);

    const busy = stand({ read: async () => Promise.reject(new InboxBusyError("You've sent a lot of messages in a few minutes. Try again in a little while.")) });
    await receive(text("doodh ka bill 62k"), busy.deps);
    expect(busy.rows.get("wamid.T1")).toMatchObject({ status: "FAILED", note: "You've sent a lot of messages in a few minutes. Try again in a little while." });

    const down = stand({ read: async () => Promise.reject(new SieStopped("402 out of credit")) });
    await receive(text("doodh ka bill 62k"), down.deps);
    expect(down.rows.get("wamid.T1")).toMatchObject({ status: "FAILED", note: "The reading models are unavailable right now. Nothing was changed." });

    const big = stand({ download: async () => Promise.reject(new MediaError("The file is over 4 MB.")) });
    await receive(photo, big.deps);
    expect(big.rows.get("wamid.P1")).toMatchObject({ status: "FAILED", note: "The file is over 4 MB." });
    expect(big.replies).toEqual(["tmrw couldn't read that. The file is over 4 MB."]);

    const amr = stand();
    await receive({ ...voice, media: { id: "m", mimeType: "audio/amr" } }, amr.deps);
    expect(amr.rows.get("wamid.V1")).toMatchObject({ status: "FAILED", note: "tmrw can't read this kind of audio. Send a voice note." });
    expect(amr.reads).toHaveLength(0);
  });
});
