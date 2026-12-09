import LoadingBar from "../components/LoadingBar.jsx";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, Search } from "lucide-react";
import useAcademicFilters from "../hooks/useAcademicFilters";
import { useAuth } from "../context/AuthContext";
import TeacherAttendance from "../components/attendance/TeacherAttendance";
import ConsolidatedReportButton from "../components/evaluations/ConsolidatedReportButton";
import { getCursos } from "../services/cursos.service";
import { getDocentes } from "../services/docentes.service";
import { getAlumnos } from "../services/alumnos.service";
import { getMatriculas } from "../services/matriculas.service";
import { getMatriculaCursos } from "../services/matriculaCursos.service";
import { getProgramacionSecciones } from "../services/programacionSecciones.service";
import { getProgramacionCursos } from "../services/programacionCursos.service";
import { getCompetencias } from "../services/competencias.service";
import { getCapacidades } from "../services/capacidades.service";
import { achievementFromCapacities, scoreUpdates } from "../utils/competencyAchievement";
import { getBimestres, getValoresEvaluacion, getNotasMatriculaCurso, generarPlantillasNotas, actualizarNotaCompetencia, actualizarNotaCapacidad } from "../services/notas.service";

function fullName(person = {}) { return [person.nombres, person.apellido_paterno, person.apellido_materno].filter(Boolean).join(" "); }
function studentName(person = {}) { const surnames = [person.apellido_paterno, person.apellido_materno].filter(Boolean).join(" "); return [surnames, person.nombres].filter(Boolean).join(", ").toLocaleUpperCase("es"); }
function Grade({ value }) { return <span className={`evaluation-grade evaluation-grade--${String(value).toLowerCase()}`}>{value}</span>; }

export default function EvaluacionesPage() {
  const { role, docente } = useAuth();
  const [reportTarget, setReportTarget] = useState(null);
  return <main className="page-content evaluation-page">
    <div className="evaluation-page__content">
      <div className="page-heading"><h2>Registro de calificaciones</h2><p>Registra y corrige las notas por bimestre y las notas finales de cada alumno.</p></div>
      {role === "admin" ? <EvaluacionesWorkspace /> : <TeacherAttendance docente={docente} summaryActions={<div className="teacher-section-summary__actions" ref={setReportTarget} />}>{selection => <EvaluacionesWorkspace assignedSelection={selection} reportTarget={reportTarget} />}</TeacherAttendance>}
    </div>
  </main>;
}

