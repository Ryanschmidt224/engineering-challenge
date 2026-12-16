// Action keys, not display labels, describe the side effect of each handoff.
export const routeActions = {
  work: "Task only",
  move: "Move parts",
  buy: "Create PO",
  deliver: "Deliver to vendor",
  ready: "Vendor reports ready",
  pickup: "Pick up & return",
  paper: "Complete paperwork",
  stock: "Put into stock",
};
export const routeLimit = 60;
export const hasDestination = (kind) =>
  ["move", "pickup", "stock"].includes(kind);
export const newStep = (label = "", kind = "work", place = "", note = "") => ({
  id: crypto.randomUUID(),
  label,
  kind,
  ownerId: "",
  owner: "",
  place,
  note,
});

export function newTemplate(source) {
  return {
    id: crypto.randomUUID(),
    name: source?.name ? source.name.slice(0, 75) + " copy" : "",
    vendorId: source?.vendorId || "",
    vendor: source?.vendor || "",
    steps: source
      ? source.steps.map((s) => ({ ...s, id: crypto.randomUUID() }))
      : [newStep()],
    archived: false,
  };
}

// This starter stays in memory until selected. It never provisions a vendor,
// places an order, assigns an operator or creates stock.
export function anodizeStarter() {
  return {
    ...newTemplate(),
    name: "Anodize",
    steps: [
      newStep(
        "Mill & label",
        "move",
        "A1 · Milled",
        "Label the batch with the part number, revision, lot and quantity.",
      ),
      newStep(
        "Clean & package",
        "move",
        "B1 · Packed",
        "Clean and bag the parts. Label each bag with the part and lot number.",
      ),
      newStep(
        "Create PO",
        "buy",
        "",
        "Combine ready batches for the same vendor. Check the drawing revisions.",
      ),
      newStep(
        "Attach PO & stage",
        "move",
        "C1 · Outgoing",
        "Place a copy of the PO with the labeled packages.",
      ),
      newStep(
        "Deliver to vendor",
        "deliver",
        "",
        "Check the package count against the PO at drop-off.",
      ),
      newStep(
        "Anodize & notify",
        "ready",
        "",
        "Record the vendor’s ready-for-pickup notice.",
      ),
      newStep(
        "Pick up & return",
        "pickup",
        "D1 · Returned",
        "Count the returned pieces. Give the paperwork to purchasing.",
      ),
      newStep(
        "Complete paperwork",
        "paper",
        "",
        "Match the packing slip to the PO and confirm received quantities.",
      ),
      newStep("Stage for inventory", "move", "E1 · Ready for stock"),
      newStep(
        "Put away in stock",
        "stock",
        "",
        "Confirm the bin and quantity before making parts available.",
      ),
    ],
  };
}

export const templateName = (t) => t.name.trim() || "Untitled template";
export const stepName = (s) => s.label.trim() || "New step";
export const vendorName = (t) => t.vendor.trim() || "Job vendor";
export const assignee = (t, s) =>
  s.kind === "ready" ? vendorName(t) : s.owner.trim() || "Assign on job";
export const isDraft = (t) =>
  !t.name.trim() || !t.steps.length || t.steps.some((s) => !s.label.trim());

export function handoffs(t) {
  let location = "Starting location",
    papers = "No PO yet",
    stock = false;
  return t.steps.map((s) => {
    const from = location;
    if (hasDestination(s.kind))
      location =
        s.place.trim() || (s.kind === "stock" ? "Bin on job" : "Shelf on job");
    switch (s.kind) {
      case "buy":
        papers = "PO created";
        break;
      case "deliver":
        location = vendorName(t);
        papers = "With vendor";
        break;
      case "ready":
        papers = "Ready for pickup";
        break;
      case "pickup":
        papers = "With purchasing";
        break;
      case "paper":
        papers = "Complete";
        break;
      case "stock":
        stock = true;
        break;
    }
    return { from, location, papers, stock };
  });
}
