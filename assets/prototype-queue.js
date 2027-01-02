import { node, requestWorkshop } from "./workshop-ui.js";
export const read = () => requestWorkshop("/api/development");
export const save = (data, space, cmd) =>
  requestWorkshop("/api/development", "POST", {
    owner: data.owner,
    revision: data.revision,
    space: space?.id,
    ...cmd,
  });
export function action(title, fn) {
  const b = node("button", title, "ui-button");
  b.type = "button";
  b.onclick = fn;
  return b;
}
export function form(title, fields, submit, run, description = "") {
  const d = node("dialog", "", "dev-dialog"),
    f = node("form");
  d.append(f);
  f.append(node("h2", title));
  if (description) f.append(node("p", description));
  for (const [
    name,
    label,
    value = "",
    type = "text",
    optional = false,
  ] of fields) {
    const l = node("label", label),
      input = node(
        Array.isArray(type)
          ? "select"
          : type === "textarea"
            ? "textarea"
            : "input",
        "",
        "ui-control",
      );
    if (Array.isArray(type))
      for (const [id, text] of type) input.add(new Option(text, id));
    else if (type !== "textarea") {
      input.type = type;
      if (type === "number") input.min = 1;
    }
    input.required = !optional;
    input.name = name;
    input.value = value;
    l.append(input);
    f.append(l);
  }
  const error = node("div"),
    bar = node("div", "", "dev-row"),
    b = node("button", submit, "ui-button ui-button--primary");
  error.setAttribute("role", "alert");
  bar.append(
    action("Cancel", () => d.close()),
    b,
  );
  f.append(error, bar);
  f.onsubmit = async (e) => {
    e.preventDefault();
    if (b.disabled) return;
    const cmd = Object.fromEntries(new FormData(f));
    if (cmd.qty) cmd.qty = Number(cmd.qty);
    b.disabled = true;
    d.oncancel = (e) => e.preventDefault();
    try {
      await run(cmd);
      d.close();
    } catch (err) {
      error.textContent = err.message;
      b.disabled = false;
      d.oncancel = null;
    }
  };
  document.body.append(d);
  d.onclose = () => d.remove();
  d.showModal();
}
export const operators = (data) => data.people.map((p) => [p.id, p.name]);
export function draftLabel(p, published = p.published) {
  if (published && p.details) return p.details.part_number + " · Rev A";
  return p.details
    ? p.details.part_number + "-Dev · Rev X" + p.devRevision
    : p.id;
}
export function prototypeRow(data, w, j, done) {
  const row = node("div", "", "dev-row"),
    name =
      data.people.find((p) => p.id === j.person)?.name || "Former operator";
  function open() {
    const statuses = ["Assigned", "Acknowledged", "In process", "On hold"];
    const details = [
      w.name,
      draftLabel(j.item) + " · " + j.item.name + " × " + j.qty,
      j.operation,
      j.item.material,
      j.item.notes,
      j.notes,
      ...j.components.map((x) => x.qty + " × " + draftLabel(x) + " " + x.name),
      "Prototype only. No inventory transactions.",
    ]
      .filter(Boolean)
      .join("\n");
    form(
      "Prototype · " + j.id,
      [
        ["person", "Assigned to", j.person, operators(data)],
        ...(j.status === "Completed"
          ? []
          : [["status", "Status", j.status, statuses.map((v) => [v, v])]]),
        ["result", "Results", j.result, "textarea", true],
        [
          "finish",
          "Work order",
          j.status === "Completed" ? "yes" : "no",
          [
            ["no", "Keep open"],
            ["yes", "Completed"],
          ],
        ],
      ],
      "Save",
      async (cmd) =>
        done(
          await save(data, w, {
            ...cmd,
            action: "status",
            job: j.id,
            status:
              cmd.finish === "yes" ? "Completed" : cmd.status || "Assigned",
          }),
        ),
      details,
    );
  }
  row.append(
    node("strong", "Prototype", "dev-tag"),
    action(j.id, open),
    node("b", draftLabel(j.item) + " " + j.item.name + " × " + j.qty),
    node("span", j.operation),
    node("span", name),
    node("span", j.status),
    node(
      "small",
      [
        "Dev " + (j.dev || 1),
        j.disposition === "Review" ? "Needs review" : j.disposition,
      ]
        .filter(Boolean)
        .join(" · "),
    ),
  );
  return row;
}
export function prototypeQueue(host) {
  const block = node("section", "", "dev-list");
  host.append(block);
  let version = 0,
    promise;
  return async function render(opts, refresh = false) {
    const token = ++version;
    block.replaceChildren();
    if (opts.hide) return;
    try {
      if (!promise || refresh) promise = read();
      const data = await promise;
      if (token !== version) return;
      if (opts.decisions && !opts.closed) {
        for (const w of data.spaces) {
          const r = w.decision;
          if (!r) continue;
          const me = r.people.find((p) => p.id === data.person);
          if (!me && !data.edit) continue;
          const row = node("div", "", "dev-row");
          const url = new URLSearchParams({
            view: "development",
            design: w.id,
            decision: r.id,
          });
          const link = node("a", "Review " + r.mode + " request");
          link.href = "/items.html?" + url;
          row.append(
            node("strong", "Development", "dev-tag"),
            link,
            node("b", w.name),
            node("span", r.by),
            node(
              "small",
              r.deadline
                ? "Assume approval " + new Date(r.deadline).toLocaleString()
                : "Explicit approval required",
            ),
          );
          if (!opts.query || row.textContent.toLowerCase().includes(opts.query))
            block.append(row);
        }
      }
      for (const w of data.spaces)
        for (const j of w.jobs) {
          if (opts.assembly !== undefined && opts.assembly !== j.item.root)
            continue;
          if (opts.person && opts.person !== "all" && opts.person !== j.person)
            continue;
          if ((j.status === "Completed") !== opts.closed) continue;
          const row = prototypeRow(data, w, j, () => render(opts, true));
          if (
            !opts.query ||
            [row.textContent, j.item.id, w.name, j.notes]
              .join(" ")
              .toLowerCase()
              .includes(opts.query)
          )
            block.append(row);
        }
      opts.count?.(block.childElementCount);
    } catch (e) {
      promise = null;
      block.textContent = e.message;
    }
  };
}
