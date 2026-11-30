import { EmployeeScheduleRecord, ScheduleDayCode } from '../types/schedule';
import {
  formatMonthKey,
  getDaysInMonth,
  MONTH_NAMES_PT,
} from './scheduleSpreadsheet';

const WEEKDAY_HEADERS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

type Rgb = [number, number, number];

interface PdfCodeStyle {
  label: string;
  compactLabel: string;
  cellFill: Rgb;
  badgeFill: Rgb | null;
  badgeText: Rgb;
  listText: Rgb;
  dotFill: Rgb;
}

const PDF_CODE_STYLES: Record<ScheduleDayCode, PdfCodeStyle> = {
  T: {
    label: 'Trabalho',
    compactLabel: 'Trab.',
    cellFill: [255, 255, 255],
    badgeFill: null,
    badgeText: [148, 163, 184], // slate-400
    listText: [71, 85, 105],
    dotFill: [203, 213, 225],
  },
  F: {
    label: 'Folga',
    compactLabel: 'Folga',
    cellFill: [236, 253, 245], // emerald-50
    badgeFill: [5, 150, 105], // emerald-600
    badgeText: [255, 255, 255],
    listText: [4, 120, 87], // emerald-700
    dotFill: [5, 150, 105],
  },
  BH: {
    label: 'Banco de Horas',
    compactLabel: 'BH',
    cellFill: [245, 243, 255], // violet-50
    badgeFill: [124, 58, 237], // violet-600
    badgeText: [255, 255, 255],
    listText: [109, 40, 217], // violet-700
    dotFill: [124, 58, 237],
  },
  FR: {
    label: 'Feriado',
    compactLabel: 'Feriado',
    cellFill: [255, 251, 235], // amber-50
    badgeFill: [217, 119, 6], // amber-600
    badgeText: [255, 255, 255],
    listText: [180, 83, 9], // amber-700
    dotFill: [245, 158, 11], // amber-500
  },
  FE: {
    label: 'Férias',
    compactLabel: 'Férias',
    cellFill: [240, 249, 255], // sky-50
    badgeFill: [2, 132, 199], // sky-600
    badgeText: [255, 255, 255],
    listText: [3, 105, 161], // sky-700
    dotFill: [2, 132, 199],
  },
  A: {
    label: 'Afastamento',
    compactLabel: 'Afast.',
    cellFill: [255, 241, 242], // rose-50
    badgeFill: [225, 29, 72], // rose-600
    badgeText: [255, 255, 255],
    listText: [190, 18, 60], // rose-700
    dotFill: [225, 29, 72],
  },
};

export interface ExportIndividualTimecardsPdfOptions {
  year: number;
  monthZeroBased: number;
  schedules: EmployeeScheduleRecord[];
  draftDaysMap?: Record<string, Record<string, ScheduleDayCode>>;
  teamFilterLabel?: string;
}

