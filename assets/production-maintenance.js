import { node } from "./workshop-ui.js";

export function productionMaintenance() {
  const pane = window.BSUI.section({
    title: "Production data reset",
    role: "production-reset",
  });
  const result = node("div");
  result.setAttribute("role", "status");
  const review = window.BSUI.button("Review production data", () => run());
  const text = "RESET PRODUCTION";
  const keep = [
    "projects",
    "parts",
    "people",
    "files",
    "assemblySteps",
    "projectRecords",
    "signedReleasesWithManufacturing",
    "lessons",
    "knowledgeTiles",
  ];
  async function run(input) {
    review.disabled = true;
    result.textContent = input
      ? "Verifying a new whole-site backup before clearing production data…"
      : "Checking current data…";
    try {
      const response = await fetch("/api/production-reset", {
        cache: "no-store",
        ...(input && {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(input),
        }),
      });
      const data = await response.json();
      if (!response.ok) throw Error(data.error);
      if (data.completed) {
        result.textContent =
          "Production reset complete. Verified backup size " +
          data.backupBytes.toLocaleString() +
          " bytes. Reload settings to see the changes.";
        return;
      }
      const rows = Object.entries(data.counts);
      result.replaceChildren();
      for (const retained of [false, true]) {
        const group = node("ul");
        for (const [key, qty] of rows)
          if (keep.includes(key) === retained)
            group.append(
              node(
                "li",
                key.replace(/([A-Z])/g, " $1").toLowerCase() + " · " + qty,
              ),
            );
        result.append(node("strong", retained ? "Keep" : "Clear"), group);
      }
      const label = node("label", "Type " + text + " to confirm");
      const field = node("input", "", "ui-control");
      field.autocomplete = "off";
      const confirm = window.BSUI.button(
        "Verify backup and reset production",
        () => run({ token: data.token, confirmation: field.value }),
      );
      confirm.disabled = true;
      field.oninput = () => (confirm.disabled = field.value !== text);
      label.append(field);
      result.append(label, confirm);
    } catch (e) {
      result.textContent = e.message;
    } finally {
      review.disabled = false;
    }
  }
  pane.body.append(
    node(
      "p",
      "Clear manufacturing setups and settings, work orders, purchases, customer and internal orders, stock, vendor access and vendors. This affects every project. Parts, projects, files, knowledge, people and signed engineering history stay in place.",
    ),
    review,
    result,
  );
  return pane.root;
}
