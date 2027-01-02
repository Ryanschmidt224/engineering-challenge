import { section, button } from "./ui.js";
import { node } from "./workshop-ui.js";

// Keep this guide independent of account data. A new owner can learn the
// distinction between membership, usage and stock before creating a part.
const topics = [
  {
    title: "Find parts from an earlier project",
    brief: "Start in Parts. On a phone, tap Browse parts to see the sidebar.",
    steps: [
      "Open the collection with the former project name. Choose a numbered part to edit it in Parts. Shared numbers open the same original wherever you find them.",
      "The starting collection lists the parts in use when it was created. Later changes to the build and collection are independent. Use Compare with BOM to see the difference.",
      "After moving to Parts, open Website settings → Legacy records → Original records for earlier files, notes, development tests and history. Old project bookmarks open the same read-only records. A test with no parts can still contain useful notes.",
    ],
    links: [
      ["Open parts", "/items.html"],
      ["Original records", "/project.html?view=originals"],
    ],
  },
  {
    title: "Group related work in a collection",
    brief: "A collection answers “What do I want to find together?”",
    steps: [
      "In Parts, select New collection. Give it a name, then choose Add parts. Check the records you want and select Save selection. A part can belong to several collections.",
      "For example, collect a slip ring, its bearing, the assembly fixture and test software. A technician can find all four together even though the fixture and software stay in the shop.",
      "Choose an optional Owner from People when creating a collection or under Edit collection. Use the owner filter to find their collections or choose Unassigned. The parts keep their own engineering and manufacturing owners.",
      "Use Compare with BOM to see the direct components of one assembly. Collect adds a shortcut. Remove takes one out of the collection. Finish with Save membership. Neither action changes a build or moves stock.",
      "Choose a List profile at the top of the Parts sidebar. Open My settings to choose and order that person’s My parts and My collections. Switching profiles leaves sign-in and permissions unchanged. Open Collections to search all lists. Pinned collections appear first in the selector. Choose New collection at the bottom of the selector to get started.",
      "Check parts and open Change collections to add, remove or replace their memberships. Review hidden choices and confirm any replacement.",
      "In Manage collections, search by name, description, owner or a member part. Choose + beside one collection or use Bulk Select for several. Choose an action, then Save changes.",
      "Use Filters → Collections to find parts in a collection, in My collections, in several collections or in none. Turn on Columns → Collections to see their memberships.",
      "Choose a collection for Edit collection or Delete collection. Confirming deletion removes the list. Its parts, inventory and previously published configurations stay intact.",
    ],
    links: [
      ["Open parts", "/items.html"],
      ["My settings", "/items.html?view=my-settings"],
    ],
  },
  {
    title: "Build an assembly from parts",
    brief: "A bill of materials (BOM) answers “What does it take to make one?”",
    steps: [
      "Search Parts by number first. Create a new part only when the part needs its own identity. Open the parent part, expand Components, choose Add component and select a part from All parts, Common stock or Collections.",
      "Enter the quantity for one parent. If one slip ring needs six copper rings, enter six. A build of three slip rings requires 18 copper rings before subtracting available inventory.",
      "Adding the first physical component makes an eligible part an assembly. It keeps its number. Expanding Components shows its feature tree. A fixture used to build it belongs in the collection unless it also goes into the finished assembly.",
      "To change the order, drag a row into the gap between two children. On a phone, tap the row’s grip, choose Parent assembly and position, check Quantity per parent and select Save component.",
    ],
    links: [
      ["View assemblies", "/items.html?category=assemblies"],
      ["Open components", "/items.html?category=individual"],
    ],
  },
  {
    title: "Choose a configuration for each position",
    brief: "Use the same actuator twice with a different stroke on each axis.",
    steps: [
      "Create a template in Parts. Use an assembly that has no inventory or released revisions. Add the shared housing and each rail option under Components. Set up manufacturing operations if the steps differ by rail.",
      "Open Configurations → Set up configurations. Add a group named Stroke and choose one rail per build. Leave shared components required. Use optional extras for accessories and block pairs that cannot fit together.",
      "Save the 100 mm and 250 mm designs as named configurations. Choose component quantities, any nested builds and the operations for each. A plan can stay unnumbered while you work. Assign a unique number to publish a build that can be placed, tracked, made or quoted.",
      "In the parent, add the actuator twice as two separate lines. Under Components → Contains, right-click the first position and choose Select configuration. Choose the 100 mm build. On the second position, use the configuration button and choose 250 mm. Each line keeps its own quantity. A single line with quantity two uses one configuration for both.",
      "Open a rail and select Used in to see each direct parent and the quantity per assembly. Expand Higher assemblies to follow its actual path. A template lists alternatives. Only the selected components in a numbered build are required to make it.",
      "Check the numbered build before release. Review its drawing, operation setup and component revisions. To change the combination later, copy the configuration and give the new design its own number. Released work orders retain their original components.",
    ],
    links: [["Find an assembly", "/items.html?category=assemblies"]],
  },
  {
    title: "Sell a configurable assembly or kit",
    brief:
      "A sales number identifies the offer. Each quote records the exact selection.",
    steps: [
      "Track each eligible numbered part or assembly in Inventory in pieces (pcs). Put alternatives in collections such as Machines and Computers. The list itself makes no claim on stock.",
      "Go to Orders → Quotes → Configurations → New configuration. Enter the sales number, base price and final workdays per batch. Choose Assembly for integration and test or Kit for packing and inspection.",
      "Choose one alternative per group, include required parts or offer optional extras. Set component quantities, price adjustments and blocked combinations. Save the configuration. Adding parts to a collection later does not automatically offer them for sale.",
      "Choose Configure. Check the build summary, priority and expandable lead time tree. Save a named combination to reuse its choices with current prices. Add each build as a separate quote line and review Customer preview.",
      "After approval, confirm the customer order to reserve the selected parts. Ship complete systems from the order. Each shipment deducts the selected components and bills the agreed system price.",
    ],
    links: [["Open configurations", "/inventory.html?setup=all#quotes"]],
  },
  {
    title: "Find Workshop records in the catalog",
    brief:
      "Use the catalog to compare specifications and identify an exact part.",
    steps: [
      "In Parts, open Warehouse. Browse by family or search for a manufacturer and part number. Check specifications, supplier links and documents before choosing a product.",
      "An existing catalog listing can be useful even if you order it only once. Use the original numbered part for another assembly so the same component is easy to find under Where used.",
      "To change a numbered part’s listing, use its Add to menu in Parts and choose Add to catalog or Edit catalog listing.",
    ],
    links: [["Browse the catalog", "/workshop.html"]],
  },
  {
    title: "Choose common stock and set replenishment",
    brief: "Common stock identifies the parts you intend to keep on the shelf.",
    steps: [
      "With inventory enabled, open a part and expand Collections just above Build & test log. Check Common stock and select Save memberships. For several parts, check the rows in Parts, choose Organize, then save your changes.",
      "The checkmark alone places no orders. Existing reorder rules continue independently. To change replenishment, open Inventory and review the reorder point, target stock or fixed quantity, and whether automation is enabled.",
      "If 10 bearings are available and the build requires 11, the immediate shortage is one. If replenishment runs and the target after the build is 25, the total need is 26 before incoming orders, supplier minimums or package rounding. The one missing bearing is already included.",
    ],
    links: [["Open common stock", "/items.html?category=commonStock"]],
  },
  {
    title: "Review a shared part before release",
    brief:
      "A newer design may be available while a build still uses an earlier revision.",
    steps: [
      "Open Where used on the original part. Follow each parent link and check its saved revision and quantity against the changes you intend to make.",
      "If two assemblies use revision B and the original now has revision C, check each assembly separately. Opening the new revision does not update the older build. Confirm fit, approved instructions and existing work before adopting an update.",
      "Before manufacturing, check the released revision required for the build and its drawing. If they disagree, resolve the revision with the engineering owner before starting.",
    ],
    links: [
      ["Open parts", "/items.html"],
      ["From quote to shipment", "/knowledge.html?view=quote-to-ship"],
    ],
  },
];
export function showPartsGuide(root) {
  const article = node("article", "", "order-guide");
  const heading = node("div", "", "guide-heading");
  const toggle = button(
    "Expand all",
    () => {
      const expand = toggle.textContent === "Expand all";
      for (const block of article.querySelectorAll("details"))
        block.open = expand;
    },
    { small: true },
  );
  const sync = () => {
    toggle.textContent = article.querySelector("details:not([open])")
      ? "Expand all"
      : "Collapse all";
  };
  heading.append(node("h2", "Parts, assemblies and collections"), toggle);
  article.append(
    heading,
    node(
      "p",
      "Use Parts to find a record, Collections to group related work, and the assembly’s bill of materials to define what goes into it.",
    ),
  );
  for (const topic of topics) {
    const {
      root: block,
      header,
      body,
    } = section({ title: topic.title, open: topic === topics[0] });
    block.ontoggle = sync;
    header.append(node("span", topic.brief, "guide-brief"));
    const instructions = node("ol"),
      links = node("div", "", "guide-links");
    for (const text of topic.steps) instructions.append(node("li", text));
    for (const [name, href] of topic.links) {
      const link = node("a", name);
      link.href = href;
      links.append(link);
    }
    body.append(instructions, links);
    article.append(block);
  }
  root.replaceChildren(article);
}
