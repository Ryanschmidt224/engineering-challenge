import { node, field, requestWorkshop } from "./workshop-ui.js";
import {
  action,
  form,
  operators,
  draftLabel,
  read,
  save,
} from "./prototype-queue.js";
import {
  header,
  compare,
  orders,
  closeNotes,
  cadPreview,
} from "./development-views.js";
import {
  reserveDialog,
  namesDialog,
  restartDialog,
  releaseDialog,
  line,
} from "./development-wizard.js";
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
  function draw(next, id, revision, tab = "Design") {
    data = next;
    updateCount?.(data.spaces.length);
    const w = data.spaces.find((x) => x.id === id) || data.spaces[0];
    const past = w?.history?.find((h) => h.dev === revision);
    const active = past || w;
    const editable = data.edit && !past;
    const url = new URL(location.href);
    if (w) {
      url.searchParams.set("design", w.id);
      if (past) url.searchParams.set("dev", past.dev);
      else url.searchParams.delete("dev");
      if (tab === "Design") url.searchParams.delete("section");
      else url.searchParams.set("section", tab);
      history.replaceState(history.state, "", url);
    }
    const bar = line(node("h1", "Development"));
    host.replaceChildren(bar);
    const change = async (cmd) => {
      const saved = await save(data, w, cmd);
      draw(
        saved,
        ["collection", "create"].includes(cmd.action)
          ? saved.spaces[0].id
          : w.id,
      );
    };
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
    if (data.edit) {
      const start = action("+ New development", () =>
        reserveDialog(data, null, change),
      );
      start.classList.add("ui-button--primary");
      bar.append(
        action("+ New part", () => create()),
        start,
      );
    }
    if (!w) {
      host.append(
        node(
          "p",
          "No designs yet. Reserve a group of part numbers or start with a single part.",
        ),
      );
      return;
    }
    const group = header(w, data, past, draw);
    host.append(group);

    if (editable)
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
    if (data.edit)
      group.append(
        action(
          past ? "Start from Dev " + past.dev : "New development revision",
          () => restartDialog(data, w, past, change),
        ),
      );
    if (past)
      host.append(
        line(
          node("strong", "Dev " + past.dev + " is read-only."),
          action("Return to Dev " + w.dev, () => draw(data, w.id)),
        ),
        closeNotes(past),
      );
    const tabs = node("div", "", "dw-tabs");
    tabs.setAttribute("role", "group");
    tabs.setAttribute("aria-label", "Design details");
    const names = [
      "Design",
      "Prototype orders",
      "Development history",
      "Release history",
    ];
    if (!names.includes(tab)) tab = "Design";
    for (const name of names) {
      const b = action(name, () => draw(data, w.id, revision, name));
      b.setAttribute("aria-pressed", String(name === tab));
      if (name === "Prototype orders" || name === "Release history")
        b.append(
          node(
            "small",
            String(
              name === "Prototype orders"
                ? active.jobs.length
                : w.releases.length,
            ),
          ),
        );
      tabs.append(b);
    }
    host.append(tabs);
    const isPublished = (p) =>
      past
        ? past.released.includes(p.version)
        : w.releases.some((r) => r.parts.some((x) => x.version === p.version));
    const eligible = w.items.filter(
      (p) => !p.root && !p.ref && !p.reserved && !isPublished(p),
    );
    async function fresh() {
      const current = await read();
      if (current.revision !== data.revision || current.owner !== data.owner)
        throw Error("The design changed. Reload first.");
    }
    if (!past && data.release && eligible.length)
      group.append(
        action("Release selected…", () =>
          releaseDialog(eligible, async (selected) => {
            await fresh();
            const parts = [];
            for (const p of selected) {
              const [result] = await publishDesign(
                { items: [p], releases: [] },
                [],
                request,
              );
              parts.push({ version: p.version, partId: result.partId });
            }
            await change({ action: "releaseParts", parts });
          }),
        ),
      );
    if (!past && !w.collection) {
      if (isPublished(w.items[0]))
        group.append(node("strong", "✓ Current design released"));
      else if (data.release && !w.items.some((p) => p.reserved))
        group.append(
          action("Release design", () =>
            form(
              "Release " + w.name + "?",
              [],
              "Release design",
              async () => {
                await fresh();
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
    }
    if (tab === "Prototype orders") {
      host.append(orders(data, w, past, draw));
      return;
    }
    if (tab === "Development history") {
      host.append(compare(w));
      return;
    }
    if (tab === "Release history") {
      const receipts = node("section", "", "dev-list");
      host.append(receipts);
      if (!w.releases.length)
        receipts.append(line(node("span", "No releases yet.")));
      for (const r of w.releases)
        receipts.append(
          line(
            node(
              "strong",
              "Dev " +
                (r.dev || 1) +
                " · " +
                new Date(r.date).toLocaleDateString(),
            ),
            node(
              "span",
              r.parts
                .map((x) => (x.number || x.partId) + " · Rev A")
                .join(" · "),
            ),
          ),
        );
      if (w.releases.some((r) => r.parts.some((x) => !x.number)))
        library()
          .then((parts) => {
            for (const [i, r] of w.releases.entries())
              receipts.children[i].lastChild.textContent = r.parts
                .map((x) => {
                  const p = parts.find((y) => y.partId === x.partId);
                  return (
                    (p ? p.part_number + " " + p.name : x.partId) + " · Rev A"
                  );
                })
                .join(" · ");
          })
          .catch((e) => (notice.textContent = e.message));
      return;
    }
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

    const tools = line(
      node(
        "h2",
        (w.collection ? "Parts" : "Design") + " · " + active.items.length,
      ),
    );
    if (editable)
      tools.append(
        action("Reserve more parts", () => reserveDialog(data, w, change)),
        action("+ New component", () => create(true)),
        action("Use released part", link),
      );
    const renameable = w.items.filter(
      (p) => !p.root && !p.ref && p.details && !isPublished(p),
    );
    if (editable && renameable.length)
      tools.append(action("Edit names", () => namesDialog(renameable, change)));
    if (active.items.some((p) => !p.root))
      tools.append(
        action("SolidWorks preview", () => cadPreview(active.items)),
      );
    if (!past) {
      const open = w.jobs.filter((j) => j.status !== "Completed");
      if (open.length)
        host.append(
          line(
            node("strong", "Open prototypes · " + open.length),
            action("View orders", () =>
              draw(data, w.id, null, "Prototype orders"),
            ),
            node(
              "span",
              open[0].id +
                " · " +
                open[0].item.name +
                " · " +
                (open[0].disposition || open[0].status),
            ),
          ),
        );
    }
    host.append(tools, list);
    if (!active.items.length)
      list.append(line(node("p", "No parts in this revision.")));
    for (const p of active.items) {
      const row = node("div", "", "dev-row dw-part");
      const published = isPublished(p);
      row.append(
        node("strong", draftLabel(p, published)),
        node("b", p.name || "Reserved"),
        node(
          "span",
          p.root
            ? active.items.length > 1
              ? "Assembly"
              : "Part"
            : "Qty " + p.qty,
        ),
        node("span", p.material || ""),
        node(
          "span",
          p.pending
            ? "Revise on change"
            : p.ref || published
              ? "Released"
              : p.reserved
                ? "Unnamed"
                : "Draft",
          "muted",
        ),
      );
      if (p.copiedFrom) row.title = "Copied from " + p.copiedFrom;
      if (editable) {
        const controls = node("div", "", "dw-controls");
        row.append(controls);
        controls.append(
          action(p.reserved ? "Add name" : "Edit", () => edit(p, published)),
        );
        if (
          !p.ref &&
          !p.reserved &&
          (!p.root || !w.items.some((x) => x.reserved))
        )
          controls.append(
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
          controls.append(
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
  }
  const params = new URL(location.href).searchParams;
  draw(
    data,
    params.get("design"),
    Number(params.get("dev")),
    params.get("section") || "Design",
  );
}
