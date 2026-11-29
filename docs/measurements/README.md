# Recovery and performance evidence

Measured November 28, 2026, against the #183 source tree. These files contain aggregate results only; no archive, SQL rows, account records, private file names, credentials or original image bytes are committed.

## Actual nightly archive: isolated offline rehearsal

The owner-authorized November 28 2:17 AM Arizona archive was downloaded through the existing authenticated archive endpoint. Its 38,353,093 bytes passed the existing offline verifier: 758 database rows and 32 objects. The verifier's chained content digest is `3c03fbeda76f29197388bb35ca3606bdc2fa6b8dce5fb66eee19a834d6561598`; the whole-file SHA-256 is recorded separately in the JSON report.

`scripts/rehearse-site-backup.mjs ARCHIVE NEW_PRIVATE_DIRECTORY` reconstructs the archive in new local native Cloudflare D1/R2 stores. It refuses an existing destination, requires empty stores, verifies every table against an independent SQLite reconstruction, checks all object hashes and HTTP/custom metadata, cold-restarts the runtime, checks foreign keys, opens all restored project states and downloads their files, and proves an independent write. It never connects to Cloudflare or restores over live bindings. Use a private directory outside the checkout for real input/extracted data.

The real archive passed: 32 tables, 758 rows, 32 matching objects, zero foreign-key errors, three restored project states and 23 matching project-file downloads, plus cold restart and an independent write. This is a point-in-time backup from before later work-instruction edits and later project deletion; the current site's later content is not expected in this archive.

Authentication scope matters: a fresh synthetic operator exists only in the isolated target and exercises the real authentication boundary, Workshop and Lessons APIs. The operator owns no restored projects, so its empty project directory is expected. Restored private project reads use explicit original owner context at the domain handler. Original owner credentials were not supplied or tested. A hosted private clone and original-owner sign-in remain separate pending checks; the offline rehearsal is not presented as a hosted restore.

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

## Hosted rehearsal boundary

Cloudflare account access is required. Create new, clearly named D1/R2 stores and a private owner-authenticated Worker with production bindings, routes, cron and paid AI disabled. Import the verified SQL/objects, preserve original identities, cold-restart, check owner sign-in, API/UI reads, original-file hashes and independent writes, then record the exact build/bindings and outcome. Never import recovery SQL over the production database, publish backup material, or place private recovery data in GitHub artifacts. No hosted resources have been created by the offline rehearsal.

## Guarded hosted runner

The isolated workflow in `.github/workflows/hosted-recovery.yml` receives `BUILDINGSCHMIDT_RECOVERY_CF_TOKEN` only after its guard tests. It runs only on the owner repository's recovery branch, by manual dispatch or a commit explicitly marked `[run-recovery]`. Normal PR/push validation does not receive that credential.

`scripts/recovery/hosted.mjs` creates unique `bs-recovery-RUN-ATTEMPT` resources after collision checks. A one-run authenticated helper reads only the verified archive catalogue and latest archive through the production R2 binding; no source write method is present. That binding is removed and the new deployment checked before target import/upload is allowed. The production Worker, D1 database, routes and schedule are never modified. Target writes require empty new stores or refuse overwrite. After row/hash/metadata verification and code redeployment, actual project domain reads, file downloads, normal authentication, global collection reads and an independent write are checked. Original owner password/login and browser-rendering performance remain outside that probe.

Cleanup empties only the bound test bucket, checks the exact created database ID/name, and deletes only this invocation's test resources. Any cleanup failure is visible in the aggregate summary and requires follow-up; a failed rehearsal never implies success. Archive/SQL/object data are held in a private temporary runner directory, removed in `finally`, and never included in artifacts. The only uploaded artifact is the aggregate summary. Native tests verify the auth/source-write fences, nonempty-target refusal, BLOB/byte restoration, audit and persistence after code replacement.
