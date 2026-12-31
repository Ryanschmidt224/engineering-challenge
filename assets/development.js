import { node, requestWorkshop } from "./workshop-ui.js";
import {
  action,
  form,
  operators,
  prototypeRow,
  read,
  save,
} from "./prototype-queue.js";
import { publishDesign } from "./development-release.js";
const request = (path, body) =>
  requestWorkshop("/api/project-engine" + path, body ? "POST" : "GET", body);
const library = async () =>
  (await request("/library")).items.filter((p) => !p.archived);
export async function development(host) {
  host.textContent = "Loading development…";
  let data;
  try {
    data = await read();
  } catch (e) {
    host.textContent = e.message;
    return;
  }
  function draw(next, id) {
    data = next;
    const w = data.spaces.find((x) => x.id === id) || data.spaces[0];
    const bar = node("div", "", "dev-row");
    bar.append(node("h1", "Development"));
    host.replaceChildren(
      bar,
      node(
        "p",
        "Draft parts and prototype orders stay out of inventory, purchasing and production counts.",
      ),
    );
    const change = async (cmd) =>
      draw(await save(data, w, cmd), cmd.action === "create" ? null : w.id);
    const create = (copy) =>
      form(
        copy ? "Copy design" : "New design",
        [["name", "Assembly name", copy ? w.name + " copy" : ""]],
        "Create",
        (c) => change({ ...c, action: "create", space: copy ? w.id : "" }),
      );
    if (w) {
      const select = node("select", "", "ui-control");
      select.setAttribute("aria-label", "Design");
      for (const x of data.spaces) select.add(new Option(x.name, x.id));
      select.value = w.id;
      select.onchange = () => draw(data, select.value);
      bar.append(select);
    }
    if (data.edit) bar.append(action("+ New design", () => create(false)));
    if (!w) {
      host.append(node("p", "No designs yet."));
      return;
    }
    if (data.edit) bar.append(action("Duplicate", () => create(true)));
    const list = node("section", "", "dev-list");
    const qty = (p) => ["qty", "Quantity", p?.qty || 1, "number"];
    function edit(p) {
      form(
        p ? "Edit " + p.id : "New component",
        [
          ...(!p?.ref
            ? [
                ["name", "Name", p?.name],
                ["material", "Material", p?.material, "text", true],
                ["notes", "Instructions", p?.notes, "textarea", true],
              ]
            : []),
          ...(p?.root ? [] : [qty(p)]),
        ],
        "Save",
        (cmd) => change({ ...cmd, action: p ? "edit" : "add", item: p?.id }),
      );
    }
    async function link() {
      try {
        const parts = await library();
        form(
          "Use released part",
          [
            [
              "ref",
              "Part",
              "",
              [
                ["", "Choose a part"],
                ...parts.map((p) => [
                  p.partId,
                  [p.part_number, p.name].join(" · "),
                ]),
              ],
            ],
            qty(),
          ],
          "Add",
          (cmd) =>
            change({
              ...cmd,
              action: "add",
              name: parts.find((p) => p.partId === cmd.ref).name,
            }),
        );
      } catch (e) {
        notice.textContent = e.message;
      }
    }
    const notice = node("div");
    notice.setAttribute("role", "alert");
    const tools = node("div", "", "dev-row");
    tools.append(node("h2", "Design"));
    if (data.edit)
      tools.append(
        action("+ New component", () => edit()),
        action("Use released part", link),
      );
    host.append(tools, notice, list);
    for (const p of w.items) {
      const row = node("div", "", "dev-row");
      row.append(
        node("strong", p.id),
        node("b", p.name),
        node(
          "span",
          p.root ? "Assembly" : (p.ref ? "Released" : "Draft") + " × " + p.qty,
        ),
        node("span", p.material),
      );
      if (data.edit) {
        row.append(action("Edit", () => edit(p)));
        if (!p.ref)
          row.append(
            action("+ Prototype order", () =>
              form(
                "Prototype · " + p.name,
                [
                  [
                    "operation",
                    "Operation",
                    p.root ? "Assemble" : "Manufacture",
                  ],
                  qty(),
                  ["person", "Assigned to", data.person, operators(data)],
                  ["notes", "Order notes", "", "textarea", true],
                ],
                "Create order",
                (cmd) => change({ ...cmd, action: "prototype", item: p.id }),
                "This order keeps a snapshot of the current design.",
              ),
            ),
          );
        if (!p.root)
          row.append(
            action("Remove", () =>
              form(
                "Remove " + p.name + "?",
                [],
                "Remove",
                () => change({ action: "remove", item: p.id }),
                "Existing orders and released parts are unchanged.",
              ),
            ),
          );
      }
      list.append(row);
    }
    const jobs = node("section", "", "dev-list");
    host.append(node("h2", "Prototype work orders"), jobs);
    for (const j of w.jobs)
      jobs.append(prototypeRow(data, w, j, (next) => draw(next, w.id)));
    if (!w.jobs.length) jobs.append(node("p", "No prototype orders yet."));
    const release = node("div", "", "dev-row");
    release.append(node("h2", "Release history"));
    if (w.releases.some((r) => r.version === w.items[0].version))
      release.append(node("strong", "✓ Current design released"));
    else if (data.release && w.items.length > 1)
      release.append(
        action("Release design", () =>
          form(
            "Release " + w.name + "?",
            [],
            "Release design",
            async () => {
              const current = await read();
              if (
                current.revision !== data.revision ||
                current.owner !== data.owner
              )
                throw Error("The design changed. Reload first.");
              const parts = await publishDesign(w, await library(), request);
              await change({
                action: "published",
                parts: parts.map((p) => p.partId),
              });
            },
            "Each new or changed part and the assembly gets a permanent number. Existing references are reused. If interrupted, retry this same design. Prototype orders remain separate.",
          ),
        ),
      );
    host.append(release);
    if (w.releases.length) {
      const history = node("section", "", "dev-list");
      host.append(history);
      library()
        .then((parts) => {
          for (const r of w.releases)
            history.append(
              node(
                "div",
                new Date(r.date).toLocaleDateString() +
                  " · " +
                  r.parts
                    .map((x) => {
                      const p = parts.find((y) => y.partId === x.partId);
                      return p ? [p.part_number, p.name].join(" ") : x.partId;
                    })
                    .join(" · "),
                "dev-row",
              ),
            );
        })
        .catch((e) => (notice.textContent = e.message));
    }
  }
  draw(data);
}
