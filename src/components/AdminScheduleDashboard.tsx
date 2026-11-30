import React, { useMemo, useState } from 'react';
import {
  BarChart3,
  CalendarClock,
  ChevronDown,
  ChevronUp,
  Clock,
  Repeat,
} from 'lucide-react';
import { EmployeeScheduleRecord, ScheduleDayCode } from '../types/schedule';
import { getDaysInMonth } from '../utils/scheduleSpreadsheet';
import { getTodayISO } from '../utils/timeRules';

const MINUTES_PER_WORKDAY = 504; // 08h24/dia (42h semanais na escala 5x2)
const WEEKDAY_SHORT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const WEEKDAY_FULL = [
  'Domingo',
  'Segunda',
  'Terça',
  'Quarta',
  'Quinta',
  'Sexta',
  'Sábado',
];

function formatMinutesAsHours(totalMinutes: number): string {
  const safe = Math.max(0, Math.round(totalMinutes));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  const hFormatted = h.toLocaleString('pt-BR');
  return m === 0 ? `${hFormatted}h` : `${hFormatted}h${String(m).padStart(2, '0')}`;
}

function codeToShortDisplay(code: ScheduleDayCode): string {
  return code === 'F' ? 'DS' : code;
}

interface AdminScheduleDashboardProps {
  year: number;
  month: number; // 0-based
  monthTitle: string;
  schedules: EmployeeScheduleRecord[];
  draftDaysMap: Record<string, Record<string, ScheduleDayCode>>;
  loadingSchedules: boolean;
  teamFilterLabel?: string;
  onSelectEmployeePreview: (normalizedName: string) => void;
}

interface StreakSequence {
  employeeId: string;
  employeeName: string;
  normalizedName: string;
  department: string;
  startDay: number;
  endDay: number;
  length: number;
  codes: ScheduleDayCode[];
  hasHoliday: boolean;
  hasOffDay: boolean;
  hasBankHours: boolean;
}

interface EmployeeStats {
  id: string;
  employeeName: string;
  normalizedName: string;
  department: string;
  plannedWorkDays: number;
  workedWorkDays: number;
  plannedMinutes: number;
  workedMinutes: number;
  progressPct: number;
  offDays: number;
  holidayDays: number;
  bankHoursDays: number;
  weekdayOffCounts: number[]; // index 0..6
  topOffWeekdays: number[];
  topOffWeekdayCount: number;
}

interface DailyCurvePoint {
  day: number;
  label: string;
  weekdayShort: string;
  scheduledCount: number;
  cumPlannedMinutes: number;
  cumWorkedMinutes: number | null;
}

