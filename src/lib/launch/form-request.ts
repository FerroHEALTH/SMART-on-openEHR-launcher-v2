// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { z } from "zod";
import { parseStrictJson } from "../json/strict-parse";
import { err, ok, type Result } from "../result";
import { DEFAULT_ASSERTION_AUDIENCE } from "./client";
import { type LaunchFormField, type LaunchFormValues, launchFormValuesSchema } from "./form-values";
import type { EhrId, EpisodeId } from "./ids";
import {
  BACKEND_SIMULATED_ERRORS,
  type LaunchOptions,
  launchOptionsSchema,
  type SimulatedError,
} from "./options";

/** One problem of the launch form, on the field it concerns or on the whole form. */
export interface LaunchFormIssue {
  readonly field: LaunchFormField | "form";
  readonly message: string;
}

/** What a valid launch form asks the server to encode. */
export interface LaunchRequest {
  readonly options: LaunchOptions;
  /** The context an EHR launch opens with; absent for the other launch types. */
  readonly context?: { readonly ehrId: EhrId; readonly episodeId?: EpisodeId };
  /** The app's launch URL of an EHR launch; absent to launch the bundled sample app. */
  readonly launchUrl?: string;
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Splits a list typed with commas, spaces or line breaks into its non-empty items. */
export function splitList(value: string): string[] {
  return value.split(/[\s,]+/).filter((item) => item !== "");
}

/**
 * Checks that a URL built from input is safe to put in a link: absolute, and `https`, or `http`
 * on a loopback host.
 */
export function isSafeAppUrl(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const { protocol, hostname } = new URL(value);
  return protocol === "https:" || (protocol === "http:" && LOOPBACK_HOSTS.has(hostname));
}

/**
 * Returns the URL that launches an app in an EHR launch: its launch URL with `iss` and `launch`
 * added to the query (SMART App Launch 2.2, "Launch App: EHR Launch").
 */
export function appLaunchUrl(launchUrl: string, iss: string, launch: string): string {
  const url = new URL(launchUrl);
  url.searchParams.set("iss", iss);
  url.searchParams.set("launch", launch);
  return url.toString();
}

const SUBJECTS: Partial<Record<LaunchFormField, string>> = {
  clientId: "The client id",
  scope: "The allowed scopes:",
  secret: "The client secret",
  jwksUrl: "The JWKS URL",
  jwks: "The JWKS",
  pkce: "PKCE:",
  episodeId: "The episode id",
  accessTokenLifetime: "The access token lifetime",
};

/** Maps a path of the launch options to the form field that holds it. */
function fieldOf(path: readonly PropertyKey[]): {
  field: LaunchFormIssue["field"];
  subject: string;
} {
  const [head, second, third, fourth, fifth] = path.map(String);
  const index = (value: string | undefined) => Number(value ?? "0") + 1;
  if (head === "client") {
    if (second === "clientId") return { field: "clientId", subject: "The client id" };
    if (second === "scope") return { field: "scope", subject: "The allowed scopes:" };
    if (second === "redirectUris") {
      return third === undefined
        ? { field: "redirectUris", subject: "The redirect URIs" }
        : { field: "redirectUris", subject: `Redirect URI ${index(third)}` };
    }
    if (second === "auth") {
      if (third === "secret") return { field: "secret", subject: "The client secret" };
      if (third === "jwksUrl") return { field: "jwksUrl", subject: "The JWKS URL" };
      if (third === "assertionAudience") {
        return { field: "assertionAudience", subject: "The client assertion audience:" };
      }
      if (third === "jwks") {
        return fourth === "keys" && fifth !== undefined
          ? { field: "jwks", subject: `Key ${index(fifth)} of the JWKS` }
          : { field: "jwks", subject: "The JWKS" };
      }
      return { field: "jwksUrl", subject: "The key registration:" };
    }
    return { field: "form", subject: "The client:" };
  }
  if (head === "cdr") {
    return third === undefined && second === "auth"
      ? { field: "cdrAuth", subject: "The CDR login:" }
      : { field: "cdrDescriptor", subject: "The CDR check:" };
  }
  if (head === "ehrIds") {
    return {
      field: "ehrIds",
      subject: second === undefined ? "The EHR ids" : `EHR id ${index(second)}`,
    };
  }
  if (head === "practitionerIds") {
    return {
      field: "practitionerIds",
      subject: second === undefined ? "The practitioner ids" : `Practitioner id ${index(second)}`,
    };
  }
  const field = launchFormValuesSchema.keyof().safeParse(head);
  if (field.success) {
    return { field: field.data, subject: SUBJECTS[field.data] ?? "This option:" };
  }
  return { field: "form", subject: "The launch options:" };
}

/** The fields whose combination rules {@link checkInteractiveForm} checks before the schema. */
const FORM_CHECKED = new Set<LaunchFormIssue["field"]>([
  "pkce",
  "episodeId",
  "skipLogin",
  "practitionerIds",
  "jwksUrl",
]);

/** Joins a subject and a lower-case library message into one sentence. */
function sentence(subject: string, message: string): string {
  if (subject.endsWith(":")) return `${subject} ${message}`;
  return /^(must|holds|is|an?) /.test(message) ? `${subject} ${message}` : `${subject}: ${message}`;
}

function client(values: LaunchFormValues, backend: boolean, issues: LaunchFormIssue[]): unknown {
  if (!backend && values.clientMode === "open") return { mode: "open" };
  const type = backend ? "confidential-asymmetric" : values.clientType;
  const required: [LaunchFormField, boolean, string][] = [
    ["clientId", true, "Enter the client id your app sends as client_id"],
    ["redirectUris", !backend, "Enter at least one redirect URI, one per line"],
    ["scope", true, "Enter the scopes this client may be granted, separated by spaces"],
    ["secret", type === "confidential-symmetric", "Enter the client secret your app sends"],
  ];
  for (const [field, applies, message] of required) {
    if (applies && values[field] === "") issues.push({ field, message });
  }
  let auth: unknown;
  switch (type) {
    case "public":
      auth = { type };
      break;
    case "confidential-symmetric":
      auth = { type, secret: values.secret };
      break;
    case "confidential-asymmetric": {
      const url = values.jwksUrl.trim();
      const inline = values.jwks.trim();
      if ((url === "") === (inline === "")) {
        issues.push({
          field: "jwksUrl",
          message: "Fill in either the JWKS URL or the JWKS, not both and not neither",
        });
      }
      let jwks: unknown;
      if (inline !== "") {
        const parsed = parseStrictJson(inline);
        if (parsed.ok) {
          jwks = parsed.value;
        } else {
          issues.push({
            field: "jwks",
            message:
              parsed.error.kind === "syntax"
                ? "The JWKS is not valid JSON: paste the key set as a JSON object with a keys array"
                : `The JWKS repeats the member \`${parsed.error.member}\`; remove the copy`,
          });
        }
      }
      // The default audience rule is left out, so the launch code stays as short as it can.
      const audience = values.assertionAudience;
      auth = {
        type,
        ...(url === "" ? {} : { jwksUrl: url }),
        ...(jwks === undefined ? {} : { jwks }),
        ...(audience === DEFAULT_ASSERTION_AUDIENCE ? {} : { assertionAudience: audience }),
      };
      break;
    }
    default: {
      const unreachable: never = type;
      return unreachable;
    }
  }
  const common = { mode: "registered", clientId: values.clientId, scope: values.scope, auth };
  return backend ? common : { ...common, redirectUris: splitList(values.redirectUris) };
}

function lifetime(values: LaunchFormValues, issues: LaunchFormIssue[]): number | undefined {
  const value = values.accessTokenLifetime.trim();
  if (value === "") return undefined;
  if (!/^\d{1,9}$/.test(value)) {
    issues.push({
      field: "accessTokenLifetime",
      message:
        "Enter the access token lifetime as a whole number of seconds, or leave it empty for the default",
    });
    return undefined;
  }
  return Number(value);
}

function checkInteractiveForm(values: LaunchFormValues, issues: LaunchFormIssue[]): void {
  const ehrIds = splitList(values.ehrIds);
  const practitioners = splitList(values.practitionerIds);
  const confidential = values.clientMode === "registered" && values.clientType !== "public";
  if (values.pkce === "optional-for-confidential" && !confidential) {
    issues.push({
      field: "pkce",
      message:
        "PKCE can be optional only for a registered confidential client: register a symmetric or asymmetric client, or require PKCE",
    });
  }
  if (values.launchType === "ehr" && ehrIds.length !== 1) {
    issues.push({
      field: "ehrIds",
      message: "An EHR launch opens with one EHR: pick exactly one EHR with Browse EHRs",
    });
  } else if (values.episodeId.trim() !== "" && ehrIds.length !== 1) {
    issues.push({
      field: "episodeId",
      message:
        "An episode belongs to one EHR: pick exactly one EHR, or choose No episode or Ask during the launch",
    });
  }
  if (values.episodeId.trim() !== "" && values.episodeMode === "none") {
    issues.push({
      field: "episodeId",
      message: "Choose either an episode or No episode, not both",
    });
  }
  if (values.skipLogin) {
    const users = values.userType === "patient" ? ehrIds : practitioners;
    if (users.length !== 1) {
      issues.push({
        field: "skipLogin",
        message:
          values.userType === "patient"
            ? "Skipping sign-in needs exactly one EHR id: the launcher signs in the patient of that EHR"
            : "Skipping sign-in needs exactly one practitioner id: the launcher signs that practitioner in",
      });
    }
  }
  if (values.launchType === "ehr") {
    const url = values.launchUrl.trim();
    // NOTE: no specification governs this: our own design; an empty launch URL launches the
    // sample app the launcher bundles (#28).
    if (url !== "" && !isSafeAppUrl(url)) {
      issues.push({
        field: "launchUrl",
        message:
          "The app's launch URL must be an absolute https URL, or http on localhost, 127.0.0.1 or [::1]",
      });
    }
  }
}

/** Returns the CDR choice of the form: the configured CDR, or the checked CDR the developer named. */
function cdrOf(values: LaunchFormValues): unknown {
  const descriptor = values.cdrDescriptor.trim();
  return descriptor === ""
    ? { kind: "configured" }
    : { kind: "remote", auth: values.cdrAuth, descriptor };
}

/** Builds the untrusted launch options the form values describe, collecting the form's problems. */
function draftOptions(values: LaunchFormValues, issues: LaunchFormIssue[]): unknown {
  const backend = values.launchType === "backend-service";
  const simulatedError: SimulatedError | undefined =
    values.simulatedError === "" ? undefined : values.simulatedError;
  const accessTokenLifetime = lifetime(values, issues);
  const optional = {
    ...(accessTokenLifetime === undefined ? {} : { accessTokenLifetime }),
    ...(simulatedError === undefined ? {} : { simulatedError }),
  };
  if (backend) {
    if (
      simulatedError !== undefined &&
      !(BACKEND_SIMULATED_ERRORS as readonly string[]).includes(simulatedError)
    ) {
      issues.push({
        field: "simulatedError",
        message:
          "A backend service has no authorize step and no refresh token: choose an error of the token step or the proxy",
      });
    }
    return {
      launchType: values.launchType,
      cdr: cdrOf(values),
      client: client(values, true, issues),
      ...optional,
    };
  }
  checkInteractiveForm(values, issues);
  const episodeId = values.episodeId.trim();
  return {
    launchType: values.launchType,
    cdr: cdrOf(values),
    client: client(values, false, issues),
    ehrIds: splitList(values.ehrIds),
    ...(episodeId === "" ? {} : { episodeId }),
    // NOTE: absent means "ask", so only "none" travels and an "ask" launch keeps its old code.
    ...(values.episodeMode === "none" ? { episodeMode: "none" } : {}),
    userType: values.userType,
    practitionerIds: values.userType === "patient" ? [] : splitList(values.practitionerIds),
    skipLogin: values.skipLogin,
    skipConsent: values.skipConsent,
    pkce: values.pkce,
    ...(values.launchType === "ehr" ? { simulateEhrFrame: values.simulateEhrFrame } : {}),
    // NOTE: absent means "shown", so only a hidden banner of a framed launch travels.
    ...(values.launchType === "ehr" && values.simulateEhrFrame && !values.showFrameBanner
      ? { frameBanner: "hidden" }
      : {}),
    ...optional,
  };
}

/**
 * Turns the launch form values into a launch request, or names every problem on the field it
 * concerns.
 *
 * The form's own checks come first with messages that say what to fix; the launch options schema
 * then checks the rest, so the form refuses exactly what the launch code refuses.
 */
export function toLaunchRequest(
  values: LaunchFormValues,
): Result<LaunchRequest, readonly LaunchFormIssue[]> {
  const issues: LaunchFormIssue[] = [];
  const draft = draftOptions(values, issues);
  const parsed = launchOptionsSchema.safeParse(draft);
  if (!parsed.success) {
    const covered = new Set(issues.map((issue) => issue.field));
    for (const issue of parsed.error.issues) {
      const { field, subject } = fieldOf(issue.path);
      // The form's own checks already name these problems in the form's terms.
      if (covered.has(field) || (issue.code === "custom" && FORM_CHECKED.has(field))) continue;
      issues.push({ field, message: sentence(subject, issue.message) });
    }
  }
  if (issues.length > 0 || !parsed.success) return err(issues);
  const options = parsed.data;
  if (options.launchType !== "ehr") return ok({ options });
  const [ehrId] = options.ehrIds;
  if (ehrId === undefined) {
    return err([
      {
        field: "ehrIds",
        message: "An EHR launch opens with one EHR: pick exactly one EHR with Browse EHRs",
      },
    ]);
  }
  const launchUrl = values.launchUrl.trim();
  return ok({
    options,
    context: options.episodeId === undefined ? { ehrId } : { ehrId, episodeId: options.episodeId },
    ...(launchUrl === "" ? {} : { launchUrl }),
  });
}

/**
 * Parses launch form values into a {@link LaunchRequest}: the schema of the launch form, of the
 * server function that encodes it, and, through {@link launchFormValuesSchema}, of the page's
 * search params.
 */
export const launchRequestSchema = launchFormValuesSchema.transform((values, ctx) => {
  const request = toLaunchRequest(values);
  if (request.ok) return request.value;
  for (const issue of request.error) {
    ctx.addIssue({
      code: "custom",
      message: issue.message,
      path: issue.field === "form" ? [] : [issue.field],
    });
  }
  return z.NEVER;
});
