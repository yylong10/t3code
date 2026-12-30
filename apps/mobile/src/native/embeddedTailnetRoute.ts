import * as SecureStore from "expo-secure-store";

import { isEmbeddedTailnetAvailable, openEmbeddedTailnet } from "./embeddedTailnet";

type Transport = Awaited<ReturnType<typeof openEmbeddedTailnet>>;
type ActiveRoute = { readonly host: string; readonly transport: Transport };

const routeKey = "t3.embedded-tailnet.host";
const storageOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
let activeRoute: ActiveRoute | undefined;
let selectedHost: string | null | undefined;
let transition = Promise.resolve();

function updateRoute<A>(operation: () => Promise<A>): Promise<A> {
  const next = transition.then(operation);
  transition = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

async function activateRoute(host: string): Promise<Transport> {
  if (activeRoute?.host === host) return activeRoute.transport;
  if (activeRoute) {
    await activeRoute.transport.stop();
    activeRoute = undefined;
  }
  const transport = await openEmbeddedTailnet(host);
  activeRoute = { host, transport };
  return transport;
}

export function startEmbeddedRoute(host: string): Promise<void> {
  return updateRoute(async () => {
    await activateRoute(host);
    await SecureStore.setItemAsync(routeKey, host, storageOptions);
    selectedHost = host;
  });
}

export function stopEmbeddedRoute(): Promise<void> {
  return updateRoute(async () => {
    if (activeRoute) {
      await activeRoute.transport.stop();
      activeRoute = undefined;
    }
    await SecureStore.deleteItemAsync(routeKey, storageOptions);
    selectedHost = null;
  });
}

export async function embeddedRouteAuthorizationUrl(): Promise<string | null> {
  return (await activeRoute?.transport.authorizationUrl()) || null;
}

export function selectedEmbeddedRouteHost(): string | null {
  if (!isEmbeddedTailnetAvailable()) return null;
  if (selectedHost === undefined) selectedHost = SecureStore.getItem(routeKey, storageOptions);
  return selectedHost;
}

export function embeddedRouteFor(url: URL): Promise<Transport> | undefined {
  const host = selectedEmbeddedRouteHost();
  if (!host || host !== url.hostname) return undefined;
  if (activeRoute?.host === host) return Promise.resolve(activeRoute.transport);
  return updateRoute(async () => {
    if (selectedEmbeddedRouteHost() !== host)
      throw new Error("Embedded Tailscale was disconnected");
    return activateRoute(host);
  });
}

export const fetchThroughEmbeddedRoute: typeof fetch = async (input, init) => {
  if (!selectedEmbeddedRouteHost()) return fetch(input, init);
  const url = new URL(
    typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
  );
  const opening = embeddedRouteFor(url);
  if (!opening) return fetch(input, init);
  const request = new Request(input, init);
  const transport = await opening;
  return transport.request(url.href, {
    method: request.method,
    headers: request.headers,
    body: request.body === null ? null : await request.text(),
  });
};
