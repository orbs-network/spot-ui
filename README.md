# Spot Monorepo

A monorepo containing the Spot SDK, UI components, and a demo web application.

## Integrate with an AI coding agent

Describe the feature you want, for example:

> Add Spot limit orders and TWAP to this app. Discover its existing wallet,
> trading state, networks, and components. Follow the matching Spot integration
> skill, reuse the app's styling, and verify the result. Ask me only about product
> decisions you cannot infer from the project.

The agent should choose the [TypeScript swap skill](skills/spot-swap-integration/SKILL.md)
for swaps in any framework, the
[TypeScript advanced-orders skill](skills/spot-advanced-orders-integration/SKILL.md)
for custom order integrations, or the
[React advanced-orders skill](skills/spot-advanced-orders-react-integration/SKILL.md)
for provider-driven order forms. Each skill covers the missing host services
needed when starting with a new or non-DEX app.
For an existing Liquidity Hub integration, use the
[Liquidity Hub to Spot swap migration skill](skills/liquidity-hub-to-spot-swap-migration/SKILL.md).
The `spot-ui` build bundles both TypeScript integration skills and the migration
skill; `spot-react` bundles the React skill. Each guide is available at
`dist/integration-skills/<skill-name>/SKILL.md`,
with the package version recorded in its adjacent `manifest.json` as `sdkVersion`.

## Packages

| Package | Description | Published |
|---------|-------------|-----------|
| [`@orbs-network/spot-ui`](packages/spot-ui/README.md) | Quotes, form calculations, signing payloads, submission, and order status (framework-agnostic) | ✅ npm |
| `@orbs-network/spot-react` | Advanced-order React provider/hooks and provider-free SDK swap APIs | ✅ npm |
| [`@orbs-network/liquidity-hub-sdk`](packages/liquidity-hub-ui/README.md) | Deprecated; migrate to `@orbs-network/spot-ui` | ✅ npm (legacy) |
| `web` | Next.js app integrating spot-react (AdvancedOrdersProvider, SpotForm, orders) | ❌ Private |

## Getting Started
### Prerequisites



- Node.js 18+
- pnpm 9+

### Installation

```bash
pnpm install
```

### Development

Build all packages:

```bash
pnpm build
```

Run the web app for local testing:

```bash
pnpm dev
```

### Building Individual Packages

```bash
pnpm build:spot-ui     # Build the framework-neutral SDK
pnpm build:spot-react  # Build the React provider and hooks
```

## DEX route adapters

Use `@orbs-network/spot-ui` directly, or its public re-exports from `spot-react`,
to add Spot as a quote candidate. No React provider is required. The DEX owns
allowance checks, wrapping, approval, confirmed receipts, progress, and retries.
After the host confirms wallet prerequisites and quote freshness, prepare and sign the accepted quote:

```ts
const prepared = await client.prepareSwap({ quote, account, signal });
const { signerAddress, typedData } = prepared.signingRequest;
const signature = await walletClient.signTypedData({ ...typedData, account: signerAddress });
const accepted = await client.submitSwap(prepared.order, signature, { signal });
```

Use `client.spenderAddress` for ERC-20 allowance reads and approvals. Allowance
must cover the exact input; verify it after each confirmed approval. The SDK
suggests a maximum approval cap in `approvalRequest.approvalAmount`, while the
host may approve the exact input or apply its own policy.

For calculated advanced-order forms, use
`client.prepareOrder({ form, account, inputTokenAddress, outputTokenAddress })`
and submit the inline signature through `client.submitOrder()`. Preparation creates fresh
nonce/timestamps immediately before signing. Submission returns acceptance for
all order kinds; track fills through ordinary `client.getOrder()` reads.
See the [typed router adapter](packages/spot-ui/examples/router-swap.ts).

## Quote-based swaps

`client.getQuote` carries request identity and the authoritative
`minimumAmountOut`. Amounts are integer base-unit strings. Slippage uses
percentages (`0.5` means 0.5%); the SDK sends integer basis points to the API.
`dexMinAmountOut` is optional: omit it when no DEX route is available and the SDK
sends `"-1"`. The abort signal is forwarded to the quote request.

