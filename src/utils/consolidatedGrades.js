export const compareStudents = (a, b) => ["apellido_paterno", "apellido_materno", "nombres"].reduce((order, field) => order || (a[field] || "").localeCompare(b[field] || "", "es", { sensitivity: "base" }), 0);
const fullName = student => `${[student.apellido_paterno, student.apellido_materno].filter(Boolean).join(" ")}, ${student.nombres || ""}`.toLocaleUpperCase("es");

export function reportSections(programs) {
  const sections = new Map();
  for (const program of programs) {
    const { seccion, grado, nivel, anio_lectivo: year } = program;
    if (![seccion, grado, nivel, year].every(Boolean) || [seccion, grado, nivel, year].some(item => item.estado === false)) continue;
    const key = `${year.id_anio_lectivo}:${seccion.id_seccion}`;
    sections.set(key, { key, seccion: String(seccion.id_seccion), anio: String(year.id_anio_lectivo), year: Number(year.anio), label: `${year.anio} · ${nivel.nombre} · ${grado.nombre} · ${seccion.nombre}` });
  }
  return [...sections.values()].sort((a, b) => b.year - a.year || a.label.localeCompare(b.label, "es"));
}

// Limita las consultas simultáneas cuando hay muchos alumnos y cursos.
async function mapLimited(items, task) {
  const result = new Array(items.length);
  let index = 0;
  await Promise.all(Array.from({ length: Math.min(4, items.length) }, async () => {
    while (index < items.length) {
      const current = index++;
      result[current] = await task(items[current]);
    }
  }));
  return result;
}

export async function collectConsolidatedGrades(section, period, api, signal, { detailed = false, trajectory = false } = {}) {
  const options = { signal, estado: true };
  const [programs, catalog, enrollments, students, scale] = await Promise.all([
    api.getProgramacionSecciones({ id_seccion: section.seccion, signal }),
    api.getCursos(section.anio, options),
    api.getMatriculas({ id_seccion: section.seccion, ...options }),
    api.getAlumnos(options), api.getValoresEvaluacion({ signal }),
  ]);
  const [capacities, teachers] = detailed ? await Promise.all([api.getCapacidades(options), api.getDocentes(options)]) : [[], []];
  const gradeCode = note => note?.valor?.codigo || scale.find(item => note?.id_valor != null && String(item.id_valor) === String(note.id_valor))?.codigo || "";
  const sectionPrograms = programs.filter(item => String(item.id_seccion ?? item.seccion?.id_seccion) === String(section.seccion) && (!trajectory || String(item.id_anio_lectivo ?? item.anio_lectivo?.id_anio_lectivo) === String(section.anio)));
  const groups = await mapLimited(sectionPrograms, item => api.getProgramacionCursos({ id_programacion_seccion: item.id_programacion_seccion, ...options }));
  const courses = new Map();
  for (const program of groups.flat()) {
    const course = catalog.find(item => String(item.id_curso) === String(program.id_curso));
    if (!course) continue;
    const key = String(course.id_curso);
    if (!courses.has(key)) courses.set(key, { ...course, programs: [] });
    courses.get(key).programs.push(program);
  }
  if (!courses.size) throw new Error("No hay cursos programados para esta sección.");
  const reports = [];
  // Procesa un curso a la vez y hasta cuatro alumnos simultáneamente.
  for (const course of [...courses.values()].sort((a, b) => a.nombre.localeCompare(b.nombre, "es"))) {
    const [competencyList, assignments] = await Promise.all([
      api.getCompetencias({ id_curso: course.id_curso, ...options }),
      mapLimited(course.programs, program => api.getMatriculaCursos({ id_programacion_curso: program.id_programacion_curso, ...options })),
    ]);
    const competencies = detailed ? competencyList.map(item => ({ ...item, capacities: capacities.filter(capacity => String(capacity.id_competencia) === String(item.id_competencia)) })) : competencyList;
    const ids = new Set(assignments.flat().map(item => String(item.id_matricula)));
    const roster = enrollments.filter(item => ids.has(String(item.id_matricula))).map(enrollment => {
      const student = students.find(item => String(item.id_estudiante) === String(enrollment.id_estudiante));
      if (!student) throw new Error("No se pudo identificar a un alumno matriculado. Revisa sus datos antes de exportar.");
      return { ...student, id_matricula: enrollment.id_matricula };
    }).sort(compareStudents);
    const entries = await mapLimited(roster, async student => {
      const response = await api.getNotasMatriculaCurso({ id_matricula: student.id_matricula, id_curso: course.id_curso, signal });
      const evaluations = competencies.map(competency => {
        const record = response.competencias?.find(item => String(item.id_competencia) === String(competency.id_competencia));
        const bimestre = record?.bimestres?.find(item => String(item.id_bimestre) === String(period.id_bimestre));
        const note = bimestre?.nota_bimestre;
        return { level: gradeCode(note), comment: note?.observacion || "", capacities: (competency.capacities || []).map(capacity => gradeCode(bimestre?.capacidades?.find(item => String(item.id_capacidad) === String(capacity.id_capacidad))?.nota_bimestre)) };
      });
      return { name: fullName(student), evaluations, ...(trajectory ? { student } : {}) };
    });
    const rows = entries.map(entry => [entry.name, ...entry.evaluations.flatMap(evaluation => [evaluation.level, evaluation.comment])]);
    const teacherNames = detailed ? [...new Set(course.programs.map(program => {
      const teacher = teachers.find(item => String(item.id_docente) === String(program.id_docente));
      return teacher ? [teacher.nombres, teacher.apellido_paterno, teacher.apellido_materno].filter(Boolean).join(" ") : "";
    }).filter(Boolean))].join(" / ") : "";
    reports.push({ name: course.nombre, competencies, rows, ...((detailed || trajectory) ? { entries, teacher: teacherNames } : {}) });
  }
  if (trajectory) {
    const roster = enrollments.map(enrollment => {
      const student = students.find(item => String(item.id_estudiante) === String(enrollment.id_estudiante));
      if (!student) throw new Error("No se pudo identificar a un alumno matriculado.");
      return { ...student, id_matricula: enrollment.id_matricula };
    }).sort(compareStudents);
    if (!roster.length) throw new Error("No hay alumnos matriculados en esta sección.");
    return { reports, roster, program: sectionPrograms[0] };
  }
  return reports;
}

