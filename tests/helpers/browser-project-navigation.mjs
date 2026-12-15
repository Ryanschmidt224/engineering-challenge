// Desktop leaves the sidebar open. Phones disclose the same controls on demand.
export async function openProjectNavigation(page) {
  if (page.viewportSize().width > 640) return;
  const toggle = page.getByRole("button", { name: /^Feature tree & pages/ });
  if ((await toggle.getAttribute("aria-expanded")) === "false")
    await toggle.click();
}
