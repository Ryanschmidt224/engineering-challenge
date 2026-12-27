import { node } from "./workshop-ui.js";
import { itemIcon } from "./item-icon.js";
import { projectPhotoUrl } from "./project-photo-urls.js";
import { block, dollars, note, qty } from "./sales-ui.js";
import { selectOption } from "./configuration-model.js";

// A sales option uses the part's existing cover. A failed image read must
// never prevent pricing the build or saving a quote.
export function coverLoader() {
  let library;
  return (host, id) => {
    if (!id) return;
    library ??= fetch("/api/project-engine/library", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => new Map(data?.items?.map((p) => [p.partId, p])))
      .catch(() => new Map());
    library.then((index) => {
      const part = index.get(id);
      if (!host.isConnected || !part) return;
      const src = part.coverFileId
        ? projectPhotoUrl(part.projectId, part.coverFileId, "thumb")
        : part.coverAttachmentId &&
          "/api/workshop/file?id=" +
            encodeURIComponent(part.coverAttachmentId) +
            "&size=thumb";
      if (!src) return;
      const photo = node("img");
      photo.alt = "";
      photo.onload = () => host.replaceChildren(photo);
      photo.src = src;
    });
  };
}

export const deltaPrice = (n) =>
  n ? (n > 0 ? "+" : "−") + dollars(Math.abs(n)) : "Included";

export function choices(
  host,
  { rule, selection, quantity, state, cover, choose },
) {
  host.replaceChildren();
  const stock = new Map(state.items.map((item) => [item.id, item]));
  const summary = new Map();
  const label = (id) =>
    stock.get(id)?.sku || stock.get(id)?.name || "Missing part";
  const id = crypto.randomUUID();
  for (const [index, g] of rule.groups.entries()) {
    const group = node("fieldset", "", "build-group");
    const title = node("legend");
    title.append(
      node("span", String(index + 1)),
      node("strong", g.name),
      node(
        "small",
        { one: "Choose one", optional: "Optional", required: "Required" }[
          g.mode
        ],
      ),
    );
    group.append(title);
    const grid = block("build-options");
    for (const option of g.options) {
      const { stockId, deltaCents } = option;
      const item = stock.get(stockId);
      const card = node("label", "", "build-choice");
      const input = node("input");
      input.type = g.mode === "one" ? "radio" : "checkbox";
      input.name = id + "-" + index;
      input.checked = selection.includes(stockId);
      input.value = stockId;
      const name =
        [item?.sku, item?.name].filter(Boolean).join(" · ") || "Missing part";
      input.setAttribute("aria-label", name);
      const image = block("build-thumb", itemIcon("part"));
      cover(
        image,
        item?.partId ||
          state.partAliases?.[item?.projectId + "/" + item?.itemId],
      );
      const info = block(
        "build-copy",
        node("small", item?.sku || ""),
        node("strong", item?.name || "Missing part"),
      );
      const availability = node("span");
      const price = node("span", deltaPrice(deltaCents), "build-delta");
      info.append(availability, price);
      if (option.quantity !== 1)
        info.append(node("small", qty(option.quantity) + " per system"));
      const adjust = (allocated) => {
        const requested = option.quantity * quantity();
        const free = Math.max(
          0,
          allocated ?? item?.available ?? item?.onHand ?? 0,
        );
        const short = Math.max(0, requested - free);
        availability.textContent =
          !item || item.archived
            ? "Unavailable"
            : qty(free) +
              " available" +
              (short ? " · " + qty(short) + " short" : "");
        availability.className =
          short || !item || item.archived ? "build-short" : "build-ready";
      };
      adjust();
      summary.set(stockId, adjust);
      if (g.mode === "required" || !item || item.archived)
        input.disabled = true;
      else {
        try {
          const next = selectOption(rule, selection, stockId);
          const changes = selection.filter(
            (old) =>
              !next.includes(old) && !g.options.some((o) => o.stockId === old),
          );
          const other = next.filter(
            (value) => value !== stockId && !selection.includes(value),
          );
          const explain = changes.length
            ? "Replaces " +
              changes.map(label).join(", ") +
              (other.length ? " with " + other.map(label).join(", ") : "")
            : "";
          // A downstream accessory should never silently replace the
          // customer's machine. Only choices later in the form may adapt.
          const earlier = rule.groups
            .slice(0, index)
            .flatMap((g) => g.options.map((o) => o.stockId));
          const conflicts = changes.filter((old) => earlier.includes(old));
          if (conflicts.length) {
            input.disabled = true;
            info.append(
              note("Incompatible with " + conflicts.map(label).join(", ")),
            );
          } else if (explain) info.append(note(explain));
          input.onchange = () => choose(next, stockId, explain);
        } catch {
          input.disabled = true;
          info.append(note("Incompatible with this build.", true));
        }
      }
      card.append(image, info, input);
      grid.append(card);
    }
    group.append(grid);
    host.append(group);
  }
  // Once the quote has been forecast, show the amount left for this
  // line after earlier lines and competing commitments take their share.
  return (result) => {
    const available = new Map(
      result?.top.inputs.map((edge, i) => [
        result.top.item.configuration.parts[i].stockId,
        edge.row.item.available,
      ]),
    );
    for (const [id, refresh] of summary) refresh(available.get(id));
  };
}
