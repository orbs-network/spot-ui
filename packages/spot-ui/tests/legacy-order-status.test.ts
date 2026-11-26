import { afterEach, describe, expect, it, vi } from "vitest";
import { getOrders } from "../src/lib/orders/v1-orders";
import { OrderStatus } from "../src/lib/types";

afterEach(() => vi.unstubAllGlobals());

describe("legacy history cancellation", () => {
  it.each(["CANCELED", "CANCELLED"])("loads a %s order as cancelled", async (status) => {
    const address = "0x688c027b0f7facefcba73e472900d28c12c5bdf4";
    const fetchMock = vi.fn(async (_url: string, options: RequestInit) => {
      const { query } = JSON.parse(options.body as string) as { query: string };
      const data = query.includes("orderCreateds")
        ? { orderCreateds: [{
            Contract_id: "2141", twapAddress: address, exchange: "0xexchange",
            ask_srcAmount: "100", ask_srcBidAmount: "100", ask_dstMinAmount: "2",
            ask_deadline: Math.floor(Date.now() / 1000) + 3600,
            timestamp: "2026-11-25T05:16:05.000Z",
          }] }
        : query.includes("orderFilleds")
          ? { orderFilleds: [{ TWAP_id: "2141", twapAddress: address, exchange: "0xexchange", srcAmountIn: "100", dstAmountOut: "200", timestamp: "2026-11-25T05:17:05.000Z", transactionHash: "0xfill" }] }
          : { statusNews: [{ twapId: "2141", twapAddress: address, status }] };
      return { ok: true, json: async () => ({ data }) };
    });
    vi.stubGlobal("fetch", fetchMock);

    const orders = await getOrders({ chainId: 137 });
    expect(orders).toHaveLength(1);
    expect(orders[0].progress).toBe(100);
    expect(orders[0].status).toBe(OrderStatus.Cancelled);
  });
});
