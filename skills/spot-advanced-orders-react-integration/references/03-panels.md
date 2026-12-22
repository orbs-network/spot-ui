# Hook-Driven Panels

Use `useOrderForm()` for the authoritative calculated form and the other focused named hooks in leaf components so they depend only on the contract they render. Use `useExecution()` for submission state and `useOrders()` for history. Keep the order type and network selector configuration in host state. Client initialization uses the order-sink `/config` API to determine partner/chain availability.

The snippets below use placeholder host components. Replace placeholder components such as `CurrencyInputPanel`, `Select`, `Button`, `Dialog`, `ConnectWalletButton`, `SwitchNetworkButton`, and `DisclaimerAccept` with existing DEX components, and source variables such as `address`, `chainId`, `inputValue`, and `setInputAmount` from the DEX state/hooks.

## Display Amounts

Spot panel raw amount fields are raw integer strings. Convert them to the DEX's native amount type before display whenever the DEX has one, then display with the DEX formatter or `.toSignificant()` / `.toExact()`.

```tsx
function useDexAmountFromRawAmount(currency?: Currency, rawAmount?: string) {
  return useMemo(() => {
    if (!currency || rawAmount === undefined || rawAmount === "") return undefined;
    try {
      // Replace CurrencyAmount with the host DEX's amount type/helper.
      // Some DEXes need currency.wrapped, TokenAmount, or a JSBI/BigInt raw value.
      return CurrencyAmount.fromRawAmount(currency, rawAmount);
    } catch {
      return undefined;
    }
  }, [currency, rawAmount]);
}

const amountPerTrade = useDexAmountFromRawAmount(
  inputCurrency,
  tradesPanel.inputAmountPerTrade.raw,
);
return amountPerTrade ? `${amountPerTrade.toSignificant()} ${inputCurrency.symbol}` : undefined;
```

Calculated amounts consistently expose `{ raw, ui, usd }`; history amounts
expose `{ raw, ui }`. Use `.raw` as the DEX amount-conversion source and `.ui`
when preserving an editable string or when the host has no amount object type.

## Focused Hooks Reference

```tsx
import {
  useExecution,
  useLimitPrice,
  useOrderForm,
  useOrders,
  useOutputAmount,
  usePriceDisplay,
  useTrades,
} from "@orbs-network/spot-react";

const calculatedForm = useOrderForm();
const tradesPanel = useTrades();
const limitPricePanel = useLimitPrice();
const outputAmount = useOutputAmount();

const execution = useExecution();
const history = useOrders();
```

| Panel | Key Returns |
|-------|------------|
| `useOutputAmount()` | `amount: { raw, ui, usd }`, `isLoading` |
| `useTrades()` | `totalTrades`, `maxTrades`, `onChange`, `error`, `inputAmountPerTrade`, `minOutputAmountPerTrade`, `triggerOutputAmountPerTrade`, `inputToken`, `outputToken` |
| `useDuration()` | `duration`, `onInputChange`, `onUnitSelect`, `onChange`, `milliseconds`, `error` |
| `useFillDelay()` | `fillDelay`, `onInputChange`, `onUnitSelect`, `onChange`, `milliseconds`, `error` |
| `useLimitPrice()` | `price: { raw, ui, usd }`, `canonicalPriceRaw`, `percentage`, `isEnabled`, `toggle`, input/reset actions, tokens, loading/error state |
| `useTriggerPrice()` | `price: { raw, ui, usd }`, `canonicalPriceRaw`, `percentage`, `outputAmountPerTrade`, input/reset actions, tokens, loading/error state |
| `usePriceDisplay()` | `onInvert`, `isInverted`, actual/display tokens, `isMarketOrder` |
| `useDisclaimer()` | Disclaimer string key or `undefined` |
| `useInputErrors()` | `{ type, args }` or `undefined` |
| `useSubmitButton()` | `disabled`, `loading`, and `disabledReason` when disabled |
| `execution` | `submitOrder`, `phase`, `status`, `returnToOrderForm`, `startNewOrder`, `checkOrderStatus`, `error`, `isPreparingOrder`, `isExecuting`, `isUnconfirmed`, `hasUnconfirmedExecutions`, `isCheckingOrderStatus`, `isSuccess`, `isFailed`, `isRejected`, `canDismiss`, `currentStep`, `currentStepIndex`, `totalSteps`, `executionSteps`, `inputToken`, `outputToken`, `approvalTxHash` |
| `history` | Provider-scoped state with `data: { all, open, completed, cancelled, expired }` |


