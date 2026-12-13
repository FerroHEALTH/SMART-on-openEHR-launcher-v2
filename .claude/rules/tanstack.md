---
paths:
  - "src/routes/**"
  - "src/router.tsx"
  - "src/start.ts"
  - "src/server/**"
  - "src/lib/**"
  - "src/components/**"
  - "vite.config.ts"
---

<!-- SPDX-FileCopyrightText: Cadasto B.V. -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# TanStack Start, Router, Query and Form

The launcher is a full-SSR TanStack Start app (Vite, Nitro). Answer API
questions from the pinned packages, never from memory: the library skills
pnpm links into `.claude/skills/` match the installed versions, and the
`tanstack` MCP server or Context7, where configured, serve the current docs.
Where a skill and a blog snippet disagree, the installed type definitions
under `node_modules/` decide. Check the server-function input API
(`.validator(…)` or its successor) in the installed Start version before you
write one.

## Routes

- **File-based routing** under `src/routes/`. The plugin writes
  `src/routeTree.gen.ts`; **never edit it** (the
  `generated_file_guard.sh` hook blocks it). `pnpm dev` or `pnpm build`
  regenerates it.
- **The launcher has no sign-in and no roles.** Every page is public: the
  launch form, the pickers, the simulated EHR frame and the sample app. What
  protects data is the token the mock authorization server issues and the
  proxy that checks it, never a route guard.
- **Search params are typed:** `validateSearch` with a Zod schema for every
  route that reads them. The launch options (launch type, client type,
  scopes, the picked EHR, practitioner and episode, the simulated error) live
  in the URL, so a developer can bookmark or share a launch configuration,
  as smart-launcher-v2 does.
- **Every route sets `head()`** with a title (WCAG 2.4.2) and has an
  `errorComponent` or inherits one, plus `notFoundComponent` where an id in
  the URL can miss (an EHR id the CDR does not hold).

## Server routes: the HTTP contracts

The mock authorization server and the proxy speak protocols that other
software calls, so they are server routes (`server.handlers`), never server
functions:

- **Authorization server:** `/.well-known/smart-configuration` (SMART App
  Launch 2.2, "Conformance"), authorize, token, introspection (RFC 7662) and
  the JWKS (RFC 7517). The request and response shapes, status codes and
  error codes are the ones the specifications define: a token response
  carries `Cache-Control: no-store` (RFC 6749 §5.1), a token error is a JSON
  body with an `error` code from RFC 6749 §5.2, and an authorize error goes
  back to the redirect URI only when that URI is valid for the client
  (RFC 6749 §4.1.2.1).
- **Proxy:** forwards openEHR ITS-REST and AQL calls to the configured CDR
  after it checks the bearer token and its scopes. A missing or invalid token
  is a 401 with `WWW-Authenticate: Bearer` (RFC 6750 §3); a valid token
  without the needed scope is a 403 with `error="insufficient_scope"`.
- **CORS:** a SMART app runs on its own origin, so the discovery document,
  the token endpoint, the JWKS and the proxy answer cross-origin requests.
  The authorize endpoint is a browser navigation and needs no CORS.
- A server route parses its input with a Zod schema like any trust boundary
  (`reliability.md`) and returns the specification's error, never a stack
  trace.

## Data loading: loader + ensureQueryData, then useSuspenseQuery

The router and Query are wired through `setupRouterSsrQueryIntegration`
(`src/router.tsx`), so a query the loader warms on the server streams to the
client with the HTML.

1. Define the area's **key factory and query options** next to the server
   function they call (`src/server/<area>/`): keys from the factory, a
   `queryFn` that calls the server function, and the domain's `staleTime`.
2. The route **loader** calls
   `context.queryClient.ensureQueryData(ehrListQueryOptions(filters))`.
   It returns nothing the component needs directly; the cache is the channel.
3. The component reads with `useSuspenseQuery(ehrListQueryOptions(filters))`,
   which never shows an empty first paint after SSR.
