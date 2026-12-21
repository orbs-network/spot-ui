import type { Order } from "@orbs-network/spot-ui";
import type { StoreApi } from "zustand/vanilla";
import type { SpotStore } from "./context/create-spot-store";
import type { Callbacks } from "./types";

const matchesOrderScope = (key: string | undefined, order: Order, partner: string | undefined, apiUrl: string | undefined, platform?: string): boolean => {
  if (!key || typeof order.maker !== "string" || !partner || !order.rawOrder || !("order" in order.rawOrder)) return false;
  const adapter = order.rawOrder.order.witness.exchange.adapter;
  let scope: unknown;
  try { scope = JSON.parse(key); }
  catch { return false; }
  // History keys contain account, adapter, partner, chain, legacy support, endpoint, and platform.
  return Array.isArray(scope) && typeof scope[0] === "string" && typeof scope[1] === "string" &&
    scope[0].toLowerCase() === order.maker.toLowerCase() &&
    scope[1].toLowerCase() === adapter.toLowerCase() && scope[2] === partner && scope[3] === order.chainId &&
    scope[5] === apiUrl && (scope[6] ?? undefined) === platform;
};

/** Apply host settlement snapshots only to the original wallet, deployment, and endpoint cache. */
export const updateTrackedOrderInCache = (
  store: StoreApi<SpotStore>, order: Order, callbacks?: Callbacks, partner?: string, apiUrl?: string, platform?: string,
): void => {
  const state = store.getState();
  if (matchesOrderScope(state.orders.key, order, partner ?? state.state.currentExecution.partner,
    apiUrl ?? state.state.currentExecution.apiUrl, platform)) {
    state.updateOrder(order, callbacks);
  }
};