function EvaluacionesWorkspace({ assignedSelection, reportTarget }) {
  const academic = useAcademicFilters();
  const { lists, loading: academicLoading, errors: academicErrors, openList, selectAnio, selectNivel, selectGrado, selectSeccion } = academic;
  const selection = assignedSelection || academic.selection;
  const [courseId, setCourseId] = useState("");
  const [bimester, setBimester] = useState("");
  const [courses, setCourses] = useState([]);
  const [teachers, setTeachers] = useState([]);
  const [enrollments, setEnrollments] = useState([]);
  const [allStudents, setAllStudents] = useState([]);
  const [students, setStudents] = useState([]);
  const [competencies, setCompetencies] = useState([]);
  const [studentId, setStudentId] = useState("");
  const [periods, setPeriods] = useState([]);
  const [scale, setScale] = useState([]);
  const [records, setRecords] = useState({});
  const [refresh, setRefresh] = useState(0);
  const [generating, setGenerating] = useState(false);
  const [open, setOpen] = useState([]);
  const [search, setSearch] = useState("");
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState({});
  const [saveError, setSaveError] = useState("");
  const savingRef = useRef(false);
  const hasChanges = Object.keys(dirty).length > 0;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [catalogError, setCatalogError] = useState("");
  const scores = records[studentId] || {};

  const selectedCourse = courses.find((item) => String(item.id_programacion_curso) === String(courseId));
  const teacher = teachers.find((item) => String(item.id_docente) === String(selectedCourse?.id_docente));
  const student = students.find((item) => String(item.id_estudiante) === String(studentId));
  const keys = useMemo(() => bimester === "final" ? competencies.map((competency) => `level-${competency.id_competencia}`) : Object.keys(scores).filter((key) => key.startsWith("capacity-")), [competencies, bimester, scores]);
  const completed = keys.filter((key) => scores[key]).length;
  const total = keys.length;
  const percentage = total ? Math.round((completed / total) * 100) : 0;
  const competencyLevel = (competency) => scores[`level-${competency.id_competencia}`] || "—";

  useEffect(() => {
    setPeriods([]); setScale([]); setBimester(""); setCatalogError("");
    if (!selection.anio) return;
    const controller = new AbortController();
    Promise.all([getBimestres(selection.anio, { signal: controller.signal }), getValoresEvaluacion({ signal: controller.signal })])
      .then(([items, values]) => { if (!controller.signal.aborted) { setPeriods(items.sort((a, b) => a.numero - b.numero)); setScale(values); } })
      .catch((err) => { if (err.name !== "AbortError") setCatalogError(err.message); });
    return () => controller.abort();
  }, [selection.anio]);

  useEffect(() => {
    setCourseId(""); setBimester(""); setCourses([]); setStudents([]); setStudentId(""); setCompetencies([]); setError("");
    if (!selection.seccion || !selection.anio) return;
    const controller = new AbortController();
    setBusy(true);
    Promise.all([
      getProgramacionSecciones({ id_seccion: selection.seccion, signal: controller.signal }),
      getMatriculas({ id_seccion: selection.seccion, estado: true, signal: controller.signal }),
      getCursos(selection.anio, { estado: true, signal: controller.signal }),
      getDocentes({ estado: true, signal: controller.signal }),
      getAlumnos({ estado: true, signal: controller.signal }),
    ]).then(async ([sectionPrograms, sectionEnrollments, courseCatalog, teacherList, studentList]) => {
      const programmedGroups = await Promise.all(sectionPrograms.map((program) => getProgramacionCursos({ id_programacion_seccion: program.id_programacion_seccion, estado: true, signal: controller.signal })));
      const catalog = new Map(courseCatalog.map((item) => [String(item.id_curso), item]));
      if (controller.signal.aborted) return;
      setCourses(programmedGroups.flat().map((program) => ({ ...catalog.get(String(program.id_curso)), ...program })).filter((item) => item.id_curso));
      setEnrollments(sectionEnrollments); setTeachers(teacherList); setAllStudents(studentList);
    }).catch((requestError) => { if (requestError.name !== "AbortError") setError(requestError.message); })
      .finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [selection.seccion, selection.anio]);

  useEffect(() => {
    setStudents([]); setStudentId(""); setCompetencies([]); setRecords({}); setOpen([]); setError("");
    if (!selectedCourse || !bimester) return;
    const controller = new AbortController();
    setBusy(true);
    Promise.all([
      getCompetencias({ id_curso: selectedCourse.id_curso, estado: true, signal: controller.signal }),
      getMatriculaCursos({ id_programacion_curso: selectedCourse.id_programacion_curso, estado: true, signal: controller.signal }),
    ]).then(async ([competencyList, courseEnrollments]) => {
      const firstCapacities = bimester !== "final" && competencyList[0] ? await getCapacidades({ id_competencia: competencyList[0].id_competencia, estado: true, signal: controller.signal }) : [];
      const configured = competencyList.map((item, index) => ({ ...item, capacities: index === 0 ? firstCapacities : [], capacitiesLoaded: index === 0 || bimester === "final" }));
      const enrollmentIds = new Set(courseEnrollments.map((item) => String(item.id_matricula)));
      const eligible = enrollments.filter((item) => enrollmentIds.has(String(item.id_matricula)));
      const studentIds = new Set(eligible.map((item) => String(item.id_estudiante)));
      const roster = allStudents.filter((item) => studentIds.has(String(item.id_estudiante))).map((item) => ({ ...item, id_matricula: eligible.find((enrollment) => String(enrollment.id_estudiante) === String(item.id_estudiante))?.id_matricula })).sort((a, b) => ["apellido_paterno", "apellido_materno", "nombres"].reduce((order, field) => order || (a[field] || "").localeCompare(b[field] || "", "es", { sensitivity: "base" }), 0));
      if (controller.signal.aborted) return;
      setCompetencies(configured); setOpen(configured[0] ? [String(configured[0].id_competencia)] : []); setStudents(roster); setStudentId(roster[0] ? String(roster[0].id_estudiante) : "");
    }).catch((requestError) => { if (requestError.name !== "AbortError") setError(requestError.message); })
      .finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [courseId, bimester, selectedCourse?.id_programacion_curso, enrollments, allStudents, scale, refresh]);

  useEffect(() => {
    const missing = competencies.filter((item) => open.includes(String(item.id_competencia)) && !item.capacitiesLoaded);
    if (bimester === "final" || !missing.length) return;
    const controller = new AbortController();
    async function loadOpened() {
      for (const item of missing) {
        const capacities = await getCapacidades({ id_competencia: item.id_competencia, estado: true, signal: controller.signal });
        if (controller.signal.aborted) return;
        setCompetencies((current) => current.map((record) => String(record.id_competencia) === String(item.id_competencia) ? { ...record, capacities, capacitiesLoaded: true } : record));
      }
    }
    loadOpened().catch((error) => { if (error.name !== "AbortError") setError(error.message); });
    return () => controller.abort();
  }, [open, competencies, bimester]);

  useEffect(() => {
    if (busy || !student || !selectedCourse || !bimester || Object.hasOwn(records, studentId)) return;
    const controller = new AbortController();
    setError("");
    getNotasMatriculaCurso({ id_matricula: student.id_matricula, id_curso: selectedCourse.id_curso, signal: controller.signal })
      .then((response) => {
        if (controller.signal.aborted) return;
        const values = { noteIds: {} };
        const code = (note) => note?.valor?.codigo || scale.find((value) => note?.id_valor != null && String(value.id_valor) === String(note.id_valor))?.codigo || "";
        (response.competencias || []).forEach((competency) => {
          const period = competency.bimestres?.find((item) => String(item.id_bimestre) === String(bimester));
          const note = bimester === "final" ? competency.nota_final : period?.nota_bimestre;
          values.noteIds[`level-${competency.id_competencia}`] = note?.id_evaluacion_competencia;
          values.noteIds[`comment-${competency.id_competencia}`] = note?.id_evaluacion_competencia;
          values[`level-${competency.id_competencia}`] = code(note);
          values[`comment-${competency.id_competencia}`] = note?.observacion || "";
          if (bimester !== "final") {
            (period?.capacidades || []).forEach((capacity) => {
              values.noteIds[`capacity-${capacity.id_capacidad}`] = capacity.nota_bimestre?.id_evaluacion_capacidad;
              values[`capacity-${capacity.id_capacidad}`] = code(capacity.nota_bimestre);
            });
          }
        });
        setRecords((current) => ({ ...current, [studentId]: values }));
      })
      .catch((requestError) => { if (!controller.signal.aborted) setError(requestError.message); });
    return () => controller.abort();
  }, [busy, student, studentId, selectedCourse, bimester, scale, records]);

  // Completa niveles vacíos al consultar capacidades ya calificadas, sin reemplazar notas registradas.
  useEffect(() => {
    if (bimester === "final" || saving) return;
    const updates = {};
    for (const competency of competencies) {
      const field = `level-${competency.id_competencia}`;
      if (scores[field] || !scores.noteIds?.[field] || dirty[studentId + ":" + field]) continue;
      const level = achievementFromCapacities(competency, scores);
      if (level) updates[field] = level;
    }
    if (!Object.keys(updates).length) return;
    setRecords(current => ({ ...current, [studentId]: { ...current[studentId], ...updates } }));
    setDirty(current => ({ ...current, ...Object.fromEntries(Object.keys(updates).map(field => [studentId + ":" + field, { studentId, field, readyAt: Date.now() }])) }));
  }, [competencies, scores, studentId, bimester, saving, dirty]);

  function updateScore(key, value) {
    const updates = scoreUpdates(competencies, scores, key, value);
    setRecords((current) => ({ ...current, [studentId]: { ...current[studentId], ...updates } }));
    const fields = Object.keys(updates).map(field => field.startsWith("comment-") ? field.replace("comment-", "level-") : field);
    setDirty((current) => ({ ...current, ...Object.fromEntries(fields.map(field => [studentId + ":" + field, { studentId, field, readyAt: Date.now() + (key.startsWith("comment-") ? 650 : 0) }])) }));
    setMessage("");
  }
  // Las respuestas anteriores no deben eliminar ediciones nuevas del mismo registro.
  async function saveChanges() {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    let failure = "";
    try {
      for (const [key, change] of Object.entries(dirty)) {
        if (change.readyAt > Date.now()) continue;
        try {
          const record = records[change.studentId];
          const id = record.noteIds?.[change.field];
          if (!id) throw new Error("Falta la plantilla de esta nota. Genera las plantillas antes de calificar.");
          const grade = record[change.field];
          const value = grade ? scale.find((item) => item.codigo === grade)?.id_valor : null;
          if (grade && value == null) throw new Error("La nota no corresponde a la escala disponible.");
          if (change.field.startsWith("capacity-")) {
            await actualizarNotaCapacidad({ id_evaluacion_capacidad: id, id_valor: value });
          } else {
            await actualizarNotaCompetencia({ id_evaluacion_competencia: id, id_valor: value, observacion: record[change.field.replace("level-", "comment-")] || null });
          }
          setDirty((current) => {
            if (current[key] !== change) return current;
            const next = { ...current }; delete next[key]; return next;
          });
        } catch (err) { failure = err.message || "No se pudo guardar el cambio."; }
      }
    } finally {
      setSaveError(failure);
      savingRef.current = false;
      setSaving(false);
    }
  }
  useEffect(() => {
    if (!hasChanges || saving || saveError) return;
    const nextAt = Math.min(...Object.values(dirty).map(change => change.readyAt));
    const timer = setTimeout(() => { void saveChanges(); }, Math.max(0, nextAt - Date.now()));
    return () => clearTimeout(timer);
  }, [dirty, records, scale, saving, saveError, hasChanges]);
  useEffect(() => {
    if (!hasChanges) return;
    const warn = (event) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [hasChanges]);

  async function generateTemplates() {
    setGenerating(true); setMessage(""); setError("");
    try {
      await generarPlantillasNotas(selection.anio);
      setMessage("Plantillas de evaluación preparadas para el año lectivo.");
      setRefresh((value) => value + 1);
    } catch (err) { setError(err.message); }
    finally { setGenerating(false); }
  }
  function studentState(id) {
    if (!Object.hasOwn(records, id)) return { count: 0, status: "Pendiente de consulta", final: false };
    const saved = records[id];
    const count = keys.filter((key) => saved[key]).length;
    const isFinal = total > 0 && count === total && competencies.every((item) => saved[`level-${item.id_competencia}`]);
    return { count, status: isFinal ? "Con notas" : count ? "Notas parciales" : "Sin notas", final: isFinal };
  }
  function moveStudent(offset) { const next = students.findIndex((item) => String(item.id_estudiante) === String(studentId)) + offset; if (students[next]) setStudentId(String(students[next].id_estudiante)); }
  const visibleStudents = students.filter((item) => fullName(item).toLocaleLowerCase("es").includes(search.toLocaleLowerCase("es")));
  const groupCompleted = students.filter((item) => studentState(item.id_estudiante).final).length;
  const studentIndex = students.findIndex((item) => String(item.id_estudiante) === String(studentId));
  const academicError = Object.values(academicErrors).find(Boolean);

  return <div className="evaluation-register">
    {assignedSelection ? reportTarget && createPortal(<ConsolidatedReportButton assignedSelection={assignedSelection} disabled={hasChanges || saving} />, reportTarget) : <div className="evaluation-actions"><ConsolidatedReportButton disabled={hasChanges || saving} /></div>}
    <section className="evaluation-setup evaluation-setup--api" aria-label="Datos de evaluación">
      {!assignedSelection && <>
      <label>Año lectivo<select value={selection.anio} disabled={hasChanges || saving || academicLoading.anios} onChange={(e) => selectAnio(e.target.value)}><option value="">Seleccionar</option>{lists.anios.map((item) => <option key={item.id_anio_lectivo} value={item.id_anio_lectivo}>{item.anio}</option>)}</select></label>
      <label>Nivel<select onFocus={() => openList("niveles")} value={selection.nivel} disabled={hasChanges || saving || !selection.anio || academicLoading.niveles} onChange={(e) => selectNivel(e.target.value)}><option value="">Seleccionar</option>{lists.niveles.map((item) => <option key={item.id_nivel} value={item.id_nivel}>{item.nombre}</option>)}</select></label>
      <label>Grado<select onFocus={() => openList("grados")} value={selection.grado} disabled={hasChanges || saving || !selection.nivel || academicLoading.grados} onChange={(e) => selectGrado(e.target.value)}><option value="">Seleccionar</option>{lists.grados.map((item) => <option key={item.id_grado} value={item.id_grado}>{item.nombre}</option>)}</select></label>
      <label>Sección<select onFocus={() => openList("secciones")} value={selection.seccion} disabled={hasChanges || saving || !selection.grado || academicLoading.secciones} onChange={(e) => selectSeccion(e.target.value)}><option value="">Seleccionar</option>{lists.secciones.map((item) => <option key={item.id_seccion} value={item.id_seccion}>{item.nombre}</option>)}</select></label>
      </>}
      <label>Bimestre<select value={bimester} disabled={hasChanges || saving || !selection.seccion || Boolean(catalogError)} onChange={(e) => setBimester(e.target.value)}><option value="">Seleccionar bimestre</option>{periods.map((period) => <option key={period.id_bimestre} value={period.id_bimestre}>{period.nombre}</option>)}<option value="final">Notas finales</option></select></label>
      <label>Curso<select value={courseId} disabled={hasChanges || saving || !selection.seccion || busy} onChange={(e) => setCourseId(e.target.value)}><option value="">Seleccionar curso</option>{courses.map((item) => <option key={item.id_programacion_curso} value={item.id_programacion_curso}>{item.nombre}</option>)}</select></label>
      {selectedCourse && <div className="evaluation-teacher"><span>Docente responsable</span><strong>{teacher ? fullName(teacher) : "Sin docente asignado"}</strong></div>}
    </section>
    {!assignedSelection && <section className="evaluation-actions"><div><small>Prepara los registros vacíos de evaluación del año seleccionado.</small>{message && <p>{message}</p>}</div><button disabled={hasChanges || saving || !selection.anio || generating || busy || Boolean(catalogError) || academicLoading.anios} onClick={generateTemplates}>{generating ? "Preparando..." : "Generar plantillas de notas"}</button></section>}
    {(error || catalogError || academicError) && <p className="parameter-feedback is-error">{error || catalogError || academicError}</p>}
    {!selectedCourse ? <section className="evaluation-welcome"><span><ChevronRight size={20} /></span><div><strong>Completa la selección académica</strong><p>Los cursos programados para la sección aparecerán automáticamente.</p></div></section> : !bimester ? <section className="evaluation-welcome"><span><ChevronRight size={20} /></span><div><strong>Selecciona un bimestre</strong><p>Alumnos, competencias y capacidades se habilitarán para el periodo elegido.</p></div></section> : busy ? <LoadingBar /> : !competencies.length ? <section className="evaluation-welcome"><div><strong>Este curso no tiene competencias configuradas</strong><p>Regístralas primero desde Plan de evaluación.</p></div></section> : !students.length ? <section className="evaluation-welcome"><div><strong>No hay alumnos asignados a este curso</strong><p>Genera la asignación desde Matrícula → Asignar cursos.</p></div></section> : <>
      <section className="evaluation-group-progress"><span>Avance de alumnos consultados</span><strong>{groupCompleted} de {students.length} alumnos con notas en {bimester === "final" ? "competencias" : "capacidades y competencias"}</strong><div><span style={{ width: `${students.length ? Math.round(groupCompleted / students.length * 100) : 0}%` }} /></div></section>
      <div className="evaluation-workspace"><aside className="student-roster"><div className="student-roster__heading"><div><strong>Alumnos</strong><span>{students.length} matriculados en el curso</span></div><span>{groupCompleted}/{students.length}</span></div><label className="student-roster__search"><Search size={15} /><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar alumno" /></label><div className="student-roster__list">{visibleStudents.map((item) => { const name = studentName(item); const state = studentState(item.id_estudiante); return <button className={String(studentId) === String(item.id_estudiante) ? "is-active" : ""} onClick={() => setStudentId(String(item.id_estudiante))} key={item.id_estudiante}><span className="student-roster__avatar">{name.split(" ").slice(0, 2).map((part) => part[0]).join("")}</span><span><strong>{name}</strong><small className={state.final ? "is-complete" : state.count ? "is-progress" : ""}>{state.status}{state.count > 0 && !state.final ? ` · ${state.count}/${total}` : ""}</small></span>{state.final ? <CheckCircle2 size={16} /> : <span className="student-roster__number">{students.indexOf(item) + 1}</span>}</button>; })}</div></aside>
      <div className="evaluation-student-panel"><section className="evaluation-toolbar"><div className="evaluation-current-student"><span>Alumno {studentIndex + 1} de {students.length}</span><strong>{studentName(student)}</strong><div><button disabled={studentIndex <= 0} onClick={() => moveStudent(-1)} aria-label="Alumno anterior"><ChevronLeft size={16} /></button><button disabled={studentIndex >= students.length - 1} onClick={() => moveStudent(1)} aria-label="Alumno siguiente"><ChevronRight size={16} /></button></div></div><div className="evaluation-progress"><div><span>Avance</span><strong>{completed} de {total} {bimester === "final" ? "competencias" : "capacidades"}</strong></div><div className="evaluation-progress__track"><span style={{ width: `${percentage}%` }} /></div><small>{percentage}% completado</small></div><div className="evaluation-result"><span>Consulta</span><strong>{bimester === "final" ? "Notas finales" : periods.find((period) => String(period.id_bimestre) === String(bimester))?.nombre}</strong></div></section>
      <div className="evaluation-hint"><span>Escala</span>{scale.map((item) => item.codigo).map((item) => <Grade key={item} value={item} />)}<small>{Object.hasOwn(records, studentId) ? "Cada cambio se guarda automáticamente. Puedes seguir calificando mientras se guarda. Si faltan registros, genera las plantillas del año." : error ? "No se pudieron cargar las notas." : <LoadingBar />}</small></div>
      <section className="competency-list">{competencies.map((competency, index) => { const id = String(competency.id_competencia); const isOpen = open.includes(id); const complete = Boolean(scores[`level-${competency.id_competencia}`]) && (bimester === "final" || competency.capacitiesLoaded && competency.capacities.every((capacity) => scores[`capacity-${capacity.id_capacidad}`])); return <article className={`competency-card ${isOpen ? "is-open" : ""}`} key={id}><div className="competency-card__heading" role="button" tabIndex={0} onClick={() => setOpen((current) => isOpen ? current.filter((item) => item !== id) : [...current, id])} onKeyDown={(event) => { if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) event.currentTarget.click(); }}><span className="competency-card__number">{index + 1}</span><span><small>{competency.codigo || `Competencia ${index + 1}`}</small><strong>{competency.descripcion}</strong></span>{complete && <span className="competency-complete"><Check size={13} /> Completa</span>}<label className="competency-achievement" onClick={(event) => event.stopPropagation()}><small>Nivel de logro <em>{bimester === "final" ? "Editable" : "Automático y editable"}</em></small><select disabled={!scores.noteIds?.[`level-${id}`]} value={competencyLevel(competency) === "—" ? "" : competencyLevel(competency)} onChange={(event) => updateScore(`level-${id}`, event.target.value)}><option value="">Sin nota</option>{scale.map((item) => item.codigo).map((value) => <option key={value}>{value}</option>)}</select></label>{isOpen ? <ChevronDown size={18} /> : <ChevronRight size={18} />}</div>{isOpen && <div className="capacity-table">{bimester === "final" ? <p>Las notas finales se registran por competencia.</p> : <>{!competency.capacitiesLoaded && <LoadingBar />}<div className="capacity-table__head"><span>Capacidad</span><span>Calificación</span></div>{competency.capacities.map((capacity, capacityIndex) => { const key = `capacity-${capacity.id_capacidad}`; return <div className="capacity-row" key={capacity.id_capacidad}><div><small>Capacidad {capacityIndex + 1}</small><strong>{capacity.descripcion}</strong></div><div className="score-options">{scale.map((item) => item.codigo).map((value) => <button disabled={!scores.noteIds?.[key]} aria-label={`${capacity.descripcion}: ${value}`} className={scores[key] === value ? "is-selected" : ""}  onClick={() => updateScore(key, scores[key] === value ? "" : value)} key={value}>{value}</button>)}</div></div>; })}</>}<label className="competency-conclusion"><span>Conclusión descriptiva <small>Opcional</small></span><textarea disabled={!scores.noteIds?.[`comment-${id}`]} value={scores[`comment-${id}`] || ""} onChange={(event) => updateScore(`comment-${id}`, event.target.value)} placeholder="Escribe una observación sobre el desempeño del alumno en esta competencia..." maxLength={500} /><small>{(scores[`comment-${id}`] || "").length}/500</small></label></div>}</article>; })}</section>
      <footer className="evaluation-actions"><div role="status" aria-live="polite"><small>{saveError ? "Hay cambios sin guardar." : hasChanges ? `Guardando: ${Object.keys(dirty).length} registros pendientes. Puedes seguir calificando.` : "Todos los cambios están guardados."}</small>{saveError && <p className="parameter-feedback is-error">{saveError} Los cambios pendientes se conservan; reintenta antes de salir.</p>}</div>{saveError && <button disabled={saving} onClick={() => setSaveError("")}>Reintentar guardado</button>}</footer></div></div>
    </>}

  </div>;
}
