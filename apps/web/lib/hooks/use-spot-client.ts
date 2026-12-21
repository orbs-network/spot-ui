"use client";

import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { createClient, type Partners, type SpotClient } from "@orbs-network/spot-react";
import { DEFAULT_PARTNER } from "../consts";
import { useActiveChainId } from "./use-active-chain-id";
import { useSwapParams } from "./use-swap-params";
import { useSelectedFormTab } from "./use-tabs";
import { TABS } from "../types";

/**
 * Shares a host client for the selected partner and active chain outside the advanced provider.
 * `data` is undefined while configuration loads; use `error` and `refetch` for failures.
 * Its creation options control analytics for quotes, executions, and tracking.
 */
export const useSpotClient = (): Pick<
  UseQueryResult<SpotClient>, "data" | "error" | "isLoading" | "refetch"
> & {
  chainId: number;
  partner: Partners;
} => {
  const chainId = useActiveChainId();
  const { parsedPartner, apiUrl, platform } = useSwapParams();
  const partner = parsedPartner ?? DEFAULT_PARTNER;
  const isSwap = useSelectedFormTab()?.value === TABS.SWAP;

  const query = useQuery({
    queryKey: ["spot-client", partner, chainId, isSwap, apiUrl, platform],
    queryFn: () => createClient(partner, chainId, { disableAnalytics: !isSwap, apiUrl, platform }),
    staleTime: Infinity,
    gcTime: Infinity,
    retry: false,
    enabled: Number.isSafeInteger(chainId) && chainId > 0,
  });

  return {
    chainId,
    partner,
    data: query.data,
    error: query.error,
    isLoading: query.isLoading,
    refetch: query.refetch,
  };
};
