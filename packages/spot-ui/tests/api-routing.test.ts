import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createClient, getOrders, Partners, type Hex, type RePermitData, type RePermitOrder } from "../src/index";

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

  it("returns zero without requesting a fee when there is no setup", async () => {
    const network = vi.fn().mockResolvedValueOnce(Response.json(configuration(8453)));
    vi.stubGlobal("fetch", network);
    const client = await createClient(Partners.Quick, 8453, { disableAnalytics: true });
    expect(network).toHaveBeenCalledOnce();
    expect(client.additionalFeePercent).toBe(0);
    expect(network).toHaveBeenCalledOnce();
  });

  it("initializes with zero additional fee when the setup is not found", async () => {
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      if (String(input).endsWith("/setups/denisDex2234234")) return new Response(null, { status: 404 });
      return Response.json(configuration(10));
    });
    const client = await createClient(Partners.Quick, 10, { setup: "denisDex2234234", disableAnalytics: true });
    expect(client.additionalFeePercent).toBe(0);
    expect(client.setup).toBe("denisDex2234234");
  });

  it("loads the configured setup fee as a percentage and surfaces lookup errors", async () => {
    const network = vi.fn()
      .mockResolvedValueOnce(Response.json(configuration(8453)))
      .mockResolvedValueOnce(Response.json({ trading_fee_tenths_bps: 301 }))
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
      .mockResolvedValueOnce(Response.json({}));
    vi.stubGlobal("fetch", network);
    const create = () => createClient(Partners.Quick, 8453, { setup: "desk/a & b", disableAnalytics: true });
    const client = await create();
    expect(network).toHaveBeenLastCalledWith("https://agents-sink.orbs.network/setups/desk%2Fa%20%26%20b");
    expect(client.additionalFeePercent).toBe(0.301);
    expect(network).toHaveBeenCalledTimes(2);
    await expect(create()).rejects.toThrow("HTTP 403");
    await expect(create()).rejects.toThrow("Invalid setup fee");
  });

  it("attributes configuration and quote events to the client that emitted them", async () => {
    const events: { eventName: string; setup?: string }[] = [];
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

    const setups = ["desk/a & b", "denis2", undefined];
    const clients = await Promise.all(setups.map(setup => createClient("analytics-test", 1, { setup })));
    expect(clients.map(client => client.additionalFeePercent)).toEqual([0.301, 0.1, 0]);
    await Promise.all(clients.map(client => client.getQuote(quoteParams)));
    await vi.advanceTimersByTimeAsync(0);

    for (const eventName of ["configuration.loaded", "quote.requested", "quote.succeeded"]) {
      const matching = events.filter(event => event.eventName === eventName);
      expect(matching.map(event => event.setup)).toEqual(expect.arrayContaining(setups));
      expect(matching).toHaveLength(setups.length);
      expect(matching.find(event => event.setup === undefined)).not.toHaveProperty("setup");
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

    const custom = await createClient(Partners.Quickswap, 137, { apiUrl: `${customApi}/`, disableAnalytics: true, setup: "desk/a & b" });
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
    await expect(getOrders({ apiUrl: customApi, chainId: 137, exchange: Partners.Quick, swapper: account, setupId: "my-shop" }))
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
    expect(Object.fromEntries(requests[2]!.searchParams)).toEqual({ chainId: "137", partner: "launch", setup: "desk/a & b" });
    expect(requests[3]!.search).toBe("?setup=desk%2Fa%20%26%20b");
    const submission = orderCalls[3]![1]!;
    expect(submission.method).toBe("POST");
    expect(JSON.parse(String(submission.body))).toEqual({ signature, order: prepared.order, status: "pending" });
    const withoutSetup = await createClient(Partners.Quick, 137, { apiUrl: customApi, disableAnalytics: true });
    const regularOrder = await withoutSetup.prepareSwap({ quote: await withoutSetup.getQuote(quoteParams), account });
    expect(new URL(String(network.mock.calls.at(-1)?.[0])).searchParams.has("setup")).toBe(false);
    await withoutSetup.submitSwap(regularOrder.order, signature);
    expect(String(network.mock.calls.at(-1)?.[0])).toBe(`${customApi}/orders/new`);
    expect(Object.fromEntries(requests[4]!.searchParams)).toEqual({ hash: orderId, chainId: "137" });
    expect(requests[5]!.searchParams.get("setupId")).toBe("desk/a & b");
    expect(requests[6]!.searchParams.get("setupId")).toBe("my-shop");
    expect(requests.slice(7).every(url => !url.searchParams.has("setupId"))).toBe(true);
    expect(requests[5]!.searchParams.get("exchange")).toBe("launch");
    expect(JSON.parse(String(orderCalls[2]?.[1]?.body))).toMatchObject({ inAmount: "10", slippage: 50 });
  });

});