export function consolidatedFilename(section, period) {
  return `Reporte Miguel Calificaciones - ${section.label} - ${period.nombre}`.replace(/[\\/:*?"<>|\x00-\x1f]/g, "-") + ".xlsx";
}

export async function consolidatedWorkbook(reports, section, period) {
  const { default: ExcelJS } = await import("exceljs");
  const workbook = new ExcelJS.Workbook();
  const used = new Set();
  for (const report of reports) {
    const base = (report.name.replace(/[\\/*?:\[\]\x00-\x1f]/g, " ").replace(/^'+|'+$/g, "").trim() || "Curso").slice(0, 31);
    let name = base, suffix = 1;
    while (used.has(name.toLocaleLowerCase("es"))) {
      const tail = ` (${++suffix})`;
      name = base.slice(0, 31 - tail.length) + tail;
    }
    used.add(name.toLocaleLowerCase("es"));
    const sheet = workbook.addWorksheet(name);
    const columns = 1 + report.competencies.length * 2;
    const banner = (row, text) => {
      sheet.getCell(row, 1).value = text;
      if (columns > 1) sheet.mergeCells(row, 1, row, columns);
      sheet.getRow(row).font = { bold: true, size: row === 1 ? 14 : 11 };
      sheet.getRow(row).height = 24;
    };
    banner(1, `Reporte Miguel Calificaciones · ${report.name}`);
    banner(2, `${section.label} · ${period.nombre}`);
    sheet.mergeCells(4, 1, 5, 1);
    sheet.getCell(4, 1).value = "Apellidos y nombres";
    report.competencies.forEach((competency, index) => {
      const column = 2 + index * 2;
      sheet.mergeCells(4, column, 4, column + 1);
      sheet.getCell(4, column).value = String(index + 1).padStart(2, "0");
      sheet.getCell(5, column).value = "NL";
      sheet.getCell(5, column + 1).value = "Conclusión descriptiva de la competencia";
    });
    sheet.getColumn(1).width = 48;
    report.competencies.forEach((_, index) => {
      sheet.getColumn(2 + index * 2).width = 9;
      sheet.getColumn(3 + index * 2).width = 55;
    });
    for (let row = 4; row <= 5; row++) for (let column = 1; column <= columns; column++) {
      const cell = sheet.getCell(row, column);
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF808080" } };
      cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
      cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    }
    sheet.getRow(5).height = 32;
    report.rows.forEach((values, index) => {
      const row = sheet.getRow(6 + index);
      row.values = values;
      const lines = Math.max(1, ...values.map((value, column) => Math.ceil(String(value).length / (column === 0 ? 44 : column % 2 === 0 ? 50 : 8)) + (String(value).match(/\n/g)?.length || 0)));
      row.height = Math.min(409, Math.max(22, lines * 16));
      for (let column = 1; column <= columns; column++) row.getCell(column).alignment = { vertical: "middle", wrapText: true, horizontal: column > 1 && column % 2 === 0 ? "center" : "left" };
    });
    for (let row = 4; row < 6 + report.rows.length; row++) for (let column = 1; column <= columns; column++) {
      const edge = { style: "thin", color: { argb: "FF000000" } };
      sheet.getCell(row, column).border = { top: edge, bottom: edge, left: edge, right: edge };
    }
    let legend = 8 + report.rows.length;
    banner(legend++, "LEYENDA");
    banner(legend++, "NL = Nivel de logro alcanzado");
    report.competencies.forEach((competency, index) => {
      banner(legend, `${String(index + 1).padStart(2, "0")} = ${competency.descripcion}`);
      sheet.getCell(legend++, 1).alignment = { wrapText: true, vertical: "top" };
    });
    if (!report.competencies.length) banner(legend, "Este curso no tiene competencias configuradas.");
    sheet.views = [{ state: "frozen", xSplit: 1, ySplit: 5 }];
    sheet.pageSetup = { orientation: "landscape", paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: "1:5" };
  }
  return workbook.xlsx.writeBuffer();
}
