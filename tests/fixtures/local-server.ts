// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { createServer, type RequestListener } from "node:http";

/** A plain HTTP server on a free loopback port, for the outbound GET tests. */
export interface LocalServer {
  readonly base: string;
  /** How many requests the server has answered. */
  hits(): number;
  close(): Promise<void>;
}

/** Starts a loopback HTTP server that answers with `listener`. */
export async function startLocalServer(listener: RequestListener): Promise<LocalServer> {
  let hits = 0;
  const server = createServer((request, response) => {
    hits += 1;
    listener(request, response);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("expected a TCP address");
  return {
    base: `http://127.0.0.1:${address.port}`,
    hits: () => hits,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
