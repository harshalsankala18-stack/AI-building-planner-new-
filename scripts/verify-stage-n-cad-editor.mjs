import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtemp, mkdir, copyFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("../packages/frontend/node_modules/playwright");
const baseURL = process.env.STAGE_N_BASE_URL || "http://localhost:3000";
const shots = fileURLToPath(
  new URL("../docs/screenshots/stage-n-verified/", import.meta.url),
);
const staging = await mkdtemp(path.join(tmpdir(), "stage-n-shots-"));
const names = [
  "01-cad-editor-tab-autocad-ui.png",
  "02-cad-editor-layers-mep-structural.png",
  "03-cad-editor-after-live-edit-saved.png",
  "04-cad-editor-curved-building-dxf.png",
];
const browser = await chromium.launch({
  channel: "chromium",
  args: [
    "--enable-gpu",
    "--enable-unsafe-webgpu",
    "--use-gl=angle",
    ...(process.platform === "win32" ? ["--use-angle=d3d11"] : []),
  ],
});
const context = await browser.newContext({
  baseURL,
  viewport: { width: 1920, height: 1080 },
  acceptDownloads: true,
});
const page = await context.newPage();
page.setDefaultTimeout(35000);
const errors = [],
  external = [],
  loaded = [];
const studio = page.frameLocator('iframe[title="CAD Studio"]');
const expected = [
  "0",
  "A-WALL-EXT",
  "A-WALL-INT",
  "A-DOOR",
  "A-GLAZ",
  "A-FURN",
  "A-AREA-IDEN",
  "A-ANNO-DIMS",
  "S-GRID",
  "S-COLS",
  "S-BEAM",
  "E-LITE-POWR",
  "P-PLUMBING",
  "F-SAFETY",
];
await context.route(/^https?:/, (route) => {
  if (new URL(route.request().url()).origin === new URL(baseURL).origin)
    return route.continue();
  external.push(route.request().url());
  return route.abort();
});
page.on("console", (m) => {
  if (m.type() === "error") errors.push(m.text());
});
page.on("pageerror", (e) => errors.push(e.message));
page.on("response", (r) => {
  if (r.status() >= 400) errors.push(r.status() + " " + r.url());
});
await page.exposeFunction("recordCadMessage", (m) => {
  if (m.type === "CAD_LOADED") loaded.push(m);
  if (m.type === "CAD_ERROR") errors.push(m.message);
});
await page.addInitScript(() =>
  window.addEventListener("message", (e) => {
    if (
      e.origin === location.origin &&
      e.source ===
        document.querySelector('iframe[title="CAD Studio"]')?.contentWindow &&
      ["CAD_LOADED", "CAD_ERROR"].includes(e.data?.type)
    )
      window.recordCadMessage(e.data);
  }),
);
const screenshot = (i) =>
  page.screenshot({
    path: path.join(staging, names[i]),
    animations: "disabled",
  });
