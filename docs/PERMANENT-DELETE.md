# Permanent deletion: approved scope and implementation work

Owner request, November 29, 2026: provide permanent deletion throughout the website wherever Archive/Retire is offered, including feature-tree placements, instructions, photos and saved revisions. No existing user data may be deleted as part of implementation/testing.

## Owner decisions

- Delete only the selected placement. Keep the underlying engineering definition while any other placement remains. Erase definition-owned data only after its last placement is removed.
- Remove deleted content from saved revisions as well. Do not leave a hidden archival copy in the live database or current exports.
- Downloaded and earlier whole-site backups may retain prior copies. Existing whole-site backup retention remains unchanged.

## Surface inventory

| Area | Targets |
| --- | --- |
| Project feature tree | Part/tool placements; assemblies and their selected subtree; archived placements |
| Work instructions | Steps, child entries, dated instruction copies and their attachments |
| Development log | Attempts and attached photos; clear source links in surviving instructions |
| Project photos/files | Gallery entries, history/record attachments, saved CAD uploads and CAD links |
| Project history | Saved part revisions, records and archived content |
| Workshop | Categories, templates/families, products, photos and references |
| Lessons Learned | Lessons and attached photos |
| Projects | Existing permanent project deletion remains the reference behavior |

## Required implementation properties

Use the existing owner/origin/revision/operation guards and shared confirmation dialog. Present archive and permanent delete as distinct actions in active and archived views. Preview descendant/reference effects before confirmation. Preserve other placements, independent imported Workshop copies and unrelated content. A second command retry must finish or replay the original operation, never repeat its effects against replacement data.

Deletion spans D1 and R2, so admission and completion need durable receipts, a bounded file-cleanup phase and visible retry state. Reject new conflicting writes while a deletion is admitted. Never delete an object merely because its UI link is removed: determine whether surviving current or saved content still uses it. Never delete an external Dropbox object; delete the website link only.

History uses content-deduplicated, hashed frozen values. Deleting from saved revisions requires rebuilding affected frozen values/references with verified hashes, removing superseded values that have no remaining references, and preserving unrelated revision content. Simply deleting a database row or hiding it in a renderer would leave copies or break recovery and is insufficient.

Preserve permanent project-number reservations and operation/deletion fences. Define part-number behavior explicitly when moving its reservations out of erasable configuration records. Backups must include any new deletion/cleanup receipts. Test restore of both completed and interrupted deletion states.

## Verification before release

- Cross-project/owner isolation, stale revisions, same-origin refusal and operation replay.
- Selected placement versus shared engineering definition; nested assemblies and archived descendants.
- Saved revision pruning, frozen-value hash/reference integrity and unchanged unrelated evidence.
- Shared photo retention; unreferenced bytes removed; failed/interrupted R2 deletion resumes.
- Workshop/project independence, linked-category descendants and lesson attachments.
- Active/archive menus, cancel/confirm/retry flows, desktop and phone.
- New whole-site/project export and independent restore remain readable after deletion.

## Status

Inventory and owner policy are recorded. Permanent item-deletion endpoints and menus are not implemented or deployed yet. The small Checklist Note limit and redundant-empty-message removal are separate UI work in PR #188.
