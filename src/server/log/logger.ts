// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import type { ClientId } from "../../lib/launch/ids";
import type { CdrProblemKind } from "../../lib/pickers/types";
import { SUPPORTED_ITS_REST_VERSIONS } from "../cdr/its-rest-version";
import { type Clock, systemClock } from "../clock";
import { type LauncherRuntime, setupFixOf } from "../config/launcher-runtime";
import type { ProxyEndpoint } from "../proxy/endpoints";

/** The id of one request, made only by {@link newRequestId}, so a log line can tie to it. */
export type RequestId = string & { readonly __brand: "RequestId" };

/** Returns a fresh random {@link RequestId}. */
export function newRequestId(): RequestId {
  return crypto.randomUUID() as RequestId;
}

/** The name of an unexpected error, made only by {@link errorNameOf}. */
export type ErrorName = string & { readonly __brand: "ErrorName" };

/** Returns the error's `name` when it is a plain identifier: its message or stack may hold a value. */
export function errorNameOf(error: unknown): ErrorName {
  return (
    error instanceof Error && /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(error.name)
      ? error.name
      : "an unknown error"
  ) as ErrorName;
}

/** The `host` of a remote CDR's URL, made only by {@link cdrHostOf}. */
export type CdrHost = string & { readonly __brand: "CdrHost" };

/** Returns the `host` of `url` (hostname and port), which never holds userinfo or a path. */
export function cdrHostOf(url: string | URL): CdrHost {
  return new URL(url).host as CdrHost;
}

/** Why the proxy refused a request's token or its scopes (RFC 6750 §3.1). */
export type ProxyTokenRefusal = "no-token" | "invalid_token" | "insufficient_scope";

/** How a client authenticated, or tried to, at the token endpoint (RFC 6749 §2.3). */
export type ClientAuthMethod =
  | "none"
  | "client_secret_basic"
  | "client_secret_post"
  | "private_key_jwt"
  | "unreadable";

/** Why the token endpoint refused a client (RFC 6749 §5.2). */
export type ClientAuthRefusal =
  | "invalid_client"
  | "unauthorized_client"
  | "simulated-invalid_client";

/** The header that decided a server function call's refusal; `none` when it carried none. */
export type CsrfDecider = "sec-fetch-site" | "origin" | "referer" | "none";

/** The `Sec-Fetch-Site` values W3C Fetch Metadata Request Headers §2.3 defines. */
export type FetchSite = "same-origin" | "same-site" | "cross-site" | "none";

/** The picker reads that log a failed CDR read. */
export type PickerRead = "ehr-list" | "ehr-check" | "episode-list" | "episode-check" | "cdr-about";

/**
 * Every event the server logs, each with its own closed set of fields.
 *
 * No field takes a token, a secret, a client assertion, a request or response body, the CDR
 * credential or a sealing key: each is an id, a status, a kind from a closed union or a host.
 */
export type LogEvent =
  | {
      /** The proxy answered 502 or 504 because the CDR failed. */
      readonly event: "proxy.relay-failed";
      readonly requestId: RequestId;
      readonly clientId: ClientId;
      /** The ITS-REST operation the request maps to. */
      readonly endpoint: ProxyEndpoint["kind"];
      readonly status: 502 | 504;
      /** The host of a remote CDR the developer named; absent for the configured CDR. */
      readonly remoteCdrHost?: CdrHost | undefined;
    }
  | {
      /** The proxy refused the request's token (401) or its scopes (403). */
      readonly event: "proxy.token-refused";
      readonly requestId: RequestId;
      /** The `client_id` of a token whose signature verified; absent otherwise. */
      readonly clientId?: ClientId | undefined;
      readonly status: 401 | 403;
      readonly reason: ProxyTokenRefusal;
    }
  | {
      /** The token endpoint refused the client's authentication or its grant type. */
      readonly event: "token.client-auth-failed";
      readonly requestId: RequestId;
      /** The `client_id` the request named, when it parses as one (RFC 6749 Appendix A.1). */
      readonly clientId?: ClientId | undefined;
      readonly method: ClientAuthMethod;
      readonly status: 400 | 401;
      readonly reason: ClientAuthRefusal;
    }
  | {
      /** A request failed with an error no handler expected; the server answered 500. */
      readonly event: "server.unexpected-error";
      readonly requestId: RequestId;
      readonly error: ErrorName;
      readonly status: 500;
    }
  | {
      /** The CSRF middleware refused a server function call with 403. */
      readonly event: "serverfn.csrf-refused";
      readonly requestId: RequestId;
      readonly decidedBy: CsrfDecider;
      /** The `Sec-Fetch-Site` value, only when it is one of the four defined ones. */
      readonly fetchSite?: FetchSite | undefined;
      readonly status: 403;
    }
  | {
      /** A picker could not read the CDR. */
      readonly event: "pickers.read-failed";
      readonly requestId: RequestId;
      readonly read: PickerRead;
      readonly problem: CdrProblemKind;
    }
  | {
      /** Discovery leaves the ITS-REST release out: `OPTIONS /` failed. */
      readonly event: "cdr.version-unknown";
      readonly reason: "options-failed";
      readonly problem: CdrProblemKind;
    }
  | {
      /** Discovery leaves the ITS-REST release out: the CDR named none, or one not supported. */
      readonly event: "cdr.version-unknown";
      readonly reason: "no-version" | "unsupported-version";
    }
  | { readonly event: "remote-cdr.test-network" }
  | {
      /**
       * The configuration check refused the configuration. Each problem names a variable and may
       * quote an operator's value, such as a CIDR entry or a file path, but never a secret's value.
       */
      readonly event: "startup.refused";
      readonly problems: readonly string[];
      /** How the server runs, which decides the fix the message names. */
      readonly runtime: LauncherRuntime;
    }
  | { readonly event: "startup.check-failed"; readonly error: ErrorName };

