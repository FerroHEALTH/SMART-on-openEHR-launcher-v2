// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

// A synthetic stand-in for an openEHR CDR's read endpoints, shared by the unit tests (as a
// `fetch`) and the e2e journeys (as an HTTP server, tests/stub-cdr/server.ts). Every id is
// invented. Node runs the server file directly, so this file imports nothing.

/** The user name the e2e launcher sends to the stub CDR. */
export const STUB_CDR_USERNAME = "launcher-e2e";

/** The stub CDR's password: a test value the journeys assert never reaches a page. */
export const STUB_CDR_PASSWORD = "stub-cdr-password-e2e";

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
};

/** One answer of the stub. */
export interface StubAnswer {
  readonly status: number;
  readonly body?: string;
}

/** A stub CDR: answers a request, and fails the next request below a path when armed. */
export interface StubCdr {
  answer(method: string, path: string, authorization: string | undefined): StubAnswer;
  /** Makes the next request whose path starts with `prefix` answer 500. */
  failNext(prefix: string): void;
}

const json = (status: number, body: unknown): StubAnswer => ({
  status,
  body: JSON.stringify(body),
});

/** Creates a stub CDR that accepts only the given `Authorization` header value. */
export function createStubCdr(expectedAuthorization: string): StubCdr {
  const armed: string[] = [];
  return {
    failNext(prefix) {
      armed.push(prefix);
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