Cancel orders use `useCancelOrder` (see Cancel Order below).

## Form Structure

For a small proof of integration, form sections can live near the main form. For a production DEX integration, split sections into focused components and put shared DEX adapter state/actions behind a local context hook instead of threading many props through the tree.

```tsx
function SpotFormContent({ orderType }) {
  return (
    <div className="flex flex-col gap-4">
      <OrderTypeTabs />
      <TokenInputsSection />
      <PriceConfigSection />
      {orderType === OrderType.TWAP && <TradeSizeSection />}
      {orderType === OrderType.TWAP && <TradeIntervalSection />}
      {orderType !== OrderType.TWAP && <DurationSection />}
      <InputErrorPanel />
      <DisclaimerPanel />
      <SubmitOrderSection />
    </div>
  );
}
```

## Token Inputs

Use DEX components unchanged. Pass `amount.ui` as the output amount:

```tsx
function TokenInputsSection() {
  const { amount: outputAmount, isLoading } = useOutputAmount();
  return (
    <>
      <CurrencyInputPanel value={inputValue} currency={inputCurrency} />
      <SwitchButton />
      <CurrencyInputPanel
        value={outputAmount.ui}
        currency={outputCurrency}
        loading={isLoading}
        disabled
      />
    </>
  );
}
```

If Spot reuses the DEX token selector, keep it on the connected/account chain and hide chain switching inside token search. The user should switch networks through the DEX's normal network control, not from the Spot token modal. If the DEX selector does not support this, add a small optional prop such as `hideNetworkFilter` and enable it only for Spot.

## Price Panels

```tsx
function PriceConfigSection({ orderType }: { orderType: OrderType }) {
  const { onInvert, isInverted, displayInputToken, isMarketOrder } =
    usePriceDisplay();
  const showTrigger = orderType === OrderType.STOP_LOSS || orderType === OrderType.TAKE_PROFIT;

  return (
    <div>
      <PriceHeader
        isInverted={isInverted}
        inputToken={displayInputToken}
        isMarketPrice={isMarketOrder}
        onInvert={onInvert}
      />
      {showTrigger && <TriggerPriceRow />}
      <LimitPriceRow showToggle={orderType !== OrderType.LIMIT} />
    </div>
  );
}

function PriceHeader({ isInverted, inputToken, isMarketPrice, onInvert }) {
  return (
    <div>
      <span>
        {isInverted ? "Buy" : "Sell"} {inputToken?.symbol}{" "}
        {isMarketPrice ? "at best rate" : "at rate"}
      </span>
      {!isMarketPrice && <button onClick={onInvert}>Invert</button>}
    </div>
  );
}
```

### Trigger Price (Stop-Loss / Take-Profit)

```tsx
function TriggerPriceRow() {
  const {
    price, onInputChange, percentage, onPercentageChange,
    onReset, displayOutputToken, isTypedValue,
  } = useTriggerPrice();

  return (
    <div>
      <label>Trigger Price</label>
      <input
        value={isTypedValue ? price.ui : formatDecimals(price.ui, 6)}
        onChange={(e) => onInputChange(e.target.value)}
      />
      <span>{displayOutputToken?.symbol}</span>
      <input value={percentage || "0"} onChange={(e) => onPercentageChange(e.target.value)} />
      {price.usd && <span>${price.usd}</span>}
      <button onClick={onReset}>Reset</button>
    </div>
  );
}
```

### Limit Price

```tsx
function LimitPriceRow({ showToggle }) {
  const {
    price, onInputChange, percentage, onPercentageChange,
    isEnabled, toggle, onReset, displayOutputToken,
    isLoading, isTypedValue,
  } = useLimitPrice();

  return (
    <div>
      {showToggle && (
        <Switch checked={isEnabled} onCheckedChange={toggle} />
      )}
      <label>Limit Price</label>
      {isEnabled && (
        <>
          <input
            value={isTypedValue ? price.ui : formatDecimals(price.ui, 6)}
            onChange={(e) => onInputChange(e.target.value)}
          />
          <span>{displayOutputToken?.symbol}</span>
          <input value={percentage || "0"} onChange={(e) => onPercentageChange(e.target.value)} />
          {price.usd && <span>${price.usd}</span>}
          <button onClick={onReset}>Reset</button>
        </>
      )}
    </div>
  );
}
```

Limit and trigger percentage fields should be editable, not passive labels. If Spot does not provide a percentage yet, render a stable `"0"` / `"0%"` placeholder instead of `undefined` so the input layout does not jump.

## Duration Panel (Limit, Stop-Loss, Take-Profit)

