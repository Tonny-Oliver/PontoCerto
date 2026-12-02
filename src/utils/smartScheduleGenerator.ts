import {
  EmployeeScheduleRecord,
  ScheduleDayCode,
  TeamScheduleRule,
} from '../types/schedule';
import {
  buildScheduleDocId,
  formatMonthKey,
  getDaysInMonth,
  normalizeEmployeeName,
  sanitizeField,
} from './scheduleSpreadsheet';

const WEEKDAY_NAMES_SHORT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

export function buildTeamRuleKey(teamScope: string): string {
  if (!teamScope || teamScope === '__ALL__') {
    return 'todas_equipes';
  }
  if (teamScope === '__NONE__') {
    return 'sem_equipe';
  }
  const normalized = normalizeEmployeeName(teamScope)
    .replace(/\s+/g, '_')
    .replace(/[^a-z0-9_]/g, '')
    .slice(0, 80);
  return normalized.length >= 1 ? normalized : 'equipe_geral';
}

export function encodeIncompatiblePair(normA: string, normB: string): string | null {
  const a = normalizeEmployeeName(normA);
  const b = normalizeEmployeeName(normB);
  if (a.length < 2 || b.length < 2 || a === b) return null;
  const sorted = [a, b].sort((x, y) => x.localeCompare(y));
  const encoded = `${sorted[0]}||${sorted[1]}`;
  return encoded.length <= 170 ? encoded : null;
}

export function decodeIncompatiblePair(pair: string): [string, string] | null {
  const parts = pair.split('||');
  if (parts.length !== 2) return null;
  const a = parts[0].trim();
  const b = parts[1].trim();
  if (!a || !b || a === b) return null;
  return [a, b];
}

export function createDefaultTeamRule(teamKey: string, teamName: string): TeamScheduleRule {
  return {
    teamKey,
    teamName: sanitizeField(teamName || 'Todas as equipes', 60) || 'Todas as equipes',
    rotationPattern: 'backward',
    fixedSundayOff: true,
    monthlyAltWeekdayA: 1, // Segunda
    monthlyAltWeekdayB: 6, // Sábado
    blockedWeekdays: [],
    blockedDates: [],
    maxOffPerDay: 0,
    incompatiblePairs: [],
    existsInDb: false,
  };
}

export interface SmartScheduleNote {
  employeeName: string;
  day?: number;
  movedFromDay?: number;
  reason: string;
}

export interface GeneratedEmployeeSchedule {
  docId: string;
  monthKey: string;
  employeeName: string;
  normalizedName: string;
  department: string;
  shift: string;
  days: Record<string, ScheduleDayCode>;
  effectivePattern: 'backward' | 'forward' | 'fixed' | 'monthly_swap';
  sourceLastWeekday: number | null;
  swapGroup?: 'A' | 'B';
  targetFixedWeekday?: number;
  offCount: number;
  specialCount: number;
}

export interface SmartGenerationInput {
  sourceYear: number;
  sourceMonth: number; // 0-based
  targetYear: number;
  targetMonth: number; // 0-based
  sourceSchedules: EmployeeScheduleRecord[];
  rule: TeamScheduleRule;
  targetHolidayDays?: number[];
  invert?: boolean;
}

export interface SmartGenerationResult {
  targetMonthKey: string;
  targetTotalDays: number;
  inverted: boolean;
  rows: GeneratedEmployeeSchedule[];
  adjustments: SmartScheduleNote[];
  warnings: SmartScheduleNote[];
  summary: {
    totalEmployees: number;
    totalAdjustments: number;
    totalWarnings: number;
  };
}

export interface MonthlySwapGroupAssignment {
  group: 'A' | 'B';
  nextWeekday: number;
  inferredFromCurrentMonth: boolean;
}

interface SourceEmployeeAnalysis {
  lastOffWeekday: number | null;
  dominantWeekday: number | null;
  alreadyTookOffInSplitWeek: boolean;
  detectedPattern: 'backward' | 'forward' | 'fixed';
}

function getWeekIndexInMonth(firstWeekday: number, day: number): number {
  return Math.floor((firstWeekday + day - 1) / 7);
}

function buildIncompatibleMap(pairs: string[]): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>();
  for (const raw of pairs) {
    const decoded = decodeIncompatiblePair(raw);
    if (!decoded) continue;
    const [a, b] = decoded;
    if (!map.has(a)) map.set(a, new Set());
    if (!map.has(b)) map.set(b, new Set());
    map.get(a)!.add(b);
    map.get(b)!.add(a);
  }
  return map;
}

