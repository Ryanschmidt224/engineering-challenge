import { savedChecklist } from "./change-checklist.js";
import { documentSource } from "./release-sources.js";
import { releaseHref, releaseSource } from "./part-release-status.js";
import { editable } from "./project-editors.js";
import {
  configurationView,
  fileLink,
  information,
} from "./project-information.js";
import { instructionTree } from "./project-instruction-model.js";
import { partLabel, revisionLetter } from "./project-presentation.js";
import { field, node } from "./workshop-ui.js";

function download(ctx, release, id) {
  const file = release.files.find((file) => file.id === id);
  return file ? fileLink(ctx, file) : "File unavailable";
}

function releaseFiles(ctx, release) {
  const section = window.BSUI.section({
    title: "Released files",
    role: "release-files",
    count: release.files.length,
    countLabel: ["file", "files"],
    open: true,
  });
  for (const file of release.files) {
    const label = file.kind[0].toUpperCase() + file.kind.slice(1),
      line = window.BSUI.fieldRow(label, fileLink(ctx, file)),
      source =
        release.external?.find((row) => row.fileId === file.id)?.name ||
        file.caption;
    if (source && source !== file.name) line.body.append(" · " + source);
    line.body.append(
      node("span", " · " + file.size.toLocaleString() + " bytes", "muted"),
    );
    section.body.append(line.root);
  }
  if (!release.files.length)
    section.body.append(
      node("p", "No files were included in this release.", "muted"),
    );
  return section.root;
}

function instructions(ctx, release, snapshot) {
  const tree = instructionTree(snapshot.steps || []);
  const section = window.BSUI.section({
    title: "Assembly instructions",
    role: "release-instructions",
  });
  function appendSteps(parent, number) {
    for (const [index, step] of tree
      .children(parent)
      .filter(tree.active)
      .entries()) {
      const prefix = number + (index + 1);
      const rows = [
        ["Instructions", step.body],
        ["Detailed note", step.detailed_note],
      ];
      for (const id of step.photo_ids || [])
        rows.push(["Photo", download(ctx, release, id)]);
      section.body.append(information(prefix + ". " + step.title, rows));
      if (step.is_group) appendSteps(step.id, prefix + ".");
    }
  }
  appendSteps(null, "");
  return section.root;
}

function details(snapshot) {
  // Show only frozen metadata. An external path can point to a different
  // version tomorrow, so all downloads come from the release manifest.
  const fields = snapshot.item.fields || {};
  const code = fields.code && {
    ...fields.code,
    sources: (fields.code.sources || []).map(({ name, role }) => ({
      name,
      role,
    })),
  };
  const item = { ...snapshot.item, fields: { ...fields, code } };
  return configurationView(
    { snapshot: { item, selection: snapshot.selection } },
    "Released specifications",
    { includeBuild: false, includeCadLinks: false },
  );
}

function components(ctx, release) {
  const section = window.BSUI.section({
    title: "Bill of materials",
    role: "release-bom",
    open: true,
  });
  const byId = new Map(
    release.dependencies.map((row) => [row.occurrenceId, row]),
  );
  for (const row of release.dependencies) {
    const version = revisionLetter(row.level),
      source =
        !release.imported &&
        row.releaseId &&
        ctx.client.state.libraryItems?.find(
          (item) =>
            item.projectId === row.projectId && item.itemId === row.itemId,
        ),
      display = node("span"),
      parent = byId.get(row.parentId);
    const versionLabel = (row.releaseId ? "Released " : "Draft ") + version;
    if (source) {
      const link = node("a", versionLabel);
      link.href = releaseHref(source, row.releaseId);
      display.append(link);
    } else display.append(versionLabel);
    if (row.quantity != null && row.kind !== "code")
      display.append(" · " + row.quantity + " " + row.unit);
    if (parent) display.append(" · In " + parent.part_number);
    section.body.append(
      window.BSUI.fieldRow(partLabel(row, row.name), display).root,
    );
  }
  for (const child of release.snapshot.parts || []) {
    const childRef = byId.get(child.occurrence.id);
    // Prefer the exact child release. An imported archive may only retain
    // the frozen local specifications and no live link to that release.
    if (!childRef || (childRef.releaseId && !release.imported)) continue;
    const entry = window.BSUI.section({
      title:
        partLabel(child.item, child.item.name) +
        (childRef.releaseId
          ? " · Imported specifications"
          : " · Draft at release"),
      role: "release-component",
    });
    entry.body.append(details(child));
    section.body.append(entry.root);
  }
  return section.root;
}

