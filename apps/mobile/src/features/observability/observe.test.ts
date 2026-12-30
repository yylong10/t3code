import { expect, it } from "vite-plus/test";
import { crashReportingAvailable, setCrashReportsEnabled } from "./observe";

it("keeps crash reports unavailable after an explicit enable request", async () => {
  expect(crashReportingAvailable).toBe(false);
  await setCrashReportsEnabled(true);
  expect(crashReportingAvailable).toBe(false);
});
