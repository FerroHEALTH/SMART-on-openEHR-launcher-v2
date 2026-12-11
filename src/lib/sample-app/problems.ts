// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

/**
 * Why the sample app could not start or finish a launch, as a value the page branches on.
 *
 * - `issuer`: the `iss` it was given is not one it launches against.
 * - `discovery`: the discovery document could not be read or lacks what the flow needs.
 * - `no-pending`: the callback has no launch of this tab to finish, or its `state` differs.
 * - `authorization`: the authorization server sent an error to the redirect URI
 *   (RFC 6749 §4.1.2.1).
 * - `token`: the token endpoint refused the code (RFC 6749 §5.2).
 * - `response`: an answer broke the protocol (a missing `id_token`, a wrong `nonce`).
 * - `network`: a request did not get an answer.
 */
export type LaunchProblem =
  | { readonly kind: "issuer"; readonly message: string }
  | { readonly kind: "discovery"; readonly url: string; readonly message: string }
  | { readonly kind: "no-pending"; readonly message: string }
  | {
      readonly kind: "authorization";
      readonly error: string;
      readonly description: string | undefined;
    }
  | {
      readonly kind: "token";
      readonly status: number;
      readonly error: string;
      readonly description: string | undefined;
    }
  | { readonly kind: "response"; readonly message: string }
  | { readonly kind: "network"; readonly url: string; readonly message: string };

/** Returns the message of a thrown value, for a problem the page shows as text. */
export function messageOf(thrown: unknown): string {
  return thrown instanceof Error ? thrown.message : String(thrown);
}
