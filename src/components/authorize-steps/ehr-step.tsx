// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import {
  ArrowDownIcon,
  ArrowUpDownIcon,
  ArrowUpIcon,
  CircleAlertIcon,
  InfoIcon,
  RotateCwIcon,
  SearchXIcon,
  UsersIcon,
  XIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { CdrProblemAlert } from "@/components/pickers/cdr-problem-alert";
import { ehrLabel, SEX_LABEL } from "@/components/pickers/ehr-labels";
import { EhrStatusBadges } from "@/components/pickers/ehr-status-badges";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { FieldError } from "@/components/ui/field";
import {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationNext,
  PaginationPrevious,
} from "@/components/ui/pagination";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { filterEhrs, hasFilters, pageOf, shortEhrId, sortEhrs } from "@/lib/pickers/ehr-browse";
import {
  DEFAULT_BROWSE,
  type EhrBrowse,
  ehrBrowseParams,
  nextSort,
} from "@/lib/pickers/ehr-browse-params";
import { type EhrDiscovery, formatPersonName, type PickerEhr } from "@/lib/pickers/types";
import { EhrBrowseForm } from "./ehr-browse-form";
import { NativeRadio, StepForm } from "./step-controls";
import { TypedIdForm } from "./typed-id-form";
import { type EhrPickerView, type SelfLink, selfHref } from "./view";

/** Rows on one page of the in-flow EHR picker, as in the launch form's picker. */
const PAGE_SIZE = 10;

const LIST_ERROR_ID = "ehr-list-error";

function browseHref(self: SelfLink, browse: EhrBrowse): string {
  return selfHref(self, ehrBrowseParams(browse));
}

function SortHeader({
  sortKey,
  self,
  browse,
  children,
}: Readonly<{
  sortKey: "name" | "age";
  self: SelfLink;
  browse: EhrBrowse;
  children: string;
}>) {
  const active = browse.sort.key === sortKey;
  const Icon = !active
    ? ArrowUpDownIcon
    : browse.sort.direction === "ascending"
      ? ArrowUpIcon
      : ArrowDownIcon;
  return (
    <TableHead aria-sort={active ? browse.sort.direction : "none"}>
      <Button asChild variant="ghost" size="sm" className="-ml-2.5">
        <a href={browseHref(self, { ...browse, sort: nextSort(browse.sort, sortKey), page: 1 })}>
          <span className="sr-only">Sort by </span>
          {children}
          <Icon aria-hidden="true" />
        </a>
      </Button>
    </TableHead>
  );
}

function EhrRow({ ehr, invalid }: Readonly<{ ehr: PickerEhr; invalid: boolean }>) {
  const id = `ehr-${ehr.ehrId}`;
  const name = ehr.display === null ? null : formatPersonName(ehr.display.name);
  return (
    <TableRow>
      <TableCell>
        <NativeRadio
          id={id}
          name="ehrId"
          value={ehr.ehrId}
          disabled={ehr.state.kind === "missing"}
          aria-label={`Select ${ehrLabel(ehr)}`}
          aria-describedby={invalid ? LIST_ERROR_ID : undefined}
          className="m-1"
        />
      </TableCell>
      <TableCell className="whitespace-normal">
        {name === null ? (
          <span className="text-muted-foreground">No display data</span>
        ) : (
          <label htmlFor={id} className="flex flex-col">
            <span className="font-medium wrap-anywhere">{name}</span>
            {ehr.display?.note ? (
              <span className="text-xs text-muted-foreground">{ehr.display.note}</span>
            ) : null}
          </label>
        )}
      </TableCell>
      <TableCell>{ehr.display === null ? null : SEX_LABEL[ehr.display.sex]}</TableCell>
      <TableCell>
        {ehr.display === null ? null : (
          <div className="flex flex-col">
            <span>
              {ehr.display.age}
              <span className="sr-only">, born {ehr.display.birthDate}</span>
            </span>
            <span aria-hidden="true" className="hidden text-xs text-muted-foreground md:inline">
              {ehr.display.birthDate}
            </span>
          </div>
        )}
      </TableCell>
      <TableCell>
        <code className="font-mono text-xs">
          <span aria-hidden="true">{shortEhrId(ehr.ehrId)}</span>
          <span className="sr-only">{ehr.ehrId}</span>
        </code>
      </TableCell>
      <TableCell className="whitespace-normal">
        <EhrStatusBadges state={ehr.state} source={ehr.source} />
      </TableCell>
    </TableRow>
  );
}

function DiscoveryNote({ discovery }: Readonly<{ discovery: EhrDiscovery }>) {
  if (discovery.mode === "fixture") return null;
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
    <details className="text-sm text-muted-foreground">
      <summary className="inline-flex min-h-6 cursor-pointer items-center gap-1 rounded-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
        <InfoIcon aria-hidden="true" className="size-4" />
        This list includes EHRs found by AQL. A not-queryable EHR shows only when the fixture names
        it. Why?
      </summary>
      <p className="pt-1">
        AQL discovery runs a population query over every EHR of the CDR, and a CDR leaves out an EHR
        whose EHR_STATUS says it is not queryable. Add such an EHR by its ehr_id.
        {outcome.truncated
          ? ` The query found more than ${outcome.found} EHRs; the list shows the first ${outcome.found}.`
          : null}
      </p>
    </details>
  );
}

