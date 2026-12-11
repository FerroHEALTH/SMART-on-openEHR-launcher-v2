// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { calculateJwkThumbprint, exportPKCS8, generateKeyPair } from "jose";
import { beforeAll, describe, expect, it } from "vitest";
import { memoryFiles, testRsaPem, testSealText } from "../../../tests/fixtures/test-keys";
import { KeyConfigError, type KeyConfigErrorKind } from "./key-config-error";
import { loadKeyRing, openingKeys, publicJwkSet, verificationKeys } from "./key-ring";
import { importSealingKey } from "./sealing-key";

let signingPem: string;
let previousPem: string;
let sealText: string;
let previousSealText: string;

beforeAll(async () => {
  [signingPem, previousPem] = await Promise.all([testRsaPem(), testRsaPem()]);
  sealText = testSealText();
  previousSealText = testSealText();
});

const files = () =>
  memoryFiles({
    "/keys/signing.pem": signingPem,
    "/keys/previous.pem": previousPem,
    "/keys/seal": sealText,
    "/keys/seal-previous": previousSealText,
  });

async function refusal(
  env: Record<string, string | undefined>,
  read = files(),
): Promise<KeyConfigError> {
  const error = await loadKeyRing(env, read).then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  if (!(error instanceof KeyConfigError)) {
    throw new Error(`expected a KeyConfigError, got ${String(error)}`);
  }
  return error;
}

async function expectRefused(
  env: Record<string, string | undefined>,
  kind: KeyConfigErrorKind,
  mentions: string,
  read = files(),
) {
  const error = await refusal(env, read);
  expect(error.kind).toBe(kind);
  expect(error.message).toContain(mentions);
}

describe("loadKeyRing: what it accepts", () => {
  it("loads the signing and sealing keys the environment names", async () => {
    const ring = await loadKeyRing(
      { LAUNCHER_SIGNING_KEY_FILE: "/keys/signing.pem", LAUNCHER_SEAL_KEY_FILE: "/keys/seal" },
      files(),
    );
    expect(ring.signing.previous).toBeUndefined();
    expect(ring.sealing.previous).toBeUndefined();
    expect(ring.sealing.current.secret).toHaveLength(32);
  });

  it("names a signing key by its RFC 7638 SHA-256 thumbprint", async () => {
    const ring = await loadKeyRing(
      { LAUNCHER_SIGNING_KEY_FILE: "/keys/signing.pem", LAUNCHER_SEAL_KEY_FILE: "/keys/seal" },
      files(),
    );
    const { kty, n, e } = ring.signing.current.publicJwk;
    expect(ring.signing.current.kid).toBe(await calculateJwkThumbprint({ kty, n, e }, "sha256"));
  });

  it("gives the same key file the same kid on every start", async () => {
    const env = {
      LAUNCHER_SIGNING_KEY_FILE: "/keys/signing.pem",
      LAUNCHER_SEAL_KEY_FILE: "/keys/seal",
    };
    const [first, second] = await Promise.all([
      loadKeyRing(env, files()),
      loadKeyRing(env, files()),
    ]);
    expect(first.signing.current.kid).toBe(second.signing.current.kid);
    expect(first.sealing.current.kid).toBe(second.sealing.current.kid);
  });

  it("generates a 2048-bit signing key when no signing key file is set", async () => {
    const ring = await loadKeyRing({ LAUNCHER_SEAL_KEY_FILE: "/keys/seal" }, files());
    expect(ring.signing.current.privateKey.algorithm).toMatchObject({ modulusLength: 2048 });
  });

  it("treats an empty optional variable as unset", async () => {
    const ring = await loadKeyRing(
      {
        LAUNCHER_SIGNING_KEY_FILE: "",
        LAUNCHER_SIGNING_KEY_PREVIOUS_FILE: "",
        LAUNCHER_SEAL_KEY_FILE: "/keys/seal",
        LAUNCHER_SEAL_KEY_PREVIOUS_FILE: "",
      },
      files(),
    );
    expect(ring.signing.previous).toBeUndefined();
    expect(ring.sealing.previous).toBeUndefined();
  });

  it("loads the previous signing and sealing keys for rotation", async () => {
    const ring = await loadKeyRing(
      {
        LAUNCHER_SIGNING_KEY_FILE: "/keys/signing.pem",
        LAUNCHER_SIGNING_KEY_PREVIOUS_FILE: "/keys/previous.pem",
        LAUNCHER_SEAL_KEY_FILE: "/keys/seal",
        LAUNCHER_SEAL_KEY_PREVIOUS_FILE: "/keys/seal-previous",
      },
      files(),
    );
    expect(verificationKeys(ring.signing).map((key) => key.kid)).toEqual([
      ring.signing.current.kid,
      ring.signing.previous?.kid,
    ]);
    expect(openingKeys(ring.sealing).map((key) => key.kid)).toEqual([
      ring.sealing.current.kid,
      ring.sealing.previous?.kid,
    ]);
  });
});

