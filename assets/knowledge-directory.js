import { calculators } from "./calculator-catalog.js";
import { partHref } from "./part-links.js";
import { searchTextOf, titleOf } from "./lessons-model.js";
import { requestResult } from "./request-result.js";

const el = (tag, text = "", className = "") => {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  return node;
};
const link = (title, href) => {
  const a = el("a", title);
  a.href = href;
  return a;
};
const date = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
});
function itemURL(item) {
  if (!item.projectId)
    return (
      "/workshop.html?" +
      new URLSearchParams({
        product: item.productId,
        ...(item.familyId ? { family: item.familyId } : {}),
      })
    );
  return partHref(item, { details: true });
}

// Use real identifiers only. A mention in the lesson text is a shortcut,
// never a persisted BOM link. Ambiguous legacy numbers stay plain text.
export function knowledgeRows(bits, items, referenceOnly) {
  const numbers = new Map();
  const sheets = [];
  for (const item of items) {
    if (
      item.archived ||
      item.kind === "code" ||
      (!item.projectId && !item.productId)
    )
      continue;
    const number = item.projectId ? item.part_number || "" : item.mpn || "";
    const isDocument = item.kind === "document";
    // Parts and assemblies only provide shortcuts for mentions in lessons.
    if (item.projectId && !isDocument) {
      if (referenceOnly || item.numberConflict) continue;
      const key = number.trim().toLowerCase();
      if (key)
        numbers.set(
          key,
          numbers.has(key)
            ? null
            : { href: itemURL(item), number, name: item.name },
        );
      continue;
    }
    const href = itemURL(item);
    const v = item.variant;
    sheets.push({
      title: item.name,
      type: isDocument ? "Document" : "Catalog",
      href,
      parts: number
        ? [{ number: item.projectId ? number : "MPN " + number, href }]
        : [],
      keywords: [
        number,
        item.short_name,
        item.manufacturer,
        item.mpn,
        v?.dimensions,
        v?.material,
        v?.finish,
        v?.label,
        ...(item.uses || []).map((use) => use.projectName),
      ],
    });
  }
  const lessons = bits.map((bit) => {
    const text = searchTextOf(bit);
    const parts = new Set();
    for (const token of text.match(/[a-z0-9][a-z0-9._/-]*/g) || []) {
      const match = numbers.get(token.replace(/[.]+$/, ""));
      if (match) parts.add(match);
    }
    return {
      title: titleOf(bit) || "Untitled lesson",
      type: "Lesson",
      href:
        "/knowledge.html?" +
        new URLSearchParams({ view: "lessons", bit: bit.id }),
      parts: [...parts],
      updated: bit.updated_at,
      keywords: [
        text,
        ...(bit.aliases || []),
        ...[...parts].map((p) => p.name),
      ],
    };
  });
  const tools = calculators
    .filter((tool) => !referenceOnly || tool.reference)
    .map((tool) => ({
      title: tool.name,
      type: tool.reference ? "Reference" : "Calculator",
      href: referenceOnly
        ? "#" + tool.id
        : "/calculators.html" +
          (tool.reference ? "?view=reference" : "") +
          "#" +
          tool.id,
      keywords: [
        tool.category,
        tool.subtitle,
        tool.detail,
        ...tool.tags,
        ...tool.keywords,
      ],
    }));
  // A built-in guide should be findable even in a new workspace with no
  // saved lessons. Keep it out of the separate reference-tool directory.
  const rows = [...lessons, ...tools, ...sheets];
  if (!referenceOnly)
    rows.unshift(
      {
        title: "From quote to shipment",
        type: "Getting started",
        href: "/knowledge.html?view=quote-to-ship",
        keywords: [
          "guide flowchart flow chart workflow quoting quotes RFQ estimate pricing margin lead time",
          "customer orders approval purchase order PO inventory stock reservation shortage progress tree",
          "buy parts receiving work orders manufacturing assembly inspection shipping invoice payment",
        ],
      },
      {
        title: "Parts, assemblies and collections",
        type: "Getting started",
        href: "/knowledge.html?view=parts",
        keywords: [
          "guide projects workshop workspaces catalog categories families suppliers specifications",
          "parts assembly subassembly collections BOM bill of materials compare components quantity feature tree drag drop move pinned",
          "common stock stocking policy bulk select inventory reorder replenishment target shortage tools fixtures",
          "revision release where used shared parts original history configurations configurable assemblies contains used in occurrence pin filter columns",
        ],
      },
    );
  return rows.map((row) => ({
    ...row,
    text: [row.title, row.type, ...row.keywords].join(" ").toLowerCase(),
  }));
}

