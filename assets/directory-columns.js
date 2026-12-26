import {
  catalogSizing,
  fieldChoices,
  revealColumn,
} from "./catalog-columns.js";
import { enableColumnOrder } from "./catalog-column-order.js";
import { node } from "./workshop-ui.js";

export function directoryColumns({
  list,
  table,
  saved,
  render,
  remember,
  definitions,
  defaults,
  identity,
  availableField,
  caption,
  panelId,
  metrics,
  minWidth,
}) {
  const { button } = window.BSUI;
  const fields = new Map(definitions.map((field) => [field[0], field]));
  const valid = (keys) =>
    Array.isArray(keys) ? keys.filter((k) => fields.has(k)) : [];
  // Retain hidden fields in the order, including Owner while Team is off.
  let order = [...new Set([...valid(saved?.order), ...fields.keys()])];
  let visible = new Set(valid(saved?.visible));
  if (!identity.some((key) => visible.has(key))) visible = new Set(defaults);
  // Keep the original owner subtitle until the user configures Owner.
  let ownerCaption = saved?.ownerCaption !== false;
  const prefs = {
    widths: Object.fromEntries(
      [...fields.keys()]
        .filter((key) => Number.isFinite(saved?.widths?.[key]))
        .map((key) => [key, saved.widths[key]]),
    ),
  };
  const available = () =>
    order.filter((key) => availableField(key)).map((key) => fields.get(key));
  const selected = () => available().filter(([key]) => visible.has(key));
  const sizing = catalogSizing(table, prefs, remember, {
    viewport: list,
    ...metrics,
    minWidth: minWidth && ((key) => minWidth(key, visible)),
  });
  const toggle = button("Columns", () => show(panel.hidden));
  const panel = node("div", "", "item-options");
  panel.id = panelId;
  panel.setAttribute("role", "group");
  panel.setAttribute("aria-label", "Show columns");
  toggle.setAttribute("aria-controls", panel.id);
  const choices = node("div", "", "item-options-choices");
  const actions = node("div", "", "item-options-actions");
  const hint = node(
    "span",
    "Drag headers to reorder. Drag a divider to resize. Double-click to fit.",
    "muted",
  );
  const fit = button("Fit all", sizing.fitAll, { variant: "quiet" });
  const restore = button(
    "Restore defaults",
    () => {
      order = [...fields.keys()];
      visible = new Set(defaults);
      ownerCaption = true;
      prefs.widths = {};
      refreshChoices();
      render();
    },
    { variant: "quiet" },
  );
  actions.append(
    hint,
    fit,
    restore,
    button("Done", close, { variant: "primary" }),
  );
  panel.append(node("strong", "Show columns"), choices, actions);
  function show(open) {
    toggle.setAttribute("aria-expanded", String(open));
    panel.hidden = !open;
    if (open) refreshChoices();
    else choices.replaceChildren();
  }
  function close() {
    show(false);
    toggle.focus();
  }
  panel.onkeydown = (e) => {
    if (e.key === "Escape") close();
  };
  function refreshChoices() {
    if (panel.hidden) return;
    fieldChoices(
      choices,
      available(),
      visible,
      (key) => {
        if (key === caption) ownerCaption = false;
        render();
      },
      identity,
    );
  }
  show(false);
  return {
    toggle,
    panel,
    selected,
    get showOwnerCaption() {
      return (
        caption &&
        availableField(caption) &&
        ownerCaption &&
        !visible.has(caption)
      );
    },
    customColumns: () =>
      !ownerCaption ||
      visible.size !== defaults.length ||
      defaults.some((key) => !visible.has(key)) ||
      [...fields.keys()].some((key, i) => order[i] !== key),
    settings: () => ({
      order,
      visible: [...visible],
      widths: prefs.widths,
      ...(caption && { ownerCaption }),
    }),
    update(tiles, hasRows) {
      hint.hidden = fit.hidden = tiles;
      fit.disabled = !hasRows;
    },
    attach(head, columns) {
      sizing.setup(columns);
      enableColumnOrder(head, (from, to) => {
        const key = columns[from][0],
          index = order.indexOf(columns[to][0]);
        order.splice(order.indexOf(key), 1);
        order.splice(index, 0, key);
        const left = list.scrollLeft,
          top = list.scrollTop;
        refreshChoices();
        render();
        list.scrollLeft = left;
        list.scrollTop = top;
        const moved = head.cells[to];
        moved.querySelector("button").focus({ preventScroll: true });
        revealColumn(list, moved);
      });
    },
  };
}
