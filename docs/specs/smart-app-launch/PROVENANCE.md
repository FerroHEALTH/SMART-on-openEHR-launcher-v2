<!-- This file describes vendored third-party material; the bytes beside it
     keep their upstream licence, not the licence of this repository. -->

# Provenance: HL7 SMART App Launch 2.2.0

Vendored verbatim by `scripts/vendor/smart-app-launch.sh`. Never edit a file
here: change the pins in docs/VERSIONS.md and re-run the script.

- Version: 2.2.0
- Publication: <http://hl7.org/fhir/smart-app-launch/STU2.2> (canonical `http://hl7.org/fhir/smart-app-launch`), the newest published
  edition in the guide's `package-list.json` and the registry's `latest`
  when fetched
- FHIR versions: 4.0.1
- Author: HL7 International / FHIR Infrastructure
- Fetched: 2026-12-10
- Licence: CC-BY-4.0, the `license` of `package/package.json` (Creative
  Commons Attribution 4.0 International,
  <https://creativecommons.org/licenses/by/4.0/>). The repository carries no
  `LICENSE` file at the pinned commit, so the package's declaration is the
  one statement, and this file is the attribution: SMART App Launch 2.2.0
  by HL7 International / FHIR Infrastructure, licensed CC BY 4.0, vendored unchanged.

## package/

The FHIR package `hl7.fhir.uv.smart-app-launch` 2.2.0 from the FHIR package registry
(<https://packages.fhir.org/hl7.fhir.uv.smart-app-launch>), extracted at its own layout.

- Registry sha1: `2e5b7caacf87523082507f6af2efdf25c24ad3d8` (the registry's `dist.shasum`,
  verified on the downloaded tarball)
- Tarball sha256: `0bb498dd09677684239f24d279b6da711cd814449f2f473c2970fbe881ec9c70`
- Built: 20240430191219 (`package.json` `date`)
- Files: 33
- Package tree digest (sha256 over the sorted per-file `sha256  path`
  listing): `7078a64e5c6aca5e7d53d59bd1da597a186176d840670c59949495ecd0e5eb32`

It carries the ImplementationGuide, the CapabilityStatement, the
StructureDefinitions, ValueSets and CodeSystem the guide defines, with its
examples. The guide's prose is not in the package, which is why the page
sources are vendored beside it.

## repository/

The page sources of the guide from <https://github.com/HL7/smart-app-launch>.

- Pin: commit `13449f93ba52d401d29ca9e72e8a4cbced8d6424` (tag `2.2.0`, 2024-04-26T02:48:02Z), which predates the
  package build, so these are the sources the publication renders
- Files: 37, of which 25 are `input/pages/*.md`
- Repository tree digest (sha256 over the sorted per-file `sha256  path`
  listing): `9e5735c3ba85388208da41b768d36c991974e08ec9003670a58d11b8b806b27a`

Each `input/pages/<name>.md` renders as `<name>.html` under the
publication URL above. `input/images-source/` holds the PlantUML sources
of the two overview diagrams the pages embed, and `input/images/` the
public keys of the guide's signed examples; the private halves of those
example keys are not taken.

## Refresh

1. Read <https://hl7.org/fhir/smart-app-launch/history.html> and
   <https://packages.fhir.org/hl7.fhir.uv.smart-app-launch> for a newer published release.
2. Move the "SMART App Launch package" row of docs/VERSIONS.md (version and
   registry sha1) and the "SMART App Launch source" row (tag and the commit
   it names), and the "SMART App Launch" row of the specification table.
3. Run `scripts/vendor/smart-app-launch.sh`, read the diff against the
   citations that use it, and run `scripts/checks/versions.sh`.
