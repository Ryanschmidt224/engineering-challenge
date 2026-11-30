# Recovery and performance evidence

Measured November 28, 2026, against the #183 source tree. These files contain aggregate results only; no archive, SQL rows, account records, private file names, credentials or original image bytes are committed.

## Actual nightly archive: isolated offline rehearsal

The owner-authorized November 28 2:17 AM Arizona archive was downloaded through the existing authenticated archive endpoint. Its 38,353,093 bytes passed the existing offline verifier: 758 database rows and 32 objects. The verifier's chained content digest is `3c03fbeda76f29197388bb35ca3606bdc2fa6b8dce5fb66eee19a834d6561598`; the whole-file SHA-256 is recorded separately in the JSON report.

`scripts/rehearse-site-backup.mjs ARCHIVE NEW_PRIVATE_DIRECTORY` reconstructs the archive in new local native Cloudflare D1/R2 stores. It refuses an existing destination, requires empty stores, verifies every table against an independent SQLite reconstruction, checks all object hashes and HTTP/custom metadata, cold-restarts the runtime, checks foreign keys, opens all restored project states and downloads their files, and proves an independent write. It never connects to Cloudflare or restores over live bindings. Use a private directory outside the checkout for real input/extracted data.

The real archive passed: 32 tables, 758 rows, 32 matching objects, zero foreign-key errors, three restored project states and 23 matching project-file downloads, plus cold restart and an independent write. This is a point-in-time backup from before later work-instruction edits and later project deletion; the current site's later content is not expected in this archive.

Authentication scope matters: a fresh synthetic operator exists only in the isolated target and exercises the real authentication boundary, Workshop and Lessons APIs. The operator owns no restored projects, so its empty project directory is expected. Restored private project reads use explicit original owner context at the domain handler. Original owner credentials were not supplied or tested. The later hosted data/API rehearsal and original-owner sign-in below also passed. A full cloned application UI acceptance test was outside this bounded rehearsal.

## Collection baseline

Run `node scripts/measure-collections.mjs`. Each scenario starts from the normal migrated/seeded Workshop schema and adds 100, 1,000 or 5,000 synthetic products and lessons; built-in Workshop templates remain included. Each lesson has four text steps and two photo metadata rows, with no image bytes. Fifteen repeat reads/encodes/parses are sampled. Search includes the lesson title index and one text filter. Thirty guarded instruction reorder/read cycles are sampled separately.

| Added synthetic items | Workshop JSON | Lessons JSON | Workshop repeated read median | Lessons repeated read median |
| --- | --- | --- | --- | --- |
| 100 | 192,048 bytes | 266,941 bytes | 3.74 ms | 0.70 ms |
| 1,000 | 945,238 bytes | 2,677,141 bytes | 8.47 ms | 8.82 ms |
| 5,000 | 4,308,538 bytes | 13,421,141 bytes | 35.01 ms | 44.59 ms |

At 5,000 lessons, JSON parse median was 17.23 ms and title-index/search median was 13.51 ms. Reorder plus state refresh median was 2.29 ms (p95 2.74 ms). These are in-process SQLite test-adapter times, excluding network, hosted D1 behavior, browser rendering, image decode and long-session retention. Repetitive fixture text compresses unusually well: the 13.4 MB lesson response becomes about 645 KB under gzip. Do not extrapolate either figure directly to real content.

The downloaded real archive's authenticated collection reads were approximately 114 KB for Workshop and 1 KB for Lessons. Current live data may be newer. The stress result justifies watching collection growth, not adding pagination or changing the schema immediately. Hosted/browser timings and retained-memory measurements are still needed before diagnosing a production delay.

## Original photos

Read image headers and object sizes from the verified real archive without editing or publishing images: 21 images, 18,560,696 bytes total, median 177,965 bytes, largest 2,484,083 bytes and largest pixel count 3,283,450. Current thumbnail sources use original protected image URLs; existing lazy loading already limits eager fetches. Image derivatives may help large-photo workflows, but request/decode timings must establish the actual delay first.

## Hosted data/API rehearsal result

