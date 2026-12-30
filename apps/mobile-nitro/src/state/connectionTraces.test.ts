import { expect, it } from "vite-plus/test";
import {
  applyLoadedConnectionTraces,
  connectionTracesEnabled,
  setConnectionTracesEnabled,
} from "./connectionTraces.ts";

it("does not allow saved or newly enabled preferences to bypass fork privacy", () => {
  applyLoadedConnectionTraces(true);
  expect(connectionTracesEnabled()).toBe(false);
  setConnectionTracesEnabled(true);
  expect(connectionTracesEnabled()).toBe(false);
});
