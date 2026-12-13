// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { EhrId, EpisodeId } from "../../lib/launch/ids";
import { episodeIdSchema } from "../../lib/launch/ids";
import { folderPathSegments, joinFolderPath } from "../../lib/pickers/folder-path";
import type {
  CdrProblem,
  EpisodeCheckResult,
  EpisodeListResult,
  PickerEpisode,
} from "../../lib/pickers/types";
import { type FolderAnswer, folderAnswerSchema } from "../cdr/answers";
import { type CdrClient, CdrError, malformedAnswer, sentenceStart } from "../cdr/client";
import type { LaunchFixture } from "../fixture/schema";
import { type RemoteRead, readEhrState } from "./ehrs";

function noEhr(client: CdrClient, ehrId: EhrId): CdrProblem {
  return {
    kind: "not-found",
    message: `${sentenceStart(client.name)} holds no EHR with ehr_id ${ehrId}, so it has no episodes. Pick another EHR.`,
  };
}

/**
 * Reads an EHR's directory (ITS-REST `directory_get_at_time`), or `null` when it has none.
 *
 * The EHR is read first, because the directory read answers 404 both for an unknown EHR and for
 * an EHR without a directory.
 */
async function readDirectory(
  client: CdrClient,
  ehrId: EhrId,
  remote: RemoteRead | undefined,
): Promise<FolderAnswer | null | "no-ehr"> {
  const state = await readEhrState(client, ehrId, remote);
  if (state.kind === "missing") {
    return "no-ehr";
  }
  const request = `GET /ehr/${ehrId}/directory`;
  let answer: Awaited<ReturnType<CdrClient["get"]>>;
  try {
    answer = await client.get(["ehr", ehrId, "directory"]);
  } catch (error) {
    if (error instanceof CdrError && error.kind === "not-found") {
      return null;
    }
    throw error;
  }
  if (answer.kind === "no-content") {
    return null;
  }
  const folder = folderAnswerSchema.safeParse(answer.body);
  if (!folder.success) {
    throw malformedAnswer(client.name, request, "a FOLDER", folder.error);
  }
  return folder.data;
}

/** Finds the folder at a directory path below the root folder (ITS-REST `path` parameter). */
export function folderAt(root: FolderAnswer, path: string): FolderAnswer | null {
  let folder: FolderAnswer | undefined = root;
  for (const name of folderPathSegments(path)) {
    folder = folder?.folders?.find((child) => child.name.value === name);
  }
  return folder ?? null;
}

/**
 * Lists the episodes of an EHR: the sub-folders of the folder at the fixture's episodes path,
 * each with the fixture's label when it has one. RM EHR IM §4.2.5: the directory "might thus be
 * used to represent episodes"; the `episodeId` is the folder's path, our own design.
 *
 * A folder whose name holds `/` cannot be named by a path, so it is left out.
 */
export async function listEpisodes(
  client: CdrClient,
  fixture: LaunchFixture,
  ehrId: EhrId,
  remote?: RemoteRead,
): Promise<EpisodeListResult> {
  const episodesPath = fixture.cdr.episodesPath;
  try {
    const root = await readDirectory(client, ehrId, remote);
    if (root === "no-ehr") {
      return { ok: false, problem: noEhr(client, ehrId) };
    }
    if (root === null) {
      return { ok: true, episodesPath, directory: "none", episodes: [] };
    }
    const folder = folderAt(root, episodesPath);
    if (folder === null) {
      return { ok: true, episodesPath, directory: "no-episodes-folder", episodes: [] };
    }
    const episodes: PickerEpisode[] = [];
    for (const child of folder.folders ?? []) {
      const episodeId = episodeIdSchema.safeParse(joinFolderPath(episodesPath, child.name.value));
      if (!episodeId.success || child.name.value.includes("/") || child.name.value === "") {
        continue;
      }
      const labelled = fixture.episodes.find(
        (entry) => entry.ehrId === ehrId && entry.episodeId === episodeId.data,
      );
      episodes.push({
        episodeId: episodeId.data,
        folderName: child.name.value,
        label: labelled?.label ?? null,
        period:
          labelled?.period === undefined
            ? null
            : { start: labelled.period.start, end: labelled.period.end ?? null },
        itemCount: child.items?.length ?? 0,
      });
    }
    return { ok: true, episodesPath, directory: "present", episodes };
  } catch (error) {
    if (error instanceof CdrError) {
      return { ok: false, problem: error.toProblem() };
    }
    throw error;
  }
}

/**
 * Checks an `episodeId` typed by hand: it must name a folder of the EHR's directory, and an EHR
 * with no directory accepts it as an opaque id (no specification governs this: our own design).
 */
export async function checkEpisode(
  client: CdrClient,
  ehrId: EhrId,
  episodeId: EpisodeId,
  remote?: RemoteRead,
): Promise<EpisodeCheckResult> {
  try {
    const root = await readDirectory(client, ehrId, remote);
    if (root === "no-ehr") {
      return { ok: false, problem: noEhr(client, ehrId) };
    }
    if (root === null) {
      return { ok: true, match: "opaque", episodeId };
    }
    if (folderAt(root, episodeId) === null) {
      return {
        ok: false,
        problem: {
          kind: "not-found",
          message: `The directory of EHR ${ehrId} has no folder at the path ${episodeId}. Check the path, or pick an episode from the list.`,
        },
      };
    }
    return { ok: true, match: "in-directory", episodeId };
  } catch (error) {
    if (error instanceof CdrError) {
      return { ok: false, problem: error.toProblem() };
    }
    throw error;
  }
}
