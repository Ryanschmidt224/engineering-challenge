import { node } from "./workshop-ui.js";
import { itemIcon } from "./item-icon.js";
import { rememberMenu } from "./feature-visibility.js";
import { sections } from "./navigation-pages.js";
import {
  loadNavigationPreferences,
  saveNavigationPreferences,
} from "./navigation-preferences.js";

function action(label, run) {
  const control = node("button", label, "ui-button ui-button--small");
  control.type = "button";
  control.onclick = run;
  return control;
}

function changedPins(ids, id) {
  return {
    pins: ids.includes(id) ? ids.filter((key) => key !== id) : [...ids, id],
  };
}

export function togglePin(previous, ids, id) {
  return saveNavigationPreferences(previous, changedPins(ids, id));
}

// A pin toggles one page, even if it belongs to a department the current
// person can't edit. Saving a layout never changes their department grants.
export async function navigationDialog(
  mode,
  visible,
  ordered,
  previous,
  received,
) {
  if (document.querySelector("dialog:modal")) return;
  const dialog = node("dialog", "", "bs-dialog ui-page-picker");
  const top = node("div", "", "ui-picker-top");
  const heading = node("h2");
  const status = node("p", "", "ui-picker-notice");
  status.setAttribute("role", "status");
  const content = node("div", "", "ui-picker-content");
  const switchMode = action("", () => {
    mode = mode === "resources" ? "edit" : "resources";
    draw();
    content.scrollTop = 0;
  });
  const close = action("Done", () => dialog.close());
  top.append(heading, switchMode, close);
  dialog.append(top, status, content);
  const dismiss = () => dialog.close();
  window.addEventListener("bs:owner-session-changed", dismiss);
  window.addEventListener("pagehide", dismiss);
  dialog.addEventListener("close", () => {
    window.removeEventListener("bs:owner-session-changed", dismiss);
    window.removeEventListener("pagehide", dismiss);
    dialog.remove();
  });
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
    if (event.target.closest("a")) {
      rememberMenu(event);
      dialog.close();
    }
  });
  document.body.append(dialog);
  dialog.showModal();
  let saved = previous;
  async function update(changes, focus) {
    content.inert = switchMode.disabled = close.disabled = true;
    dialog.oncancel = (e) => e.preventDefault();
    status.textContent = "Saving…";
    try {
      saved = await saveNavigationPreferences(saved, changes);
      status.textContent = "";
    } catch (problem) {
      if (problem.latest) saved = problem.latest;
      status.textContent = problem.message;
    } finally {
      content.inert = switchMode.disabled = close.disabled = false;
      dialog.oncancel = null;
      draw();
      content
        .querySelector('[data-focus="' + focus + '"]')
        ?.focus({ preventScroll: true });
    }
  }
  function draw() {
    const edit = mode === "edit";
    heading.textContent = edit ? "Edit pins" : "Resources";
    dialog.setAttribute("aria-label", heading.textContent);
    switchMode.textContent = edit ? "Resources" : "Edit pins";
    switchMode.disabled = !saved;
    content.replaceChildren();
    const pages = visible(),
      pins = ordered();
    const groups = (
      edit
        ? Object.keys(sections)
        : ["resources", "knowledge", "departments", "overviews"]
    )
      .map((key) => [
        key,
        pages.filter(
          (p) =>
            p.section === key ||
            (key === "overviews" &&
              ["order-overview", "production-overview", "shipping"].includes(
                p.id,
              )) ||
            (!edit && key === "departments" && p.id.startsWith("department-")),
        ),
      ])
      .filter(([, list]) => list.length);
    function toggle(page) {
      const pinned = pins.includes(page.id);
      const control = action("", () =>
        update(changedPins(pins, page.id), "pin-" + page.id),
      );
      control.classList.add("ui-pin-toggle");
      control.append(itemIcon("pin"));
      control.dataset.focus = "pin-" + page.id;
      control.title = (pinned ? "Unpin " : "Pin ") + page.label;
      control.setAttribute("aria-label", control.title);
      control.setAttribute("aria-pressed", String(pinned));
      return control;
    }
    if (edit && saved) {
      const home = node("label", "Start page", "ui-picker-home");
      const select = node("select", "", "ui-control");
      select.dataset.focus = "home";
      select.add(new Option("Use default", ""));
      for (const [key, list] of groups) {
        const group = node("optgroup");
        group.label = sections[key];
        for (const page of list) group.append(new Option(page.label, page.id));
        select.append(group);
      }
      if (saved.home && !pages.some((p) => p.id === saved.home))
        select.add(new Option("Saved page (feature off)", saved.home));
      select.value = saved.home || "";
      select.onchange = () => update({ home: select.value || null }, "home");
      home.append(select);
      const order = node("div", "", "ui-picker-order");
      const reset = action("Reset pins", () => update({ pins: null }, "reset"));
      reset.dataset.focus = "reset";
      order.append(node("h3", "Pinned pages"), reset);
      content.append(home, order);
      // Retain paused pages in the stored order so re-enabling a feature
      // restores its pins, even after other shortcuts have been rearranged.
      const shown = pins
        .map((id) => pages.find((p) => p.id === id))
        .filter(Boolean);
      if (!shown.length)
        content.append(
          node("p", "Choose a pin below to add your first shortcut."),
        );
      const pinned = node("nav");
      pinned.setAttribute("aria-label", "Pinned pages");
      content.append(pinned);
      shown.forEach((page, index) => {
        const row = node("div", "", "ui-picker-row");
        const link = node("a", page.label);
        link.href = page.href;
        row.append(link);
        for (const [offset, mark, direction] of [
          [-1, "↑", "up"],
          [1, "↓", "down"],
        ]) {
          const target = shown[index + offset];
          const move = action(mark, () => {
            const next = [...pins],
              a = next.indexOf(page.id),
              b = next.indexOf(target.id);
            [next[a], next[b]] = [next[b], next[a]];
            update(
              { pins: next },
              page.id +
                "-" +
                (shown[index + offset * 2]
                  ? direction
                  : offset === 1
                    ? "up"
                    : "down"),
            );
          });
          move.title = "Move " + page.label + " " + direction;
          move.setAttribute("aria-label", move.title);
          move.dataset.focus = page.id + "-" + direction;
          move.disabled = !target;
          row.append(move);
        }
        const remove = action("×", () =>
          update(
            { pins: pins.filter((id) => id !== page.id) },
            "pin-" + page.id,
          ),
        );
        remove.setAttribute("aria-label", "Remove " + page.label);
        row.append(remove);
        pinned.append(row);
      });
    }
    const grid = node("div", "", "ui-picker-grid");
    for (const [key, list] of groups) {
      const area = node("section");
      area.append(
        node(
          "h3",
          key === "resources"
            ? "Directories & settings"
            : sections[key] || "Overviews",
        ),
      );
      for (const page of list) {
        const row = node("div", "", "ui-picker-row");
        const link = node(
          "a",
          key === "overviews" ? page.label + " overview" : page.label,
        );
        link.href = page.href;
        row.append(link);
        if (saved) row.append(toggle(page));
        area.append(row);
      }
      grid.append(area);
    }
    content.append(grid);
  }
  draw();
  if (!saved) {
    try {
      saved = await loadNavigationPreferences();
      if (!dialog.open) return;
      received(saved);
    } catch (problem) {
      status.textContent = problem.message;
    }
    draw();
  }
}
