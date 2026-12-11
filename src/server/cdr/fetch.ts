// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { Fetch } from "./client.ts";
import {
  CdrTransportError,
  type CdrTransportLimits,
  type CreateConnection,
  sendToCdr,
} from "./transport.ts";

/**
 * Returns a {@link Fetch} that sends through {@link sendToCdr}, so the picker's CDR client gets the
 * connect timeout as well as its request timeout.
 *
 * It reads the method, the headers, a string body and the signal of `init`; the CDR's answer comes
 * back as a `Response` whose body is buffered, refused past `maxBytes` when that is given.
 */
export function transportFetch(
  limits: CdrTransportLimits,
  createConnection?: CreateConnection,
  maxBytes?: number,
): Fetch {
  return async (input, init) => {
    const headers: Record<string, string> = {};
    new Headers(init.headers).forEach((value, name) => {
      headers[name] = value;
    });
    const body = typeof init.body === "string" ? new TextEncoder().encode(init.body) : undefined;
    const reply = await sendToCdr(
      {
        method: init.method ?? "GET",
        url: new URL(input),
        headers,
        body,
        signal: init.signal ?? undefined,
      },
      limits,
      createConnection,
    );
    const answerHeaders = new Headers();
    for (const [name, value] of Object.entries(reply.headers)) {
      if (typeof value === "string") answerHeaders.set(name, value);
    }
    const chunks: Buffer[] = [];
    let total = 0;
    try {
      for await (const chunk of reply.body) {
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
        total += bytes.byteLength;
        if (maxBytes !== undefined && total > maxBytes) {
          reply.body.destroy();
          throw new CdrTransportError(
            "too-large",
            `the CDR answer exceeds ${maxBytes} octets, the most the launcher reads`,
            0,
          );
        }
        chunks.push(bytes);
      }
    } catch (error) {
      // NOTE: no specification governs this: our own design; an abort reports its own reason, so
      // the client tells a timeout from a broken connection.
      throw init.signal?.aborted === true ? init.signal.reason : error;
    }
    const empty = reply.status === 204 || reply.status === 304;
    return new Response(empty ? null : Buffer.concat(chunks), {
      status: reply.status,
      headers: answerHeaders,
    });
  };
}
