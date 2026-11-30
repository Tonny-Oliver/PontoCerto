import React, { useEffect, useMemo, useState } from 'react';
import { CalendarDays, CheckCircle2, RotateCcw } from 'lucide-react';
import { EmployeeScheduleRecord, ScheduleDayCode } from '../types/schedule';
import { batchAdjustHolidayForSchedules } from '../utils/scheduleService';
import { getDaysInMonth } from '../utils/scheduleSpreadsheet';

const WEEKDAY_LETTERS = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];
const WEEKDAY_SHORT_PT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

interface SuperAdminHolidayPanelProps {
  year: number;
  month: number; // 0-based
  monthKey: string;
  monthTitle: string;
  schedules: EmployeeScheduleRecord[];
  loadingSchedules: boolean;
  uid: string;
  onSyncDraftDays: (
    updatedDaysByScheduleId: Record<string, Record<string, ScheduleDayCode>>,
    changedDayKeys: string[]
  ) => void;
  onFeedback: (feedback: { type: 'success' | 'error'; message: string }) => void;
}

export const SuperAdminHolidayPanel: React.FC<SuperAdminHolidayPanelProps> = ({
  year,
  month,
  monthKey,
  monthTitle,
  schedules,
  loadingSchedules,
  uid,
  onSyncDraftDays,
  onFeedback,
}) => {
  const [selectedDayKeys, setSelectedDayKeys] = useState<string[]>([]);
  const [preserveOtherSpecialCodes, setPreserveOtherSpecialCodes] = useState<boolean>(true);
  const [submittingMode, setSubmittingMode] = useState<'apply' | 'remove' | null>(null);

  const totalDays = useMemo(() => getDaysInMonth(year, month), [year, month]);

  // Clear day selection whenever the viewed month changes
  useEffect(() => {
    setSelectedDayKeys([]);
  }, [monthKey]);

  const monthDays = useMemo(() => {
    return Array.from({ length: totalDays }, (_, idx) => {
      const day = idx + 1;
      const key = String(day);
      const weekday = new Date(year, month, day).getDay();

      let holidayCount = 0;
      let offCount = 0;
      for (const emp of schedules) {
        const code: ScheduleDayCode = emp.days[key] || 'T';
        if (code === 'FR') holidayCount++;
        else if (code === 'F') offCount++;
      }

      return {
        day,
        key,
        label: String(day).padStart(2, '0'),
        weekday,
        weekdayLetter: WEEKDAY_LETTERS[weekday],
        weekdayShort: WEEKDAY_SHORT_PT[weekday],
        isSunday: weekday === 0,
        holidayCount,
        offCount,
      };
    });
  }, [year, month, totalDays, schedules]);

  const sortedSelectedDays = useMemo(() => {
    return [...selectedDayKeys]
      .map((k) => Number(k))
      .filter((n) => Number.isInteger(n) && n >= 1 && n <= totalDays)
      .sort((a, b) => a - b)
      .map((n) => monthDays[n - 1])
      .filter(Boolean);
  }, [selectedDayKeys, totalDays, monthDays]);

  const previewStats = useMemo(() => {
    if (sortedSelectedDays.length === 0 || schedules.length === 0) {
      return null;
    }

    const employeesToApply = new Set<string>();
    const employeesWithHoliday = new Set<string>();
    const preservedOffNames = new Set<string>();
    const preservedOtherNames = new Set<string>();
    let applyCellChanges = 0;
    let removeCellChanges = 0;
    let preservedOffCells = 0;
    let preservedOtherCells = 0;
    let alreadyHolidayCells = 0;

    for (const emp of schedules) {
      for (const dayInfo of sortedSelectedDays) {
        const code: ScheduleDayCode = emp.days[dayInfo.key] || 'T';
        if (code === 'F') {
          preservedOffCells++;
          preservedOffNames.add(emp.employeeName);
        } else if (code === 'FR') {
          alreadyHolidayCells++;
          removeCellChanges++;
          employeesWithHoliday.add(emp.id);
        } else if (
          preserveOtherSpecialCodes &&
          (code === 'FE' || code === 'A' || code === 'BH')
        ) {
          preservedOtherCells++;
          preservedOtherNames.add(emp.employeeName);
        } else {
          applyCellChanges++;
          employeesToApply.add(emp.id);
        }
      }
    }

    return {
      employeesToApplyCount: employeesToApply.size,
      employeesWithHolidayCount: employeesWithHoliday.size,
      applyCellChanges,
      removeCellChanges,
      preservedOffCells,
      preservedOtherCells,
      alreadyHolidayCells,
      preservedOffNames: Array.from(preservedOffNames).sort((a, b) =>
        a.localeCompare(b, 'pt-BR')
      ),
      preservedOtherNames: Array.from(preservedOtherNames).sort((a, b) =>
        a.localeCompare(b, 'pt-BR')
      ),
    };
  }, [sortedSelectedDays, schedules, preserveOtherSpecialCodes]);

  const handleToggleDay = (dayKey: string) => {
    setSelectedDayKeys((prev) =>
      prev.includes(dayKey) ? prev.filter((item) => item !== dayKey) : [...prev, dayKey]
    );
  };

  const handleExecute = async (mode: 'apply' | 'remove') => {
    if (sortedSelectedDays.length === 0 || schedules.length === 0 || submittingMode) {
      return;
    }

    setSubmittingMode(mode);
    try {
      const dayKeys = sortedSelectedDays.map((d) => d.key);
      const result = await batchAdjustHolidayForSchedules({
        schedules,
        dayKeys,
        totalDaysInMonth: totalDays,
        mode,
        preserveOtherSpecialCodes,
        uid,
      });

      if (result.updatedCount > 0) {
        onSyncDraftDays(result.updatedDaysByScheduleId, dayKeys);
      }

      const dayLabels = sortedSelectedDays.map((d) => `dia ${d.label}`).join(', ');
      if (mode === 'apply') {
        const preservedParts: string[] = [];
        if (result.preservedOffCount > 0) {
          preservedParts.push(
            `${result.preservedOffCount} ${
              result.preservedOffCount === 1 ? 'folga preservada' : 'folgas preservadas'
            }`
          );
        }
        if (result.preservedOtherCount > 0) {
          preservedParts.push(
            `${result.preservedOtherCount} ${
              result.preservedOtherCount === 1
                ? 'registro especial mantido'
                : 'registros especiais mantidos'
            }`
          );
        }
        const suffix = preservedParts.length > 0 ? ` (${preservedParts.join(' · ')})` : '';
        onFeedback({
          type: 'success',
          message:
            result.updatedCount > 0
              ? `Feriado (FR) aplicado em ${dayLabels} para ${result.updatedCount} ${
                  result.updatedCount === 1 ? 'colaborador' : 'colaboradores'
                }${suffix}.`
              : `Nenhuma alteração necessária em ${dayLabels}${suffix}.`,
        });
      } else {
        onFeedback({
          type: 'success',
          message:
            result.updatedCount > 0
              ? `Feriado (FR) removido em ${dayLabels} de ${result.updatedCount} ${
                  result.updatedCount === 1 ? 'colaborador' : 'colaboradores'
                }. Folgas existentes não foram alteradas.`
              : `Nenhum feriado (FR) encontrado em ${dayLabels} para remover.`,
        });
      }
    } catch {
      onFeedback({
        type: 'error',
        message: 'Não foi possível aplicar o ajuste de feriados. Tente novamente.',
      });
    } finally {
      setSubmittingMode(null);
    }
  };

  return (
    <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
      <div className="border-b border-slate-200 px-5 py-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="font-display text-base font-bold text-slate-900 flex items-center gap-2">
            <CalendarDays className="h-4 w-4 text-amber-600" />
            Ajuste de Feriados em Lote
          </h2>
        </div>

        {sortedSelectedDays.length > 0 && (
          <button
            type="button"
            onClick={() => setSelectedDayKeys([])}
            className="self-start sm:self-auto text-xs font-medium text-[#143B63] hover:underline whitespace-nowrap"
          >
            Limpar seleção ({sortedSelectedDays.length})
          </button>
        )}
      </div>

      {loadingSchedules ? (
        <div className="px-5 py-6 text-xs text-slate-500">
          Carregando escalas de {monthTitle}...
        </div>
      ) : schedules.length === 0 ? (
        <div className="px-5 py-6 text-xs text-slate-500">
          Nenhuma escala publicada em {monthTitle}. Importe a planilha ou adicione colaboradores para lançar feriados em lote.
        </div>
      ) : (
        <div className="p-5 space-y-4">
          {/* Month Day Picker Grid */}
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
              <p className="text-xs font-semibold text-slate-700">
                Selecione o(s) dia(s) de {monthTitle} para ajustar ({schedules.length}{' '}
                {schedules.length === 1 ? 'colaborador' : 'colaboradores'}):
              </p>
              <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-500">
                <span className="h-2 w-2 rounded-xs bg-amber-500" />
                Indica dia com feriado já lançado
              </span>
            </div>

            <div className="grid grid-cols-7 sm:grid-cols-11 lg:grid-cols-16 gap-1.5">
              {monthDays.map((d) => {
                const isSelected = selectedDayKeys.includes(d.key);
                const hasExistingHoliday = d.holidayCount > 0;

                return (
                  <button
                    key={d.key}
                    type="button"
                    onClick={() => handleToggleDay(d.key)}
                    aria-pressed={isSelected}
                    title={`Dia ${d.label} (${d.weekdayShort}) · ${d.holidayCount} em feriado · ${d.offCount} de folga`}
                    className={`relative flex flex-col items-center justify-center rounded-lg border py-1.5 px-1 transition-colors ${
                      isSelected
                        ? 'border-amber-700 bg-amber-600 text-white shadow-xs'
                        : hasExistingHoliday
                          ? 'border-amber-300 bg-amber-50/70 text-amber-950 hover:bg-amber-100/70'
                          : d.isSunday
                            ? 'border-slate-200 bg-slate-100/75 text-slate-800 hover:border-slate-300 hover:bg-slate-100'
                            : 'border-slate-200 bg-white text-slate-800 hover:border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    <span
                      className={`text-[9px] leading-none font-medium ${
                        isSelected ? 'text-amber-100' : 'text-slate-400'
                      }`}
                    >
                      {d.weekdayLetter}
                    </span>
                    <span className="mt-0.5 font-mono text-xs font-semibold tabular-nums leading-none">
                      {d.label}
                    </span>
                    {hasExistingHoliday && (
                      <span
                        className={`mt-1 h-1.5 w-1.5 rounded-xs ${
                          isSelected ? 'bg-white' : 'bg-amber-500'
                        }`}
                        aria-hidden="true"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Impact Preview & Actions */}
          {!previewStats ? (
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-4 py-3 text-xs text-slate-600">
              Clique em um ou mais dias acima para ver quem receberá <strong className="font-mono text-amber-800">FR</strong> e quem permanecerá de <strong className="font-mono text-emerald-700">Folga (F)</strong> antes de confirmar.
            </div>
          ) : (
            <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold text-slate-900">
                  Prévia para{' '}
                  {sortedSelectedDays.length === 1
                    ? `dia ${sortedSelectedDays[0].label} (${sortedSelectedDays[0].weekdayShort})`
                    : `${sortedSelectedDays.length} dias (${sortedSelectedDays
                        .map((d) => d.label)
                        .join(', ')})`}
                </p>
                <span className="text-[11px] text-slate-500">
                  Escopo: todos os {schedules.length} colaboradores do mês
                </span>
              </div>

              {/* Impact KPIs */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2.5">
                  <p className="text-[11px] font-medium text-amber-900">
                    Receberão Feriado (FR)
                  </p>
                  <p className="mt-0.5 font-mono text-lg font-bold tabular-nums text-amber-800">
                    {previewStats.employeesToApplyCount}
                  </p>
                  <p className="text-[10px] text-amber-800/80">
                    {sortedSelectedDays.length > 1
                      ? `${previewStats.applyCellChanges} marcações`
                      : previewStats.employeesToApplyCount === 1
                        ? 'colaborador'
                        : 'colaboradores'}
                  </p>
                </div>

                <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2.5">
                  <p className="text-[11px] font-medium text-emerald-900">
                    Folga preservada (DS/F)
                  </p>
                  <p className="mt-0.5 font-mono text-lg font-bold tabular-nums text-emerald-800">
                    {previewStats.preservedOffNames.length}
                  </p>
                  <p className="text-[10px] text-emerald-800/80">
                    Folga prevalece sempre
                  </p>
                </div>

                <div className="rounded-lg border border-slate-200 bg-white px-3 py-2.5">
                  <p className="text-[11px] font-medium text-slate-600">
                    Já marcados como FR
                  </p>
                  <p className="mt-0.5 font-mono text-lg font-bold tabular-nums text-slate-800">
                    {previewStats.employeesWithHolidayCount}
                  </p>
                  <p className="text-[10px] text-slate-500">
                    Sem alteração
                  </p>
                </div>

                <div className="rounded-lg border border-slate-200 bg-white px-3 py-2.5">
                  <p className="text-[11px] font-medium text-slate-600">
                    Outros mantidos (FE/A/BH)
                  </p>
                  <p className="mt-0.5 font-mono text-lg font-bold tabular-nums text-slate-800">
                    {previewStats.preservedOtherNames.length}
                  </p>
                  <p className="text-[10px] text-slate-500">
                    {preserveOtherSpecialCodes ? 'Protegidos' : 'Serão convertidos'}
                  </p>
                </div>
              </div>

              {/* Names protected by Folga rule */}
              {previewStats.preservedOffNames.length > 0 && (
                <div className="rounded-lg border border-emerald-200/80 bg-emerald-50/60 px-3.5 py-2.5 text-xs text-emerald-950">
                  <span className="font-semibold">Folga mantida (não sobrescrita): </span>
                  <span>
                    {previewStats.preservedOffNames.slice(0, 8).join(', ')}
                    {previewStats.preservedOffNames.length > 8
                      ? ` e mais ${previewStats.preservedOffNames.length - 8}`
                      : ''}
                  </span>
                </div>
              )}

              {/* Checkbox & Action Buttons */}
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between pt-1">
                <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={preserveOtherSpecialCodes}
                    onChange={(e) => setPreserveOtherSpecialCodes(e.target.checked)}
                    className="rounded border-slate-300 text-[#143B63] focus:ring-[#143B63]"
                  />
                  <span>
                    Também preservar Férias (FE), Afastamento (A) e Banco de Horas (BH)
                  </span>
                </label>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {previewStats.removeCellChanges > 0 && (
                    <button
                      type="button"
                      disabled={submittingMode !== null}
                      onClick={() => void handleExecute('remove')}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 transition-colors"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      {submittingMode === 'remove'
                        ? 'Removendo...'
                        : `Remover Feriado (${previewStats.employeesWithHolidayCount})`}
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={submittingMode !== null || previewStats.applyCellChanges === 0}
                    onClick={() => void handleExecute('apply')}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50 transition-colors"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {submittingMode === 'apply'
                      ? 'Aplicando...'
                      : `Lançar Feriado para todos (${previewStats.employeesToApplyCount})`}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
