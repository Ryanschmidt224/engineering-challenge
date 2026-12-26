# BuildingSchmidt engineering rules

Status: engineering standards under incremental adoption, 2026-11-22. Claude reviewed PR #45 with no blocking findings; the owner then authorized implementation and production deployment with the updated feature inventory. That latest authorization replaces the earlier hold on deployment. Unimplemented checks below remain proposals until their code is in CI.

**Goal:** in five years this site is still one clean system, not layers of patches. These rules apply to every change, whoever writes it. They are written so a reviewer can check a change against them instead of against taste.

**Who does what:** ChatGPT writes and ships code. Claude reviews: it reads pull requests, runs the checks and reports findings. The owner decides. One writer per change; reviewers do not push.

`docs/UI_STANDARDS.md` stays the detailed spec for the shared components. This file is the overall rulebook; where they overlap, they must say the same thing.

---

## 1. The principles

1. **One way to do each thing.** One style system, one section component, one button, one dialog, one tooltip system, one way to save data, one way to show save status. If a second way appears, one of them is deleted in the same change.
2. **Replacing means deleting.** A change that replaces a screen, component, file, endpoint or rule removes the old one in the same pull request: code, CSS, tests, routes and docs. "Leave it for now" is how the legacy layers were made.
3. **Fix at the source, never on top.** If something looks or behaves wrong, change the rule or function that causes it. Do not add a later, more specific rule or a wrapper to undo it.
4. **Plain, durable technology.** Standard HTML, CSS and JavaScript ES modules on Cloudflare Workers, D1 and R2. The deployment build bundles page assets with esbuild. Keep source modules runnable directly in the browser. A new dependency needs a written reason in the PR and the owner's approval.
5. **Small, named pieces.** Code is split by feature area (projects, assembly, part, work instructions, history, photos, files, knowledge, workshop), not by "misc", "polish", "extras" or "v2".
6. **The repository is the memory.** Agents forget between sessions. Rules, intent and the feature list live in `docs/`, and every session reads them before changing code.
7. **Explain why the code works this way.** When writing or changing code, leave a concise, plain-language comment beside each non-obvious decision. Tell the next human developer or AI assistant which constraint, assumption, failure case or tradeoff matters and what could break if the code changes. A useful comment can explain why a retry reuses a command ID or why a closed order keeps its original instructions. Skip comments that merely repeat the code. Update or remove comments when the behavior changes. Keep secrets, private records and conversation details out of comments.

---

## 2. Rules for code

### Structure
- New browser code is **ES modules** (`<script type="module">`) with explicit `import`/`export`. No new globals on `window` except the deliberate shared kit (`window.BSUI`) while legacy classic scripts still exist.
- One feature area per folder or file group, for example `assets/part/…`, `assets/history/…`. Shared helpers go in `assets/shared/…`.
- **Module review.** At 40,000 source bytes, check whether a JavaScript file has gained a separate responsibility. Keep related code and useful comments together. At 60,000 bytes, split the module or document a file-specific byte cap and reason. Above 80,000 bytes, also record the owner's explicit approval for that exception. The four legacy scripts keep their existing limits. The declarative Workshop seed remains exempt.
- No code runs at file load except imports and declarations. Pages start through one explicit `init`.
- No dead code: no unused functions, no unloaded files, no commented-out blocks, no "legacy" branches kept "just in case". Git is the archive.

