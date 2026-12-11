// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { generateKeyPairSync, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { importJWK, SignJWT } from "jose";
import { z } from "zod";
import { ehrIdSchema, episodeIdSchema } from "../../src/lib/launch/ids";
import {
  type LaunchOptions,
  parseLaunchOptions,
  type SimulatedError,
} from "../../src/lib/launch/options";
import { fixedClock } from "../../src/server/clock";
import { importSealingKey } from "../../src/server/keys/sealing-key";
import { encodeLaunchValue, encodeOptionsCode } from "../../src/server/launch/codec";
import { s256 } from "../fixtures/authorize";
import { integrationPaths } from "./paths";

/** The redirect URI every synthetic client of the lane registers; the lane never follows it. */
export const REDIRECT_URI = "https://app.example.test/callback";

/** A synthetic secret of the symmetric client; it guards nothing outside this stack. */
export const CLIENT_SECRET = "integration-secret-7Rk2pQ";

/** The PKCE verifier of the lane's launches (RFC 7636 §4.1). */
export const VERIFIER = "integration-verifier-0123456789-abcdefghijklmnopq";

const PATHS = integrationPaths(process.cwd());

function now(): number {
  return Math.floor(Date.now() / 1000);
}

async function sealingKeys() {
  return { current: await importSealingKey(await readFile(PATHS.sealKeyFile, "utf8"), "it") };
}

/** Returns the password of the launcher's CDR user, which no proxy answer may carry. */
export async function launcherCdrPassword(): Promise<string> {
  return (await readFile(PATHS.launcherPasswordFile, "utf8")).replace(/\r?\n$/, "");
}

/** The private key and public JWK Set of the lane's asymmetric client, made once per worker. */
const ASYMMETRIC = (() => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const kid = "integration-key";
  return {
    privateJwk: { ...privateKey.export({ format: "jwk" }), kid, alg: "RS384" },
    jwks: { keys: [{ ...publicKey.export({ format: "jwk" }), kid, alg: "RS384", use: "sig" }] },
    kid,
  };
})();

/** The client types of SMART App Launch 2.2, "Client Authentication". */
export type ClientKind = "public" | "confidential-symmetric" | "confidential-asymmetric";

function clientAuth(kind: ClientKind): Record<string, unknown> {
  switch (kind) {
    case "public":
      return { type: "public" };
    case "confidential-symmetric":
      return { type: "confidential-symmetric", secret: CLIENT_SECRET };
    case "confidential-asymmetric":
      return { type: "confidential-asymmetric", jwks: ASYMMETRIC.jwks };
    default: {
      const unreachable: never = kind;
      throw new Error(`unknown client kind ${String(unreachable)}`);
    }
  }
}

/** What one launch of the lane asks for. */
export interface LaunchSpec {
  readonly launchType: "ehr" | "standalone";
  readonly client: ClientKind;
  readonly scope: string;
  readonly ehrId: string;
  readonly episodeId?: string;
  readonly userType?: "practitioner" | "patient";
  /** A simulated error of the launch options; absent means a normal launch. */
  readonly simulatedError?: SimulatedError;
}

/** The client id the lane registers for each client type. */
export function clientId(kind: ClientKind): string {
  return `integration-${kind}`;
}

function launchOptions(spec: LaunchSpec): LaunchOptions {
  const userType = spec.userType ?? "practitioner";
  const parsed = parseLaunchOptions({
    launchType: spec.launchType,
    cdr: { kind: "configured" },
    client: {
      mode: "registered",
      clientId: clientId(spec.client),
      redirectUris: [REDIRECT_URI],
      scope: spec.scope,
      auth: clientAuth(spec.client),
    },
    ehrIds: [spec.ehrId],
    ...(spec.episodeId === undefined ? {} : { episodeId: spec.episodeId }),
    userType,
    practitionerIds: userType === "practitioner" ? ["practitioner-01"] : [],
    skipLogin: true,
    skipConsent: true,
    pkce: "s256-required",
    ...(spec.launchType === "ehr" ? { simulateEhrFrame: false } : {}),
    ...(spec.simulatedError === undefined ? {} : { simulatedError: spec.simulatedError }),
  });
  if (!parsed.ok) throw new Error(parsed.error.description);
  return parsed.value;
}

/**
 * Returns the issuer and `launch` value the launch form would show: an EHR launch runs under the
 * plain issuer with a sealed `launch`, a standalone launch under a `/sim/{code}` issuer.
 */
async function issuerOf(
  baseURL: string,
  spec: LaunchSpec,
): Promise<{ issuer: string; launch?: string }> {
  const options = launchOptions(spec);
  const clock = fixedClock(now());
  const sealing = await sealingKeys();
  if (spec.launchType === "ehr") {
    const value = await encodeLaunchValue(
      sealing,
      options,
      {
        ehrId: ehrIdSchema.parse(spec.ehrId),
        ...(spec.episodeId === undefined
          ? {}
          : { episodeId: episodeIdSchema.parse(spec.episodeId) }),
      },
      clock,
    );
    if (!value.ok) throw new Error(value.error.description);
    return { issuer: baseURL, launch: value.value };
  }
  const code = await encodeOptionsCode(sealing, options, clock);
  if (!code.ok) throw new Error(code.error.description);
  return { issuer: `${baseURL}/sim/${code.value}` };
}

const discoveryServices = z.object({
  services: z.object({ "org.openehr.rest": z.object({ baseUrl: z.string() }) }),
});

