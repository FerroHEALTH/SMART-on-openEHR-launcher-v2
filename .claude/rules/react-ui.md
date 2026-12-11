---
paths:
  - "src/components/**"
  - "src/routes/**/*.tsx"
  - "src/styles/**"
  - "components.json"
  - "tests/e2e/**"
---

<!-- SPDX-FileCopyrightText: Cadasto B.V. -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# React UI: shadcn/ui, TanStack Form, WCAG 2.2 AA

The UI is React on TanStack Start, styled with Tailwind and built from
shadcn/ui components (`components.json`). Its screens are the launch form,
the EHR (patient), practitioner and episode pickers, the simulated EHR frame
that hosts a launched app, and the bundled sample app. The quality
requirement is **WCAG 2.2 level AA** (<https://www.w3.org/TR/WCAG22/>),
checked with axe and a keyboard pass (`testing.md`). The UI is in English.
Whether the launcher gets an i18n layer is not decided; until it does, keep
user-visible text in the component that shows it and set `lang="en"` on the
root document.

## 1. shadcn/ui owns the primitives

- **Add a component with the CLI**, never by hand-copying:
  `pnpm exec shadcn add <name>` (or through the `shadcn` MCP server). The
  component lands in `src/components/ui/`. Read the docs page of the component
  first (<https://ui.shadcn.com/docs/components>).
- **Never add shadcn's `form`** (react-hook-form); forms are TanStack Form
  (§2).
- **Blocks are composed per screen, never installed wholesale.** Add only
  what the screen uses.
- **Compose, do not fork.** Feature components in `src/components/<area>/`
  wrap the `ui/` primitives. Edit a file in `src/components/ui/` only for a
  defect or an accessibility fix, and say so in the PR.
- **Use the primitive that exists** before building one: `Field` for form
  fields, `Tabs` or `Accordion` for the launch options, `Dialog` for a
  picker, `Badge` for a status, `Sonner` for toasts, `Skeleton` for loading,
  `Table` for a picker that lists rows.
- **Styling is Tailwind utility classes and the theme tokens** in
  `src/styles/` (`bg-background`, `text-muted-foreground`,
  `text-destructive`). No inline `style`, no hex colours in components, no new
  CSS file per component. `cn()` from `@/lib/utils` merges classes.
- **Icons** come from `lucide-react` and are `aria-hidden` unless they are the
  only content of a control, which then carries an `aria-label`.

## 2. Forms: one form hook + shadcn Field + Zod

Every form, the launch form first, is built on one foundation under
`src/components/form/` (planned) made with TanStack Form's
`createFormHook`. Never call `useForm` or wire `Field`, `FieldLabel` and
`FieldError` by hand in a feature component.

- **One hook:** the app's form hook (`useAppForm`). `withForm` splits a large
  form into typed parts (`formOptions` shared by the form and its parts).
- **One Zod schema per form**, shared with the server function's validator
  or the search-param schema, so client and server refuse the same input.
  Validate with `validationLogic: revalidateLogic()` and
  `validators: { onDynamic: schema }`: nothing shows before the first submit,
  then each change revalidates.
- **Fields are registered components:** `form.AppField name="…"` renders a
  `TextField`, `TextareaField`, `SelectField`, `CheckboxField`,
  `CheckboxGroupField`, `RadioGroupField` or `SwitchField`. Each takes a
  `label` and an optional `description`, and wires the label,
  `aria-invalid`, `aria-describedby` (help text and error) and the error
  itself.
- **Form components:** inside `form.AppForm`, a submit button that subscribes
  to `isSubmitting` only (spinner, no double submit, focus to the first
  invalid control after a refused submit; never disabled while the form is
  merely invalid, which would hide the reason) and a form-level error at the
  top, focused when it appears.
- **The launch form mirrors the URL.** Its values parse from and serialise to
  the route's search params through the same schema, so a reload or a shared
  link restores the launch (WCAG 3.3.7, no redundant entry).
- **Scopes are entered as text and checked against the SMART on openEHR
  scope grammar** by the shared schema; an invalid scope names the token
  that failed and why.
- **Server refusals** map back to the field they concern, or to the top.
- **Granular subscriptions:** read form state with `useStore(form.store,
  selector)` or `form.Subscribe` and a selector that returns a primitive, so
  a keystroke renders only its own field.
- Every control has a visible label (WCAG 1.3.1, 3.3.2); a placeholder is
  never the label. Validation messages are specific and actionable ("The
  redirect URI must be an absolute https URL or a loopback http URL", never
  "Invalid input").

### The one exception: the protocol pages of the authorize flow

The simulated sign-in, consent, EHR choice and episode choice pages, and
the page that refuses an authorization request, are protocol pages: the
server answers each submission with the next page or an HTTP redirect to the
app. They are rendered to static HTML on the server
(`src/server/authorize/steps/render.tsx`, `src/server/authorize/page.tsx`)
and run no script, under a Content-Security-Policy that allows none (owner
decision on #21, recorded by #97). So they never use the form hook:

- **Native forms:** a `POST` with the sealed step token in a hidden field for
  a step, a `GET` that repeats the authorize parameters and the token for a
  search, filter, sort or page. The server re-checks every value against the
  request and the launch options and maps a refusal to its field or to the
  top of the page.
- **The `Field` primitives are wired by hand** (`FieldLabel`, `FieldError`,
  `aria-invalid`, `aria-describedby`) in `src/components/authorize-steps/`,
  with native `input`, `select` and `details` elements where a Radix
  primitive would need script (radio buttons, a collapsible). Nothing else
  may wire `Field` by hand.
- **The same accessibility bar:** axe, a keyboard-only journey and 320 px
  reflow on every one of these pages (`tests/e2e/authorize-steps.spec.ts`).

## 3. Accessibility (WCAG 2.2 AA)

Hold every screen to these; the e2e suite runs axe on every route
(`testing.md`).

- **Keyboard:** every action works with the keyboard alone, in a logical tab
  order, with a visible focus ring (2.1.1, 2.4.3, 2.4.7). No `onClick` on a
  `div`; use a `button` or a link.
- **Focus not obscured:** a sticky header or a toast never hides the focused
  control (2.4.11).
- **Target size:** every pointer target is at least 24 by 24 CSS px or has
  the spacing 2.5.8 allows. Nothing needs a drag to operate (2.5.7).
- **Structure:** one `h1` per page, headings in order, landmarks (`header`,
  `nav`, `main`), a skip link to `main` (1.3.1, 2.4.1). Every route sets a
  `title` through its `head()` (2.4.2).
- **Colour:** text contrast at least 4.5:1, large text and UI components at
  least 3:1 (1.4.3, 1.4.11). **Never carry meaning by colour alone** (1.4.1):
  a granted or refused scope, a launch error and a token's validity each show
  an icon and text as well.
- **The simulated EHR frame:** the `iframe` that hosts the launched app has a
  `title` naming the app (4.1.2), and the launcher's controls around it stay
  reachable by keyboard without entering the frame.
- **Simulated sign-in screens** (the practitioner or patient login the mock
  authorization server shows) ask for no transcription, puzzle or memory
  test (3.3.8), and allow paste and password managers.
- **Status and errors:** a dynamic result (a launch started, a token
  received, an error returned to the app) is announced through a live region
  (`role="status"` or the toast), and an error is identified in text (3.3.1).
- **Reflow and zoom:** usable at 320 CSS px wide and at 200% zoom without
  horizontal scrolling (1.4.4, 1.4.10). The decoded token and launch context
  wrap or scroll inside their own region, never the page.
- **Motion:** respect `prefers-reduced-motion` for animations.

## 4. The sandbox says what it is

- **Every page states that this is a test sandbox:** the tokens are signed
  with sandbox keys, the data is synthetic, and nothing here may be used
  against a production system or with real patient data.
- **Show the developer what happened.** The launcher shows the launch URL,
  the decoded launch context (`ehrId` and the rest), the granted scopes and
  the decoded access token, so a developer can compare them with what the
  app received. Copy buttons carry an accessible name and announce success.
- **Simulated errors are labelled.** When the developer picks a simulated
  error, the form and the frame say which error is active; a normal launch
  never shows one.
- **Names are product-neutral.** The UI never presents a FerroHEALTH product
  as part of the authorization flow; the CDR the proxy forwards to is named
  as configuration.

## 5. Performance

Load data in the route loader so SSR sends it with the HTML, page large
lists on the server, and keep client-only libraries (the sample app's SMART
client code, a JSON viewer) out of the critical path of the launch form.
