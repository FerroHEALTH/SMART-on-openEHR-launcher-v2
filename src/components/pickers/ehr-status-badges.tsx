// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import {
  EyeOffIcon,
  HeartOffIcon,
  KeyboardIcon,
  LockIcon,
  SearchIcon,
  TriangleAlertIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import type { EhrSource, EhrState } from "@/lib/pickers/types";

interface Exception {
  readonly key: string;
  readonly icon: ReactNode;
  readonly variant: "outline" | "destructive" | "warning";
  readonly text: string;
}

function exceptionsOf(state: EhrState, source: EhrSource, deceased: boolean): Exception[] {
  const found: Exception[] = [];
  if (deceased) {
    found.push({
      key: "deceased",
      icon: <HeartOffIcon aria-hidden="true" />,
      variant: "warning",
      text: "Deceased",
    });
  }
  if (state.kind === "missing") {
    found.push({
      key: "missing",
      icon: <TriangleAlertIcon aria-hidden="true" />,
      variant: "destructive",
      text: "Missing on the CDR",
    });
  } else {
    if (state.isQueryable === false) {
      found.push({
        key: "queryable",
        icon: <EyeOffIcon aria-hidden="true" />,
        variant: "outline",
        text: "Left out of AQL results (is_queryable is false)",
      });
    }
    if (state.isModifiable === false) {
      found.push({
        key: "modifiable",
        icon: <LockIcon aria-hidden="true" />,
        variant: "outline",
        text: "Read-only (is_modifiable is false)",
      });
    }
  }
  if (source === "aql") {
    found.push({
      key: "aql",
      icon: <SearchIcon aria-hidden="true" />,
      variant: "outline",
      text: "Found on the CDR",
    });
  }
  if (source === "typed") {
    found.push({
      key: "typed",
      icon: <KeyboardIcon aria-hidden="true" />,
      variant: "outline",
      text: "Added by ehr_id",
    });
  }
  return found;
}

/**
 * Shows only what sets an EHR apart, each as an icon and text (WCAG 1.4.1): a deceased patient,
 * left out of AQL results, read-only, missing on the CDR with the CDR's answer, found on the CDR
 * by AQL discovery, or added by `ehr_id`. A normal EHR shows nothing. Each badge says what the
 * flag means for the app first and names the `EHR_STATUS` field once (#195).
 */
export function EhrStatusBadges({
  state,
  source,
  deceased = false,
}: Readonly<{ state: EhrState; source: EhrSource; deceased?: boolean }>) {
  const exceptions = exceptionsOf(state, source, deceased);
  if (exceptions.length === 0) {
    return null;
  }
  return (
    <div className="flex flex-col gap-1">
      <ul className="flex flex-wrap gap-1">
        {exceptions.map((exception) => (
          <li key={exception.key}>
            <Badge
              variant={exception.variant === "warning" ? "outline" : exception.variant}
              className={
                exception.variant === "warning"
                  ? "border-transparent bg-warning-ground text-warning"
                  : undefined
              }
            >
              {exception.icon}
              {exception.text}
            </Badge>
          </li>
        ))}
      </ul>
      {state.kind === "missing" ? (
        <p className="text-xs text-muted-foreground">{state.detail}</p>
      ) : null}
    </div>
  );
}
