// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import {
  CircleCheckIcon,
  CircleHelpIcon,
  EyeOffIcon,
  KeyboardIcon,
  LockIcon,
  PencilIcon,
  SearchIcon,
  TriangleAlertIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import type { EhrSource, EhrState } from "@/lib/pickers/types";

function StatusBadge({
  icon,
  variant,
  children,
}: Readonly<{
  icon: ReactNode;
  variant: "secondary" | "outline" | "destructive";
  children: ReactNode;
}>) {
  return (
    <Badge variant={variant}>
      {icon}
      {children}
    </Badge>
  );
}

/**
 * Shows what the CDR said about an EHR, each flag as an icon and text (WCAG 1.4.1): queryable
 * or not, modifiable or not, a flag the launcher did not read, or missing from the CDR.
 */
export function EhrStatusBadges({
  state,
  source,
}: Readonly<{ state: EhrState; source: EhrSource }>) {
  return (
    <ul className="flex flex-wrap gap-1" aria-label="Status">
      {state.kind === "missing" ? (
        <li>
          <StatusBadge icon={<TriangleAlertIcon aria-hidden="true" />} variant="destructive">
            Missing from the CDR
          </StatusBadge>
        </li>
      ) : (
        <>
          <li>
            {state.isQueryable === null ? (
              <StatusBadge icon={<CircleHelpIcon aria-hidden="true" />} variant="outline">
                Queryable: not read
              </StatusBadge>
            ) : state.isQueryable ? (
              <StatusBadge icon={<CircleCheckIcon aria-hidden="true" />} variant="secondary">
                Queryable
              </StatusBadge>
            ) : (
              <StatusBadge icon={<EyeOffIcon aria-hidden="true" />} variant="outline">
                Not queryable
              </StatusBadge>
            )}
          </li>
          <li>
            {state.isModifiable === null ? (
              <StatusBadge icon={<CircleHelpIcon aria-hidden="true" />} variant="outline">
                Modifiable: not read
              </StatusBadge>
            ) : state.isModifiable ? (
              <StatusBadge icon={<PencilIcon aria-hidden="true" />} variant="secondary">
                Modifiable
              </StatusBadge>
            ) : (
              <StatusBadge icon={<LockIcon aria-hidden="true" />} variant="outline">
                Not modifiable
              </StatusBadge>
            )}
          </li>
        </>
      )}
      {source === "aql" ? (
        <li>
          <StatusBadge icon={<SearchIcon aria-hidden="true" />} variant="outline">
            Found by AQL
          </StatusBadge>
        </li>
      ) : null}
      {source === "typed" ? (
        <li>
          <StatusBadge icon={<KeyboardIcon aria-hidden="true" />} variant="outline">
            Typed by hand
          </StatusBadge>
        </li>
      ) : null}
    </ul>
  );
}
