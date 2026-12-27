# Parts and Collections

## Where to start

**Parts** opens the directory. On a phone use **Browse parts**. Pick a number to edit its original. **Where used** leads to the build context, which carries its own quantity and status. Use **Pinned** for frequent records, or create a collection to keep related parts, assemblies, test equipment and software together. A part may belong to several collections.

**Move to Parts** lets the owner review the number of distinct items, shared identities and stored files in every build and development test. Finish outstanding recovery or deletion jobs first. Close old editing tabs. **Finish move to Parts** changes the account once. Opening the review alone leaves editing intact.

**Original records** opens the receipt and links to saved summaries, CAD links, history, development tests, export and current parts. A test with no current items may still have meaningful results. Keep it for review. Old links to the build summary open this view. Links to individual placements keep their destinations. The receipt shows membership when the move ran. Parts and their histories can still change.

Existing collections and manual membership edits survive. Old workspace shortcuts are recorded in the receipt data. Their presence never pins every member or turns an entire group into common stock. Shared parts keep one identity across collections. Top-level items stay separate until an engineer defines their physical relationship.

## What moves stock

A collection is a list of references. **Compare with BOM** checks its members against the direct components of one assembly. For example, collect a fixture with the part it helps make. Only add the fixture to the bill of materials if a build actually consumes it. Collecting a bearing, removing a member or deleting the collection leaves its quantity and all release records unchanged.

Use **Add component** on a physical part to create its first assembly draft under the same number. Select an existing original from Parts, Common stock or a collection, or review the catalog and create a new item. Tool, variant, imported catalog selection and pinned records have separate engineering constraints. Open the original to change a pinned item. Imported catalog selections remain components. For a new assembly of purchased components use a separate parent part.

A component quantity is per parent. A subassembly's quantity multiplies through its children. A drop in a sibling gap changes placement and order in one save. On a phone choose the grip, parent and position. The part editor limits changes to that part's tree. The last removal from an automatically created assembly returns its current display to individual part. Earlier explicit assembly records retain their classification. A removal keeps the original available. Review pending changes and release the draft through the existing engineering controls before using the new released structure.

**Catalog** preserves Workshop families, technical specifications, supplier links, photos, source documents and search. Use **Organize** in Parts or the inventory checkbox to select **Common stock**. A catalog reference can be useful even when it is never stocked. Review the existing reorder point, target or lot size, supplier multiples and automation separately in Inventory. The flag by itself creates no reservations, orders or jobs. No existing replenishment settings are changed.

## Persistence and recovery

- The owner-only part-organization endpoint uses a conditional R2 write under `part-organization/<account>.json`. It stores stable IDs and short labels. No engineering fields, photos or balances are copied. Concurrent updates require a reload instead of silently replacing an earlier save. Whole-site backups cover this object. A single build export covers the build, without account-level lists.
- Schema 23 replaces the direct-source link validation trigger in the migration transaction. It allows a standalone assembly to accept a component from another workspace. The API requires a parent for that use. Owner, number, revision and one-hop source checks still apply. A nested shared child links directly to its original. If a different version already occupies that identity, review the conflict before adding it.
- Existing records stay at their current storage addresses. The migration performs no bulk relocation, stock adjustment, renumbering or retroactive revision change. The initial collection contains distinct active part IDs, including shared children. Further BOM edits do not rewrite that collection. The initial collection can be renamed, edited or removed independently. Catalog-only membership follows a first unambiguous numbered original. Multiple matches are never merged by name or manufacturer number.
- Schema 24 adds an account switch and a preparation token. The reviewed version includes owner, source revisions and organization version. A stale review requires a reload. A staged R2 object holds both list versions while D1 admits the change. Readers choose the version from the committed switch. Reopen the review after an interrupted request to see the receipt or retry.
- After the move, project-only tasks, implicit build demand and workspace editing retire. Explicit work orders, shared components, physical quantities, balances and revisions remain. Two triggers protect underlying storage from old project deletion and restore jobs.
- Keep the receipt, R2 organization object, storage rows, triggers and schema together in whole-site recovery. Use a schema-24 compatible deployment for converted accounts. Rolling back the web assets alone cannot reverse the move.
