import { ScheduleDayCode } from '../types/schedule';
import { formatMonthKey, MONTH_NAMES_PT } from './scheduleSpreadsheet';

const WEEKDAY_SHORT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const WEEKDAY_FULL = [
  'Domingo',
  'Segunda-feira',
  'Terça-feira',
  'Quarta-feira',
  'Quinta-feira',
  'Sexta-feira',
  'Sábado',
];

export interface DashboardExportEmployeeStat {
  id: string;
  employeeName: string;
  department: string;
  offDays: number;
  holidayDays: number;
  bankHoursDays: number;
  weekdayOffCounts: number[]; // length 7 (Dom..Sáb)
  topOffWeekdays: number[];
  topOffWeekdayCount: number;
}

export interface DashboardExportStreak {
  employeeId: string;
  employeeName: string;
  department: string;
  startDay: number;
  endDay: number;
  length: number;
  codes: ScheduleDayCode[];
  hasHoliday: boolean;
  hasOffDay: boolean;
  hasBankHours: boolean;
}

export interface DashboardExportPayload {
  year: number;
  monthZeroBased: number;
  monthTitle: string;
  teamFilterLabel?: string;
  offDayRanking: DashboardExportEmployeeStat[];
  teamWeekdayOffTotals: number[];
  sortedStreaks: DashboardExportStreak[];
}

function codeToDisplay(code: ScheduleDayCode): string {
  return code === 'F' ? 'DS' : code;
}

function formatTopOffLabel(emp: DashboardExportEmployeeStat): string {
  if (emp.topOffWeekdays.length === 0) return 'Sem folgas';
  if (emp.topOffWeekdays.length === 1) {
    return `${WEEKDAY_FULL[emp.topOffWeekdays[0]]} (${emp.topOffWeekdayCount}x)`;
  }
  return `${emp.topOffWeekdays.map((wd) => WEEKDAY_SHORT[wd]).join(', ')} (${emp.topOffWeekdayCount}x cada)`;
}

function formatStreakType(seq: DashboardExportStreak): string {
  if (seq.hasHoliday && seq.hasOffDay) return 'Folga + Feriado';
  if (seq.hasBankHours && seq.hasOffDay) return 'Folga + Banco de Horas';
  if (seq.hasHoliday) return 'Feriados seguidos';
  return 'Folgas seguidas';
}

function buildTeamSlug(teamFilterLabel?: string): string {
  if (!teamFilterLabel) return '';
  const cleaned = teamFilterLabel
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return cleaned ? `-${cleaned}` : '';
}