/** The answer of a token request, as the lane reads it. */
export interface TokenAnswer {
  readonly status: number;
  readonly body: Record<string, unknown>;
  readonly wwwAuthenticate: string | null;
}

/** A launch that reached the token endpoint, with what the next calls need. */
export interface Launched {
  readonly issuer: string;
  readonly tokenUrl: string;
  readonly proxyBase: string;
  readonly client: ClientKind;
  readonly code: string;
  readonly token: TokenAnswer;
}

async function json(response: Response): Promise<Record<string, unknown>> {
  const text = await response.text();
  if (text === "") return {};
  const value: unknown = JSON.parse(text);
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`expected a JSON object, got ${text.slice(0, 200)}`);
  }
  return Object.fromEntries(Object.entries(value));
}

function stringField(body: Record<string, unknown>, name: string): string {
  const value = body[name];
  if (typeof value !== "string") throw new Error(`expected ${name} to be a string`);
  return value;
}

/** Signs a client assertion of the asymmetric client for `audience` (RFC 7523 §3). */
export async function clientAssertion(audience: string, overrides: Record<string, unknown> = {}) {
  const key = await importJWK(ASYMMETRIC.privateJwk, "RS384");
  const id = clientId("confidential-asymmetric");
  return new SignJWT({ jti: randomUUID(), ...overrides })
    .setProtectedHeader({ alg: "RS384", kid: ASYMMETRIC.kid, typ: "JWT" })
    .setIssuer(id)
    .setSubject(id)
    .setAudience(audience)
    .setIssuedAt()
    .setExpirationTime("4m")
    .sign(key);
}

/** Returns the client authentication of `kind` for a token request: headers and form fields. */
export async function authenticate(
  kind: ClientKind,
  tokenUrl: string,
  secret = CLIENT_SECRET,
): Promise<{ headers: Record<string, string>; form: Record<string, string> }> {
  const id = clientId(kind);
  switch (kind) {
    case "public":
      return { headers: {}, form: { client_id: id } };
    case "confidential-symmetric":
      // NOTE: SMART App Launch 2.2, client-confidential-symmetric: HTTP Basic (RFC 6749 §2.3.1).
      return {
        headers: {
          Authorization: `Basic ${Buffer.from(`${encodeURIComponent(id)}:${encodeURIComponent(secret)}`).toString("base64")}`,
        },
        form: {},
      };
    case "confidential-asymmetric":
      return {
        headers: {},
        form: {
          client_assertion_type: "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
          client_assertion: await clientAssertion(tokenUrl),
        },
      };
    default: {
      const unreachable: never = kind;
      throw new Error(`unknown client kind ${String(unreachable)}`);
    }
  }
}

/** Posts a form to the token endpoint. */
export async function postToken(
  tokenUrl: string,
  form: Record<string, string>,
  headers: Record<string, string> = {},
): Promise<TokenAnswer> {
  const response = await fetch(tokenUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", ...headers },
    body: new URLSearchParams(form).toString(),
  });
  return {
    status: response.status,
    body: await json(response),
    wwwAuthenticate: response.headers.get("www-authenticate"),
  };
}

/**
 * Runs a launch from the launcher's options through discovery and authorize, and exchanges the
 * code with `verifier` (the lane's verifier by default).
 */
export async function launch(
  baseURL: string,
  spec: LaunchSpec,
  verifier: string = VERIFIER,
): Promise<Launched> {
  const { issuer, launch: launchValue } = await issuerOf(baseURL, spec);
  const discovery = await json(await fetch(`${issuer}/.well-known/smart-configuration`));
  const authorizeUrl = stringField(discovery, "authorization_endpoint");
  const tokenUrl = stringField(discovery, "token_endpoint");
  // NOTE: SMART on openEHR, Service Discovery: the proxy base is services["org.openehr.rest"].baseUrl.
  const proxyBase = discoveryServices.parse(discovery).services["org.openehr.rest"].baseUrl;
  const query = new URLSearchParams({
    response_type: "code",
    client_id: clientId(spec.client),
    redirect_uri: REDIRECT_URI,
    scope: spec.scope,
    state: "integration-state",
    aud: issuer,
    code_challenge: await s256(VERIFIER),
    code_challenge_method: "S256",
  });
  if (launchValue !== undefined) query.set("launch", launchValue);
  const authorize = await fetch(`${authorizeUrl}?${query.toString()}`, { redirect: "manual" });
  const location = authorize.headers.get("location");
  if (location === null) {
    throw new Error(
      `authorize answered ${authorize.status} without a redirect: ${await authorize.text()}`,
    );
  }
  const redirect = new URL(location);
  const code = redirect.searchParams.get("code");
  if (code === null) throw new Error(`authorize redirected with ${redirect.search}`);
  const auth = await authenticate(spec.client, tokenUrl);
  const token = await postToken(
    tokenUrl,
    {
      grant_type: "authorization_code",
      code,
      redirect_uri: REDIRECT_URI,
      code_verifier: verifier,
      ...auth.form,
    },
    auth.headers,
  );
  return { issuer, tokenUrl, proxyBase, client: spec.client, code, token };
}

/** Returns the access token of a successful launch, or throws naming the token error. */
export function accessToken(launched: Launched): string {
  if (launched.token.status !== 200) {
    throw new Error(
      `token answered ${launched.token.status}: ${JSON.stringify(launched.token.body)}`,
    );
  }
  return stringField(launched.token.body, "access_token");
}