Swap previews use the quote and token metadata directly. Preserve the returned
minimum unchanged. Protocol native input uses the configured wrapped ERC-20
address; the host decides wrapping and confirms transaction receipts.
After approval, call `isQuoteFresh(quote)` to decide whether to reuse the quote.
If it is stale, refresh its fixed input and return to review if the minimum decreases.
Pass the accepted quote to `prepareSwap()` to build the signing payload.
Swaps sign a three-minute lifetime and the reviewed DEX slippage converted to
basis points (`0.5` percent becomes `50` bps).

Keep host loading and duplicate guards active through completion or
reconciliation, and pause obsolete quote requests. Preserve the prepared order,
original signature, confirmed hashes, and accepted/latest order if tracking stops.
Check saved accepted state with `client.getOrder({ orderId, signal })` or
configured history. The host owns a single status-polling lifecycle and reconciles
uncertain acceptance before creating a replacement or running a DEX fallback.

`AdvancedOrdersProvider` supports only the four `OrderType` values: TWAP, Limit,
Stop-Loss, and Take-Profit. Its `marketQuote` has only optional
`quotedOutputAmountRaw`, `isLoading`, and `noLiquidity` fields. Pass token USD
prices through separate provider props; direct swaps use the SDK quote flow above.

## Migrating from Liquidity Hub

`@orbs-network/liquidity-hub-sdk` is deprecated. Use the framework-neutral
`@orbs-network/spot-ui` SDK for new swap integrations and migrate existing
Liquidity Hub integrations to it:

```bash
npm install @orbs-network/spot-ui
```

