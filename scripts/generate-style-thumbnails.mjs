import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { INDIAN_BUILDING_STYLES } from '../packages/core/dist/indian-building-styles.js';

const require = createRequire(import.meta.url);
const { chromium } = require('../packages/frontend/node_modules/playwright');

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const OUT_DIR = path.join(ROOT, 'packages', 'frontend', 'public', 'assets', 'building-styles');
const MODEL = 'gemini-nano-banana-2.1';
const FORCE = process.argv.includes('--force');
const CONCURRENCY = 3;

function loadGeminiKey() {
  if (process.env.GEMINI_API_KEY?.trim()) return process.env.GEMINI_API_KEY.trim();
  const envPath = path.join(ROOT, '.env');
  if (!existsSync(envPath)) return '';
  for (const line of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    if (trimmed.slice(0, eq).trim() === 'GEMINI_API_KEY') {
      return trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
    }
  }
  return '';
}

const CITY_ARCH_CONTEXT = {
  mumbai: 'Mumbai sea-facing luxury high-rise residential exterior, Coastal Breeze, landscaped podium, tropical palms, golden-hour Arabian Sea skyline backdrop',
  pune: 'Pune Koregaon Park upscale biophilic residential apartment exterior, lush hanging planters, natural stone & warm teak louvers, dappled mature tree canopy',
  delhi: 'Delhi NCR aristocratic builder-floor facade exterior, stately limestone/travertine ashlar & intricate CNC jaali screens, stone plinth, manicured street trees',
  bengaluru: 'Bengaluru Indiranagar modernist tropical residence exterior, exposed red kiln brick & architectural raw concrete cantilevers, verdant rain-tree foliage',
};

function buildPrompt(style) {
  const mat = String(style.facadeMaterial || 'limestone_ashlar').replace(/_/g, ' ');
  const bal = String(style.balconyStyle || 'cantilevered').replace(/_/g, ' ');
  const roof = String(style.roofStyle || 'flat_parapet').replace(/_/g, ' ');
  const louver = String(style.louverStyle || 'none').replace(/_/g, ' ');
  const cityCtx = CITY_ARCH_CONTEXT[style.city] || 'Indian metro contemporary luxury apartment exterior';

  return [
    'Ultra-photorealistic Architectural Digest exterior architectural photograph (shot on Tilt-Shift 24mm f/8 lens, natural golden hour lighting, warm illuminated apartment interiors glowing behind glass windows, lifelike trees and wet driveway reflections).',
    `Subject: "${style.name}" — ${style.tagline}.`,
    `Context: ${cityCtx}.`,
    `Materials & Articulation: ${mat} facade cladding, ${bal} balconies with frameless glass balustrades, ${roof} roofline silhouette${louver !== 'none' ? `, ${louver} architectural screens` : ''}, corner glazing details.`,
    'Strictly no text labels, no watermarks, no UI overlays, no CGI toy look — pure photorealistic architectural photography, 16:10 horizontal framing.',
  ].join(' ');
}

async function generateRawImage(apiKey, prompt) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(MODEL)}:generateContent`;
  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { responseModalities: ['IMAGE', 'TEXT'] },
        }),
        signal: AbortSignal.timeout(90_000),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}: ${json?.error?.message || res.statusText}`);
      }
      for (const cand of json?.candidates ?? []) {
        for (const part of cand?.content?.parts ?? []) {
          const inline = part?.inlineData ?? part?.inline_data;
          if (inline?.data) {
            return {
              base64: inline.data,
              mimeType: inline.mimeType || inline.mime_type || 'image/png',
            };
          }
        }
      }
      throw new Error('No inline image returned by Gemini');
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
    }
  }
  throw lastErr;
}

async function main() {
  mkdirSync(OUT_DIR, { recursive: true });
  const apiKey = loadGeminiKey();
  if (!apiKey) {
    console.error('GEMINI_API_KEY is not set in .env or environment.');
    process.exit(1);
  }

  const pending = INDIAN_BUILDING_STYLES.filter((s) => {
    const outPath = path.join(OUT_DIR, `${s.id}.webp`);
    if (FORCE || !existsSync(outPath)) return true;
    return statSync(outPath).size < 5000;
  });

  if (pending.length === 0) {
    console.log(`All ${INDIAN_BUILDING_STYLES.length} building style thumbnails already cached in ${OUT_DIR}`);
    return;
  }

  console.log(`Generating ${pending.length}/${INDIAN_BUILDING_STYLES.length} photoreal style thumbnails via ${MODEL}...`);
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 640, height: 400 } });

  async function toWebpBuffer(base64, mimeType) {
    const dataUrl = `data:${mimeType};base64,${base64}`;
    const webpDataUrl = await page.evaluate(async (src) => {
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = src;
      });
      const w = 640;
      const h = 400;
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d');
      const iw = img.naturalWidth || img.width;
      const ih = img.naturalHeight || img.height;
      const scale = Math.max(w / iw, h / ih);
      const dw = iw * scale;
      const dh = ih * scale;
      ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
      return c.toDataURL('image/webp', 0.86);
    }, dataUrl);
    return Buffer.from(webpDataUrl.split(',')[1], 'base64');
  }

  let completed = 0;
  let failed = 0;
  const queue = [...pending];

  async function worker() {
    while (queue.length > 0) {
      const style = queue.shift();
      if (!style) break;
      const outPath = path.join(OUT_DIR, `${style.id}.webp`);
      try {
        const raw = await generateRawImage(apiKey, buildPrompt(style));
        const webpBuf = await toWebpBuffer(raw.base64, raw.mimeType);
        writeFileSync(outPath, webpBuf);
        completed += 1;
        console.log(`[${completed}/${pending.length}] Saved ${style.id}.webp (${Math.round(webpBuf.length / 1024)} KB)`);
      } catch (err) {
        failed += 1;
        console.error(`[FAIL] ${style.id}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  try {
    await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
  } finally {
    await browser.close();
  }

  console.log(`Done: ${completed} generated, ${failed} failed.`);
  if (failed > 0 && completed === 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
