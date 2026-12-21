import { featureVisibility } from "./feature-visibility.js";
import { dataTable } from "./data-table.js";
import { node, field } from "./workshop-ui.js";
import { editable } from "./project-editors.js";
import {
  appendDetailFields,
  detailValues,
  detailsGroup,
} from "./project-details-fields.js";
import { emptyOverview, normalizeOverview } from "./project-overview-model.js";
import { projectLabel } from "./project-identity.js";
import { usesExtendedNumbers } from "./project-numbering.js";
import {
  developmentTest,
  testStatuses,
  testStatusLabel,
} from "./project-development-model.js";
import { getTeam } from "./team-client.js";
import { departmentNames } from "./manufacturing/departments.js";
import { projectNameConfirmation } from "./project-name-confirmation.js";

const button = (...args) => window.BSUI.button(...args);
const open = (ctx, id, view = "development") => ctx.navigate(id, null, view);
const link = (ctx, id, name) => {
  const a = node("a", name);
  a.href =
    "/project.html?" +
    new URLSearchParams({ project: id, view: "development" });
  a.onclick = (e) => {
    if (!e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      open(ctx, id);
    }
  };
  return a;
};
export function developmentPages(ctx, view) {
  const project = ctx.client.state.project,
    test = developmentTest(project);
  const pages = [];
  if (test)
    pages.push([
      button("Test details", () => open(ctx, project.id)),
      view === "development",
    ]);
  if (test?.parentId)
    pages.push([
      button("Parent project", () =>
        open(ctx, test.parentId, "development-tests"),
      ),
      false,
    ]);
  else
    pages.unshift([
      button("Tests & Development", () =>
        open(ctx, project.id, "development-tests"),
      ),
      view === "development-tests" || (!test && view === "development"),
    ]);
  return pages;
}

// Keep independently recorded text on older tests, even when it differs
// from the project's goal or plan. New tests use the project fields only.
function previousTestFields(test) {
  return [
    ["objective", "Objective"],
    ["procedure", "Test procedure"],
  ].filter(([key]) => test[key]);
}

