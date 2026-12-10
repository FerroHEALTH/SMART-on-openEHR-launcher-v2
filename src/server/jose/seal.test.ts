// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { base64url, CompactEncrypt, decodeProtectedHeader, EncryptJWT } from "jose";
import { beforeAll, describe, expect, it } from "vitest";
import { testSealText } from "../../../tests/fixtures/test-keys";
import { fixedClock } from "../clock";
import type { SealingKeys } from "../keys/key-ring";
import { importSealingKey, type SealingKey } from "../keys/sealing-key";
import { ArtefactError, type ArtefactErrorKind } from "./artefact-error";
import { type SealedTyp, seal, unseal } from "./seal";

const T0 = 1_797_000_000;
const claims = { client_id: "my-app", ehrId: "c89b7177-a5be-41bd-9d4f-92815ff2b310" };

let current: SealingKey;
let previous: SealingKey;
let sealing: SealingKeys;

beforeAll(async () => {
  [current, previous] = await Promise.all([
    importSealingKey(testSealText(), "current"),
    importSealingKey(testSealText(), "previous"),
  ]);
  sealing = { current };
});

const sealCode = (keys = sealing, at = T0) =>
  seal(keys, { typ: "code+jwe", claims, lifetimeSeconds: 60 }, fixedClock(at));

async function refusalKind(
  token: string,
  at = T0,
  keys = sealing,
  typ: SealedTyp = "code+jwe",
): Promise<ArtefactErrorKind> {
  const error = await unseal(keys, token, typ, fixedClock(at)).then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  if (!(error instanceof ArtefactError)) {
    throw new Error(`expected an ArtefactError, got ${String(error)}`);
  }
  return error.kind;
}

/** Flips one bit of the given compact JWE part (0 header, 2 iv, 3 ciphertext, 4 tag). */
function flip(token: string, part: number): string {
  const parts = token.split(".");
  const bytes = base64url.decode(parts[part] ?? "");
  bytes[0] = (bytes[0] ?? 0) ^ 1;
  parts[part] = base64url.encode(bytes);
  return parts.join(".");
}

describe("seal", () => {
  it("seals with dir and A256GCM, the current kid and the typ (RFC 7518 §4.5, §5.3)", async () => {
    expect(decodeProtectedHeader(await sealCode())).toEqual({
      alg: "dir",
      enc: "A256GCM",
      kid: current.kid,
      typ: "code+jwe",
    });
  });

  it("keeps the claims unreadable without the key", async () => {
    const token = await sealCode();
    expect(token).not.toContain(base64url.encode(JSON.stringify(claims)).slice(0, 12));
    expect(token.split(".")).toHaveLength(5);
  });

  it("refuses a lifetime that is not a positive whole number", async () => {
    await expect(
      seal(sealing, { typ: "code+jwe", claims, lifetimeSeconds: 0 }, fixedClock(T0)),
    ).rejects.toThrow(RangeError);
  });
});

describe("unseal: what it accepts", () => {
  it("round-trips the claims with iat and exp from the clock", async () => {
    const payload = await unseal(sealing, await sealCode(), "code+jwe", fixedClock(T0 + 59));
    expect(payload).toEqual({ ...claims, iat: T0, exp: T0 + 60 });
  });

  it("opens an artefact of the previous key while that key is held", async () => {
    const token = await sealCode({ current: previous });
    const payload = await unseal({ current, previous }, token, "code+jwe", fixedClock(T0));
    expect(payload["client_id"]).toBe("my-app");
  });
});

describe("unseal: refusals", () => {
  it("refuses an artefact at its exp (RFC 7519 §4.1.4)", async () => {
    expect(await refusalKind(await sealCode(), T0 + 60)).toBe("expired");
  });

  it("refuses an artefact after its exp", async () => {
    expect(await refusalKind(await sealCode(), T0 + 61)).toBe("expired");
  });

  it("refuses an artefact of a key no longer held", async () => {
    expect(await refusalKind(await sealCode({ current: previous }))).toBe("unknown-key");
  });

  it.each([
    ["ciphertext", 3],
    ["authentication tag", 4],
    ["initialization vector", 2],
  ])("refuses an artefact with an altered %s", async (_, part) => {
    expect(await refusalKind(flip(await sealCode(), part))).toBe("altered");
  });

  it("refuses an artefact whose protected header was altered", async () => {
    const token = await sealCode();
    const [, ...rest] = token.split(".");
    const header = base64url.encode(
      JSON.stringify({ alg: "dir", enc: "A256GCM", kid: current.kid, typ: "code+jwe", x: 1 }),
    );
    expect(await refusalKind([header, ...rest].join("."))).toBe("altered");
  });

  it("refuses a sealed artefact of another kind (RFC 8725 §3.11)", async () => {
    const refresh = await seal(
      sealing,
      { typ: "refresh+jwe", claims, lifetimeSeconds: 60 },
      fixedClock(T0),
    );
    expect(await refusalKind(refresh)).toBe("wrong-typ");
  });

  it("refuses an artefact sealed with another algorithm", async () => {
    const other = await new EncryptJWT(claims)
      .setProtectedHeader({ alg: "dir", enc: "A128GCM", kid: current.kid, typ: "code+jwe" })
      .setIssuedAt(T0)
      .setExpirationTime(T0 + 60)
      .encrypt(current.secret.slice(0, 16));
    expect(await refusalKind(other)).toBe("algorithm");
  });

  it("refuses an artefact without exp", async () => {
    const noExp = await new EncryptJWT(claims)
      .setProtectedHeader({ alg: "dir", enc: "A256GCM", kid: current.kid, typ: "code+jwe" })
      .setIssuedAt(T0)
      .encrypt(current.secret);
    expect(await refusalKind(noExp)).toBe("claim");
  });

  it("refuses an artefact whose plaintext is not a claims set", async () => {
    const notClaims = await new CompactEncrypt(new TextEncoder().encode("[1,2,3]"))
      .setProtectedHeader({ alg: "dir", enc: "A256GCM", kid: current.kid, typ: "code+jwe" })
      .encrypt(current.secret);
    expect(await refusalKind(notClaims)).toBe("malformed");
  });

  it.each(["", "a.b.c.d.e", "only-one-part"])(
    "refuses the malformed artefact %j",
    async (token) => {
      expect(await refusalKind(token)).toBe("malformed");
    },
  );
});
