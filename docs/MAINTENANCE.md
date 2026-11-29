# Current maintenance plan

Checkpoint: November 28, 2026, approximately 10:12 PM Arizona time. Production #179 is `619bc5dd686615c7cdf5e12938f7dc91d8ffaea3`. [STATUS.md](STATUS.md) describes current behavior; release PRs own exact checks and Cloudflare receipts. Historical audits describe their original findings and do not create new work.

## Completed

| Work | Evidence |
| --- | --- |
| Retire the old runtime, availability switch and deployed proof tools; restore route and formatting guards | #143; current recovery proofs run only in the disposable test server |
| Toolchain/advisories, login admission, browser headers, save/upload retries and memory lifecycle | Released changes recorded in STATUS; #179 code/dependency checks passed with zero advisories |
| Automatic whole-site coverage and backup monitoring | Live Website settings reports the November 28 2:17 AM scheduled copy passed full read-back; 36.6 MiB |
| Confirm a hosted run and record the existing outside-copy status | Checked November 28 at approximately 10:12 PM: newest verified copy above; the site records download and owner outside-copy confirmation at 9:27 AM |
| Canonical module identities and static cache policy | #179: 121 modules, zero versioned imports and zero double-loaded modules; nested instructions and stylesheet references have negative guard tests |
| Workshop controller extraction and approved CAD filename/type rows | #179: controller 29,795 bytes; guarded metadata/retry/recovery and desktop/phone workflows passed |
| Approved work-instructions and Development log | #180–#182 retained through #179; Checklist/Detailed, selected-header shade and dated history verified live |

#179 passed 373 code tests and 192 browser tests on its final feature commit. Its Cloudflare production build succeeded. The original 85 MiB retired-storage estimate was never independently remeasured; no further stored-data cleanup is queued on that basis.

## Next approved batch: measurement

Measure representative project photos, larger Workshop/notebook collections and repeated navigation before selecting optimizations. Record fixture size, request/response size, initial versus repeat load, reorder-to-confirmation latency and retained-memory behavior. Use disposable fixtures for larger datasets and failure injection; use read-only production observations for the current real project. Separate network time from rendering and original image size. Do not invent performance targets or add derivatives/paging/schema changes without evidence of a bottleneck.

The owner is using the current work-instructions design on a real project. Keep its layout stable while collecting actual usability feedback; fixes for demonstrated defects remain appropriate. Checklist checks are browser-local session progress, not project-backed production records. Development log is already an approved separate feature; reviewed promotion is explicit and never deletes its source log.

## Remaining limits and deferred work

- A verified hosted archive is not a production restore rehearsal. Native independent-target restore is covered by tests; a hosted restoration of a production snapshot remains unperformed. Any rehearsal should use an isolated target and preserve live data.
- The outside-copy confirmation is a recorded owner statement. The website cannot inspect its external storage location.
- Independent public/project hosting stays a late priority. Do not expand the private single-owner architecture as housekeeping.
- No blanket purge of working or historical files, migrations, compatibility readers or operation receipts is authorized by this plan.

## Recovery and measurement work in progress

The actual November 28 nightly archive passed independent offline reconstruction in a native Cloudflare runtime: all 758 rows and 32 objects match, foreign keys pass after restart, all three saved project states and 23 project files read correctly, and an isolated write succeeds. This does not complete the hosted/private-clone or original-owner-login checks. Cloudflare sign-in is required for that stage.

Repeatable synthetic collection timing and real-archive photo-size measurements are recorded in [measurement evidence](measurements/README.md). They establish a baseline without changing application behavior. Hosted/browser network, rendering and long-session memory measurements remain pending; no speculative image or pagination changes have been made.