```tsx
import { TimeUnit } from "@orbs-network/spot-react";

function DurationSection() {
  const { duration, onInputChange, onUnitSelect } =
    useDuration();
  return (
    <div>
      <label>Expiry</label>
      <NumericInput value={duration.value} onChange={onInputChange} />
      <Select
        value={duration.unit}
        onValueChange={onUnitSelect}
        items={[
          { text: "Minutes", value: TimeUnit.Minutes },
          { text: "Hours", value: TimeUnit.Hours },
          { text: "Days", value: TimeUnit.Days },
        ]}
      />
    </div>
  );
}
```

## Trades Amount (TWAP only)

```tsx
function TradeSizeSection() {
  const { totalTrades, onChange, error, inputAmountPerTrade, inputToken } =
    useTrades();

  return (
    <div>
      <label>Over</label>
      <NumericInput value={totalTrades} onChange={(v) => onChange(Number(v))} />
      {totalTrades > 1 && inputToken && (
        <p>{inputAmountPerTrade.ui} {inputToken.symbol} per trade (${inputAmountPerTrade.usd})</p>
      )}
      {error && <p className="error">{t(error.type, formatErrorArgs(error.args))}</p>}
    </div>
  );
}
```

Prefer `inputAmountPerTrade.raw` plus a DEX amount conversion over
`inputAmountPerTrade.ui` when the DEX has a `CurrencyAmount`/`TokenAmount`
type. Display the token symbol near the per-trade value. Do not show max-trade
helper text unless the DEX product explicitly wants it.

The user's explicit `totalTrades` selection persists when the input amount changes. If a lower amount reduces `maxTrades` below that selection, the SDK intentionally keeps the value and returns `InputErrors.MAX_TRADES` instead of silently clamping or resetting it. Render the error and keep submission disabled until the user selects a valid count.

## Trade Interval (TWAP only)

```tsx
function TradeIntervalSection() {
  const { fillDelay, onInputChange, onUnitSelect } =
    useFillDelay();
  return (
    <div>
      <label>Every</label>
      <NumericInput value={fillDelay.value} onChange={onInputChange} />
      <Select
        value={fillDelay.unit}
        onValueChange={onUnitSelect}
        items={[
          { text: "Minutes", value: TimeUnit.Minutes },
          { text: "Hours", value: TimeUnit.Hours },
          { text: "Days", value: TimeUnit.Days },
        ]}
      />
    </div>
  );
}
```

## Input Errors

```tsx
function formatErrorArgs(args?: Record<string, string>) {
  if (!args) return {};
  // Current spot-react duration/fill-delay args are already human-readable.
  // Keep this helper for DEX i18n shaping or older/custom integrations that expose numeric values.
  return Object.fromEntries(
    Object.entries(args).map(([key, value]) => [key, humanizeErrorArg(value)]),
  );
}

function InputErrorPanel() {
  const error = useInputErrors();
  if (!error) return null;

  // error.type is a translation key. error.args is an optional parameter object.
  return <p className="error">{t(error.type, formatErrorArgs(error.args))}</p>;
}
```

### Error keys reference:
- `insufficientFunds`, `missingLimitPrice`, `emptyTriggerPrice`
- `maxTradesError` (`{ maxTrades }`), `minTradesError` (`{ minTrades }`)
- `minTradeSizeError` (`{ minTradeSize }`), `maxOrderSize` (`{ maxOrderSize }` when emitted)
- `minDurationError` / `maxDurationError` (`{ duration }`)
- `minFillDelayError` / `maxFillDelayError` (`{ fillDelay }`)
- `StopLossTriggerPriceError`, `TakeProfitTriggerPriceError`, `triggerLimitPriceError`

Do not render raw millisecond values from custom or older error args. If a value such as `300000` reaches the UI, display it as `5 minutes`.

```tsx
function formatDurationMs(ms: number): string {
  const minutes = ms / 60_000;
  if (Number.isInteger(minutes) && minutes < 60) return `${minutes} minutes`;
  const hours = minutes / 60;
  if (Number.isInteger(hours) && hours < 24) return `${hours} hours`;
  const days = hours / 24;
  return Number.isInteger(days) ? `${days} days` : `${minutes} minutes`;
}

function humanizeErrorArg(value: string) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return value;
  return numeric >= 60_000 ? formatDurationMs(numeric) : value;
}
```

## Disclaimer Panel

Render the disclaimer returned by `useDisclaimer()` in the order form, using the DEX's card/surface style. Register all three English defaults below in the host's i18n resources. The copy comes from `apps/web/lib/spot-translations.json`; copy it into the integration rather than importing from `apps/web`. These strings are integration defaults, not SDK exports.

