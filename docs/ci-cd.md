# Personal showcase CI/CD

## Scope

The deployment target is private `nishank23/ResumeForge` and the existing `resume-forge-dev/us-central1-a/resumeforge-demo` VM. On 2026-10-20 the user approved transferring the full organization `feature` release into personal `main`, superseding the earlier deployment-only exception. The canonical local checkout is `/Users/nishankbansal/Downloads/ResumeForge`; the old organization and cloud-development checkouts were retired after preservation. The organization GitHub repository remains intact.

The personal release combines the complete tailoring implementation with the existing Docker cloud targets, Compose guards, isolated integration suite, static first-load screen and bootstrap preloads. Copying the workflow alone into another checkout does not supply those runtime prerequisites.

## Release behavior

1. Pull requests to personal `main` or `codex/cloud-deploy` run lint, type checks, unit tests, the database suites, image builds and the isolated production integration suite. They receive no deployment identity. The database suites (prisma-client, workspace, profile, auth, resume `test:db` and `test:editor:db`) run in the CI-only `db-checks` image: [db-checks.sh](../docker/db-checks.sh) starts a throwaway PostgreSQL 18 + pgvector cluster inside that container on loopback, with `--network none` and a random password, then runs each suite. The image is never shipped.
2. Pushes to personal `main` repeat those checks and, once enabled, deploy the exact checked images. Manual dispatch also requires `main`. Workflows in organization copies do not deploy.
3. Linux amd64 GitHub-hosted runners build the images. No build, self-hosted runner or registry runs on the 1 GB VM. Server/provider secrets never enter build arguments or the transfer bundle. The `cloud-runtime` app image holds only built server outputs, `docker/`, `scripts/`, the Prisma schema and migrations, pnpm and production dependencies, from an offline `pnpm install --prod` of the six services. The `prisma` CLI is a runtime dependency because bootstrap runs `prisma migrate deploy`. The integration `test` service runs from the `checks` image, which keeps test sources and dev dependencies.
4. After verification, GitHub obtains short-lived Google credentials through Workload Identity Federation. Images travel through the existing IAP SSH path. No new public IPv4, ingress rule, registry or bucket is required.
5. The VM serializes releases with `flock`, stops if the release's `compose.cloud.yaml` differs from the VM copy, checks disk space/checksums/platform and compares schema, runtime grant (`runtime-access.js`), bootstrap and credential code with the running image. Such changes stop for a separate reviewed migration release; this script never runs bootstrap or provisions credentials.
6. The existing private backup helper must complete its restore verification before app changes. The deployer retains previous app/web images, replaces only those two services, waits for health and restores both previous images on startup/health failure. Database and credential volumes stay mounted unchanged.
7. The operation runs as a transient systemd service `resumeforge-deploy-<release>` that writes to the VM journal, so an SSH disconnect cannot interrupt the VM halfway through an update. [deploy-remote.sh](../docker/deploy-remote.sh) starts it, polls its state over short IAP sessions (tolerating up to 10 missed polls in a row), then prints its journal and returns its exit status. `RemainAfterExit` keeps the finished unit readable until the runner clears it. The workflow checks `main` again before starting, rejecting a superseded release.

The app restarts during deployment; this is not a zero-downtime rollout. Services start in about 90–105 seconds, but right after image load and the backup check the 1 GB VM is swapping, and the first passing health probe (every 30 seconds) can come minutes later. A healthy release on 2026-12-04 needed 3m35s, and the next one ran past the old 4-minute limit and was rolled back. The deploy and rollback now wait 8 minutes for the app. Provider keys stay in root-private `/etc/resumeforge/provider.env`; the existing Compose file remains `/opt/resumeforge/compose.cloud.yaml`. Releases never edit that file. Each release carries the repository's `compose.cloud.yaml` and stops before any change when it differs from the VM copy, so a Compose change in `main` cannot ship without its settings. To apply one: review the difference, keep the old file as a dated root-owned copy, install the new file root-owned mode 0644 while holding `/var/lib/resumeforge/deployment.lock`, check it with `docker compose config --quiet`, then re-run the release. A service picks up new settings only when it is recreated: releases recreate app and web; the database keeps its running settings until it is recreated separately.

## One-time cloud trust setup

The user approved these permissions and the first automated deployment on 2026-10-15. The dedicated identity and grants are configured. No service-account JSON key or GitHub provider secret is required.

