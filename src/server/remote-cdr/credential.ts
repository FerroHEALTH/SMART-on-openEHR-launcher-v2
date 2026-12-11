// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { err, ok, type Result } from "../../lib/result";
import { CdrCredential } from "../cdr/config";
import type { Clock } from "../clock";
import { ArtefactError } from "../jose/artefact-error";
import { type SealedTyp, seal, unseal } from "../jose/seal";
import type { SealingKeys } from "../keys/key-ring";
import type { RemoteCdrUrl } from "./url";

/** How the launcher logs in to a CDR the developer named. */
export type RemoteAuthKind = "none" | "basic" | "bearer";

/** The credential a developer gives for their CDR; it lives only in a sealed artefact. */
export type RemoteCredential =
  | { readonly kind: "none" }
  | { readonly kind: "basic"; readonly username: string; readonly password: string }
  | { readonly kind: "bearer"; readonly token: string };

/** The lifetime of the credential cookie and of the sealed credential: 8 hours (R1). */
export const CREDENTIAL_LIFETIME_SECONDS = 8 * 3600;

/** The name of the cookie that holds the sealed credential (draft-ietf-httpbis-rfc6265bis). */
export const CREDENTIAL_COOKIE = "__Host-cdr";

/** Tells whether a value holds no C0 control character and no DEL, which a header cannot carry. */
function noControl(value: string): boolean {
  return [...value].every((char) => {
    const code = char.codePointAt(0) ?? 0;
    return code >= 0x20 && code !== 0x7f;
  });
}

// NOTE: RFC 7617 §2: the user-id "cannot contain a colon"; RFC 6750 §2.1: b64token characters.
const usernameSchema = z
  .string()
  .min(1, "is required for Basic")
  .max(256, "is over 256 characters")
  .refine((value) => !value.includes(":"), "must not contain a colon (RFC 7617 section 2)")
  .refine(noControl, "must not contain a control character");
const passwordSchema = z
  .string()
  .min(1, "is required for Basic")
  .max(1024, "is over 1024 characters")
  .refine(noControl, "must not contain a control character");
const tokenSchema = z
  .string()
  .min(1, "is required for a bearer token")
  .max(4096, "is over 4096 characters")
  .regex(/^[A-Za-z0-9\-._~+/]+=*$/, "must be a token68 (RFC 6750 section 2.1)");

/** The credential fields a launch form posts, checked before the credential is used. */
export const remoteCredentialSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("none") }),
  z.strictObject({ kind: z.literal("basic"), username: usernameSchema, password: passwordSchema }),
  z.strictObject({ kind: z.literal("bearer"), token: tokenSchema }),
]);

/**
 * Returns the credential as the {@link CdrCredential} the proxy sends and redacts, or `null` for
 * `none`.
 */
export function cdrCredentialOf(credential: RemoteCredential): CdrCredential | null {
  switch (credential.kind) {
    case "none":
      return null;
    case "basic": {
      const pair = Buffer.from(`${credential.username}:${credential.password}`, "utf8");
      return new CdrCredential(`Basic ${pair.toString("base64")}`, "remote");
    }
    case "bearer":
      return new CdrCredential(`Bearer ${credential.token}`, "remote");
    default: {
      const unreachable: never = credential;
      return unreachable;
    }
  }
}

/**
 * Tells whether `fp`, the check id a descriptor names, is the check id `cid` a sealed credential
 * carries (docs/architecture.md 3.12, R8).
 */
