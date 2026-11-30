import { unusedProjectDeleteControl } from "../project-unused-delete.js";
import { instructionTree, recordTree } from "../project-instruction-model.js";
import { recordVersionView } from "../project-information.js";
import { node } from "../workshop-ui.js";
import { editRecord, retireInstruction } from "../project-editors.js";
import { revisions } from "./revisions.js";
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
export function instructionRepository(ctx, item) {
  const state = () => ctx.client.state;
  const fileUrl = (id) =>
    "/api/project-engine/projects/" +
    ctx.projectId +
    "/files/" +
    id +
    "?inline=1";
  const photos = (ids, names = {}) =>
    ids.flatMap((id) => {
      const f = state().files.find((f) => f.id === id);
      return f?.content_type.startsWith("image/")
        ? [
            {
              id,
              src: fileUrl(id),
              name:
                Object.values(names)
                  .flat()
                  .find((row) => row.id === id)?.name || f.name,
            },
          ]
        : [];
    });
  const filesFor = (r) =>
    state()
      .file_links.filter((l) => l.record_id === r.id && l.active)
      .map((l) => l.file_id);
  function entry(r) {
    const fallback = Object.entries(r.fields)
      .filter(
        ([key, v]) =>
          typeof v === "string" &&
          ![
            "category",
            "status",
            "did_fix",
            "prototype",
            "checklist_note",
            "detailed_note",
          ].includes(key),
      )
      .map(([, v]) => v)
      .join("\n");
    return {
      id: r.id,
      title: r.title,
      type: r.type === "test" ? "Check / measurement" : "Action",
      checklistNote: r.fields.checklist_note ?? fallback,
      detailedNote: r.fields.detailed_note || "",
      parentId: r.parent_record_id,
      photos: photos(filesFor(r), r.fields.attachments),
      support: filesFor(r).flatMap((id) => {
        const f = state().files.find((f) => f.id === id);
        return f && !f.content_type.startsWith("image/")
          ? [{ name: f.name, url: fileUrl(id) }]
          : [];
      }),
      original: r,
    };
  }
  function read() {
    const tree = instructionTree(
        state().steps.filter((s) => s.item_id === item.id),
      ),
      steps = [];
    const walk = (parent = null) => {
      for (const s of tree.children(parent).filter(tree.active)) {
        const owned = state().records.filter((r) => r.step_id === s.id),
          records = recordTree(owned),
          entries = [];
        const visit = (parent = null) => {
          for (const r of records.children(parent)) {
            entries.push(entry(r));
            visit(r.id);
          }
        };
        visit();
        steps.push({
          ...s,
          checklistNote: s.body,
          detailedNote: s.detailed_note || "",
          sourceLogId: s.source_log_id,
          photos: photos(s.photo_ids || []),
          entries,
        });
        walk(s.id);
      }
    };
    walk();
    const logs = state()
      .records.filter(
        (r) =>
          r.item_id === item.id &&
          r.fields.category === "development" &&
          !r.step_id,
      )
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map((r) => ({
        ...r.fields,
        id: r.id,
        title: r.title,
        createdAt: r.created_at,
        photos: photos(filesFor(r), r.fields.attachments),
        original: r,
      }));
    return { steps, logs };
  }
  const stepPayload = (s) => ({
    title: s.title,
    body: s.checklistNote ?? s.text ?? "",
    detailedNote: s.detailedNote || "",
    fileIds: s.photos.map((p) => p.id),
    sourceLogId: s.sourceLogId || null,
  });
  function recordPayload(r, development = false) {
    const old = r.original,
      fields = { ...(old?.fields || {}) };
    if (development) {
      Object.assign(fields, { category: "development" });
      for (const key of ["prototype", "trying", "happened", "learned", "next"])
        fields[key] = r[key] || "";
    } else {
      if (!old) fields.category = "instruction";
      fields.checklist_note = r.checklistNote ?? r.text ?? "";
      fields.detailed_note = r.detailedNote || "";
    }
    const retained = old
      ? filesFor(old).filter(
          (id) =>
            !state()
              .files.find((f) => f.id === id)
              ?.content_type.startsWith("image/"),
        )
      : [];
    const ids = [...retained, ...r.photos.map((p) => p.id)];
    if (fields.attachments)
      fields.attachments = Object.fromEntries(
        Object.entries(fields.attachments)
          .map(([key, list]) => [
            key,
            list.filter((photo) => ids.includes(photo.id)),
          ])
          .filter(([, list]) => list.length),
      );
    return {
      type: old?.type || "note",
      title: r.title,
      fields,
      event_date: old?.event_date || null,
      fileIds: ids,
    };
  }
  async function save(before, next, reason, token) {
    const send = (path, method, data) =>
      ctx.client.write(ctx.projectId, path, method, data, token);
    let result,
      idMap = {};
    for (const step of next.steps) {
      const old = before.steps.find((s) => s.id === step.id);
      if (!old || !same(stepPayload(old), stepPayload(step))) {
        result = await send(
          old ? "/steps/" + step.id : "/items/" + item.id + "/steps",
          old ? "PATCH" : "POST",
          stepPayload(step),
        );
        if (!old) idMap[step.id] = result.stepId;
        break;
      }
    }
    if (!result)
      for (const step of next.steps) {
        for (const r of step.entries) {
          const old = before.steps
            .flatMap((s) => s.entries)
            .find((e) => e.id === r.id);
          if (!old || !same(recordPayload(old), recordPayload(r))) {
            result = await send(
              old ? "/records/" + r.id : "/items/" + item.id + "/records",
              old ? "PATCH" : "POST",
              {
                stepId: step.id,
                parentRecordId: r.parentId || null,
                occurrenceId: ctx.occurrenceId,
                record: recordPayload(r),
              },
            );
            if (!old) idMap[r.id] = result.recordId;
            break;
          }
        }
        if (result) break;
      }
    if (!result)
      for (const log of next.logs) {
        const old = before.logs.find((l) => l.id === log.id);
        if (!old || !same(recordPayload(old, true), recordPayload(log, true))) {
          result = await send(
            old ? "/records/" + log.id : "/items/" + item.id + "/records",
            old ? "PATCH" : "POST",
            {
              occurrenceId: ctx.occurrenceId,
              record: recordPayload(log, true),
            },
          );
          if (!old) idMap[log.id] = result.recordId;
          break;
        }
      }
    if (!result) {
      const structure = (d) => ({
        order: d.steps.map((s) => s.id),
        entries: d.steps.flatMap((s) =>
          s.entries.map((e) => ({
            id: e.id,
            stepId: s.id,
            parentId: e.parentId || null,
          })),
        ),
      });
      if (!same(structure(before), structure(next)))
        result = await send(
          "/items/" + item.id + "/instruction-order",
          "POST",
          structure(next),
        );
    }
    await ctx.client.load(ctx.projectId);
    const data = read();
    ctx.client.acknowledge(ctx.projectId);
    return { data, idMap };
  }
  return {
    read,
    save,
    revisions: (step) =>
      revisions(
        ctx,
        item,
        state().steps.find((s) => s.id === step.id),
      ),
    entryActions: (entry) => [
      unusedProjectDeleteControl(ctx, {
        path: "/records/" + entry.id,
        title: entry.title,
        label: "Delete entry",
        entry: true,
      }),
    ],
    logActions: (log) => [
      unusedProjectDeleteControl(ctx, {
        path: "/records/" + log.id,
        title: log.title,
        label: "Delete development entry",
        entry: true,
      }),
    ],
    stepActions: (step) => [
      window.BSUI.button(
        "Archive step",
        () =>
          retireInstruction(
            ctx,
            state().steps.find((s) => s.id === step.id),
          ),
        { variant: "quiet", small: true },
      ),
      unusedProjectDeleteControl(ctx, {
        path: "/steps/" + step.id,
        title: step.title,
        label: "Delete step",
        instruction: true,
      }),
    ],
    appendRetained(host) {
      const retained = state().records.filter(
        (r) =>
          r.item_id === item.id &&
          !r.step_id &&
          r.fields.category !== "development",
      );
      if (!retained.length) return;
      const section = window.BSUI.section({
        title: "Existing records",
        role: "instruction-existing-records",
        open: false,
      });
      section.body.append(
        node(
          "p",
          "These records remain in their original form. Review them individually before treating them as current instructions or development results.",
          "muted",
        ),
      );
      for (const r of retained) {
        section.body.append(
          recordVersionView(
            ctx,
            { ...r, fileIds: filesFor(r) },
            "Record",
            state().files,
          ),
          window.BSUI.button("Edit original record", () =>
            editRecord(ctx, { record: r }),
          ),
        );
      }
      host.append(section.root);
    },
  };
}
