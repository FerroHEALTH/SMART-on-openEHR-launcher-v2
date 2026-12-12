// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import { base64url } from "jose";
import { z } from "zod";
import { parseStrictJson } from "../../lib/json/strict-parse";
import { type EhrId, type EpisodeId, ehrIdSchema, episodeIdSchema } from "../../lib/launch/ids";
import {
  type EhrLaunchOptions,
  type InvalidLaunchOptions,
  type LaunchOptions,
  parseLaunchOptions,
} from "../../lib/launch/options";
import { err, ok, type Result } from "../../lib/result";
import type { Clock } from "../clock";
import { ArtefactError, type ArtefactErrorKind } from "../jose/artefact-error";
import { type SealedTyp, seal, unseal } from "../jose/seal";
import type { SealingKeys } from "../keys/key-ring";

/** The lifetime of a launch options code: 30 days (decision D4). */
export const OPTIONS_CODE_LIFETIME_SECONDS = 30 * 24 * 60 * 60;

/** The lifetime of the sealed `__launch` member of a `launch` value: 1 hour (decision D4). */
export const LAUNCH_VALUE_LIFETIME_SECONDS = 60 * 60;

/**
 * The size budget of a launch options code in octets; no specification governs it: our own
 * design.
 */
export const OPTIONS_CODE_MAX_OCTETS = 3072;

/**
 * The size budget of a `launch` value in octets, so an authorize URL that repeats it stays well
 * under the 8000 octets RFC 9110 §4.1 recommends every recipient supports.
 */
export const LAUNCH_VALUE_MAX_OCTETS = 4096;

/** Which encoded artefact an error is about. */
export type LaunchArtefact = "options code" | "launch";

/** Why launch options could not be encoded. */
export type LaunchEncodeError =
  | InvalidLaunchOptions
  | {
      readonly kind: "too-large";
      readonly artefact: LaunchArtefact;
      readonly octets: number;
      readonly limit: number;
      readonly description: string;
    }
  | { readonly kind: "not-embedded"; readonly description: string }
  | {
      readonly kind: "context-not-offered";
      readonly member: "ehrId" | "episodeId";
      readonly description: string;
    };

/** Why an options code or a `launch` value was refused. It is never repaired. */
export type LaunchDecodeError =
  | InvalidLaunchOptions
  | {
      readonly kind: "too-large";
      readonly artefact: LaunchArtefact;
      readonly octets: number;
      readonly limit: number;
      readonly description: string;
    }
  | {
      readonly kind: "malformed";
      readonly artefact: LaunchArtefact;
      readonly description: string;
      readonly cause?: unknown;
    }
  | { readonly kind: "unknown-member"; readonly member: string; readonly description: string }
  | {
      readonly kind: "duplicate-member";
      readonly artefact: LaunchArtefact;
      /** The repeated member name. */
      readonly member: string;
      /** Where the repeating object sits, as `parseStrictJson` writes it; `""` is the top level. */
      readonly path: string;
      readonly description: string;
    }
  | {
      readonly kind: "context-mismatch";
      readonly member: "ehrId" | "episodeId";
      readonly description: string;
    }
  | {
      readonly kind: "refused-artefact";
      readonly artefact: LaunchArtefact;
      readonly reason: ArtefactErrorKind;
      readonly description: string;
      readonly cause: ArtefactError;
    };

/** The context an embedded launch opens with: one EHR and, when chosen, one episode. */
export interface LaunchContext {
  readonly ehrId: EhrId;
  readonly episodeId?: EpisodeId;
}

/** A decoded `launch` value: the sealed options and the sealed context. */
export interface DecodedLaunch extends LaunchContext {
  readonly options: EhrLaunchOptions;
  /** When the value was sealed: its `iat` (RFC 7519 §4.1.6), the instant of a skipped sign-in. */
  readonly issuedAt: number;
}

/** A decoded launch options code: its options and when it was sealed. */
export interface DecodedOptionsCode {
  readonly options: LaunchOptions;
  /** When the code was sealed: its `iat` (RFC 7519 §4.1.6), the instant of a skipped sign-in. */
  readonly issuedAt: number;
}

const COMPACT_JWE =
  /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const BASE64URL = /^[A-Za-z0-9_-]+$/;

const sealedOptionsClaims = z.strictObject({
  opt: z.unknown(),
  iat: z.int().nonnegative(),
  exp: z.int(),
});
const sealedLaunchClaims = z.strictObject({
  opt: z.unknown(),
  ctx: z.strictObject({ ehrId: ehrIdSchema, episodeId: episodeIdSchema.optional() }),
  iat: z.int().nonnegative(),
  exp: z.int(),
});

function tooLarge(artefact: LaunchArtefact, octets: number, limit: number, hint = "") {
  return {
    kind: "too-large",
    artefact,
    octets,
    limit,
    description: `the ${artefact} is ${octets} octets, over the limit of ${limit}${hint}`,
  } as const;
}

const JWKS_HINT = "; register a JWKS URL in place of an inline JWKS";

/**
 * Seals launch options into a launch options code, the `{code}` of a `/sim/{code}` issuer: a
 * compact JWE of `typ` `sim+jwe` that lives 30 days (decision D1, D4).
 */
