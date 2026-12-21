import { snapshotSwapQuote, type SwapQuote } from "./quote";
import { eqIgnoreCase, isNativeAddress } from "./utils";
import { SpotError } from "./errors";
import { getSlippageBps } from "./swap-amounts";

/** Reviewed quote and connected signer shared by validation and wallet orchestration. */
export interface ReviewedSwapInput {
  /** Quote for the same client chain, partner, and platform; its request supplies the pair, input, and slippage. */
  quote: SwapQuote;
  /** Connected signer and output recipient, independent of the quote's preview user. */
  userAddress: string;
}

interface ValidationContext {
  chainId: number;
  partner: string;
  platform?: string;
  account: string;
}

// Only snapshots created and validated here can reuse a result. External frozen
// objects can still contain getters, so Object.isFrozen alone is not sufficient.
const validatedQuotes = new WeakMap<SwapQuote, ValidationContext>();

const validateSwapQuote = (
  quote: SwapQuote,
  userAddress: string,
  chainId: number,
  partner: string,
  platform?: string,
): void => {
  if (!quote.request || quote.request.chainId !== chainId || quote.request.partner !== partner ||
      quote.request.platform !== platform || (quote.platform !== undefined && quote.platform !== platform)) {
    throw new SpotError("QUOTE_CONTEXT_MISMATCH", "Swap quote does not match the client chain, partner, or platform");
  }
  for (const address of [quote.request.inToken, quote.request.outToken, userAddress]) {
    if (typeof address !== "string" || !/^0x[0-9a-f]{40}$/i.test(address)) {
      throw new SpotError("INVALID_ARGUMENT", "Invalid swap token or signer address");
    }
  }
  if (isNativeAddress(quote.request.inToken) || isNativeAddress(userAddress)) {
    throw new SpotError("UNSUPPORTED_SWAP", "Swap input must be the host's wrapped token and the signer must be nonzero");
  }
  if (eqIgnoreCase(quote.request.inToken, quote.request.outToken)) {
    throw new SpotError("UNSUPPORTED_SWAP", "Swap input and output tokens must be different");
  }
  for (const amount of [quote.request.inAmount, quote.netAmountOut, quote.minimumAmountOut]) {
    if (typeof amount !== "string" || !/^\d+$/.test(amount) || BigInt(amount) <= BigInt(0)) {
      throw new SpotError("INVALID_AMOUNT", "Swap amounts must be positive integer base-unit amounts");
    }
  }
  if (BigInt(quote.minimumAmountOut) > BigInt(quote.netAmountOut)) {
    throw new SpotError("INVALID_QUOTE", "Swap minimum exceeds the net quote");
  }
  if (quote.requestedOutAmount !== undefined &&
    (typeof quote.requestedOutAmount !== "string" || !/^\d+$/.test(quote.requestedOutAmount) ||
      BigInt(quote.requestedOutAmount) <= BigInt(0) ||
      BigInt(quote.minimumAmountOut) < BigInt(quote.requestedOutAmount))) {
    throw new SpotError("INVALID_QUOTE", "Swap minimum does not cover the requested output amount");
  }
  getSlippageBps(quote.request.slippage);
};

/** Capture once before wallet work; later preparation reuses the validated immutable input. */
export const captureValidatedSwap = (
  quote: SwapQuote,
  userAddress: string,
  chainId: number,
  partner: string,
  platform?: string,
): ReviewedSwapInput => {
  const context = quote && validatedQuotes.get(quote);
  if (context && context.chainId === chainId && context.partner === partner && context.platform === platform &&
    typeof userAddress === "string" && context.account === userAddress.toLowerCase()) {
    return { quote, userAddress };
  }
  if (!quote?.request) {
    throw new SpotError("QUOTE_CONTEXT_MISMATCH", "Swap quote does not match the client chain, partner, or platform");
  }
  const reviewedQuote = snapshotSwapQuote(quote);
  validateSwapQuote(reviewedQuote, userAddress, chainId, partner, platform);
  validatedQuotes.set(reviewedQuote, { chainId, partner, platform, account: userAddress.toLowerCase() });
  return { quote: reviewedQuote, userAddress };
};
