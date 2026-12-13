// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { z } from "zod";
import { type EhrId, ehrIdSchema } from "../../lib/launch/ids";
import { agePartsOn, daysBefore } from "../../lib/pickers/ehr-browse";
import type {
  EhrCheckResult,
  EhrDiscovery,
  EhrListResult,
  EhrState,
  PatientDisplay,
  PickerEhr,
} from "../../lib/pickers/types";
import { ehrAnswerSchema, ehrStatusAnswerSchema, resultSetAnswerSchema } from "../cdr/answers";
import {
  type CdrAnswer,
  type CdrClient,
  CdrError,
  malformedAnswer,
  sentenceStart,
} from "../cdr/client";
import { type Clock, systemClock } from "../clock";
import type { FixturePatient, LaunchFixture } from "../fixture/schema";

/** The most EHRs AQL discovery lists; a developer types any other `ehr_id` by hand. */
export const DISCOVERY_LIMIT = 200;

/** The population query of AQL discovery: every EHR the CDR includes in population queries. */
export const DISCOVERY_QUERY = "SELECT e/ehr_id/value, e/time_created/value FROM EHR e";

function parseAnswer<T>(
  client: CdrClient,
  answer: CdrAnswer,
  schema: z.ZodType<T>,
  request: string,
  what: string,
): T {
  if (answer.kind === "no-content") {
    throw malformedAnswer(client.name, request, what);
  }
  const parsed = schema.safeParse(answer.body);
  if (!parsed.success) {
    throw malformedAnswer(client.name, request, what, parsed.error);
  }
  return parsed.data;
}

/**
 * How the pickers read a CDR the developer named (docs/architecture.md section 3.12): no
 * EHR_STATUS, which could hold real patient data, no fixture display, and one page of AQL
 * discovery.
 */
export interface RemoteRead {
  readonly discoveryLimit: number;
}

/** The rows of one page of AQL discovery on a CDR the developer named. */
export const REMOTE_DISCOVERY_LIMIT = 50;

/** Returns the server clock's day as `YYYY-MM-DD` (UTC). */
export function serverDay(clock: Clock): string {
  return new Date(clock.now() * 1000).toISOString().slice(0, 10);
}

/**
 * Returns a patient's birth date as `YYYY-MM-DD`: the fixture's `birthDate`, or the day
 * `birthDaysAgo` days before `today`, so a newborn stays a newborn on every day.
 *
 * @throws {@link Error} for a patient with neither, which the fixture schema refuses.
 */
export function patientBirthDate(patient: FixturePatient, today: string): string {
  if (patient.birthDate !== undefined) return patient.birthDate;
  if (patient.birthDaysAgo !== undefined) return daysBefore(today, patient.birthDaysAgo);
  throw new Error(`The fixture patient ${patient.id} has no birthDate and no birthDaysAgo.`);
}

/**
 * Returns the fixture's synthetic display data of an EHR on a day, or `null` when the fixture
 * does not describe it.
 *
 * @param today - The server clock's day as `YYYY-MM-DD`.
 */
export function patientDisplayOf(
  fixture: LaunchFixture,
  ehrId: EhrId,
  today: string,
): PatientDisplay | null {
  const patient = fixture.patients.find((entry) => entry.ehrId === ehrId);
  if (patient === undefined) {
    return null;
  }
  const birthDate = patientBirthDate(patient, today);
  const deceasedDate = patient.deceasedDate ?? null;
  const age = agePartsOn(birthDate, deceasedDate ?? today);
  return {
    userId: patient.id,
    name: patient.name,
    birthDate,
    deceasedDate,
    age: age.years,
    ageMonths: age.months,
    ageDays: age.days,
    sex: patient.sex,
    note: patient.note ?? null,
  };
}

/**
 * Reads one EHR and its EHR_STATUS (ITS-REST `ehr_get_by_id`, `ehr_status_get_at_time`).
 *
 * A 404 to the EHR read is the `missing` state carrying the CDR's answer; every other failure
 * throws.
 *
 * @throws {@link CdrError} when the CDR cannot be read or answers outside ITS-REST.
 */
export async function readEhrState(
  client: CdrClient,
  ehrId: EhrId,
  remote?: RemoteRead,
): Promise<EhrState> {
  let ehr: z.output<typeof ehrAnswerSchema>;
  try {
    ehr = parseAnswer(
      client,
      await client.get(["ehr", ehrId]),
      ehrAnswerSchema,
      `GET /ehr/${ehrId}`,
      "an EHR",
    );
  } catch (error) {
    if (error instanceof CdrError && error.kind === "not-found") {
      return { kind: "missing", detail: `The CDR answered 404 Not Found to GET /ehr/${ehrId}.` };
    }
    throw error;
  }
  if (remote !== undefined) {
    // NOTE: docs/architecture.md section 3.12: a remote CDR's EHR_STATUS.subject could be real
    // patient data, so the launcher never reads EHR_STATUS there.
    return {
      kind: "present",
      isQueryable: null,
      isModifiable: null,
      timeCreated: ehr.time_created?.value ?? null,
    };
  }
  const statusRequest = `GET /ehr/${ehrId}/ehr_status`;
  const status = parseAnswer(
    client,
    await client.get(["ehr", ehrId, "ehr_status"]),
    ehrStatusAnswerSchema,
    statusRequest,
    "an EHR_STATUS",
  );
  return {
    kind: "present",
    isQueryable: status.is_queryable,
    isModifiable: status.is_modifiable,
    timeCreated: ehr.time_created?.value ?? null,
  };
}

