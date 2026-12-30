import { node } from "./workshop-ui.js";
import { button, smallButton } from "./ui.js";
import {
  action,
  block,
  dollars,
  field,
  group,
  link,
  note,
  qty,
  rev,
} from "./sales-ui.js";
import { loadOrganization } from "./part-organization.js";
import { priorityLabels } from "./manufacturing/lead-time.js";
import {
  configurationOptions,
  selectionFor,
  validateConfiguration,
} from "./configuration-model.js";

const setupURL = (id) =>
  "/inventory.html?setup=" + encodeURIComponent(id) + "#quotes";
const configureURL = (id) =>
  "/inventory.html?configure=" + encodeURIComponent(id) + "#quotes";
const all = setupURL("all");
const tag = (item) =>
  [item?.sku, item?.name].filter(Boolean).join(" · ") ||
  "Unavailable stock item";
const modes = [
  ["one", "Choose one"],
  ["required", "Always include"],
  ["optional", "Optional extras"],
];
const newGroup = () => ({
  name: "",
  collectionId: "",
  mode: "one",
  options: [],
});
const newRule = () => ({
  name: "",
  number: "",
  kind: "Assembly",
  baseCents: null,
  batch: 1,
  days: {},
  groups: [newGroup()],
  blocked: [],
  presets: [],
  archived: false,
});

function directory(host, ctx, rules) {
  const setup = ctx.can("saveConfiguration");
  host.append(
    block(
      "sale-line",
      node("h2", "Configurations"),
      ...(setup ? [link("New configuration", setupURL("new"), true)] : []),
    ),
  );
  if (!rules.length) {
    host.append(
      block(
        "sale-panel",
        node("h3", "Sell an assembly or kit with choices"),
        note(
          "Give a system a sales number, then offer parts from your collections. One customer choice might be a machine, another a compatible computer.",
        ),
        link("Manage collections in Parts", "/items.html"),
      ),
    );
    return;
  }
  const archived = group("Archived configurations");
  for (const rule of rules) {
    const title = node("h3", rev(rule) + " · " + rule.name);
    const actions = block(
      "sale-actions",
      link(
        !setup
          ? "View setup"
          : rule.archived
            ? "Review and restore"
            : "Edit setup",
        setupURL(rule.id),
      ),
    );
    const panel = block(
      "sale-panel",
      block("sale-line", title, actions),
      note(
        [
          rule.kind,
          dollars(rule.baseCents) + " base",
          rule.groups.map((g) => g.name).join(" / "),
        ].join(" · "),
      ),
    );
    if (rule.archived) archived.append(panel);
    else {
      if (ctx.can("saveQuote"))
        actions.append(link("Configure", configureURL(rule.id), true));
      // Offer a separate archive command so stale collection membership
      // never forces an owner to repair a setup merely to retire it.
      const retire = node("details", "", "setup-retire");
      retire.append(
        node("summary", "Archive"),
        note(
          "Hide this configuration from new quotes. Previous quotes and orders keep their original choices.",
        ),
        action(
          ctx,
          "Archive " + rule.number,
          () => ({
            action: "saveConfiguration",
            configuration: {
              id: rule.id,
              revision: rule.revision,
              archived: true,
            },
          }),
          false,
        ),
      );
      if (setup) panel.append(retire);
      host.append(panel);
    }
  }
  if (archived.childElementCount > 1) host.append(archived);
}

function select(host, label, options, value, change) {
  const wrap = node("label", label);
  const input = node("select", "", "ui-control");
  input.setAttribute("aria-label", label);
  for (const [id, text] of options) input.add(new Option(text, id));
  input.value = value;
  input.onchange = () => change(input.value);
  wrap.append(input);
  host.append(wrap);
  return input;
}
function stringField(host, label, row, key, maxLength, placeholder = "") {
  const input = field(host, label, row[key], {
    maxLength,
    placeholder,
    required: true,
  });
  input.oninput = () => {
    row[key] = input.value;
  };
  return input;
}
function numeric(
  host,
  label,
  row,
  key,
  {
    money = false,
    min = 0,
    max = 9999999.99,
    optional = false,
    placeholder = "",
  } = {},
) {
  const value = row[key],
    scale = money ? 100 : 1;
  const input = field(host, label, value == null ? "" : value / scale, {
    type: "number",
    min,
    max,
    step: 1 / scale,
    placeholder,
    required: !optional,
  });
  input.oninput = () => {
    if (!input.value) delete row[key];
    else
      row[key] = money
        ? Math.round(input.valueAsNumber * 100)
        : input.valueAsNumber;
  };
  return input;
}

