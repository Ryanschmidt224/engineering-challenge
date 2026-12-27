import { validateAssemblyConfig } from "./assembly-config-model.js";
const option = (value, label) => ({ value, label });
// A line is addressed by occurrence. A shared actuator may need two
// different strokes in the same parent, even on consecutive rows.
function directLines(state, rootId) {
  const items = new Map(state.items.map((i) => [i.id, i]));
  const counts = new Map();
  return state.occurrences
    .filter((o) => o.parent_id === rootId && !o.removed_at)
    .sort((a, b) => a.sort_order - b.sort_order || a.id.localeCompare(b.id))
    .flatMap((row) => {
      const item = items.get(row.item_id);
      if (item.kind !== "part" || item.is_tool) return [];
      const pin = state.libraryLinks?.find((p) => p.item_id === item.id);
      const source = state.libraryItems.find(
        (i) =>
          i.projectId === (pin?.source_project_id || state.project.id) &&
          i.itemId === (pin?.source_item_id || item.id),
      );
      const n = (counts.get(item.id) || 0) + 1;
      counts.set(item.id, n);
      return [
        {
          id: row.id,
          label: [item.part_number, item.name, n > 1 ? "Occurrence " + n : ""]
            .filter(Boolean)
            .join(" · "),
          unit: row.unit || "pcs",
          quantity: row.quantity,
          assemblyConfig: source?.assemblyConfig || item.fields.assemblyConfig,
        },
      ];
    });
}