[Run 46278891598](https://github.com/Ryanschmidt224/engineering-challenge/actions/runs/46278891598), source `6d6810d1d64e9ee639692b9e2061e002940f6e38`, passed November 29 at approximately 8:32 AM Arizona time. It used the newer November 29 2:18 AM nightly archive, so its counts differ from the November 28 offline snapshot. The [aggregate JSON](hosted-recovery.json) records 26,830,693 archive bytes, 33 tables, 776 matching rows, 31 matching objects including HTTP/custom metadata, zero foreign-key errors, two restored project states and 19 matching project-file downloads. Persistence after code redeployment and an independent write passed. Workshop/Lessons authenticated response sizes were 118,142/1,019 bytes. All test resources were deleted with no cleanup errors.

This verifies hosted D1/R2 data and API recovery with a fresh synthetic test operator. It does not verify original-owner password/login, browser UI recovery, a physical cold start, browser/network performance or long-session memory. The helper had no static UI, production database binding, production routes, cron or AI credentials. Its temporary production R2 source binding was removed before target restore. Source-bucket writes were zero. Private archive material remained in the runner's temporary directory and was deleted; only aggregate evidence was uploaded. The subsequent original-owner sign-in result below closes the credential check; this earlier data/API run did not include it.

## Guarded hosted runner

The isolated workflow in `.github/workflows/hosted-recovery.yml` receives `BUILDINGSCHMIDT_RECOVERY_CF_TOKEN` only after its guard tests. It runs only on the owner repository's recovery branch, by manual dispatch or a commit explicitly marked `[run-recovery]`. Normal PR/push validation does not receive that credential.

`scripts/recovery/hosted.mjs` creates unique `bs-recovery-RUN-ATTEMPT` resources after collision checks. A one-run authenticated helper reads only the verified archive catalogue and latest archive through the production R2 binding; no source write method is present. That binding is removed and the new deployment checked before target import/upload is allowed. The production Worker, D1 database, routes and schedule are never modified. Target writes require empty new stores or refuse overwrite. After row/hash/metadata verification and code redeployment, actual project domain reads, file downloads, normal authentication, global collection reads and an independent write are checked. Original owner password/login and browser-rendering performance remain outside that probe.

Cleanup empties only the bound test bucket, checks the exact created database ID/name, and deletes only this invocation's test resources. Any cleanup failure is visible in the aggregate summary and requires follow-up; a failed rehearsal never implies success. Archive/SQL/object data are held in a private temporary runner directory, removed in `finally`, and never included in artifacts. The only uploaded artifact is the aggregate summary. Native tests verify the auth/source-write fences, nonempty-target refusal, BLOB/byte restoration, audit and persistence after code replacement.

## Original-owner sign-in operator

The same bounded recovery workflow supports the owner-approved final login check on `codex/restored-owner-login`. After exact restoration/audit, it enables a ten-minute recovery-only sign-in screen, uses the unchanged restored account records and normal account/session implementation, and checks project/file reads through the real authenticated application. No synthetic account is created in this mode. The only public routes are the expiring operator page/script, the normal account endpoint and its owner-authenticated verification action. All restore/audit/cleanup operations still require the one-run RPC secret. The production R2 read binding must already be removed. Account signing uses a fresh target-only secret; original password hashes and identities are not rewritten.

The owner enters the existing website password through secure browser sign-in; credentials are never requested in chat, sent through GitHub, or included in receipts. A successful authenticated read of the restored owner's actual projects/files creates an aggregate target-only receipt. The runner polls for that receipt for at most ten minutes and then removes the target resources in `finally`, including on expiry or failure. This is an account/recovery API check through a minimal operator screen, not a full restored application UI acceptance test.

## Final owner sign-in result

[Hosted run 46280797133](https://github.com/Ryanschmidt224/engineering-challenge/actions/runs/46280797133) passed November 29 at approximately 8:55 AM Arizona time. The owner signed in through the secure browser form with the existing website credentials against the unchanged account records in the restored November 29 archive. The normal application authentication/session boundary then allowed two original-owner project-state reads and all 19 ready file reads. The browser displayed the success counts and both restored project names. The [aggregate receipt](restored-owner-login.json) records successful original-owner password verification, exact row/object restoration, persistence after redeployment and zero cleanup errors. No synthetic account or password change was used. Production was untouched.

This completes the original-owner sign-in check left open by the earlier offline and hosted API runs. The minimal disposable operator screen does not claim a full cloned application UI acceptance pass. The live site's owner session, project/photos and fifteen Checklist/Detailed round trips were checked separately: all checklist returns had 391 DOM nodes. That observation does not establish heap retention or network/rendering timings. Deeper performance work is deferred by owner decision unless a concrete slowdown appears; there is no optimization queued from these measurements.
