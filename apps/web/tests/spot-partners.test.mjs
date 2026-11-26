import { describe, expect, it, vi } from "vitest";
import { Partners } from "@orbs-network/spot-react";
import { getPartnerChains, getPartners, parsePartner } from "../lib/spot-partners";

vi.mock("../lib/spot-config", () => ({
  fetchSpotConfig: async () => ({
    "*": { dex: {} },
    "137": { dex: { quick: {}, thena: {} } },
    "8453": { dex: { quick: {} } },
  }),
}));

describe("QuickSwap partner configuration", () => {
  it("maps the service key into the public partner and preserves supported chains", async () => {
    const partners = await getPartners();
    expect(partners).toContainEqual({ name: Partners.Quickswap, chainId: 137 });
    expect(partners).toContainEqual({ name: Partners.Quickswap, chainId: 8453 });
    expect(getPartnerChains([{ id: 137 }, { id: 8453 }, { id: 1 }], partners, Partners.Quickswap)).toEqual([{ id: 137 }, { id: 8453 }]);
    expect(parsePartner("quick_137")).toBe(Partners.Quickswap);
    expect(parsePartner("quickswap")).toBe(Partners.Quickswap);
  });
});
