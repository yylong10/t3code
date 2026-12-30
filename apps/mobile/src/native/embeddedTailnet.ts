import { ORCHESTRATION_PROTOCOL_HEADER } from "@t3tools/contracts";
import { requireOptionalNativeModule } from "expo";

interface TailnetResponse {
  readonly status: number;
  readonly body: string;
  readonly dpopNonce: string;
}

interface NativeTailnet {
  isAvailable(): boolean;
  start(host: string): Promise<void>;
  stop(): Promise<void>;
  authorizationUrl(): Promise<string>;
  requestJson(
    method: string,
    path: string,
    body: string,
    authorization: string,
    dpop: string,
    contentType: string,
    orchestrationProtocol: string,
  ): Promise<TailnetResponse>;
  openPreview(path: string): Promise<string>;
  closePreview(url: string): Promise<void>;
  openSocket(path: string, authorization: string): Promise<number>;
  readSocket(id: number): Promise<{ readonly text: string } | { readonly data: Uint8Array }>;
  writeSocket(id: number, text: string): Promise<void>;
  writeSocketBinary(id: number, data: Uint8Array): Promise<void>;
  closeSocket(id: number): Promise<void>;
}

const native = requireOptionalNativeModule<NativeTailnet>("T3Tailnet");

export function isEmbeddedTailnetAvailable(): boolean {
  return native?.isAvailable() ?? false;
}

export async function openEmbeddedTailnet(host: string) {
  const module = native;
  if (!module?.isAvailable()) throw new Error("Embedded Tailscale is unavailable");
  await module.start(host);

  function relativePath(value: string, protocol: "https:" | "wss:"): string {
    const url = new URL(value);
    if (
      url.protocol !== protocol ||
      url.hostname !== host ||
      url.port ||
      url.username ||
      url.password ||
      url.hash
    ) {
      throw new Error("The request does not address the paired Tailscale host");
    }
    return url.pathname + url.search;
  }

  return {
    authorizationUrl: () => module.authorizationUrl(),
    stop: () => module.stop(),
    request: async (url: string, init: RequestInit = {}): Promise<Response> => {
      if (init.body != null && typeof init.body !== "string") {
        throw new Error("Embedded Tailscale requests require a string body");
      }
      const headers = new Headers(init.headers);
      const response = await module.requestJson(
        init.method ?? "GET",
        relativePath(url, "https:"),
        init.body ?? "",
        headers.get("authorization") ?? "",
        headers.get("dpop") ?? "",
        headers.get("content-type") ?? "",
        headers.get(ORCHESTRATION_PROTOCOL_HEADER) ?? "",
      );
      const responseHeaders = new Headers({ "Content-Type": "application/json" });
      if (response.dpopNonce) responseHeaders.set("DPoP-Nonce", response.dpopNonce);
      return new Response([204, 205, 304].includes(response.status) ? null : response.body, {
        status: response.status,
        headers: responseHeaders,
      });
    },
    preview: async (url: string) => {
      const localUrl = await module.openPreview(relativePath(url, "https:"));
      return { url: localUrl, close: () => module.closePreview(localUrl) };
    },
    socket: async (url: string, authorization = "") => {
      const id = await module.openSocket(relativePath(url, "wss:"), authorization);
      return {
        read: () => module.readSocket(id),
        write: (payload: string | Uint8Array) =>
          typeof payload === "string"
            ? module.writeSocket(id, payload)
            : module.writeSocketBinary(id, payload),
        close: () => module.closeSocket(id),
      };
    },
  };
}
