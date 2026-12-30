import type { AcpRegistrySettings } from "../settings.ts";
import {
  EMPTY_TOTALS,
  tokenCount,
  type ProviderUsageReader,
} from "@t3tools/provider-core/server/usage";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

const Snapshot = Schema.fromJsonString(
  Schema.Struct({
    record: Schema.Struct({
      rows: Schema.Struct({
        tokenUsage: Schema.Struct({
          val: Schema.Struct({
            totals: Schema.Struct({
              uncachedInputTokens: Schema.Number,
              outputTokens: Schema.Number,
              cacheReadTokens: Schema.Number,
              cacheWriteTokens: Schema.Number,
            }),
          }),
        }),
      }),
    }),
  }),
);
const decode = Schema.decodeUnknownOption(Snapshot);

export const dshUsage: ProviderUsageReader<AcpRegistrySettings, FileSystem.FileSystem | Path.Path> =
  {
    provider: "dsh",
    kind: "scan",
    scan: Effect.fn("DshUsage.scan")(function* (input) {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const directories = new Set(
        input.instances.flatMap(({ config, environment }) => {
          const home = environment.DSH_HOME?.trim();
          if (!home || config?.source !== "local") return [];
          const command = path.basename(config.commandPath);
          const launchesDshScript =
            /^node(?:\.exe)?$/iu.test(command) &&
            /(?:^|[\\/])@deepseek-ai[\\/]dsh[\\/]lib[\\/]bin\.js$/iu.test(
              config.commandArgs[0] ?? "",
            );
          if (!/^dsh(?:\.(?:cmd|exe|bat))?$/iu.test(command) && !launchesDshScript) return [];
          return [path.resolve(home, "storages", "session_projcache", "sessions")];
        }),
      );
      return yield* Effect.forEach(
        directories,
        Effect.fn("DshUsage.readDirectory")(function* (dir) {
          const names = yield* fs.readDirectory(dir).pipe(Effect.option);
          if (Option.isNone(names)) return { dir, files: null };
          const files = yield* Effect.forEach(
            names.value.filter((name) => /^[\w-]+\.json$/u.test(name)),
            Effect.fn("DshUsage.readSession")(function* (name) {
              const file = path.join(dir, name);
              const info = yield* fs.stat(file).pipe(Effect.option);
              if (Option.isNone(info) || info.value.type !== "File") return [];
              // The cache stores session totals without individual request timestamps.
              const timestampMs = Option.getOrUndefined(info.value.mtime)?.getTime();
              if (timestampMs === undefined || timestampMs < input.windowStartMs) return [];
              const raw = yield* fs.readFileString(file).pipe(Effect.option);
              const snapshot = Option.flatMap(raw, decode);
              if (Option.isNone(snapshot)) return [];
              const counts = snapshot.value.record.rows.tokenUsage.val.totals;
              const totals = {
                ...EMPTY_TOTALS,
                uncachedInputTokens: tokenCount(counts.uncachedInputTokens),
                outputTokens: tokenCount(counts.outputTokens),
                cachedInputTokens: tokenCount(counts.cacheReadTokens),
                cacheCreationTokens: tokenCount(counts.cacheWriteTokens),
              };
              if (!Object.values(totals).some(Boolean)) return [];
              return [
                {
                  path: file,
                  records: [
                    {
                      provider: "dsh" as const,
                      timestampMs,
                      model: "DSH",
                      sessionId: path.basename(name, ".json"),
                      totals,
                      speed: "standard" as const,
                      reportedCostUsd: null,
                      dedupeKey: null,
                    },
                  ],
                },
              ];
            }),
            { concurrency: 8 },
          );
          return { dir, files: files.flat() };
        }),
      );
    }),
  };
