import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import layouts from "./gradesTemplateLayout.js";
import { detailedGradesWorkbook, detailedGradesFilename } from "./detailedGradesWorkbook.js";

const templateBuffer = await fs.readFile(new URL("../assets/grades-consolidated-base.xlsx", import.meta.url));
const templateZip = await JSZip.loadAsync(templateBuffer);
const template = new ExcelJS.Workbook();
await template.xlsx.load(templateBuffer);
const section = { year: 2027, label: "2027 · Primaria · Cuarto · Única" };
const period = { nombre: "Bimestre 2" };
const courseNames = { COMU: "Comunicación", ING: "Inglés", MAT: "Matemática", "P.S.": "Personal Social", "C Y T": "Ciencia y Tecnología", ARTE: "Arte y Cultura", "EDUC REL": "Educación Religiosa", "EDUC FIS": "Educación Física" };
function reportFor(key, count = 13) {
  const layout = layouts[key];
  const competencies = layout.groups.map(group => ({ descripcion: group.description, capacities: group.capacities.map(capacity => ({ descripcion: capacity.description })) }));
  return { name: courseNames[key], teacher: "DOCENTE DEL SISTEMA", competencies, entries: Array.from({ length: count }, (_, index) => ({ name: `APELLIDO ${String(index + 1).padStart(2, "0")}, ALUMNO`, evaluations: competencies.map((competency, group) => ({ level: ["A", "AD", "B", "C", ""][index % 5], comment: `Conclusión del sistema ${group + 1}`, capacities: competency.capacities.map(() => "B") })) })) };
}
async function generate(reports) {
  const buffer = await detailedGradesWorkbook(reports, section, period, { templateBuffer });
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  return { book: workbook, zip: await JSZip.loadAsync(buffer) };
}
const element = (xml, name) => new RegExp(`<${name}\\b[^>]*(?:/>|>[\\s\\S]*?</${name}>)`).exec(xml)?.[0];

test("la copia base no distribuye datos del ejemplo y mantiene las combinaciones originales", () => {
  assert.equal(template.worksheets.length, 8);
  assert.equal(templateZip.file("xl/sharedStrings.xml"), null);
  for (const source of template.worksheets) {
    const layout = layouts[source.name];
    assert.equal(source.rowCount, 1000);
    for (const [first, last] of [[layout.firstData, layout.lastData], [layout.firstConclusion, layout.lastConclusion]]) {
      for (let row = first; row <= last; row++) source.getRow(row).eachCell(cell => assert.equal(cell.value, null));
    }
    layout.fields.forEach(field => assert.equal(source.getCell(field.row, field.column).value, null));
    source.eachRow(row => row.eachCell(cell => assert.notEqual(cell.type, ExcelJS.ValueType.Formula)));
  }
});

