# Privacy policy of this fork

Optional external data collection is disabled in source by `packages/shared/src/privacy.ts`.
Environment variables, existing preferences and previously enabled settings cannot override it.

Blocked paths:

- Server product analytics, including identity and usage event delivery.
- Shared relay tracing exporter, covering desktop, server and both mobile clients.
- Relay agent activity publishing (project/thread titles, model and status).
- Agent feedback submission, including optional conversation excerpts.
- React Native crash reports: reporting SDK imports and explicit error uploads removed.

Local error displays and logs remain available. Existing records and preferences are not deleted.
Settings → About → Privacy protection lists all five categories as Off and locked.
Mobile clients show the same policy under Settings → About → Diagnostics.
These read-only switches cannot enable uploading; no upload SDK is restored.
Some upstream controls may remain visible but cannot override this policy.

This is not an offline mode. Model requests, explicitly configured OpenTelemetry exporters,
authentication, updates and explicitly used T3 Connect still make their functional network requests.
Direct LAN/Tailscale access does not require enabling these optional collectors. Provider CLIs
have their own privacy policies; this switch does not control their internal telemetry.

These changes apply only to builds from this fork, not already installed upstream binaries.
Native mobile builds require separate device verification. Source and mocked transport tests
are not a packet capture of a production session.

## Source audit and verification

Audit base: upstream commit `c4833bce` (2026-12-13).
The historical provider-account analytics identifiers are already absent from the current
identity collector; this fork additionally blocks all analytics delivery, including Connect
and device identifiers. Authentication and subscription-usage functionality is retained.

The React Native reporting SDK dependency was removed from the manifest and lockfile,
not merely disabled after initialization. Rebuild native apps to apply that removal.

Targeted tests cover forced analytics opt-in, explicit relay credentials/opt-in,
previously enabled activity publication, feedback requests and mobile reporting preferences.
Upstream transport tests explicitly substitute an enabled policy to retain retry/scrubbing
coverage; separate unmocked privacy tests verify the production policy remains disabled.

Two CloudLink tests also fail with the original upstream cloud configuration: one policy
state assertion and one unimplemented test SecretStore directory causing Windows mkdir failure.
They are recorded separately and are not counted as passing privacy tests.
No production credentials or real conversations were used for these tests.
