import type { Db } from "@/db/client";

/** Which wearable a deployment reads recovery, sleep and workouts from. */
export type WearableId = "whoop" | "oura";

export type ConnectionStatus = "none" | "connected" | "needs_reconnect";

/** What a sync-on-open did: pulled data, found it fresh, or found no usable connection. */
export type FreshResult = "synced" | "fresh" | "disconnected";

/**
 * One wearable's connection and sync, behind which the rest of the app stays wearable-agnostic.
 * Each implementation writes the same tables (cycles, recoveries, sleeps, workouts).
 */
export interface Wearable {
  id: WearableId;
  /** Brand name for UI copy, e.g. "WHOOP". */
  label: string;
  /** What its daily score is called, e.g. "Recovery". */
  recoveryLabel: string;
  /** Whether it has a strain score (the Strain ring and strain target need one). */
  hasStrain: boolean;
  /** Whether it has a daily activity score (the Activity ring). */
  hasActivity: boolean;
  /** The sync_state key for its last sync. */
  syncKey: string;
  /** Where the connect/reconnect button goes to start OAuth. */
  connectPath: string;
  connectionStatus(db: Db): Promise<ConnectionStatus>;
  /** Sync-on-open: pull recent data if the last sync is stale. */
  ensureFresh(db: Db): Promise<FreshResult>;
  /** The daily cron's sync; returns the JSON the cron route responds with. */
  cronSync(db: Db): Promise<Record<string, unknown>>;
  /** Revoke access and delete the local connection; stored data stays. */
  disconnect(db: Db): Promise<void>;
}
