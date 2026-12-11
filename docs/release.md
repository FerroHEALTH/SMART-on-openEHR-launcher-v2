<!-- SPDX-FileCopyrightText: Cadasto B.V. -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# Cutting a release

The launcher releases follow [SemVer 2.0.0](https://semver.org/spec/v2.0.0.html).
A milestone is a release: the milestone titled `vX.Y.Z` holds the issues that
version ships, and the release closes it. A release publishes one image,
`ghcr.io/ferrohealth/smart-on-openehr-launcher:X.Y.Z`, and a GitHub release
page whose notes are the version's section of `CHANGELOG.md`. Release
immutability is on in this repository, so a published release, its tag and
its assets never change: a bad cut is fixed by the next patch version, never
by moving a tag or editing a published release. No specification governs
the pipeline: it is our own design, the one the Ferro repositories use.

## What the pipeline does

Pushing the tag `vX.Y.Z` starts `.github/workflows/release.yml`:

1. **plan** runs `scripts/release/plan.sh` at the tagged commit. It refuses
   the tag unless every fact holds: the tag is `vX.Y.Z`, annotated, signed
   with a key GitHub verifies and on the history of `main`; `package.json`
   carries `X.Y.Z`; no fragment is left under `changelog.d/`; `CHANGELOG.md`
   keeps the Keep a Changelog structure, links the version and has a
   `## [X.Y.Z] - <date>` section with entries, whose Security entries name
   their advisory; and the milestone `vX.Y.Z` exists with no open issue or
   pull request (`scripts/release/milestone.sh check`). It writes the
   release notes.
2. **github release (draft)** waits for approval in the `release`
   environment, then creates the release as a draft
   (`gh release create --draft --verify-tag`), or updates the draft on a
   re-run. A tag whose release is already published stops here.
3. **image** (`release-image.yml`, a reusable workflow for SLSA Build L3)
   builds `docker/Dockerfile` at the tagged commit for linux/amd64, with
   `VERSION`, `REVISION` and `CREATED` as build arguments and no cache, and
   pushes it to GHCR by digest with no tag. It writes an SPDX and a
   CycloneDX SBOM with syft, attests the build provenance and the SPDX SBOM
   through Sigstore (pushed to the registry beside the image), and verifies
   both with `gh attestation verify` before it finishes.
4. **scan** runs the pinned Trivy (`scripts/ci/install-trivy.sh`) over the
   digest. It records every finding in a JSON report and stops the release
   on a fixable HIGH or CRITICAL finding or a secret, the same gate as the
   `image` job of `ci.yml`. It then attaches the digest, both SBOMs, the
   provenance bundle and the report to the draft.
5. **tag** tags the scanned digest `X.Y.Z` and verifies the tag as a
   consumer would. It never moves a version tag that already names another
   digest. The image gets no `latest` and no `X.Y` tag, so a tag names one
   digest for good.
6. **github release (publish)** checks that the draft carries every asset and
   that `X.Y.Z` names the pushed digest, adds the pull and verify commands to
   the notes, and publishes the release. Publishing is the last step,
   because immutability freezes the release from that moment.
7. **deploy launch.ferrohealth.eu** runs after a stable release is
   published. It waits for approval in the `hosted` environment, as the
   draft waits in `release`. It checks that the box's restricted deploy
   script carries the tag's `deploy/hosted/compose.yml` (by sha256, from
   its `verbs` answer; otherwise it stops and asks you to reinstall
   `deploy.sh`), sends it the digest and nothing else, and waits until `https://launch.ferrohealth.eu/version` names the version and
   the tagged commit (`deploy/hosted/README.md`). A prerelease deploys
   nothing. The milestone does not wait on the deploy: a failed deploy
   leaves the published release as it stands, and you fix it by re-running
   the deploy job (`gh run rerun <run-id> --failed`) or with the `restart`
   request of `deploy.sh` on the box.
8. **close the milestone** closes `vX.Y.Z` once every leg succeeded
   (`scripts/release/milestone.sh close`). A failed leg leaves it open and
   names the leg.

## The cut

1. Close every issue in the milestone `vX.Y.Z`, or move it to the next
   milestone.
2. On a branch from an up-to-date `main` (`chore/release-vX.Y.Z`):

   ```sh
   bash scripts/release/changelog.sh --assemble X.Y.Z "$(date -u +%Y-%m-%d)"
   bash scripts/release/version.sh X.Y.Z
   ```

   `--assemble` folds every fragment under `changelog.d/` into a new
   `## [X.Y.Z]` section of `CHANGELOG.md`, moves the link references on and
   removes the fragments; `version.sh` sets `version` in `package.json`.
   Review `CHANGELOG.md`, commit as `chore(release): vX.Y.Z`, open the pull
   request with the `no-changelog` label, and let it merge through the queue.
3. On the merged `main`, replay the plan job:

   ```sh
   git switch main && git pull --ff-only
   bash scripts/release/preflight.sh vX.Y.Z
   ```

   Every check must pass; the tag check reports that the tag is not pushed
   yet, and the plan job checks it. Read the release notes it prints.
4. Tag the merge commit and push the tag. The tag is annotated and signed
   with a key on your GitHub account, so GitHub marks it verified:

   ```sh
   git tag -s vX.Y.Z -m "vX.Y.Z"
   git push origin vX.Y.Z
   ```

