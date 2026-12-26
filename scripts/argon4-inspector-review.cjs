const { chromium } = require('../packages/frontend/node_modules/playwright');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const [origin, dir] = process.argv.slice(2);
assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
const choice = JSON.parse(fs.readFileSync(path.join(dir, 'curved_arc-3.json')));
(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.on('pageerror', (e) => console.log('error', e.message.slice(0, 180)));
    await page.goto(origin + '/projects/new');
    await page
      .getByText(/Use Demo Credentials/)
      .first()
      .click();
    await page.waitForTimeout(2000);
    const base = origin + '/api/projects/' + choice.building.projectId + '/canonical';
    const latest = async () => {
      const res = await page.request.get(base);
      assert.equal(res.status(), 200);
      return res.json();
    };
    assert.equal((await latest()).geometryHash, choice.hash);
    await page.goto(origin + '/studio?project=' + choice.building.projectId + '&tab=2d-plan');
    await page
      .getByText(/Find a room ·/)
      .first()
      .click();
    const q = page.getByRole('searchbox', { name: 'Filter rooms' });
    await q.fill('Flat 101');
    await page.screenshot({ path: path.join(dir, 'inspector.png') });
    const lock = page.getByRole('button', { name: /^Lock all .* rooms in Flat 101/ });
    await lock.click();
    const unlock = page.getByRole('button', { name: /^Unlock all .* rooms in Flat 101/ });
    await unlock.waitFor();
    console.log('lock applied', await unlock.textContent());
    await unlock.click();
    await lock.waitFor();
    await q.fill('Flat 101 Master Bedroom');
    const room = page
      .locator('button[aria-pressed]')
      .filter({ hasText: /Flat 101 Master Bedroom/ })
      .first();
    await room.click();
    assert.equal(await room.getAttribute('aria-pressed'), 'true');
    await page.screenshot({ path: path.join(dir, 'inspector-selected.png') });
    const saved = await latest();
    assert.equal(saved.geometryHash, choice.hash);
    assert.equal(saved.revision, 1);
    console.log('unlocked, room selected, revision preserved');
  } catch (error) {
    console.error(String(error).slice(0, 440));
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
})();
