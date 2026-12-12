// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { type ReactNode, useId } from "react";

/** Lays the fields of a step out in one column, and in two from the `md` breakpoint. */
export const STEP_GRID = "grid content-start gap-6 md:grid-cols-2 md:gap-x-10";

/**
 * One numbered step of the launch page under a level-2 heading (no specification governs this:
 * our own design, U1). The heading names the section, so each step is a region a screen reader
 * can jump to; a function child receives the heading's id to name a fieldset with it.
 */
export function StepSection({
  step,
  title,
  children,
}: Readonly<{
  step: number;
  title: string;
  children: ReactNode | ((headingId: string) => ReactNode);
}>) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="flex min-w-0 flex-col gap-5">
      <h2
        id={headingId}
        className="flex items-center gap-3 border-b border-border pb-2 font-heading text-lg font-semibold text-primary"
      >
        <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-sm text-primary-foreground">
          {step}
        </span>{" "}
        {title}
      </h2>
      {typeof children === "function" ? children(headingId) : children}
    </section>
  );
}
