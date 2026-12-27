import { sellingPrice } from "./sales-draft.js";
import { node } from "./workshop-ui.js";
import { button, smallButton } from "./ui.js";
import {
  configurationSnapshot,
  defaultSelection,
} from "./configuration-model.js";
import { componentCost } from "./configured-sale.js";
import { choices, deltaPrice } from "./configuration-choice.js";
import {
  block,
  group,
  line,
  note,
  dollars,
  qty,
  field,
  link,
  duration,
  dateLabel,
} from "./sales-ui.js";

export function configurationLine({
  copy,
  ctx,
  requested,
  showDates,
  date,
  load,
  update,
  insert,
  remove,
  dirty,
  replace,
  delivery,
  cover,
}) {
  const card = group("");
  card.classList.add("sale-entry", "build-card");
  const heading = node("strong"),
    detail = node("span");
  card.firstChild.append(heading, detail);
  const state = ctx.state;
  const kind = node("select", "", "ui-control");
  kind.setAttribute("aria-label", "Line type");
  for (const [text, value] of [
    ["Configured assembly or kit", "configured"],
    ["Custom part", "custom"],
    ["Off the shelf", "stock"],
    ["Custom work", "service"],
  ])
    kind.add(new Option(text, value));
  const type = node("label", "Line type");
  type.append(kind);
  const select = node("select", "", "ui-control");
  select.setAttribute("aria-label", "Configuration");
  select.add(new Option("Choose a configuration…", ""));
  const rules = (state.configurations || []).filter((r) => !r.archived);
  for (const rule of rules)
    select.add(new Option(rule.number + " · " + rule.name, rule.id));
  const label = node("label", "Configuration");
  label.append(select);
  select.value =
    copy.configuration?.id ?? (rules.length === 1 ? rules[0].id : "");
  const duplicate = smallButton("Duplicate", () => insert(inputs()));
  const drop = smallButton("Remove", () => remove(row));
  const controls = block(
    "sale-line",
    block("sale-actions", type, label),
    block("sale-actions", duplicate, drop),
  );
  const bar = block("sale-line");
  const options = block("build-groups"),
    summary = block("build-summary");
  const grid = block("build-layout", options, summary);
  const quantityBox = block("build-quantity");
  const quantity = field(
    quantityBox,
    "Systems",
    copy.quantity === undefined ? 1 : copy.quantity,
    {
      type: "number",
      min: 1,
      max: 1000000,
      step: 1,
      required: true,
    },
  );
  const prices = block("sale-result");
  const priceBox = block("build-unit");
  const price = field(priceBox, "Unit selling price ($)", "", {
    type: "number",
    min: 0,
    max: 9999999.99,
    step: "0.01",
    required: true,
  });
  // A saved offer can open before its setup is reviewed or its stock can
  // be checked. Keep those inputs independent of the current forecast.
  let draftConfiguration = copy.configuration;
  if (copy.fixedCents !== undefined)
    price.value =
      copy.rawPrice ??
      (copy.fixedCents === null ? "" : (copy.fixedCents / 100).toFixed(2));
  const reset = smallButton("Use calculated price", () => {
    setPrice();
    dirty();
    update();
  });
  const total = block("sale-result");
  const warning = note("", true);
  const output = block("sale-result");
  const deliveryFields = block("sale-grid");
  const target = field(
    deliveryFields,
    "Requested ready date for line",
    copy.requested,
    { type: "date" },
  );
  if (!showDates) target.parentNode.remove();
  const approval = field(deliveryFields, "Approval group", copy.group, {
    maxLength: 40,
    placeholder: "Optional",
  });
  const radioName = "priority-" + crypto.randomUUID();
  let rule,
    selection = [],
    build,
    priority = copy.priority || "standard",
    loading = false,
    error = "",
    refreshOptions,
    version = 0;
  const amount = () =>
    Number.isInteger(quantity.valueAsNumber) && quantity.valueAsNumber > 0
      ? quantity.valueAsNumber
      : 0;
  const configuredPrice = () => Math.round(price.valueAsNumber * 100);
  const setPrice = () => {
    price.value = build ? (build.unitCents / 100).toFixed(2) : "";
    reset.disabled = true;
  };
  const done = button(
    "Add to quote",
    () => {
      card.open = false;
      card.firstChild.focus();
      dirty();
      card.scrollIntoView({ block: "nearest" });
    },
    { variant: "primary" },
  );
  const selectPreset = node("select", "", "ui-control");
  selectPreset.setAttribute("aria-label", "Saved builds");
  const saveBox = block("sale-actions");
  const preset = field(saveBox, "Build name", "", {
    maxLength: 60,
    placeholder: "Name this combination",
  });
  const notice = note("");
  notice.setAttribute("role", "status");
  const save = smallButton("Save build", async () => {
    if (!build || save.disabled) return;
    const name = preset.value.trim();
    if (!name) {
      preset.focus();
      notice.textContent = "Enter a build name.";
      return;
    }
    const current = state.configurations.find((c) => c.id === rule.id);
    const request = {
      ...current,
      presets: [...current.presets, { name, selection: build.selection }],
    };
    save.disabled = true;
    try {
      const updated = await ctx.save(
        { action: "saveConfiguration", configuration: request },
        "preset",
      );
      const saved = updated.configurations.find((c) => c.id === request.id);
      if (rule?.id === saved.id) {
        rule = saved;
        reloadPresets();
        preset.value = "";
        notice.textContent =
          "Saved " + name + ". Prices and stock are checked again when reused.";
      }
    } catch (e) {
      notice.textContent = e.message;
    } finally {
      save.disabled = !build;
    }
  });
  saveBox.append(save);
  const drawer = group(
    "Save this build",
    saveBox,
    note(
      "Only the part choices are saved. The negotiated price stays on this quote.",
    ),
  );
  function reloadPresets() {
    selectPreset.replaceChildren(new Option("Saved builds…", ""));
    for (const [i, p] of rule.presets.entries())
      selectPreset.add(new Option(p.name, String(i)));
    selectPreset.hidden = !rule.presets.length;
  }
  selectPreset.onchange = () => {
    if (selectPreset.value !== "")
      void switchBuild(rule.presets[Number(selectPreset.value)].selection);
  };
  const showPrice = () => {
    prices.replaceChildren(line("Base price", dollars(rule.baseCents)));
    for (const p of build.parts)
      prices.append(
        line(
          qty(p.quantity) + " × " + (p.sku || p.name),
          deltaPrice(p.deltaCents),
        ),
      );
    prices.append(line("Calculated unit price", dollars(build.unitCents)));
  };
  function selectRule(initial = false) {
    rule = state.configurations?.find(
      (r) => !r.archived && r.id === select.value,
    );
    bar.replaceChildren();
    grid.hidden = drawer.hidden = deliveryFields.hidden = !rule;
    if (!rule) {
      if (!initial) {
        draftConfiguration = null;
        price.value = "";
      }
      ++version;
      build = null;
      loading = false;
      error = rules.length
        ? "Choose an active configuration."
        : "Set up a configuration to offer choices from your collections.";
      bar.append(
        link("Set up configurations", "/inventory.html?setup=all#quotes"),
      );
      update();
      return;
    }
    reloadPresets();
    bar.append(
      node("h3", rule.number + " · " + rule.name),
      block(
        "sale-actions",
        selectPreset,
        link(
          "Part setup",
          "/inventory.html?setup=" + encodeURIComponent(rule.id) + "#quotes",
        ),
      ),
    );
    if (
      initial &&
      copy.configuration?.revision &&
      copy.configuration.revision !== rule.revision
    ) {
      error =
        "The setup changed. Review the current options and price before quoting.";
      build = null;
      grid.hidden = true;
      drawer.hidden = true;
      selectPreset.hidden = true;
      bar.append(smallButton("Review current setup", () => selectRule()));
      update();
      return;
    }
    try {
      void switchBuild(
        (initial && copy.configuration?.selection) || defaultSelection(rule),
        null,
        "",
        initial ? "restore" : "change",
      );
    } catch (e) {
      error = e.message;
      build = null;
      update();
    }
  }
  async function switchBuild(next, focusId, message = "", mode = "change") {
    const token = ++version;
    selection = next;
    draftConfiguration = { id: rule.id, revision: rule.revision, selection };
    error = "";
    loading = true;
    build = null;
    save.disabled = true;
    if (mode === "change") dirty();
    notice.textContent = message;
    if (focusId) selectPreset.value = "";
    try {
      refreshOptions = choices(options, {
        rule,
        selection,
        quantity: amount,
        state,
        cover,
        choose: switchBuild,
      });
      if (focusId)
        Array.from(options.querySelectorAll("input"))
          .find((i) => i.value === focusId)
          ?.focus({ preventScroll: true });
      build = configurationSnapshot(state, draftConfiguration);
      // Only a new choice resets a negotiation. Retrying availability
      // must also preserve any price typed while the request was pending.
      if (
        mode === "change" ||
        (mode === "restore" && copy.fixedCents === undefined)
      )
        setPrice();
      showPrice();
      update();
      // Check component snapshots in small groups. Another choice can supersede
      // a slow request, but a stale response must never change the selected BOM.
      for (let i = 0; i < build.parts.length; i += 4) {
        await Promise.all(
          build.parts.slice(i, i + 4).map((p) => load(p.stockId)),
        );
        if (token !== version) return;
      }
    } catch (e) {
      if (token !== version) return;
      error = e.message;
      build = null;
      prices.replaceChildren();
    }
    loading = false;
    save.disabled = !build;
    update();
  }
  function inputs() {
    return {
      kind: "configured",
      quantity: quantity.valueAsNumber,
      priority,
      requested: target.value,
      group: approval.value.trim(),
      ...sellingPrice(price),
      configuration: build || draftConfiguration || { id: "", selection: [] },
      material: build ? componentCost(state, build) : 0,
    };
  }
  function ready() {
    return (
      !!build &&
      !loading &&
      amount() > 0 &&
      quantity.validity.valid &&
      price.validity.valid
    );
  }
  function clear() {
    output.replaceChildren();
    total.replaceChildren();
    detail.textContent = "";
    done.disabled = true;
  }
  function number(i, full, size) {
    heading.textContent =
      "Line " +
      i +
      " · " +
      (rule ? rule.number + " · " + rule.name : "Configured assembly or kit");
    duplicate.disabled = full || !ready();
    drop.disabled = size === 1;
    reset.disabled = !build || configuredPrice() === build.unitCents;
    warning.textContent = error;
    if (!ready()) {
      clear();
      if (loading)
        output.append(note("Checking stock, incoming work and lead times…"));
      else if (!error)
        output.append(
          note("Enter a whole quantity and a valid selling price."),
        );
      else if (rule && !grid.hidden)
        output.append(
          smallButton("Retry stock check", () =>
            switchBuild(selection, null, "", "retry"),
          ),
        );
    }
  }
  function render({ price: p, result, choices: plans, tree }) {
    const open = output.querySelector("details")?.open ?? true;
    clear();
    refreshOptions?.(result);
    const due = target.value || requested.value;
    detail.textContent =
      " × " +
      qty(amount()) +
      " · " +
      dollars(p.totalCents) +
      " · " +
      duration(result.days) +
      " · " +
      dateLabel(result.date);
    total.append(
      line("Line total", dollars(p.totalCents)),
      line("Lead time", duration(result.days)),
      line("Estimated ready", dateLabel(result.date)),
    );
    done.disabled = false;
    if (!reset.disabled)
      total.append(
        note(
          "Negotiated unit price. Changing the selection restores the calculated price.",
        ),
      );
    if (result.date && due && result.date > due)
      total.append(note("Ready after the requested date.", true));
    if (!p.totalCents)
      total.append(note("Enter a selling price before sending.", true));
    if (p.profitCents < 0)
      total.append(note("The price is below known costs.", true));
    if (!card.open) return;
    output.append(
      delivery(
        tree,
        { ...inputs(), date, requested: due },
        (value) => {
          priority = value;
          dirty();
          update();
          output.querySelector("input:checked")?.focus({ preventScroll: true });
        },
        open,
        radioName,
        plans,
      ),
    );
    output.append(
      note(
        "Cost uses recorded component costs and known rush fees. Check any missing costs and final labor before pricing.",
      ),
    );
  }
  priceBox.append(reset);
  summary.append(
    node("h3", "Build summary"),
    prices,
    quantityBox,
    priceBox,
    total,
    done,
  );
  card.append(
    controls,
    bar,
    notice,
    warning,
    grid,
    drawer,
    deliveryFields,
    output,
  );
  card.ontoggle = () => {
    if (card.open && ready() && !output.childElementCount) update();
  };
  kind.onchange = () => replace(row, kind.value);
  select.onchange = () => {
    selectPreset.value = "";
    dirty();
    selectRule();
  };
  quantity.oninput = () => {
    refreshOptions?.();
    update();
  };
  price.oninput = target.oninput = approval.oninput = update;
  const row = {
    card,
    kind,
    inputs,
    ready,
    waiting: () => !ready(),
    clear,
    number,
    render,
    start: () => selectRule(true),
  };
  return row;
}
