// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { useDebouncedValue } from "@tanstack/react-pacer";
import { useQueryClient } from "@tanstack/react-query";
import { ChevronRightIcon, InfoIcon, SearchXIcon, UsersIcon, XIcon } from "lucide-react";
import { type Ref, useState } from "react";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Pagination, PaginationContent, PaginationItem } from "@/components/ui/pagination";
import { type EhrId, ehrIdSchema } from "@/lib/launch/ids";
import {
  DEFAULT_SORT,
  type EhrSort,
  type EhrSortKey,
  type EhrFilters as Filters,
  filterEhrs,
  NO_FILTERS,
  pageOf,
  sortEhrs,
} from "@/lib/pickers/ehr-browse";
import type { EhrDiscovery, PickerEhr } from "@/lib/pickers/types";
import { err, ok } from "@/lib/result";
import { pickerQueries } from "@/server/pickers/queries";
import { CdrProblemAlert } from "./cdr-problem-alert";
import { EhrFilters } from "./ehr-filters";
import { ehrLabel } from "./ehr-labels";
import { type EhrSelectMode, EhrTable } from "./ehr-table";
import { IdEntry } from "./id-entry";
import { usePickerCdr } from "./picker-cdr";
import { useEhrRows } from "./use-ehr-rows";

/** Rows on one page of the EHR picker. */
export const EHR_PAGE_SIZE = 10;

/** The props of {@link EhrBrowser}: a controlled selection of `ehr_id`s. */
export interface EhrBrowserProps {
  readonly mode: EhrSelectMode;
  readonly value: readonly EhrId[];
  readonly onChange: (next: EhrId[]) => void;
  /** Shows only the picked EHRs. */
  readonly pickedOnly?: boolean;
  /** Receives the search input, so a dialog can focus it when it opens. */
  readonly searchRef?: Ref<HTMLInputElement> | undefined;
}

/**
 * The EHR last added by `ehr_id`: what the live region says of it, and whether its control still
 * waits for the focus.
 */
interface AddedEhr {
  readonly ehrId: EhrId;
  readonly notice: string;
  readonly focus: boolean;
}

function DiscoveryNote({ discovery }: Readonly<{ discovery: EhrDiscovery }>) {
  if (discovery.mode === "fixture") {
    return null;
  }
  const { outcome } = discovery;
  if (!outcome.ok) {
    return (
      <CdrProblemAlert
        title="AQL discovery failed; the list shows the fixture's EHRs only"
        problem={outcome.problem}
      />
    );
  }
  return (
    <Collapsible className="text-sm text-muted-foreground">
      <p className="flex flex-wrap items-center gap-x-1">
        <InfoIcon aria-hidden="true" className="size-4" />
        This list includes EHRs found by AQL. It shows at most {outcome.limit}. A not-queryable EHR
        shows only when the fixture names it.
        {outcome.truncated
          ? ` The CDR holds more than ${outcome.limit}; add another by its ehr_id.`
          : null}
        <CollapsibleTrigger asChild>
          <Button type="button" variant="link" size="sm" className="group h-6 px-1">
            Why
            <ChevronRightIcon aria-hidden="true" className="group-data-[state=open]:rotate-90" />
          </Button>
        </CollapsibleTrigger>
      </p>
      <CollapsibleContent className="pt-1">
        AQL discovery runs a population query over every EHR of the CDR, and a CDR leaves out an EHR
        whose EHR_STATUS says it is not queryable. Add such an EHR by its ehr_id.
      </CollapsibleContent>
    </Collapsible>
  );
}

/**
 * The body of the EHR picker: search, filters, a sortable and paged table, and an `ehr_id` added
 * by hand. The dialog and the in-flow EHR choice both render it.
 *
 * It reads the EHR list through the Query cache; a route that shows it warms
 * `pickerQueries.ehrList()` in its loader.
 */
