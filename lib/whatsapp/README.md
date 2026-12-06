# lib/whatsapp: real WhatsApp, receive only

Messages that reach the shop's WhatsApp number go straight to the inbox agent, without the owner forwarding them.
tmrw never sends anything on WhatsApp: reminders and supplier messages stay in the simulated outbox, so a real
customer can't be messaged by mistake. Forwarding on `/inbox` still works, with or without this.

## How it works

1. Meta's WhatsApp Cloud API posts every message that reaches the number to `/api/whatsapp/webhook`.
2. The route refuses anything without Meta's signature (`X-Hub-Signature-256`, an HMAC-SHA256 of the raw body keyed
   with the app secret), answers Meta at once, and reads the messages afterwards (`after()`), because Meta retries a
   slow webhook and a voice note can take a model 30 seconds to wake for.
3. Each visitor has their own copy of the shop, but there's one number. So on `/inbox` a visitor picks which of the
   shop's contacts their phone plays (Doodhwala Dairy, Shubh Vivah Caterers), gets a code and sends `tmrw K7Q2MP` to
   the number once. From then on, what that phone sends is read as that contact, in that visitor's copy.
4. A message from a linked phone is saved, photos and voice notes are downloaded from Meta (4 MB at most, and the
   access token only ever goes to Meta's own hosts), and the inbox agent reads it exactly like a forwarded one: the
   same SIE models, the same checks, the same Keep or Discard. `/inbox` shows it within a few seconds.
5. Messages from a phone that isn't linked are ignored: nothing saved, no model called, so a stranger can't spend
   SIE credit. A linked copy is still limited like `/inbox` (15 messages in 10 minutes).

| File | What it does |
|---|---|
| `webhook.ts` | Meta's signature, the setup check, reading a webhook into messages, link codes (pure, no network) |
| `media.ts` | Downloading a photo or voice note from the Graph API (`v26.0`) |
| `receive.ts` | What happens to one message: link, ignore, skip or read (database and network passed in, so it's unit-tested) |
| `links.ts` | The database side: link codes, linked phones, saved messages |

**Privacy.** The phone number is never stored, only an HMAC of it keyed with the app secret. A phone links to one
copy at a time, and the visitor can unlink it on `/inbox`. The link survives Reset; the messages don't.

## Setting it up

It needs the hosted link: Meta has to reach the webhook over HTTPS.

1. On [developers.facebook.com](https://developers.facebook.com/apps), create an app and add the **WhatsApp**
   product. Its API Setup page gives a free test number.
2. In API Setup, add the phones you'll send from to the test number's list of allowed numbers (up to 5).
3. Choose a verify token: any long random string (`openssl rand -hex 16`).
4. Put these in `.env` (on Vercel: Settings > Environment Variables), never in the repo, then redeploy: Vercel gives
   new keys only to new deploys, and a production deploy also adds the two tables.

| Key | Where it comes from |
|---|---|
| `WHATSAPP_NUMBER` | The test number as Meta shows it, e.g. `+1 555 010 0000` |
| `WHATSAPP_VERIFY_TOKEN` | Your string from step 3 |
| `WHATSAPP_APP_SECRET` | App settings > Basic > App secret |
| `WHATSAPP_ACCESS_TOKEN` | API Setup's temporary token (lasts 24 hours), or a system user's token for longer |

5. WhatsApp > Configuration > Webhook: callback URL `https://<your-host>/api/whatsapp/webhook` and the verify token
   from step 3. Press Verify and save (Meta checks the live site there and then), then subscribe to the **messages**
   field.
6. Open `/inbox`: the "Send it from your own WhatsApp" panel is there. Link your phone and send something.

Without the keys the panel doesn't show and the webhook answers 404; everything else works.
