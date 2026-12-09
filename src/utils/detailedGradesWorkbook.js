const isTransversal = competency => /transvers/i.test(competency.tipo || "") || /entornos virtuales|aprendizaje de manera aut[oó]noma/i.test(competency.descripcion || "");
const safeName = value => value.replace(/[\\/*?:\[\]\x00-\x1f]/g, " ").replace(/^'+|'+$/g, "").trim() || "Curso";
export const detailedGradesFilename = (section, period) => `Reporte Miguel Consolidado - ${section.label} - ${period.nombre}.xlsx`.replace(/[\\/:*?"<>|\x00-\x1f]/g, "-");

export async function detailedGradesWorkbook(reports, section, period) {
  const { default: ExcelJS } = await import("exceljs");
  const book = new ExcelJS.Workbook();
  const names = new Set();
  for (const report of reports) {
    const base = safeName(report.name).slice(0, 31);
    let name = base, suffix = 1;
    while (names.has(name.toLocaleLowerCase("es"))) {
      const tail = ` (${++suffix})`; name = base.slice(0, 31 - tail.length) + tail;
    }
    names.add(name.toLocaleLowerCase("es"));
    const sheet = book.addWorksheet(name);
    const entries = report.entries || [];
    let nextColumn = 3;
    const groups = report.competencies.map((competency, index) => ({ ...competency, index, transversal: isTransversal(competency) }))
      .sort((a, b) => Number(a.transversal) - Number(b.transversal)).map(competency => {
        const start = nextColumn;
        const width = Math.max(2, (competency.capacities?.length || 0) + 1);
        nextColumn += width;
        return { ...competency, start, end: nextColumn - 1 };
      });
    const summaryStart = nextColumn;
    const lastColumn = Math.max(6, summaryStart + groups.length - 1);
    const edge = { style: "thin", color: { argb: "FF000000" } };
    const merge = (row, start, end, value, endRow = row) => {
      if (start !== end || row !== endRow) sheet.mergeCells(row, start, endRow, end);
      sheet.getCell(row, start).value = value;
      return sheet.getCell(row, start);
    };
    const banner = (row, value) => {
      const cell = merge(row, 1, lastColumn, value);
      cell.font = { name: "Arial", bold: true, size: row === 4 ? 15 : 11, color: { argb: row === 4 ? "FFC00000" : "FF24364B" } };
      cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
      sheet.getRow(row).height = 30;
    };
    const grid = (firstRow, lastRow, firstColumn, endColumn, header = false) => {
      for (let row = firstRow; row <= lastRow; row++) for (let column = firstColumn; column <= endColumn; column++) {
        const cell = sheet.getCell(row, column);
        cell.border = { top: edge, bottom: edge, left: edge, right: edge };
        cell.font = { name: "Arial", size: 10, bold: header };
        cell.alignment = { vertical: "middle", horizontal: column === 2 && !header ? "left" : "center", wrapText: true };
        if (header) cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFD8D8D8" } };
      }
    };
    banner(4, `REGISTRO CONSOLIDADO BIMESTRAL DE EVALUACIÓN DE LOS APRENDIZAJES ${section.year || ""}`.trim());
    banner(6, section.label);
    banner(7, `DOCENTE: ${report.teacher || "Sin docente asignado"}`);
    banner(8, `ÁREA: ${report.name}     ·     BIMESTRE: ${period.nombre}`);
    sheet.getColumn(1).width = 6;
    sheet.getColumn(2).width = 45;
    for (let column = 3; column <= lastColumn; column++) sheet.getColumn(column).width = 10;
    groups.forEach(group => {
      for (let column = group.start + 1; column <= group.end; column++) sheet.getColumn(column).width = Math.max(10, 40 / (group.end - group.start));
    });
    merge(10, 1, 1, "N°", 12);
    merge(10, 2, 2, "APELLIDOS Y NOMBRES", 12);
    for (const transversal of [false, true]) {
      const subset = groups.filter(group => group.transversal === transversal);
      if (subset.length) merge(10, subset[0].start, subset.at(-1).end, transversal ? "COMP. TRANSVERSALES" : "COMPETENCIAS");
    }
    if (groups.length) merge(10, summaryStart, summaryStart + groups.length - 1, "RESUMEN PARA EL INFORME DE PROGRESO");
    groups.forEach((group, groupIndex) => {
      merge(11, group.start, group.end, group.descripcion);
      if (group.capacities?.length) group.capacities.forEach((capacity, index) => { sheet.getCell(12, group.start + index).value = capacity.descripcion; });
      else sheet.getCell(12, group.start).value = "Sin capacidades configuradas";
      sheet.getCell(12, group.end).value = "NIVEL DE LOGRO";
      merge(11, summaryStart + groupIndex, summaryStart + groupIndex, group.descripcion, 12);
    });
    grid(10, 12, 1, lastColumn, true);
    sheet.getRow(10).height = 32;
    sheet.getRow(11).height = 65;
    sheet.getRow(12).height = 180;
    for (let column = 3; column <= lastColumn; column++) {
      sheet.getCell(12, column).alignment = { horizontal: "center", vertical: "middle", wrapText: true, textRotation: 90 };
    }
    entries.forEach((entry, index) => {
      const row = 13 + index;
      sheet.getCell(row, 1).value = index + 1;
      sheet.getCell(row, 2).value = entry.name;
      groups.forEach((group, groupIndex) => {
        const evaluation = entry.evaluations[group.index];
        (evaluation?.capacities || []).forEach((grade, capacityIndex) => { sheet.getCell(row, group.start + capacityIndex).value = grade; });
        sheet.getCell(row, group.end).value = evaluation?.level || "";
        sheet.getCell(row, summaryStart + groupIndex).value = evaluation?.level || "";
      });
      grid(row, row, 1, lastColumn);
      sheet.getRow(row).height = 28;
    });
    groups.forEach(group => {
      for (let row = 12; row < 13 + entries.length; row++) sheet.getCell(row, group.end).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFDBE5F1" } };
    });

    const statsRow = 15 + entries.length;
    const labels = [["C", "EN INICIO"], ["B", "EN PROCESO"], ["A", "LOGRO ESPERADO"], ["AD", "LOGRO DESTACADO"], ["", "SIN NOTA"]];
    const totalRow = statsRow + 6;
    const statsColumns = Math.max(2, 2 + groups.length * 2);
    merge(statsRow, 1, 2, "RESUMEN ESTADÍSTICO");
    labels.forEach(([, label], index) => merge(statsRow + 1 + index, 1, 2, label));
    merge(totalRow, 1, 2, "TOTAL");
    groups.forEach((group, groupIndex) => {
      const countColumn = 3 + groupIndex * 2, percentColumn = countColumn + 1;
      sheet.getCell(statsRow, countColumn).value = `C${groupIndex + 1}`;
      sheet.getCell(statsRow, percentColumn).value = "%";
      const countLetter = sheet.getColumn(countColumn).letter;
      const levelLetter = sheet.getColumn(group.end).letter;
      const totalCell = `${countLetter}${totalRow}`;
      labels.forEach(([grade], index) => {
        const row = statsRow + 1 + index;
        const count = entries.filter(entry => (entry.evaluations[group.index]?.level || "") === grade).length;
        sheet.getCell(row, countColumn).value = { formula: entries.length ? `COUNTIF(${levelLetter}13:${levelLetter}${12 + entries.length},"${grade}")` : "0", result: count };
        sheet.getCell(row, percentColumn).value = { formula: `IFERROR(${countLetter}${row}/${totalCell},0)`, result: entries.length ? count / entries.length : 0 };
        sheet.getCell(row, percentColumn).numFmt = "0.00%";
      });
      sheet.getCell(totalRow, countColumn).value = entries.length;
      sheet.getCell(totalRow, percentColumn).value = { formula: `IFERROR(${totalCell}/${totalCell},0)`, result: entries.length ? 1 : 0 };
      sheet.getCell(totalRow, percentColumn).numFmt = "0.00%";
    });
    grid(statsRow, totalRow, 1, statsColumns);
    grid(statsRow, statsRow, 1, statsColumns, true);
    grid(totalRow, totalRow, 1, statsColumns, true);
    banner(totalRow + 2, "Porcentajes sobre el total de alumnos del curso. Las notas pendientes se muestran como SIN NOTA.");
    banner(totalRow + 4, "________________________________    Firma del docente");

    const conclusionRow = totalRow + 7;
    banner(conclusionRow, "CONCLUSIONES DESCRIPTIVAS");
    banner(conclusionRow + 1, `${section.label} · ${report.name} · ${period.nombre}`);
    const header = conclusionRow + 3;
    merge(header, 1, 1, "N°", header + 1);
    merge(header, 2, 2, "APELLIDOS Y NOMBRES", header + 1);
    groups.forEach(group => {
      merge(header, group.start, group.end, group.descripcion);
      sheet.getCell(header + 1, group.start).value = "NL";
      merge(header + 1, group.start + 1, group.end, "Conclusión descriptiva");
    });
    const conclusionEnd = groups.at(-1)?.end || 2;
    grid(header, header + 1, 1, conclusionEnd, true);
    sheet.getRow(header).height = 70;
    sheet.getRow(header + 1).height = 28;
    entries.forEach((entry, index) => {
      const row = header + 2 + index;
      sheet.getCell(row, 1).value = index + 1;
      sheet.getCell(row, 2).value = entry.name;
      let height = 30;
      groups.forEach(group => {
        const evaluation = entry.evaluations[group.index];
        sheet.getCell(row, group.start).value = evaluation?.level || "";
        const comment = evaluation?.comment || "";
        merge(row, group.start + 1, group.end, comment);
        const textWidth = Array.from({ length: group.end - group.start }, (_, index) => sheet.getColumn(group.start + 1 + index).width - 1).reduce((sum, width) => sum + width, 0);
        const lines = String(comment).split("\n").reduce((count, line) => count + Math.max(1, Math.ceil(line.length / textWidth)), 0);
        height = Math.max(height, lines * 15);
      });
      grid(row, row, 1, conclusionEnd);
      groups.forEach(group => { sheet.getCell(row, group.start + 1).alignment = { horizontal: "left", vertical: "top", wrapText: true }; });
      sheet.getRow(row).height = Math.min(409, height);
    });
    if (!groups.length) banner(conclusionRow + 2, "Este curso no tiene competencias configuradas.");
    if (!entries.length) banner(14, "No hay alumnos asignados a este curso.");
    sheet.views = [{ state: "frozen", xSplit: 2, ySplit: 12 }];
    sheet.pageSetup = { paperSize: 9, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, printArea: `A4:${sheet.getColumn(lastColumn).letter}${header + 1 + entries.length}` };
  }
  book.calcProperties.fullCalcOnLoad = true;
  return book.xlsx.writeBuffer();
}
