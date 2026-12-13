// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

// A synthetic stand-in for an openEHR CDR's read endpoints, shared by the unit tests (as a
// `fetch`) and the e2e journeys (as an HTTP server, tests/stub-cdr/server.ts). Every id is
// invented. Node runs the server file directly, so this file imports nothing.

/** The user name the e2e launcher sends to the stub CDR. */
export const STUB_CDR_USERNAME = "launcher-e2e";

/** The stub CDR's password: a test value the journeys assert never reaches a page. */
export const STUB_CDR_PASSWORD = "stub-cdr-password-e2e";

/** The login a developer enters for the e2e remote stub CDR (#42); synthetic. */
export const REMOTE_CDR_USERNAME = "remote-e2e";

/** The password of the e2e remote stub CDR; it must never appear in a page or a URL. */
export const REMOTE_CDR_PASSWORD = "remote-stub-password-e2e";

/** Builds an RFC 7617 Basic `Authorization` header value. */
export function basicAuthorization(username: string, password: string): string {
  return `Basic ${Buffer.from(`${username}:${password}`, "utf8").toString("base64")}`;
}

/** The stub's EHRs, by role in the tests. */
export const STUB_EHR = {
  /** Queryable and modifiable, with an episodes folder holding `episode-1`. */
  active: "c89b7177-a5be-41bd-9d4f-92815ff2b310",
  /** Not queryable: AQL leaves it out. */
  notQueryable: "a00d80bb-6181-4ead-8705-d18b6d1f2a37",
  /** Not modifiable, with no directory. */
  notModifiable: "7c3c2bae-3e73-4ac2-b6b0-400e5253869b",
  /** Named by the e2e fixture, but the stub does not hold it. */
  missing: "11111111-1111-4111-8111-111111111111",
  /** Found only by AQL discovery. */
  discovered: "22222222-2222-4222-8222-222222222222",
  /** Holds markup in its fixture name and in a folder name, to prove both render as text. */
  markup: "33333333-3333-4333-8333-333333333333",
  /** Held by the stub, not queryable, and in no fixture: reachable only by typing its id. */
  typedOnly: "44444444-4444-4444-8444-444444444444",
  /** For the proxy: its EHR_STATUS echoes the request's credential, as a careless CDR might. */
  echo: "55555555-5555-4555-8555-555555555555",
  /** For the proxy: its EHR_STATUS answers only after {@link STUB_SLOW_MS}. */
  slow: "66666666-6666-4666-8666-666666666666",
  /** For the proxy: its EHR_STATUS redirects to another host. */
  redirect: "77777777-7777-4777-8777-777777777777",
  /** A newborn with no given name, born 9 days before today, with no directory. */
  newborn: "db0394cf-fc69-49b3-9b5b-c809c40cb000",
  /** A deceased infant (born 2025-01-10, died 2025-03-28), with no directory. */
  deceasedInfant: "abf59e1d-1a7c-4f8b-baaf-9e578dac6777",
  /**
   * A patient who died long ago (2009-03-15), with a very long name with diacritics; not
   * modifiable, with no directory.
   */
  deceasedLongAgo: "82f031e7-089e-4d12-aecc-24eec0bd66b9",
} as const;

/** How long the stub's slow answer waits, in milliseconds. */
export const STUB_SLOW_MS = 2_000;

/** The stub's compositions, by uid: two templates in the active EHR (synthetic content). */
export const STUB_COMPOSITION = {
  vitals: "8849182c-82ad-4088-a07f-48ead4180515::stub.example.test::1",
  problems: "0c2e3a4b-5d6e-4f70-8a9b-0c1d2e3f4a5b::stub.example.test::1",
} as const;

/**
 * A stored query whose versions 1.9.0 and 1.10.0 hold an EHR to `$ehr_id`, and whose latest
 * version 2.0.0 reads every EHR.
 */
export const STUB_HELD_QUERY = "org.example::held";

/** The template of each stub composition, and of the third template the stub lists. */
export const STUB_TEMPLATE = {
  vitals: "Vital signs",
  problems: "Problem list",
  other: "openEHR-EHR-COMPOSITION.encounter.v1",
} as const;

/** The folder name with markup that {@link STUB_EHR.markup}'s directory holds. */
export const MARKUP_FOLDER = '<img src=x onerror="document.title=1">';

interface StubEhr {
  readonly isQueryable: boolean;
  readonly isModifiable: boolean;
  readonly directory: unknown;
}

