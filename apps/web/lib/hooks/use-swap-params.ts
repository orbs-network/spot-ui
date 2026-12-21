import { Partners } from "@orbs-network/spot-react";
import { StringParam, useQueryParam, useQueryParams } from "use-query-params";
import { TABS } from "../types";
import { useActiveChainId } from "./use-active-chain-id";
import { useCallback, useMemo } from "react";
import { getDefaultTokensForChain } from "../utils";
import { parsePartner } from "../spot-partners";

const DEV_API_URL = "https://order-sink-dev.orbs.network";

const parsePositiveNumber = (
  value: string | null | undefined,
): number | undefined => {
  if (!value?.trim()) return undefined;
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : undefined;
};

export const useSwapParams = () => {
  const [currencies, setCurrencies] = useQueryParams({
    inputCurrency: StringParam,
    outputCurrency: StringParam,
  });
  const [swapType, setSwapType] = useQueryParam("swapType", StringParam);
  const [partner, setPartner] = useQueryParam("partner", StringParam);
  const [devApi] = useQueryParam("devApi", StringParam);
  // URL overrides: minimum trade size in USD, order duration in minutes.
  const [minTradeSize] = useQueryParam("minTradeSize", StringParam);
  const [duration] = useQueryParam("duration", StringParam);

  const chainId = useActiveChainId();
  const defaultTokens = useMemo(() => {
    return getDefaultTokensForChain(chainId);
  }, [chainId]);

  const effectiveInput = currencies.inputCurrency || defaultTokens?.input;
  const effectiveOutput = currencies.outputCurrency || defaultTokens?.output;

  const setInputCurrency = useCallback(
    (inputCurrency: string) => {
      setCurrencies({ ...currencies, inputCurrency });
    },
    [currencies, setCurrencies],
  );
  const setOutputCurrency = useCallback(
    (outputCurrency: string) => {
      setCurrencies({ ...currencies, outputCurrency });
    },
    [currencies, setCurrencies],
  );

  const toggleCurrencies = useCallback(() => {
    setCurrencies({
      inputCurrency: effectiveOutput,
      outputCurrency: effectiveInput,
    });
  }, [effectiveInput, effectiveOutput, setCurrencies]);

  const platform = process.env.NEXT_PUBLIC_SPOT_PLATFORM?.trim() || undefined;
  const selectedPartner = platform ? Partners.Launch : parsePartner(partner);

  return {
    platform,
    apiUrl: devApi === null || devApi === "" || devApi === "true" || devApi === "1" ? DEV_API_URL : undefined,
    minTradeSizeUsd: parsePositiveNumber(minTradeSize),
    durationMinutes: parsePositiveNumber(duration),
    inputCurrency: effectiveInput,
    setInputCurrency,
    outputCurrency: effectiveOutput,
    setOutputCurrency,
    swapType: Object.values(TABS).find(tab => tab === swapType) ?? TABS.SWAP,
    setSwapType,
    toggleCurrencies,
    partner: selectedPartner,
    setPartner,
    setCurrencies,
    parsedPartner: selectedPartner,
  };
};
