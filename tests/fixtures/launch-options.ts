// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { generateKeyPairSync } from "node:crypto";

/** EHR ids of the synthetic launch set. */
export const EHR_1 = "c89b7177-a5be-41bd-9d4f-92815ff2b310";
export const EHR_2 = "b6833da7-6206-498f-a240-bd009ebe7a0a";

/** A synthetic episode path. */
export const EPISODE_1 = "episodes/episode-1";

/** A synthetic client secret for the symmetric client; it guards nothing. */
export const TEST_CLIENT_SECRET = "sandbox-secret-Zq7wX2";

/** Returns the public JWK Set of a throwaway RSA key, for an asymmetric client. */
export function testPublicJwks(modulusLength = 2048): { keys: Record<string, unknown>[] } {
  const { publicKey } = generateKeyPairSync("rsa", { modulusLength });
  const jwk = publicKey.export({ format: "jwk" });
  return { keys: [{ ...jwk, kid: "test-key", alg: "RS384", use: "sig" }] };
}

/** Untrusted launch options of an embedded launch with a registered symmetric client. */
export function ehrLaunchInput(): Record<string, unknown> {
  return {
    launchType: "ehr",
    cdr: { kind: "configured" },
    client: {
      mode: "registered",
      clientId: "my-app",
      redirectUris: ["https://app.example.test/callback"],
      scope: "launch openid profile offline_access patient/composition-*.crud patient/aql-*.rs",
      auth: { type: "confidential-symmetric", secret: TEST_CLIENT_SECRET },
    },
    ehrIds: [EHR_1],
    episodeId: EPISODE_1,
    userType: "practitioner",
    practitionerIds: ["practitioner-01"],
    skipLogin: true,
    skipConsent: false,
    pkce: "s256-required",
    simulateEhrFrame: true,
  };
}

/** Untrusted launch options of a standalone launch with an open client. */
export function standaloneLaunchInput(): Record<string, unknown> {
  return {
    launchType: "standalone",
    cdr: { kind: "configured" },
    client: { mode: "open" },
    ehrIds: [EHR_1, EHR_2],
    userType: "patient",
    practitionerIds: [],
    skipLogin: false,
    skipConsent: true,
    pkce: "s256-required",
    accessTokenLifetime: 600,
    simulatedError: "token-expired-refresh-token",
  };
}

/** The client id {@link backendLaunchInput} registers. */
export const BACKEND_CLIENT_ID = "bulk-exporter";

/** Untrusted launch options of a backend service with a JWKS URL. */
export function backendLaunchInput(): Record<string, unknown> {
  return {
    launchType: "backend-service",
    cdr: { kind: "configured" },
    client: {
      mode: "registered",
      clientId: BACKEND_CLIENT_ID,
      scope: "system/composition-*.rs system/aql-*.rs",
      auth: { type: "confidential-asymmetric", jwksUrl: "https://app.example.test/jwks.json" },
    },
    accessTokenLifetime: 300,
    simulatedError: "request-expired-token",
  };
}
