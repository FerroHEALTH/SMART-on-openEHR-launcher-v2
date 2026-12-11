// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import type { BackendClient, InteractiveClient } from "../../lib/launch/client";
import type { ClientId } from "../../lib/launch/ids";
import { err, ok, type Result } from "../../lib/result";
import {
  type AssertionClient,
  type AssertionContext,
  verifyClientAssertion,
} from "./client-assertion";
import { basicClientError, oauthError, type TokenFailure } from "./errors";
import type { TokenParameters } from "./request";

/**
 * The client credential a token request presents, by the method it uses (RFC 6749 §2.3; RFC 7521
 * §4.2; RFC 7523 §2.2). `none` is a public client that identifies itself with `client_id` alone.
 */
export type PresentedClient =
  | { readonly method: "none"; readonly clientId: string | undefined }
  | {
      readonly method: "client_secret_basic";
      readonly clientId: string;
      readonly secret: string;
      /** The `client_id` form parameter, which must name the same client when sent. */
      readonly bodyClientId: string | undefined;
    }
  | { readonly method: "client_secret_post"; readonly clientId: string; readonly secret: string }
  | {
      readonly method: "private_key_jwt";
      readonly clientId: string | undefined;
      readonly assertion: string;
      readonly assertionType: string | undefined;
    };

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

function formDecode(value: string): string | undefined {
  try {
    return decodeURIComponent(value.replaceAll("+", " "));
  } catch {
    // NOTE: RFC 6749 §2.3.1: the id and secret are form-encoded; one that does not decode is no
    // credential, which the caller answers with invalid_client.
    return undefined;
  }
}

function readBasic(
  header: string,
  bodyClientId: string | undefined,
): Result<PresentedClient, TokenFailure> {
  const [scheme, credentials, ...rest] = header.trim().split(/\s+/);
  const malformed = basicClientError(
    "the Authorization header is not an HTTP Basic credential of client_id:client_secret (RFC 6749 section 2.3.1)",
  );
  if (scheme?.toLowerCase() !== "basic" || credentials === undefined || rest.length > 0) {
    return err(malformed);
  }
  if (!BASE64.test(credentials) || credentials.length % 4 !== 0) return err(malformed);
  const decoded = Buffer.from(credentials, "base64").toString("utf8");
  const colon = decoded.indexOf(":");
  if (colon < 0) return err(malformed);
  const clientId = formDecode(decoded.slice(0, colon));
  const secret = formDecode(decoded.slice(colon + 1));
  if (clientId === undefined || secret === undefined || clientId === "") return err(malformed);
  return ok({ method: "client_secret_basic", clientId, secret, bodyClientId });
}

/**
 * Reads the client credential of a token request: the `Authorization` header, `client_secret`,
 * a `client_assertion`, or none.
 *
 * A request that uses more than one method is refused (RFC 6749 §2.3: the client "MUST NOT use
 * more than one authentication method in each request"): `invalid_client` when one of them is a
 * client assertion (RFC 7521 §4.2.1), with the 401 Basic answer when another is the
 * `Authorization` header, and `invalid_request` otherwise (RFC 6749 §5.2).
 */
