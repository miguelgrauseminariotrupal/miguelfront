import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import ExcelJS from "exceljs";
import layouts from "./gradesTemplateLayout.js";
import { detailedGradesWorkbook, detailedGradesFilename } from "./detailedGradesWorkbook.js";

const templateBuffer = await fs.readFile(new URL("../assets/grades-consolidated-base.xlsx", import.meta.url));
const template = new ExcelJS.Workbook();
await template.xlsx.load(templateBuffer);
const section = { year: 2027, label: "2027 · Primaria · Cuarto · Única" };
const period = { nombre: "Bimestre 2" };
const courseNames = { COMU: "Comunicación", ING: "Inglés", MAT: "Matemática", "P.S.": "Personal Social", "C Y T": "Ciencia y Tecnología", ARTE: "Arte y Cultura", "EDUC REL": "Educación Religiosa", "EDUC FIS": "Educación Física" };
function reportFor(key, count = 17) {
  const source = template.getWorksheet(key), layout = layouts[key];
  const competencies = layout.groups.map(group => ({ descripcion: source.getCell(layout.capacityRow - 1, group.start).value, capacities: group.capacities.map(capacity => ({ descripcion: source.getCell(layout.capacityRow, capacity.start).value })) }));
  return { name: courseNames[key], teacher: "DOCENTE DEL SISTEMA", competencies, entries: Array.from({ length: count }, (_, index) => ({ name: `APELLIDO ${String(index + 1).padStart(2, "0")}, ALUMNO`, evaluations: competencies.map((competency, group) => ({ level: ["A", "AD", "B", "C", ""][index % 5], comment: `Conclusión del sistema ${group + 1}`, capacities: competency.capacities.map(() => "B") })) })) };
}
async function generate(reports) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await detailedGradesWorkbook(reports, section, period, { templateBuffer }));
  return workbook;
}

test("la base conserva ocho diseños y no distribuye alumnos, notas, docentes ni resultados del ejemplo", () => {
  assert.equal(template.worksheets.length, 8);
  assert.equal(template.model.media.length, 3);
  for (const source of template.worksheets) {
    const layout = layouts[source.name];
    assert.equal(source.getImages().length, 2);
    assert.ok(source.getImages().every(image => image.range.tl.nativeRow < 4));
    assert.equal(source.rowCount, layout.lastConclusion);
    for (const [first, last] of [[layout.firstData, layout.lastData], [layout.firstConclusion, layout.lastConclusion]]) {
      for (let row = first; row <= last; row++) source.getRow(row).eachCell(cell => assert.equal(cell.value, null));
    }
    layout.fields.forEach(field => assert.equal(source.getCell(field.row, field.column).value, null));
    source.eachRow(row => row.eachCell(cell => assert.notEqual(cell.type, ExcelJS.ValueType.Formula)));
    assert.equal(source.getCell(4, 1).font.color.argb, "FFC00000");
  }
});

test("duplica los ocho diseños conservando fuentes, anchos, alturas, combinaciones y configuración de impresión", async () => {
  const reports = Object.keys(layouts).map(key => reportFor(key));
  const book = await generate(reports);
  assert.equal(book.worksheets.length, 8);
  for (const [index, key] of Object.keys(layouts).entries()) {
    const source = template.getWorksheet(key), layout = layouts[key], sheet = book.worksheets[index];
    assert.deepEqual(sheet.getCell(4, 1).font, source.getCell(4, 1).font);
    assert.deepEqual(sheet.getCell(layout.capacityRow, 4).style, source.getCell(layout.capacityRow, 4).style);
    assert.equal(sheet.getRow(layout.capacityRow).height, source.getRow(layout.capacityRow).height);
    for (let column = 1; column <= 3; column++) assert.equal(sheet.getColumn(column).width, source.getColumn(column).width);
    assert.equal(sheet.pageSetup.orientation, source.pageSetup.orientation);
    assert.deepEqual(sheet.pageSetup.margins, source.pageSetup.margins);
    assert.equal(sheet.pageSetup.scale, source.pageSetup.scale);
    assert.equal(sheet.getImages().length, source.getImages().length);
    assert.deepEqual(sheet.getImages()[0].model.range, source.getImages()[0].model.range);
    assert.equal(sheet.getCell(4, 1).value.endsWith("2027"), true);
    const shift = 17 - (layout.lastData - layout.firstData + 1);
    assert.equal(sheet.getCell(layout.firstData, 2).value, reports[index].entries[0].name);
    assert.equal(sheet.getCell(layout.firstData + 16, 2).value, reports[index].entries[16].name);
    assert.equal(sheet.getCell(layout.firstConclusion + shift, 2).value, reports[index].entries[0].name);
    assert.equal(sheet.getCell(layout.firstConclusion + shift + 16, 2).value, reports[index].entries[16].name);
    assert.equal(sheet.getCell(layout.firstConclusion + shift, 5).value, "Conclusión del sistema 1");
    assert.equal(sheet.getCell(layout.firstConclusion + shift, 4).result, "A");
    layout.fields.forEach(field => {
      const cell = sheet.getCell(field.row + (field.row > layout.lastData ? shift : 0), field.column);
      assert.ok(!cell.value || /2027|Cuarto|Única|DOCENTE DEL SISTEMA|Bimestre 2|Primaria/.test(cell.value) || cell.value === reports[index].name);
    });
    assert.ok(!JSON.stringify(sheet.model).includes("#DIV/0!"));
    assert.ok(!JSON.stringify(sheet.model).includes("sharedFormula"));
  }
});

