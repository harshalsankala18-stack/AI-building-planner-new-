import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const { chromium } = createRequire(import.meta.url)(
  "../packages/frontend/node_modules/playwright",
);
const baseURL = process.env.R15_BASE_URL ?? "http://localhost:3000";
const output = new URL(
  "../docs/screenshots/stage-r1-5-verified/",
  import.meta.url,
);
await mkdir(output, { recursive: true });
const browser = await chromium.launch({
  args: [
    "--enable-webgl",
    "--ignore-gpu-blocklist",
    "--use-gl=angle",
    process.platform === "win32" ? "--use-angle=d3d11" : "--use-angle=gl",
    "--force-high-performance-gpu",
  ],
});
try {
  const context = await browser.newContext({
    baseURL,
    viewport: { width: 1920, height: 1080 },
  });
  const external = [],
    errors = [];
  await context.route(/^https?:/, (route) => {
    const url = new URL(route.request().url());
    if (url.origin === new URL(baseURL).origin) return route.continue();
    external.push(url.origin);
    return route.abort();
  });
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  const test = (id) => page.getByTestId(id);
  const shot = (name) =>
    page.screenshot({ path: fileURLToPath(new URL(name, output)) });
  const next = (step) =>
    page
      .getByRole("button", {
        name: new RegExp("Continue to Step " + step, "i"),
      })
      .click();
  async function wizard(shape, w, d) {
    await page.evaluate(() =>
      localStorage.removeItem("argon_studio_store_wizard_v1"),
    );
    await page.goto("/projects/new");
    await test("shape-option-" + shape).click();
    const numbers = page.locator("input[type=number]");
    await numbers.nth(0).fill(String(w));
    await numbers.nth(1).fill(String(d));
  }
  await page.goto("/login");
  await page
    .getByRole("button", { name: "Use Demo Credentials & Sign In" })
    .click();
  await page.waitForURL("**/projects");
  const headers = await page.evaluate(() => ({
    Authorization:
      "Bearer " + JSON.parse(localStorage.getItem("argon_auth_session")).token,
  }));
  await wizard("y_shape_triwing", 20, 18);
  const panel = test("intake-feasibility-panel");
  assert.match(await panel.innerText(), /MINIMUM_SHAPE_SPAN/);
  assert.match(await panel.innerText(), /shortfall/i);
  await panel.scrollIntoViewIfNeeded();
  await shot("01-intake-feasibility-error-and-shape-preview.png");
  await test("feasibility-fix-btn-expand-plot").click();
  assert.match(await panel.innerText(), /Plot fits the program/);
  console.log(
    "Feasibility panel blocked the undersized Y and accepted the suggested plot.",
  );
  const results = [];
  for (const [shape, w, d, count, planShot, modelShot] of [
    [
      "y_shape_triwing",
      46,
      40,
      3,
      "02-2d-true-y-shape-3-wings-open-wedges.png",
      "05-3d-building-y-shape-watertight-50fps.png",
    ],
    [
      "triangle_wedge",
      46,
      40,
      4,
      "03-2d-true-triangle-edge-wings-central-atrium.png",
      "06-3d-building-triangle-watertight-50fps.png",
    ],
    ["rectangular", 45, 64, 4, "04-2d-mega-plot-human-scale-rooms.png"],
  ]) {
    await wizard(shape, w, d);
    await next("02");
    await test("wizard-floor-count-input").fill("2");
    const dining = test("toggle-include-dining");
    if (await dining.isChecked()) await dining.uncheck();
    await next("03");
    await page
      .getByRole("button", { name: new RegExp(count + " Units/Floor") })
      .click();
    for (const [label, target] of [
      ["1 BHK Suite", 0],
      ["3 BHK Luxury", 0],
      ["4 BHK Grand", 0],
      ["2 BHK Regular", count],
    ]) {
      const row = page.getByText(label, { exact: true }).locator("../../..");
      const buttons = row.getByRole("button");
      if (target === 0) {
        while (await buttons.first().isEnabled()) await buttons.first().click();
      } else {
        while (await buttons.last().isEnabled()) await buttons.last().click();
      }
    }
    await next("04");
    const response = context.waitForEvent("response", {
      predicate: (r) =>
        r.request().method() === "POST" &&
        /\/projects\/generate(?:\?|$)/.test(new URL(r.url()).pathname),
      timeout: 150000,
    });
    await page
      .getByRole("button", { name: /Generate Architectural Project/i })
      .click();
    const r = await response;
    if (r.status() !== 200) {
      const body = await r.json().catch(() => ({}));
      throw new Error(
        shape +
          " generation returned " +
          r.status() +
          " " +
          JSON.stringify(body.error),
      );
    }
    await test("tab-2d-plan").waitFor({ timeout: 150000 });
    const projectId = new URL(page.url()).pathname.split("/").pop();
    const canonical = await page.request.get(
      "/api/projects/" + encodeURIComponent(projectId) + "/canonical",
      { headers },
    );
    assert.equal(canonical.status(), 200);
    const { building } = await canonical.json();
    const f = building.floors.find((f) => f.floorUse === "RESIDENTIAL");
    assert.equal(f.buildingShape, shape);
    assert.equal(f.apartmentUnits.length, count);
    const spaceStrategy = building.metadata.spaceStrategy;
    if (!spaceStrategy.aiGuided) {
      assert.equal(spaceStrategy.aiFallback ?? spaceStrategy.aiFallbackReason, "quota_exhausted");
      console.log("aiFallback: quota_exhausted; checking deterministic geometry and rendering.");
    }
    assert.ok(spaceStrategy.aiGuided || spaceStrategy.aiFallback === "quota_exhausted" || spaceStrategy.aiFallbackReason === "quota_exhausted");
    if (spaceStrategy.aiGuided) assert.equal(spaceStrategy.model, "gemini-4-hydrogen");
    assert.equal(building.complianceRating.redConflictCount, 0);
    assert.ok(building.qualityScore.totalScore >= 88);
    const audit = building.metadata.spaceStrategy.audit;
    assert.ok(
      audit &&
        audit.maxLivingRoomSqm <= 48 &&
        audit.maxLivingAspectRatio <= 2.2,
    );
    assert.equal(audit.overlappingEntryBadges, 0);
    assert.equal(audit.floatingWindowTagCount, 0);
    assert.equal(audit.windowsOutsideHostWall, 0);
    assert.equal(audit.doorsOutsideHostWall, 0);
    if (shape === "triangle_wedge")
      assert.ok(
        f.rooms.some((r) => r.openToSky && r.id.endsWith("triangle-atrium")),
      );
    if (shape === "y_shape_triwing")
      assert.equal(
        f.rooms.filter((r) => r.name.startsWith("Fire Stair")).length,
        3,
      );
    await test("floor-pill-" + f.id).click();
    await page.locator("svg.floor-plan:visible").first().waitFor();
    await shot(planShot);
    const metrics = {
      shape,
      ...audit,
      latencyMs: building.metadata.spaceStrategy.latencyMs,
      repairPasses: building.metadata.spaceStrategy.repairPasses,
    };
    if (modelShot) {
      await test("tab-3d-building").click();
      await test("building-3d-canvas").waitFor();
      await page.waitForFunction(
        () => window.__STAGE_V2_BUILDING_METRICS__?.frameSamples >= 120,
        null,
        { timeout: 135000 },
      );
      const measured = await page.evaluate(() => {
        const m = window.__STAGE_V2_BUILDING_METRICS__;
        return {
          medianFps: m.medianFps,
          frameSamples: m.frameSamples,
          gpuDrawCalls: m.gpuDrawCalls,
          facade: m.inspectFacade(),
        };
      });
      Object.assign(metrics, measured);
      console.log(JSON.stringify(metrics));
      assert.ok(measured.facade.probes > 0);
      assert.equal(measured.facade.missed, 0);
      assert.ok(measured.medianFps >= 50);
      await shot(modelShot);
    }
    results.push(metrics);
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  console.log(
    JSON.stringify({
      results,
      externalRequests: external.length,
      pageErrors: errors.length,
    }),
  );
} finally {
  await browser.close();
}
