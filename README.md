<p align="center"><img src="assets/icon.svg" width="60" alt=""></p>
<h1 align="center">ProofLink</h1>
<p align="center"><strong>Ask for a trading threshold. Keep the exact volume private.</strong></p>
<p align="center"><a href="https://prooflink-ashen.vercel.app/">Open ProofLink</a> &nbsp; · &nbsp; Primus zkTLS JS SDK &nbsp; · &nbsp; Built by <a href="https://github.com/vlsss12">vlsss12</a></p>

[![ProofLink request builder with two exchange conditions and a live preview](docs/builder.png)](docs/builder.png)

## How it works

Create a link asking whether someone meets a 30-day spot trading volume threshold. The recipient signs in on the exchange and approves a comparison in the Primus extension. ProofLink checks the signed result in the browser and again on the server when the recipient chooses to share it.

[Create a request](https://prooflink-ashen.vercel.app/#build) · [Try Binance](https://prooflink-ashen.vercel.app/#binance) · [Verify a file locally](https://prooflink-ashen.vercel.app/#verify) · [Integration guide](docs/integration.md)

## Production coverage

| Exchange | Issuance | End-to-end evidence |
| --- | --- | --- |
| Binance | Enabled | A live signed comparison passed and the server recorded a receipt |
| Bybit | Enabled | Live receipt pending verification |
| Bitget | Enabled | Live receipt pending verification |
| OKX | Enabled | Live receipt pending verification |

Links default to 14 days. The hosted workspace shares five signing attempts across all users in a rolling 24-hour window. A failed or cancelled check can use an attempt. Opening a link does not start a check.

Anyone with a receipt link can see the signed condition and timestamps. The exact trading volume stays private. The screenshot above shows the builder.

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

For a local workspace, links and QR codes refer to the running local server. Hosted links work across devices. Anyone with the link can read its conditions. The creator's browser cookie controls access to the management view. To move a draft to another machine, use **Templates → Save draft** and **Import draft**. The draft contains the title, rules and expiry setting. It grants no access to the original workspace.

## What gets checked

| Input                              | What ProofLink checks                                                                                                                                    |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A Primus attestation JSON file     | The SDK signature and expected production attestor on the current device. A standalone signature never satisfies a request on its own.                                                                                |
| A ProofLink receipt export         | Each signature, the exact source and response field, the private predicate, the request binding and the number of distinct sources at the recorded time. |
| A live submission, when configured | The same checks plus an open request, a matching active browser session and an issued challenge for each source.                                         |

**Verify proof** reads files in your browser. An exported file cannot independently establish when the server accepted it. Multiple attestations can come from different accounts. A passing result establishes neither identity nor current account ownership.

## Integration status

The [Primus SDK](https://github.com/primus-labs/zktls-js-sdk) integration supports a production issuer when the host explicitly configures the reviewed template allowlist, dedicated DApp credentials and a rolling signing budget. Production signing is off until all three are configured. Preview deployments cannot issue. The catalog contains four Dev Hub templates; the host can enable a smaller subset. Each signing attempt reserves a workspace-wide slot before contacting Primus; failed and cancelled attempts consume that slot. A request link can check a ProofLink export against its original settings on the recipient’s device. The app does not trade, request exchange passwords, or establish identity or account ownership.

Read the [integration notes](docs/integration.md) for the exact fields, supported response shape, local configuration and remaining checks. This independent project has no official endorsement from Primus or the exchanges.

## Tests

```sh
npm test
npx playwright install chromium
npm run test:ui
```

The browser suite runs at 320, 390, 1024 and 1440 pixels with external requests blocked. You can set `CHROMIUM_PATH` to an existing Chromium executable. Tests use in-memory storage, check the real SDK's request serialization and reject unsigned inputs. The file checker runs without a workspace API call. They never start an attestation or manufacture a successful receipt.

[Mobile screenshot](docs/mobile.png) · [Primus JavaScript SDK](https://github.com/primus-labs/zktls-js-sdk) · [Attestation structure](https://docs.primuslabs.xyz/enterprise/attestation-structure/)