async function discover(
  client: CdrClient,
  limit: number,
): Promise<{ ehrs: { ehrId: EhrId; timeCreated: string | null }[]; truncated: boolean }> {
  const request = "POST /query/aql";
  const resultSet = parseAnswer(
    client,
    await client.queryAql(DISCOVERY_QUERY, limit + 1),
    resultSetAnswerSchema,
    request,
    "an AQL result set",
  );
  const ehrs = resultSet.rows.map((row) => {
    const ehrId = ehrIdSchema.safeParse(row[0]);
    if (!ehrId.success) {
      throw malformedAnswer(
        client.name,
        request,
        "a result set whose first column is an ehr_id",
        ehrId.error,
      );
    }
    const timeCreated = typeof row[1] === "string" ? row[1] : null;
    return { ehrId: ehrId.data, timeCreated };
  });
  return { ehrs: ehrs.slice(0, limit), truncated: ehrs.length > limit };
}

/**
 * Lists the EHRs the picker offers, as the fixture's `cdr.ehrDiscovery` says: the fixture's
 * EHRs confirmed by the CDR, then the EHRs an AQL population query finds that the fixture does
 * not name.
 *
 * A fixture EHR the CDR does not hold stays in the list as `missing`. In `both` mode a failed
 * discovery is reported beside the fixture EHRs; any other CDR failure fails the whole list, so
 * an unreachable CDR is never shown as an empty one.
 */
export async function listEhrs(
  client: CdrClient,
  fixture: LaunchFixture,
  clock: Clock = systemClock,
  remote?: RemoteRead,
): Promise<EhrListResult> {
  const mode = fixture.cdr.ehrDiscovery;
  const today = serverDay(clock);
  try {
    const listed: PickerEhr[] =
      mode === "aql"
        ? []
        : await Promise.all(
            fixture.patients.map(async (patient) => ({
              ehrId: patient.ehrId,
              source: "fixture" as const,
              display: patientDisplayOf(fixture, patient.ehrId, today),
              state: await readEhrState(client, patient.ehrId, remote),
            })),
          );
    if (mode === "fixture") {
      return { ok: true, ehrs: listed, discovery: { mode } };
    }
    let found: Awaited<ReturnType<typeof discover>>;
    const limit = remote?.discoveryLimit ?? DISCOVERY_LIMIT;
    try {
      found = await discover(client, limit);
    } catch (error) {
      if (mode === "both" && error instanceof CdrError) {
        const discovery: EhrDiscovery = {
          mode,
          outcome: { ok: false, problem: error.toProblem() },
        };
        return { ok: true, ehrs: listed, discovery };
      }
      throw error;
    }
    const known = new Set<string>(listed.map((ehr) => ehr.ehrId));
    const added: PickerEhr[] = found.ehrs
      .filter((ehr) => !known.has(ehr.ehrId))
      .map((ehr) => ({
        ehrId: ehr.ehrId,
        source: "aql",
        display: patientDisplayOf(fixture, ehr.ehrId, today),
        // NOTE: RM EHR IM §4.8.5: a population query only includes EHRs whose is_queryable is true.
        state: {
          kind: "present",
          isQueryable: true,
          isModifiable: null,
          timeCreated: ehr.timeCreated,
        },
      }));
    return {
      ok: true,
      ehrs: [...listed, ...added],
      discovery: {
        mode,
        outcome: { ok: true, found: found.ehrs.length, limit, truncated: found.truncated },
      },
    };
  } catch (error) {
    if (error instanceof CdrError) {
      return { ok: false, problem: error.toProblem() };
    }
    throw error;
  }
}

/**
 * Reads the EHRs the launch options name, in their order, each with its state on the CDR and
 * the fixture's display data. A named EHR the CDR does not hold stays in the list as `missing`;
 * any other CDR failure fails the whole list.
 */
export async function readNamedEhrs(
  client: CdrClient,
  fixture: LaunchFixture,
  ehrIds: readonly EhrId[],
  clock: Clock = systemClock,
  remote?: RemoteRead,
): Promise<EhrListResult> {
  const today = serverDay(clock);
  try {
    const ehrs = await Promise.all(
      ehrIds.map(async (ehrId) => ({
        ehrId,
        source: "named" as const,
        display: patientDisplayOf(fixture, ehrId, today),
        state: await readEhrState(client, ehrId, remote),
      })),
    );
    return { ok: true, ehrs, discovery: { mode: "fixture" } };
  } catch (error) {
    if (error instanceof CdrError) {
      return { ok: false, problem: error.toProblem() };
    }
    throw error;
  }
}

/**
 * Checks an `ehr_id` typed by hand against the CDR: it is accepted only when the CDR holds it.
 */
export async function checkEhr(
  client: CdrClient,
  fixture: LaunchFixture,
  ehrId: EhrId,
  clock: Clock = systemClock,
  remote?: RemoteRead,
): Promise<EhrCheckResult> {
  try {
    const state = await readEhrState(client, ehrId, remote);
    if (state.kind === "missing") {
      return {
        ok: false,
        problem: {
          kind: "not-found",
          message: `${sentenceStart(client.name)} holds no EHR with ehr_id ${ehrId}. Check the id, or pick an EHR from the list.`,
        },
      };
    }
    return {
      ok: true,
      ehr: {
        ehrId,
        source: "typed",
        display: patientDisplayOf(fixture, ehrId, serverDay(clock)),
        state,
      },
    };
  } catch (error) {
    if (error instanceof CdrError) {
      return { ok: false, problem: error.toProblem() };
    }
    throw error;
  }
}
