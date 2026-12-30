import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Socket from "effect/socket/Socket";
import { msg } from "gt-react-native";
import { m } from "../i18n/messages";

import { embeddedRouteFor } from "./embeddedTailnetRoute";

type EventName = "open" | "message" | "error" | "close";
type Listener = (event: Socket.WebSocketEvent) => void;
type NativeSocket = Awaited<
  ReturnType<Awaited<NonNullable<ReturnType<typeof embeddedRouteFor>>>["socket"]>
>;

class EmbeddedSocket implements Socket.WebSocketLike {
  readyState = 0;
  readonly #listeners = new Map<EventName, Map<Listener, boolean>>();
  #native: NativeSocket | undefined;
  #writes = Promise.resolve();

  constructor(open: Promise<NativeSocket>) {
    void this.#read(open);
  }

  addEventListener(type: EventName, listener: Listener, options?: { readonly once?: boolean }) {
    const listeners = this.#listeners.get(type) ?? new Map();
    if (!listeners.has(listener)) listeners.set(listener, options?.once === true);
    this.#listeners.set(type, listeners);
  }

  removeEventListener(type: EventName, listener: Listener) {
    this.#listeners.get(type)?.delete(listener);
  }

  send(data: string | Uint8Array<ArrayBuffer>) {
    if (this.readyState === 0) throw new Error("WebSocket is still connecting");
    if (this.readyState !== 1) return;
    const native = this.#native;
    this.#writes = this.#writes
      .then(async () => {
        if (this.readyState === 1 && native) await native.write(data);
      })
      .catch(() => this.#fail());
  }

  close(code = 1000, reason = "") {
    if (this.readyState >= 2) return;
    this.readyState = 3;
    void this.#native?.close().catch(() => undefined);
    this.#emit("close", { type: "close", code, reason, wasClean: true });
  }

  async #read(open: Promise<NativeSocket>) {
    try {
      const native = await open;
      if (this.readyState !== 0) {
        await native.close();
        return;
      }
      this.#native = native;
      this.readyState = 1;
      this.#emit("open", { type: "open" });
      while (this.readyState === 1) {
        const frame = await native.read();
        if (this.readyState === 1) {
          this.#emit("message", {
            type: "message",
            data: "text" in frame ? frame.text : frame.data,
          });
        }
      }
    } catch {
      this.#fail();
    }
  }

  #fail() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    void this.#native?.close().catch(() => undefined);
    this.#emit("error", { type: "error", message: m(msg("Embedded Tailscale connection failed")) });
    this.#emit("close", { type: "close", code: 1006, reason: "", wasClean: false });
  }

  #emit(type: EventName, event: Socket.WebSocketEvent & Record<string, unknown>) {
    const listeners = this.#listeners.get(type);
    if (!listeners) return;
    for (const [listener, once] of listeners) {
      if (once) listeners.delete(listener);
      listener(event);
    }
  }
}

export function withEmbeddedWebSocket(
  fallbackLayer: Layer.Layer<Socket.WebSocketConstructor>,
): Layer.Layer<Socket.WebSocketConstructor> {
  return Layer.effect(
    Socket.WebSocketConstructor,
    Effect.map(Effect.service(Socket.WebSocketConstructor), (fallback) => (url, options) => {
      const transport = embeddedRouteFor(new URL(url));
      if (!transport) return fallback(url, options);
      if (typeof options === "string" || Array.isArray(options)) {
        throw new Error("Embedded Tailscale does not support WebSocket subprotocols");
      }
      const headers = options && "headers" in options ? new Headers(options.headers) : null;
      for (const name of headers?.keys() ?? []) {
        if (name !== "authorization") {
          throw new Error("Unsupported embedded WebSocket header");
        }
      }
      return new EmbeddedSocket(
        transport.then((route) => route.socket(url, headers?.get("authorization") ?? "")),
      );
    }),
  ).pipe(Layer.provide(fallbackLayer));
}