function product(rule) {
  const identity = block("sale-grid");
  stringField(identity, "Sales part number", rule, "number", 40, "C0342");
  stringField(identity, "Name", rule, "name", 100, "Inspection system");
  const finalTitle = node("h3");
  function choose(value) {
    rule.kind = value;
    finalTitle.textContent =
      value === "Kit" ? "Packing and inspection" : "Integration and test";
  }
  choose(rule.kind);
  select(
    identity,
    "Sold as",
    [
      ["Assembly", "Assembly"],
      ["Kit", "Kit"],
    ],
    rule.kind,
    choose,
  );
  numeric(identity, "Base price ($)", rule, "baseCents", { money: true });
  const batch = block("sale-actions");
  numeric(batch, "Systems per batch", rule, "batch", { min: 1, max: 10000 });
  const days = block("sale-grid setup-days");
  for (const [id, label] of Object.entries(priorityLabels))
    numeric(days, label, rule.days, id, {
      max: 3650,
      optional: id !== "standard",
      placeholder: id === "standard" ? "Workdays" : "Use standard",
    });
  return block(
    "sale-panel",
    identity,
    block("sale-line", finalTitle, batch),
    note(
      "Enter final workdays per batch after components are ready. Use 0 for immediate shipment. Blank priorities follow standard timing.",
    ),
    days,
  );
}

function offeredPairs(rule) {
  // Blocked pairs refer to specific stock records, even when a replacement
  // part has the same name. Never transfer exclusions to a new record by name.
  const active = new Set(configurationOptions(rule).map((o) => o.stockId));
  return rule.blocked.filter((pair) => pair.every((id) => active.has(id)));
}

