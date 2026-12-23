/* =====================================================================
   kit/lib/mafia.js · Reusable deterministic helpers for Code to Video Studio
   ---------------------------------------------------------------------
   Carga: vendor/gsap/gsap.min.js (+ plugins) y después este fichero
          (en los proyectos va empaquetado en assets/kit/dist/mafia-kit.js). Expone window.MAFIA
          (plus the legacy window.MUS alias).

   Reglas: todo determinista (azar con semilla), todo sobre una
   timeline de GSAP pausada que pasas como `tl`, tiempos en segundos
   locales a la composición en la que llamas al helper.
   Catálogo completo con parámetros: kit/CATALOGO.md
   ===================================================================== */
(function () {
  "use strict";
  const SVGNS = "http://www.w3.org/2000/svg";

  // Plugins de GSAP: se registran si están cargados.
  const plugins = ["DrawSVGPlugin", "MorphSVGPlugin", "SplitText", "MotionPathPlugin", "CustomEase", "ScrambleTextPlugin", "TextPlugin"]
    .map((n) => window[n])
    .filter(Boolean);
  if (plugins.length) gsap.registerPlugin(...plugins);

  // Plugin interno: llama a fn(progreso) en CADA render del tween, también al buscar
  // (seek) hacia atrás o saltando. Es la forma segura de dibujar en canvas o escribir
  // texto calculado: no depende de callbacks que el seek pueda suprimir.
  gsap.registerPlugin({
    name: "mafiaCuadro",
    rawVars: 1, // sin esto GSAP ejecuta las funciones del valor («valores basados en función»)
    init(target, v) {
      this.fn = v.fn;
    },
    render(ratio, data) {
      data.fn(ratio);
    },
  });

  const M = {
    version: "0.1.0",

    /* ------------------------------------------------------------------
       Azar determinista
       ------------------------------------------------------------------ */
    /** Generador con semilla (mulberry32): const r = MAFIA.rand(7); r() → [0,1) */
    rand(seed) {
      let s = seed >>> 0;
      return () => {
        s = (s + 0x6d2b79f5) >>> 0;
        let t = s;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
    },
    /** Número de repeticiones finito para llenar `total` s con ciclos de `ciclo` s. */
    ciclos(total, ciclo) {
      return Math.max(0, Math.floor(total / ciclo) - 1);
    },

    /* ------------------------------------------------------------------
       Nodos
       ------------------------------------------------------------------ */
    /** Crea un nodo SVG: MAFIA.el("circle", {cx, cy, r, class}, padre) */
    el(tag, attrs, parent) {
      const e = document.createElementNS(SVGNS, tag);
      Object.entries(attrs || {}).forEach(([k, v]) => (k === "text" ? (e.textContent = v) : e.setAttribute(k, v)));
      if (parent) parent.appendChild(e);
      return e;
    },
    /** Crea un nodo HTML: MAFIA.html("div", {class: "x", text: "hola", style: "…"}, padre) */
    html(tag, attrs, parent) {
      const e = document.createElement(tag);
      Object.entries(attrs || {}).forEach(([k, v]) => {
        if (k === "text") e.textContent = v;
        else if (k === "html") e.innerHTML = v;
        else e.setAttribute(k, v);
      });
      if (parent) parent.appendChild(e);
      return e;
    },
    /** Resuelve un selector o devuelve el elemento. */
    $(x, raiz) {
      return typeof x === "string" ? (raiz || document).querySelector(x) : x;
    },

    /* ------------------------------------------------------------------
       Animación básica (migrada de MUS)
       ------------------------------------------------------------------ */
    /** Dibuja trazos (cualquier forma SVG con stroke) con stroke-dash. */
    draw(tl, targets, at, dur = 1, stagger = 0.04, ease = "power2.inOut") {
      const els = gsap.utils.toArray(targets);
      if (!els.length) return;
      els.forEach((el) => {
        el.setAttribute("pathLength", "1");
        el.style.strokeDasharray = "1 1.02";
      });
      tl.fromTo(els, { strokeDashoffset: 1 }, { strokeDashoffset: 0, duration: dur, stagger, ease }, at);
    },
    /** Aparición con rebote. */
    pop(tl, targets, at, dur = 0.35, stagger = 0.03) {
      tl.fromTo(targets, { opacity: 0, scale: 0.4, transformOrigin: "50% 50%" }, { opacity: 1, scale: 1, duration: dur, stagger, ease: "back.out(2.2)" }, at);
    },
    /** Fundido de entrada. */
    fade(tl, targets, at, dur = 0.4, stagger = 0) {
      tl.fromTo(targets, { opacity: 0 }, { opacity: 1, duration: dur, stagger, ease: "power1.out" }, at);
    },
    /** Push-in de cámara lento durante toda la escena (desde t=0). */
    push(tl, el, dur, from = 1, to = 1.06, x0 = 0, x1 = 0) {
      tl.fromTo(el, { scale: from, x: x0 }, { scale: to, x: x1, duration: dur, ease: "none" }, 0);
    },
    /** Anima un bloque .ttl (.l1 / .l2 con .kw / .meta) con desenfoque y aberración. */
    title(tl, root, at = 0.1, gap = 0.5) {
      root = M.$(root);
      const l1 = root.querySelector(".l1");
      const l2 = root.querySelector(".l2");
      const meta = root.querySelector(".meta");
      const box = root.querySelector(".ttl");
      const origin = box && box.classList.contains("center") ? "50% 50%" : box && box.classList.contains("right") ? "100% 50%" : "0% 50%";
      // Las capas globales (viñeta, grano) quedan encima del título a propósito: es transparente en el centro.
      [l1, l2, meta].forEach((e) => e && e.setAttribute("data-layout-allow-occlusion", ""));
      if (l1) tl.fromTo(l1, { opacity: 0, y: 26, scale: 1.12, transformOrigin: origin, filter: "blur(14px)" }, { opacity: 1, y: 0, scale: 1, filter: "blur(0px)", duration: 0.75, ease: "expo.out" }, at);
      if (l2) {
        const t2 = l1 ? at + gap : at;
        tl.fromTo(l2, { opacity: 0, scale: 1.18, filter: "blur(18px)", transformOrigin: origin }, { opacity: 1, scale: 1, filter: "blur(0px)", duration: 0.55, ease: "expo.out" }, t2);
        const kws = l2.querySelectorAll(".kw");
        if (kws.length) tl.fromTo(kws, { textShadow: M.SPLIT(16) }, { textShadow: M.SPLIT(0), duration: 0.45, ease: "power2.out" }, t2);
      }
      if (meta) tl.fromTo(meta, { opacity: 0, x: -30 }, { opacity: 1, x: 0, duration: 0.6, ease: "power3.out" }, at + gap + 0.35);
    },
    /** text-shadow de aberración cromática con separación `px` (0 = limpio). */
    SPLIT(px, alpha = 0.75) {
      return `${-px}px 0 rgba(255,30,30,${px ? alpha : 0}), ${px}px 0 rgba(30,220,255,${px ? alpha : 0})`;
    },

    /* ------------------------------------------------------------------
       Dibujo técnico (migrado de MUS)
       ------------------------------------------------------------------ */
    /** Dial astronómico: anillos, marcas de grado, cruz y etiquetas. */
    dial(parent, cx, cy, r, opt = {}) {
      const g = M.el("g", { class: opt.cls || "thin" }, parent);
      (opt.rings || [1, 0.86]).forEach((k) => M.el("circle", { cx, cy, r: r * k }, g));
      const n = opt.ticks || 72;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        const long = i % (opt.major || 6) === 0;
        const r1 = r * (long ? 0.9 : 0.95);
        M.el("line", { x1: cx + Math.cos(a) * r1, y1: cy + Math.sin(a) * r1, x2: cx + Math.cos(a) * r, y2: cy + Math.sin(a) * r }, g);
      }
      if (opt.cross) {
        M.el("line", { x1: cx - r * 1.15, y1: cy, x2: cx + r * 1.15, y2: cy }, g);
        M.el("line", { x1: cx, y1: cy - r * 1.15, x2: cx, y2: cy + r * 1.15 }, g);
      }
      if (opt.labels) {
        const lg = M.el("g", {}, parent);
        opt.labels.forEach((txt, i) => {
          const a = (i / opt.labels.length) * Math.PI * 2 - Math.PI / 2;
          M.el("text", { x: cx + Math.cos(a) * r * 1.09, y: cy + Math.sin(a) * r * 1.09 + 5, class: "lbl", "text-anchor": "middle", text: txt }, lg);
        });
      }
      return g;
    },
    /** Cota de plano: línea con topes y rótulo centrado. */
    dim(parent, x1, y1, x2, y2, label, cls = "thin") {
      const g = M.el("g", { class: cls }, parent);
      M.el("line", { x1, y1, x2, y2 }, g);
      const dx = x2 - x1, dy = y2 - y1, L = Math.hypot(dx, dy), nx = (-dy / L) * 10, ny = (dx / L) * 10;
      M.el("line", { x1: x1 - nx, y1: y1 - ny, x2: x1 + nx, y2: y1 + ny }, g);
      M.el("line", { x1: x2 - nx, y1: y2 - ny, x2: x2 + nx, y2: y2 + ny }, g);
      const t = M.el("text", { x: (x1 + x2) / 2 + nx * 1.8, y: (y1 + y2) / 2 + ny * 1.8 + 5, class: "lbl", "text-anchor": "middle", text: label }, parent);
      return [g, t];
    },

    /* ------------------------------------------------------------------
       Tiempo y cuadros
       ------------------------------------------------------------------ */
    /** Llama a fn(progreso 0→1) en cada render entre `at` y `at+dur`. Seek-safe.
        Úsalo para canvas, texto calculado o cualquier estado que dependa del tiempo. */
    porCuadro(tl, at, dur, fn, ease = "none", inicial = true) {
      if (inicial) fn(0);
      tl.to({}, { mafiaCuadro: { fn }, duration: dur, ease }, at);
    },

    /* ------------------------------------------------------------------
       Números en formato español
       ------------------------------------------------------------------ */
    /** 1234567.8 → "1.234.567,8". opts: {decimales, prefijo, sufijo, miles4 (agrupa 4 cifras: 2.500)} */
    numero(n, opts = {}) {
      const dec = opts.decimales ?? 0;
      const neg = n < 0;
      let [ent, frac] = Math.abs(n).toFixed(dec).split(".");
      if (ent.length > 4 || (opts.miles4 !== false && ent.length === 4)) ent = ent.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
      return (neg ? "−" : "") + (opts.prefijo || "") + ent + (frac ? "," + frac : "") + (opts.sufijo || "");
    },
    /** Contador que sube escribiendo el número formateado en `el`.
        opts: {desde=0, hasta, at=0, dur=1.2, ease="power2.out", decimales, prefijo, sufijo, miles4} */
    contador(tl, el, opts) {
      el = M.$(el);
      const o = Object.assign({ desde: 0, at: 0, dur: 1.2, ease: "power2.out" }, opts);
      M.porCuadro(tl, o.at, o.dur, (p) => (el.textContent = M.numero(o.desde + (o.hasta - o.desde) * p, o)), o.ease);
    },
    /** Escribe `texto` letra a letra en `el` (máquina de escribir) con cursor opcional. */
    escribir(tl, el, texto, at, opts = {}) {
      el = M.$(el);
      const cps = opts.cps || 22;
      const cursor = opts.cursor === false ? "" : opts.cursor || "▌";
      const dur = texto.length / cps;
      M.porCuadro(tl, at, dur, (p) => {
        const n = Math.round(p * texto.length);
        el.textContent = texto.slice(0, n) + (p < 1 || opts.cursorFinal ? cursor : "");
      });
      return at + dur;
    },

    /* ------------------------------------------------------------------
       Frase que se construye palabra a palabra
       ------------------------------------------------------------------ */
    /** Construye una frase en `contenedor` y la anima por golpes.
        texto: "Luego construimos / la *perfección*."   ( / = salto de línea, *…* = palabra clave,
               | = nuevo golpe: lo que va detrás aparece en el siguiente tiempo de `golpes`)
        opts: {at=0, golpes=[0, 0.9, 1.8…], escalonado=0.07, salida (s, opcional), clase}
        Devuelve {raiz, palabras, lineas}. */
    frase(tl, contenedor, texto, opts = {}) {
      contenedor = M.$(contenedor);
      const at = opts.at || 0;
      const golpes = opts.golpes || [0, 0.9, 1.8, 2.7, 3.6];
      const esc = opts.escalonado ?? 0.07;
      const raiz = M.html("div", { class: "mf-frase " + (opts.clase || "") }, contenedor);
      const palabras = [];
      const lineas = [];
      let golpe = 0;
      texto.split(/\s*\/\s*/).forEach((txtLinea, li) => {
        const linea = M.html("div", { class: `mf-linea mf-l${li + 1}` }, raiz);
        lineas.push(linea);
        let clave = false;
        txtLinea.split(/\s+/).filter(Boolean).forEach((tok) => {
          if (tok === "|") {
            golpe++;
            return;
          }
          if (tok.startsWith("|")) {
            golpe++;
            tok = tok.slice(1);
          }
          const abre = tok.startsWith("*");
          const cierra = /\*[.,;:!?…»)]*$/.test(tok);
          if (abre) clave = true;
          const limpio = tok.replace(/\*/g, "");
          if (linea.childNodes.length) linea.appendChild(document.createTextNode(" "));
          const s = M.html("span", { class: "mf-pal" + (clave ? " mf-clave" : ""), text: limpio }, linea);
          palabras.push({ el: s, golpe, clave });
          if (cierra) clave = false;
        });
      });
      const porGolpe = {};
      palabras.forEach((p) => (porGolpe[p.golpe] = porGolpe[p.golpe] || []).push(p));
      Object.entries(porGolpe).forEach(([g, lista]) => {
        const t0 = at + (golpes[g] ?? golpes[golpes.length - 1] + (g - golpes.length + 1) * 0.9);
        lista.forEach((p, i) => {
          const t = t0 + i * esc;
          if (p.clave) {
            tl.fromTo(p.el, { opacity: 0, scale: 1.35, filter: "blur(16px)", textShadow: M.SPLIT(14) }, { opacity: 1, scale: 1, filter: "blur(0px)", textShadow: M.SPLIT(0), duration: 0.55, ease: "expo.out" }, t);
          } else {
            tl.fromTo(p.el, { opacity: 0, y: 14, scale: 1.08, filter: "blur(10px)" }, { opacity: 1, y: 0, scale: 1, filter: "blur(0px)", duration: 0.45, ease: "expo.out" }, t);
          }
        });
      });
      if (opts.salida != null) {
        tl.to(raiz, { opacity: 0, filter: "blur(12px)", scale: 0.97, duration: 0.35, ease: "power2.in" }, at + opts.salida);
      }
      return { raiz, palabras, lineas };
    },

    /* ------------------------------------------------------------------
       Visual layers and cuts
       ------------------------------------------------------------------ */
    /** Inserta (una vez) el filtro SVG de glitch + aberración cromática y devuelve sus nodos. */
    filtroGlitch() {
      if (M._glitch) return M._glitch;
      const svg = M.el("svg", { width: 0, height: 0, "aria-hidden": "true", style: "position:absolute;width:0;height:0" });
      const f = M.el("filter", { id: "mafia-glitch", x: "-2%", y: "-2%", width: "104%", height: "104%", "color-interpolation-filters": "sRGB" }, svg);
      const turb = M.el("feTurbulence", { type: "fractalNoise", baseFrequency: "0.00001 0.045", numOctaves: 1, seed: 3, result: "ruido" }, f);
      // Canal G fijo a 0,5 para que el desplazamiento sea solo horizontal.
      M.el("feColorMatrix", { in: "ruido", type: "matrix", values: "1 0 0 0 0  0 0 0 0 0.5  0 0 0 0 0  0 0 0 0 1", result: "mapa" }, f);
      const disp = M.el("feDisplacementMap", { in: "SourceGraphic", in2: "mapa", scale: 0, xChannelSelector: "R", yChannelSelector: "G", result: "roto" }, f);
      M.el("feColorMatrix", { in: "roto", type: "matrix", values: "1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0", result: "r" }, f);
      const offR = M.el("feOffset", { in: "r", dx: 0, dy: 0, result: "r2" }, f);
      M.el("feColorMatrix", { in: "roto", type: "matrix", values: "0 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 1 0", result: "gb" }, f);
      const offGB = M.el("feOffset", { in: "gb", dx: 0, dy: 0, result: "gb2" }, f);
      M.el("feBlend", { in: "r2", in2: "gb2", mode: "screen" }, f);
      document.body.appendChild(svg);
      M._glitch = { turb, disp, offR, offGB };
      return M._glitch;
    },

    /** Creates fixed visual layers inside `root` y las anima durante `dur` s.
        opts: {brillo, grano, vineta, marco ("completo"|"esquinas"|false), flash, semilla}
        Devuelve {flash, grano, vineta, marco, brillo}. */
    capas(tl, root, dur, opts = {}) {
      root = M.$(root);
      // Capas decorativas: se marcan para que el auditor de layout no las cuente como texto tapado.
      const capa = (clase) => M.html("div", { class: clase, "data-layout-ignore": "" }, root);
      const o = Object.assign({ brillo: true, grano: true, vineta: true, marco: "completo", flash: true, semilla: 7 }, opts);
      const out = {};
      if (o.brillo) {
        out.brillo = capa("mf-brillo");
        tl.fromTo(out.brillo, { x: -120, y: 40 }, { x: 160, y: -160, duration: dur, ease: "sine.inOut" }, 0);
      }
      // Viñeta: pseudo-elemento del contenedor de escenas (opts.vineta = selector) o capa propia (true).
      if (o.vineta && o.vineta !== true) {
        out.vineta = M.$(o.vineta);
        out.vineta.classList.add("mf-con-vineta");
      } else if (o.vineta) out.vineta = capa("mf-vineta");
      if (o.grano) {
        out.grano = capa("mf-grano");
        // El grano salta de posición 15 veces por segundo.
        tl.fromTo(out.grano, { x: 0, y: 0 }, { x: 256 * 37, y: 256 * 23, duration: dur, ease: `steps(${Math.round(dur * 15)})` }, 0);
      }
      if (o.flash) out.flash = capa("mf-flash");
      if (o.marco === "esquinas") {
        out.marco = capa("mf-esquinas");
        ["tl", "tr", "bl", "br"].forEach((c) => M.html("i", { class: "mf-esq mf-esq-" + c }, out.marco));
      } else if (o.marco) out.marco = capa("mf-marco");
      return out;
    },

    /** Corte entre escenas en el segundo `t`.
        tipo: "suave" (flash leve), "normal" (flash + empuje), "grande" (flash fuerte + aberración),
              "glitch" (desplazamiento horizontal + separación RGB + flash).
        opts: {objetivo = "#escenas", flash = ".mf-flash", semilla} */
    corte(tl, t, tipo = "normal", opts = {}) {
      // Los efectos arrancan un fotograma después del corte: el primer fotograma de la escena queda limpio
      // (y los auditores de contraste no lo miden deslumbrado).
      t += opts.retardo ?? 1 / 30;
      const objetivo = M.$(opts.objetivo || "#escenas");
      const flash = M.$(opts.flash || ".mf-flash");
      const P = {
        suave: { f: 0.15, fd: 0.2, s: 1.012, sd: 0.25, b: 1.1 },
        normal: { f: 0.22, fd: 0.24, s: 1.025, sd: 0.3, b: 1.2 },
        grande: { f: 0.7, fd: 0.6, s: 1.06, sd: 0.7, b: 1.45 },
        glitch: { f: 0.35, fd: 0.3, s: 1.03, sd: 0.35, b: 1.3 },
      }[tipo] || { f: 0.3, fd: 0.24, s: 1.025, sd: 0.3, b: 1.6 };
      const flashOpacity = opts.flashOpacity ?? P.f;
      const flashDuration = opts.flashDuration ?? P.fd;
      const scale = opts.scale ?? P.s;
      const scaleDuration = opts.scaleDuration ?? P.sd;
      const brightness = opts.brightness ?? P.b;
      if (flash) tl.fromTo(flash, { opacity: flashOpacity }, { opacity: 0, duration: flashDuration, ease: "power2.out", immediateRender: false }, t);
      if (!objetivo) return;
      if (tipo === "glitch" || tipo === "grande") {
        const g = M.filtroGlitch();
        const r = M.rand((opts.semilla || 11) + Math.round(t * 100));
        const dur = opts.effectDuration ?? (tipo === "glitch" ? 0.34 : 0.22);
        tl.set(objetivo, { filter: `url(#mafia-glitch) brightness(${brightness})` }, t);
        tl.to(objetivo, { filter: "url(#mafia-glitch) brightness(1)", duration: dur, ease: "power2.out" }, t);
        tl.set(objetivo, { filter: "none" }, t + dur + 0.01);
        const px = tipo === "glitch" ? 22 : 12;
        tl.fromTo(g.offR, { attr: { dx: -px } }, { attr: { dx: 0 }, duration: dur, ease: "power2.out", immediateRender: false }, t);
        tl.fromTo(g.offGB, { attr: { dx: px } }, { attr: { dx: 0 }, duration: dur, ease: "power2.out", immediateRender: false }, t);
        tl.fromTo(g.disp, { attr: { scale: tipo === "glitch" ? 140 : 40 } }, { attr: { scale: 0 }, duration: dur, ease: "steps(5)", immediateRender: false }, t);
        for (let k = 0; k < 5; k++) tl.set(g.turb, { attr: { seed: 1 + Math.floor(r() * 90) } }, t + k * (dur / 5));
        tl.fromTo(objetivo, { scale, x: tipo === "glitch" ? -18 : 0 }, { scale: 1, x: 0, duration: scaleDuration, ease: "expo.out", immediateRender: false }, t);
      } else {
        tl.fromTo(objetivo, { scale, filter: `brightness(${brightness}) saturate(1.3)` }, { scale: 1, filter: "brightness(1) saturate(1)", duration: scaleDuration, ease: "expo.out", immediateRender: false }, t);
      }
    },

    /* ------------------------------------------------------------------
       Lottie (guía: kit/lib/LOTTIE.md)
       ------------------------------------------------------------------ */
    /** Monta una animación Lottie que HyperFrames coloca en cada cuadro (adaptador nativo).
        Empieza en el inicio de la composición que contiene al contenedor; no la reproduzcas tú.
        opts: {datos (JSON ya cargado) | ruta (relativa al proyecto), bucle=false, encaje="xMidYMid meet"} */
    lottie(contenedor, opts = {}) {
      const L = window.lottie;
      if (!L) throw new Error("MAFIA.lottie: carga assets/kit/lib/vendor/lottie/lottie_svg.min.js en index.html, antes del kit");
      const el = typeof contenedor === "string" ? document.querySelector(contenedor) : contenedor;
      if (!el) throw new Error(`MAFIA.lottie: no existe el contenedor ${contenedor}`);
      if (!opts.datos === !opts.ruta) throw new Error("MAFIA.lottie: indica datos o ruta (uno de los dos)");
      return L.loadAnimation({
        container: el,
        renderer: "svg",
        loop: !!opts.bucle,
        autoplay: false,
        // lottie-web modifica el JSON que recibe: una copia por animación permite reutilizar los datos.
        animationData: opts.datos ? JSON.parse(JSON.stringify(opts.datos)) : undefined,
        path: opts.ruta,
        rendererSettings: { preserveAspectRatio: opts.encaje || "xMidYMid meet" },
      });
    },

    /* Mapa de tiempo: cuando se regenera la voz, los visuales montados sobre la toma anterior («tiempo viejo») se
       reproducen sobre la nueva sin reescribirlos. mapa = [[t_viejo, t_nuevo], …] creciente en ambas columnas
       (lo genera scripts/mapa-tiempo.py a partir de las dos transcripciones).
       const m = MAFIA.mapaTiempo(window.MAPA);
       m.aViejo(t) / m.aNuevo(t)                    → convierte un instante
       window.__timelines.main = m.envolver(tl, D)  → timeline de duración D (tiempo nuevo) que lleva tl en tiempo viejo
       Los dibujos por hf-seek usan dibujar(m.aViejo(e.detail.time)); los subtítulos, la voz nueva pasada a tiempo viejo. */
    mapaTiempo(mapa) {
      if (!Array.isArray(mapa) || mapa.length < 2) throw new Error("mapaTiempo: hacen falta al menos dos anclas [viejo, nuevo]");
      const interp = (t, a, b) => {
        if (t <= mapa[0][a]) return mapa[0][b] + (t - mapa[0][a]);
        for (let i = 1; i < mapa.length; i++) if (t <= mapa[i][a]) { const p = mapa[i - 1], q = mapa[i]; return p[b] + ((q[b] - p[b]) * (t - p[a])) / (q[a] - p[a]); }
        const L = mapa[mapa.length - 1]; return L[b] + (t - L[a]);
      };
      const aViejo = (t) => interp(t, 1, 0), aNuevo = (t) => interp(t, 0, 1);
      return {
        aViejo, aNuevo,
        envolver(tl, dur) {
          const reloj = { t: 0 }, principal = gsap.timeline({ paused: true });
          principal.to(reloj, { t: dur, duration: dur, ease: "none", onUpdate: () => tl.time(aViejo(reloj.t)) }, 0);
          return principal;
        },
      };
    },

    /* Subtítulos de la narración (en vídeos narrados van encendidos por defecto; solo se ocultan
       cuando la pantalla escribe palabras o frases grandes sincronizadas con la voz, o por petición expresa).
       voz: { lineas: [{ inicio, fin, palabras: [{ t, i, f }] }] }
       ocultar: [[t0, t1], …] tramos puntuales sin subtítulo (p. ej. tipografía cinética grande sincronizada con la voz).
       subs.tramos(ocultar)      → tramos ordenados y fusionados (lanza error si alguno es inválido)
       subs.oculto(ocultar)      → función t → true si en t el subtítulo debe estar apagado
       subs.grupos(voz)          → grupos de ≤3 palabras con { pal, ini, fin }
       subs.frases(voz, {max})   → frases completas de ≤ max caracteres (48 por defecto: una o dos líneas), con { pal, ini, fin }.
                                   Conserva su segmentación histórica; con maxPal/pausa/maxDur/idioma delega en segmentar para captions.
       subs.segmentar(voz, {max, maxPal, pausa, maxDur, idioma}) → grupos equilibrados que comparten las reglas de captions.
       subs.enfasis(spec)        → compilador de énfasis por palabra/frase clave ({ sel/recuadro, it/cursiva/acento, bold/negrita/tono, selit/ambos }).
                                   El recuadro y el acento deben aplicarse solo a palabras clave de alto valor argumental.
       subs.montar(tl, cont, voz, {ocultar, clase, modo, max, enfasis}) → subtítulos DOM encendidos/apagados con tl.set
         modo "grupos" (por defecto): grupos de ≤3 palabras, clase «sub-grupo».
         modo "frase": la frase completa a la vez, clase «sub-frase»; todas las palabras atenuadas y solo la hablada en
           negrita y con el acento (data-activa="1"; sin escalado ni parpadeo). Estilo en mafia.css (variables --sub-*).
       El contenedor debe tener id de escena; id permite un prefijo explícito para varias pistas.
       (determinista: sin estado entre fotogramas). Un grupo que cae dentro de un tramo oculto no se muestra. */
    subs: {
      enfasis(spec, prefijo = "subs") {
        const normWord = (s) => String(s ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]/g, "");
        const alias = { recuadro: "sel", box: "sel", sel: "sel", cursiva: "it", acento: "it", accent: "it", it: "it", bold: "bold", negrita: "bold", tono: "bold", ambos: "selit", both: "selit", recuadroacento: "selit", selit: "selit" };
        const resolverEstilo = (clave) => {
          const k = normWord(clave);
          if (alias[k]) return alias[k];
          if (clave.includes("sel") || clave.includes("it") || clave.includes("bold")) return clave;
          return "";
        };
        const compilador = (obj) => {
          const unicas = new Map(), frasesClave = [];
          for (const [clave, lista] of Object.entries(obj || {})) {
            if (clave === "emojis" || clave === "emoji") continue;
            if (!Array.isArray(lista)) throw new Error(`${prefijo}: enfasis.${clave} debe ser una lista de palabras`);
            const estilo = resolverEstilo(clave);
            if (!estilo) continue;
            for (const item of lista) {
              if (typeof item !== "string") continue;
              const tokens = item.trim().split(/\s+/).map(normWord).filter(Boolean);
              if (!tokens.length) continue;
              if (tokens.length === 1) unicas.set(tokens[0], estilo);
              else frasesClave.push({ tokens, estilo });
            }
          }
          frasesClave.sort((a, b) => b.tokens.length - a.tokens.length);
          return (palabras) => {
            const toks = (palabras || []).map((w) => normWord(typeof w === "string" ? w : w?.t));
            const out = new Array(toks.length).fill("");
            for (let i = 0; i < toks.length; i++) {
              if (out[i] || !toks[i]) continue;
              for (const fc of frasesClave) {
                if (i + fc.tokens.length > toks.length) continue;
                let ok = true;
                for (let j = 0; j < fc.tokens.length; j++) {
                  if (out[i + j] || toks[i + j] !== fc.tokens[j]) { ok = false; break; }
                }
                if (ok) {
                  for (let j = 0; j < fc.tokens.length; j++) out[i + j] = fc.estilo;
                  break;
                }
              }
            }
            for (let i = 0; i < toks.length; i++) {
              if (!out[i] && toks[i] && unicas.has(toks[i])) out[i] = unicas.get(toks[i]);
            }
            return out;
          };
        };
        if (Array.isArray(spec)) return compilador(prefijo && typeof prefijo === "object" ? prefijo : {})(spec);
        return compilador(spec);
      },
      tramos(ocultar = []) {
        if (!Array.isArray(ocultar)) throw new Error("subs: ocultar debe ser una lista de tramos");
        const r = ocultar.map((x) => {
          if (!Array.isArray(x) || x.length !== 2 || !x.every(Number.isFinite) || !(x[1] > x[0]) || x[0] < 0) throw new Error("subs: tramo inválido " + JSON.stringify(x));
          return [x[0], x[1]];
        }).sort((a, b) => a[0] - b[0]);
        const out = [];
        r.forEach((x) => { const u = out[out.length - 1]; if (u && x[0] <= u[1]) u[1] = Math.max(u[1], x[1]); else out.push(x); });
        return out;
      },
      oculto(ocultar = []) {
        const r = M.subs.tramos(ocultar);
        return (t) => r.some(([a, b]) => t >= a && t < b);
      },
      grupos(voz) {
        const G = [];
        voz.lineas.forEach((ln, li) => {
          const sig = voz.lineas[li + 1], finL = Math.min(ln.fin + 0.3, sig ? sig.inicio - 0.02 : ln.fin + 0.3), mine = [];
          let cur = null;
          ln.palabras.forEach((w) => {
            const letras = cur ? cur.pal.reduce((s, p) => s + p.t.length + 1, 0) + w.t.length : 0;
            if (!cur || cur.pal.length >= 3 || letras > 17 || /[.,?!:]$/.test(cur.pal[cur.pal.length - 1].t)) { cur = { pal: [], ini: w.i }; mine.push(cur); G.push(cur); }
            cur.pal.push(w);
          });
          mine.forEach((gp, k) => (gp.fin = k + 1 < mine.length ? mine[k + 1].ini : finL));
        });
        return G;
      },
      frases(voz, opts = {}) {
        const max = opts.max ?? 48;
        if (!Number.isFinite(max) || max < 10) throw new Error("subs: max debe ser un número de caracteres ≥ 10");
        const maxPal = opts.maxPal ?? Infinity, pausa = opts.pausa ?? 0, maxDur = opts.maxDur ?? Infinity;
        if (!(maxPal === Infinity || Number.isInteger(maxPal) && maxPal >= 1)) throw new Error("subs: maxPal debe ser un entero ≥ 1");
        if (!Number.isFinite(pausa) || pausa < 0) throw new Error("subs: pausa debe ser un número ≥ 0");
        if (!(maxDur === Infinity || Number.isFinite(maxDur) && maxDur > 0)) throw new Error("subs: maxDur debe ser un número > 0");
        const largo = (a) => a.reduce((s, p) => s + p.t.length, 0) + a.length - 1;
        const stop = new Set((String(opts.idioma || "es").toLowerCase().startsWith("en")
          ? "a an the to of for in on at with by from and or but so as because while after before"
          : "a al ante bajo cabe con contra de del desde durante en entre hacia hasta mediante para por según sin sobre tras el la las los lo un una unas unos y e o u ni que se"
        ).split(" "));
        const F = [];
        voz.lineas.forEach((ln, li) => {
          const sig = voz.lineas[li + 1], finL = Math.min(ln.fin + 0.3, sig ? sig.inicio - 0.02 : ln.fin + 0.3), mine = [];
          // 1. Oraciones y pausas: el cierre de comillas/paréntesis cuenta; pausa se activa solo si se pide.
          const oraciones = [];
          let cur = [];
          ln.palabras.forEach((w, k) => {
            cur.push(w);
            const sigPal = ln.palabras[k + 1], pausaReal = pausa > 0 && sigPal && sigPal.i - w.f >= pausa;
            if (/[.?!…]["”»')\]]*$/.test(w.t) || pausaReal) { oraciones.push(cur); cur = []; }
          });
          if (cur.length) oraciones.push(cur);
          const legada = maxPal === Infinity && pausa === 0 && maxDur === Infinity;
          if (legada) {
            oraciones.forEach((or) => {
              let s = 0;
              while (s < or.length - 1 && largo(or.slice(s)) > max) {
                const r = Math.ceil(largo(or.slice(s)) / max), ideal = largo(or.slice(s)) / r;
                let corte = s + 1, coste = Infinity, voraz = s + 1;
                for (let e = s + 1; e < or.length; e++) {
                  const len = largo(or.slice(s, e));
                  if (len > max && e > s + 1) break;
                  voraz = e;
                  if (largo(or.slice(e)) > (r - 1) * max + (r - 2)) continue;
                  const c = Math.abs(len - ideal) - (/[,;:]$/.test(or[e - 1].t) ? ideal * 0.25 : 0);
                  if (c < coste) { coste = c; corte = e; }
                }
                if (coste === Infinity) corte = voraz;
                mine.push({ pal: or.slice(s, corte), ini: or[s].i });
                s = corte;
              }
              if (s < or.length) mine.push({ pal: or.slice(s), ini: or[s].i });
            });
            mine.forEach((gp, k) => { gp.fin = k + 1 < mine.length ? mine[k + 1].ini : finL; F.push(gp); });
            return;
          }
          // 2. Cada frase que excede los límites se reparte en grupos equilibrados; se evitan cortes después de
          //    artículos/preposiciones/conectores y se favorece la puntuación intermedia. Un token largo puede ir solo.
          oraciones.forEach((or) => {
            let s = 0;
            while (s < or.length) {
              const resto = or.slice(s), duracion = resto.at(-1).f - resto[0].i;
              const piezas = Math.max(Math.ceil(largo(resto) / max), Math.ceil(resto.length / maxPal), Math.ceil(duracion / maxDur), 1);
              if (piezas === 1) { mine.push({ pal: resto, ini: resto[0].i }); break; }
              const idealCar = largo(resto) / piezas, idealPal = resto.length / piezas, idealDur = duracion / piezas;
              let corte = s + 1, coste = Infinity, voraz = s + 1;
              for (let e = s + 1; e < or.length; e++) {
                const bloque = or.slice(s, e), len = largo(bloque), dur = bloque.at(-1).f - bloque[0].i;
                if ((len > max || bloque.length > maxPal || dur > maxDur) && e > s + 1) break;
                voraz = e;
                const queda = or.slice(e), huecos = piezas - 1;
                if (largo(queda) > huecos * max + (huecos - 1) || queda.length > huecos * maxPal || queda.at(-1).f - queda[0].i > huecos * maxDur) continue;
                const normalizar = (s) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, "");
                let c = Math.abs(len - idealCar) + Math.abs(bloque.length - idealPal) * Math.max(2, max / (Number.isFinite(maxPal) ? maxPal : 5))
                  + Math.abs(dur - idealDur) * Math.max(2, max / 12);
                if (bloque.length === 1 && bloque[0].t.length <= max && resto.length > 1) c += max * 2;
                if (stop.has(normalizar(or[e - 1].t))) c += max * 0.8;
                if (/[,;:]$/.test(or[e - 1].t)) c -= idealCar * 0.25;
                if (c < coste) { coste = c; corte = e; }
              }
              if (coste === Infinity) corte = voraz; // si no cabe un empaquetado equilibrado, usa el mayor bloque admisible
              mine.push({ pal: or.slice(s, corte), ini: or[s].i });
              s = corte;
            }
          });
          mine.forEach((gp, k) => { gp.fin = k + 1 < mine.length ? mine[k + 1].ini : finL; F.push(gp); });
        });
        return F;
      },
      montar(tl, cont, voz, opts = {}) {
        cont = M.$(cont);
        const prefijo = opts.id || (cont?.id && cont.id + "-sub");
        if (!prefijo) throw new Error("subs: el contenedor necesita id o la opción id");
        const ocultar = M.subs.tramos(opts.ocultar);
        const modo = opts.modo || "grupos";
        if (modo !== "grupos" && modo !== "frase") throw new Error('subs: modo debe ser "grupos" o "frase"');
        const frase = modo === "frase";
        const clase = opts.clase || (frase ? "sub-frase" : "sub-grupo");
        const resolverEnfasis = opts.enfasis && Object.keys(opts.enfasis).length ? M.subs.enfasis(opts.enfasis) : null;
        const nodos = (frase ? M.subs.frases(voz, opts) : M.subs.grupos(voz)).map((gp, k) => {
          const d = M.html("div", { class: clase, id: prefijo + "-" + k }, cont);
          const estilos = resolverEnfasis ? resolverEnfasis(gp.pal) : null;
          const conEnfasis = Boolean(estilos && estilos.some(Boolean));
          if (frase || conEnfasis) {
            // Una palabra activa a la vez en modo frase; si hay énfasis, las palabras clave con recuadro contiguo se agrupan en .sub-sel.
            let selWrap = null, estiloAnt = "";
            gp.pal.forEach((w, j) => {
              const est = estilos ? estilos[j] : "";
              const enCaja = est.includes("sel");
              const cls = (frase ? "sub-pal" : "sub-w") + (est.includes("it") ? " sub-it" : "");
              const attrs = frase ? { class: cls, "data-t": w.t, "data-activa": "0", text: w.t } : { class: cls, text: w.t };
              let destino = d;
              if (enCaja) {
                if (!selWrap || estiloAnt !== est) {
                  if (j) d.appendChild(document.createTextNode(" "));
                  selWrap = M.html("span", { class: "sub-sel" }, d);
                  estiloAnt = est;
                } else if (selWrap.childNodes.length) {
                  selWrap.appendChild(document.createTextNode(" "));
                }
                destino = selWrap;
              } else {
                selWrap = null;
                estiloAnt = "";
                if (j) d.appendChild(document.createTextNode(" "));
              }
              const s = M.html("span", attrs, destino);
              if (frase) {
                const fin = j + 1 < gp.pal.length ? gp.pal[j + 1].i : gp.fin;
                if (fin - w.i > 1e-3) { tl.set(s, { attr: { "data-activa": 1 } }, w.i); tl.set(s, { attr: { "data-activa": 0 } }, fin); }
              }
            });
          } else d.textContent = gp.pal.map((w) => w.t).join(" ");
          d.style.opacity = "0";
          d.style.visibility = "hidden";
          tl.set(d, { autoAlpha: 0 }, 0);
          // Solo se muestran los trozos del grupo que quedan fuera de los tramos ocultos.
          let a = gp.ini;
          const seg = (x, y) => { if (y - x > 1e-3) { tl.set(d, { autoAlpha: 1 }, x); tl.set(d, { autoAlpha: 0 }, y); } };
          ocultar.forEach(([x, y]) => {
            if (y <= a || x >= gp.fin) return;
            seg(a, Math.min(x, gp.fin));
            a = Math.max(a, y);
          });
          if (a < gp.fin) seg(a, gp.fin);
          return d;
        });
        return nodos;
      },
    },

    /** Registro de escenas del kit (kit/escenas/<nombre>/escena.js añade aquí su función). */
    escenas: {},
  };

  // English aliases for the public API. The original names stay available for compatibility.
  M.eachFrame = M.porCuadro;
  M.number = M.numero;
  M.counter = M.contador;
  M.typeText = M.escribir;
  M.phrase = M.frase;
  M.layers = M.capas;
  M.cut = M.corte;
  M.scenes = M.escenas;

  window.MAFIA = M;
  window.MUS = M; // legacy alias
})();