export async function exportDashboardToExcel(
  payload: DashboardExportPayload
): Promise<void> {
  if (payload.offDayRanking.length === 0) return;

  const XLSX = await import('xlsx');
  const monthKey = formatMonthKey(payload.year, payload.monthZeroBased);
  const monthStr = String(payload.monthZeroBased + 1).padStart(2, '0');
  const totalOffAll = payload.teamWeekdayOffTotals.reduce((acc, v) => acc + v, 0);
  const totalHolidayAll = payload.offDayRanking.reduce((acc, e) => acc + e.holidayDays, 0);
  const totalBhAll = payload.offDayRanking.reduce((acc, e) => acc + e.bankHoursDays, 0);

  const workbook = XLSX.utils.book_new();

  // Sheet 1: Folgas por Colaborador
  const employeeHeader = [
    'Colaborador',
    'Equipe / Grupo',
    'Total Folgas (DS)',
    'Feriados (FR)',
    'Banco de Horas (BH)',
    'Dia com Mais Folga',
    'Dom',
    'Seg',
    'Ter',
    'Qua',
    'Qui',
    'Sex',
    'Sáb',
  ];

  const employeeRows: (string | number)[][] = payload.offDayRanking.map((emp) => [
    emp.employeeName,
    emp.department || '—',
    emp.offDays,
    emp.holidayDays,
    emp.bankHoursDays,
    formatTopOffLabel(emp),
    ...emp.weekdayOffCounts,
  ]);

  employeeRows.push([
    'TOTAL DA EQUIPE',
    payload.teamFilterLabel || 'Todas',
    totalOffAll,
    totalHolidayAll,
    totalBhAll,
    '',
    ...payload.teamWeekdayOffTotals,
  ]);

  const empSheet = XLSX.utils.aoa_to_sheet([
    [
      `DASHBOARD DA ESCALA — ${MONTH_NAMES_PT[payload.monthZeroBased].toUpperCase()} / ${payload.year}${
        payload.teamFilterLabel ? ` (${payload.teamFilterLabel})` : ''
      }`,
    ],
    [],
    employeeHeader,
    ...employeeRows,
  ]);
  empSheet['!cols'] = [
    { wch: 26 },
    { wch: 22 },
    { wch: 16 },
    { wch: 13 },
    { wch: 18 },
    { wch: 24 },
    { wch: 6 },
    { wch: 6 },
    { wch: 6 },
    { wch: 6 },
    { wch: 6 },
    { wch: 6 },
    { wch: 6 },
  ];
  XLSX.utils.book_append_sheet(workbook, empSheet, 'Folgas por Colaborador');

  // Sheet 2: Folgas em Sequência
  const streakHeader = [
    'Colaborador',
    'Equipe / Grupo',
    'Tipo',
    'Início',
    'Fim',
    'Duração (dias)',
    'Composição',
    'Inclui Feriado',
  ];

  const streakRows: (string | number)[][] =
    payload.sortedStreaks.length > 0
      ? payload.sortedStreaks.map((seq) => [
          seq.employeeName,
          seq.department || '—',
          formatStreakType(seq),
          `${String(seq.startDay).padStart(2, '0')}/${monthStr}/${payload.year}`,
          `${String(seq.endDay).padStart(2, '0')}/${monthStr}/${payload.year}`,
          seq.length,
          seq.codes.map(codeToDisplay).join(' + '),
          seq.hasHoliday ? 'Sim' : 'Não',
        ])
      : [['Nenhuma sequência de 2 ou mais dias seguidos encontrada neste mês.', '', '', '', '', '', '', '']];

  const streakSheet = XLSX.utils.aoa_to_sheet([
    [
      `FOLGAS EM SEQUÊNCIA — ${MONTH_NAMES_PT[payload.monthZeroBased].toUpperCase()} / ${payload.year}${
        payload.teamFilterLabel ? ` (${payload.teamFilterLabel})` : ''
      }`,
    ],
    [],
    streakHeader,
    ...streakRows,
  ]);
  streakSheet['!cols'] = [
    { wch: 26 },
    { wch: 22 },
    { wch: 24 },
    { wch: 13 },
    { wch: 13 },
    { wch: 14 },
    { wch: 22 },
    { wch: 14 },
  ];
  XLSX.utils.book_append_sheet(workbook, streakSheet, 'Folgas em Sequencia');

  // Sheet 3: Distribuição por Dia da Semana
  const weekdayRows: (string | number)[][] = payload.teamWeekdayOffTotals.map((count, wd) => [
    WEEKDAY_FULL[wd],
    count,
    totalOffAll > 0 ? `${Math.round((count / totalOffAll) * 100)}%` : '0%',
  ]);
  weekdayRows.push(['TOTAL', totalOffAll, totalOffAll > 0 ? '100%' : '0%']);

  const weekdaySheet = XLSX.utils.aoa_to_sheet([
    [`DISTRIBUIÇÃO DE FOLGAS POR DIA DA SEMANA — ${payload.monthTitle.toUpperCase()}`],
    [],
    ['Dia da Semana', 'Total de Folgas (DS)', 'Participação'],
    ...weekdayRows,
  ]);
  weekdaySheet['!cols'] = [{ wch: 20 }, { wch: 20 }, { wch: 14 }];
  XLSX.utils.book_append_sheet(workbook, weekdaySheet, 'Resumo por Dia');

  const teamSlug = buildTeamSlug(payload.teamFilterLabel);
  XLSX.writeFile(workbook, `dashboard-escala-${monthKey}${teamSlug}.xlsx`);
}

