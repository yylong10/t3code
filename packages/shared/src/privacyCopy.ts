import { msg } from "gt-i18n";

export const privacyTitle = msg("Privacy protection");
export const privacyOff = msg("Off · locked by this fork");
export const privacyDescription = msg(
  "Optional uploads are blocked in this fork. Saved settings and environment variables cannot enable them. These statuses apply to builds from this fork; verify remote servers separately.",
);
export const privacyItems = [
  {
    id: "analytics",
    title: msg("Product usage analytics"),
    description: msg("Blocks usage events and installation, account and device identifiers."),
  },
  {
    id: "traces",
    title: msg("Connection diagnostics uploads"),
    description: msg("Blocks relay connection traces and diagnostic uploads."),
  },
  {
    id: "activity",
    title: msg("Agent activity sharing"),
    description: msg(
      "Blocks relay publishing of project and conversation titles, model and activity status.",
    ),
  },
  {
    id: "feedback",
    title: msg("Agent feedback uploads"),
    description: msg("Blocks feedback reports and attached conversation excerpts."),
  },
  {
    id: "crashes",
    title: msg("Mobile crash report uploads"),
    description: msg(
      "The mobile crash reporting SDK is removed. Local error logs remain available.",
    ),
  },
] as const;
