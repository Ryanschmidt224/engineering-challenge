/* Centralized, accessible confirmation and input popups.
   Browser unload warnings remain native; application prompts use the shared frame. */
(() => {
  "use strict";
  if (window.BSDialogs) return;
  const open = (options) => window.BSConfirmation.open(options);
  // Delegate to newly rendered controls. Only one shared surface can be
  // active, including controls inside a dialog in the browser's top layer.
  const globalTooltip = document.createElement("div");
  globalTooltip.className = "bs-global-tooltip";
  globalTooltip.id = "bs-global-tooltip";
  globalTooltip.setAttribute("role", "tooltip");
  globalTooltip.hidden = true;
  document.body.append(globalTooltip);

  const helpTarget = (node) =>
    node instanceof Element ? node.closest(".bs-help-button") : null;
  let activeTooltip, pendingTooltip, tooltipTimer;
  let keyboard = true,
    pressedHelp;

  function tooltipTarget(node) {
    const el =
      node instanceof Element && node.closest("[data-bs-tooltip],[title]");
    if (!el || el.closest(".bs-action-input-help")) return null;
    // A nested action should not inherit help from its containing panel.
    const control = node.closest("a,button,select,textarea,input");
    return control && control !== el && el.contains(control) ? null : el;
  }

  function message(target) {
    // Remove the native popup before its own timer fires. Re-read title
    // whenever a control's owner has updated or cleared its explanation.
    if (target.hasAttribute("title")) {
      const text = target.getAttribute("title").trim();
      target.removeAttribute("title");
      if (text) target.dataset.bsTooltip = text;
      else delete target.dataset.bsTooltip;
      if (
        text &&
        target.matches("a,button,[role=button]") &&
        !target.matches("[aria-label],[aria-labelledby]") &&
        !target.querySelector('img[alt]:not([alt=""])') &&
        !/[\p{L}\p{N}]/u.test(target.textContent)
      )
        target.setAttribute("aria-label", text);
    }
    return target.dataset.bsTooltip?.trim() || "";
  }

  const comparable = (text) =>
    text.trim().replace(/\s+/g, " ").replace(/\.$/, "").toLowerCase();
  const clipped = (el) =>
    (el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1) ||
    (el.clientHeight > 0 && el.scrollHeight > el.clientHeight + 1);

  function repeatsVisibleText(target, text) {
    // An icon's accessible name may match its tip without being visible.
    // Read the rendered label, not aria-label, and only measure after dwell.
    const visible = target.matches("select")
      ? target.selectedOptions[0]?.textContent
      : target.matches("input,textarea")
        ? target.value
        : target.innerText;
    if (!visible || comparable(visible) !== comparable(text)) return false;
    return !clipped(target) && !Array.from(target.children).some(clipped);
  }

  function dismissTooltip() {
    clearTimeout(tooltipTimer);
    pendingTooltip = null;
    if (activeTooltip) {
      const previous = activeTooltip.getAttribute("aria-describedby") || "";
      const restored = previous
        .split(/\s+/)
        .filter((id) => id !== globalTooltip.id)
        .join(" ");
      if (restored) activeTooltip.setAttribute("aria-describedby", restored);
      else activeTooltip.removeAttribute("aria-describedby");
    }
    activeTooltip = null;
    globalTooltip.hidden = true;
  }

  function positionTooltip(target) {
    const bounds = target.getBoundingClientRect();
    const margin = 12,
      gap = 9;
    const w = globalTooltip.offsetWidth,
      h = globalTooltip.offsetHeight;
    const x = Math.max(
      margin,
      Math.min(
        window.innerWidth - w - margin,
        bounds.left + bounds.width / 2 - w / 2,
      ),
    );
    let top = bounds.bottom + gap;
    if (top + h > window.innerHeight - margin && bounds.top - h - gap >= margin)
      top = bounds.top - h - gap;
    else top = Math.max(margin, Math.min(top, window.innerHeight - h - margin));
    globalTooltip.style.left = x + "px";
    globalTooltip.style.top = top + "px";
  }

  function showTooltip(target) {
    dismissTooltip();
    if (!target?.isConnected) return;
    const text = message(target);
    if (!text || repeatsVisibleText(target, text)) return;
    const host = target.closest("dialog:modal") || document.body;
    if (globalTooltip.parentNode !== host) host.append(globalTooltip);
    activeTooltip = target;
    globalTooltip.textContent = text;
    globalTooltip.hidden = false;
    if (
      target.getAttribute("aria-label") !== text &&
      target.getAttribute("aria-description") !== text
    ) {
      const ids = target.getAttribute("aria-describedby") || "";
      target.setAttribute(
        "aria-describedby",
        [ids, globalTooltip.id].filter(Boolean).join(" "),
      );
    }
    positionTooltip(target);
  }

  document.addEventListener(
    "pointerover",
    (event) => {
      if (event.pointerType === "touch" || event.buttons) return;
      const target = tooltipTarget(event.target);
      if (!target || target === activeTooltip || target === pendingTooltip)
        return;
      dismissTooltip();
      if (!message(target)) return;
      pendingTooltip = target;
      tooltipTimer = setTimeout(() => showTooltip(target), 650);
    },
    true,
  );
  document.addEventListener(
    "pointerout",
    (event) => {
      if (event.pointerType === "touch") return;
      const target = pendingTooltip || activeTooltip;
      if (!target || !target.contains(event.target)) return;
      if (
        event.relatedTarget instanceof Node &&
        target.contains(event.relatedTarget)
      )
        return;
      dismissTooltip();
    },
    true,
  );

  // A pointer click also moves focus, including on text boxes. Never let
  // that synthetic focus reopen a tip that the user just dismissed.
  document.addEventListener(
    "focusin",
    (event) => {
      if (keyboard) showTooltip(tooltipTarget(event.target));
    },
    true,
  );
  document.addEventListener("focusout", dismissTooltip, true);
  document.addEventListener(
    "keydown",
    (event) => {
      keyboard = true;
      if (event.key !== "Escape") return;
      if (activeTooltip) {
        event.preventDefault();
        event.stopPropagation();
      }
      dismissTooltip();
    },
    true,
  );
  document.addEventListener(
    "pointerdown",
    (event) => {
      keyboard = false;
      pressedHelp =
        helpTarget(event.target) === activeTooltip ? activeTooltip : null;
      dismissTooltip();
    },
    true,
  );
  document.addEventListener(
    "click",
    (event) => {
      const help = helpTarget(event.target);
      dismissTooltip();
      if (help && help !== pressedHelp) showTooltip(help);
      pressedHelp = null;
    },
    true,
  );
  for (const type of ["dragstart", "pointercancel"])
    document.addEventListener(type, dismissTooltip, true);
  window.addEventListener("scroll", dismissTooltip, true);
  window.addEventListener("resize", dismissTooltip);
  window.addEventListener("blur", dismissTooltip);

  // Reusable help detail: hover remains concise; double-click opens examples.
  // Pages can supply examples through data-bs-examples (JSON string array).
 const examplesFor=target=>{
  try{
   const data=JSON.parse(target.getAttribute("data-bs-examples")||"[]");
   return Array.isArray(data)?data.filter(item=>typeof item==="string"&&item.trim()).slice(0,8):[];
  }catch{return []}
 };
 const showHelpDetail=target=>{
  if(!target)return;
  dismissTooltip();
  const explanation=(target.dataset.bsTooltip||target.getAttribute("title")||target.getAttribute("aria-label")||"").trim();
  const examples=examplesFor(target);
  const topic=target.dataset.bsHelpTopic||"";
  const heading=(target.dataset.bsHelpTitle||"Field help").trim();
  const dialog=document.createElement("dialog");dialog.className="bs-dialog bs-help-detail-dialog";
  dialog.setAttribute("aria-label",heading);
  const header=document.createElement("div");header.className="bs-help-detail-header";
  const title=document.createElement("h2");title.textContent=heading;
  const close=document.createElement("button");close.type="button";close.className="bs-help-detail-close";
  close.setAttribute("aria-label","Close examples");close.textContent="×";
  header.append(title,close);dialog.append(header);
  const description=document.createElement("p");description.textContent=explanation;dialog.append(description);
  if(topic==="container"){
   // All project items have a stable container. What changes is the
   // implementation linked to it, or whether an implementation exists yet.
   const scenarios=[
    {name:"Custom part — made in-house",container:"Motor Mount",part:"A custom motor bracket",contents:"Rev A: 3D-printed prototype; Rev B: stamped steel. Both are revisions of the same part"},
    {name:"Purchased part",container:"Motor Driver",part:"A manufacturer's motor driver, identified by its MPN",contents:"Suppliers, wiring notes and tests; other commercial drivers can be listed as alternatives"},
    {name:"Part from Workshop",container:"Measure Voltage",part:"A multimeter selected from your Workshop",contents:"The container has its own project notes and assembly instructions. Workshop source data stays unchanged"},
    {name:"Custom part — purchased",container:"Enclosure",part:"A custom enclosure made by a supplier",contents:"Drawings, revisions, supplier and inspections; manufacturing changes are tracked as revisions"},
    {name:"Assembly or subsystem",container:"Power System",part:"Child containers for the regulator, protection and connectors",contents:"Each child has its own parts, instructions and revisions"},
    {name:"Part not chosen yet",container:"Detect Position",part:"No part selected yet",contents:"Keep project notes and history until a sensor or another solution is chosen"},
    {name:"Document or software work",container:"Control Logic",part:"Code or technical documentation",contents:"Instructions, source files, testing notes and revisions"}
   ];
   const intro=document.createElement("p");intro.className="bs-help-detail-intro";
   intro.textContent="A container is a permanent place in the project hierarchy. Custom part design changes belong in Revisions. Purchased parts can have alternative supplier or manufacturer parts.";
   dialog.append(intro);
   const list=document.createElement("div");list.className="bs-help-scenarios";
   for(const item of scenarios){
    const section=document.createElement("section");section.className="bs-help-scenario";
    const h=document.createElement("h3");h.textContent=item.name;section.append(h);
    for(const [label,value] of [["Container",item.container],["Part",item.part],["Records",item.contents]]){
     const row=document.createElement("div");row.className="bs-help-scenario-row";
     const key=document.createElement("strong");key.textContent=label;
     const detail=document.createElement("span");detail.textContent=value;
     row.append(key,detail);section.append(row);
    }
    list.append(section);
   }
   dialog.classList.add("bs-help-container-guide");
   dialog.append(list);
  }else if(examples.length){
   const exampleTitle=document.createElement("h3");exampleTitle.textContent="Examples";dialog.append(exampleTitle);
   const list=document.createElement("ul");list.className="bs-help-examples";
   for(const example of examples){const li=document.createElement("li");li.textContent=example;list.append(li)}
   dialog.append(list);
  }
  const finish=()=>{if(dialog.open)dialog.close();dialog.remove();if(target.isConnected)target.focus?.({preventScroll:true})};
  close.addEventListener("click",finish);
  dialog.addEventListener("cancel",event=>{event.preventDefault();finish()});
  dialog.addEventListener("click",event=>{if(event.target===dialog)finish()});
  document.body.append(dialog);
  dialog.showModal();close.focus();
 };
 // Two taps on simple help mean open and dismiss. Only interrupt that
 // toggle for a dialog when there is additional material to read.
 const detailTarget=node=>{
  const target=helpTarget(node);
  return target&&(target.dataset.bsHelpTopic || examplesFor(target).length)?target:null;
 };
 document.addEventListener("dblclick",event=>{
  const target=detailTarget(event.target);
  if(!target)return;
  event.preventDefault();event.stopPropagation();showHelpDetail(target);
 },true);
 document.addEventListener("keydown",event=>{
  const target=detailTarget(event.target);
  if(!target||!["Enter"," "].includes(event.key))return;
  event.preventDefault();showHelpDetail(target);
 },true);
  const helpButton = (label, message, examples = []) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "bs-help-button";
    button.textContent = "ⓘ";
    button.dataset.bsTooltip = message;
    button.dataset.bsHelpTitle = label;
    button.dataset.bsExamples = JSON.stringify(examples);
    button.setAttribute("aria-label", label);
    return button;
  };

  // A help button inside a summary must not expand or collapse the section.
  function tooltip(label, message) {
    const button = helpButton(label, message);
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
    });
    return button;
  }
 window.BSDialogs=Object.freeze({
  tooltip,
  helpButton,
  valueTooltip:()=>tooltip("Value symbols and Windows Alt codes",
   "Windows: hold Alt, type the code on the numeric keypad with Num Lock on, then release Alt. Ω (ohms): Alt+234. µ (micro): Alt+0181. ± (plus/minus): Alt+0177. ° (degrees): Alt+0176. You can also copy these symbols: Ω µ ± °. Examples: 10 kΩ, 100 µF, ±5%."),
  alert:(message,options={})=>open({...options,message,notice:true,confirmLabel:"Close"}),
  confirm:(message,options={})=>open({...options,message,confirmLabel:options.confirmLabel||"Confirm"}),
  danger:(message,options={})=>open({...options,message,danger:true,confirmLabel:options.confirmLabel||"Delete"}),
  prompt:(message,value="",options={})=>open({...options,message,value,input:true,confirmLabel:options.confirmLabel||"Save"})
 });
})();
