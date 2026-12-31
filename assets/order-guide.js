import { featureVisibility } from "./feature-visibility.js";

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

// The guide explains both paths even in a workspace with purchasing turned
// off. Only link to screens that the reader can open in this configuration.
const destinations = {
  quotes: ["Quotes", ["inventory", "production"]],
  "customer-orders": ["Customer orders", ["inventory", "production"]],
  planning: ["Plan supply", ["inventory"]],
  manufacturing: ["Work Orders", ["production"]],
  orders: ["Purchase orders", ["purchasing"]],
  receiving: ["Receiving", ["purchasing"]],
};

function stage(title, brief, instructions, ...screens) {
  const { root, header, body } = window.BSUI.section({ title });
  header.append(element("span", brief, "guide-brief"));
  const list = element("ol");
  for (const instruction of instructions)
    list.append(element("li", instruction));
  const links = element("div", "", "guide-links");
  for (const screen of screens) {
    const link = element("a", "Open " + destinations[screen][0]);
    link.href = "/inventory.html#" + screen;
    link.dataset.guideScreen = screen;
    links.append(link);
  }
  body.append(list, links);
  return root;
}

// CSS draws the connectors. Keeping the decision and both answers in the
// reading order lets a phone or screen reader follow the same two routes.
function stockPaths() {
  const decision = element("section", "", "guide-decision");
  const prompt = element("h2", "Can you fill the whole order from stock?");
  const branches = element("div", "", "guide-branches");
  const ready = element("div", "", "guide-path");
  ready.append(
    element("h3", "Yes · All four available"),
    stage(
      "Pick the reserved assemblies",
      "Go straight to shipping after checking all four.",
      [
        "In Customer orders, find the order by customer or reference. Check that the full quantity is reserved for this order.",
        "Match the part number and revision to the order. Pick the pieces from the correct storage location. Skip the buying and building steps for this shipment.",
      ],
      "customer-orders",
    ),
  );
  const short = element("div", "", "guide-path");
  short.append(
    element("h3", "No · Only one available"),
    stage(
      "Find the shortage",
      "Keep one reserved. Find a source for the other three.",
      [
        "On the customer order, find Order progress. Expand the tree to see each part and operation. Follow the bottleneck, the step that sets the earliest finish. For A1 this could be heat treatment on a guide pin.",
        "Each A1 needs one A1a, one A1b and one A1c. To build three A1s, 2 A1a in stock leave 1 more A1a to build. The 7 A1b cover all three. With zero A1c, build all three.",
        "Check existing jobs and incoming purchases before starting more work. A batch for inventory may already cover the gap. Use Plan for parts you make and Draft PO for parts you buy when those actions are available.",
      ],
      "customer-orders",
      "planning",
    ),
    stage(
      "Buy and receive missing parts",
      "The buyer checks supplier dates and quantities.",
      [
        "Check Purchase orders for an existing order or draft. Combine needs and check package sizes. A draft still needs a buyer to place the order with the supplier.",
        "For outside processing such as heat treatment, check the agreed price and priority on the operation before sending parts out.",
        "Record the expected date. If a supplier slips, check the customer order again and discuss any delay.",
        "When the delivery arrives, open Receiving. Record only the quantity that arrived so inventory reflects what the shop can use.",
      ],
      "orders",
      "receiving",
    ),
    stage(
      "Make, assemble and inspect",
      "Build missing components first. Finish and check A1 last.",
      [
        "A work order tells the shop what to make and how. In Work Orders, check Open and To Make first. For new work, link the job to the customer order when making the ordered item.",
        "Check the revision, instructions and materials before release. Check the start dates in Order progress. They count back from the promised date so components are ready before assembly.",
        "Check who owns the next operation. Record the material used under Materials, then complete the operations in sequence. Independent jobs can run at the same time.",
        "Build subassemblies before the final assembly. Record inspection and test results. Only accepted pieces enter stock. Recheck what is reserved for this customer.",
      ],
      "manufacturing",
      "customer-orders",
    ),
  );
  branches.append(ready, element("span", "or", "guide-or"), short);
  decision.append(prompt, branches);
  return decision;
}

