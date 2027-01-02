import { mountPageTabs } from "./parts-page-tabs.js";
import { designPicker, designTable } from "./development-directory.js";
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
export async function development(host, newItem, parts, show) {
  // All parts can contain drafts too. Only the Development view gets the tint.
  document.getElementById("parts-directory").classList.add("parts-development");
  host.textContent = "Loading development…";
  const picker = node("div", "", "dw-switch");
  const updateCount = mountPageTabs(
    document.getElementById("parts-rail"),
    "development",
    document.querySelector(".items-heading"),
  );
  const records = new Map(
    parts.filter((p) => p.partId).map((p) => [p.partId, p]),
  );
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
      if (
        url.searchParams.get("design") !== w.id ||
        Number(url.searchParams.get("dev")) !== (past?.dev || 0)
      ) {
        for (const key of [
          "q",
          "usage",
          "owner",
          "mfg",
          "scope",
          "stock",
          "type",
          "rev",
          "collection",
          "draft",
        ])
          url.searchParams.delete(key);
      }
      url.searchParams.set("design", w.id);
      if (past) url.searchParams.set("dev", past.dev);
      else url.searchParams.delete("dev");
      if (tab === "Design") url.searchParams.delete("section");
      else url.searchParams.set("section", tab);
      history.replaceState(history.state, "", url);
    }
    const createActions = [];
    host.replaceChildren();
    picker.replaceChildren();
    show(null);
    // The history and order pages hide the directory. Keep their switcher reachable.
    const toolbar = document.querySelector(
      ".items-panel .ui-directory-toolbar",
    );
    toolbar.prepend(picker);
    const change = async (cmd) => {
      const saved = await save(data, w, cmd);
      draw(
        saved,
        ["collection", "create"].includes(cmd.action)
          ? saved.spaces[0].id
          : w.id,
      );
      return saved;
    };
    const notice = document.getElementById("parts-warning");
    notice.replaceChildren();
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
    if (data.edit) {
      const start = action("New development", async () => {
        try {
          const { openCollection } = await import("./collection-entry.js");
          await openCollection(true);
        } catch (e) {
          notice.textContent = e.message;
        }
      });
      createActions.push(
        start,
        action("New standalone part", () => create()),
      );
    }
    const footer = document.querySelector(
      ".items-panel .project-catalog-footer",
    );
    footer.querySelector(".dw-shortcuts")?.remove();
    if (!w) {
      designPicker(picker, "Choose a collection", null, null, null, {
        data,
        draw,
        createActions,
      });
      show(designTable({ createActions, notice }));
      return;
    }
    const group = header(w, data, past, draw);
    const additions = node("div", "", "dw-commands");
    const tools = node("div", "", "dw-commands");

    if (editable)
      tools.append(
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
    if (tab !== "Design") host.prepend(picker);
    for (const name of names) {
      if (name === "Design") continue;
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
    const shortcuts = node("div", "", "dw-shortcuts");
    shortcuts.append(
      action("Prototype orders (" + active.jobs.length + ")", () =>
        draw(data, w.id, revision, "Prototype orders"),
      ),
      action("History", () =>
        draw(data, w.id, revision, "Development history"),
      ),
    );
    footer.append(shortcuts);
    designPicker(picker, w.name, group, tools, tabs, {
      data,
      w,
      draw,
      createActions,
      additions: editable && tab === "Design" && additions,
    });
    if (tab !== "Design")
      host.append(
        line(
          action("Design", () => draw(data, w.id, revision)),
          node("h2", tab),
        ),
      );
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
    // Reuse the same dialogs and eligibility rules from More. When a selection
    // exists neither entry point may fall back to the entire design.
    let picked = null;
    const scoped = (parts) =>
      picked ? parts.filter((p) => picked.has(p.id)) : parts;
    const commands = [];
    function command(parent, title, candidates, run) {
      const open = () => run(scoped(candidates));
      const entry = action(title, open);
      parent.append(entry);
      commands.push({ entry, candidates, open, title });
    }
    function selection(chosen) {
      picked = chosen.size
        ? new Set(Array.from(chosen, (item) => item.development.id))
        : null;
      const buttons = [];
      for (const { entry, candidates, open, title } of commands) {
        const n = scoped(candidates).length;
        entry.disabled = !n;
        if (n && picked)
          buttons.push(
            action(title + (n === picked.size ? "" : " (" + n + ")"), open),
          );
      }
      if (picked && !buttons.length)
        buttons.push(node("span", "No bulk actions for these parts."));
      return buttons;
    }
    if (!past && data.release && eligible.length) {
      const bulkRelease = (partsToReview) =>
        releaseDialog(
          partsToReview,
          async (selected) => {
            await fresh();
            const parts = [];
            for (const p of selected) {
              const [result] = await publishDesign(
                { items: [p], releases: [] },
                [],
                request,
              );
              records.set(result.partId, result);
              parts.push({ version: p.version, partId: result.partId });
            }
            await change({ action: "releaseParts", parts });
          },
          !!picked,
        );
      command(group, "Release selected parts", eligible, bulkRelease);
    }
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
                for (const part of parts) records.set(part.partId, part);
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
        for (const part of parts) records.set(part.partId, part);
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

    const onCad = async (saved, requested) => {
      try {
        const { createCadFiles } = await import("./solidworks.js");
        await createCadFiles(saved, requested);
      } catch (error) {
        notice.textContent =
          "Could not prepare SOLIDWORKS files. Retry in SolidWorks preview. " +
          error.message;
      }
    };
    if (editable) {
      const more = action("Reserve more parts", async () => {
        try {
          const { newCollection } = await import("./collection-wizard.js");
          newCollection({ development: true, data, more: w, change, onCad });
        } catch (e) {
          notice.textContent = e.message;
        }
      });
      additions.append(
        action("New component", () => create(true)),
        more,
        action("Use released part", link),
      );
    }
    const renameable = w.items.filter(
      (p) => !p.root && !p.ref && p.details && !isPublished(p),
    );
    if (editable && renameable.length)
      command(tools, "Edit names", renameable, (parts) =>
        namesDialog(parts, change),
      );
    if (active.items.some((p) => !p.root))
      command(
        tools,
        "SolidWorks preview",
        active.items.filter((p) => !p.root),
        (parts) =>
          cadPreview(parts, editable ? eligible : [], async (requested) => {
            await fresh();
            await onCad(data, requested);
          }),
      );
    function controlsFor(p, published) {
      const controls = [];
      if (!editable) return controls;
      controls.push(
        action(p.reserved ? "Add name" : "Edit", () => edit(p, published)),
      );
      if (
        !p.ref &&
        !p.reserved &&
        (!p.root || !w.items.some((x) => x.reserved))
      )
        controls.push(
          action("+ Prototype order", () =>
            form(
              "Prototype · " + p.name,
              [
                [
                  "operation",
                  "Operation",
                  p.assembly || (p.root && w.items.length > 1)
                    ? "Assemble"
                    : "Manufacture",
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
        controls.push(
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
      return controls;
    }
    show(
      designTable({
        space: w,
        past,
        library: records,
        controls: controlsFor,
        selection: editable && selection,
        createActions,
        notice,
      }),
    );
  }
  const params = new URL(location.href).searchParams;
  draw(
    data,
    params.get("design"),
    Number(params.get("dev")),
    params.get("section") || "Design",
  );
}
