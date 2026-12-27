# Parts and Collections

## Where to start

**Parts** opens the directory. On a phone use **Browse parts**. Pick a number to edit its original. **Where used** leads to the build context, which carries its own quantity and status. Use **My parts** for frequent records, or create a collection to keep related parts, assemblies, test equipment and software together. A part may belong to several collections.

**Move to Parts** lets the owner review the number of distinct items, shared identities and stored files in every build and development test. Finish outstanding recovery or deletion jobs first. Close old editing tabs. **Finish move to Parts** changes the account once. Opening the review alone leaves editing intact.

After the move, **Website settings → Legacy records → Original records** opens the receipt and links to saved summaries, CAD links, history, development tests, export and current parts. A test with no current items may still have meaningful results. Keep it for review. Old links to the build summary open this view. Links to individual placements keep their destinations. The receipt shows membership when the move ran. Parts and their histories can still change.

Existing collections and manual membership edits survive. Old workspace shortcuts are recorded in the receipt data. Their presence never pins every member or turns an entire group into common stock. Shared parts keep one identity across collections. Top-level items stay separate until an engineer defines their physical relationship.

## Choose a part number

In **Parts → New item**, leave **Auto assign part number** on to use general IT numbering. To use a different series, turn it off and type a prefix such as `HP` in **Part number**. Choose **Use HP102** if that is the number offered, or type your own complete number. The button only fills the field. **Create item** saves the part.

The suggestion uses the lowest free number in the series. Standard parts start at 100 and extended series start at 1000. For example, if HP100 and HP102 are taken and HP101 has never been used, the suggestion is HP101. Archived and former numbers stay reserved. If another editor saves the suggested number first, the form keeps your draft and refreshes the suggestion.

## Find and organize parts

At the top of the Parts sidebar, **List profile** shows whose **My parts** and **My collections** you are viewing. On a phone open **Browse parts** first. Choose an active person from People to switch both lists for this browser tab. To see the sign-in email or sign out, open **Account → My settings → View signed-in account**.

The owner account manages all these profiles. Choosing another name leaves login, permissions, assignments, ownership and edit history unchanged. The owner keeps the original selections. Other people start with empty lists. Select the same profile on another device to see the saved choices.

Open **My settings** from the sidebar or account menu. Check the parts and collections you use often. Use the arrows to change their order. Changes save automatically. Switching profiles waits until saving finishes. Clearing a list leaves it empty.

**My parts** shows your selected items. **My collections** opens by default. Expand **Collections** for the full list. Both lists support filtering by name, description, visible owner or a member’s part number or name. Searching in one list leaves the other list unchanged. With team management enabled, **New collection** and **Edit collection** let you choose one active person from People. Existing lists start unassigned. Assigning a collection grants no extra access and leaves engineering and manufacturing assignments unchanged. In People, archiving someone with a replacement or confirming **My name → Transfer and change** transfers their collections with their other duties. You can assign an individual collection back to an active person afterward.

The same sidebar stays beside an open part or assembly. Choose **Hide views** for more room, or **Browse parts** to show it again. On a phone it starts closed. You can switch **List profile** without closing the part. Save membership edits before following a shortcut. A shortcut opens its list in Parts. **All items** returns to the filters you came from.

### Bulk changes and filters

- To change which collections contain **parts**, choose **Bulk Select**, check parts or select all filtered parts and choose **Change collections**. Choose **Add to collections** or **Remove from collections** to keep unrelated memberships. **Replace all memberships** removes every other membership for the selected parts. Review the counts and confirm before applying. You can still use **Organize** to create a new collection.
- Open **Manage collections** and search or filter by owner or inclusion in My collections. Choose **+** beside a collection to change its owner (when team management is enabled) or add it to or remove it from the displayed profile’s **My collections**. Review the change and choose **Save changes**.
- To change several collections, choose **Bulk Select**. Check individual rows or **Select visible**, choose an action and use **Save changes**. The count includes checked rows hidden by a subsequent search. **Clear selection** starts a fresh selection. **Done** discards unsaved selections and restores the **+** buttons.
- To filter **parts**, enable **Collections** in **Filters**. Choose a specific collection, **In my collections**, **Multiple collections**, **Any collection** or **No collection**. To display memberships in the table, enable **Collections** in **Columns**.

These changes leave the bill of materials, quantities and original part records intact.

Open **Components → Contains** to edit a part’s children. **Used in** shows direct parents with the quantity needed per parent. Expand **Higher assemblies** to follow each path. These are physical relationships. Membership in a collection alone never creates a parent.