function choices(
  { rule, items, state, collections, refresh, redraw, watchers },
  g,
  index,
) {
  const panel = block("sale-panel");
  const title = "Group " + (index + 1);
  const tools = block("sale-actions");
  if (index > 0)
    tools.append(
      smallButton("Move up", () => {
        rule.groups.splice(index, 1);
        rule.groups.splice(index - 1, 0, g);
        redraw(index - 1);
      }),
    );
  if (rule.groups.length > 1)
    tools.append(
      smallButton("Remove group", () => {
        rule.groups.splice(index, 1);
        redraw(Math.min(index, rule.groups.length - 1));
      }),
    );
  panel.append(block("sale-line", node("h3", title), tools));
  const fields = block("sale-grid setup-fields");
  const label = stringField(fields, "Group name", g, "name", 60, "Machine");
  label.onchange = refresh;
  const source = collections.find((c) => c.id === g.collectionId);
  const list = collections.map((c) => [c.id, c.name]);
  if (g.collectionId && !source)
    list.unshift([g.collectionId, "Collection unavailable"]);
  const sourcePicker = select(
    fields,
    "Source collection",
    [["", "Choose a collection…"], ...list],
    g.collectionId,
    (value) => {
      if (value === g.collectionId) return;
      const next = collections.find((c) => c.id === value);
      if (!g.name.trim() || g.name === source?.name)
        g.name = next?.name.slice(0, 60) || "";
      g.collectionId = value;
      // Selecting a different collection is an explicit reset of this
      // group's options, but earlier quote snapshots remain unchanged.
      g.options = [];
      redraw(index);
    },
  );
  sourcePicker.required = true;
  select(fields, "Selection", modes, g.mode, (value) => {
    g.mode = value;
    refresh();
  });
  panel.append(fields);
  if (!g.collectionId) return panel;
  const members = new Set(source?.partIds);
  const eligible = new Map();
  const candidates = new Set();
  for (const item of items.values()) {
    const part =
      item.partId || state.partAliases?.[item.projectId + "/" + item.itemId];
    if (
      !members.has(part) ||
      item.archived ||
      item.unit?.normalize("NFKC").trim().toLowerCase() !== "pcs"
    )
      continue;
    eligible.set(item.id, item);
    candidates.add(part);
  }
  const offered = new Map(g.options.map((o) => [o.stockId, o]));
  const omitted = members.size - candidates.size;
  if (!source)
    panel.append(note("Pick a new collection or remove this group.", true));
  else {
    const hint = block(
      "sale-line",
      note(
        omitted
          ? omitted +
              " unlisted. Offer numbered parts tracked in inventory using pcs. Reload after updating stock."
          : members.size
            ? "Only checked parts are offered."
            : "This collection has no members.",
      ),
      link(
        "Open collection",
        "/items.html?" + new URLSearchParams({ category: g.collectionId }),
      ),
    );
    hint.lastChild.target = "_blank";
    hint.lastChild.rel = "noopener";
    panel.append(hint);
  }
  const rows = block("setup-options");
  const ids = Array.from(new Set([...eligible.keys(), ...offered.keys()]));
  for (const stockId of ids) {
    const item = items.get(stockId),
      available = eligible.has(stockId);
    const name = tag(item);
    const on = node("input");
    on.type = "checkbox";
    on.setAttribute("aria-label", "Offer " + name);
    const choice = node("label", "", "sale-radio");
    const label = block("sale-name", node("strong", name));
    choice.append(on, label);
    const row = block("setup-option", choice);
    const edit = block("setup-adjustment");
    const message = node("span", "", "sale-note");
    label.append(message);
    row.append(edit);
    const drawRow = () => {
      const current = offered.get(stockId);
      const other = rule.groups.find(
        (s) => s !== g && s.options.some((o) => o.stockId === stockId),
      );
      on.checked = !!current;
      on.disabled = !current && (!available || !!other);
      message.textContent = !available
        ? "Unavailable · remove or restore the part"
        : other
          ? "Offered in " + (other.name || "another group")
          : Number.isFinite(item.available)
            ? qty(item.available) + " available"
            : "";
      edit.replaceChildren();
      if (current) {
        const quantity = numeric(edit, "Qty per system", current, "quantity", {
          min: 1,
          max: 10000,
        });
        quantity.setAttribute("aria-label", "Qty per system for " + name);
        const delta = numeric(edit, "Adjustment ($)", current, "deltaCents", {
          money: true,
          min: -9999999.99,
        });
        delta.setAttribute("aria-label", "Price adjustment for " + name);
      }
    };
    // A brief uncheck should not erase an adjustment or allow an unsafe
    // pairing when the owner rechecks that part before saving.
    let last = offered.get(stockId);
    on.onchange = () => {
      if (on.checked)
        offered.set(stockId, last ?? { stockId, quantity: 1, deltaCents: 0 });
      else {
        last = offered.get(stockId);
        offered.delete(stockId);
      }
      g.options = Array.from(offered.values());
      for (const paint of watchers.get(stockId)) paint();
      refresh();
    };
    if (!watchers.has(stockId)) watchers.set(stockId, []);
    watchers.get(stockId).push(drawRow);
    drawRow();
    rows.append(row);
  }
  if (ids.length > 8) {
    const search = field(panel, "Find a part", "", {
      type: "search",
      placeholder: "Number or name",
    });
    search.oninput = () => {
      const term = search.value.trim().toLowerCase();
      for (const row of rows.children)
        row.hidden = !row.textContent.toLowerCase().includes(term);
    };
  }
  panel.append(rows);
  return panel;
}

