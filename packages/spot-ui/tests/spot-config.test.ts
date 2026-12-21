import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
let configModule: typeof import("../src/lib/spot-config");

describe("protocol fee configuration", () => {
  beforeEach(async () => {
    vi.useFakeTimers();
    vi.resetModules();
    configModule = await import("../src/lib/spot-config");
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("shares the picker request and resolves DEX overrides, zero rates and defaults", async () => {
    const { fetchProtocolFeeBps, fetchSpotConfig, SPOT_CONFIG_URL } = configModule;
    const config = {
      "*": { feeBps: 25, dex: { quick: { feeBps: 10 } } },
      137: { feeBps: 20, dex: { quick: { feeBps: 0 }, launch: { feeBps: 15 } } },
    };
    const network = vi.fn().mockImplementation(async () => Response.json(config));
    vi.stubGlobal("fetch", network);
    await expect(Promise.all([
      fetchSpotConfig(), fetchProtocolFeeBps(137, "quick"), fetchProtocolFeeBps(137, "launch"),
      fetchProtocolFeeBps(137, "other"), fetchProtocolFeeBps(1, "quick"), fetchProtocolFeeBps(1, "other"),
    ])).resolves.toEqual([config, 0, 15, 20, 10, 25]);
    await fetchProtocolFeeBps(1, "quick");
    expect(network).toHaveBeenCalledExactlyOnceWith(SPOT_CONFIG_URL, expect.anything());
    vi.advanceTimersByTime(300_001);
    await fetchProtocolFeeBps(1, "quick");
    expect(network).toHaveBeenCalledTimes(2);
  });

  it("matches normalized DEX names before aliases and uses external for unknown partners", async () => {
    const { fetchProtocolFeeBps } = configModule;
    vi.stubGlobal("fetch", async () => Response.json({
      "*": { feeBps: 25, dex: { external: { feeBps: 8 }, sushiswap: { feeBps: 12 } } },
      56: { dex: { pancake: { feeBps: 9 }, sushi: { feeBps: 0 } } },
    }));
    expect(await fetchProtocolFeeBps(56, " PancakeSwap ")).toBe(9);
    expect(await fetchProtocolFeeBps(56, "PANCAKE")).toBe(9);
    expect(await fetchProtocolFeeBps(56, "sushi")).toBe(0);
    expect(await fetchProtocolFeeBps(1, "Sushi")).toBe(12);
    expect(await fetchProtocolFeeBps(1, "other")).toBe(8);
  });

  it("retries failed requests and rejects malformed fee overrides", async () => {
    const { fetchProtocolFeeBps } = configModule;
    const network = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ "*": { feeBps: 25 }, 137: { dex: { quick: { feeBps: -1 } } } }))
      .mockResolvedValueOnce(Response.json({ "*": { feeBps: 25 } }));
    vi.stubGlobal("fetch", network);
    await expect(fetchProtocolFeeBps(137, "quick")).rejects.toMatchObject({ code: "CONFIGURATION_FAILED", status: 503 });
    await expect(fetchProtocolFeeBps(137, "quick")).rejects.toThrow("Invalid protocol fee");
    await expect(fetchProtocolFeeBps(137, "quick")).resolves.toBe(25);
  });
});
