import { featureVisibility } from "./feature-visibility.js";
import { projectPhotoUrl } from "./project-photo-urls.js";
import { costRows } from "./cost-model.js";
import { recordedPrice } from "./cost-model.js";
import { systemLabel } from "./system-labels.js";
import { cadLinkRows } from "./cad-link-view.js";
import { actionBar } from "./photo-editor.js";
import {
  recordLabels,
  containerName,
  partLabel,
  revisionLetter,
} from "./project-presentation.js";
import { legacyRecordContext } from "./project-record-context.js";
import { node } from "./workshop-ui.js";
import { formatRevisionValue } from "./project-item-model.js";
import { codeSetupFields } from "./project-code-model.js";
import { recordPrompts, projectRecordPrompts } from "./project-record-model.js";
import { projectHelp } from "./project-help.js";
import { renderHistoryEntryDetails } from "./history-entry-dialog.js";
import { recordTree } from "./project-instruction-model.js";
import { attentionFlag } from "./attention-ui.js";
import { partSourceLabel } from "./project-sourcing.js";
export function information(title, values, flag = null) {
  const panel = window.BSUI.informationPanel(title);
  for (const [label, value, key] of values) {
    if (value === undefined || value === null || value === "") continue;
    const row = window.BSUI.fieldRow(label, value);
    if (flag && key) flag(key, label, row);
    panel.body.append(row.root);
  }
  return panel.root;
}
export function configurationView(
  configuration,
  title = "Saved configuration",
  {
    includeBuild = true,
    includeContainer = true,
    includeManufacturer = true,
    includeCadLinks = true,
    flag = null,
  } = {},
) {
  const snapshot = configuration?.snapshot;
  if (!snapshot?.item)
    return node("p", "The transaction proof has no full item snapshot.");
  const item = snapshot.item,
    fields = item.fields || {},
    body = node("div", "", "project-stack");
  const panel = information(
    title,
    [
      ...(includeContainer
        ? [
            ["Revision", revisionLetter(item.revision_level)],
            ["Part Name (Generic)", containerName(item)],
            ["Part number", item.part_number],
          ]
        : [["Is a tool?", item.is_tool ? "Yes" : "No", "tool"]]),
      ["Part Name (Specific)", item.name, "specific-name"],
      ["Configuration", fields.variant?.label],
      ["Dimensions", fields.variant?.dimensions],
      ["Material", fields.variant?.material],
      ["Finish", fields.variant?.finish],
      ...(fields.variant?.original
        ? [
            [
              "Modified from",
              fields.variant.original.part_number +
                " · Rev " +
                revisionLetter(fields.variant.original.revision_level),
            ],
          ]
        : []),
      ["Description", fields.description, "description"],
      ...(includeContainer ? [["Purpose", fields.purpose]] : []),

      ...(includeManufacturer
        ? [
            ["Manufacturer", fields.manufacturer, "manufacturer"],
            ["Mfg part number", fields.mpn, "mpn"],
          ]
        : []),
      [
        "Part source",
        partSourceLabel(fields, featureVisibility().purchasing),
        "supply",
      ],
      ...(featureVisibility().purchasing
        ? [
            ["Outside vendor", fields.vendor, "vendor"],
            ["Supplier part number", fields.supplier_number, "supplier-number"],
            ["Order website", fields.order_url, "order-url"],
          ]
        : []),
      ...costRows(recordedPrice(item)).map(([label, value], index) => [
        label,
        value,
        ["cost", "cost-basis", "package-size"][index],
      ]),
    ],
    flag,
  );
  body.append(panel);
  if (fields.code) {
    const rows = codeSetupFields.map(([key, label]) => [
      label,
      fields.code[key],
    ]);
    for (const source of fields.code.sources || [])
      rows.push([
        source.role,
        [source.name, source.url, source.localPath].filter(Boolean).join(" · "),
      ]);
    body.append(information("Saved software details", rows));
  }
  if (includeCadLinks && (fields.cad_links?.length || fields.cad_note)) {
    const cad = window.BSUI.informationPanel("CAD files");
    if (fields.cad_note)
      cad.body.append(window.BSUI.fieldRow("Note", fields.cad_note).root);
    if (fields.cad_links?.length)
      cad.body.append(cadLinkRows(fields.cad_links));
    body.append(cad.root);
  }
  if (fields.specs?.length)
    for (const spec of fields.specs) {
      const row = window.BSUI.fieldRow(
        spec.label,
        formatRevisionValue({
          present: Object.hasOwn(spec, "value"),
          value: spec.value,
          label: spec.label,
          unit: spec.unit,
        }),
      );
      if (flag) flag("spec:" + spec.field_id, spec.label, row);
      panel.querySelector(".ui-information-panel__body").append(row.root);
    }
  if (includeBuild && snapshot.occurrence)
    body.append(
      information(
        snapshot.format === 1
          ? "Legacy build information"
          : "Build information",
        [
          [
            "Quantity",
            item.kind === "code"
              ? undefined
              : snapshot.occurrence.quantity + " " + snapshot.occurrence.unit,
          ],
          ["Status", systemLabel(snapshot.occurrence.build_status)],
          ["Original project", snapshot.occurrence.root?.name],
        ],
      ),
    );
  if (snapshot.selection)
    body.append(
      information("Frozen Workshop selection", [
        ["Family", snapshot.selection.snapshot.family.name],
        [
          "Product",
          snapshot.selection.snapshot.product?.name || "Generic family",
        ],
        ["Family revision", snapshot.selection.family_revision],
        ["Product source revision", snapshot.selection.product_revision],
      ]),
    );
  for (const child of snapshot.composition || []) {
    const design = child.design || child.snapshot;
    if (!design?.item) continue;
    const section = window.BSUI.section({
      title: partLabel(design.item, design.item.name),
      role: "saved-composition",
    });
    if (child.quantity !== undefined && design.item.kind !== "code")
      section.body.append(
        information("Component use", [
          ["Quantity", child.quantity + " " + child.unit],
        ]),
      );
    section.body.append(
      configurationView({ snapshot: design }, "Frozen child configuration"),
    );
    body.append(section.root);
  }
  return body;
}
export function fileLink(ctx, file) {
  const link = node("a", file.name);
  link.href =
    "/api/project-engine/projects/" + ctx.projectId + "/files/" + file.id;
  link.download = file.name;
  return link;
}

