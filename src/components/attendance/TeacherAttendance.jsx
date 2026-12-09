import LoadingBar from "../LoadingBar.jsx";
import { useEffect, useState } from "react";
import { getProgramacionSecciones } from "../../services/programacionSecciones.service";
import AttendanceWorkspace from "./AttendanceWorkspace";

export default function TeacherAttendance({ docente, children, initialSection, summaryActions }) {
  const [sections, setSections] = useState([]);
  const [selected, setSelected] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const teacherId = docente?.id_docente;

  useEffect(() => {
    const controller = new AbortController();
    setSections([]);
    setSelected("");
    setError("");
    setLoading(true);
    async function load() {
      if (!teacherId) return;
      const programs = await getProgramacionSecciones({ id_docente_responsable: teacherId, signal: controller.signal });
      // Una sola llamada: cada programación ya trae sección, grado, nivel y año lectivo.
      const seen = new Set();
      const records = programs
        .filter(item => String(item.id_docente_responsable) === String(teacherId))
        .map(item => {
          const { seccion: section, grado: grade, nivel: level, anio_lectivo: year } = item;
          if (![section, grade, level, year].every(Boolean)) return null;
          if (level.id_anio_lectivo == null) return null;
          if ([section, grade, level, year].some(entity => entity.estado === false)) return null;
          if (seen.has(section.id_seccion)) return null;
          seen.add(section.id_seccion);
          return {
            anio: String(year.id_anio_lectivo), nivel: String(level.id_nivel),
            grado: String(grade.id_grado), seccion: String(section.id_seccion),
            year: Number(year.anio),
            label: `${year.anio} · ${level.nombre} · ${grade.nombre} · ${section.nombre}`,
          };
        });
      if (controller.signal.aborted) return;
      const assigned = records.filter(Boolean).sort((a, b) => b.year - a.year || a.label.localeCompare(b.label, "es"));
      setSections(assigned);
      let remembered;
      try { remembered = sessionStorage.getItem(`miguel_teacher_section_${teacherId}`); } catch { /* Sin almacenamiento. */ }
      const preferred = String(initialSection || remembered || "");
      setSelected(assigned.find(item => item.seccion === preferred)?.seccion || assigned[0]?.seccion || "");
    }
    load().catch(err => {
      if (!controller.signal.aborted) setError(err.message || "No se pudo cargar tu sección asignada.");
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [teacherId, initialSection]);

  useEffect(() => {
    if (!teacherId || !selected) return;
    try { sessionStorage.setItem(`miguel_teacher_section_${teacherId}`, selected); } catch { /* La selección sigue disponible en memoria. */ }
  }, [teacherId, selected]);

  if (loading) return <div className="teacher-section-loading" role="status"><p>Cargando tu sección asignada…</p><LoadingBar label="Cargando sección asignada" /></div>;
  if (error) return <p role="alert">{error}</p>;
  if (!teacherId) return <p role="status">Tu usuario no está vinculado a un docente. Solicita al administrador que revise la vinculación.</p>;
  if (!sections.length) return <p role="status">No tienes una sección activa asignada como docente responsable con un año lectivo asociado. Solicita al administrador que revise la programación de secciones.</p>;
  const selection = sections.find(item => item.seccion === selected);
  return <>
    <section className="teacher-section-summary" aria-label="Sección asignada">
      <span className="teacher-section-summary__label">{sections.length === 1 ? "Tu sección" : "Tus secciones"}</span>
      {sections.length === 1 ? <p className="teacher-section-summary__value">{selection?.label}</p> :
        <div className="teacher-section-options">{sections.map(item => <button type="button" key={item.seccion} aria-pressed={item.seccion === selected} onClick={() => setSelected(item.seccion)}>{item.label}</button>)}</div>}
      {summaryActions}
    </section>
    {selection && (children ? children(selection) : <AttendanceWorkspace selection={selection} />)}
  </>;
}
