import layouts from "./gradesTemplateLayout.js";
import { address, attribute, columnName, extendStudentRows, replaceCellContents } from "./xlsxTemplateXml.js";

const normalize = value => String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const isTransversal = competency => /transvers/.test(normalize(competency.tipo)) || /entornos virtuales|aprendizaje de manera autonoma/.test(normalize(competency.descripcion));
export const detailedGradesFilename = (section, period) => `Reporte Miguel Consolidado - ${section.label} - ${period.nombre}.xlsx`.replace(/[\\/:*?"<>|\x00-\x1f]/g, "-");

function templateFor(report) {
  const aliases = [[/comunic|lengua|literatura/, "COMU"], [/ingles|english/, "ING"], [/matemat/, "MAT"], [/personal|social/, "P.S."], [/ciencia|tecnologia/, "C Y T"], [/arte|cultura/, "ARTE"], [/relig/, "EDUC REL"], [/fisica|deporte/, "EDUC FIS"]];
  const key = aliases.find(([pattern]) => pattern.test(normalize(report.name)))?.[1];
  if (!key) throw new Error(`La plantilla original no tiene un formato para ${report.name}.`);
  return key;
}

// Mantiene las posiciones de la plantilla. Nunca crea columnas o combinaciones.
function assignSlots(items, slots, label) {
  if (items.length > slots.length) throw new Error(`${label}: hay ${items.length} elementos en el sistema y ${slots.length} espacios en la plantilla original. Se necesita una plantilla compatible para conservar el diseño.`);
  const used = new Set();
  return items.map(item => {
    let index = slots.findIndex((slot, position) => !used.has(position) && normalize(slot.description) === normalize(item.descripcion));
    if (index < 0) index = slots.findIndex((_, position) => !used.has(position));
    used.add(index);
    return { item, index };
  });
}

export async function detailedGradesWorkbook(reports, section, period, { templateBuffer } = {}) {
  const { default: JSZip } = await import("jszip");
  if (!templateBuffer) {
    const response = await fetch(new URL("../assets/grades-consolidated-base.xlsx", import.meta.url));
    if (!response.ok) throw new Error("No se pudo cargar la plantilla del reporte. Intenta nuevamente.");
    templateBuffer = await response.arrayBuffer();
  }
  // Se duplica el paquete original; se conservan sus estilos, dibujos y diseño.
  const zip = await JSZip.loadAsync(templateBuffer);
  const selected = new Map();
  const mappings = new Map();
  for (const report of reports) {
    const key = templateFor(report), layout = layouts[key];
    if (selected.has(key)) throw new Error(`La plantilla solo tiene una hoja para ${report.name}.`);
    selected.set(key, report);
    const entries = report.entries || [];
    const originalCount = layout.lastData - layout.firstData + 1;
    const extra = Math.max(0, entries.length - originalCount);
    const count = originalCount + extra;
    const extended = extendStudentRows(await zip.file(layout.path).async("string"), layout, extra);
    mappings.set(key, extended);
    const values = {};
    const put = (row, column, value) => { values[address(row, column)] = value; };
    const indexed = report.competencies.map((competency, index) => ({ ...competency, evaluationIndex: index }));
    const regular = assignSlots(indexed.filter(item => !isTransversal(item)), layout.groups, report.name);
    const transverse = assignSlots(indexed.filter(isTransversal), layout.transversals, `${report.name} · competencias transversales`);
    for (let index = 0; index < count; index++) {
      for (const row of [layout.firstData + index, extended.mapRow(layout.firstConclusion) + index]) {
        put(row, 1, entries[index] ? index + 1 : null);
        put(row, 2, entries[index]?.name || "");
      }
    }
    layout.groups.forEach((slot, groupIndex) => {
      const competency = regular.find(assigned => assigned.index === groupIndex)?.item;
      const capacityAssignments = assignSlots(competency?.capacities || [], slot.capacities, `${report.name} · ${competency?.descripcion || "capacidades"}`);
      put(layout.capacityRow - 1, slot.start, competency?.descripcion || "");
      put(extended.mapRow(layout.conclusionHeader), layout.conclusions[groupIndex].start, competency?.descripcion || "");
      put(layout.capacityRow, layout.summaryStart + groupIndex, competency?.descripcion || "");
      slot.capacities.forEach((capacitySlot, capacityIndex) => {
        const assigned = capacityAssignments.find(assigned => assigned.index === capacityIndex);
        put(layout.capacityRow, capacitySlot.start, assigned?.item.descripcion || "");
        const sourceIndex = competency?.capacities.indexOf(assigned?.item);
        for (let index = 0; index < count; index++) put(layout.firstData + index, capacitySlot.start, competency ? entries[index]?.evaluations[competency.evaluationIndex]?.capacities?.[sourceIndex] || "" : "");
      });
      for (let index = 0; index < count; index++) {
        const row = layout.firstData + index, conclusionRow = extended.mapRow(layout.firstConclusion) + index;
        const evaluation = competency ? entries[index]?.evaluations[competency.evaluationIndex] : null;
        const reference = address(row, slot.end);
        const formula = { formula: `IF(${reference}="","",${reference})`, result: evaluation?.level || "" };
        put(row, slot.end, evaluation?.level || "");
        put(row, layout.summaryStart + groupIndex, formula);
        put(conclusionRow, layout.conclusions[groupIndex].start, formula);
        put(conclusionRow, layout.conclusions[groupIndex].start + 1, evaluation?.comment || "");
      }
      const statsRow = extended.mapRow(layout.statsRow), totalRow = statsRow + 5, column = 4 + groupIndex * 2;
      const graded = competency ? entries.filter(entry => ["C", "B", "A", "AD"].includes(entry.evaluations[competency.evaluationIndex]?.level)).length : 0;
      const letter = columnName(column), gradeLetter = columnName(slot.end);
      ["C", "B", "A", "AD"].forEach((grade, gradeIndex) => {
        const row = statsRow + 1 + gradeIndex;
        const value = competency ? entries.filter(entry => entry.evaluations[competency.evaluationIndex]?.level === grade).length : 0;
        put(row, column, { formula: entries.length ? `COUNTIF(${gradeLetter}${layout.firstData}:${gradeLetter}${layout.firstData + entries.length - 1},"${grade}")` : "0", result: value });
        put(row, column + 1, { formula: `IFERROR(${letter}${row}*100/${letter}$${totalRow},0)`, result: graded ? value * 100 / graded : 0 });
      });
      put(totalRow, column, { formula: `SUM(${letter}${statsRow + 1}:${letter}${statsRow + 4})`, result: graded });
      put(totalRow, column + 1, { formula: `IFERROR(${letter}${totalRow}*100/${letter}${totalRow},0)`, result: graded ? 100 : 0 });
    });
    layout.transversals.forEach((slot, slotIndex) => {
      const competency = transverse.find(assigned => assigned.index === slotIndex)?.item;
      put(layout.capacityRow, slot.column, competency?.descripcion || "");
      for (let index = 0; index < count; index++) put(layout.firstData + index, slot.column, competency ? entries[index]?.evaluations[competency.evaluationIndex]?.level || "" : "");
    });
    const labels = String(section.label || "").split("·").map(value => value.trim());
    const fields = { GRADO: [section.gradeName || labels[2], section.sectionName || labels[3]].filter(Boolean).join(" · "), DOCENTE: report.teacher || "Sin docente asignado", AREA: report.name, BIMESTRE: period.nombre, NIVEL: section.levelName || labels[1] || "" };
    layout.fields.forEach(field => put(extended.mapRow(field.row), field.column, fields[field.key]));
    put(4, 1, `REGISTRO CONSOLIDADO BIMESTRAL DE EVALUACIÓN DE LOS APRENDIZAJES ${section.year || labels[0] || ""}`.trim());
    zip.file(layout.path, replaceCellContents(extended.xml, values));
  }
  // Conserva los nombres y las hojas originales correspondientes a los cursos.
  let workbook = await zip.file("xl/workbook.xml").async("string");
  const originalSheets = [...workbook.matchAll(/<sheet\b[^>]*\/>/g)].map(match => match[0]);
  const included = originalSheets.filter(tag => selected.has(attribute(tag, "name")));
  const ids = new Set(included.map(tag => attribute(tag, "r:id")));
  const newIndices = new Map(originalSheets.map((tag, index) => [index, included.indexOf(tag)]));
  workbook = workbook.replace(/<sheets>[\s\S]*?<\/sheets>/, `<sheets>${included.join("")}</sheets>`);
  workbook = workbook.replace(/<definedName\b([^>]*)>([\s\S]*?)<\/definedName>/g, (whole, attributes, body) => {
    const oldIndex = Number(attribute(attributes, "localSheetId"));
    if (attribute(attributes, "localSheetId") == null) return whole;
    const index = newIndices.get(oldIndex);
    if (index < 0) return "";
    const key = attribute(originalSheets[oldIndex], "name");
    return `<definedName${attributes.replace(/localSheetId="\d+"/, `localSheetId="${index}"`)}>${mappings.get(key).mapReferences(body)}</definedName>`;
  });
  workbook = workbook.replace(/\bactiveTab="\d+"/g, 'activeTab="0"').replace(/<calcPr\b([^>]*)\/>/, (_, attributes) => `<calcPr${attributes.replace(/\s+(?:fullCalcOnLoad|forceFullCalc)="[^"]*"/g, "")} fullCalcOnLoad="1" forceFullCalc="1"/>`);
  zip.file("xl/workbook.xml", workbook);
  zip.file("xl/_rels/workbook.xml.rels", (await zip.file("xl/_rels/workbook.xml.rels").async("string")).replace(/<Relationship\b[^>]*\/>/g, tag => attribute(tag, "Type")?.endsWith("/worksheet") && !ids.has(attribute(tag, "Id")) ? "" : tag));
  for (const [key, layout] of Object.entries(layouts)) if (!selected.has(key)) zip.remove(layout.path);
  zip.file("[Content_Types].xml", (await zip.file("[Content_Types].xml").async("string")).replace(/<Override\b[^>]*\/>/g, tag => /^\/xl\/worksheets\//.test(attribute(tag, "PartName") || "") && !zip.file(attribute(tag, "PartName").slice(1)) ? "" : tag));
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}