describe("loadKeyRing: the sealing key as a value", () => {
  it("loads LAUNCHER_SEAL_KEY and LAUNCHER_SEAL_KEY_PREVIOUS as values", async () => {
    const fromValues = await loadKeyRing(
      { LAUNCHER_SEAL_KEY: sealText.trim(), LAUNCHER_SEAL_KEY_PREVIOUS: previousSealText.trim() },
      files(),
    );
    const fromFiles = await loadKeyRing(
      {
        LAUNCHER_SEAL_KEY_FILE: "/keys/seal",
        LAUNCHER_SEAL_KEY_PREVIOUS_FILE: "/keys/seal-previous",
      },
      files(),
    );
    expect(fromValues.sealing.current.kid).toBe(fromFiles.sealing.current.kid);
    expect(fromValues.sealing.previous?.kid).toBe(fromFiles.sealing.previous?.kid);
  });

  it("refuses a previous sealing value equal to the current file (RFC 7517 §4.5)", async () => {
    await expectRefused(
      { LAUNCHER_SEAL_KEY_FILE: "/keys/seal", LAUNCHER_SEAL_KEY_PREVIOUS: sealText.trim() },
      "duplicate-key",
      "LAUNCHER_SEAL_KEY_PREVIOUS holds the same key as LAUNCHER_SEAL_KEY_FILE",
    );
  });
});

describe("loadKeyRing: startup refusals", () => {
  it("refuses to start without LAUNCHER_SEAL_KEY or LAUNCHER_SEAL_KEY_FILE", async () => {
    await expectRefused(
      {},
      "invalid-environment",
      "LAUNCHER_SEAL_KEY or LAUNCHER_SEAL_KEY_FILE is required",
    );
  });

  it.each(["LAUNCHER_SEAL_KEY", "LAUNCHER_SEAL_KEY_PREVIOUS"])(
    "refuses %s and its _FILE set at once",
    async (name) => {
      const error = await refusal({
        LAUNCHER_SEAL_KEY_FILE: "/keys/seal",
        [name]: sealText.trim(),
        [`${name}_FILE`]: "/keys/seal",
      });
      expect(error.kind).toBe("invalid-environment");
      expect(error.problems).toEqual([
        `${name} and ${name}_FILE are both set: keep one, the value or the file that holds it`,
      ]);
      expect(error.message).not.toContain(sealText.trim());
    },
  );

  it("lists every key variable problem at once", async () => {
    const error = await refusal({ LAUNCHER_SIGNING_KEY_FILE: "   " });
    expect(error.problems).toEqual([
      "LAUNCHER_SIGNING_KEY_FILE: must name a file",
      "LAUNCHER_SEAL_KEY or LAUNCHER_SEAL_KEY_FILE is required: it holds the 256-bit sealing key",
    ]);
  });

  it("refuses a malformed LAUNCHER_SEAL_KEY value without echoing it", async () => {
    const error = await refusal({ LAUNCHER_SEAL_KEY: "c2VjcmV0LXNlYWwta2V5" });
    expect(error.kind).toBe("malformed-sealing-key");
    expect(error.message).toContain("LAUNCHER_SEAL_KEY must hold 32 random bytes");
    expect(error.message).not.toContain("c2VjcmV0");
  });

  it("refuses a blank file name", async () => {
    await expectRefused(
      { LAUNCHER_SEAL_KEY_FILE: "/keys/seal", LAUNCHER_SIGNING_KEY_FILE: "   " },
      "invalid-environment",
      "LAUNCHER_SIGNING_KEY_FILE: must name a file",
    );
  });

  it("refuses a key file that cannot be read", async () => {
    const error = await refusal({ LAUNCHER_SEAL_KEY_FILE: "/keys/missing" });
    expect(error.kind).toBe("unreadable-file");
    expect(error.message).toBe("LAUNCHER_SEAL_KEY_FILE names /keys/missing, which cannot be read");
    expect(error.cause).toBeInstanceOf(Error);
  });

  it("refuses a signing key file that is not PEM", async () => {
    await expectRefused(
      { LAUNCHER_SIGNING_KEY_FILE: "/k", LAUNCHER_SEAL_KEY_FILE: "/keys/seal" },
      "malformed-signing-key",
      "LAUNCHER_SIGNING_KEY_FILE does not hold an RSA private key",
      memoryFiles({ "/k": "not a key", "/keys/seal": sealText }),
    );
  });

  it("refuses an EC private key, because tokens are RS256", async () => {
    const { privateKey } = await generateKeyPair("ES256", { extractable: true });
    await expectRefused(
      { LAUNCHER_SIGNING_KEY_FILE: "/k", LAUNCHER_SEAL_KEY_FILE: "/keys/seal" },
      "malformed-signing-key",
      "LAUNCHER_SIGNING_KEY_FILE",
      memoryFiles({ "/k": await exportPKCS8(privateKey), "/keys/seal": sealText }),
    );
  });

  it("refuses an RSA key under 2048 bits (RFC 7518 §3.3)", async () => {
    await expectRefused(
      { LAUNCHER_SIGNING_KEY_PREVIOUS_FILE: "/k", LAUNCHER_SEAL_KEY_FILE: "/keys/seal" },
      "weak-signing-key",
      "LAUNCHER_SIGNING_KEY_PREVIOUS_FILE holds a 1024-bit RSA key",
      memoryFiles({ "/k": await testRsaPem(1024), "/keys/seal": sealText }),
    );
  });

  it.each([
    ["an empty file", ""],
    ["31 bytes", "A".repeat(42)],
    ["33 bytes", "A".repeat(44)],
    ["padding", `${"A".repeat(43)}=`],
    ["standard base64 characters", `${"A".repeat(42)}+`],
    ["two lines", `${"A".repeat(43)}\n${"A".repeat(43)}`],
  ])("refuses a sealing key with %s", async (_, text) => {
    await expectRefused(
      { LAUNCHER_SEAL_KEY_FILE: "/s" },
      "malformed-sealing-key",
      "LAUNCHER_SEAL_KEY_FILE must hold 32 random bytes",
      memoryFiles({ "/s": text }),
    );
  });

  it("refuses a previous signing key equal to the current one (RFC 7517 §4.5)", async () => {
    await expectRefused(
      {
        LAUNCHER_SIGNING_KEY_FILE: "/keys/signing.pem",
        LAUNCHER_SIGNING_KEY_PREVIOUS_FILE: "/keys/signing.pem",
        LAUNCHER_SEAL_KEY_FILE: "/keys/seal",
      },
      "duplicate-key",
      "LAUNCHER_SIGNING_KEY_PREVIOUS_FILE holds the same key",
    );
  });

  it("refuses a previous sealing key equal to the current one", async () => {
    await expectRefused(
      { LAUNCHER_SEAL_KEY_FILE: "/keys/seal", LAUNCHER_SEAL_KEY_PREVIOUS_FILE: "/keys/seal" },
      "duplicate-key",
      "LAUNCHER_SEAL_KEY_PREVIOUS_FILE holds the same key",
    );
  });

  it("never puts key material in the message", async () => {
    const error = await refusal(
      { LAUNCHER_SEAL_KEY_FILE: "/s" },
      memoryFiles({ "/s": "c2VjcmV0LXNlYWwta2V5LXRoYXQtaXMtdG9vLXNob3J0" }),
    );
    expect(error.message).not.toContain("c2VjcmV0");
  });
});

