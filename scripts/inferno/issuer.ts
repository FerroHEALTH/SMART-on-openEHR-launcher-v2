// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

// Prints the three `/sim/{code}` issuers the Inferno lane tests (scripts/inferno/lane.sh), one per
// line as `<name> <issuer>`, each sealed with the launch options codec the launcher itself reads
// and the run's own sealing key:
//
//   standalone     a standalone launch of the kit's public client (group 1)
//   introspection  a standalone launch of the kit's confidential-symmetric client, which then
//                  authenticates at the introspection endpoint with its secret (group 4)
//   backend        a backend service of the kit's asymmetric client, registered with the public
//                  ES384 key of the kit's own key set (group 3)
//
// Both interactive launches name one EHR and one practitioner and skip the simulated sign-in and
// consent pages, so the kit's browser goes from the authorize endpoint straight back to its
// redirect URI; PKCE stays required.
//
//   node scripts/inferno/issuer.ts
//
// It reads INFERNO_SEAL_KEY_FILE (the sealing key the launcher of the run reads), INFERNO_ORIGIN
// (the launcher's external origin), INFERNO_REDIRECT_URI (the kit's redirect URI),
// INFERNO_CLIENT_SECRET (the symmetric client's secret) and INFERNO_KIT_JWKS_FILE (the kit's key
// set, `lib/smart_app_launch/smart_jwks.json`).

import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { z } from "zod";

// NOTE: no specification governs this: our own design; the launcher's modules import a file or a
// directory without an extension, which only the bundler resolves, so this hook adds it.
registerHooks({
  resolve(specifier, context, next) {
    if (!/^\.\.?\//.test(specifier) || /\.(?:[cm]?[jt]sx?|json)$/.test(specifier)) {
      return next(specifier, context);
    }
    const parent = context.parentURL ?? import.meta.url;
    const file = `${specifier}.ts`;
    return existsSync(new URL(file, parent))
      ? next(file, context)
      : next(`${specifier}/index.ts`, context);
  },
});

const environment = z
  .object({
    INFERNO_SEAL_KEY_FILE: z.string().min(1),
    INFERNO_ORIGIN: z.url({ protocol: /^https$/ }),
    INFERNO_REDIRECT_URI: z.url({ protocol: /^https?$/ }),
    INFERNO_CLIENT_SECRET: z.string().min(16),
    INFERNO_KIT_JWKS_FILE: z.string().min(1),
  })
  .parse(process.env);

// The kit signs its client assertions with the private halves of these keys; the launcher
// registers the public ES384 half alone (RFC 7517 §5).
const kitKeys = z
  .object({
    keys: z.array(
      z.looseObject({
        kty: z.string(),
        kid: z.string(),
        alg: z.string(),
        key_ops: z.array(z.string()),
        crv: z.string().nullish(),
        x: z.string().nullish(),
        y: z.string().nullish(),
      }),
    ),
  })
  .parse(JSON.parse(readFileSync(environment.INFERNO_KIT_JWKS_FILE, "utf8")));
const es384 = kitKeys.keys.find((key) => key.alg === "ES384" && key.key_ops.includes("verify"));
if (es384?.crv == null || es384.x == null || es384.y == null) {
  throw new Error("the kit's key set holds no public ES384 key");
}

const { parseLaunchOptions } = await import("../../src/lib/launch/options.ts");
const { systemClock } = await import("../../src/server/clock.ts");
const { importSealingKey } = await import("../../src/server/keys/sealing-key.ts");
const { encodeOptionsCode } = await import("../../src/server/launch/codec.ts");

const sealing = {
  current: await importSealingKey(
    readFileSync(environment.INFERNO_SEAL_KEY_FILE, "utf8"),
    "INFERNO_SEAL_KEY_FILE",
  ),
};

const interactive = {
  launchType: "standalone",
  cdr: { kind: "configured" },
  ehrIds: ["c89b7177-a5be-41bd-9d4f-92815ff2b310"],
  userType: "practitioner",
  practitionerIds: ["practitioner-01"],
  skipLogin: true,
  skipConsent: true,
  pkce: "s256-required",
  episodeMode: "none",
} as const;
const interactiveScope = "launch/patient openid offline_access patient/composition-*.rs";

const launches = {
  standalone: {
    ...interactive,
    client: {
      mode: "registered",
      clientId: "inferno-standalone",
      redirectUris: [environment.INFERNO_REDIRECT_URI],
      scope: interactiveScope,
      auth: { type: "public" },
    },
  },
  introspection: {
    ...interactive,
    client: {
      mode: "registered",
      clientId: "inferno-introspection",
      redirectUris: [environment.INFERNO_REDIRECT_URI],
      scope: interactiveScope,
      auth: { type: "confidential-symmetric", secret: environment.INFERNO_CLIENT_SECRET },
    },
  },
  backend: {
    launchType: "backend-service",
    cdr: { kind: "configured" },
    client: {
      mode: "registered",
      clientId: "inferno-backend",
      scope: "system/composition-*.rs",
      auth: {
        type: "confidential-asymmetric",
        jwks: {
          keys: [
            {
              kty: es384.kty,
              kid: es384.kid,
              alg: es384.alg,
              crv: es384.crv,
              x: es384.x,
              y: es384.y,
            },
          ],
        },
      },
    },
  },
};

for (const [name, input] of Object.entries(launches)) {
  const options = parseLaunchOptions(input);
  if (!options.ok) throw new Error(`${name}: ${options.error.description}`);
  const code = await encodeOptionsCode(sealing, options.value, systemClock);
  if (!code.ok) throw new Error(`${name}: ${code.error.description}`);
  process.stdout.write(`${name} ${environment.INFERNO_ORIGIN}/sim/${code.value}\n`);
}