export async function exportDashboardToPdf(
  payload: DashboardExportPayload
): Promise<void> {
  if (payload.offDayRanking.length === 0) return;

  const [{ jsPDF }, { default: autoTable }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
  ]);

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 12;
  const monthName = MONTH_NAMES_PT[payload.monthZeroBased];
  const monthKey = formatMonthKey(payload.year, payload.monthZeroBased);
  const monthStr = String(payload.monthZeroBased + 1).padStart(2, '0');
  const totalOffAll = payload.teamWeekdayOffTotals.reduce((acc, v) => acc + v, 0);

  const now = new Date();
  const issuedAt = `${String(now.getDate()).padStart(2, '0')}/${String(
    now.getMonth() + 1
  ).padStart(2, '0')}/${now.getFullYear()} às ${String(now.getHours()).padStart(
    2,
    '0'
  )}:${String(now.getMinutes()).padStart(2, '0')}`;

  // Top accent strip
  doc.setFillColor(20, 59, 99); // #143B63
  doc.rect(0, 0, pageWidth, 3.5, 'F');

  // Header title & meta
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.setTextColor(15, 23, 42);
  doc.text(`DASHBOARD DA ESCALA — ${monthName.toUpperCase()} / ${payload.year}`, marginX, 13);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);

  const metaParts: string[] = [
    'PontoCerto',
    `${payload.offDayRanking.length} ${
      payload.offDayRanking.length === 1 ? 'colaborador' : 'colaboradores'
    }`,
  ];
  if (payload.teamFilterLabel) {
    metaParts.push(`Equipe: ${payload.teamFilterLabel}`);
  }
  doc.text(metaParts.join('  ·  '), marginX, 18.5);
  doc.text(`Emitido em ${issuedAt}`, pageWidth - marginX, 18.5, { align: 'right' });

  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.3);
  doc.line(marginX, 21.5, pageWidth - marginX, 21.5);

  const getLastY = () =>
    (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? 26;

  // Section 1: Team Weekday Distribution
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text('1. Distribuição de Folgas (DS) por Dia da Semana', marginX, 28);

  autoTable(doc, {
    startY: 30.5,
    margin: { left: marginX, right: marginX, bottom: 16 },
    head: [['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Total DS']],
    body: [
      [
        ...payload.teamWeekdayOffTotals.map((v) => String(v)),
        String(totalOffAll),
      ],
    ],
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 8,
      halign: 'center',
      valign: 'middle',
      cellPadding: 2,
      lineColor: [203, 213, 225],
      lineWidth: 0.2,
      textColor: [30, 41, 59],
    },
    headStyles: {
      fillColor: [20, 59, 99],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 7.5,
    },
    didParseCell: (data) => {
      if (data.section === 'body' && data.column.index === 7) {
        data.cell.styles.fontStyle = 'bold';
        data.cell.styles.fillColor = [240, 253, 244];
        data.cell.styles.textColor = [4, 120, 87];
      }
    },
  });

  // Section 2: Most Days Off per Employee
  let nextY = getLastY() + 8;
  if (nextY > pageHeight - 36) {
    doc.addPage();
    nextY = 16;
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text('2. Dias com Mais Folgas por Funcionário', marginX, nextY);

  autoTable(doc, {
    startY: nextY + 2.5,
    margin: { left: marginX, right: marginX, bottom: 16 },
    head: [['Colaborador', 'Equipe', 'DS', 'FR', 'BH', 'Mais folga', 'Por dia da semana']],
    body: payload.offDayRanking.map((emp) => {
      const breakdown = emp.weekdayOffCounts
        .map((count, wd) => ({ count, wd }))
        .filter((item) => item.count > 0)
        .sort((a, b) => b.count - a.count)
        .map((item) => `${WEEKDAY_SHORT[item.wd]} ${item.count}`)
        .join(' · ');

      return [
        emp.employeeName,
        emp.department || '—',
        String(emp.offDays),
        String(emp.holidayDays),
        String(emp.bankHoursDays),
        formatTopOffLabel(emp),
        breakdown || '—',
      ];
    }),
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 7.5,
      valign: 'middle',
      cellPadding: { top: 1.8, right: 1.8, bottom: 1.8, left: 1.8 },
      lineColor: [203, 213, 225],
      lineWidth: 0.2,
      textColor: [30, 41, 59],
    },
    headStyles: {
      fillColor: [20, 59, 99],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 7.3,
    },
    columnStyles: {
      0: { cellWidth: 38, fontStyle: 'bold' },
      1: { cellWidth: 28 },
      2: { cellWidth: 10, halign: 'center' },
      3: { cellWidth: 10, halign: 'center' },
      4: { cellWidth: 10, halign: 'center' },
      5: { cellWidth: 38 },
      6: { cellWidth: 'auto' },
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    didParseCell: (data) => {
      if (data.section !== 'body') return;
      if (data.column.index === 2) {
        data.cell.styles.fontStyle = 'bold';
        data.cell.styles.textColor = [4, 120, 87];
      } else if (data.column.index === 3 && Number(data.cell.text[0]) > 0) {
        data.cell.styles.fontStyle = 'bold';
        data.cell.styles.textColor = [180, 83, 9];
      } else if (data.column.index === 4 && Number(data.cell.text[0]) > 0) {
        data.cell.styles.fontStyle = 'bold';
        data.cell.styles.textColor = [109, 40, 217];
      }
    },
  });

  // Section 3: Consecutive Days Off (Folga + Feriado)
  nextY = getLastY() + 8;
  if (nextY > pageHeight - 36) {
    doc.addPage();
    nextY = 16;
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text(
    `3. Folgas em Sequência (Folga + Feriado) — ${payload.sortedStreaks.length} ${
      payload.sortedStreaks.length === 1 ? 'ocorrência' : 'ocorrências'
    }`,
    marginX,
    nextY
  );

  if (payload.sortedStreaks.length === 0) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      'Nenhuma sequência de 2 ou mais dias seguidos de folga ou feriado neste mês.',
      marginX,
      nextY + 6
    );
  } else {
    autoTable(doc, {
      startY: nextY + 2.5,
      margin: { left: marginX, right: marginX, bottom: 16 },
      head: [['Colaborador', 'Equipe', 'Tipo', 'Período', 'Composição', 'Dias']],
      body: payload.sortedStreaks.map((seq) => [
        seq.employeeName,
        seq.department || '—',
        formatStreakType(seq),
        `${String(seq.startDay).padStart(2, '0')}/${monthStr} a ${String(seq.endDay).padStart(
          2,
          '0'
        )}/${monthStr}`,
        seq.codes.map(codeToDisplay).join(' + '),
        `${seq.length} dias`,
      ]),
      theme: 'grid',
      styles: {
        font: 'helvetica',
        fontSize: 7.5,
        valign: 'middle',
        cellPadding: { top: 1.8, right: 1.8, bottom: 1.8, left: 1.8 },
        lineColor: [203, 213, 225],
        lineWidth: 0.2,
        textColor: [30, 41, 59],
      },
      headStyles: {
        fillColor: [20, 59, 99],
        textColor: [255, 255, 255],
        fontStyle: 'bold',
        fontSize: 7.3,
      },
      columnStyles: {
        0: { cellWidth: 40, fontStyle: 'bold' },
        1: { cellWidth: 30 },
        2: { cellWidth: 36 },
        3: { cellWidth: 32, halign: 'center' },
        4: { cellWidth: 'auto' },
        5: { cellWidth: 16, halign: 'center', fontStyle: 'bold' },
      },
      didParseCell: (data) => {
        if (data.section !== 'body') return;
        const seq = payload.sortedStreaks[data.row.index];
        if (!seq) return;
        if (seq.hasHoliday && seq.hasOffDay) {
          data.cell.styles.fillColor = [255, 251, 235]; // amber-50
          if (data.column.index === 2) {
            data.cell.styles.textColor = [180, 83, 9];
            data.cell.styles.fontStyle = 'bold';
          }
        } else if (data.row.index % 2 === 1) {
          data.cell.styles.fillColor = [248, 250, 252];
        }
      },
    });
  }

  // Footer with page numbers on every page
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
      `PontoCerto — Dashboard da Escala (${payload.monthTitle})`,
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

  const teamSlug = buildTeamSlug(payload.teamFilterLabel);
  doc.save(`dashboard-escala-${monthKey}${teamSlug}.pdf`);
}
