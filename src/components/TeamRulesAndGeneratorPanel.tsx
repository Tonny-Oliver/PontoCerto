import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeftRight,
  CalendarDays,
  CheckCircle2,
  Plus,
  Save,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  EmployeeScheduleRecord,
  ParsedMonthBlock,
  SCHEDULE_CODE_CYCLE,
  SCHEDULE_DAY_META,
  ScheduleDayCode,
  TeamRotationPattern,
  TeamScheduleRule,
} from '../types/schedule';
import {
  getTeamScheduleRule,
  publishMultiMonthSchedules,
  saveTeamScheduleRule,
} from '../utils/scheduleService';
import {
  formatMonthKey,
  getDaysInMonth,
  MONTH_NAMES_PT,
} from '../utils/scheduleSpreadsheet';
import {
  buildTeamRuleKey,
  classifyMonthlySwapGroups,
  createDefaultTeamRule,
  decodeIncompatiblePair,
  encodeIncompatiblePair,
  GeneratedEmployeeSchedule,
  generateNextMonthSchedules,
  SmartGenerationResult,
} from '../utils/smartScheduleGenerator';

const WEEKDAY_HEADERS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const WEEKDAY_FULL_NAMES = [
  'Domingo',
  'Segunda-feira',
  'Terça-feira',
  'Quarta-feira',
  'Quinta-feira',
  'Sexta-feira',
  'Sábado',
];
const WEEKDAY_LETTERS = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];
const TEAM_FILTER_ALL = '__ALL__';
const TEAM_FILTER_NONE = '__NONE__';

function formatCompactPeerName(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return fullName.trim();
  return `${parts[0]} ${parts[1].charAt(0)}.`;
}

const ROTATION_OPTIONS: Array<{
  value: TeamRotationPattern;
  title: string;
  description: string;
}> = [
  {
    value: 'backward',
    title: 'Voltar 1 dia por semana',
    description: 'Sáb → Sex → Qui → Qua → Ter → Seg (padrão regressivo)',
  },
  {
    value: 'forward',
    title: 'Avançar 1 dia por semana',
    description: 'Seg → Ter → Qua → Qui → Sex → Sáb (padrão progressivo)',
  },
  {
    value: 'monthly_swap',
    title: 'Alternância mensal (2 grupos)',
    description: 'Folga fixa durante o mês, alternando entre 2 grupos no mês seguinte',
  },
  {
    value: 'fixed',
    title: 'Manter dia fixo da semana',
    description: 'Repete na próxima escala o mesmo dia da semana do mês atual',
  },
  {
    value: 'auto',
    title: 'Detectar por colaborador',
    description: 'Identifica automaticamente o padrão individual de cada pessoa',
  },
];

interface TeamOption {
  name: string;
  count: number;
}

interface TeamRulesAndGeneratorPanelProps {
  isOpen: boolean;
  onClose: () => void;
  year: number;
  month: number; // 0-based
  monthTitle: string;
  schedules: EmployeeScheduleRecord[];
  draftDaysMap: Record<string, Record<string, ScheduleDayCode>>;
  loadingSchedules: boolean;
  teamOptions: TeamOption[];
  unassignedCount: number;
  activeTeamFilter: string;
  uid: string;
  onSelectMonth?: (year: number, monthZeroBased: number) => void;
  onFeedback: (feedback: { type: 'success' | 'error'; message: string } | null) => void;
}

