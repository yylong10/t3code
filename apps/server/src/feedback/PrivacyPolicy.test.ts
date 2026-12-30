import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { allowedBy } from "./FeedbackStore.ts";
import { isAgentActivityPublishingEnabledValue } from "../cloud/config.ts";

it("ignores previously enabled activity publishing", () => {
  expect(isAgentActivityPublishingEnabledValue("true")).toBe(false);
  expect(isAgentActivityPublishingEnabledValue(null)).toBe(false);
});
it.effect("rejects explicitly requested feedback even in automatic mode", () =>
  Effect.gen(function* () {
    const result = yield* allowedBy("auto", true, "mcp").pipe(Effect.exit);
    expect(Exit.isFailure(result)).toBe(true);
  }),
);