function detailRows(ctx, release, op, group) {
  const rows = [];
  for (const detail of group.details || []) {
    const copy = release.external?.find(
      (row) => row.source === documentSource(op, group, detail),
    );
    if (copy) {
      rows.push(["Document", download(ctx, release, copy.fileId)]);
    } else if (detail.kind === "instructions") {
      const template = release.templates.find((t) => t.id === detail.value);
      rows.push([
        template?.name || "Instructions",
        template?.text || "Template unavailable",
      ]);
    } else if (detail.kind === "photo") {
      rows.push(["Photo", download(ctx, release, detail.value)]);
    } else {
      const label = {
        fixture: "Fixture",
        tool: "Tool",
        procedure: "Instructions",
        note: "Note",
      }[detail.kind];
      if (label) rows.push([label, detail.value]);
    }
    for (const id of detail.photoIds || [])
      rows.push(["Photo", download(ctx, release, id)]);
  }
  return rows;
}

function operationRows(ctx, release, op) {
  const rows = [
    ["Source", op.source === "outside" ? "Outside vendor" : "In house"],
    ["Vendor", op.vendor],
    ["Setup (min)", op.setup],
    ["Machine (min)", op.machine],
    ["Labor (min)", op.labor],
  ];
  const specs = op.specs;
  if (
    specs?.drawingId &&
    !specs.fields.some(
      (f) => f.type === "document" && f.value === specs.drawingId,
    )
  )
    rows.push(["Drawing", download(ctx, release, specs.drawingId)]);
  for (const spec of specs?.fields || []) {
    const value = spec.seeDrawing
      ? "See drawing"
      : spec.type === "document" && spec.value
        ? download(ctx, release, spec.value)
        : spec.value;
    rows.push([spec.label, value]);
  }
  if (specs?.verified)
    rows.push([
      "Drawing verified",
      specs.verified.by + " · " + new Date(specs.verified.at).toLocaleString(),
    ]);
  rows.push(...detailRows(ctx, release, op, op));
  return rows;
}

function approve(ctx, release, review) {
  const note = field("Review note (optional)", "", () => {}, {
    type: "textarea",
  });
  note.lastChild.maxLength = 5000;
  note.lastChild.rows = 3;
  const letter = revisionLetter(release.level),
    title =
      review.title +
      " · " +
      release.snapshot.item.part_number +
      " · Revision " +
      letter;
  const editor = editable(
    ctx,
    "Approve instructions",
    "Approve revision " + letter,
    () => ({
      releaseId: release.releaseId,
      opId: review.id,
      note: note.lastChild.value.trim(),
    }),
    async (data, token) => {
      try {
        await ctx.client.write(
          ctx.projectId,
          "/items/" + ctx.itemId + "/approvals",
          "POST",
          data,
          token,
        );
        ctx.notify("Approved " + title + ".");
      } catch (error) {
        if (error.status === 409)
          throw Error(
            error.message + " Reopen the release to check its review status.",
          );
        throw error;
      }
    },
  );
  editor.fields.append(
    node("p", title),
    node(
      "p",
      "Confirm that you reviewed the instructions, tooling and setup for this revision. Your account and the date will be recorded.",
    ),
    note,
  );
}