export const TeamRulesAndGeneratorPanel: React.FC<TeamRulesAndGeneratorPanelProps> = ({
  isOpen,
  onClose,
  year,
  month,
  monthTitle,
  schedules,
  draftDaysMap,
  loadingSchedules,
  teamOptions,
  unassignedCount,
  activeTeamFilter,
  uid,
  onSelectMonth,
  onFeedback,
}) => {
  const [selectedScope, setSelectedScope] = useState<string>(activeTeamFilter);
  const [rule, setRule] = useState<TeamScheduleRule>(() =>
    createDefaultTeamRule('todas_equipes', 'Todas as equipes')
  );
  const [loadingRule, setLoadingRule] = useState<boolean>(false);
  const [savingRule, setSavingRule] = useState<boolean>(false);
  const [ruleDirty, setRuleDirty] = useState<boolean>(false);
  const [modalNotice, setModalNotice] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  // Pair builder state
  const [pairEmpA, setPairEmpA] = useState<string>('');
  const [pairEmpB, setPairEmpB] = useState<string>('');
  const [pairError, setPairError] = useState<string | null>(null);

  // Target-month mini calendar mode: blocked dates vs holidays (FR)
  const [calendarToolMode, setCalendarToolMode] = useState<'blocked' | 'holiday'>('blocked');
  const [targetHolidayDays, setTargetHolidayDays] = useState<number[]>([]);

  // Generation & preview state
  const [previewResult, setPreviewResult] = useState<SmartGenerationResult | null>(null);
  const [previewRows, setPreviewRows] = useState<GeneratedEmployeeSchedule[]>([]);
  const [isPreviewInverted, setIsPreviewInverted] = useState<boolean>(false);
  const [invertedPairKeys, setInvertedPairKeys] = useState<string[]>([]);
  const [openSwapPickerNorm, setOpenSwapPickerNorm] = useState<string | null>(null);
  const [publishing, setPublishing] = useState<boolean>(false);
  const modalBodyRef = useRef<HTMLDivElement | null>(null);
  const previewSectionRef = useRef<HTMLDivElement | null>(null);

  // Sync selectedScope with activeTeamFilter whenever the modal opens or filter changes
  useEffect(() => {
    if (isOpen) {
      setSelectedScope(activeTeamFilter);
      setModalNotice(null);
    }
  }, [isOpen, activeTeamFilter]);

  // Compute next month (target)
  const targetYear = month === 11 ? year + 1 : year;
  const targetMonth = month === 11 ? 0 : month + 1;
  const targetMonthKey = useMemo(
    () => formatMonthKey(targetYear, targetMonth),
    [targetYear, targetMonth]
  );
  const targetMonthTitle = `${MONTH_NAMES_PT[targetMonth]} de ${targetYear}`;
  const targetTotalDays = useMemo(
    () => getDaysInMonth(targetYear, targetMonth),
    [targetYear, targetMonth]
  );
  const targetFirstWeekday = useMemo(
    () => new Date(targetYear, targetMonth, 1).getDay(),
    [targetYear, targetMonth]
  );
  const targetTrailingEmpty = useMemo(
    () => (7 - ((targetFirstWeekday + targetTotalDays) % 7)) % 7,
    [targetFirstWeekday, targetTotalDays]
  );

  const targetDaysInfo = useMemo(() => {
    return Array.from({ length: targetTotalDays }, (_, idx) => {
      const day = idx + 1;
      const weekday = new Date(targetYear, targetMonth, day).getDay();
      return {
        day,
        key: String(day),
        label: String(day).padStart(2, '0'),
        weekday,
        weekdayLetter: WEEKDAY_LETTERS[weekday],
        isSunday: weekday === 0,
      };
    });
  }, [targetYear, targetMonth, targetTotalDays]);

  const scopeDisplayName = useMemo(() => {
    if (selectedScope === TEAM_FILTER_ALL) return 'Todas as equipes';
    if (selectedScope === TEAM_FILTER_NONE) return 'Sem equipe';
    return selectedScope;
  }, [selectedScope]);

  // Employees in the selected scope (with any unsaved inline draft days merged)
  const scopeEmployees = useMemo(() => {
    const filtered =
      selectedScope === TEAM_FILTER_ALL
        ? schedules
        : selectedScope === TEAM_FILTER_NONE
          ? schedules.filter((item) => !item.department.trim())
          : schedules.filter((item) => item.department.trim() === selectedScope);

    return filtered.map((item) => ({
      ...item,
      days: draftDaysMap[item.id] ?? item.days,
    }));
  }, [schedules, selectedScope, draftDaysMap]);

  const employeeNameByNorm = useMemo(() => {
    const map = new Map<string, string>();
    for (const emp of schedules) {
      map.set(emp.normalizedName, emp.employeeName);
    }
    return map;
  }, [schedules]);

  // Live preview of Group A vs Group B split when monthly_swap is selected
  const monthlySwapPreview = useMemo(() => {
    if (rule.rotationPattern !== 'monthly_swap' || scopeEmployees.length === 0) {
      return null;
    }
    const map = classifyMonthlySwapGroups(
      scopeEmployees,
      year,
      month,
      rule.fixedSundayOff,
      rule.monthlyAltWeekdayA,
      rule.monthlyAltWeekdayB,
      rule.incompatiblePairs
    );
    const groupANames: string[] = [];
    const groupBNames: string[] = [];
    for (const emp of scopeEmployees) {
      const info = map.get(emp.normalizedName);
      if (info?.group === 'A') groupANames.push(emp.employeeName);
      else groupBNames.push(emp.employeeName);
    }
    return { groupANames, groupBNames };
  }, [
    rule.rotationPattern,
    rule.fixedSundayOff,
    rule.monthlyAltWeekdayA,
    rule.monthlyAltWeekdayB,
    rule.incompatiblePairs,
    scopeEmployees,
    year,
    month,
  ]);

  // Map each preview employee to their incompatible colleagues present in the preview
  const incompatiblePeersByNorm = useMemo(() => {
    const rowByNorm = new Map<string, GeneratedEmployeeSchedule>();
    for (const row of previewRows) {
      rowByNorm.set(row.normalizedName, row);
    }
    const map = new Map<string, Array<{ normalizedName: string; employeeName: string }>>();
    for (const encoded of rule.incompatiblePairs) {
      const decoded = decodeIncompatiblePair(encoded);
      if (!decoded) continue;
      const [normA, normB] = decoded;
      const rowA = rowByNorm.get(normA);
      const rowB = rowByNorm.get(normB);
      if (!rowA || !rowB) continue;

      const listA = map.get(normA) ?? [];
      if (!listA.some((item) => item.normalizedName === normB)) {
        listA.push({ normalizedName: normB, employeeName: rowB.employeeName });
        map.set(normA, listA);
      }

      const listB = map.get(normB) ?? [];
      if (!listB.some((item) => item.normalizedName === normA)) {
        listB.push({ normalizedName: normA, employeeName: rowA.employeeName });
        map.set(normB, listB);
      }
    }
    return map;
  }, [previewRows, rule.incompatiblePairs]);

  // Load saved team rule from Firestore when modal opens or selectedScope changes
  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    const loadRule = async () => {
      setLoadingRule(true);
      setPreviewResult(null);
      setPreviewRows([]);
      setIsPreviewInverted(false);
      setInvertedPairKeys([]);
      setOpenSwapPickerNorm(null);
      setPairEmpA('');
      setPairEmpB('');
      setPairError(null);
      setModalNotice(null);
      try {
        const fetched = await getTeamScheduleRule(selectedScope, scopeDisplayName);
        if (active) {
          setRule(fetched);
          setRuleDirty(false);
        }
      } catch {
        if (active) {
          const fallbackKey = buildTeamRuleKey(selectedScope);
          setRule(createDefaultTeamRule(fallbackKey, scopeDisplayName));
          setRuleDirty(false);
        }
      } finally {
        if (active) setLoadingRule(false);
      }
    };
    void loadRule();
    return () => {
      active = false;
    };
  }, [isOpen, selectedScope, scopeDisplayName]);

  // Reset preview and target holidays when month changes
  useEffect(() => {
    setPreviewResult(null);
    setPreviewRows([]);
    setIsPreviewInverted(false);
    setInvertedPairKeys([]);
    setOpenSwapPickerNorm(null);
    setTargetHolidayDays([]);
  }, [targetMonthKey]);

  if (!isOpen) {
    return null;
  }

  const updateRuleField = <K extends keyof TeamScheduleRule>(
    key: K,
    value: TeamScheduleRule[K]
  ) => {
    setRule((prev) => ({ ...prev, [key]: value }));
    setRuleDirty(true);
    setModalNotice(null);
  };

  const handleToggleBlockedWeekday = (wd: number) => {
    setRule((prev) => {
      const exists = prev.blockedWeekdays.includes(wd);
      const next = exists
        ? prev.blockedWeekdays.filter((item) => item !== wd)
        : [...prev.blockedWeekdays, wd].sort((a, b) => a - b);
      return { ...prev, blockedWeekdays: next };
    });
    setRuleDirty(true);
    setModalNotice(null);
  };

  const handleToggleTargetDay = (day: number) => {
    if (calendarToolMode === 'blocked') {
      setRule((prev) => {
        const exists = prev.blockedDates.includes(day);
        const next = exists
          ? prev.blockedDates.filter((d) => d !== day)
          : [...prev.blockedDates, day].sort((a, b) => a - b);
        return { ...prev, blockedDates: next };
      });
      setRuleDirty(true);
      setModalNotice(null);
    } else {
      setTargetHolidayDays((prev) =>
        prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day].sort((a, b) => a - b)
      );
    }
  };

  const handleAddIncompatiblePair = () => {
    setPairError(null);
    if (!pairEmpA || !pairEmpB) {
      setPairError('Selecione dois colaboradores diferentes.');
      return;
    }
    if (pairEmpA === pairEmpB) {
      setPairError('Escolha dois colaboradores diferentes para a restrição.');
      return;
    }
    const encoded = encodeIncompatiblePair(pairEmpA, pairEmpB);
    if (!encoded) {
      setPairError('Não foi possível criar esta restrição.');
      return;
    }
    if (rule.incompatiblePairs.includes(encoded)) {
      setPairError('Esta dupla já está cadastrada nas regras.');
      return;
    }
    if (rule.incompatiblePairs.length >= 50) {
      setPairError('Limite máximo de 50 duplas por equipe atingido.');
      return;
    }

    updateRuleField('incompatiblePairs', [...rule.incompatiblePairs, encoded]);
    setPairEmpA('');
    setPairEmpB('');
  };

  const handleRemoveIncompatiblePair = (encoded: string) => {
    updateRuleField(
      'incompatiblePairs',
      rule.incompatiblePairs.filter((item) => item !== encoded)
    );
  };

  const handleSaveRule = async () => {
    if (savingRule) return;
    setSavingRule(true);
    setModalNotice(null);
    try {
      const saved = await saveTeamScheduleRule(
        {
          ...rule,
          teamKey: buildTeamRuleKey(selectedScope),
          teamName: scopeDisplayName,
        },
        uid
      );
      setRule(saved);
      setRuleDirty(false);
      setModalNotice({
        type: 'success',
        message: `Regras da equipe "${scopeDisplayName}" salvas com sucesso.`,
      });
    } catch {
      setModalNotice({
        type: 'error',
        message: 'Não foi possível salvar as regras desta equipe. Tente novamente.',
      });
    } finally {
      setSavingRule(false);
    }
  };

  const runGeneration = (invertFlag: boolean) => {
    if (scopeEmployees.length === 0) return;
    setModalNotice(null);

    if (
      rule.rotationPattern === 'monthly_swap' &&
      rule.monthlyAltWeekdayA === rule.monthlyAltWeekdayB
    ) {
      setModalNotice({
        type: 'error',
        message: 'Escolha dois dias da semana diferentes para o Grupo A e o Grupo B.',
      });
      return;
    }

    const result = generateNextMonthSchedules({
      sourceYear: year,
      sourceMonth: month,
      targetYear,
      targetMonth,
      sourceSchedules: scopeEmployees,
      rule: {
        ...rule,
        teamKey: buildTeamRuleKey(selectedScope),
        teamName: scopeDisplayName,
      },
      targetHolidayDays,
      invert: invertFlag,
    });
    setPreviewResult(result);
    setPreviewRows(result.rows);
    setIsPreviewInverted(invertFlag);
    setInvertedPairKeys([]);
    setOpenSwapPickerNorm(null);
    window.requestAnimationFrame(() => {
      previewSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  const handleGeneratePreview = () => {
    runGeneration(false);
  };

  const handleInvertPreview = () => {
    runGeneration(!isPreviewInverted);
  };

  const handleSwapEmployeeWithPeer = (empNorm: string, peerNorm: string) => {
    const rowA = previewRows.find((r) => r.normalizedName === empNorm);
    const rowB = previewRows.find((r) => r.normalizedName === peerNorm);
    if (!rowA || !rowB) return;

    const updatedRows = previewRows.map((row) => {
      if (row.normalizedName === empNorm) {
        return {
          ...row,
          days: { ...rowB.days },
          offCount: rowB.offCount,
          specialCount: rowB.specialCount,
          effectivePattern: rowB.effectivePattern,
          swapGroup: rowB.swapGroup,
          targetFixedWeekday: rowB.targetFixedWeekday,
        };
      }
      if (row.normalizedName === peerNorm) {
        return {
          ...row,
          days: { ...rowA.days },
          offCount: rowA.offCount,
          specialCount: rowA.specialCount,
          effectivePattern: rowA.effectivePattern,
          swapGroup: rowA.swapGroup,
          targetFixedWeekday: rowA.targetFixedWeekday,
        };
      }
      return row;
    });

    setPreviewRows(updatedRows);
    setOpenSwapPickerNorm(null);

    const pairKey = encodeIncompatiblePair(empNorm, peerNorm);
    if (pairKey) {
      setInvertedPairKeys((prev) =>
        prev.includes(pairKey) ? prev.filter((k) => k !== pairKey) : [...prev, pairKey]
      );
    }

    const updatedByNorm = new Map<string, GeneratedEmployeeSchedule>();
    for (const r of updatedRows) {
      updatedByNorm.set(r.normalizedName, r);
    }

    const secondaryConflicts: string[] = [];
    for (const encoded of rule.incompatiblePairs) {
      const decoded = decodeIncompatiblePair(encoded);
      if (!decoded) continue;
      const [n1, n2] = decoded;
      if (n1 !== empNorm && n2 !== empNorm && n1 !== peerNorm && n2 !== peerNorm) {
        continue;
      }
      const r1 = updatedByNorm.get(n1);
      const r2 = updatedByNorm.get(n2);
      if (!r1 || !r2) continue;

      const collidingDays: string[] = [];
      for (const d of targetDaysInfo) {
        if (rule.fixedSundayOff && d.isSunday) continue;
        if ((r1.days[d.key] || 'T') === 'F' && (r2.days[d.key] || 'T') === 'F') {
          collidingDays.push(d.label);
        }
      }
      if (collidingDays.length > 0) {
        secondaryConflicts.push(
          `${r1.employeeName} e ${r2.employeeName} (dia${collidingDays.length > 1 ? 's' : ''} ${collidingDays.join(', ')})`
        );
      }
    }

    if (secondaryConflicts.length > 0) {
      setModalNotice({
        type: 'error',
        message: `Escala invertida entre ${rowA.employeeName} e ${rowB.employeeName}, mas houve conflito com outra restrição: ${secondaryConflicts.join('; ')}.`,
      });
    } else {
      setModalNotice({
        type: 'success',
        message: `Escala invertida entre ${rowA.employeeName} e ${rowB.employeeName} na prévia.`,
      });
    }
  };

  const handleCyclePreviewCell = (docId: string, dayKey: string) => {
    setPreviewRows((prev) =>
      prev.map((row) => {
        if (row.docId !== docId) return row;
        const current = row.days[dayKey] || 'T';
        const nextCode =
          SCHEDULE_CODE_CYCLE[
            (SCHEDULE_CODE_CYCLE.indexOf(current) + 1) % SCHEDULE_CODE_CYCLE.length
          ];
        const nextDays = { ...row.days, [dayKey]: nextCode };
        let offCount = 0;
        let specialCount = 0;
        for (let d = 1; d <= targetTotalDays; d++) {
          const c = nextDays[String(d)] || 'T';
          if (c === 'F') offCount++;
          else if (c !== 'T') specialCount++;
        }
        return { ...row, days: nextDays, offCount, specialCount };
      })
    );
  };

  const handlePublishGenerated = async () => {
    if (previewRows.length === 0 || publishing) return;
    setPublishing(true);
    setModalNotice(null);
    onFeedback(null);
    try {
      if (ruleDirty) {
        try {
          const saved = await saveTeamScheduleRule(
            {
              ...rule,
              teamKey: buildTeamRuleKey(selectedScope),
              teamName: scopeDisplayName,
            },
            uid
          );
          setRule(saved);
          setRuleDirty(false);
        } catch (ruleError) {
          console.error('Aviso ao salvar regras junto com a escala:', ruleError);
        }
      }

      const block: ParsedMonthBlock = {
        id: `smart-gen::${targetMonthKey}`,
        monthIndex: targetMonth,
        year: targetYear,
        monthKey: targetMonthKey,
        monthLabel: MONTH_NAMES_PT[targetMonth],
        sheetName: scopeDisplayName,
        rows: previewRows.map((row) => ({
          docId: row.docId,
          employeeName: row.employeeName,
          normalizedName: row.normalizedName,
          department: row.department,
          shift: row.shift,
          days: row.days,
          offCount: row.offCount,
          specialCount: row.specialCount,
        })),
      };

      const { totalRecords } = await publishMultiMonthSchedules([block], uid);
      setPreviewResult(null);
      setPreviewRows([]);
      setInvertedPairKeys([]);
      setOpenSwapPickerNorm(null);
      onFeedback({
        type: 'success',
        message: `Escala salva em ${targetMonthTitle} (${totalRecords} ${
          totalRecords === 1 ? 'colaborador' : 'colaboradores'
        } · ${scopeDisplayName}).`,
      });
      onClose();
      if (onSelectMonth) {
        onSelectMonth(targetYear, targetMonth);
      }
    } catch (err) {
      console.error('Erro ao salvar escala gerada:', err);
      setModalNotice({
        type: 'error',
        message: `Não foi possível salvar a escala gerada em ${targetMonthTitle}. Tente novamente.`,
      });
      modalBodyRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setPublishing(false);
    }
  };

  const selectableSwapWeekdays = rule.fixedSundayOff
    ? [1, 2, 3, 4, 5, 6]
    : [0, 1, 2, 3, 4, 5, 6];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="smart-team-rules-modal-title"
    >
      <div className="w-full max-w-5xl rounded-xl border border-slate-200 bg-white shadow-xl overflow-hidden max-h-[92vh] flex flex-col">
        {/* Modal Header */}
        <div className="border-b border-slate-200 px-5 py-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between shrink-0">
          <div className="min-w-0">
            <h2
              id="smart-team-rules-modal-title"
              className="font-display text-base font-bold text-slate-900 flex items-center gap-2"
            >
              <SlidersHorizontal className="h-4 w-4 text-[#143B63] shrink-0" />
              Regras da Equipe e Escala Automática
            </h2>
            <p className="mt-0.5 text-xs text-slate-600">
              Configure as regras da equipe para montar{' '}
              <strong className="font-semibold text-slate-900">{targetMonthTitle}</strong> a partir
              de <strong className="font-semibold text-slate-900">{monthTitle}</strong>.
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0 self-end sm:self-auto">
            <label
              htmlFor="smart-rule-team-select"
              className="text-xs font-semibold text-slate-700"
            >
              Equipe:
            </label>
            <select
              id="smart-rule-team-select"
              value={selectedScope}
              onChange={(e) => setSelectedScope(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 focus:border-[#143B63] focus:outline-none focus:ring-2 focus:ring-[#143B63]/15"
            >
              <option value={TEAM_FILTER_ALL}>Todas as equipes ({schedules.length})</option>
              {teamOptions.map((team) => (
                <option key={team.name} value={team.name}>
                  {team.name} ({team.count})
                </option>
              ))}
              {unassignedCount > 0 && (
                <option value={TEAM_FILTER_NONE}>Sem equipe ({unassignedCount})</option>
              )}
            </select>

            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar janela de regras e próximo mês"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Modal Body */}
        <div ref={modalBodyRef} className="flex-1 overflow-y-auto">
          {loadingSchedules || loadingRule ? (
            <div className="px-5 py-10 text-center text-xs text-slate-500">
              Carregando regras de {scopeDisplayName}...
            </div>
          ) : scopeEmployees.length === 0 ? (
            <div className="px-5 py-10 text-center text-xs text-slate-500">
              Cadastre ou importe colaboradores em {monthTitle} para configurar regras e gerar a
              escala de {targetMonthTitle}.
            </div>
          ) : (
            <div className="p-5 space-y-6">
              {modalNotice && (
                <div
                  className={`flex items-start justify-between gap-3 rounded-lg border px-3.5 py-2.5 text-xs ${
                    modalNotice.type === 'success'
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                      : 'border-rose-200 bg-rose-50 text-rose-900'
                  }`}
                >
                  <div className="flex items-start gap-2">
                    {modalNotice.type === 'success' ? (
                      <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5 text-emerald-700" />
                    ) : (
                      <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-rose-700" />
                    )}
                    <span>{modalNotice.message}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setModalNotice(null)}
                    aria-label="Fechar aviso"
                    className="opacity-60 hover:opacity-100"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}

              {/* Two-column rule editor */}
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                {/* Left column: Rotation & Weekday rules */}
                <div className="lg:col-span-6 space-y-5">
                  {/* Rotation Pattern */}
                  <div className="space-y-2">
                    <span className="block text-xs font-semibold text-slate-800">
                      Padrão de folga da equipe
                    </span>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {ROTATION_OPTIONS.map((opt) => {
                        const selected = rule.rotationPattern === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() => updateRuleField('rotationPattern', opt.value)}
                            className={`rounded-lg border p-3 text-left transition-colors ${
                              selected
                                ? 'border-[#143B63] bg-[#143B63]/5 ring-1 ring-[#143B63]'
                                : 'border-slate-200 bg-white hover:bg-slate-50'
                            }`}
                          >
                            <p className="text-xs font-semibold text-slate-900">{opt.title}</p>
                            <p className="mt-0.5 text-[11px] leading-snug text-slate-500">
                              {opt.description}
                            </p>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* 2-Group Monthly Swap Configuration */}
                  {rule.rotationPattern === 'monthly_swap' && (
                    <div className="rounded-lg border border-[#143B63]/25 bg-[#143B63]/[0.03] p-3.5 space-y-3">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-[#143B63]">
                        <ArrowLeftRight className="h-3.5 w-3.5" />
                        Configuração dos 2 grupos com troca mensal
                      </div>

                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                        <div>
                          <label
                            htmlFor="swap-group-a-wd"
                            className="block text-[11px] font-semibold text-slate-700 mb-1"
                          >
                            Dia fixo do Grupo A
                          </label>
                          <select
                            id="swap-group-a-wd"
                            value={rule.monthlyAltWeekdayA}
                            onChange={(e) =>
                              updateRuleField('monthlyAltWeekdayA', Number(e.target.value))
                            }
                            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 focus:border-[#143B63] focus:outline-none focus:ring-2 focus:ring-[#143B63]/15"
                          >
                            {selectableSwapWeekdays.map((wd) => (
                              <option key={wd} value={wd}>
                                {WEEKDAY_FULL_NAMES[wd]}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label
                            htmlFor="swap-group-b-wd"
                            className="block text-[11px] font-semibold text-slate-700 mb-1"
                          >
                            Dia fixo do Grupo B
                          </label>
                          <select
                            id="swap-group-b-wd"
                            value={rule.monthlyAltWeekdayB}
                            onChange={(e) =>
                              updateRuleField('monthlyAltWeekdayB', Number(e.target.value))
                            }
                            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 focus:border-[#143B63] focus:outline-none focus:ring-2 focus:ring-[#143B63]/15"
                          >
                            {selectableSwapWeekdays.map((wd) => (
                              <option key={wd} value={wd}>
                                {WEEKDAY_FULL_NAMES[wd]}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>

                      {rule.monthlyAltWeekdayA === rule.monthlyAltWeekdayB ? (
                        <p className="text-[11px] font-medium text-rose-700">
                          Selecione dias diferentes para o Grupo A e o Grupo B alternarem entre os
                          meses.
                        </p>
                      ) : (
                        monthlySwapPreview && (
                          <div className="space-y-1.5 border-t border-slate-200/80 pt-2.5 text-[11px] text-slate-700">
                            <p>
                              <strong className="font-semibold text-slate-900">
                                Grupo A ({monthlySwapPreview.groupANames.length}):
                              </strong>{' '}
                              {WEEKDAY_HEADERS[rule.monthlyAltWeekdayA]} em {monthTitle} →{' '}
                              <strong className="text-[#143B63]">
                                {WEEKDAY_HEADERS[rule.monthlyAltWeekdayB]} em {targetMonthTitle}
                              </strong>
                            </p>
                            <p>
                              <strong className="font-semibold text-slate-900">
                                Grupo B ({monthlySwapPreview.groupBNames.length}):
                              </strong>{' '}
                              {WEEKDAY_HEADERS[rule.monthlyAltWeekdayB]} em {monthTitle} →{' '}
                              <strong className="text-[#143B63]">
                                {WEEKDAY_HEADERS[rule.monthlyAltWeekdayA]} em {targetMonthTitle}
                              </strong>
                            </p>
                          </div>
                        )
                      )}
                    </div>
                  )}

                  {/* Fixed Sunday + Max simultaneous off */}
                  <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 space-y-3">
                    <label className="flex items-start gap-2.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={rule.fixedSundayOff}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setRule((prev) => ({
                            ...prev,
                            fixedSundayOff: checked,
                            monthlyAltWeekdayA:
                              checked && prev.monthlyAltWeekdayA === 0
                                ? 1
                                : prev.monthlyAltWeekdayA,
                            monthlyAltWeekdayB:
                              checked && prev.monthlyAltWeekdayB === 0
                                ? 6
                                : prev.monthlyAltWeekdayB,
                          }));
                          setRuleDirty(true);
                          setModalNotice(null);
                        }}
                        className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#143B63] focus:ring-[#143B63]"
                      />
                      <span className="text-xs text-slate-800">
                        <strong className="font-semibold">Domingo fixo de folga</strong>
                        <span className="block text-[11px] text-slate-500">
                          Marca todo domingo como Folga (F) e distribui a folga semanal de segunda a
                          sábado.
                        </span>
                      </span>
                    </label>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200">
                      <div>
                        <label
                          htmlFor="rule-max-off-day"
                          className="block text-xs font-semibold text-slate-800"
                        >
                          Máximo de folgas no mesmo dia útil
                        </label>
                        <p className="text-[11px] text-slate-500">
                          0 = sem limite. Se exceder, a folga é movida para outro dia livre da mesma
                          semana.
                        </p>
                      </div>
                      <input
                        id="rule-max-off-day"
                        type="number"
                        min={0}
                        max={50}
                        value={rule.maxOffPerDay}
                        onChange={(e) => {
                          const val = Math.min(50, Math.max(0, Number(e.target.value) || 0));
                          updateRuleField('maxOffPerDay', val);
                        }}
                        className="w-20 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-center font-mono text-xs font-semibold text-slate-900 focus:border-[#143B63] focus:outline-none focus:ring-2 focus:ring-[#143B63]/15"
                      />
                    </div>
                  </div>

                  {/* Blocked Weekdays */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-800">
                        Dias da semana proibidos para folga
                      </span>
                      {rule.blockedWeekdays.length > 0 && (
                        <button
                          type="button"
                          onClick={() => updateRuleField('blockedWeekdays', [])}
                          className="text-[11px] font-medium text-[#143B63] hover:underline"
                        >
                          Liberar todos
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-7 gap-1.5">
                      {WEEKDAY_HEADERS.map((wdLabel, wdIdx) => {
                        const isBlocked = rule.blockedWeekdays.includes(wdIdx);
                        return (
                          <button
                            key={wdLabel}
                            type="button"
                            onClick={() => handleToggleBlockedWeekday(wdIdx)}
                            className={`rounded-lg border py-2 text-center text-xs font-semibold transition-colors ${
                              isBlocked
                                ? 'border-rose-300 bg-rose-600 text-white'
                                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            {wdLabel}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Right column: Incompatible Pairs + Target Month Exceptions & Holidays */}
                <div className="lg:col-span-6 space-y-5">
                  {/* Incompatible Pairs */}
                  <div className="space-y-2.5">
                    <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                      <Users className="h-3.5 w-3.5 text-[#143B63]" />
                      Quem não pode folgar no mesmo dia
                    </span>

                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                      <select
                        value={pairEmpA}
                        onChange={(e) => {
                          setPairEmpA(e.target.value);
                          setPairError(null);
                        }}
                        aria-label="Primeiro colaborador da restrição"
                        className="sm:col-span-5 rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-800 focus:border-[#143B63] focus:outline-none focus:ring-2 focus:ring-[#143B63]/15"
                      >
                        <option value="">Colaborador 1...</option>
                        {scopeEmployees.map((emp) => (
                          <option key={emp.id} value={emp.normalizedName}>
                            {emp.employeeName}
                          </option>
                        ))}
                      </select>

                      <select
                        value={pairEmpB}
                        onChange={(e) => {
                          setPairEmpB(e.target.value);
                          setPairError(null);
                        }}
                        aria-label="Segundo colaborador da restrição"
                        className="sm:col-span-5 rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-800 focus:border-[#143B63] focus:outline-none focus:ring-2 focus:ring-[#143B63]/15"
                      >
                        <option value="">Colaborador 2...</option>
                        {scopeEmployees
                          .filter((emp) => emp.normalizedName !== pairEmpA)
                          .map((emp) => (
                            <option key={emp.id} value={emp.normalizedName}>
                              {emp.employeeName}
                            </option>
                          ))}
                      </select>

                      <button
                        type="button"
                        onClick={handleAddIncompatiblePair}
                        className="sm:col-span-2 inline-flex items-center justify-center gap-1 rounded-lg bg-[#143B63] px-3 py-2 text-xs font-medium text-white hover:bg-[#0F2F50] transition-colors"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Add
                      </button>
                    </div>

                    {pairError && (
                      <p className="text-[11px] font-medium text-rose-700">{pairError}</p>
                    )}

                    {rule.incompatiblePairs.length === 0 ? (
                      <p className="rounded-lg border border-dashed border-slate-200 px-3 py-2.5 text-[11px] text-slate-500">
                        Nenhuma restrição entre colaboradores configurada para esta equipe.
                      </p>
                    ) : (
                      <div className="divide-y divide-slate-200 rounded-lg border border-slate-200 max-h-36 overflow-y-auto">
                        {rule.incompatiblePairs.map((encoded) => {
                          const decoded = decodeIncompatiblePair(encoded);
                          if (!decoded) return null;
                          const [normA, normB] = decoded;
                          const labelA = employeeNameByNorm.get(normA) || normA.toUpperCase();
                          const labelB = employeeNameByNorm.get(normB) || normB.toUpperCase();
                          return (
                            <div
                              key={encoded}
                              className="flex items-center justify-between gap-2 px-3 py-2 text-xs bg-white"
                            >
                              <span className="truncate text-slate-800">
                                <strong className="font-semibold">{labelA}</strong>
                                <span className="mx-1.5 text-rose-600 font-bold">≠</span>
                                <strong className="font-semibold">{labelB}</strong>
                              </span>
                              <button
                                type="button"
                                onClick={() => handleRemoveIncompatiblePair(encoded)}
                                aria-label={`Remover restrição entre ${labelA} e ${labelB}`}
                                className="inline-flex h-6 w-6 items-center justify-center rounded text-slate-400 hover:bg-rose-50 hover:text-rose-600 shrink-0"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Target Month Mini Calendar: Blocked Dates & Optional Holidays */}
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                        <CalendarDays className="h-3.5 w-3.5 text-[#143B63]" />
                        Exceções e Feriados — {targetMonthTitle}
                      </span>

                      <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[11px]">
                        <button
                          type="button"
                          onClick={() => setCalendarToolMode('blocked')}
                          className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                            calendarToolMode === 'blocked'
                              ? 'bg-rose-600 text-white'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Bloqueados ({rule.blockedDates.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => setCalendarToolMode('holiday')}
                          className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                            calendarToolMode === 'holiday'
                              ? 'bg-amber-500 text-white'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Feriados FR ({targetHolidayDays.length})
                        </button>
                      </div>
                    </div>

                    <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
                      <div className="grid grid-cols-7 border-b border-slate-200 bg-slate-50 text-center text-[11px] font-semibold text-slate-500">
                        {WEEKDAY_HEADERS.map((wd) => (
                          <div key={wd} className="py-1.5">
                            {wd}
                          </div>
                        ))}
                      </div>
                      <div className="grid grid-cols-7 gap-px bg-slate-200">
                        {Array.from({ length: targetFirstWeekday }).map((_, idx) => (
                          <div key={`t-start-${idx}`} className="h-9 bg-slate-50/70" />
                        ))}
                        {targetDaysInfo.map((d) => {
                          const isBlockedDate = rule.blockedDates.includes(d.day);
                          const isBlockedWd = rule.blockedWeekdays.includes(d.weekday);
                          const isHoliday = targetHolidayDays.includes(d.day);

                          let cellClass = 'bg-white text-slate-800 hover:bg-slate-50';
                          if (isBlockedDate) {
                            cellClass = 'bg-rose-600 text-white font-bold hover:bg-rose-700';
                          } else if (isHoliday) {
                            cellClass = 'bg-amber-500 text-white font-bold hover:bg-amber-600';
                          } else if (isBlockedWd) {
                            cellClass = 'bg-rose-50 text-rose-700 hover:bg-rose-100';
                          }

                          return (
                            <button
                              key={d.key}
                              type="button"
                              onClick={() => handleToggleTargetDay(d.day)}
                              title={
                                calendarToolMode === 'blocked'
                                  ? `Dia ${d.label}: clique para bloquear/liberar folga nesta data`
                                  : `Dia ${d.label}: clique para marcar/desmarcar como feriado (FR)`
                              }
                              className={`h-9 flex flex-col items-center justify-center text-xs font-mono tabular-nums transition-colors ${cellClass}`}
                            >
                              <span className="leading-none">{d.label}</span>
                              {isBlockedDate && isHoliday && (
                                <span className="text-[8px] leading-none mt-0.5">FR</span>
                              )}
                            </button>
                          );
                        })}
                        {Array.from({ length: targetTrailingEmpty }).map((_, idx) => (
                          <div key={`t-end-${idx}`} className="h-9 bg-slate-50/70" />
                        ))}
                      </div>
                    </div>
                    <p className="text-[11px] text-slate-500">
                      {calendarToolMode === 'blocked'
                        ? 'Clique nas datas em que ninguém desta equipe pode tirar folga.'
                        : 'Clique nos feriados do próximo mês (folgas da escala sempre prevalecem sobre FR).'}
                    </p>
                  </div>
                </div>
              </div>

              {/* Generated Next-Month Interactive Preview */}
              {previewResult && previewRows.length > 0 && (
                <div
                  ref={previewSectionRef}
                  className="rounded-xl border border-slate-200 bg-slate-50/70 overflow-hidden"
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-slate-200 bg-white px-4 py-3.5">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900 flex flex-wrap items-center gap-2">
                        <span>
                          Prévia Automática — {targetMonthTitle} ({scopeDisplayName})
                        </span>
                        {isPreviewInverted && (
                          <span className="rounded bg-[#143B63]/10 px-2 py-0.5 text-[11px] font-semibold text-[#143B63]">
                            Invertida
                          </span>
                        )}
                      </h3>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={handleInvertPreview}
                        title="Gerar novamente invertendo os grupos e a distribuição de folgas"
                        className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                          isPreviewInverted
                            ? 'border-[#143B63] bg-[#143B63]/10 text-[#143B63] hover:bg-[#143B63]/15'
                            : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50 hover:text-[#143B63]'
                        }`}
                      >
                        <ArrowLeftRight className="h-3.5 w-3.5" />
                        {isPreviewInverted ? 'Desfazer inversão' : 'Inverter'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPreviewResult(null);
                          setPreviewRows([]);
                          setIsPreviewInverted(false);
                          setInvertedPairKeys([]);
                          setOpenSwapPickerNorm(null);
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors"
                      >
                        <X className="h-3.5 w-3.5" />
                        Descartar
                      </button>
                      <button
                        type="button"
                        disabled={publishing}
                        onClick={() => void handlePublishGenerated()}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60 transition-colors"
                      >
                        <Save className="h-3.5 w-3.5" />
                        {publishing ? 'Salvando escala...' : `Salvar escala em ${targetMonthTitle}`}
                      </button>
                    </div>
                  </div>

                  {/* Warnings & Smart Adjustments Log */}
                  {(previewResult.warnings.length > 0 || previewResult.adjustments.length > 0) && (
                    <div className="border-b border-slate-200 px-4 py-3 space-y-2.5 bg-white">
                      {previewResult.warnings.length > 0 && (
                        <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-900 space-y-1">
                          <p className="font-semibold flex items-center gap-1.5">
                            <AlertCircle className="h-3.5 w-3.5 shrink-0 text-rose-700" />
                            Atenção: {previewResult.warnings.length} restrição(ões) sem dia livre na
                            semana
                          </p>
                          <ul className="space-y-0.5 pl-5 list-disc text-[11px]">
                            {previewResult.warnings.map((w, idx) => (
                              <li key={idx}>
                                <strong>{w.employeeName}:</strong> {w.reason}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {previewResult.adjustments.length > 0 && (
                        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950 space-y-1">
                          <p className="font-semibold flex items-center gap-1.5">
                            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-700" />
                            Ajustes automáticos aplicados pelas regras (
                            {previewResult.adjustments.length})
                          </p>
                          <ul className="space-y-0.5 pl-5 list-disc text-[11px] max-h-32 overflow-y-auto">
                            {previewResult.adjustments.map((adj, idx) => (
                              <li key={idx}>
                                <strong>{adj.employeeName}:</strong> {adj.reason}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Interactive Preview Matrix */}
                  <div className="overflow-x-auto bg-white">
                    <table className="w-full border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                          <th className="sticky left-0 z-10 min-w-48 bg-slate-50 px-3 py-2 text-left font-semibold border-r border-slate-200">
                            Colaborador
                          </th>
                          {targetDaysInfo.map((d) => {
                            const isBlocked =
                              rule.blockedDates.includes(d.day) ||
                              rule.blockedWeekdays.includes(d.weekday);
                            return (
                              <th
                                key={d.key}
                                className={`min-w-8 px-0.5 py-1.5 text-center font-medium ${
                                  isBlocked
                                    ? 'bg-rose-50 text-rose-700'
                                    : d.isSunday
                                      ? 'bg-slate-100/80 text-slate-900'
                                      : ''
                                }`}
                              >
                                <div className="text-[10px] opacity-70 leading-none">
                                  {d.weekdayLetter}
                                </div>
                                <div className="mt-0.5 font-mono text-[11px] font-semibold tabular-nums">
                                  {d.label}
                                </div>
                              </th>
                            );
                          })}
                          <th className="min-w-14 px-2 py-2 text-right font-semibold border-l border-slate-200">
                            Folgas
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {previewRows.map((row) => {
                          const peers = incompatiblePeersByNorm.get(row.normalizedName) ?? [];
                          const isPickerOpen = openSwapPickerNorm === row.normalizedName;
                          const singlePeer = peers.length === 1 ? peers[0] : null;
                          const singlePairKey = singlePeer
                            ? encodeIncompatiblePair(row.normalizedName, singlePeer.normalizedName)
                            : null;
                          const isSingleSwapped = singlePairKey
                            ? invertedPairKeys.includes(singlePairKey)
                            : false;
                          const hasAnySwappedPeer = peers.some((p) => {
                            const key = encodeIncompatiblePair(
                              row.normalizedName,
                              p.normalizedName
                            );
                            return key ? invertedPairKeys.includes(key) : false;
                          });

                          return (
                            <tr key={row.docId} className="hover:bg-slate-50/40">
                              <td className="sticky left-0 z-10 bg-white px-3 py-2 border-r border-slate-200">
                                <p className="font-semibold text-slate-900 truncate max-w-44">
                                  {row.employeeName}
                                </p>
                                <p className="text-[10px] text-slate-500">
                                  {row.effectivePattern === 'monthly_swap' &&
                                  row.swapGroup &&
                                  row.targetFixedWeekday !== undefined
                                    ? `Grupo ${row.swapGroup} → fixo ${WEEKDAY_HEADERS[row.targetFixedWeekday]}`
                                    : row.effectivePattern === 'backward'
                                      ? `Voltando 1 dia${
                                          row.sourceLastWeekday !== null
                                            ? ` · último: ${WEEKDAY_HEADERS[row.sourceLastWeekday]}`
                                            : ''
                                        }`
                                      : row.effectivePattern === 'forward'
                                        ? `Avançando 1 dia${
                                            row.sourceLastWeekday !== null
                                              ? ` · último: ${WEEKDAY_HEADERS[row.sourceLastWeekday]}`
                                              : ''
                                          }`
                                        : `Dia fixo${
                                            row.sourceLastWeekday !== null
                                              ? ` · ${WEEKDAY_HEADERS[row.sourceLastWeekday]}`
                                              : ''
                                          }`}
                                </p>

                                {singlePeer && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleSwapEmployeeWithPeer(
                                        row.normalizedName,
                                        singlePeer.normalizedName
                                      )
                                    }
                                    title={`Inverter escala de ${row.employeeName} com ${singlePeer.employeeName}`}
                                    className={`mt-1 inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-medium transition-colors max-w-44 ${
                                      isSingleSwapped
                                        ? 'border-[#143B63] bg-[#143B63]/10 text-[#143B63] hover:bg-[#143B63]/15'
                                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-[#143B63]/40 hover:bg-[#143B63]/5 hover:text-[#143B63]'
                                    }`}
                                  >
                                    <ArrowLeftRight className="h-2.5 w-2.5 shrink-0" />
                                    <span className="truncate">
                                      Inverter c/ {formatCompactPeerName(singlePeer.employeeName)}
                                    </span>
                                  </button>
                                )}

                                {peers.length > 1 && (
                                  <div className="mt-1 space-y-1 max-w-44">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setOpenSwapPickerNorm((prev) =>
                                          prev === row.normalizedName ? null : row.normalizedName
                                        )
                                      }
                                      title="Escolher com qual colaborador da restrição inverter a escala"
                                      className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-medium transition-colors ${
                                        hasAnySwappedPeer || isPickerOpen
                                          ? 'border-[#143B63] bg-[#143B63]/10 text-[#143B63] hover:bg-[#143B63]/15'
                                          : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-[#143B63]/40 hover:bg-[#143B63]/5 hover:text-[#143B63]'
                                      }`}
                                    >
                                      <ArrowLeftRight className="h-2.5 w-2.5 shrink-0" />
                                      <span>Inverter com... ({peers.length})</span>
                                    </button>
                                    {isPickerOpen && (
                                      <div className="rounded border border-slate-200 bg-slate-50 p-1 space-y-0.5">
                                        {peers.map((peer) => {
                                          const pKey = encodeIncompatiblePair(
                                            row.normalizedName,
                                            peer.normalizedName
                                          );
                                          const peerSwapped = pKey
                                            ? invertedPairKeys.includes(pKey)
                                            : false;
                                          return (
                                            <button
                                              key={peer.normalizedName}
                                              type="button"
                                              onClick={() =>
                                                handleSwapEmployeeWithPeer(
                                                  row.normalizedName,
                                                  peer.normalizedName
                                                )
                                              }
                                              className={`w-full flex items-center justify-between gap-1 rounded px-1.5 py-0.5 text-left text-[10px] transition-colors ${
                                                peerSwapped
                                                  ? 'bg-[#143B63]/10 font-semibold text-[#143B63]'
                                                  : 'text-slate-700 hover:bg-white hover:text-[#143B63]'
                                              }`}
                                            >
                                              <span className="truncate">{peer.employeeName}</span>
                                              <ArrowLeftRight className="h-2.5 w-2.5 shrink-0 opacity-70" />
                                            </button>
                                          );
                                        })}
                                      </div>
                                    )}
                                  </div>
                                )}
                              </td>
                            {targetDaysInfo.map((d) => {
                              const code: ScheduleDayCode = row.days[d.key] || 'T';
                              const meta = SCHEDULE_DAY_META[code];
                              return (
                                <td
                                  key={d.key}
                                  className={`px-0.5 py-1 text-center ${
                                    d.isSunday ? 'bg-slate-50/60' : ''
                                  }`}
                                >
                                  <button
                                    type="button"
                                    onClick={() => handleCyclePreviewCell(row.docId, d.key)}
                                    title={`Dia ${d.label} (${WEEKDAY_HEADERS[d.weekday]}): ${meta.label} — clique para ajustar`}
                                    className={`h-6 w-6 rounded border font-mono text-[10px] font-semibold transition-colors ${meta.matrixBtnClass}`}
                                  >
                                    {code}
                                  </button>
                                </td>
                              );
                            })}
                            <td className="px-2 py-2 text-right font-mono font-semibold tabular-nums text-emerald-700 border-l border-slate-200">
                              {row.offCount}
                            </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Sticky Modal Footer */}
        {!loadingSchedules && !loadingRule && scopeEmployees.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-5 py-3 shrink-0">
            <div className="text-xs text-slate-500">
              {previewRows.length > 0 ? (
                <span className="font-medium text-emerald-700">
                  Prévia de {targetMonthTitle} pronta ({previewRows.length}{' '}
                  {previewRows.length === 1 ? 'colaborador' : 'colaboradores'}) — salve para gravar
                </span>
              ) : ruleDirty ? (
                <span className="font-medium text-amber-700">
                  Alterações nas regras ainda não salvas
                </span>
              ) : rule.existsInDb ? (
                <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Regras salvas para {scopeDisplayName}
                </span>
              ) : (
                <span>Usando regras padrão para {scopeDisplayName}</span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 transition-colors"
              >
                Fechar
              </button>
              <button
                type="button"
                disabled={savingRule || publishing}
                onClick={() => void handleSaveRule()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-60 transition-colors"
              >
                <Save className="h-3.5 w-3.5 text-[#143B63]" />
                {savingRule ? 'Salvando regras...' : 'Salvar regras'}
              </button>
              <button
                type="button"
                disabled={scopeEmployees.length === 0 || publishing}
                onClick={handleGeneratePreview}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold disabled:opacity-60 transition-colors ${
                  previewRows.length > 0
                    ? 'border border-[#143B63]/30 bg-white text-[#143B63] hover:bg-[#143B63]/5'
                    : 'bg-[#143B63] text-white hover:bg-[#0F2F50]'
                }`}
              >
                <Sparkles className="h-3.5 w-3.5" />
                {previewRows.length > 0
                  ? 'Gerar novamente'
                  : `Gerar Escala de ${targetMonthTitle}`}
              </button>
              {previewRows.length > 0 && (
                <button
                  type="button"
                  disabled={publishing}
                  onClick={() => void handlePublishGenerated()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60 transition-colors"
                >
                  <Save className="h-3.5 w-3.5" />
                  {publishing ? 'Salvando escala...' : `Salvar escala (${targetMonthTitle})`}
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