| Key | Default text |
| --- | --- |
| `marketOrderDisclaimer` | Each individual trade in this order will be filled at the current market price at the time of execution. |
| `limitOrderDisclaimer` | Limit orders may not execute when the token's price is equal or close to the limit price, due to gas and standard swap fees. |
| `triggerMarketPriceDisclaimer` | In extreme market movements, slippage may occur and the executed price of the market order may be worse than the specified trigger price. |

The translation catalog also contains `marketOrderWarning` and `limitPriceMessage`, which use exactly the same copy as `marketOrderDisclaimer` and `limitOrderDisclaimer`, respectively. Reuse those defaults if the host uses these aliases.

Use the hook as the source of truth for which disclaimer to show:

| Order state | Disclaimer key |
| --- | --- |
| TWAP or Limit with `values.isMarketOrder` | `marketOrderDisclaimer` |
| TWAP or Limit without `values.isMarketOrder` | `limitOrderDisclaimer` |
| Stop-Loss with `values.isMarketOrder` | `triggerMarketPriceDisclaimer` |
| Stop-Loss without `values.isMarketOrder`, or Take-Profit | None (`undefined`) |

Fall back to the English default when a translation is missing, empty, whitespace-only, or returns the key itself. Never render the raw key or hide an applicable disclaimer because a translation is unavailable. In this example, `disclaimerDefaults` is a host-owned map containing the three defaults above, and `t` is the host's translation function configured to return `undefined` or the key for missing translations.

```tsx
function DisclaimerPanel() {
  const disclaimer = useDisclaimer();
  if (!disclaimer) return null;

  const translated = t(disclaimer)?.trim();
  const text = translated && translated !== disclaimer
    ? translated
    : disclaimerDefaults[disclaimer];
  return (
    <div>
      <p>{text}</p>
      <a href={ORBS_TWAP_FAQ_URL} target="_blank" rel="noopener noreferrer">Learn more</a>
    </div>
  );
}
```

When the host DEX has a collapsible disclaimer pattern, follow it. Use "Learn more" as the default link label and link the form disclaimer to `ORBS_TWAP_FAQ_URL`. The submit review separately shows "Accept Disclaimer", with "Disclaimer" linked to `DISCLAIMER_URL`; localize these labels through the host's i18n system. Keep the order-specific explanation as well as the submit acceptance control.

## Submit Order

Render the form normally even without `chainId` or `account`. Only the submit area changes:

```tsx
// Load supportedChains in a host loader/query and render loading/error states there.
function SubmitOrderSection({ supportedChains }: { supportedChains: number[] }) {
  const [isModalOpen, setIsModalOpen] = useState(false);
  const { disabled, loading } = useSubmitButton();
  const { status, isSuccess, isExecuting, canDismiss, isUnconfirmed, hasUnconfirmedExecutions,
    isCheckingOrderStatus, checkOrderStatus, returnToOrderForm, startNewOrder } =
    useExecution();

  const onClose = useCallback(() => {
    if (!canDismiss) return;
    setIsModalOpen(false);
    if (isUnconfirmed) return;
    if (isExecuting) {
      if (startNewOrder()) setInputAmount("");
    } else if (isSuccess) {
      setInputAmount("");
      setTimeout(() => {
        startNewOrder();
      }, 500);
    } else if (Boolean(status)) {
      setTimeout(() => {
        returnToOrderForm();
      }, 500);
    }
  }, [canDismiss, isExecuting, isSuccess, isUnconfirmed, returnToOrderForm, setInputAmount, startNewOrder, status]);

  const onCreateAnotherOrder = useCallback(() => {
    if (startNewOrder()) {
      setInputAmount("");
      setIsModalOpen(false);
    }
  }, [setInputAmount, startNewOrder]);

  return (
    <>
      {!isUnconfirmed && !address ? (
        <ConnectWalletButton />
      ) : !isUnconfirmed && (!chainId || !supportedChains.includes(chainId)) ? (
        <SwitchNetworkButton targetChainId={supportedChains[0]} />
      ) : (
        <Button
          onClick={() => setIsModalOpen(true)}
          disabled={disabled && !isUnconfirmed}
          isLoading={loading && !isUnconfirmed}
        >
          {isUnconfirmed ? "Check order status" : loading ? t("fetchingQuote") : t("placeOrder")}
        </Button>
      )}
      {hasUnconfirmedExecutions && !isUnconfirmed && (
        <div role="status">
          <p>A previous order's submission is unconfirmed.</p>
          <Button onClick={checkOrderStatus} disabled={isCheckingOrderStatus}>
            {isCheckingOrderStatus ? "Checking order status…" : "Check previous order status"}
          </Button>
        </div>
      )}
      {/* Keep progress mounted while a captured attempt is reconciled. */}
      <SubmitOrderModal isOpen={isModalOpen} onClose={onClose} onCreateAnotherOrder={onCreateAnotherOrder} />
    </>
  );
}
```

