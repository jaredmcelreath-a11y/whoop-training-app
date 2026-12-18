import { appConfig } from "@/lib/app-config";
import type { ConnectionStatus, Wearable, WearableId } from "./types";
import { ouraWearable } from "./oura";
import { whoopWearable } from "./whoop";

export type { ConnectionStatus, FreshResult, Wearable, WearableId } from "./types";

/** The deployment's wearable (WEARABLE env var; WHOOP by default). */
export function getWearable(id: WearableId = appConfig().wearable): Wearable {
  return id === "oura" ? ouraWearable : whoopWearable;
}

/** The Today banner and Settings copy for a connection that isn't working; null when connected. */
export function connectCopy(
  w: Pick<Wearable, "label" | "recoveryLabel" | "hasStrain">,
  status: ConnectionStatus,
): { message: string; button: string } | null {
  if (status === "connected") return null;
  if (status === "needs_reconnect") {
    return {
      message: `${w.label} stopped accepting this app's access. Reconnect to keep syncing.`,
      button: `Reconnect ${w.label}`,
    };
  }
  const third = w.hasStrain ? "strain" : "activity";
  return {
    message: `Connect ${w.label} to see your ${w.recoveryLabel.toLowerCase()}, sleep and ${third}.`,
    button: `Connect ${w.label}`,
  };
}
