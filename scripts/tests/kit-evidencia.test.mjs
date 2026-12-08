import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { abrir } from "./lib/browser.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

async function pagina(ancho = 1080, alto = 1920) {
  const browser = await abrir();
  const page = await browser.newPage();
  await page.setViewport({ width: ancho, height: alto });
  await page.setContent(
    `<body style="margin:0;position:relative;width:${ancho}px;height:${alto}px;background:#050506;overflow:hidden"><div id="stage" style="position:relative;width:100%;height:100%"></div></body>`
  );
  await page.addStyleTag({ path: path.join(ROOT, "kit/lib/mafia.css") });
  await page.addStyleTag({ path: path.join(ROOT, "kit/lib/evidencia.css") });
  await page.addScriptTag({ path: path.join(ROOT, "kit/lib/evidencia.js") });
  return { browser, page };
}

test("evidencia no usa Math.random y escapa etiquetas HTML en parsearMarcas", async () => {
  const { browser, page } = await pagina();
  try {
    const res = await page.evaluate(() => {
      const origRandom = Math.random;
      Math.random = () => {
        throw new Error("Math.random no debe usarse en MAFIA.evidencia");
      };
      try {
        const parsed = MAFIA.evidencia.parsearMarcas("Hola [[h1|<img src=x onerror=alert(1)>]] mundo");
        const box = document.createElement("div");
        box.appendChild(parsed.fragment);
        const tw = MAFIA.evidencia.tweet("#stage", {
          tema: "claro",
          autor: "Test",
          handle: "@test",
          texto: "Texto [[h1|clave]] seguro",
          resaltados: [{ id: "h1", desde: 0.5, dur: 0.5, estilo: "marca" }],
          entrada: { desde: 0, dur: 0.2 },
        });
        tw.pintar(0.2);
        tw.pintar(1.2);
        tw.pintar(0.2);
        return {
          imgTags: box.querySelectorAll("img").length,
          textContent: box.textContent,
          spanCount: Object.keys(parsed.spans).length,
        };
      } finally {
        Math.random = origRandom;
      }
    });
    assert.equal(res.imgTags, 0);
    assert.equal(res.textContent, "Hola <img src=x onerror=alert(1)> mundo");
    assert.equal(res.spanCount, 1);
  } finally {
    await browser.close();
  }
});

test("tweet, citas zoom/pila, hilo y pilaTweets son seek-safe y caben en 9:16 y 16:9", async () => {
  for (const [ancho, alto] of [[1080, 1920], [1920, 1080]]) {
    const { browser, page } = await pagina(ancho, alto);
    try {
      const res = await page.evaluate(({ ancho, alto }) => {
        const stage = document.getElementById("stage");
        const tw = MAFIA.evidencia.tweet(stage, {
          tema: "oscuro",
          autor: "Matthew Prince",
          iniciales: "MP",
          verificado: "azul",
          handle: "@eastdakota",
          texto: "[[h1|No lo ignores.]] Es muy grave y [[m1|esto afecta a toda la criptografía de internet y a las curvas elípticas ahora mismo]].",
          resaltados: [
            { id: "h1", desde: 0.5, dur: 0.5, estilo: "azul" },
            { id: "m1", desde: 0.5, dur: 0.5, estilo: "marca" },
          ],
          citas: [{ texto: "NO LO IGNORES", desde: 1.5, hasta: 3.0, modo: "zoom", estilo: "amarillo" }],
          entrada: { desde: 0, dur: 0.2 },
          salida: { desde: 4.0, dur: 0.2 },
        });

        const getBgScale = () => tw.el.querySelector(".mf-ev-hl").style.getPropertyValue("--mf-hl-p").trim();
        tw.pintar(0.0);
        const s0 = getBgScale();
        tw.pintar(0.75);
        const sMid = getBgScale();
        tw.pintar(1.2);
        const sEnd = getBgScale();
        const multiEl = tw.el.querySelector('[data-hl-id="m1"]');
        const multiRects = multiEl.getClientRects().length;
        const multiBgSize = getComputedStyle(multiEl).backgroundSize;
        const cardBox = tw.el.querySelector(".mf-ev-tweet").getBoundingClientRect();

        tw.pintar(2.0);
        const citaBox = tw.el.querySelector(".mf-ev-cita-tira").getBoundingClientRect();
        const slotOpZoom = parseFloat(tw.el.querySelector(".mf-ev-tweet-slot").style.opacity);

        // Seek atrás debe reproducir estado exacto
        tw.pintar(0.75);
        const sBack = getBgScale();
        tw.destruir();

        // Hilo encadenado
        const hl = MAFIA.evidencia.hilo(stage, {
          tema: "claro",
          tweets: [
            { autor: "A", handle: "@a", texto: "Pregunta", entrada: { desde: 0, dur: 0.2 } },
            { autor: "B", handle: "@b", texto: "[[r1|Respuesta clave]]", resaltados: [{ id: "r1", desde: 1.2, dur: 0.3 }], entrada: { desde: 1.0, dur: 0.2 } },
          ],
        });
        hl.pintar(1.6);
        const lineScale = hl.el.querySelector(".mf-ev-hilo-line").style.transform;
        const hiloRect = hl.el.querySelector(".mf-ev-hilo-stack").getBoundingClientRect();
        hl.destruir();

        // Pila de tuits
        const pl = MAFIA.evidencia.pilaTweets(stage, {
          tema: "oscuro",
          tweets: [
            { autor: "Uno", handle: "@1", texto: "Primero", entrada: { desde: 0, dur: 0.2 } },
            { autor: "Dos", handle: "@2", texto: "Segundo", entrada: { desde: 1.0, dur: 0.2 } },
          ],
        });
        pl.pintar(1.5);
        const items = [...pl.el.querySelectorAll(".mf-ev-pila-item")];
        const op0 = parseFloat(items[0].style.opacity);
        const op1 = parseFloat(items[1].style.opacity);
        pl.destruir();

        return {
          s0, sMid, sEnd, sBack,
          multiRects, multiBgSize,
          cardOk: cardBox.left >= 0 && cardBox.right <= ancho && cardBox.top >= 0 && cardBox.bottom <= alto,
          citaOk: citaBox.left >= 0 && citaBox.right <= ancho && citaBox.width > 50,
          slotOpZoom,
          lineScale,
          hiloOk: hiloRect.left >= 0 && hiloRect.right <= ancho,
          op0, op1,
        };
      }, { ancho, alto });

      assert.equal(res.s0, "0.00%");
      assert.notEqual(res.sMid, res.s0);
      assert.equal(res.sEnd, "100.00%");
      assert.equal(res.sBack, res.sMid);
      assert.ok(res.multiRects >= 2, `se esperaban >= 2 líneas para el resaltado envuelto (recibido: ${res.multiRects})`);
      assert.ok(res.multiBgSize.startsWith("100%"), `backgroundSize inesperado: ${res.multiBgSize}`);
      assert.equal(res.cardOk, true);
      assert.equal(res.citaOk, true);
      assert.ok(res.slotOpZoom < 0.4, "la tarjeta debe atenuarse al hacer zoom de cita");
      assert.equal(res.lineScale, "scaleY(1)");
      assert.equal(res.hiloOk, true);
      assert.ok(res.op1 > res.op0 && res.op0 < 0.6, "la pila debe dejar el segundo al frente y atenuar el primero");
    } finally {
      await browser.close();
    }
  }
});

