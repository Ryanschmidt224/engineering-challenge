import { node } from "./workshop-ui.js";
import { action, draftLabel, save } from "./prototype-queue.js";

export const line = (...children) => {
  const row = node("div", "", "dev-row");
  row.append(...children);
  return row;
};
export const select = (label, options, value, change) => {
  const input = node("select", "", "ui-control");
  input.setAttribute("aria-label", label);
  for (const [key, title] of options) input.add(new Option(title, key));
  input.value = value;
  input.onchange = () => change(input.value);
  return input;
};
function field(label, value = "", type = "text", max = 100) {
  const group = node("label", label);
  const el = node(type === "textarea" ? "textarea" : "input", "", "ui-control");
  if (type !== "textarea") el.type = type;
  el.value = value;
  el.maxLength = max;
  group.append(el);
  return { group, el };
}
export function filename(p) {
  if (p.ref) return "Existing reference";
  if (!p.name) return "Waiting for a name";
  if (!p.details) return "Number not yet assigned";
  const safe = p.name
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
    .replace(/[ .]+$/, "");
  return p.details.part_number + "-Dev - " + safe + ".SLDPRT";
}
export function table(labels) {
  const area = node("div", "", "dw-scroll");
  const grid = node("table", "", "dw-table");
  const head = grid.createTHead().insertRow();
  for (const label of labels) head.append(node("th", label));
  const body = grid.createTBody();
  area.append(grid);
  return {
    area,
    add(...values) {
      const row = body.insertRow();
      for (const v of values) row.insertCell().append(v ?? "");
      return row;
    },
  };
}
// Keep drafts inside this dialog. Cancel, Back and failed validation must not
// consume part numbers, alter live orders or start a development revision.
function wizard(title, steps, paint) {
  const box = node("dialog", "", "dev-dialog dw-dialog"),
    header = node("div", "", "dw-title"),
    content = node("section"),
    alert = node("div"),
    footer = line();
  const id = "wizard-" + crypto.randomUUID();
  const heading = node("h2", title);
  heading.id = id;
  box.setAttribute("aria-labelledby", id);
  alert.setAttribute("role", "alert");
  box.append(header, content, alert, footer);
  document.body.append(box);
  box.onclose = () => box.remove();
  let step = 0,
    busy = false;
  box.oncancel = (e) => {
    if (busy) e.preventDefault();
  };
  const cancel = action("Cancel", () => box.close());
  async function run(fn) {
    if (busy) return;
    busy = true;
    footer.inert = true;
    content.inert = true;
    alert.textContent = "";
    try {
      await fn();
    } catch (e) {
      alert.textContent = e.message;
    } finally {
      busy = false;
      footer.inert = false;
      content.inert = false;
    }
  }
  function draw(at = step) {
    step = at;
    header.replaceChildren(heading);
    if (steps.length > 1)
      header.append(
        node(
          "span",
          "Step " + (step + 1) + " of " + steps.length + " · " + steps[step],
          "dev-tag",
        ),
      );
    content.replaceChildren();
    alert.textContent = "";
    footer.replaceChildren(cancel);
    if (step) footer.append(action("Back", () => draw(step - 1)));
    const go = (label, fn) => {
      const button = action(label, () => run(fn));
      button.classList.add("ui-button--primary");
      footer.append(button);
    };
    paint({ step, content, draw, go, close: () => box.close(), alert });
    content.scrollTop = 0;
  }
  draw();
  box.showModal();
}
const check = (ok, msg) => {
  if (!ok) throw Error(msg);
};
export function reserveDialog(data, w, change) {
  const more = !!w;
  const name = field("Development name", w?.name),
    prefix = field(
      "Part prefix",
      w?.prefix ||
        w?.items[0]?.details?.part_number.match(/^[a-z]+/i)?.[0] ||
        "IT",
      "text",
      6,
    ),
    count = field("Parts to reserve", "5", "number");
  count.el.min = 1;
  count.el.max = 500;
  name.el.readOnly = more;
  let numbers = [],
    names = [];
  wizard(
    more ? "Reserve more parts" : "New development collection",
    ["Reserve numbers", "Name parts (optional)"],
    ({ step, content, go, draw, close, alert }) => {
      const series = () => prefix.el.value.trim().toUpperCase();
      if (!step) {
        const example = node("div", "", "dw-preview");
        let ticket = 0;
        async function update() {
          const serial = ++ticket;
          const qty = Number(count.el.value);
          check(
            name.el.value.trim() || !name.el.value,
            "Enter a development name.",
          );
          check(
            /^[A-Z]{1,6}$/.test(series()),
            "Use one to six letters for the part prefix.",
          );
          check(
            Number.isInteger(qty) && qty >= 1 && qty <= 500,
            "Reserve between 1 and 500 parts.",
          );
          const result = await save(data, w, {
            action: "preview",
            prefix: series(),
            count: qty,
          });
          if (serial !== ticket || !example.parentNode) return;
          numbers = result.numbers;
          example.textContent =
            numbers[0] +
            "-Dev" +
            (qty > 1 ? " through " + numbers.at(-1) + "-Dev" : "") +
            " · " +
            qty +
            " at X1 · Available numbers only";
        }
        let timer;
        function schedule() {
          ticket++;
          clearTimeout(timer);
          example.textContent = "Checking available numbers…";
          timer = setTimeout(() => {
            if (example.isConnected)
              update().catch((e) => {
                example.textContent = e.message;
              });
          }, 250);
        }
        prefix.el.oninput = count.el.oninput = schedule;
        const picks = [5, 10, 20].map((q) =>
          action(String(q), () => {
            count.el.value = q;
            schedule();
          }),
        );
        content.append(
          name.group,
          line(prefix.group, count.group, ...picks),
          example,
          node(
            "p",
            "You can leave names blank. Numbers are reserved only when you confirm.",
            "muted",
          ),
        );
        schedule();
        go("Next", async () => {
          check(name.el.value.trim(), "Enter a development name.");
          clearTimeout(timer);
          await update();
          draw(1);
        });
      } else {
        const grid = table([
          "Part number",
          "Name (optional)",
          "SolidWorks preview",
        ]);
        const inputs = [];
        const summary = node("strong");
        const refresh = () => {
          summary.textContent =
            numbers.length +
            " parts · " +
            inputs.filter((i) => i.value.trim()).length +
            " named";
        };
        numbers.forEach((number, i) => {
          const entry = field("", names[i] || "").el;
          entry.setAttribute("aria-label", "Name " + number);
          entry.placeholder = "Reserved";
          const file = node("span", "", "muted");
          function update() {
            names[i] = entry.value;
            file.textContent = filename({
              name: entry.value.trim(),
              details: { part_number: number },
            });
            refresh();
          }
          inputs.push(entry);
          entry.oninput = update;
          pasteNames(inputs, i, alert);
          grid.add(number + "-Dev · X1", entry, file);
          update();
        });
        content.append(
          summary,
          node(
            "p",
            "Paste a column from Excel into any name. File names are a preview only; no CAD files are created.",
            "muted",
          ),
          grid.area,
        );
        go(more ? "Reserve numbers" : "Create collection", async () => {
          await change({
            action: more ? "reserve" : "collection",
            name: name.el.value.trim(),
            space: w?.id || "",
            prefix: series(),
            numbers,
            names: numbers.map((_, i) => names[i].trim()),
          });
          close();
        });
      }
    },
  );
}
export function restartDialog(data, w, from, change) {
  const dev = w.dev || 1,
    history = w.history || [];
  const sources = [w, ...history.slice().reverse()];
  const notes = {},
    jobs = {},
    concept = field("New approach");
  let base = from || w,
    mode = base === w ? "all" : "old",
    rows = [],
    numbers = [];
  const choices = [
    ["reuse", "Reuse as-is"],
    ["revise", "Revise when changed"],
    ["copy", "Copy as new part"],
    ["omit", "Leave behind"],
  ];
  const prefix = field(
    "Prefix for copies",
    w.prefix || w.items[0]?.details?.part_number.match(/^[A-Z]+/)?.[0] || "IT",
    "text",
    6,
  );
  function prepare() {
    const seen = new Map();
    for (const v of [base, ...sources, { items: w.earlier || [] }])
      for (const p of v.items) {
        if (p.root || seen.has(p.id)) continue;
        const versions = new Map();
        for (const x of [
          ...sources.flatMap((s) => s.items),
          ...(w.earlier || []),
        ])
          if (
            x.id === p.id &&
            x.details?.part_number === p.details?.part_number
          )
            versions.set(x.version, x);
        seen.set(p.id, {
          p,
          versions,
          qty: p.qty,
          action:
            v === base && !["empty", "selected"].includes(mode)
              ? "reuse"
              : "omit",
        });
      }
    rows = [...seen.values()];
  }
  const included = () => rows.filter((r) => r.action !== "omit");
  const copies = () => rows.filter((r) => r.action === "copy");
  const next = "Dev " + (dev + 1);
  const remember = (row) => {
    row.el.oninput = () => (notes[row.key] = row.el.value);
    return row.group;
  };
  wizard(
    "New development revision",
    ["Close out", "Starting point", "Parts", "Review"],
    ({ step, content, go, draw, close }) => {
      if (step === 0) {
        content.append(
          node("strong", "What did you learn from Dev " + dev + "?"),
        );
        const fields = node("div", "", "dw-fields");
        for (const [key, label] of [
          ["reason", "Why start over?"],
          ["worked", "What worked?"],
          ["failed", "What failed?"],
          ["test", "Test results"],
          ["links", "Photo or report links"],
        ]) {
          fields.append(
            remember({
              key,
              ...field(
                label,
                notes[key] || "",
                key === "test" ? "textarea" : "text",
                1200,
              ),
            }),
          );
        }
        content.append(fields);
        for (const j of w.jobs.filter(
          (j) => (j.dev || 1) === dev && j.status !== "Completed",
        ))
          content.append(
            line(
              node("strong", j.id + " · " + j.operation),
              select(
                "Disposition " + j.id,
                [
                  ["Review", "Flag for review"],
                  ["Stop", "Stop · put on hold"],
                  ["Continue", "Continue on Dev " + dev],
                ],
                (jobs[j.id] ??= "Review"),
                (v) => (jobs[j.id] = v),
              ),
            ),
          );
        go("Next", () => draw(1));
      } else if (step === 1) {
        content.append(
          concept.group,
          node("strong", "Choose a starting point"),
        );
        const options = [
          ["all", "Carry everything forward"],
          ["selected", "Reuse selected parts"],
          ["empty", "Start empty"],
          ...(history.length
            ? [["old", "Start from an earlier development revision"]]
            : []),
        ];
        const prior = select(
          "Starting revision",
          sources
            .slice(1)
            .map((h) => [
              h.dev,
              "Dev " + h.dev + " · " + (h.concept || w.name),
            ]),
          base === w ? sources[1]?.dev : base.dev,
          (v) => (base = history.find((h) => h.dev === Number(v))),
        );
        prior.hidden = mode !== "old";
        content.append(
          select("Starting point", options, mode, (v) => {
            mode = v;
            prior.hidden = mode !== "old";
            base = prior.hidden
              ? w
              : history.find((h) => h.dev === Number(prior.value));
          }),
          prior,
          node(
            "p",
            "The previous attempt will stay available. No parts or orders will be deleted.",
            "muted",
          ),
        );
        go("Next", () => {
          prepare();
          draw(mode === "empty" ? 3 : 2);
        });
      } else if (step === 2) {
        const grid = table(["Part", "Revision", "Action", "Qty", "Copy name"]);
        const tally = node("strong");
        const refresh = () => {
          tally.textContent =
            included().length +
            " included · " +
            copies().length +
            " new numbers";
          prefix.group.hidden = !copies().length;
        };
        for (const r of rows) {
          const number = r.p.details?.part_number || r.p.id;
          const name = field("", r.copyName ?? r.p.name).el,
            qty = field("", r.qty, "number").el;
          name.setAttribute("aria-label", "Copy name " + number);
          qty.setAttribute("aria-label", "Quantity " + number);
          qty.oninput = () => (r.qty = Number(qty.value));
          name.oninput = () => (r.copyName = name.value);
          const disposition = select(
            "Action " + number,
            r.p.ref
              ? choices.filter(([v]) => ["reuse", "omit"].includes(v))
              : choices,
            r.action,
            (v) => {
              r.action = v;
              refreshRow();
            },
          );
          function refreshRow() {
            name.hidden = r.action !== "copy";
            qty.disabled = r.action === "omit";
            refresh();
          }
          const versions = [...r.versions.values()].sort(
            (a, b) => b.devRevision - a.devRevision,
          );
          const revision = select(
            "Revision " + number,
            versions.map((p) => [
              p.version,
              p.ref
                ? "Released"
                : "X" + p.devRevision + " · " + (p.name || "Reserved"),
            ]),
            r.p.version,
            (v) => {
              r.p = r.versions.get(v);
              name.value = r.p.name;
              delete r.copyName;
            },
          );
          grid.add(number, revision, disposition, qty, name);
          refreshRow();
        }
        refresh();
        content.append(line(tally, prefix.group), grid.area);
        go("Next", async () => {
          check(
            included().every(
              (r) => Number.isInteger(r.qty) && r.qty > 0 && r.qty < 10000,
            ),
            "Use whole quantities from 1 to 9999.",
          );
          numbers = copies().length
            ? (
                await save(data, w, {
                  action: "preview",
                  prefix: prefix.el.value.trim().toUpperCase(),
                  count: copies().length,
                })
              ).numbers
            : [];
          draw(3);
        });
      } else {
        const grid = table(["Source", "Decision", next, "Qty"]);
        let copy = 0;
        for (const r of included())
          grid.add(
            draftLabel(r.p) + " · " + r.p.name,
            choices.find(([a]) => a === r.action)[1],
            r.action === "copy"
              ? numbers[copy++] + "-Dev · X1 · " + (r.copyName ?? r.p.name)
              : draftLabel(r.p),
            String(r.qty),
          );
        content.append(
          node(
            "strong",
            next +
              " · " +
              (concept.el.value.trim() || "New approach") +
              " · " +
              included().length +
              " parts",
          ),
          grid.area,
          node(
            "p",
            "Left behind: " +
              (rows
                .filter((r) => r.action === "omit")
                .map((r) => r.p.details?.part_number || r.p.name)
                .join(", ") || "None"),
          ),
          node(
            "p",
            "Dev " +
              dev +
              " becomes read-only. Its part versions and prototype records will remain available.",
          ),
        );
        for (const [id, decision] of Object.entries(jobs))
          content.append(node("span", id + " · " + decision));
        go("Scrap Dev " + dev + " & start " + next, async () => {
          await change({
            action: "restart",
            notes,
            jobs,
            concept: concept.el.value.trim(),
            numbers,
            prefix: prefix.el.value.trim().toUpperCase(),
            rows: included().map((r) => ({
              version: r.p.version,
              action: r.action,
              qty: r.qty,
              ...(r.action === "copy" ? { name: r.copyName ?? r.p.name } : {}),
            })),
          });
          close();
        });
      }
    },
  );
}
export function releaseDialog(parts, run) {
  wizard("Release selected parts", ["Release"], ({ content, go, close }) => {
    content.append(
      node(
        "p",
        "Only checked parts enter production at Rev A. Other parts stay in Development.",
      ),
    );
    const picks = parts.map((p) => {
      const row = node(
        "label",
        draftLabel(p) + " → " + p.details.part_number + " A · " + p.name,
      );
      const el = node("input");
      el.type = "checkbox";
      row.prepend(el);
      row.className = "dw-check";
      content.append(row);
      return el;
    });
    go("Release selected", async () => {
      const selected = parts.filter((_, i) => picks[i].checked);
      check(selected.length, "Select at least one part.");
      await run(selected);
      close();
    });
  });
}