test("adapta fórmulas y conclusiones a 1, 17 y 35 alumnos sin conservar filas viejas", async () => {
  for (const count of [1, 17, 35]) {
    const report = reportFor("ARTE", count), layout = layouts.ARTE;
    const sheet = (await generate([report])).worksheets[0];
    const shift = count - 13, stats = layout.statsRow + shift;
    assert.equal(sheet.getCell(stats + 1, 4).formula, `COUNTIF(G13:G${12 + count},"C")`);
    assert.equal(sheet.getCell(stats + 5, 4).result, report.entries.filter(entry => entry.evaluations[0].level).length);
    assert.equal(sheet.getCell(layout.firstConclusion + shift + count - 1, 2).value, report.entries.at(-1).name);
    assert.equal(sheet.pageSetup.printArea.endsWith(String(layout.firstConclusion + shift + count - 1)), true);
  }
});

test("adapta capacidades y competencias adicionales y conserva las conclusiones literales", async () => {
  const report = reportFor("ARTE", 1);
  report.competencies[0].capacities.push({ descripcion: "Capacidad adicional" });
  report.entries[0].evaluations[0].capacities.push("AD");
  report.competencies.push({ descripcion: "Competencia adicional", capacities: [{ descripcion: "Nueva capacidad" }] });
  report.entries[0].evaluations.push({ level: "B", comment: "=Texto literal\n" + "Observación larga. ".repeat(20), capacities: ["A"] });
  const sheet = (await generate([report])).worksheets[0];
  assert.equal(sheet.getCell("G12").value, "Capacidad adicional");
  assert.equal(sheet.getCell("G13").value, "AD");
  assert.equal(sheet.getCell("H13").value, "A");
  const comments = [];
  sheet.eachRow(row => row.eachCell(cell => { if ((!cell.isMerged || cell.master.address === cell.address) && typeof cell.value === "string" && cell.value.startsWith("=Texto literal")) comments.push(cell); }));
  assert.ok(comments.length > 0);
  assert.ok(comments.every(cell => cell.type === ExcelJS.ValueType.String));
  assert.ok(comments.some(cell => sheet.getRow(cell.row).height > 30));
});

test("sin alumnos genera una copia limpia y porcentajes sin división por cero", async () => {
  const report = reportFor("MAT", 0), layout = layouts.MAT;
  const sheet = (await generate([report])).worksheets[0];
  const stats = layout.statsRow - 12;
  assert.equal(sheet.getCell(layout.firstData, 2).value, "Sin alumnos asignados");
  assert.equal(sheet.getCell(stats + 1, 4).result, 0);
  assert.equal(sheet.getCell(stats + 1, 5).result, 0);
  assert.ok(sheet.getCell(stats + 1, 5).formula.startsWith("IFERROR"));
  assert.equal(detailedGradesFilename(section, period), "Reporte Miguel Consolidado - 2027 · Primaria · Cuarto · Única - Bimestre 2.xlsx");
});

test("incluye transversales adicionales, mantiene la firma y soporta nombres duplicados y cursos sin competencias", async () => {
  const report = reportFor("ING", 2);
  for (const descripcion of ["Se desenvuelve en los entornos virtuales generados por las TIC", "Gestiona su aprendizaje de manera autónoma"]) {
    report.competencies.push({ descripcion, tipo: "transversal", capacities: [] });
    report.entries.forEach(entry => entry.evaluations.push({ level: "AD", comment: "Avance transversal", capacities: [] }));
  }
  const book = await generate([report, report, { name: "Tutoría", competencies: [], entries: [{ name: "ALUMNO", evaluations: [] }] }]);
  assert.equal(new Set(book.worksheets.map(sheet => sheet.name)).size, 3);
  const sheet = book.worksheets[0];
  const values = [];
  sheet.eachRow(row => row.eachCell(cell => { if (!cell.isMerged || cell.master.address === cell.address) values.push(cell.value); }));
  assert.ok(values.includes("COMP. TRANSV."));
  assert.equal(values.filter(value => typeof value === "string" && value.includes("Firma del docente")).length, 1);
  assert.ok(values.includes("Avance transversal"));
});