function analyzeSourceSchedule(
  schedule: EmployeeScheduleRecord,
  sourceYear: number,
  sourceMonth: number,
  fixedSundayOff: boolean
): SourceEmployeeAnalysis {
  const totalDays = getDaysInMonth(sourceYear, sourceMonth);
  const firstWeekday = new Date(sourceYear, sourceMonth, 1).getDay();
  const lastWeekday = new Date(sourceYear, sourceMonth, totalDays).getDay();
  const lastWeekIdx = getWeekIndexInMonth(firstWeekday, totalDays);

  const weeklyOffs = new Map<number, number[]>();
  const weekdayFreq = new Map<number, number>();
  let splitWeekHasSpecialAbsence = false;

  for (let d = 1; d <= totalDays; d++) {
    const code: ScheduleDayCode = schedule.days[String(d)] || 'T';
    const wd = new Date(sourceYear, sourceMonth, d).getDay();
    const wIdx = getWeekIndexInMonth(firstWeekday, d);

    if (wIdx === lastWeekIdx && lastWeekday < 6) {
      if (code === 'FE' || code === 'A') {
        splitWeekHasSpecialAbsence = true;
      }
    }

    if (code === 'F') {
      if (fixedSundayOff && wd === 0) continue;
      const list = weeklyOffs.get(wIdx) ?? [];
      list.push(wd);
      weeklyOffs.set(wIdx, list);
      weekdayFreq.set(wd, (weekdayFreq.get(wd) ?? 0) + 1);
    }
  }

  let dominantWeekday: number | null = null;
  let bestFreq = 0;
  for (const [wd, count] of weekdayFreq.entries()) {
    if (count > bestFreq) {
      bestFreq = count;
      dominantWeekday = wd;
    }
  }

  const isSplitBoundary = lastWeekday < 6;
  const splitWeekOffs = isSplitBoundary ? weeklyOffs.get(lastWeekIdx) ?? [] : [];
  const alreadyTookOffInSplitWeek =
    isSplitBoundary && (splitWeekOffs.length > 0 || splitWeekHasSpecialAbsence);

  const orderedWeeks = Array.from(weeklyOffs.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([wIdx, wds]) => ({ wIdx, wd: wds[wds.length - 1] }));

  const lastOffWeekday =
    orderedWeeks.length > 0 ? orderedWeeks[orderedWeeks.length - 1].wd : null;

  const cycleLen = fixedSundayOff ? 6 : 7;
  const toCyclePos = (wd: number) => (fixedSundayOff ? wd - 1 : wd);

  let backwardVotes = 0;
  let forwardVotes = 0;
  let fixedVotes = 0;

  for (let i = 0; i < orderedWeeks.length - 1; i++) {
    const cur = orderedWeeks[i];
    const next = orderedWeeks[i + 1];
    if (next.wIdx - cur.wIdx !== 1) continue;

    const delta = (toCyclePos(next.wd) - toCyclePos(cur.wd) + cycleLen) % cycleLen;
    if (delta === cycleLen - 1) backwardVotes++;
    else if (delta === 1) forwardVotes++;
    else if (delta === 0) fixedVotes++;
  }

  let detectedPattern: 'backward' | 'forward' | 'fixed' = 'backward';
  if (fixedVotes > backwardVotes && fixedVotes >= forwardVotes) {
    detectedPattern = 'fixed';
  } else if (forwardVotes > backwardVotes && forwardVotes > fixedVotes) {
    detectedPattern = 'forward';
  } else {
    detectedPattern = 'backward';
  }

  return {
    lastOffWeekday,
    dominantWeekday,
    alreadyTookOffInSplitWeek,
    detectedPattern,
  };
}

/**
 * Splits a team into Group A and Group B for monthly alternating fixed off days:
 * - Employees whose dominant off weekday in the current month is weekdayA -> Group A (next month = weekdayB)
 * - Employees whose dominant off weekday in the current month is weekdayB -> Group B (next month = weekdayA)
 * - Employees without a matching current-month weekday are balanced cleanly between A and B,
 *   placing incompatible peers in opposite groups whenever possible.
 */
