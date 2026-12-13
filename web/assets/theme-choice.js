const system = matchMedia("(prefers-color-scheme: dark)");
const apply = () => { document.documentElement.dataset.theme = currentTheme() || (system.matches ? "dark" : "light"); };

/** "light", "dark", or "" to follow the system. */
export const currentTheme = () => localStorage.getItem("theme") || "";
export function setTheme(theme) {
  if (theme) localStorage.setItem("theme", theme);
  else localStorage.removeItem("theme");
  apply();
}
system.addEventListener("change", apply);