async function testEditor(ctx, existing = null) {
  const project = ctx.client.state.project,
    id = existing ? project.id : crypto.randomUUID();
  const team = featureVisibility().team ? await getTeam() : null;
  const draft = existing
    ? structuredClone(existing)
    : {
        parentId: project.id,
        status: "not-started",
        department: "",
        assigneeId: "",
      };
  const name = { value: existing ? project.name : "" };
  const editor = editable(
    ctx,
    existing ? "Edit test" : "New test",
    existing ? "Save test" : "Create test",
    () => ({
      name: name.value,
      developmentTest: draft,
      ...(details.changed() && { projectDetails: details.collect() }),
      ...(!existing && {
        prefix: project.prefix,
        digits: project.digits,
        ...(usesExtendedNumbers(project) && { extendedNumbering: true }),
        ...(featureVisibility().team && { owner_name: project.owner_name }),
      }),
    }),
    async (data, token) => {
      await ctx.client.write(
        id,
        "",
        existing ? "PATCH" : "POST",
        data,
        existing ? token : null,
      );
      if (!existing) await open(ctx, id);
    },
    {
      beforeSave: projectNameConfirmation(
        ctx,
        id,
        () => nameField.querySelector("input"),
        existing ? project.name : null,
      ),
    },
  );
  const nameField = field("Test name", name.value, (v) => (name.value = v), {
    required: true,
  });
  nameField.querySelector("input").maxLength = 180;
  const department = field(
    "Department",
    draft.department,
    (v) => (draft.department = v),
    {
      placeholder: "Optional, e.g. Electrical",
    },
  );
  editor.fields.append(
    nameField,
    field("Status", draft.status, (v) => (draft.status = v), {
      options: testStatuses.map((v) => ({
        value: v,
        label: testStatusLabel(v),
      })),
    }),
  );
  if (team) {
    editor.fields.append(
      department,
      field("Assigned to", draft.assigneeId, (v) => (draft.assigneeId = v), {
        options: [
          { value: "", label: "Unassigned" },
          ...team.people
            .filter((p) => !p.archived || p.id === draft.assigneeId)
            .map((p) => ({
              value: p.id,
              label: p.name + (p.archived ? " (archived)" : ""),
            })),
        ],
      }),
    );
    const input = department.querySelector("input");
    const choices = node("datalist");
    choices.id = "test-departments-" + id;
    for (const v of departmentNames(team.people, [draft])) {
      const option = node("option");
      option.value = v;
      choices.append(option);
    }
    input.setAttribute("list", choices.id);
    editor.fields.append(choices);
  }
  editor.fields.classList.add("project-details-editor");
  const overview = existing
    ? normalizeOverview(project.overview)
    : emptyOverview();
  const details = appendDetailFields(editor.fields, detailValues(overview), {
    forTest: true,
  });
  function testField(key, label) {
    const row = field(label, draft[key] || "", (v) => (draft[key] = v), {
      type: "textarea",
    });
    row.lastElementChild.maxLength = 12000;
    row.lastElementChild.rows = 2;
    return row;
  }
  const previous = previousTestFields(draft);
  if (previous.length) {
    const notes = detailsGroup("Original test notes", "test-notes");
    for (const [key, label] of previous)
      notes.body.append(testField(key, label));
    editor.fields.append(notes.body);
  }
  const results = detailsGroup("Results", "test-results");
  results.body.append(
    testField("results", "Test results"),
    testField("conclusion", "Conclusion"),
  );
  editor.fields.append(results.body);
}
async function attachExisting(ctx) {
  const parent = ctx.client.state.project;
  const { projects } = await ctx.client.request("");
  const available = projects.filter(
    (p) =>
      p.id !== parent.id &&
      !p.test_parent_id &&
      !p.archived_at &&
      !p.deletion_state &&
      !projects.some((c) => c.test_parent_id === p.id),
  );
  let id = "";
  const editor = editable(
    ctx,
    "Move existing project into Tests & Development",
    "Move project",
    () => id,
    async (target) => {
      const row = available.find((p) => p.id === target);
      if (!row) throw Error("Choose a project.");
      const { projects: snapshot } = await ctx.client.request(
        "/" + target + "/development",
      );
      const prior = snapshot.find((p) => p.id === target)?.test;
      await ctx.client.write(
        target,
        "",
        "PATCH",
        {
          developmentTest: {
            ...prior,
            parentId: parent.id,
            status: row.test_status || "not-started",
          },
        },
        row.revision,
      );
    },
  );
  editor.fields.append(
    node(
      "p",
      "The project keeps its number, files, components, records and history. Its BOM remains separate.",
    ),
    field("Existing project", id, (v) => (id = v), {
      required: true,
      options: [
        { value: "", label: "Choose project" },
        ...available.map((p) => ({ value: p.id, label: projectLabel(p) })),
      ],
    }),
  );
}
async function promote(ctx) {
  const id = ctx.projectId;
  if (
    !(await window.BSDialogs.confirm(
      "Return this test to the main Projects list? All records and its project number are retained.",
      { title: "Make standalone project", confirmLabel: "Make standalone" },
    ))
  )
    return;
  await ctx.client.write(id, "", "PATCH", { developmentTest: null });
  await ctx.navigate(id);
}
export async function renderDevelopment(ctx, main, list = false) {
  const project = ctx.client.state.project,
    test = list ? null : developmentTest(project);
  const wrap = (fn) => async () => {
    try {
      await fn();
    } catch (e) {
      ctx.notify(e.message);
    }
  };
  const section = window.BSUI.section({
    title: test ? "Test details" : "Tests & Development",
    open: true,
  });
  main.append(section.root);
  const actions = node("div", "", "ui-actions");
  section.body.append(actions);
  if (test) {
    const team = featureVisibility().team ? await getTeam() : null;
    const person = team?.people.find((p) => p.id === test.assigneeId);
    if (!project.archived_at)
      actions.append(
        button(
          "Edit test",
          wrap(() => testEditor(ctx, test)),
          { variant: "primary" },
        ),
        ...(test.parentId
          ? [
              button(
                "Make standalone project",
                wrap(() => promote(ctx)),
              ),
            ]
          : []),
        button(
          test.status === "complete" ? "Reopen" : "Complete",
          wrap(async () => {
            await ctx.client.write(
              project.id,
              "",
              "PATCH",
              {
                developmentTest: {
                  ...test,
                  status:
                    test.status === "complete" ? "in-progress" : "complete",
                },
              },
              project.revision,
            );
            await ctx.refresh();
          }),
        ),
      );
    actions.append(
      button("Open project records", () => ctx.navigate(project.id)),
    );
    const info = node("dl");
    const overview = normalizeOverview(project.overview);
    for (const [label, value] of [
      ["Status", testStatusLabel(test.status)],
      ["Department", team && (test.department || "Direct")],
      ["Assigned to", team && (person?.name || "Unassigned")],
      ["Short description", overview.shortSummary],
      ["Description", overview.description],
      ["Tags", overview.tags.join(", ")],
      ["Goal", overview.intent?.goal],
      ["Success criteria", overview.intent?.success],
      ["Plan", overview.intent?.plan],
      ...previousTestFields(test).map(([key, label]) => [label, test[key]]),
      ["Test results", test.results],
      ["Conclusion", test.conclusion],
    ]) {
      if (!value) continue;
      const row = node("div", "", "field-row field-row--read");
      const description = node("dd", value);
      description.style.whiteSpace = "pre-wrap";
      row.append(node("dt", label), description);
      info.append(row);
    }
    section.body.append(info);
  } else {
    if (!project.archived_at)
      actions.append(
        button(
          "New test",
          wrap(() => testEditor(ctx)),
          { variant: "primary" },
        ),
        button(
          "Move existing project",
          wrap(() => attachExisting(ctx)),
        ),
      );
    const { projects } = await ctx.client.request(
        "/" + project.id + "/development",
      ),
      children = projects.filter((p) => p.id !== project.id);
    if (!children.length) {
      section.body.append(node("p", "No tests yet.", "muted"));
      return;
    }
    const team = featureVisibility().team ? await getTeam() : null;
    const table = dataTable(
      "Development tests",
      ["Test", ...(team ? ["Department", "Assigned to"] : []), "Status"],
      { striped: true },
    );
    for (const row of children)
      table.append([
        link(ctx, row.id, projectLabel(row)),
        ...(team
          ? [
              row.test.department || "Direct",
              team.people.find((p) => p.id === row.test.assigneeId)?.name ||
                "Unassigned",
            ]
          : []),
        testStatusLabel(row.test.status),
      ]);
    section.body.append(table.root);
  }
}
