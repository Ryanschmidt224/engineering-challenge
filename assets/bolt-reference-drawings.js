import { styles } from "./bolts-threads-data.js";

export function renderScrewDrawing(host, screwStyle) {
  const profile = styles[screwStyle].profile;
  const arrowId = host.id + "-arrow";
  const flat = screwStyle === "FHCS";
  const thread = Array.from({ length: 13 }, (_, i) => {
    const x = 265 + 8 * i;
    return "M" + x + " 65 l5 30";
  }).join(" ");
  host.innerHTML = `<svg class="screw-drawing" viewBox="0 0 415 155" role="img" aria-label="${styles[screwStyle].title}, end and side views with dimension callouts">
<defs><marker id="${arrowId}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10Z" fill="currentColor"/></marker></defs>
<g fill="none" stroke="currentColor" stroke-width="1.2">
  <circle cx="66" cy="80" r="38"/><path d="M66 59 L84 70 V90 L66 101 L48 90 V70Z"/><path d="${profile}"/>
  <path d="M260 64 H365 L371 70 V90 L365 96 H260 M260 66 H367 M260 94 H367"/><path d="${thread}" opacity=".65"/>
  <path d="M23 80 H110 M66 36 V125 M204 80 H374" opacity=".35" stroke-dasharray="5 3"/>
  <path d="M28 125 V81 M104 125 V81 M${flat ? 211 : screwStyle === "BHCS" ? 219 : 211} 29 V42 M260 29 V42 M376 64 H398 M376 96 H398" opacity=".7"/>
  <path d="M28 124 H104 M${screwStyle === "BHCS" ? 219 : 211} 27 H260 M395 64 V96" marker-start="url(#${arrowId})" marker-end="url(#${arrowId})"/>
</g>
<g fill="currentColor" font-size="12" font-family="system-ui,sans-serif" text-anchor="middle">
  <text x="66" y="140">A · Head Ø</text><text x="236" y="20">H · Head height</text><text x="381" y="116">Major Dia</text>
  <text x="305" y="132">Side view</text>
</g></svg>`;
}

export function drawCountersink(mount, angle, unit) {
  const byId = (id) => mount.querySelector("#" + id);
  const halfAngle =
    (Number.parseFloat(angle ?? (unit === "in" ? "82" : "90")) * Math.PI) / 360;
  const shoulder = 48 + 15 / Math.tan(halfAngle);
  const apex = 48 + 35 / Math.tan(halfAngle);
  const arcX = 24 * Math.sin(halfAngle),
    arcY = apex - 24 * Math.cos(halfAngle);
  byId("countersink-section-shape").setAttribute(
    "d",
    "M24 48H90L105 " +
      shoulder +
      "V112H24ZM160 48H226V112H145V" +
      shoulder +
      "Z",
  );
  byId("countersink-cone-axis").setAttribute(
    "d",
    "M105 " + shoulder + "L125 " + apex + " 145 " + shoulder,
  );
  byId("countersink-angle-arc").setAttribute(
    "d",
    "M" +
      (125 - arcX) +
      " " +
      arcY +
      "A24 24 0 0 1 " +
      (125 + arcX) +
      " " +
      arcY,
  );
}
