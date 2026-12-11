// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import { type CdrProblem, formatPersonName } from "../../lib/pickers/types";
import type { StepDirectory } from "../authorize/steps/directory";
import { type CdrClient, CdrError, createCdrClient, type Fetch } from "../cdr/client";
import type { CdrConfig } from "../cdr/config";
import { transportFetch } from "../cdr/fetch";
import type { Clock } from "../clock";
import type { LaunchFixture } from "../fixture/schema";
import { checkEhr, listEhrs, REMOTE_DISCOVERY_LIMIT, type RemoteRead, readNamedEhrs } from "./ehrs";
import { checkEpisode, listEpisodes } from "./episodes";

/** The most octets a picker reads of one remote CDR answer (SSRF R13). */
export const REMOTE_PICKER_MAX_BYTES = 1_048_576;

const REMOTE_READ: RemoteRead = { discoveryLimit: REMOTE_DISCOVERY_LIMIT };

/**
 * Returns the fixture a CDR the developer named is read with: the instance's practitioners and
 * episodes path, no patients and no episode labels, because the fixture describes the configured
 * CDR only (docs/architecture.md section 3.12).
 */
export function remoteFixture(fixture: LaunchFixture): LaunchFixture {
  return { ...fixture, patients: [], episodes: [], cdr: { ...fixture.cdr, ehrDiscovery: "aql" } };
}

function refusingRedirects(fetchFn: Fetch, host: string): Fetch {
  return async (input, init) => {
    const response = await fetchFn(input, init);
    if (response.status < 300 || response.status >= 400) return response;
    const location = response.headers.get("location");
    const target =
      location !== null && URL.canParse(location, input)
        ? new URL(location, input).origin
        : "an unnamed location";
    // NOTE: docs/architecture.md section 3.12, SSRF R11: the pickers refuse a 3xx and name its origin.
    throw new CdrError(
      "unexpected-status",
      `The CDR at ${host} answered ${response.status}, a redirect to ${target}, which the launcher does not follow (SSRF R11).`,
      { status: response.status },
    );
  };
}

/**
 * Returns a client for a CDR the developer named: the guarded agent and time limits of its
 * configuration, answers capped at {@link REMOTE_PICKER_MAX_BYTES} and no redirect followed.
 */
export function remoteCdrClient(cdr: CdrConfig): CdrClient {
  const host = new URL(cdr.baseUrl).host;
  return createCdrClient(
    cdr,
    refusingRedirects(transportFetch(cdr, undefined, REMOTE_PICKER_MAX_BYTES), host),
  );
}

/**
 * Names a remote CDR in a picker problem: the client's messages name the configured CDR and its
 * variables, which mean nothing for a CDR the developer named.
 */
export function remoteProblem(problem: CdrProblem, cdr: CdrConfig): CdrProblem {
  const host = new URL(cdr.baseUrl).host;
  const message = problem.message
    .replaceAll("The configured CDR", `The CDR at ${host}`)
    .replaceAll("the configured CDR", `the CDR at ${host}`)
    .replace(
      /Check that the CDR is running and that CDR_BASE_URL names it\./,
      "Check that the CDR is running and that the base URL in the launch form names it.",
    );
  return { kind: problem.kind, message };
}

function relabel<T extends { ok: boolean; problem?: CdrProblem }>(result: T, cdr: CdrConfig): T {
  return result.ok || result.problem === undefined
    ? result
    : { ...result, problem: remoteProblem(result.problem, cdr) };
}

/**
 * Returns the directory the step pages use for a launch against a CDR the developer named: the
 * fixture's practitioners, no fixture patients, and EHRs and episodes read from that CDR without
 * EHR_STATUS (docs/architecture.md section 3.12).
 */
export function remoteStepDirectory(
  cdr: CdrConfig,
  fixture: () => Promise<LaunchFixture>,
  clock: Clock,
): StepDirectory {
  const client = remoteCdrClient(cdr);
  const remote = async () => remoteFixture(await fixture());
  return {
    practitioners: async () =>
      (await fixture()).practitioners.map((practitioner) => ({
        value: practitioner.id,
        label: formatPersonName(practitioner.name),
        detail: practitioner.role,
      })),
    patients: async () => [],
    ehrs: async (named) =>
      relabel(
        named.length === 0
          ? await listEhrs(client, await remote(), clock, REMOTE_READ)
          : await readNamedEhrs(client, await remote(), named, clock, REMOTE_READ),
        cdr,
      ),
    checkEhr: async (ehrId) =>
      relabel(await checkEhr(client, await remote(), ehrId, clock, REMOTE_READ), cdr),
    episodes: async (ehrId) =>
      relabel(await listEpisodes(client, await remote(), ehrId, REMOTE_READ), cdr),
    checkEpisode: async (ehrId, episodeId) =>
      relabel(await checkEpisode(client, ehrId, episodeId, REMOTE_READ), cdr),
  };
}
