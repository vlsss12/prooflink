# ProofLink integration notes

## From request to receipt

```mermaid
sequenceDiagram
    participant C as Creator
    participant S as ProofLink server
    participant R as Recipient browser
    participant P as Primus SDK + extension
    C->>S: Save thresholds and expiry
    S-->>C: Request link
    R->>S: Open request
    S-->>R: Read-only rules and availability
    opt Issuer enabled and recipient approves
        R->>S: Request a challenge for one source
        S-->>R: Signed request bound to the policy and session
        R->>P: Start a comparison
        P-->>R: Attestation
        R->>R: Check signed fields, disclosure and signature
        R->>S: Submit passing proofs after review
        S->>S: Recheck policy and consume session atomically
        S-->>R: Receipt link
    end
```

The hosted Binance flow completed with a signed 30-day spot volume comparison. After the recipient submitted the result, ProofLink stored the receipt and displayed **Verified at submission**. The receipt URL and account information are intentionally omitted. Bybit, Bitget and OKX are configured for issuance but have no confirmed live receipt yet. No issuance occurs on page load.

## Public template references

The [Templates Market](https://dev.primuslabs.xyz/marketplace/templatesMarket) publishes template metadata. ProofLink keeps the exact values in [catalog.js](../app/catalog.js). The links below refer to public templates. A Dev Hub login may be required to view details.

| Source  | Market template                                                                                                                             | Signed field     | JSON path                                       |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- | ----------------------------------------------- |
| Binance | [Spot 30-Day Trade Volume](https://dev.primuslabs.xyz/marketplace/templatesMarket/detail?templateId=ad7d29c8-d820-495a-8bf1-02b8f236a1ae)   | `spotVolume30d`  | `$.data.traderProgram.spotTrader.spotVolume30d` |
| Bitget  | [30-Day Spot Trading Volume](https://dev.primuslabs.xyz/marketplace/templatesMarket/detail?templateId=4871f96f-10e1-43e1-93f3-2f7ef4d551db) | `spotVol`        | `$.data.spotVol`                                |
| Bybit   | [30-Day Spot Trading Volume](https://dev.primuslabs.xyz/marketplace/templatesMarket/detail?templateId=47be447c-c346-4b99-a837-5954a26c517d) | `spot_txn_volum` | `$.result.vip_info.spot_txn_volum`              |
| OKX     | [Spot 30-Day Trade Volume](https://dev.primuslabs.xyz/marketplace/templatesMarket/detail?templateId=ec4cabe8-1376-4ca6-946e-431e9d719d4b)   | `currentVolume`  | `$.data.requirements[1].currentVolume`          |

The OKX market entry uses a query pattern. Receipt verification accepts the exact HTTPS path with no query, a 13-digit timestamp or a single `t` parameter holding that timestamp. Other query strings and literal wildcard patterns are rejected. This acceptance rule has only been tested offline. Hosted OKX issuance is enabled.

## Hosted workspace

[Open ProofLink](https://prooflink-ashen.vercel.app/). The public workspace creates and closes links. JSON file checks run entirely in the browser. Keep the original creator cookie to manage a request. Anyone with a request or receipt URL can read its contents.

The [hosted API](../api/workspace.js) stores records under separate preview and production prefixes in a private Vercel Blob store. Grant the project OIDC access and set `BLOB_STORE_ID`. Static Blob credentials are rejected. Updates use conditional writes. The [workspace tests](../test/workspace.test.mjs) cover access and concurrent attempts.

Production issuance stays disabled until the complete configuration below is present and valid. Preview deployments never receive signing rights. Each attempted signature reserves a slot in a private, workspace-wide rolling 24-hour budget before the SDK signs. The reservation survives cold starts and redeployments; failed and cancelled attempts consume it. There are no automatic retries. Budget updates use conditional writes so concurrent requests cannot exceed the configured limit.

## Issuer configuration

The default is a local preview. To evaluate live issuance, first check the selected template's current method, comparison support, units, rounding, request URL and response shape in Dev Hub. The builder assumes USD. Confirm the exchange's denomination and 30-day window before relying on a threshold. Confirm quota and pricing with the operator before starting a live check.

For local use, create `.local/templates.json` with a JSON array of reviewed source names. For Vercel Production, set `PROOFLINK_TEMPLATES` to the same JSON array, for example `["binance"]`. The issuer requires **all** sources selected in a request to be in this fixed allowlist. Store these values only as server-side Production environment variables.

| Variable               | Purpose                                                                                                  |
| ---------------------- | -------------------------------------------------------------------------------------------------------- |
| `PROOFLINK_APP_ID`     | Dedicated DApp identifier used by the server and browser SDK.                                            |
| `PROOFLINK_APP_SECRET` | Dedicated server-side signing credential. Never put it into a browser bundle, draft, issue or commit.    |
| `PROOFLINK_MAX_SIGNS`  | Explicit positive integer limiting request signatures across this workspace in a rolling 24-hour window. |
| `PROOFLINK_TEMPLATES`  | JSON array of reviewed source names, such as `["binance"]`; required by the hosted Production issuer.   |

An attempted signature reserves a slot before signing. A failed or cancelled attempt can consume a slot. This counter does not enforce a monetary spending limit. The recipient needs a supported Primus extension and a signed-in exchange account. The browser asks before starting a check and requires a separate submission action.

## Binance comparison handling

ProofLink uses `@primuslabs/zktls-js-sdk` 0.3.15. The server generates one comparison with the precise template field and operator, requests normal computation with ProxyTLS and keeps the full JSON response option disabled. The [official extension](https://github.com/primus-labs/primus-extension/blob/153a884b62159714445f4f43c0c9ce219da41054/src/pages/Background/padoZKAttestationJSSDK/index.js#L289-L395) translates the template key to its JSON path for a range comparison. The signed response can therefore differ from the original request.

- The original named resolver accepts a single matching comparison in the request format or the [flat SDK format](https://github.com/primus-labs/skills/blob/main/primus-zktls-js-sdk-dapp/references/attestation-structure.md).
- For Binance, an empty resolver name and parser are recognized only alongside the exact expected path in both signed locations, one flat condition, a null `reveal_id`, the expected `proxytls` marker and the matching ProofLink binding. The SDK verifies the signed fields as received. ProofLink preserves those values in the reviewable statement.
- [Primus describes comparisons as boolean results](https://docs.primuslabs.xyz/enterprise/op/). In the official extension's Binance `FIELD_RANGE` path, a passing comparison is returned to the SDK only when `balanceGreaterThanBaseValue` is the string `true` and a signature is present; a false result follows the error path (including SDK error 00104). The extension then returns the signed attestation with `data: "{}"` and the predicate in signed `attConditions`. Therefore ProofLink accepts this exact, pinned Binance conditional shape only after the installed SDK verifies its signature and the request binding, endpoint, path, threshold, operator, signer and timing all match. It never infers a pass from an unsigned result flag or from an unsigned/invalid certificate. No automatic submission occurs.
- The on-device checker opens independently of the workspace API. On a request page it also compares the request ID, creation and expiration times, and all normalized policy fields with the open link. An imported file cannot create a server receipt.

## Validation policy

- The server uses the [Primus JS SDK](https://github.com/primus-labs/zktls-js-sdk) to build and sign the request. The client calls `startAttestation`. Browser and server independently use `verifyAttestation` with a pinned production signer.
- The signed `additionParams` bind the request ID, creation and expiry times, normalized rules, session nonce and selected source. The zero recipient means no wallet binding.
- The implementation expects a single JSON response mapping in `reponseResolve`, the SDK's field spelling, a matching comparison and a fixed HTTPS GET with empty header and body fields. For ordinary named comparisons it accepts only a passing boolean or its string form under the selected key. Binance's reviewed extension range format uses an empty `data` object; it is accepted only as the exact signed conditional shape described above, after Primus SDK signature verification. Unexpected data and raw amounts are rejected.
- A session lives for up to five minutes. Each source can receive one signed challenge per session. The server rechecks session validity and request status before recording one receipt through a conditional write online or a SQLite transaction locally.
- The file checker verifies a standalone signature or checks a complete export against the same source catalog. The envelope time comes from the export. Confirm server acceptance through the original workspace.
- An attestation says nothing about whether multiple accounts belong to one person. Repeated thresholds can reveal a range. Review the request and who will receive it before sharing a result.

## Local storage and release boundaries

The server binds to loopback. A browser cookie controls the creator's request list. Clearing it removes management access in that browser. Requests, sessions, signing counters and accepted receipts persist in `.local/links.sqlite`. The file is not encrypted by this application. Keep the workspace private. Anyone able to open a receipt link can see signed passing statements and their source, condition, timestamps and binding. Do not put private identifiers in titles.

Review access, retention and abuse controls before increasing the hosted signing limit. Before widening access, test a real allowed comparison and a rejected comparison per source with consent. Check only the minimum signed fields. Do not weaken signature or source checks to accommodate unexpected responses.

## Review references

- [Primus DApp SDK integration guide](https://github.com/primus-labs/skills/blob/main/primus-zktls-js-sdk-dapp/SKILL.md)
- [Primus attestation structure](https://docs.primuslabs.xyz/enterprise/attestation-structure/)
- [Validation implementation](../app/rules.js) and [tests](../test/rules.test.mjs)
- [Request API](../server.mjs) and [tests](../test/server.test.mjs)
- [Browser checks](../test/flow.mjs)