`useClient` reads provider-scoped initialization state when `partner` and a valid
connected chain ID are available. No host query provider is required. Client
objects remain separate; validated configuration requests/templates share a
60-second, 32-entry LRU cache, returning deep copies and evicting failures. While
initialization runs, submit loading follows client state. A missing chain disables
submission; configuration failures stop loading and retain disabled submission.
After retries, `AdvancedOrdersProvider` keeps children mounted and renders
`errorFallback` alongside them with `error`, `retry`, and `isRetrying`. Provide
one localized DEX-native component for both initialization and calculation/rendering
failures. `retry(): Promise<void>` refetches configuration for initialization errors
or resets the boundary for rendering errors.

When the installed API exposes `useSubmitButton().disabledReason`, use it to
diagnose the existing gate instead of rebuilding readiness rules. Client reasons
lead to `useClient()` and the fallback's retry action; quote/balance/token reasons lead to
the corresponding discovered host source. `unconfirmed-order` offers status
reconciliation or explicit background retention through `startNewOrder()`;
`order-completed` requires `startNewOrder()` before another submission, while
`validation-error` leads to `useInputErrors()`.
Form prerequisite details are in `useOrderForm().notReadyReason` when supported.
Map codes to the host's UI copy and tell the person the required action in plain
language. Older versions without these fields require inspection of the public
form and client state, not invented imports or properties.

## Submit Modal

Build your submit order UI using `useExecution()` for execution state and `useOrderForm()` for review details. Reuse the host's progress UI or adopt compatible `@orbs-network/swap-ui` components inside its modal shell. `SwapFlow` below is one optional implementation; a new app can also build a small progress view from the same public execution state.

These hooks and review components run inside `AdvancedOrdersProvider` for the
requested advanced orders.

### Review details and defaults

Use the following rules in the submit modal and for the corresponding fields when shown after submission:

| Field | Rendering rule |
| --- | --- |
| Recipient | Link the recipient address to the connected chain's address explorer using the DEX's explorer URL helper. Use the actual recipient, and do not construct a transaction URL for an address. |
| Order ID | When an ID is available, shorten its display with the DEX's identifier utility or a middle ellipsis, for example `0x1234…abcd`. Keep the full value in a tooltip and copy action. Do not invent an ID before submission. |
| Individual trade size | Show only when `form.trades.totalTrades > 1`, with the label **Individual trade size** and `form.trades.inputAmountPerTrade`. |
| Number of trades | Show only when `form.trades.totalTrades > 1`. |
| Expiry | Show a formatted calendar date and time using the DEX's date formatter, rather than a duration or milliseconds. Before submission, derive the estimated date from the current time plus `form.schedule.durationMillis`; after submission, use the order's actual deadline. Respect the timestamp units and the DEX's timezone convention. |
| Limit price | Show for limit-order review modes as appropriate. |
| Minimum amount out | Show for limit execution (`!form.values.isMarketOrder`), including TWAP-limit and SL/TP with a limit enabled. Use `form.trades.minOutputAmountPerTrade`; label it per trade only when there is more than one trade. Hide it for market execution. |
| Trigger price | Show only for Stop-Loss or Take-Profit (`form.values.isTriggerPrice`), not merely because a price field contains a value. |

Use the DEX's existing amount parsing and formatting utilities for every token amount, price, fee, and USD value, including the main input/output summary. Convert `.raw` into the DEX amount type when supported, then format with its significant-digit/compact-number utilities. Avoid long decimal strings and avoid rounding tiny nonzero amounts to a misleading zero. Keep full precision for calculations, transactions, and copy actions; shortening applies only to display.

Initialize disclaimer acceptance to `true`. Show the checked, editable checkbox and disclaimer link; if the user unchecks it, disable submission.

While `useExecution().isPreparingOrder` is true, including allowance fetching, keep review mode visible and show the DEX's loading spinner in the disabled submit button. Use the same loading/disabled behavior on the outer submit-order button via `useSubmitButton()`. Once preparation finishes and execution status is set, show the progress flow.

