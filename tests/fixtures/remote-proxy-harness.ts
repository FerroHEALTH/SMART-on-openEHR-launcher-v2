// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { AddressInfo } from "node:net";
import { fixedClock } from "../../src/server/clock";
import { seal } from "../../src/server/jose/seal";
import type { RemoteContext } from "../../src/server/remote-cdr/context";
import { openCredential, sealTokenCredential } from "../../src/server/remote-cdr/credential";
import type { RemoteNetwork } from "../../src/server/remote-cdr/network";
import type { RemoteCdrUrl } from "../../src/server/remote-cdr/url";
import { STUB_HOST, testTlsIdentity } from "./https-stub";
import { ehrLaunchInput } from "./launch-options";
import {
  createProxyHarness,
  PROXY_ORIGIN,
  PROXY_T0,
  type ProxyHarness,
  STUB_BASE_PATH,
} from "./proxy-harness";
import { checkedCdr, remoteContext, remoteKeys, remoteUrl, stubNetwork } from "./remote-cdr";
import { basicAuthorization, createStubCdr, type StubCdr } from "./stub-cdr";
import { createStubCdrServer } from "./stub-cdr-http";

/** The login a developer enters for the remote stub CDR; synthetic. */
export const REMOTE_USER = "remote-demo";
export const REMOTE_PASSWORD = "remote-stub-password-7Hq";

/** The token family the harness's tokens and their credential claim belong to. */
export const REMOTE_FAMILY = "fam-remote-harness";

/** A stub CDR the developer names over https, and a launch issuer whose options name it. */
export interface RemoteProxyHarness {
  readonly base: ProxyHarness;
  readonly remoteStub: StubCdr;
  readonly remoteBase: RemoteCdrUrl;
  readonly code: string;
  /** The sealed descriptor of the check the launch options name. */
  readonly descriptor: string;
  readonly issuer: string;
  /** The credential as the token claim carries it: re-sealed for {@link REMOTE_FAMILY} (S1). */
  readonly sealedCredential: string;
  /** The credential as the browser's cookie carries it. */
  readonly cookieCredential: string;
  readonly remote: RemoteContext;
  /** Signs an access token of the launch issuer that carries the sealed credential. */
  token(claims?: Record<string, unknown>): Promise<string>;
  /** Calls the proxy under the launch issuer, with `remote` unless `overrides` replace it. */
  call(
    method: string,
    path: string,
    init?: { token?: string | null; body?: string; headers?: Record<string, string> },
    overrides?: { readonly remote: RemoteContext | undefined },
  ): Promise<Response>;
  close(): Promise<void>;
}

/** Starts the configured stub, a remote stub over https and a remote launch aimed at it. */
export async function createRemoteProxyHarness(
  options: { requestsPerMinute?: number; network?: (cert: string) => RemoteNetwork } = {},
): Promise<RemoteProxyHarness> {
  const base = await createProxyHarness();
  const identity = testTlsIdentity();
  const remoteStub = createStubCdr(
    basicAuthorization(REMOTE_USER, REMOTE_PASSWORD),
    STUB_BASE_PATH,
  );
  const server = createStubCdrServer(remoteStub, STUB_BASE_PATH, () => false, identity);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const remoteBase = remoteUrl(`https://${STUB_HOST}:${port}${STUB_BASE_PATH}`, [port]);
  const clock = fixedClock(PROXY_T0);
  const keys = await remoteKeys();
  const sealing = base.sealing;
  const checked = await checkedCdr(
    { sealing, credential: keys.credential },
    remoteBase,
    { kind: "basic", username: REMOTE_USER, password: REMOTE_PASSWORD },
    clock,
  );
  const opt = {
    ...ehrLaunchInput(),
    cdr: { kind: "remote", auth: "basic", descriptor: checked.descriptor },
  };
  const code = await seal(
    sealing,
    { typ: "sim+jwe", claims: { opt }, lifetimeSeconds: 86_400 },
    clock,
  );
  const issuer = `${PROXY_ORIGIN}/sim/${code}`;
  const remote = remoteContext(keys.credential, clock, {
    network: (options.network ?? stubNetwork)(identity.cert),
    ...(options.requestsPerMinute === undefined
      ? {}
      : { requestsPerMinute: options.requestsPerMinute }),
  });
  const cookieCredential = checked.sealedCredential ?? "";
  const opened = await openCredential(keys.credential, cookieCredential, clock);
  if (!opened.ok) throw new Error(opened.error);
  const sealedCredential = await sealTokenCredential(
    keys.credential,
    opened.value,
    REMOTE_FAMILY,
    clock,
  );
  const token = (claims: Record<string, unknown> = {}) =>
    base.token({
      iss: issuer,
      aud: `${issuer}/openehr/rest/v1`,
      cdr: sealedCredential,
      fam: REMOTE_FAMILY,
      ...claims,
    });
  return {
    base,
    remoteStub,
    remoteBase,
    code,
    descriptor: checked.descriptor,
    issuer,
    sealedCredential,
    cookieCredential,
    remote,
    token,
    async call(method, path, init = {}, overrides = { remote }) {
      return base.call(
        method,
        path,
        {
          token: init.token === undefined ? await token() : init.token,
          prefix: `/sim/${code}/openehr/rest/v1`,
          issuerPath: { kind: "sim", code },
          ...(init.body === undefined ? {} : { body: init.body }),
          ...(init.headers === undefined ? {} : { headers: init.headers }),
        },
        { remote: overrides.remote },
      );
    },
    async close() {
      remote.agent.destroy();
      await base.close();
      await new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      });
    },
  };
}