// Excel paste is all or nothing. In particular, pasting into a blank row
// cannot silently replace the next part's name or discard a second column.
function pasteNames(inputs, i, alert) {
  inputs[i].onpaste = (e) => {
    const text = e.clipboardData?.getData("text/plain");
    if (!text || !/[\r\n\t]/.test(text)) return;
    e.preventDefault();
    const rows = text
      .replace(/\r\n?/g, "\n")
      .replace(/\n$/, "")
      .split("\n")
      .map((s) => s.trim());
    if (
      text.includes("\t") ||
      rows.length > inputs.length - i ||
      rows.some((v, k) => v.length > 100 || (k && inputs[i + k].value.trim()))
    ) {
      alert.textContent =
        "Paste one column of up to 100 characters per name. Check for filled rows or too few available numbers.";
      return;
    }
    alert.textContent = "";
    rows.forEach((v, k) => {
      inputs[i + k].value = v;
      inputs[i + k].oninput?.();
    });
  };
}
export function namesDialog(parts, change) {
  wizard("Edit names", ["Names"], ({ content, go, close, alert }) => {
    const grid = table(["Part number", "Part name", "SolidWorks preview"]);
    const inputs = [];
    for (const p of parts) {
      const el = field("", p.name, "text", Math.max(p.name.length, 100)).el;
      el.setAttribute("aria-label", "Name " + p.details.part_number);
      const file = node("span", "", "muted");
      el.oninput = () => {
        file.textContent = filename({ ...p, name: el.value.trim() });
      };
      el.oninput();
      inputs.push(el);
      pasteNames(inputs, inputs.length - 1, alert);
      grid.add(draftLabel(p), el, file);
    }
    content.append(
      node(
        "p",
        "Paste a column into blank rows. Naming a reservation keeps X1. Renaming a part advances its revision. CAD preview only.",
      ),
      grid.area,
    );
    go("Save names", async () => {
      const rows = inputs
        .map((el, i) => ({ version: parts[i].version, name: el.value.trim() }))
        .filter((row, i) => row.name !== parts[i].name);
      check(
        rows.every((r) => r.name),
        "Existing names cannot be cleared.",
      );
      if (rows.length) await change({ action: "rename", rows });
      close();
    });
  });
}
