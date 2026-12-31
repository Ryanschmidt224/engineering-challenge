import { node, field, requestWorkshop } from "./workshop-ui.js";
import {
  action,
  form,
  operators,
  prototypeRow,
  draftLabel,
  read,
  save,
} from "./prototype-queue.js";
import { publishDesign } from "./development-release.js";
const request = (path, body) =>
  requestWorkshop("/api/project-engine" + path, body ? "POST" : "GET", body);
const library = async () =>
  (await request("/library")).items.filter((p) => !p.archived);
export async function development(host, newItem, updateCount) {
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
    updateCount?.(data.spaces.length);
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
    const notice = node("div");
    notice.setAttribute("role", "alert");
    async function create(component = false) {
      try {
        const result = await request("/library");
        let qty = 1;
        const saveItem = async (body) => {
          await change({
            ...body,
            qty,

            action: component ? "add" : "create",
            space: component ? w.id : "",
          });
          return true;
        };
        await newItem({
          title: component
            ? "New development component"
            : "New development part",
          visibility: result.visibility,
          library: result.items.filter((p) => !p.archived),
          controls(manual, automatic) {
            const hint = node("p", "", "muted");
            const input = manual.querySelector("input");
            const preview = () => {
              const base = input.value
                .trim()
                .replace(/-dev$/i, "")
                .trim()
                .toUpperCase();
              hint.textContent =
                manual.hidden || !base
                  ? "The number is reserved on save. Development adds -Dev and starts at Rev X1."
                  : base + "-Dev · Rev X1 → " + base + " · Rev A on release";
            };
            input.addEventListener("input", preview);
            automatic.addEventListener("change", preview);
            preview();
            return [
              hint,
              ...(component
                ? [
                    field("Quantity", 1, (v) => (qty = v), {
                      type: "number",
                      required: true,
                    }),
                  ]
                : []),
            ];
          },
          create: ({ details, assignNumber, workshop }) =>
            saveItem({ name: details.name, details, assignNumber, workshop }),
          reuse: component
            ? (part) => saveItem({ name: part.name, ref: part.partId })
            : null,
        });
      } catch (e) {
        notice.textContent = e.message;
      }
    }
    host.append(notice);
    if (w) {
      const select = node("select", "", "ui-control");
      select.setAttribute("aria-label", "Design");
      for (const x of data.spaces) {
        const root = x.items[0];
        const label = draftLabel(
          root,
          x.releases.some((r) => r.version === root.version),
        );
        select.add(new Option(label + " · " + x.name, x.id));
      }
      select.value = w.id;
      select.onchange = () => draw(data, select.value);
      bar.append(select);
    }
    if (data.edit) bar.append(action("+ New part", () => create()));
    if (!w) {
      host.append(node("p", "No designs yet."));
      return;
    }
    if (data.edit)
      bar.append(
        action("Duplicate", () =>
          form(
            "Copy design",
            [["name", "Name", w.name + " copy"]],
            "Create",
            (c) => change({ ...c, action: "create", space: w.id }),
            "The copy gets new automatic numbers and starts at X1.",
          ),
        ),
      );
    const list = node("section", "", "dev-list");
    const qty = (p) => ["qty", "Quantity", p?.qty || 1, "number"];
    function edit(p, published) {
      form(
        "Edit " + draftLabel(p, published),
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
        (cmd) => change({ ...cmd, action: "edit", item: p.id }),
        published && !p.ref
          ? "Changing a released part creates a new development number at X1. The released part stays unchanged."
          : "",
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

    const tools = node("div", "", "dev-row");
    tools.append(node("h2", "Design"));
    if (data.edit)
      tools.append(
        action("+ New component", () => create(true)),
        action("Use released part", link),
      );
    host.append(tools, list);
    for (const p of w.items) {
      const row = node("div", "", "dev-row");
      const published = w.releases.some((r) =>
        r.parts.some((x) => x.version === p.version),
      );
      row.append(
        node("strong", draftLabel(p, published)),
        node("b", p.name),
        node(
          "span",
          p.root
            ? w.items.length > 1
              ? "Assembly"
              : "Part"
            : (p.ref || published ? "Released" : "Draft") + " × " + p.qty,
        ),
        node("span", p.material),
      );
      if (data.edit) {
        row.append(action("Edit", () => edit(p, published)));
        if (!p.ref)
          row.append(
            action("+ Prototype order", () =>
              form(
                "Prototype · " + p.name,
                [
                  [
                    "operation",
                    "Operation",
                    p.root && w.items.length > 1 ? "Assemble" : "Manufacture",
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
    else if (data.release)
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
            "Release removes -Dev and starts each new part at Rev A. Existing references and prototype snapshots stay unchanged.",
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
                      return p
                        ? [p.part_number, p.name, "· Rev A"].join(" ")
                        : x.partId;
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