The examples use `OrderReviewDetails` as a DEX-owned component implementing the table above, with focused Spot hooks and DEX formatting/explorer helpers. It is not an SDK export.

When `useExecution().status` is set **and `isPreparingOrder` is false**, switch from review mode to execution mode:

- Hide review details.
- Hide the confirm/submit button.
- Hide secondary close/cancel buttons in the modal footer.
- Hide the modal title if the swap/progress component already renders the current step title.
- Keep the top-right close button only if the DEX normally allows closing progress modals.
- Render the built progress/swap-flow state from `useExecution()`.

This mirrors the reference submit panel: review details are shown only before submission; progress/success/failure content owns the modal after preparation finishes.

### swap-ui flow

When adopting this optional flow, verify the installed public `SwapFlow` and
`SwapStatus` exports before using the example. `spot-react` exposes its own named
`ExecutionStatus`; map the two enums explicitly because the packages are
versioned independently.

```tsx
import {
  ExecutionStatus,
  useExecution,
  useOrderForm,
} from "@orbs-network/spot-react";
import { SwapFlow, SwapStatus as SwapUiStatus } from "@orbs-network/swap-ui";

function SpotOrderFlow() {
  const {
    status,
    error,
    inputToken,
    outputToken,
    chainId,
    currentStep,
    currentStepIndex,
    totalSteps,
    approvalTxHash,
  } = useExecution();
  const form = useOrderForm();
  const progressTxHash = approvalTxHash;
  const explorerUrl = getDexExplorerUrl(chainId, progressTxHash);

  const swapStatus =
    status === ExecutionStatus.SUCCESS
      ? SwapUiStatus.SUCCESS
      : status === ExecutionStatus.FAILED
        ? SwapUiStatus.FAILED
        : status === ExecutionStatus.LOADING
          ? SwapUiStatus.LOADING
          : undefined;

  return (
    <SwapFlow
      className="spot-order-flow"
      inAmount={form.inputAmount.ui}
      outAmount={form.outputAmount.ui}
      inToken={{ symbol: inputToken?.symbol }}
      outToken={{ symbol: outputToken?.symbol }}
      swapStatus={swapStatus}
      currentStep={{ title: currentStep ? t(`spot.step.${currentStep}`) : t("spot.step.createOrder") }}
      currentStepIndex={currentStepIndex}
      totalSteps={totalSteps}
      components={{
        SrcTokenLogo: <DexTokenLogo token={inputToken} />,
        DstTokenLogo: <DexTokenLogo token={outputToken} />,
        Loader: <DexSpinner />,
        Main: <SwapFlow.Main inUsd={form.inputAmount.usd} outUsd={form.outputAmount.usd} />,
        Success: (
          <SwapFlow.Success
            title={t("spot.orderCreated")}
            footerLink={explorerUrl}
            footerText={explorerUrl ? t("viewOnExplorer") : undefined}
          />
        ),
        Failed: <SwapFlow.Failed error={error?.message} />,
      }}
    />
  );
}
```

Style the `SwapFlow` wrapper with the DEX theme. Do not copy the reference screenshot colors literally unless the integrated DEX already uses that palette; map the accent, surfaces, borders, and backgrounds to the host DEX design.

### `useExecution()` provides:
- `submitOrder` — trigger the order creation flow
- `status` — `ExecutionStatus` (`LOADING`, `SUCCESS`, `FAILED`) or undefined
- `isExecuting` — true through preparation, wallet steps, and submission for the visible attempt; use it to pause that form's obsolete quotes
- `isUnconfirmed`, `checkOrderStatus` — retain an uncertain visible attempt and check its original payload without resubmission; an explicit `startNewOrder()` can retain it in the background and open an independent form
- `hasUnconfirmedExecutions` — show a status-recovery action for unresolved background attempts even when the visible form is new, including while a check runs; call the same `checkOrderStatus` action
- `isCheckingOrderStatus` — a foreground or background status check is running; disable the recovery action until it finishes
- `canDismiss` — permits closing the view during execution; use `startNewOrder()` to release the form. Closing an unconfirmed view must preserve its input and execution snapshot
- `isSuccess`, `isFailed` — terminal flags; advanced-order creation succeeds at acceptance and `order-completed` disables another submission until `startNewOrder()`
- `currentStep` — current step: WRAP, APPROVE, CREATE
- `currentStepIndex` / `totalSteps` — progress tracking
- `executionSteps` — ordered steps required for this execution
- `error` — parsed `{ code, message }` failure for display
- `returnToOrderForm()` — dismisses a definitive failed/rejected execution while preserving the form for retry; active and unconfirmed executions reject the reset
- `startNewOrder()` — resets the visible form and execution; active or unconfirmed attempts retain their original snapshots for background work or status recovery. A stale reset callback returns `false`

