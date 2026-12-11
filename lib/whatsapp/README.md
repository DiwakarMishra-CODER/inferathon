# lib/whatsapp: real WhatsApp

Messages that reach the shop's WhatsApp number go straight to the inbox agent, without the owner forwarding them.
tmrw builds a short reply for the phone that sent them, but WhatsApp delivers it only for a verified business (see
"Replies" below). tmrw talks only to a phone linked with a code from the owner's own
`/inbox` screen: the owner, or whoever they chose. It never messages a customer or a supplier: reminders and supplier
requests stay in the simulated outbox. Forwarding on `/inbox` still works, with or without this.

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
5. The linked phone sees blue ticks once the message is saved, then (for a verified business) a reply built by code from the
   agent's checked result (never written by AI, so it can't state an amount the agent didn't work out): what it
   read, what it does to the short day, or the agent's question, with the `/inbox` link. Linking gets a "Linked"
   reply; a wrong code gets one only when the message clearly said "tmrw".
6. Messages from a phone that isn't linked are ignored: nothing saved, no model called, no reply, so a stranger
   can't spend SIE credit. A linked copy is still limited like `/inbox` (15 messages in 10 minutes).
7. Phone keyboards change "tmrw" to "Tomorrow": a short message from an unlinked phone links it if it holds a live
   code, however it's written. Changing who the phone plays keeps a code that's still waiting.

| File | What it does |
|---|---|
| `webhook.ts` | Meta's signature, the setup check, reading a webhook into messages, link codes (pure, no network) |
| `media.ts` | Downloading a photo or voice note from the Graph API (`v26.0`) |
| `receive.ts` | What happens to one message: link, ignore, skip or read, and what to reply (database and network passed in, so it's unit-tested) |
| `replies.ts` | The reply texts, built by code from the agent's result |
| `send.ts` | Blue ticks, and sending a reply (never throws: a failed reply is logged, the message is still read) |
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
6. **Subscribe your app to the WhatsApp account.** Meta's test setup subscribes only its own "WA DevX Webhook
   Events" app (the one behind "Check test webhooks"), so nothing reaches tmrw until yours is subscribed too. The
   WhatsApp Business Account ID is on the API Setup page:

   ```sh
   curl -X POST -H "Authorization: Bearer $WHATSAPP_ACCESS_TOKEN" \
     "https://graph.facebook.com/v26.0/<WHATSAPP_BUSINESS_ACCOUNT_ID>/subscribed_apps"
   ```

   A `GET` on the same address lists the subscribed apps: yours must be there.
7. Open `/inbox`: the "Send it from your own WhatsApp" panel is there. Link your phone and send something.

**Replies.** Meta lets a new, unverified business receive messages but not send any, not even replies: the account
shows "Account restricted: verify your business" in WhatsApp Manager, and each reply comes back as a failed status
(error 131031, "Business Account locked") on the webhook, after Meta accepted it. Verifying needs a registered
company's documents. The reply code is built and tested and works once a business is verified; until then the demo
shows blue ticks, and the reading on `/inbox`.

The access token also sends the replies. API Setup's temporary one lasts 24 hours: after that, texts are still read,
but photos and voice notes can't be downloaded and replies aren't sent. A system user's token lasts.

Without the keys the panel doesn't show and the webhook answers 404; everything else works.

## Twilio (used when its keys are set)

Meta paused our unverified app on 7 Dec, so the live site now takes WhatsApp through Twilio's trial
(`TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_WHATSAPP_FROM`, `TWILIO_SANDBOX_JOIN`):

1. In Twilio's console, **Try it out → Send a WhatsApp message**: each phone sends the join phrase once.
2. **Receive a message → Auto-reply: Custom**, webhook `https://<site>/api/whatsapp/twilio`, POST.
3. `/api/whatsapp/twilio` checks `X-Twilio-Signature` (HMAC-SHA1 of the URL and the sorted form fields, keyed with the
   auth token), answers at once and hands the message to the same `receive()`; media downloads with the account's keys
   (`twilio.ts`).
4. No reply goes back: Twilio's trial WhatsApp number sends only Twilio's own template messages (error 21654, and no
   TwiML in the answer). `sendTwilioText` is there for an upgraded account.
5. Only text is read on the trial number. A photo or voice note arrives with a media URL, but Twilio refuses our
   account its file (error 20003, "Message does not belong to account in request", live on 11 Dec), so the agent
   says it couldn't download it. Forward those on `/inbox`.