test("el diseño original se conserva byte por byte fuera del contenido de las hojas", async () => {
  const reports = Object.keys(layouts).map(key => reportFor(key));
  const { book, zip } = await generate(reports);
  assert.equal(book.worksheets.length, 8);
  for (const path of Object.keys(templateZip.files).filter(path => /styles\.xml$|theme\/|drawings\/|media\//.test(path) && !templateZip.files[path].dir)) {
    assert.deepEqual(await zip.file(path).async("uint8array"), await templateZip.file(path).async("uint8array"), path);
  }
  for (const [key, layout] of Object.entries(layouts)) {
    const before = await templateZip.file(layout.path).async("string");
    const after = await zip.file(layout.path).async("string");
    for (const tag of ["cols", "mergeCells", "sheetFormatPr", "pageMargins", "pageSetup", "drawing", "sheetViews"]) assert.equal(element(after, tag), element(before, tag), `${key}: ${tag}`);
    const rowsBefore = [...before.matchAll(/<row\b[^>]*>/g)].map(match => match[0]);
    const rowsAfter = [...after.matchAll(/<row\b[^>]*>/g)].map(match => match[0]);
    assert.deepEqual(rowsAfter, rowsBefore, `${key}: las alturas no cambian`);
    const sheet = book.getWorksheet(key);
    assert.equal(sheet.getCell(layout.firstData, 2).value, reports.find(report => report.name === courseNames[key]).entries[0].name);
    assert.equal(sheet.getCell(layout.firstConclusion, 5).value, "Conclusión del sistema 1");
    assert.equal(sheet.getCell(layout.firstConclusion, 4).result, "A");
  }
});

test("mantiene íntegros los archivos de diseño del archivo original del usuario", async t => {
  const directory = new URL("../../Plantilla excel/", import.meta.url);
  let original;
  try {
    const filename = (await fs.readdir(directory)).find(name => name.endsWith(".xlsx"));
    original = await JSZip.loadAsync(await fs.readFile(new URL(filename, directory)));
  } catch { t.skip("La plantilla original del usuario no está distribuida en el repositorio."); return; }
  for (const path of Object.keys(original.files).filter(path => /styles\.xml$|theme\/|drawings\//.test(path) && !original.files[path].dir)) assert.deepEqual(await templateZip.file(path).async("uint8array"), await original.file(path).async("uint8array"), path);
  for (const layout of Object.values(layouts)) {
    const source = await original.file(layout.path).async("string"), base = await templateZip.file(layout.path).async("string");
    for (const tag of ["cols", "mergeCells", "pageMargins", "pageSetup"]) assert.equal(element(base, tag), element(source, tag));
  }
});

test("agrega copias de las filas para 17 y 35 alumnos sin cambiar anchos o perder las celdas combinadas", async () => {
  for (const count of [17, 35]) {
    const report = reportFor("ARTE", count), layout = layouts.ARTE;
    const { book, zip } = await generate([report]);
    const sheet = book.getWorksheet("ARTE");
    const extra = count - 13;
    const stats = layout.statsRow + extra, conclusionStart = layout.firstConclusion + extra;
    assert.equal(sheet.getCell(stats + 1, 4).formula, `COUNTIF(G13:G${12 + count},"C")`);
    for (let index = 0; index < count; index++) {
      assert.equal(sheet.getCell(layout.firstData + index, 2).value, report.entries[index].name);
      assert.equal(sheet.getCell(conclusionStart + index, 2).value, report.entries[index].name);
      assert.equal(sheet.getCell(conclusionStart + index, 3).master.address, `B${conclusionStart + index}`);
      assert.equal(sheet.getCell(conclusionStart + index, 8).master.address, `E${conclusionStart + index}`);
    }
    assert.equal(element(await zip.file(layout.path).async("string"), "cols"), element(await templateZip.file(layout.path).async("string"), "cols"));
    assert.equal(sheet.getCell(conclusionStart + count - 1, 5).value, "Conclusión del sistema 1");
    assert.ok(!JSON.stringify(sheet.model).includes("#DIV/0!"));
    assert.ok(!JSON.stringify(sheet.model).includes("sharedFormula"));
  }
});

test("con menos alumnos limpia las filas sobrantes sin reducir ni alterar el diseño", async () => {
  for (const count of [0, 1]) {
    const { book, zip } = await generate([reportFor("ARTE", count)]);
    const sheet = book.getWorksheet("ARTE"), layout = layouts.ARTE;
    assert.equal(sheet.getCell(layout.statsRow + 1, 5).result, 0);
    for (let index = count; index < 13; index++) for (const first of [layout.firstData, layout.firstConclusion]) assert.equal(sheet.getCell(first + index, 2).value, null);
    assert.equal(element(await zip.file(layout.path).async("string"), "mergeCells"), element(await templateZip.file(layout.path).async("string"), "mergeCells"));
  }
});

test("las transversales usan sus columnas originales y las conclusiones se guardan como texto", async () => {
  const report = reportFor("COMU");
  for (const slot of layouts.COMU.transversals) {
    report.competencies.push({ descripcion: slot.description, tipo: "transversal", capacities: [] });
    report.entries.forEach(entry => entry.evaluations.push({ level: "AD", comment: "", capacities: [] }));
  }
  report.entries[0].evaluations[0].comment = '=Texto literal & <texto> "comillas"';
  const { book } = await generate([report]);
  const sheet = book.getWorksheet("COMU");
  assert.equal(sheet.getCell("T11").value, "AD");
  assert.equal(sheet.getCell("U11").value, "AD");
  assert.equal(sheet.getCell("E37").value, report.entries[0].evaluations[0].comment);
  assert.equal(sheet.getCell("E37").type, ExcelJS.ValueType.String);
  assert.equal(sheet.getCell("J37").master.address, "E37");
});

test("no deforma el diseño para un currículo incompatible ni inventa hojas para otros cursos", async () => {
  const report = reportFor("ARTE");
  report.competencies[0].capacities.push({ descripcion: "Capacidad sin columna en la plantilla" });
  await assert.rejects(generate([report]), /plantilla compatible/);
  await assert.rejects(generate([{ name: "Tutoría", competencies: [], entries: [] }]), /no tiene un formato/);
  assert.equal(detailedGradesFilename(section, period), "Reporte Miguel Consolidado - 2027 · Primaria · Cuarto · Única - Bimestre 2.xlsx");
});
