# Tada — send a gift that actually spends.

**A birthday gift that becomes a real virtual card in their Apple Pay.** Pick an amount, wrap it, pay in USDC on Solana, and the recipient gets a virtual card they can spend anywhere — not store credit, not a voucher.

- **Live demo:** https://tada-gift.fly.dev/ (no signup, no API key — runs on Vibed's sandbox)
- **Demo video (82s):** https://tada-gift.fly.dev/demo.mp4 · **short clip (28s):** https://tada-gift.fly.dev/demo-clip.mp4
- **Built for:** [Vibed Hackathon on Solana](https://vibed.cards/hackathon) — Cards track — solo entry by [Mevlana Yalcin](https://x.com/birmorvanpir)

![Tada landing page](docs/screenshot-landing.png)

## Try it (30 seconds)

1. Open https://tada-gift.fly.dev/
2. Pick a wrap and amount (default $25 for Sam), press **Wrap it**.
3. Watch the live sandbox calls run: a USDC payment on Solana is created, a Vibed virtual card is issued, and $25 lands on it.
4. Press **Demo: buy a $4.50 coffee** — the balance drops to $20.50 and the transaction appears.
5. Press **Open the gift page** — that is what the recipient sees: a gift envelope, the card, **Add to Apple Pay**, **Show card details**, and **Freeze card**.

No login, no key, no setup. Every card in the demo is a Vibed sandbox card: fake card, fake money, real API calls.

## What it does

- **One hook:** a gift that spends. The track subject — a Vibed virtual card — is the gift itself, visible on screen in the first seconds.
- **Giver side:** choose a wrap (Birthday / Thank you / New year / Just because), amount ($10–$500), recipient and sender. Tada creates a Vibed customer-paid USDC payment (`POST /api/v1/payments`), then issues and loads the card.
- **Recipient side:** `/gift/<id>` — open the envelope, see the balance, reveal card details, get a fresh Apple Pay / Google Pay wallet link + QR, freeze/unfreeze, and watch card activity and signed webhook events.
- **Live mode ready:** with a `vbd_live_` key, the giver pays real USDC on Solana via Vibed's checkout URL / Solana Pay link and the same flow completes from `payment.completed`. The default deployment runs the free sandbox (`vbd_test_`).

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
| Spend demo | `POST /api/v1/sandbox/cards/{id}/transactions` | "Buy a $4.50 coffee" debits the sandbox card |
| Freeze / unfreeze | `POST /api/v1/cards/{id}/freeze` · `/unfreeze` | One tap to pause a shared gift link |
| Webhooks | `POST /api/webhooks/vibed` | Verifies `X-Vibed-Signature` (hex HMAC-SHA256 of the raw body) and records `payment.completed`, `card.issued`, `topup.completed`, `card.transaction`, `card.otp`, `payment.failed`, … |
| Pricing | `GET /api/v1/pricing` | Transparent quote: card issue fee + load fee + gift amount |

The demo panel prints the real API calls it made (method, path, latency) under **Live Vibed API calls**.

## Screens

| Gift reveal | Recipient page |
| --- | --- |
| ![Tada result panel](docs/screenshot-reveal.png) | ![Tada gift page](docs/screenshot-gift.png) |

## Architecture

- **Node.js 22 + Express**, one process, no database server. Gifts and webhook events live in `data/store.json` (mounted on a 1 GB Fly volume so gift links survive restarts).
- **Vanilla JS + CSS** front end, zero framework, bundled fonts (Bricolage Grotesque, DM Sans, DM Mono), custom gift-card designs in CSS.
- **Security:** `VIBED_API_KEY` and `VIBED_WEBHOOK_SECRET` are server-side only (Fly secrets); the API key never reaches the browser. Webhook signatures are verified with `crypto.timingSafeEqual`; invalid signatures get `401`. POSTs send `Idempotency-Key`; transient Vibed 502/503/network errors retry once; sandbox balance is auto-refilled when low; demo creation is rate-limited per IP.
- **Health:** `GET /api/health` → `200 {"ok":true,"service":"tada",...}`.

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

Expected: `19/19 checks passed` — health, config/pricing, gift creation, card reveal, wallet QR, simulated spend, freeze/unfreeze, gallery, 404s, webhook endpoint.

## Environment variables

| Variable | Required | Purpose |
| --- | --- | --- |
| `VIBED_API_KEY` | yes | `vbd_test_...` runs the sandbox demo; `vbd_live_...` enables real USDC gifts |
| `VIBED_WEBHOOK_SECRET` | recommended | `whsec_...` from vibed.cards/developers → API → Webhook; enables HMAC verification |
| `PORT` | no | Default `8080` |
| `RATE_LIMIT_PER_10MIN` | no | Demo gifts per IP per 10 minutes (default `8`) |

### Going live

1. Create a live key in the Vibed partner panel and set `VIBED_API_KEY=vbd_live_...`.
2. Set the webhook URL to `https://<your-domain>/api/webhooks/vibed` in the partner panel and put the shown secret in `VIBED_WEBHOOK_SECRET`.
3. Givers pay USDC on Solana through Vibed's checkout; no prepaid API balance is needed for customer-paid payments. The recipient enters/claims the card with their mobile number for a wallet-ready standard card.

## Limitations

- **Sandbox demo.** The public demo uses Vibed sandbox keys: cards are fake, numbers are dummy values, no real money moves. Sandbox data can be reset periodically; old demo links then show as stale.
- **Vibed's fees.** A new standard virtual card is $20.10 and each load adds 3%, paid by the giver on top of the gift amount ($25 gift → $45.85 total). Top-ups to an existing card start at $9. Best suited to $25+ gifts.
- **Phone number.** Standard cards that work in Apple Pay / Google Pay are registered with the recipient's mobile number. Online-only cards need no phone but cannot be added to phone wallets.
- **USDC on Solana only** for live payments. Cardholders need no ID or documents (Vibed is no-KYC).
- **Demo links are public.** Anyone with a demo gift link can open it; there is no account system in this hackathon build.
- **Not affiliated with Vibed.** Tada is an independent solo project built on Vibed's white-label Cards API.

## Hackathon

Built on 26 December 2026 for the [Vibed Hackathon](https://vibed.cards/hackathon) on Solana — Cards track, solo. Concept selection and rubric mapping are in the parent workspace (`CONCEPT_KILL.md`).

## License

MIT © 2026 Mevlana Yalcin
