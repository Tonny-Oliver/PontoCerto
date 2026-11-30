import { EmployeeScheduleRecord, ScheduleDayCode } from '../types/schedule';
import {
  formatMonthKey,
  getDaysInMonth,
  MONTH_NAMES_PT,
} from './scheduleSpreadsheet';

const WEEKDAY_LETTERS = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];

function codeToPdfCell(code: ScheduleDayCode | undefined): string {
  switch (code) {
    case 'F':
      return 'DS';
    case 'BH':
      return 'BH';
    case 'FR':
      return 'FR';
    case 'FE':
      return 'FE';
    case 'A':
      return 'A';
    default:
      return '';
  }
}

export interface ExportSchedulePdfOptions {
  year: number;
  monthZeroBased: number;
  schedules: EmployeeScheduleRecord[];
  draftDaysMap?: Record<string, Record<string, ScheduleDayCode>>;
  supervisorName?: string;
  teamFilterLabel?: string;
}

export async function exportScheduleToPdf({
  year,
  monthZeroBased,
  schedules,
  draftDaysMap,
  supervisorName,
  teamFilterLabel,
}: ExportSchedulePdfOptions): Promise<void> {
  if (schedules.length === 0) return;

  const [{ jsPDF }, { default: autoTable }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
  ]);

  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 10;
  const totalDays = getDaysInMonth(year, monthZeroBased);
  const monthName = MONTH_NAMES_PT[monthZeroBased];
  const monthKey = formatMonthKey(year, monthZeroBased);
  const monthTitle = `${monthName} de ${year}`;

  const sortedSchedules = [...schedules].sort((a, b) =>
    a.employeeName.localeCompare(b.employeeName, 'pt-BR')
  );

  const uniqueDepartments = Array.from(
    new Set(
      sortedSchedules
        .map((item) => item.department.trim())
        .filter(Boolean)
    )
  );

  const now = new Date();
  const issuedAt = `${String(now.getDate()).padStart(2, '0')}/${String(
    now.getMonth() + 1
  ).padStart(2, '0')}/${now.getFullYear()} às ${String(now.getHours()).padStart(
    2,
    '0'
  )}:${String(now.getMinutes()).padStart(2, '0')}`;

  // Top brand accent strip
  doc.setFillColor(20, 59, 99); // #143B63
  doc.rect(0, 0, pageWidth, 3.5, 'F');

  // Document Title & Metadata
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.setTextColor(15, 23, 42);
  doc.text(`ESCALA MENSAL — ${monthName.toUpperCase()} / ${year}`, marginX, 13);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);

  const metaParts: string[] = [
    `PontoCerto`,
    `${sortedSchedules.length} ${
      sortedSchedules.length === 1 ? 'colaborador' : 'colaboradores'
    }`,
  ];
  if (teamFilterLabel) {
    metaParts.push(`Equipe: ${teamFilterLabel}`);
  } else if (uniqueDepartments.length > 0) {
    const deptLabel =
      uniqueDepartments.length <= 3
        ? uniqueDepartments.join(', ')
        : `${uniqueDepartments.slice(0, 3).join(', ')} +${
            uniqueDepartments.length - 3
          }`;
    metaParts.push(`Equipe: ${deptLabel}`);
  }
  if (supervisorName) {
    metaParts.push(`Responsável: ${supervisorName}`);
  }

  doc.text(metaParts.join('  ·  '), marginX, 18.5);
  doc.text(`Emitido em ${issuedAt}`, pageWidth - marginX, 18.5, {
    align: 'right',
  });

  // Subtle divider
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.3);
  doc.line(marginX, 21.5, pageWidth - marginX, 21.5);

  // Build day metadata
  const daysMeta = Array.from({ length: totalDays }, (_, idx) => {
    const day = idx + 1;
    const weekday = new Date(year, monthZeroBased, day).getDay();
    return {
      day,
      key: String(day),
      label: String(day).padStart(2, '0'),
      weekdayLetter: WEEKDAY_LETTERS[weekday],
      isSunday: weekday === 0,
    };
  });

  // Two-row structured header
  const headRow1 = [
    {
      content: 'COLABORADOR',
      rowSpan: 2,
      styles: {
        halign: 'left' as const,
        valign: 'middle' as const,
      },
    },
    ...daysMeta.map((d) => ({
      content: d.weekdayLetter,
      styles: {
        halign: 'center' as const,
        fillColor: d.isSunday ? ([15, 47, 80] as [number, number, number]) : ([20, 59, 99] as [number, number, number]),
      },
    })),
    {
      content: 'DS',
      rowSpan: 2,
      styles: {
        halign: 'center' as const,
        valign: 'middle' as const,
      },
    },
  ];

  const headRow2 = daysMeta.map((d) => ({
    content: d.label,
    styles: {
      halign: 'center' as const,
      fillColor: d.isSunday ? ([30, 64, 102] as [number, number, number]) : ([37, 79, 122] as [number, number, number]),
    },
  }));

  // Matrix rows + store raw codes for crisp cell styling
  const rowCodesMatrix: ScheduleDayCode[][] = [];
  const bodyRows = sortedSchedules.map((emp) => {
    const activeDays = draftDaysMap?.[emp.id] || emp.days;
    const codes: ScheduleDayCode[] = [];
    let offCount = 0;

    const dayCells = daysMeta.map((d) => {
      const code: ScheduleDayCode = activeDays[d.key] || 'T';
      codes.push(code);
      if (code === 'F') offCount++;
      return codeToPdfCell(code);
    });

    rowCodesMatrix.push(codes);

    const subtitle = [emp.department, emp.shift].filter(Boolean).join(' · ');
    const nameCell = subtitle ? `${emp.employeeName}\n${subtitle}` : emp.employeeName;

    return [nameCell, ...dayCells, String(offCount)];
  });

  // Compute exact column widths to fill 277mm cleanly
  const usableWidth = pageWidth - marginX * 2;
  const totalColWidth = 9;
  const dayColWidth = Math.min(7.2, Math.floor(((usableWidth - 46 - totalColWidth) / totalDays) * 10) / 10);
  const nameColWidth = Math.max(42, usableWidth - totalColWidth - dayColWidth * totalDays);

  const columnStyles: Record<number, { cellWidth?: number; halign?: 'left' | 'center' | 'right' }> = {
    0: { cellWidth: nameColWidth, halign: 'left' },
    [totalDays + 1]: { cellWidth: totalColWidth, halign: 'center' },
  };
  for (let i = 1; i <= totalDays; i++) {
    columnStyles[i] = { cellWidth: dayColWidth, halign: 'center' };
  }

  autoTable(doc, {
    startY: 24,
    margin: { left: marginX, right: marginX, bottom: 16 },
    head: [headRow1, headRow2],
    body: bodyRows,
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 6.8,
      cellPadding: { top: 1.4, right: 0.6, bottom: 1.4, left: 0.6 },
      lineColor: [203, 213, 225],
      lineWidth: 0.2,
      valign: 'middle',
      textColor: [30, 41, 59],
    },
    headStyles: {
      fillColor: [20, 59, 99],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 6.6,
      cellPadding: { top: 1.3, right: 0.5, bottom: 1.3, left: 0.5 },
    },
    columnStyles,
    didParseCell: (data) => {
      if (data.section !== 'body') return;

      // Employee name column
      if (data.column.index === 0) {
        data.cell.styles.cellPadding = { top: 1.6, right: 2, bottom: 1.6, left: 2 };
        data.cell.styles.fontStyle = 'bold';
        data.cell.styles.fontSize = 7;
        data.cell.styles.fillColor =
          data.row.index % 2 === 1 ? [248, 250, 252] : [255, 255, 255];
        return;
      }

      // Total DS summary column
      if (data.column.index === totalDays + 1) {
        data.cell.styles.fontStyle = 'bold';
        data.cell.styles.textColor = [4, 120, 87];
        data.cell.styles.fillColor = [240, 253, 244];
        return;
      }

      // Individual day columns (1..totalDays)
      const dayIdx = data.column.index - 1;
      const code = rowCodesMatrix[data.row.index]?.[dayIdx] || 'T';
      const isSunday = daysMeta[dayIdx]?.isSunday;

      if (code === 'F') {
        data.cell.styles.fillColor = [220, 252, 231]; // emerald-100
        data.cell.styles.textColor = [4, 120, 87]; // emerald-700
        data.cell.styles.fontStyle = 'bold';
      } else if (code === 'BH') {
        data.cell.styles.fillColor = [237, 233, 254]; // violet-100
        data.cell.styles.textColor = [109, 40, 217]; // violet-700
        data.cell.styles.fontStyle = 'bold';
      } else if (code === 'FR') {
        data.cell.styles.fillColor = [254, 243, 199]; // amber-100
        data.cell.styles.textColor = [180, 83, 9]; // amber-700
        data.cell.styles.fontStyle = 'bold';
      } else if (code === 'FE') {
        data.cell.styles.fillColor = [224, 242, 254]; // sky-100
        data.cell.styles.textColor = [3, 105, 161]; // sky-700
        data.cell.styles.fontStyle = 'bold';
      } else if (code === 'A') {
        data.cell.styles.fillColor = [255, 228, 230]; // rose-100
        data.cell.styles.textColor = [190, 18, 60]; // rose-700
        data.cell.styles.fontStyle = 'bold';
      } else if (isSunday) {
        data.cell.styles.fillColor = [241, 245, 249]; // slate-100 subtle Sunday shading
      } else if (data.row.index % 2 === 1) {
        data.cell.styles.fillColor = [250, 251, 252];
      }
    },
  });

  // Legend & Signature Block after table
  const finalY =
    (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? 40;

  let blockY = finalY + 6;
  if (blockY + 22 > pageHeight - 12) {
    doc.addPage();
    blockY = 18;
  }

  // Compact Legend
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(51, 65, 85);
  doc.text('Legenda:', marginX, blockY);

  doc.setFont('helvetica', 'normal');
  doc.setTextColor(71, 85, 105);
  doc.text(
    '(vazio) Trabalho   ·   DS Folga / Descanso Semanal   ·   BH Banco de Horas   ·   FR Feriado   ·   FE Férias   ·   A Afastamento   ·   Coluna DS = Total de folgas no mês',
    marginX + 14,
    blockY
  );

  // Clean Signature Lines for Printing / Filing
  const sigY = blockY + 14;
  const sigLineWidth = 78;
  const leftSigX = marginX;
  const rightSigX = marginX + sigLineWidth + 24;

  doc.setDrawColor(148, 163, 184);
  doc.setLineWidth(0.3);
  doc.line(leftSigX, sigY, leftSigX + sigLineWidth, sigY);
  doc.line(rightSigX, sigY, rightSigX + sigLineWidth, sigY);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(71, 85, 105);
  doc.text('Visto Encarregado', leftSigX, sigY + 4);
  doc.text('Visto Gerência', rightSigX, sigY + 4);

  // Page numbers & footer on every page
  const totalPages = doc.getNumberOfPages();
  for (let page = 1; page <= totalPages; page++) {
    doc.setPage(page);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.25);
    doc.line(marginX, pageHeight - 10, pageWidth - marginX, pageHeight - 10);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `PontoCerto — Escala de ${monthTitle}`,
      marginX,
      pageHeight - 6
    );
    doc.text(
      `Página ${page} de ${totalPages}`,
      pageWidth - marginX,
      pageHeight - 6,
      { align: 'right' }
    );
  }

  const teamSlug = teamFilterLabel
    ? '-' +
      teamFilterLabel
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 40)
    : '';

  doc.save(`escala-mensal-${monthKey}${teamSlug}.pdf`);
}
