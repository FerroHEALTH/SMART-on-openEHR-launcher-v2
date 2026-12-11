<!-- SPDX-FileCopyrightText: Cadasto B.V. -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# The public instance: launch.ferrohealth.eu

`compose.yml` is the launcher's compose project on the FerroEHR sandbox box,
in `/opt/smart-launcher`. It follows the box contract of
FerroHEALTH/FerroEHR#7453, which `docs/architecture.md` §5 repeats: the
container `smart-launcher` answers on port 8080 on the external network
`ferroehr-sandbox-shared`, and Caddy proxies `launch.ferrohealth.eu` to it.
The CDR answers on a second network, `ferroehr-launcher-cdr`, as
`ferroehr-cdr` (#192). The FerroEHR project creates both networks; this
project only joins them. The box side of this lane is
FerroHEALTH/FerroEHR#7522.

No specification governs the deploy: it is our own design, after FerroEHR's
hosted deploy.

## How a release reaches the box

The `deploy` job of `.github/workflows/release.yml` runs after a stable
release is published; a prerelease deploys nothing. It runs in the `hosted`
environment, which only `v*` tags may use and which holds two secrets:

| Secret | What it holds |
|---|---|
| `LAUNCHER_SSH_KEY` | the private half of the ed25519 deploy key `deploy@ci-smart-launcher` |
| `LAUNCHER_KNOWN_HOSTS` | the box's ED25519 host key, one `known_hosts` line keyed to `167.233.172.220` |

The job:

1. checks, as an anonymous reader, that the tag `X.Y.Z` names the digest the
   image job pushed (so the package must be public, `docs/release.md`);
2. opens one SSH connection as `deploy` and sends `deploy sha256:<digest>`
   with `compose.yml` of the tag on stdin;
3. waits up to five minutes until `https://launch.ferrohealth.eu/version`
   answers `{"version":"X.Y.Z","revision":"<tagged commit>"}`, then checks
   that `/healthz` answers `ok`. A bare 200 is not proof: the build being
   replaced answers 200 too.

The environment waits for the owner's approval before the job starts. A
failed deploy fails the job, and the published release stands as it is; the
milestone does not wait on the deploy. Fix the cause, then re-run the deploy
job, or send `restart` when only the box's files changed.

### The deploy key runs one script

The box holds the key in `/home/deploy/.ssh/authorized_keys` as

```text
restrict,command="/opt/smart-launcher/deploy.sh" ssh-ed25519 <public key> deploy@ci-smart-launcher
```

`restrict` turns off the pty, every forwarding and `~/.ssh/rc` (sshd(8),
AUTHORIZED_KEYS FILE FORMAT), and `command=` runs `deploy.sh` whatever the
client asks. `deploy.sh` reads the request from `SSH_ORIGINAL_COMMAND` and
accepts exactly these, refusing anything else without echoing it:

| Request | Does |
|---|---|
| `deploy sha256:<64 hex>` | reads `compose.yml` on stdin (at most 64 KiB), checks the secret files, the CDR network and the file, pulls the image by digest, keeps the previous `compose.yml` and `.env` as `*.prev`, writes `LAUNCHER_IMAGE=ghcr.io/ferrohealth/smart-on-openehr-launcher@sha256:<digest>` into `.env` and runs `docker compose -f compose.yml --env-file .env up -d --wait` |
| `restart` | checks the secret files and the CDR network, then recreates the container with the files in place, so a rotated key takes effect |
| `verbs` | prints `deploy restart verbs` |

The `deploy` user is in the `docker` group, which is root on the box in
effect, so `deploy.sh` checks everything before it starts a container:

- **The text.** A file that is empty or larger than 64 KiB, that holds a
  byte other than printable ASCII or whitespace, that holds a backslash, or
  in which `include`, `extends`, `env_file`, `label_file`, `build` or
  `models` stands as a word anywhere, comments included, is refused before
  compose reads it. With only printable ASCII and no backslash, no YAML
  escape or encoding can spell a key, so a key that makes compose read
  another file shows as that word whether it is plain, quoted or in a flow
  mapping.
- **The configuration.** `deploy.sh` carries a copy of this `compose.yml`.
  Compose resolves that copy and the file on stdin in the same directory,
  with `-f` and the same `--env-file` (`LAUNCHER_IMAGE` set to the digest
  being deployed, the only variable), so no override file is read. The two
  results must be equal: every key and every value at every depth,
  `healthcheck`, `ulimits`, `tmpfs`, `logging`, `deploy`, `networks` and the
  rest. The comparison runs in `node` in the Node.js image
  `docker/Dockerfile` pins (by digest, with no network, no capability, a
  read-only root, `no-new-privileges` and user 65532), never in the image
  being deployed, and the refusal names the first path that differs.
- **The secret files.** Each must be a plain file of `65532:65532` with
  mode 0400.
- **The CDR network.** `docker network inspect ferroehr-launcher-cdr` must
  show `Internal` true, the CDR (`ferroehr-sandbox`, or
  `ferroehr-sandbox-issuer` whose network namespace the CDR shares) and no
  container but `smart-launcher` beside it. The refusal names what it found.

We embed the copy in `deploy.sh` and resolve it on the box at check time,
rather than embedding the resolved document: the box's own Compose then
resolves both sides, so a Compose upgrade on the box cannot make the
untouched file differ, and the copy travels with the script that trusts it.
So any change to `compose.yml` is a change to `deploy.sh` too, installed by
hand; the self-test fails while the two copies differ. The
`guard-self-tests` job runs `deploy.sh --self-test`, which holds the
refusals above, and the `image` job of `ci.yml` runs the whole check against
this `compose.yml`.

`deploy.sh` is owned by `deploy`, as FerroEHR's own `deploy.sh` is, and no
request ever writes it: it never updates itself, and a new copy is installed
by hand, as in the bootstrap below. Verifying the image's attestations on the
box (`gh attestation verify`) before the deploy is a possible later step; the
release pipeline verifies them before it tags the digest.

## The CDR network (#192)

The launcher sends the CDR Basic credential over `http`. On the shared
network any container could read it (Docker grants `NET_RAW` by default, so
a neighbour can spoof ARP), and RFC 7617 §4 says Basic should not travel
without TLS. So the CDR hop runs on `ferroehr-launcher-cdr`, an
`internal: true` network that only the launcher and the CDR join, and the
launcher stays on `ferroehr-sandbox-shared` only so that Caddy reaches it.
The CDR's name there, `ferroehr-cdr`, exists on that network alone, so the
launcher never resolves it to an address on the shared network. The
launcher runs with every capability dropped and `no-new-privileges`.

This option needs the least on the FerroEHR side: a network and an alias in
its compose file, with no certificate for the CDR (the other option of #192,
https with `CDR_CA_FILE`). The FerroEHR project creates the network, as it
creates the shared one, so neither project's `up -d` waits on the other.
Until the box runs that change, `deploy.sh` refuses every deploy and names
the missing network.

FerroHEALTH/FerroEHR#7522 asks FerroEHR's `deploy/hosted/docker-compose.yml`
to declare the network and to attach the CDR service, `ferroehr`, to it with
the alias `ferroehr-cdr`:

```yaml
networks:
  ferroehr-launcher-cdr:
    name: ferroehr-launcher-cdr
    internal: true
```

In that file the `ferroehr` service runs in the network namespace of
`identity-issuer` (`network_mode: service:identity-issuer`), and Compose
refuses `networks` on a service with `network_mode`. So the attachment and
the alias go on `identity-issuer`, and `docker network inspect` lists its
container, `ferroehr-sandbox-issuer`. `deploy.sh` accepts that name or
`ferroehr-sandbox`.

The same issue asks FerroEHR's box steps to write `secrets/cdr-password` as
`65532:65532` with mode `0400`, and its `cloud-init.yaml` to carry the
launcher's key line under the `deploy` user's `ssh_authorized_keys`, so a
rebuilt box keeps it:

```yaml
      # The SMART on openEHR launcher's release lane (FerroHEALTH/SMART-on-openEHR-launcher-v2):
      # it runs /opt/smart-launcher/deploy.sh and nothing else.
      - restrict,command="/opt/smart-launcher/deploy.sh" ssh-ed25519 <public key> deploy@ci-smart-launcher
```

## The files on the box

```text
/opt/smart-launcher/          deploy:deploy
  deploy.sh                   deploy, 0755, installed by hand
  compose.yml                 written by deploy.sh
  .env                        LAUNCHER_IMAGE, the one line deploy.sh writes
  compose.yml.prev, .env.prev the deploy before
  secrets/                    deploy, 0700
    signing-key.pem           65532:65532, 0400, the RSA signing key, PKCS #8 PEM
    seal-key                  65532:65532, 0400, the 256-bit sealing key, unpadded base64url
    cdr-password              65532:65532, 0400, written by FerroEHR's box steps
```

The image runs as user 65532. A compose file secret outside Swarm is a bind
mount that keeps the owner and mode the file has on the box (the `uid`, `gid`
and `mode` of a service secret apply only to secrets compose copies in from
`environment` or `content`), so each file must belong to 65532 with mode
0400. The `deploy` user has no root and cannot `chown`, so the owner hands
the two keys over once at bootstrap with a one-shot root container. We chose
that over a hand-off in every deploy so that the restricted key never starts
a privileged container; the keys change only at a rotation, which repeats
the bootstrap step. The container reads the files through their bind mounts,
not through the directory, which stays `deploy`-owned with mode 0700.

## Bootstrap (once, by the owner)

These steps need FerroHEALTH/FerroEHR#7522 on the box first: the network,
the password file owned by 65532 and the key line. They run with the owner's
shell key as `deploy`, which has no root and needs none. `BOX` is
`167.233.172.220`.

1. **Install the script and the compose file**, by hand, once, from a
   checkout of `main` on your machine. Later releases send `compose.yml`
   themselves; `deploy.sh` is installed this way again only when it changes:

   ```sh
   scp deploy/hosted/deploy.sh deploy/hosted/compose.yml deploy@"$BOX":/opt/smart-launcher/
   ssh deploy@"$BOX" 'chmod 0755 /opt/smart-launcher/deploy.sh && chmod 0644 /opt/smart-launcher/compose.yml'
   ```

2. **Make the two keys**, as `deploy` on the box. The second command hands
   them to 65532 with the Node.js image `docker/Dockerfile` pins, run as root
   with no network and only the capabilities it needs:

   ```sh
   cd /opt/smart-launcher
   (
     umask 077
     openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out secrets/signing-key.pem
     head -c 32 /dev/urandom | basenc --base64url | tr -d '=\n' > secrets/seal-key
   )
   docker run --rm --network none --read-only --user 0:0 \
     --security-opt no-new-privileges:true \
     --cap-drop ALL --cap-add CHOWN --cap-add FOWNER --cap-add DAC_READ_SEARCH \
     -v /opt/smart-launcher/secrets:/s \
     docker.io/library/node:26.15.0-trixie-slim@sha256:d1bc497dd8ceb2b022365a924f667bca16d1cfe64079911ede70f426a8346818 \
     sh -c 'chmod 0400 /s/signing-key.pem /s/seal-key && chown 65532:65532 /s/signing-key.pem /s/seal-key'
   sh -ec 'for f in signing-key.pem seal-key cdr-password; do
     test "$(stat -c "%u:%g %a" "secrets/$f")" = "65532:65532 400" \
       || { echo "secrets/$f is not 65532:65532 400" >&2; exit 1; }
   done; echo "the three files are 65532:65532 400"'
   ```

   The loop stops at the first file that is not `65532:65532 400`; fix that
   file before you go on. Never copy a key off the box.

3. **The deploy key pair**, on your machine, if `LAUNCHER_SSH_KEY` does not
   hold one yet:

   ```sh
   ssh-keygen -t ed25519 -N '' -C deploy@ci-smart-launcher -f launcher-deploy
   ```

4. **Trust the key on the box.** Append the line from "The deploy key runs
   one script" with the contents of `launcher-deploy.pub` to
   `/home/deploy/.ssh/authorized_keys`, as `deploy`. Rebuilding the box from
   FerroEHR's `cloud-init.yaml` keeps it only once FerroHEALTH/FerroEHR#7522
   adds the line there.

5. **The GitHub side.** The `hosted` environment, limited to `v*` tags, and
   its two secrets:

   ```sh
   repo=FerroHEALTH/SMART-on-openEHR-launcher-v2
   gh api -X PUT "repos/$repo/environments/hosted" --input - <<'JSON'
   {"deployment_branch_policy": {"protected_branches": false, "custom_branch_policies": true}}
   JSON
   gh api -X POST "repos/$repo/environments/hosted/deployment-branch-policies" -f name='v*' -f type=tag
   gh secret set LAUNCHER_SSH_KEY --repo "$repo" --env hosted < launcher-deploy
   ssh-keyscan -t ed25519 "$BOX" | gh secret set LAUNCHER_KNOWN_HOSTS --repo "$repo" --env hosted
   ```

   Compare the scanned key with `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub`
   on the box before you trust it, then delete `launcher-deploy` from your
   machine.

6. **The first deploy** is the `deploy` job of the next stable release, or a
   re-run of that job for a release already published. By hand, from a
   checkout at the release tag:

   ```sh
   ssh -i launcher-deploy deploy@"$BOX" "deploy sha256:<digest>" < deploy/hosted/compose.yml
   ```

## Rolling back

Deploy the previous release's digest, from its release notes or its
`.digest` asset, with the command of step 6 and `compose.yml` of that tag.
`compose.yml.prev` and `.env.prev` on the box hold the deploy before the
last one.

## A CDR the developer names

The public instance runs with `REMOTE_CDR_MODE: "off"`. Before you set it to
`open` or `session`, set `REMOTE_CDR_DENY_CIDRS` to every network of the box
and its cloud that is not a special-purpose range: the box's public subnet,
the provider's private and metadata networks, and the Docker networks the
container joins. The launcher refuses to start in `open` or `session` mode
without it (`docs/architecture.md` §3.12, SSRF R9). `session` mode also needs
`REMOTE_CDR_SEAL_KEY_FILE`, a key of its own that is never the sealing key.
The check in `deploy.sh` passes no network but the two above, so a remote CDR
also needs a change to that check.

`REMOTE_CDR_TRUST_PROXY: "true"` says that Caddy sets `X-Forwarded-For`, so
the launcher keys its rate limits on the address Caddy saw. Set it only
behind a reverse proxy that replaces the header; otherwise a client names
its own address.

## Rotating a key

- **Signing key:** keep the old file, add it as
  `LAUNCHER_SIGNING_KEY_PREVIOUS_FILE` with its own secret, and drop it after
  one access-token lifetime (`docs/architecture.md` §3.8).
- **Sealing key:** the same, with `LAUNCHER_SEAL_KEY_PREVIOUS_FILE`.
- **CDR password:** FerroEHR's box steps make it and its hash together;
  restart both projects (`restart` here).

A new key file is made and handed to 65532 as in bootstrap step 2, and the
`restart` request (or the next deploy) picks it up.

## Checks

- `docker compose ps` shows `smart-launcher` as `healthy`: the health check
  asks `GET /healthz` on the loopback.
- `curl -sf https://launch.ferrohealth.eu/healthz` answers `ok`, and
  `curl -sf https://launch.ferrohealth.eu/version` names the release and its
  commit.
- `docker inspect smart-launcher --format '{{.Config.User}} {{.HostConfig.ReadonlyRootfs}} {{.HostConfig.CapDrop}}'`
  prints `65532:65532 true [ALL]`.
- `docker network inspect ferroehr-launcher-cdr --format '{{.Internal}} {{range .Containers}}{{.Name}} {{end}}'`
  prints `true` and only the CDR's namespace (`ferroehr-sandbox-issuer`) and
  `smart-launcher`.
