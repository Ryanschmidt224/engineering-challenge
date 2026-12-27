// A collection supplies candidates during setup. Only the choices explicitly
// offered in a saved setup can enter a quote, regardless of later list edits.
import { priorityLabels } from "./manufacturing/lead-time.js";

const priceLimit = 999999999;
function fail(message, status = 400) {
  throw Object.assign(Error(message), { status });
}
const key = (s) => s.normalize("NFKC").trim().toLowerCase();
export function configurationOptions(rule) {
  return rule.groups.flatMap((group) =>
    group.options.map((option) => ({ ...option, group: group.name })),
  );
}

// A click may suggest a compatible alternative. Saving is deliberately stricter.
// Never silently substitute another component in a quote submitted by the shop.
export function selectionFor(rule, selection) {
  if (!Array.isArray(selection) || selection.length > 64)
    fail("Choose the parts for this configuration.");
  const ids = new Set(selection);
  if (ids.size !== selection.length) fail("Choose each part only once.");
  const selected = configurationOptions(rule).filter((o) => ids.has(o.stockId));
  if (selected.length !== ids.size)
    fail("A selected part is no longer offered. Check the setup.", 409);
  for (const g of rule.groups) {
    const n = g.options.filter((o) => ids.has(o.stockId)).length;
    if (g.mode === "one" && n !== 1)
      fail("Choose exactly one option in " + g.name + ".");
    if (g.mode === "required" && n !== g.options.length)
      fail("Include every required part in " + g.name + ".");
  }
  if (rule.blocked.some(([a, b]) => ids.has(a) && ids.has(b)))
    fail("These parts are incompatible. Change a selection.");
  return selected;
}

export function configurationPrice(rule, selection) {
  const total = selectionFor(rule, selection).reduce(
    (n, o) => n + o.deltaCents,
    rule.baseCents,
  );
  // A price adjustment is per system, even when its option includes a pair
  // of components. Component quantities affect stock and delivery separately.
  if (!Number.isSafeInteger(total) || total < 0 || total > priceLimit)
    fail("Choose a unit price between $0 and $9,999,999.99.");
  return total;
}

function constraints(rule) {
  const excludes = new Map();
  for (const { stockId } of configurationOptions(rule))
    excludes.set(stockId, new Set());
  for (const [a, b] of rule.blocked) {
    excludes.get(a).add(b);
    excludes.get(b).add(a);
  }
  return excludes;
}

// Prefer the operator's existing choices. Looking ahead matters when, for
// example, a controller must work with both the selected machine and a sensor.
// Try the most constrained group first and skip equivalent dead ends.
function resolve(rule, previous, chosen, excludes = constraints(rule)) {
  const ids = new Set(),
    singles = [],
    extras = [];
  const compatible = (id) => {
    for (const other of excludes.get(id)) if (ids.has(other)) return false;
    return true;
  };
  if (chosen) ids.add(chosen);
  for (const g of rule.groups) {
    const values = g.options.map((o) => o.stockId);
    if (g.mode === "required") {
      for (const id of values) {
        if (!compatible(id)) return null;
        ids.add(id);
      }
    } else if (g.mode === "one" && !values.includes(chosen)) {
      singles.push(values.sort((a, b) => +previous.has(b) - +previous.has(a)));
    } else if (g.mode === "optional")
      extras.push(...values.filter((id) => previous.has(id)));
  }
  const dead = new Set();
  function complete(groups) {
    if (!groups.length) return true;
    const next = groups
      .map((g) => g.filter(compatible))
      .sort((a, b) => a.length - b.length);
    if (!next[0].length) return false;
    const signature = JSON.stringify(next);
    if (dead.has(signature)) return false;
    for (const id of next[0]) {
      ids.add(id);
      if (complete(next.slice(1))) return true;
      ids.delete(id);
    }
    dead.add(signature);
    return false;
  }
  if (!complete(singles)) return null;
  for (const id of extras) if (compatible(id)) ids.add(id);
  return configurationOptions(rule)
    .filter((o) => ids.has(o.stockId))
    .map((o) => o.stockId);
}