Use `phase` when the DEX needs precise progress. It transitions through `idle`,
`preparing`, `wrapping`, `approving`, `signing`, `submitting`, and `success`,
with definitive `failed`/`rejected` and retained `unconfirmed` branches. Map the coarser `status` to
the chosen progress UI. Closing during `isExecuting` may call `startNewOrder()`
to continue that attempt in the background and allow another reviewed order.
Keep the provider mounted so its tasks and callbacks continue.
- `isPreparingOrder` — whether client initialization or allowance preparation is pending
- `inputToken`, `outputToken` — captured selected input and output tokens
- `wrapTxHash`, `approvalTxHash` — confirmed wrapping/approval hashes for explorer links

### `useOrderForm()` provides:
- Amounts: `inputAmount`, `outputAmount`, and `minOutputAmountTotal`, each with `raw`, `ui`, and `usd`
- Prices: `marketPrice`, `limitPrice`, `triggerPrice`, and `tradePrice`
- Trade config: `trades.totalTrades` and structured per-trade amounts
- Timing: `schedule`; exact start and deadline timestamps are assigned by
  the provider's host orchestration through `client.prepareOrder()` after confirmed prerequisites, and
  are available on `PreparedOrder.values`.
- Fees: `fees.raw`, `fees.ui`, `fees.usd`, and `fees.percentage`
- Type: `values.orderVariant`, `values.isMarketOrder`, and `values.isTriggerPrice`
- Validation: `errors`, `isReady`, `notReadyReason`, and `canSubmit`

Use `useClient()` only when review UI also needs configuration such as
`spenderAddress` or `rePermitData`.

```tsx
function SubmitOrderModal({ isOpen, onClose, onCreateAnotherOrder }) {
  const [accepted, setAccepted] = useState(true);
  const { submitOrder, status, error, isPreparingOrder, isUnconfirmed, isCheckingOrderStatus, checkOrderStatus } =
    useExecution();
  const { disabled } = useSubmitButton();

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent>
        {isUnconfirmed ? (
          <div role="status">
            <p>The original order may still complete. Check its status or review another order.</p>
            <Button onClick={checkOrderStatus} disabled={isCheckingOrderStatus}>Check order status</Button>
            <Button onClick={onCreateAnotherOrder}>Create another order</Button>
          </div>
        ) : error ? (
          <ErrorDisplay error={error} onClose={onClose} />
        ) : (
          <>
            {(!status || isPreparingOrder) && (
              <>
                <OrderReviewDetails />

                <DisclaimerAccept accepted={accepted} onAcceptedChange={setAccepted} />
                <Button
                  onClick={submitOrder}
                  disabled={!accepted || disabled || Boolean(isPreparingOrder)}
                  isLoading={isPreparingOrder}
                >
                  Create Order
                </Button>
              </>
            )}
            {status && !isPreparingOrder && <SpotOrderFlow />}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
```

## Cancel Order

Use `useCancelOrder` for per-order cancellation with built-in status tracking:

```tsx
import { useCancelOrder, OrderStatus } from "@orbs-network/spot-react";

function CancelButton({ order }) {
  const { cancelOrder, disabled, isLoading } = useCancelOrder(order);

  if (order.status !== OrderStatus.Open) return null;

  return (
    <button onClick={cancelOrder} disabled={disabled || isLoading}>
      {isLoading ? "Cancelling..." : "Cancel"}
    </button>
  );
}
```

`useCancelOrder(order)` returns:
- `cancelOrder` — async function to trigger cancellation
- `disabled` — `true` when a v2 order is waiting for RePermit configuration
- `isLoading`, `isSuccess`, `isError` — status flags
- `txHash` — transaction hash on success
- `error` — error message on failure

Each order's cancel status is tracked independently, so multiple cancellations can run concurrently.

## Order History

Build order history using `useOrders()` for the list and `useHistoryOrder()` for individual order display. The history query and polling are active only while a component using `useOrders()` is mounted:

History starts after the Spot client configuration succeeds. V2 account-history requests use `swapper`, `chainId`, and `exchange`, without v2 pagination; let `useOrders()` own this fetching. With a configured platform, history also sends `platformId` and uses `exchange=launch`. Otherwise the `exchange` filter uses the configured partner ID, for example `Partners.Quickswap` sends `quick`, with no adapter address appended. When `supportLegacyOrders` is enabled, legacy v1 orders are fetched with the first successful history snapshot and retained while v2 history continues polling.

