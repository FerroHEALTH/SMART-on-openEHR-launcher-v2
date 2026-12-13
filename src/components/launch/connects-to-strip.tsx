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
import { launchFormOptions } from "./launch-form-options";

function Row({ term, children }: Readonly<{ term: string; children: ReactNode }>) {
  return (
    <>
      <dt className="text-sm font-semibold">{term}</dt>
      <dd className="mb-1 min-w-0 text-sm sm:mb-0">{children}</dd>
    </>
  );
}

function CdrValue({ cdr }: Readonly<{ cdr: RemoteCdrChoice | undefined }>) {
  const { data, refetch, isFetching } = useSuspenseQuery(pickerQueries.cdrAbout(cdr));
  if (!data.ok) {
    return (
      <div className="flex flex-col items-start gap-1" aria-busy={isFetching}>
        <p className="flex items-start gap-1.5 text-destructive">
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
    <p className="min-w-0 break-words">
      <span className="font-medium">{text.name}</span>{" "}
      <span className="text-muted-foreground">({text.detail})</span>
    </p>
  );
}

/**
 * "What your app connects to": which parts of a launch this launcher simulates and which are
 * real, and the CDR behind the proxy, named from its `OPTIONS /` answer (docs/architecture.md
 * section 3.13, U1 and U2). It shows no URL: step 4 lists the URLs of the chosen launch. It
 * follows a CDR the developer checked under "More options", whose sealed descriptor lives in the
 * form alone.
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
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      className="mb-8 flex flex-col gap-3 rounded-lg border border-border bg-card p-4"
    >
      <h2 id={headingId} className="font-heading text-base font-semibold">
        What your app connects to
      </h2>
      <dl
        aria-labelledby={headingId}
        className="grid grid-cols-1 gap-x-4 sm:grid-cols-[max-content_minmax(0,1fr)] sm:gap-y-1"
      >
        <Row term="Sign-in and consent">simulated by this launcher</Row>
        <Row term="Data">
          synthetic demo data in a real openEHR CDR, through the launcher&rsquo;s proxy
        </Row>
        <Row term="CDR">
          <div aria-live="polite" className="min-w-0">
            <Suspense
              fallback={
                <>
                  <Skeleton aria-hidden="true" className="mt-0.5 h-5 w-48" />
                  <span className="sr-only">Reading the CDR</span>
                </>
              }
            >
              <CdrValue cdr={cdr} />
            </Suspense>
          </div>
        </Row>
      </dl>
    </section>
  );
}