export function defaultSelection(rule) {
  return (
    resolve(rule, new Set()) ?? fail("No compatible build. Check the setup.")
  );
}

export function selectOption(rule, selection, stockId) {
  const group = rule.groups.find((g) =>
    g.options.some((o) => o.stockId === stockId),
  );
  if (!group) fail("Choose an offered part.");
  if (group.mode === "optional" && selection.includes(stockId))
    return selection.filter((id) => id !== stockId);
  return (
    resolve(rule, new Set(selection), stockId) ??
    fail("No compatible build includes this part.")
  );
}

function stockPart(state, item) {
  if (!item || item.archived || key(item.unit || "") !== "pcs")
    fail("Choose active stock tracked in pieces (pcs).", 409);
  const partId =
    item.partId || state.partAliases?.[item.projectId + "/" + item.itemId];
  if (!partId) fail("Choose a numbered part tracked in stock.", 409);
  return partId;
}

export function configurationSnapshot(state, input) {
  const rule = state.configurations?.find((r) => r.id === input?.id);
  if (!rule || rule.archived || rule.revision !== input.revision)
    fail(
      "This configuration changed. Reopen the setup and review the choices.",
      409,
    );
  const selected = selectionFor(rule, input.selection);
  const parts = selected.map((option) => {
    const item = state.items.find((i) => i.id === option.stockId);
    const partId = stockPart(state, item);
    return {
      ...option,
      partId,
      sku: item.sku || "",
      name: item.name,
      unit: item.unit,
    };
  });
  const { id, revision, number, name, kind, days, batch, baseCents } = rule;
  return {
    id,
    revision,
    number,
    name,
    kind,
    days: { ...days },
    batch,
    selection: parts.map((p) => p.stockId),
    parts,
    baseCents,
    unitCents: configurationPrice(rule, input.selection),
  };
}

function text(value, label, max) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > max ||
    /[\x00-\x1f\x7f]/.test(value)
  )
    fail("Enter " + label + " up to " + max + " characters.");
  return value.trim();
}
function integer(value, label, min, max) {
  if (!Number.isInteger(value) || value < min || value > max)
    fail(
      "Use whole numbers from " +
        min.toLocaleString("en-US") +
        " to " +
        max.toLocaleString("en-US") +
        " for " +
        label +
        ".",
    );
  return value;
}
function list(value, label, min, max) {
  if (!Array.isArray(value) || value.length < min || value.length > max)
    fail("Use " + min + " to " + max + " " + label + ".");
  return value;
}

function setupGroups(input, state, collections) {
  const ids = new Set(),
    parts = new Set(),
    names = new Set();
  const stocks = new Map(state.items.map((i) => [i.id, i]));
  const groups = list(input.groups, "option groups", 1, 8).map((g) => {
    const name = text(g?.name, "a group name", 60);
    if (names.has(key(name))) fail("Use distinct group names.");
    names.add(key(name));
    const { mode, collectionId } = g;
    if (!["one", "required", "optional"].includes(mode))
      fail("Choose a selection mode for " + name + ".");
    const source = collections.find((c) => c.id === collectionId);
    if (!source) fail("Choose an existing collection for " + name + ".", 409);
    const members = new Set(source.partIds);
    const options = list(g.options, "options in " + name, 1, 64).map((o) => {
      const stockId = o?.stockId;
      const partId = stockPart(state, stocks.get(stockId));
      if (!members.has(partId))
        fail(
          "A part is no longer in the collection for " +
            name +
            ". Recheck the options.",
          409,
        );
      if (ids.has(stockId))
        fail("Offer a stock item once. Set its quantity on that option.");
      if (parts.has(partId))
        fail(
          "The same part has more than one stock balance. Offer one balance per part.",
          409,
        );
      parts.add(partId);
      ids.add(stockId);
      if (ids.size > 64) fail("Offer at most 64 parts in one setup.");
      return {
        stockId,
        quantity: integer(o.quantity, "quantity per system", 1, 10000),
        deltaCents: integer(
          o.deltaCents,
          "price adjustments in cents",
          -priceLimit,
          priceLimit,
        ),
      };
    });
    return { name, collectionId, mode, options };
  });
  if (groups.every((g) => g.mode === "optional"))
    fail("Include at least one required or single-choice group.");
  return { groups, ids };
}

