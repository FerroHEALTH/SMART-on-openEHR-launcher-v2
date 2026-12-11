// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { z } from "zod";

/**
 * Parses a directory path: slash-separated `FOLDER` names below the directory root, as the
 * ITS-REST `path` query parameter defines it (`directory_get_at_time`), for example `episodes`.
 *
 * Each name is 1 or more printable ASCII characters without `/`; the whole path is at most 256
 * characters, and it neither starts nor ends with `/`.
 */
export const folderPathSchema = z
  .string()
  .max(256, "must be at most 256 characters")
  .regex(
    /^[\x20-\x2E\x30-\x7E]+(?:\/[\x20-\x2E\x30-\x7E]+)*$/,
    "must be folder names of printable ASCII joined by /, with no leading, trailing or double /",
  );

/** Splits a directory path into its folder names. */
export function folderPathSegments(path: string): readonly string[] {
  return path.split("/");
}

/** Joins folder names into a directory path. */
export function joinFolderPath(...segments: readonly string[]): string {
  return segments.join("/");
}
