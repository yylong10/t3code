import type { Event } from "electron";

/** Closing waits for the persisted preference; an explicit quit always wins over that read. */
export function makeCloseToTrayHandler(options: {
  readonly enabled: () => Promise<boolean>;
  readonly isQuitting: () => boolean;
  readonly isDestroyed: () => boolean;
  readonly hideWithTray: () => void;
  readonly close: () => void;
  readonly reportError: (error: unknown) => void;
}) {
  let pending: Promise<void> | null = null;
  return (event: Pick<Event, "preventDefault">): Promise<void> => {
    if (options.isQuitting() || options.isDestroyed()) return Promise.resolve();
    event.preventDefault();
    if (pending) return pending;
    pending = (async () => {
      try {
        const enabled = await options.enabled();
        if (options.isQuitting() || options.isDestroyed()) return;
        if (enabled) options.hideWithTray();
        else options.close();
      } catch (error) {
        // A missing icon or unreadable setting must not leave an invisible, unreachable app.
        options.reportError(error);
        if (!options.isQuitting() && !options.isDestroyed()) options.close();
      } finally {
        pending = null;
      }
    })();
    return pending;
  };
}