export async function exportIndividualTimecardsToPdf({
  year,
  monthZeroBased,
  schedules,
  draftDaysMap,
  teamFilterLabel,
}: ExportIndividualTimecardsPdfOptions): Promise<void> {
  if (schedules.length === 0) return;

  const { jsPDF } = await import('jspdf');

  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth(); // 297mm
  const pageHeight = doc.internal.pageSize.getHeight(); // 210mm
  const marginX = 12;
  const usableWidth = pageWidth - marginX * 2; // 273mm

  const totalDays = getDaysInMonth(year, monthZeroBased);
  const firstWeekday = new Date(year, monthZeroBased, 1).getDay();
  const numWeeks = Math.ceil((firstWeekday + totalDays) / 7);
  const totalSlots = numWeeks * 7;

  const monthName = MONTH_NAMES_PT[monthZeroBased];
  const monthKey = formatMonthKey(year, monthZeroBased);
  const monthNumberStr = String(monthZeroBased + 1).padStart(2, '0');
  const monthTitle = `${monthName} de ${year}`;

  const sortedSchedules = [...schedules].sort((a, b) =>
    a.employeeName.localeCompare(b.employeeName, 'pt-BR')
  );

  const now = new Date();
  const issuedAt = `${String(now.getDate()).padStart(2, '0')}/${String(
    now.getMonth() + 1
  ).padStart(2, '0')}/${now.getFullYear()} às ${String(now.getHours()).padStart(
    2,
    '0'
  )}:${String(now.getMinutes()).padStart(2, '0')}`;

  sortedSchedules.forEach((emp, empIndex) => {
    if (empIndex > 0) {
      doc.addPage('a4', 'landscape');
    }

    const activeDays = draftDaysMap?.[emp.id] || emp.days;
    const dayItems: Array<{
      day: number;
      weekday: number;
      code: ScheduleDayCode;
    }> = [];

    const presentSpecialCodes: ScheduleDayCode[] = [];
    const specialCodeSet = new Set<ScheduleDayCode>();

    for (let d = 1; d <= totalDays; d++) {
      const weekday = new Date(year, monthZeroBased, d).getDay();
      const code: ScheduleDayCode = activeDays[String(d)] || 'T';
      dayItems.push({ day: d, weekday, code });

      if (code !== 'T' && code !== 'F' && !specialCodeSet.has(code)) {
        specialCodeSet.add(code);
        presentSpecialCodes.push(code);
      }
    }

    const nonWorkList = dayItems.filter((item) => item.code !== 'T');

    // 1. Top brand accent bar
    doc.setFillColor(20, 59, 99); // #143B63
    doc.rect(0, 0, pageWidth, 3, 'F');

    // 2. Employee Header Card (mirrors ScheduleView Identified Employee Header Bar)
    const headerY = 7.5;
    const headerH = 18.5;
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.3);
    doc.roundedRect(marginX, headerY, usableWidth, headerH, 2, 2, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `ESCALA INDIVIDUAL — ${monthName.toUpperCase()} / ${year}`,
      marginX + 4.5,
      headerY + 5
    );

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13.5);
    doc.setTextColor(15, 23, 42);
    doc.text(emp.employeeName.slice(0, 52), marginX + 4.5, headerY + 11.2);

    const subtitle = [emp.department, emp.shift].filter(Boolean).join('  ·  ');
    if (subtitle) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.2);
      doc.setTextColor(71, 85, 105);
      doc.text(subtitle.slice(0, 80), marginX + 4.5, headerY + 16);
    }

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(`PontoCerto`, pageWidth - marginX - 4.5, headerY + 6.5, {
      align: 'right',
    });
    doc.text(`Emitido em ${issuedAt}`, pageWidth - marginX - 4.5, headerY + 11.2, {
      align: 'right',
    });

    // 3. Main Split: Calendar Grid (Left) + Folgas e eventos do mês (Right)
    const splitY = headerY + headerH + 4.5; // 30.5
    const splitH = pageHeight - splitY - 13; // ~166.5mm
    const splitGap = 5;
    const calW = 186;
    const listW = usableWidth - calW - splitGap; // 82mm
    const listX = marginX + calW + splitGap;

    // --- LEFT CARD: Monthly Calendar Grid ---
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.3);
    doc.roundedRect(marginX, splitY, calW, splitH, 2, 2, 'FD');

    const calHeaderH = 9.5;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(15, 23, 42);
    doc.text(`Calendário de ${monthTitle}`, marginX + 4, splitY + 6.2);

    // Inline legend in calendar header (Folga + present special codes)
    const legendCodes: ScheduleDayCode[] = ['F', ...presentSpecialCodes];
    let legendRightCursor = marginX + calW - 4;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    for (let i = legendCodes.length - 1; i >= 0; i--) {
      const code = legendCodes[i];
      const st = PDF_CODE_STYLES[code];
      const textW = doc.getTextWidth(st.label);
      const textX = legendRightCursor - textW;
      doc.setTextColor(71, 85, 105);
      doc.text(st.label, textX, splitY + 6);

      const dotX = textX - 3.6;
      doc.setFillColor(...st.dotFill);
      doc.roundedRect(dotX, splitY + 3.8, 2.4, 2.4, 0.5, 0.5, 'F');

      legendRightCursor = dotX - 4;
    }

    // Weekday header bar
    const wdHeaderY = splitY + calHeaderH;
    const wdHeaderH = 7;
    const colW = calW / 7;

    doc.setFillColor(248, 250, 252);
    doc.rect(marginX, wdHeaderY, calW, wdHeaderH, 'F');
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.25);
    doc.line(marginX, wdHeaderY, marginX + calW, wdHeaderY);
    doc.line(marginX, wdHeaderY + wdHeaderH, marginX + calW, wdHeaderY + wdHeaderH);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(71, 85, 105);
    WEEKDAY_HEADERS.forEach((wd, idx) => {
      doc.text(wd, marginX + idx * colW + colW / 2, wdHeaderY + 4.7, {
        align: 'center',
      });
    });

    // Calendar grid cells
    const gridY = wdHeaderY + wdHeaderH;
    const gridH = splitH - calHeaderH - wdHeaderH;
    const cellH = gridH / numWeeks;

    for (let slot = 0; slot < totalSlots; slot++) {
      const row = Math.floor(slot / 7);
      const col = slot % 7;
      const cellX = marginX + col * colW;
      const cellY = gridY + row * cellH;
      const dayNumber = slot - firstWeekday + 1;

      if (dayNumber < 1 || dayNumber > totalDays) {
        // Out-of-month cell
        doc.setFillColor(248, 250, 252);
        doc.rect(cellX, cellY, colW, cellH, 'F');
        doc.setDrawColor(226, 232, 240);
        doc.setLineWidth(0.2);
        doc.rect(cellX, cellY, colW, cellH, 'S');
        continue;
      }

      const item = dayItems[dayNumber - 1];
      const style = PDF_CODE_STYLES[item.code];

      // Cell fill + crisp border
      doc.setFillColor(...style.cellFill);
      doc.rect(cellX, cellY, colW, cellH, 'F');
      doc.setDrawColor(226, 232, 240);
      doc.setLineWidth(0.2);
      doc.rect(cellX, cellY, colW, cellH, 'S');

      // Day number top-left
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(15, 23, 42);
      doc.text(String(item.day).padStart(2, '0'), cellX + 2.2, cellY + 5.2);

      // Status badge bottom-left (mirrors ScheduleView.tsx)
      const badgeBottomY = cellY + cellH - 2.3;
      if (style.badgeFill) {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(6.6);
        let badgeText = style.label;
        let textW = doc.getTextWidth(badgeText);
        const maxBadgeW = colW - 4;
        if (textW + 3 > maxBadgeW) {
          badgeText = style.compactLabel;
          textW = doc.getTextWidth(badgeText);
        }
        const badgeW = Math.min(maxBadgeW, textW + 3.2);
        const badgeH = 4.6;
        const badgeX = cellX + 2;
        const badgeY = badgeBottomY - badgeH;

        doc.setFillColor(...style.badgeFill);
        doc.roundedRect(badgeX, badgeY, badgeW, badgeH, 1, 1, 'F');
        doc.setTextColor(...style.badgeText);
        doc.text(badgeText, badgeX + 1.6, badgeY + 3.3);
      } else {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(6.8);
        doc.setTextColor(...style.badgeText);
        doc.text(style.label, cellX + 2.2, badgeBottomY - 0.8);
      }
    }

    // Outer frame stroke on calendar card for razor-sharp edges
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.3);
    doc.roundedRect(marginX, splitY, calW, splitH, 2, 2, 'S');

    // --- RIGHT CARD: Folgas e eventos do mês (mirrors ScheduleView right list) ---
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.3);
    doc.roundedRect(listX, splitY, listW, splitH, 2, 2, 'FD');

    const listHeaderH = 12;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(15, 23, 42);
    doc.text('Folgas e eventos do mês', listX + 4, splitY + 5.6);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `Datas marcadas para ${emp.employeeName.slice(0, 26)}`,
      listX + 4,
      splitY + 9.8
    );

    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.25);
    doc.line(listX, splitY + listHeaderH, listX + listW, splitY + listHeaderH);

    const listBodyY = splitY + listHeaderH;
    const listBodyH = splitH - listHeaderH;

    if (nonWorkList.length === 0) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.8);
      doc.setTextColor(100, 116, 139);
      doc.text(
        'Nenhuma folga ou evento marcado.',
        listX + listW / 2,
        listBodyY + 14,
        { align: 'center' }
      );
    } else if (nonWorkList.length <= 20) {
      const rowH = Math.min(6.7, (listBodyH - 2) / nonWorkList.length);
      nonWorkList.forEach((item, idx) => {
        const yTop = listBodyY + 1 + idx * rowH;
        const textY = yTop + rowH * 0.65;
        const st = PDF_CODE_STYLES[item.code];

        if (idx > 0) {
          doc.setDrawColor(241, 245, 249);
          doc.setLineWidth(0.2);
          doc.line(listX + 3, yTop, listX + listW - 3, yTop);
        }

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.5);
        doc.setTextColor(15, 23, 42);
        const dateStr = `${String(item.day).padStart(2, '0')}/${monthNumberStr}`;
        doc.text(dateStr, listX + 4, textY);

        doc.setFont('helvetica', 'normal');
        doc.setTextColor(100, 116, 139);
        doc.text(WEEKDAY_HEADERS[item.weekday], listX + 16.5, textY);

        doc.setFont('helvetica', 'bold');
        doc.setTextColor(...st.listText);
        doc.text(st.label, listX + listW - 4, textY, { align: 'right' });
      });
    } else {
      // Two compact columns when employee has 21..31 non-work days (e.g., full vacation month)
      const half = Math.ceil(nonWorkList.length / 2);
      const subColW = listW / 2;
      const rowH = Math.min(7.5, (listBodyH - 2) / half);

      doc.setDrawColor(226, 232, 240);
      doc.setLineWidth(0.2);
      doc.line(listX + subColW, listBodyY, listX + subColW, splitY + splitH);

      nonWorkList.forEach((item, idx) => {
        const colIdx = idx < half ? 0 : 1;
        const rowIdx = idx < half ? idx : idx - half;
        const xStart = listX + colIdx * subColW;
        const yTop = listBodyY + 1 + rowIdx * rowH;
        const textY = yTop + rowH * 0.65;
        const st = PDF_CODE_STYLES[item.code];

        if (rowIdx > 0) {
          doc.setDrawColor(241, 245, 249);
          doc.setLineWidth(0.2);
          doc.line(xStart + 2, yTop, xStart + subColW - 2, yTop);
        }

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(6.8);
        doc.setTextColor(15, 23, 42);
        doc.text(
          `${String(item.day).padStart(2, '0')}/${monthNumberStr}`,
          xStart + 2.5,
          textY
        );

        doc.setFont('helvetica', 'normal');
        doc.setTextColor(100, 116, 139);
        doc.text(WEEKDAY_HEADERS[item.weekday], xStart + 12.2, textY);

        doc.setFont('helvetica', 'bold');
        doc.setTextColor(...st.listText);
        doc.text(st.compactLabel, xStart + subColW - 2.5, textY, { align: 'right' });
      });
    }

    // 5. Page Footer
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.25);
    doc.line(marginX, pageHeight - 9.5, pageWidth - marginX, pageHeight - 9.5);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `PontoCerto — Escala Individual · ${monthTitle}${
        teamFilterLabel ? ` · ${teamFilterLabel}` : ''
      }`,
      marginX,
      pageHeight - 5.5
    );
    doc.text(
      `Colaborador ${empIndex + 1} de ${sortedSchedules.length}`,
      pageWidth - marginX,
      pageHeight - 5.5,
      { align: 'right' }
    );
  });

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

  doc.save(`calendarios-individuais-${monthKey}${teamSlug}.pdf`);
}