async function waitFloor(floorId, after) {
  await page.waitForFunction(
    () => !document.querySelector("[data-testid=cad-save-btn]")?.disabled,
  );
  await studio.getByPlaceholder("Type command").waitFor();
  const deadline = Date.now() + 35000;
  while (
    !loaded.slice(after).some((e) => e.floorId === floorId) &&
    Date.now() < deadline
  )
    await new Promise((r) => setTimeout(r, 100));
  const m = loaded.slice(after).find((e) => e.floorId === floorId);
  assert.ok(m, "drawing opened: " + floorId + "; " + errors.join(", "));
  return m;
}
async function generate(shape, width, depth, headers) {
  const data = {
    projectId: "stage-n-" + shape + "-" + Date.now(),
    buildingShape: shape,
    plotWidthMm: width,
    plotDepthMm: depth,
    roadWidthMm: 12000,
    roadAccessSides: ["north"],
    lotAllotmentMode: "STATUTORY_SETBACK_100_PERCENT",
    jurisdiction: "pune_pmc",
    verticalStackType: "STILT_PLUS_N",
    numTypicalFloors: 3,
    flatsPerFloor: 4,
    units: Array.from({ length: 4 }, (_, i) => ({
      unitIndex: i + 1,
      bhkType: "2BHK",
      hasUtilityBalcony: true,
    })),
    setbacksMm: { front: 3000, rear: 2000, left: 2000, right: 2000 },
  };
  const gen = await page.request.post("/api/projects/generate", {
    data,
    headers,
    timeout: 180000,
  });
  assert.equal(gen.status(), 200);
  const { building } = await gen.json();
  const floor = building.floors.find((f) => f.apartmentUnits?.length);
  assert.ok(
    (
      await page.request.put(
        "/api/projects/" + building.projectId + "/canonical",
        { data: { building }, headers },
      )
    ).ok(),
  );
  return { id: building.projectId, floor: floor.id };
}
async function openProject(project, source, reload = false) {
  if (reload) await page.reload();
  else await page.goto("/projects/" + project.id);
  assert.equal(await page.locator('iframe[title="CAD Studio"]').count(), 0);
  await page.getByTestId("tab-2d-plan").click();
  await page.getByTestId("floor-pill-" + project.floor).click();
  const start = loaded.length;
  const [iframe, document] = await Promise.all([
    page.waitForResponse((r) => new URL(r.url()).pathname === "/cad-studio/"),
    page.waitForResponse(
      (r) =>
        r.request().method() === "GET" &&
        r.url().endsWith("/cad-dxf/" + project.floor),
    ),
    page.getByTestId("tab-cad-editor").click(),
  ]);
  assert.equal(iframe.status(), 200);
  const doc = await document.json();
  assert.equal(doc.source, source);
  const m = await waitFloor(project.floor, start);
  assert.deepEqual([...m.layerNames].sort(), [...expected].sort());
  assert.equal(m.entityCount, doc.entityCount);
  assert.ok(m.entityCount >= 150);
  return { doc, m };
}
try {
  await page.goto("/login");
  await page
    .getByRole("button", { name: "Use Demo Credentials & Sign In" })
    .click();
  await page.waitForURL("**/projects");
  const headers = {
    Authorization:
      "Bearer " +
      (await page.evaluate(
        () => JSON.parse(localStorage.getItem("argon_auth_session")).token,
      )),
  };
  const tower = await generate("h_shape", 40000, 32000, headers);
  const { doc, m } = await openProject(tower, "generated-from-2d");
  await studio.getByText("Current layer:", { exact: false }).first().waitFor();
  await studio.getByText("Draw", { exact: true }).first().waitFor();
  await studio.getByText("Properties", { exact: true }).first().waitFor();
  assert.ok(
    (await studio.locator(".ml-osnap-setting-button").count()) > 0,
    "OSNAP controls",
  );
  for (const viewport of [
    { width: 1366, height: 768 },
    { width: 1920, height: 1080 },
  ]) {
    await page.setViewportSize(viewport);
    const layout = await page
      .getByTestId("cad-context-bar")
      .evaluate((bar) => ({
        height: bar.getBoundingClientRect().height,
        overflow: bar.scrollWidth - bar.clientWidth,
        pageOverflow: document.documentElement.scrollWidth - innerWidth,
      }));
    assert.deepEqual(layout, { height: 40, overflow: 0, pageOverflow: 0 });
  }
  const canvas = studio.locator(".ml-cad-container > canvas").first();
  await canvas.waitFor();
  const bytes = (await canvas.screenshot()).length;
  assert.ok(bytes > 102400, "CAD canvas PNG bytes " + bytes);
  await screenshot(0);
  for (const l of ["S-BEAM", "S-GRID", "E-LITE-POWR", "P-PLUMBING"]) {
    const row = studio
      .getByRole("row")
      .filter({ has: studio.getByText(l, { exact: true }) });
    const toggle = row.getByRole("button", { name: "On", exact: true });
    assert.equal(await toggle.locator(".is-off").count(), 1);
    await toggle.click();
    await toggle.locator(".is-on").waitFor();
  }
  await screenshot(1);
  await page.evaluate(() =>
    document
      .querySelector('iframe[title="CAD Studio"]')
      .contentWindow.postMessage(
        { type: "RUN_COMMAND", command: "CIRCLE\n18000,-13000\n850" },
        location.origin,
      ),
  );
  const afterEdit = await page.waitForFunction(() =>
    document
      .querySelector("[data-testid=cad-save-btn]")
      ?.innerText.includes("*"),
  );
  await afterEdit.dispose();
  const endpoint = "/api/projects/" + tower.id + "/cad-dxf/" + tower.floor;
  const [saved] = await Promise.all([
    page.waitForResponse(
      (r) => r.url().endsWith(endpoint) && r.request().method() === "PUT",
    ),
    page.getByTestId("cad-save-btn").click(),
  ]);
  assert.equal(saved.status(), 200);
  const info = await saved.json();
  assert.equal(info.entityCount, doc.entityCount + 1);
  await page.getByText("CAD edits saved", { exact: true }).waitFor();
  await screenshot(2);
  const savedBody = await (
    await page.request.get(endpoint, { headers })
  ).json();
  assert.equal(savedBody.source, "saved-cad");
  assert.match(savedBody.dxfText, /SECTION[\s\S]*ENTITIES[\s\S]*EOF\s*$/);
  const original = await page
    .locator('iframe[title="CAD Studio"]')
    .elementHandle();
  await page.getByTestId("tab-2d-plan").click();
  await page
    .locator(
      '[data-testid="cad-canvas-host"] svg.floor-plan [data-entity-type="wall"]',
    )
    .first()
    .waitFor({ state: "visible" });
  await page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      ),
  );
  const elapsed = await page.evaluate(async () => {
    const start = performance.now();
    document.querySelector("[data-testid=tab-cad-editor]").click();
    await new Promise((r) =>
      requestAnimationFrame(() => requestAnimationFrame(r)),
    );
    return performance.now() - start;
  });
  assert.ok(
    await original.evaluate(
      (f) =>
        f === document.querySelector('iframe[title="CAD Studio"]') &&
        f.getBoundingClientRect().height > 0,
    ),
  );
  assert.ok(elapsed < 300);
  // A valid cached tower reopens even when the canonical recovery endpoint is offline.
  const canonicalPath = "/api/projects/" + tower.id + "/canonical";
  let canonicalReloadRequests = 0;
  await page.route("**" + canonicalPath, route => {
    canonicalReloadRequests++;
    return route.abort();
  });
  const persisted = await openProject(tower, "saved-cad", true);
  assert.equal(canonicalReloadRequests, 0, "tower must reopen from IndexedDB");
  await page.unroute("**" + canonicalPath);
  assert.equal(persisted.m.entityCount, info.entityCount);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByTestId("cad-download-dxf-btn").click(),
  ]);
  assert.ok(download.suggestedFilename().endsWith(".dxf"));
  const file = await readFile(await download.path());
  assert.ok(file.length > 10240);
  assert.match(file.toString(), /SECTION[\s\S]*ENTITIES[\s\S]*EOF\s*$/);
  const start = loaded.length;
  const [reset, fresh] = await Promise.all([
    page.waitForResponse(
      (r) => r.url().endsWith(endpoint) && r.request().method() === "DELETE",
    ),
    page.waitForResponse((r) => r.url().endsWith(endpoint + "?fresh=true")),
    page.getByTestId("cad-reset-from-2d-btn").click(),
  ]);
  assert.equal(reset.status(), 200);
  assert.equal((await fresh.json()).source, "generated-from-2d");
  assert.equal(
    (await waitFloor(tower.floor, start)).entityCount,
    m.entityCount,
  );
  const curved = await generate("curved_arc", 50000, 55000, headers);
  const arc = await openProject(curved, "generated-from-2d");
  const { DxfReader } = await import(
    new URL(
      "../packages/interop/node_modules/@node-projects/acad-ts/dist/index.js",
      import.meta.url,
    )
  );
  const drawing = DxfReader.readFromStream(
    new TextEncoder().encode(arc.doc.dxfText),
  );
  const glazingArcs = [...drawing.entities].filter(
    (entity) => entity.objectName === "ARC" && entity.layer.name === "A-GLAZ",
  ).length;
  assert.ok(glazingArcs > 0);
  await screenshot(3);
  const nextFloor = page
    .locator('[data-testid^="cad-floor-"][aria-pressed="false"]')
    .first();
  const floorId = (await nextFloor.getAttribute("data-testid")).slice(
    "cad-floor-".length,
  );
  const switchStart = loaded.length;
  await nextFloor.click();
  await waitFloor(floorId, switchStart);
  await page.getByRole("button", { name: "Light Canvas" }).click();
  await studio.locator(".ml-cad-viewer-container.ml-theme-light").waitFor();
  await page.getByRole("button", { name: "Dark Canvas" }).click();
  await studio.locator(".ml-cad-viewer-container.ml-theme-dark").waitFor();
  assert.deepEqual(external, []);
  assert.deepEqual(errors, []);
  await mkdir(shots, { recursive: true });
  for (const n of names)
    await copyFile(path.join(staging, n), path.join(shots, n));
  console.log(
    JSON.stringify(
      {
        towerEntities: m.entityCount,
        curveEntities: arc.m.entityCount,
        glazingArcs,
        layers: m.layerNames,
        canvasBytes: bytes,
        command: "CIRCLE",
        after: info.entityCount,
        put: saved.status(),
        persisted: "saved-cad",
        canonicalReloadRequests,
        sameIframeDom: true,
        switchMs: elapsed,
        downloadBytes: file.length,
        external: external.length,
        errors: errors.length,
      },
      null,
      2,
    ),
  );
  console.log("Stage N PASS");
} catch (e) {
  console.error(
    "CAD errors",
    errors,
    "external requests",
    external,
    "loaded",
    loaded.map((m) => m.entityCount),
  );
  throw e;
} finally {
  await browser.close();
}
