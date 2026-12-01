import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('../packages/frontend/node_modules/playwright');

const BASE_URL = process.env.E2E_BASE_URL || 'http://127.0.0.1:3000';

const MATRIX_CASES = [
  { shape: 'h_shape', facing: 'N', label: 'H-Shape + North', plotW: '45', plotD: '40', enhance: false },
  { shape: 'u_shape', facing: 'E', label: 'U-Shape + East (Auto-Enhanced)', plotW: '45', plotD: '40', enhance: true },
  { shape: 't_shape', facing: 'S', label: 'T-Shape + South', plotW: '50', plotD: '52', enhance: false },
  { shape: 'curved_arc', facing: 'W', label: 'Curved / Arc + West (Auto-Enhanced)', plotW: '50', plotD: '52', enhance: true },
];

async function login(page) {
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle', timeout: 20_000 });
  const autofill = page.locator('button:has-text("Autofill")').first();
  if (await autofill.isVisible().catch(() => false)) {
    await autofill.click();
  } else {
    await page.locator('input[type="email"]').fill('demo@argon4.studio');
    await page.locator('input[type="password"]').fill('ArgonDemo#2026');
  }
  await page.locator('button[type="submit"]').click();
  await page.waitForURL((u) => u.pathname.includes('/projects'), { timeout: 15_000 });
}

async function openNewWizard(page) {
  await page.goto(`${BASE_URL}/projects`, { waitUntil: 'networkidle', timeout: 15_000 });
  const newBtn = page.locator('button[data-testid="hub-new-project-btn"], button:has-text("New Building Project"), button:has-text("New Project")').first();
  await newBtn.click();
  await page.waitForURL((u) => u.pathname.includes('/projects/new'), { timeout: 10_000 });
  await page.waitForSelector('[data-testid="shape-option-rectangular"]', { timeout: 10_000 });
}

async function setPlotDimensions(page, widthM, depthM) {
  const numInputs = page.locator('.argon-setup input[type="number"]');
  await numInputs.nth(0).fill(widthM);
  await numInputs.nth(1).fill(depthM);
}

async function verifyModalTimerFreezeOnError(page) {
  console.log('\n--- 1. VERIFY: GenerationProgressModal Stopwatch Freezes on Error ---');
  await openNewWizard(page);

  await page.route('**/api/**/projects/generate*', async (route) => {
    await route.fulfill({
      status: 422,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'Simulated 422 failure to verify stopwatch freeze' }),
    });
  });

  try {
    // 10m x 10m plot ensures deterministic immediate buildable-space failure locally too
    await setPlotDimensions(page, '10', '10');
    await page.locator('button:has-text("Continue to Step 02")').click();
    await page.locator('button:has-text("Continue to Step 03")').click();
    await page.locator('button:has-text("Continue to Step 04")').click();
    await page.locator('button:has-text("Generate Architectural Project")').click();

    const modal = page.locator('[data-testid="generation-progress-modal"]');
    await modal.waitFor({ state: 'visible', timeout: 10_000 });
    await page.waitForSelector('[data-testid="generation-progress-modal"] button:has-text("Retry Generation"), [data-testid="generation-progress-modal"] .text-argon-error', {
      timeout: 12_000,
    });

    const t1 = (await page.locator('[data-testid="generation-modal-elapsed"]').textContent() ?? '').trim();
    await page.waitForTimeout(1600);
    const t2 = (await page.locator('[data-testid="generation-modal-elapsed"]').textContent() ?? '').trim();

    console.log(`  Elapsed t1=${t1}, after 1.6s t2=${t2}`);
    if (!t1 || t1 !== t2) {
      throw new Error(`Modal stopwatch did not freeze cleanly on error (t1=${t1}, t2=${t2})`);
    }
    console.log('  [PASS] Modal elapsed stopwatch froze on error (delta = 0)');
  } finally {
    await page.unroute('**/api/**/projects/generate*');
  }
}