describe("importSealingKey", () => {
  it("ignores a trailing newline", async () => {
    const line = sealText.trim();
    const [plain, withNewline] = await Promise.all([
      importSealingKey(line, "X"),
      importSealingKey(`${line}\n`, "X"),
    ]);
    expect(withNewline.kid).toBe(plain.kid);
  });
});

describe("publicJwkSet (RFC 7517 §5)", () => {
  it("publishes the current key, then the previous one, as bare public JWKs", async () => {
    const ring = await loadKeyRing(
      {
        LAUNCHER_SIGNING_KEY_FILE: "/keys/signing.pem",
        LAUNCHER_SIGNING_KEY_PREVIOUS_FILE: "/keys/previous.pem",
        LAUNCHER_SEAL_KEY_FILE: "/keys/seal",
      },
      files(),
    );
    const set = publicJwkSet(ring.signing);
    expect(set.keys.map((key) => key.kid)).toEqual([
      ring.signing.current.kid,
      ring.signing.previous?.kid,
    ]);
    for (const key of set.keys) {
      expect(Object.keys(key).sort()).toEqual(["alg", "e", "kid", "kty", "n", "use"]);
      expect(key).toMatchObject({ kty: "RSA", alg: "RS256", use: "sig" });
    }
  });

  it("holds no private RSA member and no sealing key", async () => {
    const ring = await loadKeyRing(
      { LAUNCHER_SIGNING_KEY_FILE: "/keys/signing.pem", LAUNCHER_SEAL_KEY_FILE: "/keys/seal" },
      files(),
    );
    const text = JSON.stringify(publicJwkSet(ring.signing));
    for (const member of ['"d"', '"p"', '"q"', '"dp"', '"dq"', '"qi"', '"k"']) {
      expect(text).not.toContain(member);
    }
    expect(text).not.toContain(sealText.trim());
    expect(text).not.toContain(ring.sealing.current.kid);
  });
});
