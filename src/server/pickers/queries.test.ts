// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { ehrIdSchema, episodeIdSchema } from "../../lib/launch/ids";
import { STALE_TIME } from "../../lib/stale-time";
import { pickerKeys, pickerQueries } from "./queries";

const ehrId = ehrIdSchema.parse("c89b7177-a5be-41bd-9d4f-92815ff2b310");
const episodeId = episodeIdSchema.parse("episodes/episode-1");

describe("pickerKeys", () => {
  it("nests every key below the wider one, so a domain can be invalidated at once", () => {
    expect(pickerKeys.ehrList().slice(0, 2)).toEqual(pickerKeys.ehrs());
    expect(pickerKeys.ehrCheck(ehrId).slice(0, 2)).toEqual(pickerKeys.ehrs());
    expect(pickerKeys.episodeList(ehrId).slice(0, 3)).toEqual(pickerKeys.episodes(ehrId));
    expect(pickerKeys.episodeCheck(ehrId, episodeId).slice(0, 3)).toEqual(
      pickerKeys.episodes(ehrId),
    );
    expect(pickerKeys.practitioners()[0]).toBe(pickerKeys.all[0]);
    expect(pickerKeys.cdrAbout()[0]).toBe(pickerKeys.all[0]);
  });

  it("keys the CDR's OPTIONS answer by the CDR it reads", () => {
    expect(pickerKeys.cdrAbout()).toEqual(["pickers", "cdr-about", "configured"]);
    expect(pickerKeys.cdrAbout({ kind: "remote", auth: "none", descriptor: "sealed" })).toEqual([
      "pickers",
      "cdr-about",
      "sealed",
    ]);
  });
});

describe("pickerQueries", () => {
  it.each([
    ["ehrList", pickerQueries.ehrList(), STALE_TIME.pickerEhrs],
    ["ehrCheck", pickerQueries.ehrCheck(ehrId), STALE_TIME.pickerEhrs],
    ["practitioners", pickerQueries.practitioners(), STALE_TIME.pickerPractitioners],
    ["cdrAbout", pickerQueries.cdrAbout(), STALE_TIME.pickerCdrAbout],
    ["episodeList", pickerQueries.episodeList(ehrId), STALE_TIME.pickerEpisodes],
    ["episodeCheck", pickerQueries.episodeCheck(ehrId, episodeId), STALE_TIME.pickerEpisodes],
  ])("sets the domain's staleTime on %s", (_name, options, staleTime) => {
    expect(options.staleTime).toBe(staleTime);
  });
});