export function showOrderGuide(root) {
  const guide = element("article", "", "order-guide");
  const heading = element("div", "", "guide-heading");
  const title = element("h2", "From quote to shipment");
  const flow = element("div", "", "guide-flow");
  flow.append(
    stage(
      "1. Prepare a quote",
      "A customer wants four A1 assemblies. What is the price and when can they be ready?",
      [
        "Open Quotes & Orders → Quotes → Quotes for customers → New. Enter the customer, part and quantity. Customer RFQ is the reference on their request for a quote. If a part is missing, check its Inventory setup in Parts. Match the revision to the drawing.",
        "Use Add line for another item. Off the shelf starts at the selling price saved in Inventory. Custom part uses your cost and margin. Custom work is a separate service, such as fixture design. Enter its price and workdays. It uses no inventory.",
        "For a system with choices, use Quotes & Orders → Quotes → Configurations. Set up the machines and computers you offer from Parts collections. Choose Configure, review the compatible parts and delivery options, then add that build to the quote. Each build can be approved separately.",
        "Each line has a quantity, price and lead time. If two prices depend on each other, give those lines the same Approval group. Leave it blank to let the customer choose either one.",
        "Open Cost & margin to check materials, setup, shop time and outside costs. Include components in the assembly cost. Margin is the share of the selling price left after costs.",
        "Start with Standard. Compare Priority 2 and Priority 1 for rush work. Filler uses spare capacity. Confirm supplier timing, fees and shop capacity. The ready date excludes transit.",
        "The estimate shares inventory across all lines. For example, if five are available and the first line uses four, only one is available for the next line. Expand a shortage to find the part or operation setting the date. Shipping together uses the last ready date.",
        "Choose a price and schedule, review the terms and select Save draft. Set Requested ready date and Valid through on the saved draft before sending. A quote reserves no stock.",
      ],
      "quotes",
    ),
    stage(
      "2. Send the customer copy",
      "Give the customer a price, lead time and expiration date.",
      [
        "Open Customer preview. Use Print / PDF to save the copy without internal costs or margin. Send the file through your usual email.",
        "Choose Mark as sent to lock the offer. To let the buyer respond online, select Create approval link, copy it and send it privately. Anyone with this link can view and respond to that revision. Revoke a link if it goes to the wrong recipient.",
        "Before ordering, use New revision to replace an offer that needs a change. Once any line has become an order, create a separate quote for new terms.",
        "If the customer declines, stop here. No order is needed.",
      ],
      "quotes",
    ),
    stage(
      "3. Record the approval",
      "Match the customer’s approval to the exact offer they received.",
      [
        "Check the quote number, revision, quantity, price and date against the customer’s written approval. If the offer expired or terms changed, send a new revision for approval.",
        "With the link, the customer chooses Approve or Decline per line, or Approve all pending. They enter a name and purchase order (PO) or reference, then submit. They can return later for pending lines until the quote expires. Refresh Quotes to see their reply.",
        "For an emailed approval, enter the PO or reference yourself. Choose Mark accepted for one item. For multiple lines, match the selections to the written reply and choose Record response. A customer PO is what they sent you. A supplier PO is what you use to buy parts.",
      ],
      "quotes",
    ),
    stage(
      "4. Confirm the customer order",
      "Recheck the date and reserve available stock for this sale.",
      [
        "Only approved lines move forward. Check each one separately. If the customer approved only the second line, it can use the pieces the first line would have needed.",
        "Review the updated stock and ready date. If the last available assembly sold while the customer decided, the shop now needs four instead of three. The accepted price stays fixed. Reconfirm timing with the customer if needed, then enter the agreed due date.",
        "If the released design has changed, stop and review a new quote with the customer.",
        "Choose Confirm order once. This reserves available pieces and checks your replenishment rules. Each approved line has its own order entry and due date. Use Same PO to move between them. Open it in Orders → Customer orders to track progress.",
        "On hand counts the pieces physically present. Available excludes pieces already promised. With two on hand and one promised to someone else, this order can reserve one. Both stay on the shelf until shipped.",
      ],
      "quotes",
      "customer-orders",
    ),
    stockPaths(),
    stage(
      "5. Ship the finished pieces",
      "Record only what leaves the shop. A partial shipment leaves a balance.",
      [
        "Open the customer order and match the part, revision and quantity to the packing instructions. Verify the delivery address and arrange shipment.",
        "Choose From location, enter Ship qty and select Ship order. Repeat for each storage location used. Shipping reduces on-hand stock.",
        "For custom work, enter Quantity delivered and select Record delivery when the work is complete. No parts leave inventory.",
        "If the customer accepts split delivery, shipping one of four leaves three to ship later. Track the remaining work on the same order.",
      ],
      "customer-orders",
    ),
    stage(
      "6. Invoice and close the sale",
      "Bill each shipment. Close once all quantities and payments are settled.",
      [
        "Each shipment or service delivery on a quoted order creates a draft invoice. Review it on the customer order, save it with Print / PDF, send it to the customer and select Mark issued.",
        "When you receive payment, choose Mark paid. This records payment received elsewhere.",
        "Once no pieces remain due and every invoice is paid, enter actual costs for the pieces shipped. Include materials, setup, labor, outside work and rush fees. Compare the result with the quote. Close sale locks the cost.",
      ],
      "customer-orders",
    ),
  );
  const steps = [...flow.querySelectorAll("details")];
  const expand = window.BSUI.button("Expand all", () => {
    const open = steps.some((step) => !step.open);
    for (const step of steps) step.open = open;
    updateButton();
  });
  heading.append(title, expand);
  function updateButton() {
    expand.textContent = steps.every((step) => step.open)
      ? "Collapse all"
      : "Expand all";
  }
  for (const step of steps) step.addEventListener("toggle", updateButton);

  const notice = element(
    "p",
    "Some links are hidden by your workspace settings. See Website settings → Features.",
    "guide-notice",
  );
  function showLinks() {
    const features = featureVisibility({});
    let unavailable = false;
    for (const link of flow.querySelectorAll("[data-guide-screen]")) {
      const [, required] = destinations[link.dataset.guideScreen];
      link.hidden = !required.every((feature) => features[feature]);
      if (required.some((feature) => features[feature] === false))
        unavailable = true;
    }
    notice.hidden = !unavailable;
  }
  window.addEventListener("feature-visibility-changed", showLinks);
  showLinks();
  guide.append(
    heading,
    element(
      "p",
      "Follow the arrows. Open any step for instructions and links. The A1 order is an example.",
    ),
    notice,
    flow,
  );
  root.replaceChildren(guide);
}
