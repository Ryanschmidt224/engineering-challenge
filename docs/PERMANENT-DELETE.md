# Restricted permanent deletion

The owner chose restricted Delete for unused items, with Archive retained for referenced items. This supersedes the earlier request to erase individual items from saved revisions. No existing owner data is deleted by implementation or testing.

## Behavior

Delete remains visible beside the existing item actions, including archived-item views. Unavailable actions are greyed out and explain the dependency on hover/focus: “Cannot delete because other items or saved revisions use this item. Archive it instead.” Photo and revision controls explain their specific saved connection. The server enforces the same restriction; a preview is not authorization.

| Area | Allowed removal | Connections that block removal |
| --- | --- | --- |
| Feature tree | Selected leaf placement; its definition only after the last unused placement | Children, archive groups, saved references; last-placement definitions with instructions, records, media, linked files or history |
| Work instructions | Unused step | Child steps, entries, photos, development sources, saved/current/staged references |
| Instruction/development entries | Unreferenced entry metadata | Child records, linked files, source links or saved/current/staged references; normal recorded history keeps most entries referenced |
| Workshop | Empty leaf category, template or unused product | Children, fields, products, uses, attachments and current/frozen project references |
| Lessons Learned | Unused lesson | Attached photos, links including title aliases, and current/frozen project references |
| Photos, attached files and saved revisions | Delete stays visible and disabled | They remain associated with their item or immutable evidence; existing Remove/Archive actions retain their meaning |
| Projects | Existing full-project permanent deletion | Existing typed-name, receipt, cleanup and retry behavior is unchanged |

Removing one of several placements preserves the underlying part and its other placements. An independent imported Workshop copy remains unchanged. No cascading subtree deletion is introduced. Current or saved references block removal; saved history and frozen hashes stay unchanged. External Dropbox objects are never deleted.

## Implementation boundaries

Project deletion commands reuse owner/origin, project revision, atomic admission and operation replay. Conditional metadata deletion checks dependencies again in the committed statement. Workshop and Lessons Learned reuse their existing owner/origin and integer revision contracts; a retry after successful removal returns success while the target remains absent. A stale revision or newly linked item refuses deletion.

The change has no migration, new dependency, history-redaction system or R2 cleanup job. Associated photo/file metadata blocks individual deletion, so these actions never delete stored bytes. Existing backups and downloads may retain older copies. Existing whole-project cleanup, deletion fences, project-number reservations, backup readers and restore fences remain intact.

## Verification

Native tests cover owner isolation, origin refusal, confirmation, stale revisions, project operation replay, shared placements, saved-reference refusal, lesson aliases, photo retention and unchanged history. Project export and independent import-copy are checked after a successful unused-step deletion. Browser tests cover confirmation/cancellation, disabled explanations, tree navigation and Workshop/Lessons workflows at desktop and phone widths. Release still requires all repository, browser and Cloudflare checks to pass.