export function buildContextView(
  context,
  title = "Build context when recorded",
  snapshot = null,
) {
  // Legacy placement evidence stores quantity for every kind. Use its matching
  // design snapshot so historical software never displays a physical count.
  const software = new Set();
  function collect(design) {
    if (design?.item?.kind === "code") software.add(design.item.id);
    for (const child of design?.composition || [])
      collect(child.design || child.snapshot);
  }
  collect(snapshot);
  const build = context.occurrence || {},
    body = node("div", "", "project-stack");
  body.append(
    information(title, [
      ["Part revision", revisionLetter(context.part?.revision_level)],
      [
        "Quantity",
        snapshot?.item?.kind === "code" || build.quantity === undefined
          ? undefined
          : [build.quantity, build.unit]
              .filter((value) => value !== undefined)
              .join(" "),
      ],
      ["Status", systemLabel(build.build_status)],
      [
        "Needs attention",
        typeof build.attention === "boolean"
          ? build.attention
            ? attentionFlag()
            : "No"
          : undefined,
      ],
      ["Attention note", build.attention_note],
      ["Project when recorded", context.project?.name],
    ]),
  );
  for (const child of context.composition || [])
    body.append(
      information(child.item?.name || "Saved component", [
        ["Part number", child.item?.part_number],
        ["Part revision", revisionLetter(child.item?.revision_level)],
        [
          "Quantity",
          software.has(child.item?.id)
            ? undefined
            : child.quantity + " " + child.unit,
        ],
        ["Status", systemLabel(child.build_status)],
        ["Needs attention", child.attention ? attentionFlag() : "No"],
      ]),
    );
  return body;
}

