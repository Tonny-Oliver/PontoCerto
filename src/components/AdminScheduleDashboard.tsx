import React, { useMemo, useState } from 'react';
import {
  BarChart3,
  CalendarClock,
  ChevronDown,
  ChevronUp,
  Download,
  FileText,
  Repeat,
} from 'lucide-react';
import { EmployeeScheduleRecord, ScheduleDayCode } from '../types/schedule';
import {
  exportDashboardToExcel,
  exportDashboardToPdf,
} from '../utils/dashboardExport';
import { getDaysInMonth } from '../utils/scheduleSpreadsheet';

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
  offDays: number;
  holidayDays: number;
  bankHoursDays: number;
  weekdayOffCounts: number[]; // index 0..6
  topOffWeekdays: number[];
  topOffWeekdayCount: number;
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
  const [streakFilter, setStreakFilter] = useState<'all' | 'holiday'>('all');
  const [exportingFormat, setExportingFormat] = useState<'pdf' | 'xlsx' | null>(null);

  const dashboardData = useMemo(() => {
    const totalDays = getDaysInMonth(year, month);
    const monthNumber = month + 1;

    const dayWeekdays = Array.from({ length: totalDays }, (_, idx) =>
      new Date(year, month, idx + 1).getDay()
    );

    const teamWeekdayOffTotals = new Array<number>(7).fill(0);
    const employeeStats: EmployeeStats[] = [];
    const streaks: StreakSequence[] = [];

    for (const emp of schedules) {
      const activeDays = draftDaysMap[emp.id] ?? emp.days;
      const weekdayOffCounts = new Array<number>(7).fill(0);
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

      const maxWeekdayOff = Math.max(...weekdayOffCounts);
      const topOffWeekdays =
        maxWeekdayOff > 0
          ? weekdayOffCounts
              .map((count, wd) => ({ count, wd }))
              .filter((item) => item.count === maxWeekdayOff)
              .map((item) => item.wd)
          : [];

      employeeStats.push({
        id: emp.id,
        employeeName: emp.employeeName,
        normalizedName: emp.normalizedName,
        department: emp.department,
        offDays,
        holidayDays,
        bankHoursDays,
        weekdayOffCounts,
        topOffWeekdays,
        topOffWeekdayCount: maxWeekdayOff,
      });
    }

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
    const maxTeamWeekdayOff = Math.max(1, ...teamWeekdayOffTotals);
    const maxEmployeeOffDays = Math.max(1, ...offDayRanking.map((e) => e.offDays));

    return {
      monthNumber,
      offDayRanking,
      teamWeekdayOffTotals,
      maxTeamWeekdayOff,
      maxEmployeeOffDays,
      sortedStreaks,
      holidayBridgeStreaks,
    };
  }, [schedules, draftDaysMap, year, month]);

  const visibleStreaks =
    streakFilter === 'holiday'
      ? dashboardData.holidayBridgeStreaks
      : dashboardData.sortedStreaks;

  const handleExportDashboard = async (format: 'pdf' | 'xlsx') => {
    if (schedules.length === 0 || exportingFormat) return;
    setExportingFormat(format);
    try {
      const payload = {
        year,
        monthZeroBased: month,
        monthTitle,
        teamFilterLabel,
        offDayRanking: dashboardData.offDayRanking,
        teamWeekdayOffTotals: dashboardData.teamWeekdayOffTotals,
        sortedStreaks: dashboardData.sortedStreaks,
      };
      if (format === 'pdf') {
        await exportDashboardToPdf(payload);
      } else {
        await exportDashboardToExcel(payload);
      }
    } catch (err) {
      console.error('Erro ao exportar dados do dashboard:', err);
    } finally {
      setExportingFormat(null);
    }
  };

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
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto shrink-0">
          {!loadingSchedules && schedules.length > 0 && (
            <>
              <button
                type="button"
                disabled={exportingFormat !== null}
                onClick={() => void handleExportDashboard('pdf')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 transition-colors whitespace-nowrap"
              >
                <FileText className="h-3.5 w-3.5 text-[#143B63]" />
                {exportingFormat === 'pdf' ? 'Gerando PDF...' : 'Exportar PDF'}
              </button>
              <button
                type="button"
                disabled={exportingFormat !== null}
                onClick={() => void handleExportDashboard('xlsx')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 transition-colors whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5 text-[#143B63]" />
                {exportingFormat === 'xlsx' ? 'Gerando Excel...' : 'Exportar Excel'}
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => setCollapsed((prev) => !prev)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap"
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
          {/* 2-Column Split (Most Off Days per Employee + Consecutive Rest / Holiday Bridges) */}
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