function combinations(input, ids) {
  const used = new Set();
  return list(input.blocked ?? [], "incompatible pairs", 0, 128).map((pair) => {
    const [a, b] = list(pair, "parts in an incompatible pair", 2, 2);
    if (a === b || !ids.has(a) || !ids.has(b))
      fail("Block only distinct parts offered in this setup.");
    const signature = JSON.stringify([a, b].sort());
    if (used.has(signature)) fail("List an incompatible pair only once.");
    used.add(signature);
    return [a, b];
  });
}

function checkPrices(rule) {
  // Guard the entire range before publication. A later compatibility edit
  // should never turn a discount into a negative selling price.
  let low = rule.baseCents,
    high = rule.baseCents;
  for (const g of rule.groups) {
    const amounts = g.options.map((o) => o.deltaCents);
    if (g.mode === "one") {
      low += Math.min(...amounts);
      high += Math.max(...amounts);
    } else {
      for (const n of amounts) {
        low += g.mode === "required" ? n : Math.min(0, n);
        high += g.mode === "required" ? n : Math.max(0, n);
      }
    }
  }
  if (low < 0 || high > priceLimit)
    fail(
      "Adjust the base price or option prices to keep every system between $0 and $9,999,999.99.",
    );
}

// The server runs this with the authenticated owner's ledger and collections.
// Never trust client-supplied labels, quantities or computed totals on a quote.
export function validateConfiguration(input, state, collections) {
  const number = text(input?.number, "a sales number", 40);
  const name = text(input.name, "a configuration name", 100);
  const kind = input.kind;
  if (!["Assembly", "Kit"].includes(kind)) fail("Choose Assembly or Kit.");
  if (
    state.items.some((i) => i.sku && key(i.sku) === key(number)) ||
    state.configurations?.some(
      (c) => c.id !== input.id && key(c.number) === key(number),
    )
  )
    fail("Choose a unique sales number. Archived numbers stay reserved.", 409);
  const baseCents = integer(
    input.baseCents,
    "base price in cents",
    0,
    priceLimit,
  );
  const batch = integer(input.batch ?? 1, "systems per batch", 1, 10000);
  const days = {};
  for (const [priority, label] of Object.entries(priorityLabels)) {
    const duration = input.days?.[priority];
    if (priority === "standard" || duration !== undefined)
      days[priority] = integer(
        duration,
        label + " lead time in workdays",
        0,
        3650,
      );
  }
  const { groups, ids } = setupGroups(input, state, collections);
  const blocked = combinations(input, ids);
  const rule = { number, name, kind, baseCents, batch, days, groups, blocked };
  const excludes = constraints(rule);
  for (const id of ids) {
    if (!resolve(rule, new Set(), id, excludes)) {
      const item = state.items.find((i) => i.id === id);
      fail(
        "No compatible build includes " +
          (item.sku || item.name) +
          ". Review the blocked pairs.",
      );
    }
  }
  checkPrices(rule);
  return {
    ...rule,
    presets: configurationPresets(rule, input.presets),
    archived: false,
  };
}

export function configurationPresets(rule, presets) {
  const seen = new Set();
  return list(presets ?? [], "saved builds", 0, 30).map((p) => {
    const name = text(p?.name, "a build name", 60);
    if (seen.has(key(name))) fail("Give each saved build a distinct name.");
    seen.add(key(name));
    const selection = selectionFor(rule, p.selection).map((o) => o.stockId);
    return { name, selection };
  });
}
