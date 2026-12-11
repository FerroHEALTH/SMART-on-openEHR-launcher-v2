// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import e2eFixture from "../../../tests/fixtures/pickers-fixture.json";
import {
  basicAuthorization,
  createStubCdr,
  MARKUP_FOLDER,
  STUB_EHR,
  type StubCdr,
  stubCdrFetch,
} from "../../../tests/fixtures/stub-cdr";
import { type EhrId, type EpisodeId, ehrIdSchema, episodeIdSchema } from "../../lib/launch/ids";
import { type CdrClient, createCdrClient } from "../cdr/client";
import { CdrCredential } from "../cdr/config";
import { launchFixtureSchema } from "../fixture/schema";
import { checkEpisode, folderAt, listEpisodes } from "./episodes";

const BASE = "http://cdr.example.test/rest/openehr/v1";
const AUTH = basicAuthorization("launcher", "pw");
const fixture = launchFixtureSchema.parse(e2eFixture);
const ehr = (value: string): EhrId => ehrIdSchema.parse(value);
const episode = (value: string): EpisodeId => episodeIdSchema.parse(value);

function stubClient(arm?: (stub: StubCdr) => void): CdrClient {
  const stub = createStubCdr(AUTH);
  arm?.(stub);
  return createCdrClient(
    { baseUrl: BASE, credential: new CdrCredential(AUTH, "CDR_PASSWORD"), requestTimeoutMs: 1000 },
    stubCdrFetch(stub, BASE),
  );
}

const answering = (directory: Response): CdrClient =>
  createCdrClient({ baseUrl: BASE, credential: null, requestTimeoutMs: 1000 }, async (url) => {
    if (url.endsWith("/directory")) return directory;
    if (url.endsWith("/ehr_status")) {
      return new Response('{"is_queryable":true,"is_modifiable":true}', { status: 200 });
    }
    return new Response('{"ehr_id":{"value":"x"}}', { status: 200 });
  });

describe("listEpisodes", () => {
  it("lists the sub-folders of the episodes folder, with the fixture's label (RM EHR IM §4.2.5)", async () => {
    const result = await listEpisodes(stubClient(), fixture, ehr(STUB_EHR.active));
    expect(result).toEqual({
      ok: true,
      episodesPath: "episodes",
      directory: "present",
      episodes: [
        {
          episodeId: "episodes/episode-1",
          folderName: "episode-1",
          label: "Cardiology outpatient episode",
          period: { start: "2026-03-02", end: null },
          itemCount: 2,
        },
        {
          episodeId: "episodes/episode-2",
          folderName: "episode-2",
          label: null,
          period: null,
          itemCount: 1,
        },
      ],
    });
  });

  it("keeps a folder name with markup as it is, for the UI to render as text", async () => {
    const result = await listEpisodes(stubClient(), fixture, ehr(STUB_EHR.markup));
    expect(result).toMatchObject({ ok: true, episodes: [{ folderName: MARKUP_FOLDER }] });
  });

  it("says an EHR with no directory has no episodes", async () => {
    const result = await listEpisodes(stubClient(), fixture, ehr(STUB_EHR.notModifiable));
    expect(result).toMatchObject({ ok: true, directory: "none", episodes: [] });
  });

  it("treats a 204 for the directory as no directory (ITS-REST directory_get_at_time)", async () => {
    const result = await listEpisodes(
      answering(new Response(null, { status: 204 })),
      fixture,
      ehr(STUB_EHR.active),
    );
    expect(result).toMatchObject({ ok: true, directory: "none" });
  });

  it("says a directory without the episodes folder has no episodes", async () => {
    const result = await listEpisodes(stubClient(), fixture, ehr(STUB_EHR.notQueryable));
    expect(result).toMatchObject({ ok: true, directory: "no-episodes-folder", episodes: [] });
  });

  it("leaves out a folder whose name a path cannot name", async () => {
    const directory = {
      name: { value: "record" },
      folders: [
        {
          name: { value: "episodes" },
          folders: [{ name: { value: "a/b" } }, { name: { value: "c" } }],
        },
      ],
    };
    const result = await listEpisodes(
      answering(new Response(JSON.stringify(directory), { status: 200 })),
      fixture,
      ehr(STUB_EHR.active),
    );
    expect(result).toMatchObject({ ok: true, episodes: [{ episodeId: "episodes/c" }] });
  });

  it("refuses an EHR the CDR does not hold", async () => {
    const result = await listEpisodes(stubClient(), fixture, ehr(STUB_EHR.missing));
    expect(result).toMatchObject({ ok: false, problem: { kind: "not-found" } });
  });

  it("refuses a directory that is not a FOLDER", async () => {
    const result = await listEpisodes(
      answering(new Response('{"folders":3}', { status: 200 })),
      fixture,
      ehr(STUB_EHR.active),
    );
    expect(result).toMatchObject({ ok: false, problem: { kind: "malformed-response" } });
  });

  it("reports a failed directory read", async () => {
    const result = await listEpisodes(
      stubClient((stub) => stub.failNext(`/ehr/${STUB_EHR.active}/directory`)),
      fixture,
      ehr(STUB_EHR.active),
    );
    expect(result).toMatchObject({ ok: false, problem: { kind: "unexpected-status" } });
  });
});

describe("checkEpisode", () => {
  it("accepts a path that names a folder of the directory", async () => {
    expect(await checkEpisode(stubClient(), ehr(STUB_EHR.active), episode("summaries"))).toEqual({
      ok: true,
      match: "in-directory",
      episodeId: "summaries",
    });
  });

  it("refuses a path the directory does not hold", async () => {
    const result = await checkEpisode(stubClient(), ehr(STUB_EHR.active), episode("episodes/x"));
    expect(result).toMatchObject({
      ok: false,
      problem: { message: expect.stringContaining("has no folder at the path episodes/x") },
    });
  });

  it("accepts any id as opaque for an EHR with no directory", async () => {
    const result = await checkEpisode(stubClient(), ehr(STUB_EHR.notModifiable), episode("enc 42"));
    expect(result).toEqual({ ok: true, match: "opaque", episodeId: "enc 42" });
  });

  it("refuses an EHR the CDR does not hold", async () => {
    const result = await checkEpisode(stubClient(), ehr(STUB_EHR.missing), episode("x"));
    expect(result).toMatchObject({ ok: false, problem: { kind: "not-found" } });
  });

  it("reports a CDR failure", async () => {
    const result = await checkEpisode(
      stubClient((stub) => stub.failNext("/ehr")),
      ehr(STUB_EHR.active),
      episode("x"),
    );
    expect(result).toMatchObject({ ok: false, problem: { kind: "unexpected-status" } });
  });
});

describe("folderAt", () => {
  const root = {
    name: { value: "record" },
    folders: [{ name: { value: "a" }, folders: [{ name: { value: "b" } }] }],
  };

  it("finds a folder below the root by its path", () => {
    expect(folderAt(root, "a/b")).toEqual({ name: { value: "b" } });
  });

  it("answers null for a path the tree does not hold", () => {
    expect(folderAt(root, "a/c")).toBeNull();
    expect(folderAt(root, "x/b")).toBeNull();
  });
});
