// A new order can still be mounted behind the vendor register, and an RFQ
// can be hidden behind its review. Both drafts belong to the current page.
export function inventoryDraft() {
  return document.querySelector("#stock [data-inventory-draft]")
    ?.inventoryDraft;
}

function warnOnClose(event) {
  if (!inventoryDraft()) return;
  event.preventDefault();
  event.returnValue = "";
}

export function protectDraft(root, name) {
  let confirming = false;
  function mark() {
    root.dataset.inventoryDraft = "";
    window.addEventListener("beforeunload", warnOnClose);
  }
  function clear() {
    delete root.dataset.inventoryDraft;
    window.removeEventListener("beforeunload", warnOnClose);
  }
  function edited(event) {
    if (event.target.type !== "search") mark();
  }
  root.addEventListener("input", edited);
  root.addEventListener("change", edited);
  async function leave() {
    if (!root.hasAttribute("data-inventory-draft")) return true;
    if (confirming || root.closest("[inert]")) return false;
    confirming = true;
    try {
      const discard = await window.BSConfirmation.open({
        title: "Discard changes?",
        message: "Your unsaved changes to this " + name + " will be lost.",
        cancelLabel: "Keep editing",
        confirmLabel: "Discard changes",
        danger: true,
      });
      if (!discard || !root.isConnected) return false;
      clear();
      return true;
    } finally {
      confirming = false;
    }
  }
  root.inventoryDraft = { clear, leave, href: location.href };
  return root.inventoryDraft;
}
