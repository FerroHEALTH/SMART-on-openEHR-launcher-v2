// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

// Loads the synthetic demo data of demo-data.json into the integration stack's CDR over ITS-REST
// 1.1.0, as the CDR user `seed`, and exits non-zero naming the first call that failed. It runs
// in the launcher image (docker/compose.integration.yml, service `cdr-seed`) with node alone, so
// it imports nothing but node built-ins. The stack is new on every run, so every write expects
// the answer of a first write.

import { readFileSync } from "node:fs";

interface DemoEhr {
  readonly ehrId: string;
  readonly subject: string;
  readonly status: "active" | "not-queryable" | "not-modifiable";
}

interface DemoData {
  readonly subjectNamespace: string;
  readonly template: { readonly id: string; readonly file: string };
  readonly compositionsPerEhr: number;
  readonly ehrs: readonly DemoEhr[];
  readonly storedQueries: readonly { name: string; version: string; q: string }[];
}

function required(name: string): string {
  const value = process.env[name];
  if (value === undefined || value.trim() === "") throw new Error(`${name} is required`);
  return value.trim();
}

const HERE = import.meta.dirname;
const data = demoData(JSON.parse(readFileSync(`${HERE}/demo-data.json`, "utf8")));

/** Checks the shape of demo-data.json; the seed has no schema library in the image. */
function demoData(value: unknown): DemoData {
  const record = (v: unknown): v is Record<string, unknown> =>
    typeof v === "object" && v !== null && !Array.isArray(v);
  if (
    !record(value) ||
    value["synthetic"] !== true ||
    typeof value["subjectNamespace"] !== "string" ||
    !record(value["template"]) ||
    typeof value["compositionsPerEhr"] !== "number" ||
    !Array.isArray(value["ehrs"]) ||
    !Array.isArray(value["storedQueries"])
  ) {
    throw new Error("demo-data.json is not the synthetic demo data the seed reads");
  }
  // NOTE: the members the seed reads are checked above; the image has no schema library.
  return value as unknown as DemoData;
}
const base = required("CDR_BASE_URL").replace(/\/+$/, "");
const password = readFileSync(required("CDR_SEED_PASSWORD_FILE"), "utf8").replace(/\r?\n$/, "");
const authorization = `Basic ${Buffer.from(`${required("CDR_SEED_USERNAME")}:${password}`).toString("base64")}`;

/** Sends one call as the seed user; a status outside `expected` stops the seed. */
async function call(
  label: string,
  method: string,
  path: string,
  expected: readonly number[],
  init: { body?: string; headers?: Record<string, string> } = {},
): Promise<Response> {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { Authorization: authorization, Accept: "application/json", ...init.headers },
    ...(init.body === undefined ? {} : { body: init.body }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!expected.includes(response.status)) {
    const text = (await response.text()).slice(0, 2000);
    throw new Error(`${label}: ${method} ${path} answered ${response.status}: ${text}`);
  }
  return response;
}

const JSON_TYPE = { "Content-Type": "application/json" };

function ehrStatus(ehr: DemoEhr, queryable: boolean, modifiable: boolean) {
  return {
    _type: "EHR_STATUS",
    archetype_node_id: "openEHR-EHR-EHR_STATUS.generic.v1",
    archetype_details: {
      _type: "ARCHETYPED",
      archetype_id: { _type: "ARCHETYPE_ID", value: "openEHR-EHR-EHR_STATUS.generic.v1" },
      rm_version: "1.1.0",
    },
    name: { _type: "DV_TEXT", value: "EHR Status" },
    subject: {
      _type: "PARTY_SELF",
      external_ref: {
        _type: "PARTY_REF",
        namespace: data.subjectNamespace,
        type: "PERSON",
        id: { _type: "HIER_OBJECT_ID", value: ehr.subject },
      },
    },
    is_queryable: queryable,
    is_modifiable: modifiable,
  };
}

const FOLDER_ARCHETYPE = "openEHR-EHR-FOLDER.directory.v1";

