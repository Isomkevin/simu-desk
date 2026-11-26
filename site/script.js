// Simu Desk marketing site: mobile menu, plan preselection and the enquiry form (opens the visitor's mail app).
(function () {
  "use strict";

  var EMAIL = "lesomdynamics@gmail.com";

  // Mobile menu
  var btn = document.getElementById("menu-btn");
  var nav = document.getElementById("nav");
  function setMenu(open) {
    nav.classList.toggle("open", open);
    btn.setAttribute("aria-expanded", String(open));
    btn.setAttribute("aria-label", open ? "Close menu" : "Open menu");
  }
  if (btn && nav) {
    btn.addEventListener("click", function () {
      setMenu(!nav.classList.contains("open"));
    });
    nav.addEventListener("click", function (e) {
      if (e.target.tagName === "A") setMenu(false);
    });
  }

  // Preselect the plan when arriving from a pricing button (?plan=lodge#contact)
  var form = document.getElementById("contact-form");
  var planSelect = document.getElementById("f-plan");
  var params = new URLSearchParams(window.location.search);
  var wanted = params.get("plan");
  if (planSelect && wanted) {
    for (var i = 0; i < planSelect.options.length; i++) {
      if (planSelect.options[i].value === wanted) {
        planSelect.selectedIndex = i;
        break;
      }
    }
  }

  // Enquiry form: builds a mailto link. Nothing is sent to or stored on this website.
  if (!form) return;
  var status = document.getElementById("form-status");

  function value(name) {
    var el = form.elements.namedItem(name);
    return el ? String(el.value || "").trim() : "";
  }

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    var name = value("name");
    var phone = value("phone");
    var digits = phone.replace(/\D/g, "");

    if (!name || digits.length < 9) {
      status.textContent = !name
        ? "Please enter your name."
        : "Please enter a phone number we can reach you on.";
      status.dataset.tone = "bad";
      return;
    }

    var plan = planSelect.options[planSelect.selectedIndex];
    var planLabel = plan ? plan.text : "Not sure yet";
    var lodge = value("lodge") || "(not given)";
    var rooms = value("rooms") || "(not given)";
    var message = value("message") || "(none)";

    var subject = "Simu Desk enquiry: " + name + (lodge !== "(not given)" ? " - " + lodge : "");
    var body = [
      "Hello LESOM Dynamics,",
      "",
      "I would like to know more about Simu Desk.",
      "",
      "Name: " + name,
      "Phone or WhatsApp: " + phone,
      "Lodge name: " + lodge,
      "Number of rooms: " + rooms,
      "Plan: " + planLabel,
      "",
      "Message:",
      message
    ].join("\n");

    var link = "mailto:" + EMAIL +
      "?subject=" + encodeURIComponent(subject) +
      "&body=" + encodeURIComponent(body);

    status.textContent = "Opening your email app. If nothing opens, write to " + EMAIL + " directly.";
    status.dataset.tone = "ok";
    window.location.href = link;
  });
})();
