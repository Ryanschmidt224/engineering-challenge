import { requestResult } from "./request-result.js";
import { protectDraft } from "./inventory-draft.js";
import { shopDate } from "./order-schedule.js";
import { invitationToken } from "./vendor-client.js";
import {
  node,
  dateLabel,
  link,
  btn,
  input,
  picker,
  group,
  row,
  split,
  stack,
  grid,
  card,
  sub,
  text,
  title,
  warn,
  feedback,
  part,
  label,
  when,
} from "./rfq-ui.js";

async function operations() {
  const { candidates } = await requestResult("/api/rfq?operations=1", {
    cache: "no-store",
  });
  return candidates;
}
const sourceName = (x) =>
  [x.partNumber, x.partName, x.opTitle, x.lot].filter(Boolean).join(" · ");
const fileKey = (f) => f.projectId + "/" + f.fileId;
export async function catalogFiles() {
  const { catalog } = await requestResult("/api/rfq?catalog=1", {
    cache: "no-store",
  });
  return catalog;
}
// Compare save times even when the revision letter is unchanged. A newer
// copy is worth reviewing, without claiming its geometry actually changed.
export function newerModels(files, catalog) {
  const names = new Set();
  for (const file of files) {
    if (!file.model || !file.partNumber) continue;
    const current = catalog.find((x) => fileKey(x) === fileKey(file));
    if (!current) continue;
    const next = catalog.find(
      (x) =>
        x.model &&
        x.projectId === file.projectId &&
        x.partNumber === file.partNumber &&
        x.createdAt > current.createdAt,
    );
    if (next)
      names.add(
        next.name +
          " (Rev " +
          next.revision +
          ", " +
          when(next.createdAt) +
          ")",
      );
  }
  return [...names];
}

