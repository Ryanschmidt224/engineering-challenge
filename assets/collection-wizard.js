import { node } from "./workshop-ui.js";
import { action } from "./prototype-queue.js";
import { itemIcon } from "./item-icon.js";
import { revisionLetter } from "./project-presentation.js";
import { numberFields } from "./collection-numbers.js";

function titleField(label, value, limit) {
  const row = node("label", label, "cw-field");
  const input = node("input", "", "ui-control");
  input.value = value;
  input.maxLength = limit;
  input.autocomplete = "off";
  row.append(input);
  return { row, input };
}
function optionalParts({ linked, batch, library, go }) {
  const area = node("div", "", "cw-section");
  const header = node("div", "", "cw-between");
  const details = node("div");
  const choose = action("Add existing parts", open);
  choose.prepend(itemIcon("add"));
  const update = () => {
    const counts = [];
    const n = batch ? batch.numbers.length - batch.assemblyCount : 0,
      a = batch?.assemblyCount || 0;
    if (n) counts.push(n + (n === 1 ? " part" : " parts"));
    if (a) counts.push(a + (a === 1 ? " assembly" : " assemblies"));
    details.replaceChildren();
    if (linked.size) {
      details.append(
        node(
          "strong",
          linked.size +
            (linked.size === 1
              ? " existing part selected"
              : " existing parts selected"),
        ),
        node(
          "small",
          "Linked parts keep their numbers and revisions.",
          "cw-muted",
        ),
      );
      choose.textContent = "Edit selection";
    } else {
      if (counts.length)
        details.append(node("strong", counts.join(" and ") + " reserved"));
      details.append(
        node(
          "small",
          counts.length
            ? "Adding existing parts is optional."
            : "You can start with an empty collection.",
          "cw-muted",
        ),
      );
      choose.replaceChildren(itemIcon("add"), "Add existing parts");
    }
    header.replaceChildren(details, choose);
    area.replaceChildren(header);
  };
  async function open() {
    // The library is optional. A slow or unavailable listing must never block
    // creation of an empty collection or one consisting only of new numbers.
    const close = action("Hide list", () => {
      update();
      choose.focus();
    });
    close.classList.add("ui-button--quiet");
    header.replaceChildren(
      node(
        "span",
        "Select existing parts or assemblies to add to this collection.",
      ),
      close,
    );
    const status = node("p", "Loading parts…", "cw-muted");
    area.append(status);
    let candidates;
    try {
      candidates = await library();
    } catch (e) {
      status.textContent = e.message;
      return;
    }
    if (!status.isConnected) return;
    status.remove();
    const search = node("input", "", "ui-control");
    search.type = "search";
    search.placeholder = "Search existing parts";
    search.setAttribute("aria-label", search.placeholder);
    const toolbar = node("div", "", "cw-bar"),
      rows = node("div", "", "cw-links");
    const head = node("div", "", "cw-part");
    head.append(
      node("span"),
      node("span", "Part number"),
      node("span", "Name"),
      node("span", "Rev"),
    );
    const summary = node("div", "", "cw-between");
    const tally = node("strong");
    tally.setAttribute("role", "status");
    let selected = false;
    const show = (value) => {
      selected = value;
      search.value = "";
      paint();
    };
    const all = action("All", () => show(false)),
      chosen = action("Selected", () => show(true));
    const clear = action("Clear selection", () => {
      linked.clear();
      show(false);
    });
    clear.classList.add("ui-button--quiet");
    const count = () => {
      tally.textContent = linked.size + " selected";
      clear.disabled = !linked.size;
    };
    function paint(limit = 100) {
      all.setAttribute("aria-pressed", String(!selected));
      chosen.setAttribute("aria-pressed", String(selected));
      rows.replaceChildren(head);
      const text = search.value.trim().toLowerCase();
      const matches = candidates.filter(
        (p) =>
          p.partId &&
          !p.archived &&
          (!selected || linked.has(p.partId)) &&
          [
            p.part_number,
            p.name,
            p.short_name,
            p.is_assembly ? "assembly" : "part",
            p.manufacturer,
            p.mpn,
          ]
            .join(" ")
            .toLowerCase()
            .includes(text),
      );
      for (const p of matches.slice(0, limit)) {
        const label = node("label", "", "cw-part");
        const box = node("input");
        box.type = "checkbox";
        box.checked = linked.has(p.partId);
        box.onchange = () => {
          if (box.checked) linked.add(p.partId);
          else linked.delete(p.partId);
          if (selected) paint(limit);
          else count();
        };
        label.append(
          box,
          node("strong", p.part_number),
          node("span", p.name),
          node("span", revisionLetter(p.revision_level || 1)),
        );
        rows.append(label);
      }
      if (matches.length > limit)
        rows.append(action("Show more", () => paint(limit + 100)));
      if (!matches.length)
        rows.append(
          node(
            "p",
            selected && !linked.size
              ? "No parts selected."
              : "No matching parts.",
            "cw-muted",
          ),
        );
      count();
    }
    search.oninput = () => paint();
    toolbar.append(search, all, chosen);
    summary.append(tally, clear);
    area.append(
      toolbar,
      rows,
      summary,
      node(
        "small",
        "Linked parts keep their original numbers and revisions.",
        "cw-muted",
      ),
    );
    paint();
    search.focus();
  }
  update();
  go(area);
}

