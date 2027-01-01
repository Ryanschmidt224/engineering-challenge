import { clampForce, dowelFit, hexKey, handTorque } from "./fastener-force.js";

const fmt = (x, digits = 2) => x && Math.abs(x) < 0.5 * 10 ** -digits
  ? x.toExponential(2) : x.toLocaleString("en-US", { maximumFractionDigits: digits });
const inches = x => fmt(x, 7) + " in";
const ksi = x => fmt(x, 3) + " ksi";
const force = x => fmt(x, x < 10 ? 2 : 0) + " lbf";
const threads = [
  ["#4", .112, 40, 48], ["#6", .138, 32, 40], ["#8", .164, 32, 36],
  ["#10", .19, 24, 32], ["#12", .216, 24, 28], ["1/4", .25, 20, 28],
  ["5/16", .3125, 18, 24], ["3/8", .375, 16, 24], ["7/16", .4375, 14, 20], ["1/2", .5, 13, 20],
];

export function renderFastener(root, item, el) {
  const screw = item.id === "screw-clamp", fields = {};
  const form = el("div", "wire-form"), result = el("div", "wire-result");
  root.className = "wire-layout";
  root.append(form, result);
  result.setAttribute("role", "status");
  let container = form, slider;
  const row = (...inputs) => {
    const group = el("div", "wire-row");
    for (const [key, name, value] of inputs) {
      const label = el("label", "", name), select = key === "size";
      const input = fields[key] = el(select ? "select" : "input", "field");
      if (select) {
        for (const [size, d, coarse, fine] of threads)
          for (const pitch of [coarse, fine]) {
            const text = size + "-" + pitch + (pitch === coarse ? " UNC" : " UNF");
            const option = new Option(text, text, text === value, text === value);
            option.dataset.diameter = d;
            input.append(option);
          }
      } else {
        Object.assign(input, { type: "number", step: "any", min: "0", defaultValue: value });
      }
      label.append(input);
      group.append(label);
    }
    container.append(group);
  };
  const note = text => el("p", "calculator-note", text);
  let refreshWrench, resetGrip;
  if (screw) {
    row(["size", "Screw size", "#10-32 UNF"], ["torque", "Torque (in-lb)", 50]);
    slider = el("input", "");
    Object.assign(slider, { type: "range", min: 0, max: 100, step: 0.5 });
    slider.setAttribute("aria-label", "Adjust torque (in-lb)");
    slider.addEventListener("input", () => { fields.torque.value = slider.value; });
    form.append(slider);
    row(["k", "Nut factor (K)", "0.20"]);
    const modes = el("div", "wire-modes");
    for (const [label, k] of [["Lubricated", "0.15"], ["Dry", "0.20"], ["Higher friction", "0.25"]])
      modes.append(window.BSUI.button(label + " · " + k, () => { fields.k.value = k; update(); }));
    form.append(modes, note("These are examples. Use a measured K for your threads, coating, lubricant and bearing surface."));

    const heading = el("strong", ""), gripNote = note(""), effort = el("details", "");
    form.append(heading, gripNote);
    row(["grip", "Screw center to grip (in)", 2]);
    const options = el("div", "wire-modes");
    form.append(options, note("Click an effort to use its torque. These examples assume a perpendicular pull. They can exceed screw or tool limits. Check specified torque with a torque wrench."));
    effort.append(el("summary", "", "Edit example hand forces"));
    form.append(effort);
    container = effort;
    row(["snug", "Snug (lbf)", 5], ["medium", "Medium (lbf)", 12.5]);
    row(["high", "High (lbf)", 25]);
    const getKey = () => hexKey(Number(fields.size.selectedOptions[0].dataset.diameter));
    resetGrip = () => { fields.grip.value = getKey().grip; };
    fields.size.addEventListener("input", resetGrip);
    refreshWrench = v => {
      const key = getKey();
      heading.textContent = key.tip + "″ hex key · standard socket head cap screw";
      gripNote.textContent = "Eklind short series, " + key.length.toFixed(2) +
        "″ long leg in hand. Default grip is 80% of its length. Enter your actual distance for a different wrench or grip.";
      options.replaceChildren();
      for (const name of ["Snug", "Medium", "High"]) {
        const pull = v[name.toLowerCase()], torque = handTorque(v.grip, pull);
        const button = window.BSUI.button(name, () => { fields.torque.value = torque; update(); });
        button.disabled = torque == null;
        button.textContent = name + (torque == null ? " · check inputs" : " · " + fmt(torque, 3) + " in-lb");
        options.append(button);
      }
    };
  } else {
    row(["pin", "Measured pin Ø (in)", "0.2502"], ["bore", "Measured bore Ø (in)", "0.2500"]);
    row(["od", "Round hub OD (in)", "1.000"], ["length", "Engagement (in)", "0.500"]);
    row(["mu", "Static friction (μ)", "0.15"], ["gall", "Galling test (ksi, optional)", ""]);
    form.append(note("Use the mean contact pressure at first galling in a matching press trial. Leave blank if unknown."));
    const material = el("details", "");
    material.append(el("summary", "", "Material properties · edit steel example"));
    form.append(material);
    container = material;
    row(["ep", "Pin modulus (Msi)", 29], ["eh", "Hub modulus (Msi)", 29]);
    row(["vp", "Pin Poisson ratio", 0.3], ["vh", "Hub Poisson ratio", 0.3]);
    row(["yp", "Pin yield (ksi)", 150], ["yh", "Hub yield (ksi)", 60]);
    form.append(note("Example properties and friction only. Check both materials and heat treatments. 1 Msi = 1,000 ksi."));
  }
  const show = (title, value, pairs) => {
    const facts = el("dl", "wire-facts");
    for (const [term, data] of pairs) {
      const pair = el("div", "");
      pair.append(el("dt", "", term), el("dd", "", data));
      facts.append(pair);
    }
    result.append(el("strong", "", title), el("div", "wire-big", value), facts);
  };
  function update() {
    result.replaceChildren();
    const v = {};
    for (const [key, input] of Object.entries(fields))
      v[key] = key === "gall" && !input.value && !input.validity.badInput ? null : input.valueAsNumber;
    try {
      if (screw) {
        refreshWrench(v);
        const d = Number(fields.size.selectedOptions[0].dataset.diameter);
        const load = clampForce(v.torque, d, v.k);
        if (v.torque > Number(slider.max)) slider.max = v.torque;
        slider.value = v.torque;
        show("Estimated clamp force per screw", force(load), [
          ["Axial force", fmt(load * 0.004448221615) + " kN"], ["Nominal diameter", d.toFixed(4) + " in"],
          ["At K = 0.15", force(clampForce(v.torque, d, .15))], ["At K = 0.20", force(clampForce(v.torque, d, .2))],
        ]);
        result.append(note("F = T ÷ (K × D) = " + v.torque + " ÷ (" + v.k + " × " + d + "). Pitch enters through K."),
          note("The seated head pushes down with the screw tension. Check proof load, thread engagement and bearing strength separately."));
        const valid = v.grip > 0 && Number.isFinite(v.grip);
        result.append(el("strong", "", "Hand force for " + fmt(v.torque, 3) + " in-lb"),
          note(valid ? fmt(v.torque / v.grip) + " lbf at " + fmt(v.grip, 3) + " in from the screw center. Torque = hand force × grip distance."
            : "Enter a positive grip distance."));
        if (valid) {
          const list = el("dl", "wire-facts");
          for (const name of ["Snug", "Medium", "High"]) {
            const pull = v[name.toLowerCase()], torque = handTorque(v.grip, pull);
            const pair = el("div", "");
            pair.append(el("dt", "", name + (torque ? " · " + fmt(pull, 3) + " lbf pull" : "")),
              el("dd", "", torque ? fmt(torque, 3) + " in-lb · " + force(clampForce(torque, d, v.k)) + " clamp" : "Check hand force"));
            list.append(pair);
          }
          result.append(list);
        }
        return;
      }
      const f = dowelFit(v);
      show("Estimated axial pullout", f.yielded ? "Yield predicted" : force(f.pull), [
        [f.fit < 0 ? "Diametral clearance" : "Diametral interference", inches(Math.abs(f.fit))],
        ["Radial interference", inches(Math.max(0, f.fit) / 2)],
        ["Pin Ø decrease", f.yielded ? "—" : inches(f.compression)], ["Bore Ø increase", f.yielded ? "—" : inches(f.expansion)],
        ["Elastic pressure", ksi(f.p)], ["Bore von Mises stress", ksi(f.stress)],
        [f.first + " first yield at", inches(f.yieldFit) + " interference"], ["Pressure at yield", ksi(f.limit)],
      ]);
      result.append(note(f.yielded ? "Elastic estimates exceed or reach yield. Permanent deformation makes the predicted pressure and holding force unreliable."
        : f.fit <= 0 ? "No interference. There is no frictional grip from this fit."
        : "Pullout = μ × pressure × contact area (" + fmt(f.area, 4) + " in²). More engagement increases grip without increasing pressure. This excludes transverse shear."),
        el("strong", "", "Galling during insertion"),
        el("p", "", !v.gall ? "Onset unknown. Yield is a different limit. Galling can occur below it."
          : !f.gallFit ? "Test pressure reaches or exceeds first yield. No elastic conversion is valid."
          : "Test pressure corresponds to " + inches(f.gallFit) + " diametral interference. " +
            (f.yielded ? "Current fit is outside the model." : f.p >= v.gall * (1 - 1e-12) ? "At or above the test pressure." : "Below the test pressure. Galling remains possible.")),
        note("Sliding can tear and transfer metal at local contact spots. Match hardness, finish, lubrication, entry chamfer and press speed. ASTM G98 ranks material pairs and cannot set a press-fit limit."),
        note("Lamé model for a solid dowel in a concentric round hub with free ends. Edge effects, nearby holes, roughness and temperature changes are excluded."));
    } catch (error) {
      result.append(el("p", "", error.message));
    }
  }
  form.addEventListener("input", update);
  form.append(window.BSUI.button("Reset", () => {
    if (slider) slider.max = 100;
    for (const input of Object.values(fields))
      if (input.tagName === "SELECT") input.value = "#10-32 UNF";
      else input.value = input.defaultValue;
    resetGrip?.();
    update();
  }));
  update();
}