function reviews(ctx, release) {
  const area = node("section", "", "project-stack part-release-reviews");
  area.id = "operation-reviews";
  area.append(node("h2", "Manufacturing reviews", "project-part-title"));
  const operations = release.manufacturing?.operations || [];
  for (const [index, review] of release.operations.entries()) {
    const op = operations.find((op) => op.id === review.id),
      title = index + 1 + ". " + review.title,
      state = review.approvedAt
        ? "Approved"
        : release.imported
          ? "Imported"
          : "Review required",
      entry = window.BSUI.section({
        title: title + " · " + state,
        role: "release-operation",
      });
    entry.aside.textContent = review.owner
      ? (review.ownerId ? "Owner · " : "Assigned · ") + review.owner
      : "Unassigned";
    const versions = [
      "Instructions " + revisionLetter(review.instructionLevel),
    ];
    if (review.toolingLevel)
      versions.push("Tooling " + revisionLetter(review.toolingLevel));
    entry.body.append(node("p", versions.join(" · "), "muted"));
    if (op) {
      entry.body.append(
        information("Operation", operationRows(ctx, release, op)),
      );
      for (const [i, setup] of (op.setups || []).entries())
        entry.body.append(
          information(
            setup.title || "Setup " + (i + 1),
            detailRows(ctx, release, op, setup),
          ),
        );
    }
    if (review.approvedAt) {
      entry.body.append(
        information("Approved for revision " + revisionLetter(release.level), [
          ["Approved by", review.approvedBy],
          ["Date", new Date(review.approvedAt).toLocaleString()],
          ["Review note", review.note],
        ]),
      );
    } else if (!release.imported && op) {
      entry.body.append(
        window.BSUI.button("Approve instructions", () =>
          approve(ctx, release, review),
        ),
      );
    }
    area.append(entry.root);
  }
  return area;
}

export async function showRelease(ctx, item, main, actions, id) {
  const source = releaseSource(ctx, item) || ctx,
    draft = node("a", "Open working draft", "ui-button");
  draft.href = releaseHref(source);
  actions.append(draft);
  main.classList.add("part-release-view");
  const loading = node("p", "Loading released revision…", "muted");
  main.append(loading);
  try {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw Error("Invalid release link.");
    const release = await ctx.client.request(
      "/" + ctx.projectId + "/items/" + item.id + "/releases/" + id,
    );
    const { snapshot } = release;
    if (release.releaseId !== id || snapshot.item.id !== item.id)
      throw Error("This release does not belong to this part.");
    if (!main.isConnected) return;
    const label = "Released " + revisionLetter(release.level),
      current = source.release?.releaseId === id,
      title = partLabel(snapshot.item, snapshot.item.name);
    document.title = title + " · " + label + " — Building Schmidt";
    main.replaceChildren(
      node("h2", title, "project-part-title"),
      information(
        label +
          " · " +
          (release.imported
            ? "Imported history"
            : current
              ? "Current release"
              : "Earlier release"),
        [
          ["Released by", release.releasedBy],
          ["Date", new Date(release.createdAt).toLocaleString()],
          ["What changed", release.whatChanged],
          ["Why", release.whyChanged],
        ],
      ),
    );
    if (!current && source.release) {
      const latest = node(
        "a",
        "View current release " + revisionLetter(source.release.level),
      );
      latest.href = releaseHref(source, source.release.releaseId);
      main.append(latest);
    }
    if (release.checklist) main.append(savedChecklist(release, source));
    if (release.operations.length) main.append(reviews(ctx, release));
    main.append(releaseFiles(ctx, release));
    const part = window.BSUI.section({
      title: snapshot.item.kind === "code" ? "Software" : "Part details",
      role: "release-details",
      open: true,
    });
    part.body.append(details(snapshot));
    if (snapshot.item.fields?.cad_note)
      part.body.append(
        window.BSUI.fieldRow("CAD note", snapshot.item.fields.cad_note).root,
      );
    main.append(part.root);
    if (release.dependencies?.length) main.append(components(ctx, release));
    if (snapshot.steps?.some((step) => !step.retired_at && !step.parent_id))
      main.append(instructions(ctx, release, snapshot));
    if (location.hash === "#operation-reviews")
      main
        .querySelector("#operation-reviews")
        ?.scrollIntoView({ block: "nearest" });
  } catch (error) {
    main.replaceChildren(node("p", error.message, "error"));
  }
}
