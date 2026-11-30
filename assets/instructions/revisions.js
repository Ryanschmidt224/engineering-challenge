import { beginActivity } from "../activity-feedback.js";
import { linkedDeleteControl } from "../catalog-unused-delete.js";
import { node } from "../workshop-ui.js";
import { readControl } from "../part-page-mode.js";
import { partHistoryPrompt } from "../project-part-history.js";
import { savedPartView } from "../project-information.js";
const button = (...args) => window.BSUI.button(...args);
export function revisions(ctx, item, step) {
  const section = window.BSUI.section({
      title: "Instruction history",
      role: "instruction-revisions",
      countLabel: ["saved", "saved"],
    }),
    list = node("div"),
    status = node("p"),
    more = button("Load earlier instruction history", () => load());
  status.setAttribute("role", "status");
  readControl(more);
  more.hidden = true;
  const create = button("Save dated copy", () =>
    partHistoryPrompt(ctx, item, create, {
      scope: step,
      path: "/steps/" + step.id + "/revisions",
    }),
  );
  section.body.append(create, list, status, more);
  let cursor = null,
    loaded = false,
    busy = false;
  const seen = new Set();
  async function load() {
    if (busy) return;
    busy = true;
    more.disabled = true;
    const finishActivity = beginActivity(
      section.body,
      "Loading instruction history…",
    );
    try {
      const query = new URLSearchParams({
          instruction: step.id,
          type: "instruction_revisions",
          limit: "20",
          ...(cursor ? { cursor } : {}),
        }),
        page = await ctx.client.request(
          "/" + ctx.projectId + "/history?" + query,
        );
      cursor = page.nextCursor;
      section.setCount(page.total);
      for (const event of page.entries) {
        if (seen.has(event.id)) continue;
        seen.add(event.id);
        const entry = window.BSUI.section({
            title: "",
            role: "instruction-revision",
          }),
          date = node(
            "time",
            new Date(event.created_at).toLocaleString(),
            "ui-revision-date",
          );
        date.dateTime = event.created_at;
        const deletion = linkedDeleteControl(
          "Delete revision",
          "Cannot delete because this saved revision is linked to the part’s history.",
        );
        deletion.dataset.pageEdit = "";
        entry.body.append(deletion);
        entry.title.append(date);
        entry.count.remove();
        entry.aside.remove();
        entry.header.append(
          node(
            "span",
            event.payload.entryDetails?.whatChanged || "",
            "ui-revision-change",
          ),
        );
        let opened = false,
          reading = false;
        entry.root.addEventListener("toggle", async () => {
          if (!entry.root.open || opened || reading) return;
          reading = true;
          const finishActivity = beginActivity(
            entry.body,
            "Loading saved instruction…",
          );
          try {
            const detail = await ctx.client.request(
              "/" + ctx.projectId + "/history/" + event.id,
            );
            entry.body.replaceChildren(
              savedPartView(ctx, detail.event),
              deletion,
            );
            opened = true;
          } catch (error) {
            entry.body.replaceChildren(node("p", error.message), deletion);
          } finally {
            finishActivity();
            reading = false;
          }
        });
        list.append(entry.root);
      }
      more.hidden = !cursor;
      loaded = true;
      status.textContent = page.total ? "" : "No saved instruction history.";
    } catch (error) {
      status.textContent = error.message;
    } finally {
      finishActivity();
      busy = false;
      more.disabled = false;
    }
  }
  section.root.addEventListener("toggle", () => {
    if (section.root.open && !loaded) load();
  });
  return section.root;
}
