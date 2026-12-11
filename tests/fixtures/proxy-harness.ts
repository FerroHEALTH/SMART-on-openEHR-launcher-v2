// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { AddressInfo } from "node:net";
import { type CdrConfig, CdrCredential } from "../../src/server/cdr/config";
import { fixedClock } from "../../src/server/clock";
import type { IssuerPath } from "../../src/server/discovery/handler";
import type { SignedClaims } from "../../src/server/jose/jwt";
import { signJwt } from "../../src/server/jose/jwt";
import type { SealingKeys, SigningKeys } from "../../src/server/keys/key-ring";
import { importSealingKey } from "../../src/server/keys/sealing-key";
import { generateSigningKey } from "../../src/server/keys/signing-key";
import { type ProxyContext, serveProxy } from "../../src/server/proxy/proxy";
import { SpentIdStore } from "../../src/server/spent-ids";
import { testOrigin } from "./origin";
import { testPeople } from "./people";
import {
  basicAuthorization,
  createStubCdr,
  STUB_CDR_PASSWORD,
  STUB_CDR_USERNAME,
  type StubCdr,
} from "./stub-cdr";
import { createStubCdrServer } from "./stub-cdr-http";
import { testSealText } from "./test-keys";

/** The time every proxy test runs at. */
export const PROXY_T0 = 1_797_000_000;

/** The launcher origin and plain issuer of the proxy tests. */
export const PROXY_ORIGIN = "https://launch.example.test";

/** The proxy base under the plain issuer. */
export const PROXY_BASE = `${PROXY_ORIGIN}/openehr/rest/v1`;

/** The path of the stub's ITS-REST root on its own server. */
export const STUB_BASE_PATH = "/rest/openehr/v1";

/** The Basic credential the proxy sends to the stub, which no answer may carry. */
export const CDR_AUTHORIZATION = basicAuthorization(STUB_CDR_USERNAME, STUB_CDR_PASSWORD);

/** A running stub CDR and a proxy context aimed at it. */
export interface ProxyHarness {
  readonly stub: StubCdr;
  /** `CDR_BASE_URL` of the stub. */
  readonly cdrBase: string;
  readonly signing: SigningKeys;
  readonly sealing: SealingKeys;
  context(overrides?: Partial<ProxyContext>, cdr?: Partial<CdrConfig>): ProxyContext;
  /** Signs an access token for the plain issuer; `claims` replace the defaults one by one. */
  token(claims?: SignedClaims, keys?: SigningKeys, typ?: "at+jwt" | "JWT"): Promise<string>;
  /** Sends a request to the proxy, with the token as a Bearer header unless `token` is `null`. */
  call(
    method: string,
    path: string,
    init?: {
      readonly token?: string | null;
      readonly headers?: Readonly<Record<string, string>>;
      readonly body?: string;
      readonly issuerPath?: IssuerPath;
      readonly prefix?: string;
    },
    overrides?: Partial<ProxyContext>,
    cdr?: Partial<CdrConfig>,
  ): Promise<Response>;
  close(): Promise<void>;
}

/** The claims of a practitioner's token with every composition scope, before any override. */
export const DEFAULT_CLAIMS = {
  iss: PROXY_ORIGIN,
  sub: "practitioner-01",
  aud: PROXY_BASE,
  client_id: "my-app",
  scope: "user/composition-*.cruds",
  jti: "test-jti",
} as const;

/** Starts the stub CDR on a free local port; `locationBase` as {@link createStubCdr} takes it. */
export async function createProxyHarness(locationBase?: string): Promise<ProxyHarness> {
  const stub = createStubCdr(CDR_AUTHORIZATION, locationBase ?? STUB_BASE_PATH);
  const server = createStubCdrServer(stub, STUB_BASE_PATH);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const cdrBase = `http://127.0.0.1:${port}${STUB_BASE_PATH}`;
  const signing: SigningKeys = { current: await generateSigningKey() };
  const sealing: SealingKeys = { current: await importSealingKey(testSealText(), "current") };
  const context = (overrides: Partial<ProxyContext> = {}, cdr: Partial<CdrConfig> = {}) => ({
    origin: testOrigin(PROXY_ORIGIN),
    sealing,
    signing,
    clock: fixedClock(PROXY_T0),
    features: new Set<never>(),
    people: testPeople,
    spent: new SpentIdStore(),
    cdr: {
      baseUrl: cdrBase,
      credential: new CdrCredential(CDR_AUTHORIZATION, "CDR_PASSWORD_FILE"),
      requestTimeoutMs: 1000,
      connectTimeoutMs: 1000,
      publicBaseUrl: null,
      maxResponseBytes: 65_536,
      maxRequestBytes: 65_536,
      adl2Templates: true,
      storedQueries: true,
      ...cdr,
    },
    ...overrides,
  });
  const token = (claims: SignedClaims = {}, keys = signing, typ: "at+jwt" | "JWT" = "at+jwt") =>
    signJwt(
      keys,
      { typ, claims: { ...DEFAULT_CLAIMS, ...claims }, lifetimeSeconds: 3600 },
      fixedClock(PROXY_T0),
    );
  return {
    stub,
    cdrBase,
    signing,
    sealing,
    context,
    token,
    async call(method, path, init = {}, overrides = {}, cdr = {}) {
      const bearer = init.token === undefined ? await token() : init.token;
      const headers = new Headers(init.headers);
      if (bearer !== null) headers.set("authorization", `Bearer ${bearer}`);
      const request = new Request(`${PROXY_ORIGIN}${init.prefix ?? "/openehr/rest/v1"}${path}`, {
        method,
        headers,
        ...(init.body === undefined ? {} : { body: init.body }),
      });
      return serveProxy(request, init.issuerPath ?? { kind: "plain" }, context(overrides, cdr));
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
