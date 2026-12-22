import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FileSpreadsheet, X } from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { getProgramacionSecciones } from "../../services/programacionSecciones.service";
import { getProgramacionCursos } from "../../services/programacionCursos.service";
import { getCursos } from "../../services/cursos.service";
import { getMatriculas } from "../../services/matriculas.service";
import { getMatriculaCursos } from "../../services/matriculaCursos.service";
import { getAlumnos } from "../../services/alumnos.service";
import { getCompetencias } from "../../services/competencias.service";
import { getCapacidades } from "../../services/capacidades.service";
import { getDocentes } from "../../services/docentes.service";
import { getBimestres, getValoresEvaluacion, getNotasMatriculaCurso } from "../../services/notas.service";
import { collectConsolidatedGrades, consolidatedFilename, consolidatedWorkbook, reportSections } from "../../utils/consolidatedGrades.js";
import { detailedGradesFilename, detailedGradesWorkbook } from "../../utils/detailedGradesWorkbook.js";
import { defaultTrajectoryPeriod, educationalTrajectoryDocument, trajectoryFilename } from "../../utils/educationalTrajectory.js";
import "../attendance/attendance-report.css";

const api = { getProgramacionSecciones, getProgramacionCursos, getCursos, getMatriculas, getMatriculaCursos, getAlumnos, getCompetencias, getCapacidades, getDocentes, getValoresEvaluacion, getNotasMatriculaCurso };

function WordIcon({ size = 17, ...props }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" {...props}><path d="M8 2h9l5 5v15H8z" fill="#185ABD" /><path d="M17 2v6h5M12 12h7M12 16h7" stroke="white" strokeWidth="1.5" /><rect x="1" y="7" width="13" height="14" rx="1.5" fill="#103F91" /><path d="m3.5 11 1.6 6 2.3-4.5L9.5 17l1.5-6" stroke="white" strokeWidth="1.5" strokeLinejoin="round" /></svg>;
}

export function GradesReportButtons(props) {
  return <div className="grades-report-buttons"><ConsolidatedReportButton {...props} /><ConsolidatedReportButton {...props} format="detailed" /><ConsolidatedReportButton {...props} format="trajectory" /></div>;
}