export function classifyMonthlySwapGroups(
  schedules: EmployeeScheduleRecord[],
  sourceYear: number,
  sourceMonth: number,
  fixedSundayOff: boolean,
  weekdayA: number,
  weekdayB: number,
  incompatiblePairs: string[]
): Map<string, MonthlySwapGroupAssignment> {
  const result = new Map<string, MonthlySwapGroupAssignment>();
  const incompatibleMap = buildIncompatibleMap(incompatiblePairs);

  let countA = 0;
  let countB = 0;
  const unassigned: EmployeeScheduleRecord[] = [];

  for (const emp of schedules) {
    const analysis = analyzeSourceSchedule(emp, sourceYear, sourceMonth, fixedSundayOff);
    if (analysis.dominantWeekday === weekdayA) {
      result.set(emp.normalizedName, {
        group: 'A',
        nextWeekday: weekdayB,
        inferredFromCurrentMonth: true,
      });
      countA++;
    } else if (analysis.dominantWeekday === weekdayB) {
      result.set(emp.normalizedName, {
        group: 'B',
        nextWeekday: weekdayA,
        inferredFromCurrentMonth: true,
      });
      countB++;
    } else {
      unassigned.push(emp);
    }
  }

  // Sort unassigned most-constrained first so incompatible peers split cleanly across A and B
  unassigned.sort((a, b) => {
    const degA = incompatibleMap.get(a.normalizedName)?.size ?? 0;
    const degB = incompatibleMap.get(b.normalizedName)?.size ?? 0;
    if (degB !== degA) return degB - degA;
    return a.employeeName.localeCompare(b.employeeName, 'pt-BR');
  });

  for (const emp of unassigned) {
    const peers = incompatibleMap.get(emp.normalizedName);
    let peersInA = 0;
    let peersInB = 0;
    if (peers) {
      for (const peerNorm of peers) {
        const assigned = result.get(peerNorm);
        if (assigned?.group === 'A') peersInA++;
        else if (assigned?.group === 'B') peersInB++;
      }
    }

    let chosenGroup: 'A' | 'B';
    if (peersInA > peersInB) {
      chosenGroup = 'B';
    } else if (peersInB > peersInA) {
      chosenGroup = 'A';
    } else {
      chosenGroup = countA <= countB ? 'A' : 'B';
    }

    if (chosenGroup === 'A') {
      countA++;
      result.set(emp.normalizedName, {
        group: 'A',
        nextWeekday: weekdayB,
        inferredFromCurrentMonth: false,
      });
    } else {
      countB++;
      result.set(emp.normalizedName, {
        group: 'B',
        nextWeekday: weekdayA,
        inferredFromCurrentMonth: false,
      });
    }
  }

  return result;
}

function stepWeekday(
  currentWd: number,
  mode: 'backward' | 'forward' | 'fixed',
  allowedWeekdays: number[],
  fixedSundayOff: boolean
): number {
  const cycle = fixedSundayOff ? [1, 2, 3, 4, 5, 6] : [0, 1, 2, 3, 4, 5, 6];
  const allowedSet = new Set(allowedWeekdays);

  if (mode === 'fixed') {
    if (allowedSet.has(currentWd)) return currentWd;
    const idx = cycle.indexOf(currentWd);
    const startIdx = idx === -1 ? 0 : idx;
    for (let offset = 1; offset <= cycle.length; offset++) {
      const back = cycle[(startIdx - offset + cycle.length) % cycle.length];
      if (allowedSet.has(back)) return back;
      const fwd = cycle[(startIdx + offset) % cycle.length];
      if (allowedSet.has(fwd)) return fwd;
    }
    return allowedWeekdays[0];
  }

  const startIdx = cycle.indexOf(currentWd);
  const safeStart = startIdx === -1 ? 0 : startIdx;
  const dir = mode === 'backward' ? -1 : 1;

  for (let step = 1; step <= cycle.length; step++) {
    const candidate = cycle[(safeStart + dir * step + cycle.length * 2) % cycle.length];
    if (allowedSet.has(candidate)) {
      return candidate;
    }
  }

  return allowedWeekdays[0];
}

function invertWeekdayInAllowed(wd: number, allowedWeekdays: number[]): number {
  if (allowedWeekdays.length === 0) return wd;
  if (allowedWeekdays.length === 1) return allowedWeekdays[0];

  let idx = allowedWeekdays.indexOf(wd);
  if (idx === -1) {
    // Pick nearest allowed weekday index
    let bestDist = Infinity;
    allowedWeekdays.forEach((cand, i) => {
      const dist = Math.abs(cand - wd);
      if (dist < bestDist) {
        bestDist = dist;
        idx = i;
      }
    });
  }

  let mirrorIdx = allowedWeekdays.length - 1 - idx;
  if (mirrorIdx === idx) {
    mirrorIdx = (idx + 1) % allowedWeekdays.length;
  }
  return allowedWeekdays[mirrorIdx];
}

