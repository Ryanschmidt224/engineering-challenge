import { node } from "./workshop-ui.js";
import { dataTable } from "./data-table.js";
import { projectLabel, projectNumber } from "./project-identity.js";

export function projectRenumberSection(ctx, project, clean, onSaved) {
  const section = window.BSUI.section({
    title: "Switch to project numbering",
    role: "renumber-project",
  });
  const { button } = window.BSUI;
  const status = node("p", "", "error"),
    review = node("div", "", "project-stack"),
    preview = button("Preview new numbers", load),
    nextPrefix = projectNumber(project) + "-",
    revision = project.revision;
  status.setAttribute("role", "alert");
  section.body.append(
    node(
      "p",
      "Review the change to " +
        nextPrefix +
        " before applying it. Previous numbers stay in history. Files in Dropbox and CAD properties stay unchanged.",
    ),
    preview,
    status,
    review,
  );

  function checkSettings() {
    if (!clean()) throw Error("Save or cancel your settings changes first.");
    if (ctx.client.state.project.id !== project.id || !section.root.isConnected)
      throw Error("Reopen the project to review its numbers.");
  }

  async function load() {
    preview.disabled = true;
    review.replaceChildren();
    status.textContent = "";
    try {
      checkSettings();
      const plan = await ctx.client.request("/" + project.id + "/renumber");
      if (plan.revision !== revision || plan.prefix !== nextPrefix)
        throw Error(
          "The project changed. Reload it before reviewing the numbers.",
        );
      const table = dataTable("Proposed numbers", ["Item", "Current", "New"]);
      for (const change of plan.changes)
        table.append([change.name, change.from, change.to]);
      if (plan.changes.length) review.append(table.root);
      if (plan.skipped.length) {
        const kept = dataTable("Unchanged numbers", [
          "Item",
          "Number",
          "Reason",
        ]);
        for (const row of plan.skipped)
          kept.append([row.name, row.number, row.reason]);
        review.append(node("h3", "Unchanged"), kept.root);
      }
      const apply = button(
        "Apply project numbering",
        async () => {
          preview.disabled = apply.disabled = true;
          status.textContent = "";
          try {
            checkSettings();
            const count = plan.changes.length;
            const description =
              "Set the prefix to " +
              plan.prefix +
              " and change " +
              count +
              (count === 1 ? " item number" : " item numbers") +
              " in " +
              projectLabel(project) +
              "?";
            if (
              !(await window.BSConfirmation.open({
                title: "Confirm project numbering",
                message: description,
                confirmLabel: "Apply numbers",
              }))
            )
              return;
            checkSettings();
            const { prefix, previousPrefix, changes } = plan;
            await ctx.client.write(
              project.id,
              "/renumber",
              "POST",
              { prefix, previousPrefix, changes },
              revision,
            );
            onSaved();
            if ((await ctx.refresh()) === false)
              throw Error(
                "Numbers saved. Reload the project to see the changes.",
              );
            ctx.client.acknowledge(project.id);
            ctx.notify(
              "Project numbering updated for " + projectNumber(project) + ".",
            );
          } catch (error) {
            status.textContent = error.message;
          } finally {
            preview.disabled = apply.disabled = false;
          }
        },
        { variant: "primary" },
      );
      review.append(apply);
    } catch (error) {
      status.textContent = error.message;
    } finally {
      preview.disabled = false;
    }
  }
  return section.root;
}
