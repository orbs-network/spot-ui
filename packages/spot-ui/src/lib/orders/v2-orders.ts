/* eslint-disable @typescript-eslint/no-unused-vars */
/* eslint-disable no-constant-condition */
import {
  getOrderApiEndpoints,
  getApiEndpoint,
} from "../api-config";
import { MAX_UINT_256 } from "../evm-constants";
import {
  OrderStatus,
  OrderVariant,
  OrderV2,
  type OrderV2Chunk,
  Order,
  OrderFill,
} from "../types";
import BN from "bignumber.js";
import { SpotError } from "../errors";
import { SWAP_ORDER_DURATION_MILLIS } from "../order-form/constants";
import { getFilledAmounts, getFilledOrderTimestamp } from "./order-fills";

const getOrderVariant = (order: OrderV2): OrderVariant => {
  const isLimit = BN(order.order.witness.output.limit || 0).gt(1);
  const { stop, triggerLower, triggerUpper } = order.order.witness.output;

  const isLegacyTakeProfit = BN(stop || 0).eq(MAX_UINT_256);
  const isTakeProfit =
    isLegacyTakeProfit || BN(triggerUpper || 0).gt(0);
  const isStopLoss =
    (!isLegacyTakeProfit && BN(stop || 0).gt(0)) ||
    BN(triggerLower || 0).gt(0);
  const chunkAmount = BN(order.order.witness.input.amount);
  const chunks =
    order.metadata.expectedChunks ||
    (chunkAmount.gt(0)
      ? BN(order.order.witness.input.maxAmount).div(chunkAmount).toNumber()
      : 1);

  if (isTakeProfit) {
    return isLimit ? OrderVariant.TAKE_PROFIT_LIMIT : OrderVariant.TAKE_PROFIT_MARKET;
  }

  if (isStopLoss) {
    return isLimit ? OrderVariant.STOP_LOSS_LIMIT : OrderVariant.STOP_LOSS_MARKET;
  }

  // Swap intents have no module marker in the protocol. Use their signed
  // lifetime, rather than the service timestamp, which follows wallet signing.
  const startSeconds = Number(order.order.witness.start);
  const deadlineSeconds = Number(order.order.deadline);
  if (
    chunks === 1 && order.order.witness.epoch === 0 &&
    chunkAmount.gt(0) && chunkAmount.eq(order.order.witness.input.maxAmount) &&
    BN(order.order.witness.output.limit || 0).gt(0) &&
    Number.isSafeInteger(startSeconds) && startSeconds > 0 &&
    Number.isSafeInteger(deadlineSeconds) &&
    (deadlineSeconds - startSeconds) * 1000 === SWAP_ORDER_DURATION_MILLIS
  ) {
    return OrderVariant.SWAP;
  }

  if (!isLimit) {
    return OrderVariant.TWAP_MARKET;
  }
  if (chunks > 1 && isLimit) {
    return OrderVariant.TWAP_LIMIT;
  }

  if (isLimit) {
    return OrderVariant.LIMIT;
  }

  return OrderVariant.TWAP_MARKET;
};

const getProgress = (order: OrderV2, type: OrderVariant) => {
  const successChunks =
    order.metadata.chunks?.filter((chunk) => chunk.status === "success")
      .length || 0;
  // The signed swap shape proves there is one chunk even if older service
  // responses omit expectedChunks. A successful chunk is still required.
  const totalChunks = order.metadata.expectedChunks || (type === OrderVariant.SWAP ? 1 : 0);
  if (!totalChunks) return 0;
  const progress = BN(successChunks).dividedBy(totalChunks).toNumber();

  if (successChunks >= totalChunks) return 100;
  if (progress <= 0) return 0;

  return Number((progress * 100).toFixed(2));
};

