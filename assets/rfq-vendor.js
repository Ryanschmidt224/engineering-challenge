import {
  node,
  stack,
  split,
  sub,
  packageView,
  label,
  inviting,
  warn,
} from "./rfq-ui.js";
import { conversation, vendorQuotes } from "./rfq-dialogue.js";

// The vendor never uses the buyer's session, even when both views happen to
// be open in one browser. Refresh and posts always use this one invitation.
export function vendorRequest(token) {
  const host = document.querySelector("#vp-order"),
    error = document.querySelector("#vp-error"),
    refresh = document.querySelector("#vp-refresh"),
    notice = document.querySelector("#vp-notice"),
    help = document.querySelector(".vp-help");
  let revision,
    busy = false,
    pending;
  function unavailable() {
    refresh.hidden = help.hidden = true;
    error.textContent = notice.textContent = "";
    host.replaceChildren(
      node("h1", "Request unavailable"),
      node(
        "p",
        "Reopen the private invitation or ask the buyer for a current link.",
      ),
    );
  }
  if (!/^[\w-]{1,100}\.[a-f0-9]{64}$/.test(token)) return unavailable();
  async function save(command, message) {
    if (busy) return;
    busy = refresh.disabled = host.inert = true;
    error.textContent = "";
    notice.textContent = command ? "Saving…" : "Loading request…";
    try {
      const headers = { authorization: "Bearer " + token };
      let body;
      if (command) {
        const key = JSON.stringify({ command, revision });
        if (key !== pending?.key) pending = { key, id: crypto.randomUUID() };
        body = JSON.stringify({
          ...command,
          expectedRevision: revision,
          operationId: pending.id,
        });
        headers["content-type"] = "application/json";
      }
      const options = {
        method: command ? "POST" : "GET",
        headers,
        body,
        credentials: "omit",
        referrerPolicy: "no-referrer",
        redirect: "error",
        cache: "no-store",
      };
      let res = await fetch("/api/rfq-portal", options);
      const conflict = !!command && res.status === 409;
      if (conflict) {
        // Other inventory writes advance the shared revision. Fetch only
        // this invitation and let the supplier decide whether to resubmit.
        res = await fetch("/api/rfq-portal", {
          ...options,
          method: "GET",
          body: undefined,
        });
      }
      if ([401, 403, 404, 410].includes(res.status)) return unavailable();
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.rfq || !data.vendor || !data.revision)
        throw Error(
          res.status === 409
            ? "The request changed. Refresh and review the current package before replying."
            : data?.error ||
                "Could not confirm this request. Check the link and try again.",
        );
      revision = data.revision;
      pending = null;
      const r = data.rfq,
        v = data.vendor,
        context = { r, token, save };
      refresh.hidden = help.hidden = false;
      document.title = label(r) + " — Building Schmidt";
      const view = stack(
        split(node("h1", label(r)), node("strong", v.name)),
        inviting(r)
          ? sub(
              "Pricing request only. A separate purchase order is required before work begins.",
            )
          : warn(
              r.stage === "hold"
                ? "On hold. Wait for updated instructions from the buyer."
                : "This request is no longer taking prices. Contact the buyer for purchase order details.",
            ),
        packageView(context),
        vendorQuotes(context, v),
        conversation(context, v),
      );
      // Keep typed replies and chosen files on refresh or when the other
      // form is posted. A closed invitation has no replacement inputs.
      for (const form of host.querySelectorAll("form[data-dirty]")) {
        if (!conflict && command?.task === form.dataset.task) continue;
        view
          .querySelector('form[data-task="' + form.dataset.task + '"]')
          ?.replaceWith(form);
      }
      host.replaceChildren(view);
      if (conflict)
        error.textContent =
          "Your response was not saved. Review the updated request before sending again.";
      notice.textContent = conflict ? "" : message || "";
      if (command) window.scrollTo(0, 0);
    } catch (e) {
      notice.textContent = "";
      error.textContent = e.message;
      refresh.hidden = false;
    } finally {
      busy = refresh.disabled = host.inert = false;
    }
  }
  refresh.onclick = () => save();
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) void save();
  });
  void save();
}
