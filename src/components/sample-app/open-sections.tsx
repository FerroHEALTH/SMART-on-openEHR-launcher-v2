// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from "react";
import { readOpenSections, saveOpenSections } from "@/lib/sample-app/storage";

/** The detail sections of the session page, in the order the page shows them. */
export const DETAIL_SECTIONS = [
  { id: "server", title: "Server" },
  { id: "smart-configuration", title: "SMART configuration" },
  { id: "token-response", title: "Token response" },
  { id: "access-token", title: "Access token" },
  { id: "id-token", title: "ID token" },
  { id: "refresh-token", title: "Refresh token" },
  { id: "user", title: "User" },
  { id: "ehr", title: "EHR in context" },
  { id: "episode", title: "Episode in context" },
] as const;

/** The id of one detail section. */
export type SectionId = (typeof DETAIL_SECTIONS)[number]["id"];

/** Returns the element id a jump link targets for a section. */
export function sectionAnchor(id: SectionId): string {
  return `section-${id}`;
}

interface OpenSections {
  readonly isOpen: (id: SectionId) => boolean;
  readonly setOpen: (id: SectionId, open: boolean) => void;
  readonly setAll: (open: boolean) => void;
}

const OpenSectionsContext = createContext<OpenSections | undefined>(undefined);

/**
 * Holds which detail sections are open, kept in the tab's `sessionStorage` beside the session,
 * so a reload opens the same ones. Render it in the browser only: it reads the storage at once.
 */
export function OpenSectionsProvider({ children }: Readonly<{ children: ReactNode }>) {
  const [open, setOpenIds] = useState<ReadonlySet<string>>(
    () => new Set(readOpenSections(window.sessionStorage)),
  );
  const keep = useCallback((next: ReadonlySet<string>) => {
    saveOpenSections(window.sessionStorage, [...next]);
    setOpenIds(next);
  }, []);
  const value = useMemo<OpenSections>(
    () => ({
      isOpen: (id) => open.has(id),
      setOpen: (id, isOpen) => {
        const next = new Set(open);
        if (isOpen) next.add(id);
        else next.delete(id);
        keep(next);
      },
      setAll: (isOpen) => keep(new Set(isOpen ? DETAIL_SECTIONS.map((section) => section.id) : [])),
    }),
    [open, keep],
  );
  return <OpenSectionsContext value={value}>{children}</OpenSectionsContext>;
}

/** Returns the open state of the detail sections; call it inside {@link OpenSectionsProvider}. */
export function useOpenSections(): OpenSections {
  const value = useContext(OpenSectionsContext);
  if (value === undefined)
    throw new Error("useOpenSections needs an OpenSectionsProvider above it");
  return value;
}
