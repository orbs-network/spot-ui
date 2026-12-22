import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchSwapQuote } from "../src/lib/quote-request";
import { createClient, getOrders, Partners, type Hex, type RePermitData, type RePermitOrder } from "../src/index";

vi.mock("../src/lib/spot-config", () => ({
  fetchProtocolFeeBps: async (_chainId: number, partner: string) => partner === "launch" ? 15 : 25,
}));

const productionApi = "https://order-sink-v2.orbs.network";
const customApi = "https://custom-orders.example/v2";
const account = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const inputToken = "0x1111111111111111111111111111111111111111";
const outputToken = "0x2222222222222222222222222222222222222222";
const spender = "0x3333333333333333333333333333333333333333";
const adapter = "0x4444444444444444444444444444444444444444";
const signature: Hex = `0x${"ab".repeat(64)}00`;
const orderId = `0x${"f".repeat(64)}`;
const quoteParams = { inToken: inputToken, outToken: outputToken, inAmount: "10", user: account, slippage: 0.5 };
const quotePayload = { amountOut: "20", netAmountOut: "20", minimumAmountOut: "18", feeAmount: "0" };

const configuration = (chainId = 137): RePermitData => ({
  domain: { name: "RePermit", version: "1", chainId, verifyingContract: spender },
  primaryType: "Order", types: { Order: [{ name: "nonce", type: "uint256" }] },
  order: {
    permitted: { token: inputToken, amount: "0" }, spender, nonce: "0", deadline: "0",
    witness: {
      reactor: spender, executor: spender, exchange: { adapter, ref: adapter, share: 0, data: "0x" },
      swapper: account, nonce: "0", deadline: "0", chainid: chainId,
      exclusivity: 0, epoch: 0, slippage: 0, freshness: 0,
      input: { token: inputToken, amount: "0", maxAmount: "0" },
      output: { token: outputToken, limit: "0", recipient: account },
    },
  },
});

