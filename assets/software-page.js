import { initSiteHeader } from "./site-header.js";

async function initSoftware() {
  initSiteHeader();
  // Public downloads never depend on an owner session. The private API also
  // checks the account on each read and write, including direct file links.
  try {
    const response = await fetch("/api/accounts", { cache: "no-store" });
    if (!response.ok) return;
    const { user } = await response.json();
    if (user?.role !== "admin" && !user?.teamMember) return;
    const { initSoftwareMasters } = await import("./software-masters.js");
    await initSoftwareMasters();
  } catch {
    // Keep public releases usable during a private storage outage.
    const notice = document.querySelector(".software-message");
    notice.textContent = "Private files could not load. Refresh to try again.";
    notice.hidden = false;
  }
}
void initSoftware();
