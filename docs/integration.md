# ProofLink integration notes

## From request to receipt

```mermaid
sequenceDiagram
    participant C as Creator
    participant S as ProofLink server
    participant R as Recipient browser
    participant P as Primus SDK + extension
    C->>S: Save thresholds and expiry
    S-->>C: Local request link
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

The lower branch is the intended live flow. It still needs a live compatibility check with dedicated credentials. No issuance occurs on page load.

## Public template references

The [Templates Market](https://dev.primuslabs.xyz/marketplace/templatesMarket) publishes template metadata. ProofLink keeps the exact values in [catalog.js](../app/catalog.js). The links below refer to public templates. A Dev Hub login may be required to view details.

| Source  | Market template                                                                                                                             | Signed field     | JSON path                                       |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- | ----------------------------------------------- |
| Binance | [Spot 30-Day Trade Volume](https://dev.primuslabs.xyz/marketplace/templatesMarket/detail?templateId=ad7d29c8-d820-495a-8bf1-02b8f236a1ae)   | `spotVolume30d`  | `$.data.traderProgram.spotTrader.spotVolume30d` |
| Bitget  | [30-Day Spot Trading Volume](https://dev.primuslabs.xyz/marketplace/templatesMarket/detail?templateId=4871f96f-10e1-43e1-93f3-2f7ef4d551db) | `spotVol`        | `$.data.spotVol`                                |
| Bybit   | [30-Day Spot Trading Volume](https://dev.primuslabs.xyz/marketplace/templatesMarket/detail?templateId=47be447c-c346-4b99-a837-5954a26c517d) | `spot_txn_volum` | `$.result.vip_info.spot_txn_volum`              |
| OKX     | [Spot 30-Day Trade Volume](https://dev.primuslabs.xyz/marketplace/templatesMarket/detail?templateId=ec4cabe8-1376-4ca6-946e-431e9d719d4b)   | `currentVolume`  | `$.data.requirements[1].currentVolume`          |

The OKX entry contains a query pattern. Its presence in a draft disables issuance for that request. ProofLink requires a fixed source and never navigates to a URL supplied by a draft.

## Issuer configuration

The default is a local preview. To evaluate live issuance, first check the selected template's current method, comparison support, units, rounding, request URL and response shape in Dev Hub. The builder assumes USD. Confirm the exchange's denomination and 30-day window before relying on a threshold. Confirm quota and pricing with the operator before starting a live check.

Create `.local/templates.json` with a JSON array of reviewed source names. For example, `["binance"]` selects the public Binance template. The issuer requires **all** selected sources to be present. Set these variables only in the server environment and restart the workspace.

| Variable               | Purpose                                                                                                  |
| ---------------------- | -------------------------------------------------------------------------------------------------------- |
| `PROOFLINK_APP_ID`     | Dedicated DApp identifier used by the server and browser SDK.                                            |
| `PROOFLINK_APP_SECRET` | Dedicated server-side signing credential. Never put it into a browser bundle, draft, issue or commit.    |
| `PROOFLINK_MAX_SIGNS`  | Explicit positive integer limiting request signatures across this workspace in a rolling 24-hour window. |

An attempted signature reserves a slot before signing. A failed or cancelled attempt can consume a slot. This counter does not enforce a monetary spending limit. The recipient needs a supported Primus extension and a signed-in exchange account. The browser asks before starting a check and requires a separate submission action.

## Validation policy

- The server uses the [Primus JS SDK](https://github.com/primus-labs/zktls-js-sdk) to build and sign the request. The client calls `startAttestation`. Browser and server independently use `verifyAttestation` with a pinned production signer.
- The signed `additionParams` bind the request ID, creation and expiry times, normalized rules, session nonce and selected source. The zero recipient means no wallet binding.
- The implementation expects a single JSON response mapping in `reponseResolve`, the SDK's field spelling, a matching comparison and a fixed HTTPS GET with empty header and body fields. It accepts only a passing boolean or its string form under the selected key. Unexpected data and raw amounts are rejected.
- A session lives for up to five minutes. Each source can receive one signed challenge per session. The server rechecks session validity and request status before recording one receipt in a SQLite transaction.
- The file checker verifies a standalone signature or checks a complete export against the same source catalog. The envelope time comes from the export. Confirm server acceptance through the original workspace.
- An attestation says nothing about whether multiple accounts belong to one person. Repeated thresholds can reveal a range. Review the request and who will receive it before sharing a result.

## Local storage and release boundaries

The server binds to loopback. A browser cookie controls the creator's request list. Clearing it removes management access in that browser. Requests, sessions, signing counters and accepted receipts persist in `.local/links.sqlite`. The file is not encrypted by this application. Keep the workspace private. Anyone able to open a receipt link can see signed passing statements and their source, condition, timestamps and binding. Do not put private identifiers in titles.

A public service would require a deliberate hosting, access control, abuse prevention, retention and cost policy. This repository does not publish a hosted instance. Before widening access, test a real allowed comparison and a rejected comparison per source with consent. Check only the minimum signed fields. Do not weaken signature or source checks to accommodate unexpected responses.

## Review references

- [Primus DApp SDK integration guide](https://github.com/primus-labs/skills/blob/main/primus-zktls-js-sdk-dapp/SKILL.md)
- [Primus attestation structure](https://docs.primuslabs.xyz/enterprise/attestation-structure/)
- [Validation implementation](../app/rules.js) and [tests](../test/rules.test.mjs)
- [Request API](../server.mjs) and [tests](../test/server.test.mjs)
- [Browser checks](../test/flow.mjs)
