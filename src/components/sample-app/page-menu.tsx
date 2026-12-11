// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { Link, useNavigate } from "@tanstack/react-router";
import { Label } from "@/components/ui/label";
import {
  NativeSelect,
  NativeSelectOptGroup,
  NativeSelectOption,
} from "@/components/ui/native-select";
import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import { pageGroups, SAMPLE_PAGES, type SamplePageId } from "@/lib/sample-app/pages";

/** The accessible name of the menu, the same for the side menu and the select that replaces it. */
const MENU_LABEL = "Sample app pages";

const LINK_CLASS =
  "relative flex min-h-8 items-center rounded-md px-3 text-sm text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-[current=page]:bg-accent aria-[current=page]:font-medium aria-[current=page]:text-foreground aria-[current=page]:before:absolute aria-[current=page]:before:inset-y-1.5 aria-[current=page]:before:left-0 aria-[current=page]:before:w-0.5 aria-[current=page]:before:rounded-full aria-[current=page]:before:bg-primary";

/**
 * The side menu of the sample app from `lg` up: plain links, one per page, grouped as Tokens,
 * Context and Server; the link of the page on show carries `aria-current="page"`.
 */
export function SideMenu() {
  return (
    <nav aria-label={MENU_LABEL} className="hidden lg:block">
      <div className="sticky top-6 flex flex-col gap-1">
        {pageGroups().map((group) => (
          <SidebarGroup key={group.label ?? "top"} className="px-0 py-1">
            {group.label === undefined ? null : (
              <SidebarGroupLabel className="h-7 px-3 text-muted-foreground">
                {group.label}
              </SidebarGroupLabel>
            )}
            <SidebarMenu className="gap-0.5">
              {group.pages.map((page) => (
                <SidebarMenuItem key={page.id}>
                  <Link
                    to="/sample-app"
                    search={{ page: page.id }}
                    activeOptions={{ exact: true }}
                    className={LINK_CLASS}
                  >
                    {page.title}
                  </Link>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroup>
        ))}
      </div>
    </nav>
  );
}

/** The menu below `lg`: one select at the top of the main area that opens the page it names. */
export function PageSelect({ current }: Readonly<{ current: SamplePageId }>) {
  const navigate = useNavigate();
  return (
    <nav aria-label={MENU_LABEL} className="lg:hidden">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="sample-page-select">Page</Label>
        <NativeSelect
          id="sample-page-select"
          className="w-full"
          value={current}
          onChange={(event) => {
            const page = SAMPLE_PAGES.find((candidate) => candidate.id === event.target.value);
            if (page !== undefined) void navigate({ to: "/sample-app", search: { page: page.id } });
          }}
        >
          {pageGroups().map((group) =>
            group.label === undefined ? (
              group.pages.map((page) => (
                <NativeSelectOption key={page.id} value={page.id}>
                  {page.title}
                </NativeSelectOption>
              ))
            ) : (
              <NativeSelectOptGroup key={group.label} label={group.label}>
                {group.pages.map((page) => (
                  <NativeSelectOption key={page.id} value={page.id}>
                    {page.title}
                  </NativeSelectOption>
                ))}
              </NativeSelectOptGroup>
            ),
          )}
        </NativeSelect>
      </div>
    </nav>
  );
}
