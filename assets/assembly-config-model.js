// Recipes point to occurrences, not item IDs. Two identical actuators may
// use different strokes, even when both still reference the same master.
function list(value, maximum, label) {
  if (!Array.isArray(value) || value.length > maximum)
    throw Error("Use up to " + maximum + " " + label + ".");
  return value;
}
function name(value, label, optional = false) {
  if (
    typeof value !== "string" ||
    (!optional && !value.trim()) ||
    value.length > 80 ||
    /[\x00-\x1f\x7f]/.test(value)
  )
    throw Error("Enter a valid " + label + " up to 80 characters.");
  return value.trim();
}
function id(value) {
  if (
    typeof value !== "string" ||
    !/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(value)
  )
    throw Error("Reopen this assembly and review the selected configuration.");
  return value;
}
function unique(values, label) {
  if (new Set(values).size !== values.length)
    throw Error("Choose distinct " + label + ".");
  return values;
}
function buildFields(build) {
  return {
    id: id(build.id),
    name: name(build.name, "configuration name"),
    number: name(build.number ?? "", "part number", true),
    components: list(build.components, 80, "components per build").map(
      (row) => ({
        occurrenceId: id(row.occurrenceId),
        quantity: row.quantity,
        ...(row.buildId && { buildId: id(row.buildId) }),
      }),
    ),
    operationIds: unique(
      list(build.operationIds, 200, "operations").map(id),
      "operations",
    ),
  };
}
function checkBuild(build, inputs, groups, blocked, operations) {
  const selected = new Set();
  if (!build.components.length) throw Error("Include at least one component.");
  for (const c of build.components) {
    const source = inputs.get(c.occurrenceId);
    if (!source || selected.has(c.occurrenceId))
      throw Error("Choose each active component only once.");
    const pieces = (source.unit || "pcs").trim().toLowerCase() === "pcs";
    if (
      !Number.isFinite(c.quantity) ||
      c.quantity <= 0 ||
      c.quantity > 1000000000 ||
      (pieces
        ? !Number.isInteger(c.quantity)
        : Number(c.quantity.toFixed(6)) !== c.quantity)
    )
      throw Error(
        "Enter a positive quantity. Use whole pieces or up to six decimal places for other units.",
      );
    if (source.assemblyConfig) {
      const target = source.assemblyConfig.builds.find(
        (b) => b.id === c.buildId,
      );
      if (!target?.itemId || !target.number)
        throw Error("Select a numbered configuration for the nested assembly.");
    } else if (c.buildId)
      throw Error(
        "Choose a configurable subassembly before selecting a nested build.",
      );
    selected.add(c.occurrenceId);
  }
  const optional = new Set();
  for (const g of groups) {
    const count = g.occurrenceIds.filter((key) => selected.has(key)).length;
    if (g.mode === "one" && count !== 1)
      throw Error("Choose exactly one option in " + g.name + ".");
    if (g.mode !== "required")
      for (const key of g.occurrenceIds) optional.add(key);
  }
  for (const key of inputs.keys())
    if (!selected.has(key) && !optional.has(key))
      throw Error("Include every required component.");
  if (blocked.some(([a, b]) => selected.has(a) && selected.has(b)))
    throw Error("These components are incompatible. Review the blocked pairs.");
  if (build.operationIds.some((k) => !operations.has(k)))
    throw Error(
      "Review the manufacturing operations. One is no longer in the route.",
    );
}
export function validateAssemblyConfig(
  config,
  children,
  operationIds,
  prior = null,
) {
  const rootId = id(config.rootId);
  if (prior && rootId !== prior.rootId)
    throw Error("Edit configurations on the original assembly.");
  const inputs = new Map(
    list(children, 80, "direct components").map((row) => [row.id, row]),
  );
  if (!inputs.size)
    throw Error("Add physical components to this assembly first.");
  const membership = new Map();
  const groups = list(config.groups, 20, "groups").map((g) => {
    if (!["one", "required", "optional"].includes(g.mode))
      throw Error("Choose a selection rule.");
    const group = {
      name: name(g.name, "group name"),
      mode: g.mode,
      occurrenceIds: list(g.occurrenceIds, 80, "options").map(id),
    };
    if (!group.occurrenceIds.length)
      throw Error("Add components to " + group.name + ".");
    for (const key of group.occurrenceIds) {
      if (!inputs.has(key) || membership.has(key))
        throw Error("Assign each direct component to at most one group.");
      membership.set(key, group);
    }
    return group;
  });
  unique(
    groups.map((g) => g.name.toLowerCase()),
    "group names",
  );
  const blocked = list(config.blocked, 250, "incompatible pairs").map(
    (pair) => {
      if (!Array.isArray(pair) || pair.length !== 2)
        throw Error("Choose two options to block.");
      const [a, b] = pair.map(id).sort(),
        left = membership.get(a),
        right = membership.get(b);
      if (
        a === b ||
        !left ||
        !right ||
        left.mode === "required" ||
        right.mode === "required" ||
        (left === right && left.mode === "one")
      )
        throw Error(
          "Choose two different options that can otherwise be combined.",
        );
      return [a, b];
    },
  );
  unique(
    blocked.map((p) => p.join("/")),
    "incompatible pairs",
  );
  const operations = new Set(operationIds);
  // Publishing creates a separate assembly. Changing its source recipe
  // later must never rewrite its BOM, choice of operations or part number.
  const fixed = new Map(
    (prior?.builds || []).filter((b) => b.itemId).map((b) => [b.id, b]),
  );
  const builds = list(config.builds, 32, "configurations").map((input) => {
    const build = buildFields(input);
    const saved = fixed.get(build.id);
    if (saved) {
      if (
        JSON.stringify(buildFields(saved)) !== JSON.stringify(build) ||
        (input.itemId && input.itemId !== saved.itemId) ||
        (input.rootId && input.rootId !== saved.rootId)
      )
        throw Error("Copy a published configuration to change its design.");
      fixed.delete(build.id);
      return saved;
    }
    if (input.itemId || input.rootId)
      throw Error("Only publishing can assign a configuration to a part.");
    try {
      checkBuild(build, inputs, groups, blocked, operations);
    } catch (error) {
      throw Error(build.name + " — " + error.message);
    }
    return build;
  });
  if (fixed.size) throw Error("Keep published configurations in this family.");
  if (!builds.length) throw Error("Add a configuration.");
  unique(
    builds.map((b) => b.id),
    "configuration IDs",
  );
  unique(
    builds.map((b) => b.name.toLowerCase()),
    "configuration names",
  );
  unique(
    builds
      .filter((b) => b.number)
      .map((b) =>
        b.number
          .toUpperCase()
          .replace(/(\d+)$/, (d) => d.replace(/^0+(?=\d)/, "")),
      ),
    "part numbers",
  );
  const defaultId = id(config.defaultId);
  if (!builds.some((b) => b.id === defaultId))
    throw Error("Choose a default configuration.");
  return { rootId, groups, blocked, builds, defaultId };
}
