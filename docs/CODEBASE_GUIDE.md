# Building Schmidt — codebase guide

Private application with an owner workspace and invite-only manufacturing tasks on Cloudflare Workers with D1 metadata and immutable R2 files. `docs/STATUS.md` owns release status; this document owns the code map. The retired R2 project application is no longer an implementation or rollback target.

| Owner | Entry points / modules | Responsibility |
| --- | --- | --- |
| Parts and collections | `parts-views.js`, `parts-organize.js`, `component-tree.js`, `part-organization.js`, `initial-collections.js` | [Directory, BOM editing and account membership](PARTS_AND_COLLECTIONS.md) |
| Assembly workspace app | `project.html`, `assets/project-workspace.js` | Directory, navigation, current part/assembly screens and retained drafts |
| Directory layouts | `assets/directory-layout.js`, `functions/api/directory-layout.js` | Account preferences for Projects and Parts in separate R2 objects under `directory-layouts/`. Conditional writes protect other sessions. Saved separately from project data. |
| Development tests | `assets/project-development.js`, `functions/api/project-development.js` | [Test grouping, conversion, independent workspaces and task routing](PROJECT_DEVELOPMENT.md) |
| Project views | `project-tree-view.js`, `project-bom-view.js`, `instructions/index.js`, `project-history-view.js` | Presentation over current project identities and placements |
| Owner account | `site-header.js`, `project-signin.js`, `functions/api/accounts.js` | One Account menu and current-page owner dialog; existing account/session format |
| Inventory and purchase orders | `inventory.html`, `assets/inventory-*.js`, `assets/purchase-*.js`, `functions/api/inventory*.js` | [Stock and purchasing](INVENTORY.md), D1 receipts, vendor and buyer assignments, optional BOM columns |
| Assembly production | `functions/api/assembly-bom.js`, `functions/api/assembly-trace.js`, `assets/assembly-history.js`, `assets/assembly-genealogy.js` | [Build and trace](INVENTORY.md#build-an-assembly) on the existing work-order ledger. Each issue references its stock movement. Parent builds link to the source work order. |
| Task dashboard | `tasks.html`, `assets/tasks-page.js`, `assets/task-client.js`, `functions/api/tasks.js` | Ready, upcoming and completed operations across projects, with [handoff and access rules](MANUFACTURING_TASKS.md) |
| People and vendors | `assets/team-settings.js`, `assets/team-client.js`, `functions/api/team*.js` | Owner directory, invitations and membership |
| Global settings | `website-settings-page.js`, `website-settings-client.js` | Tags, owner labels, refresh without replacing drafts, backup/restore entry points |
| Workshop membership | `items.js`, `item-membership.js`, `item-library.js`, `workshop-membership.js` | Unified item creation and reversible Workshop listings |
| Workshop | `family-workshop.js`, `workshop-template-editor.js`, `workshop-references.js`, `workshop-db.js` | Controller state/save recovery, template fields, photos/references, persistence and project-use projection |
| Lessons Learned | `lessons-learned.js`, `lessons-model.js`, `functions/api/lessons-learned.js` | Notebook steps, autosave with revisions and retry identity, title links, archive/restore and photo ownership |
| Calculators | `calculators.js`, `calculator-directory.js`, `calculator-catalog.js` | Independent calculators embedded in Lessons Learned or opened standalone |
| Project photos | `project-media.js`, `functions/api/project-media.js` | One ordered component for summaries/parts/assemblies; first photo is main; old standalone pictures remain readable |
| Photo tools | `photo-editor.js`, `clipboard-files.js`, `file-selection.js`, `photo-controls.css` | Image-stage disclosure and native choose/drop/paste; no storage API inference |
| Project commands | `project-workspace-api.js`, `project-command.js`, `project-*-commands.js` | Owner checks, revision/operation IDs, atomic admission and data changes |
| Project files and recovery | `project-engine-files.js`, `project-backup*.js`, `project-restore-*.js` | Immutable uploads, full metadata/files and independent restores |
| Nightly monitoring | `functions/api/automatic-backup-status.js`, `assets/automatic-backup-status.js` | Conditional durable run status, missed/interrupted/failure reporting, explicit project-only coverage |
| Automatic whole-site backups | `site-auto-backups.js`, `site-backup-state.js`, `site-backup-storage.js`, `automatic-site-backups.js` | Leased, bounded, verified whole-site snapshots, retention and owner download list |
| Whole-site recovery | `site-data-backup.js`, `scripts/verify-site-backup.py` | Consistency-checked D1/R2 archive and offline validation/reconstruction |
| Shared visual rules | `theme.css`, `ui-kit.css`, `components.css` | Tokens, controls, field rows, section headers and cards; shared `.ui-editor-group` / `.ui-editor-fields` styling for project and lesson editors |

Browser modules should declare dependencies and initialize explicitly. DOM helpers remain safe to import into pure model/export checks; importing a helper must not bootstrap the UI or require `window` before use. `window.BSUI` is the current UI-kit bridge; current photo/clipboard helpers are named ES-module exports, not a retired global service.

## Shared controls and checks

- Use `assets/browser-preferences.js` for optional JSON display preferences. Leave keys and validation in the feature that owns them. A failed write returns false so the directory can distinguish a local copy from unsaved changes. Keep the server's account layout and checklist error handling separate.
- Import buttons and sections from `assets/ui.js` in module code. It calls the shared kit when rendering. Classic scripts continue to use that kit directly.
- The work order editor coordinates navigation and saves in `assets/manufacturing/work-order-dialog.js`. The summary, operation form and autosave queue live in `order-summary.js`, `order-operation.js` and `order-autosave.js` in the same directory.
- Use `privateJson` from `functions/api/http.js` for private JSON responses. Preserve endpoint-specific policies such as the vendor portal’s referrer header and the sign-in route’s session headers.
- `npm run check` starts with `check:names` for undefined names in browser and Worker code and `check:links` for local documentation file paths. The link check skips URL fragments and external destinations.

## Page loading

- `npm run build:assets` creates the deployable `dist/` directory. Wrangler runs this automatically. Each HTML page has its own compiled module graph, shared chunks and on-demand imports. Edit source files only. Run `BS_BUILT_ASSETS=1 npm run test:browser` after building to exercise the compiled UI.
- `node --test tests/asset-build.test.mjs` builds the pages and reports gzip bytes against `scripts/js-baseline.json`. Count each initial script or module preload once, with a separate budget for opening the project editor. These numbers help catch larger downloads. Also measure page readiness and the first useful click on a slow connection when changing loading behavior.
- The project client sends the last fully loaded revision when switching within an unchanged project. A successful write invalidates that snapshot until a refresh. The mounted tree belongs to a specific snapshot. Refresh it after changes and keep it mounted for simple selections.
- Private photo handlers check the user's access and the file record before looking up any cached image. A first request for `size=thumb` or `size=preview` uses the Images binding on the original R2 bytes. Derivatives use a separate named cache and are disposable. No original, backup, or database row needs a conversion. Keep full-resolution links free of the size parameter.

## Persistence contracts

- `project-part-numbers.js` derives current/former number reservations from item rows and immutable configuration snapshots. Renumbering writes both configurations and an audit event in the same guarded command. No separate ledger or migration is needed; archived/former numbers cannot identify a different item in the same project. The same item may return to its former number.
- Project item identity is separate from placements. Quantities, status and assembly membership belong to placements. Workshop selections freeze data into the project. Editing a project never updates the catalog. The standalone library read joins active Workshop products and owner stock using their IDs. Legacy catalog-only rows have a null projectId. Their first placement uses the revision-checked Workshop import command. When a numbered item already exists, the directory reuses its row. Project workspace reads stay within their own revision boundary.
- A command carries its original operation ID and expected revision. A transport retry replays that command. A conflict requires review, preserving the losing draft.
- Uploaded file IDs/bytes and captured historical evidence are immutable. Preserve deletion tombstones, retired-operation fences and restore staging/publication checks.
- The full Items directory supplies active assembly paths and per-placement parent IDs from the same project revision. `item-placement.js` selects by occurrence ID. A quantity-only PATCH validates the item, parent and exact unit before updating one quantity through the project receipt. Both preview and save use `placement-quantity.js`. A new placement uses the existing library or Workshop command.
- Workshop migration 8 links a product to its original numbered item by project and item ID. POST to the project engine library commits the item, listing and operation receipt together. PATCH uses a separate owner-scoped receipt and checks project or product revisions. The listed flag controls catalog visibility independently of archive state. Whole-site backups retain these links. The Workshop export includes unlisted products. Stock follows saved source IDs and units across listings and project placements without rewriting balances.
- Only authenticated validated project entry initializes the project schema. Workshop/Lessons reads can check readiness without creating project tables. Applied migrations are historical upgrade steps: add a new migration for a schema change; do not edit old ones.
- Current project archives and whole-site archives keep their existing formats. Older current-engine snapshot formats and downloaded readable exports remain supported. Stored archival bytes are data, not a reason to keep retired application controllers.
- Projects is the only project implementation and has no rollout variable. Retired API names have a small protected 410 boundary and no handler dependencies. Exact current API routes belong to `functions/api/api-routes.js`; prefix project routing remains in the Worker.
- Historical tile/link rows are export-only through `knowledge-archive.js`. The offline Workshop archive validator/restore retains old formats. Proof UI and synthetic commands live under `tests/`, excluded from production assets and imports.

## Checks and maintenance

`npm run check` checks syntax, module budgets, incremental formatting, CSS owners/producers and current regression tests, including native local Cloudflare D1/R2 recovery. `npm run test:browser` runs current owner workflows. Retired tests were removed with their feature owners; current backup/restore, history, stale-draft, media, owner and AI controls remain tested.

Use `npm run format:js` for owned modules. Follow the [engineering rules](ENGINEERING_RULES.md) for comments that explain non-obvious decisions to future maintainers. A 40,000-byte source warning prompts review. Modules reaching 60,000 bytes require a documented exception or a split by responsibility. Above 80,000 bytes an exception also needs explicit owner approval. Classic helpers keep their existing limits. New CSS belongs with its shared component or feature, uses theme tokens and removes replaced selectors. The old override cascade has been deleted.

Deployment checks validate source and preview builds. Production data deletion, a real paid lookup, hosted disaster recovery and account changes require their own explicit scope; fixture evidence is not proof those operations occurred.

## Login protection

`functions/api/login-attempt-limits.js` owns admission to the account password check. Valid login requests reserve an attempt before account lookup or PBKDF2. Normalized emails and the Cloudflare-supplied client IP each allow ten attempts per 15-minute window; sixty total attempts bound guesses that rotate both. All attempts, including successful ones, count. Public registration remains closed, `/api/auth` cannot accept a password, and account reads/sign-out do not consume this budget.

One R2 object, `login-protection/v1.json`, holds the complete bounded window. Email and client identifiers use domain-separated HMAC-SHA256 with the existing server secret; raw emails, IP addresses and passwords are not stored in the counter or logged. Only `CF-Connecting-IP` identifies a client; forwarded headers are ignored, and missing IPs share a conservative fallback. Keep this new current-storage prefix during cleanup.

R2 conditional creation/ETag updates reserve all budgets together across Worker instances. Rejected attempts do not extend the cooldown. Successful sign-ins do not clear concurrent reservations. State expires automatically when the window ends, with an HTTP 429, `Retry-After`, and readable guidance while blocked. The existing sign-in form preserves input and permits cancellation.

Corrupt/oversized state, missing ETags, exhausted bounded retries, storage errors and uncertain write replies return a generic HTTP 503 with a short retry interval before any password check. R2 can also throttle concurrent writes to a single key, so a burst may be refused earlier than the policy threshold. Existing sessions continue to work. This is a deliberately small private-owner control, not a general edge flood-defense service.

The limiter is included by existing whole-site backups and needs no binding, database migration, account reset or dashboard rule. Native local R2 tests cover conditional admission and restart; production cooldowns are not intentionally exercised during release verification.

## Browser security headers

`functions/security-headers.js` owns the application response policy. `scripts/check-security-headers.mjs --write` generates the checked-in root `_headers` file for Cloudflare asset-first responses. `npm run check` refuses drift. Worker-generated pages, API replies, redirects and errors receive the same defaults through a response wrapper; an existing stricter file CSP or framing policy is preserved. The wrapper passes the original stream through, retaining status, cookies, cache validators, content type and download metadata. Async dispatch is awaited so its failures reach the normal protected error response.

The enforced CSP permits first-party scripts plus the existing Cloudflare analytics script/collection hosts. It blocks inline scripts, event-handler attributes, evaluated code, object embeds, base changes, off-site forms and cross-site framing. Inline styles remain permitted for the existing layout/photo tools. First-party, data, blob and HTTPS images remain usable; same-origin frames and blob file flows remain available. X-Frame-Options, nosniff, a cross-origin referrer policy and limited browser permissions complement CSP. Camera use on the same origin and the existing clipboard/file controls are preserved.

Maintained pages use explicit external startup modules (`*-page.js`); keep feature helpers safe to import. Disposable proof startup is external too, entirely under `tests/` and outside production routing/assets. Native local Cloudflare tests exercise the actual `_headers` parser, asset-first/Worker-first routing, conditional revalidation, authenticated cookies, image bytes and document downloads. Browser tests verify normal startup, blocked injected scripts and cross-origin framing, including an isolated control response without framing headers. Full browser workflows cover photos, annotations, clipboard uploads, calculators, sign-in and export/recovery under the enforced policy.

## Save and upload recovery

`assets/request-result.js` owns shared response/error classification, without automatic writes or replay IDs. Successful uploads must confirm the requested ID; Projects writes must return a revision, and lesson saves a record/revision. Unreadable successes remain uncertain. Existing owner checks and API contracts remain server-owned.

`project-client.js` coalesces identical in-flight commands and retains exact IDs through transport failure and failed refresh. Explicit `acknowledge(projectId)` releases only confirmed, settled command bodies after the calling editor/action consumes a successful refresh. It retains uncertain commands, commands for other projects, and weakly held upload jobs. Server receipts and history are never pruned here.

Workshop family/product editors retain a confirmed-save checkpoint until the list refresh succeeds; unchanged retry refreshes only, and edited retry uses the returned revision. Workshop photo queues retain File objects/IDs until confirmation and retry list refresh separately from upload. Lesson queues retain remaining File objects/IDs in the current tab (not durable across reload); confirmed partial uploads are added to the draft once and a final-save retry uploads no bytes again. Before-unload guards include pending photo batches. Load saved lesson explicitly discards the local pending queue with the existing confirmation. Lesson thumbnails use protected server photo URLs; `media-upload-feedback.js` owns temporary object URLs and releases them at completion/error.

Failure-injection browser workflows cover lost committed replies, malformed successful JSON, partial batch failure, final-save reply loss, pending-selection replacement, reload persistence, and draft preservation. These run only against disposable storage.

## CAD links

`cad-link-model.js` owns bounded Dropbox shared-link validation (20 links per scope, file/folder kind, names, stable IDs, HTTPS/host/path checks, full query preservation) and the recognized CAD upload filename policy. `project-cad-links.js` uses guarded item edits for part/assembly `fields.cad_links`, and the `cad-links` overview action for project-level `cadLinks`. Every summary has a separate CAD files section, independent of its top assembly. Link edits merge against the current loaded item/overview and preserve unrelated fields; conflicts still require review. Remove link removes metadata only. No schema migration or new storage binding is needed. Optional live metadata checks use `functions/api/cad-metadata.js`; configuration and credential names (`DROPBOX_APP_KEY`, `DROPBOX_APP_SECRET`, or overriding `DROPBOX_ACCESS_TOKEN`) are documented in `CAD-DROPBOX.md`. Credentials stay on the Worker; no credential values belong in source or handoffs.

`cad-link-view.js` renders safe external anchors in live and captured configuration views. Existing project capture/export/import retains link metadata through ordinary fields/overview JSON; imported legacy CAD bytes remain readable and recoverable. Dropbox content/permissions/names do not synchronize automatically, and backups contain URLs, not external bytes. To freeze CAD content, keep a separate Dropbox revision copy and link to it.

New recognized CAD filename uploads are refused at project preparation and before first byte storage (including old pending preparations), and at Workshop upload admission. Exact completed legacy byte retries remain replayable; downloads, exports and restores are untouched. Unknown or disguised file types are not content-sniffed as CAD. Existing synthetic recovery fixtures now use inert generic engineering file names rather than the retired CAD upload UI; dedicated CAD tests also prove actual legacy `.step` download and restore compatibility.

## Instruction workspace

`assets/instructions/` owns the Checklist/Detailed presentation, contextual editors, pointer drag controller and the project repository adapter. Checklist progress is local to the current browser and is independent of instruction content and project revisions. `instructions/index.js` mounts the workspace on current project data. No lab fixtures, sample photos, localhost gates or local instruction-content storage are shipped.

Step body is the short Checklist Note. Migration 18 adds Detailed Note, a bounded list of authenticated photo file IDs, and an optional same-part development source ID. Named record prompt fields and attachments are preserved when a legacy entry is edited. New repeatable entries use the existing note record with an explicit instruction category; development entries use a development category without a step. Existing unscoped evidence remains in its original record form. No automatic reclassification runs.

`project-instruction-order.js` admits a complete active sequence and entry topology in one guarded command, validates ownership and one-level parent changes, and records before/after order evidence. It preserves original record configurations, step snapshots and immutable attachments. Reordering the legacy grouped sequence explicitly makes its active steps one continuous sequence; archived descendants remain excluded.

Step photo IDs are checked against ready project images and included in frozen part/instruction snapshots. Project backup columns/defaults and streaming validation retain the added metadata. Older backups get empty defaults. Source sample images never become website project data.

## Static asset identity and freshness

Keep source imports and HTML references free of version queries. The build combines stylesheets in page order and writes content-hashed CSS, classic scripts, module entries and shared chunks under `/static/`. Only those URLs receive a year of immutable caching. HTML revalidates so each deployment points to current assets. Source URLs under `/assets/` keep their validators. Account and API responses retain their own policies.

The Projects directory loads editor views on demand. A same-tab click carries the last confirmed menu switches through session storage for up to 15 seconds. These switches allow parallel reads, while the current response controls feature access and updates. No account, stock or order details are stored in this handoff. Each server request verifies its own session and shares the result with its handlers for that request only.

`scripts/check-asset-imports.mjs` parses the browser dependency graph with esbuild and checks all maintained HTML references. It rejects versioned module identities and classic/module double execution. The classic `ui-kit.js` bridge is loaded once per HTML page, not re-imported from module helpers. Native Cloudflare tests verify no-cache, ETags and conditional 304 behavior.

CAD `dropboxName` is optional for older records and preserves the actual external filename separately from `name` (the project label), `partNumber` and `fileType`. Live metadata names update independently of manual part/type overrides. URL-only inference cannot replace a known saved name. Shared read rendering is used for current and captured configurations; it never fetches external metadata when showing historical evidence. Link saves retain normal operation IDs, expected revisions and backup/history formats.

### Restricted individual deletion

`project-step-delete.js`, `project-placement-delete.js` and `project-record-delete.js` admit unused metadata deletion through existing project commands; `project-delete-references.js` supplies current/saved/staged reference conditions. `catalog-unused-delete.js` shares conditional leaf deletion between Workshop and Lessons Learned. The matching `assets/project-unused-delete.js` and `assets/catalog-unused-delete.js` own confirmations/previews; `action-guard.js` and the shared confirmation frame check dependencies after the normal Delete entry action opens. Associated files and immutable revisions explain blocked deletion in that dialog. Exact scope is in `PERMANENT-DELETE.md`; `project-instruction-delete-plan.js` checks the whole owned instruction scope, and `project-instruction-delete-cleanup.js` resumes exact-key file removal from the migration-19 journal. Normal project commands/replays and the existing nightly call drive cleanup; no additional schedule is added. Saved revisions are never rewritten.

`activity-feedback.js` owns the shared native progress-bar presentation and overlapping-operation lifetime. Shared editors, photo feedback and page operations use it, with `finally` cleanup. `confirmation-dialog.js` is a module and imports the shared check guard; maintained HTML loads it once as a module.

## Quick and full tests

For small changes, ask whether to run a full test. Quick checks are the default. Run `npm run check:quick` for static checks, the compiled asset build, security headers, sign-in, software downloads and private masters. Run additional tests for the affected feature.

GitHub compares the PR merge result with its base, or the pushed commit with the previous main commit. Up to eight changed files and 250 added plus removed lines use quick checks. Binary files count toward the file limit. GitHub also runs changed test files and matching module tests. CSS changes include desktop and mobile navigation. Larger changes run the complete suite. A manual run of **Validate application** or a PR opened with `[full test]` in its title requests all tests. Editing the title alone does not start a new run.
