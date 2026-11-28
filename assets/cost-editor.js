import { field, node } from "./workshop-ui.js?v=standard-cost-20261128";
import {
  emptyCost,
  money,
  unitCost,
} from "./cost-model.js?v=standard-cost-20261128";
// One compact editor shared by Workshop, part details and project price overrides.
export function costEditor(initial, change) {
  const cost = { ...(initial || emptyCost()) },
    root = node("div", "", "cost-fields");
  const notify = () => {
    render();
    change({ ...cost });
  };
  const price = field(
    "Cost",
    cost.price,
    (value) => {
      cost.price = value;
      notify();
    },
    { type: "number" },
  );
  const priceInput = price.querySelector("input");
  priceInput.setAttribute("aria-label", "Cost");
  priceInput.min = "0";
  priceInput.max = "1000000000";
  priceInput.title =
    "USD cost for one part or one package. Blank means not recorded; zero means free.";
  const amount = node("div", "", "cost-fields__value");
  amount.append(priceInput, node("small", "USD", "muted"));
  price.append(amount);
  const basis = field(
    "Purchased",
    cost.basis,
    (value) => {
      cost.basis = value;
      if (value === "per_part") cost.packageQuantity = 1;
      notify();
    },
    {
      options: [
        { value: "per_part", label: "Per part" },
        { value: "per_package", label: "Per package" },
      ],
    },
  );
  const pack = field(
    "Parts per package",
    cost.packageQuantity,
    (value) => {
      cost.packageQuantity = value;
      notify();
    },
    { type: "number" },
  );
  const packInput = pack.querySelector("input");
  packInput.min = "1";
  packInput.max = "1000000000";
  packInput.step = "1";
  const detail = node("div", "", "cost-fields__value"),
    calculated = node("small", "", "muted");
  calculated.setAttribute("aria-live", "polite");
  detail.append(packInput, calculated);
  pack.append(detail);
  function render() {
    pack.hidden = cost.basis !== "per_package";
    packInput.disabled = pack.hidden;
    packInput.required = !pack.hidden;
    packInput.value = cost.packageQuantity ?? "";
    const valid =
      Number.isInteger(cost.packageQuantity) && cost.packageQuantity > 0;
    calculated.textContent =
      cost.price !== null && valid ? money(unitCost(cost)) + " per part" : "";
  }
  root.append(price, basis, pack);
  render();
  return root;
}
