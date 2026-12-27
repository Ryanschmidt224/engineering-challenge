import { node } from "./workshop-ui.js";
import { button } from "./ui.js";
import { requestResult } from "./request-result.js";

export function manualNumberHint(row, endpoint) {
  const input = row.querySelector("input");
  input.placeholder = "Enter a prefix or full number";
  const box = node("div", "", "manual-number");
  const status = node("div", "", "manual-number-hint");
  status.setAttribute("role", "status");
  box.append(input, status);
  row.append(box);

  let series,
    loading = false;
  function render() {
    status.replaceChildren();
    const value = input.value.trim().toUpperCase();
    if (!value) return;
    const prefix = series?.has(value) ? value : value.replace(/\d+$/, "");
    if (!prefix || prefix.length > 10 || !/\p{L}/u.test(prefix)) return;
    if (loading) {
      status.append("Checking numbers…");
      return;
    }
    if (!series) {
      status.append(
        "Suggestion unavailable.",
        button("Retry", () => load(), { small: true }),
      );
      return;
    }
    // Numbers are only reserved on save. A new prefix follows the standard
    // part range, leaving the low numbers free for assemblies.
    const number = series.get(prefix) ?? prefix + "100";
    if (value === number) return;
    status.append(
      "Next available",
      button(
        "Use " + number,
        () => {
          input.value = number;
          input.dispatchEvent(new Event("input", { bubbles: true }));
          input.focus();
        },
        { small: true },
      ),
    );
  }
  input.addEventListener("input", render);
  async function load(refresh = false) {
    if (loading || (series && !refresh)) return;
    loading = true;
    render();
    try {
      const { hints } = await requestResult(
        endpoint + "?numberHints=1",
        { cache: "no-store", signal: AbortSignal.timeout(10000) },
        { valid: (data) => Array.isArray(data?.hints) },
      );
      series = new Map(hints.map(({ prefix, number }) => [prefix, number]));
    } catch {
      series = null;
    } finally {
      // The user may already have typed a different prefix. Only render
      // for the current input, never replace a manual value on response.
      loading = false;
      render();
    }
  }
  return { load };
}
