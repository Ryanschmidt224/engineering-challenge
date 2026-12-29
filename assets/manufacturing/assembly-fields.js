import { pairingEditor } from "./serial-pairing.js";
import { node } from "../workshop-ui.js";
import { featureVisibility } from "../feature-visibility.js";

const list = (input) =>
  input.value
    .split(/[,\n]/)
    .map((value) => value.trim())
    .filter(Boolean);

export function assemblyInput(
  host,
  label,
  {
    options,
    max = 120,
    multi = false,
    suffix = "",
    placeholder = "",
    choices,
  } = {},
) {
  const wrap = node("label", "", "assembly-entry");
  const control = node(
    options ? "select" : multi ? "textarea" : "input",
    "",
    "ui-control",
  );
  control.setAttribute("aria-label", label + suffix);
  if (options) {
    for (const [value, text] of options) control.add(new Option(text, value));
    control.required = true;
  } else {
    if (multi) control.rows = 2;
    control.maxLength = max;
    control.autocomplete = "off";
    control.placeholder = placeholder;
  }
  wrap.append(node("span", label), control);
  if (choices?.size) {
    const values = node("datalist");
    values.id = "assembly-" + crypto.randomUUID();
    for (const text of choices) values.append(new Option(text, text));
    control.setAttribute("list", values.id);
    wrap.append(values);
  }
  host.append(wrap);
  return control;
}

function tracking(host, component, orders) {
  const suffix = component?.partNumber ? " · " + component.partNumber : "";
  const prefix = component ? "Component" : "Finished";
  const lots = new Set(),
    ids = new Set();
  for (const job of orders) {
    if (!job.trace || job.stockId !== component.stockId || !job.good) continue;
    if (job.trace.lot) lots.add(job.trace.lot);
    for (const id of job.trace.serials || []) ids.add(id);
  }
  const lot = assemblyInput(host, prefix + " lot", { suffix, choices: lots });
  const serials = assemblyInput(host, prefix + " serials", {
    suffix,
    choices: ids,
    max: 120000,
    placeholder: "One per piece, separated by commas",
  });
  if (component) {
    serials.oninput = () => (lot.required = !list(serials).length);
    serials.oninput();
  }
  return () => ({ lot: lot.value.trim(), serials: list(serials) });
}

export function componentFields(host, material, orders = []) {
  const panel = node("div", "", "assembly-fields");
  host.append(
    node(
      "p",
      material.isAssembly
        ? "Enter the source build’s lot or serials. For outside stock, include a certificate or supplier reference."
        : "Enter a lot or serial numbers for this issue. Issue each lot separately.",
      "assembly-help",
    ),
    panel,
  );
  const read = tracking(panel, material, orders);
  const suffix = material.partNumber ? " · " + material.partNumber : "";
  const vendor =
    featureVisibility().purchasing &&
    assemblyInput(panel, "Vendor", { suffix });
  const certificate = assemblyInput(panel, "Certificate", { suffix });
  return () => ({
    ...read(),
    ...(vendor && { vendor: vendor.value.trim() }),
    certificate: certificate.value.trim(),
  });
}

export function assemblyFields(host, getParts = () => [], quantity) {
  const panel = node("div", "", "assembly-fields");
  host.append(
    node("strong", "Final inspection"),
    node(
      "p",
      "Enter a finished lot or one serial per accepted assembly. Only accepted units go to stock.",
      "assembly-help",
    ),
    panel,
  );
  const read = tracking(panel, null, []);
  const results = [
    ["pass", "Pass"],
    ["fail", "Fail"],
  ];
  const inspection = assemblyInput(panel, "Inspection", {
    options: [["", "Choose a result"], ...results],
  });
  const test = assemblyInput(panel, "Functional test", {
    options: [["na", "Not applicable"], ...results],
  });
  const firmware = assemblyInput(panel, "Firmware version");
  const note = assemblyInput(panel, "Test and inspection notes", {
    max: 2000,
    multi: true,
  });
  const pairs = pairingEditor(
    host,
    read,
    panel.querySelector('[aria-label="Finished serials"]'),
    getParts,
    quantity,
  );
  const collect = () => ({
    ...read(),
    ...pairs.collect(),
    inspection: inspection.value,
    test: test.value,
    firmware: firmware.value.trim(),
    note: note.value.trim(),
  });
  collect.refresh = pairs.refresh;
  return collect;
}

export const componentLabel = (c) =>
  [
    c.partNumber,
    c.partName,
    c.revision && (c.releaseId ? "Rev " : "Draft ") + c.revision,
  ]
    .filter(Boolean)
    .join(" · ");

export const traceLabel = (event) =>
  [
    event.lot && "Lot " + event.lot,
    event.serials?.length
      ? "S/N " + event.serials.join(", ")
      : event.serial && "S/N " + event.serial,
    featureVisibility().purchasing && event.vendor,
    event.certificate && "Certificate " + event.certificate,
    event.firmware && "Firmware " + event.firmware,
  ]
    .filter(Boolean)
    .join(" · ");

export function assemblyLink(job) {
  const link = node("a", "Traceability");
  link.href =
    "/inventory.html?" +
    new URLSearchParams({ shop: "trace", build: job.id }) +
    "#manufacturing";
  return link;
}