function folder(name: string, items: readonly string[], folders: readonly object[] = []) {
  return {
    _type: "FOLDER",
    name: { _type: "DV_TEXT", value: name },
    archetype_node_id: FOLDER_ARCHETYPE,
    archetype_details: {
      _type: "ARCHETYPED",
      archetype_id: { _type: "ARCHETYPE_ID", value: FOLDER_ARCHETYPE },
      rm_version: "1.1.0",
    },
    ...(folders.length === 0 ? {} : { folders }),
    ...(items.length === 0
      ? {}
      : {
          items: items.map((uid) => ({
            _type: "OBJECT_REF",
            namespace: "local",
            type: "VERSIONED_COMPOSITION",
            id: { _type: "HIER_OBJECT_ID", value: uid },
          })),
        }),
  };
}

/** Reads the uid of a created version from the `ETag` the CDR answers with. */
function etagUid(response: Response, label: string): string {
  const etag = response.headers.get("etag");
  const uid = etag?.replace(/^W\//, "").replace(/^"|"$/g, "");
  if (uid === undefined || uid === "") throw new Error(`${label}: the CDR answered no ETag`);
  return uid;
}

async function seed() {
  const templatePath = `/definition/template/adl1.4`;
  await call("template upload", "POST", templatePath, [201, 204], {
    body: readFileSync(`${HERE}/${data.template.file}`, "utf8"),
    headers: { "Content-Type": "application/xml" },
  });
  const example = await (
    await call(
      "template example",
      "GET",
      `${templatePath}/${encodeURIComponent(data.template.id)}/example`,
      [200],
    )
  ).text();

  for (const ehr of data.ehrs) {
    await call(`EHR ${ehr.subject}`, "PUT", `/ehr/${ehr.ehrId}`, [201, 204], {
      body: JSON.stringify(ehrStatus(ehr, true, true)),
      headers: { ...JSON_TYPE, Prefer: "return=minimal" },
    });
    const notes: string[] = [];
    for (let n = 0; n < data.compositionsPerEhr; n += 1) {
      const created = await call(
        `note ${n + 1} of ${ehr.subject}`,
        "POST",
        `/ehr/${ehr.ehrId}/composition`,
        [201, 204],
        { body: example, headers: { ...JSON_TYPE, Prefer: "return=minimal" } },
      );
      notes.push(etagUid(created, `note ${n + 1} of ${ehr.subject}`).split("::")[0] ?? "");
    }
    // NOTE: RM EHR IM §4.2.5: the directory may represent episodes; the launcher reads
    // `episodes/<folder>` as the episodeId (docs/architecture.md, section 3.11, E2).
    const directory = folder(
      "record",
      [],
      [folder("episodes", [], [folder("episode-1", notes)]), folder("summaries", [])],
    );
    await call(`directory of ${ehr.subject}`, "POST", `/ehr/${ehr.ehrId}/directory`, [201, 204], {
      body: JSON.stringify(directory),
      headers: { ...JSON_TYPE, Prefer: "return=minimal" },
    });
    if (ehr.status !== "active") {
      // NOTE: RM EHR IM §4.8.5: is_modifiable false guards writes, so it is set after the notes.
      const current = await call(
        `status of ${ehr.subject}`,
        "GET",
        `/ehr/${ehr.ehrId}/ehr_status`,
        [200],
      );
      const status = ehrStatus(
        ehr,
        ehr.status !== "not-queryable",
        ehr.status !== "not-modifiable",
      );
      await call(
        `status update of ${ehr.subject}`,
        "PUT",
        `/ehr/${ehr.ehrId}/ehr_status`,
        [200, 204],
        {
          body: JSON.stringify(status),
          headers: {
            ...JSON_TYPE,
            "If-Match": `"${etagUid(current, `status of ${ehr.subject}`)}"`,
            Prefer: "return=minimal",
          },
        },
      );
    }
  }

  for (const query of data.storedQueries) {
    await call(
      `stored query ${query.name}`,
      "PUT",
      `/definition/query/${query.name}/${query.version}`,
      [200, 201, 204],
      { body: query.q, headers: { "Content-Type": "text/plain" } },
    );
  }
  console.warn(
    `seeded ${data.ehrs.length} EHRs with ${data.compositionsPerEhr} notes each, ` +
      `the template "${data.template.id}" and ${data.storedQueries.length} stored queries`,
  );
}

await seed();
