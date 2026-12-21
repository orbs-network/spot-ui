import {
  isQuoteFresh,
  SpotError,
  type SwapQuote,
  type PrepareOrderParams,
  type PrepareSwapParams,
  type PreparedOrder,
  type PreparedSwap,
  type SpotClient,
  type CalculatedOrderForm,
} from "@orbs-network/spot-ui";
import {
  captureValidatedOrderForm,
  bindSubmittedOrderAnalytics,
  captureValidatedSwap,
  getQuoteAnalyticsContext,
  type SpotAnalytics,
} from "@orbs-network/spot-ui/internal";
import { createOperationAnalytics } from "../analytics";
import { createOrderExecutionSession } from "./session";
import { observe } from "./observe";
import { waitForOrder } from "./wait-for-order";
import type { OrderExecutionUpdate, OrderWalletInteractions, SignableOrder } from "./progress";
import type { OrderExecution, SwapExecution } from "./types";

/** React/demo-owned wallet orchestration inputs; the core client stays wallet-independent. */
export interface CreateOrderExecutionParams extends PrepareOrderParams {
  walletInteractions: OrderWalletInteractions;
  signal?: AbortSignal;
}

export interface CreateSwapExecutionParams extends PrepareSwapParams {
  walletInteractions: OrderWalletInteractions;
}

const retainProgressSnapshot = <T extends SignableOrder>(
  reporter: SpotAnalytics,
  original: OrderExecutionUpdate<T>,
  snapshot: OrderExecutionUpdate<T>,
): void => {
  if (original.order && snapshot.order) bindSubmittedOrderAnalytics(snapshot.order, reporter);
};

const invalidReview = (analytics: SpotAnalytics, error: unknown): never => {
  observe(() => analytics.onExecutionRequest());
  observe(() => analytics.onExecutionError(error, "preparing"));
  throw error;
};

/** Internal React/demo runner. All protocol preparation and submission use the public client API. */
export const createHostOrderExecution = (
  client: SpotClient,
  params: CreateOrderExecutionParams,
): OrderExecution => {
  const reporter = createOperationAnalytics({
    account: params.account, chainId: client.chainId, partner: client.partner, orderType: params.form?.orderType,
    inputTokenAddress: params.inputTokenAddress, outputTokenAddress: params.outputTokenAddress,
    inputAmountRaw: params.form?.inputAmount?.raw, displayFeePercent: params.form?.fees?.percentage,
  }, client);
  let form: CalculatedOrderForm;
  try { form = captureValidatedOrderForm(params); }
  catch (error) { return invalidReview(reporter, error); }
  const { account, inputTokenAddress, outputTokenAddress, walletInteractions, signal } = params;
  return createOrderExecutionSession<PreparedOrder>({
    account, inputTokenAddress, inputAmountRaw: form.inputAmount.raw, walletInteractions, signal,
    prepareOrder: () => client.prepareOrder({ form, account, inputTokenAddress, outputTokenAddress }),
  }, {
    client, analytics: reporter, waitForCompletionOnRun: false,
    onProgressSnapshot: (original, snapshot) => retainProgressSnapshot(reporter, original, snapshot),
    submitOrder: (order, signature, options) => client.submitOrder(order, signature, options),
    settleOrder: (order, onProgress, signal) => waitForOrder({ client, order, onProgress, signal, analytics: reporter }),
  });
};

/** Select the quote after wallet prerequisites, while the reviewed spending amount is fixed. */
async function selectQuoteForSigning(
  client: SpotClient, reviewed: SwapQuote, account: string, reporter: SpotAnalytics, signal?: AbortSignal,
): Promise<SwapQuote> {
  if (isQuoteFresh(reviewed)) {
    observe(() => reporter.onQuoteSuccess({
      reused: true, context: getQuoteAnalyticsContext(reviewed.request), feeAmountRaw: reviewed.feeAmount,
    }));
    return reviewed;
  }

  const request = reviewed.request;
  const refreshed = await client.getQuote({ ...request, signal });
  signal?.throwIfAborted();
  const { quote } = captureValidatedSwap(refreshed, account, client.chainId, client.partner, client.platform);
  const next = quote.request;
  if (next.inToken.toLowerCase() !== request.inToken.toLowerCase() ||
    next.outToken.toLowerCase() !== request.outToken.toLowerCase() ||
    next.inAmount !== request.inAmount || next.slippage !== request.slippage ||
    typeof next.user !== "string" || typeof request.user !== "string" ||
    next.user.toLowerCase() !== request.user.toLowerCase() ||
    (next.dexMinAmountOut ?? "-1") !== (request.dexMinAmountOut ?? "-1")) {
    throw new SpotError("QUOTE_CONTEXT_MISMATCH", "Final swap quote does not match the reviewed request");
  }
  if (BigInt(quote.minimumAmountOut) < BigInt(reviewed.minimumAmountOut)) {
    const error = new SpotError("QUOTE_MINIMUM_DECREASED", "Swap minimum output decreased. Review a fresh quote before signing.");
    observe(() => reporter.onQuoteValidationError(error, {
      reviewedMinimumOutputAmountRaw: reviewed.minimumAmountOut, freshMinimumOutputAmountRaw: quote.minimumAmountOut,
    }));
    throw error;
  }
  return reviewed.requestedOutAmount === undefined ? quote : { ...quote, requestedOutAmount: reviewed.requestedOutAmount };
}

/** Internal swap UI runner; the DEX owns wallet sequencing and status polling. */
export const createHostSwapExecution = (
  client: SpotClient,
  params: CreateSwapExecutionParams,
): SwapExecution => {
  const reporter = createOperationAnalytics({
    account: params.account, chainId: client.chainId, partner: client.partner, orderType: "SWAP",
    inputTokenAddress: params.quote?.request?.inToken, outputTokenAddress: params.quote?.request?.outToken,
    inputAmountRaw: params.quote?.request?.inAmount,
  }, client);
  let reviewed: ReturnType<typeof captureValidatedSwap>;
  try { reviewed = captureValidatedSwap(params.quote, params.account, client.chainId, client.partner, client.platform); }
  catch (error) { return invalidReview(reporter, error); }
  const { account, walletInteractions, signal } = params;
  return createOrderExecutionSession<PreparedSwap>({
    account, inputTokenAddress: reviewed.quote.request.inToken, inputAmountRaw: reviewed.quote.request.inAmount,
    walletInteractions, signal,
    prepareOrder: async signal => {
      const quote = await selectQuoteForSigning(client, reviewed.quote, account, reporter, signal);
      return client.prepareSwap({ quote, account, signal });
    },
  }, {
    client, analytics: reporter, waitForCompletionOnRun: true,
    onProgressSnapshot: (original, snapshot) => retainProgressSnapshot(reporter, original, snapshot),
    submitOrder: (order, signature, options) => client.submitSwap(order, signature, options),
    settleOrder: (order, onProgress, signal) => waitForOrder({ client, order, onProgress, signal, analytics: reporter }),
  });
};
