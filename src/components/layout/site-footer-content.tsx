// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { ReactNode } from "react";
import { Separator } from "@/components/ui/separator";
import { type BuildInfo, commitUrl, REPOSITORY_URL, releaseUrl, shortSha } from "@/lib/build-info";
import { cn } from "@/lib/utils";
import { PAGE_WIDTH } from "./page-width";

const FORUM_URL = "https://discourse.openehr.org";
const DOCS_URL = "https://ferrohealth.github.io/SMART-on-openEHR-launcher-v2/";

const linkClass =
  "rounded-sm font-medium text-primary underline underline-offset-4 outline-none hover:text-primary-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";

function FooterLink({ href, children }: Readonly<{ href: string; children: ReactNode }>) {
  return (
    <a href={href} className={linkClass}>
      {children}
    </a>
  );
}

// The links below name the build in hidden text around the visible value, so each link makes
// sense out of context (WCAG 2.4.4) and its visible text is part of its name (WCAG 2.5.3). The
// spaces sit outside the hidden spans: a browser drops white space at the edge of an absolutely
// positioned box, so a space inside one never reaches the name or a copied text.

function VersionValue({ info }: Readonly<{ info: BuildInfo }>) {
  const { version, revision } = info;
  if (version.kind === "release") {
    return (
      <FooterLink href={releaseUrl(version.version)}>
        <span className="sr-only">Release notes of version</span> {version.version}
      </FooterLink>
    );
  }
  if (revision.kind === "known") {
    return (
      <FooterLink href={commitUrl(revision.sha)}>
        dev <span className="sr-only">build of commit {revision.sha}</span>
      </FooterLink>
    );
  }
  return <span>dev</span>;
}

function CommitValue({ info }: Readonly<{ info: BuildInfo }>) {
  const { revision } = info;
  if (revision.kind === "unknown") {
    return <span>unknown</span>;
  }
  return (
    <FooterLink href={commitUrl(revision.sha)}>
      <span className="sr-only">Commit</span> {shortSha(revision.sha)}
      <span aria-hidden="true">…</span>{" "}
      <span className="sr-only">on GitHub, full SHA {revision.sha}</span>
    </FooterLink>
  );
}

/**
 * Says where to report a problem and which build is running, for a given build, across `width`
 * (the classes that set the width of the page above it).
 *
 * The pages of the authorize flow render it to static HTML with the build read on the server;
 * the app's pages render {@link SiteFooter}. No specification governs the layout: our own design,
 * after launch.smarthealthit.org.
 */
export function SiteFooterContent({
  info,
  width = PAGE_WIDTH,
}: Readonly<{ info: BuildInfo; width?: string }>) {
  return (
    <footer className={cn(width, "flex flex-col gap-3 pt-2 pb-10 text-sm text-muted-foreground")}>
      <Separator className="mb-3" />
      <p>
        Please report any issues you encounter to the{" "}
        <FooterLink href={FORUM_URL}>openEHR community forum</FooterLink> or submit{" "}
        <FooterLink href={`${REPOSITORY_URL}/issues/new/choose`}>an issue on GitHub</FooterLink> or{" "}
        <FooterLink href={`${REPOSITORY_URL}/pulls`}>a pull request on GitHub</FooterLink>.
      </p>
      <p>
        This sandbox holds synthetic demo data only, and its tokens are signed with sandbox keys:
        never use it with real patient data or against a production system. Read the{" "}
        <FooterLink href={DOCS_URL}>launcher documentation</FooterLink> and the{" "}
        <FooterLink href={`${REPOSITORY_URL}/security/policy`}>security policy</FooterLink>.
      </p>
      <p>
        Version: <VersionValue info={info} /> <span aria-hidden="true">·</span> Commit:{" "}
        <CommitValue info={info} />
      </p>
    </footer>
  );
}
