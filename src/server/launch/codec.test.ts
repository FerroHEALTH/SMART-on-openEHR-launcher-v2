// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { base64url, decodeProtectedHeader } from "jose";
import { beforeAll, describe, expect, it } from "vitest";
import { alterPart } from "../../../tests/fixtures/alter";
import {
  backendLaunchInput,
  EHR_1,
  EHR_2,
  EPISODE_1,
  ehrLaunchInput,
  standaloneLaunchInput,
  TEST_CLIENT_SECRET,
  testPublicJwks,
} from "../../../tests/fixtures/launch-options";
import { testSealText } from "../../../tests/fixtures/test-keys";
import { ehrIdSchema, episodeIdSchema } from "../../lib/launch/ids";
import { type LaunchOptions, parseLaunchOptions } from "../../lib/launch/options";
import type { Result } from "../../lib/result";
import { fixedClock } from "../clock";
import { seal } from "../jose/seal";
import type { SealingKeys } from "../keys/key-ring";
import { importSealingKey } from "../keys/sealing-key";
import {
  decodeLaunchValue,
  decodeOptionsCode,
  encodeLaunchValue,
  encodeOptionsCode,
  LAUNCH_VALUE_LIFETIME_SECONDS,
  LAUNCH_VALUE_MAX_OCTETS,
  type LaunchContext,
  OPTIONS_CODE_LIFETIME_SECONDS,
  OPTIONS_CODE_MAX_OCTETS,
  openOptionsCode,
} from "./codec";

const T0 = 1_797_000_000;
const at = (seconds: number) => fixedClock(T0 + seconds);

let sealing: SealingKeys;
let otherSealing: SealingKeys;

beforeAll(async () => {
  sealing = { current: await importSealingKey(testSealText(), "current") };
  otherSealing = { current: await importSealingKey(testSealText(), "other") };
});

function value<T, E>(result: Result<T, E>): T {
  if (!result.ok) throw new Error(`expected success, got ${JSON.stringify(result.error)}`);
  return result.value;
}

function failure<T, E>(result: Result<T, E>): E {
  if (result.ok) throw new Error("expected a refusal");
  return result.error;
}

const options = (input: Record<string, unknown>): LaunchOptions => value(parseLaunchOptions(input));

const context: LaunchContext = {
  ehrId: ehrIdSchema.parse(EHR_1),
  episodeId: episodeIdSchema.parse(EPISODE_1),
};

const code = async (input = ehrLaunchInput(), keys = sealing) =>
  value(await encodeOptionsCode(keys, options(input), at(0)));

const launch = async (input = ehrLaunchInput(), ctx = context) =>
  value(await encodeLaunchValue(sealing, options(input), ctx, at(0)));

/** Flips one bit of the given part (0 header, 2 iv, 3 ciphertext, 4 tag) of a compact JWE. */
const visible = (launchValue: string): Record<string, unknown> =>
  JSON.parse(new TextDecoder().decode(base64url.decode(launchValue)));

const rewrap = (members: Record<string, unknown>) => base64url.encode(JSON.stringify(members));

const JWKS = testPublicJwks();

/** Launch options with an inline JWKS whose key carries a `kid` of the given length. */
function inlineJwksOptions(kidLength: number): LaunchOptions {
  const input = ehrLaunchInput();
  const key = { ...JWKS.keys[0], kid: "k".repeat(kidLength) };
  const client = {
    ...(input["client"] as Record<string, unknown>),
    auth: { type: "confidential-asymmetric", jwks: { keys: [key] } },
  };
  return options({ ...input, client });
}

/** Returns the first options, growing the `kid`, whose options code is longer than `octets`. */
async function optionsWithCodeOver(octets: number): Promise<LaunchOptions> {
  for (let kid = 1; kid < 4096; kid += 8) {
    const candidate = inlineJwksOptions(kid);
    const encoded = await encodeOptionsCode(sealing, candidate, at(0));
    if (!encoded.ok || encoded.value.length > octets) return candidate;
  }
  throw new Error(`no options code grew over ${octets} octets`);
}

