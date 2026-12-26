# Tada — don't send money. Send a gift.

**Wrap a virtual card in a personal gift page.** The giver picks an amount, writes a note and wraps it; the recipient opens a link, unwraps the card, previews the wallet link and sends a thank-you — no wallet or crypto knowledge needed to open it. The payment flow is designed for USDC on Solana through Vibed's white-label Cards API.

- **Live sandbox demo:** https://tada-gift.fly.dev/ (no signup, no API key — runs on Vibed's sandbox)
- **Demo video:** https://tada-gift.fly.dev/demo.mp4 · short clip: https://tada-gift.fly.dev/demo-clip.mp4
- **Built for:** [Vibed Hackathon on Solana](https://vibed.cards/hackathon) — Cards track — solo entry by [Mevlana Yalcin](https://x.com/birmorvanpir)

> **Sandbox status.** The public demo uses Vibed sandbox keys: cards cannot spend, numbers are dummy values, and payments are simulated — no real money moves and there is no on-chain transaction. Live mode (`vbd_live_` key) is implemented for Vibed's customer-paid USDC checkout but has not been tested with real funds.

![Tada — don't send money. Send a gift.](public/og.png)

## Screens (live sandbox, demo digits masked)

| Landing | Card ready + payment receipt |
| --- | --- |
| ![Tada landing](docs/screenshot-landing.png) | ![Tada result and receipt](docs/screenshot-reveal.png) |

| Recipient gift page | Thank-you note + live events |
| --- | --- |
| ![Tada gift page](docs/screenshot-gift.png) | ![Tada thank-you and events](docs/screenshot-thanks.png) |

## Try it (30 seconds)

1. Open https://tada-gift.fly.dev/
2. Pick a wrap and amount (default $25 for Sam), press **Wrap it**.
3. Watch the live sandbox calls run: a simulated USDC payment on Solana is created, a Vibed virtual card is issued, and $25 lands on it.
4. Press **Demo: simulate a $4.50 coffee** — the balance drops to $20.50, the transaction appears, and the payment receipt shows the simulated status.
5. Press **Open the gift page** — that is what the recipient sees: a gift envelope, the card, the payment receipt, **Preview wallet link (sandbox)**, **Show card details**, **Freeze card**, and a thank-you note box.

No login, no key, no setup. Every card in the demo is a Vibed sandbox card: fake card, fake money, real API calls.

## What it does

- **One hook:** a gift that unwraps into a virtual card. The track subject — a Vibed virtual card — is the gift itself, visible on screen in the first seconds.
- **Giver side:** choose a wrap (Birthday / Thank you / New year / Just because), amount ($10–$500), recipient, sender and an optional note (up to 140 characters) that the recipient sees when they open the gift. Tada creates a Vibed customer-paid USDC payment (`POST /api/v1/payments`), then issues and loads the card.
- **Recipient side:** `/gift/<id>` — open the envelope, see the balance, reveal card details, preview a fresh wallet link + QR (sandbox) or add to Apple Pay / Google Pay (live), freeze/unfreeze, send a thank-you note, copy the gift link, and watch card activity and signed webhook events.
- **Truth layer:** a designed sandbox gift tag sits in the composer and on the recipient card; sandbox buttons say *simulate* and *preview*; a paper payment receipt states **Simulated payment: no on-chain transaction** in sandbox mode and only shows an explorer link in live mode if Vibed returns a signature.
- **Visitor counters:** `/api/stats` counts gifts wrapped by visitors, gifts opened in a different browser from the one that wrapped them, and the thank-you notes those recipients send. The builder's own demos, giver previews and smoke tests are excluded, and so is everything made before the first public post (26 Dec 2026, 17:05 UTC). The strip stays hidden until there is a visitor gift to count.
- **Live mode ready:** with a `vbd_live_` key, the giver pays real USDC on Solana via Vibed's checkout URL / Solana Pay link and the same flow completes from `payment.completed`.

## How it maps to Vibed's white-label Cards API

| Step | Vibed endpoint | What Tada does |
| --- | --- | --- |
| Create the gift payment | `POST /api/v1/payments` | `type: "card"`, `amount_usd`, `client_ref: tada_<giftId>`, cardholder phone/email — returns `pay_amount`, `pay_address`, `checkout_url`, `solana_pay_url` |
| Confirm payment | `POST /api/v1/sandbox/payments/{id}/pay` (sandbox) or `GET /api/v1/payments/{id}` (live) | Sandbox completes instantly; live polls until USDC lands |
| Issue the card | `POST /api/v1/cards` (via payment) | Standard virtual card, Apple Pay / Google Pay ready (`wallet_method: "link"`) |
| Load the gift | `POST /api/v1/cards/{id}/topup` (via payment) | The recipient gets the full gift amount |
| Read the card | `GET /api/v1/cards/{id}` | Balance, last 4, status, frozen flag |
| Switch on (sandbox) | `POST /api/v1/sandbox/cards/{id}/activate` | Makes the sandbox card usable immediately |
| Reveal details | `GET /api/v1/cards/{id}?reveal=true` | Shown to the recipient behind "Show card details" |
| Apple Pay / Google Pay | `POST /api/v1/cards/{id}/wallet-code` | Fresh wallet link + server-rendered QR code |
| Spend demo | `POST /api/v1/sandbox/cards/{id}/transactions` | "Simulate a $4.50 coffee" debits the sandbox card |
| Freeze / unfreeze | `POST /api/v1/cards/{id}/freeze` · `/unfreeze` | One tap to pause a shared gift link |
| Webhooks | `POST /api/webhooks/vibed` | Verifies `X-Vibed-Signature` (hex HMAC-SHA256 of the raw body) and records `payment.completed`, `card.issued`, `topup.completed`, `card.transaction`, `card.otp`, `payment.failed`, … |
| Pricing | `GET /api/v1/pricing` | Transparent quote: card issue fee + load fee + gift amount |

The demo panel prints the real API calls it made (method, path, latency) under **Live Vibed API calls**.

## Architecture

- **Node.js 22 + Express**, one process, no database server. Gifts, thank-you notes, counters and webhook events live in `data/store.json` (mounted on a 1 GB Fly volume so gift links survive restarts).
- **Vanilla JS + CSS** front end, zero framework, bundled fonts (Bricolage Grotesque, DM Sans, DM Mono), custom gift-card designs in CSS.
- **Security:** `VIBED_API_KEY` and `VIBED_WEBHOOK_SECRET` are server-side only (Fly secrets); the API key never reaches the browser. Webhook signatures are verified with `crypto.timingSafeEqual`; invalid signatures get `401`. POSTs send `Idempotency-Key`; transient Vibed 502/503/network errors retry once; sandbox balance is auto-refilled when low; demo creation is rate-limited per IP. Card reveal is a POST and card details never appear in link previews or logs.
- **Health:** `GET /api/health` → `200 {"ok":true,"service":"tada",...}`.
- **Testability:** `VIBED_API_BASE` can point the server at a local mock Vibed API for offline tests (see `scripts/mock-vibed.mjs`).

## Run locally

```bash
git clone https://github.com/mevlanayalcin/tada.git
cd tada
npm install
cp .env.example .env
# put your Vibed sandbox key (vbd_test_...) in .env
node --env-file=.env server.js
# open http://localhost:8080
```

Smoke test (creates a sandbox gift and checks the whole flow):

```bash
BASE_URL=http://localhost:8080 npm run smoke
```

Offline smoke test (no Vibed key needed; uses the bundled mock Vibed API):

```bash
node scripts/mock-vibed.mjs 8099 &
VIBED_API_KEY=vbd_test_mock VIBED_API_BASE=http://127.0.0.1:8099/api/v1 VIBED_WEBHOOK_SECRET=testsecret PORT=8090 node server.js &
BASE_URL=http://127.0.0.1:8090 npm run smoke
```

## Environment variables

| Variable | Required | Purpose |
| --- | --- | --- |
| `VIBED_API_KEY` | yes | `vbd_test_...` runs the sandbox demo; `vbd_live_...` enables real USDC gifts |
| `VIBED_WEBHOOK_SECRET` | recommended | `whsec_...` from vibed.cards/developers → API → Webhook; enables HMAC verification |
| `PORT` | no | Default `8080` |
| `RATE_LIMIT_PER_10MIN` | no | Demo gifts per IP per 10 minutes (default `8`) |
| `VIBED_API_BASE` | no | Override the Vibed API base URL (tests / local mock only) |

### Going live

1. Create a live key in the Vibed partner panel and set `VIBED_API_KEY=vbd_live_...`.
2. Set the webhook URL to `https://<your-domain>/api/webhooks/vibed` in the partner panel and put the shown secret in `VIBED_WEBHOOK_SECRET`.
3. Givers pay USDC on Solana through Vibed's checkout; no prepaid API balance is needed for customer-paid payments. The recipient claims the card with their mobile number for a wallet-ready standard card.

## Limitations

- **Sandbox demo.** The public demo uses Vibed sandbox keys: cards cannot spend, numbers are dummy values and no real money moves. Sandbox payments are simulated — there is no on-chain transaction. Sandbox data can be reset periodically; old demo links then show as stale.
- **Live mode untested with real funds.** The `vbd_live_` path exists (checkout URL, Solana Pay link, polling, `payment.completed`) but has not been run with real USDC.
- **Vibed's fees.** A new standard virtual card is $20.10 and each load adds 3%, paid by the giver on top of the gift amount ($25 gift → $45.85 total). Top-ups to an existing card start at $9. Best suited to $25+ gifts.
- **Phone number.** Standard cards that work in Apple Pay / Google Pay are registered with the recipient's mobile number. Online-only cards need no phone but cannot be added to phone wallets.
- **USDC on Solana only** for live payments. Cardholders need no ID or documents (Vibed's documentation states cardholders need no ID or documents (no-KYC)).
- **Demo links are unlisted, not private.** Anyone with a gift link can open it; there is no account system in this hackathon build. The gallery shows visitor gifts without names, note or link.
- **Not affiliated with Vibed.** Tada is an independent solo project built on Vibed's white-label Cards API.

## Hackathon

Built on 26 December 2026 for the [Vibed Hackathon](https://vibed.cards/hackathon) on Solana — Cards track, solo. If you would use it, you can vote for it on the [project list](https://vibed.cards/hackathon#projects).

## License

MIT © 2026 Mevlana Yalcin
