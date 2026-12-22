import { compareStudents } from "./consolidatedGrades.js";

const NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const children = (node, tag) => [...node.children].filter(item => item.tagName === `w:${tag}`);
const text = node => [...node.getElementsByTagName("w:t")].map(item => item.textContent).join("");
const name = student => [student.nombres, student.apellido_paterno, student.apellido_materno].filter(Boolean).join(" ");
export const trajectoryFilename = (section, period) => `Ficha de trayectoria educativa - ${section.label} - ${period.nombre}`.replace(/[\\/:*?"<>|\x00-\x1f]/g, "-") + ".docx";
export function defaultTrajectoryPeriod(periods) {
  return periods.find(item => Number(item.numero) === 4) || [...periods].sort((a, b) => Number(b.numero) - Number(a.numero))[0];
}

// Edad al cierre del año escolar del reporte, nunca a la fecha de la descarga.
export function trajectoryAge(birthDate, year) {
  if (!birthDate || !Number.isInteger(Number(year))) return "";
  const match = String(birthDate).match(/^(\d{4})-(\d{2})-(\d{2})(?:T.*)?$/);
  if (!match) return "";
  const [, y, m, d] = match.map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  const age = Number(year) - y;
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d && age >= 0 && age <= 120 ? String(age) : "";
}

export async function educationalTrajectoryDocument({ reports, roster, program }, section, period, { templateBuffer } = {}) {
  if (!roster.length) throw new Error("No hay alumnos matriculados en esta sección.");
  const { default: JSZip } = await import("jszip");
  if (!templateBuffer) {
    const response = await fetch(new URL("../assets/educational-trajectory-base.docx", import.meta.url));
    if (!response.ok) throw new Error("No se pudo cargar la plantilla Word.");
    templateBuffer = await response.arrayBuffer();
  }
  const zip = await JSZip.loadAsync(templateBuffer);
  const document = new DOMParser().parseFromString(await zip.file("word/document.xml").async("string"), "application/xml");
  const body = document.getElementsByTagName("w:body")[0];
  if (!body || document.getElementsByTagName("parsererror").length) throw new Error("La plantilla Word no es válida.");
  const original = [...body.children];
  const start = original.findIndex(item => text(item).startsWith("FICHA DE TRAYECTORIA"));
  const end = original.findIndex((item, index) => index > start && text(item).trim() === "Docente Tutor");
  if (start < 0 || end < 0) throw new Error("No se encontró la ficha completa en la plantilla Word.");
  const template = original.slice(start, end + 1);
  const sectionProperties = children(body, "sectPr")[0]?.cloneNode(true);
  const numbering = new DOMParser().parseFromString(await zip.file("word/numbering.xml").async("string"), "application/xml");
  const definitions = new Map([...numbering.getElementsByTagName("w:num")].map(item => [item.getAttribute("w:numId"), item]));
  let nextNumberId = Math.max(...[...definitions.keys()].map(Number)) + 1;
  const element = tag => document.createElementNS(NS, `w:${tag}`);
  function fill(node, value) {
    // Conserva los estilos del párrafo/celda y elimina los textos de muestra.
    const paragraph = node.tagName === "w:p" ? node : node.getElementsByTagName("w:p")[0];
    const runStyle = paragraph?.getElementsByTagName("w:rPr")[0]?.cloneNode(true);
    [...node.getElementsByTagName("w:t")].forEach(item => item.remove());
    if (!paragraph || value === "" || value == null) return;
    const run = element("r");
    if (runStyle) run.appendChild(runStyle);
    String(value).split("\n").forEach((line, index) => {
      if (index) run.appendChild(element("br"));
      const content = element("t");
      content.setAttribute("xml:space", "preserve");
      content.textContent = line;
      run.appendChild(content);
    });
    paragraph.appendChild(run);
  }
  body.replaceChildren();
  const year = program?.anio_lectivo?.anio || section.year;
  const grade = program?.grado?.nombre || section.gradeName || "";
  for (const [studentIndex, student] of [...roster].sort(compareStudents).entries()) {
    if (studentIndex) {
      const paragraph = element("p"), run = element("r"), br = element("br");
      br.setAttribute("w:type", "page"); run.appendChild(br); paragraph.appendChild(run); body.appendChild(paragraph);
    }
    const nodes = template.map(item => item.cloneNode(true));
    const numberIds = new Map();
    // El original trae identificadores de párrafo y marcadores repetidos.
    for (const node of nodes) {
      for (const item of [node, ...node.getElementsByTagName("*")]) {
        item.removeAttribute("w14:paraId"); item.removeAttribute("w14:textId");
      }
      for (const tag of ["bookmarkStart", "bookmarkEnd", "lastRenderedPageBreak"]) [...node.getElementsByTagName(`w:${tag}`)].forEach(item => item.remove());
      for (const numId of node.getElementsByTagName("w:numId")) {
        const oldId = numId.getAttribute("w:val");
        if (!numberIds.has(oldId) && definitions.has(oldId)) {
          const newId = String(nextNumberId++), definition = definitions.get(oldId).cloneNode(true);
          definition.setAttribute("w:numId", newId);
          definition.removeAttribute("w16cid:durableId");
          const override = numbering.createElementNS(NS, "w:lvlOverride"), startAt = numbering.createElementNS(NS, "w:startOverride");
          override.setAttribute("w:ilvl", "0"); startAt.setAttribute("w:val", "1"); override.appendChild(startAt); definition.appendChild(override);
          numbering.documentElement.appendChild(definition);
          numberIds.set(oldId, newId);
        }
        if (numberIds.has(oldId)) numId.setAttribute("w:val", numberIds.get(oldId));
      }
      if (/^x+$/i.test(text(node).trim())) fill(node, "");
    }
    // La segunda página de la ficha original empieza con este apartado.
    const secondPage = nodes.find(node => text(node).trim() === "REPORTE DE ASISTENCIA Y PUNTUALIDAD");
    if (secondPage) {
      let properties = children(secondPage, "pPr")[0];
      if (!properties) { properties = element("pPr"); secondPage.insertBefore(properties, secondPage.firstChild); }
      if (!properties.getElementsByTagName("w:pageBreakBefore").length) {
        const pageBreak = element("pageBreakBefore");
        properties.insertBefore(pageBreak, properties.firstChild);
      }
    }
    if (year) fill(nodes[0], `FICHA DE TRAYECTORIA EDUCATIVA DEL ESTUDIANTE - AÑO ${year}`);
    const tables = nodes.filter(item => item.tagName === "w:tbl");
    const general = children(tables[0], "tr");
    [name(student), trajectoryAge(student.fecha_nacimiento, year), grade, ""].forEach((value, index) => fill(children(general[index], "tc")[1], value));
    const learning = tables.find(table => text(table).startsWith("ÁREAS"));
    if (!learning) throw new Error("No se encontró la tabla de aprendizajes en la plantilla.");
    const rows = children(learning, "tr");
    const rowTemplate = rows[2].cloneNode(true);
    rows.slice(2).forEach(row => row.remove());
    const heading = children(rows[0], "tc")[1];
    fill(heading, `Calificación y descripción de los logros obtenidos · ${period.nombre}`);
    for (const report of reports) {
      const entry = report.entries.find(item => String(item.student.id_matricula) === String(student.id_matricula));
      // La plantilla tiene cinco columnas. Continúa en otra fila si hay más competencias.
      for (let offset = 0; offset < Math.max(1, report.competencies.length); offset += 5) {
        const row = rowTemplate.cloneNode(true), cells = children(row, "tc");
        fill(cells[0], report.name + (offset ? " (continuación)" : ""));
        for (let index = 0; index < 5; index++) {
          const evaluation = entry?.evaluations[offset + index];
          const value = evaluation ? [evaluation.level, evaluation.comment].filter(Boolean).join("\n") : "";
          fill(cells[index + 1], offset && value ? `C${offset + index + 1}: ${value}` : value);
        }
        learning.appendChild(row);
      }
    }
    nodes.forEach(node => body.appendChild(node));
  }
  if (sectionProperties) body.appendChild(sectionProperties);
  zip.file("word/document.xml", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' + document.documentElement.outerHTML);
  zip.file("word/numbering.xml", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' + numbering.documentElement.outerHTML);
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}