const getStatus = (order: OrderV2, progress: number) => {
  const status = typeof order.metadata.status === "string"
    ? order.metadata.status.trim().toLowerCase()
    : "";
  const description = typeof order.metadata.description === "string"
    ? order.metadata.description.trim().toLowerCase()
    : "";

  if (
    ["cancelled", "canceled"].includes(status) ||
    description === "cancelled by contract" ||
    description === "canceled by contract"
  )
    return OrderStatus.Cancelled;
  if (status === "completed" || progress === 100)
    return OrderStatus.Completed;

  const deadlineMillis = Number(order.order.deadline) * 1000;
  // The service finalizes expired orders as failed or partially_completed,
  // depending on whether any chunks filled before the deadline.
  if (
    ["expired", "failed", "partially_completed"].includes(status) &&
    Number.isFinite(deadlineMillis) && deadlineMillis <= Date.now()
  ) {
    return OrderStatus.Expired;
  }
  // Missing or new service statuses are not proof of expiry. A later lookup
  // may still index a fill that executed before the signed deadline.
  return OrderStatus.Open;
};

const isFilledChunk = (
  chunk: OrderV2Chunk,
): chunk is OrderV2Chunk & Pick<OrderFill, "inAmount" | "outAmount" | "txHash"> =>
  chunk.status === "success" &&
  typeof chunk.inAmount === "string" &&
  typeof chunk.outAmount === "string" &&
  typeof chunk.txHash === "string";

const getFills = (order: OrderV2): OrderFill[] => {
  const chunks =
    order.metadata.chunks?.filter(isFilledChunk) || [];
  return chunks
    .map((chunk) => ({
      inAmount: chunk.inAmount,
      outAmount: chunk.outAmount,
      timestamp: new Date(chunk.timestamp).getTime(),
      txHash: chunk.txHash,
    }))
    .sort((a, b) => a.timestamp - b.timestamp);
};

const getOrderDollarValueIn = (order: OrderV2) => {
  const amount = BN(order.metadata.displayOnlyInputTokenPriceUSD || 0);
  return amount.isFinite() ? amount.dividedBy(1e18).toFixed() : "0";
};

const getDstMinAmountPerTrade = (order: OrderV2, type: OrderVariant) => {
  return type !== OrderVariant.SWAP && BN(order.order.witness.output.limit || 0).eq(1)
    ? ""
    : order.order.witness.output.limit;
};

type Amounts = {
  dstMinAmountPerTrade: string;
  triggerPricePerTrade: string;
  dstMinAmountTotal: string;
};

const getAmounts = (order: OrderV2, dstMinAmountPerTrade: string): Amounts => {
  const { triggerLower = "0", triggerUpper = "0" } = order.order.witness.output;

  const totalTradesAmount = order.metadata.expectedChunks || 1;
  const isTakeProfitOrder = BN(triggerUpper || 0).gt(0);

  return {
    dstMinAmountPerTrade,
    triggerPricePerTrade: isTakeProfitOrder ? triggerUpper : triggerLower,
    dstMinAmountTotal: dstMinAmountPerTrade
      ? BN(dstMinAmountPerTrade).multipliedBy(totalTradesAmount).toFixed()
      : "",
  };
};

