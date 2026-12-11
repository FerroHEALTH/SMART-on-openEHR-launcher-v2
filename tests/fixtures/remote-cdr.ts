// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { Agent } from "node:https";
import type { Clock } from "../../src/server/clock";
import type { SealingKeys } from "../../src/server/keys/key-ring";
import { importSealingKey } from "../../src/server/keys/sealing-key";
import type { RemoteContext } from "../../src/server/remote-cdr/context";
import type { RemoteAuthKind, RemoteCredential } from "../../src/server/remote-cdr/credential";
import { fingerprint, sealCredential } from "../../src/server/remote-cdr/credential";
import { type CdrDescriptor, sealDescriptor } from "../../src/server/remote-cdr/descriptor";
import { createRemoteAgent, type RemoteNetwork } from "../../src/server/remote-cdr/network";
import { createRateLimiter } from "../../src/server/remote-cdr/rate-limit";
import { parseRemoteCdrUrl, type RemoteCdrUrl } from "../../src/server/remote-cdr/url";
import { testSealText } from "./test-keys";

/** Parses a test base URL with the default rules and the ports a stub listens on. */
export function remoteUrl(input: string, ports: readonly number[] = [443]): RemoteCdrUrl {
  const parsed = parseRemoteCdrUrl(input, {
    ownHosts: [],
    allowHosts: undefined,
    allowedPorts: new Set([443, ...ports]),
  });
  if (!parsed.ok) throw new Error(parsed.error.description);
  return parsed.value;
}

/** Generates a throwaway remote CDR key pair: the launcher's sealing key and the R3 key. */
export async function remoteKeys(): Promise<{ sealing: SealingKeys; credential: SealingKeys }> {
  return {
    sealing: { current: await importSealingKey(testSealText(), "sealing") },
    credential: { current: await importSealingKey(testSealText(), "remote") },
  };
}

/** A network that reaches a stub on loopback under any name and trusts its certificate only. */
export function stubNetwork(cert: string): RemoteNetwork {
  return {
    resolve: async () => [{ address: "127.0.0.1", family: 4 }],
    addressAllowed: () => true,
    ca: [cert],
  };
}

/** Builds a remote context for a test, with a stub network or a never-connecting agent. */
export function remoteContext(
  credentialKeys: SealingKeys | undefined,
  clock: Clock,
  options: {
    mode?: RemoteContext["mode"];
    network?: RemoteNetwork;
    requestsPerMinute?: number;
    maxResponseBytes?: number;
  } = {},
): RemoteContext {
  return {
    mode: options.mode ?? "session",
    credentialKeys,
    agent: options.network === undefined ? new Agent() : createRemoteAgent(options.network),
    maxResponseBytes: options.maxResponseBytes ?? 1_048_576,
    limiter: createRateLimiter(options.requestsPerMinute ?? 300, clock),
  };
}

/** Seals a descriptor and, for a login, its credential, as a passed check does. */
export async function checkedCdr(
  keys: { sealing: SealingKeys; credential: SealingKeys },
  url: RemoteCdrUrl,
  credential: RemoteCredential,
  clock: Clock,
): Promise<{ descriptor: string; sealedCredential: string | undefined; auth: RemoteAuthKind }> {
  const auth = credential.kind;
  const descriptor: CdrDescriptor = {
    url,
    version: "1.1.0",
    auth,
    fp: auth === "none" ? undefined : fingerprint(keys.credential, url, credential),
  };
  return {
    descriptor: await sealDescriptor(keys.sealing, descriptor, clock),
    sealedCredential:
      auth === "none" ? undefined : await sealCredential(keys.credential, url, credential, clock),
    auth,
  };
}
