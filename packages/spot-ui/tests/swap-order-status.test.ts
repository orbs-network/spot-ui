import { afterEach, describe, expect, it, vi } from "vitest";
import { getOrder } from "../src/lib/orders/v2-orders";
import { OrderStatus, OrderVariant } from "../src/lib/types";

const hash = `0x${"a".repeat(64)}`;
const deadline = 1_900_000_180;
const rawOrder = () => ({
  hash,
  timestamp: new Date((deadline - 180) * 1000).toISOString(),
  order: {
    deadline: String(deadline),
    witness: {
      start: String(deadline - 180), epoch: 0, chainid: 137, swapper: "0xmaker",
      input: { token: "0xin", amount: "100", maxAmount: "100" },
      output: { token: "0xout", limit: "90" },
    },
  },
  metadata: { status: "pending", chunks: [] as object[] },
});
const success = { status: "success", inAmount: "100", outAmount: "95", timestamp: "2030-03-17T17:46:00Z", txHash: "0xfill" };

const lookup = async (order: object) => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ orders: [order] })));
  return getOrder({ orderId: hash, chainId: 137, apiUrl: "https://orders.example" });
};

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("swap completion with incomplete service metadata", () => {
  it("recognizes a successful single-chunk swap without expectedChunks", async () => {
    const raw = rawOrder();
    raw.metadata.chunks = [success];
    const order = await lookup(raw);
    expect(order).toMatchObject({ type: OrderVariant.SWAP, status: OrderStatus.Completed, progress: 100, srcAmountFilled: "100", dstAmountFilled: "95", totalTradesAmount: 1 });
    expect(order?.fills).toHaveLength(1);
  });

  it("preserves expired chunk metadata without creating a fill", async () => {
    vi.useFakeTimers();
    vi.setSystemTime((deadline + 60) * 1000);
    const raw = rawOrder();
    const chunk = {
      status: "error", timestamp: success.timestamp, oraclePricingData: [],
      transferFeeEstimation: { error: "output token simulation failed", hasFeeOnTransfer: false },
    };
    raw.metadata.status = "failed";
    raw.metadata.chunks = [chunk];
    expect(await lookup(raw)).toMatchObject({
      status: OrderStatus.Expired, progress: 0, fills: [], rawOrder: { metadata: { chunks: [chunk] } },
    });
  });

  it("keeps an unconfirmed swap open after its deadline", async () => {
    vi.useFakeTimers();
    vi.setSystemTime((deadline + 60) * 1000);
    const raw = rawOrder();
    raw.metadata.chunks = [{ ...success, status: "taken" }];
    expect(await lookup(raw)).toMatchObject({ status: OrderStatus.Open, progress: 0, fills: [] });
  });

  it("does not infer completion for a multi-chunk order", async () => {
    const raw = rawOrder();
    raw.order.witness.input.maxAmount = "200";
    raw.metadata.chunks = [success];
    expect(await lookup(raw)).toMatchObject({ status: OrderStatus.Open, progress: 0 });
  });

  it("continues to honor a service-completed status without chunks", async () => {
    const raw = rawOrder();
    raw.metadata.status = "completed";
    expect(await lookup(raw)).toMatchObject({ status: OrderStatus.Completed });
  });

  it.each(["CANCELED", "CANCELLED"])("honors %s even when progress is 100%", async (status) => {
    const raw = rawOrder();
    raw.metadata.status = status;
    raw.metadata.chunks = [success];
    expect(await lookup(raw)).toMatchObject({ status: OrderStatus.Cancelled, progress: 100, srcAmountFilled: "100" });
  });

  it("honors contract cancellation descriptions even when progress is 100%", async () => {
    const raw = rawOrder();
    const metadata = { ...raw.metadata, description: "Cancelled by contract", chunks: [success] };
    expect(await lookup({ ...raw, metadata })).toMatchObject({ status: OrderStatus.Cancelled, progress: 100 });
  });
});
