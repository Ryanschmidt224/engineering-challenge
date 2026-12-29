import { node } from "../workshop-ui.js";
export function pairingEditor(host, read, field, getParts, quantity) {
  const container = node("div");
  host.append(container);
  let rows = [];
  function refresh() {
    // Preserve choices by label, so correcting the second serial cannot move
    // its components to the first one when a label is removed or reordered.
    const kept = new Map(
      rows.map((row) => [row.serial, row.inputs.map((item) => item.values())]),
    );
    const parts = getParts(),
      serials = read().serials;
    container.replaceChildren();
    rows = [];
    if (!parts.length || !serials.length || quantity === 1) return;
    container.append(
      node("strong", "Match component serials"),
      node(
        "p",
        "Choose what went into each accepted assembly. Leave rejected components out.",
        "assembly-help",
      ),
    );
    for (const serial of serials) {
      const panel = node("div", "", "assembly-fields");
      container.append(node("strong", "S/N " + serial), panel);
      const inputs = parts.map((part, i) => {
        const fields = [];
        // One control per serialized part position. A lot-only issue can
        // satisfy a position only when it was recorded on this job.
        for (
          let slot = 0;
          slot < Math.min(part.per, part.serials.length);
          slot++
        ) {
          const label =
            part.number +
            (part.per > 1 ? " #" + (slot + 1) : "") +
            " for " +
            serial;
          const wrap = node("label", "", "assembly-entry");
          const select = node("select", "", "ui-control");
          select.setAttribute("aria-label", label);
          select.required = true;
          select.add(new Option("Select serial", ""));
          part.serials.forEach((value, j) =>
            select.add(new Option(value, String(j))),
          );
          if (part.loose) select.add(new Option("Lot only", "lot"));
          select.value = kept.get(serial)?.[i]?.[slot] ?? "";
          fields.push(select);
          wrap.append(node("span", label), select);
          panel.append(wrap);
        }
        return {
          index: part.index,
          values: () => fields.map((f) => f.value),
          read: () =>
            fields
              .filter((f) => f.value !== "lot")
              .map((f) => (f.value ? part.serials[Number(f.value)] : "")),
        };
      });
      rows.push({ serial, inputs });
    }
  }
  field.addEventListener("input", refresh);
  const collect = () =>
    rows.length
      ? {
          pairings: rows.map(({ serial, inputs }) => ({
            serial,
            inputs: inputs.map((x) => ({ index: x.index, serials: x.read() })),
          })),
        }
      : {};
  return { refresh, collect };
}
