import layouts from "./gradesTemplateLayout.js";

const normalize = value => String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const isTransversal = competency => /transvers/.test(normalize(competency.tipo)) || /entornos virtuales|aprendizaje de manera autonoma/.test(normalize(competency.descripcion));
const clone = value => value == null ? value : structuredClone(value);
const mergeCache = new WeakMap();
export const detailedGradesFilename = (section, period) => `Reporte Miguel Consolidado - ${section.label} - ${period.nombre}.xlsx`.replace(/[\\/:*?"<>|\x00-\x1f]/g, "-");

function templateFor(report) {
  const name = normalize(report.name);
  const aliases = [[/comunic|lengua|literatura/, "COMU"], [/ingles|english/, "ING"], [/matemat/, "MAT"], [/personal|social/, "P.S."], [/ciencia|tecnologia/, "C Y T"], [/arte|cultura/, "ARTE"], [/relig/, "EDUC REL"], [/fisica|deporte/, "EDUC FIS"]];
  return aliases.find(([pattern]) => pattern.test(name))?.[1] || Object.keys(layouts).sort((a, b) => Math.abs(layouts[a].groups.length - report.competencies.length) - Math.abs(layouts[b].groups.length - report.competencies.length))[0];
}

function rectangle(range) {
  const [start, end = start] = range.split(":");
  const parse = address => { const [, letters, row] = /^([A-Z]+)(\d+)$/.exec(address); return { row: Number(row), column: [...letters].reduce((n, letter) => n * 26 + letter.charCodeAt(0) - 64, 0) }; };
  return { start: parse(start), end: parse(end) };
}

// Copia estilos, valores estáticos y combinaciones directamente del Excel base.
function copyArea(source, target, top, bottom, left, right, targetRow = top, targetColumn = left, values = true) {
  for (let row = top; row <= bottom; row++) {
    const destinationRow = targetRow + row - top;
    target.getRow(destinationRow).height = Math.max(target.getRow(destinationRow).height || 0, source.getRow(row).height || 0) || undefined;
    for (let column = left; column <= right; column++) {
      const cell = source.getCell(row, column);
      const destination = target.getCell(destinationRow, targetColumn + column - left);
      destination.style = clone(cell.style);
      if (values && (!cell.isMerged || cell.master.address === cell.address)) destination.value = clone(cell.value);
    }
  }
  if (!mergeCache.has(source)) mergeCache.set(source, source.model.merges.map(rectangle));
  for (const merge of mergeCache.get(source)) {
    if (merge.start.row < top || merge.end.row > bottom || merge.start.column < left || merge.end.column > right) continue;
    target.mergeCells(targetRow + merge.start.row - top, targetColumn + merge.start.column - left, targetRow + merge.end.row - top, targetColumn + merge.end.column - left);
  }
}

export async function detailedGradesWorkbook(reports, section, period, { templateBuffer } = {}) {
  const { default: ExcelJS } = await import("exceljs");
  if (!templateBuffer) {
    const response = await fetch(new URL("../assets/grades-consolidated-base.xlsx", import.meta.url));
    if (!response.ok) throw new Error("No se pudo cargar la plantilla del reporte. Intenta nuevamente.");
    templateBuffer = await response.arrayBuffer();
  }
  const template = new ExcelJS.Workbook();
  await template.xlsx.load(templateBuffer);
  const book = new ExcelJS.Workbook();
  book.creator = "Miguel";
  const names = new Set();
  const images = new Map();
  for (const report of reports) {
    const key = templateFor(report), layout = layouts[key], source = template.getWorksheet(key);
    const base = (report.name.replace(/[\\/*?:\[\]\x00-\x1f]/g, " ").replace(/^'+|'+$/g, "").trim() || "Curso").slice(0, 31);
    let name = base, suffix = 1;
    while (names.has(normalize(name))) { const tail = ` (${++suffix})`; name = base.slice(0, 31 - tail.length) + tail; }
    names.add(normalize(name));
    const sheet = book.addWorksheet(name, { properties: clone(source.properties), pageSetup: clone(source.pageSetup), views: clone(source.views) });
    for (const image of source.getImages()) {
      if (!images.has(image.imageId)) {
        const original = template.getImage(image.imageId);
        images.set(image.imageId, book.addImage({ buffer: original.buffer, extension: original.extension }));
      }
      sheet.addImage(images.get(image.imageId), clone(image.model.range));
    }
    const entries = report.entries || [];
    const count = Math.max(1, entries.length);
    const mainShift = count - (layout.lastData - layout.firstData + 1);
    const conclusionHeader = layout.conclusionHeader + mainShift;
    const conclusionStart = layout.firstConclusion + mainShift;
    const groupRow = layout.capacityRow - 2, competencyRow = groupRow + 1;
    const merge = (row, first, last, value, bottom = row) => {
      if (first !== last || row !== bottom) sheet.mergeCells(row, first, bottom, last);
      sheet.getCell(row, first).value = value;
    };
    const copyColumns = (first, last, destination) => {
      for (let column = first; column <= last; column++) sheet.getColumn(destination + column - first).width = source.getColumn(column).width;
    };
    copyColumns(1, layout.lastColumn, 1);
    copyArea(source, sheet, 1, groupRow - 1, 1, layout.lastColumn);
    copyArea(source, sheet, groupRow, layout.capacityRow, 1, 3);
    copyArea(source, sheet, layout.lastData + 1, layout.conclusionHeader - 1, 1, layout.lastColumn, layout.lastData + 1 + mainShift);
    copyArea(source, sheet, layout.conclusionHeader, layout.firstConclusion - 1, 1, 3, conclusionHeader);

    const sampleRow = (index, first, last) => index === count - 1 ? last : Math.min(first + index, last - 1);
    for (let index = 0; index < count; index++) {
      const mainSample = sampleRow(index, layout.firstData, layout.lastData), conclusionSample = sampleRow(index, layout.firstConclusion, layout.lastConclusion);
      copyArea(source, sheet, mainSample, mainSample, 1, 3, layout.firstData + index, 1, false);
      copyArea(source, sheet, conclusionSample, conclusionSample, 1, 3, conclusionStart + index, 1, false);
      for (const row of [layout.firstData + index, conclusionStart + index]) {
        sheet.getCell(row, 1).value = entries[index] ? index + 1 : null;
        sheet.getCell(row, 2).value = entries[index]?.name || "";
      }
    }

    let nextColumn = 4;
    const groups = report.competencies.map((competency, index) => ({ ...competency, index, transversal: isTransversal(competency) }))
      .sort((a, b) => Number(a.transversal) - Number(b.transversal)).map((competency, index) => {
        const original = layout.groups.find(group => normalize(source.getCell(competencyRow, group.start).value) === normalize(competency.descripcion)) || layout.groups[Math.min(index, layout.groups.length - 1)];
        const start = nextColumn;
        (competency.capacities || []).forEach((capacity, capacityIndex) => {
          const slot = original.capacities[Math.min(capacityIndex, original.capacities.length - 1)] || { start: original.start, end: original.start };
          const destination = nextColumn, width = slot.end - slot.start + 1;
          copyColumns(slot.start, slot.end, destination);
          copyArea(source, sheet, layout.capacityRow, layout.capacityRow, slot.start, slot.end, layout.capacityRow, destination, false);
          sheet.getCell(layout.capacityRow, destination).value = capacity.descripcion;
          for (let row = 0; row < count; row++) {
            const sample = sampleRow(row, layout.firstData, layout.lastData);
            copyArea(source, sheet, sample, sample, slot.start, slot.end, layout.firstData + row, destination, false);
            sheet.getCell(layout.firstData + row, destination).value = entries[row]?.evaluations[competency.index]?.capacities?.[capacityIndex] || "";
          }
          nextColumn += width;
        });
        const level = nextColumn++;
        copyColumns(original.end, original.end, level);
        copyArea(source, sheet, layout.capacityRow, layout.capacityRow, original.end, original.end, layout.capacityRow, level, false);
        sheet.getCell(layout.capacityRow, level).value = "NIVEL DE LOGRO";
        for (let row = 0; row < count; row++) {
          const sample = sampleRow(row, layout.firstData, layout.lastData);
          copyArea(source, sheet, sample, sample, original.end, original.end, layout.firstData + row, level, false);
          sheet.getCell(layout.firstData + row, level).value = entries[row]?.evaluations[competency.index]?.level || "";
        }
        for (let column = start; column <= level; column++) {
          sheet.getCell(groupRow, column).style = clone(source.getCell(groupRow, original.start).style);
          sheet.getCell(competencyRow, column).style = clone(source.getCell(competencyRow, original.start).style);
        }
        merge(competencyRow, start, level, competency.descripcion);
        return { ...competency, start, level };
      });
    for (const transversal of [false, true]) {
      const subset = groups.filter(group => group.transversal === transversal);
      if (subset.length) merge(groupRow, subset[0].start, subset.at(-1).level, transversal ? "COMP. TRANSV." : "COMPETENCIAS");
    }
    const summaryStart = nextColumn;
    groups.forEach((group, index) => {
      const column = nextColumn++, original = Math.min(layout.summaryStart + index, layout.lastColumn);
      copyColumns(original, original, column);
      for (let row = groupRow; row <= layout.capacityRow; row++) sheet.getCell(row, column).style = clone(source.getCell(row, original).style);
      sheet.getCell(layout.capacityRow, column).value = group.descripcion;
      for (let row = 0; row < count; row++) {
        const sample = sampleRow(row, layout.firstData, layout.lastData);
        copyArea(source, sheet, sample, sample, original, original, layout.firstData + row, column, false);
        const reference = `${sheet.getColumn(group.level).letter}${layout.firstData + row}`;
        sheet.getCell(layout.firstData + row, column).value = { formula: `IF(${reference}="","",${reference})`, result: entries[row]?.evaluations[group.index]?.level || "" };
      }
    });
    if (groups.length) merge(groupRow, summaryStart, nextColumn - 1, "RESUMEN PARA EL INFORME DE PROGRESO", competencyRow);

    const statsRow = layout.statsRow + mainShift, totalRow = statsRow + 5;
    const signature = [];
    source.eachRow(row => {
      if (row.number <= layout.lastData || row.number >= layout.conclusionTitle) return;
      row.eachCell(cell => { if (typeof cell.value === "string" && /Firma del docente|^_+$/.test(cell.value.trim())) signature.push(cell); });
    });
    const signatureStart = Math.min(...signature.map(cell => cell.col));
    const signatureShift = signature.some(cell => cell.row + mainShift >= statsRow && cell.row + mainShift <= totalRow && cell.col <= 3 + groups.length * 2) ? Math.max(0, 5 + groups.length * 2 - signatureStart) : 0;
    if (signatureShift) signature.forEach(cell => {
      const destination = sheet.getCell(cell.row + mainShift, cell.col + signatureShift);
      sheet.getCell(cell.row + mainShift, cell.col).value = null;
      destination.style = clone(cell.style); destination.value = cell.value;
    });
    for (let row = statsRow; row <= totalRow; row++) for (let column = 4; column <= 3 + layout.groups.length * 2; column++) sheet.getCell(row, column).value = null;
    groups.forEach((group, index) => {
      const column = 4 + index * 2;
      for (let row = 0; row <= 5; row++) for (let offset = 0; offset <= 1; offset++) sheet.getCell(statsRow + row, column + offset).style = clone(source.getCell(layout.statsRow + row, 4 + offset).style);
      sheet.getCell(statsRow, column).value = `C${index + 1}`;
      sheet.getCell(statsRow, column + 1).value = "%";
      const countLetter = sheet.getColumn(column).letter, levelLetter = sheet.getColumn(group.level).letter;
      const graded = entries.filter(entry => ["C", "B", "A", "AD"].includes(entry.evaluations[group.index]?.level)).length;
      ["C", "B", "A", "AD"].forEach((grade, gradeIndex) => {
        const row = statsRow + 1 + gradeIndex;
        const value = entries.filter(entry => entry.evaluations[group.index]?.level === grade).length;
        sheet.getCell(row, column).value = { formula: entries.length ? `COUNTIF(${levelLetter}${layout.firstData}:${levelLetter}${layout.firstData + entries.length - 1},"${grade}")` : "0", result: value };
        sheet.getCell(row, column + 1).value = { formula: `IFERROR(${countLetter}${row}*100/${countLetter}$${totalRow},0)`, result: graded ? value * 100 / graded : 0 };
      });
      sheet.getCell(totalRow, column).value = { formula: `SUM(${countLetter}${statsRow + 1}:${countLetter}${statsRow + 4})`, result: graded };
      sheet.getCell(totalRow, column + 1).value = { formula: `IFERROR(${countLetter}${totalRow}*100/${countLetter}${totalRow},0)`, result: graded ? 100 : 0 };
    });

    let conclusionColumn = 4;
    groups.forEach((group, index) => {
      const original = layout.conclusions[Math.min(index, layout.conclusions.length - 1)];
      const width = original.end - original.start + 1, start = conclusionColumn;
      copyArea(source, sheet, layout.conclusionHeader, layout.firstConclusion - 1, original.start, original.end, conclusionHeader, start, false);
      sheet.getCell(conclusionHeader, start).value = group.descripcion;
      sheet.getCell(conclusionHeader + 1, start).value = "NL";
      sheet.getCell(conclusionHeader + 1, start + 1).value = "Conclusión descriptiva";
      for (let index = 0; index < count; index++) {
        const row = conclusionStart + index, sample = sampleRow(index, layout.firstConclusion, layout.lastConclusion);
        copyArea(source, sheet, sample, sample, original.start, original.end, row, start, false);
        const evaluation = entries[index]?.evaluations[group.index];
        const reference = `${sheet.getColumn(group.level).letter}${layout.firstData + index}`;
        sheet.getCell(row, start).value = { formula: `IF(${reference}="","",${reference})`, result: evaluation?.level || "" };
        const comment = evaluation?.comment || "";
        sheet.getCell(row, start + 1).value = comment;
        sheet.getCell(row, start + 1).alignment = { ...sheet.getCell(row, start + 1).alignment, wrapText: true, vertical: "top" };
        const availableWidth = Array.from({ length: width - 1 }, (_, offset) => sheet.getColumn(start + 1 + offset).width || 8).reduce((sum, value) => sum + value, 0);
        const lines = String(comment).split("\n").reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / Math.max(1, availableWidth - 4))), 0);
        sheet.getRow(row).height = Math.min(409, Math.max(sheet.getRow(row).height || 15, lines * 14));
      }
      conclusionColumn += width;
    });
    const labels = String(section.label || "").split("·").map(value => value.trim());
    const fieldValues = { GRADO: [section.gradeName || labels[2], section.sectionName || labels[3]].filter(Boolean).join(" · "), DOCENTE: report.teacher || "Sin docente asignado", AREA: report.name, BIMESTRE: period.nombre, NIVEL: section.levelName || labels[1] || "" };
    layout.fields.forEach(field => { sheet.getCell(field.row + (field.row > layout.lastData ? mainShift : 0), field.column).value = fieldValues[field.key]; });
    sheet.getCell(4, 1).value = `REGISTRO CONSOLIDADO BIMESTRAL DE EVALUACIÓN DE LOS APRENDIZAJES ${section.year || labels[0] || ""}`.trim();
    const lastColumn = Math.max(layout.lastColumn, nextColumn - 1, conclusionColumn - 1, 3 + groups.length * 2, ...signature.map(cell => cell.col + signatureShift));
    if (lastColumn > layout.lastColumn) {
      sheet.unMergeCells("A4"); merge(4, 1, lastColumn, sheet.getCell(4, 1).value);
    }
    sheet.pageSetup.printArea = `A1:${sheet.getColumn(lastColumn).letter}${conclusionStart + count - 1}`;
    if (!entries.length) sheet.getCell(layout.firstData, 2).value = "Sin alumnos asignados";
    if (!groups.length) sheet.getCell(competencyRow, 4).value = "Sin competencias configuradas";
  }
  book.calcProperties.fullCalcOnLoad = true;
  return book.xlsx.writeBuffer();
}