export function recordVersionView(
  ctx,
  value,
  title,
  files,
  { onEdit, compact = false } = {},
) {
  const ids = value.fileIds,
    links = node("div", "", "project-stack");
  for (const id of ids || []) {
    const file = files.find((file) => file.id === id),
      named = Object.entries(value.fields.attachments || {}).flatMap(
        ([key, list]) =>
          list
            .filter((entry) => entry.id === id)
            .map((entry) => ({ key, ...entry })),
      ),
      item = node("div");
    if (named.length)
      item.append(
        node(
          "span",
          named
            .map(
              (entry) =>
                (projectRecordPrompts(value)?.[entry.key] ||
                  "Supporting file") +
                ": " +
                (entry.name || file?.name || "Attachment"),
            )
            .join(" · ") + " — ",
        ),
      );
    item.append(
      file ? fileLink(ctx, file) : node("span", "Unavailable attachment " + id),
    );
    if (file?.content_type?.startsWith("image/")) {
      const image = node("img");
      image.src = projectPhotoUrl(ctx.projectId, id, "preview");
      image.alt = named.find((entry) => entry.name)?.name || file.name;
      image.loading = "lazy";
      image.className = "project-picture";
      item.append(image);
      if (onEdit)
        actionBar(image, {
          content: window.BSUI.button("Edit entry", onEdit),
        });
    }
    links.append(item);
  }
  if (compact) {
    const content = node("div", "", "project-instruction-entry-content"),
      text = node("div", "", "project-instruction-entry-text");
    for (const [key, label] of Object.entries(
      projectRecordPrompts(value) || {},
    )) {
      const detail = value.fields[key];
      if (!detail) continue;
      if (value.type === "note")
        text.append(node("p", detail, "project-instruction-text"));
      else
        text.append(
          window.BSUI.fieldRow(
            key === "resolution" && value.fields.did_fix
              ? value.fields.did_fix === "no"
                ? "Why?"
                : "How?"
              : label,
            detail,
          ).root,
        );
    }
    if (value.type === "problem" && value.fields.did_fix)
      text.append(
        window.BSUI.fieldRow(
          "Did you fix it?",
          systemLabel(value.fields.did_fix),
        ).root,
      );
    content.append(text);
    if (ids?.length) {
      links.classList.add("project-instruction-attachments");
      content.append(links);
    }
    return content;
  }
  const panel = information(title, [
    [
      "Entry type",
      value.fields.category === "photos"
        ? "Photos"
        : recordLabels[value.type] || value.type,
    ],
    ["Title", value.title],
    ...Object.entries(projectRecordPrompts(value) || {}).map(([key, label]) => [
      key === "resolution" && value.fields.did_fix
        ? value.fields.did_fix === "no"
          ? "Why?"
          : "How?"
        : label,
      value.fields[key],
    ]),
    ...(value.type === "problem"
      ? [
          ["Did you fix it?", value.fields.did_fix],
          ["Status", value.fields.status],
        ]
      : []),
    ["Attachments", ids?.length ? links : undefined],
    [
      "Created",
      value.created_at
        ? new Date(value.created_at).toLocaleString()
        : undefined,
    ],
  ]);
  panel.dataset.recordId = value.id;
  return panel;
}

