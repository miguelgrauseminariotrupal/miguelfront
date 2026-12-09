export const escapeXml = value => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
export const attribute = (xml, name) => new RegExp(`\\b${name}="([^"]*)"`).exec(xml)?.[1];
export const columnName = number => { let text = ""; for (let value = number; value; value = Math.floor((value - 1) / 26)) text = String.fromCharCode(65 + (value - 1) % 26) + text; return text; };
export const address = (row, column) => `${columnName(column)}${row}`;

export function cellContent(attributes, value) {
  const clean = attributes.replace(/\s+t="[^"]*"/g, "");
  if (value == null || value === "") return `<c${clean}/>`;
  if (value && typeof value === "object" && "formula" in value) {
    const result = value.result ?? "";
    const type = typeof result === "number" ? "" : ' t="str"';
    return `<c${clean}${type}><f>${escapeXml(value.formula)}</f><v>${escapeXml(result)}</v></c>`;
  }
  if (value && typeof value === "object" && "inline" in value) return `<c${clean} t="inlineStr"><is>${value.inline}</is></c>`;
  if (typeof value === "number") return `<c${clean}><v>${value}</v></c>`;
  return `<c${clean} t="inlineStr"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`;
}

export function replaceCellContents(xml, values) {
  const remaining = new Map(Object.entries(values));
  const result = xml.replace(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g, (whole, attributes) => {
    const ref = attribute(attributes, "r");
    if (!remaining.has(ref)) return whole;
    const value = remaining.get(ref); remaining.delete(ref);
    return cellContent(attributes, value);
  });
  if (remaining.size) throw new Error(`La plantilla no tiene las celdas necesarias: ${[...remaining.keys()].slice(0, 3).join(", ")}.`);
  return result;
}

// Únicamente inserta copias de filas existentes. No modifica columnas ni estilos.
export function extendStudentRows(xml, layout, extra) {
  const mapRow = row => row + (row >= layout.lastData ? extra : 0) + (row >= layout.lastConclusion ? extra : 0);
  const mapReferences = value => value.replace(/(\$?[A-Z]{1,3}\$?)(\d+)/g, (_, column, row) => column + mapRow(Number(row)));
  if (!extra) return { xml, mapRow, mapReferences };
  const rows = new Map([...xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)].map(match => [Number(attribute(match[1], "r")), match[0]]));
  const moveRow = (rowXml, destination) => rowXml.replace(/(<row\b[^>]*\br=")\d+"/, (_, prefix) => `${prefix}${destination}"`).replace(/\br="([A-Z]+)\d+"/g, (_, column) => `r="${column}${destination}"`);
  let result = xml.replace(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g, (whole, attributes) => {
    const row = Number(attribute(attributes, "r"));
    let inserted = "";
    if (row === layout.lastData || row === layout.lastConclusion) {
      const source = row - 1;
      const sample = rows.get(source);
      if (!sample) throw new Error("Falta una fila de referencia en la plantilla.");
      const first = mapRow(row) - extra;
      for (let index = 0; index < extra; index++) inserted += moveRow(sample, first + index);
    }
    return inserted + moveRow(whole, mapRow(row));
  });
  // Desplaza referencias fuera de los datos sin tocar el XML de formato.
  result = result.replace(/\b(ref|sqref|activeCell|topLeftCell)="([^"]*)"/g, (_, key, value) => `${key}="${mapReferences(value)}"`);
  const additions = [];
  for (const match of xml.matchAll(/<mergeCell\s+ref="([^"]+)"\s*\/>/g)) {
    const [, first, firstRow, last = first, lastRow = firstRow] = /^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/.exec(match[1]);
    for (const end of [layout.lastData, layout.lastConclusion]) if (Number(firstRow) === end - 1 && firstRow === lastRow) {
      const start = mapRow(end) - extra;
      for (let index = 0; index < extra; index++) additions.push(`<mergeCell ref="${first}${start + index}:${last}${start + index}"/>`);
    }
  }
  result = result.replace(/<mergeCells\b([^>]*)>([\s\S]*?)<\/mergeCells>/, (_, attributes, body) => `<mergeCells${attributes.replace(/\bcount="\d+"/, `count="${(body.match(/<mergeCell\b/g)?.length || 0) + additions.length}"`)}>${body}${additions.join("")}</mergeCells>`);
  result = result.replace(/<formula>([\s\S]*?)<\/formula>/g, (_, value) => `<formula>${mapReferences(value)}</formula>`);
  return { xml: result, mapRow, mapReferences };
}