export function checkIdMatches(fp: string, cid: string | undefined): boolean {
  if (cid === undefined) return false;
  const expected = Buffer.from(fp, "utf8");
  const actual = Buffer.from(cid, "utf8");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** The sealed forms of a credential: the browser's cookie, and the access and refresh tokens' claim. */
export type CredentialForm = "cookie" | "token";

const TYP = {
  cookie: "cdr-credential+jwe",
  token: "cdr-token+jwe",
} as const satisfies Record<CredentialForm, SealedTyp>;

const sealedCredentialSchema = z.object({
  u: z.string(),
  c: remoteCredentialSchema,
  cid: z.string().min(1).optional(),
  sid: z.string().min(1).optional(),
  fam: z.string().min(1).optional(),
  iat: z.int(),
  exp: z.int(),
});

/** A credential opened from its sealed form, with the base URL it was checked against. */
export interface OpenedCredential {
  readonly url: RemoteCdrUrl;
  readonly credential: RemoteCredential;
  /** The browser session of the cookie, sealed into the options code it encodes (B1). */
  readonly sid: string | undefined;
  /** The id of the compatibility check that sealed the credential; the descriptor's `fp` (R8). */
  readonly cid: string | undefined;
  /** The token family a token claim belongs to (S1). */
  readonly fam: string | undefined;
  readonly exp: number;
}

/** A credential sealed into the cookie, with the check id the descriptor names as `fp`. */
export interface SealedCredential {
  readonly token: string;
  readonly fp: string;
}

/**
 * Seals a base URL and its credential into the cookie: a compact JWE of `typ`
 * `cdr-credential+jwe` under the remote CDR key, with a random session id `sid` and a random check
 * id `cid`, that lives {@link CREDENTIAL_LIFETIME_SECONDS} (R1, R3, R8).
 *
 * The descriptor names `cid` as `fp`, so it binds to this sealed credential without a hash of the
 * secret.
 */
export async function sealCredential(
  keys: SealingKeys,
  url: RemoteCdrUrl,
  credential: RemoteCredential,
  clock: Clock,
  ids: { readonly sid?: string; readonly cid?: string } = {},
): Promise<SealedCredential> {
  const sid = ids.sid ?? randomBytes(16).toString("base64url");
  const cid = ids.cid ?? randomBytes(16).toString("base64url");
  const token = await seal(
    keys,
    {
      typ: TYP.cookie,
      claims: { u: url, c: credential, sid, cid },
      lifetimeSeconds: CREDENTIAL_LIFETIME_SECONDS,
    },
    clock,
  );
  return { token, fp: cid };
}

/**
 * Re-seals an opened credential as the claim of the tokens of one family: `typ`
 * `cdr-token+jwe`, bound to `fam` and expiring when the cookie it came from does, so the claim an
 * app reads is never the cookie (S1).
 *
 * @throws RangeError when the credential has already expired, which an opened one has not.
 */
export function sealTokenCredential(
  keys: SealingKeys,
  opened: OpenedCredential,
  fam: string,
  clock: Clock,
): Promise<string> {
  return seal(
    keys,
    {
      typ: TYP.token,
      claims: {
        u: opened.url,
        c: opened.credential,
        fam,
        ...(opened.cid === undefined ? {} : { cid: opened.cid }),
      },
      lifetimeSeconds: opened.exp - clock.now(),
    },
    clock,
  );
}

/**
 * Opens a sealed credential of one form; altered, expired, sealed with another key or of the other
 * form is refused with a message that names the cause, never the credential.
 */
export async function openCredential(
  keys: SealingKeys,
  token: string,
  clock: Clock,
  form: CredentialForm = "cookie",
): Promise<Result<OpenedCredential, string>> {
  let payload: unknown;
  try {
    payload = await unseal(keys, token, TYP[form], clock);
  } catch (error) {
    if (error instanceof ArtefactError) {
      return err(
        error.kind === "expired"
          ? "the CDR credential has expired; check the CDR again in the launch form"
          : "the sealed CDR credential is refused",
      );
    }
    throw error;
  }
  const parsed = sealedCredentialSchema.safeParse(payload);
  if (!parsed.success)
    return err("the sealed CDR credential holds claims the launcher does not issue");
  const { u, c, sid, cid, fam, exp } = parsed.data;
  // NOTE: the launcher sealed this URL after parseRemoteCdrUrl, and the tag proves it unchanged.
  return ok({ url: u as RemoteCdrUrl, credential: c, sid, cid, fam, exp });
}