export function generateNextMonthSchedules({
  sourceYear,
  sourceMonth,
  targetYear,
  targetMonth,
  sourceSchedules,
  rule,
  targetHolidayDays = [],
  invert = false,
}: SmartGenerationInput): SmartGenerationResult {
  const targetMonthKey = formatMonthKey(targetYear, targetMonth);
  const targetTotalDays = getDaysInMonth(targetYear, targetMonth);
  const targetFirstWeekday = new Date(targetYear, targetMonth, 1).getDay();

  const blockedWeekdaySet = new Set(
    rule.blockedWeekdays.filter((wd) => Number.isInteger(wd) && wd >= 0 && wd <= 6)
  );
  const blockedDateSet = new Set(
    rule.blockedDates.filter((d) => Number.isInteger(d) && d >= 1 && d <= targetTotalDays)
  );
  const holidayDateSet = new Set(
    targetHolidayDays.filter((d) => Number.isInteger(d) && d >= 1 && d <= targetTotalDays)
  );

  const incompatibleMap = buildIncompatibleMap(rule.incompatiblePairs);
  const baseCycle = rule.fixedSundayOff ? [1, 2, 3, 4, 5, 6] : [0, 1, 2, 3, 4, 5, 6];
  const allowedWeekdays = baseCycle.filter((wd) => !blockedWeekdaySet.has(wd));

  const adjustments: SmartScheduleNote[] = [];
  const warnings: SmartScheduleNote[] = [];

  // Pre-classify 2-group monthly swap assignments if active
  const swapAssignments =
    rule.rotationPattern === 'monthly_swap'
      ? classifyMonthlySwapGroups(
          sourceSchedules,
          sourceYear,
          sourceMonth,
          rule.fixedSundayOff,
          rule.monthlyAltWeekdayA,
          rule.monthlyAltWeekdayB,
          rule.incompatiblePairs
        )
      : null;

  // Partition target month into Sunday-to-Saturday weeks
  interface WeekBucket {
    weekIdx: number;
    days: Array<{ day: number; weekday: number }>;
  }
  const weekBucketsMap = new Map<number, WeekBucket>();
  for (let d = 1; d <= targetTotalDays; d++) {
    const weekday = new Date(targetYear, targetMonth, d).getDay();
    const weekIdx = getWeekIndexInMonth(targetFirstWeekday, d);
    if (!weekBucketsMap.has(weekIdx)) {
      weekBucketsMap.set(weekIdx, { weekIdx, days: [] });
    }
    weekBucketsMap.get(weekIdx)!.days.push({ day: d, weekday });
  }
  const weekBuckets = Array.from(weekBucketsMap.values()).sort((a, b) => a.weekIdx - b.weekIdx);

  interface WorkingEmployee {
    source: EmployeeScheduleRecord;
    days: Record<string, ScheduleDayCode>;
    analysis: SourceEmployeeAnalysis;
    effectivePattern: 'backward' | 'forward' | 'fixed' | 'monthly_swap';
    cursorWeekday: number;
    swapGroup?: 'A' | 'B';
    targetFixedWeekday?: number;
    constraintDegree: number;
  }

  let fallbackSeedIdx = 0;
  const workingEmployees: WorkingEmployee[] = sourceSchedules.map((source) => {
    const days: Record<string, ScheduleDayCode> = {};
    for (let d = 1; d <= targetTotalDays; d++) {
      days[String(d)] = 'T';
    }

    // Apply fixed Sunday off if enabled and not blocked
    if (rule.fixedSundayOff && !blockedWeekdaySet.has(0)) {
      for (let d = 1; d <= targetTotalDays; d++) {
        const wd = new Date(targetYear, targetMonth, d).getDay();
        if (wd === 0 && !blockedDateSet.has(d)) {
          days[String(d)] = 'F';
        }
      }
    }

    const analysis = analyzeSourceSchedule(source, sourceYear, sourceMonth, rule.fixedSundayOff);
    const effectivePattern: 'backward' | 'forward' | 'fixed' | 'monthly_swap' =
      rule.rotationPattern === 'auto' ? analysis.detectedPattern : rule.rotationPattern;

    const swapInfo = swapAssignments?.get(source.normalizedName);
    const resolvedSwapTargetWeekday = swapInfo
      ? invert
        ? swapInfo.group === 'A'
          ? rule.monthlyAltWeekdayA
          : rule.monthlyAltWeekdayB
        : swapInfo.nextWeekday
      : undefined;

    let initialCursor: number;
    if (resolvedSwapTargetWeekday !== undefined) {
      initialCursor = resolvedSwapTargetWeekday;
    } else if (analysis.lastOffWeekday !== null) {
      initialCursor = invert
        ? invertWeekdayInAllowed(analysis.lastOffWeekday, allowedWeekdays)
        : analysis.lastOffWeekday;
    } else if (allowedWeekdays.length > 0) {
      const seedWd = allowedWeekdays[fallbackSeedIdx % allowedWeekdays.length];
      initialCursor = invert ? invertWeekdayInAllowed(seedWd, allowedWeekdays) : seedWd;
      fallbackSeedIdx++;
    } else {
      initialCursor = 6;
    }

    const constraintDegree = incompatibleMap.get(source.normalizedName)?.size ?? 0;

    return {
      source,
      days,
      analysis,
      effectivePattern,
      cursorWeekday: initialCursor,
      swapGroup: swapInfo?.group,
      targetFixedWeekday: resolvedSwapTargetWeekday,
      constraintDegree,
    };
  });

  if (allowedWeekdays.length === 0) {
    warnings.push({
      employeeName: rule.teamName,
      reason:
        'Todos os dias da semana disponíveis para folga estão bloqueados nas regras da equipe.',
    });
  } else {
    const employeePriorityOrder = [...workingEmployees].sort((a, b) => {
      if (b.constraintDegree !== a.constraintDegree) {
        return b.constraintDegree - a.constraintDegree;
      }
      return invert
        ? b.source.employeeName.localeCompare(a.source.employeeName, 'pt-BR')
        : a.source.employeeName.localeCompare(b.source.employeeName, 'pt-BR');
    });

    const assignedOffsByDay = new Map<number, Set<string>>();
    for (let d = 1; d <= targetTotalDays; d++) {
      assignedOffsByDay.set(d, new Set());
    }

    const isSplitFirstWeek = targetFirstWeekday > 0;

    for (let bIdx = 0; bIdx < weekBuckets.length; bIdx++) {
      const bucket = weekBuckets[bIdx];
      const isFirstPartialWeek = bIdx === 0 && isSplitFirstWeek;

      const eligibleDaysInWeek = bucket.days.filter(
        ({ day, weekday }) =>
          (!rule.fixedSundayOff || weekday !== 0) &&
          !blockedWeekdaySet.has(weekday) &&
          !blockedDateSet.has(day)
      );

      for (const emp of employeePriorityOrder) {
        let preferredDay: number | null = null;
        let isTransitionFallback = false;

        if (emp.effectivePattern === 'monthly_swap') {
          // Fixed weekday throughout the entire target month (swapped from previous month's group)
          const fixedTargetWd = emp.targetFixedWeekday ?? emp.cursorWeekday;
          const matchDay = bucket.days.find(
            ({ weekday }) => weekday === fixedTargetWd && (!rule.fixedSundayOff || weekday !== 0)
          );
          if (!matchDay) {
            continue;
          }
          preferredDay = matchDay.day;
        } else {
          // Weekly rotation / fixed-weekday pattern with cross-month split week continuity
          if (isFirstPartialWeek && emp.analysis.alreadyTookOffInSplitWeek) {
            continue;
          }

          const targetWd = stepWeekday(
            emp.cursorWeekday,
            emp.effectivePattern,
            allowedWeekdays,
            rule.fixedSundayOff
          );

          const exactMatchDay = bucket.days.find(
            ({ weekday }) => weekday === targetWd && (!rule.fixedSundayOff || weekday !== 0)
          );

          if (!exactMatchDay) {
            if (isFirstPartialWeek && eligibleDaysInWeek.length > 0) {
              emp.cursorWeekday = targetWd;
              preferredDay = eligibleDaysInWeek[0].day;
              isTransitionFallback = true;
            } else {
              continue;
            }
          } else {
            emp.cursorWeekday = targetWd;
            preferredDay = exactMatchDay.day;
          }
        }

        if (preferredDay === null) continue;

        const incompatPeers = incompatibleMap.get(emp.source.normalizedName);

        const evaluateDayConflict = (dayNum: number): string | null => {
          const wd = new Date(targetYear, targetMonth, dayNum).getDay();
          if (blockedWeekdaySet.has(wd)) {
            return `dia da semana bloqueado (${WEEKDAY_NAMES_SHORT[wd]})`;
          }
          if (blockedDateSet.has(dayNum)) {
            return `data bloqueada nas exceções (dia ${String(dayNum).padStart(2, '0')})`;
          }
          const alreadyOff = assignedOffsByDay.get(dayNum)!;
          if (incompatPeers) {
            for (const peerNorm of incompatPeers) {
              if (alreadyOff.has(peerNorm)) {
                const peerRecord = sourceSchedules.find((s) => s.normalizedName === peerNorm);
                return `incompatibilidade com ${peerRecord?.employeeName ?? peerNorm}`;
              }
            }
          }
          if (rule.maxOffPerDay > 0 && alreadyOff.size >= rule.maxOffPerDay) {
            return `limite de ${rule.maxOffPerDay} folga(s)/dia atingido`;
          }
          return null;
        };

        const preferredConflict = evaluateDayConflict(preferredDay);
        if (!preferredConflict) {
          emp.days[String(preferredDay)] = 'F';
          assignedOffsByDay.get(preferredDay)!.add(emp.source.normalizedName);
          if (isTransitionFallback) {
            adjustments.push({
              employeeName: emp.source.employeeName,
              day: preferredDay,
              reason: `Semana de transição do mês: alocada folga no dia ${String(preferredDay).padStart(2, '0')} (${WEEKDAY_NAMES_SHORT[new Date(targetYear, targetMonth, preferredDay).getDay()]})`,
            });
          }
          continue;
        }

        // Find best valid alternative day in the same week
        const validAlternatives = eligibleDaysInWeek
          .filter(({ day }) => day !== preferredDay && evaluateDayConflict(day) === null)
          .sort((a, b) => {
            const distA = Math.abs(a.day - preferredDay!);
            const distB = Math.abs(b.day - preferredDay!);
            if (distA !== distB) return distA - distB;
            const loadA = assignedOffsByDay.get(a.day)!.size;
            const loadB = assignedOffsByDay.get(b.day)!.size;
            if (loadA !== loadB) return loadA - loadB;
            return a.day - b.day;
          });

        if (validAlternatives.length > 0) {
          const chosen = validAlternatives[0];
          emp.days[String(chosen.day)] = 'F';
          assignedOffsByDay.get(chosen.day)!.add(emp.source.normalizedName);
          adjustments.push({
            employeeName: emp.source.employeeName,
            day: chosen.day,
            movedFromDay: preferredDay,
            reason: `Dia ${String(preferredDay).padStart(2, '0')} movido para dia ${String(chosen.day).padStart(2, '0')} (${preferredConflict})`,
          });
        } else {
          warnings.push({
            employeeName: emp.source.employeeName,
            day: preferredDay,
            reason: `Sem dia livre na semana do dia ${String(preferredDay).padStart(2, '0')} devido a: ${preferredConflict}. Ajuste manualmente se necessário.`,
          });
        }
      }
    }
  }

  // Apply optional holidays (FR) while strictly preserving scheduled F
  if (holidayDateSet.size > 0) {
    for (const emp of workingEmployees) {
      for (const hDay of holidayDateSet) {
        if (emp.days[String(hDay)] === 'T') {
          emp.days[String(hDay)] = 'FR';
        }
      }
    }
  }

  const rows: GeneratedEmployeeSchedule[] = workingEmployees
    .map((emp) => {
      let offCount = 0;
      let specialCount = 0;
      for (let d = 1; d <= targetTotalDays; d++) {
        const c = emp.days[String(d)] || 'T';
        if (c === 'F') offCount++;
        else if (c !== 'T') specialCount++;
      }

      return {
        docId: buildScheduleDocId(targetMonthKey, emp.source.employeeName),
        monthKey: targetMonthKey,
        employeeName: emp.source.employeeName,
        normalizedName: emp.source.normalizedName,
        department: emp.source.department,
        shift: emp.source.shift,
        days: emp.days,
        effectivePattern: emp.effectivePattern,
        sourceLastWeekday: emp.analysis.lastOffWeekday,
        swapGroup: emp.swapGroup,
        targetFixedWeekday: emp.targetFixedWeekday,
        offCount,
        specialCount,
      };
    })
    .sort((a, b) => a.employeeName.localeCompare(b.employeeName, 'pt-BR'));

  return {
    targetMonthKey,
    targetTotalDays,
    inverted: invert,
    rows,
    adjustments,
    warnings,
    summary: {
      totalEmployees: rows.length,
      totalAdjustments: adjustments.length,
      totalWarnings: warnings.length,
    },
  };
}