function folder(name: string, folders: unknown[] = [], items = 0): unknown {
  const refs = Array.from({ length: items }, (_, index) => ({
    _type: "OBJECT_REF",
    namespace: "local",
    type: "VERSIONED_COMPOSITION",
    id: { _type: "HIER_OBJECT_ID", value: `0000000${index}-0000-4000-8000-000000000000` },
  }));
  return {
    _type: "FOLDER",
    name: { _type: "DV_TEXT", value: name },
    archetype_node_id: "openEHR-EHR-FOLDER.directory.v1",
    ...(folders.length > 0 ? { folders } : {}),
    ...(items > 0 ? { items: refs } : {}),
  };
}

const EHRS: Readonly<Record<string, StubEhr>> = {
  [STUB_EHR.active]: {
    isQueryable: true,
    isModifiable: true,
    directory: folder("record", [
      folder("episodes", [folder("episode-1", [], 2), folder("episode-2", [], 1)]),
      folder("summaries", [], 1),
    ]),
  },
  [STUB_EHR.notQueryable]: {
    isQueryable: false,
    isModifiable: true,
    directory: folder("record", [folder("summaries", [], 1)]),
  },
  [STUB_EHR.notModifiable]: { isQueryable: true, isModifiable: false, directory: null },
  [STUB_EHR.discovered]: { isQueryable: true, isModifiable: true, directory: null },
  [STUB_EHR.markup]: {
    isQueryable: true,
    isModifiable: true,
    directory: folder("record", [folder("episodes", [folder(MARKUP_FOLDER)])]),
  },
  [STUB_EHR.typedOnly]: { isQueryable: false, isModifiable: true, directory: null },
  [STUB_EHR.newborn]: { isQueryable: true, isModifiable: true, directory: null },
  [STUB_EHR.deceasedInfant]: { isQueryable: true, isModifiable: true, directory: null },
  [STUB_EHR.deceasedLongAgo]: { isQueryable: true, isModifiable: false, directory: null },
};

/** Returns the sub-folder of `root` at a slash-separated path of folder names (ITS-REST `path`). */
function folderAt(root: unknown, path: string): unknown {
  let folder = root;
  for (const name of path.split("/").filter((part) => part !== "")) {
    const children = (folder as { folders?: { name?: { value?: string } }[] }).folders ?? [];
    folder = children.find((child) => child.name?.value === name);
    if (folder === undefined) return undefined;
  }
  return folder;
}

/** One answer of the stub. */
export interface StubAnswer {
  readonly status: number;
  readonly body?: string;
  readonly headers?: Readonly<Record<string, string>>;
  /** Milliseconds a server waits before it answers. */
  readonly delayMs?: number;
  /** When set, a server sends the headers and this much of the body, then destroys the socket. */
  readonly breakAfter?: string;
}

