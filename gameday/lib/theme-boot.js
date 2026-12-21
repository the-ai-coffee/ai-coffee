// Applies the saved GameDay theme before the first paint, so a light-theme
// player never sees a dark flash. Classic script (not a module) on purpose:
// it runs synchronously in <head>. Dark is the default; the toggle lives in
// gameday/lib/theme.js and writes the same key.
(function () {
  var theme = "dark";
  try {
    if (localStorage.getItem("aic-gameday-theme") === "light") theme = "light";
  } catch (e) {
    /* storage blocked: keep the default */
  }
  document.documentElement.setAttribute("data-theme", theme);
  document.documentElement.style.colorScheme = theme;
  // browser chrome matches the top bar (--gd-bar); same values as theme.js
  var meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", theme === "light" ? "#f9f7ef" : "#1a2326");
})();