function appendSavedRecords(ctx, body, snapshot) {
  const tree = recordTree(snapshot.records || []);
  function render(parent, target) {
    for (const record of tree.children(parent)) {
      const section = window.BSUI.section({
          title: record.title,
          open: true,
          role: "saved-instruction-record",
        }),
        body = section.body;
      const fileIds = snapshot.file_links
        ? snapshot.file_links
            .filter((link) => link.record_id === record.id && link.active)
            .map((link) => link.file_id)
        : undefined;
      body.append(
        recordVersionView(
          ctx,
          { ...record, fileIds },
          record.title,
          snapshot.files || [],
        ),
      );
      if (record.step_snapshot)
        body.append(
          information("Step when recorded", [
            ["Title", record.step_snapshot.title],
            ["Checklist Note", record.step_snapshot.body],
            ["Detailed Note", record.step_snapshot.detailed_note],
          ]),
        );
      const captured = snapshot.record_events?.find(
          (entry) => entry.payload.record_id === record.id,
        ),
        config = snapshot.configurations?.find(
          (row) => row.id === record.configuration_id,
        );
      const context =
        captured?.payload.record_context ||
        legacyRecordContext(config?.snapshot);
      if (context)
        body.append(
          buildContextView(
            context,
            context.legacy
              ? "Build context from legacy snapshot"
              : "Build context when recorded",
            config?.snapshot,
          ),
        );
      if (config) {
        const tested = window.BSUI.section({
          title: "Configuration when recorded",
        });
        tested.body.append(
          node("p", projectHelp.testedConfiguration),
          configurationView(config, undefined, { includeBuild: !context }),
        );
        body.append(tested.root);
      }
      for (const edit of snapshot.record_events?.filter(
        (entry) => entry.payload.edited_record_id === record.id,
      ) || []) {
        const saved = window.BSUI.section({ title: edit.title }),
          versions = edit.payload.record_edit;
        if (versions)
          saved.body.append(
            recordVersionView(
              ctx,
              versions.before,
              "Before edit",
              snapshot.files || [],
            ),
            recordVersionView(
              ctx,
              versions.after,
              "After edit",
              snapshot.files || [],
            ),
            information("Edit information", [
              ["Edited by", edit.payload.actor_id],
              ["Recorded", new Date(edit.created_at).toLocaleString()],
            ]),
          );
        if (edit.payload.record_structure) {
          const { before, after } = edit.payload.record_structure;
          saved.body.append(
            information("Entry location changed", [
              [
                "Previous parent entry",
                before.parent_title || "Top-level entry",
              ],
              ["New parent entry", after.parent_title || "Top-level entry"],
            ]),
          );
        }
        body.append(saved.root);
      }
      render(record.id, body);
      target.append(section.root);
    }
  }
  render(null, body);
}

export function savedPartView(ctx, event, configuration) {
  const snapshot = event.payload.snapshot,
    body = node("div", "", "project-stack");
  renderHistoryEntryDetails(event.payload.entryDetails, body, {
    ui: window.BSUI,
    archive: event.type === "archived",
    imageUrlFor: (id) => projectPhotoUrl(ctx.projectId, id, "thumb"),
  });
  if (!snapshot) {
    if (configuration) body.append(configurationView(configuration));
    return body;
  }
  if (!snapshot.scope)
    body.append(configurationView({ snapshot }, "Saved part information"));
  for (const step of snapshot.scope ? [] : snapshot.steps || [])
    body.append(
      information(step.title, [
        ["Group", step.is_group ? "Yes" : null],
        [
          "Parent instruction",
          snapshot.steps.find((row) => row.id === step.parent_id)?.title,
        ],
        ["Checklist Note", step.body],
        ["Detailed Note", step.detailed_note],
        ["State", step.retired_at ? "Retired" : null],
      ]),
    );
  appendSavedRecords(ctx, body, snapshot);
  for (const child of snapshot.parts || []) {
    const section = window.BSUI.section({
      title: partLabel(child.item, child.item.name),
      role: "saved-subassembly-part",
    });
    section.body.append(
      configurationView({ snapshot: child }, "Saved component"),
    );
    for (const step of child.steps || [])
      section.body.append(
        information(step.title, [
          ["Checklist Note", step.body],
          ["Detailed Note", step.detailed_note],
          ["State", step.retired_at ? "Retired" : null],
        ]),
      );
    appendSavedRecords(ctx, section.body, child);
    for (const file of child.files || [])
      section.body.append(fileLink(ctx, file));
    body.append(section.root);
  }
  for (const file of snapshot.files || []) body.append(fileLink(ctx, file));
  return body;
}
