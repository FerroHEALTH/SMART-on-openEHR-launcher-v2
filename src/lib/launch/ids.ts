// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { z } from "zod";

// RFC 6749 Appendix A: VSCHAR = %x20-7E.
const VSCHAR = /^[\x20-\x7E]+$/;

/**
 * Parses an EHR id: `EHR.ehr_id.value` in the hyphenated hex form of a UUID.
 *
 * The openEHR ITS-REST `ehr_id` path parameter is `format: uuid`; the version and variant bits
 * are not checked, so any id a CDR issues in that form is accepted.
 */
export const ehrIdSchema = z
  .guid({ error: "must be an EHR id in the 8-4-4-4-12 hex form of a UUID" })
  .brand<"EhrId">();

/** An EHR id, made only by {@link ehrIdSchema}. */
export type EhrId = z.output<typeof ehrIdSchema>;

/**
 * Parses an episode id: the directory path of an episode folder, at most 256 printable ASCII
 * characters.
 */
export const episodeIdSchema = z
  .string()
  .regex(/^[\x20-\x7E]{1,256}$/, "must be 1 to 256 printable ASCII characters")
  .brand<"EpisodeId">();

/** An episode id, made only by {@link episodeIdSchema}. */
export type EpisodeId = z.output<typeof episodeIdSchema>;

/** Parses a practitioner id of the fixture: `[a-z0-9-]`, 1 to 64 characters. */
export const practitionerIdSchema = z
  .string()
  .regex(/^[a-z0-9-]{1,64}$/, "must be 1 to 64 characters of a-z, 0-9 and -")
  .brand<"PractitionerId">();

/** A practitioner id, made only by {@link practitionerIdSchema}. */
export type PractitionerId = z.output<typeof practitionerIdSchema>;

/** Parses a `client_id`: 1 to 256 VSCHAR characters (RFC 6749 Appendix A.1). */
export const clientIdSchema = z
  .string()
  .max(256, "must be at most 256 characters")
  .regex(VSCHAR, "must be 1 or more characters in %x20-7E (RFC 6749 Appendix A.1)")
  .brand<"ClientId">();

/** A `client_id`, made only by {@link clientIdSchema}. */
export type ClientId = z.output<typeof clientIdSchema>;

/** Parses a `client_secret`: 1 to 256 VSCHAR characters (RFC 6749 Appendix A.2). */
export const clientSecretSchema = z
  .string()
  .max(256, "must be at most 256 characters")
  .regex(VSCHAR, "must be 1 or more characters in %x20-7E (RFC 6749 Appendix A.2)")
  .brand<"ClientSecret">();

/** A `client_secret`, made only by {@link clientSecretSchema}. */
export type ClientSecret = z.output<typeof clientSecretSchema>;
