import { expect, it } from "vite-plus/test";
import { hasCloudPublicConfig } from "../cloud/publicConfig.ts";
import { allowsConnect, allowsRemoteClients } from "./managedLimits.ts";

it("disables official Connect while retaining direct remote pairing", () => {
  const policy = { document: undefined };
  expect(hasCloudPublicConfig).toBe(false);
  expect(allowsConnect(policy)).toBe(false);
  expect(allowsRemoteClients(policy)).toBe(true);
});
