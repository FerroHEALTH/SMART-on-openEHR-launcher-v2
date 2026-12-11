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

const dateSchema = z.iso.date({ error: "must be a date in the form YYYY-MM-DD" });

const patientSchema = z.strictObject({
  ehrId: ehrIdSchema,
  id: userId,
  name: nameSchema,
  birthDate: dateSchema,
  sex: z.enum(["female", "male", "other", "unknown"]),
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

/**
 * Parses a launch fixture: the synthetic display data, practitioners and episode labels of one
 * CDR.
 *
 * Besides the field rules it refuses a repeated `ehrId`, a user `id` that a patient and a
 * practitioner share (OpenID Connect Core 1.0 §2: `sub` is "locally unique"), a repeated
 * episode, and an `episodeId` that is not a direct sub-folder of `cdr.episodesPath`. No
 * specification governs the format: our own design.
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

/** Describes the problems of a refused fixture, each with its JSON path. */
export function describeFixtureIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => `${issue.path.length > 0 ? issue.path.join(".") : "(root)"}: ${issue.message}`)
    .join("; ");
}