// Keep the selection separate from the filtered results. Searching for a
// second file must never silently remove the first from an issue package.
function checklist(name, choices, selected, match, labelFor, describe) {
  const list = group("rfq-checks");
  const search = input("Find " + name, "", {
    type: "search",
    placeholder: "Search " + name,
  });
  const count = sub("");
  function tally() {
    count.textContent = selected.size + " selected";
  }
  function draw() {
    list.replaceChildren();
    const terms = search.control.value.toLowerCase().trim().split(/\s+/);
    for (const option of choices) {
      const id = match(option);
      const name = labelFor(option),
        note = describe(option);
      if (!terms.every((t) => (name + " " + note).toLowerCase().includes(t)))
        continue;
      const label = node("label", "", "rfq-choice"),
        check = node("input");
      check.type = "checkbox";
      check.checked = selected.has(id);
      check.setAttribute("aria-label", name);
      check.onchange = () => {
        if (check.checked) selected.set(id, option);
        else selected.delete(id);
        tally();
      };
      label.append(check, group("rfq-lines", name, note && sub(note)));
      list.append(label);
    }
    if (!list.childElementCount) list.append(sub("No matches."));
  }
  search.control.oninput = draw;
  draw();
  tally();
  return stack(choices.length > 6 ? search.box : null, count, list);
}
function sourceFields(state, params, r, changed) {
  const chosen = r || Object.fromEntries(params);
  const scope = picker(
    "Quote for",
    [
      ["finished", "Finished part"],
      ["operation", "One outside operation"],
    ],
    chosen.scope || (chosen.opId ? "operation" : "finished"),
    "",
  );
  const stock = state.items
    .filter((i) => !i.archived)
    .sort((a, b) =>
      part(a).localeCompare(part(b), undefined, { numeric: true }),
    );
  const stockField = picker(
    "Stock item",
    stock.map((i) => [i.id, part(i)]),
    chosen.stockId,
  );
  const opField = picker("Outside operation", [], "", "Loading operations…");
  // Replacing a cancelled order can change the revision and quantity, but
  // the original part or routing step remains the source of the request.
  if (r?.reorderVendorId)
    for (const field of [scope, stockField, opField])
      field.control.disabled = true;
  const quantity = input("Quantity", r?.quantity || 1, {
    type: "number",
    min: "0.0001",
    max: "1000000000",
    step: "0.0001",
    required: true,
  });
  const revision = input("Revision", r?.revision || "", { maxLength: 40 });
  const message = sub(""),
    help = stack();
  const area = group(
    "rfq-stack",
    grid(scope.box, stockField.box, opField.box),
    message,
    help,
    grid(quantity.box, revision.box),
  );
  let choices = null,
    edited = !!r,
    revisionEdited = !!r;
  const selected = () =>
    scope.control.value === "operation"
      ? choices?.[opField.control.value]
      : stock.find((i) => i.id === stockField.control.value);
  function change(reset = false) {
    const op = scope.control.value === "operation";
    const source = selected();
    changed();
    stockField.box.hidden = op;
    stockField.control.required = !op;
    opField.box.hidden = !op;
    opField.control.required = op;
    if (reset && !edited && op && source?.quantity)
      quantity.control.value = source.quantity;
    if (reset && !revisionEdited)
      revision.control.value = op ? source?.revision || "" : "";
    quantity.control.step = source?.unit === "pcs" ? "1" : "0.0001";
    quantity.control.min = source?.unit === "pcs" ? "1" : "0.0001";
    message.textContent = op
      ? "Accepted pieces return to the next operation. They add no finished stock."
      : "Includes material and all operations. Accepted pieces go to finished inventory.";
    help.replaceChildren();
    if (!op && !stock.length)
      help.append(
        sub("Add an inventory item before requesting a finished part."),
        link("Open inventory", "/inventory.html#stock"),
      );
    if (op && choices && !choices.length)
      help.append(
        sub("Set up an outside operation in Manufacturing first."),
        link("Open Parts", "/items.html"),
      );
    if (op && source?.orderId)
      help.append(
        sub(
          "This operation already has a PO. Check it before creating any additional order.",
        ),
      );
    if (source)
      help.append(
        sub((op ? sourceName(source) : part(source)) + " · " + source.unit),
      );
  }
  async function load() {
    try {
      choices = await operations();
      opField.control.replaceChildren(new Option("Choose…", ""));
      choices.forEach((op, i) => {
        const opt = new Option(sourceName(op), String(i));
        opField.control.add(opt);
        if (
          op.opId === chosen.opId &&
          (!chosen.workOrderId || chosen.workOrderId === op.workOrderId) &&
          (!chosen.itemId || chosen.itemId === op.itemId) &&
          (!chosen.projectId || chosen.projectId === op.projectId)
        )
          opt.selected = true;
      });
      change(true);
    } catch (e) {
      started = false;
      opField.control.replaceChildren(new Option("Operations unavailable", ""));
      if (scope.control.value === "operation")
        help.replaceChildren(warn(e.message), btn("Retry operations", load));
    }
  }
  let started = false;
  function refresh() {
    change(true);
    if (!started && scope.control.value === "operation") {
      started = true;
      void load();
    }
  }
  scope.control.onchange =
    stockField.control.onchange =
    opField.control.onchange =
      refresh;
  quantity.control.oninput = () => {
    edited = true;
  };
  revision.control.oninput = () => {
    revisionEdited = !!revision.control.value;
  };
  refresh();
  return {
    area,
    workOrderId: () =>
      scope.control.value === "operation"
        ? selected()?.workOrderId || (!choices && chosen.workOrderId) || ""
        : "",
    revision,
    read() {
      const source = selected();
      if (!source) throw Error("Choose a part or outside operation.");
      const op = scope.control.value === "operation";
      const { projectId, itemId, opId, workOrderId } = source;
      return {
        caption: op ? sourceName(source) : part(source),
        unit: source.unit,
        fields: {
          scope: scope.control.value,
          quantity: quantity.control.valueAsNumber,
          revision: revision.control.value.trim(),
          ...(op
            ? { projectId, itemId, opId, ...(workOrderId && { workOrderId }) }
            : { stockId: source.id }),
        },
      };
    },
  };
}
export function internalCheck(request) {
  return group(
    "rfq-private",
    node(
      "strong",
      request.check
        ? "PartCheck · Marked complete"
        : "PartCheck · Not complete",
    ),
    sub("Internal only"),
    request.checkNotes && text(request.checkNotes),
  );
}