/** One request as the stub saw it, for the proxy tests. */
export interface StubRequest {
  readonly method: string;
  /** The path below the base, still percent-encoded. */
  readonly path: string;
  /** The query string with its `?`, or empty. */
  readonly search: string;
  /** The header fields, names in lower case. */
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

/** A stub CDR: answers a request, and fails the next request below a path when armed. */
export interface StubCdr {
  answer(method: string, path: string, authorization: string | undefined): StubAnswer;
  /** Makes the next request whose path starts with `prefix` answer 500. */
  failNext(prefix: string): void;
  /**
   * Makes the next request {@link StubCdr.handle} gets below `prefix`, with `method` when one is
   * given, answer `answer`.
   */
  answerNext(prefix: string, answer: StubAnswer, method?: string): void;
  /** Answers a request with the ITS-REST resources the proxy forwards to, recording it. */
  handle(request: StubRequest): StubAnswer;
  /** Every request {@link StubCdr.handle} received, oldest first. */
  readonly received: StubRequest[];
}

const json = (status: number, body: unknown): StubAnswer => ({
  status,
  body: JSON.stringify(body),
});

const TEMPLATES = Object.values(STUB_TEMPLATE).map((id) => ({
  template_id: id,
  concept: id,
  archetype_id: "openEHR-EHR-COMPOSITION.encounter.v1",
  created_timestamp: "2026-12-11T00:00:00Z",
}));

const STORED_QUERIES = [
  {
    name: "org.example::vitals",
    type: "aql",
    version: "1.0.0",
    saved: "2026-12-11T00:00:00Z",
    q: "SELECT e/ehr_id/value FROM EHR e",
  },
  {
    name: "org.example::problems",
    type: "aql",
    version: "1.0.0",
    saved: "2026-12-11T00:00:00Z",
    q: "SELECT e/ehr_id/value FROM EHR e",
  },
  ...["1.9.0", "1.10.0", "2.0.0"].map((version) => ({
    name: STUB_HELD_QUERY,
    type: "AQL",
    version,
    saved: "2026-12-11T00:00:00Z",
    q:
      version === "2.0.0"
        ? "SELECT e/ehr_id/value FROM EHR e"
        : "SELECT c/name/value FROM EHR e[ehr_id/value=$ehr_id] CONTAINS COMPOSITION c",
  })),
];

function semverOrder(version: string): number {
  const [major = 0, minor = 0, patch = 0] = version.split(".").map(Number);
  return major * 1_000_000 + minor * 1_000 + patch;
}

function compositionOf(uid: string) {
  const key = Object.entries(STUB_COMPOSITION).find(
    ([, full]) => full === uid || full.split("::")[0] === uid,
  )?.[0];
  if (key === undefined) return undefined;
  const templateId = STUB_TEMPLATE[key as keyof typeof STUB_COMPOSITION];
  return {
    _type: "COMPOSITION",
    name: { _type: "DV_TEXT", value: templateId },
    archetype_details: {
      archetype_id: { value: "openEHR-EHR-COMPOSITION.encounter.v1" },
      template_id: { value: templateId },
      rm_version: "1.1.0",
    },
  };
}

/**
 * Creates a stub CDR that accepts only the given `Authorization` header value.
 *
 * `locationBase` is the prefix its `Location` and `meta._href` carry: path-absolute by default, as
 * FerroEHR writes it, or an absolute public URL.
 */
export function createStubCdr(
  expectedAuthorization: string,
  locationBase = "/rest/openehr/v1",
): StubCdr {
  const armed: string[] = [];
  const scripted: { prefix: string; answer: StubAnswer; method: string | undefined }[] = [];
  const received: StubRequest[] = [];
  const notFound = () => json(404, { type: "about:blank", title: "Not Found", status: 404 });
  const self: StubCdr = {
    received,
    handle(request) {
      received.push(request);
      if (request.headers["authorization"] !== expectedAuthorization) {
        return json(401, { type: "about:blank", title: "Unauthorized", status: 401 });
      }
      const next = scripted.findIndex(
        (entry) =>
          request.path.startsWith(entry.prefix) &&
          (entry.method === undefined || entry.method === request.method),
      );
      if (next >= 0) {
        const [entry] = scripted.splice(next, 1);
        if (entry !== undefined) return entry.answer;
      }
      const path = decodeURIComponent(request.path);
      const { method } = request;
      const ehr = /^\/ehr\/([^/]+)/.exec(path)?.[1];
      if (ehr === STUB_EHR.echo && path.endsWith("/ehr_status")) {
        const credential = request.headers["authorization"] ?? "";
        return {
          status: 200,
          body: JSON.stringify({ _type: "EHR_STATUS", echoed: credential }),
          headers: { "Content-Type": "application/json", ETag: `W/"${credential}"` },
        };
      }
      if (ehr === STUB_EHR.slow) return { ...json(200, {}), delayMs: STUB_SLOW_MS };
      if (ehr === STUB_EHR.redirect) {
        return { status: 302, headers: { Location: "https://elsewhere.example.test/ehr" } };
      }
      if (method === "GET" && /^\/ehr\/[^/]+$/.test(path)) {
        const answer = self.answer(method, request.path, request.headers["authorization"]);
        return {
          ...answer,
          headers: {
            "Content-Type": "application/json",
            "Set-Cookie": "cdr-session=stub; HttpOnly",
            "WWW-Authenticate": 'Basic realm="stub"',
            ETag: `W/"${ehr ?? ""}"`,
          },
        };
      }
      const composition = /^\/ehr\/[^/]+\/(?:composition|versioned_composition)\/([^/]+)/.exec(
        path,
      )?.[1];
      if (path === `/ehr/${STUB_EHR.active}/composition` && method === "POST") {
        const uid = "9e0b1c2d-3e4f-4a5b-8c6d-7e8f9a0b1c2d::stub.example.test::1";
        return {
          status: 201,
          headers: { Location: `${locationBase}/ehr/${STUB_EHR.active}/composition/${uid}` },
        };
      }
      if (composition !== undefined && ehr === STUB_EHR.active) {
        const body = compositionOf(composition);
        if (body === undefined) return notFound();
        if (method === "DELETE") return { status: 204 };
        return { ...json(200, body), headers: { "Content-Type": "application/json" } };
      }
      if (path === "/definition/template/adl1.4" || path === "/definition/template/adl2") {
        return method === "POST" ? { status: 201 } : json(200, TEMPLATES);
      }
      const template = /^\/definition\/template\/adl(?:1\.4|2)\/([^/]+)/.exec(path)?.[1];
      if (template !== undefined) {
        return TEMPLATES.some((t) => t.template_id === template)
          ? json(200, { template_id: template })
          : notFound();
      }
      const definition = /^\/definition\/query\/([^/]+)(\/[^/]+)?$/.exec(path);
      if (definition !== null) {
        const name = definition[1] ?? "";
        if (method === "PUT") return { status: 200 };
        const wanted = definition[2]?.slice(1);
        if (wanted === undefined) {
          const matching = STORED_QUERIES.filter((q) => q.name.startsWith(name));
          return matching.length === 0 ? notFound() : json(200, matching);
        }
        const versions = STORED_QUERIES.filter(
          (q) => q.name === name && (q.version === wanted || q.version.startsWith(`${wanted}.`)),
        ).sort((a, b) => semverOrder(a.version) - semverOrder(b.version));
        const found = versions.at(-1);
        return found === undefined ? notFound() : json(200, found);
      }
      if (path.startsWith("/query/")) {
        if (method === "POST" && path === "/query/aql") {
          return self.answer(method, request.path, request.headers["authorization"]);
        }
        return {
          ...json(200, {
            meta: { _href: `${locationBase}${request.path}${request.search}`, _type: "RESULTSET" },
            q: "SELECT e/ehr_id/value FROM EHR e",
            columns: [{ name: "#0" }],
            rows: [[STUB_EHR.active]],
          }),
          headers: { "Content-Type": "application/json" },
        };
      }
      if (method === "OPTIONS" && path === "/") {
        return json(200, { solution: "stub", restapi_specs_version: "1.1.0" });
      }
      const folderPath = new URLSearchParams(request.search).get("path");
      if (method === "GET" && folderPath !== null && /^\/ehr\/[^/]+\/directory$/.test(path)) {
        const whole = self.answer(method, request.path, request.headers["authorization"]);
        if (whole.status !== 200 || whole.body === undefined) return whole;
        const folder = folderAt(JSON.parse(whole.body), folderPath);
        return folder === undefined ? notFound() : json(200, folder);
      }
      return self.answer(method, request.path, request.headers["authorization"]);
    },
    failNext(prefix) {
      armed.push(prefix);
    },
    answerNext(prefix, answer, method) {
      scripted.push({ prefix, answer, method });
    },
    answer(method, path, authorization) {
      if (authorization !== expectedAuthorization) {
        return json(401, { type: "about:blank", title: "Unauthorized", status: 401 });
      }
      const trap = armed.findIndex((prefix) => path.startsWith(prefix));
      if (trap >= 0) {
        armed.splice(trap, 1);
        return json(500, { type: "about:blank", title: "Internal Server Error", status: 500 });
      }
      // ITS-REST 1.1.0 System API: OPTIONS on the root answers the Options schema.
      if (method === "OPTIONS" && path === "/") {
        return json(200, {
          solution: "Stub CDR",
          solution_version: "1.0.0",
          vendor: "Example",
          restapi_specs_version: "1.1.0",
          endpoints: ["/ehr", "/query", "/definition"],
        });
      }
      if (method === "POST" && path === "/query/aql") {
        const rows = Object.entries(EHRS)
          .filter(([, ehr]) => ehr.isQueryable)
          .map(([ehrId]) => [ehrId, "2026-12-11T00:07:42.96714Z"]);
        return json(200, { columns: [{ name: "#0" }, { name: "#1" }], rows });
      }
      const match = /^\/ehr\/([^/]+)(\/ehr_status|\/directory)?$/.exec(path);
      const ehr = match?.[1] === undefined ? undefined : EHRS[match[1]];
      if (method !== "GET" || match === null || ehr === undefined) {
        return json(404, { type: "about:blank", title: "Not Found", status: 404 });
      }
      switch (match[2]) {
        case undefined:
          return json(200, {
            _type: "EHR",
            ehr_id: { _type: "HIER_OBJECT_ID", value: match[1] },
            time_created: { _type: "DV_DATE_TIME", value: "2026-12-11T00:07:42.96714Z" },
          });
        case "/ehr_status":
          return json(200, {
            _type: "EHR_STATUS",
            subject: { _type: "PARTY_SELF" },
            is_queryable: ehr.isQueryable,
            is_modifiable: ehr.isModifiable,
          });
        default:
          return ehr.directory === null
            ? json(404, { type: "about:blank", title: "Not Found", status: 404 })
            : json(200, ehr.directory);
      }
    },
  };
  return self;
}

/** Wraps a {@link StubCdr} as a `fetch` below the given base URL, for the unit tests. */
export function stubCdrFetch(stub: StubCdr, base: string) {
  return async (input: string, init: RequestInit): Promise<Response> => {
    const headers = new Headers(init.headers);
    const answer = stub.answer(
      init.method ?? "GET",
      new URL(input).pathname.slice(new URL(base).pathname.length),
      headers.get("authorization") ?? undefined,
    );
    return new Response(answer.body ?? null, { status: answer.status });
  };
}
