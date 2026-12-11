// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { z } from "zod";
import { err, ok, type Result } from "../result";
import { parseScope } from "../scopes";
import { backendClientSchema, interactiveClientSchema, uniqueArray } from "./client";
import { ehrIdSchema, episodeIdSchema, practitionerIdSchema } from "./ids";

/**
 * The errors a developer can ask a launch to simulate, each the error the specification names
 * for its case: at authorize `invalid_client`, `invalid_scope` and a redirect URI mismatch; at the
 * token endpoint `invalid_client` and `invalid_grant` for an expired refresh token; at the proxy
 * `invalid_token` for an invalid or an expired token (RFC 6749 §4.1.2.1, §5.2; RFC 6750 §3.1).
 */
export const SIMULATED_ERRORS = [
  "authorize-invalid-client",
  "authorize-invalid-scope",
  "authorize-invalid-redirect-uri",
  "token-invalid-client",
  "token-expired-refresh-token",
  "request-invalid-token",
  "request-expired-token",
] as const;

/** One simulated error. */
export type SimulatedError = (typeof SIMULATED_ERRORS)[number];

/**
 * The simulated errors the proxy answers on every call, as `invalid_token` (RFC 6750 §3.1). They
 * travel in the access token as the signed private claim `sim_error`.
 */
export const REQUEST_SIMULATED_ERRORS = [
  "request-invalid-token",
  "request-expired-token",
] as const satisfies readonly SimulatedError[];

/** One simulated error the proxy answers. */
export type RequestSimulatedError = (typeof REQUEST_SIMULATED_ERRORS)[number];

/** The simulated errors a backend service can meet: it has no authorize step and no refresh. */
export const BACKEND_SIMULATED_ERRORS = [
  "token-invalid-client",
  "request-invalid-token",
  "request-expired-token",
] as const satisfies readonly SimulatedError[];

/**
 * The PKCE rule of a launch (decision D8): `s256-required` for every client, or
 * `optional-for-confidential`, which lets a confidential client use the code grant without PKCE
 * as SMART on openEHR, "Flow Recommendations", allows.
 */
export const PKCE_MODES = ["s256-required", "optional-for-confidential"] as const;

/** One PKCE rule. */
export type PkceMode = (typeof PKCE_MODES)[number];

/**
 * What an interactive launch with no `episodeId` does about `launch/episode`: `ask` shows the
 * episode picker during the launch, `none` withholds the scope so the launch has no episode.
 * Absent means `ask`. No specification governs the choice: our own design (#128).
 */
export const EPISODE_MODES = ["ask", "none"] as const;

/** One episode mode. */
export type EpisodeMode = (typeof EPISODE_MODES)[number];

/** How the launcher logs in to a CDR the developer named (docs/architecture.md section 3.12). */
export const REMOTE_CDR_AUTH_KINDS = ["none", "basic", "bearer"] as const;

/** The most octets of a sealed CDR descriptor; no specification governs it: our own design. */
export const CDR_DESCRIPTOR_MAX_OCTETS = 1024;

/**
 * Whether the simulated EHR frame shows its patient banner: `shown` or `hidden`. Absent means
 * `shown`. The frame's banner and the `need_patient_banner` of the token response follow it
 * together (SMART App Launch 2.2, "Launch context arrives with your access_token"). No
 * specification governs the choice: our own design (#27).
 */
export const FRAME_BANNER_MODES = ["shown", "hidden"] as const;

/** One frame banner mode. */
export type FrameBannerMode = (typeof FRAME_BANNER_MODES)[number];

/**
 * Parses the CDR a launch reads and writes through the proxy: the configured CDR, or a CDR the
 * developer named, as the sealed descriptor the compatibility check returned and the login it
 * needs. The descriptor never carries a credential (R1); the server opens and checks it.
 */
export const cdrChoiceSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("configured") }),
  z.strictObject({
    kind: z.literal("remote"),
    auth: z.enum(REMOTE_CDR_AUTH_KINDS),
    descriptor: z
      .string()
      .max(CDR_DESCRIPTOR_MAX_OCTETS, `must be at most ${CDR_DESCRIPTOR_MAX_OCTETS} octets`)
      .regex(
        /^[A-Za-z0-9_-]+\.\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/,
        "must be the sealed descriptor of a compatibility check",
      ),
    /**
     * The browser session whose credential cookie encoded the launch; the server sets it from the
     * cookie, never from the form (docs/architecture.md section 3.12, B1).
     */
    sid: z
      .string()
      .regex(/^[A-Za-z0-9_-]{22}$/, "must be the session of a credential cookie")
      .optional(),
  }),
]);

