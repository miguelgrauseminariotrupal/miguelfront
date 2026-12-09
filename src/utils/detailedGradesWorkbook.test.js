import test from "node:test";
import assert from "node:assert/strict";
import { collectConsolidatedGrades } from "./consolidatedGrades.js";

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
