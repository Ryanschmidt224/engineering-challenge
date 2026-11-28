import { initSiteHeader } from "./site-header.js?v=workshop-values-20261128";
import { initProjectSignin } from "./project-signin.js?v=workshop-values-20261128";
initSiteHeader();
const open = initProjectSignin({
  onSignIn: () => location.reload(),
  onSignOut: () => location.reload(),
});
document.querySelector("[data-signin]").onclick = () => open();
