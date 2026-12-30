import { featureVisibility } from "./feature-visibility.js";
import { savedChecklist } from "./change-checklist.js";
import {
  reviewStatus,
  reviewEvidence,
  reviewFields,
  reviewLabels,
} from "./operation-review.js";
import { releaseHref, releaseSource } from "./part-release-status.js";
import { editable } from "./project-editors.js";
import {
  configurationView,
  fileLink,
  information,
} from "./project-information.js";
import { instructionTree } from "./project-instruction-model.js";
import { partLabel, revisionLetter } from "./project-presentation.js";
import { node } from "./workshop-ui.js";
import { workPath } from "./work-tabs.js";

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

function recordReview(ctx, release, review, status, label) {
  const fields = reviewFields(release, review, status),
    letter = revisionLetter(release.level),
    title = [
      review.title,
      release.snapshot.item.part_number,
      "Revision " + letter,
    ].join(" · ");
  function submitLabel() {
    return review.approvedAt
      ? "Approve revised instructions"
      : ["approved", "unchanged"].includes(fields.decision.value)
        ? "Approve revision " + letter
        : "Save review";
  }
  const editor = editable(
    ctx,
    label,
    submitLabel,
    fields.collect,
    async (data, token) => {
      try {
        await ctx.client.write(
          ctx.projectId,
          "/items/" + release.itemId + "/approvals",
          "POST",
          data,
          token,
        );
        ctx.notify("Review saved · " + title);
      } catch (error) {
        // A conflict can change the designated reviewer, instruction version
        // or status. Do not adopt a fresh token while displaying old evidence.
        if (error.status === 409)
          throw Error(
            error.message + " Reopen the release to check its review status.",
          );
        throw error;
      }
    },
  );
  fields.decision.addEventListener("change", () => {
    editor.saveButton.textContent = submitLabel();
  });
  editor.fields.append(node("p", title), fields.root);
}

function reviews(ctx, release) {
  const area = node("section", "", "project-stack part-release-reviews");
  const { production, team } = featureVisibility();
  area.id = "operation-reviews";
  area.append(
    node(
      "h2",
      production ? "Manufacturing reviews" : "Manufacturing setup",
      "project-part-title",
    ),
  );
  const opId = new URLSearchParams(location.search).get("opId");
  for (const [index, review] of release.operations.entries()) {
    const title = index + 1 + ". " + review.title,
      state = release.imported ? "Imported" : reviewStatus(review),
      entry = window.BSUI.section({
        title: !production
          ? title
          : title +
            " · " +
            (state === reviewLabels.pending ? "Review required" : state),
        role: "release-operation",
        open: review.id === opId,
      });
    if (team && production)
      entry.aside.textContent = review.reviewer
        ? "Reviewer · " + review.reviewer
        : review.owner
          ? (review.ownerId ? "Owner at release · " : "Assigned · ") +
            review.owner
          : "Unassigned";
    entry.body.append(reviewEvidence(release, review));
    if (
      production &&
      !release.imported &&
      release.manufacturing?.operations.some((op) => op.id === review.id)
    ) {
      const buttons = node("div", "", "operation-review-actions");
      const editing = ctx.client.state.editing;
      // Anyone can inspect the issued evidence. Only the named reviewer in
      // the shop or the administrator can record a decision for this step.
      function add(status, label = reviewLabels[status]) {
        if (
          editing &&
          (editing.personId !== review.reviewerId ||
            !(editing.machining || editing.assembly))
        )
          return;
        buttons.append(
          window.BSUI.button(label, () =>
            recordReview(ctx, release, review, status, label),
          ),
        );
      }
      if (review.approvedAt) add("approved", "Revise instructions");
      else {
        if (review.status === "deferred" || review.status === "attention")
          add("pending");
        if (review.status !== "deferred") add("deferred");
        add("attention");
        add("unchanged");
        add("approved", "Approve instructions");
      }
      const changes = node("a", "Changes since last approval");
      changes.href = workPath("reviews", "all", {
        partId: release.partId,
        releaseId: release.releaseId,
        opId: review.id,
      });
      if (team) buttons.append(changes);
      entry.body.append(buttons);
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
      (
        main.querySelector("#operation-reviews > details[open]") ||
        main.querySelector("#operation-reviews")
      )?.scrollIntoView({ block: "nearest" });
  } catch (error) {
    main.replaceChildren(node("p", error.message, "error"));
  }
}
