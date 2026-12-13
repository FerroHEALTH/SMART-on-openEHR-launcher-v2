// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { useStore } from "@tanstack/react-form";
import { useSuspenseQuery } from "@tanstack/react-query";
import { CircleAlertIcon } from "lucide-react";
import { type ReactNode, Suspense, useId, useMemo } from "react";
import { withForm } from "@/components/form/app-form";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { pickerCdrOf } from "@/lib/launch/form-values";
import type { RemoteCdrChoice } from "@/lib/launch/options";
import { cdrAboutText, cdrProblemText } from "@/lib/pickers/cdr-about";
import { pickerQueries } from "@/server/pickers/queries";
import { siteQueries } from "@/server/site/queries";
import { CopyButton } from "./copy-button";
import { launchFormOptions } from "./launch-form-options";

function Row({ term, children }: Readonly<{ term: string; children: ReactNode }>) {
  return (
    <>
      {/* Each line is 28 px, the copy button's height, so a label, a value and a button align. */}
      <dt className="text-sm text-muted-foreground sm:flex sm:min-h-7 sm:items-center">{term}</dt>
      <dd className="mb-1 flex min-w-0 items-start gap-1 sm:mb-0">{children}</dd>
    </>
  );
}

function UrlRow({ term, value, what }: Readonly<{ term: string; value: string; what: string }>) {
  return (
    <Row term={term}>
      <code className="my-0.5 min-w-0 flex-1 rounded-md bg-muted px-2 py-1 font-mono text-xs break-all">
        {value}
      </code>
      <CopyButton value={value} what={what} />
    </Row>
  );
}

function CdrValue({ cdr }: Readonly<{ cdr: RemoteCdrChoice | undefined }>) {
  const { data, refetch, isFetching } = useSuspenseQuery(pickerQueries.cdrAbout(cdr));
  if (!data.ok) {
    return (
      <div className="flex flex-col items-start gap-1" aria-busy={isFetching}>
        <p className="flex items-start gap-1.5 py-1 text-sm text-destructive">
          <CircleAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span className="min-w-0 break-words">{cdrProblemText(data.problem)}</span>
        </p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={isFetching}
          onClick={() => {
            void refetch();
          }}
        >
          {isFetching ? <Spinner aria-hidden="true" /> : null}
          Try again
        </Button>
      </div>
    );
  }
  const text = cdrAboutText(data);
  return (
    <p className="min-w-0 py-1 text-sm break-words">
      <span className="font-medium">{text.name}</span>{" "}
      <span className="text-muted-foreground">({text.detail})</span>
    </p>
  );
}

/**
 * "What your app connects to": the simulated authorization server with its issuer and discovery
 * URL, and the openEHR API through the launcher's proxy with the CDR behind it, named from its
 * `OPTIONS /` answer (docs/architecture.md section 3.13, U1 and U2). It follows a CDR the
 * developer checked under "More options", whose sealed descriptor lives in the form alone.
 */
export const ConnectsToStrip = withForm({
  ...launchFormOptions,
  render: function ConnectsToStripRender({ form }) {
    const descriptor = useStore(form.store, (state) => state.values.cdrDescriptor);
    const auth = useStore(form.store, (state) => state.values.cdrAuth);
    const cdr = useMemo(
      () => pickerCdrOf({ cdrDescriptor: descriptor, cdrAuth: auth }),
      [descriptor, auth],
    );
    return <Strip cdr={cdr} />;
  },
});

function Strip({ cdr }: Readonly<{ cdr: RemoteCdrChoice | undefined }>) {
  const { data: endpoints } = useSuspenseQuery(siteQueries.endpoints());
  const headingId = useId();
  const authId = useId();
  const dataId = useId();
  return (
    <section
      aria-labelledby={headingId}
      className="mb-8 flex flex-col gap-3 rounded-lg border border-border bg-card p-4"
    >
      <h2 id={headingId} className="font-heading text-base font-semibold">
        What your app connects to
      </h2>
      <div className="grid gap-4 lg:grid-cols-2 lg:gap-x-10">
        <div className="flex min-w-0 flex-col gap-1">
          <h3 id={authId} className="text-sm font-semibold">
            Sign-in and consent{" "}
            <span className="font-normal text-muted-foreground">simulated by this launcher</span>
          </h3>
          <dl
            aria-labelledby={authId}
            className="grid grid-cols-1 gap-x-3 sm:grid-cols-[5.5rem_minmax(0,1fr)] sm:gap-y-1"
          >
            <UrlRow term="Issuer" value={endpoints.issuer} what="launcher's issuer" />
            <UrlRow term="Discovery" value={endpoints.discoveryUrl} what="discovery URL" />
          </dl>
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <h3 id={dataId} className="text-sm font-semibold">
            Data{" "}
            <span className="font-normal text-muted-foreground">
              synthetic demo data in a real openEHR CDR, through the launcher's proxy
            </span>
          </h3>
          <dl
            aria-labelledby={dataId}
            className="grid grid-cols-1 gap-x-3 sm:grid-cols-[5.5rem_minmax(0,1fr)] sm:gap-y-1"
          >
            <UrlRow term="openEHR API" value={endpoints.proxyBaseUrl} what="openEHR API base URL" />
            <Row term="CDR">
              <div aria-live="polite" className="min-w-0 flex-1">
                <Suspense
                  fallback={<Skeleton aria-label="Reading the CDR" className="mt-1 h-5 w-48" />}
                >
                  <CdrValue cdr={cdr} />
                </Suspense>
              </div>
            </Row>
          </dl>
        </div>
      </div>
    </section>
  );
}