4. A **mutation**, where one exists, calls the server function through
   `useServerFn` inside `useMutation` with the area's `mutationOptions`,
   which invalidate the affected keys from the factory, never a bare
   `invalidateQueries()`.

The router sets `defaultPreloadStaleTime: 0`, so the Query cache alone
decides what is fresh, and creates one `QueryClient` per request on the
server.

Do not call `fetch` to your own server from a component, and do not add a
server route for what a server function does. A server route is for a real
HTTP contract: the authorization server, the proxy, a health check.

## Query conventions

- **One key factory per area**, from wide to narrow: `ehrKeys.all`,
  `.lists()`, `.list(filters)`, `.details()`, `.detail(id)`. Never write a
  key array by hand outside the factory.
- **Options live beside the keys:** `queryOptions` for each read and a
  `mutationOptions` factory for each write. Cache logic (optimistic writes,
  rollback, invalidation) belongs in the factory; UI feedback (the toast) in
  the component.
- **Targeted invalidation only:** a write invalidates the keys it touched, in
  `onSettled`. Never a bare `invalidateQueries()`.
- **Lists keep the previous page** (`placeholderData: keepPreviousData`) when
  a picker pages or filters on the server, so the list stays on screen while
  the next page loads.
- **Server data lives only in the Query cache:** no copy in React state,
  context or a store. Local state is for UI only (an open dialog, a typed
  search before its debounce).
- **No session in the cache.** The launcher keeps no user state on the
  server; everything a launch needs travels in the URL, the launch parameter
  and the tokens.

### staleTime per domain

Each factory sets `staleTime` explicitly from one shared config module
(`src/lib/stale-time.ts`), and records the value and its reason in this
table.

| Domain | `staleTime` | Why |
|---|---|---|
| Build info (`buildInfoKeys`, `src/server/build-info/queries.ts`) | `Infinity` | The version and commit are fixed for the life of the server process. |
| Picker EHRs (list and typed-id check) | 60 s | the CDR's EHRs and their status change with the nightly reseed or an app's write |
| Picker episodes (list and typed-id check) | 60 s | the episodes come from the EHR directory, which an app may write |
| Picker CDR identity (`pickerKeys.cdrAbout`) | 60 s | the CDR's name and version change only with an upgrade, and a failed `OPTIONS /` read is retried within a minute |
| Picker practitioners | `Infinity` | they come from the fixture, which is fixed for the life of the process |
| Remote CDR mode (`remoteCdrKeys`, `src/server/remote-cdr/queries.ts`) | `Infinity` | `REMOTE_CDR_MODE` is read once at startup and fixed for the life of the process |
| Launcher origin (`siteKeys`, `src/server/site/queries.ts`) | `Infinity` | `LAUNCHER_ORIGIN` is read once at startup and fixed for the life of the process; the home page's canonical and preview URLs start with it |
| `launchOutput` (`src/server/launch/launch-queries.ts`) | 10 minutes | A `launch` value lives one hour (D4), so a reused tab never hands out one near its expiry |
| `launchCdr` (`launchKeys.cdr`, `src/server/launch/launch-queries.ts`) | `Infinity` | The CDR of a launch is fixed by its issuer and its access token, which the key holds; the sample app names it once per token |
| EHR frame view (`ehrFrameKeys`, `src/server/ehr-frame/queries.ts`) | `Infinity` | The view decodes one `launch` value; a refetch after the value expires would replace a running app with an error |
| Sample app key set (`sampleAppKeys`, `src/lib/sample-app/queries.ts`) | 5 minutes | The sample app reads the issuer's JWKS in the browser to check its tokens; the sandbox keys rotate rarely |
| Sample app reads (`sampleAppKeys.read`, `src/lib/sample-app/queries.ts`) | `Infinity` | The sample app reads discovery, the server, UserInfo, the EHR and the episode once per access token; "Refresh now" brings a new token and so a new read |

### Four states on every data route

- **Loading:** a `pendingComponent` with shadcn `Skeleton` in the page's
  shape.