export function editConfigurations({
  ctx,
  item,
  rootId,
  revision,
  body,
  close,
  controlsKit: { node, field, checkbox, button },
}) {
  const actions = (...controls) => {
    const row = node("div", "", "ui-actions");
    row.append(...controls);
    return row;
  };
  const note = (text) => node("p", text, "muted");
  const panel = () => node("div", "", "assembly-card");
  function nameField(label, value, update) {
    const control = field(label, value, update);
    control.querySelector("input").maxLength = 80;
    return control;
  }

  const { client, projectId } = ctx,
    state = client.state;
  const children = directLines(state, rootId);
  const operations = (item.fields.manufacturing?.operations || []).filter((o) =>
    o.title?.trim(),
  );
  const ids = operations.map((op) => op.id);
  const prior = item.fields.assemblyConfig;
  const config = prior
    ? structuredClone(prior)
    : { rootId, groups: [], blocked: [], builds: [], defaultId: null };
  const { groups, builds } = config;
  const byId = new Map(children.map((c) => [c.id, c]));
  const groupOf = (id) => groups.find((g) => g.occurrenceIds.includes(id));
  const selected = (b, id) => b.components.find((c) => c.occurrenceId === id);
  const nameOf = (id) => byId.get(id)?.label || "Missing component";
  let current = builds.find((b) => b.id === config.defaultId);
  const form = node("form", "", "assembly-editor");
  form.dataset.pageEdit = "";
  const warning = node("div", "", "error");
  warning.setAttribute("role", "alert");
  const indicator = node("span", "", "muted");
  indicator.setAttribute("role", "status");
  const controls = node("fieldset", "", "assembly-stack");
  const choices = node("details", "", "assembly-card");
  const header = node("summary", "Component rules");
  const rules = node("div", "", "assembly-stack");
  const incompat = node("div", "", "assembly-stack");
  choices.append(
    header,
    note(
      "Ungrouped components are always included. Group alternatives to choose one or allow optional extras.",
    ),
    rules,
    incompat,
  );
  choices.open = !prior;
  const selection = node("div", "", "assembly-stack");
  const buildPanel = panel();
  const save = button("Save configurations", () => form.requestSubmit(), {
    variant: "primary",
  });
  if (!prior)
    controls.append(
      node(
        "p",
        "Saving turns " +
          item.part_number +
          " into a template. Only its numbered configurations can have inventory and work orders.",
        "assembly-note",
      ),
    );
  controls.append(
    choices,
    buildPanel,
    selection,
    warning,
    actions(save, button("Cancel", close), indicator),
  );
  form.append(controls);
  function dirty() {
    form.dataset.unsavedPageEdit = "";
    indicator.textContent = "Unsaved changes";
    warning.textContent = "";
  }
  // Browsing another build or previewing a possible restriction does
  // not change the saved design until a choice is actually edited.
  form.oninput = form.onchange = (e) => {
    if (!buildPanel.contains(e.target) && !incompat.contains(e.target)) dirty();
  };
  function component(child) {
    const spec = child.assemblyConfig;
    const numbered = spec?.builds.filter((b) => b.itemId);
    const build =
      numbered?.find((b) => b.id === spec.defaultId) || numbered?.[0];
    return {
      occurrenceId: child.id,
      quantity: child.quantity || 1,
      ...(build && { buildId: build.id }),
    };
  }
  // Rule edits may change which components are compulsory. Keep the
  // quantities of retained rows and never rewrite a numbered build.
  function reconcile(build) {
    if (build.itemId) return;
    const one = new Map();
    for (const g of groups.filter((g) => g.mode === "one"))
      one.set(
        g,
        g.occurrenceIds.find((id) => selected(build, id)) || g.occurrenceIds[0],
      );
    build.components = children.flatMap((child) => {
      const g = groupOf(child.id),
        keep = selected(build, child.id);
      if (
        (g?.mode === "one" && one.get(g) !== child.id) ||
        (g?.mode === "optional" && !keep)
      )
        return [];
      return [keep || component(child)];
    });
  }
  function blockedPair(a, b) {
    const x = groupOf(a),
      y = groupOf(b);
    return (
      a !== b &&
      x &&
      y &&
      x.mode !== "required" &&
      y.mode !== "required" &&
      (x !== y || x.mode === "optional")
    );
  }
  function updateRules() {
    dirty();
    config.blocked = config.blocked.filter(([a, b]) => blockedPair(a, b));
    builds.forEach(reconcile);
    drawPairs();
    drawBuilds();
  }
  function drawRules() {
    rules.replaceChildren();
    groups.forEach((group, i) => {
      const line = panel();
      const grid = node("div", "", "assembly-data");
      const groupName = nameField("Group name", group.name, (value) => {
        group.name = value;
        drawBuilds();
      });
      const mode = field(
        "Selection rule",
        group.mode,
        (value) => {
          group.mode = value;
          updateRules();
        },
        {
          options: [
            option("one", "Choose one"),
            option("optional", "Optional extras"),
            option("required", "Always include"),
          ],
        },
      );
      grid.append(groupName, mode);
      line.append(grid);
      const list = node("div", "", "assembly-lines");
      for (const child of children) {
        const owner = groupOf(child.id);
        if (owner && owner !== group) continue;
        const check = checkbox(child.label, !!owner, (checked) => {
          if (checked) {
            group.occurrenceIds.push(child.id);
            // Newly designated extras start unchecked in a new setup.
            // An existing plan keeps its previously chosen components.
            if (!prior && group.mode === "optional")
              for (const b of builds)
                b.components = b.components.filter(
                  (c) => c.occurrenceId !== child.id,
                );
          } else
            group.occurrenceIds = group.occurrenceIds.filter(
              (id) => id !== child.id,
            );
          updateRules();
          drawRules();
          rules.children[i]
            ?.querySelector('[data-option="' + child.id + '"] input')
            ?.focus({ preventScroll: true });
        });
        check.dataset.option = child.id;
        list.append(check);
      }
      if (!list.childElementCount)
        list.append(
          note(
            "All components are assigned. Uncheck one in another group first.",
          ),
        );
      line.append(
        list,
        actions(
          button(
            "Remove group",
            () => {
              groups.splice(i, 1);
              updateRules();
              drawRules();
            },
            { small: true, variant: "quiet" },
          ),
        ),
      );
      rules.append(line);
    });
    const add = button(
      "Add group",
      () => {
        groups.push({ name: "", mode: "one", occurrenceIds: [] });
        dirty();
        drawRules();
        rules.children[groups.length - 1].querySelector("input").focus();
      },
      { small: true },
    );
    add.disabled = groups.length >= 20;
    rules.append(actions(add));
  }
  function drawPairs() {
    incompat.replaceChildren();
    const eligible = children.filter((a) =>
      children.some((b) => blockedPair(a.id, b.id)),
    );
    if (!eligible.length) return;
    incompat.append(node("strong", "Incompatible pairs"));
    for (const [i, [a, b]] of config.blocked.entries()) {
      incompat.append(
        actions(
          node("span", nameOf(a) + " × " + nameOf(b)),
          button(
            "Allow pair",
            () => {
              config.blocked.splice(i, 1);
              dirty();
              drawPairs();
              drawBuilds();
            },
            { small: true },
          ),
        ),
      );
    }
    const grid = node("div", "", "assembly-data");
    const first = field("First component", eligible[0].id, refresh, {
      options: eligible.map((c) => option(c.id, c.label)),
    });
    const second = field("Incompatible with", "", refreshButton, {
      options: [],
    });
    const left = first.querySelector("select"),
      right = second.querySelector("select");
    const block = button(
      "Block pair",
      () => {
        config.blocked.push([left.value, right.value]);
        dirty();
        drawPairs();
        drawBuilds();
      },
      { small: true },
    );
    function refreshButton() {
      block.disabled =
        !right.value ||
        config.blocked.some(
          (pair) => pair.includes(left.value) && pair.includes(right.value),
        );
    }
    function refresh() {
      right.replaceChildren(
        ...eligible
          .filter((c) => blockedPair(left.value, c.id))
          .map((c) => new Option(c.label, c.id)),
      );
      refreshButton();
    }
    refresh();
    grid.append(first, second);
    incompat.append(grid, actions(block));
  }

  function create(copy) {
    const id = crypto.randomUUID();
    current = {
      id,
      name: copy
        ? copy.name.slice(0, 74) + " copy"
        : builds.length
          ? ""
          : "Standard",
      number: "",
      components: copy ? structuredClone(copy.components) : [],
      operationIds: copy
        ? copy.operationIds.filter((id) => ids.includes(id))
        : [...ids],
    };
    reconcile(current);
    builds.push(current);
    if (!config.defaultId) config.defaultId = id;
  }
  function drawBuilds() {
    const label = (b) =>
      (b.number ? b.number + " · " : "") +
      (b.name || "New configuration") +
      (b.id === config.defaultId ? " (default)" : "");
    const picker = field(
      "Configuration",
      current.id,
      (id) => {
        current = builds.find((b) => b.id === id);
        detail();
      },
      { options: builds.map((b) => option(b.id, label(b))) },
    );
    function add(source) {
      dirty();
      create(source);
      drawBuilds();
      selection.querySelector("input").select();
    }
    const fresh = button("Add configuration", () => add(null), { small: true });
    const copy = button("Copy configuration", () => add(current), {
      small: true,
    });
    copy.disabled = fresh.disabled = builds.length >= 32;
    const refreshLabel = () => {
      const select = picker.querySelector("select");
      for (let i = 0; i < builds.length; i++)
        select.options[i].textContent = label(builds[i]);
    };
    const useDefault = button(
      "Make default",
      () => {
        config.defaultId = current.id;
        dirty();
        refreshLabel();
        detail();
      },
      { small: true },
    );
    buildPanel.replaceChildren(picker, actions(fresh, copy, useDefault));
    detail();
    function detail() {
      useDefault.disabled = config.defaultId === current.id;
      drawDetails(refreshLabel);
    }
  }
  function suggested() {
    const existing = new Set(
      [
        ...state.libraryItems.map((r) => r.part_number),
        ...builds.map((b) => b.number),
      ]
        .filter(Boolean)
        .map((n) => n.toUpperCase()),
    );
    let n = 1,
      number;
    do {
      number = item.part_number + "-" + String(n++).padStart(2, "0");
    } while (existing.has(number.toUpperCase()));
    return number;
  }
  function drawDetails(refreshLabel) {
    const build = current;
    selection.replaceChildren();
    if (build.itemId) {
      selection.append(
        note(
          "Saved as " +
            build.number +
            ". Copy this configuration to try different components or operations.",
        ),
      );
      const list = node("ul");
      for (const c of build.components)
        list.append(node("li", nameOf(c.occurrenceId) + " × " + c.quantity));
      for (const id of build.operationIds)
        list.append(
          node(
            "li",
            operations.find((op) => op.id === id)?.title ||
              "Previously saved operation",
          ),
        );
      selection.append(list);
      return;
    }
    const identity = panel();
    const grid = node("div", "", "assembly-data");
    const name = nameField("Configuration name", build.name, (value) => {
      build.name = value;
      refreshLabel();
    });
    const number = nameField(
      "Part number (optional)",
      build.number,
      (value) => {
        build.number = value;
        refreshLabel();
        assign.disabled = !!value.trim();
      },
    );
    const assign = button(
      "Assign number",
      () => {
        dirty();
        build.number = suggested();
        refreshLabel();
        const input = number.querySelector("input");
        input.value = build.number;
        input.select();
        assign.disabled = true;
      },
      { small: true },
    );
    assign.disabled = !!build.number;
    grid.append(name, number);
    identity.append(
      grid,
      actions(assign),
      note(
        "Leave the number blank to save a plan. Saving with a number creates a separate assembly with fixed component choices.",
      ),
    );
    selection.append(identity);
    const list = node("div", "", "assembly-stack");
    const warnings = node("p", "", "error");
    warnings.setAttribute("role", "status");
    selection.append(list, warnings);
    function pick(group, child, on) {
      if (group.mode === "one")
        build.components = build.components.filter(
          (c) => !group.occurrenceIds.includes(c.occurrenceId),
        );
      if (on) build.components.push(component(child));
      else
        build.components = build.components.filter(
          (c) => c.occurrenceId !== child.id,
        );
      dirty();
      lines();
      list
        .querySelector('[data-choice="' + child.id + '"]')
        ?.focus({ preventScroll: true });
    }
    function line(child, group) {
      const row = node("div", "", "assembly-line");
      const chosen = selected(build, child.id);
      if (group && group.mode !== "required") {
        const toggle = checkbox(child.label, !!chosen, (value) =>
          pick(group, child, value),
        );
        const input = toggle.querySelector("input");
        input.dataset.choice = child.id;
        if (group.mode === "one") {
          input.type = "radio";
          input.name = "choice-" + groups.indexOf(group);
        }
        row.append(toggle);
      } else row.append(node("span", child.label));
      if (chosen) {
        const qty = field(
          "Qty (" + child.unit + ")",
          chosen.quantity,
          (value) => {
            chosen.quantity = value;
          },
          { type: "number" },
        );
        const input = qty.querySelector("input");
        input.setAttribute("aria-label", "Quantity for " + child.label);
        const step =
          child.unit.trim().toLowerCase() === "pcs" ? "1" : "0.000001";
        input.min = step;
        input.step = step;
        row.append(qty);
        if (child.assemblyConfig) {
          const nested = child.assemblyConfig.builds.filter((b) => b.itemId);
          if (nested.length)
            row.append(
              field(
                "Configuration for " + child.label,
                chosen.buildId || "",
                (id) => {
                  chosen.buildId = id;
                },
                {
                  options: [
                    option("", "Select a configuration"),
                    ...nested.map((b) =>
                      option(b.id, b.number + " · " + b.name),
                    ),
                  ],
                },
              ),
            );
          else
            row.append(
              note(
                "Assign a part number to a configuration of " +
                  child.label +
                  " first.",
              ),
            );
        }
      }
      return row;
    }
    function lines() {
      list.replaceChildren();
      const required = children.filter((c) => !groupOf(c.id));
      for (const [g, items] of [
        [null, required],
        ...groups.map((g) => [
          g,
          children.filter((c) => g.occurrenceIds.includes(c.id)),
        ]),
      ]) {
        if (!items.length) continue;
        const fieldset = node("fieldset", "", "assembly-card");
        fieldset.append(
          node("legend", g ? g.name || "Untitled group" : "Always included"),
        );
        for (const child of items) fieldset.append(line(child, g));
        list.append(fieldset);
      }
      warnings.textContent = config.blocked
        .filter(([a, b]) => selected(build, a) && selected(build, b))
        .map(
          ([a, b]) =>
            nameOf(a) + " and " + nameOf(b) + " cannot be used together.",
        )
        .join(" ");
    }
    lines();
    if (operations.length) {
      const route = panel();
      route.append(
        node("strong", "Manufacturing operations"),
        note("Selected operations follow the template order."),
      );
      for (const op of operations) {
        route.append(
          checkbox(op.title, build.operationIds.includes(op.id), (include) => {
            const allowed = new Set(build.operationIds);
            if (include) allowed.add(op.id);
            else allowed.delete(op.id);
            build.operationIds = ids.filter((id) => allowed.has(id));
          }),
        );
      }
      selection.append(route);
    }
    if (builds.length > 1)
      selection.append(
        actions(
          button(
            "Remove plan",
            () => {
              builds.splice(builds.indexOf(build), 1);
              current = builds[0];
              if (config.defaultId === build.id) config.defaultId = current.id;
              dirty();
              drawBuilds();
            },
            { small: true, variant: "quiet" },
          ),
        ),
      );
  }

  form.onsubmit = async (event) => {
    event.preventDefault();
    if (controls.disabled) return;
    try {
      const validated = validateAssemblyConfig(config, children, ids, prior);
      controls.disabled = true;
      form.setAttribute("aria-busy", "true");
      indicator.textContent = "Saving configurations…";
      warning.textContent = "";
      await client.write(
        projectId,
        "/items/" + item.id + "/assembly-configurations",
        "POST",
        { occurrenceId: rootId, config: validated },
        revision,
      );
      delete form.dataset.unsavedPageEdit;
      if (!form.isConnected) return;
      if ((await ctx.refresh()) === false)
        return ctx.notify(
          "Saved. Reopen the assembly to see the new configurations.",
        );
      const updated = document.querySelector(
        '[data-section="assembly-configurations"]',
      );
      if (updated) {
        updated.open = true;
        updated.scrollIntoView({ block: "nearest" });
      }
      ctx.notify("Configurations saved.");
    } catch (error) {
      warning.textContent = error.message;
      indicator.textContent = "Unsaved changes";
      warning.scrollIntoView({ block: "nearest" });
    } finally {
      controls.disabled = false;
      form.removeAttribute("aria-busy");
    }
  };
  if (!current) create(null);
  else {
    // New mandatory lines or removed operations can leave an old plan
    // incomplete. Bring plans up to date visibly before the next save.
    const before = JSON.stringify(builds);
    for (const build of builds) {
      if (build.itemId) continue;
      reconcile(build);
      build.operationIds = build.operationIds.filter((id) => ids.includes(id));
    }
    if (before !== JSON.stringify(builds)) {
      controls.prepend(
        note(
          "The template changed. Review component quantities and operations in each plan before saving.",
        ),
      );
      dirty();
    }
  }
  drawRules();
  drawPairs();
  drawBuilds();
  body.replaceChildren(form);
  (choices.open ? header : buildPanel.querySelector("select")).focus();
}
