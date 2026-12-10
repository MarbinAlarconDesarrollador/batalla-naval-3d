/* Interfaz móvil: menú de cabecera, panel inferior plegable y márgenes de cámara */
(() => {
  const root = document.documentElement;
  const hdr = document.querySelector("header");
  const hr = hdr && hdr.querySelector(".hr");
  const main = document.querySelector("main");
  const boards = document.querySelector(".boards");
  if (!hdr || !hr || !main || !boards) return;
  const mq = window.matchMedia("(max-width: 700px), (max-height: 520px)");

  /* ---- menú de la cabecera ---- */
  const btn = document.createElement("button");
  btn.id = "btnHdr";
  btn.type = "button";
  btn.className = "alt";
  btn.textContent = "☰";
  btn.setAttribute("aria-label", "Opciones");
  btn.setAttribute("aria-expanded", "false");
  hdr.insertBefore(btn, hr);
  const setOpen = (v) => {
    hdr.classList.toggle("open", v);
    btn.setAttribute("aria-expanded", v ? "true" : "false");
    btn.textContent = v ? "✕" : "☰";
  };
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    setOpen(!hdr.classList.contains("open"));
  });
  document.addEventListener("pointerdown", (e) => {
    if (hdr.classList.contains("open") && !hdr.contains(e.target)) setOpen(false);
  });
  hr.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (b && !["btnMusic", "btnSfx", "btnTheme"].includes(b.id)) setOpen(false);
  });
  const credit = document.createElement("div");
  credit.className = "hdrcredit";
  credit.innerHTML = "Desarrollado por <b>Marbin Alarcón</b>";
  hr.appendChild(credit);

  /* ---- panel inferior plegable ---- */
  const tog = document.createElement("button");
  tog.id = "dockToggle";
  tog.type = "button";
  tog.className = "alt";
  main.insertBefore(tog, boards);
  const paintTog = () => {
    tog.textContent = boards.classList.contains("min") ? "▴ Panel" : "▾ Panel";
    tog.setAttribute("aria-expanded", boards.classList.contains("min") ? "false" : "true");
  };
  tog.addEventListener("click", () => {
    boards.classList.toggle("min");
    paintTog();
    measure();
  });
  paintTog();

  /* se pliega solo al empezar la batalla, para ver el mar */
  let lastPhase = "";
  const phaseWatch = () => {
    try {
      const ph = typeof G !== "undefined" && G ? G.phase : "";
      if (ph !== lastPhase) {
        if (ph === "battle" && mq.matches) {
          boards.classList.add("min");
          paintTog();
        }
        if (ph === "setup") {
          boards.classList.remove("min");
          paintTog();
        }
        lastPhase = ph;
      }
    } catch (e) {}
  };

  /* ---- márgenes que la interfaz le quita a la escena ---- */
  const vis = (el) => !!el && !el.hidden && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";
  function measure() {
    const hh = Math.round(hdr.getBoundingClientRect().bottom);
    root.style.setProperty("--hdrH", hh + "px");
    let top = 0;
    let bottom = 0;
    let right = 0;
    if (mq.matches && root.classList.contains("mode3d")) {
      const land = window.matchMedia("(max-height: 520px) and (orientation: landscape)").matches;
      top = hh;
      for (const sel of ["#banner", "#vsBar", "#camBar", "#connPanel"]) {
        const el = document.querySelector(sel);
        if (vis(el)) top = Math.max(top, Math.round(el.getBoundingClientRect().bottom));
      }
      const docked = vis(boards) && !boards.classList.contains("min");
      if (docked) {
        const r = boards.getBoundingClientRect();
        if (land) right = Math.round(r.width);
        else bottom = Math.round(window.innerHeight - r.top);
      }
      root.style.setProperty("--dockH", (land ? 0 : bottom) + "px");
      top += 4;
    } else {
      root.style.setProperty("--dockH", "0px");
    }
    if (window.Scene3D && Scene3D.setInsets) Scene3D.setInsets(top, bottom, 0, right);
  }

  setInterval(() => {
    phaseWatch();
    measure();
  }, 400);
  window.addEventListener("resize", () => setTimeout(measure, 60));
  window.addEventListener("orientationchange", () => setTimeout(measure, 250));
  measure();
})();

/* texto de ayuda adaptado a pantallas táctiles */
(() => {
  if (!window.matchMedia("(hover: none)").matches) return;
  const h = document.getElementById("hint");
  if (h) h.innerHTML = "Elige un barco y toca el mar para colocarlo. Toca un barco ya colocado en la lista para moverlo.";
})();
