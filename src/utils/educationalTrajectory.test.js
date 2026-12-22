import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { DOMParser } from "linkedom";
import JSZip from "jszip";
import { collectConsolidatedGrades } from "./consolidatedGrades.js";
import { defaultTrajectoryPeriod, educationalTrajectoryDocument, trajectoryAge } from "./educationalTrajectory.js";

globalThis.DOMParser = DOMParser;
const section = { seccion: "10", anio: "2", year: 2026, label: "2026 · Primaria · Primero · A" };
const period = { id_bimestre: 4, numero: 4, nombre: "IV Bimestre" };
const student = { id_estudiante: 50, nombres: "Ana & María", apellido_paterno: "Zapata", fecha_nacimiento: "2018-05-08" };

test("elige el cuarto bimestre o el último disponible y deja vacías las edades desconocidas", () => {
  assert.equal(defaultTrajectoryPeriod([{ numero: 2 }, period, { numero: 1 }]), period);
  assert.equal(defaultTrajectoryPeriod([{ numero: 1 }, { numero: 3 }]).numero, 3);
  assert.equal(defaultTrajectoryPeriod([]), undefined);
  assert.equal(trajectoryAge("2018-05-08", 2026), "8");
  for (const date of [null, "", "2018-02-30", "2030-01-01", "incorrecto"]) assert.equal(trajectoryAge(date, 2026), "");
});

test("consulta solo el año y bimestre elegidos e incluye a todos los matriculados aunque falte asignación de cursos", async () => {
  const queried = [];
  const api = {
    getProgramacionSecciones: async () => [
      { id_seccion: 10, id_programacion_seccion: 20, anio_lectivo: { id_anio_lectivo: 2, anio: 2026 }, grado: { nombre: "Primero" } },
      { id_seccion: 10, id_programacion_seccion: 21, anio_lectivo: { id_anio_lectivo: 1, anio: 2025 } },
    ],
    getProgramacionCursos: async args => { queried.push(args.id_programacion_seccion); return [{ id_curso: 1, id_programacion_curso: 30 }]; },
    getCursos: async () => [{ id_curso: 1, nombre: "Arte" }],
    getMatriculas: async () => [{ id_matricula: 40, id_estudiante: 50 }, { id_matricula: 41, id_estudiante: 51 }],
    getAlumnos: async () => [student, { id_estudiante: 51, nombres: "Luis", apellido_paterno: "Alayo" }],
    getMatriculaCursos: async () => [{ id_matricula: 40 }],
    getCompetencias: async () => [{ id_competencia: 7, descripcion: "Crea proyectos" }],
    getValoresEvaluacion: async () => [{ id_valor: 2, codigo: "B" }],
    getNotasMatriculaCurso: async () => ({ competencias: [{ id_competencia: 7, nota_final: { valor: { codigo: "C" } }, bimestres: [
      { id_bimestre: 1, nota_bimestre: { valor: { codigo: "C" }, observacion: "Otro periodo" } },
      { id_bimestre: 4, nota_bimestre: { id_valor: 2, observacion: "Sigue avanzando" } },
    ] }] }),
  };
  const data = await collectConsolidatedGrades(section, period, api, undefined, { trajectory: true });
  assert.deepEqual(queried, [20]);
  assert.equal(data.roster.length, 2);
  assert.equal(data.roster[0].nombres, "Luis");
  assert.equal(data.reports[0].entries[0].student.id_matricula, 40);
  assert.equal(data.reports[0].entries[0].evaluations[0].level, "B");
  assert.equal(data.reports[0].entries[0].evaluations[0].comment, "Sigue avanzando");
});

test("duplica la primera ficha completa sin ejemplos, conserva estilos y no cruza las notas de alumnos", async () => {
  const templateBuffer = await fs.readFile(new URL("../assets/educational-trajectory-base.docx", import.meta.url));
  const roster = [{ ...student, id_matricula: 40 }, { id_estudiante: 51, id_matricula: 41, nombres: "Luis", apellido_paterno: "Alayo" }];
  const data = { roster, program: { grado: { nombre: "Primero" } }, reports: [
    { name: "Arte & cultura", competencies: Array.from({ length: 6 }, (_, id_competencia) => ({ id_competencia })), entries: [
      { student: roster[0], evaluations: Array.from({ length: 6 }, () => ({ level: "AD", comment: "Avanza <bien>" })) },
    ] },
    { name: "Matemática", competencies: [{}], entries: [] },
  ] };
  const output = await educationalTrajectoryDocument(data, section, period, { templateBuffer });
  const zip = await JSZip.loadAsync(output);
  const xml = await zip.file("word/document.xml").async("string");
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  const body = doc.getElementsByTagName("w:body")[0];
  const txt = node => [...node.getElementsByTagName("w:t")].map(item => item.textContent).join(" ");
  assert.equal(doc.getElementsByTagName("parsererror").length, 0);
  assert.equal([...body.children].filter(item => txt(item).startsWith("FICHA DE TRAYECTORIA")).length, 2);
  assert.equal(doc.getElementsByTagName("w:sectPr").length, 1);
  assert.equal(body.lastElementChild.tagName, "w:sectPr");
  const headings = [...body.children].filter(item => txt(item).replace(/\s+/g, " ").trim() === "ESTUDIANTE Y APRENDIZAJE");
  assert.equal(headings.length, 2);
  const ids = headings.map(item => item.getElementsByTagName("w:numId")[0].getAttribute("w:val"));
  assert.notEqual(ids[0], ids[1]);
  const numbering = new DOMParser().parseFromString(await zip.file("word/numbering.xml").async("string"), "application/xml");
  for (const id of ids) {
    const definition = [...numbering.getElementsByTagName("w:num")].find(item => item.getAttribute("w:numId") === id);
    assert.equal(definition.getElementsByTagName("w:startOverride")[0].getAttribute("w:val"), "1");
  }
  assert.equal(doc.getElementsByTagName("w:pageBreakBefore").length, 2);
  assert.match(txt(body), /Ana & María Zapata/);
  assert.match(txt(body), /Luis Alayo/);
  assert.equal([...doc.getElementsByTagName("w:t")].filter(item => /^x+$/i.test(item.textContent)).length, 0);
  const tables = [...doc.getElementsByTagName("w:tbl")];
  const general = tables.filter(table => txt(table).startsWith("NOMBRES"));
  assert.match(txt(general[1]), /8/);
  assert.equal(general[0].getElementsByTagName("w:tr")[1].lastElementChild.textContent.trim(), "");
  const learning = tables.filter(table => txt(table).startsWith("ÁREAS"));
  assert.doesNotMatch(txt(learning[0]), /AD|Avanza/);
  assert.match(txt(learning[1]), /C6: AD/);
  assert.doesNotMatch(txt(body), /Avanza|<bien>|descripción de los logros/);
  assert.match(txt(learning[1]), /Nivel de logro por competencia/);
  assert.match(txt(learning[1]), /IV Bimestre/);
  assert.equal([...doc.getElementsByTagName("w:br")].filter(item => item.getAttribute("w:type") === "page").length, 1);
  const original = await JSZip.loadAsync(templateBuffer);
  assert.equal(await zip.file("word/styles.xml").async("string"), await original.file("word/styles.xml").async("string"));
  await assert.rejects(educationalTrajectoryDocument({ ...data, roster: [] }, section, period, { templateBuffer }), /No hay alumnos/);
});
