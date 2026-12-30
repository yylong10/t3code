import { ClientSettingsSchema, DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Electron from "electron";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";
import { applyLanguage } from "../../i18n/messages.ts";
import * as DesktopClientSettings from "../../settings/DesktopClientSettings.ts";
import * as DesktopSnapShot from "../../snapShot/DesktopSnapShot.ts";
import * as IpcChannels from "../channels.ts";
import * as DesktopIpc from "../DesktopIpc.ts";

const windowsStartupPaths = Effect.gen(function* () {
  const path = yield* Path.Path;
  const programs = path.join(
    Electron.app.getPath("appData"),
    "Microsoft",
    "Windows",
    "Start Menu",
    "Programs",
  );
  const name = "T3 Code.lnk";
  return {
    source: path.join(programs, name),
    directory: path.join(programs, "Startup"),
    entry: path.join(programs, "Startup", name),
  };
});

export const readClientSettings = Effect.fn("desktop.ipc.clientSettings.get")(function* () {
  const clientSettings = yield* DesktopClientSettings.DesktopClientSettings;
  const saved = yield* clientSettings.get;
  if ((yield* DesktopEnvironment.DesktopEnvironment).platform !== "win32")
    return Option.getOrNull(saved);
  const fs = yield* FileSystem.FileSystem;
  const { entry } = yield* windowsStartupPaths;
  const launchOnLogin = yield* fs.exists(entry);
  return { ...Option.getOrElse(saved, () => DEFAULT_CLIENT_SETTINGS), launchOnLogin };
});

export const getClientSettings = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.GET_CLIENT_SETTINGS_CHANNEL,
  payload: Schema.Void,
  result: Schema.NullOr(ClientSettingsSchema),
  handler: readClientSettings,
});

export const setClientSettings = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.SET_CLIENT_SETTINGS_CHANNEL,
  payload: ClientSettingsSchema,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.clientSettings.set")(function* (settings) {
    const clientSettings = yield* DesktopClientSettings.DesktopClientSettings;
    const snapShot = yield* DesktopSnapShot.DesktopSnapShot;
    if ((yield* DesktopEnvironment.DesktopEnvironment).platform === "win32") {
      const fs = yield* FileSystem.FileSystem;
      const { source, directory, entry } = yield* windowsStartupPaths;
      const registered = yield* fs.exists(entry);
      if (settings.launchOnLogin && !registered) {
        yield* fs.makeDirectory(directory, { recursive: true });
        yield* fs.copyFile(source, entry);
      } else if (!settings.launchOnLogin && registered) {
        yield* fs.remove(entry);
      }
    }
    yield* clientSettings.set(settings);
    yield* snapShot.configure(settings);
    yield* applyLanguage(settings.language);
  }),
});