/** The CDR a launch uses. */
export type CdrChoice = z.output<typeof cdrChoiceSchema>;

/** A CDR the developer named, as the launch form and the pickers carry it. */
export type RemoteCdrChoice = Extract<CdrChoice, { readonly kind: "remote" }>;

function noOtherKeys(launchType: string) {
  return {
    error: (issue: z.core.$ZodRawIssue) =>
      issue.code === "unrecognized_keys"
        ? `${issue.keys.map((key) => `\`${key}\``).join(", ")} is not an option of the ${launchType} launch type`
        : undefined,
  };
}

// NOTE: SMART App Launch 2.2, "Obtain access token": a token "SHOULD have a valid lifetime no
// greater than one hour"; "Backend Services": `expires_in` "SHOULD NOT exceed 300".
const lifetime = (max: number) =>
  z
    .int({ error: "must be a whole number of seconds" })
    .min(1, "must be at least 1 second")
    .max(max, `must be at most ${max} seconds`);

const interactiveShape = {
  cdr: cdrChoiceSchema,
  client: interactiveClientSchema,
  ehrIds: uniqueArray(ehrIdSchema, "EHR id"),
  episodeId: episodeIdSchema.optional(),
  episodeMode: z.enum(EPISODE_MODES).optional(),
  userType: z.enum(["practitioner", "patient"]),
  practitionerIds: uniqueArray(practitionerIdSchema, "practitioner id"),
  skipLogin: z.boolean(),
  skipConsent: z.boolean(),
  pkce: z.enum(PKCE_MODES),
  accessTokenLifetime: lifetime(3600).optional(),
  simulatedError: z.enum(SIMULATED_ERRORS).optional(),
};

const ehrLaunchSchema = z.strictObject(
  {
    launchType: z.literal("ehr"),
    ...interactiveShape,
    simulateEhrFrame: z.boolean(),
    frameBanner: z.enum(FRAME_BANNER_MODES).optional(),
  },
  noOtherKeys("ehr"),
);

const standaloneLaunchSchema = z.strictObject(
  { launchType: z.literal("standalone"), ...interactiveShape },
  noOtherKeys("standalone"),
);

const backendLaunchSchema = z.strictObject(
  {
    launchType: z.literal("backend-service"),
    cdr: cdrChoiceSchema,
    client: backendClientSchema,
    accessTokenLifetime: lifetime(300).optional(),
    simulatedError: z.enum(BACKEND_SIMULATED_ERRORS).optional(),
  },
  noOtherKeys("backend-service"),
);

type Interactive = z.output<typeof ehrLaunchSchema> | z.output<typeof standaloneLaunchSchema>;
type Backend = z.output<typeof backendLaunchSchema>;

function checkInteractive(options: Interactive, ctx: z.RefinementCtx): void {
  if (
    options.cdr.kind === "remote" &&
    options.cdr.auth !== "none" &&
    options.client.mode !== "registered"
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["client"],
      // NOTE: RFC 9700 §4.1.3: a session credential needs exact registered redirect URIs, so a
      // code is never sent to a redirect URI the developer did not register (R1).
      message: "a CDR with a credential needs a registered client with exact redirect URIs",
    });
  }
  const confidential =
    options.client.mode === "registered" && options.client.auth.type !== "public";
  if (options.pkce === "optional-for-confidential" && !confidential) {
    ctx.addIssue({
      code: "custom",
      path: ["pkce"],
      // NOTE: SMART App Launch 2.2, "Considerations for PKCE Support": all apps SHALL use PKCE;
      // only SMART on openEHR, "Flow Recommendations", exempts confidential clients (D8).
      message: "optional-for-confidential needs a registered confidential client",
    });
  }
  if (options.episodeId !== undefined && options.ehrIds.length !== 1) {
    ctx.addIssue({
      code: "custom",
      path: ["episodeId"],
      message: "an episode is chosen within one EHR: ehrIds must hold exactly one EHR id",
    });
  }
  if (options.episodeId !== undefined && options.episodeMode !== undefined) {
    ctx.addIssue({
      code: "custom",
      path: ["episodeId"],
      message: "an episode is chosen, so episodeMode must be absent: it applies only without one",
    });
  }
  if (
    options.launchType === "ehr" &&
    options.frameBanner !== undefined &&
    !options.simulateEhrFrame
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["frameBanner"],
      message: "the frame banner applies only inside the EHR frame: simulateEhrFrame must be true",
    });
  }
  if (options.userType === "patient" && options.practitionerIds.length > 0) {
    ctx.addIssue({
      code: "custom",
      path: ["practitionerIds"],
      message: "a patient-facing launch signs in the patient, so it names no practitioner",
    });
  }
  const users = options.userType === "patient" ? options.ehrIds : options.practitionerIds;
  if (options.skipLogin && users.length !== 1) {
    ctx.addIssue({
      code: "custom",
      path: ["skipLogin"],
      message: `skipping sign-in needs exactly one ${options.userType === "patient" ? "EHR id" : "practitioner id"} to sign in`,
    });
  }
  if (options.client.mode === "registered") {
    checkRegisteredScopes(options.client.scope, "interactive", ctx);
  }
}

function checkRegisteredScopes(
  scope: string,
  flow: "interactive" | "backend",
  ctx: z.RefinementCtx,
): void {
  const parsed = parseScope(scope);
  if (!parsed.ok) return;
  for (const token of parsed.value) {
    const system = token.kind === "resource" && token.context === "system";
    let problem: string | undefined;
    if (token.kind === "unsupported") {
      problem = `is a scope the launcher never grants (${token.reason})`;
    } else if (flow === "interactive" && system) {
      // NOTE: SMART on openEHR, "Resource Scopes": `system` acts "without a user context", which
      // only a backend service has (SMART App Launch 2.2, "Backend Services", "Scopes").
      problem = "is a system/ scope, which only a backend-service launch registers";
    } else if (flow === "backend" && !system) {
      problem = "is not a system/ scope; a backend service registers system/ scopes only";
    }
    if (problem !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["client", "scope"],
        message: `scope \`${token.scope}\` ${problem}`,
      });
    }
  }
}

