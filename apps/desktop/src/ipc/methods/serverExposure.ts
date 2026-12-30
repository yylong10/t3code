import {
  AdvertisedEndpoint,
  DesktopServerExposureModeSchema,
  DesktopServerExposureStateSchema,
} from "@t3tools/contracts";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- accesses Windows launcher and helper files at the native boundary
import * as NodeFS from "node:fs";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- accesses Windows launcher and helper files at the native boundary
import * as NodeFSP from "node:fs/promises";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";
import * as DesktopLifecycle from "../../app/DesktopLifecycle.ts";
import * as DesktopServerExposure from "../../backend/DesktopServerExposure.ts";
import * as ElectronShell from "../../electron/ElectronShell.ts";
import * as IpcChannels from "../channels.ts";
import * as DesktopIpc from "../DesktopIpc.ts";

const SetTailscaleServeEnabledInput = Schema.Struct({
  enabled: Schema.Boolean,
  port: Schema.optionalKey(Schema.Number),
});

export const getServerExposureState = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.GET_SERVER_EXPOSURE_STATE_CHANNEL,
  payload: Schema.Void,
  result: DesktopServerExposureStateSchema,
  handler: Effect.fn("desktop.ipc.serverExposure.getState")(function* () {
    const serverExposure = yield* DesktopServerExposure.DesktopServerExposure;
    const state = yield* serverExposure.getState;
    const environment = yield* DesktopEnvironment.DesktopEnvironment;
    const embeddedTailscaleAvailable =
      environment.platform === "win32" &&
      environment.isPackaged &&
      NodeFS.existsSync(environment.path.join(environment.resourcesPath, "t3-tailnet-host.exe"));
    return { ...state, embeddedTailscaleAvailable };
  }),
});

export const openEmbeddedTailscaleAuthorization = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.OPEN_EMBEDDED_TAILSCALE_AUTH_CHANNEL,
  payload: Schema.Void,
  result: Schema.Boolean,
  handler: Effect.fn("desktop.ipc.serverExposure.openEmbeddedTailscaleAuthorization")(function* () {
    const environment = yield* DesktopEnvironment.DesktopEnvironment;
    const exposure = yield* DesktopServerExposure.DesktopServerExposure;
    const state = yield* exposure.getState;
    if (environment.platform !== "win32" || !state.tailscaleServeEnabled) return false;
    const pendingPath = environment.path.join(
      environment.stateDir,
      "embedded-tailnet",
      "authorization.pending",
    );
    const url = yield* Effect.promise(async () => {
      try {
        return new URL((await NodeFSP.readFile(pendingPath, "utf8")).trim());
      } catch {
        return undefined;
      }
    });
    if (!url || url.origin !== "https://login.tailscale.com" || url.username || url.password) {
      return false;
    }
    const shell = yield* ElectronShell.ElectronShell;
    return yield* shell.openExternal(url.href);
  }),
});

export const setServerExposureMode = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.SET_SERVER_EXPOSURE_MODE_CHANNEL,
  payload: DesktopServerExposureModeSchema,
  result: DesktopServerExposureStateSchema,
  handler: Effect.fn("desktop.ipc.serverExposure.setMode")(function* (mode) {
    const lifecycle = yield* DesktopLifecycle.DesktopLifecycle;
    const serverExposure = yield* DesktopServerExposure.DesktopServerExposure;
    const change = yield* serverExposure.setMode(mode);
    if (change.requiresRelaunch) {
      yield* lifecycle.relaunch(`serverExposureMode=${mode}`);
    }
    return change.state;
  }),
});

export const setTailscaleServeEnabled = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.SET_TAILSCALE_SERVE_ENABLED_CHANNEL,
  payload: SetTailscaleServeEnabledInput,
  result: DesktopServerExposureStateSchema,
  handler: Effect.fn("desktop.ipc.serverExposure.setTailscaleServeEnabled")(function* (input) {
    const lifecycle = yield* DesktopLifecycle.DesktopLifecycle;
    const serverExposure = yield* DesktopServerExposure.DesktopServerExposure;
    const change = yield* serverExposure.setTailscaleServeEnabled(input);
    if (change.requiresRelaunch) {
      yield* lifecycle.relaunch(
        change.state.tailscaleServeEnabled ? "tailscale-serve-enabled" : "tailscale-serve-disabled",
      );
    }
    return change.state;
  }),
});

export const getAdvertisedEndpoints = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.GET_ADVERTISED_ENDPOINTS_CHANNEL,
  payload: Schema.Void,
  result: Schema.Array(AdvertisedEndpoint),
  handler: Effect.fn("desktop.ipc.serverExposure.getAdvertisedEndpoints")(function* () {
    const serverExposure = yield* DesktopServerExposure.DesktopServerExposure;
    return yield* serverExposure.getAdvertisedEndpoints;
  }),
});
