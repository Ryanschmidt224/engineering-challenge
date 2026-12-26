// The shared kit also serves classic scripts. Resolve it when rendering so
// importing a module never requires a browser or an initialized page.
export const button = (label, run, options) =>
  window.BSUI.button(label, run, options);
export const section = (options) => window.BSUI.section(options);
export const smallButton = (label, run, variant = "quiet") =>
  button(label, run, { variant, small: true });