export const buildV2Order = (order: OrderV2): Order => {
  const type = getOrderVariant(order);
  const progress = getProgress(order, type);

  const dstMinAmountPerTrade = getDstMinAmountPerTrade(order, type);
  const totalTradesAmount = order.metadata.expectedChunks || 1;
  const fills = getFills(order);
  const filledAmounts = getFilledAmounts(fills);
  return {
    id: order.hash,
    hash: order.hash,
    version: 2,
    historyKey: `2:${order.order.witness.chainid}:${order.hash.toLowerCase()}`,
    type,
    maker: order.order.witness.swapper,
    progress,
    srcAmountFilled: filledAmounts.input || "",
    dstAmountFilled: filledAmounts.output || "",
    fills,
    srcTokenAddress: order.order.witness.input.token,
    dstTokenAddress: order.order.witness.output.token,
    orderDollarValueIn: getOrderDollarValueIn(order),
    fillDelay: order.order.witness.epoch * 1000,
    deadline: Number(order.order.deadline) * 1000,
    createdAt: new Date(order.timestamp).getTime(),
    srcAmount: order.order.witness.input.maxAmount,
    srcAmountPerTrade: order.order.witness.input.amount,
    totalTradesAmount,
    isMarketPrice: type !== OrderVariant.SWAP && BN(dstMinAmountPerTrade || 0).lte(1),
    chainId: order.order.witness.chainid,
    filledOrderTimestamp: getFilledOrderTimestamp(fills, totalTradesAmount),
    status: getStatus(order, progress),
    repermitDigest: order.metadata.repermitDigest,
    isTriggerPrice:
      type === OrderVariant.TAKE_PROFIT_MARKET ||
      type === OrderVariant.TAKE_PROFIT_LIMIT ||
      type === OrderVariant.STOP_LOSS_LIMIT ||
      type === OrderVariant.STOP_LOSS_MARKET,
    rawOrder: order,
    ...getAmounts(order, dstMinAmountPerTrade),
  };
};

interface OrdersApiPayload {
  orders: unknown[];
}

const reportInvalidOrders = (
  count: number,
  source: string,
): void => {
  if (count === 0) return;
  console.warn(
    `Skipped ${count} invalid order history ${count === 1 ? "item" : "items"} from ${source}`,
  );
};

const parseOrdersPayload = (
  payload: unknown,
): OrdersApiPayload => {
  if (
    !payload ||
    typeof payload !== "object" ||
    !Array.isArray((payload as { orders?: unknown }).orders)
  ) {
    throw new SpotError("INVALID_RESPONSE", "Invalid order history response: missing orders array");
  }

  return {
    orders: (payload as { orders: unknown[] }).orders,
  };
};

const readOrdersPayload = async (
  response: Response,
  signal?: AbortSignal,
): Promise<OrdersApiPayload> => {
  let payload: unknown;
  try {
    payload = await response.json();
  } catch (error) {
    if (signal?.aborted || (error instanceof Error && error.name === "AbortError")) throw error;
    throw new SpotError("INVALID_RESPONSE", "Invalid order history response: unable to decode JSON", {
      cause: error,
      status: response.status,
    });
  }
  signal?.throwIfAborted();
  return parseOrdersPayload(payload);
};

/** Fetches one v2 order by its full hash, without loading account history. */
export const getOrder = async ({ orderId, chainId, signal, apiUrl }: {
  orderId: string;
  chainId: number;
  signal?: AbortSignal;
  apiUrl?: string;
}): Promise<Order | undefined> => {
  if (!orderId.trim()) throw new SpotError("INVALID_ARGUMENT", "An order ID is required");
  // The full order hash already binds the signed exchange.
  const query = new URLSearchParams({ hash: orderId, chainId: String(chainId) });
  const endpoint = getApiEndpoint(apiUrl);
  let response: Response;
  try {
    response = await fetch(`${endpoint}/orders?${query}`, { signal, cache: "no-store" });
  } catch (error) {
    if (signal?.aborted || (error instanceof Error && error.name === "AbortError")) throw error;
    throw new SpotError("ORDER_LOOKUP_FAILED", error instanceof Error ? error.message : "Failed to fetch order", { cause: error });
  }
  if (!response.ok) throw new SpotError("ORDER_LOOKUP_FAILED", `Failed to fetch order: ${response.status}`, { status: response.status });
  const { orders } = await readOrdersPayload(response, signal);
  // The service's hash filter accepts substrings. Require an exact identity
  // match before a response can complete the submitted swap.
  for (const raw of orders) {
    if (!raw || typeof raw !== "object" ||
      typeof (raw as OrderV2).hash !== "string" ||
      (raw as OrderV2).hash.toLowerCase() !== orderId.toLowerCase()) continue;
    try {
      const order = buildV2Order(raw as OrderV2);
      if (order.chainId === chainId) return order;
    } catch (error) {
      throw new SpotError("INVALID_RESPONSE", "Invalid order lookup response", { cause: error, status: response.status });
    }
  }
  return undefined;
};