function checkBackend(options: Backend, ctx: z.RefinementCtx): void {
  if (options.cdr.kind === "remote" && options.cdr.auth !== "none") {
    ctx.addIssue({
      code: "custom",
      path: ["cdr", "auth"],
      // NOTE: docs/architecture.md section 3.12 (R1): the credential lives in a browser session.
      message:
        "a backend service has no browser session, so it reaches a CDR without a credential only",
    });
  }
  checkRegisteredScopes(options.client.scope, "backend", ctx);
}

/**
 * Parses the launch options a developer chooses: the launch type, the client, the context, the
 * skipped screens, the PKCE rule, the token lifetime, the simulated error and the CDR.
 *
 * Every option is checked alone and against the others; no specification governs the option set,
 * which is our own design.
 */
export const launchOptionsSchema = z
  .discriminatedUnion("launchType", [ehrLaunchSchema, standaloneLaunchSchema, backendLaunchSchema])
  .superRefine((options, ctx) => {
    switch (options.launchType) {
      case "ehr":
      case "standalone":
        checkInteractive(options, ctx);
        return;
      case "backend-service":
        checkBackend(options, ctx);
        return;
      default: {
        const unreachable: never = options;
        return unreachable;
      }
    }
  });

/** Launch options, made only by {@link parseLaunchOptions} or the launch code decoders. */
export type LaunchOptions = z.output<typeof launchOptionsSchema>;

/** The options of an embedded (EHR) launch. */
export type EhrLaunchOptions = Extract<LaunchOptions, { readonly launchType: "ehr" }>;

/**
 * Answers whether the simulated EHR frame shows the patient banner for a launch: an embedded
 * launch in the frame whose banner is not hidden. The token response sends `need_patient_banner`
 * as its negation, so the frame and the app never both show a banner or both leave it out.
 */
export function frameShowsBanner(options: LaunchOptions): boolean {
  return (
    options.launchType === "ehr" && options.simulateEhrFrame && options.frameBanner !== "hidden"
  );
}

/** The launch types: embedded, standalone, and backend services. */
export type LaunchType = LaunchOptions["launchType"];

/** Launch options that fail their schema, with every problem named. */
export interface InvalidLaunchOptions {
  readonly kind: "invalid-options";
  /** Each problem as `<path>: <message>`, joined with `; `. */
  readonly description: string;
  readonly cause: z.ZodError;
}

/** Returns each issue of a Zod error as `<path>: <message>`, joined with `; `. */
export function describeIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => {
      const path = issue.path.map(String).join(".");
      return path === "" ? issue.message : `${path}: ${issue.message}`;
    })
    .join("; ");
}

/** Parses untrusted launch options; never repairs them. */
export function parseLaunchOptions(input: unknown): Result<LaunchOptions, InvalidLaunchOptions> {
  const parsed = launchOptionsSchema.safeParse(input);
  if (parsed.success) return ok(parsed.data);
  return err({
    kind: "invalid-options",
    description: `launch options refused: ${describeIssues(parsed.error)}`,
    cause: parsed.error,
  });
}
