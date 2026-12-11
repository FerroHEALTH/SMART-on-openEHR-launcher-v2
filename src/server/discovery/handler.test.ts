// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { beforeAll, describe, expect, it } from "vitest";
import { ehrLaunchInput } from "../../../tests/fixtures/launch-options";
import { testOrigin } from "../../../tests/fixtures/origin";
import { testSealText } from "../../../tests/fixtures/test-keys";
import { fixedClock } from "../clock";
import type { SealedTyp } from "../jose/seal";
import { seal } from "../jose/seal";
import type { SealingKeys, SigningKeys } from "../keys/key-ring";
import { importSealingKey } from "../keys/sealing-key";
import { generateSigningKey } from "../keys/signing-key";
import { ALL_FEATURES, type Feature } from "./features";
import {
  DISCOVERY_MEDIA_TYPE,
  type DiscoveryContext,
  serveDiscovery,
  serveSimKeySet,
} from "./handler";
import { SIM_CODE_MAX_OCTETS } from "./issuer";

const T0 = 1_797_000_000;
const ORIGIN = "https://launch.ferrohealth.eu";
let sealing: SealingKeys;
let otherSealing: SealingKeys;
let signing: SigningKeys;

beforeAll(async () => {
  sealing = { current: await importSealingKey(testSealText(), "current") };
  otherSealing = { current: await importSealingKey(testSealText(), "other") };
  signing = { current: await generateSigningKey() };
});

const context = (features: ReadonlySet<Feature> = new Set(), at = T0): DiscoveryContext => ({
  origin: testOrigin(ORIGIN),
  sealing,
  clock: fixedClock(at),
  features,
});

const simCode = (
  typ: SealedTyp = "sim+jwe",
  keys = sealing,
  lifetimeSeconds = 30 * 86_400,
  claims: Record<string, unknown> = { opt: ehrLaunchInput() },
) => seal(keys, { typ, claims, lifetimeSeconds }, fixedClock(T0));

async function expectNotFound(response: Response, problem: string) {
  expect(response.status).toBe(404);
  expect(response.headers.get("content-type")).toBe(DISCOVERY_MEDIA_TYPE);
  expect(response.headers.get("cache-control")).toBe("no-store");
  const body: { error_description: string } = await response.json();
  expect(body.error_description).toContain(problem);
}

describe("serveDiscovery under the plain issuer", () => {
  it("answers 200 application/json, readable from any origin (SMART App Launch 2.2, Conformance)", async () => {
    const response = await serveDiscovery("smart-configuration", { kind: "plain" }, context());
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/json");
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(response.headers.get("cache-control")).toBe("public, max-age=300");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await response.json()).toEqual({
      jwks_uri: `${ORIGIN}/.well-known/jwks.json`,
      capabilities: [],
    });
  });

  it("names the configured CDR's ITS-REST release as the version of org.openehr.rest (SMART on openEHR, Service Discovery)", async () => {
    const response = await serveDiscovery(
      "smart-configuration",
      { kind: "plain" },
      { ...context(ALL_FEATURES), configuredCdrVersion: () => Promise.resolve("1.0.3") },
    );
    expect(await response.json()).toMatchObject({
      services: {
        "org.openehr.rest": {
          version: "1.0.3",
          documentation: "https://specifications.openehr.org/releases/ITS-REST/Release-1.0.3",
        },
      },
    });
  });

  it("leaves version out of org.openehr.rest while the configured CDR's release is unknown", async () => {
    const response = await serveDiscovery(
      "smart-configuration",
      { kind: "plain" },
      { ...context(ALL_FEATURES), configuredCdrVersion: () => Promise.resolve(undefined) },
    );
    const body: { services: Record<string, object> } = await response.json();
    expect(body.services["org.openehr.rest"]).not.toHaveProperty("version");
  });

  it("answers openid-configuration once the launcher issues id_tokens", async () => {
    const response = await serveDiscovery(
      "openid-configuration",
      { kind: "plain" },
      context(ALL_FEATURES),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ issuer: ORIGIN });
  });

  it("answers 404 for openid-configuration while the launcher issues no id_token", async () => {
    const response = await serveDiscovery("openid-configuration", { kind: "plain" }, context());
    await expectNotFound(response, "issues no id_token");
  });
});