Follow the [migration guide](packages/spot-ui/README.md#migrating-from-liquidity-hub)
and [typed swap example](packages/spot-ui/examples/swap.ts). Spot swaps use a quote
plus a limit order, with configured approvals, fresh order signing, submission,
and order-ID settlement tracking.

React applications can install only `@orbs-network/spot-react`, which includes and
re-exports the SDK, and call its client APIs for swaps without a provider. Use
`AdvancedOrdersProvider` only for advanced-order forms. The legacy Liquidity Hub package remains available for
compatibility during migration.

## Publishing to npm

Publish each package with its repository script. After confirming the release
version, the scripts check npm authentication and open `npm login --auth-type=web`
when credentials are missing or expired. Existing authenticated sessions are reused.
After login is verified, they run the shared release checks and request an OTP:

```bash
pnpm publish:spot-ui
pnpm publish:spot-react
```

Run the same checks locally before selecting release versions:

```bash
pnpm check:spot
```

This builds the SDK dependencies once, runs the SDK, React, demo, and publisher
tests, and typechecks packaged declarations and integration examples. Both Spot
publishers and their `prepublishOnly` hooks use this gate. The removed execution
factories and relocated wallet contracts are breaking API changes; select a
major release when replacing the previous public API.

To release both in order, run:

```bash
pnpm publish:spot
```

This publishes `spot-ui` first, then starts the React publisher. Both packages
keep their usual version and OTP prompts. Cancelling or failing the SDK release
stops the sequence.

Authentication, dependency checks, and publishing use the same registry, selected
from the package scope's registry, `publishConfig.registry`, or the default registry.
The login check uses the same package or workspace `.npmrc` as `pnpm publish`.
Login cancellation or authentication failure stops before changing the manifest.
Without an interactive terminal, missing credentials produce login/token setup
instructions. Connection failures stop without opening a login prompt.

Publish `spot-ui` first when releasing a new SDK version alongside `spot-react`.
The React publisher polls for the exact local SDK version every five seconds
for up to five minutes before building or publishing, because `workspace:*`
becomes an exact version in the published package. Each lookup checks the registry
online. This also applies to standalone `publish:spot-react` runs. A timeout or
registry authentication failure stops the React release and keeps the already
published SDK version. After resolving the issue, retry `pnpm publish:spot-react`.

Validation failures and cancellation at the OTP prompt restore the
original package manifest. Once the publish command starts, failures retain
the selected version because the registry may already have accepted the upload;
check npm before retrying.

To mark all existing Liquidity Hub releases deprecated on npm, sign in as a
package maintainer and run `pnpm deprecate:liquidity-hub-sdk`. This updates the
registry's installation warning without unpublishing releases. The legacy
publisher remains available for maintenance releases.

## Skills

| Skill | Description |
|-------|-------------|
| [`spot-swap-integration`](skills/spot-swap-integration/SKILL.md) | TypeScript swap quotes, router integration, host signing/submission, and fill tracking in any framework. |
| [`liquidity-hub-to-spot-swap-migration`](skills/liquidity-hub-to-spot-swap-migration/SKILL.md) | Migrate an existing Liquidity Hub swap integration to Spot, including quotes, approvals, signing, submission, and settlement tracking. |
| [`spot-advanced-orders-integration`](skills/spot-advanced-orders-integration/SKILL.md) | TypeScript advanced-order calculation, validation, preparation, submission, history, and cancellation. |
| [`spot-advanced-orders-react-integration`](skills/spot-advanced-orders-react-integration/SKILL.md) | React AdvancedOrdersProvider setup, focused form/execution/history hooks, wallet adapters, and host UI. |

## Project Structure

```
├── apps/
│   └── web/                    # Next.js app (AdvancedOrdersProvider, SpotForm, orders)
├── packages/
│   ├── spot-ui/                # @orbs-network/spot-ui (order config fetch, build, submit)
│   ├── spot-react/             # @orbs-network/spot-react (context, hooks, components)
│   └── liquidity-hub-ui/      # Deprecated @orbs-network/liquidity-hub-sdk
├── skills/
│   ├── spot-swap-integration/                  # TypeScript swaps
│   ├── liquidity-hub-to-spot-swap-migration/  # Liquidity Hub swap migration
│   ├── spot-advanced-orders-integration/       # TypeScript advanced orders
│   └── spot-advanced-orders-react-integration/ # React advanced orders
├── package.json
├── pnpm-workspace.yaml
└── tsconfig.json
```

## Package Dependencies

```
web
 └── spot-react (AdvancedOrdersProvider and focused React hooks)
      └── spot-ui (client initialization, order preparation, submission, history)
```

Wallet callback contracts, allowance-read adapter types, wallet execution, and
`WalletInteractionError` are owned by `spot-react`. Protocol preparation types
such as `Eip712TypedData`, `OrderSigningRequest`, and `ApprovalRequest` remain in
`spot-ui` and are also re-exported by `spot-react`. See the
[wallet type and error migration](packages/spot-ui/README.md#wallet-type-and-error-migration)
when updating imports or error handling.

## Order Signatures

`walletInteractions.signOrder` must return the wallet's original `0x`-prefixed EIP-712 signature. `spot-react` forwards that value unchanged to `spot-ui` and the order submission request. Do not split the signature into `{ v, r, s }`, rewrite `v`, or normalize its byte representation.

## RePermit Configuration

`@orbs-network/spot-react` initializes a `@orbs-network/spot-ui` client as soon as
the `partner` and `chainId` are available. Client and history state are scoped to
each `AdvancedOrdersProvider`; no host query provider is required. The framework-neutral
`createClient(partner, chainId)` factory returns a new client while sharing
validated configuration requests/templates through a 60-second, 32-entry LRU
cache. Each client receives a deep copy, failed requests are evicted, and nonce
allocation is shared within the loaded SDK instance. Hosts still own client
resource lifetime and invalidation.

The client owns the configuration-derived spender, exchange, signing payload, approval/cancellation requests, submission, and configured order history. Pure calculations remain package-level functions. The `calculateOrder` helper accepts raw DEX form state and produces defaults, prices, trades, schedules, validation, raw/token-formatted/USD values, and the execution values shared by order construction and React displays. Form calculation is time-independent; `client.prepareOrder()` assigns the exact start and deadline after confirmed host prerequisites. A missing client represents initialization loading; after automatic retries, `AdvancedOrdersProvider` keeps the host form mounted and renders a retryable, host-customizable `errorFallback` alongside it. The same fallback handles calculation/rendering failures and receives `error`, `retry`, and `isRetrying`; retry refetches configuration for initialization errors or resets the boundary for rendering errors.

The client rejects configurations whose domain or order chain differs from the requested chain, and rejects malformed or zero RePermit and exchange-adapter addresses. `domain.verifyingContract` is used as the ERC-20 approval spender and v2 cancellation contract; the returned adapter, reactor, and executor are used for v2 orders. The endpoint remains security-critical because the SDK does not independently verify deployed bytecode or contract identity, so it must be served by the trusted Orbs service over TLS.

## License

MIT