export const AdminScheduleDashboard: React.FC<AdminScheduleDashboardProps> = ({
  year,
  month,
  monthTitle,
  schedules,
  draftDaysMap,
  loadingSchedules,
  teamFilterLabel,
  onSelectEmployeePreview,
}) => {
  const [collapsed, setCollapsed] = useState(false);
  const [hoursChartTab, setHoursChartTab] = useState<'curve' | 'employees'>('curve');
  const [streakFilter, setStreakFilter] = useState<'all' | 'holiday'>('all');
  const [hoveredDayIdx, setHoveredDayIdx] = useState<number | null>(null);

  const todayISO = getTodayISO();
  const [todayYear, todayMonth, todayDay] = todayISO.split('-').map(Number);

  const dashboardData = useMemo(() => {
    const totalDays = getDaysInMonth(year, month);
    const monthNumber = month + 1;

    let cutoffDay = 0;
    let monthPeriodStatus: 'past' | 'current' | 'future' = 'current';
    if (year < todayYear || (year === todayYear && monthNumber < todayMonth)) {
      cutoffDay = totalDays;
      monthPeriodStatus = 'past';
    } else if (year > todayYear || (year === todayYear && monthNumber > todayMonth)) {
      cutoffDay = 0;
      monthPeriodStatus = 'future';
    } else {
      cutoffDay = Math.min(todayDay, totalDays);
      monthPeriodStatus = 'current';
    }

    const dayWeekdays = Array.from({ length: totalDays }, (_, idx) =>
      new Date(year, month, idx + 1).getDay()
    );

    const dailyScheduledCounts = new Array<number>(totalDays).fill(0);
    const teamWeekdayOffTotals = new Array<number>(7).fill(0);
    const employeeStats: EmployeeStats[] = [];
    const streaks: StreakSequence[] = [];

    let totalPlannedWorkDays = 0;
    let totalWorkedWorkDays = 0;
    let totalOffDays = 0;
    let totalHolidayDays = 0;
    let totalBankHoursDays = 0;

    for (const emp of schedules) {
      const activeDays = draftDaysMap[emp.id] ?? emp.days;
      const weekdayOffCounts = new Array<number>(7).fill(0);
      let plannedWorkDays = 0;
      let workedWorkDays = 0;
      let offDays = 0;
      let holidayDays = 0;
      let bankHoursDays = 0;

      // Track contiguous rest runs (F, FR, BH)
      let runStart = -1;
      let runCodes: ScheduleDayCode[] = [];

      const flushRun = (endDay: number) => {
        if (runStart === -1 || runCodes.length < 2) {
          runStart = -1;
          runCodes = [];
          return;
        }
        const hasOffDay = runCodes.includes('F');
        const hasHoliday = runCodes.includes('FR');
        const hasBankHours = runCodes.includes('BH');
        if (hasOffDay || hasHoliday) {
          streaks.push({
            employeeId: emp.id,
            employeeName: emp.employeeName,
            normalizedName: emp.normalizedName,
            department: emp.department,
            startDay: runStart,
            endDay,
            length: runCodes.length,
            codes: [...runCodes],
            hasHoliday,
            hasOffDay,
            hasBankHours,
          });
        }
        runStart = -1;
        runCodes = [];
      };

      for (let d = 1; d <= totalDays; d++) {
        const code: ScheduleDayCode = activeDays[String(d)] || 'T';
        const wd = dayWeekdays[d - 1];

        if (code === 'T') {
          plannedWorkDays++;
          dailyScheduledCounts[d - 1]++;
          if (d <= cutoffDay) {
            workedWorkDays++;
          }
          flushRun(d - 1);
        } else {
          if (code === 'F') {
            offDays++;
            weekdayOffCounts[wd]++;
            teamWeekdayOffTotals[wd]++;
          } else if (code === 'FR') {
            holidayDays++;
          } else if (code === 'BH') {
            bankHoursDays++;
          }

          if (code === 'F' || code === 'FR' || code === 'BH') {
            if (runStart === -1) {
              runStart = d;
              runCodes = [code];
            } else {
              runCodes.push(code);
            }
          } else {
            flushRun(d - 1);
          }
        }
      }
      flushRun(totalDays);

      totalPlannedWorkDays += plannedWorkDays;
      totalWorkedWorkDays += workedWorkDays;
      totalOffDays += offDays;
      totalHolidayDays += holidayDays;
      totalBankHoursDays += bankHoursDays;

      const maxWeekdayOff = Math.max(...weekdayOffCounts);
      const topOffWeekdays =
        maxWeekdayOff > 0
          ? weekdayOffCounts
              .map((count, wd) => ({ count, wd }))
              .filter((item) => item.count === maxWeekdayOff)
              .map((item) => item.wd)
          : [];

      const plannedMinutes = plannedWorkDays * MINUTES_PER_WORKDAY;
      const workedMinutes = workedWorkDays * MINUTES_PER_WORKDAY;
      const progressPct =
        plannedMinutes > 0 ? Math.round((workedMinutes / plannedMinutes) * 100) : 0;

      employeeStats.push({
        id: emp.id,
        employeeName: emp.employeeName,
        normalizedName: emp.normalizedName,
        department: emp.department,
        plannedWorkDays,
        workedWorkDays,
        plannedMinutes,
        workedMinutes,
        progressPct,
        offDays,
        holidayDays,
        bankHoursDays,
        weekdayOffCounts,
        topOffWeekdays,
        topOffWeekdayCount: maxWeekdayOff,
      });
    }

    // Cumulative daily curve points
    const curvePoints: DailyCurvePoint[] = [];
    let runningPlanned = 0;
    let runningWorked = 0;
    for (let d = 1; d <= totalDays; d++) {
      const dayMinutes = dailyScheduledCounts[d - 1] * MINUTES_PER_WORKDAY;
      runningPlanned += dayMinutes;
      if (d <= cutoffDay) {
        runningWorked += dayMinutes;
      }
      curvePoints.push({
        day: d,
        label: `${String(d).padStart(2, '0')}/${String(monthNumber).padStart(2, '0')}`,
        weekdayShort: WEEKDAY_SHORT[dayWeekdays[d - 1]],
        scheduledCount: dailyScheduledCounts[d - 1],
        cumPlannedMinutes: runningPlanned,
        cumWorkedMinutes: d <= cutoffDay ? runningWorked : null,
      });
    }

    const totalPlannedMinutes = totalPlannedWorkDays * MINUTES_PER_WORKDAY;
    const totalWorkedMinutes = totalWorkedWorkDays * MINUTES_PER_WORKDAY;
    const totalRemainingMinutes = Math.max(0, totalPlannedMinutes - totalWorkedMinutes);
    const overallProgressPct =
      totalPlannedMinutes > 0
        ? Math.round((totalWorkedMinutes / totalPlannedMinutes) * 100)
        : 0;

    // Sort employee off-day ranking: most DS first, then name
    const offDayRanking = [...employeeStats].sort(
      (a, b) =>
        b.offDays - a.offDays ||
        a.employeeName.localeCompare(b.employeeName, 'pt-BR')
    );

    // Sort streaks: Folga+Feriado first, then longest length, then earliest startDay, then name
    const sortedStreaks = [...streaks].sort(
      (a, b) =>
        Number(b.hasHoliday && b.hasOffDay) - Number(a.hasHoliday && a.hasOffDay) ||
        b.length - a.length ||
        a.startDay - b.startDay ||
        a.employeeName.localeCompare(b.employeeName, 'pt-BR')
    );

    const holidayBridgeStreaks = sortedStreaks.filter(
      (s) => s.hasHoliday && s.hasOffDay
    );
    const employeesWithStreaks = new Set(sortedStreaks.map((s) => s.employeeId)).size;
    const maxTeamWeekdayOff = Math.max(1, ...teamWeekdayOffTotals);
    const maxEmployeeOffDays = Math.max(1, ...offDayRanking.map((e) => e.offDays));

    return {
      totalDays,
      monthNumber,
      cutoffDay,
      monthPeriodStatus,
      totalPlannedWorkDays,
      totalWorkedWorkDays,
      totalPlannedMinutes,
      totalWorkedMinutes,
      totalRemainingMinutes,
      overallProgressPct,
      totalOffDays,
      totalHolidayDays,
      totalBankHoursDays,
      avgOffDays:
        schedules.length > 0
          ? (totalOffDays / schedules.length).toFixed(1).replace('.', ',')
          : '0',
      curvePoints,
      employeeStats,
      offDayRanking,
      teamWeekdayOffTotals,
      maxTeamWeekdayOff,
      maxEmployeeOffDays,
      sortedStreaks,
      holidayBridgeStreaks,
      employeesWithStreaks,
    };
  }, [schedules, draftDaysMap, year, month, todayYear, todayMonth, todayDay]);

  // SVG Progression Chart geometry
  const chartGeometry = useMemo(() => {
    const { curvePoints, totalPlannedMinutes, cutoffDay } = dashboardData;
    const svgW = 640;
    const svgH = 196;
    const padL = 52;
    const padR = 14;
    const padT = 16;
    const padB = 28;
    const plotW = svgW - padL - padR;
    const plotH = svgH - padT - padB;
    const maxY = Math.max(MINUTES_PER_WORKDAY, totalPlannedMinutes);
    const count = Math.max(1, curvePoints.length);

    const xForIndex = (idx: number) =>
      count === 1 ? padL + plotW / 2 : padL + (idx / (count - 1)) * plotW;
    const yForMinutes = (mins: number) => padT + plotH - (mins / maxY) * plotH;

    const plannedPath = curvePoints
      .map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${xForIndex(idx).toFixed(1)} ${yForMinutes(pt.cumPlannedMinutes).toFixed(1)}`)
      .join(' ');

    const workedPoints = curvePoints
      .map((pt, idx) => ({ pt, idx }))
      .filter(({ pt }) => pt.cumWorkedMinutes !== null);

    const workedLinePath =
      workedPoints.length > 0
        ? workedPoints
            .map(
              ({ pt, idx }, i) =>
                `${i === 0 ? 'M' : 'L'} ${xForIndex(idx).toFixed(1)} ${yForMinutes(pt.cumWorkedMinutes ?? 0).toFixed(1)}`
            )
            .join(' ')
        : '';

    const workedAreaPath =
      workedPoints.length > 0
        ? `${workedLinePath} L ${xForIndex(workedPoints[workedPoints.length - 1].idx).toFixed(1)} ${(padT + plotH).toFixed(1)} L ${xForIndex(workedPoints[0].idx).toFixed(1)} ${(padT + plotH).toFixed(1)} Z`
        : '';

    const yTicks = [0, 0.25, 0.5, 0.75, 1].map((ratio) => {
      const minutesVal = Math.round(maxY * ratio);
      return {
        label: `${Math.round(minutesVal / 60)}h`,
        y: yForMinutes(minutesVal),
      };
    });

    const xTicks = curvePoints
      .map((pt, idx) => ({ pt, idx }))
      .filter(({ pt, idx }) => idx === 0 || pt.day % 5 === 0 || idx === curvePoints.length - 1);

    const cutoffPoint =
      cutoffDay > 0 && cutoffDay <= curvePoints.length
        ? {
            x: xForIndex(cutoffDay - 1),
            y: yForMinutes(curvePoints[cutoffDay - 1].cumWorkedMinutes ?? 0),
            point: curvePoints[cutoffDay - 1],
          }
        : null;

    return {
      svgW,
      svgH,
      padL,
      padR,
      padT,
      padB,
      plotW,
      plotH,
      xForIndex,
      yForMinutes,
      plannedPath,
      workedLinePath,
      workedAreaPath,
      yTicks,
      xTicks,
      cutoffPoint,
    };
  }, [dashboardData]);

  const visibleStreaks =
    streakFilter === 'holiday'
      ? dashboardData.holidayBridgeStreaks
      : dashboardData.sortedStreaks;

  const activeHoverPoint =
    hoveredDayIdx !== null ? dashboardData.curvePoints[hoveredDayIdx] ?? null : null;

  const workedLabel =
    dashboardData.monthPeriodStatus === 'past'
      ? 'Horas Trabalhadas no Mês'
      : dashboardData.monthPeriodStatus === 'future'
        ? 'Horas Realizadas (Mês Futuro)'
        : `Horas Trabalhadas (até dia ${String(dashboardData.cutoffDay).padStart(2, '0')})`;

  return (
    <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
      {/* Header */}
      <div className="border-b border-slate-200 px-5 py-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h2 className="font-display text-base font-bold text-slate-900 flex items-center gap-2">
            <BarChart3 className="h-4 w-4 text-[#143B63] shrink-0" />
            <span>
              Dashboard da Escala — {monthTitle}
              {teamFilterLabel ? ` · ${teamFilterLabel}` : ''}
            </span>
          </h2>
          <p className="mt-0.5 text-xs text-slate-600">
            Progressão da jornada (base 08h24/dia · 42h/sem), concentração de folgas por colaborador e sequências de folga com feriado.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setCollapsed((prev) => !prev)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors self-start sm:self-auto whitespace-nowrap shrink-0"
        >
          {collapsed ? (
            <>
              <ChevronDown className="h-3.5 w-3.5" />
              Expandir painel
            </>
          ) : (
            <>
              <ChevronUp className="h-3.5 w-3.5" />
              Recolher
            </>
          )}
        </button>
      </div>

      {collapsed ? null : loadingSchedules ? (
        <div className="p-5 grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[0, 1, 2, 3].map((idx) => (
            <div
              key={idx}
              className="h-20 rounded-lg bg-slate-100 animate-pulse"
            />
          ))}
        </div>
      ) : schedules.length === 0 ? (
        <div className="px-5 py-8 text-center space-y-1">
          <p className="text-sm font-medium text-slate-800">
            Sem dados de escala para consolidar em {monthTitle}
          </p>
          <p className="text-xs text-slate-500">
            Importe uma planilha ou adicione colaboradores abaixo para visualizar horas previstas, dias de folga e emendas com feriado.
          </p>
        </div>
      ) : (
        <div>
          {/* 4-Column Flat KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 divide-x divide-slate-200 border-b border-slate-200 bg-slate-50/40">
            <div className="px-5 py-4">
              <p className="text-xs font-medium text-slate-500">{workedLabel}</p>
              <p className="mt-1 font-mono text-xl font-bold tabular-nums text-[#143B63]">
                {formatMinutesAsHours(dashboardData.totalWorkedMinutes)}
              </p>
              <p className="mt-0.5 text-xs text-slate-600 font-mono tabular-nums">
                {dashboardData.overallProgressPct}% da meta · {dashboardData.totalWorkedWorkDays}{' '}
                {dashboardData.totalWorkedWorkDays === 1 ? 'diária' : 'diárias'}
              </p>
            </div>

            <div className="px-5 py-4">
              <p className="text-xs font-medium text-slate-500">Horas Previstas no Mês</p>
              <p className="mt-1 font-mono text-xl font-bold tabular-nums text-slate-900">
                {formatMinutesAsHours(dashboardData.totalPlannedMinutes)}
              </p>
              <p className="mt-0.5 text-xs text-slate-600 font-mono tabular-nums">
                Restam {formatMinutesAsHours(dashboardData.totalRemainingMinutes)} ·{' '}
                {schedules.length} colab.
              </p>
            </div>

            <div className="px-5 py-4">
              <p className="text-xs font-medium text-slate-500">Total de Folgas (DS)</p>
              <p className="mt-1 font-mono text-xl font-bold tabular-nums text-emerald-700">
                {dashboardData.totalOffDays}
              </p>
              <p className="mt-0.5 text-xs text-slate-600 font-mono tabular-nums">
                Média {dashboardData.avgOffDays}/colab.
                {dashboardData.totalBankHoursDays > 0
                  ? ` · ${dashboardData.totalBankHoursDays} BH`
                  : ''}
                {dashboardData.totalHolidayDays > 0
                  ? ` · ${dashboardData.totalHolidayDays} FR`
                  : ''}
              </p>
            </div>

            <div className="px-5 py-4">
              <p className="text-xs font-medium text-slate-500">Folgas em Sequência</p>
              <p className="mt-1 font-mono text-xl font-bold tabular-nums text-amber-700">
                {dashboardData.sortedStreaks.length}
              </p>
              <p className="mt-0.5 text-xs text-slate-600 font-mono tabular-nums">
                {dashboardData.holidayBridgeStreaks.length} com feriado ·{' '}
                {dashboardData.employeesWithStreaks}{' '}
                {dashboardData.employeesWithStreaks === 1 ? 'pessoa' : 'pessoas'}
              </p>
            </div>
          </div>

          {/* Section A: Hours Worked vs Planned Progression */}
          <div className="border-b border-slate-200 px-5 py-5 space-y-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                  <Clock className="h-4 w-4 text-[#143B63]" />
                  Horas Trabalhadas vs. Previstas
                </h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  {hoursChartTab === 'curve'
                    ? 'Evolução acumulada das horas da equipe ao longo dos dias do mês (08h24 por dia de trabalho).'
                    : 'Progresso individual de cada colaborador em relação às horas previstas na escala.'}
                </p>
              </div>

              <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1 self-start sm:self-auto shrink-0">
                <button
                  type="button"
                  onClick={() => setHoursChartTab('curve')}
                  className={`rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                    hoursChartTab === 'curve'
                      ? 'bg-white text-[#143B63] shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Progressão do mês
                </button>
                <button
                  type="button"
                  onClick={() => setHoursChartTab('employees')}
                  className={`rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                    hoursChartTab === 'employees'
                      ? 'bg-white text-[#143B63] shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Por colaborador
                </button>
              </div>
            </div>

            {hoursChartTab === 'curve' ? (
              <div className="space-y-2.5">
                {/* Inline Legend + Hover Readout */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-4 text-slate-600">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2.5 w-4 rounded-xs bg-[#143B63]" />
                      Realizadas ({formatMinutesAsHours(dashboardData.totalWorkedMinutes)})
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-0.5 w-4 border-t-2 border-dashed border-slate-400" />
                      Previstas ({formatMinutesAsHours(dashboardData.totalPlannedMinutes)})
                    </span>
                  </div>

                  <div className="font-mono text-xs tabular-nums text-slate-700 min-h-4">
                    {activeHoverPoint ? (
                      <span>
                        Dia {activeHoverPoint.label} ({activeHoverPoint.weekdayShort}) ·{' '}
                        {activeHoverPoint.cumWorkedMinutes !== null
                          ? `Realizadas ${formatMinutesAsHours(activeHoverPoint.cumWorkedMinutes)}`
                          : 'Previsto'}{' '}
                        / {formatMinutesAsHours(activeHoverPoint.cumPlannedMinutes)} ·{' '}
                        {activeHoverPoint.scheduledCount} em escala
                      </span>
                    ) : (
                      <span className="text-slate-400 font-sans">
                        Passe o cursor sobre o gráfico para detalhes por dia
                      </span>
                    )}
                  </div>
                </div>

                {/* Responsive Clean SVG Chart */}
                <div className="w-full overflow-x-auto">
                  <svg
                    viewBox={`0 0 ${chartGeometry.svgW} ${chartGeometry.svgH}`}
                    className="w-full min-w-[460px] h-auto select-none"
                    role="img"
                    aria-label={`Gráfico de horas trabalhadas versus previstas em ${monthTitle}`}
                    onMouseLeave={() => setHoveredDayIdx(null)}
                  >
                    <defs>
                      <linearGradient id="workedAreaGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#143B63" stopOpacity="0.22" />
                        <stop offset="100%" stopColor="#143B63" stopOpacity="0.02" />
                      </linearGradient>
                    </defs>

                    {/* Horizontal Gridlines & Y Labels */}
                    {chartGeometry.yTicks.map((tick, tickIdx) => (
                      <g key={tickIdx}>
                        <line
                          x1={chartGeometry.padL}
                          y1={tick.y}
                          x2={chartGeometry.svgW - chartGeometry.padR}
                          y2={tick.y}
                          stroke="#E2E8F0"
                          strokeWidth="1"
                        />
                        <text
                          x={chartGeometry.padL - 8}
                          y={tick.y + 3.5}
                          textAnchor="end"
                          fontSize="10"
                          fill="#64748B"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          {tick.label}
                        </text>
                      </g>
                    ))}

                    {/* Planned Dashed Curve */}
                    <path
                      d={chartGeometry.plannedPath}
                      fill="none"
                      stroke="#94A3B8"
                      strokeWidth="1.75"
                      strokeDasharray="4 4"
                    />

                    {/* Worked Filled Area & Solid Line */}
                    {chartGeometry.workedAreaPath && (
                      <path d={chartGeometry.workedAreaPath} fill="url(#workedAreaGrad)" />
                    )}
                    {chartGeometry.workedLinePath && (
                      <path
                        d={chartGeometry.workedLinePath}
                        fill="none"
                        stroke="#143B63"
                        strokeWidth="2.4"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    )}

                    {/* Cutoff Today Marker */}
                    {chartGeometry.cutoffPoint &&
                      dashboardData.monthPeriodStatus === 'current' && (
                        <g>
                          <line
                            x1={chartGeometry.cutoffPoint.x}
                            y1={chartGeometry.padT}
                            x2={chartGeometry.cutoffPoint.x}
                            y2={chartGeometry.padT + chartGeometry.plotH}
                            stroke="#143B63"
                            strokeOpacity="0.35"
                            strokeDasharray="2 3"
                          />
                          <circle
                            cx={chartGeometry.cutoffPoint.x}
                            cy={chartGeometry.cutoffPoint.y}
                            r="4"
                            fill="#143B63"
                            stroke="#FFFFFF"
                            strokeWidth="2"
                          />
                        </g>
                      )}

                    {/* Active Hover Indicator */}
                    {hoveredDayIdx !== null && dashboardData.curvePoints[hoveredDayIdx] && (() => {
                      const pt = dashboardData.curvePoints[hoveredDayIdx];
                      const hx = chartGeometry.xForIndex(hoveredDayIdx);
                      const hyPlanned = chartGeometry.yForMinutes(pt.cumPlannedMinutes);
                      const hyWorked =
                        pt.cumWorkedMinutes !== null
                          ? chartGeometry.yForMinutes(pt.cumWorkedMinutes)
                          : null;
                      return (
                        <g pointerEvents="none">
                          <line
                            x1={hx}
                            y1={chartGeometry.padT}
                            x2={hx}
                            y2={chartGeometry.padT + chartGeometry.plotH}
                            stroke="#475569"
                            strokeWidth="1"
                            strokeOpacity="0.4"
                          />
                          <circle
                            cx={hx}
                            cy={hyPlanned}
                            r="3.5"
                            fill="#64748B"
                            stroke="#FFFFFF"
                            strokeWidth="1.5"
                          />
                          {hyWorked !== null && (
                            <circle
                              cx={hx}
                              cy={hyWorked}
                              r="4"
                              fill="#143B63"
                              stroke="#FFFFFF"
                              strokeWidth="1.5"
                            />
                          )}
                        </g>
                      );
                    })()}

                    {/* X Axis Ticks */}
                    {chartGeometry.xTicks.map(({ pt, idx }) => (
                      <text
                        key={pt.day}
                        x={chartGeometry.xForIndex(idx)}
                        y={chartGeometry.svgH - 8}
                        textAnchor="middle"
                        fontSize="10"
                        fill="#64748B"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        {String(pt.day).padStart(2, '0')}
                      </text>
                    ))}

                    {/* Interactive Hit Columns */}
                    {dashboardData.curvePoints.map((pt, idx) => {
                      const colW =
                        chartGeometry.plotW / Math.max(1, dashboardData.curvePoints.length);
                      const cx = chartGeometry.xForIndex(idx);
                      return (
                        <rect
                          key={pt.day}
                          x={cx - colW / 2}
                          y={chartGeometry.padT}
                          width={colW}
                          height={chartGeometry.plotH}
                          fill="transparent"
                          onMouseEnter={() => setHoveredDayIdx(idx)}
                          onClick={() => setHoveredDayIdx(idx)}
                        />
                      );
                    })}
                  </svg>
                </div>
              </div>
            ) : (
              /* Per-Employee Horizontal Progress Bars */
              <div className="divide-y divide-slate-200 max-h-64 overflow-y-auto border-t border-slate-200">
                {dashboardData.employeeStats.map((emp) => (
                  <div
                    key={emp.id}
                    className="py-2.5 flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-4 text-xs"
                  >
                    <div className="sm:w-44 shrink-0 min-w-0">
                      <button
                        type="button"
                        onClick={() => onSelectEmployeePreview(emp.normalizedName)}
                        className="font-semibold text-slate-900 hover:text-[#143B63] hover:underline truncate block max-w-full text-left"
                      >
                        {emp.employeeName}
                      </button>
                      {emp.department && (
                        <span className="text-[11px] text-slate-500 truncate block">
                          {emp.department}
                        </span>
                      )}
                    </div>

                    <div className="flex-1 flex items-center gap-3">
                      <div className="h-2.5 flex-1 rounded-sm bg-slate-100 overflow-hidden">
                        <div
                          className="h-full bg-[#143B63] transition-all"
                          style={{ width: `${Math.min(100, emp.progressPct)}%` }}
                        />
                      </div>
                      <span className="font-mono tabular-nums text-slate-700 whitespace-nowrap w-32 text-right">
                        <strong className="text-slate-900">
                          {formatMinutesAsHours(emp.workedMinutes)}
                        </strong>{' '}
                        / {formatMinutesAsHours(emp.plannedMinutes)}
                      </span>
                      <span className="font-mono tabular-nums text-slate-500 whitespace-nowrap w-9 text-right">
                        {emp.progressPct}%
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Section B & C: 2-Column Split (Most Off Days per Employee + Consecutive Rest / Holiday Bridges) */}
          <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
            {/* Left: Most Days Off per Employee + Weekday Distribution */}
            <div className="p-5 space-y-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                  <CalendarClock className="h-4 w-4 text-emerald-700" />
                  Dias com Mais Folgas por Funcionário
                </h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  Total de folgas (DS) no mês e os dias da semana em que cada colaborador mais folga.
                </p>
              </div>

              {/* Compact Team Weekday Bar Chart (Dom..Sáb) */}
              <div className="rounded-lg bg-slate-50/80 border border-slate-200/80 px-3.5 py-3">
                <p className="text-[11px] font-medium text-slate-500 mb-2">
                  Distribuição das folgas da equipe por dia da semana
                </p>
                <div className="grid grid-cols-7 gap-2 items-end h-16">
                  {dashboardData.teamWeekdayOffTotals.map((count, wd) => {
                    const heightPct =
                      count > 0
                        ? Math.max(14, Math.round((count / dashboardData.maxTeamWeekdayOff) * 100))
                        : 4;
                    return (
                      <div key={wd} className="flex flex-col items-center gap-1 h-full justify-end">
                        <span className="font-mono text-[10px] font-semibold tabular-nums text-slate-700 leading-none">
                          {count}
                        </span>
                        <div className="w-full flex-1 flex items-end">
                          <div
                            className={`w-full rounded-t-xs transition-all ${
                              count > 0 ? 'bg-emerald-600/85' : 'bg-slate-200'
                            }`}
                            style={{ height: `${heightPct}%` }}
                          />
                        </div>
                        <span className="text-[10px] font-medium text-slate-600 leading-none">
                          {WEEKDAY_SHORT[wd]}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Per-Employee Off-Day List */}
              <div className="divide-y divide-slate-200 max-h-72 overflow-y-auto border-t border-slate-200">
                {dashboardData.offDayRanking.map((emp) => {
                  const topLabel =
                    emp.topOffWeekdays.length === 0
                      ? 'Sem folgas registradas'
                      : emp.topOffWeekdays.length === 1
                        ? `${WEEKDAY_FULL[emp.topOffWeekdays[0]]} (${emp.topOffWeekdayCount}×)`
                        : `${emp.topOffWeekdays
                            .map((wd) => WEEKDAY_SHORT[wd])
                            .join(', ')} (${emp.topOffWeekdayCount}× cada)`;

                  const otherWeekdays = emp.weekdayOffCounts
                    .map((count, wd) => ({ count, wd }))
                    .filter((item) => item.count > 0)
                    .sort((a, b) => b.count - a.count)
                    .map((item) => `${WEEKDAY_SHORT[item.wd]} ${item.count}`)
                    .join(' · ');

                  const barWidth = Math.round(
                    (emp.offDays / dashboardData.maxEmployeeOffDays) * 100
                  );

                  return (
                    <div key={emp.id} className="py-2.5 space-y-1 text-xs">
                      <div className="flex items-baseline justify-between gap-3">
                        <button
                          type="button"
                          onClick={() => onSelectEmployeePreview(emp.normalizedName)}
                          className="font-semibold text-slate-900 hover:text-[#143B63] hover:underline truncate text-left"
                        >
                          {emp.employeeName}
                        </button>
                        <div className="flex items-center gap-2 shrink-0 font-mono tabular-nums">
                          <span className="font-semibold text-emerald-700">
                            {emp.offDays} {emp.offDays === 1 ? 'folga' : 'folgas'}
                          </span>
                          {emp.holidayDays > 0 && (
                            <span className="text-amber-700">· {emp.holidayDays} FR</span>
                          )}
                          {emp.bankHoursDays > 0 && (
                            <span className="text-violet-700">· {emp.bankHoursDays} BH</span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2.5">
                        <div className="h-1.5 w-20 rounded-xs bg-slate-100 overflow-hidden shrink-0">
                          <div
                            className="h-full bg-emerald-600"
                            style={{ width: `${barWidth}%` }}
                          />
                        </div>
                        <span className="text-slate-700 font-medium truncate">
                          Mais folga: {topLabel}
                        </span>
                      </div>

                      {otherWeekdays && (
                        <p className="text-[11px] font-mono tabular-nums text-slate-500">
                          {otherWeekdays}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Right: Consecutive Days Off (Folga + Feriado / Folgas seguidas) */}
            <div className="p-5 space-y-4">
              <div className="flex flex-col gap-2.5 sm:flex-row sm:items-start sm:justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                    <Repeat className="h-4 w-4 text-amber-700" />
                    Folgas em Sequência (Folga + Feriado)
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Emendas de 2 ou mais dias seguidos de descanso (DS, FR e BH).
                  </p>
                </div>

                <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1 self-start shrink-0">
                  <button
                    type="button"
                    onClick={() => setStreakFilter('all')}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                      streakFilter === 'all'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Todas ({dashboardData.sortedStreaks.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setStreakFilter('holiday')}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                      streakFilter === 'holiday'
                        ? 'bg-white text-amber-800 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Com feriado ({dashboardData.holidayBridgeStreaks.length})
                  </button>
                </div>
              </div>

              {visibleStreaks.length === 0 ? (
                <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50/50 px-4 py-8 text-center text-xs text-slate-500">
                  {streakFilter === 'holiday'
                    ? 'Nenhuma emenda de folga com feriado encontrada neste mês.'
                    : 'Nenhuma sequência de 2 ou mais dias seguidos de folga ou feriado neste mês.'}
                </div>
              ) : (
                <div className="divide-y divide-slate-200 max-h-[348px] overflow-y-auto border-t border-slate-200">
                  {visibleStreaks.map((seq, idx) => {
                    const monthStr = String(dashboardData.monthNumber).padStart(2, '0');
                    const dateRange = `${String(seq.startDay).padStart(2, '0')}/${monthStr} a ${String(
                      seq.endDay
                    ).padStart(2, '0')}/${monthStr}`;
                    const sequenceNotation = seq.codes.map(codeToShortDisplay).join(' + ');
                    const typeLabel =
                      seq.hasHoliday && seq.hasOffDay
                        ? 'Folga + Feriado'
                        : seq.hasBankHours && seq.hasOffDay
                          ? 'Folga + Banco de Horas'
                          : seq.hasHoliday
                            ? 'Feriados seguidos'
                            : 'Folgas seguidas';

                    return (
                      <div
                        key={`${seq.employeeId}-${seq.startDay}-${idx}`}
                        className="py-2.5 flex items-start justify-between gap-3 text-xs"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                            <button
                              type="button"
                              onClick={() => onSelectEmployeePreview(seq.normalizedName)}
                              className="font-semibold text-slate-900 hover:text-[#143B63] hover:underline truncate text-left"
                            >
                              {seq.employeeName}
                            </button>
                            <span
                              className={`text-[11px] font-semibold ${
                                seq.hasHoliday && seq.hasOffDay
                                  ? 'text-amber-700'
                                  : seq.hasBankHours
                                    ? 'text-violet-700'
                                    : 'text-emerald-700'
                              }`}
                            >
                              {typeLabel}
                            </span>
                          </div>
                          <p className="font-mono text-[11px] tabular-nums text-slate-600">
                            {dateRange} · {sequenceNotation}
                          </p>
                        </div>

                        <span className="font-mono text-xs font-bold tabular-nums text-slate-900 whitespace-nowrap shrink-0">
                          {seq.length} dias
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
