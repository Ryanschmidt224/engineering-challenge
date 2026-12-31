import { button } from "./ui.js";
import { node } from "./workshop-ui.js";
import { quoteURL } from "./sales-ui.js";

// Keep an invalid fractional cent in the worksheet. Rounding it into a
// valid price on recovery would silently change the customer's offer.
export function sellingPrice(input) {
  const price = input.valueAsNumber;
  return {
    fixedCents: Math.round(price * 100),
    ...(input.validity.stepMismatch && { rawPrice: price }),
  };
}

// Closing a tab and refreshing use the browser's own warning. Those events
// cannot wait for a write, so keep a recovery copy for this owner and tab.
// Never replace a newer saved draft with an older recovery copy.
export function quoteRecovery(state, saved) {
  const owner = state.account;
  const key = "bs-quote:" + owner + ":" + location.search;
  let recovered;
  if (owner) {
    try {
      const copy = JSON.parse(sessionStorage.getItem(key));
      if (copy && copy.updatedAt === saved?.updatedAt) recovered = copy.quote;
    } catch {
      // Private browsing may block storage. The leave guard still works.
    }
  }
  return {
    recovered,
    store(quote) {
      if (!owner) return;
      try {
        if (quote)
          sessionStorage.setItem(
            key,
            JSON.stringify({ updatedAt: saved?.updatedAt, quote }),
          );
        else sessionStorage.removeItem(key);
      } catch {
        // Saving to the ledger must not depend on local storage.
      }
    },
  };
}

export function guardQuote(form, recovery, read, save) {
  const href = location.href;
  let listening, confirmation;
  function finish() {
    listening?.abort();
    listening = null;
    form.removeAttribute("data-unsaved-page-edit");
    recovery.store(null);
  }
  function remember() {
    if (form.isConnected) recovery.store(read());
  }
  function dirty() {
    if (listening) return;
    form.dataset.unsavedPageEdit = "";
    listening = new AbortController();
    const { signal } = listening;
    window.addEventListener(
      "beforeunload",
      (event) => {
        if (!form.isConnected) return;
        remember();
        event.preventDefault();
        event.returnValue = "";
      },
      { signal },
    );
    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.hidden) remember();
      },
      { signal },
    );
    // Intercept both full-page links and the local Orders tabs before the
    // inventory router replaces the editor. New tabs leave this form intact.
    document.addEventListener(
      "click",
      async (event) => {
        if (
          !form.isConnected ||
          event.defaultPrevented ||
          event.button !== 0 ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey
        )
          return;
        const target = event.target.closest("a[href],#inventory-refresh");
        if (
          !target ||
          (target.target && target.target !== "_self") ||
          target.hasAttribute("download")
        )
          return;
        event.preventDefault();
        event.stopImmediatePropagation();
        const result = await leave();
        if (!result) return;
        if (target.id === "inventory-refresh" && result.quoteId)
          location.replace(quoteURL(result.quoteId));
        else {
          // Back should return to the newly saved draft, not a blank form.
          if (result.quoteId)
            history.replaceState(null, "", quoteURL(result.quoteId));
          target.click();
        }
      },
      { capture: true, signal },
    );
  }

  function leave() {
    // close() clears open immediately, but the close event may arrive after
    // a second tab choice. Only block navigation while the prompt is open.
    if (confirmation?.open || form.inert) return false;
    return new Promise((resolve) => {
      const dialog = node("dialog");
      confirmation = dialog;
      const content = node(
        "p",
        "Save your work to resume it from Orders. The draft won’t reserve stock or go to the customer.",
      );
      const actions = node("div");
      const stay = button("Continue editing", () => dialog.close());
      const discard = button("Discard changes", () => complete(true));
      const commit = button(
        "Save draft and leave",
        async () => {
          stay.disabled = discard.disabled = commit.disabled = true;
          try {
            complete(await save());
          } catch (error) {
            content.textContent = error.message;
            content.setAttribute("role", "alert");
            stay.disabled = discard.disabled = commit.disabled = false;
          }
        },
        { variant: "primary" },
      );
      function complete(result) {
        finish();
        dialog.close();
        resolve(result);
      }
      actions.append(stay, discard, commit);
      window.BSConfirmation.frame(dialog, {
        title: "Save this quote as a draft?",
        content,
        actions,
      });
      dialog.oncancel = (event) => {
        if (commit.disabled) event.preventDefault();
      };
      dialog.onclose = () => {
        dialog.remove();
        if (confirmation === dialog) confirmation = null;
        resolve(false);
      };
      document.body.append(dialog);
      dialog.showModal();
    });
  }
  form.dataset.href = href;
  form.rememberQuote = remember;
  form.leave = leave;
  return { dirty, finish };
}
