<!-- SPDX-FileCopyrightText: Cadasto B.V. -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# Memory index

One line per memory. The launcher's own decisions come first, then the working rules shared with the FerroHEALTH repositories.

## The launcher

- [launcher-purpose](launcher-purpose.md): The repository is the SMART on openEHR launcher: the openEHR counterpart of smart-on-fhir/smart-launcher-v2, published at launch.ferrohealth.eu (owner 2026-12-10)
- [launcher-independent](launcher-independent.md): The launcher's mock authorization server never uses FerroSMART or any other FerroHEALTH product, so it stays an independent test tool (owner 2026-12-10)
- [launcher-licence-and-family](launcher-licence-and-family.md): The launcher is Apache-2.0, copyright Cadasto B.V., a companion developer tool in the FerroHEALTH organisation but not a family product (owner 2026-12-10)
- [launcher-stack](launcher-stack.md): The launcher is TypeScript on TanStack Start, built from eduLIMS's setup; the Ferro family repos are the source for the process rules (owner 2026-12-10)
- [launcher-hosting](launcher-hosting.md): The public instance runs at launch.ferrohealth.eu on the FerroEHR sandbox box at Hetzner, its proxy reaching the sandbox CDR; the FerroEHR side is FerroHEALTH/FerroEHR#7452 (owner 2026-12-10)
- [sibling-projects](sibling-projects.md): eduLIMS and the FerroHEALTH repositories sit beside this checkout and are read-only prior art from here

## Working rules