export function newCollection({
  development = false,
  standard,
  data,
  change,
  library,
  owners = [],
  ownerId = "",
  code = "",
  onCad,
  onPin,
  onDone,
  more = null,
}) {
  const dialog = node("dialog", "", "dev-dialog cw-dialog");
  const heading = node("h2", more ? "Reserve more parts" : "New collection");
  const header = node("div", "", "cw-between");
  const cancel = action("Cancel", () => dialog.close());
  cancel.classList.add("ui-button--quiet");
  const close = action("×", () => dialog.close());
  close.classList.add("ui-button--quiet");
  close.setAttribute("aria-label", "Close");
  header.append(heading, close);
  const steps = node("div", "", "cw-steps");
  const content = node("section"),
    error = node("div"),
    footer = node("div", "", "cw-footer");
  error.setAttribute("role", "alert");
  dialog.setAttribute("aria-label", heading.textContent);
  dialog.append(header, steps, content, error, footer);
  document.body.append(dialog);
  dialog.onclose = () => dialog.remove();
  let dev = development,
    step = more ? "reserve" : "details",
    busy = false;
  const name = titleField("Collection name", more?.name || "", 72);
  const number = titleField("Collection number", more?.number || code, 16);
  number.input.placeholder = "Optional";
  const owner = node("label", "Owner", "cw-field");
  const person = node("select", "", "ui-control");
  owner.append(person);
  const pin = node("label", "", "cw-check");
  const checked = node("input");
  checked.type = "checkbox";
  checked.checked = true;
  pin.append(checked, "Pin for me");
  const selections = [new Set(), new Set()];
  const reserve = data?.edit ? numberFields(data, more, error) : null;
  const parts = () => selections[Number(dev)];
  let batch;
  const sequence = () =>
    more
      ? ["reserve"]
      : dev
        ? ["details", "reserve", "existing"]
        : ["details", "existing"];
  function details() {
    const modes = node("div", "", "cw-field");
    const choices = node("div", "", "cw-bar");
    for (const [label, type] of [
      ["Standard", false],
      ["Development", true],
    ]) {
      const b = action(label, () => {
        dev = type;
        draw();
      });
      b.setAttribute("aria-pressed", String(dev === type));
      b.prepend(itemIcon(type ? "development" : "folder"));
      choices.append(b);
    }
    modes.append(node("span", "Collection type"), choices);
    if (standard && reserve) content.append(modes);
    const before =
      person.value ||
      (!person.options.length && (ownerId || data?.person)) ||
      "";
    person.replaceChildren(new Option("Unassigned", ""));
    const people = dev ? (data.team === false ? [] : data.people) : owners;
    if (people)
      for (const p of people.values())
        if (!p.archived) person.add(new Option(p.name, p.id));
    person.value = before;
    if (!person.value) person.value = "";
    content.append(name.row, number.row);
    if (person.options.length > 1) content.append(owner);
    if (!dev || onPin) content.append(pin);
    content.append(
      node(
        "small",
        dev
          ? "Reserve numbers for new parts and assemblies. Adding existing parts is optional."
          : "You can add existing parts or start with an empty collection.",
        "cw-muted",
      ),
    );
  }
  function draw() {
    error.textContent = "";
    steps.replaceChildren();
    const sequenceNow = sequence();
    const index = sequenceNow.indexOf(step);
    dialog.classList.toggle("parts-development", dev);
    heading.replaceChildren(
      itemIcon(dev ? "development" : "folder"),
      more ? "Reserve more parts" : "New collection",
    );
    steps.hidden = !!more;
    sequenceNow.forEach((key, i) => {
      const label = node(
        "span",
        {
          details: "Details",
          reserve: "Reserve numbers",
          existing: "Existing parts",
        }[key],
      );
      label.prepend(node("b", i < index ? "✓" : String(i + 1)));
      if (i === index) label.setAttribute("aria-current", "step");
      if (i < index) label.classList.add("cw-past");
      steps.append(label);
    });
    content.replaceChildren();
    if (step !== "details") {
      const info = node("div", "", "cw-between");
      info.append(
        node("strong", name.input.value.trim()),
        node(
          "small",
          [
            number.input.value.trim(),
            person.value && person.selectedOptions[0]?.textContent,
          ]
            .filter(Boolean)
            .join(" · "),
          "cw-muted",
        ),
      );
      content.append(info);
    }
    if (step === "details") details();
    else if (step === "reserve") reserve.show(content);
    else
      optionalParts({
        linked: parts(),
        batch: dev ? batch : null,
        library: () => library(dev),
        go: (area) => content.append(area),
      });
    footer.replaceChildren(cancel);
    if (index > 0)
      footer.append(
        action("Back", () => {
          step = sequenceNow[index - 1];
          draw();
        }),
      );
    const primary = action(
      more
        ? "Reserve numbers"
        : step === "existing"
          ? "Create collection"
          : "Next",
      advance,
    );
    primary.classList.add("ui-button--primary");
    footer.append(primary);
    content.scrollTop = 0;
  }
  async function advance() {
    if (busy) return;
    busy = true;
    header.inert = content.inert = footer.inert = true;
    error.textContent = "";
    try {
      const common = {
        name: name.input.value.trim(),
        number: number.input.value.trim().toUpperCase(),
        ...(person.value && { ownerId: person.value }),
      };
      if (step === "details") {
        if (!common.name) throw Error("Enter a collection name.");
        if (common.number && !/^[A-Z0-9][A-Z0-9._-]{0,15}$/.test(common.number))
          throw Error("Enter a valid collection number.");
        number.input.value = common.number;
        step = dev ? "reserve" : "existing";
        draw();
        return;
      }
      if (step === "reserve") {
        await reserve.review();
        batch = reserve.batch();
        if (!more) {
          step = "existing";
          draw();
          return;
        }
      }
      const partIds = [...parts()];
      if (!dev) {
        await standard({ ...common, pin: checked.checked, partIds });
        dialog.close();
        return;
      }
      if (batch.numbers.length + partIds.length > 500)
        throw Error("Choose up to 500 new and existing parts and assemblies.");
      const saved = await change({
        ...batch,
        ...(more
          ? { action: "reserve", space: more.id }
          : { action: "collection", space: "", ...common, refs: partIds }),
      });
      // The save is committed. Close before launching CAD or pinning so a failed
      // desktop handoff cannot lead to submitting the same collection twice.
      dialog.close();
      const space = more
        ? saved.spaces.find((s) => s.id === more.id)
        : saved.spaces[0];
      const requested = new Set(batch.numbers.filter((_, i) => batch.cad[i]));
      const items = space.items.filter(
        (p) => !p.ref && requested.has(p.details?.part_number),
      );
      if (items.length) await onCad?.(saved, items);
      if (!more) {
        if (checked.checked) await onPin?.(space.id);
        await onDone?.(space);
      }
    } catch (e) {
      error.textContent = e.message;
      if (!dialog.open)
        document.getElementById("parts-warning").textContent =
          "Collection saved. " + e.message;
    } finally {
      busy = false;
      header.inert = content.inert = footer.inert = false;
    }
  }
  dialog.oncancel = (e) => {
    if (busy) e.preventDefault();
  };
  draw();
  dialog.showModal();
  if (!more) name.input.focus();
}
