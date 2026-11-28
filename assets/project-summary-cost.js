import { costEditor } from "./cost-editor.js?v=standard-cost-20261128";
import { money, recordedPrice } from "./cost-model.js?v=standard-cost-20261128";
import { partLabel } from "./project-presentation.js?v=workshop-values-20261128";
import { sectionEdit } from "./section-edit.js";
import { node } from "./workshop-ui.js?v=workshop-values-20261128";
import { normalizeOverview } from "./project-overview-model.js?v=cad-details-20261128";
import { editable } from "./project-editors.js?v=single-workshop-specs-20261128";
export { recordedPrice } from "./cost-model.js?v=standard-cost-20261128";
export function projectCosts(rows, overview) {
  const totals = { individual: 0, bulk: 0, priced: 0, total: 0 };
  for (const row of rows) {
    if (row.item.is_assembly) continue;
    totals.total++;
    const p = overview.prices[row.item.id] || recordedPrice(row.item);
    if (!p) continue;
    const f = row.item.fields || {},
      direct =
        !overview.prices[row.item.id] && !f.cost && f.supply === "purchased",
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
        "Cost of parts used counts the quantities used. Purchase cost rounds up to full packages. Tools, documents and assembly definitions are excluded. USD estimates only; missing prices are not treated as free.",
    }),
    totals = projectCosts(bom, overview);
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
        "Enter USD costs per part or package. Blank clears the project override. Workshop products are unchanged.",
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
          item.fields?.cost ||
          recordedPrice(item) || {
            price: null,
            packageQuantity: 1,
            basis: "per_part",
            currency: "USD",
          }),
      };
      drafts.set(item.id, p);
      const panel = window.BSUI.informationPanel(partLabel(item, item.name));
      panel.body.append(costEditor(p, (value) => Object.assign(p, value)));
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
      "Cost of parts used",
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
      "Purchase cost",
      totals.priced
        ? money(totals.bulk) + " · full packages"
        : "No prices recorded",
    ).root,
  );
  return section.root;
}
