import fs from "node:fs/promises";
import ExcelJS from "exceljs";

// Genera la copia distribuible sin alumnos, notas ni nombres de docentes.
// El archivo original del usuario se abre exclusivamente para lectura.
const directory = new URL("../Plantilla excel/", import.meta.url);
const filename = process.argv[2] || (await fs.readdir(directory)).find(name => name.endsWith(".xlsx"));
const book = new ExcelJS.Workbook();
await book.xlsx.load(await fs.readFile(new URL(filename, directory)));
const layouts = {};
const bounds = value => {
  const [first, last = first] = value.split(":");
  const point = address => { const [, letters, row] = /^([A-Z]+)(\d+)$/.exec(address); return { column: [...letters].reduce((n, letter) => n * 26 + letter.charCodeAt(0) - 64, 0), row: Number(row) }; };
  return { start: point(first), end: point(last) };
};
const normalize = text => String(text || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toUpperCase();
for (const sheet of book.worksheets) {
  const merges = sheet.model.merges.map(bounds);
  const extent = cell => merges.find(range => range.start.row <= cell.row && range.end.row >= cell.row && range.start.column <= cell.col && range.end.column >= cell.col) || { start: { row: cell.row, column: cell.col }, end: { row: cell.row, column: cell.col } };
  const cells = [];
  sheet.eachRow(row => row.eachCell(cell => { if (!cell.isMerged || cell.master.address === cell.address) cells.push(cell); }));
  const capacityRow = cells.find(cell => cell.value === "NIVEL DE LOGRO").row;
  const statsRow = cells.find(cell => normalize(cell.value) === "RESUMEN:").row;
  const conclusionTitle = cells.find(cell => normalize(cell.value) === "CONCLUSIONES DESCRIPTIVAS").row;
  const numbered = [];
  sheet.eachRow(row => { if (typeof row.getCell(1).value === "number") numbered.push(row.number); });
  const dataRows = numbered.filter(row => row < statsRow);
  const conclusionRows = numbered.filter(row => row > conclusionTitle);
  const conclusionHeader = conclusionRows[0] - 2;
  const summaryStart = cells.find(cell => cell.row === capacityRow - 2 && normalize(cell.value).startsWith("RESUMEN PARA")).col;
  const groups = cells.filter(cell => cell.row === capacityRow && cell.value === "NIVEL DE LOGRO").map(level => {
    const start = sheet.getCell(capacityRow - 1, level.col).master.col;
    const capacities = [];
    for (let column = start; column < level.col;) {
      const range = extent(sheet.getCell(capacityRow, column));
      capacities.push({ start: column, end: Math.min(range.end.column, level.col - 1) });
      column = capacities.at(-1).end + 1;
    }
    return { start, end: level.col, capacities };
  });
  const conclusions = cells.filter(cell => cell.row === conclusionHeader + 1 && cell.value === "NL").map(cell => ({ start: cell.col, end: extent(sheet.getCell(conclusionHeader, cell.col)).end.column }));
  const fields = cells.filter(cell => ["GRADO", "DOCENTE", "AREA", "BIMESTRE", "NIVEL"].includes(normalize(cell.value)) && (cell.row < capacityRow - 2 || cell.row > conclusionTitle && cell.row < conclusionHeader)).map(cell => ({ key: normalize(cell.value), row: cell.row, column: extent(cell).end.column + 1 }));
  const lastColumn = extent(sheet.getCell(4, 1)).end.column;
  layouts[sheet.name] = { capacityRow, statsRow, conclusionTitle, firstData: dataRows[0], lastData: dataRows.at(-1), conclusionHeader, firstConclusion: conclusionRows[0], lastConclusion: conclusionRows.at(-1), summaryStart, lastColumn, groups, conclusions, fields };
  const labels = new Set(["GRADO", "DOCENTE", "AREA", "BIMESTRE", "NIVEL", "RESUMEN:", "EN INICIO", "EN PROCESO", "LOGRO ESPERADO", "LOGRO DESTACADO", "TOTAL", "CONCLUSIONES DESCRIPTIVAS"]);
  for (const cell of cells) {
    const value = cell.value;
    const header = cell.row >= capacityRow - 2 && cell.row <= capacityRow || cell.row >= conclusionHeader && cell.row <= conclusionHeader + 1;
    const keep = typeof value === "string" && (header || labels.has(normalize(value)) || /Firma del docente|^_+$/.test(value.trim()) || cell.row === statsRow && /^(C\d+|%)$/.test(value));
    cell.value = keep ? value : null;
  }
  sheet.getCell(4, 1).value = "REGISTRO CONSOLIDADO BIMESTRAL DE EVALUACIÓN DE LOS APRENDIZAJES";
  if (sheet.rowCount > conclusionRows.at(-1)) sheet.spliceRows(conclusionRows.at(-1) + 1, sheet.rowCount - conclusionRows.at(-1));
  sheet.dataValidations.model = {};
  sheet.conditionalFormattings = [];
  sheet.headerFooter = {};
}
// Reconstruye el contenedor conservando los diseños; excluye las firmas
// manuscritas del ejemplo y sus imágenes, incluso de los medios no utilizados.
const clean = new ExcelJS.Workbook();
const images = new Map();
for (const source of book.worksheets) {
  const model = source.model;
  model.rows = model.rows.filter(row => row.number <= layouts[source.name].lastConclusion);
  model.rows.forEach(row => row.cells.forEach(cell => { delete cell.comment; }));
  model.media = model.media.filter(image => image.range?.tl?.nativeRow < 4).map(image => {
    if (!images.has(image.imageId)) {
      const original = book.getImage(image.imageId);
      images.set(image.imageId, clean.addImage({ buffer: original.buffer, extension: original.extension }));
    }
    return { ...image, imageId: images.get(image.imageId) };
  });
  clean.addWorksheet(source.name).model = model;
}
clean.creator = "Miguel"; clean.lastModifiedBy = "Miguel"; clean.title = "Plantilla de evaluación";
await fs.mkdir(new URL("../src/assets/", import.meta.url), { recursive: true });
await fs.writeFile(new URL("../src/assets/grades-consolidated-base.xlsx", import.meta.url), await clean.xlsx.writeBuffer());
await fs.writeFile(new URL("../src/utils/gradesTemplateLayout.js", import.meta.url), `// Estructura de la plantilla original, sin datos personales.\nexport default {\n${Object.entries(layouts).map(([key, value]) => `  ${JSON.stringify(key)}: ${JSON.stringify(value)}`).join(",\n")}\n};\n`);
console.log(`Plantilla limpia preparada: ${book.worksheets.length} hojas.`);
