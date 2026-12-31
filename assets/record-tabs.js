import { node } from "./workshop-ui.js";

let serial = 0;

// Only the active panel is visible. Keep the original elements alive so
// switching tabs cannot discard a pending edit or start a second upload.
export function recordTabs(host, label, sections, selected, onChange) {
  const id = "record-" + ++serial;
  const bar = node("div", "", "record-bar");
  const tabs = node("div", "", "record-tabs");
  tabs.setAttribute("role", "tablist");
  tabs.setAttribute("aria-label", label);
  const jump = node("select", "", "record-jump");
  jump.dataset.pageRead = "";
  jump.setAttribute("aria-label", "All " + label.toLowerCase());
  const picker = node("label", "⋯", "record-picker");
  picker.append(jump);
  bar.append(tabs, picker);
  host.append(bar);
  const buttons = sections.map(({ key, title, panel, attention, href }, i) => {
    const button = node(href ? "a" : "button", title, "record-tab");
    if (href) button.href = href;
    else {
      button.type = "button";
      button.onclick = () => activate(i, true);
    }
    button.dataset.pageRead = "";
    button.setAttribute("role", "tab");
    button.id = id + "-tab-" + key;
    panel.id = id + "-panel-" + key;
    panel.dataset.recordPanel = key;
    panel.setAttribute("role", "tabpanel");
    panel.setAttribute("aria-labelledby", button.id);
    panel.tabIndex = 0;
    button.setAttribute("aria-controls", panel.id);
    if (attention) {
      const badge = node("span", "!", "record-attention");
      badge.setAttribute("aria-hidden", "true");
      button.setAttribute("aria-description", "Needs attention");
      button.append(badge);
    }
    button.onkeydown = (event) => {
      const n = sections.length;
      const index = {
        ArrowRight: (i + 1) % n,
        ArrowLeft: (i + n - 1) % n,
        Home: 0,
        End: n - 1,
      }[event.key];
      if (index === undefined || event.altKey || event.ctrlKey) return;
      event.preventDefault();
      activate(index, true);
    };
    jump.add(new Option(title, key));
    tabs.append(sections[i].decorate?.(button) ?? button);
    host.append(panel);
    return button;
  });
  let active = -1;
  function activate(index, focus = false) {
    if (!buttons[index] || index === active) return;
    // An editor can veto leaving. Keyboard and picker choices must follow
    // the same link as a click without selecting an empty panel first.
    if (focus && sections[index].href) {
      jump.selectedIndex = active;
      buttons[index].click();
      return;
    }
    active = index;
    sections.forEach(({ panel, setOpen }, i) => {
      const visible = i === index;
      buttons[i].tabIndex = visible ? 0 : -1;
      buttons[i].setAttribute("aria-selected", String(visible));
      panel.hidden = !visible;
      setOpen?.(visible);
    });
    jump.selectedIndex = index;
    // A task or a setup button can reveal a section temporarily. Only a
    // deliberate tab choice should change what opens on a page refresh.
    if (focus) {
      buttons[index].focus({ preventScroll: true });
      onChange?.(sections[index].key);
    }
    revealTab();
  }
  // A horizontal scroll here must never scroll a long order list or move
  // the page away from an operation or field opened by a direct link.
  function revealTab() {
    const button = tabs.children[active];
    const delta = button.offsetLeft - tabs.scrollLeft;
    if (delta < 0) tabs.scrollLeft += delta;
    else if (delta + button.offsetWidth > tabs.clientWidth)
      tabs.scrollLeft += delta + button.offsetWidth - tabs.clientWidth;
  }
  jump.onchange = () => activate(jump.selectedIndex, true);
  const resize = new ResizeObserver(() => {
    const overflow = tabs.scrollWidth > bar.clientWidth + 1;
    if (picker.hidden === overflow) picker.hidden = !overflow;
    revealTab();
  });
  resize.observe(bar);
  activate(
    Math.max(
      0,
      sections.findIndex((s) => s.key === selected),
    ),
  );
  return (key) => activate(sections.findIndex((s) => s.key === key));
}
