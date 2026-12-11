// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { type ReactNode, useId } from "react";
import { cn } from "@/lib/utils";

/**
 * Groups a column of the launch form under a level-2 heading in the primary colour (no
 * specification governs this: our own design, #193). The section stays unnamed, so it adds no
 * landmark; a function child receives the heading's id to name a fieldset with it.
 */
export function FormSection({
  title,
  className,
  children,
}: Readonly<{
  title: string;
  className?: string;
  children: ReactNode | ((headingId: string) => ReactNode);
}>) {
  const headingId = useId();
  return (
    <section className={cn("flex min-w-0 flex-col gap-4", className)}>
      <h2
        id={headingId}
        className="border-b border-border pb-2 font-heading text-base font-semibold text-primary"
      >
        {title}
      </h2>
      {typeof children === "function" ? children(headingId) : children}
    </section>
  );
}
