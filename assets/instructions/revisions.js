import { node } from "../workshop-ui.js";
import { readControl } from "../part-page-mode.js";
import { partHistoryPrompt } from "../project-part-history.js";
import { savedPartView } from "../project-information.js?v=approved-instructions-20261129";
const button = (...args) => window.BSUI.button(...args);
export function revisions(ctx, item, step) {
  const section = window.BSUI.section({
      title: "Instruction revisions",
      role: "instruction-revisions",
      countLabel: ["saved", "saved"],
    }),
    list = node("div"),
    status = node("p"),
    more = button("Load earlier instruction revisions", () => load());
  status.setAttribute("role", "status");
  readControl(more);
  more.hidden = true;
  const create = button("Create a Revision", () =>
    partHistoryPrompt(ctx, item, create, {
      scope: step,
      path: "/steps/" + step.id + "/revisions",
    }),
  );
  section.body.append(
    node("p", "Working revision " + step.revision_level, "muted"),
    create,
    list,
    status,
    more,
  );
  let cursor = null,
    loaded = false,
    busy = false;
  const seen = new Set();
  async function load() {
    if (busy) return;
    busy = true;
    more.disabled = true;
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
            title: "Revision " + event.payload.level,
            role: "instruction-revision",
          }),
          date = node(
            "time",
            event.created_at.slice(0, 10),
            "ui-revision-date",
          );
        date.dateTime = event.created_at;
        entry.count.remove();
        entry.aside.remove();
        entry.header.classList.add("ui-revision-header");
        entry.header.append(
          date,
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
          try {
            const detail = await ctx.client.request(
              "/" + ctx.projectId + "/history/" + event.id,
            );
            entry.body.replaceChildren(savedPartView(ctx, detail.event));
            opened = true;
          } catch (error) {
            entry.body.replaceChildren(node("p", error.message));
          } finally {
            reading = false;
          }
        });
        list.append(entry.root);
      }
      more.hidden = !cursor;
      loaded = true;
      status.textContent = page.total ? "" : "No saved instruction revisions.";
    } catch (error) {
      status.textContent = error.message;
    } finally {
      busy = false;
      more.disabled = false;
    }
  }
  section.root.addEventListener("toggle", () => {
    if (section.root.open && !loaded) load();
  });
  return section.root;
}
