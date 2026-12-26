import { node } from "./workshop-ui.js";
import { button } from "./ui.js";
import { block, note, field, action } from "./sales-ui.js";

// Keep only the most recently created link in this tab. A reload or a
// different device requires a replacement, invalidating the old capability.
let invitation;
function newToken() {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}
export function invite(q, ctx, pending) {
  const box = block("sale-invite");
  const actions = block("sale-actions");
  box.append(actions);
  if (pending) {
    const create = button(
      q.approvalHash ? "Replace approval link" : "Create approval link",
      async () => {
        create.disabled = true;
        const token = newToken();
        try {
          const hash = await crypto.subtle.digest(
            "SHA-256",
            new TextEncoder().encode("quotation/v1/" + q.id + "/" + token),
          );
          const digest = Array.from(new Uint8Array(hash), (b) =>
            b.toString(16).padStart(2, "0"),
          ).join("");
          invitation = { id: q.id, digest, token };
          await ctx.save({ action: "shareQuote", quoteId: q.id, token });
        } catch (error) {
          ctx.showError(error);
        } finally {
          create.disabled = false;
        }
      },
    );
    actions.append(create);
    box.append(
      note(
        "Send the link privately. Anyone with it can read and respond to this revision until expiration. Replacing a link disables the previous one.",
      ),
    );
  }
  if (q.approvalHash) {
    actions.append(
      action(
        ctx,
        "Revoke link",
        () => ({ action: "shareQuote", quoteId: q.id, revoke: true }),
        false,
      ),
    );
    if (
      pending &&
      invitation?.id === q.id &&
      invitation.digest === q.approvalHash
    ) {
      const url = new URL("/quotation.html", location.origin);
      url.hash = q.id + "." + invitation.token;
      const input = field(box, "Customer approval link", url.href, {
        readOnly: true,
      });
      input.onfocus = () => input.select();
      const copy = button("Copy link", async () => {
        try {
          await navigator.clipboard.writeText(input.value);
          copy.textContent = "Link copied";
        } catch {
          input.select();
          copy.textContent = "Copy the selected link";
        }
      });
      actions.append(copy);
      box.append(
        note(
          "Copy now. For privacy, the full link disappears when you reload.",
        ),
      );
    } else if (pending)
      box.append(
        note("A link is active. Replace it only if you need a new one."),
      );
  }
  return box;
}
