import { buildTestEntryDate } from "./project-build-test-log.js";
import { testLimitationsLabel } from "./project-record-model.js";
import { node, field } from "./workshop-ui.js";
import { projectHomeData, matchesTask } from "./project-home-model.js";
import { partLabel } from "./project-presentation.js";
import { systemLabel } from "./system-labels.js";
import { homeCard, homeStat } from "./project-home-overview.js";
import { attentionNoteButton } from "./project-attention.js";
import { attentionFlag, attentionIndicator } from "./attention-ui.js";
export function projectHomeStatus(ctx) {
  const { tasks, complete, notStarted, attention, overview } = projectHomeData(
      ctx.client.state,
    ),
    root = node("div", "", "project-home-status"),
    stats = node("div", "", "project-home-stats");
  stats.append(
    homeStat(
      "Items complete",
      complete + " / " + tasks.length,
      "Active placements, not total quantity",
    ),
    homeStat("Not started", String(notStarted), "Active placements"),
    homeStat("Needs attention", String(attention), "Flagged active placements"),
  );
  root.append(stats);
  const work = homeCard("Project tasks"),
    list = node("div");
  const render = (filter) => {
    list.replaceChildren();
    for (const task of tasks.filter((row) => matchesTask(row, filter))) {
      const row = node("div", "", "project-home-task"),
        identity = node("div"),
        open = window.BSUI.button(
          partLabel(task.item),
          () =>
            ctx.navigate(
              ctx.projectId,
              task.item.id,
              "part",
              task.placement.id,
            ),
          { variant: "quiet" },
        );
      identity.append(open, node("small", task.path, "muted"));
      const status = node("div", "", "project-home-task-state");
      status.append(
        node("span", systemLabel(task.placement.build_status), "ui-chip"),
      );
      if (task.placement.attention) {
        status.append(attentionIndicator());
        if (task.placement.attention_note)
          status.append(
            attentionNoteButton(ctx, () => task.placement.attention_note),
          );
      }
      row.append(identity, status);
      list.append(row);
    }
    if (!list.children.length)
      list.append(
        node(
          "p",
          tasks.length
            ? "No tasks match this filter."
            : "No active project tasks recorded.",
          "muted",
        ),
      );
  };
  work.append(
    field("Show tasks", "all", render, {
      options: [
        { value: "all", label: "All tasks" },
        { value: "attention", label: "Needs attention" },
        ...["not_started", "in_progress", "ordered", "complete"].map(
          (value) => ({ value, label: systemLabel(value) }),
        ),
      ],
    }),
    list,
  );
  render("all");
  root.append(work);
  if (overview.intent?.plan) {
    const plan = homeCard("Work plan");
    plan.append(node("p", overview.intent.plan));
    root.append(plan);
  }
  const milestones = homeCard("Build & test log");
  if (!overview.milestones.length)
    milestones.append(node("p", "No build or test entries yet.", "muted"));
  for (const milestone of overview.milestones) {
    const row = node("article", "", "project-home-milestone");
    const title = node("h4", milestone.title);
    if (milestone.attention) title.append(" ", attentionFlag());
    row.append(title, node("small", buildTestEntryDate(milestone), "muted"));
    for (const [label, value] of [
      ["Notes", milestone.significance],
      [testLimitationsLabel, milestone.limitations],
      ["Result", milestone.result],
    ])
      if (value) row.append(window.BSUI.fieldRow(label, value).root);
    milestones.append(row);
  }
  root.append(milestones);
  return root;
}
