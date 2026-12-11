// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { z } from "zod";
import { LOOPBACK_HOSTS } from "../loopback";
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
  .refine(
    (value) => absoluteUri(value) !== undefined,
    "must be an absolute URI (RFC 6749 section 3.1.2)",
  )
  .refine(
    (value) => !value.includes("#"),
    "must not include a fragment component (RFC 6749 section 3.1.2)",
  );

// RFC 3986 §3.1 scheme characters with at least one period, as URL lower-cases them.
const REVERSE_DOMAIN_SCHEME = /^[a-z][a-z0-9+-]*(?:\.[a-z0-9+-]+)+:$/;

// Schemes that run script, carry inline content or read local files in a browser.
const REFUSED_SCHEMES: ReadonlySet<string> = new Set([
  "javascript:",
  "vbscript:",
  "data:",
  "blob:",
  "file:",
]);

function registeredSchemeProblem(value: string): string | undefined {
  const url = absoluteUri(value);
  if (url === undefined) return undefined;
  const { protocol, hostname } = url;
  if (REFUSED_SCHEMES.has(protocol)) {
    return `\`${value}\` uses the \`${protocol.slice(0, -1)}\` scheme, which no client controls as a redirect endpoint (RFC 9700 section 4.1, RFC 6749 section 3.1.2)`;
  }
  if (protocol === "https:" || REVERSE_DOMAIN_SCHEME.test(protocol)) return undefined;
  if (protocol === "http:") {
    // NOTE: RFC 6749 §3.1.2.1 and RFC 8252 §7.3: plain http only on a loopback host, the same
    // rule as an open client (owner decision on #72).
    return LOOPBACK_HOSTS.has(hostname)
      ? undefined
      : `\`${value}\` is http on a host that is not loopback: use https, or http on localhost, 127.0.0.1 or [::1] (RFC 8252 section 7.3)`;
  }
  // NOTE: RFC 8252 §8.4: a private-use scheme without a period SHOULD be rejected; the sandbox
  // rejects it, so a native app registers a reverse domain name scheme (RFC 8252 §7.1).
  return `\`${value}\` uses the scheme \`${protocol.slice(0, -1)}\`: use https, http on a loopback host, or a reverse domain name private-use scheme such as \`com.example.app\` (RFC 8252 section 7.1, section 8.4)`;
}

/**
 * Parses a redirect URI a client registers: a {@link redirectUriSchema} URI whose scheme is
 * `https`, `http` on a loopback host, or a reverse domain name private-use scheme of a native
 * app (RFC 8252 §7.1 and §7.3).
 */
export const registeredRedirectUriSchema = redirectUriSchema.superRefine((value, ctx) => {
  const problem = registeredSchemeProblem(value);
  if (problem !== undefined) ctx.addIssue({ code: "custom", message: problem });
});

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
          message: `an ${jwk.kty} key needs the string member \`${member}\` (RFC 7518 section 6)`,
        });
      }
    }
  });

/** Parses a JWK Set of public RSA or EC keys (RFC 7517 §5); other set members are dropped. */
// NOTE: RFC 7517 §4 and §5: members of a JWK or a JWK Set that are not understood "MUST be
// ignored", so the set strips them and each key keeps its own.
export const publicJwkSetSchema = z.object({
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
 * The `aud` values a launch accepts in a client assertion (decision T10): `either` the issuer
 * identifier or the token endpoint URL, `rfc10070` the issuer identifier only (RFC 10070 §4,
 * case B), or `smart-2.2` the token endpoint URL only (SMART App Launch 2.2,
 * client-confidential-asymmetric).
 */
export const ASSERTION_AUDIENCES = ["either", "rfc10070", "smart-2.2"] as const;

/** One client assertion audience rule; an absent one is `either`. */
export type AssertionAudience = (typeof ASSERTION_AUDIENCES)[number];

/** The audience rule of a launch that does not choose one. */
export const DEFAULT_ASSERTION_AUDIENCE: AssertionAudience = "either";

/**
 * Parses the credential of an asymmetric client: exactly one of a JWKS URL or a JWK Set, and
 * the client assertion audience the launch accepts, `either` when absent.
 */
export const asymmetricAuthSchema = z
  .strictObject({
    type: z.literal("confidential-asymmetric"),
    jwksUrl: jwksUrlSchema.optional(),
    jwks: publicJwkSetSchema.optional(),
    assertionAudience: z.enum(ASSERTION_AUDIENCES).optional(),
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
    redirectUris: uniqueArray(registeredRedirectUriSchema, "redirect URI").min(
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
