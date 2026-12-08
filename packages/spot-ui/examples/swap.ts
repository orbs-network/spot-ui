// Host-owned swap flow with a quote-based UI preview.
// Existing DEX wallet flows should start with router-swap.ts instead.
import {
  type Order,
  type Address,
  type SpotClient,
  type SwapQuote,
  type Token,
} from "@orbs-network/spot-ui";
import { selectQuoteForSigning } from "./router-swap";
import type { InlineWalletClient } from "./inline-signing";

export interface SwapPreview {
  client: SpotClient;
  account: Address;
  inputToken: Token;
  outputToken: Token;
  quote: SwapQuote;
}

/** Quote for review using the host's token metadata; this does not open the wallet. */
export async function createSwapPreview(params: {
  client: SpotClient;
  account: Address;
  /** Protocol ERC-20 input; use the configured wrapped token for a native selection. */
  inputToken: Token;
  outputToken: Token;
  /** Integer base units, converted with the host's wallet/token library. */
  inputAmountRaw: string;
  /** DEX percentage: 0.5 means 0.5%, signed as 50 basis points. */
  slippage?: number;
  signal?: AbortSignal;
}): Promise<SwapPreview> {
  const { client, account, inputToken, outputToken, slippage = 0.5 } = params;
  if (!Number.isFinite(slippage) || slippage < 0 || slippage >= 100) {
    throw new Error("UI slippage must be at least 0 and less than 100%");
  }
  const { inputAmountRaw } = params;
  if (!/^\d+$/.test(inputAmountRaw) || BigInt(inputAmountRaw) <= 0n) {
    throw new Error("Enter a positive input amount");
  }
  const quote = await client.getQuote({
    inToken: inputToken.address,
    outToken: outputToken.address,
    inAmount: inputAmountRaw,
    user: account,
    slippage,
    signal: params.signal,
  });
  // Display quote.request.inAmount, quote.netAmountOut, and quote.minimumAmountOut
  // using the host's formatter and these tokens' decimals. Keep the minimum unchanged.
  // Output-target callers supply outAmount instead of inAmount; the server-resolved
  // quote.request.inAmount is the spend, and quote.requestedOutAmount retains the target.
  return { client, account, inputToken, outputToken, quote };
}

/** After confirmed host wrapping/approval, prepare the reviewed fixed input. Resolves at acceptance. */
export async function submitReviewedSwap(
  preview: SwapPreview,
  walletClient: InlineWalletClient,
  signal?: AbortSignal,
): Promise<Order> {
  const { client, account, quote, inputToken, outputToken } = preview;
  if (quote.request.inToken.toLowerCase() !== inputToken.address.toLowerCase() ||
    quote.request.outToken.toLowerCase() !== outputToken.address.toLowerCase()) {
    throw new Error("Swap quote does not match the reviewed token pair");
  }
  const acceptedQuote = await selectQuoteForSigning(client, quote, signal);
  const prepared = await client.prepareSwap({ quote: acceptedQuote, account, signal });
  signal?.throwIfAborted();
  const { signerAddress, typedData } = prepared.signingRequest;
  const signature = await walletClient.signTypedData({ ...typedData, account: signerAddress });
  return client.submitSwap(prepared.order, signature, { signal });
}