## Configure an assembly

1. Start with an untracked, unreleased assembly. For an existing stocked or released design, make a separate template. Under **Components** add the shared parts and all alternatives. Add any manufacturing operations that the different builds may require.
2. Under **Configurations → Set up configurations**, group alternatives, mark optional extras and block combinations that cannot fit together. Leave shared lines required.
3. Save a named plan for each design. Choose quantities, nested configurations and manufacturing operations. A plan without a number stays in the editor. Giving a plan its own unique part number publishes a separate build. Check the component revisions, drawing and routing before releasing it. The template itself is a list of choices and cannot serve as finished stock.
4. For a machine using two different actuator strokes, add two actuator lines. Right-click a position in **Contains** and choose **Select configuration**, or use the configuration button on a phone. Select the short build for one position and the long build for the other. Quantity two on a single line always means two identical configurations.
5. Track and replenish each numbered build independently. Use **Quote configuration** to quote the specific assembly. For a customer-selected bundle use [sales configurations](INVENTORY.md#sell-a-configurable-assembly-or-kit). When the design needs another combination, copy the configuration and give it another number. Earlier numbered combinations and released work orders keep their components.

## What moves stock

A collection is a list of references. **Compare with BOM** checks its members against the direct components of one assembly. For example, collect a fixture with the part it helps make. Only add the fixture to the bill of materials if a build actually consumes it. Collecting a bearing, removing a member or deleting the collection leaves its quantity and all release records unchanged.

Expand **Components** and choose **Add component** on a physical part to create its first assembly draft under the same number. Select an existing original from Parts, Common stock or a collection, or review the catalog and create a new item. Tool, variant, imported catalog selection and pinned records have separate engineering constraints. Open the original to change a pinned item. Imported catalog selections remain components. For a new assembly of purchased components use a separate parent part.

Open **Assembly instructions** and choose **Create instructions** in either **Checklist** or **Detailed**. After the first save, use **Add step** in the same place. Both views use the same steps. Creating a step leaves it unchecked.

A component quantity is per parent. A subassembly's quantity multiplies through its children. A drop in a sibling gap changes placement and order in one save. On a phone choose the grip, parent and position. The part editor limits changes to that part's tree. The last removal from an automatically created assembly returns its current display to individual part. Earlier explicit assembly records retain their classification. A removal keeps the original available. Review pending changes and release the draft through the existing engineering controls before using the new released structure.

**Catalog** preserves Workshop families, technical specifications, supplier links, photos, source documents and search. To mark a part as **Common stock**, open **Collections** above **Build & test log** on the part and select **Save memberships**. You can also use **Organize** in Parts. A catalog reference can be useful even when it is never stocked. Review the existing reorder point, target or lot size, supplier multiples and automation separately in Inventory. The flag by itself creates no reservations, orders or jobs. No existing replenishment settings are changed.

## Persistence and recovery

- The owner-only part-organization endpoint uses a conditional R2 write under `part-organization/<account>.json`. It stores stable IDs and short labels. No engineering fields, photos or balances are copied. Concurrent updates require a reload instead of silently replacing an earlier save. Whole-site backups cover this object. A single build export covers the build, without account-level lists.
- Schema 23 replaces the direct-source link validation trigger in the migration transaction. It allows a standalone assembly to accept a component from another workspace. The API requires a parent for that use. Owner, number, revision and one-hop source checks still apply. A nested shared child links directly to its original. If a different version already occupies that identity, review the conflict before adding it.
- Existing records stay at their current storage addresses. The migration performs no bulk relocation, stock adjustment, renumbering or retroactive revision change. The initial collection contains distinct active part IDs, including shared children. Further BOM edits do not rewrite that collection. The initial collection can be renamed, edited or removed independently. Catalog-only membership follows a first unambiguous numbered original. Multiple matches are never merged by name or manufacturer number.
- Schema 24 adds an account switch and a preparation token. The reviewed version includes owner, source revisions and organization version. A stale review requires a reload. A staged R2 object holds both list versions while D1 admits the change. Readers choose the version from the committed switch. Reopen the review after an interrupted request to see the receipt or retry.
- After the move, project-only tasks, implicit build demand and workspace editing retire. Explicit work orders, shared components, physical quantities, balances and revisions remain. Two triggers protect underlying storage from old project deletion and restore jobs.
- Keep the receipt, R2 organization object, storage rows, triggers and schema together in whole-site recovery. Use a schema-24 compatible deployment for converted accounts. Rolling back the web assets alone cannot reverse the move.