export default function ConsolidatedReportButton({ assignedSelection, disabled, format = "siagie" }) {
  const detailed = format === "detailed";
  const trajectory = format === "trajectory";
  const Icon = trajectory ? WordIcon : FileSpreadsheet;
  const id = useId();
  const { role } = useAuth();
  const [open, setOpen] = useState(false);
  const [sections, setSections] = useState([]);
  const [sectionKey, setSectionKey] = useState("");
  const [filters, setFilters] = useState({ anio: "", nivel: "", grado: "" });
  const [periods, setPeriods] = useState([]);
  const [periodId, setPeriodId] = useState("");
  const [loadingSections, setLoadingSections] = useState(false);
  const [loadingPeriods, setLoadingPeriods] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [exportStage, setExportStage] = useState("collecting");
  const [error, setError] = useState("");
  const dialogRef = useRef(null);
  const exportRef = useRef(null);
  const section = role === "admin" ? sections.find(item => item.key === sectionKey) : assignedSelection;
  const period = periods.find(item => String(item.id_bimestre) === periodId);

  useEffect(() => () => exportRef.current?.abort(), []);

  useEffect(() => {
    if (!busy) return;
    const started = performance.now();
    // Estimación visual: no alcanza el 100 % hasta que el archivo está listo.
    const timer = setInterval(() => {
      const estimated = Math.min(90, Math.round(95 * (1 - Math.exp(-(performance.now() - started) / 18000))));
      setProgress(current => Math.max(current, estimated));
    }, 400);
    return () => clearInterval(timer);
  }, [busy]);

  useEffect(() => {
    if (!open || role !== "admin") return;
    const controller = new AbortController();
    setLoadingSections(true); setSections([]); setSectionKey(""); setFilters({ anio: "", nivel: "", grado: "" }); setError("");
    getProgramacionSecciones({ signal: controller.signal }).then(programs => {
      if (!controller.signal.aborted) setSections(trajectory ? reportSections(programs).map(item => {
        const program = programs.find(program => String(program.seccion?.id_seccion) === item.seccion && String(program.anio_lectivo?.id_anio_lectivo) === item.anio);
        return { ...item, nivel: String(program.nivel.id_nivel), grado: String(program.grado.id_grado), levelName: program.nivel.nombre, gradeName: program.grado.nombre, sectionName: program.seccion.nombre };
      }) : reportSections(programs));
    }).catch(err => {
      if (!controller.signal.aborted) setError(err.message || "No se pudieron cargar las secciones.");
    }).finally(() => { if (!controller.signal.aborted) setLoadingSections(false); });
    return () => controller.abort();
  }, [open, role, trajectory]);

  useEffect(() => {
    setPeriods([]); setPeriodId("");
    if (!open || !section?.anio) { setLoadingPeriods(false); return; }
    const controller = new AbortController();
    setLoadingPeriods(true); setError("");
    getBimestres(section.anio, { signal: controller.signal }).then(items => {
      if (!controller.signal.aborted) {
        setPeriods([...items].sort((a, b) => a.numero - b.numero));
        if (trajectory) setPeriodId(String(defaultTrajectoryPeriod(items)?.id_bimestre || ""));
      }
    }).catch(err => {
      if (!controller.signal.aborted) setError(err.message || "No se pudieron cargar los bimestres.");
    }).finally(() => { if (!controller.signal.aborted) setLoadingPeriods(false); });
    return () => controller.abort();
  }, [open, section?.anio, section?.seccion, trajectory]);

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialogRef.current?.focus();
    const onKey = event => {
      if (event.key === "Escape") {
        event.stopPropagation();
        if (!busy) setOpen(false);
      }
      if (event.key !== "Tab") return;
      const controls = [...dialogRef.current.querySelectorAll("button:not(:disabled), select:not(:disabled)")];
      const first = controls[0], last = controls.at(-1);
      if (!first) { event.preventDefault(); return; }
      if (event.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.current)) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || document.activeElement === dialogRef.current)) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      document.body.style.overflow = overflow;
      previous?.focus();
    };
  }, [open, busy]);

  async function exportReport() {
    if (!section || !period || busy || disabled) return;
    const controller = new AbortController();
    exportRef.current = controller;
    setProgress(0); setExportStage("collecting"); setBusy(true); setError("");
    try {
      const reports = await collectConsolidatedGrades(section, period, api, controller.signal, { detailed, trajectory });
      if (controller.signal.aborted) return;
      setExportStage("workbook"); setProgress(95);
      const buffer = await (trajectory ? educationalTrajectoryDocument : detailed ? detailedGradesWorkbook : consolidatedWorkbook)(reports, section, period);
      if (controller.signal.aborted) return;
      const url = URL.createObjectURL(new Blob([buffer], { type: trajectory ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
      const link = document.createElement("a");
      link.href = url; link.download = (trajectory ? trajectoryFilename : detailed ? detailedGradesFilename : consolidatedFilename)(section, period);
      document.body.append(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setProgress(100); setExportStage("complete");
      await new Promise(resolve => setTimeout(resolve, 400));
      if (!controller.signal.aborted) setOpen(false);
    } catch (err) {
      if (!controller.signal.aborted) setError(err.message || "No se pudo generar el reporte. Intenta nuevamente.");
    } finally {
      if (!controller.signal.aborted) setBusy(false);
      exportRef.current = null;
    }
  }

  return <>
    <button className="screen-excel-button" type="button" disabled={disabled || (role !== "admin" && !assignedSelection)} onClick={() => { setError(""); setOpen(true); }} title={disabled ? "Espera a que terminen de guardarse las notas." : "Exportar las calificaciones de todos los cursos por bimestre"}><Icon size={17} aria-hidden="true" /><span>{trajectory ? "Ficha de trayectoria educativa" : detailed ? "Generar Reporte Consolidado" : "Generar Reporte SIAGIE"}</span></button>
    {open && createPortal(<div className="report-modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !busy) setOpen(false); }}>
      <div className={`report-modal${trajectory ? " report-modal--trajectory" : ""}`} role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} tabIndex={-1} ref={dialogRef} aria-busy={busy}>
        <header><h2 id={`${id}-title`}>{trajectory ? "Ficha de trayectoria educativa" : detailed ? "Reporte consolidado de evaluación" : "Reporte SIAGIE de calificaciones"}</h2><button type="button" aria-label="Cerrar" disabled={busy} onClick={() => setOpen(false)}><X size={18} /></button></header>
        {role === "admin" && trajectory && <>
          <label>Año lectivo<select value={filters.anio} disabled={loadingSections || busy} onChange={event => { setFilters({ anio: event.target.value, nivel: "", grado: "" }); setSectionKey(""); }}><option value="">Seleccionar año</option>{[...new Map(sections.map(item => [item.anio, item.year])).entries()].map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          <label>Nivel<select value={filters.nivel} disabled={!filters.anio || busy} onChange={event => { setFilters(current => ({ ...current, nivel: event.target.value, grado: "" })); setSectionKey(""); }}><option value="">Seleccionar nivel</option>{[...new Map(sections.filter(item => item.anio === filters.anio).map(item => [item.nivel, item.levelName])).entries()].map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          <label>Grado<select value={filters.grado} disabled={!filters.nivel || busy} onChange={event => { setFilters(current => ({ ...current, grado: event.target.value })); setSectionKey(""); }}><option value="">Seleccionar grado</option>{[...new Map(sections.filter(item => item.anio === filters.anio && item.nivel === filters.nivel).map(item => [item.grado, item.gradeName])).entries()].map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        </>}
        {role === "admin" ? <label>Sección<select value={sectionKey} disabled={loadingSections || busy || (trajectory && !filters.grado)} onChange={event => setSectionKey(event.target.value)}>
          <option value="">{loadingSections ? "Cargando secciones…" : !sections.length ? "Sin secciones disponibles" : "Seleccionar sección"}</option>
          {sections.filter(item => !trajectory || (item.anio === filters.anio && item.nivel === filters.nivel && item.grado === filters.grado)).map(item => <option key={item.key} value={item.key}>{trajectory ? item.sectionName : item.label}</option>)}
        </select></label> : <p className="report-modal-hint">Sección: {section?.label}</p>}
        <label>Bimestre<select value={periodId} disabled={!section || loadingPeriods || busy} onChange={event => setPeriodId(event.target.value)}>
          <option value="">{loadingPeriods ? "Cargando bimestres…" : section && !periods.length ? "Sin bimestres disponibles" : "Seleccionar bimestre"}</option>
          {periods.map(item => <option key={item.id_bimestre} value={item.id_bimestre}>{item.nombre}</option>)}
        </select></label>
        <p className="report-modal-hint">{trajectory ? "Un solo Word con una ficha por cada alumno de la sección, usando la plantilla original. Incluye datos generales disponibles y las calificaciones de todos los cursos del bimestre seleccionado. Los demás apartados quedan vacíos." : detailed ? "Una copia de la plantilla original, con una hoja por curso, capacidades, niveles de logro, resumen estadístico y conclusiones descriptivas. Las competencias transversales se incluyen cuando están configuradas en el curso." : "Un archivo Excel con una hoja por curso. Incluye apellidos y nombres en orden alfabético, nivel de logro y conclusión descriptiva por competencia."}</p>
        {error && <p className="report-modal-error" role="alert">{error}</p>}
        {busy && <div className="report-export-progress">
          <div className="report-export-progress__heading"><span id={`${id}-progress`}>{exportStage === "complete" ? (trajectory ? "Word listo" : "Excel listo") : exportStage === "workbook" ? (trajectory ? "Preparando archivo Word…" : "Preparando archivo Excel…") : "Consultando las notas de todos los cursos…"}</span><strong aria-hidden="true">{progress}%</strong></div>
          <div className="report-export-progress__track" role="progressbar" aria-labelledby={`${id}-progress`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress} aria-valuetext={exportStage === "complete" ? (trajectory ? "Word listo" : "Excel listo") : `${progress}% estimado`}><span style={{ width: `${progress}%` }} /></div>
          <p className="report-modal-hint" role="status">{exportStage === "complete" ? "La descarga está lista." : "Progreso estimado. El tiempo puede variar según la sección y la conexión."}</p>
        </div>}
        <footer><button type="button" className="secondary" disabled={busy} onClick={() => setOpen(false)}>Cancelar</button><button type="button" disabled={busy || disabled || loadingSections || loadingPeriods || !section || !period} onClick={exportReport}>{busy ? "Generando…" : (trajectory ? "Generar Word" : "Exportar Excel")}</button></footer>
      </div>
    </div>, document.body)}
  </>;
}