test("documento (Ken Burns + sello) y metralleta cambian deterministamente con t", async () => {
  const { browser, page } = await pagina(1080, 1920);
  try {
    const res = await page.evaluate(() => {
      const stage = document.getElementById("stage");
      const doc = MAFIA.evidencia.documento(stage, {
        tema: "oscuro",
        kicker: "2 DIC 2026 · NSA",
        medio: "NSA.GOV",
        fecha: "2 DIC 2026",
        titulo: "Transición [[d1|inmediata]] a postcuántica",
        parrafos: ["Texto de prueba."],
        resaltados: [{ id: "d1", desde: 0.4, dur: 0.4, estilo: "marca" }],
        camara: [{ t: 0, x: 0, y: 0, escala: 1.0 }, { t: 2, x: -4, y: -6, escala: 1.15 }],
        sello: { texto: "NO DICE CUÁLES", desde: 1.0, angulo: -6 },
        entrada: { desde: 0, dur: 0.2 },
      });
      doc.pintar(0.0);
      const cam0 = doc.el.querySelector(".mf-ev-doc-cam").style.transform;
      const sello0 = doc.el.querySelector(".mf-ev-sello").style.visibility;
      doc.pintar(1.5);
      const cam1 = doc.el.querySelector(".mf-ev-doc-cam").style.transform;
      const sello1 = doc.el.querySelector(".mf-ev-sello").style.visibility;
      const hl1 = doc.el.querySelector(".mf-ev-hl").style.getPropertyValue("--mf-hl-p").trim();
      const kickerBox = doc.el.querySelector(".mf-ev-doc-kicker").getBoundingClientRect();
      const selloBox = doc.el.querySelector(".mf-ev-doc-sello").getBoundingClientRect();
      doc.destruir();

      const mc = MAFIA.evidencia.metralleta(stage, {
        desde: 0,
        hasta: 2,
        pasos: [
          { titular: "La IA rompe el cifrado", palabra: "cifrado", medio: "EL MUNDO" },
          { titular: "Alerta mundial inmediata", palabra: "inmediata", medio: "REUTERS", logoOscuro: true },
        ],
      });
      mc.pintar(0.2);
      const dock0 = mc.el.querySelector(".mf-ev-mc-dock-txt").textContent;
      const s0Vis = mc.el.querySelectorAll(".mf-ev-mc-slide")[0].style.visibility;
      mc.pintar(1.4);
      const dock1 = mc.el.querySelector(".mf-ev-mc-dock-txt").textContent;
      const s1Vis = mc.el.querySelectorAll(".mf-ev-mc-slide")[1].style.visibility;
      const keyRect = mc.el.querySelectorAll(".mf-ev-mc-key")[1].getBoundingClientRect();
      mc.destruir();

      return { cam0, cam1, sello0, sello1, hl1, selloBajoKicker: selloBox.top >= kickerBox.bottom, dock0, dock1, s0Vis, s1Vis, keyWidth: keyRect.width };
    });

    assert.notEqual(res.cam0, res.cam1);
    assert.equal(res.sello0, "hidden");
    assert.equal(res.sello1, "visible");
    assert.equal(res.hl1, "100.00%");
    assert.equal(res.selloBajoKicker, true);
    assert.equal(res.dock0, "EL MUNDO");
    assert.equal(res.dock1, "REUTERS");
    assert.equal(res.s0Vis, "visible");
    assert.equal(res.s1Vis, "visible");
    assert.ok(res.keyWidth > 20);
  } finally {
    await browser.close();
  }
});
