import { beforeEach, expect, it, vi } from "vite-plus/test";

const native = vi.hoisted(() => ({
  isAvailable: vi.fn(() => true),
  start: vi.fn(async (_host: string) => {}),
  requestJson: vi.fn(async () => ({
    status: 200,
    body: "grant_type=authorization_code",
    dpopNonce: "nonce",
  })),
  openSocket: vi.fn(async () => 1),
}));

// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- substitutes an Android native module unavailable to Node tests
vi.mock("expo", () => ({ requireOptionalNativeModule: () => native }));

import { openEmbeddedTailnet } from "./embeddedTailnet";

beforeEach(() => vi.clearAllMocks());

it("passes pairing credentials only to the explicitly selected tailnet host", async () => {
  const transport = await openEmbeddedTailnet("t3.example.ts.net");
  await expect(
    transport.request("https://other.example.ts.net/oauth/token", { headers: { dpop: "proof" } }),
  ).rejects.toThrow("paired Tailscale host");
  expect(native.requestJson).not.toHaveBeenCalled();

  const response = await transport.request("https://t3.example.ts.net/oauth/token", {
    method: "POST",
    body: "grant_type=authorization_code",
    headers: {
      authorization: "Bearer test",
      dpop: "proof",
      "content-type": "application/x-www-form-urlencoded",
    },
  });
  expect(native.requestJson).toHaveBeenCalledWith(
    "POST",
    "/oauth/token",
    "grant_type=authorization_code",
    "Bearer test",
    "proof",
    "application/x-www-form-urlencoded",
    "",
  );
  expect(response.headers.get("DPoP-Nonce")).toBe("nonce");
});

it("rejects plaintext and nonstandard ports before opening a native socket", async () => {
  const transport = await openEmbeddedTailnet("t3.example.ts.net");
  await expect(transport.socket("ws://t3.example.ts.net/ws")).rejects.toThrow();
  await expect(transport.socket("wss://t3.example.ts.net:8443/ws")).rejects.toThrow();
  expect(native.openSocket).not.toHaveBeenCalled();
});