// Keep the matrix scoped to one pair of groups so a system with many
// accessories stays readable. The rule stores exceptions only.
function compatibility(rule, items, onChange, currentPair) {
  const panel = block("sale-panel");
  const pairs = [];
  for (const [i, a] of rule.groups.entries()) {
    if (a.mode === "required" || !a.options.length) continue;
    for (const [j, b] of rule.groups.entries()) {
      if (j < i || b.mode === "required" || !b.options.length) continue;
      if (j === i && (a.mode !== "optional" || a.options.length < 2)) continue;
      const name = (g) =>
        g.name.trim() || "Group " + (rule.groups.indexOf(g) + 1);
      pairs.push([
        i + "-" + j,
        a === b ? "Within " + name(a) : name(a) + " and " + name(b),
        a,
        b,
      ]);
    }
  }
  const title = node("h3", "Compatibility");
  const controls = block("sale-actions");
  const matrix = block("setup-matrix");
  const exclusions = block("sale-calcs");
  panel.append(block("sale-line", title, controls));
  function summary() {
    exclusions.replaceChildren();
    const blocked = offeredPairs(rule);
    for (const pair of blocked) {
      const title = pair.map((id) => tag(items.get(id))).join(" × ");
      const allow = smallButton("Allow", () => {
        rule.blocked = rule.blocked.filter((x) => x !== pair);
        onChange();
      });
      allow.setAttribute("aria-label", "Allow " + title);
      exclusions.append(block("sale-line", node("span", title), allow));
    }
    if (blocked.length)
      exclusions.prepend(
        node("strong", "Blocked combinations · " + blocked.length),
      );
  }
  if (!pairs.length && !offeredPairs(rule).length) return null;
  if (pairs.length) {
    panel.append(
      note(
        "Uncheck combinations that cannot be sold together. Every offered part needs at least one compatible build.",
      ),
      matrix,
    );
    const value = pairs.some(([id]) => id === currentPair.id)
      ? currentPair.id
      : pairs[0][0];
    if (pairs.length > 1)
      select(controls, "Compare groups", pairs, value, draw);
    function draw(value) {
      currentPair.id = value;
      const [, caption, a, b] = pairs.find(([id]) => id === value);
      const table = node("table");
      table.setAttribute("aria-label", "Allowed combinations · " + caption);
      const columns = table.createTHead().insertRow();
      columns.append(node("th", a.name || "Part"));
      for (const opt of b.options) {
        const th = node("th", tag(items.get(opt.stockId)));
        th.scope = "col";
        columns.append(th);
      }
      const rows = table.createTBody();
      for (const [i, { stockId: left }] of a.options.entries()) {
        const row = rows.insertRow();
        const th = node("th", tag(items.get(left)));
        th.scope = "row";
        row.append(th);
        for (const [j, { stockId: right }] of b.options.entries()) {
          const cell = row.insertCell();
          if (a === b && j <= i) continue;
          const label = node("label");
          const input = node("input");
          input.type = "checkbox";
          input.setAttribute(
            "aria-label",
            "Allow " + tag(items.get(left)) + " with " + tag(items.get(right)),
          );
          const matches = (pair) => pair.includes(left) && pair.includes(right);
          input.checked = !rule.blocked.some(matches);
          input.onchange = () => {
            if (input.checked)
              rule.blocked = rule.blocked.filter((p) => !matches(p));
            else rule.blocked.push([left, right]);
            summary();
            onChange(false);
          };
          label.append(input);
          cell.append(label);
        }
      }
      matrix.replaceChildren(table);
    }
    draw(value);
  }
  summary();
  panel.append(exclusions);
  return panel;
}

function savedBuilds(rule, items, refresh) {
  const panel = block("sale-panel", node("h3", "Saved builds"));
  for (const preset of rule.presets) {
    const name = block("sale-actions");
    stringField(name, "Build name", preset, "name", 60);
    const remove = smallButton("Remove build", () => {
      rule.presets = rule.presets.filter((item) => item !== preset);
      refresh();
    });
    const row = block(
      "sale-calcs",
      block("sale-line", name, remove),
      note(preset.selection.map((id) => tag(items.get(id))).join(" / ")),
    );
    try {
      selectionFor(rule, preset.selection);
    } catch (error) {
      row.append(
        note(
          error.message + " Restore these options or remove this saved build.",
          true,
        ),
      );
    }
    panel.append(row);
  }
  return panel;
}

