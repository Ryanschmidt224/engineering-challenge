export const referenceMarkup = `<section class="reference-panel" id="thread-panel">
<div class="reference-heading" id="chart-heading"><h2>Bolts, taps &amp; clearance holes</h2><button type="button" id="print-chart">Print chart</button></div>
<div class="detail-header" id="tap-info-heading" hidden>
<div><p class="reference-category">Tap details</p><h1 id="tap-info-title" tabindex="-1"></h1><p class="muted" id="tap-info-model"></p></div>
<a class="detail-nav" id="tap-info-back" href="#bolts-threads">Back to thread</a>
</div>
<div class="reference-body">
<div class="reference-toolbar" id="chart-toolbar">
<div class="reference-switch" aria-label="Reference view" role="group"><button type="button" data-view="screws" aria-pressed="true">Bolts</button><button type="button" data-view="taps" aria-pressed="false">Taps</button><button type="button" data-view="clearance" aria-pressed="false">Clearance Holes</button></div>
<label class="search"><span id="catalog-search-label">Find a size</span><input type="search" id="search" placeholder="e.g. 1/2-13, #10, M6"></label>
</div>
<div class="reference-switch" id="chart-units" aria-label="Units" role="group">
<button type="button" data-unit="all" aria-pressed="true">All</button><button type="button" data-unit="in" aria-pressed="false">Inch</button><button type="button" data-unit="mm" aria-pressed="false">Metric</button>
</div>
<div class="reference-switch" id="screw-style-switch" aria-label="Screw head style" role="group">
<button type="button" data-screw-style="SHCS" aria-pressed="true">SHCS</button><button type="button" data-screw-style="BHCS" aria-pressed="false">BHCS</button><button type="button" data-screw-style="FHCS" aria-pressed="false">FHCS</button>
</div>
<div id="tap-chart-switch" hidden>
<label class="tap-catalog-label" for="tap-family"><span id="tap-family-label">Tap family</span>
<select id="tap-family" aria-labelledby="tap-family-label">
<optgroup label="OSG">
<option value="sft" selected>A-SFT \xB7 Blind holes</option>
<option value="pot">A-POT \xB7 Through holes</option>
<option value="nrt">HY-PRO NRT \xB7 Form tapping</option>
<option value="npt">General Purpose \xB7 NPT</option>
</optgroup>
</select></label>
</div>
<div class="reference-switch" id="hole-type-switch" aria-label="Hole type" role="group" hidden>
<button type="button" data-hole-type="counterbore" aria-pressed="false">Counterbore</button><button type="button" data-hole-type="countersink" aria-pressed="false">Countersink</button><button type="button" data-hole-type="plain" aria-pressed="true">Clearance hole</button>
</div>
<figure class="chart-photo" id="chart-figure"><div id="screw-drawing"></div><figcaption>
<strong id="chart-photo-title"></strong><p id="chart-photo-note" class="muted"></p><p id="chart-photo-credit" class="muted"></p>
</figcaption></figure>
<div class="tap-calculators" id="tap-calculators">
<section class="tap-depth" id="tap-depth" aria-labelledby="tap-depth-title" hidden>
<h3 id="tap-depth-title">Blind-hole drill depth</h3>
<div class="tap-setup-body">
<div class="tap-depth-fields">
<label id="info-tap-type-field" for="info-tap-type" hidden>Tap type<select id="info-tap-type"><option value="nrt">Roll form</option><option value="pot">Spiral point</option><option value="sft">Spiral flute</option></select></label>
<label id="requested-depth-field" for="requested-thread-depth" hidden><span id="requested-depth-label">Requested thread depth</span><input id="requested-thread-depth" type="number" min="0" step="any" inputmode="decimal"></label>
<label id="tap-material-field">Material<select id="tap-material" aria-label="Material">
<option value="plastic">Plastic \xB7 75%</option>
<option value="aluminum" selected>Aluminum \xB7 60%</option>
<option value="stainless">Stainless steel \xB7 55%</option>
</select></label>
<label id="tap-depth-basis-field">Full thread depth<select id="tap-depth-basis" aria-label="Full thread depth basis">
<option value="major" selected>2 \xD7 major diameter</option><option value="custom">Custom</option>
</select></label>
<label id="tap-custom-depth-field" hidden>Custom full thread depth<input type="number" id="full-thread-depth" min="0" step="any" value="0.25"></label>
<div class="tap-help-field" id="through-thickness-field" hidden>
<div><label for="through-thickness">Part thickness</label><button class="dimension-help" id="tap-through-help" type="button" aria-label="About through-hole tap travel">?</button></div>
<input type="number" id="through-thickness" min="0" step="any" value="0.25"></div>
<label id="tap-depth-unit-field" hidden><span id="tap-depth-unit-label">Depth units</span><select id="tap-depth-unit" aria-labelledby="tap-depth-unit-label"><option value="in">Inch</option><option value="mm">mm</option></select></label>
<div class="tap-help-field" id="tap-lead-field" hidden>
<div><label for="tap-lead">Chamfer lead</label><button class="dimension-help" id="tap-lead-help" type="button" aria-label="About chamfer lead">?</button></div>
<output id="tap-lead" for="info-tap-type" aria-live="polite"></output></div>
<div class="tap-help-field" id="tap-angle-field">
<div><label for="tap-drill-angle">Drill tip angle</label><button class="dimension-help" id="tap-angle-help" type="button" aria-label="About drill tip angle">?</button></div>
<select id="tap-drill-angle"><option value="135">135° Carbide Drill</option><option value="118">118° Cobalt Drill</option></select></div>
</div>
<div id="requested-depth-calc" hidden>
<div class="tap-setup-row"><div><label for="requested-tap-depth">Required Tap Depth</label><button class="dimension-help" id="tap-travel-help" type="button" aria-label="About required tap depth">?</button></div>
<output id="requested-tap-depth" for="requested-thread-depth info-tap-type" aria-live="polite"></output></div>
</div>
</div>
</section>
<section class="tap-depth" id="info-tap-feed" aria-labelledby="tap-feed-title" hidden>
<h3 id="tap-feed-title">Tap feed calculator</h3>
<div class="tap-setup-body" id="info-feed-body"></div>
</section>
</div>
<p id="pilot-storage-note" class="muted" role="status" hidden></p>
<div id="thread-results" class="reference-body" aria-label="Reference charts"></div>
<section class="tap-info-reference" id="tap-info-reference" aria-labelledby="tap-info-spec-title" hidden>
<h3 id="tap-info-spec-title">Tap specifications</h3>
<dl class="facts" id="tap-info-facts"></dl>
<p class="tap-setup-body muted" id="tap-info-no-match" hidden></p>
</section>
<svg class="hole-sketch-defs" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
<defs>
<marker id="tap-chart-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0L8 4 0 8Z" fill="#3d5c79"/></marker>
<pattern id="tap-chart-stock" width="6" height="6" patternUnits="userSpaceOnUse">
<rect width="6" height="6" fill="#edf3fa"/><path d="M-1 1L1-1M0 6L6 0M5 7L7 5" fill="none" stroke="#aab9cb" stroke-width=".7"/>
</pattern>
</defs>
</svg>
<template id="tap-lead-sketch">
<svg viewBox="0 0 280 128" role="img" aria-label="Short 2.5-pitch chamfer for roll form or spiral flute compared with a longer 4-pitch chamfer for spiral point">
<g transform="translate(0 4)">
<text class="measure-label" x="12" y="12">Roll Form, Spiral Flute</text>
<path class="tool" d="M12 25H146L216 34V46L146 55H12Z"/>
<path class="axis" d="M8 40H226"/>
<path class="guide" d="M146 25V18M216 34V18"/>
<path class="measure" d="M146 21H216"/>
<text x="230" y="25">2.5P</text>
</g>
<g transform="translate(0 67)">
<text class="measure-label" x="12" y="12">Spiral Point</text>
<path class="tool" d="M12 25H104L216 34V46L104 55H12Z"/>
<path class="axis" d="M8 40H226"/>
<path class="guide" d="M104 25V18M216 34V18"/>
<path class="measure" d="M104 21H216"/>
<text x="230" y="25">4P</text>
</g>
</svg>
</template>
<details class="tap-diagrams" id="tap-field-diagrams" hidden>
<summary>Diagram reference</summary>
<div class="tap-diagram-grid">
<figure class="tap-diagram">
<h3>Tap and chamfer</h3>
<figcaption>
<dl>
<div><dt>Thread size</dt><dd>Nominal diameter and the thread spacing, given as TPI or metric pitch.</dd></div>
<div><dt>OSG part no.</dt><dd>Catalog identifier for the specific tap.</dd></div>
<div><dt>Limit</dt><dd>Tap pitch-diameter tolerance code, such as H3.</dd></div>
<div><dt>Lead (P)</dt><dd>Chamfer length expressed in thread pitches. P is the spacing between adjacent threads.</dd></div>
<div><dt>Axial lead</dt><dd>The chamfer length measured along the tap axis.</dd></div>
</dl>
</figcaption>
<svg viewBox="0 0 360 185" role="img" aria-label="Tap side view with one thread pitch and the axial chamfer lead from the tip to the first full thread">
<path class="tool" d="M28 89H88V86H126L132 75H139L147 88L154 75H161L169 88L176 75H183L191 88L198 75H205L213 88L220 75H227L235 88L242 78H249L257 89L264 82H271L279 90L286 87H293L304 96V128L293 137H286L279 134L271 142H264L257 135L249 146H242L235 136L227 149H220L213 136L205 149H198L191 136L183 149H176L169 136L161 149H154L147 136L139 149H132L126 138H88V135H28Z"/>
<path class="axis" d="M19 112H314"/>
<path class="guide" d="M198 74V50M220 73V25M304 95V25"/>
<path class="measure" d="M198 58H220M220 34H304"/>
<text class="measure-label" x="209" y="52" text-anchor="middle">P</text>
<text class="measure-label" x="262" y="26" text-anchor="middle">Axial lead</text>
<text x="221" y="172" text-anchor="middle">First full thread</text>
<path class="leader" d="M221 160V149"/>
<text x="315" y="142">Tip</text><path class="leader" d="M313 137L304 127"/>
</svg>
</figure>
<figure class="tap-diagram">
<h3>Pilot hole before tapping</h3>
<figcaption>
<dl>
<div><dt>Pilot diameter</dt><dd>Diameter of the hole drilled before tapping. The chart shows the catalog range or your stock drill.</dd></div>
<div data-tap-diagram="blind"><dt>Drill depth</dt><dd>From the entry face to the bottom of the full-diameter bore.</dd></div>
<div data-tap-diagram="blind"><dt>Drill to tip</dt><dd>From the entry face to the deepest point of the drill cone.</dd></div>
<div data-tap-diagram="blind"><dt>Drill point angle</dt><dd>Included angle of the drill tip. It determines how much deeper the tip goes.</dd></div>
</dl>
</figcaption>
<svg id="tap-blind-drill-sketch" viewBox="0 0 360 185" role="img" aria-label="Blind pilot hole with diameter, depth at full drill diameter, depth to the drill tip, and drill point angle" data-tap-diagram="blind">
<path class="workpiece" d="M81 42H123V138L169 160L215 138V42H240V171H81Z"/>
<path class="axis" d="M169 32V172"/>
<path class="guide" d="M123 42V18M215 42V18M215 42H303M215 138H303M169 160H303"/>
<path class="measure" d="M123 27H215M250 42V138M297 42V160"/>
<path class="angle" d="M149 150Q169 122 189 150"/>
<text class="measure-label" x="169" y="18" text-anchor="middle">Pilot diameter</text>
<text class="measure-label" x="247" y="91" text-anchor="middle" transform="rotate(-90 247 91)">Drill depth</text>
<text class="measure-label" x="294" y="102" text-anchor="middle" transform="rotate(-90 294 102)">Drill to tip</text>
<text x="169" y="116" text-anchor="middle">Point angle</text><path class="leader" d="M169 120V133"/>
</svg>
<svg viewBox="0 0 360 185" role="img" aria-label="Through pilot hole with the bore diameter measured across the straight walls" data-tap-diagram="through" hidden>
<path class="workpiece" d="M81 52H123V143H81ZM215 52H257V143H215Z"/>
<path class="axis" d="M169 40V154"/>
<path class="guide" d="M123 52V24M215 52V24"/>
<path class="measure" d="M123 33H215"/>
<text class="measure-label" x="169" y="24" text-anchor="middle">Pilot diameter</text>
<text x="169" y="166" text-anchor="middle">Open exit</text>
</svg>
</figure>
<figure class="tap-diagram">
<h3>Tap position at full travel</h3>
<figcaption>
<dl>
<div data-tap-diagram="blind"><dt>Full thread depth</dt><dd>Requested length of fully formed thread, measured from the entry face.</dd></div>
<div data-tap-diagram="blind"><dt>Required Tap Depth</dt><dd>Depth to the tap tip. It includes full thread depth, axial lead, and the calculator’s tap allowance.</dd></div>
<div data-tap-diagram="through"><dt>Part thickness</dt><dd>Distance from the entry face to the exit face.</dd></div>
<div data-tap-diagram="through"><dt>Tap tip travel</dt><dd>Part thickness plus axial lead, measured from the entry face to the tap tip.</dd></div>
</dl>
</figcaption>
<svg id="tap-blind-travel-sketch" viewBox="0 0 360 185" role="img" aria-label="Blind tapping cross-section with full thread depth and required tap depth measured from the entry face" data-tap-diagram="blind">
<path class="workpiece" d="M81 42H117L127 49L117 56L127 63L117 70L127 77L117 84L127 91L117 98L127 105L119 112V153L168 174L217 153V112L209 105L219 98L209 91L219 84L209 77L219 70L209 63L219 56L209 49L219 42H246V183H81Z"/>
<path class="tool" d="M150 12H186V39L205 45L196 52L205 59L196 66L205 73L196 80L205 87L196 94L205 101L196 108L201 115L191 122L192 129L184 136L179 145H157L152 136L144 129L145 122L135 115L140 108L131 101L140 94L131 87L140 80L131 73L140 66L131 59L140 52L131 45L150 39Z"/>
<path class="axis" d="M168 4V179"/>
<path class="guide" d="M45 42H81M45 98H131M219 42H295M180 145H295"/>
<path class="measure" d="M53 42V98M287 42V145"/>
<text class="measure-label" x="43" y="70" text-anchor="middle" transform="rotate(-90 43 70)">Full thread depth</text>
<text class="measure-label" x="277" y="94" text-anchor="middle" transform="rotate(-90 277 94)">Required Tap Depth</text>
</svg>
<svg id="tap-through-travel-sketch" viewBox="0 0 360 185" role="img" aria-label="Through-hole tapping cross-section with part thickness and tap tip travel measured from the entry face" data-tap-diagram="through" hidden>
<path class="workpiece" d="M81 42H117L127 49L117 56L127 63L117 70L127 77L117 84L127 91L117 98L127 105H81ZM246 42H219L209 49L219 56L209 63L219 70L209 77L219 84L209 91L219 98L209 105H246Z"/>
<path class="tool" d="M150 12H186V39L205 45L196 52L205 59L196 66L205 73L196 80L205 87L196 94L205 101L196 108L201 115L191 122L192 129L184 136L179 145H157L152 136L144 129L145 122L135 115L140 108L131 101L140 94L131 87L140 80L131 73L140 66L131 59L140 52L131 45L150 39Z"/>
<path class="axis" d="M168 4V159"/>
<path class="guide" d="M45 42H81M45 105H81M219 42H295M180 145H295"/>
<path class="measure" d="M53 42V105M287 42V145"/>
<text class="measure-label" x="43" y="74" text-anchor="middle" transform="rotate(-90 43 74)">Part thickness</text>
<text class="measure-label" x="277" y="94" text-anchor="middle" transform="rotate(-90 277 94)">Tap tip travel</text>
</svg>
</figure>
</div>
<p class="muted tap-diagram-note">Drawings not to scale.</p>
</details>
<p id="table-note" class="muted"></p>
<p class="muted" id="tap-catalog-source" hidden></p>
<p class="muted references" id="thread-references">References: <a href="https://8-00.github.io/0/ASME-CLEARANCE-HOLES.pdf">ASME B18.2.8 clearance sizes</a> \xB7 <a href="https://help.solidworks.com/2021/english/SolidWorks/cworks/r_Tensile_Stress_Area_Bolt.htm">Stress-area formulas</a></p>
<p class="muted references" id="hole-references" hidden>#12 through-hole fits from ASME B18.3 Appendix A. <a href="https://help.solidworks.com/2026/English/SolidWorks/Sldworks/r_HIDD_DVE_HW_HOLE_SPEC.htm">SOLIDWORKS Hole Wizard</a> \xB7 <a href="https://8-00.github.io/0/ASME-CLEARANCE-HOLES.pdf">ASME B18.2.8</a> \xB7 <a href="https://www.mettex.co.uk/wp-content/uploads/2014/11/Fabory-Fasteners-Basic-Standards.pdf#page=7">ISO 273</a> \xB7 <a href="https://www.finesz.com/pic/ASME%20B18.3.pdf#page=59">ASME B18.3</a> \xB7 <a href="https://www.fabdigit.com/guides/clearance-hole-chart/">DIN 974-1 counterbores</a> \xB7 <a href="https://www.fasteners.eu/standards/din/7991/">DIN 7991 flat heads</a> \xB7 <a href="https://www.jandesupply.com/reference-metric-socket-head-dimensions.php">ISO 4762 head heights</a> \xB7 <a href="https://amesweb.info/charts/decimal-equivalents-of-fractional-wire-letter-sizes.aspx">Drill decimals</a></p>
</div>
</section>
<section class="reference-panel" id="detail-panel" hidden>
<div class="detail-header">
<div><p class="reference-category">Bolts, taps &amp; clearance holes</p>
<h1 id="thread-title" tabindex="-1"></h1><p class="muted" id="detail-units"></p></div>
<a class="detail-nav" href="#bolts-threads" id="detail-back">Back to sizes</a>
</div>
<div class="detail-stack">
<section class="selection" aria-labelledby="facts-title">
<div class="thread-column-heading"><h2 id="facts-title">Thread dimensions</h2>
<a id="tap-info-link" class="detail-nav" href="#bolts-threads">More info</a></div>
<div class="column-inner detail-pair">
<div>
<section class="material-diameters" aria-labelledby="material-diameters-title">
<h3 id="material-diameters-title">Diameter targets by material</h3>
<div class="column-control thread-control"><label for="detail-tap-type">Tap type</label>
<select id="detail-tap-type"><option value="cut">Cut tap</option><option value="roll">Roll tap</option></select>
</div>
<div class="material-table-wrap">
<table class="material-table" aria-labelledby="material-diameters-title">
<thead><tr><th scope="col">Material</th><th scope="col">Drill dia.</th><th scope="col">Minor dia.</th></tr></thead>
<tbody id="material-diameter-rows"></tbody>
</table>
</div>
<p class="column-note" id="material-diameter-note"></p>
</section>
<dl class="facts" id="facts"></dl>
<details class="tap-details" id="detail-taps">
<summary>OSG tap reference</summary>
<p class="tap-model muted" id="detail-tap-model"></p>
<dl class="facts" id="tap-product-facts"></dl>
<p class="column-note" id="detail-tap-note" hidden></p>
<div id="thread-feed-slot"><div class="feed" id="feed">
<div class="tap-setup-row"><label for="tap-sfm">Surface footage per minute (SFM)</label><div class="tap-sfm-readout"><input id="tap-sfm" type="number" min="0" step="any" value="10" aria-describedby="tap-sfm-note"><span class="muted" id="tap-sfm-note">Recommended starting speeds are 10 SFM for stainless steel and 20 SFM for aluminum or plastic.</span></div></div>
<div class="tap-setup-row"><label for="rpm">Spindle speed (RPM)</label><output id="rpm" for="tap-sfm" aria-live="polite"></output></div>
<div class="tap-setup-row"><span>Thread pitch</span><span id="feed-thread-pitch"></span></div>
<div class="tap-setup-row"><span>Feed equation</span><span id="feed-equation"></span></div>
<div class="tap-setup-row"><label for="calculated-feed">Tap feed</label><output id="calculated-feed" for="tap-sfm" aria-live="polite"></output></div>
</div></div>
</details>
</div>
<figure class="detail-diagram thread-diagram">
<svg viewBox="0 0 352 128" role="img" aria-labelledby="thread-diagram-title" xmlns="http://www.w3.org/2000/svg">
<title id="thread-diagram-title">Cross-section before and after tapping showing drill diameter, internal major and minor diameters, and thread pitch</title>
<defs>
<marker id="thread-dimension-arrow" viewBox="0 0 8 8" refX="8" refY="4" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0 0L8 4 0 8Z" fill="currentColor"/></marker>
</defs>
<g fill="#e7eff8" stroke="currentColor" stroke-width="1.15">
<path id="thread-drill-section" d="M19 20H130V58H19ZM19 78H130V112H19Z"/>
<path d="M186 20H288V46H282L273 58H268L259 36H254L245 58H240L231 36H226L217 58H212L203 36H198L189 58H186Z"/>
<path d="M186 112H288V90H282L273 78H268L259 100H254L245 78H240L231 100H226L217 78H212L203 100H198L189 78H186Z"/>
</g>
<path d="M12 68H137M178 68H293" fill="none" stroke="#76879a" stroke-width=".8" stroke-dasharray="4 3"/>
<g fill="none" stroke="#52667d" stroke-width=".75">
<path id="thread-drill-guides" d="M130 58H144M130 78H144"/><path d="M259 36H317M259 100H317M273 58H301M273 78H301M226 36V10M254 36V10"/>
<g marker-start="url(#thread-dimension-arrow)" marker-end="url(#thread-dimension-arrow)"><path id="thread-drill-arrow" d="M142 58V78"/><path d="M298 58V78M314 36V100M226 13H254"/></g>
</g>
<g font-family="system-ui,sans-serif" font-size="10" fill="currentColor" text-anchor="middle">
<text x="86" y="124">Before tapping</text>
<text x="237" y="124">After tapping</text>
<text x="159" y="65">Ø Drill</text>
<text x="240" y="9">Pitch</text>
<text x="301" y="52">Ø Minor</text>
<text x="326" y="32">Ø Major</text>
</g>
</svg>
</figure>
</div>
</section>
<section class="selection" id="clearance-section" aria-labelledby="clearance-column-title">
<h2 id="clearance-column-title">Clearance holes</h2>
<div class="column-inner">
<div class="column-control"><label for="detail-hole-type">Hole type</label>
<select id="detail-hole-type"><option value="plain">Clearance hole</option><option value="counterbore">Counterbore (Cbore)</option><option value="countersink">Countersink (Csink)</option></select>
</div>
<svg class="hole-sketch-defs" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
<defs>
<pattern id="hole-sketch-hatch" width="6" height="6" patternUnits="userSpaceOnUse">
<rect width="6" height="6" fill="#f1f5f9"/>
<path d="M-1 1L1-1M0 6L6 0M5 7L7 5" fill="none" stroke="#aab9cb" stroke-width=".65"/>
</pattern>
<marker id="hole-sketch-arrow" viewBox="0 0 8 8" refX="8" refY="4" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0 0L8 4 0 8Z" fill="#50617a"/></marker>
</defs>
</svg>
<div class="hole-detail-group" id="hole-detail-plain" hidden>
<div class="hole-facts"><p class="table-caption">Through-hole drill sizes</p>
<dl class="facts" id="clearance-fit-facts"></dl></div>
<figure class="hole-drawing">
<svg viewBox="0 0 280 146" role="img" aria-labelledby="through-sketch-title through-dimension" xmlns="http://www.w3.org/2000/svg">
<title id="through-sketch-title">Through-hole section drawing, normal-fit diameter</title>
<path class="workpiece" d="M24 48H102V112H24ZM148 48H226V112H148Z"/>
<path class="axis" d="M125 43V120"/>
<path class="guide" d="M102 29V48M148 29V48"/>
<path class="dimension" d="M102 33H148"/>
<text id="through-dimension" x="125" y="22">\xD8D</text>
</svg>
</figure>
</div>
<div class="hole-detail-group" id="hole-detail-counterbore" hidden>
<div class="hole-facts"><p class="table-caption">Counterbore for SHCS</p>
<dl class="facts" id="counterbore-facts"></dl></div>
<figure class="hole-drawing">
<svg viewBox="0 0 280 146" role="img" aria-labelledby="counterbore-sketch-title counterbore-diameter counterbore-depth counterbore-through" xmlns="http://www.w3.org/2000/svg">
<title id="counterbore-sketch-title">Counterbore section drawing</title>
<path class="workpiece" d="M24 48H80V76H103V112H24ZM170 48H226V112H147V76H170Z"/>
<path class="axis" d="M125 43V120"/>
<path class="guide" d="M80 29V48M170 29V48M227 48H248M173 76H248M103 112V130M147 112V130"/>
<path class="dimension" d="M80 33H170M244 48V76M103 126H147"/>
<text id="counterbore-diameter" x="125" y="22">\xD8D\u2081</text>
<text id="counterbore-depth" x="237" y="35">H</text>
<text id="counterbore-through" x="125" y="140">\xD8D</text>
</svg>
</figure>
</div>
<div class="hole-detail-group" id="hole-detail-countersink" hidden>
<div class="hole-facts"><p class="table-caption">Countersink for FHCS</p>
<dl class="facts" id="countersink-facts"></dl></div>
<figure class="hole-drawing">
<svg viewBox="0 0 280 146" role="img" aria-labelledby="countersink-sketch-title countersink-diameter countersink-angle countersink-through" xmlns="http://www.w3.org/2000/svg">
<title id="countersink-sketch-title">Countersink section drawing</title>
<path class="workpiece" id="countersink-section-shape"/>
<path class="axis" d="M125 43V120"/>
<path class="guide" d="M90 29V48M160 29V48M105 112V130M145 112V130"/>
<path class="axis" id="countersink-cone-axis"/>
<path class="dimension" d="M90 33H160M105 126H145"/>
<path class="dimension" id="countersink-angle-arc"/>
<text id="countersink-diameter" x="125" y="22">\xD8D\u2082</text>
<text id="countersink-angle" x="125" y="107">A</text>
<text id="countersink-through" x="125" y="140">\xD8D</text>
</svg>
</figure>
</div>
<p class="column-note" id="detail-hole-note"></p>
</div>
</section>
<section class="selection" id="head-section" aria-labelledby="screw-column-title">
<h2 id="screw-column-title">Screw information</h2>
<div class="column-inner detail-pair">
<div>
<div class="column-control"><label for="detail-screw-style">Head style</label>
<select id="detail-screw-style"><option value="SHCS">SHCS \xB7 Socket head</option><option value="BHCS">BHCS \xB7 Button head</option><option value="FHCS">FHCS \xB7 Flat head</option></select>
</div>
<p class="table-caption" id="head-title"></p>
<dl class="facts" id="head-facts"></dl>
</div>
<figure class="detail-diagram"><div id="detail-screw-drawing"></div></figure>
</div>
</section>
</div>
<p class="drawing-note">Drawings not to scale.</p>
</section>
<dialog id="pilot-editor" class="calculator-dialog pilot-editor" aria-labelledby="pilot-editor-title">
<form id="pilot-editor-form">
<h2 id="pilot-editor-title">Stock pilot diameter</h2>
<label for="pilot-editor-value"><span id="pilot-editor-label">Drill diameter</span>
<input id="pilot-editor-value" type="number" step="any" required aria-describedby="pilot-editor-reference pilot-editor-warning" autofocus>
</label>
<p class="muted" id="pilot-editor-reference"></p>
<p class="muted" id="pilot-editor-warning" role="status" hidden></p>
<div class="pilot-editor-actions">
<button type="button" id="pilot-editor-reset" hidden>Use calculated pilot</button>
<button type="button" id="pilot-editor-cancel">Cancel</button>
<button type="submit" class="primary">Save default</button>
</div>
</form>
</dialog>
<div class="dimension-tooltip" id="dimension-tooltip" role="tooltip" hidden></div>
`;
