"use client";

import { disconnectAction } from "./actions";
import styles from "./settings.module.css";

export function DisconnectButton({ label }: { label: string }) {
  return (
    <form
      action={disconnectAction}
      onSubmit={(e) => {
        if (!window.confirm(`Disconnect ${label}? This revokes the app's access. Stored data stays.`)) {
          e.preventDefault();
        }
      }}
    >
      <button type="submit" className={styles.danger}>
        Disconnect {label}
      </button>
    </form>
  );
}
