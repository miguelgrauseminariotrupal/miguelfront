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
import "../attendance/attendance-report.css";

const api = { getProgramacionSecciones, getProgramacionCursos, getCursos, getMatriculas, getMatriculaCursos, getAlumnos, getCompetencias, getCapacidades, getDocentes, getValoresEvaluacion, getNotasMatriculaCurso };

export function GradesReportButtons(props) {
  return <div className="grades-report-buttons"><ConsolidatedReportButton {...props} /><ConsolidatedReportButton {...props} format="detailed" /></div>;
}

export default function ConsolidatedReportButton({ assignedSelection, disabled, format = "siagie" }) {
  const detailed = format === "detailed";
  const id = useId();
  const { role } = useAuth();
  const [open, setOpen] = useState(false);
  const [sections, setSections] = useState([]);
  const [sectionKey, setSectionKey] = useState("");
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
    setLoadingSections(true); setSections([]); setSectionKey(""); setError("");
    getProgramacionSecciones({ signal: controller.signal }).then(programs => {
      if (!controller.signal.aborted) setSections(reportSections(programs));
    }).catch(err => {
      if (!controller.signal.aborted) setError(err.message || "No se pudieron cargar las secciones.");
    }).finally(() => { if (!controller.signal.aborted) setLoadingSections(false); });
    return () => controller.abort();
  }, [open, role]);

  useEffect(() => {
    setPeriods([]); setPeriodId("");
    if (!open || !section?.anio) { setLoadingPeriods(false); return; }
    const controller = new AbortController();
    setLoadingPeriods(true); setError("");
    getBimestres(section.anio, { signal: controller.signal }).then(items => {
      if (!controller.signal.aborted) setPeriods([...items].sort((a, b) => a.numero - b.numero));
    }).catch(err => {
      if (!controller.signal.aborted) setError(err.message || "No se pudieron cargar los bimestres.");
    }).finally(() => { if (!controller.signal.aborted) setLoadingPeriods(false); });
    return () => controller.abort();
  }, [open, section?.anio, section?.seccion]);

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
      const reports = await collectConsolidatedGrades(section, period, api, controller.signal, { detailed });
      if (controller.signal.aborted) return;
      setExportStage("workbook"); setProgress(95);
      const buffer = await (detailed ? detailedGradesWorkbook : consolidatedWorkbook)(reports, section, period);
      if (controller.signal.aborted) return;
      const url = URL.createObjectURL(new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
      const link = document.createElement("a");
      link.href = url; link.download = (detailed ? detailedGradesFilename : consolidatedFilename)(section, period);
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
    <button className="screen-excel-button" type="button" disabled={disabled || (role !== "admin" && !assignedSelection)} onClick={() => { setError(""); setOpen(true); }} title={disabled ? "Espera a que terminen de guardarse las notas." : "Exportar las calificaciones de todos los cursos por bimestre"}><FileSpreadsheet size={17} aria-hidden="true" /><span>{detailed ? "Generar Reporte Consolidado" : "Generar Reporte SIAGIE"}</span></button>
    {open && createPortal(<div className="report-modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !busy) setOpen(false); }}>
      <div className="report-modal" role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} tabIndex={-1} ref={dialogRef} aria-busy={busy}>
        <header><h2 id={`${id}-title`}>{detailed ? "Reporte consolidado de evaluación" : "Reporte SIAGIE de calificaciones"}</h2><button type="button" aria-label="Cerrar" disabled={busy} onClick={() => setOpen(false)}><X size={18} /></button></header>
        {role === "admin" ? <label>Sección<select value={sectionKey} disabled={loadingSections || busy} onChange={event => setSectionKey(event.target.value)}>
          <option value="">{loadingSections ? "Cargando secciones…" : !sections.length ? "Sin secciones disponibles" : "Seleccionar sección"}</option>
          {sections.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}
        </select></label> : <p className="report-modal-hint">Sección: {section?.label}</p>}
        <label>Bimestre<select value={periodId} disabled={!section || loadingPeriods || busy} onChange={event => setPeriodId(event.target.value)}>
          <option value="">{loadingPeriods ? "Cargando bimestres…" : section && !periods.length ? "Sin bimestres disponibles" : "Seleccionar bimestre"}</option>
          {periods.map(item => <option key={item.id_bimestre} value={item.id_bimestre}>{item.nombre}</option>)}
        </select></label>
        <p className="report-modal-hint">{detailed ? "Una copia de la plantilla original, con una hoja por curso, capacidades, niveles de logro, resumen estadístico y conclusiones descriptivas. Las competencias transversales se incluyen cuando están configuradas en el curso." : "Un archivo Excel con una hoja por curso. Incluye apellidos y nombres en orden alfabético, nivel de logro y conclusión descriptiva por competencia."}</p>
        {error && <p className="report-modal-error" role="alert">{error}</p>}
        {busy && <div className="report-export-progress">
          <div className="report-export-progress__heading"><span id={`${id}-progress`}>{exportStage === "complete" ? "Excel listo" : exportStage === "workbook" ? "Preparando archivo Excel…" : "Consultando las notas de todos los cursos…"}</span><strong aria-hidden="true">{progress}%</strong></div>
          <div className="report-export-progress__track" role="progressbar" aria-labelledby={`${id}-progress`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress} aria-valuetext={exportStage === "complete" ? "Excel listo" : `${progress}% estimado`}><span style={{ width: `${progress}%` }} /></div>
          <p className="report-modal-hint" role="status">{exportStage === "complete" ? "La descarga está lista." : "Progreso estimado. El tiempo puede variar según la sección y la conexión."}</p>
        </div>}
        <footer><button type="button" className="secondary" disabled={busy} onClick={() => setOpen(false)}>Cancelar</button><button type="button" disabled={busy || disabled || loadingSections || loadingPeriods || !section || !period} onClick={exportReport}>{busy ? "Generando…" : "Exportar Excel"}</button></footer>
      </div>
    </div>, document.body)}
  </>;
}
