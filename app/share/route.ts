import { randomBytes } from "node:crypto";

/** The same limit as /inbox, which the shared file goes on to (Vercel refuses a request over 4.5 MB). */
const MAX_FILE_BYTES = 3 * 1024 * 1024;
const MAX_FORM_OVERHEAD = 64 * 1024;
const SHARE_KEY = "tmrw:whatsapp-share";
const DATABASE_NAME = "tmrw-shares";
const DATABASE_STORE = "drafts";
const PENDING_SHARE_ID = "pending";
const IMAGE_MIME_TYPES: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  heic: "image/heic",
  heif: "image/heif",
  gif: "image/gif",
  avif: "image/avif",
};
const AUDIO_MIME_TYPES: Record<string, string> = {
  opus: "audio/ogg",
  ogg: "audio/ogg",
  wav: "audio/wav",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  webm: "audio/webm",
  flac: "audio/flac",
  aac: "audio/aac",
};

interface ShareDraft {
  text: string;
  audio?: { name: string; dataUrl: string };
  image?: { name: string; dataUrl: string };
}

function pageResponse(message: string, script?: string, status = 400): Response {
  const nonce = randomBytes(18).toString("base64");
  const body = `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Open tmrw</title></head>
  <body>
    <main>
      <p>${message}</p>
      <a href="/inbox">Open inbox</a>
    </main>
    ${script ? `<script nonce="${nonce}">${script}</script>` : ""}
  </body>
</html>`;
  return new Response(body, {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "content-security-policy": `default-src 'none'; script-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      "x-content-type-options": "nosniff",
    },
  });
}

function stringField(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
}

function sharedText(form: FormData): string {
  return [stringField(form, "title"), stringField(form, "text"), stringField(form, "url")].filter(Boolean).join("\n");
}

function fileKind(file: File): "audio" | "image" | null {
  const mime = file.type.toLowerCase();
  if (mime.startsWith("audio/")) return "audio";
  if (mime.startsWith("image/") && mime !== "image/svg+xml") return "image";
  const extension = file.name.split(".").pop()?.toLowerCase();
  if (["ogg", "opus", "wav", "mp3", "m4a", "webm", "flac", "aac"].includes(extension ?? "")) return "audio";
  if (["jpg", "jpeg", "png", "webp", "heic", "heif", "gif", "avif"].includes(extension ?? "")) return "image";
  return null;
}

function serializedDataUrl(file: File, kind: "audio" | "image", bytes: Uint8Array): string {
  let mime = file.type.toLowerCase();
  if (!mime.startsWith(`${kind}/`)) {
    const extension = file.name.split(".").pop()?.toLowerCase();
    mime = (kind === "image" ? IMAGE_MIME_TYPES[extension ?? ""] : AUDIO_MIME_TYPES[extension ?? ""]) ?? `${kind}/octet-stream`;
  }
  return `data:${mime};base64,${Buffer.from(bytes).toString("base64")}`;
}

function safeScriptValue(value: unknown): string {
  return JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, (char) => {
    const escapes: Record<string, string> = { "<": "\\u003c", ">": "\\u003e", "&": "\\u0026", "\u2028": "\\u2028", "\u2029": "\\u2029" };
    return escapes[char]!;
  });
}

export async function POST(request: Request): Promise<Response> {
  const contentLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_FILE_BYTES + MAX_FORM_OVERHEAD) {
    return pageResponse("That share is too large. Photos and voice notes must be 3 MB or smaller.");
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return pageResponse("That share could not be read. Try sharing a message, photo or voice note again.");
  }

  const text = sharedText(form);
  const files = form.getAll("files");
  if (files.length > 1) return pageResponse("Share one photo or voice note at a time.");
  if (text.length > 1_500) return pageResponse("That message is too long to send to the inbox. Keep it under 1,500 characters.");

  const draft: ShareDraft = { text };
  if (files.length) {
    const file = files[0];
    if (!(file instanceof File) || file.size === 0) return pageResponse("The shared file could not be read.");
    if (file.size > MAX_FILE_BYTES) return pageResponse("That file is over 3 MB. Share a smaller photo or voice note.");
    const kind = fileKind(file);
    if (!kind) return pageResponse("Share a photo or voice note. Other file types are not supported.");
    const bytes = new Uint8Array(await file.arrayBuffer());
    const media = { name: file.name.slice(0, 120) || `shared.${kind === "audio" ? "ogg" : "jpg"}`, dataUrl: serializedDataUrl(file, kind, bytes) };
    if (kind === "audio") draft.audio = media;
    else draft.image = media;
  }

  if (!text && files.length === 0) return pageResponse("There is no message, photo or voice note to forward.");

  const value = safeScriptValue(draft);
  const script = `try {
    const open = indexedDB.open(${safeScriptValue(DATABASE_NAME)}, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(${safeScriptValue(DATABASE_STORE)});
    open.onerror = () => location.replace("/inbox?share=unavailable");
    open.onblocked = () => location.replace("/inbox?share=unavailable");
    open.onsuccess = () => {
      const db = open.result;
      const transaction = db.transaction(${safeScriptValue(DATABASE_STORE)}, "readwrite");
      transaction.objectStore(${safeScriptValue(DATABASE_STORE)}).put(${value}, ${safeScriptValue(PENDING_SHARE_ID)});
      transaction.oncomplete = () => {
        db.close();
        try {
          sessionStorage.setItem(${safeScriptValue(SHARE_KEY)}, ${safeScriptValue(PENDING_SHARE_ID)});
          location.replace("/inbox");
        } catch {
          location.replace("/inbox?share=unavailable");
        }
      };
      transaction.onerror = () => { db.close(); location.replace("/inbox?share=unavailable"); };
      transaction.onabort = () => { db.close(); location.replace("/inbox?share=unavailable"); };
    };
  } catch {
    location.replace("/inbox?share=unavailable");
  }`;
  return pageResponse("Opening tmrw inbox…", script, 200);
}
