// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { z } from "zod";
import { parseScope, serializeScopeSet } from "../scopes";
import { clientIdSchema, clientSecretSchema } from "./ids";

// URI characters only (RFC 3986 §2): the URL parser would drop whitespace silently.
const URI_CHARACTERS = /^[\x21-\x7E]+$/;

function absoluteUri(value: string): URL | undefined {
  return URI_CHARACTERS.test(value) && URL.canParse(value) ? new URL(value) : undefined;
}

/**
 * Parses a redirect URI: an absolute URI without a fragment, at most 2048 characters
 * (RFC 6749 §3.1.2).
 */
export const redirectUriSchema = z
  .string()
  .max(2048, "must be at most 2048 characters")
  .refine((value) => absoluteUri(value) !== undefined, "must be an absolute URI (RFC 6749 §3.1.2)")
  .refine(
    (value) => !value.includes("#"),
    "must not include a fragment component (RFC 6749 §3.1.2)",
  );

/** Parses a JWKS URL: an absolute `https` URL without a fragment, at most 2048 characters. */
export const jwksUrlSchema = z
  .string()
  .max(2048, "must be at most 2048 characters")
  .refine(
    (value) => absoluteUri(value)?.protocol === "https:" && !value.includes("#"),
    // NOTE: SMART App Launch 2.2, client-confidential-asymmetric, "Registering a client": the
    // JWK Set URL is a "TLS-protected endpoint".
    "must be an absolute https URL without a fragment (SMART App Launch 2.2, client-confidential-asymmetric)",
  );

// RFC 7518 §6.2.2 and §6.3.2 list the private members of EC and RSA keys; `k` is a symmetric key.
const PRIVATE_MEMBERS = ["d", "p", "q", "dp", "dq", "qi", "oth", "k"] as const;

const publicJwkSchema = z
  .looseObject({ kty: z.enum(["RSA", "EC"], { error: "must be RSA or EC" }) })
  .superRefine((jwk, ctx) => {
    for (const member of PRIVATE_MEMBERS) {
      if (member in jwk) {
        ctx.addIssue({
          code: "custom",
          message: `holds the private member \`${member}\`: register public keys only (SMART App Launch 2.2, client-confidential-asymmetric)`,
        });
      }
    }
    const needed = jwk.kty === "RSA" ? ["n", "e"] : ["crv", "x", "y"];
    for (const member of needed) {
      if (typeof jwk[member] !== "string") {
        ctx.addIssue({
          code: "custom",
          message: `an ${jwk.kty} key needs the string member \`${member}\` (RFC 7518 §6)`,
        });
      }
    }
  });

/** Parses a JWK Set of public RSA or EC keys (RFC 7517 §5). */
export const publicJwkSetSchema = z.strictObject({
  keys: z.array(publicJwkSchema).min(1, "must hold at least one key"),
});

/** A JWK Set of public keys, as {@link publicJwkSetSchema} parsed it. */
export type PublicJwkSet = z.output<typeof publicJwkSetSchema>;

/**
 * Parses the allowed scopes of a registration and returns them in canonical form.
 *
 * Which scopes a launch type may register is checked with the launch options.
 */
export const registeredScopeSchema = z.string().transform((value, ctx) => {
  const parsed = parseScope(value);
  if (!parsed.ok) {
    ctx.addIssue({ code: "custom", message: parsed.error.description });
    return z.NEVER;
  }
  return serializeScopeSet(parsed.value);
});

const publicAuth = z.strictObject({ type: z.literal("public") });
const symmetricAuth = z.strictObject({
  type: z.literal("confidential-symmetric"),
  secret: clientSecretSchema,
});

/**
 * Parses the credential of an asymmetric client: exactly one of a JWKS URL or a JWK Set.
 */
export const asymmetricAuthSchema = z
  .strictObject({
    type: z.literal("confidential-asymmetric"),
    jwksUrl: jwksUrlSchema.optional(),
    jwks: publicJwkSetSchema.optional(),
  })
  .refine(
    (auth) => (auth.jwksUrl === undefined) !== (auth.jwks === undefined),
    // NOTE: SMART App Launch 2.2, client-confidential-asymmetric: "clients SHALL choose a
    // server-supported method at registration time", so a registration names exactly one.
    "a confidential-asymmetric client registers exactly one of jwksUrl or jwks",
  );

/** Parses how a registered client authenticates (SMART App Launch 2.2, "Client Authentication"). */
export const clientAuthSchema = z.discriminatedUnion("type", [
  publicAuth,
  symmetricAuth,
  asymmetricAuthSchema,
]);

/** How a registered client authenticates. */
export type ClientAuth = z.output<typeof clientAuthSchema>;

/** The client types of SMART App Launch 2.2, as a registration names them. */
export type ClientType = ClientAuth["type"];

/** Returns a schema of an array of `item` that refuses a repeated value. */
export function uniqueArray<T extends z.ZodType<string>>(item: T, what: string) {
  return z
    .array(item)
    .refine((values) => new Set(values).size === values.length, `must not repeat a ${what}`);
}

/**
 * Parses the client of an interactive launch.
 *
 * `open` carries no registration: the launcher takes the presented `client_id` as a public
 * client. `registered` carries the client id, the exact redirect URIs, the allowed scopes and the
 * credential.
 */
export const interactiveClientSchema = z.discriminatedUnion("mode", [
  z.strictObject({ mode: z.literal("open") }),
  z.strictObject({
    mode: z.literal("registered"),
    clientId: clientIdSchema,
    redirectUris: uniqueArray(redirectUriSchema, "redirect URI").min(
      1,
      "must hold at least one redirect URI",
    ),
    scope: registeredScopeSchema,
    auth: clientAuthSchema,
  }),
]);

/** The client of an interactive launch. */
export type InteractiveClient = z.output<typeof interactiveClientSchema>;

/**
 * Parses the client of a backend service: always registered, always asymmetric, with no
 * redirect URI (SMART App Launch 2.2, "Backend Services", "Registering a SMART Backend Service").
 */
export const backendClientSchema = z.strictObject({
  mode: z.literal("registered"),
  clientId: clientIdSchema,
  scope: registeredScopeSchema,
  auth: asymmetricAuthSchema,
});

/** The client of a backend service. */
export type BackendClient = z.output<typeof backendClientSchema>;
