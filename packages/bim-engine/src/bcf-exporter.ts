import type { BimClashItem } from './types.js';

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i]!;
    for (let j = 0; j < 8; j++) {
      const mask = -(crc & 1);
      crc = (crc >>> 1) ^ (0xedb88320 & mask);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function pseudoUuid(seed: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < seed.length; i++) {
    const ch = seed.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ ch, 0x85ebca6b) >>> 0;
  }
  const hex1 = h1.toString(16).padStart(8, '0');
  const hex2 = h2.toString(16).padStart(8, '0');
  return `${hex1}-${hex2.slice(0, 4)}-4${hex2.slice(5, 8)}-a${hex1.slice(1, 4)}-${hex1}${hex2.slice(0, 4)}`;
}

interface ZipEntryInput {
  name: string;
  data: Uint8Array;
}

/** Build a valid uncompressed (STORE) PKZIP archive matching BCF 2.1 `.bcfzip` specification. */
function buildZipStore(entries: readonly ZipEntryInput[]): Buffer {
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = Buffer.from(entry.name, 'utf8');
    const crc = crc32(entry.data);
    const size = entry.data.length;

    const localHeader = Buffer.alloc(30 + nameBytes.length);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(0, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0x5421, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(size, 18);
    localHeader.writeUInt32LE(size, 22);
    localHeader.writeUInt16LE(nameBytes.length, 26);
    localHeader.writeUInt16LE(0, 28);
    nameBytes.copy(localHeader, 30);

    localParts.push(localHeader, entry.data);

    const central = Buffer.alloc(46 + nameBytes.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0x5421, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(size, 20);
    central.writeUInt32LE(size, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    nameBytes.copy(central, 46);

    centralParts.push(central);
    offset += localHeader.length + entry.data.length;
  }

  const centralSize = centralParts.reduce((acc, b) => acc + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

/**
 * Generates an OpenBIM BCF 2.1 `.bcfzip` collaboration archive compatible with BIMcollab,
 * Trimble Connect, Solibri, BlenderBIM/Bonsai, and Navisworks.
 */
export function exportClashesToBcfZip(
  clashes: readonly BimClashItem[],
  projectName = 'Architectural & MEP Federated Coordination Model',
  creationDate = new Date().toISOString(),
): Buffer {
  const entries: ZipEntryInput[] = [];

  const versionXml =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<Version VersionId="2.1" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">\n` +
    `  <DetailedVersion>2.1</DetailedVersion>\n` +
    `</Version>\n`;
  entries.push({ name: 'bcf.version', data: Buffer.from(versionXml, 'utf8') });

  const projectXml =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<ProjectExtension>\n` +
    `  <Project ProjectId="${escapeXml(pseudoUuid(projectName))}">\n` +
    `    <Name>${escapeXml(projectName)}</Name>\n` +
    `  </Project>\n` +
    `  <ExtensionSchema>extensions.xsd</ExtensionSchema>\n` +
    `</ProjectExtension>\n`;
  entries.push({ name: 'project.bcfp', data: Buffer.from(projectXml, 'utf8') });

  const items: readonly BimClashItem[] =
    clashes.length > 0
      ? clashes
      : [
          {
            id: 'CLASH-000',
            code: 'CL-000',
            severity: 'CLEARANCE',
            phase: 'CORE_AND_SHELL',
            pairKind: 'PIPE_VS_PIPE',
            storyIndex: 0,
            storyName: 'All Stories',
            runKey: 'Coordinated Network',
            levelGridKey: 'All Stories',
            zoneKey: 'Building-wide',
            elementAId: 'MEP-COORD-OK',
            elementAName: 'Coordinated MEP Network',
            elementADiscipline: 'PLUMBING',
            elementBId: 'STRUCT-FRAME-OK',
            elementBName: 'Structural Frame',
            elementBDiscipline: 'STRUCT',
            overlapMm: [0, 0, 0],
            centerMm: [0, 0, 2700],
            clearanceMm: 50,
            requiredClearanceMm: 35,
            description: 'Zero hard clashes detected — all MEP runs coordinated clear of beams and cores.',
            suggestedFix: 'No action required; ready for GFC issue.',
            resolved: true,
          },
        ];

  for (const clash of items) {
    const topicGuid = pseudoUuid(`${clash.id}_${clash.code}_${clash.elementAId}_${clash.elementBId}`);
    const viewpointGuid = pseudoUuid(`vp_${topicGuid}`);
    const status = clash.resolved ? 'Closed' : clash.severity === 'HARD' ? 'Open' : 'Active';

    const cx = (clash.centerMm[0] / 1000).toFixed(3);
    const cy = (clash.centerMm[1] / 1000).toFixed(3);
    const cz = (clash.centerMm[2] / 1000).toFixed(3);
    const camX = ((clash.centerMm[0] - 2800) / 1000).toFixed(3);
    const camY = ((clash.centerMm[1] - 2800) / 1000).toFixed(3);
    const camZ = ((clash.centerMm[2] + 1600) / 1000).toFixed(3);

    const markupXml =
      `<?xml version="1.0" encoding="UTF-8"?>\n` +
      `<Markup>\n` +
      `  <Header>\n` +
      `    <File IfcProject="IFC4_FEDERATED_BIM" IsExternal="false">\n` +
      `      <Filename>federated-model.ifc</Filename>\n` +
      `      <Date>${escapeXml(creationDate)}</Date>\n` +
      `    </File>\n` +
      `  </Header>\n` +
      `  <Topic Guid="${topicGuid}" TopicType="${clash.severity === 'HARD' ? 'Clash' : 'Issue'}" TopicStatus="${status}">\n` +
      `    <ReferenceLink>${escapeXml(clash.code)}</ReferenceLink>\n` +
      `    <Title>${escapeXml(`${clash.code}: ${clash.elementAName} vs ${clash.elementBName}`)}</Title>\n` +
      `    <Priority>${clash.severity === 'HARD' ? 'High' : 'Normal'}</Priority>\n` +
      `    <CreationDate>${escapeXml(creationDate)}</CreationDate>\n` +
      `    <CreationAuthor>bim-coordinator@studio.local</CreationAuthor>\n` +
      `    <AssignedTo>${escapeXml(clash.elementADiscipline)} Lead</AssignedTo>\n` +
      `    <Description>${escapeXml(`${clash.description} Suggested Fix: ${clash.suggestedFix}`)}</Description>\n` +
      `    <Labels>\n` +
      `      <Label>${escapeXml(clash.pairKind)}</Label>\n` +
      `      <Label>${escapeXml(clash.storyName)}</Label>\n` +
      `    </Labels>\n` +
      `  </Topic>\n` +
      `  <Viewpoints Guid="${viewpointGuid}">\n` +
      `    <Viewpoint>viewpoint.bcfv</Viewpoint>\n` +
      `  </Viewpoints>\n` +
      `</Markup>\n`;

    const viewpointXml =
      `<?xml version="1.0" encoding="UTF-8"?>\n` +
      `<VisualizationInfo Guid="${viewpointGuid}">\n` +
      `  <Components>\n` +
      `    <Selection>\n` +
      `      <Component AuthoringToolId="${escapeXml(clash.elementAId)}" />\n` +
      `      <Component AuthoringToolId="${escapeXml(clash.elementBId)}" />\n` +
      `    </Selection>\n` +
      `  </Components>\n` +
      `  <PerspectiveCamera>\n` +
      `    <CameraViewPoint><X>${camX}</X><Y>${camY}</Y><Z>${camZ}</Z></CameraViewPoint>\n` +
      `    <CameraDirection><X>0.65</X><Y>0.65</Y><Z>-0.38</Z></CameraDirection>\n` +
      `    <CameraUpVector><X>0</X><Y>0</Y><Z>1</Z></CameraUpVector>\n` +
      `    <FieldOfView>60</FieldOfView>\n` +
      `  </PerspectiveCamera>\n` +
      `  <Lines>\n` +
      `    <Line>\n` +
      `      <StartPoint><X>${cx}</X><Y>${cy}</Y><Z>${cz}</Z></StartPoint>\n` +
      `      <EndPoint><X>${cx}</X><Y>${cy}</Y><Z>${((clash.centerMm[2] + 900) / 1000).toFixed(3)}</Z></EndPoint>\n` +
      `    </Line>\n` +
      `  </Lines>\n` +
      `</VisualizationInfo>\n`;

    entries.push({ name: `${topicGuid}/markup.bcf`, data: Buffer.from(markupXml, 'utf8') });
    entries.push({ name: `${topicGuid}/viewpoint.bcfv`, data: Buffer.from(viewpointXml, 'utf8') });
  }

  return buildZipStore(entries);
}
