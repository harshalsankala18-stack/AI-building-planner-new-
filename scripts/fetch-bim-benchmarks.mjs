import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const OUT_DIR = join(ROOT, '.cache', 'bim-benchmarks');
mkdirSync(OUT_DIR, { recursive: true });

async function fetchJson(url) {
  const res = await fetch(url, {
    headers: {
      'user-agent': 'vanto-openbim-benchmark-fetcher',
      accept: 'application/vnd.github+json',
    },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} for ${url}`);
  }
  return res.json();
}

async function downloadBinary(rawUrl, mediaUrl, destPath) {
  if (existsSync(destPath) && statSync(destPath).size > 500) {
    console.log(`[skip] already cached: ${destPath}`);
    return destPath;
  }
  const fetchUrl = async url => {
    const res = await fetch(url, {
      headers: { 'user-agent': 'vanto-openbim-benchmark-fetcher' },
    });
    if (!res.ok) {
      throw new Error(`Download failed HTTP ${res.status} for ${url}`);
    }
    return Buffer.from(await res.arrayBuffer());
  };
  let buf = await fetchUrl(rawUrl);
  const head = buf.subarray(0, 128).toString('utf8');
  if (head.includes('git-lfs.github.com/spec/v1')) {
    buf = await fetchUrl(mediaUrl);
  }
  if (!buf.subarray(0, 64).toString('utf8').includes('ISO-10303-21')) {
    throw new Error(`Downloaded ${destPath} is not valid ISO-10303-21 STEP (${buf.length} bytes)`);
  }
  writeFileSync(destPath, buf);
  console.log(`[ok] saved ${(buf.length / 1024).toFixed(1)} KB -> ${destPath}`);
  return destPath;
}

async function listTree(owner, repo, branch = 'main') {
  const meta = await fetchJson(`https://api.github.com/repos/${owner}/${repo}`);
  const ref = meta.default_branch || branch;
  const tree = await fetchJson(`https://api.github.com/repos/${owner}/${repo}/git/trees/${encodeURIComponent(ref)}?recursive=1`);
  return { ref, entries: tree.tree || [] };
}

async function main() {
  const downloaded = [];

  // 1. NIBS Duplex Apartment (buildingSMART Community-Sample-Test-Files, CC BY 4.0)
  const sampleTree = await listTree('buildingsmart-community', 'Community-Sample-Test-Files');
  const duplexCandidates = sampleTree.entries.filter(
    e =>
      e.type === 'blob' &&
      /duplex/i.test(e.path) &&
      /\.ifc$/i.test(e.path) &&
      !/fm_handover/i.test(e.path),
  );
  // Pick architectural Duplex_A and MEP Duplex_MEP or Electrical/Rooms file (keep <= 20MB per file)
  const archDuplex =
    duplexCandidates.find(e => /duplex_a/i.test(e.path) && (e.size || 0) < 25_000_000) ||
    duplexCandidates[0];
  const mepDuplex =
    duplexCandidates.find(e => /duplex_mep|duplex_plumb|duplex_elect|duplex_m_/i.test(e.path) && (e.size || 0) < 25_000_000) ||
    duplexCandidates.find(e => e.path !== archDuplex?.path && (e.size || 0) < 25_000_000);

  for (const [label, entry] of [
    ['nibs-duplex-arch.ifc', archDuplex],
    ['nibs-duplex-mep.ifc', mepDuplex],
  ]) {
    if (!entry) continue;
    const encodedPath = entry.path.split('/').map(encodeURIComponent).join('/');
    const rawUrl = `https://raw.githubusercontent.com/buildingsmart-community/Community-Sample-Test-Files/${encodeURIComponent(sampleTree.ref)}/${encodedPath}`;
    const mediaUrl = `https://media.githubusercontent.com/media/buildingsmart-community/Community-Sample-Test-Files/${encodeURIComponent(sampleTree.ref)}/${encodedPath}`;
    const dest = join(OUT_DIR, label);
    await downloadBinary(rawUrl, mediaUrl, dest);
    downloaded.push({ label, repoPath: entry.path, size: entry.size, localPath: dest });
  }

  // 2. buildingSMART Official Certification-datasets Simple-Scene (IFC4 & IFC4X3_ADD2)
  const certTree = await listTree('buildingSMART', 'Certification-datasets');
  const simpleCandidates = certTree.entries.filter(
    e => e.type === 'blob' && /simple[-_ ]?scene/i.test(e.path) && /\.ifc$/i.test(e.path),
  );
  const simpleIfc4 =
    simpleCandidates.find(e => /4\.0|ifc\s*4\b/i.test(e.path) && !/4\.3|4x3/i.test(e.path)) ||
    simpleCandidates[0];
  const simpleIfc4x3 = simpleCandidates.find(e => /4\.3|4x3/i.test(e.path));

  for (const [label, entry] of [
    ['bsi-simple-scene-ifc4.ifc', simpleIfc4],
    ['bsi-simple-scene-ifc4x3.ifc', simpleIfc4x3],
  ]) {
    if (!entry) continue;
    const encodedPath = entry.path.split('/').map(encodeURIComponent).join('/');
    const rawUrl = `https://raw.githubusercontent.com/buildingSMART/Certification-datasets/${encodeURIComponent(certTree.ref)}/${encodedPath}`;
    const mediaUrl = `https://media.githubusercontent.com/media/buildingSMART/Certification-datasets/${encodeURIComponent(certTree.ref)}/${encodedPath}`;
    const dest = join(OUT_DIR, label);
    await downloadBinary(rawUrl, mediaUrl, dest);
    downloaded.push({ label, repoPath: entry.path, size: entry.size, localPath: dest });
  }

  writeFileSync(join(OUT_DIR, 'manifest.json'), JSON.stringify({ fetchedAt: new Date().toISOString(), downloaded }, null, 2));
  console.log(`\nFetched ${downloaded.length} official OpenBIM benchmarks into ${OUT_DIR}`);
  for (const d of downloaded) {
    console.log(` - ${d.label}: ${d.repoPath}`);
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
