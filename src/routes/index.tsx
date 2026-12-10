// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { createFileRoute } from "@tanstack/react-router";
import { ExternalLinkIcon, FlaskConicalIcon, TriangleAlertIcon } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { APP_NAME, pageTitle } from "@/lib/page-title";

const REPOSITORY_URL = "https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2";

export const Route = createFileRoute("/")({
  head: () => ({ meta: [{ title: pageTitle() }] }),
  component: Home,
});

function Home() {
  return (
    <main id="main" className="mx-auto flex max-w-2xl flex-col gap-6 px-4 py-16">
      <header className="flex flex-col items-start gap-3">
        <Badge variant="secondary">
          <FlaskConicalIcon aria-hidden="true" />
          Developer sandbox
        </Badge>
        <h1 className="font-heading text-3xl font-semibold tracking-tight">{APP_NAME}</h1>
      </header>
      {/* A standing notice, not a live update: role="note" keeps it out of the live regions. */}
      <Alert role="note" aria-labelledby="sandbox-notice">
        <TriangleAlertIcon aria-hidden="true" />
        <AlertTitle>
          <h2 id="sandbox-notice">A test sandbox with synthetic demo data only</h2>
        </AlertTitle>
        <AlertDescription>
          The tokens are signed with sandbox keys and every record is invented. Never use the
          launcher with real patient data or against a production system.
        </AlertDescription>
      </Alert>
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>What the launcher does</h2>
          </CardTitle>
          <CardDescription>Under construction</CardDescription>
        </CardHeader>
        <CardContent>
          <p>
            You pick a launch type, a client type, the scopes, an EHR, a practitioner and an
            episode, then launch your SMART on openEHR app. The app signs in against the launcher's
            mock authorization server and reads demo data through its openEHR proxy.
          </p>
        </CardContent>
        <CardFooter>
          <Button asChild variant="outline">
            <a href={REPOSITORY_URL}>
              The launcher on GitHub
              <ExternalLinkIcon aria-hidden="true" data-icon="inline-end" />
            </a>
          </Button>
        </CardFooter>
      </Card>
    </main>
  );
}