The configured service account is `resumeforge-github@resume-forge-dev.iam.gserviceaccount.com`. Workload Identity pool `resumeforge-github` and OIDC provider `github-main` use issuer `https://token.actions.githubusercontent.com` in project number `551688915016`.

GitHub API verification confirmed repository ID `1417241992` and owner ID `80453652`. The provider maps:

```text
google.subject=assertion.sub
attribute.repository_id=assertion.repository_id
attribute.repository_owner_id=assertion.repository_owner_id
attribute.repository=assertion.repository
attribute.repository_visibility=assertion.repository_visibility
attribute.event_name=assertion.event_name
attribute.ref=assertion.ref
attribute.workflow_ref=assertion.workflow_ref
```

The configured admission condition is below. Since 2026-11-17 the repository is public, so the condition no longer requires `repository_visibility == 'private'`; fork pull requests never receive an ID token because deploy runs only on push or dispatch to `main`.

```text
assertion.repository_id == '1417241992' &&
assertion.repository_owner_id == '80453652' &&
assertion.repository == 'nishank23/ResumeForge' &&
assertion.ref == 'refs/heads/main' &&
assertion.workflow_ref == 'nishank23/ResumeForge/.github/workflows/cloud-deploy.yml@refs/heads/main' &&
assertion.event_name in ['push', 'workflow_dispatch']
```

The verified grants are:

| Recipient                                                      | Grant                                                                                             | Scope                                                               |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| This pool's `attribute.repository_id/1417241992` principal set | `roles/iam.workloadIdentityUser`                                                                  | The deployment service account only                                 |
| Deployment service account                                     | `roles/compute.osAdminLogin`                                                                      | VM `resumeforge-demo` only                                          |
| Deployment service account                                     | `roles/iap.tunnelResourceAccessor`                                                                | That VM's IAP TCP resource only, condition `destination.port == 22` |
| Deployment service account                                     | Custom lookup role with `compute.instances.get`, `compute.instances.list`, `compute.projects.get` | Project `resume-forge-dev`                                          |

OS Admin Login permits root commands on this VM. Consequently this identity can access the VM's application secrets and private database; main-branch writers become deployment administrators. Restrict write/merge access to personal `main`. The VM currently has no attached service account, so no permission to impersonate a VM service account is needed. Do not grant Owner, Editor, Compute Instance Admin or project-wide SSH administration.

