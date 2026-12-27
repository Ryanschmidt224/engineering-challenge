# Current maintenance plan

See [Parts and Collections](PARTS_AND_COLLECTIONS.md#persistence-and-recovery) for schema 24, account organization storage and compatibility with earlier builds.

The Parts migration keeps storage addresses in service. Never purge records because their old project names no longer appear in navigation. Review an empty entry under **Website settings → Legacy records → Original records** for saved test results and files before proposing any cleanup to the owner. The move itself deletes nothing.

Checkpoint: November 29, 2026. The maintenance/recovery batch and owner-requested usability changes are complete. Application release #191 is `0846106c7f3fbcc94e980e539b3210e21e51b431`: 396 code tests, 202 browser tests and the Cloudflare preview build passed before merge. Production deployment evidence belongs to that release. [STATUS.md](STATUS.md) describes current behavior; release PRs own exact checks and Cloudflare receipts. Historical audits describe their original findings and do not create new work.

## Manufacturing history boundary

The December 2026 operational reset predates the work order history rollout. Missing earlier operational records are expected. The new close action records notes and instruction text going forward. Existing parts and project records do not supply evidence of a past production run. Never reconstruct missing completions by replaying inventory movements.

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

## Closed measurement batch; further work deferred

The bounded collection/photo baselines and nightly-backup recovery checks are complete. On November 29 the owner chose to defer deeper performance/memory measurement, complete restored-account sign-in, and close this maintenance batch. There is no queued optimization: resume measurement only for a demonstrated slowdown or another explicit owner request. Keep any future larger fixtures disposable and production observations read-only.

The owner is using the current work-instructions design on a real project. Keep its layout stable while collecting actual usability feedback; fixes for demonstrated defects remain appropriate. Checklist checks are browser-local session progress, not project-backed production records. Development log is already an approved separate feature; reviewed promotion is explicit and never deletes its source log.

## Remaining limits and deferred work

- Hosted data/API restoration of the November 29 nightly snapshot passed in disposable Cloudflare resources, including row/byte/metadata verification, redeployment persistence and independent writes. Original-owner sign-in subsequently passed in a separate hosted run below. That minimal recovery screen verifies authenticated project/file access; it is not a full cloned application UI acceptance test.
- The outside-copy confirmation is a recorded owner statement. The website cannot inspect its external storage location.
- Independent public/project hosting stays a late priority. Do not expand the private single-owner architecture as housekeeping.
- No blanket purge of working or historical files, migrations, compatibility readers or operation receipts is authorized by this plan.

## Completed recovery and measurement evidence

The actual November 28 nightly archive passed independent offline reconstruction in a native Cloudflare runtime: all 758 rows and 32 objects match, foreign keys pass after restart, all three saved project states and 23 project files read correctly, and an isolated write succeeds. The later hosted data/API rehearsal also passed, as recorded below. The final original-owner sign-in check is complete, as recorded below.

Repeatable synthetic collection timing and real-archive photo-size measurements are recorded in [measurement evidence](measurements/README.md). They establish a baseline without changing application behavior. Deeper browser/network/rendering and long-session memory measurements are deferred by owner decision; no speculative image or pagination changes have been made.

## Hosted recovery result and next boundary

[Hosted run 46278891598](https://github.com/Ryanschmidt224/engineering-challenge/actions/runs/46278891598) passed on November 29 at approximately 8:32 AM Arizona time. It restored the November 29 2:18 AM archive (26,830,693 bytes): 33 tables, 776 rows, 31 objects, exact database rows and file bytes/metadata, zero foreign-key errors, persistence after redeployment, two project states, 19 project-file downloads and an independent saved project. All temporary resources were removed; cleanup reported no errors. Production D1 was never bound, and the source backup bucket received no writes. See [aggregate evidence](measurements/hosted-recovery.json).

The Cloudflare login blocker for this data/API test was resolved with the owner-created temporary GitHub secret. The token expires December 6, 2026; it is not an application credential. This first hosted run did not test original-owner login; the final run below completed it. Further performance work is deferred unless a concrete problem appears.

## Final restored-owner sign-in: complete

[Run 46280797133](https://github.com/Ryanschmidt224/engineering-challenge/actions/runs/46280797133) passed November 29 at approximately 8:55 AM Arizona time. The unchanged original account records from the November 29 nightly archive accepted the owner-provided existing website credentials through secure browser sign-in. The fresh session then opened both original-owner project states and all 19 ready project files through the actual authenticated application API. The browser visibly confirmed success and listed both restored projects. No synthetic account or password reset was used. Original data/file audits and redeployment persistence passed again; temporary Worker, D1 and R2 resources were removed with no cleanup errors. Aggregate evidence is in [owner recovery result](measurements/restored-owner-login.json).

The live owner session was also verified on November 29. Fifteen Checklist/Detailed round trips on the live populated part returned the same 391 checklist DOM nodes each time; this is a bounded UI observation, not heap-retention or network timing evidence. The browser observation surface did not expose performance telemetry. The owner chose to stop deeper performance work and use the website on real projects. This maintenance batch is closed; no new feature or cleanup batch is queued.

## Usability closeout and account cleanup

The requested instruction/CAD/tab changes shipped in #187, #188 and #190. Restricted Delete shipped in #189 with consistent disabled controls for linked items. #191 expands instruction deletion to its exclusive contents and exact attached file bytes, with durable retry; saved revisions are never rewritten. Native tests prove post-delete project export/import-copy; browser workflows cover phone and desktop confirmation/cancellation and blocked actions. The final feature-commit checks passed.

Issue #74 supplied the photo/picture/daily-backup patches integrated by #75. Its original patch-install instructions are complete and must not be applied again. Later whole-site backups and recovery evidence above supersede its historical rollout gates.

The completed rehearsal used temporary account access. Retirement has not been independently confirmed. Account-owner cleanup is separate from website implementation and does not require another recovery run.
