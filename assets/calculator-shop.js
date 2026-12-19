// Shop utilities share the same calculator panel and retained form state.
export function renderShopCalculator(mount, item, element) {
  const form = element("div", "calculator-fields");
  const output = element("output", "calculator-output");
  const fmt = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 10 });
  const number = (label, value, whole = false) => {
    const holder = element("label", "calculator-label", label);
    const input = element("input", "field");
    input.type = "number";
    input.required = true;
    input.min = whole ? "1" : "0";
    input.step = whole ? "1" : "any";
    input.value = String(value);
    holder.append(input);
    form.append(holder);
    return input;
  };
  let calculate;
  if (item.id === "units") {
    const length = number("Length", 25.4);
    const label = element("label", "calculator-label", "From");
    const unit = element("select", "field");
    unit.append(new Option("Millimeters", "mm"), new Option("Inches", "in"));
    label.append(unit);
    form.append(label);
    calculate = () => {
      const mm = unit.value === "mm";
      const value = mm
        ? length.valueAsNumber / 25.4
        : length.valueAsNumber * 25.4;
      output.textContent =
        length.validity.valid && Number.isFinite(value)
          ? fmt.format(value) + (mm ? " in" : " mm")
          : "Enter a nonnegative length.";
    };
  } else {
    const setup = number("Setup time (min)", 30);
    const cycle = number("Cycle per part (min)", 4.5);
    const quantity = number("Part quantity", 12, true);
    calculate = () => {
      const minutes =
        setup.valueAsNumber + cycle.valueAsNumber * quantity.valueAsNumber;
      if (
        !quantity.validity.valid ||
        !Number.isSafeInteger(quantity.valueAsNumber)
      ) {
        output.textContent = "Enter a positive whole quantity.";
        return;
      }
      output.textContent =
        setup.validity.valid && cycle.validity.valid && Number.isFinite(minutes)
          ? fmt.format(minutes) + " min · " + fmt.format(minutes / 60) + " hr"
          : "Enter nonnegative times.";
    };
  }
  form.append(output);
  form.addEventListener("input", calculate);
  form.addEventListener("change", calculate);
  mount.append(form, element("p", "calculator-note", item.detail));
  calculate();
}