`useHistoryOrder` returns each amount as `{ raw, ui }`; historical USD values
are intentionally omitted when the service response does not provide them.

```tsx
import {
  OrderStatus,
  useHistoryOrder,
  useOrders,
} from "@orbs-network/spot-react";

function OrderHistorySection() {
  const { data, isLoading, isRefetching, refetch } = useOrders();
  const orders = data?.all ?? [];

  if (isLoading) return <p>Loading orders...</p>;

  return (
    <div>
      <h3>Orders ({orders.length})</h3>
      {/* data also provides open, completed, cancelled, and expired arrays */}
      {orders.map((order) => (
        <OrderPreview key={order.historyKey} order={order} />
      ))}
    </div>
  );
}

function OrderPreview({ order }) {
  // useHistoryOrder(order, inputToken?, outputToken?) — pass tokens for amount formatting
  const derived = useHistoryOrder(order);
  if (!derived) return null;

  return (
    <div>
      <p>#{order.id} — {order.status}</p>
      <p>
        {derived.inputAmount.ui} → minimum {derived.minOutputAmount.ui}
      </p>
      <CancelButton order={order} />
    </div>
  );
}
```

Render executions from `order.fills`, including any partial fills on expired
orders. A V2 chunk can contain pricing or simulation details without a trade.
For a diagnostics panel, check `"metadata" in order.rawOrder` before accessing
`order.rawOrder.metadata.chunks`, which can be absent.

For production DEXes, order history and order fills can grow large. Use the virtualization library already installed in the host app (for example `react-window`, `react-virtual`, or `react-virtuoso`) for both:

- the top-level orders list
- the selected order's fills list

Store only the selected `historyKey` in React state. In details/fills components, look up the current order from `useOrders().data?.all ?? []` by `historyKey`. This keeps the details view live if the order updates while the modal is open and avoids collisions between numeric v1 IDs from different TWAP contracts. If the host app has no virtualization library and adding one is out of scope, keep the list simple but avoid storing a copied selected order object.

```tsx
function OrderHistoryModal() {
  const [selectedOrderKey, setSelectedOrderKey] = useState<string | undefined>();
  const orders = useOrders().data?.all ?? [];
  const selectedOrder = orders.find(
    (order) => order.historyKey === selectedOrderKey,
  );

  return selectedOrder ? (
    <OrderDetails orderId={selectedOrder.id} />
  ) : (
    <FixedSizeList itemCount={orders.length} itemSize={118} itemData={{ orders, setSelectedOrderKey }}>
      {OrderRow}
    </FixedSizeList>
  );
}
```

Order details should use DEX-native accordion/panel rows and fit content height rather than forcing the same tall modal as the list view. Include:

- execution summary
- order info
- order fills
- cancel button for `OrderStatus.Open`
- explorer link for recipient/address fields when available
- copy-to-clipboard feedback for order id / tx hash if the DEX has toasts

Do not render sink URLs in the user-facing modal unless the host product explicitly requests them.

## Helper Hook

```tsx
import {
  useAmountUi,
} from "@orbs-network/spot-react";

// Format wei amount to UI display
const formattedAmount = useAmountUi(decimals, amountWei);
```

## Client Access

`useClient()` exposes the shared initialized client for advanced read access,
including RePermit configuration. Submission must still go through
`useExecution()` so allowance, approval, signing, error handling,
and frozen execution values stay on one supported path.

```tsx
import { useClient } from "@orbs-network/spot-react";

const { data: client, isLoading } = useClient();
const permitData = client?.rePermitData;
```

## Utility Functions

```tsx
import {
  getOrderExecutionRate,   // (srcFilled, dstFilled, srcDecimals, dstDecimals) => rate
  getOrderLimitPriceRate,  // (order, srcDecimals, dstDecimals) => rate
  getTriggerPriceRate,     // (order, srcDecimals, dstDecimals) => rate
  getOrderFillDelayMillis, // (order, config?) => milliseconds
} from "@orbs-network/spot-react";
```

## Constants

```tsx
import {
  DISCLAIMER_URL,
  ORBS_TWAP_FAQ_URL,
  ORBS_SLTP_FAQ_URL,
  ORBS_LOGO,
  ORBS_WEBSITE_URL,
} from "@orbs-network/spot-react";
```

Network names, wrapped-native tokens, and explorer URLs belong to the DEX's
chain configuration. Spot exposes transaction hashes for the host to format.