export function readPresentedClient(
  headers: Headers,
  parameters: TokenParameters,
): Result<PresentedClient, TokenFailure> {
  const authorization = headers.get("authorization");
  const methods = [
    authorization === null ? undefined : "the Authorization header",
    parameters.client_secret === undefined ? undefined : "client_secret",
    parameters.client_assertion === undefined && parameters.client_assertion_type === undefined
      ? undefined
      : "client_assertion",
  ].filter((method) => method !== undefined);
  if (methods.length > 1) {
    const description = `the request authenticates the client with ${methods.join(" and ")}; use one method`;
    if (!methods.includes("client_assertion")) {
      // NOTE: RFC 6749 §5.2, invalid_request: a request that "utilizes more than one mechanism
      // for authenticating the client".
      return err(oauthError("invalid_request", `${description} (RFC 6749 section 2.3)`));
    }
    // NOTE: RFC 7521 §4.2.1, which extends RFC 6749 §2.3 for assertions: "if more than one client
    // authentication mechanism is used", the error "MUST be the invalid_client error code"; after
    // an Authorization header, RFC 6749 §5.2 makes it a 401 with a challenge (decision on #127).
    const reason = `${description} (RFC 6749 section 2.3, RFC 7521 section 4.2.1)`;
    return err(
      authorization === null ? oauthError("invalid_client", reason) : basicClientError(reason),
    );
  }
  if (authorization !== null) return readBasic(authorization, parameters.client_id);
  if (parameters.client_secret !== undefined) {
    if (parameters.client_id === undefined) {
      return err(oauthError("invalid_request", "client_secret is sent without client_id"));
    }
    return ok({
      method: "client_secret_post",
      clientId: parameters.client_id,
      secret: parameters.client_secret,
    });
  }
  if (parameters.client_assertion !== undefined) {
    return ok({
      method: "private_key_jwt",
      clientId: parameters.client_id,
      assertion: parameters.client_assertion,
      assertionType: parameters.client_assertion_type,
    });
  }
  if (parameters.client_assertion_type !== undefined) {
    // NOTE: RFC 7521 §4.2: client_assertion is REQUIRED with its type; §4.2.1 answers a failed
    // assertion authentication with invalid_client (decision on #127).
    return err(
      oauthError(
        "invalid_client",
        "client_assertion_type is sent without client_assertion; send the signed JWT as client_assertion (RFC 7521 section 4.2)",
      ),
    );
  }
  return ok({ method: "none", clientId: parameters.client_id });
}

/** The client a grant was issued to: its `client_id` and its launch registration. */
export interface GrantClient {
  readonly clientId: ClientId;
  readonly registration: InteractiveClient;
}

/** A client the token endpoint has authenticated. */
export interface AuthenticatedClient {
  readonly clientId: ClientId;
  readonly type: "public" | "confidential-symmetric" | "confidential-asymmetric";
}

/** What the grant requires of a public client's `client_id`. */
export type ClientIdRule = "required" | "optional";

function describeMethod(presented: PresentedClient): string {
  switch (presented.method) {
    case "none":
      return "no credential";
    case "client_secret_basic":
      return "client_secret_basic";
    case "client_secret_post":
      return "client_secret_post";
    case "private_key_jwt":
      return "a client assertion";
    default: {
      const unreachable: never = presented;
      return unreachable;
    }
  }
}

/** Refuses a client with `invalid_client`, with the Basic challenge when it tried HTTP Basic. */
function clientError(presented: PresentedClient, description: string): TokenFailure {
  return presented.method === "client_secret_basic"
    ? basicClientError(description)
    : oauthError("invalid_client", description);
}

function authenticatePublic(
  presented: PresentedClient,
  grant: GrantClient,
  rule: ClientIdRule,
): Result<AuthenticatedClient, TokenFailure> {
  if (presented.method !== "none") {
    const description =
      grant.registration.mode === "open"
        ? // NOTE: decision D11: an open client has no registration to check a credential against.
          `client ${grant.clientId} is an open-mode client, which is public and sends no credential; this request sends ${describeMethod(presented)}. Register the client in the launch options to test a confidential client`
        : `client ${grant.clientId} is a public client, which sends client_id and no credential; this request sends ${describeMethod(presented)} (SMART App Launch 2.2, Obtain access token)`;
    return err(clientError(presented, description));
  }
  if (presented.clientId === undefined) {
    if (rule === "optional") return ok({ clientId: grant.clientId, type: "public" });
    // NOTE: RFC 6749 §4.1.3: client_id is REQUIRED "if the client is not authenticating";
    // SMART App Launch 2.2, "Obtain access token": "Required for public apps".
    return err(oauthError("invalid_request", "client_id is required for a public client"));
  }
  if (presented.clientId !== grant.clientId) {
    // NOTE: RFC 6749 §5.2, invalid_grant: the grant "was issued to another client".
    return err(oauthError("invalid_grant", "client_id is not the client the grant was issued to"));
  }
  return ok({ clientId: grant.clientId, type: "public" });
}

/** Compares two secrets in time that does not depend on where they differ, or on their length. */
export function secretsMatch(presented: string, registered: string): boolean {
  const digest = (value: string) => createHash("sha256").update(value, "utf8").digest();
  return timingSafeEqual(digest(presented), digest(registered));
}

