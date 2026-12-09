import fs from "node:fs/promises";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { attribute, cellContent } from "../src/utils/xlsxTemplateXml.js";

// ExcelJS solo lee la estructura. El archivo se duplica como ZIP y se editan
// exclusivamente sus datos; nunca se vuelve a dibujar ni serializar el diseño.
const directory = new URL("../Plantilla excel/", import.meta.url);
const filename = process.argv[2] || (await fs.readdir(directory)).find(name => name.endsWith(".xlsx"));
const original = await fs.readFile(new URL(filename, directory));
const book = new ExcelJS.Workbook();
await book.xlsx.load(original);
const zip = await JSZip.loadAsync(original);
const layouts = {};
const bounds = value => {
  const [first, last = first] = value.split(":");
  const point = address => { const [, letters, row] = /^([A-Z]+)(\d+)$/.exec(address); return { column: [...letters].reduce((n, letter) => n * 26 + letter.charCodeAt(0) - 64, 0), row: Number(row) }; };
  return { start: point(first), end: point(last) };
};
const normalize = text => String(text || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toUpperCase();
const sharedXml = await zip.file("xl/sharedStrings.xml").async("string");
const shared = [...sharedXml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map(match => match[1]);
const workbookXml = await zip.file("xl/workbook.xml").async("string");
const relations = await zip.file("xl/_rels/workbook.xml.rels").async("string");
const paths = new Map([...relations.matchAll(/<Relationship\b[^>]*\/>/g)].map(([tag]) => [attribute(tag, "Id"), "xl/" + attribute(tag, "Target")]));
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
  const dataRows = numbered.filter(row => row < statsRow), conclusionRows = numbered.filter(row => row > conclusionTitle);
  const conclusionHeader = conclusionRows[0] - 2;
  const summaryStart = cells.find(cell => cell.row === capacityRow - 2 && normalize(cell.value).startsWith("RESUMEN PARA")).col;
  const groups = cells.filter(cell => cell.row === capacityRow && cell.value === "NIVEL DE LOGRO").map(level => {
    const start = sheet.getCell(capacityRow - 1, level.col).master.col;
    const capacities = [];
    for (let column = start; column < level.col;) {
      const range = extent(sheet.getCell(capacityRow, column));
      capacities.push({ start: column, end: Math.min(range.end.column, level.col - 1), description: sheet.getCell(capacityRow, column).value }); column = capacities.at(-1).end + 1;
    }
    return { start, end: level.col, description: sheet.getCell(capacityRow - 1, start).value, capacities };
  });
  const conclusions = cells.filter(cell => cell.row === conclusionHeader + 1 && cell.value === "NL").map(cell => ({ start: cell.col, end: extent(sheet.getCell(conclusionHeader, cell.col)).end.column }));
  const fields = cells.filter(cell => ["GRADO", "DOCENTE", "AREA", "BIMESTRE", "NIVEL"].includes(normalize(cell.value)) && (cell.row < capacityRow - 2 || cell.row > conclusionTitle && cell.row < conclusionHeader)).map(cell => ({ key: normalize(cell.value), row: cell.row, column: extent(cell).end.column + 1 }));
  const tag = [...workbookXml.matchAll(/<sheet\b[^>]*\/>/g)].map(match => match[0]).find(tag => attribute(tag, "name") === sheet.name);
  const path = paths.get(attribute(tag, "r:id"));
  layouts[sheet.name] = { path, capacityRow, statsRow, conclusionTitle, firstData: dataRows[0], lastData: dataRows.at(-1), conclusionHeader, firstConclusion: conclusionRows[0], lastConclusion: conclusionRows.at(-1), summaryStart, lastColumn: extent(sheet.getCell(4, 1)).end.column, groups, conclusions, fields, transversals: cells.filter(cell => cell.row === capacityRow && cell.col > groups.at(-1).end && cell.col < summaryStart).map(cell => ({ column: cell.col, description: cell.value })) };
  const labels = new Set(["GRADO", "DOCENTE", "AREA", "BIMESTRE", "NIVEL", "RESUMEN:", "EN INICIO", "EN PROCESO", "LOGRO ESPERADO", "LOGRO DESTACADO", "TOTAL", "CONCLUSIONES DESCRIPTIVAS"]);
  const keep = new Set(cells.filter(cell => {
    const header = cell.row >= capacityRow - 2 && cell.row <= capacityRow || cell.row >= conclusionHeader && cell.row <= conclusionHeader + 1;
    return typeof cell.value === "string" && (header || labels.has(normalize(cell.value)) || /Firma del docente|^_+$/.test(cell.value.trim()) || cell.row === statsRow && /^(C\d+|%)$/.test(cell.value));
  }).map(cell => cell.address));
  let xml = await zip.file(path).async("string");
  xml = xml.replace(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g, (whole, attributes, body = "") => {
    const ref = attribute(attributes, "r");
    if (ref === "A4") return cellContent(attributes, "REGISTRO CONSOLIDADO BIMESTRAL DE EVALUACIÓN DE LOS APRENDIZAJES");
    if (!keep.has(ref)) return cellContent(attributes, null);
    if (attribute(attributes, "t") === "s") return cellContent(attributes, { inline: shared[Number(/<v>(\d+)<\/v>/.exec(body)?.[1])] });
    return whole;
  });
  zip.file(path, xml);
}
// Borra los textos compartidos y los resultados antiguos incluso de partes no
// visibles. Los logotipos y todos los archivos de formato se conservan intactos.
for (const path of ["xl/sharedStrings.xml", "xl/calcChain.xml"]) zip.remove(path);
zip.file("xl/_rels/workbook.xml.rels", relations.replace(/<Relationship\b[^>]*Type="[^"]*\/(?:sharedStrings|calcChain)"[^>]*\/>/g, ""));
zip.file("[Content_Types].xml", (await zip.file("[Content_Types].xml").async("string")).replace(/<Override\b[^>]*PartName="\/xl\/(?:sharedStrings|calcChain)\.xml"[^>]*\/>/g, ""));
const blank = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR42mMAAQAABQABoIJXOQAAAABJRU5ErkJggg==", "base64");
for (const sheet of book.worksheets) for (const image of sheet.getImages()) if (image.range.tl.nativeRow > 4) {
  const signature = book.getImage(image.imageId).buffer;
  for (const file of Object.values(zip.files)) if (file.name.startsWith("xl/media/") && !file.dir && Buffer.from(await file.async("uint8array")).equals(signature)) zip.file(file.name, blank);
}
if (zip.file("docProps/core.xml")) zip.file("docProps/core.xml", (await zip.file("docProps/core.xml").async("string")).replace(/<(dc:creator|cp:lastModifiedBy)>[\s\S]*?<\/\1>/g, (_, tag) => `<${tag}>Miguel</${tag}>`));
await fs.mkdir(new URL("../src/assets/", import.meta.url), { recursive: true });
await fs.writeFile(new URL("../src/assets/grades-consolidated-base.xlsx", import.meta.url), await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" }));
await fs.writeFile(new URL("../src/utils/gradesTemplateLayout.js", import.meta.url), `// Coordenadas de datos de la plantilla original. No contiene estilos.\nexport default {\n${Object.entries(layouts).map(([key, value]) => `  ${JSON.stringify(key)}: ${JSON.stringify(value)}`).join(",\n")}\n};\n`);
console.log(`Copia de la plantilla preparada sin reconstruir el diseño: ${book.worksheets.length} hojas.`);