describe("serveDiscovery under a /sim/{code} issuer", () => {
  it("names the /sim/{code} issuer and is not stored", async () => {
    const code = await simCode();
    const response = await serveDiscovery(
      "smart-configuration",
      { kind: "sim", code },
      context(ALL_FEATURES),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toMatchObject({
      issuer: `${ORIGIN}/sim/${code}`,
      token_endpoint: `${ORIGIN}/sim/${code}/auth/token`,
    });
  });

  it("refuses a segment that is not a compact JWE", async () => {
    const response = await serveDiscovery(
      "smart-configuration",
      { kind: "sim", code: "abc" },
      context(),
    );
    await expectNotFound(response, "not a compact JWE");
  });

  it(`refuses a code over ${SIM_CODE_MAX_OCTETS} octets`, async () => {
    const code = `${"a".repeat(SIM_CODE_MAX_OCTETS)}..a.b.c`;
    const response = await serveDiscovery("smart-configuration", { kind: "sim", code }, context());
    await expectNotFound(response, `exceeds ${SIM_CODE_MAX_OCTETS} octets`);
  });

  it("refuses an altered code, never repairs it", async () => {
    const code = await simCode();
    const parts = code.split(".");
    const tag = parts[4] ?? "";
    parts[4] = `${tag.startsWith("A") ? "B" : "A"}${tag.slice(1)}`;
    const response = await serveDiscovery(
      "smart-configuration",
      { kind: "sim", code: parts.join(".") },
      context(),
    );
    await expectNotFound(response, "altered or not issued here");
  });

  it("refuses a code sealed by another launcher", async () => {
    const code = await simCode("sim+jwe", otherSealing);
    const response = await serveDiscovery("smart-configuration", { kind: "sim", code }, context());
    await expectNotFound(response, "kid the launcher does not hold");
  });

  it("refuses another sealed artefact in the code's place (RFC 8725 §3.11)", async () => {
    const code = await simCode("code+jwe");
    const response = await serveDiscovery("smart-configuration", { kind: "sim", code }, context());
    await expectNotFound(response, "wrong typ");
  });

  it("refuses a code whose sealed options the launch options schema refuses", async () => {
    const code = await simCode("sim+jwe", sealing, 60, {
      opt: { ...ehrLaunchInput(), launchType: "patient-portal" },
    });
    const response = await serveDiscovery("smart-configuration", { kind: "sim", code }, context());
    await expectNotFound(response, "launch options refused: launchType");
  });

  it("refuses a code sealed before its options failed the schema, never repairing it", async () => {
    const input = ehrLaunchInput();
    const client = { ...(input["client"] as object), redirectUris: ["javascript:alert(1)"] };
    const code = await simCode("sim+jwe", sealing, 60, { opt: { ...input, client } });
    const response = await serveDiscovery("smart-configuration", { kind: "sim", code }, context());
    await expectNotFound(response, "client.redirectUris.0: `javascript:alert(1)` uses the");
  });

  it("refuses a code whose sealed claims the launcher does not issue", async () => {
    const code = await simCode("sim+jwe", sealing, 60, { opt: ehrLaunchInput(), sub: "x" });
    const response = await serveDiscovery("smart-configuration", { kind: "sim", code }, context());
    await expectNotFound(response, "holds claims the launcher does not issue");
  });

  it("refuses an expired code at its exp and serves it one second before (RFC 7519 §4.1.4)", async () => {
    const code = await simCode("sim+jwe", sealing, 60);
    const before = await serveDiscovery(
      "smart-configuration",
      { kind: "sim", code },
      context(new Set(), T0 + 59),
    );
    expect(before.status).toBe(200);
    const at = await serveDiscovery(
      "smart-configuration",
      { kind: "sim", code },
      context(new Set(), T0 + 60),
    );
    await expectNotFound(at, "has expired");
  });
});

describe("serveSimKeySet", () => {
  it("serves the key set under a valid /sim/{code} issuer", async () => {
    const response = await serveSimKeySet(await simCode(), context(), signing);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/jwk-set+json");
  });

  it("answers 404 under a refused code", async () => {
    await expectNotFound(await serveSimKeySet("abc", context(), signing), "not a compact JWE");
  });
});

describe("resolveIssuer", () => {
  it("rethrows a failure that is not a refused artefact", async () => {
    const code = await simCode();
    // A key of the wrong type makes jose throw a TypeError, which is no ArtefactError.
    const broken: SealingKeys = { current: { ...sealing.current, secret: "not a key" as never } };
    await expect(
      serveDiscovery(
        "smart-configuration",
        { kind: "sim", code },
        { ...context(), sealing: broken },
      ),
    ).rejects.toThrow();
  });
});
