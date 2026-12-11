// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { z } from "zod";
import { ehrIdSchema, episodeIdSchema, practitionerIdSchema } from "../../lib/launch/ids";
import { folderPathSchema, folderPathSegments } from "../../lib/pickers/folder-path";

// One line of display text: no control characters, so a value cannot break a layout or a log.
const displayText = (max: number) =>
  z
    .string()
    .min(1, "must not be empty")
    .max(max, `must be at most ${max} characters`)
    .regex(/^[^\p{Cc}]+$/u, "must be one line of text with no control characters");

const userId = z
  .string()
  .regex(/^[a-z0-9-]{1,64}$/, "must be 1 to 64 characters of a-z, 0-9 and -");

const nameSchema = z.strictObject({
  given: z.array(displayText(100)).min(1, "must hold at least one given name"),
  family: displayText(100),
});

// A newborn's name may have no given name yet, so a patient's `given` may be empty.
const patientNameSchema = z.strictObject({
  prefix: displayText(50).optional(),
  given: z.array(displayText(100)),
  family: displayText(100),
});

/** The uses of a patient's other name, as FHIR R5 `HumanName.use` (NameUse) names them. */
export const NAME_USES = ["usual", "official", "temp", "nickname", "anonymous", "old", "maiden"];

const otherNameSchema = z.strictObject({
  use: z.enum(NAME_USES),
  given: z.array(displayText(100)).optional(),
  family: displayText(100),
});

const dateSchema = z.iso.date({ error: "must be a date in the form YYYY-MM-DD" });

/** The most days a birth date may count back from today: 150 years. */
export const MAX_BIRTH_DAYS_AGO = 54_787;

// A BCP 47 language tag in its common shape; Intl.getCanonicalLocales then checks the subtags.
const languageSchema = z
  .string()
  .regex(/^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/, {
    error: "must be a BCP 47 language tag, such as nl or pl",
    abort: true,
  })
  .refine(
    (tag) => {
      try {
        return Intl.getCanonicalLocales(tag).length === 1;
      } catch {
        // NOTE: ECMA-402 §9.2.1: getCanonicalLocales throws a RangeError for a malformed tag.
        return false;
      }
    },
    { error: "must be a BCP 47 language tag, such as nl or pl" },
  );

const tagSchema = z
  .string()
  .regex(/^[a-z0-9-]{1,32}$/, "must be 1 to 32 characters of a-z, 0-9 and -");

const patientSchema = z.strictObject({
  ehrId: ehrIdSchema,
  id: userId,
  name: patientNameSchema,
  otherNames: z.array(otherNameSchema).optional(),
  identifier: z.strictObject({ system: displayText(200), value: displayText(100) }).optional(),
  birthDate: dateSchema.optional(),
  birthDaysAgo: z
    .int({ error: `must be a whole number of days from 0 to ${MAX_BIRTH_DAYS_AGO}` })
    .min(0, `must be a whole number of days from 0 to ${MAX_BIRTH_DAYS_AGO}`)
    .max(MAX_BIRTH_DAYS_AGO, `must be a whole number of days from 0 to ${MAX_BIRTH_DAYS_AGO}`)
    .optional(),
  deceasedDate: dateSchema.optional(),
  sex: z.enum(["female", "male", "other", "unknown"]),
  language: languageSchema.optional(),
  tags: z.array(tagSchema).optional(),
  note: displayText(200).optional(),
});

const practitionerSchema = z.strictObject({
  id: practitionerIdSchema,
  name: nameSchema,
  role: displayText(100),
});

const episodeSchema = z.strictObject({
  ehrId: ehrIdSchema,
  episodeId: episodeIdSchema,
  label: displayText(200),
  period: z.strictObject({ start: dateSchema, end: dateSchema.optional() }).optional(),
});

type PatientInput = z.output<typeof patientSchema>;

function checkPatientDates(
  patient: PatientInput,
  path: (string | number)[],
  ctx: z.RefinementCtx,
): void {
  const { birthDate, birthDaysAgo, deceasedDate } = patient;
  if ((birthDate === undefined) === (birthDaysAgo === undefined)) {
    ctx.addIssue({
      code: "custom",
      path,
      message:
        "must give exactly one of birthDate (a fixed day) and birthDaysAgo (days before today)",
    });
  }
  if (deceasedDate === undefined) return;
  if (birthDaysAgo !== undefined) {
    ctx.addIssue({
      code: "custom",
      path: [...path, "deceasedDate"],
      message: "needs a fixed birthDate: a birth date counted back from today moves past it",
    });
  } else if (birthDate !== undefined && deceasedDate < birthDate) {
    ctx.addIssue({
      code: "custom",
      path: [...path, "deceasedDate"],
      message: `must be on or after the birthDate ${birthDate}`,
    });
  }
}

