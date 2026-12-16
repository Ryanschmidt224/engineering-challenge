// A transport step has two confirmations. The first changes custody, while
// the second records the destination. Planning always shows the final shelf.
export function destination(batch) {
  const step = batch.steps[batch.index];
  if (step?.kind === "deliver") return batch.vendor;
  if (["move", "pickup", "stock"].includes(step?.kind)) return step.place;
  return batch.location;
}

export function actionLabel(batch) {
  const step = batch.steps[batch.index];
  if (!step) return "";
  switch (step.kind) {
    case "deliver":
      return batch.transit ? "Confirm delivery" : "Start delivery";
    case "pickup":
      return batch.transit ? "Confirm return" : "Confirm pickup";
    case "move":
    case "stock": {
      const place = step.place?.split(" · ")[0];
      if (!place) return step.kind === "move" ? "Confirm move" : "Confirm bin";
      return (step.kind === "move" ? "Confirm on " : "Confirm in ") + place;
    }
    case "ready":
      return "Vendor says ready";
    case "buy":
      return "Create PO";
    case "paper":
      return "Complete paperwork";
    default:
      return "Complete";
  }
}
