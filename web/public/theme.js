// Applies the saved palette and light/dark mode before first paint to avoid a flash.
(function () {
  var mode = "dark";
  var palette = "obsidian";
  try {
    mode = localStorage.getItem("keel.theme") || mode;
    palette = localStorage.getItem("keel.palette") || palette;
  } catch (e) {
    /* storage unavailable */
  }
  if (mode === "system") mode = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  document.documentElement.setAttribute("data-theme", mode === "light" ? "light" : "dark");
  document.documentElement.setAttribute("data-palette", palette);
})();