5. Approve the `release` environment in the run, and for a stable release
   the `hosted` environment once the release is published, then watch it
   finish:
   `gh run watch "$(gh run list --workflow Release --limit 1 --json databaseId --jq '.[0].databaseId')"`.

The first release creates the GHCR package as private. Make it public once
(the package's settings, "Change visibility") and link it to this
repository, so the deploy lane and developers can pull without a token. The
`deploy` job checks the tag as an anonymous reader and fails while the
package is private.

## Re-runs and immutability

- **A leg failed before publishing.** Re-run the failed jobs of the same run
  (`gh run rerun <run-id> --failed`). The draft is still mutable, so the legs
  attach their assets again, and the jobs that succeeded keep their outputs,
  the image digest included.
- **A full re-run for the same tag** is dispatched at that tag:
  `gh workflow run Release --ref vX.Y.Z -f tag=vX.Y.Z`. It builds and pushes
  a new digest. Once the `tag` job has tagged the earlier digest, the new
  run stops there, because a version tag never moves: cut a new patch
  version instead.
- **The release is published.** Nothing about it changes again: not the tag,
  the assets nor the notes. `github release (draft)` refuses a published
  tag. A fix ships as `vX.Y.(Z+1)` with its own milestone.
- **The scan refused the image.** The digest stays in GHCR without a tag and
  the draft stays unpublished. Fix the cause (a base image bump, a
  dependency bump), merge it and cut the next patch version; delete the
  stale draft by hand.

## Verifying a release

The image's provenance and SBOM are signed keylessly through Sigstore, and
the signing certificate names the workflow file that built the image. Verify
against that file, so an image from any other workflow fails:

```sh
# Build provenance, by tag or by digest
gh attestation verify oci://ghcr.io/ferrohealth/smart-on-openehr-launcher:X.Y.Z \
  --repo FerroHEALTH/SMART-on-openEHR-launcher-v2 \
  --signer-workflow FerroHEALTH/SMART-on-openEHR-launcher-v2/.github/workflows/release-image.yml

# The SPDX SBOM
gh attestation verify oci://ghcr.io/ferrohealth/smart-on-openehr-launcher:X.Y.Z \
  --repo FerroHEALTH/SMART-on-openEHR-launcher-v2 \
  --signer-workflow FerroHEALTH/SMART-on-openEHR-launcher-v2/.github/workflows/release-image.yml \
  --predicate-type https://spdx.dev/Document/v2.3

# Offline, from the provenance bundle attached to the release
gh release download vX.Y.Z --repo FerroHEALTH/SMART-on-openEHR-launcher-v2 \
  --pattern 'smart-on-openehr-launcher-X.Y.Z-image.*'
gh attestation verify oci://ghcr.io/ferrohealth/smart-on-openehr-launcher@"$(cut -d@ -f2 smart-on-openehr-launcher-X.Y.Z-image.digest)" \
  --repo FerroHEALTH/SMART-on-openEHR-launcher-v2 \
  --bundle smart-on-openehr-launcher-X.Y.Z-image.provenance.sigstore.json
```

The attestations are Sigstore bundles stored in the registry beside the
image, so a `cosign` that reads the bundle format can check them too. The
pipeline itself verifies with `gh attestation verify` only; the `cosign`
form is not exercised in CI:

```sh
cosign verify-attestation --type slsaprovenance1 \
  --certificate-identity-regexp '^https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/.github/workflows/release-image.yml@refs/tags/v' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com \
  --new-bundle-format \
  ghcr.io/ferrohealth/smart-on-openehr-launcher:X.Y.Z
```

Pull and deploy by digest (`ghcr.io/ferrohealth/smart-on-openehr-launcher@sha256:…`,
in the release notes and the `.digest` asset), so what runs is what the
attestations name.

## The release assets

| Asset | What it is |
|---|---|
| `smart-on-openehr-launcher-X.Y.Z-image.digest` | the image reference by digest |
| `smart-on-openehr-launcher-X.Y.Z-image.spdx.json` | the SPDX SBOM, also attested |
| `smart-on-openehr-launcher-X.Y.Z-image.cdx.json` | the CycloneDX SBOM of the same scan |
| `smart-on-openehr-launcher-X.Y.Z-image.provenance.sigstore.json` | the Sigstore bundle of the build provenance |
| `smart-on-openehr-launcher-X.Y.Z-image.trivy.json` | the Trivy report, every severity |

## The scripts

| Script | Does |
|---|---|
| `scripts/release/changelog.sh` | checks fragments, previews and assembles `CHANGELOG.md`, prints a version's notes |
| `scripts/release/version.sh` | sets or checks the version in `package.json` |
| `scripts/release/plan.sh` | every release fact, and the release notes |
| `scripts/release/preflight.sh` | the plan job, replayed on `main` before the tag |
| `scripts/release/milestone.sh` | checks and closes the milestone titled as the tag |
| `scripts/ci/install-trivy.sh` | the pinned Trivy, checked by sha256 |

Each script with a `--self-test` mode proves itself over a stub, and the
`guard-self-tests` job of `ci.yml` runs every one.
