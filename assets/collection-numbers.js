import { node } from "./workshop-ui.js";
import { itemIcon } from "./item-icon.js";
import { save } from "./prototype-queue.js";
import {
  filename,
  pasteNames,
  reservationPrefix,
} from "./development-wizard.js";

function field(label, value, max) {
  const row = node("label", "", "cw-field");
  const control = node("input", "", "ui-control");
  const summary = node("span", "", "cw-muted");
  control.type = max ? "number" : "text";
  control.value = value;
  control.setAttribute("aria-label", label);
  if (max) {
    control.min = 0;
    control.max = max;
    control.step = 1;
  } else control.maxLength = 6;
  row.append(node("span", label), control, summary);
  return { row, control, summary };
}
function showRange(numbers) {
  if (!numbers.length) return "—";
  if (numbers.length === 1) return numbers[0];
  const n = (code) => Number(code.match(/\d+$/)?.[0]);
  // A range must not imply that we are handing out numbers already in use.
  if (n(numbers.at(-1)) - n(numbers[0]) !== numbers.length - 1)
    return numbers.length <= 3
      ? numbers.join(", ")
      : numbers.slice(0, 2).join(", ") + " … " + numbers.at(-1);
  return numbers[0] + " – " + numbers.at(-1);
}
// Suggest the first unused series without reserving it just by opening the wizard.
// Old revisions and releases still own their numbers if a prefix was changed.
export function nextDevelopmentPrefix(spaces) {
  const used = new Set();
  function remember(value) {
    const prefix = value?.match(/^DEV[A-Z]{2,3}(?=$|[ 0-9-])/i)?.[0];
    if (prefix) used.add(prefix.toUpperCase());
  }
  for (const space of spaces) {
    remember(space.prefix);
    for (const part of space.items) remember(part.details?.part_number);
    for (const number of space.held || []) remember(number);
    for (const release of space.releases)
      for (const part of release.parts) remember(part.number);
  }
  // AA through ZZ, then AAA through ZZZ within the six-letter limit.
  for (let i = 27; i <= 18278; i++) {
    let suffix = "";
    for (let n = i; n; n = Math.floor((n - 1) / 26))
      suffix = String.fromCharCode(65 + ((n - 1) % 26)) + suffix;
    if (!used.has("DEV" + suffix)) return "Dev" + suffix;
  }
  return "";
}
export function numberFields(data, more, alert) {
  const prefix = field(
    "Prefix",
    more?.prefix ||
      more?.items[0]?.details?.part_number?.match(/^[a-z]+/i)?.[0] ||
      (more
        ? "IT"
        : nextDevelopmentPrefix([
            ...data.spaces,
            {
              items: [],
              releases: [],
              held: [
                ...(data.retired || []),
                ...(data.archives || []).flatMap((a) => a.numbers),
              ].map((r) => r.number),
            },
          ])),
  );
  const capacity = 500 - (more?.items.filter((p) => !p.root).length || 0);
  const parts = field("Parts to reserve", Math.min(capacity, 3), 500);
  const assemblies = field("Assemblies to reserve", 0, 99);
  const area = node("div", "", "cw-section");
  const table = node("div", "", "cw-reservations");
  const cad = node("div", "", "cw-cad");
  const master = node("input");
  master.type = "checkbox";
  const label = node("label", "", "cw-check");
  label.append(master, "Automatically create SOLIDWORKS files");
  const expand = node("details");
  const summary = node("summary");
  const list = node("div", "", "cw-files");
  expand.append(summary, list);
  const guide = node("small", "Requires Windows and SOLIDWORKS. ", "cw-muted");
  const link = node("a", "Download BuildingSchmidt CAD");
  link.href = "/assets/BuildingSchmidt-CAD.ps1";
  link.download = "BuildingSchmidt-CAD.ps1";
  guide.append(
    link,
    " once. Run it with Windows PowerShell and choose the downloaded job.",
  );
  cad.append(label, guide, expand);
  area.append(
    prefix.row,
    parts.row,
    assemblies.row,
    node(
      "small",
      "Assemblies start at 001 and parts at 100. Used numbers are skipped.",
      "cw-muted",
    ),
    table,
    node(
      "small",
      "Each reservation starts at X1. Names are optional.",
      "cw-muted",
    ),
    cad,
  );
  // A typed slot retains its name and CAD choice when changing the prefix or
  // inserting an assembly before the parts. Never bind edits to display order.
  const slots = { parts: [], assemblies: [] };
  let rows = [],
    timer,
    serial = 0,
    previewKey = "",
    ready = false;
  function options() {
    const code = reservationPrefix(prefix.control.value);
    const count = parts.control.valueAsNumber,
      assemblyCount = assemblies.control.valueAsNumber;
    if (![count, assemblyCount].every((x) => Number.isInteger(x) && x >= 0))
      throw Error("Enter a whole number for both quantities.");
    if (assemblyCount > 99)
      throw Error("There are 99 assembly numbers per prefix.");
    if (count + assemblyCount > capacity)
      throw Error(
        "This collection has room for " + capacity + " more reservations.",
      );
    if (!count && !assemblyCount && more)
      throw Error("Choose at least one part or assembly.");
    if ((count || assemblyCount) && !/^[A-Z]{1,6}$/i.test(code))
      throw Error("Use one to six letters for the prefix.");
    return { prefix: code, count: count + assemblyCount, assemblyCount };
  }
  function updateCad() {
    let named = 0,
      chosen = 0;
    for (const row of rows) {
      const file = filename({
        details: { part_number: row.number },
        name: row.state.name.trim(),
        assembly: row.assembly,
      });
      row.file.textContent = file;
      const active = file !== "Waiting for a name";
      row.select.hidden = !active;
      row.select.checked = active && (row.state.cad ?? master.checked);
      row.select.disabled = !active;
      if (active) named++;
      if (row.select.checked) chosen++;
    }
    master.indeterminate = chosen > 0 && chosen < named;
    summary.textContent =
      "File preview · " +
      (named ? chosen + " of " + named + " selected" : "Waiting for names");
  }
  master.onchange = () => {
    for (const row of [...slots.parts, ...slots.assemblies]) delete row.cad;
    expand.open = master.checked;
    updateCad();
    if (expand.open) expand.scrollIntoView({ block: "nearest" });
  };
  function render(numbers, assemblyCount) {
    parts.summary.textContent = showRange(numbers.slice(assemblyCount));
    assemblies.summary.textContent = showRange(numbers.slice(0, assemblyCount));
    cad.hidden = !numbers.length;
    const inputs = [];
    table.replaceChildren();
    list.replaceChildren();
    if (!numbers.length) {
      rows = [];
      table.append(node("p", "No new numbers reserved.", "cw-muted"));
      return;
    }
    const head = node("div", "", "cw-resrow");
    head.append(
      node("span", "Part number"),
      node("span", "Type"),
      node("span", "Name (optional)"),
    );
    table.append(head);
    rows = numbers.map((number, i) => {
      const assembly = i < assemblyCount;
      const state = assembly
        ? (slots.assemblies[i] ??= { name: "" })
        : (slots.parts[i - assemblyCount] ??= { name: "" });
      const holder = node("label", "", "cw-resrow");
      const kind = node("span", assembly ? "Assembly" : "Part");
      kind.prepend(itemIcon(assembly ? "assembly" : "part"));
      const input = node("input", "", "ui-control");
      input.setAttribute("aria-label", "Name " + number);
      input.value = state.name;
      input.maxLength = 100;
      input.placeholder = "Name later";
      input.oninput = () => {
        state.name = input.value;
        updateCad();
      };
      inputs.push(input);
      pasteNames(inputs, i, alert);
      holder.append(node("strong", number + "-Dev"), kind, input);
      table.append(holder);
      const item = node("label", "", "cw-check");
      const file = node("span"),
        select = node("input");
      select.type = "checkbox";
      select.onchange = () => {
        state.cad = select.checked;
        if (!rows.some((r) => r.select.checked)) master.checked = false;
        updateCad();
      };
      item.append(select, file);
      list.append(item);
      return { number, assembly, state, file, select };
    });
    updateCad();
  }
  async function preview() {
    const token = ++serial;
    clearTimeout(timer);
    try {
      const settings = options();
      const key = JSON.stringify(settings);
      if (ready && previewKey === key) return;
      const result = settings.count
        ? await save(data, more, { action: "preview", ...settings })
        : { numbers: [] };
      if (token !== serial || !area.isConnected) return;
      render(result.numbers, settings.assemblyCount);
      previewKey = key;
      ready = true;
    } catch (error) {
      if (token !== serial || !area.isConnected) return;
      table.replaceChildren(node("p", error.message, "cw-muted"));
      throw error;
    }
  }
  function schedule() {
    serial++;
    clearTimeout(timer);
    ready = false;
    alert.textContent = "";
    parts.summary.textContent = assemblies.summary.textContent = "";
    cad.hidden = true;
    table.replaceChildren(node("p", "Checking available numbers…", "cw-muted"));
    timer = setTimeout(() => {
      if (area.isConnected) preview().catch(() => {});
    }, 180);
  }
  for (const field of [prefix, parts, assemblies])
    field.control.oninput = schedule;
  return {
    show(container) {
      container.append(area);
      if (!ready) schedule();
    },
    async review() {
      await preview();
      if (!ready) throw Error("Check the available numbers before continuing.");
    },
    batch() {
      const { prefix, assemblyCount } = options();
      return {
        prefix,
        assemblyCount,
        numbers: rows.map((r) => r.number),
        names: rows.map((r) => r.state.name.trim()),
        cad: rows.map((r) => r.select.checked),
      };
    },
  };
}
