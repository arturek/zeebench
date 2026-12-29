(function () {
  var SETTINGS_KEY = "zeebench:settings:v1";
  var media = window.matchMedia("(prefers-color-scheme: light)");

  function readStoredTheme() {
    try {
      var raw = localStorage.getItem(SETTINGS_KEY);
      if (!raw) return "dark";
      var parsed = JSON.parse(raw);
      var mode = parsed && parsed.theme;
      if (mode === "light" || mode === "dark" || mode === "auto") return mode;
    } catch {
      // ignore storage errors
    }
    return "dark";
  }

  function resolveTheme(mode) {
    if (mode === "light") return "light";
    if (mode === "auto" && media.matches) return "light";
    return "dark";
  }

  function applyTheme(effective) {
    if (effective === "light") {
      document.documentElement.setAttribute("data-theme", "light");
    } else {
      document.documentElement.removeAttribute("data-theme");
    }
    var btn = document.querySelector("[data-theme-toggle]");
    if (btn) {
      btn.textContent = effective === "light" ? "Dark theme" : "Light theme";
      btn.setAttribute("aria-label", "Switch to " + (effective === "light" ? "dark" : "light") + " theme");
    }
  }

  // Apply immediately before paint
  var overrideTheme = null;
  applyTheme(resolveTheme(readStoredTheme()));

  // Sync live with changes made in the main workbench tab
  window.addEventListener("storage", function (event) {
    if (event.key === SETTINGS_KEY) {
      overrideTheme = null;
      applyTheme(resolveTheme(readStoredTheme()));
    }
  });

  if (media.addEventListener) {
    media.addEventListener("change", function () {
      if (overrideTheme === null && readStoredTheme() === "auto") {
        applyTheme(resolveTheme("auto"));
      }
    });
  }

  function markCurrentNav() {
    var path = window.location.pathname;
    if (path === "/help" || path === "/help/") path = "/help/index.html";
    var links = document.querySelectorAll(".sidebar nav a[href]");
    for (var i = 0; i < links.length; i++) {
      var href = links[i].getAttribute("href");
      if (!href || href.indexOf("#") !== -1) continue;
      if (href === path || href + ".html" === path) {
        links[i].setAttribute("aria-current", "page");
      }
    }
  }

  document.addEventListener("DOMContentLoaded", function () {
    markCurrentNav();
    applyTheme(overrideTheme || resolveTheme(readStoredTheme()));
    var btn = document.querySelector("[data-theme-toggle]");
    if (btn) {
      btn.addEventListener("click", function () {
        var current = document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark";
        overrideTheme = current === "light" ? "dark" : "light";
        applyTheme(overrideTheme);
      });
    }

    var backLinks = document.querySelectorAll('a.btn[href="/"]');
    for (var i = 0; i < backLinks.length; i++) {
      backLinks[i].addEventListener("click", function (event) {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
          return;
        }
        try {
          if (window.opener && !window.opener.closed && window.opener.name) {
            var win = window.open("", window.opener.name);
            if (win) {
              event.preventDefault();
              win.focus();
            }
          }
        } catch {
          // fall back to normal navigation
        }
      });
    }
  });
})();
