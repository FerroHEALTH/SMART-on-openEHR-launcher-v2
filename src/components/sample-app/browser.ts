// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { useSyncExternalStore } from "react";
import type { FlowEnvironment } from "@/lib/sample-app/flow";

const never = () => () => undefined;

/** Returns the page's origin in the browser, and an empty string while rendering on the server. */
export function useOrigin(): string {
  return useSyncExternalStore(
    never,
    () => window.location.origin,
    () => "",
  );
}

/** Returns what the sample app's flow needs from the browser; call it only in an effect. */
export function browserEnvironment(): FlowEnvironment {
  return {
    origin: window.location.origin,
    fetch: (input, init) => fetch(input, init),
    store: window.sessionStorage,
    now: () => Date.now(),
  };
}
