// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

/** The path the container runtime probes; the image's `HEALTHCHECK` and the compose files name it. */
export const HEALTH_PATH = "/healthz";

/**
 * Builds the health answer: 200 with a short plain-text body that no cache keeps.
 *
 * It says only that the server is up with its configuration loaded; it names no version, key or
 * CDR, so the public path tells a visitor nothing about the deployment.
 */
export function healthResponse(): Response {
  // NOTE: no specification governs the health endpoint: our own design, a liveness probe that
  // never calls the CDR, so a CDR outage shows as an error page and not as a restart loop.
  return new Response("ok\n", {
    status: 200,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