describe("the launch options code", () => {
  it.each(["ask", "none"])("round-trips the episode mode %s", async (episodeMode) => {
    const input = { ...standaloneLaunchInput(), episodeMode };
    const decoded = await decodeOptionsCode(sealing, await code(input), at(0));
    expect(value(decoded)).toEqual(input);
  });

  it.each([
    ["ehr", ehrLaunchInput],
    ["standalone", standaloneLaunchInput],
    ["backend-service", backendLaunchInput],
  ])("round-trips every option of a %s launch", async (_, input) => {
    const decoded = await decodeOptionsCode(sealing, await code(input()), at(0));
    expect(value(decoded)).toEqual(input());
  });

  it("returns the instant it was sealed, read later (RFC 7519 §4.1.6, iat)", async () => {
    const sealed = await code(standaloneLaunchInput());
    const opened = value(await openOptionsCode(sealing, sealed, at(600)));
    expect(opened).toEqual({ options: standaloneLaunchInput(), issuedAt: T0 });
  });

  it("opens no code that decodeOptionsCode refuses", async () => {
    const error = failure(await openOptionsCode(otherSealing, await code(), at(0)));
    expect(error).toMatchObject({ kind: "refused-artefact", artefact: "options code" });
  });

  it.each(["either", "rfc10070", "smart-2.2"])(
    "round-trips the client assertion audience %s of a backend service (decision T10)",
    async (assertionAudience) => {
      const input = backendLaunchInput();
      const client = input["client"] as Record<string, unknown>;
      const auth = client["auth"] as Record<string, unknown>;
      const withAudience = {
        ...input,
        client: { ...client, auth: { ...auth, assertionAudience } },
      };
      const decoded = value(await decodeOptionsCode(sealing, await code(withAudience), at(0)));
      expect(decoded).toEqual(withAudience);
      expect(decoded.client).toMatchObject({ auth: { assertionAudience } });
    },
  );

  it("is a compact JWE sealed with dir and A256GCM and typ sim+jwe (RFC 7518 §4.5, §5.3; RFC 8725 §3.11)", async () => {
    expect(decodeProtectedHeader(await code())).toMatchObject({
      alg: "dir",
      enc: "A256GCM",
      typ: "sim+jwe",
    });
  });

  it("never shows the client secret", async () => {
    const sealed = await code();
    expect(sealed).not.toContain(TEST_CLIENT_SECRET);
    expect(sealed).not.toContain(base64url.encode(TEST_CLIENT_SECRET).slice(0, 12));
  });

  it("fits a URL path segment: base64url and dots only", async () => {
    expect(await code()).toMatch(/^[A-Za-z0-9_.-]+$/);
  });

  it("opens one second before its 30-day expiry (decision D4)", async () => {
    const decoded = await decodeOptionsCode(
      sealing,
      await code(),
      at(OPTIONS_CODE_LIFETIME_SECONDS - 1),
    );
    expect(decoded.ok).toBe(true);
  });

  it.each([0, 1])("is refused %i seconds past its expiry (RFC 7519 §4.1.4)", async (late) => {
    const decoded = await decodeOptionsCode(
      sealing,
      await code(),
      at(OPTIONS_CODE_LIFETIME_SECONDS + late),
    );
    expect(failure(decoded)).toMatchObject({ kind: "refused-artefact", reason: "expired" });
  });

  it.each([
    ["protected header", 0],
    ["initialization vector", 2],
    ["ciphertext", 3],
    ["authentication tag", 4],
  ])("is refused with an altered %s", async (_, part) => {
    const decoded = await decodeOptionsCode(sealing, alterPart(await code(), part), at(0));
    expect(failure(decoded)).toMatchObject({ kind: "refused-artefact" });
  });

  it("is refused when truncated", async () => {
    const sealed = await code();
    const decoded = await decodeOptionsCode(sealing, sealed.slice(0, -10), at(0));
    expect(failure(decoded)).toMatchObject({ kind: "refused-artefact" });
    const cut = await decodeOptionsCode(sealing, sealed.split(".").slice(0, 4).join("."), at(0));
    expect(failure(cut)).toMatchObject({ kind: "malformed", artefact: "options code" });
  });

  it("is refused when sealed by a key the launcher does not hold", async () => {
    const decoded = await decodeOptionsCode(
      sealing,
      await code(ehrLaunchInput(), otherSealing),
      at(0),
    );
    expect(failure(decoded)).toMatchObject({ kind: "refused-artefact", reason: "unknown-key" });
  });

  it("is refused when it is another sealed artefact (RFC 8725 §3.11)", async () => {
    const sealedLaunch = String(visible(await launch())["__launch"]);
    const decoded = await decodeOptionsCode(sealing, sealedLaunch, at(0));
    expect(failure(decoded)).toMatchObject({ kind: "refused-artefact", reason: "wrong-typ" });
  });

  it("is refused when it holds claims the launcher does not issue", async () => {
    const sealed = await seal(
      sealing,
      { typ: "sim+jwe", claims: { opt: ehrLaunchInput(), extra: 1 }, lifetimeSeconds: 60 },
      at(0),
    );
    expect(failure(await decodeOptionsCode(sealing, sealed, at(0)))).toMatchObject({
      kind: "malformed",
    });
  });

  it("is refused when its sealed options fail their schema, never repaired", async () => {
    const sealed = await seal(
      sealing,
      {
        typ: "sim+jwe",
        claims: { opt: { ...ehrLaunchInput(), ehrIds: ["x"] } },
        lifetimeSeconds: 60,
      },
      at(0),
    );
    const error = failure(await decodeOptionsCode(sealing, sealed, at(0)));
    expect(error).toMatchObject({ kind: "invalid-options" });
    expect(error.description).toContain("ehrIds.0");
  });

  it(`is refused over ${OPTIONS_CODE_MAX_OCTETS} octets before it is opened`, async () => {
    const decoded = await decodeOptionsCode(
      sealing,
      "a".repeat(OPTIONS_CODE_MAX_OCTETS + 1),
      at(0),
    );
    expect(failure(decoded)).toMatchObject({ kind: "too-large", artefact: "options code" });
  });

  it("is not issued over its size budget, with a hint to register a JWKS URL", async () => {
    const big = await optionsWithCodeOver(OPTIONS_CODE_MAX_OCTETS);
    const encoded = await encodeOptionsCode(sealing, big, at(0));
    const error = failure(encoded);
    expect(error).toMatchObject({ kind: "too-large", limit: OPTIONS_CODE_MAX_OCTETS });
    expect(error.description).toContain("JWKS URL");
  });

  it("is not issued from options that fail their schema", async () => {
    // A forged value stands for options built without the parser.
    const forged = { ...options(ehrLaunchInput()), ehrIds: [] } as LaunchOptions;
    expect(failure(await encodeOptionsCode(sealing, forged, at(0)))).toMatchObject({
      kind: "invalid-options",
    });
  });
});

