function text(tag, value) {
  const node = document.createElement(tag);
  node.textContent = value;
  return node;
}

export function createReferenceTable(mount) {
  const byId = (id) => mount.querySelector("#" + id);
  const dimensionTooltip = byId("dimension-tooltip");
  let tooltipOwner = null;
  function hideDimensionTooltip() {
    tooltipOwner?.removeAttribute("aria-describedby");
    dimensionTooltip.hidden = true;
    tooltipOwner = null;
  }
  function attachDimensionTooltip(button, tip) {
    const show = () => {
      hideDimensionTooltip();
      tooltipOwner = button;
      button.setAttribute("aria-describedby", dimensionTooltip.id);
      dimensionTooltip.textContent = tip;
      dimensionTooltip.hidden = false;
      const anchor = button.getBoundingClientRect();
      const left = Math.max(
        8,
        Math.min(anchor.left, innerWidth - dimensionTooltip.offsetWidth - 8),
      );
      const top =
        anchor.bottom + 4 + dimensionTooltip.offsetHeight <= innerHeight - 8
          ? anchor.bottom + 4
          : anchor.top - dimensionTooltip.offsetHeight - 4;
      Object.assign(dimensionTooltip.style, {
        left: left + "px",
        top: Math.max(8, top) + "px",
      });
    };
    button.addEventListener("pointerenter", show);
    button.addEventListener("pointerleave", () => {
      if (document.activeElement !== button) hideDimensionTooltip();
    });
    button.addEventListener("focus", show);
    button.addEventListener("blur", hideDimensionTooltip);
    button.addEventListener("click", show);
  }
  function dimensionLabel(tag, spec) {
    if (typeof spec === "string") return text(tag, spec);
    const label = text(tag, spec.label),
      button = text("button", "?");
    button.className = "dimension-help";
    button.type = "button";
    button.setAttribute("aria-label", "About " + spec.label);
    attachDimensionTooltip(button, spec.tip);
    label.append(button);
    return label;
  }
  function tapCellHelp(value, tip) {
    const button = text("button", value);
    button.className = "tap-cell-help";
    button.type = "button";
    attachDimensionTooltip(button, tip);
    return button;
  }
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") hideDimensionTooltip();
  });
  document.addEventListener("scroll", hideDimensionTooltip, true);
  window.addEventListener("resize", hideDimensionTooltip);
  function setFacts(id, rows) {
    byId(id).replaceChildren(
      ...rows.map(([label, value]) => {
        const group = document.createElement("div");
        group.append(dimensionLabel("dt", label), text("dd", value));
        return group;
      }),
    );
  }
  function fitColumnHeading(cell) {
    const label = cell.firstChild;
    cell.dataset.headingText =
      label?.nodeType === Node.TEXT_NODE
        ? label.textContent.trim()
        : cell.textContent.trim();
    const heading = document.createElement("span");
    heading.className = "column-heading";
    heading.append(...cell.childNodes);
    cell.append(heading);
    return cell;
  }
  function chart(title, headers, bodyRows) {
    const wrap = document.createElement("div"),
      table = document.createElement("table");
    wrap.className = "chart-table-scroll";
    wrap.tabIndex = 0;
    wrap.setAttribute("role", "region");
    wrap.setAttribute("aria-label", title);
    table.className = "reference-chart";
    table.append(text("caption", title));
    const thead = table.createTHead(),
      top = thead.insertRow();
    const grouped = headers.some(Array.isArray),
      bottom = grouped ? thead.insertRow() : null;
    for (const header of headers) {
      const th = dimensionLabel(
        "th",
        Array.isArray(header) ? header[0] : header,
      );
      th.scope = Array.isArray(header) ? "colgroup" : "col";
      if (Array.isArray(header)) {
        th.colSpan = header.length - 1;
        for (const name of header.slice(1)) {
          const sub = text("th", name);
          sub.scope = "col";
          bottom.append(fitColumnHeading(sub));
        }
      } else if (grouped) th.rowSpan = 2;
      top.append(fitColumnHeading(th));
    }
    const body = table.createTBody();
    for (const [label, ...values] of bodyRows) {
      const row = body.insertRow(),
        name = document.createElement("th");
      name.scope = "row";
      name.append(label);
      row.append(name);
      for (const value of values) {
        const cell = row.insertCell();
        if (Array.isArray(value)) cell.append(...value);
        else cell.textContent = value ?? "—";
      }
    }
    wrap.append(table);
    return wrap;
  }
  return { hideDimensionTooltip, tapCellHelp, setFacts, chart };
}
