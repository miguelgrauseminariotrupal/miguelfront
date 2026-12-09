import test from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import { collectConsolidatedGrades } from "./consolidatedGrades.js";
import { detailedGradesWorkbook, detailedGradesFilename } from "./detailedGradesWorkbook.js";

const section = { seccion: "10", anio: "2", year: 2026, label: "2026 · Primaria · Cuarto · Única" };
const period = { id_bimestre: 3, nombre: "Bimestre 3" };

test("consulta capacidades por ID y bimestre, conserva las notas guardadas y el docente del curso", async () => {
  const api = {
    getProgramacionSecciones: async () => [{ id_seccion: 10, id_programacion_seccion: 20 }],
    getProgramacionCursos: async () => [{ id_curso: 1, id_programacion_curso: 30, id_docente: 60 }],
    getCursos: async () => [{ id_curso: 1, nombre: "Arte" }],
    getMatriculas: async () => [{ id_matricula: 40, id_estudiante: 50 }],
    getAlumnos: async () => [{ id_estudiante: 50, apellido_paterno: "Alayo", apellido_materno: "Ruiz", nombres: "Luis" }],
    getMatriculaCursos: async () => [{ id_matricula: 40 }],
    getCompetencias: async () => [{ id_competencia: 7, descripcion: "Crea proyectos" }],
    getCapacidades: async () => [{ id_capacidad: 8, id_competencia: 7, descripcion: "Explora" }, { id_capacidad: 9, id_competencia: 7, descripcion: "Aplica" }, { id_capacidad: 10, id_competencia: 99, descripcion: "Otra competencia" }],
    getDocentes: async () => [{ id_docente: 60, nombres: "Docente", apellido_paterno: "Ejemplo" }],
    getValoresEvaluacion: async () => [{ id_valor: 2, codigo: "B" }],
    getNotasMatriculaCurso: async () => ({ competencias: [{ id_competencia: 7, bimestres: [
      { id_bimestre: 1, nota_bimestre: { valor: { codigo: "C" } }, capacidades: [{ id_capacidad: 8, nota_bimestre: { valor: { codigo: "C" } } }] },
      { id_bimestre: 3, nota_bimestre: { id_valor: 2, observacion: "Sigue avanzando" }, capacidades: [{ id_capacidad: 9, nota_bimestre: { id_valor: 2 } }, { id_capacidad: 8, nota_bimestre: { valor: { codigo: "AD" } } }] },
    ] }] }),
  };
  const [report] = await collectConsolidatedGrades(section, period, api, undefined, { detailed: true });
  assert.equal(report.teacher, "Docente Ejemplo");
  assert.equal(report.competencies[0].capacities.length, 2);
  assert.deepEqual(report.entries, [{ name: "ALAYO RUIZ, LUIS", evaluations: [{ level: "B", comment: "Sigue avanzando", capacities: ["AD", "B"] }] }]);
  assert.deepEqual(report.rows, [["ALAYO RUIZ, LUIS", "B", "Sigue avanzando"]]);
});

test("el consolidado contiene capacidades, transversales, resumen, porcentajes y conclusiones", async () => {
  const report = {
    name: "Arte/Creación", teacher: "Docente Ejemplo",
    competencies: [
      { descripcion: "Gestiona su aprendizaje de manera autónoma", tipo: "transversal", capacities: [] },
      { descripcion: "Crea proyectos", capacities: [{ descripcion: "Explora" }, { descripcion: "Aplica" }] },
    ],
    entries: ["A", "AD", "B", "C", ""].map((level, index) => ({ name: `ALUMNO ${index + 1}`, evaluations: [
      { level: "AD", comment: "Avance transversal", capacities: [] },
      { level, comment: index === 0 ? "=Texto literal\n" + "Conclusión extensa. ".repeat(20) : "", capacities: ["AD", "B"] },
    ] })),
  };
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(await detailedGradesWorkbook([report], section, period));
  const sheet = book.worksheets[0];
  assert.equal(sheet.name, "Arte Creación");
  assert.ok(sheet.getCell("A4").value.includes("2026"));
  assert.equal(sheet.getCell("A7").value, "DOCENTE: Docente Ejemplo");
  assert.equal(sheet.getCell("C10").value, "COMPETENCIAS");
  assert.equal(sheet.getCell("F10").value, "COMP. TRANSVERSALES");
  assert.equal(sheet.getCell("C11").value, "Crea proyectos");
  assert.equal(sheet.getCell("C12").value, "Explora");
  assert.equal(sheet.getCell("D12").value, "Aplica");
  assert.equal(sheet.getCell("E12").value, "NIVEL DE LOGRO");
  assert.equal(sheet.getCell("C12").alignment.textRotation, 90);
  assert.deepEqual(["C13", "D13", "E13", "G13", "H13", "I13"].map(cell => sheet.getCell(cell).value), ["AD", "B", "A", "AD", "A", "AD"]);
  assert.equal(sheet.getCell("A20").value, "RESUMEN ESTADÍSTICO");
  assert.equal(sheet.getCell("C21").value.formula, 'COUNTIF(E13:E17,"C")');
  assert.equal(sheet.getCell("C21").result, 1);
  assert.equal(sheet.getCell("D21").result, 0.2);
  assert.equal(sheet.getCell("D21").numFmt, "0.00%");
  assert.equal(sheet.getCell("C25").result, 1);
  assert.equal(sheet.getCell("C26").value, 5);
  assert.equal(sheet.getCell("A33").value, "CONCLUSIONES DESCRIPTIVAS");
  assert.equal(sheet.getCell("C38").value, "A");
  assert.equal(sheet.getCell("D38").value, report.entries[0].evaluations[1].comment);
  assert.equal(sheet.getCell("D38").type, ExcelJS.ValueType.String);
  assert.equal(sheet.getCell("E38").master.address, "D38");
  assert.ok(sheet.getRow(38).height > 30);
  assert.ok(!JSON.stringify(sheet.model).includes("#DIV/0!"));
});

test("exporta cursos vacíos y sin competencias, evita división por cero y nombres duplicados", async () => {
  const report = { name: "Matemática", competencies: [{ descripcion: "Resuelve", capacities: [] }], entries: [] };
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(await detailedGradesWorkbook([report, report, { name: "Sin competencias", competencies: [], entries: [{ name: "ALUMNO", evaluations: [] }] }], section, period));
  assert.equal(new Set(book.worksheets.map(sheet => sheet.name)).size, 3);
  const sheet = book.worksheets[0];
  assert.equal(sheet.getCell("A14").value, "No hay alumnos asignados a este curso.");
  assert.equal(sheet.getCell("C16").result, 0);
  assert.equal(sheet.getCell("D16").result, 0);
  assert.ok(sheet.getCell("D16").formula.startsWith("IFERROR"));
  assert.equal(detailedGradesFilename(section, period), "Reporte Miguel Consolidado - 2026 · Primaria · Cuarto · Única - Bimestre 3.xlsx");
});
