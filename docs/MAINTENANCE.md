# Current maintenance plan

Checkpoint: November 29, 2026, approximately 8:32 AM Arizona time. Production #179 is `619bc5dd686615c7cdf5e12938f7dc91d8ffaea3`. [STATUS.md](STATUS.md) describes current behavior; release PRs own exact checks and Cloudflare receipts. Historical audits describe their original findings and do not create new work.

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

- Hosted data/API restoration of the November 29 nightly snapshot passed in disposable Cloudflare resources, including row/byte/metadata verification, redeployment persistence and independent writes. Original-owner sign-in and restored browser/UI checks remain unperformed; the synthetic test operator is not proof of original-owner access.
- The outside-copy confirmation is a recorded owner statement. The website cannot inspect its external storage location.
- Independent public/project hosting stays a late priority. Do not expand the private single-owner architecture as housekeeping.
- No blanket purge of working or historical files, migrations, compatibility readers or operation receipts is authorized by this plan.

## Recovery and measurement work in progress

The actual November 28 nightly archive passed independent offline reconstruction in a native Cloudflare runtime: all 758 rows and 32 objects match, foreign keys pass after restart, all three saved project states and 23 project files read correctly, and an isolated write succeeds. The later hosted data/API rehearsal also passed, as recorded below. Original-owner sign-in and browser UI recovery remain separate checks.

Repeatable synthetic collection timing and real-archive photo-size measurements are recorded in [measurement evidence](measurements/README.md). They establish a baseline without changing application behavior. Hosted/browser network, rendering and long-session memory measurements remain pending; no speculative image or pagination changes have been made.

## Hosted recovery result and next boundary

[Hosted run 46278891598](https://github.com/Ryanschmidt224/engineering-challenge/actions/runs/46278891598) passed on November 29 at approximately 8:32 AM Arizona time. It restored the November 29 2:18 AM archive (26,830,693 bytes): 33 tables, 776 rows, 31 objects, exact database rows and file bytes/metadata, zero foreign-key errors, persistence after redeployment, two project states, 19 project-file downloads and an independent saved project. All temporary resources were removed; cleanup reported no errors. Production D1 was never bound, and the source backup bucket received no writes. See [aggregate evidence](measurements/hosted-recovery.json).

The Cloudflare login blocker for this data/API test was resolved with the owner-created temporary GitHub secret. The token expires December 6, 2026; it is not an application credential. Original-owner login was not tested. Browser/network/rendering and long-session retained-memory measurements remain open because this session's execution/browser environment became unavailable. No production optimization is selected from backend-only timings. Resume those measurements when a browser-capable environment is available, keeping production observations read-only and large fixtures disposable.