describe("order-service endpoint routing", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2030-01-01T00:00:00Z"));
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it("preserves the platform quote breakdown separately from the request partner", async () => {
    const payload = {
      partner: "QuickSwap", platform: "denisDex", amountIn: "10000000", amountOut: "176120146236736439692",
      protocolFeeBps: 25, protocolFeeAddress: "0xd207DC6a6dA88f27c8DB78201F974161b1d84b1f",
      protocolFeeAmount: "440300365591841099",
      platformFeeBps: 30.1, platformFeeAddress: "0xDF4b9533cFa8544f5AE505C3CfaA27807F373486",
      platformFeeAmount: "530121640172576683", feeAmount: "970422005764417782",
      netAmountOut: "175149724230972021910", minimumAmountOut: "174273975609817161800",
      minimumAmountOutUsd: "9.89", netAmountOutUsd: "9.94", priceImpactPercentage: "0.5510", source: "oracle",
    };
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(Response.json(configuration(42161)))
      .mockResolvedValueOnce(Response.json({ trading_fee_tenths_bps: 301 }))
      .mockResolvedValueOnce(Response.json(payload)));
    const client = await createClient(Partners.Quick, 42161, { platform: payload.platform, disableAnalytics: true });
    const quote = await client.getQuote({ ...quoteParams, inAmount: payload.amountIn });
    expect(quote).toMatchObject(payload);
    expect(quote.request).toMatchObject({ partner: "launch", platform: payload.platform, inAmount: payload.amountIn });
  });

  it("uses fractional platform bps directly and keeps quote signing data out of the SDK quote", async () => {
    const payload = {
      ...quotePayload, quoteMode: "exactIn", amountIn: "10", platform: "denisDex",
      platformFeeBps: 30.1, feeAddress: adapter, usdValue: "3.12", message: configuration().order,
    };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(payload)));
    const quote = await fetchSwapQuote({ ...quoteParams, chainId: 137, partner: "launch", platform: payload.platform });
    expect(quote).toMatchObject({ quoteMode: "exactIn", platformFeeBps: 30.1, feeAddress: adapter, inputAmountUsd: "3.12" });
    expect(quote).not.toHaveProperty("message");
  });

  it("keeps launch quotes bound to their requested platform even without an echoed platform", async () => {
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/config")) return Response.json(configuration(56));
      if (url.pathname.endsWith("/quote")) return Response.json(quotePayload);
      return Response.json({ trading_fee_tenths_bps: 301 });
    });
    const create = (platform?: string) => createClient(Partners.Launch, 56, { platform, disableAnalytics: true });
    const [first, second, unscoped] = await Promise.all([create("A"), create("B"), create()]);
    const quote = await first.getQuote(quoteParams);
    const prepared = await first.prepareSwap({ quote, account });
    expect(quote.request.platform).toBe("A");
    for (const other of [second, unscoped]) {
      await expect(other.prepareSwap({ quote, account })).rejects.toMatchObject({ code: "QUOTE_CONTEXT_MISMATCH" });
      await expect(other.prepareSwap({ quote: prepared.quote, account })).rejects.toMatchObject({ code: "QUOTE_CONTEXT_MISMATCH" });
    }
    const plain = await unscoped.getQuote(quoteParams);
    await expect(first.prepareSwap({ quote: plain, account })).rejects.toMatchObject({ code: "QUOTE_CONTEXT_MISMATCH" });
    vi.stubGlobal("fetch", async () => Response.json({ ...quotePayload, platform: "B" }));
    await expect(first.getQuote(quoteParams)).rejects.toMatchObject({ kind: "invalid-response" });
  });

  it("loads the protocol rate without requesting a platform fee", async () => {
    const network = vi.fn().mockResolvedValueOnce(Response.json(configuration(8453)));
    vi.stubGlobal("fetch", network);
    const client = await createClient(Partners.Quick, 8453, { disableAnalytics: true });
    expect(client).toMatchObject({ protocolFeeBps: 25, protocolFeePercent: 0.25, platformFeeBps: 0, platformFeePercent: 0 });
    expect(network).toHaveBeenCalledOnce();
  });

  it("initializes with zero additional fee when the platform is not found", async () => {
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      if (String(input).endsWith("/platforms/denisDex2234234")) return new Response(null, { status: 404 });
      return Response.json(configuration(10));
    });
    const client = await createClient(Partners.Quick, 10, { platform: "denisDex2234234", disableAnalytics: true });
    expect(client.platformFeePercent).toBe(0);
    expect(client.platform).toBe("denisDex2234234");
  });

  it("loads the configured platform fee as a percentage and surfaces lookup errors", async () => {
    const network = vi.fn()
      .mockResolvedValueOnce(Response.json(configuration(8453)))
      .mockResolvedValueOnce(Response.json({ trading_fee_tenths_bps: 301 }))
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
      .mockResolvedValueOnce(Response.json({}));
    vi.stubGlobal("fetch", network);
    const create = () => createClient(Partners.Quick, 8453, { platform: "desk/a & b", disableAnalytics: true });
    const client = await create();
    expect(network).toHaveBeenLastCalledWith("https://agents-sink.orbs.network/platforms/desk%2Fa%20%26%20b");
    expect(client).toMatchObject({ protocolFeeBps: 15, protocolFeePercent: 0.15, platformFeeBps: 30.1, platformFeePercent: 0.301 });
    expect(network).toHaveBeenCalledTimes(2);
    await expect(create()).rejects.toThrow("HTTP 403");
    await expect(create()).rejects.toThrow("Invalid platform fee");
  });

  it("attributes configuration and quote events to the client that emitted them", async () => {
    const events: { eventName: string; platform?: string }[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.hostname === "agents-sink.orbs.network") {
        return Response.json({ trading_fee_tenths_bps: url.pathname.endsWith("/denis2") ? 100 : 301 });
      }
      if (url.pathname.endsWith("/config")) return Response.json(configuration(1));
      if (url.pathname.endsWith("/quote")) return Response.json(quotePayload);
      if (url.hostname !== "bi.orbs.network") throw new Error(`Unexpected request: ${input}`);
      events.push(JSON.parse(String(init?.body)));
      return new Response(null, { status: 204 });
    });

    const platforms = ["desk/a & b", "denis2", undefined];
    const clients = await Promise.all(platforms.map(platform => createClient("analytics-test", 1, { platform })));
    expect(clients.map(client => client.platformFeePercent)).toEqual([0.301, 0.1, 0]);
    await Promise.all(clients.map(client => client.getQuote(quoteParams)));
    await vi.advanceTimersByTimeAsync(0);

    for (const eventName of ["configuration.loaded", "quote.requested", "quote.succeeded"]) {
      const matching = events.filter(event => event.eventName === eventName);
      expect(matching.map(event => event.platform)).toEqual(expect.arrayContaining(platforms));
      expect(matching).toHaveLength(platforms.length);
      expect(matching.find(event => event.platform === undefined)).not.toHaveProperty("platform");
    }
  });

  it("preserves a custom partner ID in configuration, quotes, and history", async () => {
    const partner = "My-DEX";
    const requests: URL[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      requests.push(url);
      if (url.pathname.endsWith("/config")) return Response.json(configuration());
      if (url.pathname.endsWith("/quote")) return Response.json(quotePayload);
      return Response.json({ orders: [] });
    });

    const client = await createClient(partner, 137, { disableAnalytics: true });
    expect(client.partner).toBe(partner);
    await client.getQuote(quoteParams);
    const history = await client.getOrders({ account, getv1orders: false });
    expect(history.legacyLoaded).toBe(false);
    expect(requests.map(url => url.searchParams.get("partner") ?? url.searchParams.get("exchange")))
      .toEqual([partner, partner, partner]);
  });

  it("uses production configuration and quotes while custom submission and history stay isolated", async () => {
    let submittedOrder: RePermitOrder;
    const signedOrder = () => ({
      hash: orderId, order: submittedOrder, signature, timestamp: new Date().toISOString(),
      metadata: {
        expectedChunks: 1, status: "pending", description: "", lastPriceCheck: "", nextEligibleTime: "",
        displayOnlyInputTokenPriceUSD: "", repermitDigest: "0xdigest",
      },
    });
    const network = vi.fn<typeof globalThis.fetch>().mockImplementation(async (input, init) => {
      const url = new URL(String(input));
      const target = `${url.origin}${url.pathname}`;
      if (url.hostname === "agents-sink.orbs.network") return Response.json({ trading_fee_tenths_bps: 301 });
      if (target === `${productionApi}/config`) return Response.json(configuration());
      if (target === `${productionApi}/quote`) return Response.json(quotePayload);
      if (target === `${customApi}/orders/new`) {
        submittedOrder = JSON.parse(String(init?.body)).order;
        return Response.json({ success: true, signedOrder: signedOrder() });
      }
      if (target === `${customApi}/orders`) return Response.json({ orders: [signedOrder()] });
      if (target === `${productionApi}/orders` || target === "https://order-sink.orbs.network/orders") {
        return Response.json({ orders: [] });
      }
      throw new Error(`Unexpected request: ${input}`);
    });
    vi.stubGlobal("fetch", network);

    const custom = await createClient(Partners.Quickswap, 137, { apiUrl: `${customApi}/`, disableAnalytics: true, platform: "desk/a & b" });
    const production = await createClient(Partners.Quick, 137, { disableAnalytics: true });
    expect(custom.partner).toBe("launch");
    expect(production.partner).toBe(Partners.Quick);
    expect(custom.apiUrl).toBe(customApi);
    expect(custom.spenderAddress).toBe(production.spenderAddress);
    expect(custom.exchangeAddress).toBe(production.exchangeAddress);

    const reviewed = await custom.getQuote(quoteParams);
    vi.setSystemTime(Date.now() + 20_001);
    const prepared = await custom.prepareSwap({ quote: reviewed, account });
    const accepted = await custom.submitSwap(prepared.order, signature);
    expect(accepted.id).toBe(orderId);
    await expect(custom.getOrder({ orderId })).resolves.toMatchObject({ id: orderId });
    await expect(custom.getOrders({ account })).resolves.toMatchObject({ orders: [{ id: orderId }], legacyLoaded: false });
    await expect(getOrders({ apiUrl: customApi, chainId: 137, exchange: Partners.Quick, swapper: account, platformId: "my-shop" }))
      .resolves.toMatchObject([{ id: orderId }]);
    await expect(production.getOrders({ account, legacyOrders: false }))
      .resolves.toEqual({ orders: [], legacyLoaded: false });

    const orderCalls = network.mock.calls.filter(([input]) => new URL(String(input)).hostname !== "agents-sink.orbs.network");
    const requests = orderCalls.map(([input]) => new URL(String(input)));
    expect(requests.map(url => `${url.origin}${url.pathname}`)).toEqual([
      `${productionApi}/config`, `${productionApi}/config`, `${productionApi}/quote`,
      `${customApi}/orders/new`, `${customApi}/orders`, `${customApi}/orders`, `${customApi}/orders`,
      `${productionApi}/orders`, "https://order-sink.orbs.network/orders",
    ]);
    expect(Object.fromEntries(requests[0]!.searchParams)).toEqual({ partner: "launch", chain: "137" });
    expect(Object.fromEntries(requests[2]!.searchParams)).toEqual({ chainId: "137", partner: "launch", platform: "desk/a & b" });
    expect(requests[3]!.search).toBe("?platform=desk%2Fa%20%26%20b");
    const submission = orderCalls[3]![1]!;
    expect(submission.method).toBe("POST");
    expect(JSON.parse(String(submission.body))).toEqual({ signature, order: prepared.order, status: "pending" });
    const withoutPlatform = await createClient(Partners.Quick, 137, { apiUrl: customApi, disableAnalytics: true });
    const regularOrder = await withoutPlatform.prepareSwap({ quote: await withoutPlatform.getQuote(quoteParams), account });
    expect(new URL(String(network.mock.calls.at(-1)?.[0])).searchParams.has("platform")).toBe(false);
    await withoutPlatform.submitSwap(regularOrder.order, signature);
    expect(String(network.mock.calls.at(-1)?.[0])).toBe(`${customApi}/orders/new`);
    expect(Object.fromEntries(requests[4]!.searchParams)).toEqual({ hash: orderId, chainId: "137" });
    expect(requests[5]!.searchParams.get("platformId")).toBe("desk/a & b");
    expect(requests[6]!.searchParams.get("platformId")).toBe("my-shop");
    expect(requests.slice(7).every(url => !url.searchParams.has("platformId"))).toBe(true);
    expect(requests[5]!.searchParams.get("exchange")).toBe("launch");
    expect(JSON.parse(String(orderCalls[2]?.[1]?.body))).toMatchObject({ inAmount: "10", slippage: 50 });
  });

});
