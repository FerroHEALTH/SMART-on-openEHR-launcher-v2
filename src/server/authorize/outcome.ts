// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

/**
 * The `error` codes the authorize endpoint returns to the client: RFC 6749 §4.1.2.1 and OpenID
 * Connect Core 1.0 §3.1.2.6.
 */
export type AuthorizeErrorCode =
  | "invalid_request"
  | "unsupported_response_type"
  | "invalid_scope"
  | "login_required"
  | "consent_required"
  | "interaction_required"
  | "request_not_supported"
  | "request_uri_not_supported";

/**
 * Why the request is answered with a launcher page and never redirected: the issuer, the launch
 * options, the `client_id`, the `redirect_uri` or the `launch` value cannot be trusted, so the
 * redirect URI cannot be either (RFC 6749 §4.1.2.1; RFC 9700 §4.11.2).
 */
export type PageReason =
  | "issuer"
  | "options"
  | "media-type"
  | "body-size"
  | "client_id"
  | "redirect_uri"
  | "launch"
  | "backend-service";

/** A simulated step the request needs before a code can be issued (#21 builds the pages). */
export type InteractionStep = "sign-in" | "consent" | "ehr-picker" | "episode-picker";

/** What the authorize endpoint decided for one request. */
export type AuthorizeOutcome =
  | {
      readonly kind: "page";
      readonly status: 400 | 404 | 413 | 415;
      readonly reason: PageReason;
      readonly description: string;
    }
  | {
      readonly kind: "error-redirect";
      readonly redirectUri: string;
      readonly error: AuthorizeErrorCode;
      readonly description: string;
      readonly state?: string;
    }
  | {
      readonly kind: "code-redirect";
      readonly redirectUri: string;
      readonly code: string;
      readonly state: string;
    }
  | {
      readonly kind: "interaction";
      /** The `{issuer}/auth/steps` URL with the authorize request's parameters. */
      readonly location: string;
      readonly steps: readonly InteractionStep[];
    };

/** Returns a page outcome. */
export function page(
  status: 400 | 404 | 413 | 415,
  reason: PageReason,
  description: string,
): AuthorizeOutcome {
  return { kind: "page", status, reason, description };
}

/**
 * Returns `text` with every character `error_description` may not hold percent-encoded as UTF-8,
 * so an echoed value stays inside `%x20-21 / %x23-5B / %x5D-7E` (RFC 6749 §4.1.2.1).
 */
export function toErrorDescription(text: string): string {
  let out = "";
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    const allowed = code >= 0x20 && code <= 0x7e && code !== 0x22 && code !== 0x5c;
    out += allowed
      ? char
      : [...new TextEncoder().encode(char)]
          .map((byte) => `%${byte.toString(16).toUpperCase().padStart(2, "0")}`)
          .join("");
  }
  return out;
}
