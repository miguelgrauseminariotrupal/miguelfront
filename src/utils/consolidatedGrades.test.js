import test from "node:test";
import assert from "node:assert/strict";
import { collectConsolidatedGrades, consolidatedFilename, consolidatedWorkbook, compareStudents, reportSections } from "./consolidatedGrades.js";

const section = { seccion: "10", anio: "2", label: "2026 · Primaria · Primero · A" };
const period = { id_bimestre: 3, nombre: "III Bimestre" };

test("ordena por apellido paterno, materno y nombres con comparación en español", () => {
  const students = [
    { apellido_paterno: "Bazán", apellido_materno: "Zapata", nombres: "Ana" },
    { apellido_paterno: "Alayo", apellido_materno: "Ruiz", nombres: "Zoe" },
    { apellido_paterno: "Bazán", apellido_materno: "Rojas", nombres: "Zoe" },
    { apellido_paterno: "Bazán", apellido_materno: "Rojas", nombres: "Ana" },
  ];
  assert.deepEqual([...students].sort(compareStudents), [students[1], students[3], students[2], students[0]]);
});

test("exporta todos los cursos y solo sus alumnos asignados, usando el bimestre seleccionado", async () => {
  const queried = [];
  const api = {
    getProgramacionSecciones: async () => [{ id_seccion: 10, id_programacion_seccion: 20 }],
    getProgramacionCursos: async () => [{ id_curso: 1, id_programacion_curso: 30 }, { id_curso: 2, id_programacion_curso: 31 }],
    getCursos: async () => [{ id_curso: 1, nombre: "Arte" }, { id_curso: 2, nombre: "Matemática" }],
    getMatriculas: async () => [{ id_matricula: 40, id_estudiante: 50 }, { id_matricula: 41, id_estudiante: 51 }, { id_matricula: 42, id_estudiante: 52 }],
    getAlumnos: async () => [{ id_estudiante: 50, apellido_paterno: "Zapata", apellido_materno: "Luna", nombres: "Ana", dni: "123" }, { id_estudiante: 51, apellido_paterno: "Alayo", apellido_materno: "Ruiz", nombres: "Luis", dni: "456" }, { id_estudiante: 52, nombres: "Sin asignación" }],
    getMatriculaCursos: async ({ id_programacion_curso }) => id_programacion_curso === 30 ? [{ id_matricula: 40 }, { id_matricula: 41 }] : [{ id_matricula: 41 }],
    getCompetencias: async ({ id_curso }) => [{ id_competencia: id_curso, descripcion: `Competencia ${id_curso}` }],
    getValoresEvaluacion: async () => [{ id_valor: 7, codigo: "A" }],
    getNotasMatriculaCurso: async args => {
      queried.push(args);
      return { competencias: [{ id_competencia: args.id_curso, bimestres: [
        { id_bimestre: 1, nota_bimestre: { valor: { codigo: "C" }, observacion: "Otro bimestre" } },
        { id_bimestre: 3, nota_bimestre: { id_valor: 7, observacion: "Buen progreso" } },
      ] }] };
    },
  };
  const reports = await collectConsolidatedGrades(section, period, api);
  assert.equal(reports.length, 2);
  assert.deepEqual(reports[0].rows, [["ALAYO RUIZ, LUIS", "A", "Buen progreso"], ["ZAPATA LUNA, ANA", "A", "Buen progreso"]]);
  assert.deepEqual(reports[1].rows, [["ALAYO RUIZ, LUIS", "A", "Buen progreso"]]);
  assert.equal(queried.length, 3);
  assert.ok(!queried.some(item => item.id_matricula === 42));
  api.getNotasMatriculaCurso = async () => { throw new Error("Sin conexión"); };
  await assert.rejects(collectConsolidatedGrades(section, period, api), /Sin conexión/);
  api.getProgramacionCursos = async () => [];
  await assert.rejects(collectConsolidatedGrades(section, period, api), /No hay cursos/);
});

test("crea un xlsx con hojas únicas, encabezados combinados, conclusiones y leyenda sin identificadores personales", async () => {
  const { default: ExcelJS } = await import("exceljs");
  const competencies = [{ id_competencia: 9, descripcion: "Aprecia manifestaciones artísticas" }, { id_competencia: 10, descripcion: "Crea proyectos" }];
  const reports = [
    { name: "Arte/Creación", competencies, rows: [["ALAYO RUIZ, LUIS", "AD", "Observación completa", "", "=texto literal"]] },
    { name: "Arte:Creación", competencies, rows: [] },
    { name: "Sin competencias", competencies: [], rows: [["ZAPATA LUNA, ANA"]] },
  ];
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(await consolidatedWorkbook(reports, section, period));
  assert.equal(book.worksheets.length, 3);
  assert.equal(new Set(book.worksheets.map(sheet => sheet.name)).size, 3);
  const sheet = book.worksheets[0];
  assert.equal(sheet.columnCount, 5);
  assert.equal(sheet.getCell("A4").value, "Apellidos y nombres");
  assert.equal(sheet.getCell("A5").master.address, "A4");
  assert.equal(sheet.getCell("B4").value, "01");
  assert.equal(sheet.getCell("C4").master.address, "B4");
  assert.equal(sheet.getCell("D4").value, "02");
  assert.equal(sheet.getCell("B5").value, "NL");
  assert.equal(sheet.getCell("C5").value, "Conclusión descriptiva de la competencia");
  assert.deepEqual(sheet.getRow(6).values.slice(1), reports[0].rows[0]);
  assert.equal(sheet.getCell("E6").type, ExcelJS.ValueType.String);
  assert.equal(sheet.getCell("A11").value, "01 = Aprecia manifestaciones artísticas");
  assert.equal(sheet.getCell("B4").fill.fgColor.argb, "FF808080");
  assert.ok(sheet.getCell("A2").value.includes(period.nombre));
  assert.ok(book.worksheets[2].getCell("A11").value.includes("no tiene competencias"));
});

test("el nombre de archivo solicitado es seguro y las secciones conservan el año lectivo", () => {
  assert.equal(consolidatedFilename(section, period), "Reporte Miguel Calificaciones - 2026 · Primaria · Primero · A - III Bimestre.xlsx");
  assert.ok(!consolidatedFilename({ label: "A/B" }, { nombre: "I:Bimestre" }).includes("/"));
  const program = { seccion: { id_seccion: 10, nombre: "A" }, grado: { nombre: "Primero" }, nivel: { nombre: "Primaria" }, anio_lectivo: { id_anio_lectivo: 2, anio: 2026 } };
  const sections = reportSections([program, program, { ...program, seccion: { ...program.seccion, estado: false } }]);
  assert.equal(sections.length, 1);
  assert.equal(sections[0].anio, "2");
  assert.equal(sections[0].seccion, "10");
});
