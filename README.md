<p align="center"><img src="assets/icon.svg" width="60" alt=""></p>
<h1 align="center">ProofLink</h1>
<p align="center"><strong>Ask for a trading threshold. Keep the exact volume private.</strong></p>
<p align="center">Local developer preview &nbsp; · &nbsp; Primus zkTLS JS SDK &nbsp; · &nbsp; Built by <a href="https://github.com/vlsss12">vlsss12</a></p>

[![ProofLink request builder with two exchange conditions and a live preview](docs/builder.png)](docs/builder.png)

Imagine inviting traders to a community. You need to know whether a participant exceeded a 30-day spot volume threshold. You have no reason to collect their order history or exact trading volume. ProofLink lets you define that question, preview it from the recipient's perspective and check the evidence against the original request.

**Release status** · The builder, local links and file checker run on your computer. Live issuance is disabled by default. No exchange has passed a live end-to-end test in this release. The screenshot shows a draft.

## Try it locally

Use Node.js 24 or newer and npm.

```sh
git clone https://github.com/vlsss12/prooflink.git
cd prooflink
npm ci
npm start
```

Open [the local workspace](http://127.0.0.1:4217/). You can explore the builder without a wallet, an extension or a developer account.

1. Choose a template or name your request. Set an expiry between one and thirty days.
2. Choose up to four exchanges. Set a whole-dollar threshold for each and require any, all or a specific number of matches.
3. Select **Preview request**, then **Create link**. Open the recipient view. The preview will tell you if issuance is unavailable.
4. In **My requests**, duplicate the policy or close the link. Closing prevents further submissions and preserves previous receipts.

Links and their QR codes refer to the running local server. To move a draft to another machine, use **Templates → Save draft** and **Import draft**. The draft contains the title, rules and expiry setting. It grants no access to the original workspace.

## What gets checked

| Input                              | What ProofLink checks                                                                                                                                    |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A Primus attestation JSON file     | The SDK signature and expected production attestor on the current device.                                                                                |
| A ProofLink receipt export         | Each signature, the exact source and response field, the private predicate, the request binding and the number of distinct sources at the recorded time. |
| A live submission, when configured | The same checks plus an open request, a matching active browser session and an issued challenge for each source.                                         |

**Verify proof** reads files in your browser. An exported file cannot independently establish when the server accepted it. Multiple attestations can come from different accounts. A passing result establishes neither identity nor current account ownership.

## Integration status

The public [template catalog](app/catalog.js) records four entries from the [Primus Dev Hub](https://dev.primuslabs.xyz/). Binance, Bitget and Bybit have fixed request URLs to review for live use. OKX uses a variable request URL and stays preview-only. Selecting it keeps the entire request in preview.

Read the [integration notes](docs/integration.md) for the exact fields, supported response shape, local configuration and remaining checks. This independent project has no official endorsement from Primus or the exchanges.

## Tests

```sh
npm test
npx playwright install chromium
npm run test:ui
```

The browser suite runs at 320, 390, 1024 and 1440 pixels with external requests blocked. You can set `CHROMIUM_PATH` to an existing Chromium executable. Tests use in-memory storage, check the real SDK's request serialization and reject unsigned inputs. They never start an attestation or manufacture a successful receipt.

[Mobile screenshot](docs/mobile.png) · [Primus JavaScript SDK](https://github.com/primus-labs/zktls-js-sdk) · [Attestation structure](https://docs.primuslabs.xyz/enterprise/attestation-structure/)