export async function encodeOptionsCode(
  sealing: SealingKeys,
  options: LaunchOptions,
  clock: Clock,
): Promise<Result<string, LaunchEncodeError>> {
  const checked = parseLaunchOptions(options);
  if (!checked.ok) return checked;
  const code = await seal(
    sealing,
    {
      typ: "sim+jwe",
      claims: { opt: checked.value },
      lifetimeSeconds: OPTIONS_CODE_LIFETIME_SECONDS,
    },
    clock,
  );
  if (code.length > OPTIONS_CODE_MAX_OCTETS) {
    return err(tooLarge("options code", code.length, OPTIONS_CODE_MAX_OCTETS, JWKS_HINT));
  }
  return ok(code);
}

async function open(
  sealing: SealingKeys,
  token: string,
  typ: SealedTyp,
  artefact: LaunchArtefact,
  clock: Clock,
): Promise<Result<unknown, LaunchDecodeError>> {
  if (!COMPACT_JWE.test(token)) {
    return err({
      kind: "malformed",
      artefact,
      description: `the ${artefact} is not a compact JWE`,
    });
  }
  try {
    return ok(await unseal(sealing, token, typ, clock));
  } catch (error) {
    if (!(error instanceof ArtefactError)) throw error;
    return err({
      kind: "refused-artefact",
      artefact,
      reason: error.kind,
      description: error.message,
      cause: error,
    });
  }
}

function claimsOf<T>(
  schema: z.ZodType<T>,
  payload: unknown,
  artefact: LaunchArtefact,
): Result<T, LaunchDecodeError> {
  const parsed = schema.safeParse(payload);
  if (parsed.success) return ok(parsed.data);
  return err({
    kind: "malformed",
    artefact,
    description: `the ${artefact} holds claims the launcher does not issue`,
    cause: parsed.error,
  });
}

/**
 * Opens a launch options code and parses its options.
 *
 * Refuses a code over the size budget, one that is altered, expired or of another `typ`, and one
 * whose options fail their schema.
 */
export async function decodeOptionsCode(
  sealing: SealingKeys,
  code: string,
  clock: Clock,
): Promise<Result<LaunchOptions, LaunchDecodeError>> {
  const opened = await openOptionsCode(sealing, code, clock);
  return opened.ok ? ok(opened.value.options) : opened;
}

/**
 * Opens a launch options code as {@link decodeOptionsCode} does, and returns its options with the
 * instant it was sealed.
 */
export async function openOptionsCode(
  sealing: SealingKeys,
  code: string,
  clock: Clock,
): Promise<Result<DecodedOptionsCode, LaunchDecodeError>> {
  if (code.length > OPTIONS_CODE_MAX_OCTETS) {
    return err(tooLarge("options code", code.length, OPTIONS_CODE_MAX_OCTETS));
  }
  const payload = await open(sealing, code, "sim+jwe", "options code", clock);
  if (!payload.ok) return payload;
  const claims = claimsOf(sealedOptionsClaims, payload.value, "options code");
  if (!claims.ok) return claims;
  const options = parseLaunchOptions(claims.value.opt);
  return options.ok ? ok({ options: options.value, issuedAt: claims.value.iat }) : options;
}

/**
 * Encodes the `launch` value of an embedded launch: base64url without padding of a JSON object
 * with `ehrId`, `episodeId` when one is chosen, and `__launch`, the sealed options and context
 * (`typ` `launch+jwe`, 1 hour).
 */
export async function encodeLaunchValue(
  sealing: SealingKeys,
  options: LaunchOptions,
  context: LaunchContext,
  clock: Clock,
): Promise<Result<string, LaunchEncodeError>> {
  const checked = parseLaunchOptions(options);
  if (!checked.ok) return checked;
  const opt = checked.value;
  if (opt.launchType !== "ehr") {
    return err({
      kind: "not-embedded",
      description: `a launch value belongs to an ehr launch, not a ${opt.launchType} launch`,
    });
  }
  if (opt.ehrIds.length > 0 && !opt.ehrIds.includes(context.ehrId)) {
    return err({
      kind: "context-not-offered",
      member: "ehrId",
      description: `ehrId ${context.ehrId} is not one of the EHRs the launch options offer`,
    });
  }
  if (opt.episodeId !== undefined && context.episodeId !== opt.episodeId) {
    return err({
      kind: "context-not-offered",
      member: "episodeId",
      description: `episodeId must be ${opt.episodeId}, the episode the launch options chose`,
    });
  }
  if (opt.episodeMode === "none" && context.episodeId !== undefined) {
    return err({
      kind: "context-not-offered",
      member: "episodeId",
      description: "episodeId must be absent: the launch options choose no episode",
    });
  }
  const ctx =
    context.episodeId === undefined
      ? { ehrId: context.ehrId }
      : { ehrId: context.ehrId, episodeId: context.episodeId };
  const sealed = await seal(
    sealing,
    { typ: "launch+jwe", claims: { opt, ctx }, lifetimeSeconds: LAUNCH_VALUE_LIFETIME_SECONDS },
    clock,
  );
  // NOTE: SMART App Launch 2.2, "Extensibility": a `__` member is an extension, and decision
  // D5 keeps `patient` out of the value.
  const value = base64url.encode(JSON.stringify({ ...ctx, __launch: sealed }));
  if (value.length > LAUNCH_VALUE_MAX_OCTETS) {
    return err(tooLarge("launch", value.length, LAUNCH_VALUE_MAX_OCTETS, JWKS_HINT));
  }
  return ok(value);
}