const fetchOrdersForTarget = async ({
  endpoint,
  chainId,
  signal,
  account,
  partner,
  platformId,
  page,
  limit,
  rejectInvalidOrders,
}: {
  endpoint: string;
  chainId?: number;
  signal?: AbortSignal;
  account?: string;
  partner?: string;
  platformId?: string;
  page?: number;
  limit?: number;
  rejectInvalidOrders?: boolean;
}): Promise<Order[]> => {
  const query = new URLSearchParams();
  if (account !== undefined) query.set("swapper", account);
  if (chainId !== undefined) query.set("chainId", chainId.toString());
  if (partner !== undefined) query.set("exchange", partner);
  if (platformId !== undefined) query.set("platformId", platformId);
  if (page !== undefined) query.set("page", page.toString());
  if (limit !== undefined) query.set("limit", limit.toString());

  let response: Response;
  try {
    response = await fetch(`${endpoint}/orders${query.size ? `?${query}` : ""}`, { signal });
  } catch (error) {
    if (signal?.aborted || (error instanceof Error && error.name === "AbortError")) throw error;
    throw new SpotError("HISTORY_FAILED", error instanceof Error ? error.message : "Failed to fetch order history", { cause: error });
  }
  if (!response.ok) {
    throw new SpotError("HISTORY_FAILED",
      `Failed to fetch order history from ${endpoint}: ${response.status}`,
      { status: response.status },
    );
  }

  const payload = await readOrdersPayload(response, signal);
  let invalidOrders = 0;
  const orders = payload.orders.flatMap((rawOrder) => {
    try {
      return [buildV2Order(rawOrder as OrderV2)];
    } catch (cause) {
      if (rejectInvalidOrders) {
        throw new SpotError("INVALID_RESPONSE", "Invalid order history response: an order could not be normalized", {
          cause,
          status: response.status,
        });
      }
      invalidOrders++;
      return [];
    }
  });
  reportInvalidOrders(invalidOrders, endpoint);

  return orders;
};

const throwAbortError = (): never => {
  const error = new Error("Order history request aborted");
  error.name = "AbortError";
  throw error;
};

export const getOrders = async ({
  chainId,
  signal,
  account,
  partner,
  platformId,
  page,
  limit,
  getv1orders = true,
  rejectInvalidOrders = false,
  apiUrl,
}: {
  chainId?: number;
  signal?: AbortSignal;
  account?: string;
  partner?: string;
  platformId?: string;
  page?: number;
  limit?: number;
  getv1orders?: boolean;
  rejectInvalidOrders?: boolean;
  apiUrl?: string;
}): Promise<Order[]> => {
  const targetResults = await Promise.allSettled(
    getOrderApiEndpoints(getv1orders, apiUrl).map((endpoint) =>
      fetchOrdersForTarget({
        endpoint,
        chainId,
        signal,
        account,
        partner,
        platformId,
        page,
        limit,
        rejectInvalidOrders,
      }),
    ),
  );

  if (signal?.aborted) throwAbortError();

  const successfulTargets = targetResults.filter(
    (result): result is PromiseFulfilledResult<Order[]> =>
      result.status === "fulfilled",
  );
  if (!successfulTargets.length) {
    const firstFailure = targetResults.find(
      (result): result is PromiseRejectedResult =>
        result.status === "rejected",
    );
    throw firstFailure?.reason instanceof Error
      ? firstFailure.reason
      : new SpotError("HISTORY_FAILED", "Failed to fetch order history", { cause: firstFailure?.reason });
  }

  const ordersByHistoryKey = new Map<string, Order>();
  for (const order of successfulTargets.flatMap((result) => result.value)) {
    if (!ordersByHistoryKey.has(order.historyKey)) {
      ordersByHistoryKey.set(order.historyKey, order);
    }
  }

  return Array.from(ordersByHistoryKey.values());
};