function editor(host, ctx, existing, collections) {
  const rule = existing ? structuredClone(existing) : newRule();
  const state = ctx.state;
  const items = new Map(state.items.map((i) => [i.id, i]));
  const form = node("form", "", "sale-editor");
  const groups = block("sale-editor");
  const links = block("sale-editor");
  const feedback = node("div");
  feedback.setAttribute("role", "status");
  const currentPair = {};
  const watchers = new Map();
  const add = button("Add group", () => {
    rule.groups.push(newGroup());
    redraw(rule.groups.length - 1);
  });
  const heading = block(
    "sale-line",
    node("h2", "Collections and choices"),
    link("Manage collections", "/items.html"),
  );
  heading.lastChild.target = "_blank";
  heading.lastChild.rel = "noopener";
  const save = button(
    existing?.archived ? "Restore configuration" : "Save configuration",
    null,
    { variant: "primary" },
  );
  save.type = "submit";
  const footer = block(
    "sale-line sale-footer",
    feedback,
    block("sale-actions", link("Cancel", all), save),
  );
  function refresh(matrix = true) {
    if (matrix !== false) {
      const grid = compatibility(rule, items, refresh, currentPair);
      links.replaceChildren(...(grid ? [grid] : []));
    } else links.querySelector(".setup-builds")?.remove();
    if (rule.presets.length) {
      const presets = savedBuilds(rule, items, refresh);
      presets.classList.add("setup-builds");
      links.append(presets);
    }
  }
  function redraw(index) {
    watchers.clear();
    groups.replaceChildren(
      ...rule.groups.map((g, n) =>
        choices(
          { rule, state, items, collections, redraw, refresh, watchers },
          g,
          n,
        ),
      ),
    );
    if (Number.isInteger(index))
      groups.children[index].querySelector("input")?.focus();
    add.disabled = rule.groups.length >= 8;
    refresh();
  }
  form.append(
    product(rule),
    heading,
    note(
      "Offer only the parts you want to sell. Each price adjustment applies once per system, even when it includes multiple pieces.",
    ),
    groups,
    block("sale-actions", add),
    links,
    footer,
  );
  form.oninput = (event) => {
    if (event.target.type !== "search")
      feedback.replaceChildren(note("Unsaved changes"));
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (save.disabled) return;
    save.disabled = true;
    try {
      const configuration = validateConfiguration(
        { ...rule, blocked: offeredPairs(rule) },
        state,
        collections,
      );
      if (existing)
        Object.assign(configuration, {
          id: existing.id,
          revision: existing.revision,
        });
      feedback.replaceChildren(note("Saving configuration…"));
      await ctx.save({ action: "saveConfiguration", configuration });
      location.replace(all);
    } catch (error) {
      feedback.replaceChildren(note(error.message, true));
      if (error.uncertain || [401, 403].includes(error.status))
        ctx.showError(error);
      save.disabled = false;
    }
  };

  redraw();
  if (!ctx.can("saveConfiguration")) {
    // Keep the full published choices, pricing and compatibility rules
    // visible. Search and disclosure controls remain available for review.
    footer.remove();
    form.onsubmit = (event) => event.preventDefault();
    for (const button of form.querySelectorAll("button")) button.remove();
    for (const field of form.querySelectorAll(
      "input:not([type=search]), select, textarea",
    ))
      field.disabled = true;
    host.append(note("View only. Engineering maintains configurations."));
  }
  host.append(form);
}

export async function configurationSetup(host, ctx, id) {
  const rules = ctx.state.configurations || [];
  if (!id || id === "all" || (id === "new" && !ctx.can("saveConfiguration"))) {
    host.append(link("All quotes", "/inventory.html#quotes"));
    directory(host, ctx, rules);
    return;
  }
  host.append(link("Configurations", all));
  const existing = rules.find((r) => r.id === id);
  if (id !== "new" && !existing) {
    host.append(
      note(
        "Configuration unavailable. Check the list of configurations.",
        true,
      ),
    );
    return;
  }
  host.append(
    block(
      "sale-line",
      node(
        "h2",
        existing ? "Part setup · " + rev(existing) : "New configuration",
      ),
      existing?.archived
        ? node("span", "Archived", "sale-badge")
        : note("Earlier quotes keep their choices and prices."),
    ),
  );
  const loading = note("Loading collections…");
  host.append(loading);
  try {
    const { collections } = await loadOrganization();
    if (!host.isConnected) return;
    loading.remove();
    if (!collections.length && !existing) {
      host.append(
        block(
          "sale-panel",
          node("h3", "Create a collection in Parts"),
          note(
            "Add the numbered parts you want to offer, then track them in inventory using pcs. Return here to define choices and pricing.",
          ),
          link("Open Parts", "/items.html", true),
        ),
      );
      return;
    }
    editor(host, ctx, existing, collections);
  } catch (error) {
    loading.replaceWith(note(error.message, true));
  }
}
