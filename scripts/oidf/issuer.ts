// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

// Prints the `/sim/{code}` issuer the OpenID Foundation lane tests (scripts/oidf/lane.sh): a
// standalone launch whose options register the suite as one confidential-symmetric client, sealed
// with the launch options codec the launcher itself reads and the run's own sealing key. The
// options skip the simulated sign-in and consent pages, so the suite's browser goes from the
// authorize endpoint straight back to its callback; PKCE stays required.
//
//   node scripts/oidf/issuer.ts
//
// It reads OIDF_SEAL_KEY_FILE (the sealing key the launcher of the run reads), OIDF_ORIGIN (the
// launcher's external origin), OIDF_CLIENT_ID, OIDF_CLIENT_SECRET and OIDF_REDIRECT_URI.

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
    OIDF_SEAL_KEY_FILE: z.string().min(1),
    OIDF_ORIGIN: z.url({ protocol: /^https$/ }),
    OIDF_CLIENT_ID: z.string().min(1),
    OIDF_CLIENT_SECRET: z.string().min(16),
    OIDF_REDIRECT_URI: z.url({ protocol: /^https$/ }),
  })
  .parse(process.env);

const { parseLaunchOptions } = await import("../../src/lib/launch/options.ts");
const { systemClock } = await import("../../src/server/clock.ts");
const { importSealingKey } = await import("../../src/server/keys/sealing-key.ts");
const { encodeOptionsCode } = await import("../../src/server/launch/codec.ts");

const options = parseLaunchOptions({
  launchType: "standalone",
  cdr: { kind: "configured" },
  client: {
    mode: "registered",
    clientId: environment.OIDF_CLIENT_ID,
    redirectUris: [environment.OIDF_REDIRECT_URI],
    scope: "openid profile offline_access",
    auth: { type: "confidential-symmetric", secret: environment.OIDF_CLIENT_SECRET },
  },
  ehrIds: [],
  userType: "practitioner",
  practitionerIds: ["practitioner-01"],
  skipLogin: true,
  skipConsent: true,
  pkce: "s256-required",
});
if (!options.ok) throw new Error(options.error.description);

const sealing = {
  current: await importSealingKey(
    readFileSync(environment.OIDF_SEAL_KEY_FILE, "utf8"),
    "OIDF_SEAL_KEY_FILE",
  ),
};
const code = await encodeOptionsCode(sealing, options.value, systemClock);
if (!code.ok) throw new Error(code.error.description);
process.stdout.write(`${environment.OIDF_ORIGIN}/sim/${code.value}\n`);