export function initKnowledgeDirectory(root, { referenceOnly = false } = {}) {
  const title = referenceOnly ? "Reference" : "All knowledge";
  const panel = el("section", "", "knowledge-directory");
  const bar = el("div", "", "ui-directory-toolbar");
  const label = el("label", "", "ui-toolbar-search");
  const search = el("input", "", "ui-control");
  search.type = "search";
  search.placeholder = referenceOnly
    ? "Search references…"
    : "Search title, notes or part number…";
  search.setAttribute(
    "aria-label",
    referenceOnly ? "Search references" : "Search all knowledge",
  );
  const url = new URL(location.href);
  search.value = url.searchParams.get("q") || "";
  label.append(search);
  const count = el("span", "", "muted ui-toolbar-count");
  count.setAttribute("role", "status");
  bar.append(label, count);
  if (!referenceOnly)
    bar.append(
      window.BSUI.button(
        "+ Add lesson",
        () => location.assign("/knowledge.html?view=lessons&new=1"),
        { variant: "primary" },
      ),
    );
  const warning = el("div", "", "knowledge-warning");
  const scroll = el("div", "", "ui-table-scroll");
  const table = el("table", "", "data-table data-table--striped");
  table.setAttribute("aria-label", title);
  const head = table.createTHead().insertRow();
  for (const name of [
    "Title",
    "Type",
    referenceOnly ? "Number" : "Related part",
    ...(!referenceOnly ? ["Updated"] : []),
  ]) {
    const th = el("th", name);
    th.scope = "col";
    head.append(th);
  }
  const body = table.createTBody();
  scroll.append(table);
  panel.append(bar, warning, scroll);
  root.replaceChildren(panel);
  let bits = [],
    items = [],
    rows = knowledgeRows(bits, items, referenceOnly),
    pending = referenceOnly ? 1 : 2;
  function render() {
    const words = search.value
      .toLowerCase()
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    const matches = rows.filter((row) =>
      words.every((word) => row.text.includes(word)),
    );
    count.textContent =
      matches.length +
      (matches.length === 1 ? " entry" : " entries") +
      (pending ? " · Loading…" : "");
    body.replaceChildren();
    function append(index) {
      for (const row of matches.slice(index, index + 100)) {
        const tr = body.insertRow();
        tr.insertCell().append(link(row.title, row.href));
        tr.insertCell().textContent = row.type;
        const related = tr.insertCell();
        if (!row.parts?.length) related.textContent = "—";
        else
          for (const part of row.parts) {
            if (related.childNodes.length) related.append(", ");
            const anchor = link(part.number, part.href);
            if (part.name) anchor.title = part.name;
            related.append(anchor);
          }
        if (!referenceOnly)
          tr.insertCell().textContent = row.updated
            ? date.format(new Date(row.updated))
            : "—";
      }
      if (index + 100 < matches.length) {
        const next = body.insertRow(),
          cell = next.insertCell();
        cell.colSpan = head.cells.length;
        cell.append(
          window.BSUI.button("Show more", () => {
            next.remove();
            append(index + 100);
            body.rows[index + 100].querySelector("a").focus();
          }),
        );
      }
    }
    if (matches.length) append(0);
    else {
      const empty = body.insertRow().insertCell();
      empty.colSpan = head.cells.length;
      empty.textContent = pending ? "Loading…" : "No matching entries.";
    }
  }
  search.oninput = () => {
    const url = new URL(location.href);
    if (search.value) url.searchParams.set("q", search.value);
    else url.searchParams.delete("q");
    history.replaceState(null, "", url);
    render();
  };
  async function load(path, key, name) {
    try {
      const result = await requestResult(
        path,
        { cache: "no-store" },
        { valid: (data) => Array.isArray(data?.[key]) },
      );
      if (key === "bits") bits = result.bits;
      else items = result.items;
      rows = knowledgeRows(bits, items, referenceOnly);
    } catch {
      const line = el("div", "Could not load " + name + ". ");
      line.setAttribute("role", "alert");
      line.append(
        window.BSUI.button(
          "Retry",
          () => {
            line.remove();
            pending++;
            render();
            void load(path, key, name);
          },
          { small: true },
        ),
      );
      warning.append(line);
    } finally {
      pending--;
      render();
    }
  }
  render();
  if (!referenceOnly) void load("/api/lessons-learned", "bits", "lessons");
  void load(
    "/api/project-engine/library",
    "items",
    "documents and catalog products",
  );
  return search;
}
