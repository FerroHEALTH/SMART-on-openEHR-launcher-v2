// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { ComponentProps, ReactNode } from "react";
import { FieldContent, FieldDescription, FieldLabel } from "@/components/ui/field";
import { cn } from "@/lib/utils";
import { STEP_TOKEN_FIELD } from "./view";

/**
 * A native `POST` form of a step page, carrying the sealed step token back to the server.
 *
 * The step pages run no script, so the browser submits the form itself and the server answers
 * with the next page or the redirect to the app.
 */
export function StepForm({
  action,
  token,
  className,
  children,
}: Readonly<{ action: string; token: string; className?: string; children: ReactNode }>) {
  return (
    <form method="post" action={action} className={className}>
      <input type="hidden" name={STEP_TOKEN_FIELD} value={token} />
      {children}
    </form>
  );
}

/**
 * A native radio button, in the theme's primary colour with a visible focus ring. The step pages
 * run no script, so they cannot use the Radix radio of `ui/radio-group`.
 */
export function NativeRadio({ className, ...props }: Omit<ComponentProps<"input">, "type">) {
  return (
    <input
      type="radio"
      className={cn(
        "size-4 shrink-0 accent-primary outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      {...props}
    />
  );
}

/**
 * One item of a radio list as a choice card: the whole card is the label, so it is a large
 * target (WCAG 2.2 SC 2.5.8), and its border marks the picked item besides the radio itself.
 */
export function ChoiceCard({
  id,
  name,
  value,
  label,
  detail,
  checked,
  disabled = false,
  describedBy,
}: Readonly<{
  id: string;
  name: string;
  value: string;
  label: ReactNode;
  detail?: ReactNode;
  checked: boolean;
  disabled?: boolean;
  describedBy?: string;
}>) {
  return (
    <FieldLabel
      htmlFor={id}
      className="w-full rounded-lg border p-3 has-checked:border-primary/40 has-checked:bg-primary/5 has-focus-visible:border-ring has-focus-visible:ring-3 has-focus-visible:ring-ring/50"
    >
      <NativeRadio
        id={id}
        name={name}
        value={value}
        defaultChecked={checked}
        disabled={disabled}
        aria-describedby={describedBy}
        className="mt-0.5"
      />
      <FieldContent>
        <span className="font-medium wrap-anywhere">{label}</span>
        {detail === undefined ? null : (
          <FieldDescription className="wrap-anywhere">{detail}</FieldDescription>
        )}
      </FieldContent>
    </FieldLabel>
  );
}
