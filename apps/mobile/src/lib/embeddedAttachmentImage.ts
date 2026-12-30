import { useEffect, useState } from "react";

import { embeddedRouteFor, selectedEmbeddedRouteHost } from "../native/embeddedTailnetRoute";
import { downloadAttachmentForPreview } from "./attachmentDownload";

export function isEmbeddedAttachmentImage(uri: string): boolean {
  const host = selectedEmbeddedRouteHost();
  if (!host) return false;
  const url = new URL(uri);
  return url.protocol === "https:" && url.hostname === host;
}

export async function loadEmbeddedAttachmentImage(
  uri: string,
  name: string,
  mimeType: string,
  signal: AbortSignal,
) {
  const route = embeddedRouteFor(new URL(uri));
  if (!route || signal.aborted) return null;
  const transport = await route;
  if (signal.aborted) return null;
  const preview = await transport.preview(uri);
  try {
    return await downloadAttachmentForPreview({
      url: preview.url,
      attachment: { name, mimeType },
      signal,
    });
  } finally {
    await preview.close().catch(() => undefined);
  }
}

export function useEmbeddedAttachmentImage(uri: string | null, name: string, mimeType: string) {
  const routed = uri !== null && isEmbeddedAttachmentImage(uri);
  const [loaded, setLoaded] = useState<{ source: string; local: string | null }>();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Holds and disposes a native downloaded file while the preview is mounted.
  useEffect(() => {
    if (!routed || uri === null) return;
    const controller = new AbortController();
    let dispose: (() => void) | undefined;
    void loadEmbeddedAttachmentImage(uri, name, mimeType, controller.signal).then(
      (file) => {
        if (controller.signal.aborted) return file?.dispose();
        dispose = file?.dispose;
        setLoaded({ source: uri, local: file?.uri ?? null });
      },
      () => {
        if (!controller.signal.aborted) setLoaded({ source: uri, local: null });
      },
    );
    return () => {
      controller.abort();
      dispose?.();
    };
  }, [routed, uri, name, mimeType]);

  return {
    uri: routed ? (loaded?.source === uri ? (loaded?.local ?? null) : null) : uri,
    failed: routed && loaded?.source === uri && loaded?.local === null,
  };
}
