import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { FetchHttpClient } from "effect/http";
import { vi } from "vite-plus/test";
import { optionalDataCollectionAllowed } from "./privacy.ts";
import { layer, withRelayClientTracing } from "./relayTracing.ts";

it.effect("blocks relay export even with credentials and an enabled preference", () => {
  const send = vi.fn<typeof fetch>(async () => new Response(null, { status: 202 }));
  return Effect.void.pipe(
    Effect.withSpan("private-session"),
    withRelayClientTracing,
    Layer.effectDiscard,
    Layer.provide(
      layer(
        { tracesUrl: "https://traces.example.com", tracesDataset: "relay", tracesToken: "token" },
        { serviceName: "privacy-test", runtime: "node", serviceInstanceId: "id", client: "test" },
        { isEnabled: () => true },
      ),
    ),
    Layer.provide(FetchHttpClient.layer),
    Layer.provide(Layer.succeed(FetchHttpClient.Fetch, send)),
    Layer.build,
    Effect.scoped,
    Effect.andThen(
      Effect.sync(() => {
        expect(optionalDataCollectionAllowed).toBe(false);
        expect(send).not.toHaveBeenCalled();
      }),
    ),
  );
});
