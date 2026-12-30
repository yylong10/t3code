import { describe, expect, it, vi } from "vite-plus/test";
import { makeCloseToTrayHandler } from "./CloseToTray.ts";

function setup(enabled = true) {
  const options = {
    enabled: vi.fn(async () => enabled),
    isQuitting: vi.fn(() => false),
    isDestroyed: vi.fn(() => false),
    hideWithTray: vi.fn(),
    close: vi.fn(),
    reportError: vi.fn(),
  };
  const event = { preventDefault: vi.fn() };
  return { options, event, handle: makeCloseToTrayHandler(options) };
}

describe("close to tray", () => {
  it.each([true, false])("respects the persisted enabled=%s preference", async (enabled) => {
    const { options, event, handle } = setup(enabled);
    await handle(event);
    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(options.hideWithTray).toHaveBeenCalledTimes(enabled ? 1 : 0);
    expect(options.close).toHaveBeenCalledTimes(enabled ? 0 : 1);
  });

  it("does not hide or block explicit quit, including while settings are loading", async () => {
    const { options, event, handle } = setup();
    const preference = Promise.withResolvers<boolean>();
    options.enabled.mockReturnValue(preference.promise);
    const closing = handle(event);
    const repeated = handle(event);
    expect(options.enabled).toHaveBeenCalledOnce();
    options.isQuitting.mockReturnValue(true);
    preference.resolve(true);
    await Promise.all([closing, repeated]);
    expect(options.hideWithTray).not.toHaveBeenCalled();
    expect(options.close).not.toHaveBeenCalled();
    event.preventDefault.mockClear();
    await handle(event);
    expect(event.preventDefault).not.toHaveBeenCalled();
  });

  it("falls back to closing if a tray cannot be created", async () => {
    const { options, event, handle } = setup();
    options.hideWithTray.mockImplementation(() => {
      throw new Error("No tray icon");
    });
    await handle(event);
    expect(options.reportError).toHaveBeenCalledOnce();
    expect(options.close).toHaveBeenCalledOnce();
  });

  it("ignores a destroyed window after the settings read", async () => {
    const { options, event, handle } = setup();
    const preference = Promise.withResolvers<boolean>();
    options.enabled.mockReturnValue(preference.promise);
    const closing = handle(event);
    options.isDestroyed.mockReturnValue(true);
    preference.resolve(true);
    await closing;
    expect(options.hideWithTray).not.toHaveBeenCalled();
    expect(options.close).not.toHaveBeenCalled();
  });
});