- [act-on-the-named-scope](act-on-the-named-scope.md): a bulk action on issues, PRs or repos covers only the repository or set the owner named; it is never widened to the whole family on the orchestrator's own reading (owner 2026-11-23)
- [active-milestone-only](active-milestone-only.md): every workable issue goes into the release being worked on now; the far milestones (v0.1.0, v1.0.0) only hold work blocked on another release or upstream (owner 2026-11-24, every family repo)
- [admin-bypass-stays](admin-bypass-stays.md): The organisation-admin bypass on every family repository's main ruleset stays; never remove it, and no worker or orchestrator ever merges through it (owner 2026-10-21)
- [file-upstream-reports](file-upstream-reports.md): upstream reports are filed on the upstream's own tracker, after an independent check against the current spec text (owner 2026-12-08)
- [findings-drive-redesign](findings-drive-redesign.md): a real-world scenario or test the design cannot handle is a design finding, never something to work around in a fixture or probe (owner, 2026-11-14)
- [lean-comments-no-history](lean-comments-no-history.md): comments are rare, short and describe only the code as it is; never history, old figures or the former design; a changed comment is rewritten whole (owner hard rule 2026-11-23, every family repo)
- [memory-lives-in-repo](memory-lives-in-repo.md): Every learning is a tracked file in .claude/memory/, never a per-user note
- [merge-queue-signed](merge-queue-signed.md): main takes only signed commits, through pull requests and the merge queue gated on conclusion; gh pr update-branch --rebase strips the signature
- [mermaid-diagrams](mermaid-diagrams.md): every diagram in every Ferro product is a mermaid block, never ASCII art; render each fence with mermaid-cli before a pull request (owner rule 2026-11-24, every family repo)
- [never-delete-tags](never-delete-tags.md): A pushed release tag is never deleted or moved; a wrong tag is superseded by the next patch version
- [new-design-no-legacy](new-design-no-legacy.md): in a breaking release, build the new design in full and keep nothing of the old one; never relay a worker's "kept for compatibility" choice as a question (owner, 2026-11-14)
- [next-milestone-always](next-milestone-always.md): Every FerroHEALTH repository keeps a next milestone open after the active one, with a due date, so work that cannot finish in time has a home (owner 2026-11-03)
- [no-compat-shims](no-compat-shims.md): Family hard rule. Refactors break APIs freely and leave nothing of the old shape; a removal aid (a named refusal of a removed key, flag, env variable, route or format) lives exactly one release, then is deleted fully; no legacy support ever (owner 2026-11-01, 2026-11-09)
- [no-half-solutions](no-half-solutions.md): Build every issue the proper way it asks for, even when that needs a breaking change and a minor version bump; never shape a design to dodge semver; validate the need against its consumer first (owner 2026-11-08)
- [no-openehr-sm-citations](no-openehr-sm-citations.md): the openEHR SM (Service Model) is never cited as an authority in any family repo, because SM is being deprecated (owner 2026-12-01)
- [no-stacked-prs-squash-queue](no-stacked-prs-squash-queue.md): The FerroHEALTH merge queues squash, so stacked PRs conflict once the lower one lands; land one PR at a time, or let the top PR carry the stack and close every issue it delivers
- [no-workflows-for-workers](no-workflows-for-workers.md): Start workers with the Agent tool only, never the Workflow tool, because a workflow agent cannot be messaged (owner 2026-11-01)
- [official-specs-lead](official-specs-lead.md): the EU texts and the official HL7, IETF and OpenID specifications lead every design; a product's own architecture document only records what was built and never decides (owner 2026-11-23, every family repo)
- [one-milestone-at-a-time](one-milestone-at-a-time.md): Every worker works the current release milestone until it is cut; an issue filed en route goes in the current milestone and is fixed before the cut; a straggler blocked outside the repository moves to the next (owner 2026-10-19)
- [owner-voice-outward-text](owner-voice-outward-text.md): text the owner sends under their own name (Discourse, email, comments to outsiders) is plain and short in their voice, with few headings or bullets (owner, 2026-11-14)
- [owner-work-style](owner-work-style.md): how the owner wants work done in every FerroHEALTH repository: research first, evidence-based, from first principles, foundational decisions confirmed before code
- [pr-auto-merge](pr-auto-merge.md): Arm every pull request with gh pr merge <n> --auto the moment it opens, as its own command, which queues it in the merge queue; never --squash, --delete-branch or --admin; watch it until merged (owner 2026-09-04)
- [pr-backlog-discipline](pr-backlog-discipline.md): Several open PRs are fine when each merges cleanly; parallel PRs touch disjoint files, nothing is stacked on an unmerged branch, and every open PR is tracked to its merge (owner 2026-10-17)
- [recheck-blocked-issues](recheck-blocked-issues.md): Blocked and upstream-report issues are re-checked against upstream on a cadence; the open list never only grows
- [release-closes-milestone](release-closes-milestone.md): The release workflow refuses a tag whose milestone is missing or not empty, and closes the milestone after every leg succeeds; after a manual or recovery release, check it is closed
- [remove-worktrees-after-merge](remove-worktrees-after-merge.md): Remove every worktree, its local branches and its build folder as soon as its PR merges, in every FerroHEALTH repository; never remove one whose worker is still running (owner 2026-10-15, 2026-10-19, 2026-11-01)
- [spec-over-test-suites](spec-over-test-suites.md): external conformance suites are regression signals, never the oracle; the specification decides (owner, 2026-11-16)
- [subagent-reports-to-file](subagent-reports-to-file.md): A subagent writes its long report to a file in its own scratch subfolder and replies with the path, because a truncated result is lost and a finished agent cannot be resumed (2026-09-12)
- [verify-before-implementing-old-issues](verify-before-implementing-old-issues.md): before assigning or building an older issue, check it against current main and the current spec; close what is done or obsolete with evidence, build only what is still open (owner, 2026-11-16)
- [worker-cap-ten](worker-cap-ten.md): From 2026-11-03 up to 10 implementation workers may run at once across the FerroHEALTH repositories, replacing the family cap of 5 set on 2026-10-19
- [worker-scratch-subfolders](worker-scratch-subfolders.md): Each worker writes scratch files under its own subfolder of the session scratchpad, never the root, checks a file is its own before publishing it, and re-reads every PR body after setting it (2026-10-20)
- [worker-wait-loops](worker-wait-loops.md): Never wait with a pgrep -f whose pattern the loop's own command line contains; run long commands in the background, one wait per output; push a finished branch rather than holding it for local reruns; stop a process by PID, never pkill (2026-10-16)
- [workers-never-idle-on-merge-queue](workers-never-idle-on-merge-queue.md): A worker whose PR sits in a merge queue starts its next independent issue in a fresh worktree instead of waiting (owner 2026-11-03)
- [workers-on-opus-only](workers-on-opus-only.md): Every subagent runs on Opus, research, planning and review included; Fable is never a worker model, whatever an orchestration table says (owner 2026-10-30)
- [workers-own-every-open-pr](workers-own-every-open-pr.md): Every worker drives every PR it opened to merge; the orchestrator checks every open PR in every repository in play for conflicts and red checks after each merge and hand-back, red main first (owner 2026-11-01, 2026-11-03)
- [worktrees-in-repo](worktrees-in-repo.md): Every git worktree in a family repository lives at <repo>/.claude/worktrees/<name>, never as a sibling folder and never in the session scratchpad (owner 2026-10-21, repeated 2026-10-27 and 2026-11-01)