export function editor(context, host, cancel) {
  const { r, state } = context;
  const reissue = r && r.stage !== "draft";
  let refreshFiles;
  const source = sourceFields(
    state,
    new URLSearchParams(location.search),
    r,
    () => refreshFiles?.(),
  );
  const due = input("Reply by", r?.due, { type: "date" }),
    instructions = input("Instructions for vendors", r?.instructions, {
      rows: 4,
      maxLength: 2000,
    });
  const people = state.team.vendors.filter(
    (v) => !v.archived && (!r?.reorderVendorId || r.reorderVendorId === v.id),
  );
  const selected = new Map(
    people
      .filter((v) => r?.vendors.some((w) => w.id === v.id))
      .map((v) => [v.id, v]),
  );
  const chosen = new Map((r?.files || []).map((f) => [fileKey(f), f]));
  let catalog = [];
  const filesBlock = stack(),
    error = feedback(),
    reviewError = feedback();
  const form = node("form", "", "rfq-stack"),
    review = stack();
  // Review temporarily hides the same form. Keep its selections protected
  // until the ledger confirms a draft or an issued package.
  const draft = protectDraft(form, "vendor request");
  const back = btn("Back", async () => {
    if (await draft.leave()) cancel();
  });
  const vendors = r?.reorderVendorId
    ? people.length
      ? stack(
          node("strong", people[0].name),
          sub("A replacement order stays with the original vendor."),
        )
      : warn("The original vendor must be active to request a replacement.")
    : people.length
      ? checklist(
          "vendors",
          people,
          selected,
          (v) => v.id,
          (v) => v.name,
          () => "",
        )
      : sub("Add vendors before sending a request.");
  const filesCard = card(
    title("Files for all invited vendors"),
    sub(
      "Choose the exact saved copies to share. Private links stay off the invitation.",
    ),
    filesBlock,
  );
  const check = node("input");
  check.type = "checkbox";
  check.checked = !reissue && !!r?.check;
  const checkLabel = node("label", "", "rfq-choice");
  checkLabel.append(check, "PartCheck complete");
  const notes = input(
    "PartCheck notes (internal)",
    reissue ? "" : r?.checkNotes,
    { rows: 2, maxLength: 2000 },
  );
  const checkCard = card(
    title("PartCheck · optional"),
    sub(
      "Record the result of a desktop comparison here. Vendors cannot see the status or notes.",
    ),
    checkLabel,
    notes.box,
  );
  // A manual result is specific to the part, revision and selected files.
  // Searching the catalog alone should not invalidate that review.
  source.area.addEventListener("input", () => {
    check.checked = false;
  });
  filesBlock.addEventListener("change", (e) => {
    if (e.target.type === "checkbox") check.checked = false;
  });
  let requested,
    loading = 0;
  refreshFiles = () => {
    if (source.workOrderId() !== requested) void loadFiles();
  };
  async function loadFiles() {
    filesBlock.replaceChildren(sub("Loading saved drawings and models…"));
    // An earlier catalog request may finish after the buyer picked a
    // different job. Never repopulate its list with the previous PDFs.
    const request = ++loading;
    requested = source.workOrderId();
    try {
      const response = await requestResult(
        "/api/rfq?catalog=1" +
          (requested ? "&workOrder=" + encodeURIComponent(requested) : ""),
        { cache: "no-store" },
      );
      if (request !== loading) return;
      catalog = response.catalog;
      let removed = false;
      if (response.restricted)
        for (const [key, file] of chosen) {
          if (!file.model && !catalog.some((f) => fileKey(f) === key)) {
            chosen.delete(key);
            check.checked = false;
            removed = true;
          }
        }
      const available = new Map([
        ...chosen,
        ...catalog.map((f) => [fileKey(f), f]),
      ]);
      for (const key of chosen.keys()) chosen.set(key, available.get(key));
      filesBlock.replaceChildren(
        available.size
          ? checklist(
              "files",
              [...available.values()],
              chosen,
              fileKey,
              (f) => f.name,
              (f) =>
                [
                  f.source,
                  f.model && "Model",
                  f.revision && "Rev " + f.revision,
                  f.createdAt && when(f.createdAt),
                ]
                  .filter(Boolean)
                  .join(" · "),
            )
          : sub("No saved files available."),
      );
      if (response.restricted)
        filesBlock.prepend(
          removed
            ? warn(
                "Removed PDFs outside this job’s release. Review the selected drawings.",
              )
            : sub(
                "Only PDF drawings from the work order’s released revision are listed.",
              ),
        );
    } catch (e) {
      if (request !== loading) return;
      filesBlock.replaceChildren(
        warn(e.message),
        btn("Reload files", loadFiles),
      );
    }
  }
  void loadFiles();
  function collect(issue) {
    const { caption, fields, unit } = source.read();
    const list = [...selected.values()];
    const attachments = Array.from(chosen.values());
    const body = {
      ...fields,
      due: due.control.value,
      instructions: instructions.control.value.trim(),
      check: check.checked,
      checkNotes: notes.control.value.trim(),
      files: attachments.map(({ fileId, projectId }) => ({
        fileId,
        projectId,
      })),
      vendors: list.map(({ id }) => ({
        id,
        ...(issue && { token: invitationToken() }),
      })),
    };
    if (list.length > 12 || (issue && !list.length))
      throw Error("Choose between one and twelve vendors.");
    if (attachments.length > 20)
      throw Error("Choose up to twenty saved files.");
    if (issue && (!body.revision || !body.due || !body.instructions))
      throw Error("Enter the revision, reply date and instructions.");
    if (issue && body.due < shopDate())
      throw Error("Choose today or a later reply date.");
    if (
      issue &&
      attachments.some(
        (f) =>
          f.model &&
          f.revision &&
          f.revision.toLowerCase() !== body.revision.toLowerCase(),
      )
    )
      throw Error("Choose a saved model matching the request revision.");
    return { body, list, caption, unit, attachments };
  }
  const additional = new Set(),
    lines = stack();
  const addLine = btn("+ Add line", () => {
    if (additional.size >= 19) return;
    const line = sourceFields(state, new URLSearchParams(), null, () => {});
    const box = card(
      line.area,
      btn("Remove line", () => {
        additional.delete(line);
        box.remove();
        next.hidden = !!additional.size;
        saveDraft.textContent = additional.size ? "Save drafts" : "Save draft";
      }),
    );
    lines.append(box);
    additional.add(line);
    next.hidden = true;
    saveDraft.textContent = "Save drafts";
  });
  const saveDraft = btn("Save draft", async () => {
    if (!form.reportValidity()) return;
    error.textContent = "";
    try {
      await context.save(
        {
          task: "draft",
          rfq: collect(false).body,
          ...(additional.size && {
            draftLines: Array.from(additional, (x) => x.read().fields),
          }),
        },
        additional.size
          ? "Drafts saved. Review drawings and issue each request individually."
          : "Draft saved.",
        draft.clear,
      );
    } catch (e) {
      error.textContent = e.message;
    }
  });
  const next = btn("Review request", null, true);
  next.type = "submit";
  form.noValidate = false;
  form.append(
    card(
      title("Scope"),
      source.area,
      lines,
      !r && addLine,
      !r &&
        sub(
          "Lines share vendors, instructions and reply date. Files and PartCheck below apply to the first line. Review and issue each line separately.",
        ),
      due.box,
      instructions.box,
    ),
    card(
      split(
        title("Vendors"),
        link("Manage vendors", "/website-settings.html#people"),
      ),
      vendors,
    ),
    filesCard,
    checkCard,
    error,
    split(
      sub("A request for pricing never authorizes production."),
      row(!reissue && saveDraft, next),
    ),
  );
  form.onsubmit = (e) => {
    e.preventDefault();
    if (additional.size) return saveDraft.click();
    error.textContent = reviewError.textContent = "";
    try {
      const { body, list, caption, unit, attachments } = collect(true);
      const newer = newerModels(attachments, catalog);
      // Files survive archiving and package changes. If any copy is carried
      // over after a revision change, make the previous revision visible.
      const retained =
        r &&
        r.revision !== body.revision &&
        r.files.some((f) => chosen.has(fileKey(f)));
      const confirm = node("label", "", "rfq-choice");
      if (retained) {
        const check = node("input");
        check.type = "checkbox";
        check.onchange = () => {
          release.disabled = !check.checked;
        };
        confirm.append(
          check,
          "I checked the files retained from " +
            (r.revision ? "Rev " + r.revision : "the draft") +
            " for Rev " +
            body.revision +
            ".",
        );
      }
      const release = btn(
        "Create vendor links",
        async () => {
          try {
            await context.save(
              { task: "issue", rfq: body },
              "Invitations ready. Share each private link with its named vendor.",
              draft.clear,
            );
          } catch (e) {
            reviewError.textContent = e.message;
          }
        },
        true,
      );
      release.disabled = !!retained;
      form.hidden = true;
      review.hidden = false;
      review.replaceChildren(
        card(
          title("Review the request"),
          node("strong", caption),
          row(
            body.quantity + " " + unit,
            "Rev " + body.revision,
            "Reply by " + dateLabel(body.due),
          ),
          text(body.instructions),
          title("Included files"),
          newer.length > 0 &&
            warn(
              "A newer copy is on file. Review " +
                newer.join(", ") +
                " in Parts before issuing this package.",
            ),
          ...attachments.map((f) => text(f.name)),
          !attachments.length && sub("No files included."),
          retained && confirm,
          title("Separate invitations"),
          ...list.map((v) => node("strong", v.name)),
          internalCheck(body),
          reissue &&
            warn(
              "Replacing the package retires earlier links and requires fresh pricing and approval.",
            ),
          sub(
            "Each vendor receives this scope and the selected files. No competing prices or buyer notes are included. You will copy and send the links yourself.",
          ),
          reviewError,
          row(
            btn("Edit request", () => {
              review.hidden = true;
              form.hidden = false;
            }),
            release,
          ),
        ),
      );
      window.scrollTo(0, 0);
    } catch (e) {
      error.textContent = e.message;
    }
  };
  host.replaceChildren(
    split(
      node(
        "h2",
        r
          ? (reissue ? "Revise " : "Edit ") + label(r)
          : "New request for quote",
      ),
      back,
    ),
    form,
    review,
  );
}
