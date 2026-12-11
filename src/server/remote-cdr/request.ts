// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import { getRequestHeader, getRequestIP } from "@tanstack/react-start/server";
import { type BrowserRequestHeaders, clientAddressOf, rateLimitKey } from "./client-address";
import { getRemoteCdrConfig } from "./runtime";

/** What a server function knows of the browser request it serves. */
export interface BrowserRequest extends BrowserRequestHeaders {
  /** The client address the rate limits count (SSRF R15, S2). */
  readonly clientAddress: string;
  /** The rate-limit key of the client address, which also names its share of the sockets. */
  readonly clientKey: string;
  /** The `Cookie` header, or `null` when the request carries none. */
  readonly cookieHeader: string | null;
}

/** Reads the request of the running server function: its origin headers, client key and cookie. */
export async function browserRequest(): Promise<BrowserRequest> {
  const { trustProxy } = await getRemoteCdrConfig();
  const address = clientAddressOf(
    { forwardedFor: getRequestHeader("x-forwarded-for"), peer: getRequestIP() },
    trustProxy,
  );
  return {
    origin: getRequestHeader("origin"),
    fetchSite: getRequestHeader("sec-fetch-site"),
    clientAddress: address,
    clientKey: rateLimitKey(address),
    cookieHeader: getRequestHeader("cookie") ?? null,
  };
}
