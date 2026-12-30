import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

export function parseEmbeddedTailscaleEndpoint(line: string): URL | undefined {
  const match = /^https:\/\/([a-z0-9][a-z0-9-]*\.[a-z0-9][a-z0-9-]*\.ts\.net)\.?$/u.exec(
    line.trim(),
  );
  return match ? new URL(`https://${match[1]}`) : undefined;
}

export const runEmbeddedTailscale = Effect.fn("tailscale.runEmbeddedTailscale")(function* (input: {
  readonly executable: string;
  readonly stateDir: string;
  readonly localPort: number;
  readonly onEndpoint: (endpoint: URL) => Effect.Effect<void>;
}) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const handle = yield* spawner.spawn(
    ChildProcess.make(
      input.executable,
      ["--state-dir", input.stateDir, "--backend-port", String(input.localPort)],
      { forceKillAfter: Duration.seconds(3) },
    ),
  );
  // Avoid copying raw helper diagnostics or interactive authorization links into T3 logs.
  yield* Stream.runDrain(handle.stderr).pipe(Effect.forkScoped);
  yield* handle.stdout.pipe(
    Stream.decodeText(),
    Stream.splitLines,
    Stream.runForEach((line) => {
      const endpoint = parseEmbeddedTailscaleEndpoint(line);
      return endpoint ? input.onEndpoint(endpoint) : Effect.void;
    }),
    Effect.forkScoped,
  );
  return yield* handle.exitCode;
});
