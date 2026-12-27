import { section, button } from "./ui.js";
import { node, field, checkbox } from "./workshop-ui.js";
import { partHref, assemblyQuoteHref } from "./part-links.js";
import { readControl } from "./part-page-mode.js";
import { featureVisibility } from "./feature-visibility.js";

function quoteLink(host, projectId, itemId) {
  const features = featureVisibility();
  if (!features.inventory || !features.production) return;
  const link = node("a", "Quote configuration");
  link.href = assemblyQuoteHref({ projectId, itemId });
  host.append(link);
}

export function buildSummary(ctx, item) {
  const { name, masterNumber, projectId, itemId } = item.fields.assemblyBuild;
  const records = ctx.client.state.libraryItems;
  const master = records.find(
    (r) => r.projectId === projectId && r.itemId === itemId,
  );
  const summary = node("div", "", "ui-actions assembly-note");
  summary.append(
    node("strong", name + " · " + masterNumber + " configuration"),
  );
  if (master) {
    const link = node("a", "Open template");
    link.href = partHref(master);
    summary.append(link);
  }
  quoteLink(summary, ctx.projectId, item.id);
  return summary;
}

export function configurationSection(ctx, item, occ) {
  const spec = item.fields.assemblyConfig;
  const panel = section({
    title: "Configurations",
    role: "assembly-configurations",
    count: spec?.builds.length,
    countLabel: ["build", "builds"],
  });
  const state = ctx.client.state;
  const revision = state.project.revision;
  const rootId = spec?.rootId || occ.id;
  const { body, root } = panel;
  body.classList.add("assembly-config");
  let busy = false;
  function read() {
    const intro = node("div", "", "ui-actions");
    const edit = readControl(
      button(
        spec ? "Edit configurations" : "Set up configurations",
        async () => {
          if (busy) return;
          if (document.querySelector("[data-unsaved-page-edit]")) {
            ctx.notify("Save or cancel your current edits first.");
            return;
          }
          busy = true;
          edit.disabled = true;
          try {
            // Keep the group and routing editors out of ordinary part opens.
            const { editConfigurations } =
              await import("./assembly-config-editor.js");
            if (!body.isConnected) return;
            body.closest(".project-part-page")?.bsEditPage?.();
            editConfigurations({
              ctx,
              item,
              rootId,
              revision,
              body,
              close: read,
              // Reuse the loaded controls without another shared chunk on the parts page.
              controlsKit: { node, field, checkbox, button },
            });
          } catch (e) {
            ctx.notify(e.message);
          } finally {
            busy = false;
            edit.disabled = false;
          }
        },
        { small: true, variant: "primary" },
      ),
    );
    intro.append(
      edit,
      node(
        "span",
        spec
          ? "Number a configuration to use it in an assembly or track its stock."
          : "Use an untracked, unreleased assembly as a template. For existing stock or releases, create a separate assembly first.",
        "muted",
      ),
    );
    body.replaceChildren(intro);
    for (const build of spec?.builds || []) {
      const linked = state.libraryItems.find(
        (r) => r.projectId === ctx.projectId && r.itemId === build.itemId,
      );
      const card = node("div", "", "assembly-card");
      const title = node("div", "", "ui-actions");
      const heading = node("strong", build.name);
      title.append(heading);
      if (build.id === spec.defaultId)
        title.append(node("span", "Default", "assembly-tag"));
      if (linked) {
        const link = node("a", linked.part_number);
        link.href = partHref(linked);
        title.append(link);
        quoteLink(title, ctx.projectId, linked.itemId);
      } else
        title.append(
          node(
            "span",
            build.itemId ? "Part unavailable" : "Plan only",
            "muted",
          ),
        );
      const summary = node("details");
      summary.append(
        node(
          "summary",
          build.components.length +
            " component lines · " +
            build.operationIds.length +
            " operations",
        ),
      );
      const list = node("ul");
      for (const part of build.components) {
        const row = state.occurrences.find((r) => r.id === part.occurrenceId);
        const child = state.items.find((i) => i.id === row?.item_id);
        const name = child
          ? [child.part_number, child.name].filter(Boolean).join(" · ")
          : "Original component unavailable";
        // A shared child can predate its template. Read the option name from
        // its original so two placements with different builds stay distinct.
        const pin =
          part.buildId &&
          state.libraryLinks?.find((p) => p.item_id === child?.id);
        const spec =
          (pin &&
            state.libraryItems.find(
              (i) =>
                i.projectId === pin.source_project_id &&
                i.itemId === pin.source_item_id,
            )?.assemblyConfig) ||
          child?.fields?.assemblyConfig;
        const nested = spec?.builds.find((b) => b.id === part.buildId);
        list.append(
          node(
            "li",
            name +
              (nested ? " · " + nested.name : "") +
              " × " +
              part.quantity +
              " " +
              (row?.unit || ""),
          ),
        );
      }
      for (const id of build.operationIds) {
        const op = item.fields.manufacturing?.operations.find(
          (op) => op.id === id,
        );
        list.append(node("li", op?.title || "Original operation unavailable"));
      }
      summary.append(list);
      card.append(title, summary);
      body.append(card);
    }
  }
  read();
  return root;
}
