#!/usr/bin/env node
// Control de calidad medible de un render: tramos quietos, negros, sonoridad, pico y silencios.
// Uso: pnpm run qa <video.mp4> [--lufs -14] [--congelado 0.35] [--max-congelado 0.6] [--estricto] [--json]
import { runLibScript } from "./lib/python.mjs";

runLibScript("qa-video.py");