export function EhrBrowser({
  mode,
  value,
  onChange,
  pickedOnly = false,
  searchRef,
}: EhrBrowserProps) {
  const queryClient = useQueryClient();
  const cdr = usePickerCdr();
  const { list, data } = useEhrRows(value);
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [sort, setSort] = useState<EhrSort>(DEFAULT_SORT);
  const [page, setPage] = useState(1);
  const [added, setAdded] = useState<AddedEhr | null>(null);
  const [debouncedQuery] = useDebouncedValue(filters.query, { wait: 200 });
  // A cleared search applies at once, so a row revealed by clearing it is on the page at once.
  const query = filters.query === "" ? "" : debouncedQuery;
  const selected = new Set<string>(value);

  const matched = data.ok
    ? sortEhrs(
        filterEhrs(pickedOnly ? data.rows.filter((ehr) => selected.has(ehr.ehrId)) : data.rows, {
          ...filters,
          query,
        }),
        sort,
      )
    : [];
  const shown = pageOf(matched, page, EHR_PAGE_SIZE);
  const total = data.ok ? data.rows.length : 0;
  const [status] = useDebouncedValue(
    `Showing ${matched.length} of ${total} EHRs, ${value.length} picked.`,
    { wait: 400 },
  );

  if (!data.ok) {
    return (
      <CdrProblemAlert
        title="The EHR list could not be read"
        problem={data.problem}
        onRetry={() => void list.refetch()}
        retrying={list.isFetching}
      />
    );
  }

  const rows = data.rows;
  function changeFilters(next: Filters) {
    setFilters(next);
    setPage(1);
    setAdded(null);
  }
  function changePage(next: number) {
    setPage(next);
    setAdded(null);
  }
  function toggle(ehrId: EhrId, on: boolean) {
    const rest = value.filter((id) => id !== ehrId);
    onChange(on ? [...rest, ehrId] : rest);
  }
  function toggleShown(on: boolean) {
    const ids = shown.rows
      .filter((ehr) => ehr.state.kind !== "missing" || selected.has(ehr.ehrId))
      .map((ehr) => ehr.ehrId);
    const rest = value.filter((id) => !ids.includes(id));
    onChange(on ? [...rest, ...ids] : rest);
  }
  function changeSort(key: EhrSortKey) {
    setAdded(null);
    setSort((current) =>
      current.key === key
        ? { key, direction: current.direction === "ascending" ? "descending" : "ascending" }
        : { key, direction: "ascending" },
    );
  }
  async function checkTyped(ehrId: EhrId): Promise<string | null> {
    if (selected.has(ehrId)) {
      // accept shows a picked EHR that has a row; one the CDR has not confirmed has none to show.
      return rows.some((row) => row.ehrId === ehrId) ? null : `The EHR ${ehrId} is already picked.`;
    }
    const result = await queryClient.fetchQuery(pickerQueries.ehrCheck(ehrId, cdr));
    return result.ok ? null : result.problem.message;
  }
  // NOTE: no specification governs this: our own design (#165). An EHR typed by ehr_id is shown,
  // picked before or now: hiding filters are cleared, the page turns to it, its control takes focus.
  function accept(ehrId: EhrId) {
    const already = selected.has(ehrId);
    const next = already ? [...value] : mode === "single" ? [ehrId] : [...value, ehrId];
    if (!already) {
      onChange(next);
    }
    const checked = queryClient.getQueryData(pickerQueries.ehrCheck(ehrId).queryKey);
    const ehr: PickerEhr | undefined =
      rows.find((row) => row.ehrId === ehrId) ?? (checked?.ok === true ? checked.ehr : undefined);
    if (ehr === undefined) {
      return;
    }
    const picked = new Set<string>(next);
    const all = rows.some((row) => row.ehrId === ehrId) ? rows : [...rows, ehr];
    const cleared = filterEhrs([ehr], filters).length === 0;
    const shownFilters = cleared ? NO_FILTERS : filters;
    const ordered = sortEhrs(
      filterEhrs(pickedOnly ? all.filter((row) => picked.has(row.ehrId)) : all, shownFilters),
      sort,
    );
    const index = ordered.findIndex((row) => row.ehrId === ehrId);
    const onPage = Math.floor(Math.max(index, 0) / EHR_PAGE_SIZE) + 1;
    const pages = Math.max(1, Math.ceil(ordered.length / EHR_PAGE_SIZE));
    setFilters(shownFilters);
    setPage(onPage);
    setAdded({
      ehrId,
      focus: true,
      notice:
        (already
          ? `${ehrLabel(ehr)} is already picked, on page ${onPage} of ${pages}.`
          : `Added and picked ${ehrLabel(ehr)}, on page ${onPage} of ${pages}.`) +
        (cleared ? " The search and the filters are cleared to show it." : ""),
    });
  }

  const unresolved = pickedOnly || filters.query === "" ? data.unresolved : [];
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <EhrFilters value={filters} onChange={changeFilters} searchRef={searchRef} />
      <DiscoveryNote discovery={data.discovery} />
      <div aria-busy={list.isFetching} className="min-w-0 overflow-x-auto">
        {total === 0 && unresolved.length === 0 ? (
          <Empty className="border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <UsersIcon aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>The CDR holds no EHRs to offer</EmptyTitle>
              <EmptyDescription>
                The fixture names no EHR and AQL discovery found none. Add an EHR by its ehr_id
                below.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : matched.length === 0 && unresolved.length === 0 ? (
          <Empty className="border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <SearchXIcon aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>
                {filters.query.trim() === ""
                  ? "No EHR matches these filters"
                  : `No EHR matches “${filters.query.trim()}”`}
              </EmptyTitle>
              <EmptyDescription>Change the search or the filters, or clear them.</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button type="button" variant="outline" onClick={() => changeFilters(NO_FILTERS)}>
                <XIcon aria-hidden="true" />
                Clear filters
              </Button>
            </EmptyContent>
          </Empty>
        ) : (
          <EhrTable
            mode={mode}
            rows={shown.rows}
            unresolved={unresolved}
            selected={selected}
            onToggle={toggle}
            onPickOnly={(ehrId) => onChange([ehrId])}
            onToggleShown={toggleShown}
            sort={sort}
            onSort={changeSort}
            focusEhrId={added?.focus === true ? added.ehrId : null}
            onFocused={() => setAdded((current) => current && { ...current, focus: false })}
          />
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-sm">
          <p role="status" className="text-muted-foreground">
            {status}
          </p>
          <p role="status">{added?.notice}</p>
        </div>
        {shown.pages > 1 ? (
          <Pagination className="mx-0 w-auto" aria-label="Pages of EHRs">
            <PaginationContent>
              <PaginationItem>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label="Previous page"
                  disabled={shown.page === 1}
                  onClick={() => changePage(shown.page - 1)}
                >
                  <ChevronRightIcon aria-hidden="true" className="rotate-180" />
                </Button>
              </PaginationItem>
              <PaginationItem>
                <span className="px-2 text-sm">
                  Page {shown.page} of {shown.pages}
                </span>
              </PaginationItem>
              <PaginationItem>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label="Next page"
                  disabled={shown.page === shown.pages}
                  onClick={() => changePage(shown.page + 1)}
                >
                  <ChevronRightIcon aria-hidden="true" />
                </Button>
              </PaginationItem>
            </PaginationContent>
          </Pagination>
        ) : null}
      </div>
      <Collapsible>
        <CollapsibleTrigger asChild>
          <Button type="button" variant="ghost" className="group -ml-2.5">
            <ChevronRightIcon aria-hidden="true" className="group-data-[state=open]:rotate-90" />
            Add an EHR by its ehr_id
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent className="pt-2">
          <IdEntry
            label="ehr_id"
            description="The launcher reads the EHR from the CDR before it adds it. An ehr_id is a UUID, such as 7d44b88c-4199-4bad-97dc-d78268e01398."
            buttonLabel="Add EHR"
            parse={(text) => {
              const parsed = ehrIdSchema.safeParse(text);
              return parsed.success
                ? ok(parsed.data)
                : err("Type an ehr_id in the 8-4-4-4-12 hex form of a UUID.");
            }}
            check={checkTyped}
            onAccept={accept}
          />
        </CollapsibleContent>
      </Collapsible>
    </div>
  );
}