function authenticateSymmetric(
  presented: PresentedClient,
  grant: GrantClient,
  secret: string,
): Result<AuthenticatedClient, TokenFailure> {
  if (presented.method !== "client_secret_basic") {
    // NOTE: SMART App Launch 2.2, client-confidential-symmetric: the client authenticates with
    // HTTP Basic; client_secret_post is not offered, as discovery lists client_secret_basic only.
    return err(
      oauthError(
        "invalid_client",
        `client ${grant.clientId} is registered as confidential-symmetric and authenticates with client_secret_basic (an Authorization: Basic header); this request sends ${describeMethod(presented)} (SMART App Launch 2.2, client-confidential-symmetric)`,
      ),
    );
  }
  if (presented.bodyClientId !== undefined && presented.bodyClientId !== presented.clientId) {
    return err(
      basicClientError(
        `client_id ${presented.bodyClientId} in the form does not match the client ${presented.clientId} of the Authorization header`,
      ),
    );
  }
  // NOTE: RFC 6749 §2.3.1: the id and secret are compared as given; the secret in constant time.
  const knownClient = presented.clientId === grant.clientId;
  const secretOk = secretsMatch(presented.secret, secret);
  if (!knownClient || !secretOk) {
    return err(
      basicClientError(
        knownClient
          ? `the client_secret in the Authorization header is not the secret registered for client ${grant.clientId}`
          : `the Authorization header names client ${presented.clientId}; the grant was issued to client ${grant.clientId}`,
      ),
    );
  }
  return ok({ clientId: grant.clientId, type: "confidential-symmetric" });
}

async function authenticateAsymmetric(
  presented: PresentedClient,
  clientId: ClientId,
  auth: AssertionClient["auth"],
  context: AssertionContext,
): Promise<Result<AuthenticatedClient, TokenFailure>> {
  if (presented.method !== "private_key_jwt") {
    return err(
      clientError(
        presented,
        `client ${clientId} is registered as confidential-asymmetric and authenticates with private_key_jwt (client_assertion and client_assertion_type); this request sends ${describeMethod(presented)} (SMART App Launch 2.2, client-confidential-asymmetric)`,
      ),
    );
  }
  const verified = await verifyClientAssertion(presented, { clientId, auth }, context);
  if (!verified.ok) return verified;
  return ok({ clientId, type: "confidential-asymmetric" });
}

/**
 * Authenticates the client of a backend service, which presents a `private_key_jwt` assertion
 * signed with a key of its registration (SMART App Launch 2.2, Backend Services, "Obtain access
 * token"). Any other method, or none, is `invalid_client` (RFC 6749 §5.2).
 */
export function authenticateBackendClient(
  presented: PresentedClient,
  client: BackendClient,
  context: AssertionContext,
): Promise<Result<AuthenticatedClient, TokenFailure>> {
  return authenticateAsymmetric(presented, client.clientId, client.auth, context);
}

/**
 * Authenticates the client of a token request against the client the grant was issued to.
 *
 * A public client (open mode, or registered as public) presents its `client_id` and no
 * credential. A confidential-symmetric client presents `client_secret_basic`, and a
 * confidential-asymmetric client a `private_key_jwt` assertion (SMART App Launch 2.2, Client
 * Authentication). A missing or wrong credential is `invalid_client` (RFC 6749 §5.2).
 */
export async function authenticateClient(
  presented: PresentedClient,
  grant: GrantClient,
  rule: ClientIdRule,
  context: AssertionContext,
): Promise<Result<AuthenticatedClient, TokenFailure>> {
  const registration = grant.registration;
  if (registration.mode === "open") return authenticatePublic(presented, grant, rule);
  const auth = registration.auth;
  switch (auth.type) {
    case "public":
      return authenticatePublic(presented, grant, rule);
    case "confidential-symmetric":
      return authenticateSymmetric(presented, grant, auth.secret);
    case "confidential-asymmetric":
      return authenticateAsymmetric(presented, grant.clientId, auth, context);
    default: {
      const unreachable: never = auth;
      return unreachable;
    }
  }
}
