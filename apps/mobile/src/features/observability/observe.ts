/** Crash uploads are unavailable in this fork. Do not import the reporting SDK:
 * importing it installs a global handler before saved preferences load. */
export const crashReportingAvailable = false;
export function setCrashReportsEnabled(_enabled: boolean): Promise<void> {
  return Promise.resolve();
}