/**
 * Parses a launch fixture: the synthetic display data, practitioners and episode labels of one
 * CDR.
 *
 * Besides the field rules it refuses a repeated `ehrId`, a user `id` that a patient and a
 * practitioner share (OpenID Connect Core 1.0 §2: `sub` is "locally unique"), a patient with
 * both or neither of `birthDate` and `birthDaysAgo`, a `deceasedDate` before the birth date or
 * beside `birthDaysAgo`, a repeated tag, a repeated episode, and an `episodeId` that is not a
 * direct sub-folder of `cdr.episodesPath`. No specification governs the format: our own design.
 */
export const launchFixtureSchema = z
  .strictObject({
    $schema: z.string().optional(),
    version: z.literal(1, { error: "must be 1" }),
    synthetic: z.literal(true, {
      error: "must be true: a fixture holds invented display data only",
    }),
    description: displayText(500),
    cdr: z.strictObject({
      ehrDiscovery: z.enum(["fixture", "aql", "both"]),
      episodesPath: folderPathSchema.default("episodes"),
    }),
    patients: z.array(patientSchema),
    practitioners: z.array(practitionerSchema).min(1, "must list at least one practitioner"),
    episodes: z.array(episodeSchema).default([]),
  })
  .superRefine((fixture, ctx) => {
    const ehrIds = new Set<string>();
    fixture.patients.forEach((patient, index) => {
      if (ehrIds.has(patient.ehrId)) {
        ctx.addIssue({
          code: "custom",
          path: ["patients", index, "ehrId"],
          message: `repeats the ehrId ${patient.ehrId}`,
        });
      }
      ehrIds.add(patient.ehrId);
      checkPatientDates(patient, ["patients", index], ctx);
      const tags = patient.tags ?? [];
      tags.forEach((tag, tagIndex) => {
        if (tags.indexOf(tag) !== tagIndex) {
          ctx.addIssue({
            code: "custom",
            path: ["patients", index, "tags", tagIndex],
            message: `repeats the tag ${tag}`,
          });
        }
      });
    });
    const userIds = new Set<string>();
    const users = [
      ...fixture.patients.map((patient, index) => ({ id: patient.id, path: ["patients", index] })),
      ...fixture.practitioners.map((p, index) => ({ id: p.id, path: ["practitioners", index] })),
    ];
    for (const user of users) {
      if (userIds.has(user.id)) {
        ctx.addIssue({
          code: "custom",
          path: [...user.path, "id"],
          message: `repeats the user id ${user.id}: ids are unique across patients and practitioners`,
        });
      }
      userIds.add(user.id);
    }
    const depth = folderPathSegments(fixture.cdr.episodesPath).length + 1;
    const episodes = new Set<string>();
    fixture.episodes.forEach((episode, index) => {
      const key = `${episode.ehrId} ${episode.episodeId}`;
      if (episodes.has(key)) {
        ctx.addIssue({
          code: "custom",
          path: ["episodes", index],
          message: `repeats the episode ${episode.episodeId} of EHR ${episode.ehrId}`,
        });
      }
      episodes.add(key);
      const segments = folderPathSegments(episode.episodeId);
      const inEpisodesFolder =
        folderPathSchema.safeParse(episode.episodeId).success &&
        episode.episodeId.startsWith(`${fixture.cdr.episodesPath}/`) &&
        segments.length === depth;
      if (!inEpisodesFolder) {
        ctx.addIssue({
          code: "custom",
          path: ["episodes", index, "episodeId"],
          message: `must be a sub-folder of the episodes path, such as ${fixture.cdr.episodesPath}/episode-1`,
        });
      }
    });
  });

/** A parsed launch fixture. */
export type LaunchFixture = z.output<typeof launchFixtureSchema>;

/** One patient of a parsed launch fixture. */
export type FixturePatient = LaunchFixture["patients"][number];

/** Describes the problems of a refused fixture, each with its JSON path. */
export function describeFixtureIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => `${issue.path.length > 0 ? issue.path.join(".") : "(root)"}: ${issue.message}`)
    .join("; ");
}
