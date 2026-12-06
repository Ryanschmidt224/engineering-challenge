export const referenceMarkup = `<section class="reference-panel" id="thread-panel">
<div class="reference-heading"><h2>Bolts, taps &amp; clearance holes</h2><button type="button" id="print-chart">Print chart</button></div>
<div class="reference-body">
<div class="reference-toolbar">
<div class="reference-switch" aria-label="Reference view" role="group"><button type="button" data-view="screws" aria-pressed="true">Bolts</button><button type="button" data-view="taps" aria-pressed="false">Taps</button><button type="button" data-view="clearance" aria-pressed="false">Clearance Holes</button></div>
<label class="search"><span id="catalog-search-label">Find a size</span><input type="search" id="search" placeholder="e.g. 1/2-13, #10, M6"></label>
</div>
<div class="reference-switch" aria-label="Units" role="group">
<button type="button" data-unit="all" aria-pressed="true">All</button><button type="button" data-unit="in" aria-pressed="false">Inch</button><button type="button" data-unit="mm" aria-pressed="false">Metric</button>
</div>
<div class="reference-switch" id="screw-style-switch" aria-label="Screw head style" role="group">
<button type="button" data-screw-style="SHCS" aria-pressed="true">SHCS</button><button type="button" data-screw-style="BHCS" aria-pressed="false">BHCS</button><button type="button" data-screw-style="FHCS" aria-pressed="false">FHCS</button>
</div>
<div id="tap-chart-switch" hidden>
<label class="tap-catalog-label" for="tap-family"><span id="tap-family-label">Tap family</span>
<select id="tap-family" aria-labelledby="tap-family-label">
<optgroup label="OSG">
<option value="sft" selected>A-SFT · Blind holes</option>
<option value="pot">A-POT · Through holes</option>
<option value="nrt">HY-PRO NRT · Form tapping</option>
<option value="npt">General Purpose · NPT</option>
</optgroup>
</select></label>
</div>
<div class="reference-switch" id="hole-type-switch" aria-label="Hole type" role="group" hidden>
<button type="button" data-hole-type="counterbore" aria-pressed="false">Counterbore</button><button type="button" data-hole-type="countersink" aria-pressed="false">Countersink</button><button type="button" data-hole-type="plain" aria-pressed="true">Clearance hole</button>
</div>
<figure class="chart-photo" id="chart-figure"><div id="screw-drawing"></div><figcaption>
<strong id="chart-photo-title"></strong><p id="chart-photo-note" class="muted"></p><p id="chart-photo-credit" class="muted"></p>
</figcaption></figure>
<section class="tap-depth" id="tap-depth" aria-labelledby="tap-depth-title" hidden>
<h3 id="tap-depth-title">Blind-hole drill depth</h3>
<div class="tap-depth-fields">
<label id="tap-material-field">Material<select id="tap-material" aria-label="Material">
<option value="plastic">Plastic · 75%</option>
<option value="aluminum" selected>Aluminum · 60%</option>
<option value="stainless">Stainless steel · 55%</option>
</select></label>
<label id="tap-depth-basis-field">Full thread depth<select id="tap-depth-basis" aria-label="Full thread depth basis">
<option value="major" selected>2 × major diameter</option><option value="custom">Custom</option>
</select></label>
<label id="tap-custom-depth-field" hidden>Custom full thread depth<input type="number" id="full-thread-depth" min="0" step="any" value="0.25"></label>
<label id="through-thickness-field" hidden>Part thickness<input type="number" id="through-thickness" min="0" step="any" value="0.25"></label>
<label id="tap-depth-unit-field" hidden><span id="tap-depth-unit-label">Depth units</span><select id="tap-depth-unit" aria-labelledby="tap-depth-unit-label"><option value="in">Inch</option><option value="mm">mm</option></select></label>
<label id="tap-angle-field">Drill point angle (°)<input type="number" id="tap-drill-angle" min="1" max="180" step="any" value="135"></label>
</div>
<p class="muted" id="tap-blind-formula">Use the full-diameter and drill-tip depths as setup estimates. Check usable tap reach and bottom clearance.</p>
<p class="muted" id="tap-pilot-reference">Select the catalog pilot range to see the material estimate or use a drill you stock.</p>
<p class="muted" id="tap-form-margin" hidden>Form-tap travel includes OSG’s 1.5-pitch margin. Include any protruding center length when setting up the actual tool.</p>
<p class="muted" id="tap-plastic-form-note" hidden>Select a cut tap to calculate a pilot for plastic.</p>
<p class="muted" id="tap-through-note" hidden>Travel from the entry face to the tap tip includes the part thickness and axial lead. Check clearance beyond the exit face.</p>
</section>
<p id="pilot-storage-note" class="muted" role="status" hidden></p>
<div id="thread-results" class="reference-body" aria-label="Reference charts"></div>
<p id="table-note" class="muted"></p>
<p class="muted" id="tap-catalog-source" hidden></p>
<p class="muted references" id="thread-references">References: <a href="https://8-00.github.io/0/ASME-CLEARANCE-HOLES.pdf">ASME B18.2.8 clearance sizes</a> · <a href="https://help.solidworks.com/2021/english/SolidWorks/cworks/r_Tensile_Stress_Area_Bolt.htm">Stress-area formulas</a></p>
<p class="muted references" id="hole-references" hidden>#12 through-hole fits from ASME B18.3 Appendix A. <a href="https://help.solidworks.com/2026/English/SolidWorks/Sldworks/r_HIDD_DVE_HW_HOLE_SPEC.htm">SOLIDWORKS Hole Wizard</a> · <a href="https://8-00.github.io/0/ASME-CLEARANCE-HOLES.pdf">ASME B18.2.8</a> · <a href="https://www.mettex.co.uk/wp-content/uploads/2014/11/Fabory-Fasteners-Basic-Standards.pdf#page=7">ISO 273</a> · <a href="https://www.finesz.com/pic/ASME%20B18.3.pdf#page=59">ASME B18.3</a> · <a href="https://www.fabdigit.com/guides/clearance-hole-chart/">DIN 974-1 counterbores</a> · <a href="https://www.fasteners.eu/standards/din/7991/">DIN 7991 flat heads</a> · <a href="https://www.jandesupply.com/reference-metric-socket-head-dimensions.php">ISO 4762 head heights</a> · <a href="https://amesweb.info/charts/decimal-equivalents-of-fractional-wire-letter-sizes.aspx">Drill decimals</a></p>
</div>
</section>
<section class="reference-panel" id="detail-panel" hidden>
<div class="reference-heading detail-header"><h2 id="thread-title" tabindex="-1"></h2><a href="#screws" id="detail-back">Back to sizes</a></div>
<div class="reference-body detail-body">
<div class="detail-reference">
<label for="detail-reference">Reference</label>
<select id="detail-reference">
<optgroup label="Bolts">
<option value="bolt:SHCS">SHCS</option><option value="bolt:BHCS">BHCS</option><option value="bolt:FHCS">FHCS</option>
</optgroup>
<optgroup label="Clearance holes">
<option value="hole:plain">Clearance hole</option><option value="hole:counterbore">Cbore</option><option value="hole:countersink">Csink</option>
</optgroup>
<optgroup label="OSG taps" id="detail-tap-options"></optgroup>
</select>
</div>
<section class="selection" id="clearance-section" aria-labelledby="clearance-title" hidden>
<h3 id="clearance-title"></h3>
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
<dl class="facts" id="clearance-fit-facts"></dl>
<figure class="hole-drawing">
<svg viewBox="0 0 280 146" role="img" aria-labelledby="through-sketch-title through-dimension" xmlns="http://www.w3.org/2000/svg">
<title id="through-sketch-title">Through-hole section drawing, normal-fit diameter</title>
<path class="workpiece" d="M24 48H102V112H24ZM148 48H226V112H148Z"/>
<path class="axis" d="M125 43V120"/>
<path class="guide" d="M102 29V48M148 29V48"/>
<path class="dimension" d="M102 33H148"/>
<text id="through-dimension" x="125" y="22">ØD</text>
</svg>
</figure>
</div>
<div class="hole-detail-group" id="hole-detail-counterbore" hidden>
<dl class="facts" id="counterbore-facts"></dl>
<figure class="hole-drawing">
<svg viewBox="0 0 280 146" role="img" aria-labelledby="counterbore-sketch-title counterbore-diameter counterbore-depth counterbore-through" xmlns="http://www.w3.org/2000/svg">
<title id="counterbore-sketch-title">Counterbore section drawing</title>
<path class="workpiece" d="M24 48H80V76H103V112H24ZM170 48H226V112H147V76H170Z"/>
<path class="axis" d="M125 43V120"/>
<path class="guide" d="M80 29V48M170 29V48M227 48H248M173 76H248M103 112V130M147 112V130"/>
<path class="dimension" d="M80 33H170M244 48V76M103 126H147"/>
<text id="counterbore-diameter" x="125" y="22">ØD₁</text>
<text id="counterbore-depth" x="237" y="35">H</text>
<text id="counterbore-through" x="125" y="140">ØD</text>
</svg>
</figure>
</div>
<div class="hole-detail-group" id="hole-detail-countersink" hidden>
<dl class="facts" id="countersink-facts"></dl>
<figure class="hole-drawing">
<svg viewBox="0 0 280 146" role="img" aria-labelledby="countersink-sketch-title countersink-diameter countersink-angle countersink-through" xmlns="http://www.w3.org/2000/svg">
<title id="countersink-sketch-title">Countersink section drawing</title>
<path class="workpiece" id="countersink-section-shape"/>
<path class="axis" d="M125 43V120"/>
<path class="guide" d="M90 29V48M160 29V48M105 112V130M145 112V130"/>
<path class="axis" id="countersink-cone-axis"/>
<path class="dimension" d="M90 33H160M105 126H145"/>
<path class="dimension" id="countersink-angle-arc"/>
<text id="countersink-diameter" x="125" y="22">ØD₂</text>
<text id="countersink-angle" x="125" y="107">A</text>
<text id="countersink-through" x="125" y="140">ØD</text>
</svg>
</figure>
</div>
</section>
<section class="selection" aria-label="Selected thread"><h3 id="facts-title"></h3><dl class="facts" id="facts"></dl>
<div class="feed" id="feed" hidden><label for="rpm">Spindle speed (RPM)</label><input id="rpm" type="number" min="0" step="any" value="300"><label for="calculated-feed">Tap feed</label><output id="calculated-feed" for="rpm" aria-live="polite"></output></div></section>
<section class="selection" id="tap-product-section" hidden><h3 id="tap-product-title"></h3><dl class="facts" id="tap-product-facts"></dl></section>
<section class="selection" id="head-section" aria-labelledby="head-title" hidden>
<h3 id="head-title"></h3>
<div class="bolt-detail-layout"><dl class="facts" id="head-facts"></dl><div id="detail-screw-drawing"></div></div>
</section>
<p class="muted" id="detail-note"></p>
<p class="references"><a id="related" href="#taps"></a></p>
</div>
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
