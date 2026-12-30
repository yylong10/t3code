import { afterEach, expect, it, vi } from "vite-plus/test";

const fake = vi.hoisted(() => ({
  getItem: vi.fn(() => "t3.example.ts.net"),
  request: vi.fn(async () => new Response("{}")),
  stop: vi.fn(async () => {}),
  open: vi.fn(async () => ({
    request: fake.request,
    authorizationUrl: async () => "",
    stop: fake.stop,
  })),
}));
// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- substitutes an Android native module unavailable to Node tests
vi.mock("expo-secure-store", () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 0,
  getItem: fake.getItem,
  setItem: vi.fn(),
  deleteItemAsync: vi.fn(async () => {}),
}));
// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- substitutes an Android native module unavailable to Node tests
vi.mock("./embeddedTailnet", () => ({
  isEmbeddedTailnetAvailable: () => true,
  openEmbeddedTailnet: fake.open,
}));

import { fetchThroughEmbeddedRoute, stopEmbeddedRoute } from "./embeddedTailnetRoute";

afterEach(() => vi.unstubAllGlobals());

it("restores the selected host once and never retries its failed request via system fetch", async () => {
  const systemFetch = vi.fn(async () => new Response("system"));
  vi.stubGlobal("fetch", systemFetch);
  const host = "https://t3.example.ts.net";
  await Promise.all([
    fetchThroughEmbeddedRoute(host + "/api/one"),
    fetchThroughEmbeddedRoute(host + "/api/two"),
  ]);
  expect(fake.open).toHaveBeenCalledTimes(1);
  expect(fake.request).toHaveBeenCalledTimes(2);

  fake.request.mockRejectedValueOnce(new Error("tailnet unavailable"));
  await expect(fetchThroughEmbeddedRoute(host + "/api/private")).rejects.toThrow(
    "tailnet unavailable",
  );
  expect(systemFetch).not.toHaveBeenCalled();
  await fetchThroughEmbeddedRoute("https://another.example.ts.net/");
  expect(systemFetch).toHaveBeenCalledTimes(1);
  await stopEmbeddedRoute();
  expect(fake.stop).toHaveBeenCalledTimes(1);
});
