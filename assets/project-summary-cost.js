import { partLabel } from "./project-presentation.js?v=workshop-values-20261128";
import { sectionEdit } from "./section-edit.js";
import { node, field } from "./workshop-ui.js?v=workshop-values-20261128";
import { normalizeOverview } from "./project-overview-model.js?v=cad-details-20261128";
import { editable } from "./project-editors.js?v=workshop-fast-photos-20261128";
export function recordedPrice(item) {
  const f = item.fields || {};
  if (f.supply === "purchased") {
    const quantity = f.package_quantity || 1;
    if (typeof f.bulk_cost === "number")
      return {
        price: f.bulk_cost,
        packageQuantity: quantity,
        basis: "per_package",
        currency: "USD",
      };
    if (typeof f.individual_cost === "number")
      return {
        price: f.individual_cost,
        packageQuantity: quantity,
        basis: "per_part",
        currency: "USD",
      };
  }
  if (typeof f.workshop_unit_price === "number")
    return {
      price: f.workshop_unit_price,
      packageQuantity: 1,
      basis: "per_part",
      currency: "USD",
    };
  const specs = item.fields?.specs || [],
    find = (labels) => {
      const rows = specs.filter(
        (s) =>
          labels.includes(s.label) &&
          typeof s.value === "number" &&
          Number.isFinite(s.value) &&
          s.value >= 0,
      );
      return rows.length === 1 ? rows[0] : null;
    },
    unit = find([
      "Historical individual price",
      "Historical part price",
      "Unit price",
    ]),
    pack = find(["Historical package price", "Package price"]),
    quantity = find(["Historical package quantity", "Package quantity"]);
  if (pack?.unit === "USD" && quantity?.value > 0)
    return {
      price: pack.value,
      packageQuantity: quantity.value,
      basis: "per_package",
      currency: "USD",
    };
  if (unit?.unit === "USD")
    return {
      price: unit.value,
      packageQuantity: quantity?.value > 0 ? quantity.value : 1,
      basis: "per_part",
      currency: "USD",
    };
  return null;
}
export function projectCosts(rows, overview) {
  const totals = { individual: 0, bulk: 0, priced: 0, total: 0 };
  for (const row of rows) {
    if (row.item.is_assembly) continue;
    totals.total++;
    const p = overview.prices[row.item.id] || recordedPrice(row.item);
    if (!p) continue;
    const f = row.item.fields || {},
      direct = !overview.prices[row.item.id] && f.supply === "purchased",
      unit =
        direct && typeof f.individual_cost === "number"
          ? f.individual_cost
          : p.basis === "per_package"
            ? p.price / p.packageQuantity
            : p.price,
      pack =
        direct && typeof f.bulk_cost === "number"
          ? f.bulk_cost
          : unit * p.packageQuantity;
    totals.individual += row.quantity * unit;
    totals.bulk += Math.ceil(row.quantity / p.packageQuantity) * pack;
    totals.priced++;
  }
  return totals;
}
export function costSection(ctx, bom) {
  const overview = normalizeOverview(ctx.client.state.project.overview || {}),
    section = window.BSUI.section({
      title: "Estimated project cost",
      role: "summary-cost",
      tooltip:
        "Individual counts the quantities used. Bulk counts full packages. Tools, documents and assembly definitions are excluded. USD estimates only; missing prices are not treated as free.",
    }),
    totals = projectCosts(bom, overview),
    money = (v) =>
      new Intl.NumberFormat(undefined, {
        style: "currency",
        currency: "USD",
      }).format(v);
  sectionEdit(section, "Edit project prices", () => {
    const prices = structuredClone(overview.prices),
      drafts = new Map();
    const e = editable(
      ctx,
      "Project prices",
      "Save prices",
      () => {
        for (const [id, p] of drafts) {
          if (p.price === null) delete prices[id];
          else prices[id] = p;
        }
        return { action: "prices", prices };
      },
      (data, token) =>
        ctx.client.write(ctx.projectId, "/overview", "PATCH", data, token),
    );
    e.fields.append(
      node(
        "p",
        "Enter recorded USD prices. Leave price blank when unknown. A zero price is allowed. Package quantity uses the same unit as the part placement. Recognized historical USD price specifications are used when no override is saved. These prices belong to this project; Workshop products are unchanged.",
        "muted",
      ),
    );
    for (const item of [
      ...new Map(
        bom.filter((r) => !r.item.is_assembly).map((r) => [r.item.id, r.item]),
      ).values(),
    ]) {
      const p = {
        ...(prices[item.id] ||
          recordedPrice(item) || {
            price: null,
            packageQuantity: 1,
            basis: "per_part",
            currency: "USD",
          }),
      };
      drafts.set(item.id, p);
      const panel = window.BSUI.informationPanel(partLabel(item, item.name));
      panel.body.append(
        field("Price (USD)", p.price, (v) => (p.price = v), { type: "number" }),
        field("Price is for", p.basis, (v) => (p.basis = v), {
          options: [
            { value: "per_part", label: "One part" },
            { value: "per_package", label: "One package" },
          ],
        }),
        field(
          "Quantity per package",
          p.packageQuantity,
          (v) => (p.packageQuantity = v),
          { type: "number" },
        ),
      );
      e.fields.append(panel.root);
    }
  });
  section.body.append(
    node(
      "p",
      totals.priced +
        " of " +
        totals.total +
        " materials have prices · " +
        (totals.total - totals.priced) +
        " need a price",
      "muted",
    ),
    window.BSUI.fieldRow(
      "Part Cost (individual)",
      totals.priced
        ? money(totals.individual) +
            " · " +
            totals.priced +
            " of " +
            totals.total +
            " materials priced"
        : "No prices recorded",
    ).root,
    window.BSUI.fieldRow(
      "Part Cost (bulk)",
      totals.priced
        ? money(totals.bulk) + " · full packages"
        : "No prices recorded",
    ).root,
  );
  return section.root;
}
