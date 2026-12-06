/**
 * Downloads a photo or voice note that reached the shop's WhatsApp number. Meta's webhook carries only a media id:
 * the Graph API turns it into a short-lived URL, and a second call, with the same access token, fetches the bytes.
 * The token is only ever sent to Meta's own hosts.
 */

export const GRAPH_VERSION = "v26.0";
const GRAPH = `https://graph.facebook.com/${GRAPH_VERSION}`;
/** The same limit as a forwarded file on /inbox. */
export const MAX_MEDIA_BYTES = 4 * 1024 * 1024;
const MEDIA_HOSTS = [/(^|\.)fbsbx\.com$/, /(^|\.)facebook\.com$/, /(^|\.)fbcdn\.net$/, /(^|\.)whatsapp\.net$/];

export class MediaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MediaError";
  }
}

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/** The bytes of one media item, and what WhatsApp says it is ("audio/ogg; codecs=opus", "image/jpeg"). */
export async function downloadMedia(mediaId: string, accessToken: string, fetchImpl: Fetch = fetch): Promise<{ bytes: Uint8Array; mimeType: string }> {
  const auth = { authorization: `Bearer ${accessToken}` };
  const metaRes = await fetchImpl(`${GRAPH}/${encodeURIComponent(mediaId)}`, { headers: auth, signal: AbortSignal.timeout(10_000) });
  if (!metaRes.ok) throw new MediaError(`WhatsApp didn't share the file (HTTP ${metaRes.status}).`);
  const info = (await metaRes.json().catch(() => null)) as { url?: unknown; mime_type?: unknown; file_size?: unknown } | null;
  if (typeof info?.url !== "string") throw new MediaError("WhatsApp didn't share the file.");
  if (typeof info.file_size === "number" && info.file_size > MAX_MEDIA_BYTES) throw new MediaError("The file is over 4 MB.");
  let url: URL;
  try {
    url = new URL(info.url);
  } catch {
    throw new MediaError("WhatsApp gave a file address tmrw can't use.");
  }
  if (url.protocol !== "https:" || !MEDIA_HOSTS.some((h) => h.test(url.hostname))) throw new MediaError("WhatsApp gave a file address tmrw can't use.");

  const fileRes = await fetchImpl(url.toString(), { headers: auth, signal: AbortSignal.timeout(20_000) });
  if (!fileRes.ok) throw new MediaError(`Couldn't download the file (HTTP ${fileRes.status}).`);
  if (Number(fileRes.headers.get("content-length")) > MAX_MEDIA_BYTES) throw new MediaError("The file is over 4 MB.");
  const bytes = new Uint8Array(await fileRes.arrayBuffer());
  if (bytes.byteLength > MAX_MEDIA_BYTES) throw new MediaError("The file is over 4 MB.");
  if (bytes.byteLength === 0) throw new MediaError("The file was empty.");
  const mimeType = typeof info.mime_type === "string" ? info.mime_type : (fileRes.headers.get("content-type") ?? "");
  return { bytes, mimeType };
}

/** The audio format SIE's Whisper is told: WhatsApp voice notes are Ogg Opus. Null for a format it can't read. */
export function audioFormat(mimeType: string): string | null {
  const type = mimeType.split(";")[0]!.trim().toLowerCase();
  const formats: Record<string, string> = {
    "audio/ogg": "ogg",
    "audio/opus": "ogg",
    "audio/mpeg": "mp3",
    "audio/mp4": "m4a",
    "audio/x-m4a": "m4a",
    "audio/aac": "aac",
    "audio/wav": "wav",
    "audio/x-wav": "wav",
    "audio/webm": "webm",
    "audio/flac": "flac",
  };
  return formats[type] ?? null;
}

/** Photos the OCR model reads. */
export function isReadableImage(mimeType: string): boolean {
  return /^image\/(?:jpeg|png|webp)$/i.test(mimeType.split(";")[0]!.trim());
}
