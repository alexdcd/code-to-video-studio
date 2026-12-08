# Evidencia editorial en vídeos (`MAFIA.evidencia`)

Guía canónica del Studio para presentar **tuits, hilos, noticias, comunicados y titulares** de forma nítida, legible en móvil y cinematográfica en cualquier proyecto (`9:16` y `16:9`).

El JS se incluye en `kit/dist/mafia-kit.js` y la hoja de estilos se carga desde `kit/lib/evidencia.css`. Todo componente es **función pura de `t`** (`instancia.pintar(t)`), determinista y seek-safe para `hf-seek`.

---

## 1. Matriz de decisión: cómo presentar cada prueba

| Tipo de fuente | Qué usar | Por qué |
| --- | --- | --- |
| **Tuit o publicación en X** | **`MAFIA.evidencia.tweet`** (reconstrucción limpia) | Recortar capturas de X suele traer ruido, compresión, traducciones cortadas o letra diminuta. Reconstruirlo garantiza tipografía nítida, resaltado animado exacto sobre las palabras clave y la posibilidad de **extraer/hacer zoom** a la frase clave atenuando el resto. |
| **Conversación / respuesta en X** | **`MAFIA.evidencia.hilo`** | Une dos o tres tuits con una línea conectora vertical que crece al entrar la respuesta, atenuando el tuit padre sin perder el contexto. |
| **Varios tuits rápidos (consenso / pánico)** | **`MAFIA.evidencia.pilaTweets`** | Apila tarjetas sucesivas desplazando y atenuando las anteriores mientras cada nueva entrada subraya su frase clave. |
| **Noticia, paper o comunicado oficial con captura nítida** | **`MAFIA.evidencia.documento`** (`img` + `camara` + `resaltados`) | Conserva la autenticidad visual de la fuente primaria, hace zoom suave sobre el titular/párrafo y barre un subrayador amarillo animado sobre la frase exacta (más sello opcional). |
| **Noticia o web cuya captura real tiene letra diminuta o cursores** | **`MAFIA.evidencia.documento`** (modo extracto editorial) | Renderiza una tarjeta limpia con medio, fecha, titular y párrafo exacto subrayado sin ruido ni artefactos visuales. |
| **Ráfaga rápida de titulares (`match-cut`)** | **`MAFIA.evidencia.metralleta`** | Dispara 5–10 portadas seguidas (`~0,30–0,38 s` por golpe) manteniendo la palabra clave anclada y actualizando el logotipo del medio en el dock inferior. |

---

## 2. Reglas de calidad editorial

1. **Prohibido texto ilegible o capturas sucias:** nunca pegues capturas borrosas, con el puntero del ratón encima o con párrafos minúsculos que nadie puede leer en un móvil. Si la captura no es limpia y legible al 100 %, usa el modo extracto o reconstruye la tarjeta.
2. **Fidelidad textual obligatoria:** en tuits y extractos reconstruidos, **no inventes citas ni manipules cifras**. El texto debe coincidir con la fuente registrada en `FUENTES.md` (o su traducción fiel indicada).
3. **Resaltado + extracción por zoom:**
   - Usa sintaxis `[[id|fragmento]]` dentro del texto para resaltar exactamente lo que la voz está leyendo en ese instante.
   - Si una frase es el núcleo de la escena, usa `citas` con `modo: "zoom"` o `"pila"`: atenúa la tarjeta original y aísla únicamente las palabras clave en gran tamaño.
4. **Avatares limpios:** usa un recorte nítido del avatar real (`avatar: "assets/img/..."`) o un monograma limpio (`iniciales` + `avatarColor`). Nunca inventes caras ni uses recortes pixelados.
5. **Zonas seguras:** sitúa las tarjetas dentro de `170 px – 1480 px` en `9:16` para respetar los rótulos superiores y los subtítulos inferiores (`#caps`).

---

## 3. Referencia rápida de API

### `MAFIA.evidencia.tweet(contenedor, datos)`

```js
const tw = MAFIA.evidencia.tweet("#ev-capa", {
  tema: "claro", // "claro" | "oscuro"
  autor: "Matthew Prince",
  iniciales: "MP",
  avatarColor: "#F38020",
  verificado: "azul", // "azul" | "oro" | "gris" | false
  insignia: "CF",
  handle: "@eastdakota",
  seguir: "Seguir",
  texto: "[[h1|No lo ignores.]] No lo subestimes. Sí, nos informaron de algo. [[h2|Sí, es muy grave.]]",
  resaltados: [
    { id: "h1", desde: 1.2, dur: 0.45, estilo: "azul" }, // "marca" | "subrayado" | "azul" | "rojo"
    { id: "h2", desde: 2.8, dur: 0.45, estilo: "marca" },
  ],
  citas: [
    { texto: "NO LO IGNORES.", desde: 3.8, hasta: 5.5, modo: "zoom", estilo: "amarillo" },
  ],
  etiqueta: { texto: "CEO DE CLOUDFLARE", sub: "3 DIC 2026", desde: 0.6 },
  sello: { texto: "BORRADO", desde: 4.5, angulo: -6 },
  fecha: "3:25 AM UTC · 3 dic. 2026",
  metricas: { respuestas: "1 mil", reposteos: "5 mil", meGusta: "15 mil", vistas: "2,8 M" },
  entrada: { desde: 0.2, dur: 0.34, y: 26 },
  salida: { desde: 6.0, dur: 0.25 },
});
// En hf-seek:
tw.pintar(t);
```

### `MAFIA.evidencia.hilo(contenedor, { tweets, tema, salida })`

Recibe un array `tweets` con el mismo formato de `tweet`. Al entrar el segundo elemento, traza la línea vertical conectora y atenúa suavemente el anterior.

### `MAFIA.evidencia.pilaTweets(contenedor, { tweets, tema, salida })`

Apila cada tuit encima de los anteriores (`scale 0.94`, `translateY(-38px)` progresivo) para ráfagas rápidas de consenso o reacción.

### `MAFIA.evidencia.documento(contenedor, cfg)`

- **Captura real:** `{ tema: "oscuro", kicker: "2 DIC 2026 · NSA.GOV", img: "assets/img/nsa.png", camara: [{ t: 10, x: 0, y: 8, escala: 1.05 }, { t: 13, x: -2, y: -14, escala: 1.22 }], resaltados: [{ x: 10, y: 83, w: 66, h: 4.5, desde: 10.6, dur: 0.5, estilo: "marca" }], sello: { texto: "NO DICE CUÁLES", desde: 13.4, angulo: -6 }, entrada: { desde: 9.8, dur: 0.34 }, salida: { desde: 15.2, dur: 0.25 } }`.
- **Extracto editorial:** omite `img` y pasa `{ medio, fecha, titulo, parrafos: ["... [[h1|frase clave]] ..."], resaltados: [{ id: "h1", desde, dur, estilo: "marca" }] }`.

### `MAFIA.evidencia.metralleta(contenedor, cfg)`

```js
const mc = MAFIA.evidencia.metralleta("#ev-capa", {
  desde: 51.2,
  hasta: 54.1,
  zoom: [1.06, 1.0],
  giro: 0.9,
  pasos: [
    { img: "assets/img/mc-01.jpg", medio: "El Mundo", logo: "assets/img/logos/logo-01.png", logoOscuro: false },
    { titular: "La NSA urge transición inmediata a postcuántica", palabra: "inmediata", medio: "REUTERS", fecha: "2 DIC 2026" },
  ],
});
```
