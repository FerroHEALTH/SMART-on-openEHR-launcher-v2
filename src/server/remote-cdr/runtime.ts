// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import { readFile } from "node:fs/promises";
import type { Agent } from "node:https";
import { getCdrConfig } from "../cdr/runtime";
import { systemClock } from "../clock";
import { getLauncherOrigin } from "../config/runtime";
import { serverLog } from "../log/logger";
import { loadRemoteCdrConfig, type RemoteCdrConfig } from "./config";
import type { RemoteContext } from "./context";
import {
  createRemoteAgent,
  createSocketBudget,
  publicNetwork,
  type RemoteNetwork,
  type SocketBudget,
} from "./network";
import {
  type AddressLimiter,
  createAddressLimiter,
  createRateLimiter,
  proxyClientLimit,
  type RateLimiter,
} from "./rate-limit";
import { browserRequest } from "./request";
import type { UrlPolicy } from "./url";

let config: Promise<RemoteCdrConfig> | undefined;
let agent: Promise<Agent> | undefined;
let checkLimiter: Promise<AddressLimiter> | undefined;
let proxyLimiter: Promise<RateLimiter> | undefined;
let pickerLimiter: Promise<AddressLimiter> | undefined;
let proxyClientLimiter: Promise<AddressLimiter> | undefined;
const budget = createSocketBudget();

/**
 * Returns the `REMOTE_CDR_*` configuration, loaded from the environment on the first call; the
 * startup check refuses a bad one before the server serves a request.
 *
 * @throws {@link ConfigError} `invalid-remote-cdr` when the configuration is refused.
 */
export function getRemoteCdrConfig(): Promise<RemoteCdrConfig> {
  config ??= loadRemoteCdrConfig(process.env, (path) => readFile(path, "utf8"));
  return config;
}

/**
 * The key under which an end-to-end run installs a network of its own (a stub CDR on a loopback
 * address with a test CA) before the server module loads, through `node --import`. Only code
 * already running inside the process can set it; no request, file or variable can.
 */
export const TEST_NETWORK_KEY = Symbol.for("smart-on-openehr-launcher.remote-cdr.test-network");

function isNetwork(value: unknown): value is RemoteNetwork {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof Reflect.get(value, "resolve") === "function" &&
    typeof Reflect.get(value, "addressAllowed") === "function" &&
    Array.isArray(Reflect.get(value, "ca"))
  );
}

/** Returns the guarded agent every remote CDR connection goes through (SSRF R8 to R10, R15). */
export function getRemoteAgent(): Promise<Agent> {
  agent ??= getRemoteCdrConfig().then((loaded) => {
    const installed: unknown = Reflect.get(globalThis, TEST_NETWORK_KEY);
    if (installed !== undefined && !isNetwork(installed)) {
      throw new Error("the installed remote CDR test network is malformed");
    }
    // NOTE: no specification governs this: our own design; an end-to-end run swaps the network so
    // a stub CDR on loopback can pass, and says so in the log.
    if (installed !== undefined) serverLog.log({ event: "remote-cdr.test-network" });
    return createRemoteAgent(installed ?? publicNetwork(loaded.denyCidrs));
  });
  return agent;
}

/** Returns the URL rules of the running server: its own hosts, the allowlist and the ports. */
export async function getUrlPolicy(): Promise<UrlPolicy> {
  const [remote, cdr] = await Promise.all([getRemoteCdrConfig(), getCdrConfig()]);
  const hosts = [
    getLauncherOrigin(),
    cdr.baseUrl,
    ...(cdr.publicBaseUrl === null ? [] : [cdr.publicBaseUrl]),
  ];
  return {
    ownHosts: hosts.map((url) => new URL(url).hostname.toLowerCase()),
    allowHosts: remote.allowHosts,
    allowedPorts: remote.allowedPorts,
  };
}

/** Returns the limiter of compatibility checks per client address (SSRF R15). */
export function getCheckLimiter(): Promise<AddressLimiter> {
  checkLimiter ??= getRemoteCdrConfig().then((loaded) =>
    createAddressLimiter(loaded.checksPerMinute, systemClock),
  );
  return checkLimiter;
}

/** Returns the limiter of proxy calls per remote CDR origin (SSRF R15, #171). */
export function getProxyLimiter(): Promise<RateLimiter> {
  proxyLimiter ??= getRemoteCdrConfig().then((loaded) =>
    createRateLimiter(loaded.requestsPerMinute, systemClock),
  );
  return proxyLimiter;
}

/** Returns the limiter of picker reads of a remote CDR per client address (SSRF R15, S3). */
export function getPickerLimiter(): Promise<AddressLimiter> {
  pickerLimiter ??= getRemoteCdrConfig().then((loaded) =>
    createAddressLimiter(loaded.requestsPerMinute, systemClock),
  );
  return pickerLimiter;
}

/**
 * Returns what the authorization server and the proxy need for a CDR the developer named, or
 * `undefined` when `REMOTE_CDR_MODE` is `off`, so every remote launch is refused (SSRF R1).
 */
export async function getRemoteContext(): Promise<RemoteContext | undefined> {
  const remote = await getRemoteCdrConfig();
  if (remote.mode === "off") return undefined;
  return {
    mode: remote.mode,
    credentialKeys: remote.credentialKeys,
    agent: await getRemoteAgent(),
    maxResponseBytes: remote.maxResponseBytes,
    limiter: await getProxyLimiter(),
    clientLimiter: await getProxyClientLimiter(),
    budget,
    client: (await browserRequest()).clientAddress,
  };
}

/** Returns the limiter of one client's proxy calls per remote CDR origin (#171, B1). */
function getProxyClientLimiter(): Promise<AddressLimiter> {
  proxyClientLimiter ??= getRemoteCdrConfig().then((loaded) =>
    createAddressLimiter(proxyClientLimit(loaded.requestsPerMinute), systemClock),
  );
  return proxyClientLimiter;
}

/** Returns the shares of the remote CDR connections, one budget per process (#171). */
export function getSocketBudget(): SocketBudget {
  return budget;
}