/** The name of a {@link LogEvent}. */
export type LogEventName = LogEvent["event"];

/** The severity of a log line, fixed by its event. */
export type LogLevel = "error" | "warn" | "info";

const LEVELS = {
  "proxy.relay-failed": "error",
  "proxy.token-refused": "info",
  "token.client-auth-failed": "info",
  "server.unexpected-error": "error",
  "serverfn.csrf-refused": "info",
  "pickers.read-failed": "warn",
  "cdr.version-unknown": "warn",
  "remote-cdr.test-network": "warn",
  "startup.refused": "error",
  "startup.check-failed": "error",
} as const satisfies Record<LogEventName, LogLevel>;

const VERSION_HINT = "discovery leaves version out; set CDR_ITS_REST_VERSION to name the release";

const VERSION_CAUSE = {
  "options-failed": "the CDR did not answer OPTIONS /",
  "no-version": "the CDR answered OPTIONS / without restapi_specs_version",
  "unsupported-version": `the CDR reports a release outside ${SUPPORTED_ITS_REST_VERSIONS.join(", ")}`,
} as const;

/** Returns the fixed sentence a person reads for the event; it never holds a caller's text. */
function messageOf(event: LogEvent): string {
  switch (event.event) {
    case "proxy.relay-failed":
      return "the proxy could not relay the request to the CDR";
    case "proxy.token-refused":
      return "the proxy refused the request's access token or its scopes";
    case "token.client-auth-failed":
      return "the token endpoint refused the client";
    case "server.unexpected-error":
      return "the request failed with an unexpected error; the server answered 500";
    case "serverfn.csrf-refused":
      return "a server function call came from outside the launcher's own pages; the server answered 403";
    case "pickers.read-failed":
      return "a picker could not read the CDR";
    case "cdr.version-unknown":
      return `${VERSION_CAUSE[event.reason]}; ${VERSION_HINT}`;
    case "remote-cdr.test-network":
      return "remote CDR: using the installed test network";
    case "startup.refused": {
      const count = event.problems.length;
      return `the launcher cannot start: ${count} configuration problem${count === 1 ? "" : "s"}; fix: ${setupFixOf(event.runtime)}`;
    }
    case "startup.check-failed":
      return "the launcher cannot start: the configuration check failed";
  }
}

/** Writes one structured line per event. */
export interface Logger {
  /** Writes `event` as one JSON line with its time, level and message. */
  log(event: LogEvent): void;
}

/**
 * Creates a logger that writes each event as one JSON object on one line (JSON Lines).
 *
 * The line holds `time` (whole seconds, RFC 7519 §2 NumericDate), `level`, `msg` and the event's
 * own fields; `JSON.stringify` escapes a line break in any value, so no value forges a line
 * (ASVS 5.0 16.4.1).
 */
export function createLogger(write: (line: string) => void, clock: Clock): Logger {
  return {
    log(event) {
      write(
        JSON.stringify({
          time: clock.now(),
          level: LEVELS[event.event],
          msg: messageOf(event),
          ...event,
        }),
      );
    },
  };
}

/** The one logger of the server, writing to standard error. */
export const serverLog: Logger = createLogger((line) => {
  process.stderr.write(`${line}\n`);
}, systemClock);