function EmptyState({
  icon,
  title,
  description,
  action,
}: Readonly<{ icon: ReactNode; title: string; description: string; action?: ReactNode }>) {
  return (
    <Empty className="border">
      <EmptyHeader>
        <EmptyMedia variant="icon">{icon}</EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{description}</EmptyDescription>
      </EmptyHeader>
      {action === undefined ? null : <EmptyContent>{action}</EmptyContent>}
    </Empty>
  );
}

function Pager({
  self,
  browse,
  page,
  pages,
}: Readonly<{ self: SelfLink; browse: EhrBrowse; page: number; pages: number }>) {
  if (pages <= 1) return null;
  return (
    <Pagination className="mx-0 w-auto" aria-label="Pages of EHRs">
      <PaginationContent>
        {page > 1 ? (
          <PaginationItem>
            <PaginationPrevious href={browseHref(self, { ...browse, page: page - 1 })} />
          </PaginationItem>
        ) : null}
        <PaginationItem>
          <span className="px-2 text-sm">
            Page {page} of {pages}
          </span>
        </PaginationItem>
        {page < pages ? (
          <PaginationItem>
            <PaginationNext href={browseHref(self, { ...browse, page: page + 1 })} />
          </PaginationItem>
        ) : null}
      </PaginationContent>
    </Pagination>
  );
}

function EhrList({ view }: Readonly<{ view: EhrPickerView }>) {
  const { list, browse, self } = view;
  if (!list.ok) {
    return (
      <div className="flex flex-col gap-2">
        <CdrProblemAlert title="The EHR list could not be read" problem={list.problem} />
        <div>
          <Button asChild variant="outline" size="sm">
            <a href={browseHref(self, browse)}>
              <RotateCwIcon aria-hidden="true" />
              Try again
            </a>
          </Button>
        </div>
      </div>
    );
  }
  const matched = sortEhrs(filterEhrs(list.ehrs, browse.filters), browse.sort);
  const shown = pageOf(matched, browse.page, PAGE_SIZE);
  const listProblem = view.problem?.typed === true ? undefined : view.problem;
  const query = browse.filters.query.trim();
  return (
    <StepForm action={view.action} token={view.token} className="flex flex-col gap-4">
      <DiscoveryNote discovery={list.discovery} />
      {listProblem === undefined ? null : (
        <FieldError id={LIST_ERROR_ID}>{listProblem.message}</FieldError>
      )}
      {list.ehrs.length === 0 ? (
        <EmptyState
          icon={<UsersIcon aria-hidden="true" />}
          title="The CDR holds no EHRs to offer"
          description="The fixture names no EHR and AQL discovery found none. Add an EHR by its ehr_id below."
        />
      ) : matched.length === 0 ? (
        <EmptyState
          icon={<SearchXIcon aria-hidden="true" />}
          title={query === "" ? "No EHR matches these filters" : `No EHR matches “${query}”`}
          description="Change the search or the filters, or clear them."
          action={
            <Button asChild variant="outline">
              <a href={browseHref(self, { ...DEFAULT_BROWSE, sort: browse.sort })}>
                <XIcon aria-hidden="true" />
                Clear filters
              </a>
            </Button>
          }
        />
      ) : (
        <div className="min-w-0 overflow-x-auto">
          <Table>
            <TableCaption className="sr-only">
              {view.named ? "The EHRs this launch names" : "EHRs of the configured CDR"}
            </TableCaption>
            <TableHeader>
              <TableRow>
                <TableHead className="w-10">
                  <span className="sr-only">Select</span>
                </TableHead>
                <SortHeader sortKey="name" self={self} browse={browse}>
                  Name
                </SortHeader>
                <TableHead>Sex</TableHead>
                <SortHeader sortKey="age" self={self} browse={browse}>
                  Age
                </SortHeader>
                <TableHead>ehr_id</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.rows.map((ehr) => (
                <EhrRow key={ehr.ehrId} ehr={ehr} invalid={listProblem !== undefined} />
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          Showing {shown.rows.length} of {matched.length} matching EHRs
          {hasFilters(browse.filters) ? `, ${list.ehrs.length} in all` : ""}.
        </p>
        <Pager self={self} browse={browse} page={shown.page} pages={shown.pages} />
      </div>
      <div>
        <Button type="submit">Continue</Button>
      </div>
    </StepForm>
  );
}

/**
 * The in-flow EHR choice (SMART on openEHR, "Context Selection"): the EHR picker's search,
 * filters, sortable table and add-by-`ehr_id`, rendered on the server, with a "Continue" button.
 * Nothing continues on a click alone, so a keyboard user can change their mind.
 */
export function EhrStep({ view }: Readonly<{ view: EhrPickerView }>) {
  return (
    <div className="flex min-w-0 flex-col gap-5">
      <EhrBrowseForm self={view.self} browse={view.browse} />
      {view.browseProblem === undefined ? null : (
        <Alert variant="destructive">
          <CircleAlertIcon aria-hidden="true" />
          <AlertTitle>The list shows every EHR</AlertTitle>
          <AlertDescription>
            The link set {view.browseProblem} to a value the picker does not offer. Choose the
            filters again.
          </AlertDescription>
        </Alert>
      )}
      <EhrList view={view} />
      {view.named ? null : (
        <TypedIdForm
          action={view.action}
          token={view.token}
          name="typedEhrId"
          summary="Add an EHR by its ehr_id"
          label="ehr_id"
          help="The launcher reads the EHR from the CDR before it uses it. An ehr_id is a UUID, such as 7d44b88c-4199-4bad-97dc-d78268e01398."
          button="Use this ehr_id"
          problem={view.problem?.typed === true ? view.problem : undefined}
        />
      )}
    </div>
  );
}