async function main() {
  console.log('===============================================================');
  console.log('   STAGE Q: LIVE SHAPE x FACING MATRIX & MODAL TIMER VERIFY    ');
  console.log('===============================================================');

  const browser = await chromium.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--use-gl=angle', '--use-angle=gl'],
  });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();

  const consoleErrors = [];
  const conflictingCoreHits = [];
  page.on('console', (msg) => {
    const txt = msg.text();
    if (/CONFLICTING_CORE_PLACEMENT/i.test(txt)) conflictingCoreHits.push(txt);
    if (msg.type() === 'error') consoleErrors.push(txt);
  });
  page.on('response', async (res) => {
    if (res.status() >= 400 && res.url().includes('/api/')) {
      const body = await res.text().catch(() => '');
      if (/CONFLICTING_CORE_PLACEMENT/i.test(body)) {
        conflictingCoreHits.push(`${res.url()} -> ${body}`);
      }
    }
  });

  try {
    await login(page);
    await verifyModalTimerFreezeOnError(page);

    for (const tc of MATRIX_CASES) {
      console.log(`\n--- 2. VERIFY: ${tc.label} ---`);
      await openNewWizard(page);
      await setPlotDimensions(page, tc.plotW, tc.plotD);
      await page.locator(`[data-testid="shape-option-${tc.shape}"]`).click();
      await page.locator('.argon-setup button', { hasText: new RegExp(`^${tc.facing}$`) }).first().click();

      await page.locator('button:has-text("Continue to Step 02")').click();
      await page.locator('button:has-text("Continue to Step 03")').click();
      await page.locator('button:has-text("Continue to Step 04")').click();

      const promptBox = page.locator('[data-testid="architectural-prompt"]');
      const initialBrief = await promptBox.inputValue();
      if (!initialBrief.trim()) {
        throw new Error(`${tc.label}: Step 4 brief was empty`);
      }

      if (tc.enhance) {
        const enhanceResPromise = page.waitForResponse(
          (res) => res.url().includes('/enhance-brief') && res.request().method() === 'POST',
          { timeout: 15_000 },
        );
        await page.locator('[data-testid="auto-enhance-prompt-btn"]').click();
        const enhanceRes = await enhanceResPromise;
        if (!enhanceRes.ok()) {
          throw new Error(`${tc.label}: enhance-brief returned ${enhanceRes.status()}`);
        }
        await page.waitForTimeout(300);
        const enhancedBrief = await promptBox.inputValue();
        if (!enhancedBrief.trim()) {
          throw new Error(`${tc.label}: enhanced brief became empty`);
        }
        console.log(`  Auto-Enhance Prompt succeeded (${enhancedBrief.length} chars)`);
      }

      const genStart = Date.now();
      await page.locator('button:has-text("Generate Architectural Project")').click();
      await page.waitForURL(
        (u) => (/^\/projects\/[^/]+$/.test(u.pathname) && !u.pathname.endsWith('/new')) || u.pathname.includes('/studio'),
        { timeout: 22_000 },
      );
      await page.waitForSelector('[data-testid="studio-mode-tabs"]', { timeout: 10_000 });
      const elapsedMs = Date.now() - genStart;
      console.log(`  Generated & entered Studio (${page.url()}) in ${elapsedMs}ms`);
      if (elapsedMs >= 20_000) {
        throw new Error(`${tc.label}: generation took ${elapsedMs}ms (>= 20,000ms limit)`);
      }

      await page.waitForSelector('.studio-top-bar', { timeout: 10_000 });
      await page.waitForSelector('[data-testid="topbar-compliance-pill"]', { timeout: 10_000 });
      const pillText = (await page.locator('[data-testid="topbar-compliance-pill"]').textContent() ?? '').trim();
      const scoreMatch = pillText.match(/(\d+)\s*\/\s*100|(\d+)/);
      const scoreNum = scoreMatch ? Number(scoreMatch[1] || scoreMatch[2]) : 0;
      console.log(`  Studio Compliance Pill: "${pillText}" (parsed ${scoreNum}/100)`);
      if (scoreNum < 85) {
        throw new Error(`${tc.label}: quality/compliance score ${scoreNum} < 85`);
      }

      // Check 2D Plan renders SVG geometry
      await page.locator('button[data-testid="tab-2d-plan"]').click();
      await page.waitForSelector('[data-testid="cad-canvas-host"] svg, svg.interaction-overlay, svg', { timeout: 10_000 });
      const svgCount = await page.locator('svg').count();
      if (svgCount < 1) throw new Error(`${tc.label}: 2D Plan SVG did not render`);

      // Check 3D Studio renders cleanly inside Pascal 3D iframe
      await page.locator('button[data-testid="tab-3d-studio"]').click();
      const iframeLoc = page.locator('iframe[title="Pascal 3D Studio"]');
      await iframeLoc.waitFor({ state: 'visible', timeout: 12_000 });
      const iframeBox = await iframeLoc.boundingBox();
      if (!iframeBox || iframeBox.height < 400) {
        throw new Error(`${tc.label}: 3D Studio iframe height invalid (${iframeBox?.height})`);
      }
      await page.frameLocator('iframe[title="Pascal 3D Studio"]').locator('canvas').first().waitFor({ state: 'visible', timeout: 12_000 });
      console.log(`  [PASS] ${tc.label}: ${elapsedMs}ms, ${scoreNum}/100, 2D+3D clean`);
    }

    if (conflictingCoreHits.length > 0) {
      throw new Error(`CONFLICTING_CORE_PLACEMENT observed during live UI run: ${conflictingCoreHits.join(' | ')}`);
    }
    console.log('\n[SUCCESS] STAGE Q VERIFICATION: 5/5 checks PASSED (Modal timer freeze + 4 live UI shapes <20s & >=85/100)');
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error('\n[FAIL] STAGE Q VERIFICATION:', err);
  process.exit(1);
});
