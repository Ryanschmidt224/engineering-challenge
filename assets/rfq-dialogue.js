import {
  node,
  when,
  dollars,
  duration,
  current,
  stamp,
  files,
  card,
  details,
  grid,
  group,
  row,
  stack,
  sub,
  btn,
  input,
  text,
  title,
  total,
  inviting,
  feedback,
} from "./rfq-ui.js";

export function offerSummary(b, r) {
  return stack(
    row(
      node("strong", dollars(b.unitCents) + " / " + r.unit),
      total(b, r) + " total",
      duration(b.leadDays),
    ),
    b.terms && text(b.terms),
    sub(when(b.at) + " · Package " + b.round),
  );
}
async function attachment(file) {
  if (!file) return undefined;
  if (!/\.pdf$/i.test(file.name) || file.size > 128 * 1024)
    throw Error("Choose a PDF up to 128 KB.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  let raw = "";
  for (let i = 0; i < bytes.length; i += 8192)
    raw += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return { name: file.name, data: btoa(raw) };
}
// On an unsuccessful post leave every input in place, including the chosen
// file. Retrying the identical edit reuses its operation receipt.
function postForm(context, v, isOffer, privateNote = false) {
  const { r, token } = context;
  const form = node("form", "", "rfq-stack");
  const task = isOffer ? "offer" : privateNote ? "private" : "message";
  form.dataset.task = task;
  form.oninput = () => {
    form.dataset.dirty = "true";
  };
  const error = feedback();
  const latest = current(v, r);
  const price = input(
    "Unit price (USD)",
    latest ? (latest.unitCents / 100).toFixed(2) : "",
    { type: "number", min: "0", step: "0.01", required: true },
  );
  const lead = input("Lead time (days)", latest?.leadDays, {
    type: "number",
    min: "0",
    max: "3650",
    step: "1",
    required: true,
  });
  const message = input(
    isOffer
      ? "Terms and exceptions"
      : privateNote
        ? "Private buyer note"
        : "Message",
    isOffer ? latest?.terms : "",
    { rows: 3, maxLength: 2000, required: !isOffer },
  );
  const file = input("Attach PDF (up to 128 KB)", "", {
    type: "file",
    accept: "application/pdf,.pdf",
  });
  if (isOffer) form.append(grid(price.box, lead.box));
  form.append(message.box);
  if (!privateNote) form.append(file.box);
  const action = isOffer
    ? token
      ? latest
        ? "Submit revised quote"
        : "Submit quote"
      : "Record vendor quote"
    : privateNote
      ? "Save private note"
      : "Send message";
  const submit = btn(action, null, true);
  submit.type = "submit";
  const audience = isOffer
    ? token
      ? "Submit pricing to Building Schmidt."
      : "Record the price provided by " + v.name + ". They can see this quote."
    : privateNote
      ? "Visible only to the buyer."
      : token
        ? "Shared with Building Schmidt."
        : "Shared with " + v.name + " only.";
  form.append(error, row(submit, sub(audience)));
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    error.textContent = "";
    try {
      const command = { task };
      if (!token) command.vendorId = v.id;
      if (isOffer)
        Object.assign(command, {
          unitCents: Math.round(price.control.valueAsNumber * 100),
          leadDays: lead.control.valueAsNumber,
          terms: message.control.value.trim(),
        });
      else command.text = message.control.value.trim();
      if (!privateNote && file.control.files.length)
        command.attachment = await attachment(file.control.files[0]);
      await context.save(
        command,
        isOffer
          ? "Quote recorded."
          : privateNote
            ? "Private note saved."
            : "Message sent.",
      );
    } catch (e) {
      error.textContent = e.message;
    } finally {
      submit.disabled = false;
    }
  };
  return form;
}
export function conversation(context, v) {
  const { r, token } = context;
  const thread = stack();
  for (const m of v.messages || []) {
    if (token && m.private) continue;
    thread.append(
      group(
        m.private ? "rfq-private" : "rfq-message",
        row(
          node(
            "strong",
            m.private
              ? "Private buyer note"
              : m.buyer
                ? "Building Schmidt"
                : v.name,
          ),
          sub(when(m.at)),
        ),
        text(m.text),
        m.files?.length ? files(context, m.files, m.round || r.round) : null,
      ),
    );
  }
  const result = card(
    title("Messages"),
    thread.childElementCount ? thread : sub("No messages yet."),
  );
  if (token ? inviting(r) : context.canPurchase && r.stage !== "closed") {
    result.append(postForm(context, v, false));
    if (!token)
      result.append(
        details("Private notes", postForm(context, v, false, true)),
      );
  }
  return result;
}
export function vendorQuotes(context, v) {
  const { r, token } = context;
  const offers = [...(v.offers || [])].reverse();
  const out = card(
    title(token ? "Your quote" : "Quotes from " + v.name),
    sub(stamp(r)),
  );
  if (inviting(r) && (context.token || context.canPurchase)) {
    const form = postForm(context, v, true);
    out.append(token ? form : details("Record vendor quote", form));
  } else out.append(sub("Pricing is paused for this request."));
  for (const b of offers) {
    out.append(
      stack(
        offerSummary(b, r),
        b.files?.length ? files(context, b.files, b.round) : null,
      ),
    );
  }
  return out;
}