const LAUNCH_MEMBERS = new Set(["ehrId", "episodeId", "__launch"]);

function visibleMembers(value: string): Result<Record<string, unknown>, LaunchDecodeError> {
  const malformed = (description: string, cause?: unknown): Result<never, LaunchDecodeError> =>
    err({ kind: "malformed", artefact: "launch", description, cause });
  // NOTE: RFC 7515 §2, "Base64url Encoding": the URL-safe alphabet with every `=` omitted; any
  // other form (standard base64, padding, non-canonical trailing bits) is refused, never repaired.
  if (!BASE64URL.test(value)) {
    return malformed("launch must be base64url without padding (RFC 7515 section 2)");
  }
  let bytes: Uint8Array;
  try {
    bytes = base64url.decode(value);
  } catch (cause) {
    return malformed("launch is not valid base64url (RFC 7515 section 2)", cause);
  }
  if (base64url.encode(bytes) !== value) {
    return malformed("launch is not canonical base64url (RFC 7515 section 2)");
  }
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch (cause) {
    return malformed("launch does not decode to UTF-8 (RFC 8259 section 8.1)", cause);
  }
  // NOTE: RFC 8259 §4 leaves a repeated member name unpredictable and RFC 7515 §4 has a JOSE
  // parser reject one; the launcher is strict, so a repeated name is refused at any depth.
  const parsed = parseStrictJson(text);
  if (!parsed.ok) {
    const { error } = parsed;
    switch (error.kind) {
      case "syntax":
        return malformed("launch does not decode to JSON (RFC 8259 section 2)", error.cause);
      case "duplicate-member":
        return err({
          kind: "duplicate-member",
          artefact: "launch",
          member: error.member,
          path: error.path,
          description: `launch repeats the member \`${error.member}\` in ${
            error.path === "" ? "its top-level object" : `the object at \`${error.path}\``
          } (RFC 8259 section 4)`,
        });
      default: {
        const unhandled: never = error;
        return unhandled;
      }
    }
  }
  const json = parsed.value;
  if (typeof json !== "object" || json === null || Array.isArray(json)) {
    return malformed("launch does not decode to a JSON object");
  }
  const members: Record<string, unknown> = { ...json };
  for (const member of Object.keys(members)) {
    if (!LAUNCH_MEMBERS.has(member)) {
      return err({
        kind: "unknown-member",
        member,
        description: `launch holds the member \`${member}\`, which the launcher does not issue`,
      });
    }
  }
  return ok(members);
}

/**
 * Decodes a `launch` value and trusts only its sealed `__launch` member.
 *
 * Refuses a value over the size budget, one that is not canonical base64url of a JSON object,
 * one with a member the launcher does not issue, one whose `__launch` is altered, expired or of
 * another `typ`, and one whose visible `ehrId` or `episodeId` differs from the sealed context.
 */
export async function decodeLaunchValue(
  sealing: SealingKeys,
  value: string,
  clock: Clock,
): Promise<Result<DecodedLaunch, LaunchDecodeError>> {
  if (value.length > LAUNCH_VALUE_MAX_OCTETS) {
    return err(tooLarge("launch", value.length, LAUNCH_VALUE_MAX_OCTETS));
  }
  const members = visibleMembers(value);
  if (!members.ok) return members;
  const visible = members.value;
  const sealedToken = visible["__launch"];
  if (typeof sealedToken !== "string") {
    return err({
      kind: "malformed",
      artefact: "launch",
      description: "launch must hold the string member `__launch`",
    });
  }
  const payload = await open(sealing, sealedToken, "launch+jwe", "launch", clock);
  if (!payload.ok) return payload;
  const claims = claimsOf(sealedLaunchClaims, payload.value, "launch");
  if (!claims.ok) return claims;
  const { ctx } = claims.value;
  for (const member of ["ehrId", "episodeId"] as const) {
    if (visible[member] !== ctx[member]) {
      return err({
        kind: "context-mismatch",
        member,
        description: `launch member \`${member}\` differs from the sealed launch context`,
      });
    }
  }
  const options = parseLaunchOptions(claims.value.opt);
  if (!options.ok) return options;
  if (options.value.launchType !== "ehr") {
    return err({
      kind: "malformed",
      artefact: "launch",
      description: `launch seals the options of a ${options.value.launchType} launch, not an ehr launch`,
    });
  }
  const issuedAt = claims.value.iat;
  return ok(
    ctx.episodeId === undefined
      ? { options: options.value, ehrId: ctx.ehrId, issuedAt }
      : { options: options.value, ehrId: ctx.ehrId, episodeId: ctx.episodeId, issuedAt },
  );
}
