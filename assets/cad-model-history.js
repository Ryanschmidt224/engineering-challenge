const format = (entry) => new Date(entry.created_at).toLocaleString();
async function hashFile(file) {
  const bytes = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(bytes), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

// All controls already belong to the loaded part editor. Receiving them
// here keeps this optional view independent of the rest of the editor graph.
export function modelHistory({
  ctx,
  source,
  models,
  sends,
  files,
  purchasing,
  controls,
}) {
  const {
    archivedName,
    isCadModelName,
    checkVendorFile,
    recordEditor,
    editable,
    fileLink,
    revisionLetter,
    checkbox,
    field,
    node,
    readControl,
    requestResult,
  } = controls;
  function copyLink(entry) {
    const file = files.get(entry.payload.fileId);
    return file
      ? fileLink(ctx, file)
      : node("span", "Copy unavailable.", "muted");
  }

  function saveModel() {
    const { item, placement } = source;
    const upload = field("Model file", "", () => {}, {
      type: "file",
      required: true,
    });
    const input = upload.querySelector("input");
    const revision = field(
      "Revision",
      revisionLetter(item.revision_level || 1),
      update,
      { required: true },
    );
    const level = () =>
      revision
        .querySelector("input")
        .value.replace(/^\s*rev(?:ision)?(?:\s+|$)/i, "")
        .trim();
    const status = node("div");
    const reason = field("Reason for keeping this revision", "", () => {}, {
      type: "textarea",
    });
    const review = checkbox(
      "I checked the previous copy and confirmed this revision.",
      false,
      () => {},
    );
    const accepted = review.querySelector("input");
    let prior = null;
    const editor = editable(
      ctx,
      "Save model",
      "Save copy",
      () => {
        const file = input.files[0];
        checkVendorFile(file?.name, file?.size);
        if (!isCadModelName(file.name)) throw Error("Choose a CAD model file.");
        if (!level() || level().length > 40 || /[<>:"/\\|?*]/.test(level()))
          throw Error("Enter a revision suitable for the file name.");
        archivedName(file.name, level(), Date.now());
        const note = prior ? reason.querySelector("textarea").value.trim() : "";
        if (prior && (!accepted.checked || !note || note.length > 1000))
          throw Error(
            "Review the previous copy and enter a reason of up to 1,000 characters.",
          );
        return {
          file,
          previous: prior,
          data: {
            revision: level(),
            reason: note,
            reviewedId: prior?.id,
            reviewed: accepted.checked,
            occurrenceId: placement.id,
          },
        };
      },
      async ({ file, previous, data }, token) => {
        // A duplicate shouldn't consume an upload. The server still enforces the
        // comparison against the actual stored bytes, independent of this dialog.
        if (previous && (await hashFile(file)) === previous.payload.sha256)
          throw Error(
            "Identical contents for this revision. Use the saved copy.",
          );
        const result = await ctx.client.upload(ctx.projectId, file, {
          expectedRevision: token,
          vendorCopy: true,
        });
        await ctx.client.write(
          ctx.projectId,
          "/items/" + item.id + "/cad-models",
          "POST",
          { ...data, fileId: result.fileId },
          result.revision,
        );
      },
    );
    function update() {
      prior = models.find(
        (entry) =>
          entry.payload.revision.toUpperCase() === level().toUpperCase(),
      );
      accepted.checked = false;
      status.replaceChildren();
      const file = input.files[0];
      if (file && level()) {
        try {
          checkVendorFile(file.name, file.size);
          if (!isCadModelName(file.name))
            throw Error("Choose a CAD model file.");
          const preview = archivedName(file.name, level(), Date.now());
          status.append(node("p", "Saved filename · " + preview));
          if (models.some((row) => row.payload.name === preview))
            status.append(
              node(
                "p",
                "A copy with this name already exists. The save time and copy ID distinguish each file.",
                "muted",
              ),
            );
        } catch (error) {
          status.append(node("p", error.message, "error"));
        }
      }
      if (!prior) return;
      status.append(
        node("strong", "This revision already exists."),
        node(
          "p",
          "Compare this file with the copy saved " +
            format(prior) +
            ". Use a new revision if the design changed.",
        ),
        copyLink(prior),
        reason,
        review,
      );
    }
    editor.fields.append(
      upload,
      revision,
      node(
        "p",
        "Choose a model from your synced folder, up to 20 MB. This preserves a dated copy without changing the original.",
        "muted",
      ),
      status,
    );
    input.addEventListener("change", update);
    update();
  }

  function compareModels() {
    const panel = node("details");
    const choices = models.map((entry) => ({
      label:
        entry.payload.name +
        " · " +
        format(entry) +
        " · " +
        entry.payload.fileId.slice(0, 8),
      value: entry.id,
    }));
    const picked = [models[1], models[0]],
      result = node("div");
    function update() {
      result.replaceChildren();
      if (picked[0] === picked[1]) {
        result.append(node("p", "Select two different copies."));
        return;
      }
      const [a, b] = picked.map((entry) => entry.payload);
      result.append(
        node(
          "p",
          a.revision === b.revision
            ? "Same revision · Rev " + a.revision
            : "Rev " + a.revision + " → Rev " + b.revision,
        ),
      );
      result.append(
        node(
          "strong",
          a.sha256 === b.sha256
            ? "Exact file match."
            : "File contents differ. Geometry is unverified.",
        ),
      );
      result.append(
        node(
          "p",
          "Download both copies for a geometry comparison in PartCheck. A file change alone cannot tell you whether the shape changed.",
          "muted",
        ),
      );
      picked.forEach((entry, i) => {
        const row = node("div", "", "cad-copy");
        row.append(
          node("span", "Copy " + (i + 1) + " · " + format(entry)),
          copyLink(entry),
        );
        result.append(row);
      });
    }
    panel.append(node("summary", "Compare saved models"));
    picked.forEach((entry, i) => {
      const control = field(
        "Copy " + (i + 1),
        entry.id,
        (id) => {
          picked[i] = models.find((row) => row.id === id);
          update();
        },
        { options: choices },
      );
      readControl(control.querySelector("select"));
      panel.append(control);
    });
    result.setAttribute("aria-live", "polite");
    panel.append(result);
    update();
    return panel;
  }

  function releaseHistory() {
    const panel = node("details");
    const status = node("div");
    const byFile = new Map(models.map((row) => [row.payload.fileId, row]));
    panel.append(node("summary", "RFQ and PO release history"), status);
    let loading = false;
    panel.addEventListener("toggle", async () => {
      if (!panel.open || loading) return;
      loading = true;
      status.textContent = "Loading vendor releases…";
      try {
        const { releases } = await requestResult(
          "/api/project-engine/projects/" +
            ctx.projectId +
            "/items/" +
            source.item.id +
            "/cad-models",
          { cache: "no-store" },
        );
        status.replaceChildren(
          node(
            "p",
            "Release dates show when files became available. They do not confirm that a vendor opened or downloaded them.",
            "muted",
          ),
        );
        if (!releases.length)
          status.append(node("p", "No issued packages for these copies."));
        for (const release of releases) {
          const model = byFile.get(release.fileId);
          if (!model) continue;
          const row = node("div", "", "cad-copy");
          row.append(
            node(
              "span",
              [
                new Date(release.at).toLocaleString(),
                release.number,
                release.label,
                release.vendor,
                release.actor,
                release.check && "PartCheck · " + release.check,
                release.checkNotes,
                "Copy " + model.payload.fileId.slice(0, 8),
              ]
                .filter(Boolean)
                .join(" · "),
            ),
            copyLink(model),
          );
          status.append(row);
        }
      } catch (error) {
        status.textContent = error.message;
      } finally {
        loading = false;
      }
    });
    return panel;
  }

  const panel = window.BSUI.section({
    title: "Saved models",
    open: true,
    quiet: true,
    count: models.length,
  });
  const add = window.BSUI.button("Save model", saveModel, { small: true });
  add.dataset.pageEdit = "";
  panel.aside.append(add);
  if (!models.length)
    panel.body.append(
      node(
        "p",
        "Save a model from your synced folder to preserve this version.",
        "muted",
      ),
    );
  if (models.length > 1) panel.body.append(compareModels());

  if (models.length && purchasing) panel.body.append(releaseHistory());
  for (const model of models) {
    const p = model.payload;
    const entry = node("article", "", "cad-model-entry");
    const row = node("div", "", "cad-copy");
    row.append(copyLink(model));
    if (purchasing) {
      const record = window.BSUI.button(
        "Record send",
        () => recordEditor(ctx, [source], false, model),
        { small: true },
      );
      record.dataset.pageEdit = "";
      row.append(record);
    }
    entry.append(
      row,
      node(
        "div",
        "Model saved on website · " +
          format(model) +
          " · " +
          p.savedBy +
          " · Copy " +
          p.fileId.slice(0, 8),
        "muted",
      ),
      node("div", p.change + (p.reason ? " · " + p.reason : "")),
      node("div", "Source file · " + p.original, "muted"),
    );
    if (purchasing)
      for (const { payload: s } of sends)
        if (s.modelId === model.id)
          entry.append(
            node(
              "p",
              [
                s.sent,
                "Sent to " + s.vendor,
                s.po,
                s.sender,
                "PartCheck · " + s.check,
                s.checkNotes,
              ]
                .filter(Boolean)
                .join(" · "),
            ),
          );
    panel.body.append(entry);
  }
  return panel.root;
}
