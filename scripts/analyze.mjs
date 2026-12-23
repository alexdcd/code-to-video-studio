#!/usr/bin/env node
// Cortes, movimiento, audio y fotogramas de un vídeo local.
// Uso: pnpm run analyze <video.mp4> --mode reference|source|render [--name slug] [--project nombre] [--output-dir carpeta]
import { runLibScript } from "./lib/python.mjs";

runLibScript("analyze-video.py");
