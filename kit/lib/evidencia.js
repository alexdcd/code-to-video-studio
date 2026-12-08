/* kit/lib/evidencia.js · MAFIA.evidencia — reconstrucción editorial limpia de tuits, hilos, pilas,
   extracción/zoom de palabras clave, capturas/extractos con cámara Ken Burns + subrayador + sello, y metralleta match-cut.
   Todo es función pura de t (seek-safe, determinista, sin Math.random ni relojes). */
(function () {
  "use strict";
  const M = (window.MAFIA = window.MAFIA || {});
  const SVG_NS = "http://www.w3.org/2000/svg";

  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const c01 = (x) => clamp(x, 0, 1);
  const lerp = (a, b, u) => a + (b - a) * u;
  const sm = (x) => {
    const u = c01(x);
    return u * u * (3 - 2 * u);
  };
  const eo = (x) => 1 - Math.pow(1 - c01(x), 3);
  const backOut = (x, s = 1.45) => {
    const u = c01(x) - 1;
    return 1 + (s + 1) * u * u * u + s * u * u;
  };
  const ventana = (t, a, b, ent = 0.25, sal = 0.22) => {
    if (t < a || t > b) return 0;
    const uIn = ent > 0 ? sm((t - a) / ent) : 1;
    const uOut = sal > 0 ? sm((b - t) / sal) : 1;
    return Math.min(uIn, uOut);
  };

  function resolverContenedor(contenedor) {
    if (!contenedor) throw new Error("evidencia: contenedor requerido");
    const el = typeof contenedor === "string" ? document.querySelector(contenedor) : contenedor;
    if (!el) throw new Error("evidencia: contenedor no encontrado");
    return el;
  }

  function crearEl(tag, cls, attrs) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    el.setAttribute("data-layout-allow-overlap", "");
    if (attrs) {
      for (const k of Object.keys(attrs)) {
        if (attrs[k] != null) el.setAttribute(k, String(attrs[k]));
      }
    }
    return el;
  }

  function svgEl(tag, attrs, children) {
    const el = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      for (const k of Object.keys(attrs)) el.setAttribute(k, String(attrs[k]));
    }
    if (children) {
      for (const ch of children) el.appendChild(ch);
    }
    return el;
  }

  function iconoX() {
    return svgEl("svg", { viewBox: "0 0 24 24", class: "mf-ev-x-ico", "aria-hidden": "true" }, [
      svgEl("path", {
        fill: "currentColor",
        d: "M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z",
      }),
    ]);
  }

  function iconoVerificado(tipo) {
    const color = tipo === "oro" ? "#E2A919" : tipo === "gris" ? "#8E97A4" : "#1D9BF0";
    return svgEl("svg", { viewBox: "0 0 24 24", class: "mf-ev-badge-ver", "aria-hidden": "true" }, [
      svgEl("path", {
        fill: color,
        d: "M22.25 12c0-1.43-.88-2.67-2.19-3.34.46-1.39.2-2.9-.81-3.91s-2.52-1.27-3.91-.81c-.66-1.31-1.91-2.19-3.34-2.19s-2.67.88-3.33 2.19c-1.4-.46-2.91-.2-3.92.81s-1.26 2.52-.8 3.91c-1.31.67-2.2 1.91-2.2 3.34s.89 2.67 2.2 3.34c-.46 1.39-.21 2.9.8 3.91s2.52 1.26 3.91.81c.67 1.31 1.91 2.19 3.34 2.19s2.68-.88 3.34-2.19c1.39.45 2.9.2 3.91-.81s1.27-2.52.81-3.91c1.31-.67 2.19-1.91 2.19-3.34zm-11.71 4.2L6.8 12.46l1.41-1.42 2.26 2.26 4.8-5.23 1.47 1.36-6.2 6.77z",
      }),
    ]);
  }

  function iconoMetrica(tipo) {
    const paths = {
      respuestas: "M1.751 10c0-4.42 3.584-8 8.005-8h4.366c4.49 0 8.129 3.64 8.129 8.13 0 2.96-1.607 5.68-4.196 7.11l-8.054 4.46v-3.69h-.067c-4.49.1-8.183-3.51-8.183-8.01z",
      reposteos: "M4.5 3.88l4.432 4.14-1.364 1.46L5.5 7.55V16c0 1.1.896 2 2 2H13v2H7.5c-2.209 0-4-1.79-4-4V7.55L1.432 9.48.068 8.02 4.5 3.88zM16.5 6H11V4h5.5c2.209 0 4 1.79 4 4v8.45l2.068-1.93 1.364 1.46-4.432 4.14-4.432-4.14 1.364-1.46 2.068 1.93V8c0-1.1-.896-2-2-2z",
      meGusta: "M16.697 5.5c-1.222-.06-2.679.51-3.89 2.16l-.805 1.09-.806-1.09C9.984 6.01 8.526 5.44 7.304 5.5c-1.243.07-2.349.78-2.91 1.91-.552 1.12-.633 2.78.479 4.82 1.074 1.97 3.257 4.27 7.129 6.61 3.87-2.34 6.052-4.64 7.126-6.61 1.111-2.04 1.03-3.7.477-4.82-.561-1.13-1.666-1.84-2.908-1.91z",
      vistas: "M8.75 21V3h2v18h-2zM18 21V8.5h2V21h-2zM4 21l.004-10h2L6 21H4zm9.248 0v-7h2v7h-2z",
    };
    return svgEl("svg", { viewBox: "0 0 24 24", class: "mf-ev-met-ico", "aria-hidden": "true" }, [
      svgEl("path", { fill: "currentColor", d: paths[tipo] || paths.vistas }),
    ]);
  }

  /**
   * Convierte una cadena con marcas `[[id|fragmento]]` o `[[fragmento]]` en nodos DOM seguros.
   * Devuelve `{ fragment, spans }` donde `spans` agrupa por id para animar cada resaltado.
   */
  function parsearMarcas(texto) {
    const src = String(texto == null ? "" : texto);
    const fragment = document.createDocumentFragment();
    const spans = {};
    const re = /\[\[([^\]]+)\]\]/g;
    let last = 0;
    let autoIdx = 0;
    let m;
    while ((m = re.exec(src)) !== null) {
      if (m.index > last) {
        fragment.appendChild(document.createTextNode(src.slice(last, m.index)));
      }
      const raw = m[1];
      const bar = raw.indexOf("|");
      const id = bar >= 0 ? raw.slice(0, bar).trim() : `h${autoIdx++}`;
      const frag = bar >= 0 ? raw.slice(bar + 1) : raw;

      const wrap = crearEl("span", "mf-ev-hl", { "data-hl-id": id, "data-hl-estilo": "marca" });
      wrap.textContent = frag;
      fragment.appendChild(wrap);

      if (!spans[id]) spans[id] = [];
      spans[id].push({ wrap });
      last = re.lastIndex;
    }
    if (last < src.length) {
      fragment.appendChild(document.createTextNode(src.slice(last)));
    }
    return { fragment, spans };
  }

  function aplicarResaltados(spans, resaltados, t) {
    if (!spans) return;
    const byId = Object.create(null);
    for (const r of resaltados || []) {
      if (r && r.id) byId[r.id] = r;
    }
    for (const id of Object.keys(spans)) {
      const cfg = byId[id];
      const u = cfg ? sm((t - (cfg.desde || 0)) / Math.max(0.05, cfg.dur || 0.42)) : 0;
      const estilo = (cfg && cfg.estilo) || "marca";
      for (const item of spans[id]) {
        item.wrap.setAttribute("data-hl-estilo", estilo);
        item.wrap.style.setProperty("--mf-hl-p", `${(u * 100).toFixed(2)}%`);
        item.wrap.classList.toggle("is-on", u > 0.35);
      }
    }
  }

  function construirCitas(citas, modoPorDefecto, temaPorDefecto) {
    const wrap = crearEl("div", `mf-ev-citas mf-ev-citas--${modoPorDefecto || "pila"}`);
    const items = (citas || []).map((c, idx) => {
      const modo = c.modo || modoPorDefecto || "pila";
      const estilo = c.estilo || (temaPorDefecto === "oscuro" ? "oscuro" : "claro");
      const card = crearEl("div", `mf-ev-cita-tira mf-ev-cita--${modo} mf-ev-cita--${estilo}`);
      card.textContent = c.texto || "";
      wrap.appendChild(card);
      return { cfg: c, card, idx, modo };
    });
    return { wrap, items };
  }

  function pintarCitas(citasObj, t) {
    let anyZoom = false;
    let anyPila = false;
    for (const it of citasObj.items) {
      const a = it.cfg.desde ?? 0;
      const b = it.cfg.hasta ?? Infinity;
      const ent = it.cfg.entradaDur ?? 0.24;
      const sal = it.cfg.salidaDur ?? 0.2;
      const op = Number.isFinite(b) ? ventana(t, a, b, ent, sal) : (t >= a ? sm((t - a) / ent) : 0);
      if (op > 0.02) {
        if (it.modo === "zoom") anyZoom = true;
        else anyPila = true;
      }
      const prog = sm((t - a) / ent);
      it.card.style.opacity = op.toFixed(3);
      it.card.style.visibility = op > 0.01 ? "visible" : "hidden";
      if (it.modo === "zoom") {
        const sc = lerp(0.86, 1.0, backOut(prog, 0.9));
        it.card.style.transform = `scale(${sc.toFixed(4)}) translateY(${lerp(22, 0, eo(prog)).toFixed(1)}px)`;
      } else {
        it.card.style.transform = `translateY(${lerp(18, 0, eo(prog)).toFixed(1)}px) scale(${lerp(0.95, 1, eo(prog)).toFixed(4)})`;
      }
    }
    return { anyZoom, anyPila };
  }

  function extraerCitas(contenedor, { citas = [], modo = "pila", tema = "claro" } = {}) {
    const host = resolverContenedor(contenedor);
    const root = crearEl("div", `mf-ev mf-ev--${tema}`);
    const obj = construirCitas(citas, modo, tema);
    root.appendChild(obj.wrap);
    host.appendChild(root);
    const pintar = (t) => {
      pintarCitas(obj, t);
    };
    pintar(0);
    return {
      el: root,
      pintar,
      destruir() {
        if (root.parentNode) root.parentNode.removeChild(root);
      },
    };
  }

  function construirCardTweet(datos, temaDefecto) {
    const tema = datos.tema || temaDefecto || "claro";
    const card = crearEl("article", `mf-ev-tweet mf-ev--${tema}`);

    const head = crearEl("header", "mf-ev-tw-head");
    const av = crearEl("div", "mf-ev-avatar");
    if (datos.avatar) {
      const img = crearEl("img", "mf-ev-avatar-img", { src: datos.avatar, alt: datos.autor || "" });
      av.appendChild(img);
    } else {
      av.classList.add("is-mono");
      if (datos.avatarColor) av.style.background = datos.avatarColor;
      av.textContent = (datos.iniciales || (datos.autor || "X").slice(0, 2)).toUpperCase();
    }
    head.appendChild(av);

    const idBox = crearEl("div", "mf-ev-tw-id");
    const nameRow = crearEl("div", "mf-ev-tw-name-row");
    const nombre = crearEl("span", "mf-ev-tw-autor");
    nombre.textContent = datos.autor || "Cuenta";
    nameRow.appendChild(nombre);
    if (datos.verificado) nameRow.appendChild(iconoVerificado(datos.verificado));
    if (datos.insignia) {
      const ins = crearEl("span", "mf-ev-tw-org");
      ins.textContent = datos.insignia;
      nameRow.appendChild(ins);
    }
    idBox.appendChild(nameRow);

    const handleRow = crearEl("div", "mf-ev-tw-handle-row");
    const handle = crearEl("span", "mf-ev-tw-handle");
    handle.textContent = datos.handle || "@cuenta";
    handleRow.appendChild(handle);
    if (datos.seguir) {
      const dot = crearEl("span", "mf-ev-tw-dot");
      dot.textContent = "·";
      const seg = crearEl("span", "mf-ev-tw-seguir");
      seg.textContent = typeof datos.seguir === "string" ? datos.seguir : "Seguir";
      handleRow.appendChild(dot);
      handleRow.appendChild(seg);
    }
    idBox.appendChild(handleRow);
    head.appendChild(idBox);
    head.appendChild(iconoX());
    card.appendChild(head);

    if (datos.traduccion) {
      const tr = crearEl("div", "mf-ev-tw-trad");
      tr.textContent = datos.traduccion;
      card.appendChild(tr);
    }

    const body = crearEl("div", "mf-ev-tw-body");
    const parsed = parsearMarcas(datos.texto || "");
    body.appendChild(parsed.fragment);
    card.appendChild(body);

    if (datos.media) {
      const med = crearEl("div", "mf-ev-tw-media");
      if (datos.media.img) {
        const mImg = crearEl("img", "mf-ev-tw-media-img", { src: datos.media.img, alt: datos.media.titulo || "" });
        med.appendChild(mImg);
      }
      if (datos.media.dominio || datos.media.titulo) {
        const meta = crearEl("div", "mf-ev-tw-media-meta");
        if (datos.media.dominio) {
          const dom = crearEl("div", "mf-ev-tw-media-dom");
          dom.textContent = datos.media.dominio;
          meta.appendChild(dom);
        }
        if (datos.media.titulo) {
          const tit = crearEl("div", "mf-ev-tw-media-tit");
          tit.textContent = datos.media.titulo;
          meta.appendChild(tit);
        }
        if (datos.media.bajada) {
          const baj = crearEl("div", "mf-ev-tw-media-baj");
          baj.textContent = datos.media.bajada;
          meta.appendChild(baj);
        }
        med.appendChild(meta);
      }
      card.appendChild(med);
    }

    if (datos.fecha || datos.metricas) {
      const foot = crearEl("footer", "mf-ev-tw-foot");
      if (datos.fecha) {
        const fec = crearEl("div", "mf-ev-tw-fecha");
        fec.textContent = datos.fecha;
        foot.appendChild(fec);
      }
      if (datos.metricas) {
        const met = crearEl("div", "mf-ev-tw-metricas");
        const orden = [
          ["respuestas", datos.metricas.respuestas],
          ["reposteos", datos.metricas.reposteos],
          ["meGusta", datos.metricas.meGusta],
          ["vistas", datos.metricas.vistas],
        ];
        for (const [k, val] of orden) {
          if (val == null) continue;
          const item = crearEl("span", "mf-ev-met-item");
          item.appendChild(iconoMetrica(k));
          const span = crearEl("span");
          span.textContent = String(val);
          item.appendChild(span);
          met.appendChild(item);
        }
        foot.appendChild(met);
      }
      card.appendChild(foot);
    }

    let etiquetaEl = null;
    if (datos.etiqueta && datos.etiqueta.texto) {
      etiquetaEl = crearEl("div", "mf-ev-etiqueta");
      const tit = crearEl("div", "mf-ev-etiqueta-tit");
      tit.textContent = datos.etiqueta.texto;
      etiquetaEl.appendChild(tit);
      if (datos.etiqueta.sub) {
        const sub = crearEl("div", "mf-ev-etiqueta-sub");
        sub.textContent = datos.etiqueta.sub;
        etiquetaEl.appendChild(sub);
      }
    }

    let selloEl = null;
    if (datos.sello && datos.sello.texto) {
      selloEl = crearEl("div", "mf-ev-sello");
      selloEl.textContent = datos.sello.texto;
      if (datos.sello.color) {
        selloEl.style.color = datos.sello.color;
        selloEl.style.borderColor = datos.sello.color;
      }
    }

    return { card, spans: parsed.spans, etiquetaEl, selloEl };
  }

  function pintarExtras(built, datos, t) {
    if (built.etiquetaEl && datos.etiqueta) {
      const t0 = datos.etiqueta.desde ?? 0;
      const u = sm((t - t0) / 0.25);
      built.etiquetaEl.style.opacity = u.toFixed(3);
      built.etiquetaEl.style.visibility = u > 0.01 ? "visible" : "hidden";
      built.etiquetaEl.style.transform = `translateY(${lerp(14, 0, eo(u)).toFixed(1)}px)`;
    }
    if (built.selloEl && datos.sello) {
      const t0 = datos.sello.desde ?? 0;
      const u = c01((t - t0) / 0.22);
      const ang = datos.sello.angulo ?? -6;
      const sc = lerp(1.65, 1.0, backOut(u, 1.1));
      built.selloEl.style.opacity = clamp(u * 3.5, 0, 1).toFixed(3);
      built.selloEl.style.visibility = u > 0.01 ? "visible" : "hidden";
      built.selloEl.style.transform = `rotate(${ang}deg) scale(${sc.toFixed(4)})`;
    }
  }

  function tweet(contenedor, datos = {}) {
    const host = resolverContenedor(contenedor);
    const tema = datos.tema || "claro";
    const stage = crearEl("div", `mf-ev mf-ev-stage mf-ev--${tema}`);
    const slot = crearEl("div", "mf-ev-tweet-slot");
    const built = construirCardTweet(datos, tema);
    slot.appendChild(built.card);
    if (built.etiquetaEl) slot.appendChild(built.etiquetaEl);
    if (built.selloEl) slot.appendChild(built.selloEl);
    stage.appendChild(slot);

    const hasCitas = Array.isArray(datos.citas) && datos.citas.length > 0;
    const citasObj = hasCitas ? construirCitas(datos.citas, datos.modoCitas || "pila", tema) : null;
    if (citasObj) stage.appendChild(citasObj.wrap);

    host.appendChild(stage);

    const ent = datos.entrada || { desde: 0, dur: 0.34, y: 26 };
    const sal = datos.salida || null;

    const pintar = (t) => {
      const uIn = ent.dur > 0 ? eo((t - (ent.desde || 0)) / ent.dur) : (t >= (ent.desde || 0) ? 1 : 0);
      const uOut = sal ? 1 - sm((t - sal.desde) / (sal.dur || 0.25)) : 1;
      const opBase = clamp(uIn * uOut, 0, 1);

      stage.style.opacity = opBase.toFixed(3);
      stage.style.visibility = opBase > 0.01 ? "visible" : "hidden";

      aplicarResaltados(built.spans, datos.resaltados, t);
      pintarExtras(built, datos, t);

      let cardScale = lerp(0.96, 1.0, uIn);
      let cardY = lerp(ent.y ?? 26, 0, uIn);
      let cardAlpha = 1;

      if (citasObj) {
        const st = pintarCitas(citasObj, t);
        if (st.anyZoom) {
          cardScale *= 0.92;
          cardY -= 96;
          cardAlpha = 0.28;
        } else if (st.anyPila) {
          cardY -= 72;
          cardAlpha = 0.72;
        }
      }

      slot.style.opacity = cardAlpha.toFixed(3);
      slot.style.transform = `translateY(${cardY.toFixed(1)}px) scale(${cardScale.toFixed(4)})`;
    };

    pintar(0);
    return {
      el: stage,
      pintar,
      destruir() {
        if (stage.parentNode) stage.parentNode.removeChild(stage);
      },
    };
  }

  function hilo(contenedor, { tweets = [], tema = "claro", salida = null } = {}) {
    const host = resolverContenedor(contenedor);
    const stage = crearEl("div", `mf-ev mf-ev-hilo mf-ev--${tema}`);
    const stack = crearEl("div", "mf-ev-hilo-stack");

    const builtList = tweets.map((tw, idx) => {
      const itemWrap = crearEl("div", "mf-ev-hilo-item");
      if (idx > 0) {
        const conn = crearEl("div", "mf-ev-hilo-conn");
        const line = crearEl("div", "mf-ev-hilo-line");
        conn.appendChild(line);
        itemWrap.appendChild(conn);
        tw._line = line;
      }
      const built = construirCardTweet(tw, tema);
      itemWrap.appendChild(built.card);
      if (built.etiquetaEl) itemWrap.appendChild(built.etiquetaEl);
      if (built.selloEl) itemWrap.appendChild(built.selloEl);
      stack.appendChild(itemWrap);
      return { cfg: tw, itemWrap, built };
    });

    stage.appendChild(stack);
    host.appendChild(stage);

    const pintar = (t) => {
      const t0 = tweets[0] && tweets[0].entrada ? tweets[0].entrada.desde || 0 : 0;
      const uOut = salida ? 1 - sm((t - salida.desde) / (salida.dur || 0.25)) : 1;
      const visGlobal = t >= t0 ? uOut : 0;
      stage.style.opacity = clamp(visGlobal, 0, 1).toFixed(3);
      stage.style.visibility = visGlobal > 0.01 ? "visible" : "hidden";

      let activeIdx = 0;
      for (let i = 0; i < builtList.length; i++) {
        const entDesde = builtList[i].cfg.entrada ? builtList[i].cfg.entrada.desde || 0 : i * 1.5;
        if (t >= entDesde) activeIdx = i;
      }

      const shiftY = activeIdx > 0 ? -activeIdx * 24 : 0;
      stack.style.transform = `translateY(${shiftY.toFixed(1)}px)`;

      builtList.forEach((item, idx) => {
        const ent = item.cfg.entrada || { desde: idx * 1.5, dur: 0.34, y: 24 };
        const uIn = eo((t - (ent.desde || 0)) / (ent.dur || 0.34));
        const isPast = idx < activeIdx;
        const alpha = isPast ? 0.44 * uIn : uIn;
        const sc = isPast ? 0.965 : lerp(0.96, 1.0, uIn);
        const dy = lerp(ent.y ?? 24, 0, uIn);

        item.itemWrap.style.opacity = alpha.toFixed(3);
        item.itemWrap.style.visibility = uIn > 0.01 ? "visible" : "hidden";
        item.itemWrap.style.transform = `translateY(${dy.toFixed(1)}px) scale(${sc.toFixed(4)})`;

        if (item.cfg._line) {
          item.cfg._line.style.transform = `scaleY(${sm((t - (ent.desde || 0)) / 0.28).toFixed(4)})`;
        }
        aplicarResaltados(item.built.spans, item.cfg.resaltados, t);
        pintarExtras(item.built, item.cfg, t);
      });
    };

    pintar(0);
    return {
      el: stage,
      pintar,
      destruir() {
        if (stage.parentNode) stage.parentNode.removeChild(stage);
      },
    };
  }

  function pilaTweets(contenedor, { tweets = [], tema = "claro", salida = null } = {}) {
    const host = resolverContenedor(contenedor);
    const stage = crearEl("div", `mf-ev mf-ev-pila mf-ev--${tema}`);

    const builtList = tweets.map((tw, idx) => {
      const slot = crearEl("div", "mf-ev-pila-item");
      slot.style.zIndex = String(10 + idx);
      const built = construirCardTweet(tw, tema);
      slot.appendChild(built.card);
      if (built.etiquetaEl) slot.appendChild(built.etiquetaEl);
      if (built.selloEl) slot.appendChild(built.selloEl);
      stage.appendChild(slot);
      return { cfg: tw, slot, built };
    });

    host.appendChild(stage);

    const pintar = (t) => {
      const t0 = tweets[0] && tweets[0].entrada ? tweets[0].entrada.desde || 0 : 0;
      const uOut = salida ? 1 - sm((t - salida.desde) / (salida.dur || 0.25)) : 1;
      const visGlobal = t >= t0 ? uOut : 0;
      stage.style.opacity = clamp(visGlobal, 0, 1).toFixed(3);
      stage.style.visibility = visGlobal > 0.01 ? "visible" : "hidden";

      let activeIdx = 0;
      for (let i = 0; i < builtList.length; i++) {
        const entDesde = builtList[i].cfg.entrada ? builtList[i].cfg.entrada.desde || 0 : i * 2;
        if (t >= entDesde) activeIdx = i;
      }

      builtList.forEach((item, idx) => {
        const ent = item.cfg.entrada || { desde: idx * 2, dur: 0.32, y: 34 };
        const uIn = eo((t - (ent.desde || 0)) / (ent.dur || 0.32));
        const depth = Math.max(0, activeIdx - idx);
        const hiddenByDepth = depth > 2 ? 0 : 1;
        const alpha = uIn * hiddenByDepth * (depth === 0 ? 1 : depth === 1 ? 0.48 : 0.22);
        const sc = lerp(0.95, 1.0, uIn) * Math.pow(0.94, depth);
        const dy = lerp(ent.y ?? 34, 0, uIn) - depth * 38;

        item.slot.style.opacity = alpha.toFixed(3);
        item.slot.style.visibility = alpha > 0.01 ? "visible" : "hidden";
        item.slot.style.transform = `translateY(${dy.toFixed(1)}px) scale(${sc.toFixed(4)})`;

        aplicarResaltados(item.built.spans, item.cfg.resaltados, t);
        pintarExtras(item.built, item.cfg, t);
      });
    };

    pintar(0);
    return {
      el: stage,
      pintar,
      destruir() {
        if (stage.parentNode) stage.parentNode.removeChild(stage);
      },
    };
  }

  function interpolarCamara(camara, t) {
    if (!camara || !camara.length) return { x: 0, y: 0, escala: 1 };
    if (t <= camara[0].t) return camara[0];
    const last = camara[camara.length - 1];
    if (t >= last.t) return last;
    for (let i = 0; i < camara.length - 1; i++) {
      const a = camara[i];
      const b = camara[i + 1];
      if (t >= a.t && t <= b.t) {
        const u = sm((t - a.t) / Math.max(0.01, b.t - a.t));
        return {
          x: lerp(a.x || 0, b.x || 0, u),
          y: lerp(a.y || 0, b.y || 0, u),
          escala: lerp(a.escala || 1, b.escala || 1, u),
        };
      }
    }
    return last;
  }

  function documento(contenedor, cfg = {}) {
    const host = resolverContenedor(contenedor);
    const tema = cfg.tema || "oscuro";
    const stage = crearEl("div", `mf-ev mf-ev-doc mf-ev--${tema}`);

    let kickerEl = null;
    if (cfg.kicker) {
      kickerEl = crearEl("div", "mf-ev-doc-kicker");
      kickerEl.textContent = cfg.kicker;
      stage.appendChild(kickerEl);
    }

    const frame = crearEl("div", "mf-ev-doc-frame");
    const camEl = crearEl("div", "mf-ev-doc-cam");
    const hlRects = [];
    let allSpans = [];

    if (cfg.img) {
      const inner = crearEl("div", "mf-ev-doc-img-wrap");
      const img = crearEl("img", "mf-ev-doc-img", { src: cfg.img, alt: cfg.kicker || cfg.titulo || "Documento" });
      inner.appendChild(img);
      for (const r of cfg.resaltados || []) {
        const hl = crearEl("div", `mf-ev-doc-hl mf-ev-doc-hl--${r.estilo || "marca"}`);
        hl.style.left = `${r.x || 0}%`;
        hl.style.top = `${r.y || 0}%`;
        hl.style.width = `${r.w || 20}%`;
        hl.style.height = `${r.h || 4}%`;
        inner.appendChild(hl);
        hlRects.push({ cfg: r, el: hl });
      }
      camEl.appendChild(inner);
    } else {
      frame.classList.add("is-extracto");
      const art = crearEl("article", "mf-ev-doc-art");
      if (cfg.medio || cfg.fecha) {
        const bar = crearEl("div", "mf-ev-doc-art-bar");
        if (cfg.medio) {
          const m = crearEl("span", "mf-ev-doc-medio");
          m.textContent = cfg.medio;
          bar.appendChild(m);
        }
        if (cfg.fecha) {
          const f = crearEl("span", "mf-ev-doc-fecha");
          f.textContent = cfg.fecha;
          bar.appendChild(f);
        }
        art.appendChild(bar);
      }
      if (cfg.heroImg) {
        const hImg = crearEl("img", "mf-ev-doc-hero", { src: cfg.heroImg, alt: cfg.titulo || "" });
        art.appendChild(hImg);
      }
      if (cfg.titulo) {
        const h1 = crearEl("h2", "mf-ev-doc-titulo");
        const pTit = parsearMarcas(cfg.titulo);
        h1.appendChild(pTit.fragment);
        allSpans.push(pTit.spans);
        art.appendChild(h1);
      }
      for (const par of cfg.parrafos || []) {
        const p = crearEl("p", "mf-ev-doc-p");
        const parsed = parsearMarcas(par);
        p.appendChild(parsed.fragment);
        allSpans.push(parsed.spans);
        art.appendChild(p);
      }
      camEl.appendChild(art);
    }

    frame.appendChild(camEl);
    const vig = crearEl("div", "mf-ev-doc-vig");
    frame.appendChild(vig);
    stage.appendChild(frame);

    let selloEl = null;
    if (cfg.sello && cfg.sello.texto) {
      selloEl = crearEl("div", "mf-ev-sello mf-ev-doc-sello");
      selloEl.textContent = cfg.sello.texto;
      if (cfg.sello.color) {
        selloEl.style.color = cfg.sello.color;
        selloEl.style.borderColor = cfg.sello.color;
      }
      frame.appendChild(selloEl);
    }

    host.appendChild(stage);

    const ent = cfg.entrada || { desde: 0, dur: 0.34, y: 20 };
    const sal = cfg.salida || null;

    const pintar = (t) => {
      const uIn = ent.dur > 0 ? eo((t - (ent.desde || 0)) / ent.dur) : (t >= (ent.desde || 0) ? 1 : 0);
      const uOut = sal ? 1 - sm((t - sal.desde) / (sal.dur || 0.25)) : 1;
      const op = clamp(uIn * uOut, 0, 1);

      stage.style.opacity = op.toFixed(3);
      stage.style.visibility = op > 0.01 ? "visible" : "hidden";
      frame.style.transform = `translateY(${lerp(ent.y ?? 20, 0, uIn).toFixed(1)}px) scale(${lerp(0.97, 1, uIn).toFixed(4)})`;

      const cam = interpolarCamara(cfg.camara, t);
      camEl.style.transform = `translate(${(cam.x || 0).toFixed(2)}%, ${(cam.y || 0).toFixed(2)}%) scale(${(cam.escala || 1).toFixed(4)})`;

      for (const hr of hlRects) {
        const u = sm((t - (hr.cfg.desde || 0)) / Math.max(0.05, hr.cfg.dur || 0.42));
        hr.el.style.transform = `scaleX(${u.toFixed(4)})`;
      }
      for (const sp of allSpans) {
        aplicarResaltados(sp, cfg.resaltados, t);
      }

      if (selloEl && cfg.sello) {
        const uS = c01((t - (cfg.sello.desde ?? 0)) / 0.22);
        const ang = cfg.sello.angulo ?? -6;
        const sc = lerp(1.75, 1.0, backOut(uS, 1.15));
        selloEl.style.opacity = clamp(uS * 3.5, 0, 1).toFixed(3);
        selloEl.style.visibility = uS > 0.01 ? "visible" : "hidden";
        selloEl.style.transform = `rotate(${ang}deg) scale(${sc.toFixed(4)})`;
      }
    };

    pintar(0);
    return {
      el: stage,
      pintar,
      destruir() {
        if (stage.parentNode) stage.parentNode.removeChild(stage);
      },
    };
  }

  function metralleta(contenedor, cfg = {}) {
    const host = resolverContenedor(contenedor);
    const pasos = cfg.pasos || [];
    const stage = crearEl("div", "mf-ev mf-ev-metralleta");
    const viewport = crearEl("div", "mf-ev-mc-stage");

    const slides = pasos.map((p, idx) => {
      const slide = crearEl("div", "mf-ev-mc-slide", { "data-mc-idx": idx });
      if (p.img) {
        const img = crearEl("img", "mf-ev-mc-img", { src: p.img, alt: p.medio || "" });
        slide.appendChild(img);
      } else {
        slide.classList.add("is-reconstruida");
        const sheet = crearEl("div", "mf-ev-mc-sheet");
        if (p.fecha || p.medio) {
          const top = crearEl("div", "mf-ev-mc-meta");
          top.textContent = [p.medio, p.fecha].filter(Boolean).join(" · ");
          sheet.appendChild(top);
        }
        const tit = crearEl("div", "mf-ev-mc-tit");
        const pal = p.palabra || "";
        const txt = p.titular || "";
        const pos = pal ? txt.toLowerCase().indexOf(pal.toLowerCase()) : -1;
        if (pos >= 0) {
          tit.appendChild(document.createTextNode(txt.slice(0, pos)));
          const key = crearEl("span", "mf-ev-mc-key");
          key.textContent = txt.slice(pos, pos + pal.length);
          tit.appendChild(key);
          tit.appendChild(document.createTextNode(txt.slice(pos + pal.length)));
        } else {
          tit.textContent = txt;
        }
        sheet.appendChild(tit);
        slide.appendChild(sheet);
      }
      viewport.appendChild(slide);
      return { cfg: p, slide };
    });

    stage.appendChild(viewport);

    const dock = crearEl("div", "mf-ev-mc-dock");
    const dockImg = crearEl("img", "mf-ev-mc-dock-img", { alt: "" });
    const dockTxt = crearEl("span", "mf-ev-mc-dock-txt");
    dock.appendChild(dockImg);
    dock.appendChild(dockTxt);
    stage.appendChild(dock);

    host.appendChild(stage);

    const desde = cfg.desde ?? 0;
    const hasta = cfg.hasta ?? Math.max(desde + 1, pasos.length * 0.34);
    const zoomRng = cfg.zoom || [1.06, 1.0];
    const giroMax = cfg.giro ?? 0.9;

    const pintar = (t) => {
      const op = ventana(t, desde - 0.06, hasta + 0.08, 0.1, 0.14);
      stage.style.opacity = op.toFixed(3);
      stage.style.visibility = op > 0.01 ? "visible" : "hidden";
      if (!pasos.length || op <= 0.005) return;

      const stepDur = (hasta - desde) / pasos.length;
      const idx = clamp(Math.floor((t - desde) / Math.max(0.05, stepDur)), 0, pasos.length - 1);
      const localU = c01(((t - desde) - idx * stepDur) / Math.max(0.05, stepDur));

      slides.forEach((s, i) => {
        if (i === idx) {
          s.slide.style.opacity = "1";
          s.slide.style.visibility = "visible";
          const sc = lerp(zoomRng[0], zoomRng[1], localU);
          const rot = i % 2 === 0 ? -giroMax : giroMax;
          s.slide.style.transform = `scale(${sc.toFixed(4)}) rotate(${rot.toFixed(2)}deg)`;
        } else {
          s.slide.style.opacity = "0";
          s.slide.style.visibility = "hidden";
        }
      });

      const act = pasos[idx];
      dock.classList.toggle("is-oscuro", !!act.logoOscuro);
      if (act.logo) {
        dockImg.src = act.logo;
        dockImg.alt = act.medio || "";
        dockImg.style.display = "block";
        dockTxt.style.display = "none";
      } else {
        dockImg.style.display = "none";
        dockTxt.style.display = "inline-block";
        dockTxt.textContent = act.medio || "";
      }
      const dockScale = lerp(0.95, 1.0, c01(localU * 3));
      dock.style.transform = `translateX(-50%) scale(${dockScale.toFixed(4)})`;
    };

    pintar(0);
    return {
      el: stage,
      pintar,
      destruir() {
        if (stage.parentNode) stage.parentNode.removeChild(stage);
      },
    };
  }

  M.evidencia = {
    parsearMarcas,
    tweet,
    extraerCitas,
    hilo,
    pilaTweets,
    documento,
    metralleta,
  };
})();
