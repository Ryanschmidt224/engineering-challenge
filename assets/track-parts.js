import { node } from "./workshop-ui.js";

// A single Workshop product can represent multiple originals. Its opening
// balance must be counted once, regardless of how many rows were checked.
function balanceKey(item) {
  const ref = item.productId
    ? "product:" + item.productId
    : "part:" + item.partId;
  return JSON.stringify([
    ref,
    item.tracking.unit.normalize("NFKC").trim().toLowerCase(),
  ]);
}

export function trackingReview(items, submit, cancel) {
  const { button } = window.BSUI;
  const form = node("form", "", "tracking-review");
  const choices = new Map();
  let skipped = 0;
  for (const item of items) {
    if (!item.tracking || item.stockIds?.length) {
      skipped++;
      continue;
    }
    const key = balanceKey(item);
    if (!choices.has(key)) choices.set(key, { item, numbers: [] });
    choices
      .get(key)
      .numbers.push(item.part_number === "—" ? item.name : item.part_number);
  }
  const n = choices.size;
  form.setAttribute("aria-label", "Starting inventory");
  form.append(
    node(
      "strong",
      n
        ? "Starting inventory · " + n + (n === 1 ? " balance" : " balances")
        : "No new balances to add",
    ),
  );
  if (skipped)
    form.append(
      node(
        "p",
        skipped +
          " already tracked or ineligible. Existing stock will stay unchanged.",
      ),
    );
  const entries = [];
  const dismiss = button("Cancel", cancel, { small: true });
  if (!n) {
    form.append(dismiss);
    return form;
  }
  form.append(
    node(
      "p",
      "Enter the quantity on hand for each part. Zero starts tracking with an empty balance.",
    ),
  );
  if (n + skipped < items.length)
    form.append(
      node("p", "Parts sharing a Workshop product and unit share one balance."),
    );
  const rows = node("div", "", "tracking-rows");
  for (const { item, numbers } of choices.values()) {
    const label = node("label");
    const input = node("input", "", "ui-control");
    const number = numbers.join(", ");
    const { unit, revision, familyId } = item.tracking;
    Object.assign(input, {
      type: "number",
      min: "0",
      max: "1000000000",
      step: "0.0001",
      required: true,
      value: "0",
    });
    input.setAttribute("aria-label", "Starting quantity for " + number);
    label.append(
      node("span", number === item.name ? number : number + " · " + item.name),
      input,
      node("span", unit),
    );
    rows.append(label);
    entries.push(() => ({
      partId: item.partId || "",
      productId: item.productId || "",
      expectedProductRevision: item.expectedProductRevision ?? null,
      revision,
      unit,
      familyId: familyId || "",
      initialQuantity: input.valueAsNumber,
    }));
  }
  const save = button("Start tracking", null, {
    small: true,
    variant: "primary",
  });
  save.type = "submit";
  form.append(rows, save, dismiss);
  form.onsubmit = (event) => {
    event.preventDefault();
    submit({ action: "startTracking", targets: entries.map((read) => read()) });
  };
  return form;
}