### Data
- All writes go through the API with the existing protections: owner session, same-origin check, revision check (409 keeps the user's draft). Do not weaken these for convenience.
- Database changes only through **numbered, append-only migrations** in `functions/api/workshop-migrations.js` (or its successor). Never edit an applied migration.
- **Stable IDs.** Records keep their IDs forever so Knowledge links and History keep working. Archive instead of delete unless the owner asks for a permanent delete.
- Every stored data type is included in the export/backup format, with a restore test.

### Text and safety
- Insert user text with `textContent` / DOM nodes only, never `innerHTML`.
- Never log or display secrets. No passwords, keys or tokens in code, tests or docs.

---

## 3. Rules for styles (CSS)

- **Tokens only.** Colors, spacing, font sizes, radii, control heights and breakpoints come from `assets/theme.css`. No raw hex colors. Raw pixel values only for a documented one-off layout dimension.
- **Breakpoints:** use the documented values in `theme.css` (narrow 640 px, wide 1024 px) as layouts migrate. Native CSS does not allow `var()` in media-query conditions, so use those literal values there; custom properties can expose the same values to JavaScript. Unmigrated layouts retain their existing widths until reviewed.
- **Specificity:** one class per selector where possible, at most three simple parts. **No `!important`. No ID selectors.** No `:is(#launcher, …)` patterns.
- **Ownership:** each CSS file has one owner, either a shared component (`ui-kit.css`, `components.css`) or one page's layout. A page file never restyles a shared component; it asks for a named variant instead.
- **Strict class-producer check.** Fail when CSS classes have neither a literal producer in a loaded page/reachable module nor a documented code-built pattern in scripts/css-dynamic-classes.json. Keep dynamic patterns narrow and tied to their producing file. Comment text, selector-only lookups and unloaded files are not producers. Curated retirements fail if reintroduced. Static literal matches are conservative evidence; runtime states and historical rendering still need review.
- **Budget:** a rebuilt page loads at most **60 KB** of CSS uncompressed. Workshop and Knowledge load about 20 KB today; the legacy main page loads 572 KB.
- The legacy files (`site.css`, `site-workspaces.css`, `site-controls.css`, `site-polish.css`) are frozen: they may only lose rules, never gain them. When an area is rebuilt, its rules are deleted from them in the same PR. The end state is all four files deleted.

---

## 4. Rules for the interface

- Use a tooltip only for context the label leaves out. Remove repeated labels and fully visible values. Keep a way to read truncated text and give icon controls an independent accessible name.
- Keep each hint to one short sentence. Put longer guidance in expandable help. Explain blocked actions and consequential changes visibly where the decision is made.
- Use the shared tooltip system. Allow keyboard focus, a short hover delay and a help button on touch screens. Dismiss on Escape, click, scroll or drag. Recheck the hint when the value or action changes. Avoid a tooltip on an input that already has adjacent help.

- Screens are assembled from the shared kit: section, section actions, button, control, chip, dialog, tooltip/help, list card, status message. Never hand-build another `<details>/<summary>/<h2>/count` or another dialog shell.
- One control height for every button and input on a toolbar row; one section header height; one body padding.
- Vocabulary is consistent across screens. History uses the owner-refined wording: *Edit details, Create a Revision, Change selected product, Add record, Remove from build, Restore to build, Retire step*. Create a Revision opens an explanation/photo prompt and captures the saved part without opening the part-details editor, retaining its revision level and advancing the working part once. The part editor offers Save as revision (copy previous saved state, then save the next revision) and Save (overwrite at the same revision level), with tooltips. Archive part/subassembly is a tree context-menu action; removed items live in the parent’s History → Archive folder.
- Help text lives in one file (keyed), not scattered string literals.
- Communicate emptiness once: a zero count in a section header needs no redundant “No notes yet” line. Otherwise use one concise guidance line. Errors say what happened and what to do next.

---

## 5. Automated checks (must pass before merge)

Already in place:
- Syntax check of every script, `prettier --check` on CSS, node unit tests, browser workflow tests, CSS screenshot regression at 1440 px and 390 px.
- Frozen legacy CSS (hash baseline); `!important` and project-ID counts may not rise. Project-specific CSS ID counts are now zero.
- Strict static class-producer checking and curated retirement guard, with narrow documented dynamic patterns and CLI regression tests.

Progress and remaining proposals
1. **Completed: strict CSS class-producer check.** Unmatched classes fail CI unless covered by an explicit code-built pattern. Literal matches remain conservative static evidence. The original candidate count was reviewed before removal.
2. **No ID selectors or `!important` in any non-legacy CSS file** (zero, not "no increase").
3. **Breakpoint check:** migrated CSS uses the documented literal media-query values from `theme.css`; do not require unsupported `var()` syntax.
4. **JavaScript checks are enforced.** `scripts/check-js.mjs` warns at 40,000 bytes and enforces reviews for larger modules. In `scripts/js-baseline.json`, key each `moduleReviews` entry by repository path and give it a numeric `maxBytes`, a written `reason` and, where required, an `ownerApproval` reference. Check the reference during review. `tests/asset-build.test.mjs` separately limits the compressed JavaScript each built page requests initially and when opening the project editor.
5. **Unloaded-file check:** fail if an `assets/*.js` or `*.css` file is not referenced by any page or module. Today `work-tracker.js` and `site-components.js` fail this.
6. **CSS budget per page:** fail if the stylesheets a page loads exceed its budget.
7. **`innerHTML` guard:** fail on `innerHTML` assignments in new modules, except a reviewed allowlist of static templates.

A check is only relaxed by an explicit, reviewed baseline change in the same PR, with the reason in the PR description.

---

## 6. How a change is made

1. **Read first:** this file, `docs/UI_STANDARDS.md`, `docs/STATUS.md`, `docs/MAINTENANCE.md` and the relevant area code.
2. **One purpose per pull request.** Keep PRs reviewable: a rebuild of one area, one fix or one cleanup. No unrelated drive-by edits.
3. **The PR description states:**
   - what changed and why
   - what was deleted, which should be the replaced code, CSS and tests
   - which current maintenance or owner-requested items this touches and their new status
   - any rule exception and why
   - screenshots for visual changes (desktop and phone width)
4. **Review:** the owner asks Claude to review the PR before merging. Findings are labelled:
   - **Must fix:** a bug, data risk, security issue or rule violation; blocks the merge.
   - **Should fix:** a real problem that can follow in the next PR if noted.
   - **Opinion:** a suggestion, the writer's call.
5. **Merge** only with all checks green. Production deploys from `main`.
6. **Update the docs in the same PR** when behaviour, rules or features change. A doc that no longer matches the code is a bug.

---

## 7. Completed project-engine switch-over

The current project engine is the live application. Its former availability flag, old project runtime and deployed proof tools are retired. Do not apply the historical rollout instructions to current maintenance or reintroduce the old runtime.

Current scope and remaining work are in [STATUS.md](STATUS.md) and [MAINTENANCE.md](MAINTENANCE.md). The original feature inventory and acceptance sequence remain historical references under `docs/history/`. Current native and browser tests retain source/independent-target recovery coverage through the disposable test server. Any new change continues to preserve owner/origin checks, operation replay, immutable evidence, file ownership and recovery fences.

---

## 8. Documentation hygiene

- `docs/` holds **current** truth: rules, architecture, data model, UI standards, feature inventory, runbooks.
- Dated reviews, progress notes and handoffs are not kept as permanent docs. Fold anything still true into the current docs and delete the rest; Git keeps history. The dated infrastructure/prelaunch/Workshop/functional-part/CSS progress notes were folded into the current codebase guide and UI standards. Git retains their original versions.
- `docs/CODEBASE_GUIDE.md` is updated as each area is rebuilt, so it always describes the code as it is.