describe("the launch value", () => {
  it("round-trips the options and the context (SMART on openEHR, Launch Parameter as a Token)", async () => {
    const decoded = value(await decodeLaunchValue(sealing, await launch(), at(0)));
    expect(decoded).toEqual({ options: ehrLaunchInput(), ...context, issuedAt: T0 });
  });

  it("round-trips a context without an episode", async () => {
    const { episodeId: _, ...rest } = ehrLaunchInput();
    const input = { ...rest, ehrIds: [] };
    const ctx = { ehrId: ehrIdSchema.parse(EHR_2) };
    const decoded = value(await decodeLaunchValue(sealing, await launch(input, ctx), at(0)));
    expect(decoded).toEqual({ options: input, ehrId: EHR_2, issuedAt: T0 });
    expect(Object.keys(visible(await launch(input, ctx)))).toEqual(["ehrId", "__launch"]);
  });

  it("round-trips the episode mode none of a context without an episode", async () => {
    const { episodeId: _, ...rest } = ehrLaunchInput();
    const input = { ...rest, episodeMode: "none" };
    const ctx = { ehrId: context.ehrId };
    const decoded = value(await decodeLaunchValue(sealing, await launch(input, ctx), at(0)));
    expect(decoded).toEqual({ options: input, ehrId: EHR_1, issuedAt: T0 });
  });

  it("is base64url without padding of a JSON object with ehrId, episodeId and __launch (RFC 7515 §2; D10)", async () => {
    const launchValue = await launch();
    expect(launchValue).toMatch(/^[A-Za-z0-9_-]+$/);
    const members = visible(launchValue);
    expect(Object.keys(members)).toEqual(["ehrId", "episodeId", "__launch"]);
    expect(members).toMatchObject({ ehrId: EHR_1, episodeId: EPISODE_1 });
    expect(decodeProtectedHeader(String(members["__launch"]))).toMatchObject({ typ: "launch+jwe" });
  });

  it("never shows the client secret or a patient member (D5)", async () => {
    const launchValue = await launch();
    expect(JSON.stringify(visible(launchValue))).not.toContain(TEST_CLIENT_SECRET);
    expect(visible(launchValue)).not.toHaveProperty("patient");
  });

  it("opens one second before its 1-hour expiry (decision D4)", async () => {
    const decoded = await decodeLaunchValue(
      sealing,
      await launch(),
      at(LAUNCH_VALUE_LIFETIME_SECONDS - 1),
    );
    expect(decoded.ok).toBe(true);
  });

  it.each([0, 1])("is refused %i seconds past its expiry (RFC 7519 §4.1.4)", async (late) => {
    const decoded = await decodeLaunchValue(
      sealing,
      await launch(),
      at(LAUNCH_VALUE_LIFETIME_SECONDS + late),
    );
    expect(failure(decoded)).toMatchObject({
      kind: "refused-artefact",
      artefact: "launch",
      reason: "expired",
    });
  });

  it.each(["ehrId", "episodeId"] as const)(
    "is refused when the visible %s differs from the sealed one",
    async (member) => {
      const members = visible(await launch());
      members[member] = member === "ehrId" ? EHR_2 : "episodes/episode-2";
      const error = failure(await decodeLaunchValue(sealing, rewrap(members), at(0)));
      expect(error).toEqual({
        kind: "context-mismatch",
        member,
        description: `launch member \`${member}\` differs from the sealed launch context`,
      });
    },
  );

  it("is refused when the visible episodeId is dropped", async () => {
    const { episodeId: _, ...members } = visible(await launch());
    const error = failure(await decodeLaunchValue(sealing, rewrap(members), at(0)));
    expect(error).toMatchObject({ kind: "context-mismatch", member: "episodeId" });
  });

  it.each(["patient", "__other"])(
    "is refused with the member %s, which it never carries",
    async (member) => {
      const members = { ...visible(await launch()), [member]: "x" };
      const error = failure(await decodeLaunchValue(sealing, rewrap(members), at(0)));
      expect(error).toMatchObject({ kind: "unknown-member", member });
      expect(error.description).toContain(`\`${member}\``);
    },
  );

  it("is refused without __launch", async () => {
    const { __launch: _, ...members } = visible(await launch());
    expect(failure(await decodeLaunchValue(sealing, rewrap(members), at(0)))).toMatchObject({
      kind: "malformed",
    });
  });

  it("is refused when __launch was altered", async () => {
    const members = visible(await launch());
    members["__launch"] = alterPart(String(members["__launch"]), 3);
    expect(failure(await decodeLaunchValue(sealing, rewrap(members), at(0)))).toMatchObject({
      kind: "refused-artefact",
      reason: "altered",
    });
  });

  it("is refused when __launch is an options code (RFC 8725 §3.11)", async () => {
    const members = { ...visible(await launch()), __launch: await code() };
    expect(failure(await decodeLaunchValue(sealing, rewrap(members), at(0)))).toMatchObject({
      kind: "refused-artefact",
      reason: "wrong-typ",
    });
  });

  it.each([
    [
      "standard base64 with padding",
      (v: string) => Buffer.from(base64url.decode(v)).toString("base64"),
    ],
    ["a trailing =", (v: string) => `${v}=`],
    ["a + read as a space", (v: string) => `${v.slice(0, 5)} ${v.slice(6)}`],
    ["a truncated value", (v: string) => v.slice(0, -7)],
  ])("is refused as %s, never repaired (RFC 7515 §2)", async (_, change) => {
    const error = failure(await decodeLaunchValue(sealing, change(await launch()), at(0)));
    expect(error).toMatchObject({ kind: "malformed", artefact: "launch" });
  });

  it("is refused when it is not canonical base64url", async () => {
    // "e30" is `{}`; "e31" decodes to the same bytes with a trailing bit a canonical encoder clears.
    const error = failure(await decodeLaunchValue(sealing, "e30", at(0)));
    expect(error).toMatchObject({ kind: "malformed" });
    expect(failure(await decodeLaunchValue(sealing, "e31", at(0)))).toMatchObject({
      kind: "malformed",
      description: "launch is not canonical base64url (RFC 7515 section 2)",
    });
  });

  it("is refused when its length is impossible for base64url (RFC 4648 §5)", async () => {
    expect(failure(await decodeLaunchValue(sealing, "e30ab", at(0)))).toMatchObject({
      kind: "malformed",
      description: "launch is not valid base64url (RFC 7515 section 2)",
    });
  });

  it.each([
    ["not JSON", base64url.encode("ehrId")],
    ["a JSON array", base64url.encode("[]")],
    ["JSON null", base64url.encode("null")],
    ["not UTF-8", base64url.encode(new Uint8Array([0xff, 0xfe]))],
  ])("is refused when it is %s", async (_, launchValue) => {
    expect(failure(await decodeLaunchValue(sealing, launchValue, at(0)))).toMatchObject({
      kind: "malformed",
    });
  });

  describe("with a repeated member (RFC 8259 §4, RFC 7515 §4)", () => {
    /** Writes the JSON text by hand, since `JSON.stringify` cannot repeat a member. */
    const withText = (text: string) => base64url.encode(text);

    it("is refused when a top-level member repeats, even with the sealed value", async () => {
      const members = visible(await launch());
      const sealed = JSON.stringify(members["__launch"]);
      const text = `{"ehrId":${JSON.stringify(EHR_2)},"ehrId":${JSON.stringify(EHR_1)},"episodeId":${JSON.stringify(members["episodeId"])},"__launch":${sealed}}`;
      expect(failure(await decodeLaunchValue(sealing, withText(text), at(0)))).toEqual({
        kind: "duplicate-member",
        artefact: "launch",
        member: "ehrId",
        path: "",
        description:
          "launch repeats the member `ehrId` in its top-level object (RFC 8259 section 4)",
      });
    });

    it("is refused when __launch repeats", async () => {
      const sealed = JSON.stringify(visible(await launch())["__launch"]);
      const text = `{"__launch":"x","__launch":${sealed}}`;
      expect(failure(await decodeLaunchValue(sealing, withText(text), at(0)))).toMatchObject({
        kind: "duplicate-member",
        member: "__launch",
      });
    });

    it("is refused when the repeat is spelled with an escape", async () => {
      const text = `{"ehrId":"a","ehr\\u0049d":"b"}`;
      expect(failure(await decodeLaunchValue(sealing, withText(text), at(0)))).toMatchObject({
        kind: "duplicate-member",
        member: "ehrId",
      });
    });

    it("is refused when a nested member repeats, naming where", async () => {
      const text = `{"ehrId":{"a":1,"a":2}}`;
      expect(failure(await decodeLaunchValue(sealing, withText(text), at(0)))).toEqual({
        kind: "duplicate-member",
        artefact: "launch",
        member: "a",
        path: "/ehrId",
        description: "launch repeats the member `a` in the object at `/ehrId` (RFC 8259 section 4)",
      });
    });
  });

  it(`is refused over ${LAUNCH_VALUE_MAX_OCTETS} octets before it is decoded`, async () => {
    const decoded = await decodeLaunchValue(
      sealing,
      "a".repeat(LAUNCH_VALUE_MAX_OCTETS + 1),
      at(0),
    );
    expect(failure(decoded)).toMatchObject({ kind: "too-large", artefact: "launch" });
  });

  it("is not issued when the options fit an options code but not a launch value", async () => {
    // The launch value wraps the sealed options in base64url once more, so it grows by a third.
    const big = await optionsWithCodeOver(OPTIONS_CODE_MAX_OCTETS - 64);
    expect((await encodeOptionsCode(sealing, big, at(0))).ok).toBe(true);
    const error = failure(await encodeLaunchValue(sealing, big, context, at(0)));
    expect(error).toMatchObject({
      kind: "too-large",
      artefact: "launch",
      limit: LAUNCH_VALUE_MAX_OCTETS,
    });
  });

  it.each([
    ["standalone", standaloneLaunchInput],
    ["backend-service", backendLaunchInput],
  ])("is not issued for a %s launch", async (_, input) => {
    const error = failure(await encodeLaunchValue(sealing, options(input()), context, at(0)));
    expect(error).toMatchObject({ kind: "not-embedded" });
  });

  it("is not issued for an EHR the options do not offer", async () => {
    const ctx: LaunchContext = { ...context, ehrId: ehrIdSchema.parse(EHR_2) };
    const error = failure(await encodeLaunchValue(sealing, options(ehrLaunchInput()), ctx, at(0)));
    expect(error).toMatchObject({ kind: "context-not-offered", member: "ehrId" });
  });

  it("is not issued for another episode than the options chose", async () => {
    const ctx = { ehrId: context.ehrId };
    const error = failure(await encodeLaunchValue(sealing, options(ehrLaunchInput()), ctx, at(0)));
    expect(error).toMatchObject({ kind: "context-not-offered", member: "episodeId" });
  });

  it("is not issued with an episode when the options choose no episode", async () => {
    const { episodeId: _, ...rest } = ehrLaunchInput();
    const input = options({ ...rest, episodeMode: "none" });
    const error = failure(await encodeLaunchValue(sealing, input, context, at(0)));
    expect(error).toMatchObject({
      kind: "context-not-offered",
      member: "episodeId",
      description: "episodeId must be absent: the launch options choose no episode",
    });
  });

  it("is refused when it seals the options of another launch type", async () => {
    const sealed = await seal(
      sealing,
      {
        typ: "launch+jwe",
        claims: { opt: standaloneLaunchInput(), ctx: { ehrId: EHR_1 } },
        lifetimeSeconds: 60,
      },
      at(0),
    );
    const error = failure(
      await decodeLaunchValue(sealing, rewrap({ ehrId: EHR_1, __launch: sealed }), at(0)),
    );
    expect(error).toMatchObject({ kind: "malformed" });
    expect(error.description).toContain("standalone");
  });
});