Enable IAM, IAM Service Account Credentials, Security Token Service, OS Login and IAP APIs where not already enabled. Keep the existing OS Login metadata and IAP-only firewall intact. Use the [Google federation setup](https://docs.cloud.google.com/iam/docs/workload-identity-federation-with-deployment-pipelines), [OS Login roles](https://docs.cloud.google.com/compute/docs/oslogin/set-up-oslogin) and [VM-scoped IAP grant](https://docs.cloud.google.com/iap/docs/using-tcp-forwarding#grant-access-to-specific-vm) instructions. Preserve existing IAM policy bindings and etags when editing policies.

## GitHub activation

Repository Actions variables are configured on personal `nishank23/ResumeForge`:

| Variable                     | Value                                                                                                   |
| ---------------------------- | ------------------------------------------------------------------------------------------------------- |
| `GCP_WIF_PROVIDER`           | `projects/551688915016/locations/global/workloadIdentityPools/resumeforge-github/providers/github-main` |
| `GCP_DEPLOY_SERVICE_ACCOUNT` | `resumeforge-github@resume-forge-dev.iam.gserviceaccount.com`                                           |
| `CLOUD_DEPLOY_ENABLED`       | `true` after the approved activation; use `false` to disable future deployments                         |

Personal PR #2 merged the deployment candidate. Its verification passed before activation. PR #3 fixed a concurrent state-file race in the mocked deployment test; no production application code changed in that repair. Enabling deployment before PR #3 merged triggered the first automatic release from personal `main`. The successful run is recorded below. Future pushes to `main` deploy after their checks pass; manual dispatch is also available from the Cloud release workflow on `main`.

Disable future deployments by setting `CLOUD_DEPLOY_ENABLED=false`. This does not stop an already-running systemd deployment. Inspect its VM unit rather than cancelling it mid-update. Revoke access by removing the service account's federation binding or disabling its provider; preserve existing human access.

## Recovery and retention

The immediate previous images are `forge-studio:ci-rollback` and `forge-studio-web:ci-rollback`. A failed deployment exits nonzero even after successful rollback. If rollback also fails, it prints an operator-attention message; inspect the transient unit's journal and the existing private backup. Do not restore a database dump automatically over newer user writes.

The deployer consumes this run's transferred image archive after loading it. After a healthy release it removes older `forge-studio:release-*` and `forge-studio-web:release-*` tags, keeping the new release and `ci-rollback`; app images are several GB and filled the 30 GB disk on 2026-12-04. Images still used by a container are not deleted. It then runs `docker image prune --force`: moving `ci-rollback` leaves the image it pointed to with no tag, and on 2026-12-05 ten such images (about 14 GB) had stopped a deploy at the disk check. Prune removes only untagged images that no container uses, so the new release and `ci-rollback` stay. Volumes and verified private backups are never pruned or deleted automatically. A failed preflight may leave its incoming bundle for inspection. Low disk space fails before changing running services.

## Cost and evidence

GitHub Free currently includes 2,000 standard-runner minutes per month for private repositories. This workflow stores no Actions artifacts or registry images and uses no remote build cache. Build time and IAP transfer consume runner minutes; other account usage shares the allowance. Over-quota runs can cost money if billing permits it. Check account usage and a zero-spend Actions budget before activation. [GitHub billing](https://docs.github.com/en/billing/concepts/product-billing/github-actions).

Local deployment orchestration tests use mocked Docker/backup/network commands; they exercise success, rollback, retry and fail-closed behavior without reading production secrets. The first real release also verified GitHub checks/builds/integration, federation, IAP transfer, systemd execution, backup restoration and successful health gates. Failure and rollback on the actual VM have not been fault-injected.

## First automated production release — 2026-10-15

- [Deployment run 38737963254](https://github.com/nishank23/ResumeForge/actions/runs/38737963254) passed at 13:09:13 UTC. It ran automatically on the merge of [PR #3](https://github.com/nishank23/ResumeForge/pull/3), following [PR #2](https://github.com/nishank23/ResumeForge/pull/2). Total workflow duration was 17m 4s, including checks, builds and transfer. The VM update ran for about seven minutes; this is not a measurement of application downtime.
- Runtime source commit: `0fa056f81751045660f54885bed7088409cf5a3d`. Installed release: `0fa056f81751045660f54885bed7088409cf5a3d-38737963254-1`. Later documentation-only commits do not imply a new runtime release.
- New app image: `sha256:df6e02265f5c3d8976415088a5f531c4e278f513c211acb416226ff33fee3e19`. New web image: `sha256:09b4cf16ca2204310d9fbf88190bb9199d83399a860e5d495f59792a9f0fec4e`. Both services became healthy; their previous images remain under the rollback tags.
- The existing private backup helper created and successfully restored `/var/backups/resumeforge/resumeforge-20261015T130626Z-514969.tar.gz` before restarting the app. This backup remains private on the VM.
- Before/after snapshots matched: the database container/start time, database and credential volume names, 51 users, 43 resumes and 122 versions were unchanged. Provider and Compose file checksums also matched. These checks read counts and configuration checksums, not private resume contents.
- Private and public health checks returned HTTP 200. Public and VM-served HTML matched SHA-256 `1f4e886d88f703290cfda86acf6a4b6e64dca6ff47ce8b34e70bf41fd61d68d8`, retained the resume/AI loader and included all 16 core preloads. A fresh live browser visit showed the loader followed by Google sign-in. A signed-in production resume edit/PDF was not repeated in this activation; isolated production integration passed in the workflow.
- The dedicated identity audit confirmed the exact repository/main/workflow admission condition, VM-scoped SSH/IAP grants and zero user-managed service-account keys. The temporary human CLI login was revoked after verification; its one-hour SSH key was already absent from OS Login. Existing human GitHub login and application provider credentials were preserved.

The first merged-main check exposed a race in the test mocks before any deployment. The repair gives only the Docker mock ownership of its state file. PR and main verification then passed. A real success path and backup restoration do not prove failure recovery on the production VM; retain that limitation when assessing readiness.

## Full tailoring release and private environment update — 2026-10-20

[PR #4](https://github.com/nishank23/ResumeForge/pull/4) merged complete organization feature history into personal `main`. [Production run 39399489007](https://github.com/nishank23/ResumeForge/actions/runs/39399489007) passed all verification, Linux amd64 image builds, isolated integration, IAP upload, backup restoration and runtime health gates. It installed source `a2881dfcace096f23729bb0db7cd1b1f2ffac74b`, release `a2881dfcace096f23729bb0db7cd1b1f2ffac74b-39399489007-1`, at 09:35:12 UTC. The pre-update verified backup is `/var/backups/resumeforge/resumeforge-20261020T093125Z-2257359.tar.gz`. Database migrations/bootstrap/runtime grants did not change.

The user subsequently updated the canonical local `.env`. A separate private operation synchronized only the changed production-supported `GEMINI_API_KEY`; existing Google OAuth values and `GEMINI_DATA_MODE=paid` matched and were preserved. The removed unused `OPENCODE_API_KEY` and local development URLs/ports were not production configuration. The full `.env` was never uploaded.

Secret handling for this operation:

1. Read values in memory and compare key names/changed state without printing values. Keep local `.env` mode `0600`, `.local` private and both ignored. Scan tracked content for the actual provider secret values before publication.
2. Transfer only the approved server-key change through encrypted IAP SSH into a private temporary payload. Do not place secrets in command arguments, GitHub variables, build arguments, Dockerfiles, logs or browser code.
3. On the VM, acquire the deployment lock, retain a root-only rollback copy, atomically update root-owned mode `0600` `/etc/resumeforge/provider.env`, then recreate only the app with the same image. Keep production database passwords, internal service keys, session settings, origins and mounts unchanged.
4. Verify the runtime key against the approved value in memory, application health, unchanged image, database/web containers and other provider settings. Remove the transfer payload/helper and task-generated OS Login key and local SSH files.

Compose injects provider values only into the owning backend processes: Google OAuth into auth-service and Gemini into resume-service. They do not enter the separately served frontend. Future CI image deployments preserve the VM provider file; editing a local `.env` alone does not synchronize production secrets. Secret changes require this separate authorized private operation. `/etc/resumeforge/provider.env` is a plaintext root-private file, not Secret Manager; root and authorized deployment administrators can read it, including values in the backend container environment. Retain only necessary root-private rollback copies and review their retention separately.

Verification after the update confirmed the exact approved key reached the backend, unchanged app image/database/web and other provider values, root UID `0`, mode `0600`, and public HTTP 200. A real synthetic-only live tailoring flow completed writing, independent review, bounded correction, proposal selection, separate-copy save, reload and a valid one-page PDF; original source version/content remained unchanged. Score stayed 83 before/after, and one unsafe candidate field was retained as original. Degree-first pipe-delimited education needed correction in import review; this is not proof of universal import accuracy.

The first secret-only restart hit transient audit-worker initialization failure/readiness flaps. Automatic configuration restoration recovered the previous configuration. A retry using a bounded 420-second operator grace became healthy with the new key; no OOM event was observed. This was an operator procedure adjustment only: current Compose health policy and the automated deployment deadline remain unchanged. On 2026-12-05 the same failure stopped a release: the worker's one-time role check before its retry loop timed out, the worker exited and the launcher stopped the whole app. That check is removed; each pass still checks the role before claiming, and failures retry. Further cold-start hardening remains follow-up work, and neither this recovery nor successful release proves fault-injected rollback on the real VM. Application restarts still cause an interruption.

Private, value-free test/transfer evidence and preserved local recovery bundles are under `.local/migration-20261020` in the canonical clone. They are intentionally excluded from Git and image contexts. Temporary task SSH access was removed; the user's existing global Google CLI login remains intact. Later documentation-only commits use `[skip ci]` and do not imply a new runtime image.

## Compose file update — 2026-12-06

The VM still ran the Compose file installed on 2026-10-14 (the repository version from commit `49a9921`). [PR #22](https://github.com/nishank23/ResumeForge/pull/22) raised the web `/tmp` tmpfs, where nginx buffers request bodies, from 32m to 64m on 2026-12-05, but releases never copied the file, so the VM kept 32m. With the user's approval the current file was installed on 2026-12-06 after confirming that line was the only difference. The old file is kept as root-owned `/opt/resumeforge/compose.cloud.yaml.20261014.bak`. No container was restarted: web gets 64m when the next release recreates it. The same change added the Compose check above, so a later drift stops the release instead of passing silently.
