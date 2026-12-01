/** Read ASCII group pairs without constructing an in-memory model of an uploaded drawing. */
export function inspectDxf(text: string) {
  const invalid = () => {
    throw new Error(
      'Expected an ASCII DXF with complete HEADER and ENTITIES sections and a final EOF.',
    );
  };
  if (!text || text.includes('\0')) return invalid();
  const lines = /([^\r\n]*)(?:\r\n|\n|\r|$)/gy;
  const next = () => {
    if (lines.lastIndex >= text.length) return undefined;
    return lines.exec(text)?.[1]?.trim();
  };
  let section = '',
    table = '',
    record = '',
    completed = false;
  let entityCount = 0;
  const sections = new Set<string>(),
    layers = new Set<string>();
  while (lines.lastIndex < text.length) {
    const code = next();
    if (!code && completed && !text.slice(lines.lastIndex).trim()) break;
    if (!code || !/^\d{1,4}$/.test(code) || completed) return invalid();
    const value = next();
    if (value === undefined) return invalid();
    if (Number(code) === 0) {
      record = value;
      if (record === 'SECTION') {
        if (section || next() !== '2') return invalid();
        section = next() ?? '';
        if (!section || sections.has(section)) return invalid();
        sections.add(section);
      } else if (record === 'ENDSEC') {
        if (!section || table) return invalid();
        section = '';
      } else if (record === 'EOF') {
        if (section) return invalid();
        completed = true;
      } else if (!section) return invalid();
      else if (record === 'TABLE' && section === 'TABLES') {
        if (table || next() !== '2') return invalid();
        table = next() ?? '';
        if (!table) return invalid();
      } else if (record === 'ENDTAB') {
        if (!table) return invalid();
        table = '';
      } else if (
        section === 'ENTITIES' &&
        !['VERTEX', 'SEQEND', 'ATTRIB'].includes(record)
      )
        entityCount++;
    } else if (Number(code) === 2 && table === 'LAYER' && record === 'LAYER') {
      layers.add(value);
    }
  }
  if (!completed || !sections.has('HEADER') || !sections.has('ENTITIES'))
    return invalid();
  return { entityCount, layerCount: layers.size, layerNames: [...layers] };
}