- **Error:** an `errorComponent` that names what failed (the CDR is
  unreachable, the CDR refused the machine user) and offers "Try again",
  which resets the `QueryErrorResetBoundary` and calls `router.invalidate()`.
- **Empty:** shadcn `Empty` with a title and description (the CDR holds no
  demo EHRs).
- **Background refetch:** an indicator from `isFetching`, always rendered and
  only made visible, so nothing moves; the region carries `aria-busy`.

### Tests

- One unit case per mutation that it invalidates only its keys, and one per
  optimistic update that it rolls back on a server error.
- An e2e case per data route that a forced 500 on the read shows the error
  state and its retry recovers.

## Pacer

Debounce and throttle with TanStack Pacer (`@tanstack/react-pacer`), never a
hand-written timer: `useDebouncer(fn, { wait })` when the caller needs
`flush()` or `cancel()`, `useDebouncedCallback` or `useDebouncedValue`
otherwise. A picker's search debounces before it calls the server.

## Server functions

```ts
export const listDemoEhrs = createServerFn({ method: "GET" })
  .validator(listDemoEhrsInput)
  .handler(async ({ data }) => {
    // data is parsed by Zod; the CDR client lives under src/server/.
  });
```

- **`method: "GET"` for reads, `"POST"` for writes.** A write never hides in
  a GET.
- **Order:** middleware (if any) first, then `.validator()` with a Zod
  schema, then the handler. The handler trusts only `data` and `context`.
- **Return plain serialisable data** shaped for the screen, with ISO strings
  for instants.
- **Errors:** throw `notFound()`, `redirect()`, or a typed error; never leak
  a stack trace, a CDR response body with credentials, or an upstream URL
  with a password to the client.
- Server functions live in `src/server/<area>/` and import the CDR client and
  the signing keys from there. A component imports the server function, never
  the CDR client.

## Forms and tables

- Forms are TanStack Form with shadcn `Field` (`react-ui.md` §2).
- A picker that sorts, filters or pages a large set does it on the server,
  with the state in the URL search params. If it needs a data grid, it is
  TanStack Table rendered with the shadcn `Table` primitives.

## Keyboard shortcuts and long lists

- Keyboard shortcuts, if the launcher adds any, are
  `@tanstack/react-hotkeys` from one registry module. No hand-written
  `keydown` listener on `window` or `document`; a widget's own `onKeyDown` on
  its element is fine. A single-key shortcut can be turned off (WCAG 2.1.4),
  and no shortcut fires inside an input or behind an open dialog.
- A long list that is not paginated renders through
  `@tanstack/react-virtual` (<https://tanstack.com/virtual/latest>), with
  `aria-setsize` and `aria-posinset` on each item, stable keys, and a first
  window rendered on the server. A list the server already pages does not
  need it.

## Devtools: development only

One TanStack Devtools panel (`@tanstack/react-devtools`) with the Router,
Query and Form plugins (<https://tanstack.com/devtools/latest>), all
devDependencies.

- **One loader imports it**, through a dynamic `import()` behind
  `import.meta.env.DEV`, inside `ClientOnly`. A production build drops the
  import; a CI check (planned) fails when a devtools chunk reaches the build
  output.
- **Off under automation:** the loader renders nothing when
  `navigator.webdriver` is set, so Playwright and axe see the app alone.
- A new devtools plugin goes in that one panel, never in a route or a
  component.

## Dev-only routes

A development-only route throws `notFound()` in `beforeLoad` unless a server
function that reads `NODE_ENV` at request time allows it, so the page is
served in development and in the e2e build and is a 404 in production
(ASVS 5.0 13.4.2). Never gate a page on `import.meta.env.DEV`; that is for code
the production bundle must not contain at all, such as the devtools.

## SSR hygiene

- No `window`, `document` or `localStorage` at module scope or during
  render; use an effect or `createClientOnlyFn`.
- Hydration must match: no `Date.now()` or random values in render output.
- `ssr: false` on a route is a last resort for a browser-only widget and needs
  a reason in the PR. The sample app's SMART client code runs in the browser,
  inside an effect, not by turning off SSR for its route.
